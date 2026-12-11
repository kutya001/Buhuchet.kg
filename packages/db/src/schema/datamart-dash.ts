import {
  DM_LINK_LOG_RESULTS,
  DM_LINK_NAME_MAX,
  DM_LINK_TERMS,
  DM_LINK_VISITOR_MAX,
} from '@buhuchet/domain';
import { sql } from 'drizzle-orm';
import {
  bigint,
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
  uuid,
} from 'drizzle-orm/pg-core';
import { recordVersion, timestamps } from './columns';
import { contractors } from './contractors';
import { dmTemplates } from './datamart';
import { organizations } from './organizations';
import { appRole, currentOrgId, orgIsolation } from './rls';
import { users } from './users';

/*
 * Дашборды «Витрины данных» и просмотр по ссылке с кодом (доработки 11.12.2026: дашборды в Витрине
 * данных и просмотр по ссылке; этап 0, миграции 0198–0199; прототип v207 `modules/vitrina-dash.js`,
 * `modules/vitrina-links.js`). Все таблицы пакета — одной миграцией (п. О-54). Ролям «Витрины данных»
 * все закрыты (`DM_CLOSED_TABLES`): ссылки — с хешами и зашифрованными адресом и кодом, журнал — с
 * адресами IP и именами, память результатов — с чужими строками, представления — личные.
 */

const currentUserId = sql`app.current_user_id()`;
const isPlatformAdmin = sql`app.is_platform_admin()`;
const oneOf = (values: readonly (string | number)[]) =>
  sql.raw(values.map((v) => (typeof v === 'number' ? String(v) : `'${v}'`)).join(', '));
/** Админка вне контекста организации. */
const adminOutsideOrg = sql`${currentOrgId} is null and ${isPlatformAdmin}`;
const hex64 = (col: unknown) => sql`${col} ~ '^[0-9a-f]{64}$'`;

/**
 * Опубликованный дашборд шаблона (блок 2, пункт 4): одна строка на шаблон, номер версии растёт с каждой
 * публикацией. Организация видит дашборд, только если видит сам шаблон (подзапрос идёт под RLS
 * `dm_templates_org_read`: опубликованный или сломанный «Для организаций» с её доступом); меняет только
 * администратор платформы. Черновик — отдельно (`dm_dashboard_drafts`), организациям не виден.
 */
export const dmDashboards = pgTable(
  'dm_dashboards',
  {
    templateId: uuid('template_id')
      .primaryKey()
      .references(() => dmTemplates.id, { onDelete: 'cascade' }),
    /** Страницы и элементы — `Dash` из @buhuchet/domain (проверка `dashProblem`). */
    body: jsonb('body').notNull(),
    /** «Версия N»: 1 у первой публикации. */
    number: integer('number').notNull().default(1),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
    /** Пусто — готовый дашборд платформы из наполнения. */
    publishedBy: uuid('published_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    version: recordVersion(),
  },
  (t) => [
    check(
      'dm_dashboards_fields_check',
      sql`jsonb_typeof(${t.body}) = 'object' and ${t.number} >= 1 and octet_length(${t.body}::text) <= 400000`,
    ),
    pgPolicy('dm_dashboards_admin', {
      as: 'permissive',
      for: 'all',
      to: appRole,
      using: isPlatformAdmin,
      withCheck: isPlatformAdmin,
    }),
    pgPolicy('dm_dashboards_org_read', {
      as: 'permissive',
      for: 'select',
      to: appRole,
      using: sql`${currentOrgId} is not null and exists (select 1 from public.dm_templates d where d.id = ${t.templateId})`,
    }),
  ],
).enableRLS();

/** Черновик дашборда рядом с опубликованной версией (блок 2, пункт 4): только администратор платформы. */
export const dmDashboardDrafts = pgTable(
  'dm_dashboard_drafts',
  {
    templateId: uuid('template_id')
      .primaryKey()
      .references(() => dmTemplates.id, { onDelete: 'cascade' }),
    body: jsonb('body').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    version: recordVersion(),
  },
  (t) => [
    check(
      'dm_dashboard_drafts_fields_check',
      sql`jsonb_typeof(${t.body}) = 'object' and octet_length(${t.body}::text) <= 400000`,
    ),
    pgPolicy('dm_dashboard_drafts_admin', {
      as: 'permissive',
      for: 'all',
      to: appRole,
      using: isPlatformAdmin,
      withCheck: isPlatformAdmin,
    }),
  ],
).enableRLS();

/**
 * Своё представление сотрудника (блок 3): дашборд, изменённый под себя (`body`; пусто — своего вида нет,
 * виден вид по умолчанию), номер версии по умолчанию, на которой он сделан (плашка «Администратор обновил
 * дашборд»), и последние значения срезов и фильтров (`slicers`). Видит и меняет только сам сотрудник:
 * ограничивающая политика по `app.user_id` поверх изоляции организации — ни другой сотрудник, ни
 * владелец, ни администратор платформы.
 */
export const dmDashViews = pgTable(
  'dm_dash_views',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .default(currentOrgId)
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().default(currentUserId),
    templateId: uuid('template_id')
      .notNull()
      .references(() => dmTemplates.id, { onDelete: 'cascade' }),
    body: jsonb('body'),
    baseNumber: integer('base_number'),
    /** Когда изменено своё представление («Ваше представление: изменено …»). */
    changedAt: timestamp('changed_at', { withTimezone: true }),
    slicers: jsonb('slicers'),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    unique('dm_dash_views_user_template_key').on(t.orgId, t.userId, t.templateId),
    // Сотрудник этой организации; удалён — уходит и его представление.
    foreignKey({
      name: 'dm_dash_views_user_fk',
      columns: [t.userId, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('cascade'),
    check(
      'dm_dash_views_fields_check',
      sql`(${t.body} is null or (jsonb_typeof(${t.body}) = 'object' and octet_length(${t.body}::text) <= 400000)) and (${t.body} is null) = (${t.changedAt} is null) and (${t.body} is null or ${t.baseNumber} >= 1) and (${t.slicers} is null or (jsonb_typeof(${t.slicers}) = 'object' and octet_length(${t.slicers}::text) <= 100000))`,
    ),
    index('dm_dash_views_template_idx').on(t.templateId),
    orgIsolation('dm_dash_views_isolation', t.orgId),
    pgPolicy('dm_dash_views_own', {
      as: 'restrictive',
      for: 'all',
      to: appRole,
      using: sql`${t.userId} = ${currentUserId}`,
      withCheck: sql`${t.userId} = ${currentUserId}`,
    }),
  ],
).enableRLS();

/**
 * Ссылка на дашборд с кодом (блок 5, блок 8). Адрес (22 знака) и код (4 знака) — зашифрованными
 * (`slug_enc`, `code_enc`: показать снова в окне ссылки; ключ — у сервера, не в базе) и хешами (по
 * `slug_hash` ссылку находит функция страницы без входа, `code_hash` — SHA-256 адреса с кодом: без адреса
 * код по хешу не подобрать). Ссылка принадлежит организации, как токен. Неверные коды подряд, закрытие ввода
 * и закрытие ссылки ведёт функция `app.dm_link_try_code`; «Сменить код» снимает их и даёт новый номер кода
 * (запомненные браузеры прежнего кода больше не пускает). Ссылки не удаляются: на них ссылается журнал.
 */
export const dmLinks = pgTable(
  'dm_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .default(currentOrgId)
      .references(() => organizations.id, { onDelete: 'restrict' }),
    templateId: uuid('template_id')
      .notNull()
      .references(() => dmTemplates.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    /** Срок, дней: 7, 30, 90 или 180; продления нет. */
    term: integer('term').notNull(),
    /** Последний день действия (по Бишкеку, включительно). */
    till: date('till', { mode: 'string' }).notNull(),
    /** Закреплённый контрагент («Только контрагент …»); пусто — все контрагенты. */
    contractorId: uuid('contractor_id'),
    /** Закреплённые параметры шаблона `{ код: значение }`; пусто — выбирает тот, кто открыл. */
    params: jsonb('params'),
    /** «Сообщать мне об открытиях» — выдавшему. */
    notify: boolean('notify').notNull().default(false),
    slugHash: text('slug_hash').notNull().unique(),
    slugEnc: text('slug_enc').notNull(),
    codeHash: text('code_hash').notNull(),
    codeEnc: text('code_enc').notNull(),
    codeVersion: integer('code_version').notNull().default(1),
    codeAt: timestamp('code_at', { withTimezone: true }).notNull().defaultNow(),
    /** Неверные коды подряд (до верного или до закрытия ввода). */
    fails: integer('fails').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    /** Закрыта после 10 неверных кодов за сутки — до «Сменить код». */
    closedAt: timestamp('closed_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedBy: uuid('revoked_by').references(() => users.id),
    /** Напоминание «ссылка истекает» отправлено (этап 2). */
    soonSentAt: timestamp('soon_sent_at', { withTimezone: true }),
    /** Кто выдал — сотрудник этой организации (составной ключ `dm_links_created_by_fk` ниже). */
    createdBy: uuid('created_by').notNull().default(currentUserId),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    unique('dm_links_id_org_unique').on(t.id, t.orgId),
    // Выдал сотрудник этой организации (администратор платформы без организации выдать не может).
    foreignKey({
      name: 'dm_links_created_by_fk',
      columns: [t.createdBy, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }),
    foreignKey({
      name: 'dm_links_contractor_fk',
      columns: [t.contractorId, t.orgId],
      foreignColumns: [contractors.id, contractors.orgId],
    }).onDelete('cascade'),
    check(
      'dm_links_fields_check',
      sql`char_length(btrim(${t.name})) between 1 and ${sql.raw(String(DM_LINK_NAME_MAX))} and ${t.term} in (${oneOf(DM_LINK_TERMS)}) and ${hex64(t.slugHash)} and ${hex64(t.codeHash)} and char_length(${t.slugEnc}) between 1 and 200 and char_length(${t.codeEnc}) between 1 and 200 and ${t.codeVersion} >= 1 and ${t.fails} >= 0 and (${t.params} is null or jsonb_typeof(${t.params}) = 'object')`,
    ),
    check('dm_links_revoke_check', sql`(${t.revokedAt} is null) = (${t.revokedBy} is null)`),
    index('dm_links_org_idx').on(t.orgId, t.createdAt),
    index('dm_links_contractor_idx')
      .on(t.orgId, t.contractorId)
      .where(sql`${t.contractorId} is not null`),
    index('dm_links_template_idx').on(t.templateId),
    orgIsolation('dm_links_isolation', t.orgId),
    // Админка: ссылки всех организаций — список и «Отозвать» при утечке (блок 6, пункт 3). Адрес и код
    // администратору не отдаёт API; правка вне организации — только отзыв.
    pgPolicy('dm_links_admin_read', {
      as: 'permissive',
      for: 'select',
      to: appRole,
      using: adminOutsideOrg,
    }),
    pgPolicy('dm_links_admin_revoke', {
      as: 'permissive',
      for: 'update',
      to: appRole,
      using: adminOutsideOrg,
      withCheck: sql`${adminOutsideOrg} and ${t.revokedAt} is not null`,
    }),
    // Выдаёт сотрудник организации от своего имени, ссылку с чистым счётом; администратор платформы не
    // выдаёт.
    pgPolicy('dm_links_insert_guard', {
      as: 'restrictive',
      for: 'insert',
      to: appRole,
      withCheck: sql`${t.createdBy} = ${currentUserId} and ${currentOrgId} is not null and ${t.revokedAt} is null and ${t.closedAt} is null and ${t.lockedUntil} is null and ${t.fails} = 0 and ${t.codeVersion} = 1`,
    }),
    // Отозванная ссылка не возвращается; отзывает тот, кто вошёл.
    pgPolicy('dm_links_update_guard', {
      as: 'restrictive',
      for: 'update',
      to: appRole,
      using: sql`${t.revokedAt} is null`,
      withCheck: sql`${t.revokedAt} is null or ${t.revokedBy} = ${currentUserId}`,
    }),
    pgPolicy('dm_links_no_delete', {
      as: 'restrictive',
      for: 'delete',
      to: appRole,
      using: sql`false`,
    }),
  ],
).enableRLS();

/**
 * Браузеры, где верный код ссылки запомнен на сутки: в cookie — случайный токен, здесь — его SHA-256,
 * номер кода и имя, которое ввёл человек (для журнала смены параметра и «Обновить данные»). Роль
 * приложения таблицу не видит и не меняет: только функции `app.dm_link_*` (миграция 0199).
 */
export const dmLinkGrants = pgTable(
  'dm_link_grants',
  {
    tokenHash: text('token_hash').primaryKey(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    linkId: uuid('link_id').notNull(),
    codeVersion: integer('code_version').notNull(),
    name: text('name').notNull(),
    /**
     * Параметры, с которыми браузер последний раз получил данные: смену параметра журнал открытий узнаёт
     * сам, а не со слов браузера (`app.dm_link_seen`); пусто — данных ещё не было.
     */
    params: jsonb('params'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'dm_link_grants_link_fk',
      columns: [t.linkId, t.orgId],
      foreignColumns: [dmLinks.id, dmLinks.orgId],
    }).onDelete('cascade'),
    check(
      'dm_link_grants_fields_check',
      sql`${hex64(t.tokenHash)} and char_length(${t.name}) between 1 and ${sql.raw(String(DM_LINK_VISITOR_MAX))} and (${t.params} is null or (jsonb_typeof(${t.params}) = 'object' and octet_length(${t.params}::text) <= 64000))`,
    ),
    index('dm_link_grants_link_idx').on(t.linkId, t.createdAt),
    orgIsolation('dm_link_grants_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Журнал открытий по ссылке (блок 6): когда, итог, имя («указал сам»), адрес IP, страна и город (если их
 * дал хостинг), устройство, браузер и система, подробности. Хранится год (задача «Очистка журналов»).
 * Неверные коды, закрытие и «отозвана или истекла» пишет функция `app.dm_link_try_code`, смену параметра и
 * «Обновить данные» — API в контексте организации ссылки. Записи не меняются.
 */
export const dmLinkLog = pgTable(
  'dm_link_log',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    orgId: uuid('org_id')
      .notNull()
      .default(currentOrgId)
      .references(() => organizations.id, { onDelete: 'restrict' }),
    linkId: uuid('link_id').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    result: text('result', { enum: DM_LINK_LOG_RESULTS }).notNull(),
    name: text('name'),
    /** Открыто со страницы контрагента (блок 7): имя — название контрагента. */
    fromPage: boolean('from_page').notNull().default(false),
    ip: text('ip'),
    country: text('country'),
    city: text('city'),
    /** «ПК» или «Телефон» (`pageDevice`). */
    device: text('device'),
    browser: text('browser'),
    os: text('os'),
    note: text('note'),
  },
  (t) => [
    foreignKey({
      name: 'dm_link_log_link_fk',
      columns: [t.linkId, t.orgId],
      foreignColumns: [dmLinks.id, dmLinks.orgId],
    }).onDelete('cascade'),
    check(
      'dm_link_log_fields_check',
      sql`${t.result} in (${oneOf(DM_LINK_LOG_RESULTS)}) and char_length(coalesce(${t.name}, '')) <= ${sql.raw(String(DM_LINK_VISITOR_MAX))} and char_length(coalesce(${t.ip}, '')) <= 64 and char_length(coalesce(${t.country}, '')) <= 64 and char_length(coalesce(${t.city}, '')) <= 100 and char_length(coalesce(${t.device}, '')) <= 20 and char_length(coalesce(${t.browser}, '')) <= 60 and char_length(coalesce(${t.os}, '')) <= 60 and char_length(coalesce(${t.note}, '')) <= 300`,
    ),
    index('dm_link_log_link_idx').on(t.linkId, t.at),
    index('dm_link_log_org_idx').on(t.orgId, t.at),
    // Ночная очистка старше года.
    index('dm_link_log_at_idx').on(t.at),
    orgIsolation('dm_link_log_isolation', t.orgId),
    pgPolicy('dm_link_log_admin_read', {
      as: 'permissive',
      for: 'select',
      to: appRole,
      using: adminOutsideOrg,
    }),
  ],
).enableRLS();

/**
 * «Общая память» результатов шаблона для дашбордов (блок 1, пункт 3; блок 8, пункт 5): одинаковый запуск
 * (организация, шаблон, параметры, область) 5 минут отдаётся отсюда, а не новым запросом к базе — на
 * Vercel у процессов нет общей памяти. Результат лежит частями (`part` из `parts`): ответ на 50 000 строк
 * не проходит предел ответа сервера (блок 1, пункт 7); текст части сжимает сама база (TOAST). Шаблон
 * Админки — без организации, только вне её контекста.
 */
export const dmDashCache = pgTable(
  'dm_dash_cache',
  {
    /** SHA-256 ключа запуска (`dashCacheKey`). */
    key: text('key').notNull(),
    part: integer('part').notNull(),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    templateId: uuid('template_id')
      .notNull()
      .references(() => dmTemplates.id, { onDelete: 'cascade' }),
    parts: integer('parts').notNull(),
    /** Столбцы результата (без «Контрагента»). */
    columns: jsonb('columns').notNull(),
    rowCount: integer('row_count').notNull(),
    more: boolean('more').notNull(),
    ms: integer('ms').notNull(),
    /** Строки части — JSON-массив, как его отдаёт метод. */
    data: text('data').notNull(),
    /** «Данные на …»: когда выполнен запуск. */
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'dm_dash_cache_pkey', columns: [t.key, t.part] }),
    check(
      'dm_dash_cache_fields_check',
      sql`${hex64(t.key)} and ${t.part} >= 0 and ${t.parts} >= 1 and ${t.part} < ${t.parts} and ${t.rowCount} >= 0 and ${t.ms} >= 0 and jsonb_typeof(${t.columns}) = 'array' and ${t.expiresAt} > ${t.at}`,
    ),
    index('dm_dash_cache_expires_idx').on(t.expiresAt),
    index('dm_dash_cache_org_idx').on(t.orgId),
    orgIsolation('dm_dash_cache_isolation', t.orgId),
    pgPolicy('dm_dash_cache_admin', {
      as: 'permissive',
      for: 'all',
      to: appRole,
      using: sql`${t.orgId} is null and ${adminOutsideOrg}`,
      withCheck: sql`${t.orgId} is null and ${adminOutsideOrg}`,
    }),
  ],
).enableRLS();
