import { randomUUID } from 'node:crypto';
import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import { orgFileKey } from '@buhuchet/adapters';
import {
  deleteSitePhotoRow,
  getOrgSite,
  insertSitePhoto,
  markSitePhotoDeleted,
  sitePhotoCount,
  sitePhotoKey,
  siteVersionSnapshots,
  siteVideoCoverKey,
  takeRateLimit,
  withOrgContext,
} from '@buhuchet/db';
import {
  imageProblem,
  imageSize,
  imageType,
  PHOTO_LINK_SECONDS,
  SITE_PHOTO_MAX_BYTES,
  SITE_PHOTO_MAX_SIDE,
  SITE_PHOTO_UPLOADS_PER_HOUR,
  SITE_PHOTOS_MAX,
  sitePhotoRefs,
  type ImageType,
  type SiteSnapLike,
} from '@buhuchet/domain';
import { SitePhoto, SitePhotoQuery, Uuid } from '@buhuchet/shared';
import { bodyLimit } from 'hono/body-limit';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { requirePermission } from '../../middleware/access';
import {
  dropSiteFiles,
  error,
  inSite,
  lockedSite,
  ownSiteKey,
  SITE_PHOTO_SECTION,
  siteFail,
} from './common';

/*
 * Полка «Фото сайта» (доработки 20.12.2026, сайт П4; прототип `sitePhotoUpload`, `sitePhotoCropDlg`,
 * `sitePhotosDlg`): общая для всех блоков, до 60 фото, не больше 30 загрузок в час. Браузер проверяет
 * исходник (до 10 МБ, тип по первым байтам, HEIC — если браузер его читает), обрезает под форму блока и
 * уменьшает до 1 920 точек; сервер ещё раз проверяет готовое фото по содержимому и размеру.
 * Фото в память организации и «Файловый менеджер» не входят (прототип: «память организации не занимают»).
 */

/** Путь загрузки фото: общий предел тела API (1 МиБ) заменён своим — 4 МБ. */
export const SITE_PHOTO_UPLOAD_PATH = '/api/org/site/photos';

const SITE_PHOTO_RATE = {
  kind: 'site_photo',
  max: SITE_PHOTO_UPLOADS_PER_HOUR,
  windowSeconds: 3600,
} as const;

const photoBodyLimit = bodyLimit({
  maxSize: SITE_PHOTO_MAX_BYTES,
  onError: (c) =>
    c.json(
      {
        error: {
          code: 'photo_too_large',
          message: 'Фото больше 4 МБ после обрезки: выберите его заново',
        },
      },
      413,
    ),
});

const image = { schema: z.string().openapi({ format: 'binary' }) };
const auth = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Нет права или функция выключена', content: error },
};

export const sitePhotoUploadRoute = createRoute({
  method: 'put',
  path: '/org/site/photos',
  tags: ['site'],
  summary: 'Загрузить фото на полку «Фото сайта» — JPG, PNG или WEBP до 4 МБ телом запроса',
  middleware: [requirePermission('siteEdit'), photoBodyLimit] as const,
  request: {
    query: SitePhotoQuery,
    body: {
      required: true,
      content: { 'image/jpeg': image, 'image/png': image, 'image/webp': image },
    },
  },
  responses: {
    200: { description: 'Фото на полке', content: { 'application/json': { schema: SitePhoto } } },
    400: { description: 'Не фото или больше 60 фото', content: error },
    ...auth,
    404: { description: 'Сайта ещё нет: сначала открыть вкладку «Сайт»', content: error },
    413: { description: 'Больше 4 МБ', content: error },
    429: { description: 'Больше 30 загрузок в час', content: error },
  },
});

export function sitePhotoUploadHandler(
  deps: ApiDeps,
): RouteHandler<typeof sitePhotoUploadRoute, AppEnv> {
  return async (c) => {
    const { shape } = c.req.valid('query');
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const problem = imageProblem(bytes, {
      types: ['image/jpeg', 'image/png', 'image/webp'],
      maxBytes: SITE_PHOTO_MAX_BYTES,
      maxSide: SITE_PHOTO_MAX_SIDE,
    });
    if (problem === 'too_large') siteFail(413, 'photo_too_large');
    if (problem === 'side') siteFail(400, 'photo_side');
    if (problem) siteFail(400, 'photo_type');
    // Функция, право и предел 60 — до файла в хранилище; предел частоты — на организацию.
    const ctx = await inSite(deps, c, async (tx, ctx) => {
      if ((await sitePhotoCount(tx)) >= SITE_PHOTOS_MAX) siteFail(400, 'photo_max');
      return ctx;
    });
    const slot = await takeRateLimit(deps.db, SITE_PHOTO_RATE, ctx.orgId);
    if (!slot.ok) siteFail(429, 'photo_rate');
    const size = imageSize(bytes)!;
    const id = randomUUID();
    const type = imageType(bytes)!;
    const key = orgFileKey(ctx.orgId, SITE_PHOTO_SECTION, siteFileId(id, type));
    await deps.storage.put(key, bytes, { contentType: type });
    try {
      await withOrgContext(deps.db, ctx, async (tx) => {
        // Строка сайта под замком (сайта нет — 404): две загрузки одновременно не проходят предел 60 обе.
        await lockedSite(tx);
        if ((await sitePhotoCount(tx)) >= SITE_PHOTOS_MAX) siteFail(400, 'photo_max');
        await insertSitePhoto(tx, {
          id,
          storageKey: key,
          shape,
          width: size.w,
          height: size.h,
          bytes: bytes.length,
        });
      });
    } catch (err) {
      await dropSiteFiles(deps, ctx.orgId, [key]);
      throw err;
    }
    return c.json({ id, shape, width: size.w, height: size.h }, 200);
  };
}

const IdParam = z.object({ id: Uuid });

export const sitePhotoDeleteRoute = createRoute({
  method: 'delete',
  path: '/org/site/photos/{id}',
  tags: ['site'],
  summary: 'Удалить фото с полки: из черновика сразу, с опубликованного сайта — после публикации',
  middleware: [requirePermission('siteEdit')] as const,
  request: { params: IdParam },
  responses: {
    204: { description: 'Фото убрано с полки' },
    ...auth,
    404: { description: 'Такого фото нет', content: error },
  },
});

/**
 * «Удалить фото с полки?» (прототип `sitePhotosDlg`): ссылки из черновика редактор уже убрал сохранением;
 * фото, которое ещё показывает опубликованный сайт или нужно версии «Истории», остаётся до публикации,
 * иначе удаляется сразу вместе с файлом.
 */
export function sitePhotoDeleteHandler(
  deps: ApiDeps,
): RouteHandler<typeof sitePhotoDeleteRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { key, orgId } = await inSite(deps, c, async (tx, ctx) => {
      const row = await getOrgSite(tx, { lock: true });
      const versions = await siteVersionSnapshots(tx);
      const used = [row?.published ?? null, ...versions].some(
        (s) => s && sitePhotoRefs(s as unknown as SiteSnapLike).has(id),
      );
      if (used) {
        if (!(await markSitePhotoDeleted(tx, id))) siteFail(404, 'photo_none');
        return { key: null, orgId: ctx.orgId };
      }
      const key = await deleteSitePhotoRow(tx, id);
      if (!key) siteFail(404, 'photo_none');
      return { key, orgId: ctx.orgId };
    });
    if (key) await dropSiteFiles(deps, orgId, [key]);
    return c.body(null, 204);
  };
}

/** Имя файла в хранилище: тип картинки — в конце имени (JPEG — без него), чтобы выдать её с верным типом. */
const siteFileId = (id: string, type: ImageType) =>
  type === 'image/png' ? `${id}-png` : type === 'image/webp' ? `${id}-webp` : id;
const keyType = (key: string): ImageType =>
  key.endsWith('-png') ? 'image/png' : key.endsWith('-webp') ? 'image/webp' : 'image/jpeg';

/** Переход на подписанную ссылку картинки (15 минут); браузер держит адрес 10 минут. */
export async function redirectToFile(
  deps: ApiDeps,
  c: Context<AppEnv>,
  key: string,
  cache: 'private' | 'public',
  inline = true,
) {
  // Логотип организации тип в ключе не хранит: он идёт вложением — в <img> показывается, отдельно скачивается.
  const url = await deps.storage.signedDownloadUrl(key, {
    expiresInSeconds: PHOTO_LINK_SECONDS,
    ...(inline ? { inline: { contentType: keyType(key) } } : {}),
  });
  c.header('cache-control', `${cache}, max-age=600`);
  return c.redirect(url, 302);
}

export const sitePhotoGetRoute = createRoute({
  method: 'get',
  path: '/org/site/photos/{id}',
  tags: ['site'],
  summary: 'Фото полки для редактора: переход на подписанную ссылку на 15 минут',
  middleware: [requirePermission('siteEdit')] as const,
  request: { params: IdParam },
  responses: {
    302: { description: 'Переход на картинку' },
    ...auth,
    404: { description: 'Такого фото нет', content: error },
  },
});

export function sitePhotoGetHandler(deps: ApiDeps): RouteHandler<typeof sitePhotoGetRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { key, orgId } = await inSite(deps, c, async (tx, ctx) => ({
      key: await sitePhotoKey(tx, id),
      orgId: ctx.orgId,
    }));
    if (!ownSiteKey(key, orgId)) siteFail(404, 'photo_none');
    return redirectToFile(deps, c, key, 'private');
  };
}

export const siteCoverGetRoute = createRoute({
  method: 'get',
  path: '/org/site/yt/{vid}',
  tags: ['site'],
  summary: 'Обложка ролика YouTube для редактора: переход на подписанную ссылку',
  middleware: [requirePermission('siteEdit')] as const,
  request: { params: z.object({ vid: z.string().regex(/^[A-Za-z0-9_-]{11}$/) }) },
  responses: {
    302: { description: 'Переход на картинку' },
    ...auth,
    404: { description: 'Обложки нет', content: error },
  },
});

export function siteCoverGetHandler(deps: ApiDeps): RouteHandler<typeof siteCoverGetRoute, AppEnv> {
  return async (c) => {
    const { vid } = c.req.valid('param');
    const { key, orgId } = await inSite(deps, c, async (tx, ctx) => ({
      key: await siteVideoCoverKey(tx, vid),
      orgId: ctx.orgId,
    }));
    if (!ownSiteKey(key, orgId)) siteFail(404, 'photo_none');
    return redirectToFile(deps, c, key, 'private');
  };
}
