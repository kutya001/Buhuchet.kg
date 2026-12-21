import { randomUUID } from 'node:crypto';
import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import { orgFileKey } from '@buhuchet/adapters';
import {
  employeePhotoKey,
  getEmployee,
  insertBellRows,
  lockEmployeePhoto,
  profileAskList,
  schema,
  staffPhotoCounts,
  updateWithHistory,
  withOrgContext,
  writeHistory,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  PHOTO_LINK_SECONDS,
  PHOTO_MAX_BYTES,
  PHOTO_MESSAGES,
  photoProblem,
  profileAskKey,
  RecordNotFoundError,
} from '@buhuchet/domain';
import { PhotoAskInfo, PhotoAskSent, PhotoSaved, Uuid } from '@buhuchet/shared';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiError, apiFail, versionedSaveResponses } from '../../errors';
import { orgContextOf, requireEmployee, requirePermission } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import { error } from './employees';

/*
 * Фото профиля сотрудника (доработки 20.12.2026, П6; прототип v214 modules/profile.js `pfPhotoPick`,
 * `pfPhotoDel`, `pfAskDlg`). Загружает и убирает своё фото сам сотрудник в «Мой профиль»; чужое фото
 * убирает тот, у кого право «Сотрудники и роли» (загрузить за другого нельзя). Файл — в хранилище под
 * новым ключом org/<org_id>/employee-photo/<id>, ключ — в сотруднике с историей и версией (сам ключ в
 * историю не пишется). Картинку видят коллеги по организации: по подписанной ссылке на 15 минут.
 */

const { employees } = schema;

/** Ключ хранилища в историю не пишется — только факт смены фото. */
const PHOTO_HISTORY_SECRET = ['photoKey'];

const PHOTO_SECTION = 'employee-photo';

/** Ключ лежит в папке фото этой организации: ошибочный ключ не откроет и не сотрёт чужой файл. */
export function ownPhotoKey(key: string | null | undefined, orgId: string): key is string {
  return !!key && key.startsWith(`org/${orgId}/${PHOTO_SECTION}/`);
}

const tooLarge = () => apiError('photo_too_large', PHOTO_MESSAGES.photo_too_large);

const photoBodyLimit = bodyLimit({
  maxSize: PHOTO_MAX_BYTES,
  onError: (c) => c.json(tooLarge(), 413),
});

const VersionQuery = z.object({ version: z.coerce.number().int().nonnegative() });
const IdParam = z.object({ id: Uuid });
/** Метка версии в адресе (`?v=`) — только для кэша браузера, сервер её не читает. */
const PhotoQuery = z.object({ v: z.string().max(40).optional() });

/** Удалить файл из хранилища, не роняя метод: запись в базе уже верная, лишний файл не опасен. */
async function dropFile(deps: ApiDeps, key: string): Promise<void> {
  try {
    await deps.storage.delete(key);
  } catch (err) {
    deps.logger.error({ err }, 'фото профиля: не удалось удалить файл из хранилища');
  }
}

/** Сотрудник вошедшего (не администратор платформы — его отсекает `requireEmployee`). */
function ownEmployeeId(c: Context<AppEnv>): string {
  const employeeId = c.get('session')?.employeeId;
  if (!employeeId) apiFail(403, 'forbidden', 'Нет права на это действие');
  return employeeId;
}

/** Метка версии фото для ответа — та же, что в списке и карточке (`Employee.photo`). */
async function savedOf(tx: Tx, id: string): Promise<z.infer<typeof PhotoSaved>> {
  const e = await getEmployee(tx, id);
  if (!e) throw new RecordNotFoundError('employee', id);
  return { photo: e.photo, version: e.version };
}

/**
 * Поставить или стереть ключ фото с историей и версией (null — текущая версия, своё фото); ответ —
 * прежний ключ (его файл удаляется после сохранения) и новая метка.
 */
async function setPhotoKey(
  deps: ApiDeps,
  c: Context<AppEnv>,
  id: string,
  version: number | null,
  key: string | null,
) {
  return withOrgContext(deps.db, orgContextOf(c), async (tx) => {
    const before = await lockEmployeePhoto(tx, id);
    if (!before) throw new RecordNotFoundError('employee', id);
    if (!key && !before.photoKey) apiFail(404, 'photo_none', PHOTO_MESSAGES.photo_none);
    await updateWithHistory(tx, {
      table: employees,
      entity: 'employee',
      id,
      // Своё фото — по текущей версии, как отображаемое имя: окно «Мой профиль» версию не держит.
      version: version ?? before.version,
      patch: { photoKey: key },
      secretFields: PHOTO_HISTORY_SECRET,
    });
    return { previous: before.photoKey, saved: await savedOf(tx, id) };
  });
}

const savedResponses = {
  200: {
    description: 'Метка версии фото и версия сотрудника',
    content: { 'application/json': { schema: PhotoSaved } },
  },
  401: { description: 'Нет входа', content: error },
  ...versionedSaveResponses,
};

export const uploadOwnPhotoRoute = createRoute({
  method: 'put',
  path: '/profile/photo',
  tags: ['staff'],
  summary:
    '«Мой профиль»: загрузить или заменить своё фото — JPEG 512 × 512 до 512 КБ телом запроса',
  middleware: [requireEmployee, photoBodyLimit] as const,
  request: {
    body: {
      required: true,
      content: { 'image/jpeg': { schema: z.string().openapi({ format: 'binary' }) } },
    },
  },
  responses: {
    ...savedResponses,
    400: { description: 'Не JPEG', content: error },
    403: { description: 'Не сотрудник организации (администратор платформы)', content: error },
    413: { description: 'Фото больше 512 КБ', content: error },
  },
});

/**
 * «Загрузить фото» / «Заменить фото» (прототип `pfPhotoPick`): браузер уже вырезал квадрат по центру и
 * сжал его до 512 × 512 JPEG; сервер проверяет размер и тип по содержимому, кладёт файл под новым ключом
 * и записывает ключ; прежний файл удаляется после сохранения, а при ошибке сохранения — новый.
 */
export function uploadOwnPhotoHandler(
  deps: ApiDeps,
): RouteHandler<typeof uploadOwnPhotoRoute, AppEnv> {
  return async (c) => {
    const id = ownEmployeeId(c);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const problem = photoProblem(bytes);
    if (problem === 'photo_too_large') return c.json(tooLarge(), 413);
    if (problem) return c.json(apiError(problem, PHOTO_MESSAGES[problem]), 400);
    const { orgId } = orgContextOf(c);
    const key = orgFileKey(orgId, PHOTO_SECTION, randomUUID());
    await deps.storage.put(key, bytes, { contentType: 'image/jpeg' });
    let result: Awaited<ReturnType<typeof setPhotoKey>>;
    try {
      result = await setPhotoKey(deps, c, id, null, key);
    } catch (err) {
      await dropFile(deps, key);
      throw err;
    }
    if (ownPhotoKey(result.previous, orgId)) await dropFile(deps, result.previous);
    return c.json(result.saved, 200);
  };
}

export const deleteOwnPhotoRoute = createRoute({
  method: 'delete',
  path: '/profile/photo',
  tags: ['staff'],
  summary: '«Мой профиль»: убрать своё фото',
  middleware: [requireEmployee] as const,
  responses: {
    ...savedResponses,
    403: { description: 'Не сотрудник организации (администратор платформы)', content: error },
  },
});

/** «Убрать фото» в «Мой профиль» (прототип `pfPhotoDel`, своё): вместо фото снова инициалы. */
export function deleteOwnPhotoHandler(
  deps: ApiDeps,
): RouteHandler<typeof deleteOwnPhotoRoute, AppEnv> {
  return async (c) => {
    const id = ownEmployeeId(c);
    const { previous, saved } = await setPhotoKey(deps, c, id, null, null);
    if (ownPhotoKey(previous, orgContextOf(c).orgId)) await dropFile(deps, previous);
    return c.json(saved, 200);
  };
}

export const deleteEmployeePhotoRoute = createRoute({
  method: 'delete',
  path: '/staff/{id}/photo',
  tags: ['staff'],
  summary: 'Карточка сотрудника: убрать его фото профиля',
  middleware: [requirePermission('staff')] as const,
  request: { params: IdParam, query: VersionQuery },
  responses: {
    ...savedResponses,
    403: { description: 'Нет права «Сотрудники и роли»', content: error },
  },
});

/**
 * «Убрать фото» в карточке сотрудника (прототип `pfPhotoDel`, чужое; кнопка — с правом «Сотрудники и
 * роли»): сотрудник увидит инициалы, загрузить фото за него нельзя; кто убрал — в истории сотрудника.
 */
export function deleteEmployeePhotoHandler(
  deps: ApiDeps,
): RouteHandler<typeof deleteEmployeePhotoRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version } = c.req.valid('query');
    const { previous, saved } = await setPhotoKey(deps, c, id, version, null);
    if (ownPhotoKey(previous, orgContextOf(c).orgId)) await dropFile(deps, previous);
    return c.json(saved, 200);
  };
}

export const employeePhotoRoute = createRoute({
  method: 'get',
  path: '/staff/{id}/photo',
  tags: ['staff'],
  summary: 'Фото профиля сотрудника: переход на подписанную ссылку на 15 минут',
  middleware: [requireEmployee] as const,
  request: { params: IdParam, query: PhotoQuery },
  responses: {
    302: { description: 'Переход на подписанную ссылку на картинку' },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Не сотрудник организации', content: error },
    404: { description: 'Фото нет или сотрудник другой организации', content: error },
  },
});

/**
 * Фото видят коллеги (прототип: «Фото видят коллеги»): любой сотрудник организации — переход на
 * подписанную ссылку на 15 минут. Адрес с меткой версии (`?v=`) браузер держит 10 минут: новое фото —
 * новая метка и новый адрес.
 */
export function employeePhotoHandler(
  deps: ApiDeps,
): RouteHandler<typeof employeePhotoRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const ctx = orgContextOf(c);
    const key = await withOrgContext(deps.db, ctx, (tx) => employeePhotoKey(tx, id));
    if (!ownPhotoKey(key, ctx.orgId)) {
      return c.json(apiError('photo_none', PHOTO_MESSAGES.photo_none), 404);
    }
    const url = await deps.storage.signedDownloadUrl(key, {
      expiresInSeconds: PHOTO_LINK_SECONDS,
      inline: { contentType: 'image/jpeg' },
    });
    c.header('cache-control', 'private, max-age=600');
    return c.redirect(url, 302);
  };
}

/** «Попросить дополнить профиль» — только владельцу организации (прототип `pfAskOk`). */
function requireOwner(c: Context<AppEnv>) {
  const access = c.get('access');
  if (!access?.subject.isOwner) apiFail(403, 'forbidden', 'Нет права на это действие');
  return access;
}

export const photoAskInfoRoute = createRoute({
  method: 'get',
  path: '/staff/photo-ask',
  tags: ['staff'],
  summary: '«Фото профиля есть у N из M сотрудников» и кому придёт просьба',
  middleware: [requireEmployee] as const,
  responses: {
    200: {
      description: 'Действующих сотрудников, с фото и без фото (кроме владельца)',
      content: { 'application/json': { schema: PhotoAskInfo } },
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Не владелец организации', content: error },
  },
});

/** Плашка над списком «Сотрудники» и окно подтверждения просьбы (прототип renderStaff, `pfAskDlg`). */
export function photoAskInfoHandler(deps: ApiDeps): RouteHandler<typeof photoAskInfoRoute, AppEnv> {
  return async (c) => {
    const access = requireOwner(c);
    const out = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const [counts, list] = await Promise.all([
        staffPhotoCounts(tx),
        profileAskList(tx, access.subject.employeeId),
      ]);
      return {
        ...counts,
        missing: list.map((e) => ({ id: e.employeeId, shortName: e.shortName })),
      };
    });
    return c.json(out, 200);
  };
}

export const photoAskRoute = createRoute({
  method: 'post',
  path: '/staff/photo-ask',
  tags: ['staff'],
  summary: '«Попросить дополнить профиль»: строка в колокольчик сотрудникам без фото, раз в день',
  middleware: [requireEmployee] as const,
  responses: {
    200: {
      description: 'Скольким сотрудникам строка пришла сейчас (0 — сегодня уже просили)',
      content: { 'application/json': { schema: PhotoAskSent } },
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Не владелец организации', content: error },
  },
});

/**
 * «Попросить дополнить профиль» (прототип `pfAskDlg`): каждому действующему сотруднику без фото, кроме
 * владельца, — строка «Дополните профиль: добавьте фото. Просит <имя>» в колокольчик, она открывает «Мой
 * профиль»; ключ события — на день по Бишкеку, повтор в тот же день не кладётся. Сколько пришло — в
 * историю организации.
 */
export function photoAskHandler(deps: ApiDeps): RouteHandler<typeof photoAskRoute, AppEnv> {
  return async (c) => {
    const access = requireOwner(c);
    const t = await serverTexts(deps);
    const now = deps.clock.now();
    const today = bishkekDate(now);
    const ctx = orgContextOf(c);
    const sent = await withOrgContext(deps.db, ctx, async (tx) => {
      const list = await profileAskList(tx, access.subject.employeeId);
      const text = t('bell.line.profile_ask').replace('{name}', access.shortName);
      const n = await insertBellRows(
        tx,
        list.map((e) => ({
          userId: e.userId,
          kind: 'other' as const,
          event: 'profile_ask',
          targetKind: 'profile',
          targetId: e.employeeId,
          contractorId: null,
          need: null,
          text,
          eventKey: profileAskKey(today),
        })),
        now,
      );
      if (n > 0) {
        await writeHistory(tx, {
          entity: 'organization',
          entityId: ctx.orgId,
          action: 'update',
          changes: [{ field: 'profileAsk', to: n }],
        });
      }
      return n;
    });
    return c.json({ sent }, 200);
  };
}
