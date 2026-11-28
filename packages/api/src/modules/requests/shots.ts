import { randomUUID } from 'node:crypto';
import { platformFileKey } from '@buhuchet/adapters';
import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  adminRequestCard,
  getRequestCard,
  insertRequestShot,
  requestShotFile,
  requestShotSlot,
  withOrgContext,
  type RequestCardRow,
  type Tx,
} from '@buhuchet/db';
import {
  formatText,
  REQUEST_LIMITS,
  REQUEST_SHOT_MINUTES,
  SHOT_MAX_BYTES,
  shotClean,
  shotName,
  type ShotProblem,
  UI_TEXTS,
} from '@buhuchet/domain';
import {
  AdminRequestCard,
  ApiError,
  RequestCard,
  RequestShotParams,
  RequestShotQuery,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiError, apiFail } from '../../errors';
import { orgContextOf, requireEmployee, requirePlatformAdmin } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import { cardOut, inRequestOrg } from './admin';
import { orgCardBody, replyEffectAt, todayOf, viewerOf } from './common';
import { refuseDemo } from './org';

/*
 * Снимки экрана к запросу и сообщению переписки (доработки 28.11.2026, блок 2, пункт 4; блок 7,
 * пункт 3; прототип v169 `reqShotsSave`): картинка идёт телом запроса сразу после отправки запроса или
 * сообщения, сервер сам проверяет тип по содержимому, размер и число и вырезает скрытые данные
 * (`shotClean`). Хранятся на стороне платформы (`platform/requests/<организация>/<номер>`): не в памяти организации и
 * не в «Файловом менеджере», права «Загружать файлы» не нужно. Открываются по ссылке на 15 минут тем, кто
 * видит запрос, и администраторам платформы.
 */

export const REQUEST_SHOT_UPLOAD_PATH = '/api/requests/shots';
export const ADMIN_REQUEST_SHOT_UPLOAD_PATH = '/api/admin/requests/shots';

/** Раздел хранилища платформы для снимков запросов. */
const SHOTS = 'requests';
const SHOT_LINK_SECONDS = 900;
const MB = REQUEST_LIMITS.shotMb;

const error = { 'application/json': { schema: ApiError } };
const binary = { schema: z.string().openapi({ format: 'binary' }) };
const body = {
  required: true,
  content: { 'image/png': binary, 'image/jpeg': binary, 'application/octet-stream': binary },
} as const;

/**
 * Предел тела — сама картинка до 5 МБ: больше — 413 до чтения целиком (текст — по умолчанию словаря:
 * экран показывает свой по коду).
 */
const shotBodyLimit = bodyLimit({
  maxSize: SHOT_MAX_BYTES,
  onError: (c) =>
    c.json(
      apiError('shot_too_large', formatText(UI_TEXTS['err.shot_too_large'].ru, { mb: MB }), {
        mb: MB,
      }),
      413,
    ),
});

const uploadResponses = {
  400: { description: 'Не PNG или JPG по содержимому, картинка не читается; демо', content: error },
  404: { description: 'Запроса нет или он не виден', content: error },
  409: {
    description:
      'Некуда приложить: не своё или давнее сообщение, запрос закрыт (`shot_place`, `request_closed`); уже 3 снимка (`shot_many`)',
    content: error,
  },
  413: { description: 'Картинка больше 5 МБ', content: error },
  401: { description: 'Нет входа', content: error },
  403: { description: 'Нет доступа', content: error },
} as const;

type Texts = Awaited<ReturnType<typeof serverTexts>>;

/** Проверенная картинка без скрытых данных — или отказ. */
async function cleanShot(c: Context<AppEnv>, t: Texts) {
  const r = shotClean(new Uint8Array(await c.req.arrayBuffer()));
  if (r.ok) return r;
  const status = r.problem === 'shot_too_large' ? 413 : 400;
  const params: Record<ShotProblem, Record<string, number>> = {
    shot_too_large: { mb: MB },
    shot_type: {},
    shot_broken: {},
  };
  const p = params[r.problem];
  return apiFail(status, r.problem, formatText(t(`err.${r.problem}`), p), p);
}

/** Есть ли место для снимка: сообщение своё и свежее, снимков меньше трёх (в транзакции с блокировкой). */
async function slotOf(tx: Tx, row: RequestCardRow, n: number, byAdmin: boolean, t: Texts) {
  const slot = await requestShotSlot(tx, row, n, { byAdmin, minutes: REQUEST_SHOT_MINUTES });
  if (!slot) apiFail(409, 'shot_place', t('err.shot_place'));
  if (slot.count >= REQUEST_LIMITS.shots) {
    const p = { n: REQUEST_LIMITS.shots };
    apiFail(409, 'shot_many', formatText(t('err.shot_many'), p), p);
  }
  return slot;
}

/**
 * Положить снимок: место проверяется до хранилища (`check` — организация запроса) и ещё раз в
 * транзакции записи; объект кладётся вне транзакции (п. О-48) и удаляется, если запись не удалась.
 */
async function storeShot<T>(
  deps: ApiDeps,
  bytes: Uint8Array,
  mime: string,
  check: () => Promise<string>,
  save: (key: string) => Promise<T>,
): Promise<T> {
  const orgId = await check();
  // Ключ — в папке платформы с номером организации (политика `request_shots_same_request`, 0182).
  const key = `${platformFileKey(SHOTS, orgId)}/${randomUUID()}`;
  await deps.storage.put(key, bytes, { contentType: mime });
  try {
    return await save(key);
  } catch (err) {
    try {
      await deps.storage.delete(key);
    } catch (e) {
      deps.logger.error({ err: e }, 'запросы: снимок не удалён из хранилища');
    }
    throw err;
  }
}

/** Ссылка на снимок на 15 минут: картинка открывается в браузере, а не скачивается. */
async function shotLink(
  deps: ApiDeps,
  c: Context<AppEnv>,
  file: { storageKey: string; name: string; mime: string } | null,
) {
  if (!file) apiFail(404, 'not_found', 'Снимка нет');
  const url = await deps.storage.signedDownloadUrl(file.storageKey, {
    expiresInSeconds: SHOT_LINK_SECONDS,
    fileName: file.name,
    inline: { contentType: file.mime },
  });
  // Снимок с данными организации: переход по ссылке не запоминается — право проверяется каждый раз.
  c.header('Cache-Control', 'no-store');
  return c.redirect(url, 302);
}

/* ───────────── Организация ───────────── */

export const uploadRequestShotRoute = createRoute({
  method: 'put',
  path: '/requests/shots',
  tags: ['requests'],
  summary: 'Приложить снимок экрана к своему запросу или сообщению — картинка телом запроса',
  middleware: [requireEmployee, shotBodyLimit] as const,
  request: { query: RequestShotQuery, body },
  responses: {
    200: {
      description: 'Карточка запроса со снимком',
      content: { 'application/json': { schema: RequestCard } },
    },
    ...uploadResponses,
  },
});

export function uploadRequestShotHandler(
  deps: ApiDeps,
): RouteHandler<typeof uploadRequestShotRoute, AppEnv> {
  return async (c) => c.json(await uploadOrg(deps, c, c.req.valid('query')), 200);
}

type ShotQuery = z.infer<typeof RequestShotQuery>;

async function uploadOrg(
  deps: ApiDeps,
  c: Context<AppEnv>,
  { id, n, name }: ShotQuery,
): Promise<RequestCard> {
  const t = await serverTexts(deps);
  await refuseDemo(deps, c);
  const shot = await cleanShot(c, t);
  const viewer = viewerOf(c);
  const ctx = orgContextOf(c);
  // «Сегодня» — до транзакций: внутри них только `tx`.
  const today = todayOf(deps);
  const place = async (tx: Tx, lock: boolean) => {
    const row = await getRequestCard(tx, viewer, id, { lock });
    if (!row) apiFail(404, 'not_found', 'Запрос не найден');
    if (replyEffectAt(row, today) === 'closed')
      apiFail(409, 'request_closed', t('err.request_closed'));
    return { row, slot: await slotOf(tx, row, n, false, t) };
  };
  const card = await storeShot(
    deps,
    shot.bytes,
    shot.mime,
    async () => {
      await withOrgContext(deps.db, ctx, (tx) => place(tx, false));
      return ctx.orgId;
    },
    (storageKey) =>
      withOrgContext(deps.db, ctx, async (tx) => {
        const { row, slot } = await place(tx, true);
        await insertRequestShot(tx, row, {
          messageId: slot.messageId,
          storageKey,
          name: shotName(name, shot.mime),
          size: shot.bytes.length,
          mime: shot.mime,
        });
        return (await getRequestCard(tx, viewer, id))!;
      }),
  );
  return orgCardBody(deps, card, viewer);
}

export const requestShotRoute = createRoute({
  method: 'get',
  path: '/requests/{id}/shots/{shot}',
  tags: ['requests'],
  summary: 'Снимок экрана запроса',
  middleware: [requireEmployee] as const,
  request: { params: RequestShotParams },
  responses: {
    302: { description: 'Переход на подписанную ссылку на 15 минут' },
    404: { description: 'Запроса или снимка нет, запрос не виден', content: error },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Не сотрудник организации', content: error },
  },
});

export function requestShotHandler(deps: ApiDeps): RouteHandler<typeof requestShotRoute, AppEnv> {
  return async (c) => {
    const { id, shot } = c.req.valid('param');
    const viewer = viewerOf(c);
    const file = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const row = await getRequestCard(tx, viewer, id);
      return row ? requestShotFile(tx, id, shot) : null;
    });
    return shotLink(deps, c, file) as never;
  };
}

/* ───────────── Админка ───────────── */

export const adminUploadRequestShotRoute = createRoute({
  method: 'put',
  path: '/admin/requests/shots',
  tags: ['requests'],
  summary: 'Приложить снимок экрана к своему ответу администратора — картинка телом запроса',
  middleware: [requirePlatformAdmin, shotBodyLimit] as const,
  request: { query: RequestShotQuery, body },
  responses: {
    200: {
      description: 'Карточка запроса в Админке со снимком',
      content: { 'application/json': { schema: AdminRequestCard } },
    },
    ...uploadResponses,
  },
});

export function adminUploadRequestShotHandler(
  deps: ApiDeps,
): RouteHandler<typeof adminUploadRequestShotRoute, AppEnv> {
  return async (c) => c.json(await uploadAdmin(deps, c, c.req.valid('query')), 200);
}

async function uploadAdmin(
  deps: ApiDeps,
  c: Context<AppEnv>,
  { id, n, name }: ShotQuery,
): Promise<AdminRequestCard> {
  const t = await serverTexts(deps);
  const shot = await cleanShot(c, t);
  const adminId = c.get('session')!.userId;
  const place = async (tx: Tx, lock: boolean) => {
    const row = await adminRequestCard(tx, id, { lock });
    if (!row) apiFail(404, 'not_found', 'Запрос не найден');
    if (row.status === 'withdrawn') apiFail(409, 'request_state', t('err.request_state'));
    return { row, slot: await slotOf(tx, row, n, true, t) };
  };
  const card = await storeShot(
    deps,
    shot.bytes,
    shot.mime,
    async () => (await inRequestOrg(deps, c, id, (tx) => place(tx, false))).org.orgId,
    async (storageKey) => {
      const { result } = await inRequestOrg(deps, c, id, async (tx, org) => {
        const { row, slot } = await place(tx, true);
        await insertRequestShot(tx, row, {
          messageId: slot.messageId,
          storageKey,
          name: shotName(name, shot.mime),
          size: shot.bytes.length,
          mime: shot.mime,
        });
        return cardOut(tx, id, org, adminId);
      });
      return result;
    },
  );
  return card;
}

export const adminRequestShotRoute = createRoute({
  method: 'get',
  path: '/admin/requests/{id}/shots/{shot}',
  tags: ['requests'],
  summary: 'Снимок экрана запроса в Админке',
  middleware: [requirePlatformAdmin] as const,
  request: { params: RequestShotParams },
  responses: {
    302: { description: 'Переход на подписанную ссылку на 15 минут' },
    404: { description: 'Запроса или снимка нет', content: error },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Не администратор платформы', content: error },
  },
});

export function adminRequestShotHandler(
  deps: ApiDeps,
): RouteHandler<typeof adminRequestShotRoute, AppEnv> {
  return async (c) => {
    const { id, shot } = c.req.valid('param');
    const { result } = await inRequestOrg(deps, c, id, (tx) => requestShotFile(tx, id, shot));
    return shotLink(deps, c, result) as never;
  };
}
