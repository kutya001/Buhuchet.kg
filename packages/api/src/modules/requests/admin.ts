import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  adminCloseRequest,
  adminMarkRequestRead,
  adminNoteRequest,
  adminRequestCard,
  adminRequestCounts,
  adminRequestOrg,
  adminSayRequest,
  adminTakeRequest,
  exportAdminRequests,
  listAdminRequestsPage,
  listAdminRequestValues,
  withOrgContext,
  withUserContext,
  type Tx,
} from '@buhuchet/db';
import { requestAdminNext, type RequestAdminAction } from '@buhuchet/domain';
import {
  AdminRequestCard,
  AdminRequestCloseBody,
  AdminRequestCounts,
  AdminRequestExportQuery,
  AdminRequestList,
  AdminRequestNoteBody,
  AdminRequestSayBody,
  AdminRequestsQuery,
  AdminRequestValuesQuery,
  ApiError,
  ListValues,
  RequestIdParam,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, listQueryOf, listQueryResponses } from '../../errors';
import { exportRateResponses, withExportSlot, xlsxContent, xlsxResponse } from '../../lists/export';
import { requirePlatformAdmin } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import { flushEvents } from '../telegram/outbox';
import { addedText, adminCardBody, adminRowBody, notifyAuthor, type AuthorEvent } from './common';

/*
 * Админка → «Запросы» (доработки 28.11.2026, этап 2, П12; блок 6; прототип v169 modules/requests.js
 * `renderReqs`, `reqCard`, `reqTake`, `reqSay`, `reqClose`): запросы всех организаций по вкладкам, карточка с
 * «Заметками», «Взять в работу», «Ответить», «Спросить у автора», «Заметка», «Решён» / «Добавлено» /
 * «Отклонить». Только администратору платформы. Список — в `withUserContext` (представление
 * `app.admin_requests`), действия — в `withOrgContext` организации запроса от имени администратора: так
 * пишет лента, история и уведомление автору (колокольчик всегда, Telegram — по его настройкам).
 */

const error = { 'application/json': { schema: ApiError } };
const denied = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Не администратор платформы', content: error },
} as const;
const notFound = { 404: { description: 'Запроса нет', content: error } } as const;
const stateConflict = {
  409: {
    description: 'Действие недоступно при нынешнем статусе (`request_state`)',
    content: error,
  },
} as const;

const adminOf = (c: Context<AppEnv>) => c.get('session')!.userId;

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

/* ───────────── Список ───────────── */

export const listAdminRequestsRoute = createRoute({
  method: 'get',
  path: '/admin/requests',
  tags: ['requests'],
  summary: 'Админка → «Запросы»: страница списка вкладки',
  middleware: [requirePlatformAdmin] as const,
  request: { query: AdminRequestsQuery },
  responses: {
    200: {
      description: 'Запросы всех организаций вкладки `tab`; «Заметок» в списке нет',
      content: { 'application/json': { schema: AdminRequestList } },
    },
    ...listQueryResponses,
    ...denied,
  },
});

export function listAdminRequestsHandler(
  deps: ApiDeps,
): RouteHandler<typeof listAdminRequestsRoute, AppEnv> {
  return async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const t = await serverTexts(deps);
    const page = await withUserContext(deps.db, adminOf(c), (tx) =>
      listAdminRequestsPage(tx, params.tab, query, t),
    );
    return c.json(pageBody(page, adminRowBody) as AdminRequestList, 200);
  };
}

export const adminRequestValuesRoute = createRoute({
  method: 'get',
  path: '/admin/requests/values',
  tags: ['requests'],
  summary: 'Значения столбца «Запросов» Админки для фильтра',
  middleware: [requirePlatformAdmin] as const,
  request: { query: AdminRequestValuesQuery },
  responses: {
    200: {
      description: 'Значения столбца',
      content: { 'application/json': { schema: ListValues } },
    },
    ...listQueryResponses,
    ...denied,
  },
});

export function adminRequestValuesHandler(
  deps: ApiDeps,
): RouteHandler<typeof adminRequestValuesRoute, AppEnv> {
  return async (c) => {
    const { col, q, tab } = c.req.valid('query');
    const t = await serverTexts(deps);
    const values = await withUserContext(deps.db, adminOf(c), (tx) =>
      listAdminRequestValues(tx, tab, col, t, q),
    );
    return c.json(values, 200);
  };
}

export const exportAdminRequestsRoute = createRoute({
  method: 'get',
  path: '/admin/requests/export',
  tags: ['requests'],
  summary: '«Запросы» Админки в Excel',
  middleware: [requirePlatformAdmin] as const,
  request: { query: AdminRequestExportQuery },
  responses: {
    200: {
      description: 'Файл Excel с запросами вкладки под поиском и фильтрами',
      content: xlsxContent,
    },
    ...listQueryResponses,
    ...exportRateResponses,
    ...denied,
  },
});

export function exportAdminRequestsHandler(
  deps: ApiDeps,
): RouteHandler<typeof exportAdminRequestsRoute, AppEnv> {
  return async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const keys = [...new Set(params.cols.split(','))];
    const userId = adminOf(c);
    return withExportSlot(deps, userId, async () => {
      const t = await serverTexts(deps);
      const result = await withUserContext(
        deps.db,
        userId,
        (tx) => exportAdminRequests(tx, params.tab, query, keys, t),
        'export',
      );
      return xlsxResponse(c, {
        title: t('nav.reqs'),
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

export const adminRequestCountsRoute = createRoute({
  method: 'get',
  path: '/admin/requests/counts',
  tags: ['requests'],
  summary: 'Счётчики вкладок «Запросов», плитка «Запросы пользователей» и «Запросы на добавление»',
  middleware: [requirePlatformAdmin] as const,
  responses: {
    200: {
      description: 'Новые, в работе у меня, открытые, новые «Добавить в справочник», непрочитанные',
      content: { 'application/json': { schema: AdminRequestCounts } },
    },
    ...denied,
  },
});

export function adminRequestCountsHandler(
  deps: ApiDeps,
): RouteHandler<typeof adminRequestCountsRoute, AppEnv> {
  return async (c) => {
    const counts = await withUserContext(deps.db, adminOf(c), (tx) => adminRequestCounts(tx));
    return c.json(counts, 200);
  };
}

/* ───────────── Карточка и действия ───────────── */

/** Организация запроса (Админка видит все) — потом всё в её контексте от имени администратора. */
export async function inRequestOrg<T>(
  deps: ApiDeps,
  c: Context<AppEnv>,
  id: string,
  run: (tx: Tx, org: { orgId: string; orgName: string }) => Promise<T>,
): Promise<{ org: { orgId: string; orgName: string }; result: T }> {
  const userId = adminOf(c);
  const org = await withUserContext(deps.db, userId, (tx) => adminRequestOrg(tx, id));
  if (!org) apiFail(404, 'not_found', 'Запрос не найден');
  const result = await withOrgContext(deps.db, { orgId: org.orgId, userId }, (tx) => run(tx, org));
  return { org, result };
}

async function lockedCard(tx: Tx, id: string) {
  const row = await adminRequestCard(tx, id, { lock: true });
  if (!row) apiFail(404, 'not_found', 'Запрос не найден');
  return row;
}

export async function cardOut(
  tx: Tx,
  id: string,
  org: { orgId: string; orgName: string },
  adminId: string,
) {
  return adminCardBody((await adminRequestCard(tx, id))!, org, adminId);
}

export const adminGetRequestRoute = createRoute({
  method: 'get',
  path: '/admin/requests/{id}',
  tags: ['requests'],
  summary: 'Карточка запроса в Админке; открытие — сообщения организации прочитаны',
  middleware: [requirePlatformAdmin] as const,
  request: { params: RequestIdParam },
  responses: {
    200: {
      description: 'Карточка с организацией, «Ведёт», «Заметками» и тем, что можно сделать',
      content: { 'application/json': { schema: AdminRequestCard } },
    },
    ...notFound,
    ...denied,
  },
});

export function adminGetRequestHandler(
  deps: ApiDeps,
): RouteHandler<typeof adminGetRequestRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const adminId = adminOf(c);
    const { result } = await inRequestOrg(deps, c, id, async (tx, org) => {
      const row = await adminRequestCard(tx, id);
      if (!row) apiFail(404, 'not_found', 'Запрос не найден');
      // ИИ администратора только читает: прочитал запрос не человек (доработки 25.12.2026, П12).
      if (c.get('session')?.via !== 'ai') await adminMarkRequestRead(tx, id);
      return adminCardBody(row, org, adminId);
    });
    return c.json(result, 200);
  };
}

export const adminTakeRequestRoute = createRoute({
  method: 'post',
  path: '/admin/requests/{id}/take',
  tags: ['requests'],
  summary: '«Взять в работу»: «Ведёт» — вошедший, «Новый» → «В работе»',
  middleware: [requirePlatformAdmin] as const,
  request: { params: RequestIdParam },
  responses: {
    200: {
      description: 'Карточка после действия',
      content: { 'application/json': { schema: AdminRequestCard } },
    },
    ...stateConflict,
    ...notFound,
    ...denied,
  },
});

export function adminTakeRequestHandler(
  deps: ApiDeps,
): RouteHandler<typeof adminTakeRequestRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const adminId = adminOf(c);
    const t = await serverTexts(deps);
    const { result } = await inRequestOrg(deps, c, id, async (tx, org) => {
      const row = await lockedCard(tx, id);
      const open = requestAdminNext(row.status, row.kind, 'take', row.formId) !== null;
      // Об «В работе» автору — ничего (прототип `reqTell`).
      if (!open || (row.status !== 'new' && row.leadAdmin === adminId)) {
        apiFail(409, 'request_state', t('err.request_state'));
      }
      await adminTakeRequest(tx, row);
      return cardOut(tx, id, org, adminId);
    });
    return c.json(result, 200);
  };
}

export const adminSayRequestRoute = createRoute({
  method: 'post',
  path: '/admin/requests/{id}/say',
  tags: ['requests'],
  summary: '«Ответить» или «Спросить у автора»',
  middleware: [requirePlatformAdmin] as const,
  request: {
    params: RequestIdParam,
    body: { required: true, content: { 'application/json': { schema: AdminRequestSayBody } } },
  },
  responses: {
    200: {
      description: 'Карточка после сообщения',
      content: { 'application/json': { schema: AdminRequestCard } },
    },
    400: { description: 'Пустое или длинное сообщение', content: error },
    ...stateConflict,
    ...notFound,
    ...denied,
  },
});

export function adminSayRequestHandler(
  deps: ApiDeps,
): RouteHandler<typeof adminSayRequestRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { kind, text } = c.req.valid('json');
    const adminId = adminOf(c);
    const t = await serverTexts(deps);
    const { org, result } = await inRequestOrg(deps, c, id, async (tx, org) => {
      const row = await lockedCard(tx, id);
      // Писать можно и в закрытый, кроме отозванного; «Спросить у автора» — только в открытый.
      if (
        row.status === 'withdrawn' ||
        (kind === 'ask' && requestAdminNext(row.status, row.kind, 'take', row.formId) === null)
      ) {
        apiFail(409, 'request_state', t('err.request_state'));
      }
      const n = await adminSayRequest(tx, row, kind, text);
      const ev = kind === 'ask' ? 'ask' : 'ans';
      const queued = await notifyAuthor(deps, tx, row, ev, text || t('rq.shots.only'), n);
      return { card: await cardOut(tx, id, org, adminId), queued };
    });
    await flushEvents(deps, org.orgId, result.queued);
    return c.json(result.card, 200);
  };
}

export const adminNoteRequestRoute = createRoute({
  method: 'post',
  path: '/admin/requests/{id}/note',
  tags: ['requests'],
  summary: '«Заметка»: видят только администраторы платформы',
  middleware: [requirePlatformAdmin] as const,
  request: {
    params: RequestIdParam,
    body: { required: true, content: { 'application/json': { schema: AdminRequestNoteBody } } },
  },
  responses: {
    200: {
      description: 'Карточка с заметкой',
      content: { 'application/json': { schema: AdminRequestCard } },
    },
    400: { description: 'Пустая или длинная заметка', content: error },
    ...notFound,
    ...denied,
  },
});

export function adminNoteRequestHandler(
  deps: ApiDeps,
): RouteHandler<typeof adminNoteRequestRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { text } = c.req.valid('json');
    const adminId = adminOf(c);
    const { result } = await inRequestOrg(deps, c, id, async (tx, org) => {
      const row = await lockedCard(tx, id);
      await adminNoteRequest(tx, row, text);
      return cardOut(tx, id, org, adminId);
    });
    return c.json(result, 200);
  };
}

const CLOSE_ACTION: Record<'solved' | 'added' | 'rejected', RequestAdminAction> = {
  solved: 'solve',
  added: 'add',
  rejected: 'reject',
};
const CLOSE_EVENT: Record<'solved' | 'added' | 'rejected', AuthorEvent> = {
  solved: 'done',
  added: 'added',
  rejected: 'rej',
};

export const adminCloseRequestRoute = createRoute({
  method: 'post',
  path: '/admin/requests/{id}/close',
  tags: ['requests'],
  summary: '«Решён», «Добавлено» или «Отклонить»',
  middleware: [requirePlatformAdmin] as const,
  request: {
    params: RequestIdParam,
    body: { required: true, content: { 'application/json': { schema: AdminRequestCloseBody } } },
  },
  responses: {
    200: {
      description: 'Карточка закрытого запроса',
      content: { 'application/json': { schema: AdminRequestCard } },
    },
    400: {
      description: 'Отказ без причины (`rq.err.reason`), «Запись» не у «Добавлено» (`rq.err.link`)',
      content: error,
    },
    ...stateConflict,
    ...notFound,
    ...denied,
  },
});

export function adminCloseRequestHandler(
  deps: ApiDeps,
): RouteHandler<typeof adminCloseRequestRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const adminId = adminOf(c);
    const t = await serverTexts(deps);
    // «Добавлено» из окна справочника без своего ответа — «Добавлено в справочник «…»: …» (прототип `reqAddDict`).
    const text =
      body.to === 'added' && !body.text && body.link
        ? addedText(t, body.link.dict, body.link.name)
        : body.text;
    const { org, result } = await inRequestOrg(deps, c, id, async (tx, org) => {
      const row = await lockedCard(tx, id);
      if (requestAdminNext(row.status, row.kind, CLOSE_ACTION[body.to], row.formId) === null) {
        apiFail(409, 'request_state', t('err.request_state'));
      }
      const n = await adminCloseRequest(tx, row, { to: body.to, text, link: body.link });
      const queued = await notifyAuthor(deps, tx, row, CLOSE_EVENT[body.to], text, n);
      return { card: await cardOut(tx, id, org, adminId), queued };
    });
    await flushEvents(deps, org.orgId, result.queued);
    return c.json(result.card, 200);
  };
}
