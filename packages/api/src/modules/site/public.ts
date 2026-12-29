import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  messageTemplates,
  phoneCodes,
  siteAppealAdd,
  siteComplaintAdd,
  siteEmployeePhotoKeys,
  siteMapRows,
  siteMoved,
  sitePhotoKey,
  sitePhotoShapes,
  sitePublic,
  siteVideoCoverKey,
  siteVideoCovers,
  siteViewAdd,
  takeRateLimit,
  withOrgContext,
  type SitePublicRow,
} from '@buhuchet/db';
import {
  botTemplate,
  fillTemplate,
  formatPhone,
  phoneProblem,
  SITE_APPEALS_IP_PER_HOUR,
  SITE_APPEALS_SITE_PER_HOUR,
  SITE_COMPLAINTS_ALL_PER_HOUR,
  SITE_COMPLAINTS_PER_HOUR,
  SITE_COMPLAINTS_SITE_PER_HOUR,
  siteButtonInput,
  siteButtonProblem,
  siteButtonValue,
  sitePhotoRefs,
  siteServiceNames,
  siteUrlProblem,
  siteWriteKinds,
  siteYoutubeId,
  type SiteButtonKind,
  type SiteButtonLike,
  type SiteSnapLike,
} from '@buhuchet/domain';
import {
  SiteAppealBody,
  SiteComplaintBody,
  SiteMovedInfo,
  SitePublicPage,
  Uuid,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { clientIpSubject } from '../../client-ip';
import { apiError, apiFail } from '../../errors';
import { alertTexts, sendPlatformAlert } from '../../jobs/alerts';
import { serverTexts } from '../l10n/texts';
import { ownLogoKey } from '../org/logo-link';
import { ownPhotoKey } from '../staff/photo';
import { flushEvents } from '../telegram/outbox';
import { appealNoticeTexts, queueAppealNotice } from './appeal-notice';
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

type VisitorSnap = Item & { blocks: Block[]; btns: Item[] };

/**
 * Опубликованная копия глазами посетителя (№ 159): скрытых блоков (`hide`) нет ни в ответе, ни в ссылках на фото,
 * обложки и «Команду» — после смены шаблона там остаются прежние блоки, например «Команда» с ФИО; ссылка 2ГИС у
 * «Карты» — только проверенная (`siteUrlProblem`), иначе пусто и экран строит её по точке или адресу.
 */
function visitorSnap(published: unknown): VisitorSnap {
  const snap = structuredClone(published) as VisitorSnap;
  snap.blocks = snap.blocks.filter((b) => b.hide !== true);
  for (const b of snap.blocks) {
    if (b.k === 'map' && typeof b.gis === 'string' && b.gis && siteUrlProblem('gis', b.gis)) {
      b.gis = '';
    }
  }
  return snap;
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
    const snap = visitorSnap(site.published);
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
        const keys = await siteEmployeePhotoKeys(tx, empIds);
        return {
          photos: new Set(
            [...keys].flatMap(([id, key]) => (ownPhotoKey(key, site.orgId) ? [id] : [])),
          ),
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
    // Скрытых блоков в копии уже нет: адрес — только если его показывает «Карта» или «Контакты».
    const usesAddress = snap.blocks.some(
      (b) => (b.k === 'map' && b.own !== true) || b.k === 'contacts',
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
        writesOff: site.writesOff,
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
    if (!site || !sitePhotoRefs(visitorSnap(site.published) as unknown as SiteSnapLike).has(id)) {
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
    const blocks = site ? visitorSnap(site.published).blocks : [];
    const item = blocks.find((b) => b.id === block && b.k === 'team')?.items?.[i];
    if (!site || !item || typeof item.emp !== 'string' || item.profPh === false || item.photo) {
      return c.json(notFound(), 404);
    }
    const emp = item.emp;
    const keys = await withOrgContext(deps.db, orgCtx(site.orgId), (tx) =>
      siteEmployeePhotoKeys(tx, [emp]),
    );
    const key = keys.get(emp) ?? null;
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
    if (!site || !snapshotVideoIds(visitorSnap(site.published)).includes(vid)) {
      return c.json(notFound(), 404);
    }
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
/** Жалобы на один сайт со всех адресов за час (субъект — организация: смена адреса сайта счёт не обнуляет). */
export const SITE_COMPLAINT_SITE_RATE = {
  kind: 'site_complaint_site',
  max: SITE_COMPLAINTS_SITE_PER_HOUR,
  windowSeconds: 3600,
} as const;
/** Жалобы на все сайты со всех адресов за час (субъект `all`, как у загрузок заявки). */
export const SITE_COMPLAINT_ALL_RATE = {
  kind: 'site_complaint_all',
  max: SITE_COMPLAINTS_ALL_PER_HOUR,
  windowSeconds: 3600,
} as const;
/** Оповещение администратору платформы о сработавшем пределе форм сайта — не чаще раза в час. */
const SITE_ALERT_EVERY_SECONDS = 3600;

/** Общий предел жалоб сработал — оповещение администратору платформы (не чаще раза в час). Не бросает. */
async function complaintLimitAlert(deps: ApiDeps): Promise<void> {
  try {
    const t = await alertTexts(deps);
    await sendPlatformAlert(deps, {
      key: 'site-complaints',
      everySeconds: SITE_ALERT_EVERY_SECONDS,
      text: t('alert.site_complaints', {
        max: SITE_COMPLAINTS_ALL_PER_HOUR,
        siteMax: SITE_COMPLAINTS_SITE_PER_HOUR,
      }),
    });
  } catch (err) {
    deps.logger.error({ err }, 'сайт: оповещение о пределе жалоб не отправлено');
  }
}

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
    429: {
      description: 'Больше 3 жалоб в час с адреса, 10 в час на сайт или 30 в час на все сайты',
      content: error,
    },
  },
});

/**
 * «Пожаловаться» (прототип `siteReportDlg`): причина из списка, текст до 1 000 знаков, не больше 3 в час с
 * адреса, 10 в час на сайт и 30 в час на все сайты со всех адресов (сработал общий — оповещение администратору);
 * заполненное поле-ловушка — ответ «принято» без записи (робот не узнаёт, что его отсеяли).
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
    // Пределы со всех адресов — после предела по адресу (п. О-56): один сайт и вся платформа.
    const perSite = await takeRateLimit(deps.db, SITE_COMPLAINT_SITE_RATE, site.orgId);
    const all = perSite.ok ? await takeRateLimit(deps.db, SITE_COMPLAINT_ALL_RATE, 'all') : null;
    if (!perSite.ok || !all?.ok) {
      await complaintLimitAlert(deps);
      siteFail(429, 'complaint_rate');
    }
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

/** Обращения с одного адреса на все сайты (прототип `SITE_AP_HOUR_IP`). */
const SITE_APPEAL_RATE = {
  kind: 'site_appeal',
  max: SITE_APPEALS_IP_PER_HOUR,
  windowSeconds: 3600,
} as const;
/** Обращения на один сайт со всех адресов (субъект — организация). */
export const SITE_APPEAL_SITE_RATE = {
  kind: 'site_appeal_site',
  max: SITE_APPEALS_SITE_PER_HOUR,
  windowSeconds: 3600,
} as const;

const ok = z.object({ ok: z.literal(true) });
const okResponse = { content: { 'application/json': { schema: ok } } };

export const siteAppealRoute = createRoute({
  method: 'post',
  path: '/site/{slug}/appeal',
  tags: ['site'],
  summary: '«Написать нам»: заявка или вопрос посетителя сайта организации (без входа)',
  request: {
    params: SlugParam,
    body: { required: true, content: { 'application/json': { schema: SiteAppealBody } } },
  },
  responses: {
    200: { description: 'Обращение принято', ...okResponse },
    400: {
      description:
        'Нет имени, согласия или текста вопроса, неверный телефон или Telegram, длинный текст',
      content: error,
    },
    ...nf,
    409: {
      description: 'Формы сайта сейчас выключены или такой кнопки на сайте нет (`appeal_closed`)',
      content: error,
    },
    429: {
      description: 'Больше 3 обращений в час с адреса или 30 в час на сайт',
      content: error,
    },
  },
});

/** Предел обращений одного сайта сработал — оповещение администратору платформы (раз в час на сайт). Не бросает. */
async function appealLimitAlert(
  deps: ApiDeps,
  site: Pick<SitePublicRow, 'orgId' | 'name'>,
): Promise<void> {
  try {
    const t = await alertTexts(deps);
    await sendPlatformAlert(deps, {
      key: `site-appeals-${site.orgId}`,
      everySeconds: SITE_ALERT_EVERY_SECONDS,
      text: t('alert.site_appeals', { org: site.name, max: SITE_APPEAL_SITE_RATE.max }),
    });
  } catch (err) {
    deps.logger.error({ err }, 'сайт: оповещение о пределе обращений не отправлено');
  }
}

/** Номер кнопки «Позвонить», которую сайт и так показывает; нет такой — null. */
async function shownPhone(deps: ApiDeps, site: SitePublicRow, snap: VisitorSnap) {
  const facts = {
    name: '',
    head: null,
    phone: site.phone,
    email: null,
    address: null,
    cppage: false,
  };
  for (const b of snap.btns as unknown as SiteButtonLike[]) {
    if (b.k !== 'call' || (b as { off?: boolean }).off === true) continue;
    if (siteButtonProblem(b, facts)) continue;
    const digits = siteButtonValue(b, facts).replace(/\D/g, '');
    if (digits) return formatPhone(`+${digits}`, await phoneCodes(deps.db));
  }
  return null;
}

/**
 * «Написать нам» (прототип `siteApTake`): поле-ловушка — «принято» без записи; пределы — 3 в час с адреса и 30
 * в час на сайт; телефон «Спам» и демо-организация — обычное «Спасибо!» без записи; повтор с того же
 * телефона за сутки дописывается к незакрытому обращению. Услуги «Что нужно» — только из блока «Услуги» этого сайта.
 */
export function siteAppealHandler(deps: ApiDeps): RouteHandler<typeof siteAppealRoute, AppEnv> {
  return async (c) => {
    const { slug } = c.req.valid('param');
    const body = c.req.valid('json');
    if (body.website) return c.json({ ok: true as const }, 200);
    const subject = clientIpSubject(c, deps, 'site_appeal');
    const site = await visible(deps, slug);
    if (!site) return c.json(notFound(), 404);
    const snap = visitorSnap(site.published);
    if (site.formsOff || site.writesOff || !siteWriteKinds(snap).includes(body.kind)) {
      siteFail(409, 'appeal_closed');
    }
    const problem = phoneProblem(body.phone, await phoneCodes(deps.db));
    if (problem) apiFail(400, 'invalid_phone', problem, { field: 'phone' });
    const slot = await takeRateLimit(deps.db, SITE_APPEAL_RATE, subject);
    const perSite = slot.ok
      ? await takeRateLimit(deps.db, SITE_APPEAL_SITE_RATE, site.orgId)
      : slot;
    if (!perSite.ok) {
      if (slot.ok) await appealLimitAlert(deps, site);
      // ОТКЛОНЕНИЕ: docs/deviations.md#О-216 — номер организации только если его показывает сам сайт.
      const phone = await shownPhone(deps, site, snap);
      if (phone) siteFail(429, 'appeal_rate_phone', { phone });
      siteFail(429, 'appeal_rate');
    }
    const texts = await appealNoticeTexts(deps);
    const services = siteServiceNames(snap);
    const lead = body.kind === 'lead';
    const res = await withOrgContext(deps.db, orgCtx(site.orgId), async (tx) => {
      const added = await siteAppealAdd(tx, {
        kind: body.kind,
        name: body.name,
        phone: body.phone,
        tg: body.tg ? `@${body.tg.replace(/^@/, '')}` : null,
        firm: (lead && body.firm) || null,
        needs: lead ? services.filter((n) => body.needs?.includes(n)) : [],
        body: body.text,
        ipHash: subject,
        today: siteToday(deps),
      });
      const queued =
        added.outcome === 'new' && added.id
          ? await queueAppealNotice(deps, tx, { ...body, id: added.id }, texts)
          : [];
      return { ...added, queued };
    });
    if (res.outcome === 'closed') siteFail(409, 'appeal_closed');
    await flushEvents(deps, site.orgId, res.queued);
    return c.json({ ok: true as const }, 200);
  };
}

/** Просмотры с одного адреса: не больше 10 в минуту (офис за одним адресом), остальные не считаются. */
const SITE_SEEN_RATE = { kind: 'site_seen', max: 10, windowSeconds: 60 } as const;

export const siteSeenRoute = createRoute({
  method: 'post',
  path: '/site/{slug}/seen',
  tags: ['site'],
  summary: 'Просмотр сайта: число по дням, без сторонних счётчиков и без сведений о посетителе',
  request: { params: SlugParam },
  responses: { 200: { description: 'Принято (и когда просмотр не засчитан)', ...okResponse } },
});

/** Просмотр (прототип `siteView`): раз в минуту на браузер шлёт страница; ответ всегда одинаковый. */
export function siteSeenHandler(deps: ApiDeps): RouteHandler<typeof siteSeenRoute, AppEnv> {
  return async (c) => {
    const { slug } = c.req.valid('param');
    const slot = await takeRateLimit(
      deps.db,
      SITE_SEEN_RATE,
      clientIpSubject(c, deps, 'site_seen'),
    );
    if (slot.ok) await siteViewAdd(deps.db, slug, siteToday(deps));
    return c.json({ ok: true as const }, 200);
  };
}

export const siteMovedRoute = createRoute({
  method: 'get',
  path: '/site/{slug}/moved',
  tags: ['site'],
  summary: 'Куда переехал сайт: прежний адрес 90 дней ведёт на новый',
  request: { params: SlugParam },
  responses: {
    200: {
      description: 'Новый адрес; не переезжал, срок вышел или сайт не виден — null',
      content: { 'application/json': { schema: SiteMovedInfo } },
    },
  },
});

export function siteMovedHandler(deps: ApiDeps): RouteHandler<typeof siteMovedRoute, AppEnv> {
  return async (c) => {
    const { slug } = c.req.valid('param');
    return c.json({ slug: await siteMoved(deps.db, slug, siteToday(deps)) }, 200);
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
