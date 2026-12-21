import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  messageTemplates,
  siteComplaintAdd,
  siteEmployeePhotoKey,
  siteMapRows,
  sitePhotoKey,
  sitePhotoShapes,
  sitePublic,
  siteVideoCoverKey,
  siteVideoCovers,
  takeRateLimit,
  withOrgContext,
  type SitePublicRow,
} from '@buhuchet/db';
import {
  botTemplate,
  fillTemplate,
  SITE_COMPLAINTS_PER_HOUR,
  siteButtonInput,
  siteButtonProblem,
  sitePhotoRefs,
  siteYoutubeId,
  type SiteButtonKind,
  type SiteButtonLike,
  type SiteSnapLike,
} from '@buhuchet/domain';
import { SiteComplaintBody, SitePublicPage, Uuid } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { clientIpSubject } from '../../client-ip';
import { apiError } from '../../errors';
import { serverTexts } from '../l10n/texts';
import { ownLogoKey } from '../org/logo-link';
import { ownPhotoKey } from '../staff/photo';
import { error, fileToken, ownSiteKey, siteFail, siteToday, snapshotVideoIds } from './common';
import { redirectToFile } from './photos';

/*
 * Сайт без входа (доработки 20.12.2026, сайт П1, П2, П7; прототип site-public.js): по адресу
 * www.buhuchet.kg/<адрес> — только опубликованная копия. Черновик, снятый, выключенная функция,
 * заблокированная организация и подписка, кончившаяся больше 30 дней назад, — одинаково «Страница не
 * найдена» (`app.site_public`). Картинки — только те, на которые ссылается опубликованная копия. В ответ
 * не попадают номера сотрудников, их телефон, логин и Telegram; телефон, почта и адрес организации —
 * только если их показывает кнопка или блок сайта.
 */

const SlugParam = z.object({ slug: z.string().min(1).max(64) });
const notFound = () => apiError('not_found', 'Страница не найдена');
const nf = { 404: { description: 'Страница не найдена', content: error } };

type Item = Record<string, unknown>;
type Block = Item & { k: string; id: string; items?: Item[] };

async function visible(deps: ApiDeps, slug: string): Promise<SitePublicRow | null> {
  return sitePublic(deps.db, slug, siteToday(deps));
}

const orgCtx = (orgId: string) => ({ orgId, userId: null });

export const sitePageRoute = createRoute({
  method: 'get',
  path: '/site/{slug}',
  tags: ['site'],
  summary: 'Опубликованный сайт организации для посетителя (без входа)',
  request: { params: SlugParam },
  responses: {
    200: {
      description: 'Опубликованная копия и данные «Основного», которые она показывает',
      content: { 'application/json': { schema: SitePublicPage } },
    },
    ...nf,
  },
});

export function sitePageHandler(deps: ApiDeps): RouteHandler<typeof sitePageRoute, AppEnv> {
  return async (c) => {
    const { slug } = c.req.valid('param');
    const site = await visible(deps, slug);
    if (!site) return c.json(notFound(), 404);
    const snap = structuredClone(site.published) as Item & { blocks: Block[]; btns: Item[] };
    // «Команда»: у карточки из «Сотрудников» без своего фото — фото профиля, пока не выключено (v214 П6).
    const empIds: string[] = [];
    for (const b of snap.blocks) {
      if (b.k !== 'team' || !Array.isArray(b.items)) continue;
      for (const x of b.items) {
        if (typeof x.emp === 'string' && x.profPh !== false && !x.photo) empIds.push(x.emp);
      }
    }
    const videoIds = snapshotVideoIds(snap);
    const refs = [...sitePhotoRefs(snap as unknown as SiteSnapLike)];
    const { photos, covers, shapes } = await withOrgContext(
      deps.db,
      orgCtx(site.orgId),
      async (tx) => {
        const photos = new Set<string>();
        for (const id of new Set(empIds)) {
          if (ownPhotoKey(await siteEmployeePhotoKey(tx, id), site.orgId)) photos.add(id);
        }
        return {
          photos,
          covers: await siteVideoCovers(tx, videoIds),
          shapes: await sitePhotoShapes(tx, refs),
        };
      },
    );
    for (const b of snap.blocks) {
      if (b.k !== 'team' || !Array.isArray(b.items)) continue;
      b.items = b.items.map(({ emp, profPh, ...rest }) => ({
        ...rest,
        empPh: typeof emp === 'string' && profPh !== false && !rest.photo && photos.has(emp),
      }));
    }
    // Скрытые кнопки и кнопки с неверным своим значением (не https, «javascript:», чужая сеть) экран и так
    // не показывает (`siteButtonHref`) — в ответ посетителю они не попадают вовсе.
    const facts = {
      name: site.name,
      head: null,
      phone: site.phone,
      email: site.email,
      address: null,
      cppage: false,
    };
    snap.btns = snap.btns.filter(
      (b) => b.off !== true && !siteButtonProblem(b as unknown as SiteButtonLike, facts),
    );
    // Так же ролик: экран встраивает только YouTube по номеру ролика, чужая ссылка посетителю не уходит.
    for (const b of snap.blocks) {
      if (b.k === 'video' && Array.isArray(b.items)) {
        b.items = b.items.filter((x) => typeof x.url === 'string' && !!siteYoutubeId(x.url));
      }
    }
    const btns = snap.btns.filter((b) => b.org === true);
    const usesPhone = btns.some((b) => siteButtonInput(b.k as SiteButtonKind) === 'phone');
    const usesMail = btns.some((b) => b.k === 'mail');
    const usesAddress = snap.blocks.some(
      (b) => !b.hide && ((b.k === 'map' && b.own !== true) || b.k === 'contacts'),
    );
    return c.json(
      {
        org: {
          name: site.name,
          slug,
          phone: usesPhone ? site.phone : null,
          email: usesMail ? site.email : null,
          address: usesAddress ? site.address : null,
          logo: fileToken(site.logoKey),
          cppage: site.cppage,
        },
        snap,
        formsOff: site.formsOff,
        searchOn: site.searchOn,
        publishedAt: site.publishedAt.toISOString(),
        covers: [...covers],
        shapes,
      },
      200,
    );
  };
}

const file = { 302: { description: 'Переход на картинку' }, ...nf };

export const sitePagePhotoRoute = createRoute({
  method: 'get',
  path: '/site/{slug}/photo/{id}',
  tags: ['site'],
  summary: 'Фото опубликованного сайта (только из опубликованной копии)',
  request: { params: SlugParam.extend({ id: Uuid }) },
  responses: file,
});

export function sitePagePhotoHandler(
  deps: ApiDeps,
): RouteHandler<typeof sitePagePhotoRoute, AppEnv> {
  return async (c) => {
    const { slug, id } = c.req.valid('param');
    const site = await visible(deps, slug);
    if (!site || !sitePhotoRefs(site.published as unknown as SiteSnapLike).has(id)) {
      return c.json(notFound(), 404);
    }
    const key = await withOrgContext(deps.db, orgCtx(site.orgId), (tx) => sitePhotoKey(tx, id));
    if (!ownSiteKey(key, site.orgId)) return c.json(notFound(), 404);
    return redirectToFile(deps, c, key, 'public');
  };
}

export const sitePageLogoRoute = createRoute({
  method: 'get',
  path: '/site/{slug}/logo',
  tags: ['site'],
  summary: 'Логотип организации на её опубликованном сайте',
  request: { params: SlugParam },
  responses: file,
});

export function sitePageLogoHandler(deps: ApiDeps): RouteHandler<typeof sitePageLogoRoute, AppEnv> {
  return async (c) => {
    const { slug } = c.req.valid('param');
    const site = await visible(deps, slug);
    if (!site || !ownLogoKey(site.logoKey, site.orgId)) return c.json(notFound(), 404);
    return redirectToFile(deps, c, site.logoKey, 'public', false);
  };
}

export const sitePageTeamRoute = createRoute({
  method: 'get',
  path: '/site/{slug}/team/{block}/{i}',
  tags: ['site'],
  summary: 'Фото профиля сотрудника в карточке «Команды» опубликованного сайта',
  request: {
    params: SlugParam.extend({
      block: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
      i: z.coerce.number().int().min(0).max(99),
    }),
  },
  responses: file,
});

/**
 * Фото профиля в «Команде» (мини П6): карточка выбрана из «Сотрудников», своего фото у неё нет и фото
 * профиля не выключено — фото действующего сотрудника. Номер сотрудника посетитель не видит: адрес — по
 * блоку и месту карточки.
 */
export function sitePageTeamHandler(deps: ApiDeps): RouteHandler<typeof sitePageTeamRoute, AppEnv> {
  return async (c) => {
    const { slug, block, i } = c.req.valid('param');
    const site = await visible(deps, slug);
    const blocks = (site?.published.blocks ?? []) as Block[];
    const item = blocks.find((b) => b.id === block && b.k === 'team')?.items?.[i];
    if (!site || !item || typeof item.emp !== 'string' || item.profPh === false || item.photo) {
      return c.json(notFound(), 404);
    }
    const emp = item.emp;
    const key = await withOrgContext(deps.db, orgCtx(site.orgId), (tx) =>
      siteEmployeePhotoKey(tx, emp),
    );
    if (!ownPhotoKey(key, site.orgId)) return c.json(notFound(), 404);
    return redirectToFile(deps, c, key, 'public');
  };
}

export const sitePageCoverRoute = createRoute({
  method: 'get',
  path: '/site/{slug}/yt/{vid}',
  tags: ['site'],
  summary: 'Обложка ролика YouTube опубликованного сайта (хранится у платформы)',
  request: { params: SlugParam.extend({ vid: z.string().regex(/^[A-Za-z0-9_-]{11}$/) }) },
  responses: file,
});

export function sitePageCoverHandler(
  deps: ApiDeps,
): RouteHandler<typeof sitePageCoverRoute, AppEnv> {
  return async (c) => {
    const { slug, vid } = c.req.valid('param');
    const site = await visible(deps, slug);
    if (!site || !snapshotVideoIds(site.published).includes(vid)) return c.json(notFound(), 404);
    const key = await withOrgContext(deps.db, orgCtx(site.orgId), (tx) =>
      siteVideoCoverKey(tx, vid),
    );
    if (!ownSiteKey(key, site.orgId)) return c.json(notFound(), 404);
    return redirectToFile(deps, c, key, 'public');
  };
}

const SITE_COMPLAINT_RATE = {
  kind: 'site_complaint',
  max: SITE_COMPLAINTS_PER_HOUR,
  windowSeconds: 3600,
} as const;

export const siteComplaintRoute = createRoute({
  method: 'post',
  path: '/site/{slug}/complaint',
  tags: ['site'],
  summary: '«Пожаловаться» на сайт: администраторам платформы в Админку, Telegram и колокольчик',
  request: {
    params: SlugParam,
    body: { required: true, content: { 'application/json': { schema: SiteComplaintBody } } },
  },
  responses: {
    200: {
      description: 'Жалоба принята',
      content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } },
    },
    400: { description: 'Неверная причина или текст длиннее 1 000 знаков', content: error },
    ...nf,
    429: { description: 'Больше 3 жалоб в час с адреса', content: error },
  },
});

/**
 * «Пожаловаться» (прототип `siteReportDlg`): причина из списка, текст до 1 000 знаков, не больше 3 в час с
 * адреса; заполненное поле-ловушка — ответ «принято» без записи (робот не узнаёт, что его отсеяли).
 */
export function siteComplaintHandler(
  deps: ApiDeps,
): RouteHandler<typeof siteComplaintRoute, AppEnv> {
  return async (c) => {
    const { slug } = c.req.valid('param');
    const body = c.req.valid('json');
    if (body.website) return c.json({ ok: true as const }, 200);
    const subject = clientIpSubject(c, deps, 'site_complaint');
    const site = await visible(deps, slug);
    if (!site) return c.json(notFound(), 404);
    const slot = await takeRateLimit(deps.db, SITE_COMPLAINT_RATE, subject);
    if (!slot.ok) siteFail(429, 'complaint_rate');
    const [templates, t] = await Promise.all([messageTemplates(deps.db), serverTexts(deps)]);
    const text = fillTemplate(botTemplate('tgSiteComplaint', templates.tgSiteComplaint), {
      организация: site.name,
      причина: t(`site.cmp.why.${body.reason}`),
    });
    const saved = await siteComplaintAdd(deps.db, {
      slug,
      reason: body.reason,
      body: body.text,
      ipHash: subject,
      today: siteToday(deps),
      tgText: deps.telegram ? text : '',
      bellText: text,
      now: deps.clock.now(),
    });
    if (!saved) return c.json(notFound(), 404);
    return c.json({ ok: true as const }, 200);
  };
}

const SiteMapBody = z.object({
  sites: z.array(z.object({ slug: z.string(), publishedAt: z.string() })),
});

export const siteMapRoute = createRoute({
  method: 'get',
  path: '/site-map',
  tags: ['site'],
  summary: 'Карта сайта для поисковиков: опубликованные сайты с «Показывать в поиске»',
  responses: {
    200: { description: 'Адреса сайтов', content: { 'application/json': { schema: SiteMapBody } } },
  },
});

export function siteMapHandler(deps: ApiDeps): RouteHandler<typeof siteMapRoute, AppEnv> {
  return async (c) => {
    const rows = await siteMapRows(deps.db, siteToday(deps));
    return c.json(
      { sites: rows.map((r) => ({ slug: r.slug, publishedAt: r.publishedAt.toISOString() })) },
      200,
    );
  };
}
