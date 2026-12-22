import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, notInArray, sql } from 'drizzle-orm';
import type { Db, Tx } from '../client';
import {
  auditLog,
  employees,
  orgSitePhotos,
  orgSites,
  orgSiteVersions,
  orgSlugHistory,
  orgSubscriptions,
  roles,
  siteTemplates,
  siteViews,
  users,
} from '../schema';

/*
 * Сайт организации (доработки 20.12.2026, сайт П1–П7; прототип v212–v214 `ORG.site`). Этап 1 плана стенда:
 * черновик, опубликованная копия, 10 версий, полка фото, блокировка правки — в контексте организации (RLS);
 * сайт без входа, карта сайта, жалобы и Админка — функциями базы (миграция 0207).
 */

type Exec = Db | Tx;

/** Строка сайта организации — как её видит редактор. */
export interface OrgSiteRow {
  draft: Record<string, unknown>;
  published: Record<string, unknown> | null;
  publishedAt: Date | null;
  publishedBy: string | null;
  searchOn: boolean;
  rulesOk: boolean;
  offReason: string | null;
  offAt: Date | null;
  reviewAt: Date | null;
  writesOff: boolean;
  recipients: string[] | null;
  lockUser: string | null;
  lockAt: Date | null;
  version: number;
}

const siteColumns = {
  draft: orgSites.draft,
  published: orgSites.published,
  publishedAt: orgSites.publishedAt,
  publishedBy: orgSites.publishedBy,
  searchOn: orgSites.searchOn,
  rulesOk: orgSites.rulesOk,
  offReason: orgSites.offReason,
  offAt: orgSites.offAt,
  reviewAt: orgSites.reviewAt,
  writesOff: orgSites.writesOff,
  recipients: orgSites.recipients,
  lockUser: orgSites.lockUser,
  lockAt: orgSites.lockAt,
  version: orgSites.version,
};

/** Сайт организации контекста; нет строки — функцию ещё не открывали. `lock` — под блокировкой строки. */
export async function getOrgSite(
  tx: Tx,
  { lock = false }: { lock?: boolean } = {},
): Promise<OrgSiteRow | null> {
  const q = tx.select(siteColumns).from(orgSites);
  const [row] = lock ? await q.for('update') : await q;
  return row ?? null;
}

/** Первый вход во вкладку «Сайт»: черновик по шаблону (П5). Уже есть — ничего; ответ — создан ли. */
export async function insertOrgSite(
  tx: Tx,
  o: { draft: Record<string, unknown>; userId: string; lockAt: Date },
): Promise<boolean> {
  const rows = await tx
    .insert(orgSites)
    .values({
      draft: o.draft,
      createdBy: o.userId,
      updatedBy: o.userId,
      lockUser: o.userId,
      lockAt: o.lockAt,
    })
    .onConflictDoNothing()
    .returning({ v: orgSites.version });
  return rows.length > 0;
}

/** Поля сайта, которые меняет редактор (снятие с публикации и «Написать нам» — только Админка). */
export type OrgSitePatch = Partial<
  Pick<
    typeof orgSites.$inferInsert,
    | 'draft'
    | 'published'
    | 'publishedAt'
    | 'publishedBy'
    | 'searchOn'
    | 'rulesOk'
    | 'reviewAt'
    | 'recipients'
    | 'lockUser'
    | 'lockAt'
  >
>;

/**
 * Записать сайт с новой версией (строка уже под блокировкой `getOrgSite({ lock: true })`). Кто изменил —
 * всегда вошедший: так требует политика `org_sites_update_guard`.
 */
export async function updateOrgSite(tx: Tx, userId: string, patch: OrgSitePatch): Promise<number> {
  const [row] = await tx
    .update(orgSites)
    .set({
      ...patch,
      updatedBy: userId,
      updatedAt: sql`now()`,
      version: sql`${orgSites.version} + 1`,
    })
    .returning({ version: orgSites.version });
  return row!.version;
}

/** Опубликованные версии — последние сначала: кто опубликовал, шаблон и сколько видимых блоков (П6, «История»). */
export async function siteVersionList(
  tx: Tx,
): Promise<{ id: string; publishedAt: Date; by: string | null; tpl: string; blocks: number }[]> {
  return tx
    .select({
      id: orgSiteVersions.id,
      publishedAt: orgSiteVersions.publishedAt,
      by: employees.shortName,
      tpl: sql<string>`coalesce(${orgSiteVersions.snapshot} ->> 'tpl', '')`,
      blocks: sql<number>`(select count(*)::int from jsonb_array_elements(coalesce(${orgSiteVersions.snapshot} -> 'blocks', '[]'::jsonb)) b where coalesce((b ->> 'hide')::boolean, false) = false)`,
    })
    .from(orgSiteVersions)
    .leftJoin(employees, eq(employees.userId, orgSiteVersions.publishedBy))
    .orderBy(desc(orgSiteVersions.publishedAt), desc(orgSiteVersions.id));
}

/** События сайта в истории организации (П6, «История сайта»): последние 30, новые сначала. */
export async function siteHistory(
  tx: Tx,
  orgId: string,
): Promise<
  {
    at: Date;
    action: string;
    reason: string | null;
    by: string | null;
    first: boolean;
    slug: { from: string; to: string } | null;
  }[]
> {
  return tx
    .select({
      at: auditLog.at,
      action: auditLog.action,
      reason: auditLog.reason,
      by: employees.shortName,
      // Первая публикация — «Сайт организации опубликован», дальше — «Опубликованы изменения».
      first: sql<boolean>`coalesce(${auditLog.changes} @> '[{"field":"site","to":"first"}]'::jsonb, false)`,
      // Смена адреса: было и стало.
      slug: sql<{ from: string; to: string } | null>`case when ${auditLog.action} = 'site_slug'
        then jsonb_build_object('from', ${auditLog.changes}->0->>'from', 'to', ${auditLog.changes}->0->>'to') end`,
    })
    .from(auditLog)
    .leftJoin(employees, eq(employees.userId, auditLog.actorUserId))
    .where(
      and(
        eq(auditLog.entity, 'organization'),
        eq(auditLog.entityId, orgId),
        inArray(auditLog.action, [
          'site_publish',
          'site_off',
          'site_on',
          'site_review',
          'site_complaint',
          'site_writes_off',
          'site_writes_on',
          'site_slug',
        ]),
      ),
    )
    .orderBy(desc(auditLog.at), desc(auditLog.id))
    .limit(30);
}

/** Снимок опубликованной версии; нет — null. */
export async function siteVersionSnapshot(
  tx: Tx,
  id: string,
): Promise<Record<string, unknown> | null> {
  const [row] = await tx
    .select({ snapshot: orgSiteVersions.snapshot })
    .from(orgSiteVersions)
    .where(eq(orgSiteVersions.id, id));
  return row?.snapshot ?? null;
}

/** Новая опубликованная версия; хранятся последние `keep` (П6: 10). */
export async function insertSiteVersion(
  tx: Tx,
  o: { snapshot: Record<string, unknown>; userId: string; keep: number },
): Promise<void> {
  await tx.insert(orgSiteVersions).values({ snapshot: o.snapshot, publishedBy: o.userId });
  const kept = tx
    .select({ id: orgSiteVersions.id })
    .from(orgSiteVersions)
    .orderBy(desc(orgSiteVersions.publishedAt), desc(orgSiteVersions.id))
    .limit(o.keep);
  await tx.delete(orgSiteVersions).where(notInArray(orgSiteVersions.id, kept));
}

/** Снимки всех хранимых версий — какие фото ещё нужны «Истории» (П4, П6). */
export async function siteVersionSnapshots(tx: Tx): Promise<Record<string, unknown>[]> {
  const rows = await tx.select({ snapshot: orgSiteVersions.snapshot }).from(orgSiteVersions);
  return rows.map((r) => r.snapshot);
}

/** Кто сейчас правит сайт: имя по пользователю (блокировка хранит пользователя). */
export async function siteLockName(tx: Tx, userId: string): Promise<string | null> {
  const [row] = await tx
    .select({ name: employees.fullName })
    .from(employees)
    .where(eq(employees.userId, userId));
  return row?.name ?? null;
}

/** Фото на полке «Фото сайта» (П4): без убранных и без обложек роликов, по порядку загрузки. */
export interface SitePhotoRow {
  id: string;
  shape: 'wide' | 'square' | 'portrait';
  width: number;
  height: number;
}

export async function sitePhotoList(tx: Tx): Promise<SitePhotoRow[]> {
  return tx
    .select({
      id: orgSitePhotos.id,
      shape: orgSitePhotos.shape,
      width: orgSitePhotos.width,
      height: orgSitePhotos.height,
    })
    .from(orgSitePhotos)
    .where(and(isNull(orgSitePhotos.deletedAt), isNull(orgSitePhotos.yt)))
    .orderBy(asc(orgSitePhotos.createdAt), asc(orgSitePhotos.id));
}

/**
 * Форма фото опубликованной копии (блок «О компании» показывает фото в его форме): только перечисленные
 * номера, убранные с полки тоже — опубликованная копия держит их до следующей публикации.
 */
export async function sitePhotoShapes(
  tx: Tx,
  ids: readonly string[],
): Promise<Record<string, SitePhotoRow['shape']>> {
  if (!ids.length) return {};
  const rows = await tx
    .select({ id: orgSitePhotos.id, shape: orgSitePhotos.shape })
    .from(orgSitePhotos)
    .where(and(inArray(orgSitePhotos.id, [...ids]), isNull(orgSitePhotos.yt)));
  return Object.fromEntries(rows.map((r) => [r.id, r.shape]));
}

/** Сколько фото на полке — для предела 60 (обложки роликов не считаются). */
export async function sitePhotoCount(tx: Tx): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(orgSitePhotos)
    .where(and(isNull(orgSitePhotos.deletedAt), isNull(orgSitePhotos.yt)));
  return row?.n ?? 0;
}

/** Новое фото полки или обложка ролика: номер задаёт API (из него строится ключ хранилища). */
export async function insertSitePhoto(
  tx: Tx,
  o: {
    id: string;
    storageKey: string;
    shape: SitePhotoRow['shape'];
    width: number;
    height: number;
    bytes: number;
    yt?: string | null;
  },
): Promise<boolean> {
  const rows = await tx
    .insert(orgSitePhotos)
    .values({ ...o, yt: o.yt ?? null })
    .onConflictDoNothing()
    .returning({ id: orgSitePhotos.id });
  return rows.length > 0;
}

/** Ключ файла фото организации (и убранного с полки — его ещё может показывать опубликованная копия). */
export async function sitePhotoKey(tx: Tx, id: string): Promise<string | null> {
  const [row] = await tx
    .select({ key: orgSitePhotos.storageKey })
    .from(orgSitePhotos)
    .where(and(eq(orgSitePhotos.id, id), isNull(orgSitePhotos.yt)));
  return row?.key ?? null;
}

/** Убрать фото с полки: строка остаётся до следующей публикации. Ответ — было ли такое фото на полке. */
export async function markSitePhotoDeleted(tx: Tx, id: string): Promise<boolean> {
  const rows = await tx
    .update(orgSitePhotos)
    .set({ deletedAt: sql`now()` })
    .where(and(eq(orgSitePhotos.id, id), isNull(orgSitePhotos.deletedAt), isNull(orgSitePhotos.yt)))
    .returning({ id: orgSitePhotos.id });
  return rows.length > 0;
}

/** Удалить фото с полки совсем (на него не ссылаются ни сайт, ни версии); ответ — ключ файла или null. */
export async function deleteSitePhotoRow(tx: Tx, id: string): Promise<string | null> {
  const [row] = await tx
    .delete(orgSitePhotos)
    .where(and(eq(orgSitePhotos.id, id), isNull(orgSitePhotos.yt)))
    .returning({ key: orgSitePhotos.storageKey });
  return row?.key ?? null;
}

/**
 * После публикации: убранные с полки фото, на которые больше не ссылается опубликованная копия, — строки
 * удаляются, ключи их файлов — ответом (файлы удаляет API после транзакции).
 */
export async function purgeSitePhotos(tx: Tx, keep: ReadonlySet<string>): Promise<string[]> {
  const ids = [...keep];
  const rows = await tx
    .delete(orgSitePhotos)
    .where(
      and(
        isNotNull(orgSitePhotos.deletedAt),
        ids.length ? notInArray(orgSitePhotos.id, ids) : sql`true`,
      ),
    )
    .returning({ key: orgSitePhotos.storageKey });
  return rows.map((r) => r.key);
}

/** Какие ролики уже с обложкой (из списка `ids`). */
export async function siteVideoCovers(tx: Tx, ids: readonly string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await tx
    .select({ yt: orgSitePhotos.yt })
    .from(orgSitePhotos)
    .where(inArray(orgSitePhotos.yt, [...ids]));
  return new Set(rows.map((r) => r.yt!));
}

/** Ключ файла обложки ролика `yt`; нет — null. */
export async function siteVideoCoverKey(tx: Tx, yt: string): Promise<string | null> {
  const [row] = await tx
    .select({ key: orgSitePhotos.storageKey })
    .from(orgSitePhotos)
    .where(eq(orgSitePhotos.yt, yt));
  return row?.key ?? null;
}

/**
 * Действующие сотрудники для «Добавить из сотрудников» (П3) и фото профиля в «Команде» (мини П6): ФИО,
 * должность — название роли, метка версии фото. Телефон, логин и Telegram сюда не попадают.
 */
export async function siteTeamEmployees(
  tx: Tx,
): Promise<{ id: string; name: string; role: string; photo: string | null }[]> {
  return tx
    .select({
      id: employees.id,
      name: employees.fullName,
      role: roles.name,
      photo: sql<string | null>`left(md5(${employees.photoKey}), 12)`,
    })
    .from(employees)
    .innerJoin(roles, eq(roles.id, employees.roleId))
    .where(eq(employees.active, true))
    .orderBy(asc(employees.fullName), asc(employees.id));
}

/**
 * Ключи фото профиля действующих сотрудников для карточек «Команды» (мини П6) — одним запросом на всю страницу
 * сайта (замечание ревьюера этапа 1: не запрос на карточку). Нет фото — сотрудника нет в ответе.
 */
export async function siteEmployeePhotoKeys(
  tx: Tx,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await tx
    .select({ id: employees.id, key: employees.photoKey })
    .from(employees)
    .where(and(inArray(employees.id, [...new Set(ids)]), eq(employees.active, true)));
  return new Map(rows.flatMap((r) => (r.key ? [[r.id, r.key] as const] : [])));
}

/** Шаблон сайта (справочник платформы, П5). */
export interface SiteTemplateRow {
  code: string;
  name: string;
  description: string;
  style: string;
  theme: Record<string, unknown>;
  blocks: unknown[];
  active: boolean;
  sort: number;
  version: number;
}

const templateColumns = {
  code: siteTemplates.code,
  name: siteTemplates.name,
  description: siteTemplates.description,
  style: siteTemplates.style,
  theme: siteTemplates.theme,
  blocks: siteTemplates.blocks,
  active: siteTemplates.active,
  sort: siteTemplates.sort,
  version: siteTemplates.version,
};

/** Шаблоны: организации — только действующие, Админке — все; по порядку. */
export async function siteTemplateList(
  db: Exec,
  { all = false }: { all?: boolean } = {},
): Promise<SiteTemplateRow[]> {
  const q = db.select(templateColumns).from(siteTemplates);
  return (all ? q : q.where(eq(siteTemplates.active, true))).orderBy(
    asc(siteTemplates.sort),
    asc(siteTemplates.code),
  );
}

/* ═════════════ Сайт без входа (П2, П7) — функции базы 0207 ═════════════ */

/** Что видит посетитель по адресу: нет строки — «Страница не найдена». */
export interface SitePublicRow {
  orgId: string;
  name: string;
  logoKey: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  published: Record<string, unknown>;
  publishedAt: Date;
  searchOn: boolean;
  cppage: boolean;
  /** Первые 30 дней неоплаты: «Написать нам» и «Кабинет клиента» скрыты. */
  formsOff: boolean;
  /** Администратор выключил только «Написать нам». */
  writesOff: boolean;
}

export async function sitePublic(
  db: Exec,
  slug: string,
  today: string,
): Promise<SitePublicRow | null> {
  const rows = await db.execute<{
    org_id: string;
    name: string;
    logo_key: string | null;
    phone: string | null;
    email: string | null;
    address: string | null;
    published: Record<string, unknown>;
    published_at: string | Date;
    search_on: boolean;
    cppage: boolean;
    forms_off: boolean;
    writes_off: boolean;
  }>(sql`select * from app.site_public(${slug}, ${today}::date)`);
  const r = rows[0];
  if (!r) return null;
  return {
    orgId: r.org_id,
    name: r.name,
    logoKey: r.logo_key,
    phone: r.phone,
    email: r.email,
    address: r.address,
    published: r.published,
    publishedAt: new Date(r.published_at),
    searchOn: r.search_on,
    cppage: r.cppage,
    formsOff: r.forms_off,
    writesOff: r.writes_off,
  };
}

/** Карта сайта: адреса видимых сайтов с «Показывать в поиске». */
export async function siteMapRows(
  db: Exec,
  today: string,
): Promise<{ slug: string; publishedAt: Date }[]> {
  const rows = await db.execute<{ slug: string; published_at: string | Date }>(
    sql`select * from app.site_map(${today}::date)`,
  );
  return rows.map((r) => ({ slug: r.slug, publishedAt: new Date(r.published_at) }));
}

/** Жалоба на видимый сайт с сообщениями администраторам платформы; сайт не виден — null. */
export async function siteComplaintAdd(
  db: Exec,
  o: {
    slug: string;
    reason: string;
    body: string;
    ipHash: string;
    today: string;
    /** Сообщение Telegram и строка колокольчика администраторам (шаблон `tgSiteComplaint`). */
    tgText: string;
    bellText: string;
    now: Date;
  },
): Promise<{ id: string; orgId: string; orgName: string } | null> {
  const rows = await db.execute<{ complaint_id: string; org_id: string; org_name: string }>(
    sql`select * from app.site_complaint_add(${o.slug}, ${o.reason}, ${o.body}, ${o.ipHash},
      ${o.today}::date, ${o.tgText}, ${o.bellText}, ${o.now.toISOString()}::timestamptz)`,
  );
  const r = rows[0];
  return r ? { id: r.complaint_id, orgId: r.org_id, orgName: r.org_name } : null;
}

/**
 * «Отправить на проверку» (П7, прототип `siteAdmNotify('review')`): администраторам платформы — Telegram и строка
 * колокольчика (функция `app.site_review_notice`, миграция 0207). Звать в транзакции организации после отметки
 * `review_at`; пустой `tgText` — без Telegram. Возвращает число сообщений в очереди.
 */
export async function siteReviewNotice(
  tx: Tx,
  o: { tgText: string; bellText: string; now: Date },
): Promise<number> {
  const [row] = await tx.execute<{ n: number | string | null }>(
    sql`select app.site_review_notice(${o.tgText}, ${o.bellText}, ${o.now.toISOString()}::timestamptz) as n`,
  );
  return Number(row?.n ?? 0);
}

/* ═════════════ Админка → «Сайты организаций» (П5, П7) ═════════════ */

export interface AdminSiteRow {
  orgId: string;
  name: string;
  slug: string;
  orgStatus: string;
  publishedAt: Date | null;
  offReason: string | null;
  offAt: Date | null;
  reviewAt: Date | null;
  writesOff: boolean;
  siteOn: boolean;
  paidUntil: string | null;
  isDemo: boolean;
  views30: number;
  complaints: number;
  complaintsNew: number;
  appeals30: number;
}

const dateOrNull = (v: string | Date | null): Date | null => (v === null ? null : new Date(v));

export async function adminSites(tx: Tx, today: string): Promise<AdminSiteRow[]> {
  const rows = await tx.execute<{
    org_id: string;
    name: string;
    slug: string;
    org_status: string;
    published_at: string | Date | null;
    off_reason: string | null;
    off_at: string | Date | null;
    review_at: string | Date | null;
    writes_off: boolean;
    site_on: boolean;
    paid_until: string | null;
    is_demo: boolean;
    views30: number;
    complaints: number;
    complaints_new: number;
    appeals30: number;
  }>(sql`select *, paid_until::text as paid_until from app.admin_sites(${today}::date)`);
  return rows.map((r) => ({
    orgId: r.org_id,
    name: r.name,
    slug: r.slug,
    orgStatus: r.org_status,
    publishedAt: dateOrNull(r.published_at),
    offReason: r.off_reason,
    offAt: dateOrNull(r.off_at),
    reviewAt: dateOrNull(r.review_at),
    writesOff: r.writes_off,
    siteOn: r.site_on,
    paidUntil: r.paid_until === null ? null : String(r.paid_until).slice(0, 10),
    isDemo: r.is_demo,
    views30: Number(r.views30),
    complaints: Number(r.complaints),
    complaintsNew: Number(r.complaints_new),
    appeals30: Number(r.appeals30),
  }));
}

/** «Снять с публикации» (причина) или «Разрешить публикацию» (null): новая версия; нет сайта — null. */
export async function adminSiteSetOff(
  tx: Tx,
  orgId: string,
  reason: string | null,
): Promise<number | null> {
  const rows = await tx.execute<{ v: number | null }>(
    sql`select app.admin_site_set_off(${orgId}::uuid, ${reason}) as v`,
  );
  return rows[0]?.v ?? null;
}

/** «Выключить / Включить «Написать нам»»: новая версия; нет сайта или уже так — null (`app.admin_site_writes`). */
export async function adminSiteWrites(tx: Tx, orgId: string, off: boolean): Promise<number | null> {
  const rows = await tx.execute<{ v: number | null }>(
    sql`select app.admin_site_writes(${orgId}::uuid, ${off}) as v`,
  );
  return rows[0]?.v ?? null;
}

export interface AdminSiteComplaintRow {
  id: string;
  orgId: string;
  orgName: string;
  slug: string;
  reason: string;
  body: string;
  status: string;
  resolution: string | null;
  createdAt: Date;
  handledAt: Date | null;
}

export async function adminSiteComplaints(tx: Tx): Promise<AdminSiteComplaintRow[]> {
  const rows = await tx.execute<{
    id: string;
    org_id: string;
    org_name: string;
    slug: string;
    reason: string;
    body: string;
    status: string;
    resolution: string | null;
    created_at: string | Date;
    handled_at: string | Date | null;
  }>(sql`select * from app.admin_site_complaints()`);
  return rows.map((r) => ({
    id: r.id,
    orgId: r.org_id,
    orgName: r.org_name,
    slug: r.slug,
    reason: r.reason,
    body: r.body,
    status: r.status,
    resolution: r.resolution,
    createdAt: new Date(r.created_at),
    handledAt: dateOrNull(r.handled_at),
  }));
}

/** Жалоба разобрана; ответ — организация жалобы, или null (нет новой жалобы). */
export async function adminSiteComplaintDone(
  tx: Tx,
  id: string,
  resolution: string,
): Promise<string | null> {
  const rows = await tx.execute<{ org: string | null }>(
    sql`select app.admin_site_complaint_done(${id}::uuid, ${resolution}) as org`,
  );
  return rows[0]?.org ?? null;
}

/** Новый шаблон (`version` null) или правка по версии; ответ — новая версия или null (код занят, устарело). */
export async function adminSiteTemplateSave(
  tx: Tx,
  t: Omit<SiteTemplateRow, 'version'> & { version: number | null },
): Promise<number | null> {
  const rows = await tx.execute<{ v: number | null }>(
    sql`select app.admin_site_template_save(${t.code}, ${t.name}, ${t.description}, ${t.style},
      ${JSON.stringify(t.theme)}::jsonb, ${JSON.stringify(t.blocks)}::jsonb, ${t.active}, ${t.sort},
      ${t.version}::integer) as v`,
  );
  return rows[0]?.v ?? null;
}

/** «Оплачено до» подписки организации контекста (плашка «сайт виден до …», П7); нет подписки — null. */
export async function sitePaidUntil(tx: Tx): Promise<string | null> {
  const [row] = await tx.select({ paidUntil: orgSubscriptions.paidUntil }).from(orgSubscriptions);
  return row?.paidUntil ?? null;
}

/** Владельцы организации (для сообщений о снятии с публикации): пользователь и имя. */
export async function siteOwnerUsers(tx: Tx): Promise<{ userId: string; name: string }[]> {
  return tx
    .select({ userId: employees.userId, name: employees.shortName })
    .from(employees)
    .innerJoin(roles, eq(roles.id, employees.roleId))
    .innerJoin(users, eq(users.id, employees.userId))
    .where(and(eq(employees.active, true), eq(roles.isOwner, true)))
    .orderBy(asc(employees.shortName));
}

/** Просмотры сайта своей организации по дням с дня `from` (П6): дней без просмотров в ответе нет. */
export async function siteViewDays(tx: Tx, from: string): Promise<{ day: string; n: number }[]> {
  return tx
    .select({ day: siteViews.day, n: siteViews.views })
    .from(siteViews)
    .where(gte(siteViews.day, from))
    .orderBy(asc(siteViews.day));
}

/** Прежние адреса, которые организация сейчас держит за собой (П1): срок ещё не вышел. */
export async function siteHeldSlugs(tx: Tx, today: string): Promise<string[]> {
  const rows = await tx
    .select({ slug: orgSlugHistory.slug })
    .from(orgSlugHistory)
    .where(gte(orgSlugHistory.until, today));
  return rows.map((r) => r.slug);
}
