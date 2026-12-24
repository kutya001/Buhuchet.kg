import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  addVideoGuest,
  clientVideoRecords,
  takeRateLimit,
  videoGuide,
  videoRecord,
  videoVisibilityOf,
  withOrgContext,
  type RateLimit,
  type Tx,
} from '@buhuchet/db';
import { isPageAddress, videoForClient } from '@buhuchet/domain';
import {
  ApiError,
  LandingVideoOpened,
  PageVideoParams,
  PageVideoSeenInput,
  PageVideoSeenOk,
  type PageVideo,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { guestGuide, videoPlay } from '../kb/video';
import { pageAccess } from './org-closed';
import { pageTokenHash } from './public';

/*
 * Видео «для контрагентов» в «Помощи» на странице контрагента (решение заказчика 24.12.2026; прототип
 * v220 `vidClient`, `vidOpen(id, {guest:true, client:true})`): список уходит вместе с открытой страницей,
 * обложка, «чем играть» и счёт просмотров — отдельно. Всё — только браузеру, где страница открыта по
 * коду: без кода, для другого видео (для сотрудников, черновика, снятого, удалённого) ответ один —
 * «Страница недоступна», 404. Просмотры — только общим числом по видео, вместе с гостями лендинга.
 */

const error = { 'application/json': { schema: ApiError } };
const json = <T>(schema: T) => ({ 'application/json': { schema } });

/**
 * Пределы — на контрагента: новый ввод кода даёт новый браузер, а контрагент один. Окон видео — 300 в час
 * (ответ с разделами и субтитрами — десятки килобайт), запусков и «досмотрел» — 60: накрутить сводку
 * Админки можно только медленно. Обложек — 600: каждая «Помощь» просит все свои; сверх предела карточка
 * рисуется без картинки.
 */
export const PAGE_VIDEO_COVER_RATE_LIMIT: RateLimit = {
  kind: 'cp_video_cover',
  max: 600,
  windowSeconds: 3600,
};
export const PAGE_VIDEO_PLAY_RATE_LIMIT: RateLimit = {
  kind: 'cp_video_play',
  max: 300,
  windowSeconds: 3600,
};
export const PAGE_VIDEO_SEEN_RATE_LIMIT: RateLimit = {
  kind: 'cp_video_seen',
  max: 60,
  windowSeconds: 3600,
};

const responses = {
  404: {
    description:
      'Страница не открыта в этом браузере (нет кода) или такого видео для контрагентов нет — одинаково',
    content: error,
  },
} as const;
const tooMany = {
  429: { description: 'Слишком много запросов у контрагента за час', content: error },
} as const;

/** Видео блока «Видео» в «Помощи»: опубликованные для контрагентов по «Порядку» и названию. */
export async function pageVideos(tx: Tx): Promise<PageVideo[]> {
  return (await clientVideoRecords(tx)).map((v) => ({
    id: v.id,
    title: v.title,
    source: v.source as PageVideo['source'],
    ytId: v.ytId,
    duration: v.duration,
    description: v.description,
    cover: v.coverKey !== null,
  }));
}

const unavailable = () =>
  apiFail(404, 'page_unavailable', 'Страница недоступна. Обратитесь к вашему бухгалтеру.');

/** Страница, открытая в этом браузере по коду, или 404. Только чтение — без кода база не меняется. */
async function openPage(
  deps: ApiDeps,
  c: Context<AppEnv>,
  { slug, inn }: { slug: string; inn: string },
) {
  c.header('Cache-Control', 'no-store');
  const token = pageTokenHash(c, deps);
  // Без cookie страницы ответ известен заранее — базу не спрашиваем.
  if (!token || !isPageAddress(slug, inn)) return unavailable();
  const state = await pageAccess(deps, slug, inn, token);
  if (state.state !== 'open') return unavailable();
  return { orgId: state.orgId, contractorId: state.contractorId };
}

/**
 * Работа с одним видео для контрагентов в контексте страницы: организация без пользователя — так
 * опубликованное видео для контрагентов отдаёт и сама база (политика `videos_client_page_read`).
 */
function withPageVideo<T>(
  deps: ApiDeps,
  orgId: string,
  id: string,
  fn: (tx: Tx, video: NonNullable<Awaited<ReturnType<typeof videoRecord>>>) => Promise<T>,
): Promise<T> {
  return withOrgContext(deps.db, { orgId, userId: null }, async (tx) => {
    const v = await videoRecord(tx, id);
    if (!v || !videoForClient(videoVisibilityOf(v))) return unavailable();
    return fn(tx, v);
  });
}

async function limited(deps: ApiDeps, limit: RateLimit, contractorId: string) {
  const take = await takeRateLimit(deps.db, limit, contractorId);
  if (!take.ok) apiFail(429, 'rate_limited', 'Слишком много запросов. Попробуйте позже.');
}

export const pageVideoCoverRoute = createRoute({
  method: 'get',
  path: '/page/{slug}/{inn}/videos/{id}/cover',
  tags: ['contractor-page'],
  summary: 'Обложка видео для контрагентов на странице контрагента (без входа)',
  request: { params: PageVideoParams },
  responses: {
    302: { description: 'Переход на подписанную ссылку на 15 минут' },
    ...responses,
    ...tooMany,
  },
});

/** Своя картинка или кадр видео; у видео YouTube без своей обложки страница рисует заставку сама. */
export function pageVideoCoverHandler(
  deps: ApiDeps,
): RouteHandler<typeof pageVideoCoverRoute, AppEnv> {
  return async (c) => {
    const { id, ...address } = c.req.valid('param');
    const { orgId, contractorId } = await openPage(deps, c, address);
    await limited(deps, PAGE_VIDEO_COVER_RATE_LIMIT, contractorId);
    const key = await withPageVideo(deps, orgId, id, (_, v) => Promise.resolve(v.coverKey));
    if (!key) return unavailable();
    const url = await deps.storage.signedDownloadUrl(key, {
      expiresInSeconds: 15 * 60,
      inline: { contentType: 'image/jpeg' },
    });
    return c.redirect(url, 302);
  };
}

export const pageVideoPlayRoute = createRoute({
  method: 'get',
  path: '/page/{slug}/{inn}/videos/{id}/play',
  tags: ['contractor-page'],
  summary: 'Чем играть видео для контрагентов (без входа)',
  request: { params: PageVideoParams },
  responses: {
    200: {
      description: 'Подписанная ссылка на файл или код YouTube, разделы и субтитры',
      content: json(LandingVideoOpened),
    },
    ...responses,
    ...tooMany,
  },
});

export function pageVideoPlayHandler(
  deps: ApiDeps,
): RouteHandler<typeof pageVideoPlayRoute, AppEnv> {
  return async (c) => {
    const { id, ...address } = c.req.valid('param');
    const { orgId, contractorId } = await openPage(deps, c, address);
    await limited(deps, PAGE_VIDEO_PLAY_RATE_LIMIT, contractorId);
    const { v, guide } = await withPageVideo(deps, orgId, id, async (tx, v) => ({
      v,
      guide: guestGuide(await videoGuide(tx, v.id)),
    }));
    const play = await videoPlay(deps, v);
    if (!play) return unavailable();
    return c.json({ play, guide }, 200);
  };
}

export const pageVideoSeenRoute = createRoute({
  method: 'post',
  path: '/page/{slug}/{inn}/videos/{id}/seen',
  tags: ['contractor-page'],
  summary: 'Контрагент запустил видео или закрыл окно — в общий счёт без имён (без входа)',
  request: {
    params: PageVideoParams,
    body: { required: true, content: json(PageVideoSeenInput) },
  },
  responses: {
    200: { description: 'Засчитано', content: json(PageVideoSeenOk) },
    400: { description: 'Не запуск и не процент от 0 до 100', content: error },
    ...responses,
    ...tooMany,
  },
});

/** Как у гостя лендинга (прототип `VGUEST`): первый запуск в окне и процент при закрытии. */
export function pageVideoSeenHandler(
  deps: ApiDeps,
): RouteHandler<typeof pageVideoSeenRoute, AppEnv> {
  return async (c) => {
    const { id, ...address } = c.req.valid('param');
    const seen = c.req.valid('json');
    const { orgId, contractorId } = await openPage(deps, c, address);
    await limited(deps, PAGE_VIDEO_SEEN_RATE_LIMIT, contractorId);
    await withPageVideo(deps, orgId, id, (tx, v) =>
      'start' in seen ? addVideoGuest(tx, v.id, true, 0) : addVideoGuest(tx, v.id, false, seen.pct),
    );
    return c.json({ ok: true as const }, 200);
  };
}
