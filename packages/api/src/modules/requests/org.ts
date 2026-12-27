import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  contextOrgName,
  createRequest,
  exportMyRequests,
  getRequestCard,
  listMyRequestsPage,
  listMyRequestValues,
  markRequestReadByAuthor,
  myRequestCounts,
  orgIsDemo,
  postOrgRequestMessage,
  requestSimilarNames,
  takeRateLimit,
  withdrawRequest,
  withOrgContext,
  type RateLimit,
} from '@buhuchet/db';
import {
  formatText,
  REQUEST_LIMITS,
  requestCanWithdraw,
  requestFormProblems,
  requestFormStored,
  requestSimilarMatch,
  requestTopic,
  requestWhereClean,
} from '@buhuchet/domain';
import {
  ApiError,
  ListValues,
  MyRequestCounts,
  MyRequestExportQuery,
  MyRequestList,
  MyRequestsQuery,
  MyRequestValuesQuery,
  RequestCard,
  RequestCreateBody,
  RequestCreated,
  RequestIdParam,
  RequestMessageBody,
  RequestSimilar,
  RequestSimilarQuery,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, listQueryOf, listQueryResponses } from '../../errors';
import { exportRateResponses, withExportSlot, xlsxContent, xlsxResponse } from '../../lists/export';
import { orgContextOf, requireEmployee, requirePermission } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import { sendPlatformOutbox } from '../telegram/outbox';
import { myRowBody, notifyAdmins, orgCardBody, replyEffectOf, viewerOf } from './common';

/*
 * Запросы организации администратору платформы (доработки 28.11.2026, этап 2, П11; прототип v169
 * modules/requests.js): отправить, «Мои запросы» (плашки, список, значения, «В Excel»), «Похоже, это уже
 * есть», карточка с лентой, «Написать», «Отозвать», «прочитано». Любой сотрудник организации; кто что
 * видит — `requestSeen` (вопрос, ошибку и опечатку — автор и владелец; запрос шаблона «Витрины данных» —
 * с правом её смотреть). Невидимый запрос — 404, как чужой организации.
 */

const error = { 'application/json': { schema: ApiError } };
const access = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Не сотрудник организации', content: error },
} as const;
const notFound = {
  404: { description: 'Запроса нет или он не виден вошедшему', content: error },
} as const;

/** Запросов за час от организации, всех видов вместе (блок 1, пункт 4). */
export const REQUEST_RATE_LIMIT: RateLimit = {
  kind: 'request',
  max: REQUEST_LIMITS.perHour,
  windowSeconds: 3600,
};

/** Сообщений переписки за час от организации (блок 4, пункт 3). */
export const REQUEST_MESSAGE_RATE_LIMIT: RateLimit = {
  kind: 'request_msg',
  max: REQUEST_LIMITS.messagesPerHour,
  windowSeconds: 3600,
};

const pageBody = <T, R>(
  page: {
    rows: T[];
    total: number;
    page: number;
    size: unknown;
    totals: unknown;
    groups?: unknown;
    rowGroups?: unknown;
  },
  map: (x: T) => R,
) => ({
  items: page.rows.map(map),
  total: page.total,
  page: page.page,
  size: page.size,
  totals: page.totals,
  ...(page.groups ? { groups: page.groups, rowGroups: page.rowGroups } : {}),
});

// ОТКЛОНЕНИЕ: docs/deviations.md#О-111
/** В демо-организации запросы не отправляются (прототип `reqDemo`). */
export async function refuseDemo(deps: ApiDeps, c: Context<AppEnv>) {
  const ctx = orgContextOf(c);
  const demo = await withOrgContext(deps.db, ctx, (tx) => orgIsDemo(tx, ctx.orgId));
  if (demo) {
    const t = await serverTexts(deps);
    apiFail(400, 'request_demo', t('err.request_demo'));
  }
}

/** Пачка администраторам — сразу после транзакции; сбой Telegram метод не роняет. */
async function flushAdmins(deps: ApiDeps, queued: number) {
  if (!queued || !deps.telegram) return;
  try {
    await sendPlatformOutbox(deps, { maxBatches: 1, chatGapMs: 0 });
  } catch (err) {
    deps.logger.error({ err }, 'requests: сообщение администраторам не отправлено');
  }
}

/* ───────────── Отправить ───────────── */

export const createRequestRoute = createRoute({
  method: 'post',
  path: '/requests',
  tags: ['requests'],
  summary: 'Отправить запрос администратору платформы',
  middleware: [requireEmployee] as const,
  request: {
    body: { required: true, content: { 'application/json': { schema: RequestCreateBody } } },
  },
  responses: {
    201: {
      description: 'Запрос отправлен: статус «Новый», номер — сквозной по платформе',
      content: { 'application/json': { schema: RequestCreated } },
    },
    400: {
      description:
        'Неверная форма (`request_form`, в `details` — поле и код проблемы) или демо-организация (`request_demo`)',
      content: error,
    },
    429: {
      description: 'Больше 20 запросов за час от организации (`request_rate`)',
      content: error,
    },
    ...access,
    403: {
      description:
        'Не сотрудник организации; запрос шаблона «Витрины данных» без права её смотреть',
      content: error,
    },
  },
});

export function createRequestHandler(
  deps: ApiDeps,
): RouteHandler<typeof createRequestRoute, AppEnv> {
  return async (c) => {
    const body = c.req.valid('json');
    const viewer = viewerOf(c);
    const t = await serverTexts(deps);
    const formId = body.formId;
    // «Добавить шаблон» «Витрины данных» — только с правом её смотреть (прототип `dmAdd`).
    if (formId === 'dm' && !viewer.dm) apiFail(403, 'request_kind', t('err.request_kind'));
    const problems = requestFormProblems(body.kind, body.form, formId);
    if (Object.keys(problems).length) {
      apiFail(400, 'request_form', t('err.request_form'), { fields: problems });
    }
    await refuseDemo(deps, c);
    const ctx = orgContextOf(c);
    const take = await takeRateLimit(deps.db, REQUEST_RATE_LIMIT, ctx.orgId);
    if (!take.ok) {
      apiFail(
        429,
        'request_rate',
        formatText(t('err.request_rate'), { n: REQUEST_LIMITS.perHour }),
        {
          n: REQUEST_LIMITS.perHour,
        },
      );
    }
    const topic = requestTopic(body.kind, body.form, formId);
    // «Где» — у вопроса, ошибки и опечатки; у «Добавить в справочник» его нет (блок 2, пункт 2).
    const where = body.kind === 'dict' ? null : requestWhereClean(body.where);
    const { created, queued } = await withOrgContext(deps.db, ctx, async (tx) => {
      const created = await createRequest(tx, {
        kind: body.kind,
        topic,
        formId: body.kind === 'dict' ? formId : null,
        form: requestFormStored(body.kind, body.form),
        where,
      });
      const queued = await notifyAdmins(deps, tx, {
        ev: 'new',
        id: created.id,
        no: created.no,
        kind: body.kind,
        org: (await contextOrgName(tx)) ?? '',
        topic,
        text: '',
        n: 0,
      });
      return { created, queued };
    });
    await flushAdmins(deps, queued);
    return c.json(created, 201);
  };
}

/* ───────────── «Мои запросы» ───────────── */

export const listMyRequestsRoute = createRoute({
  method: 'get',
  path: '/requests',
  tags: ['requests'],
  summary: '«Мои запросы»: страница списка',
  middleware: [requireEmployee] as const,
  request: { query: MyRequestsQuery },
  responses: {
    200: {
      description: 'Запросы, которые видит вошедший; плашка — `plate`',
      content: { 'application/json': { schema: MyRequestList } },
    },
    ...listQueryResponses,
    ...access,
  },
});

export function listMyRequestsHandler(
  deps: ApiDeps,
): RouteHandler<typeof listMyRequestsRoute, AppEnv> {
  return async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const viewer = viewerOf(c);
    const t = await serverTexts(deps);
    const page = await withOrgContext(deps.db, orgContextOf(c), (tx) =>
      listMyRequestsPage(tx, viewer, query, params.plate ?? null, t),
    );
    return c.json(pageBody(page, myRowBody) as MyRequestList, 200);
  };
}

export const myRequestValuesRoute = createRoute({
  method: 'get',
  path: '/requests/values',
  tags: ['requests'],
  summary: 'Значения столбца «Моих запросов» для фильтра',
  middleware: [requireEmployee] as const,
  request: { query: MyRequestValuesQuery },
  responses: {
    200: {
      description: 'Значения столбца',
      content: { 'application/json': { schema: ListValues } },
    },
    ...listQueryResponses,
    ...access,
  },
});

export function myRequestValuesHandler(
  deps: ApiDeps,
): RouteHandler<typeof myRequestValuesRoute, AppEnv> {
  return async (c) => {
    const { col, q, plate } = c.req.valid('query');
    const viewer = viewerOf(c);
    const t = await serverTexts(deps);
    const values = await withOrgContext(deps.db, orgContextOf(c), (tx) =>
      listMyRequestValues(tx, viewer, col, plate ?? null, t, q),
    );
    return c.json(values, 200);
  };
}

export const exportMyRequestsRoute = createRoute({
  method: 'get',
  path: '/requests/export',
  tags: ['requests'],
  summary: '«Мои запросы» в Excel',
  middleware: [requireEmployee, requirePermission('export')] as const,
  request: { query: MyRequestExportQuery },
  responses: {
    200: { description: 'Файл Excel с запросами под поиском и фильтрами', content: xlsxContent },
    ...listQueryResponses,
    ...exportRateResponses,
    ...access,
  },
});

export function exportMyRequestsHandler(
  deps: ApiDeps,
): RouteHandler<typeof exportMyRequestsRoute, AppEnv> {
  return async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const keys = [...new Set(params.cols.split(','))];
    const viewer = viewerOf(c);
    return withExportSlot(deps, viewer.userId, async () => {
      const t = await serverTexts(deps);
      const result = await withOrgContext(deps.db, { ...orgContextOf(c), kind: 'export' }, (tx) =>
        exportMyRequests(tx, viewer, query, keys, params.plate ?? null, t),
      );
      return xlsxResponse(c, {
        title: t('rq.my.title'),
        today: deps.clock.now(),
        columns: result.columns,
        rows: result.rows,
        more: result.more,
        total: result.total,
        t,
      });
    });
  };
}

export const myRequestCountsRoute = createRoute({
  method: 'get',
  path: '/requests/counts',
  tags: ['requests'],
  summary: 'Числа плашек «Моих запросов» и непрочитанные ответы',
  middleware: [requireEmployee] as const,
  responses: {
    200: {
      description: 'Открытые, «Ждут вашего ответа», закрытые и с непрочитанным ответом',
      content: { 'application/json': { schema: MyRequestCounts } },
    },
    ...access,
  },
});

export function myRequestCountsHandler(
  deps: ApiDeps,
): RouteHandler<typeof myRequestCountsRoute, AppEnv> {
  return async (c) => {
    const viewer = viewerOf(c);
    const counts = await withOrgContext(deps.db, orgContextOf(c), (tx) =>
      myRequestCounts(tx, viewer),
    );
    return c.json(counts, 200);
  };
}

export const requestSimilarRoute = createRoute({
  method: 'get',
  path: '/requests/similar',
  tags: ['requests'],
  summary: '«Похоже, это уже есть»: значение справочника, похожее на введённое',
  middleware: [requireEmployee] as const,
  request: { query: RequestSimilarQuery },
  responses: {
    200: {
      description: 'Первое похожее значение или null; отправить запрос всё равно можно',
      content: { 'application/json': { schema: RequestSimilar } },
    },
    ...access,
  },
});

export function requestSimilarHandler(
  deps: ApiDeps,
): RouteHandler<typeof requestSimilarRoute, AppEnv> {
  return async (c) => {
    const { form, q } = c.req.valid('query');
    const viewer = viewerOf(c);
    if (form === 'dm' && !viewer.dm) return c.json({ match: null }, 200);
    const names = await withOrgContext(deps.db, orgContextOf(c), (tx) =>
      requestSimilarNames(tx, form, q),
    );
    return c.json({ match: requestSimilarMatch(q, names) }, 200);
  };
}

/* ───────────── Карточка и переписка ───────────── */

export const getRequestRoute = createRoute({
  method: 'get',
  path: '/requests/{id}',
  tags: ['requests'],
  summary: 'Карточка запроса: что отправлено, «Где», лента',
  middleware: [requireEmployee] as const,
  request: { params: RequestIdParam },
  responses: {
    200: {
      description: 'Карточка глазами организации; «Заметок» нет',
      content: { 'application/json': { schema: RequestCard } },
    },
    ...notFound,
    ...access,
  },
});

export function getRequestHandler(deps: ApiDeps): RouteHandler<typeof getRequestRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = viewerOf(c);
    const row = await withOrgContext(deps.db, orgContextOf(c), (tx) =>
      getRequestCard(tx, viewer, id),
    );
    if (!row) apiFail(404, 'not_found', 'Запрос не найден');
    return c.json(orgCardBody(deps, row, viewer), 200);
  };
}

export const postRequestMessageRoute = createRoute({
  method: 'post',
  path: '/requests/{id}/messages',
  tags: ['requests'],
  summary: '«Написать» в запрос',
  middleware: [requireEmployee] as const,
  request: {
    params: RequestIdParam,
    body: { required: true, content: { 'application/json': { schema: RequestMessageBody } } },
  },
  responses: {
    200: {
      description: 'Сообщение в ленте; закрытый не дольше 30 дней — снова «В работе»',
      content: { 'application/json': { schema: RequestCard } },
    },
    400: { description: 'Пустое или длинное сообщение; демо-организация', content: error },
    409: {
      description: 'Запрос закрыт дольше 30 дней или отозван (`request_closed`)',
      content: error,
    },
    429: {
      description: 'Больше 60 сообщений за час от организации (`request_msg_rate`)',
      content: error,
    },
    ...notFound,
    ...access,
  },
});

export function postRequestMessageHandler(
  deps: ApiDeps,
): RouteHandler<typeof postRequestMessageRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { text } = c.req.valid('json');
    const viewer = viewerOf(c);
    const ctx = orgContextOf(c);
    const t = await serverTexts(deps);
    await refuseDemo(deps, c);
    const seen = await withOrgContext(deps.db, ctx, (tx) => getRequestCard(tx, viewer, id));
    if (!seen) apiFail(404, 'not_found', 'Запрос не найден');
    if (replyEffectOf(deps, seen) === 'closed')
      apiFail(409, 'request_closed', t('err.request_closed'));
    const take = await takeRateLimit(deps.db, REQUEST_MESSAGE_RATE_LIMIT, ctx.orgId);
    if (!take.ok) {
      const n = REQUEST_LIMITS.messagesPerHour;
      apiFail(429, 'request_msg_rate', formatText(t('err.request_msg_rate'), { n }), { n });
    }
    const { card, queued } = await withOrgContext(deps.db, ctx, async (tx) => {
      const row = await getRequestCard(tx, viewer, id, { lock: true });
      if (!row) apiFail(404, 'not_found', 'Запрос не найден');
      const effect = replyEffectOf(deps, row);
      if (effect === 'closed') apiFail(409, 'request_closed', t('err.request_closed'));
      const n = await postOrgRequestMessage(tx, row, {
        text,
        reopen: effect === 'reopen',
        why: t('rq.reopen.why'),
      });
      const queued = await notifyAdmins(deps, tx, {
        ev: 'reply',
        id: row.id,
        no: row.no,
        kind: row.kind,
        org: (await contextOrgName(tx)) ?? '',
        topic: row.topic,
        // Сообщение из одних снимков (прототип `reqSay`): администратору — подпись вместо текста.
        text: text || t('rq.shots.only'),
        n,
      });
      return { card: (await getRequestCard(tx, viewer, id))!, queued };
    });
    await flushAdmins(deps, queued);
    return c.json(orgCardBody(deps, card, viewer), 200);
  };
}

export const withdrawRequestRoute = createRoute({
  method: 'post',
  path: '/requests/{id}/withdraw',
  tags: ['requests'],
  summary: '«Отозвать запрос»: автор, пока «Новый»',
  middleware: [requireEmployee] as const,
  request: { params: RequestIdParam },
  responses: {
    200: {
      description: 'Запрос «Отозван»',
      content: { 'application/json': { schema: RequestCard } },
    },
    409: { description: 'Не свой запрос или уже не «Новый» (`request_withdraw`)', content: error },
    ...notFound,
    ...access,
  },
});

export function withdrawRequestHandler(
  deps: ApiDeps,
): RouteHandler<typeof withdrawRequestRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = viewerOf(c);
    const t = await serverTexts(deps);
    const card = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const row = await getRequestCard(tx, viewer, id, { lock: true });
      if (!row) apiFail(404, 'not_found', 'Запрос не найден');
      if (!requestCanWithdraw(row.status, row.createdBy === viewer.userId)) {
        apiFail(409, 'request_withdraw', t('err.request_withdraw'));
      }
      await withdrawRequest(tx, row, t('rq.wd.why'));
      return (await getRequestCard(tx, viewer, id))!;
    });
    return c.json(orgCardBody(deps, card, viewer), 200);
  };
}

export const readRequestRoute = createRoute({
  method: 'post',
  path: '/requests/{id}/read',
  tags: ['requests'],
  summary: 'Автор открыл карточку: ответы прочитаны',
  middleware: [requireEmployee] as const,
  request: { params: RequestIdParam },
  responses: {
    204: { description: 'Отмечено; чужой запрос не отмечается' },
    ...notFound,
    ...access,
  },
});

export function readRequestHandler(deps: ApiDeps): RouteHandler<typeof readRequestRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = viewerOf(c);
    await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const row = await getRequestCard(tx, viewer, id);
      if (!row) apiFail(404, 'not_found', 'Запрос не найден');
      await markRequestReadByAuthor(tx, id);
    });
    return c.body(null, 204);
  };
}
