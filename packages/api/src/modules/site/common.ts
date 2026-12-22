import { createHash, randomBytes } from 'node:crypto';
import {
  getOrgProfile,
  getOrgSite,
  orgMenuSettings,
  siteAppealStaff,
  siteViewDays,
  siteLockName,
  sitePaidUntil,
  sitePhotoList,
  sitePublic,
  siteTeamEmployees,
  siteTemplateList,
  siteVersionList,
  siteVideoCovers,
  withOrgContext,
  writeHistory,
  type OrgContext,
  type OrgSiteRow,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  formatText,
  RecordNotFoundError,
  SITE_MESSAGES,
  siteLockFree,
  siteYoutubeId,
  type Feature,
  type SiteMessageCode,
} from '@buhuchet/domain';
import { ApiError, type SiteState, type SiteVisibility } from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf } from '../../middleware/access';

/*
 * Сайт организации (доработки 20.12.2026: «Сайт организации с конструктором и обращения через сайт», П1–П7;
 * прототип v212–v214 modules/site.js, site-editor.js, site-public.js, admin/site-admin.js). Этап 1 плана
 * стенда: конструктор, публичная страница, Админка и защита. Править сайт может сотрудник с правом
 * «Управлять сайтом организации» (`siteEdit`, даёт только владелец — docs/deviations.md п. О-207), когда
 * функция «Сайт организации» включена в «Учётная политика» → «Функции»: сервер проверяет и право, и функцию.
 */

export const error = { 'application/json': { schema: ApiError } };

/** Отказ с текстом прототипа (подстановки — `formatText`). */
export function siteFail(
  status: 400 | 403 | 404 | 409 | 413 | 429,
  code: SiteMessageCode,
  params?: Record<string, string | number>,
): never {
  apiFail(status, code, formatText(SITE_MESSAGES[code], params ?? {}), params);
}

/** Столбиков в «Просмотры за 30 дней». */
const SITE_VIEW_DAYS = 30;

/** Номер нового блока или кнопки — как у прототипа `siteNewId`: буквы, цифры, «_» и «-». */
export const siteNewId = (): string => `b${randomBytes(6).toString('base64url')}`;

/** Метка версии файла для адреса картинки (как `Employee.photo`): ключ хранилища наружу не отдаётся. */
export const fileToken = (key: string | null | undefined): string | null =>
  key ? createHash('md5').update(key).digest('hex').slice(0, 12) : null;

/** Папки хранилища фото сайта и обложек роликов этой организации. */
export const SITE_PHOTO_SECTION = 'site-photo';
export const SITE_COVER_SECTION = 'site-video';

/** Ключ лежит в папке сайта этой организации: ошибочный ключ не откроет и не сотрёт чужой файл. */
export function ownSiteKey(key: string | null | undefined, orgId: string): key is string {
  return (
    !!key &&
    (key.startsWith(`org/${orgId}/${SITE_PHOTO_SECTION}/`) ||
      key.startsWith(`org/${orgId}/${SITE_COVER_SECTION}/`))
  );
}

/** Удалить файлы из хранилища, не роняя метод: запись в базе уже верная, лишний файл не опасен. */
export async function dropSiteFiles(
  deps: ApiDeps,
  orgId: string,
  keys: readonly string[],
): Promise<void> {
  for (const key of keys) {
    if (!ownSiteKey(key, orgId)) continue;
    try {
      await deps.storage.delete(key);
    } catch (err) {
      deps.logger.error({ err }, 'сайт: не удалось удалить файл из хранилища');
    }
  }
}

export const siteToday = (deps: ApiDeps) => bishkekDate(deps.clock.now());

/**
 * Транзакция сайта организации: функция «Сайт организации» выключена — 403 `site_off` (метод проверяет
 * функцию на сервере, а не только прячет вкладку).
 */
export function inSite<T>(
  deps: ApiDeps,
  c: Context<AppEnv>,
  fn: (tx: Tx, ctx: OrgContext, features: Record<Feature, boolean>) => Promise<T>,
): Promise<T> {
  const ctx = orgContextOf(c);
  return withOrgContext(deps.db, ctx, async (tx) => {
    const { features } = await orgMenuSettings(tx, ctx.orgId);
    if (!features.site) siteFail(403, 'site_off');
    return fn(tx, ctx, features);
  });
}

/** Сайт под блокировкой строки; нет — 404 `site_none`. */
export async function lockedSite(tx: Tx): Promise<OrgSiteRow> {
  const row = await getOrgSite(tx, { lock: true });
  if (!row) siteFail(404, 'site_none');
  return row;
}

/**
 * Правка разрешена: никто не правит, правит сам вошедший или чужая блокировка старше 10 минут; иначе 409
 * `site_locked` с именем. Затем версия: устарела — «запись изменена другим пользователем».
 */
export async function ensureEditable(
  tx: Tx,
  row: OrgSiteRow,
  userId: string,
  version: number,
  now: Date,
): Promise<void> {
  if (!siteLockFree({ user: row.lockUser, at: row.lockAt }, userId, now)) {
    const name = (row.lockUser && (await siteLockName(tx, row.lockUser))) ?? '';
    siteFail(409, 'site_locked', { name });
  }
  if (row.version !== version) {
    apiFail(409, 'record_changed', 'Запись изменена другим пользователем');
  }
}

/** Ролики YouTube снимка (номера из ссылок блоков «Видео»). */
export function snapshotVideoIds(snap: Record<string, unknown> | null): string[] {
  const out = new Set<string>();
  const blocks = Array.isArray(snap?.blocks) ? (snap.blocks as Record<string, unknown>[]) : [];
  for (const b of blocks) {
    if (b.k !== 'video' || !Array.isArray(b.items)) continue;
    for (const x of b.items as { url?: unknown }[]) {
      const id = siteYoutubeId(typeof x.url === 'string' ? x.url : '');
      if (id) out.add(id);
    }
  }
  return [...out];
}

/** Сколько дней прежний адрес сайта ведёт на новый (сайт П1; `app.site_moved`). */
const SITE_MOVED_DAYS = 90;

/**
 * Адрес организации сменили («Моя организация» или администратор): у организации с опубликованным сайтом — строка
 * «Истории сайта» «Смена адреса сайта: было → стало; старый адрес ведёт на новый до …» (прототип
 * `siteSlugSet`). Прежний адрес запоминает сама база (`app.org_slug_history_keep`).
 */
export async function siteSlugChanged(
  tx: Tx,
  o: { orgId: string; from: string; to: string; today: string },
): Promise<void> {
  if (o.from === o.to || !(await getOrgSite(tx))?.published) return;
  await writeHistory(tx, {
    entity: 'organization',
    entityId: o.orgId,
    action: 'site_slug',
    changes: [{ field: 'slug', from: o.from, to: o.to }],
    reason: addDays(o.today, SITE_MOVED_DAYS),
  });
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** День через `n` дней после ISO-даты. */
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Состояние вкладки «Сайт» (прототип `renderSite`, `siteState`): черновик, опубликованная копия, снят ли и
 * почему, блокировка, видимость посетителю, версии, полка фото, шаблоны, сотрудники для «Команды» и данные
 * «Основного», которые сайт берёт сам.
 */
export async function siteStateOf(
  now: Date,
  tx: Tx,
  ctx: OrgContext,
  features: Record<Feature, boolean>,
  first: boolean,
): Promise<SiteState> {
  const row = await getOrgSite(tx);
  if (!row) throw new RecordNotFoundError('organization', ctx.orgId);
  const profile = await getOrgProfile(tx, ctx.orgId);
  if (!profile) throw new RecordNotFoundError('organization', ctx.orgId);
  const today = bishkekDate(now);
  const lockedBy =
    row.lockUser && !siteLockFree({ user: row.lockUser, at: row.lockAt }, ctx.userId ?? '', now)
      ? ((await siteLockName(tx, row.lockUser)) ?? '')
      : null;
  let visibility: SiteVisibility = 'ok';
  let till: string | null = null;
  if (!row.published) visibility = 'nopub';
  else if (row.offReason) visibility = 'off';
  else {
    const pub = await sitePublic(tx, profile.slug, today);
    if (!pub) visibility = 'hidden';
    else if (pub.formsOff) {
      visibility = 'noforms';
      const paid = await sitePaidUntil(tx);
      till = paid ? addDays(paid, 30) : null;
    }
  }
  const videoIds = [
    ...new Set([...snapshotVideoIds(row.draft), ...snapshotVideoIds(row.published)]),
  ];
  const since = addDays(today, -(SITE_VIEW_DAYS - 1));
  const [versions, photos, covers, templates, team, people, seen] = await Promise.all([
    siteVersionList(tx),
    sitePhotoList(tx),
    siteVideoCovers(tx, videoIds),
    siteTemplateList(tx),
    siteTeamEmployees(tx),
    siteAppealStaff(tx),
    siteViewDays(tx, since),
  ]);
  const byDay = new Map(seen.map((v) => [v.day, v.n]));
  return {
    draft: row.draft,
    published: row.published,
    publishedAt: iso(row.publishedAt),
    searchOn: row.searchOn,
    rulesOk: row.rulesOk,
    offReason: row.offReason,
    offAt: iso(row.offAt),
    reviewAt: iso(row.reviewAt),
    writesOff: row.writesOff,
    recipients: row.recipients,
    lockedBy,
    version: row.version,
    first,
    visibility,
    till,
    versions: versions.map((v) => ({
      id: v.id,
      publishedAt: v.publishedAt.toISOString(),
      by: v.by,
      tpl: v.tpl,
      blocks: Number(v.blocks),
    })),
    photos,
    covers: [...covers],
    templates: templates.map((t) => ({
      code: t.code,
      name: t.name,
      description: t.description,
      style: t.style,
      theme: t.theme,
      blocks: t.blocks,
    })),
    team,
    people: people.map((p) => ({
      id: p.userId,
      name: p.name,
      owner: p.isOwner,
      tg: p.telegram,
    })),
    views: Array.from({ length: SITE_VIEW_DAYS }, (_, i) => {
      const day = addDays(since, i);
      return { day, n: byDay.get(day) ?? 0 };
    }),
    org: {
      name: profile.name,
      slug: profile.slug,
      phone: profile.phone,
      email: profile.email,
      address: profile.address,
      head: profile.head,
      logo: fileToken(profile.logoKey),
      cppage: features.cppage,
    },
  };
}
