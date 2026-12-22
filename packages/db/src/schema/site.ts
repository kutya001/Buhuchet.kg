import {
  SITE_APPEAL_KINDS,
  SITE_APPEAL_RESULTS,
  SITE_APPEAL_STATUSES,
  SITE_COMPLAINT_REASONS,
  SITE_COMPLAINT_STATUSES,
  SITE_MESSAGE_AUTHORS,
  SITE_MESSAGE_MAX,
  SITE_PHOTO_SHAPES,
} from '@buhuchet/domain';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { recordVersion, timestamps } from './columns';
import { contractors } from './contractors';
import { organizations } from './organizations';
import { appRole, currentOrgId, orgIsolation, platformReadOnly } from './rls';
import { users } from './users';

/*
 * Сайт организации (доработки 20.12.2026: «Сайт организации с конструктором и обращения через сайт», П1–П10;
 * прототип v212 `organization.site`, `siteAppeals`, `siteComplaints`, refDB `siteTemplates`). Этап 0 плана стенда
 * v212–v214 — только таблицы (одна миграция пакета, п. О-54): пишут и читают их этапы 1–2. Страница без входа
 * (П2) читает опубликованную копию и пишет обращения, жалобы и просмотры функциями базы, как страница
 * контрагента (`app.contractor_page_*`): у роли приложения без контекста организации строк не видно.
 */

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

/** Ключ состава страницы — jsonb-объект (снимок: тема, блоки, кнопки связи, SEO; схема — `@buhuchet/domain`). */
const isObject = (column: unknown) => sql`jsonb_typeof(${column}) = 'object'`;

/**
 * Сайт организации — одна строка на организацию (прототип `ORG.site`): черновик и опубликованная копия
 * (П2: посетитель видит только её), «Показывать в поиске», снятие с публикации администратором платформы с
 * причиной и «Отправить на проверку» (П7), галочка «Правила размещения», кто получает уведомления об
 * обращениях (пусто — владельцы, П8), формы обращений выключены администратором (`writes_off`, прототип
 * `wrOff`), телефоны, отмеченные «Спам», и блокировка правки (П6: второй видит «Страницу сейчас правит …»,
 * блокировка снимается сама через 10 минут).
 */
export const orgSites = pgTable(
  'org_sites',
  {
    orgId: uuid('org_id')
      .primaryKey()
      .default(currentOrgId)
      .references(() => organizations.id, { onDelete: 'restrict' }),
    draft: jsonb('draft').$type<Record<string, unknown>>().notNull(),
    published: jsonb('published').$type<Record<string, unknown>>(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    publishedBy: uuid('published_by'),
    searchOn: boolean('search_on').notNull().default(true),
    rulesOk: boolean('rules_ok').notNull().default(false),
    offReason: text('off_reason'),
    offAt: timestamp('off_at', { withTimezone: true }),
    reviewAt: timestamp('review_at', { withTimezone: true }),
    writesOff: boolean('writes_off').notNull().default(false),
    recipients: uuid('recipients').array(),
    spamPhones: text('spam_phones')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    lockUser: uuid('lock_user'),
    lockAt: timestamp('lock_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id),
    updatedBy: uuid('updated_by').references(() => users.id),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    check('org_sites_draft_check', isObject(t.draft)),
    check('org_sites_published_check', sql`${t.published} is null or ${isObject(t.published)}`),
    check(
      'org_sites_published_at_check',
      sql`(${t.published} is null) = (${t.publishedAt} is null)`,
    ),
    check('org_sites_off_check', sql`(${t.offReason} is null) = (${t.offAt} is null)`),
    check(
      'org_sites_off_reason_check',
      sql`${t.offReason} is null or char_length(${t.offReason}) between 1 and ${sql.raw(String(SITE_MESSAGE_MAX))}`,
    ),
    check('org_sites_lock_check', sql`(${t.lockUser} is null) = (${t.lockAt} is null)`),
    // Кто опубликовал и кто правит — пользователь своей организации (как `file_folders_created_by_fk`).
    foreignKey({
      name: 'org_sites_published_by_fk',
      columns: [t.publishedBy, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'org_sites_lock_user_fk',
      columns: [t.lockUser, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('restrict'),
    orgIsolation('org_sites_isolation', t.orgId),
    // Сайт правят только от своего имени (как папки, 0203); права на столбцы — в миграции 0206.
    pgPolicy('org_sites_update_guard', {
      as: 'restrictive',
      for: 'update',
      to: appRole,
      using: sql`true`,
      withCheck: sql`${t.updatedBy} = app.current_user_id()`,
    }),
    // Новый сайт — без снятия с публикации и «Формы выключены»: их ставят только функции Админки (этап 1);
    // удалять сайт роль приложения не может (миграция 0206), иначе удаление и новая строка обошли бы снятие.
    pgPolicy('org_sites_insert_guard', {
      as: 'restrictive',
      for: 'insert',
      to: appRole,
      withCheck: sql`${t.offReason} is null and ${t.offAt} is null and not ${t.writesOff}`,
    }),
  ],
).enableRLS();

/** Опубликованные версии сайта — последние 10 можно вернуть в черновик (П6; прототип `site.vers`). */
export const orgSiteVersions = pgTable(
  'org_site_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .default(currentOrgId)
      .references(() => organizations.id, { onDelete: 'restrict' }),
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
    publishedBy: uuid('published_by'),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('org_site_versions_snapshot_check', isObject(t.snapshot)),
    foreignKey({
      name: 'org_site_versions_published_by_fk',
      columns: [t.publishedBy, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('restrict'),
    index('org_site_versions_org_idx').on(t.orgId, t.publishedAt.desc()),
    orgIsolation('org_site_versions_isolation', t.orgId),
  ],
).enableRLS();

/**
 * «Фото сайта» — общая полка организации (П4; прототип `site.photos`): уменьшенная копия в хранилище под ключом
 * `org/<org_id>/site/<id>`, форма обрезки и размеры. Не больше 60 на сайт (предел — API), память организации
 * не занимают, в «Файловом менеджере» не показываются. Номер задаёт API до загрузки (из него строится ключ).
 */
export const orgSitePhotos = pgTable(
  'org_site_photos',
  {
    id: uuid('id').primaryKey(),
    orgId: uuid('org_id')
      .notNull()
      .default(currentOrgId)
      .references(() => organizations.id, { onDelete: 'restrict' }),
    storageKey: text('storage_key').notNull(),
    shape: text('shape', { enum: SITE_PHOTO_SHAPES }).notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    bytes: integer('bytes').notNull(),
    createdBy: uuid('created_by').default(sql`app.current_user_id()`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Убрано с полки (этап 1): из черновика ссылки сняты сразу, а файл и строка живут, пока на фото ссылается
     * опубликованная копия — их убирает следующая публикация (ТЗ П4: «опубликованный сайт меняется только
     * после «Опубликовать изменения»»).
     */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /**
     * Обложка ролика YouTube (ТЗ П3, блок «Видео»): номер ролика; платформа берёт обложку один раз при
     * сохранении и хранит у себя. Такие строки в предел 60 фото не входят и на полке не показываются.
     */
    yt: text('yt'),
  },
  (t) => [
    unique('org_site_photos_id_org_unique').on(t.id, t.orgId),
    uniqueIndex('org_site_photos_storage_key').on(t.storageKey),
    uniqueIndex('org_site_photos_yt_key')
      .on(t.orgId, t.yt)
      .where(sql`${t.yt} is not null`),
    check('org_site_photos_yt_check', sql`${t.yt} is null or ${t.yt} ~ '^[A-Za-z0-9_-]{11}$'`),
    // Кто загрузил — только сам вошедший (замечание ревьюера этапа 0): строку за другого не вставить.
    pgPolicy('org_site_photos_insert_guard', {
      as: 'restrictive',
      for: 'insert',
      to: appRole,
      withCheck: sql`${t.createdBy} = app.current_user_id() and ${t.deletedAt} is null`,
    }),
    // Роль приложения правит у фото только `deleted_at` (права на столбец — в миграции 0207) и только так:
    // убрать с полки фото, а не обложку ролика; вернуть убранное фото нельзя (замечание ревьюера этапа 1).
    pgPolicy('org_site_photos_update_guard', {
      as: 'restrictive',
      for: 'update',
      to: appRole,
      using: sql`${t.deletedAt} is null and ${t.yt} is null`,
      withCheck: sql`${t.deletedAt} is not null`,
    }),
    check('org_site_photos_shape_check', sql`${t.shape} in (${inList(SITE_PHOTO_SHAPES)})`),
    check(
      'org_site_photos_size_check',
      sql`${t.width} between 1 and 4096 and ${t.height} between 1 and 4096 and ${t.bytes} > 0`,
    ),
    index('org_site_photos_org_idx').on(t.orgId, t.createdAt),
    orgIsolation('org_site_photos_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Обращения (П8, П9; прототип `siteAppeals`): заявка и вопрос с сайта («Написать нам»), сообщение контрагента
 * со своей страницы («Написать бухгалтеру»). «Новое» → «В работе» → «Закрыто» с итогом; ответственный —
 * сотрудник, взявший в работу; «Создать контрагента» — ссылка на созданного; повторные обращения с того же
 * телефона — в `repeats` (прототип `more`). Адрес посетителя — только отпечаток (пределы от спама, П8).
 */
export const siteAppeals = pgTable(
  'site_appeals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .default(currentOrgId)
      .references(() => organizations.id, { onDelete: 'restrict' }),
    kind: text('kind', { enum: SITE_APPEAL_KINDS }).notNull(),
    name: text('name').notNull(),
    phone: text('phone'),
    tg: text('tg'),
    firm: text('firm'),
    needs: text('needs')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    body: text('body').notNull().default(''),
    contractorId: uuid('contractor_id'),
    /**
     * Контрагент, созданный из обращения: ключ (created_contractor_id, org_id) с ON DELETE SET NULL
     * (created_contractor_id) — в миграции 0206 (Drizzle не умеет SET NULL части ключа): удалённый контрагент
     * не мешает обращению.
     */
    createdContractorId: uuid('created_contractor_id'),
    status: text('status', { enum: SITE_APPEAL_STATUSES }).notNull().default('new'),
    result: text('result', { enum: SITE_APPEAL_RESULTS }),
    responsibleId: uuid('responsible_id'),
    note: text('note').notNull().default(''),
    repeats: jsonb('repeats')
      .$type<Record<string, unknown>[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    ipHash: text('ip_hash'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    /** Повторное уведомление о «Новом» дольше рабочего дня уже ушло (П8; прототип `rep`) — одно на обращение. */
    repeatAt: timestamp('repeat_at', { withTimezone: true }),
    updatedBy: uuid('updated_by').references(() => users.id),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    unique('site_appeals_id_org_unique').on(t.id, t.orgId),
    // Сообщения контрагента уходят вместе с ним: удаление контрагента каскадное (`deleteContractor`).
    foreignKey({
      name: 'site_appeals_contractor_fk',
      columns: [t.contractorId, t.orgId],
      foreignColumns: [contractors.id, contractors.orgId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'site_appeals_responsible_fk',
      columns: [t.responsibleId, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('restrict'),
    check('site_appeals_kind_check', sql`${t.kind} in (${inList(SITE_APPEAL_KINDS)})`),
    check('site_appeals_status_check', sql`${t.status} in (${inList(SITE_APPEAL_STATUSES)})`),
    check(
      'site_appeals_result_check',
      sql`${t.result} is null or ${t.result} in (${inList(SITE_APPEAL_RESULTS)})`,
    ),
    check('site_appeals_closed_check', sql`(${t.status} = 'done') = (${t.closedAt} is not null)`),
    check(
      'site_appeals_text_check',
      sql`char_length(${t.name}) between 1 and 120 and char_length(${t.body}) <= ${sql.raw(String(SITE_MESSAGE_MAX))}`,
    ),
    // Сообщение контрагента — всегда от контрагента (страница по ссылке, П9).
    check('site_appeals_cp_check', sql`${t.kind} <> 'cp' or ${t.contractorId} is not null`),
    check('site_appeals_repeats_check', sql`jsonb_typeof(${t.repeats}) = 'array'`),
    index('site_appeals_org_idx').on(t.orgId, t.status, t.createdAt.desc()),
    index('site_appeals_phone_idx')
      .on(t.orgId, t.phone)
      .where(sql`${t.phone} is not null`),
    index('site_appeals_contractor_idx')
      .on(t.orgId, t.contractorId)
      .where(sql`${t.contractorId} is not null`),
    orgIsolation('site_appeals_isolation', t.orgId),
    pgPolicy('site_appeals_update_guard', {
      as: 'restrictive',
      for: 'update',
      to: appRole,
      using: sql`true`,
      withCheck: sql`${t.updatedBy} = app.current_user_id()`,
    }),
  ],
).enableRLS();

/** Переписка по обращению: ответы сотрудников и сообщения контрагента (П9: раздел «Сообщения» страницы). */
export const siteAppealMessages = pgTable(
  'site_appeal_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .default(currentOrgId)
      .references(() => organizations.id, { onDelete: 'restrict' }),
    appealId: uuid('appeal_id').notNull(),
    author: text('author', { enum: SITE_MESSAGE_AUTHORS }).notNull(),
    userId: uuid('user_id').references(() => users.id),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'site_appeal_messages_appeal_fk',
      columns: [t.appealId, t.orgId],
      foreignColumns: [siteAppeals.id, siteAppeals.orgId],
    }).onDelete('cascade'),
    check(
      'site_appeal_messages_author_check',
      sql`${t.author} in (${inList(SITE_MESSAGE_AUTHORS)})`,
    ),
    check(
      'site_appeal_messages_staff_check',
      sql`(${t.author} = 'staff') = (${t.userId} is not null)`,
    ),
    check(
      'site_appeal_messages_body_check',
      sql`char_length(${t.body}) between 1 and ${sql.raw(String(SITE_MESSAGE_MAX))}`,
    ),
    index('site_appeal_messages_appeal_idx').on(t.appealId, t.createdAt),
    orgIsolation('site_appeal_messages_isolation', t.orgId),
    // Роль приложения пишет только ответ сотрудника от своего имени; сообщение контрагента — функция страницы.
    pgPolicy('site_appeal_messages_insert_guard', {
      as: 'restrictive',
      for: 'insert',
      to: appRole,
      withCheck: sql`${t.author} = 'staff' and ${t.userId} = app.current_user_id()`,
    }),
  ],
).enableRLS();

/**
 * Прежние адреса организации (П1): сайт по старому адресу 90 дней ведёт на новый, и этот адрес в это время не
 * отдаётся другой организации. Адрес без учёта регистра — один на всю платформу (проверяет и функция смены
 * адреса этапа 2: занятость считается по всем организациям).
 */
export const orgSlugHistory = pgTable(
  'org_slug_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .default(currentOrgId)
      .references(() => organizations.id, { onDelete: 'restrict' }),
    slug: text('slug').notNull(),
    until: date('until', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('org_slug_history_slug_key').on(sql`lower(${t.slug})`),
    index('org_slug_history_org_idx').on(t.orgId),
    orgIsolation('org_slug_history_isolation', t.orgId),
    // Прежний адрес держится не дольше 90 дней от записи (UPDATE роли приложения закрыт, 0206): строкой с
    // далёким сроком чужие адреса не занять.
    pgPolicy('org_slug_history_insert_guard', {
      as: 'restrictive',
      for: 'insert',
      to: appRole,
      withCheck: sql`${t.until} <= (now() at time zone 'Asia/Bishkek')::date + 90`,
    }),
  ],
).enableRLS();

/** Просмотры сайта по дням за 30 дней, без сторонних счётчиков (П6); пишет функция страницы без входа. */
export const siteViews = pgTable(
  'site_views',
  {
    orgId: uuid('org_id')
      .notNull()
      .default(currentOrgId)
      .references(() => organizations.id, { onDelete: 'restrict' }),
    day: date('day', { mode: 'string' }).notNull(),
    views: integer('views').notNull().default(0),
  },
  (t) => [
    primaryKey({ name: 'site_views_pk', columns: [t.orgId, t.day] }),
    check('site_views_views_check', sql`${t.views} >= 0`),
    orgIsolation('site_views_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Готовые шаблоны сайта — справочник платформы (П5; refDB `siteTemplates`, 16 шаблонов по замечаниям 20.12):
 * стиль, тема и набор блоков с шириной. Роль приложения только читает; правка в Админке — этап 1 (функцией базы).
 */
export const siteTemplates = pgTable(
  'site_templates',
  {
    code: text('code').primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    style: text('style').notNull(),
    theme: jsonb('theme').$type<Record<string, unknown>>().notNull(),
    blocks: jsonb('blocks').$type<unknown[]>().notNull(),
    active: boolean('active').notNull().default(true),
    sort: integer('sort').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id),
    updatedBy: uuid('updated_by').references(() => users.id),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    check('site_templates_code_check', sql`${t.code} ~ '^[a-z][a-z0-9_-]{0,31}$'`),
    check('site_templates_theme_check', isObject(t.theme)),
    check('site_templates_blocks_check', sql`jsonb_typeof(${t.blocks}) = 'array'`),
    platformReadOnly('site_templates_read'),
  ],
).enableRLS();

/**
 * Жалобы на сайты организаций (П7): причина, текст до 1 000 знаков, отпечаток адреса (не больше 3 в час). Видит
 * только администратор платформы: у роли приложения политик нет, пишут и читают функции базы страницы без входа
 * и Админки (этап 1), как документы заявки (`platform_lead_docs`). Организация жалоб на себя не видит.
 */
export const siteComplaints = pgTable(
  'site_complaints',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    targetOrgId: uuid('target_org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    slug: text('slug').notNull(),
    reason: text('reason', { enum: SITE_COMPLAINT_REASONS }).notNull(),
    body: text('body').notNull().default(''),
    status: text('status', { enum: SITE_COMPLAINT_STATUSES }).notNull().default('new'),
    resolution: text('resolution'),
    ipHash: text('ip_hash'),
    handledBy: uuid('handled_by').references(() => users.id),
    handledAt: timestamp('handled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('site_complaints_reason_check', sql`${t.reason} in (${inList(SITE_COMPLAINT_REASONS)})`),
    check('site_complaints_status_check', sql`${t.status} in (${inList(SITE_COMPLAINT_STATUSES)})`),
    check(
      'site_complaints_body_check',
      sql`char_length(${t.body}) <= ${sql.raw(String(SITE_MESSAGE_MAX))}`,
    ),
    index('site_complaints_status_idx').on(t.status, t.createdAt.desc()),
    index('site_complaints_org_idx').on(t.targetOrgId),
  ],
).enableRLS();
