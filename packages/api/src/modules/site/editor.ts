import { randomUUID } from 'node:crypto';
import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import { orgFileKey } from '@buhuchet/adapters';
import {
  siteAppealStaff,
  getOrgProfile,
  getOrgSite,
  insertOrgSite,
  insertSitePhoto,
  insertSiteVersion,
  purgeSitePhotos,
  siteHistory,
  siteReviewNotice,
  siteTemplateList,
  siteVersionSnapshot,
  siteVersionSnapshots,
  siteVideoCovers,
  updateOrgSite,
  withOrgContext,
  writeHistory,
  type OrgContext,
  type Tx,
} from '@buhuchet/db';
import {
  formatText,
  imageType,
  SITE_COVER_MAX_BYTES,
  SITE_VERSIONS_KEPT,
  siteLockFree,
  sitePhotoRefs,
  siteSnapNew,
  type SiteSnapLike,
  type SiteTemplateBlock,
} from '@buhuchet/domain';
import {
  SiteDraftBody,
  SitePublishBody,
  SiteSaved,
  SiteSettingsBody,
  SiteSnapshot,
  SiteState,
  SiteVersionBody,
  Uuid,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, versionedSaveResponses } from '../../errors';
import { requirePermission } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import {
  dropSiteFiles,
  ensureEditable,
  error,
  inSite,
  lockedSite,
  SITE_COVER_SECTION,
  siteFail,
  siteNewId,
  siteStateOf,
  snapshotVideoIds,
} from './common';

const auth = {
  401: { description: 'Нет входа', content: error },
  403: {
    description: 'Нет права «Управлять сайтом организации» или функция выключена',
    content: error,
  },
};
const stateResponse = {
  200: {
    description: 'Состояние вкладки «Сайт»',
    content: { 'application/json': { schema: SiteState } },
  },
};
const savedResponse = {
  200: {
    description: 'Новая версия строки сайта',
    content: { 'application/json': { schema: SiteSaved } },
  },
};
const json = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { 'application/json': { schema } },
});

export const siteOpenRoute = createRoute({
  method: 'post',
  path: '/org/site/open',
  tags: ['site'],
  summary: 'Открыть вкладку «Сайт»: первый раз — черновик по шаблону; занять правку, если свободна',
  middleware: [requirePermission('siteEdit')] as const,
  responses: { ...stateResponse, ...auth },
});

/**
 * Вход во вкладку «Сайт» (прототип `siteInit`, `renderSite`): сайта ещё нет — черновик по шаблону «std»
 * с текстами из «Основного» и окно выбора шаблона (`first`); правку никто не держит (или блокировка старше
 * 10 минут) — её занимает вошедший; держит другой — только просмотр «Страницу сейчас правит …».
 */
export function siteOpenHandler(deps: ApiDeps): RouteHandler<typeof siteOpenRoute, AppEnv> {
  return async (c) => {
    const state = await inSite(deps, c, async (tx, ctx, features) => {
      const now = deps.clock.now();
      const userId = ctx.userId!;
      let first = false;
      const row = await getOrgSite(tx, { lock: true });
      if (!row) {
        const [templates, profile] = await Promise.all([
          siteTemplateList(tx),
          getOrgProfile(tx, ctx.orgId),
        ]);
        const tpl = templates.find((t) => t.code === 'std') ?? templates[0];
        const draft = siteSnapNew(
          {
            id: tpl?.code ?? 'std',
            theme: tpl?.theme ?? {},
            blocks: (tpl?.blocks ?? ['head', 'hero', 'contacts', 'foot']) as SiteTemplateBlock[],
          },
          { name: profile?.name ?? '', head: profile?.head ?? null },
          siteNewId,
        );
        first = await insertOrgSite(tx, { draft, userId, lockAt: now });
      } else if (siteLockFree({ user: row.lockUser, at: row.lockAt }, userId, now)) {
        await updateOrgSite(tx, userId, { lockUser: userId, lockAt: now });
      }
      return siteStateOf(deps.clock.now(), tx, ctx, features, first);
    });
    return c.json(state, 200);
  };
}

export const siteStateRoute = createRoute({
  method: 'get',
  path: '/org/site',
  tags: ['site'],
  summary: 'Состояние вкладки «Сайт» без захвата правки',
  middleware: [requirePermission('siteEdit')] as const,
  responses: {
    ...stateResponse,
    ...auth,
    404: { description: 'Сайт ещё не создан', content: error },
  },
});

export function siteStateHandler(deps: ApiDeps): RouteHandler<typeof siteStateRoute, AppEnv> {
  return async (c) => {
    const state = await inSite(deps, c, async (tx, ctx, features) => {
      if (!(await getOrgSite(tx))) siteFail(404, 'site_none');
      return siteStateOf(deps.clock.now(), tx, ctx, features, false);
    });
    return c.json(state, 200);
  };
}

/** Обложка ролика YouTube: один раз при сохранении, у себя (ТЗ П3). Не получилось — заставка. */
async function fetchCover(deps: ApiDeps, id: string): Promise<Uint8Array | null> {
  // В тестах и локально без сети обложки не берутся: на странице — заставка.
  if (deps.config.APP_ENV === 'test' || deps.config.APP_ENV === 'local') return null;
  try {
    const res = await fetch(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`, {
      signal: AbortSignal.timeout(4000),
      redirect: 'error',
    });
    if (!res.ok) return null;
    const len = Number(res.headers.get('content-length') ?? '0');
    if (len > SITE_COVER_MAX_BYTES) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > SITE_COVER_MAX_BYTES || imageType(bytes) !== 'image/jpeg') return null;
    return bytes;
  } catch (err) {
    deps.logger.warn({ err }, 'сайт: обложка ролика не получена');
    return null;
  }
}

/**
 * Обложки новых роликов черновика — после транзакции сохранения (внешний вызов — вне транзакции, п. О-46):
 * файл в хранилище, строка полки с номером ролика. Ответ — все ролики черновика с обложкой.
 */
async function takeCovers(deps: ApiDeps, ctx: OrgContext, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const have = await withOrgContext(deps.db, ctx, (tx) => siteVideoCovers(tx, ids));
  for (const id of ids.filter((x) => !have.has(x)).slice(0, 6)) {
    const bytes = await fetchCover(deps, id);
    if (!bytes) continue;
    const photoId = randomUUID();
    const key = orgFileKey(ctx.orgId, SITE_COVER_SECTION, photoId);
    await deps.storage.put(key, bytes, { contentType: 'image/jpeg' });
    const saved = await withOrgContext(deps.db, ctx, (tx) =>
      insertSitePhoto(tx, {
        id: photoId,
        storageKey: key,
        shape: 'wide',
        width: 480,
        height: 360,
        bytes: bytes.length,
        yt: id,
      }),
    ).catch((err: unknown) => {
      deps.logger.error({ err }, 'сайт: обложка ролика не сохранена');
      return false;
    });
    if (saved) have.add(id);
    else await dropSiteFiles(deps, ctx.orgId, [key]);
  }
  return ids.filter((x) => have.has(x));
}

export const siteDraftRoute = createRoute({
  method: 'put',
  path: '/org/site/draft',
  tags: ['site'],
  summary: 'Сохранить черновик сайта (автосохранение редактора)',
  middleware: [requirePermission('siteEdit')] as const,
  request: { body: json(SiteDraftBody) },
  responses: {
    ...savedResponse,
    ...auth,
    400: { description: 'Снимок не по схеме', content: error },
    ...versionedSaveResponses,
  },
});

/**
 * Правки сами сохраняются в черновик (прототип `seChange`): посетители видят их после «Опубликовать
 * изменения». Сохранение держит правку за вошедшим ещё 10 минут; чужая свежая блокировка — 409
 * `site_locked`, устаревшая версия — «запись изменена другим пользователем».
 */
export function siteDraftHandler(deps: ApiDeps): RouteHandler<typeof siteDraftRoute, AppEnv> {
  return async (c) => {
    const body = c.req.valid('json');
    const { version, ctx } = await inSite(deps, c, async (tx, ctx) => {
      const now = deps.clock.now();
      const row = await lockedSite(tx);
      await ensureEditable(tx, row, ctx.userId!, body.version, now);
      const version = await updateOrgSite(tx, ctx.userId!, {
        draft: body.draft,
        lockUser: ctx.userId!,
        lockAt: now,
      });
      return { version, ctx };
    });
    const covers = await takeCovers(deps, ctx, snapshotVideoIds(body.draft));
    return c.json({ version, covers }, 200);
  };
}

export const sitePublishRoute = createRoute({
  method: 'post',
  path: '/org/site/publish',
  tags: ['site'],
  summary: '«Опубликовать» / «Опубликовать изменения»: черновик становится сайтом, новая версия',
  middleware: [requirePermission('siteEdit')] as const,
  request: { body: json(SitePublishBody) },
  responses: {
    ...savedResponse,
    ...auth,
    400: {
      description: 'Нет согласия с «Правилами размещения» или черновик не по схеме',
      content: error,
    },
    ...versionedSaveResponses,
  },
});

/** Все фото, на которые ссылаются снимки: убранные с полки живут, пока они нужны сайту или «Истории». */
function photoRefsOf(...snaps: (Record<string, unknown> | null)[]): Set<string> {
  const out = new Set<string>();
  for (const s of snaps) {
    if (s) for (const id of sitePhotoRefs(s as unknown as SiteSnapLike)) out.add(id);
  }
  return out;
}

/**
 * Публикация (прототип `sitePubDlg`, `sitePublish`): снятый сайт не публикуется (409 `site_removed`),
 * перед первой публикацией — согласие с «Правилами размещения» (400 `site_rules`). Копия черновика
 * становится сайтом, в «Историю» — версия (хранятся 10), фото, убранные с полки и больше не нужные ни
 * сайту, ни версиям, удаляются вместе с файлами (после транзакции).
 */
export function sitePublishHandler(deps: ApiDeps): RouteHandler<typeof sitePublishRoute, AppEnv> {
  return async (c) => {
    const body = c.req.valid('json');
    const { version, purged, orgId } = await inSite(deps, c, async (tx, ctx) => {
      const now = deps.clock.now();
      const row = await lockedSite(tx);
      await ensureEditable(tx, row, ctx.userId!, body.version, now);
      if (row.offReason) siteFail(409, 'site_removed');
      if (!row.rulesOk && body.rules !== true) siteFail(400, 'site_rules');
      const parsed = SiteSnapshot.safeParse(row.draft);
      if (!parsed.success) {
        apiFail(400, 'site_draft_invalid', 'Черновик сайта не по правилам: исправьте блоки', {
          issues: parsed.error.issues.slice(0, 10).map((i) => i.message),
        });
      }
      const snapshot = parsed.data as Record<string, unknown>;
      const first = !row.published;
      const version = await updateOrgSite(tx, ctx.userId!, {
        published: snapshot,
        publishedAt: now,
        publishedBy: ctx.userId!,
        rulesOk: true,
        lockUser: ctx.userId!,
        lockAt: now,
      });
      await insertSiteVersion(tx, { snapshot, userId: ctx.userId!, keep: SITE_VERSIONS_KEPT });
      const versions = await siteVersionSnapshots(tx);
      const purged = await purgeSitePhotos(tx, photoRefsOf(snapshot, row.draft, ...versions));
      // Первая публикация — с адресом сайта, как в прототипе («Сайт организации опубликован: <адрес>»).
      const slug = first ? (await getOrgProfile(tx, ctx.orgId))?.slug : undefined;
      await writeHistory(tx, {
        entity: 'organization',
        entityId: ctx.orgId,
        action: 'site_publish',
        changes: [{ field: 'site', to: first ? 'first' : 'update' }],
        ...(slug ? { reason: `buhuchet.kg/${slug}` } : {}),
      });
      return { version, purged, orgId: ctx.orgId };
    });
    await dropSiteFiles(deps, orgId, purged);
    return c.json({ version }, 200);
  };
}

export const siteSettingsRoute = createRoute({
  method: 'put',
  path: '/org/site/settings',
  tags: ['site'],
  summary: '«Настройки сайта»: показывать в поиске и кому приходят обращения',
  middleware: [requirePermission('siteEdit')] as const,
  request: { body: json(SiteSettingsBody) },
  responses: { ...savedResponse, ...auth, ...versionedSaveResponses },
});

/**
 * «Кому приходят обращения» (П8): только сотрудники с правом «Работать с обращениями с сайта»; выбраны ровно
 * владельцы или никто — null, «владельцам» (новый владелец тоже получит).
 */
async function chosenRecipients(tx: Tx, ids: readonly string[] | null): Promise<string[] | null> {
  const chosen = [...new Set(ids ?? [])];
  if (!chosen.length) return null;
  const staff = await siteAppealStaff(tx);
  if (chosen.some((id) => !staff.some((p) => p.userId === id))) siteFail(400, 'recipients_person');
  const owners = staff.filter((p) => p.isOwner).map((p) => p.userId);
  const onlyOwners = chosen.length === owners.length && chosen.every((id) => owners.includes(id));
  return onlyOwners ? null : chosen;
}

/** «Настройки сайта» (прототип `siteSetDlg`): «Показывать в поиске» действует сразу, без публикации. */
export function siteSettingsHandler(deps: ApiDeps): RouteHandler<typeof siteSettingsRoute, AppEnv> {
  return async (c) => {
    const body = c.req.valid('json');
    const version = await inSite(deps, c, async (tx, ctx) => {
      const row = await lockedSite(tx);
      await ensureEditable(tx, row, ctx.userId!, body.version, deps.clock.now());
      return updateOrgSite(tx, ctx.userId!, {
        searchOn: body.searchOn,
        recipients: await chosenRecipients(tx, body.recipients),
      });
    });
    return c.json({ version }, 200);
  };
}

export const siteReviewRoute = createRoute({
  method: 'post',
  path: '/org/site/review',
  tags: ['site'],
  summary: '«Отправить на проверку» снятый с публикации сайт',
  middleware: [requirePermission('siteEdit')] as const,
  request: { body: json(SiteVersionBody) },
  responses: {
    ...savedResponse,
    ...auth,
    400: { description: 'Сайт не снят или уже на проверке', content: error },
    ...versionedSaveResponses,
  },
});

/**
 * «Отправить на проверку» (прототип `#se-review`): только снятый сайт и один раз до решения
 * администратора; администратор видит «Снят, ждёт проверки» в «Сайтах организаций» и получает Telegram и строку
 * колокольчика.
 */
export function siteReviewHandler(deps: ApiDeps): RouteHandler<typeof siteReviewRoute, AppEnv> {
  return async (c) => {
    const body = c.req.valid('json');
    const t = await serverTexts(deps);
    const version = await inSite(deps, c, async (tx, ctx) => {
      const now = deps.clock.now();
      const row = await lockedSite(tx);
      await ensureEditable(tx, row, ctx.userId!, body.version, now);
      if (!row.offReason) siteFail(400, 'site_not_removed');
      if (row.reviewAt) siteFail(400, 'site_review_sent');
      const version = await updateOrgSite(tx, ctx.userId!, { reviewAt: now });
      await writeHistory(tx, {
        entity: 'organization',
        entityId: ctx.orgId,
        action: 'site_review',
      });
      // Администраторам — Telegram и колокольчик (прототип `siteAdmNotify('review')`), в той же транзакции.
      const profile = await getOrgProfile(tx, ctx.orgId);
      const text = formatText(t('site.sa.review_notice'), {
        org: profile?.name ?? '',
        slug: profile?.slug ?? '',
      });
      await siteReviewNotice(tx, { tgText: deps.telegram ? text : '', bellText: text, now });
      return version;
    });
    return c.json({ version }, 200);
  };
}

export const siteUnlockRoute = createRoute({
  method: 'delete',
  path: '/org/site/lock',
  tags: ['site'],
  summary: 'Уйти из редактора: отпустить правку, если её держит вошедший',
  middleware: [requirePermission('siteEdit')] as const,
  responses: {
    204: { description: 'Правка свободна (или её держит другой — ничего не изменилось)' },
    ...auth,
  },
});

export function siteUnlockHandler(deps: ApiDeps): RouteHandler<typeof siteUnlockRoute, AppEnv> {
  return async (c) => {
    await inSite(deps, c, async (tx, ctx) => {
      const row = await getOrgSite(tx, { lock: true });
      if (row?.lockUser === ctx.userId) {
        await updateOrgSite(tx, ctx.userId!, { lockUser: null, lockAt: null });
      }
    });
    return c.body(null, 204);
  };
}

const VersionSnapshot = z.object({ snapshot: z.record(z.string(), z.unknown()) });

export const siteVersionRoute = createRoute({
  method: 'get',
  path: '/org/site/versions/{id}',
  tags: ['site'],
  summary: 'Снимок опубликованной версии — «Вернуть в черновик»',
  middleware: [requirePermission('siteEdit')] as const,
  request: { params: z.object({ id: Uuid }) },
  responses: {
    200: {
      description: 'Снимок версии',
      content: { 'application/json': { schema: VersionSnapshot } },
    },
    ...auth,
    404: { description: 'Такой версии уже нет', content: error },
  },
});

/** «Вернуть в черновик» (прототип `siteHistDlg`): снимок уходит в черновик правкой редактора (шаг назад работает). */
export function siteVersionHandler(deps: ApiDeps): RouteHandler<typeof siteVersionRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const snapshot = await inSite(deps, c, (tx) => siteVersionSnapshot(tx, id));
    if (!snapshot) siteFail(404, 'site_version_none');
    return c.json({ snapshot }, 200);
  };
}

const SiteHistory = z.object({
  events: z.array(
    z.object({
      at: z.string(),
      action: z.enum(['site_publish', 'site_off', 'site_on', 'site_review', 'site_complaint']),
      /** Причина снятия или жалобы (код), адрес сайта у первой публикации. */
      reason: z.string().nullable(),
      /** Кто: сотрудник; null — администратор платформы, у жалобы — посетитель сайта. */
      by: z.string().nullable(),
      first: z.boolean(),
    }),
  ),
});

export const siteHistoryRoute = createRoute({
  method: 'get',
  path: '/org/site/history',
  tags: ['site'],
  summary: '«История сайта»: события (опубликован, снят, разрешён, отправлен на проверку, жалоба)',
  middleware: [requirePermission('siteEdit')] as const,
  responses: {
    200: {
      description: 'Последние 30 событий',
      content: { 'application/json': { schema: SiteHistory } },
    },
    ...auth,
  },
});

export function siteHistoryHandler(deps: ApiDeps): RouteHandler<typeof siteHistoryRoute, AppEnv> {
  return async (c) => {
    const rows = await inSite(deps, c, (tx, ctx) => siteHistory(tx, ctx.orgId));
    return c.json(
      {
        events: rows.map((e) => ({
          at: e.at.toISOString(),
          action: e.action as
            'site_publish' | 'site_off' | 'site_on' | 'site_review' | 'site_complaint',
          reason: e.reason,
          by: e.by,
          first: e.action === 'site_publish' && e.first,
        })),
      },
      200,
    );
  };
}
