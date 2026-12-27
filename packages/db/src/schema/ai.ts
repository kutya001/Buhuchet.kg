import {
  AI_CLOSE_REASONS,
  AI_LINE_STATES,
  AI_LOG_RESULTS,
  AI_PROPOSAL_STATES,
} from '@buhuchet/domain';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { recordVersion } from './columns';
import { organizations } from './organizations';
import { appRole, currentOrgId, orgIsolation } from './rls';
import { users } from './users';

/**
 * Подключение ИИ (доработки 25.12.2026; миграция 0213, этап 0 — таблицы всего пакета): вход Claude по
 * OAuth, подключения сотрудников и администраторов платформы, журнал каждого обращения и предложения.
 * У администратора платформы организации нет — `org_id` пуст, его строки видны только в Админке.
 */

const currentUserId = sql`app.current_user_id()`;
const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));
/** Админка вне контекста организации. */
const adminOutsideOrg = sql`${currentOrgId} is null and app.is_platform_admin()`;
const at = (name: string) => timestamp(name, { withTimezone: true });

/**
 * Приложения, которые просят доступ: зарегистрировались сами (`dcr`) или названы своим адресом на claude.ai
 * (`cimd`). Название приложение придумывает себе само — в окне согласия рядом стоит узел адреса возврата. Роль
 * приложения таблицу не видит, только функции `app.ai_client_*`.
 */
export const aiClients = pgTable(
  'ai_clients',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: ['dcr', 'cimd'] }).notNull(),
    name: text('name').notNull(),
    redirectUris: text('redirect_uris').array().notNull(),
    createdAt: at('created_at').notNull().defaultNow(),
    usedAt: at('used_at'),
  },
  (t) => [
    check(
      'ai_clients_check',
      sql`${t.kind} in ('dcr', 'cimd') and char_length(${t.id}) between 8 and 300 and char_length(${t.name}) between 1 and 80 and cardinality(${t.redirectUris}) between 1 and 10`,
    ),
    index('ai_clients_unused_idx')
      .on(t.createdAt)
      .where(sql`${t.usedAt} is null`),
  ],
).enableRLS();

/**
 * Подключение: «Разрешить» нажал сам человек. Закрытое не открывается снова — нужно разрешить заново.
 * Создают и закрывают только функции базы (`app.ai_code_exchange`, `app.ai_connection_close`), вместе со
 * строкой журнала и истории сотрудника; роль приложения читает.
 */
export const aiConnections = pgTable(
  'ai_connections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    clientId: text('client_id').notNull(),
    /** «Claude», «Claude, второй» — как в «Мой ИИ». */
    name: text('name').notNull(),
    /** Узел адреса возврата: claude.ai или свой компьютер. */
    host: text('host').notNull(),
    createdAt: at('created_at').notNull(),
    lastAt: at('last_at').notNull(),
    closedAt: at('closed_at'),
    closedReason: text('closed_reason', { enum: AI_CLOSE_REASONS }),
    closedBy: uuid('closed_by').references(() => users.id, { onDelete: 'restrict' }),
  },
  (t) => [
    check(
      'ai_connections_check',
      sql`(${t.closedAt} is null) = (${t.closedReason} is null) and (${t.closedReason} is null or ${t.closedReason} in (${oneOf(AI_CLOSE_REASONS)})) and char_length(${t.name}) between 1 and 100 and char_length(${t.host}) between 1 and 255`,
    ),
    index('ai_connections_org_idx').on(t.orgId, t.createdAt),
    index('ai_connections_live_user_idx')
      .on(t.userId)
      .where(sql`${t.closedAt} is null`),
    orgIsolation('ai_connections_isolation', t.orgId),
    pgPolicy('ai_connections_admin', {
      as: 'permissive',
      for: 'select',
      to: appRole,
      using: adminOutsideOrg,
    }),
  ],
).enableRLS();

/**
 * Код входа: одноразовый, на 5 минут, обменивается на токены только с тем же адресом возврата и PKCE.
 * Только хеш. Роль приложения не видит — функции `app.ai_code_*`.
 */
export const aiCodes = pgTable(
  'ai_codes',
  {
    hash: text('hash').primaryKey(),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientId: text('client_id').notNull(),
    clientName: text('client_name').notNull(),
    redirectUri: text('redirect_uri').notNull(),
    host: text('host').notNull(),
    challenge: text('challenge').notNull(),
    resource: text('resource').notNull(),
    createdAt: at('created_at').notNull(),
    expiresAt: at('expires_at').notNull(),
    usedAt: at('used_at'),
    connectionId: uuid('connection_id').references(() => aiConnections.id, {
      onDelete: 'cascade',
    }),
  },
  (t) => [
    index('ai_codes_expires_idx').on(t.expiresAt),
    index('ai_codes_user_idx').on(t.userId),
    index('ai_codes_connection_idx').on(t.connectionId),
    orgIsolation('ai_codes_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Токены подключения — только хеши: доступа (час) и продления (меняется при каждом продлении). Прежний
 * токен продления, предъявленный позже минуты, закрывает подключение. Роль приложения не видит.
 */
export const aiTokens = pgTable(
  'ai_tokens',
  {
    hash: text('hash').primaryKey(),
    kind: text('kind', { enum: ['access', 'refresh'] }).notNull(),
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => aiConnections.id, { onDelete: 'cascade' }),
    resource: text('resource').notNull(),
    createdAt: at('created_at').notNull(),
    expiresAt: at('expires_at').notNull(),
    usedAt: at('used_at'),
  },
  (t) => [
    check('ai_tokens_kind_check', sql`${t.kind} in ('access', 'refresh')`),
    index('ai_tokens_connection_idx').on(t.connectionId),
    index('ai_tokens_expires_idx').on(t.expiresAt),
  ],
).enableRLS();

/** Ответ платформы в журнале (прототип `x.ans`): текст, таблица и примечание. */
export interface AiLogAnswer {
  t?: string;
  head?: string[];
  rows?: string[][];
  x?: string;
}
/** Куда ведёт «Открыть запись»: вид записи и её номер. */
export interface AiLogOpen {
  k: string;
  id: string;
}

/**
 * Журнал обращений (П7): строка на каждое обращение, изменить и удалить её не может никто — у роли
 * приложения только чтение и добавление, старше года убирает «Очистка журналов». Имена — снимком:
 * сотрудника и подключение журнал называет так, как они назывались тогда.
 */
export const aiLog = pgTable(
  'ai_log',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    orgId: uuid('org_id')
      .default(currentOrgId)
      .references(() => organizations.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .default(currentUserId)
      .references(() => users.id, { onDelete: 'restrict' }),
    userName: text('user_name').notNull(),
    connectionId: uuid('connection_id').references(() => aiConnections.id, {
      onDelete: 'set null',
    }),
    aiName: text('ai_name').notNull(),
    at: at('at').notNull().defaultNow(),
    /** Раздел: код таблицы доступов, `dict`, `help`, раздел Админки или пусто — само подключение. */
    section: text('section').notNull().default(''),
    /** Имя инструмента; пусто — не запрос (подключение, «Принять», «Отправить»). */
    tool: text('tool').notNull().default(''),
    /** «Что запросил» и «Условия запроса» словами. */
    title: text('title').notNull(),
    args: text('args').notNull().default(''),
    result: text('result', { enum: AI_LOG_RESULTS }).notNull(),
    rows: integer('rows'),
    answer: jsonb('answer').$type<AiLogAnswer>(),
    open: jsonb('open').$type<AiLogOpen>(),
    ms: integer('ms'),
    /** Предложение, по которому записано: из журнала его отменяют (П16). */
    proposalId: uuid('proposal_id').references((): AnyPgColumn => aiProposals.id, {
      onDelete: 'set null',
    }),
    /** Какие строки предложения записаны этим решением: отменяют только их. */
    lineIds: uuid('line_ids').array(),
  },
  (t) => [
    check('ai_log_result_check', sql`${t.result} in (${oneOf(AI_LOG_RESULTS)})`),
    check(
      'ai_log_size_check',
      sql`${t.section} ~ '^[a-z_]{0,20}$' and ${t.tool} ~ '^[a-z0-9_]{0,64}$' and char_length(${t.title}) between 1 and 200 and char_length(${t.args}) <= 2000 and char_length(${t.userName}) <= 200 and char_length(${t.aiName}) <= 100`,
    ),
    index('ai_log_org_idx').on(t.orgId, t.at),
    index('ai_log_org_user_idx').on(t.orgId, t.userId, t.at),
    index('ai_log_at_idx').on(t.at),
    index('ai_log_connection_idx').on(t.connectionId),
    index('ai_log_proposal_idx')
      .on(t.proposalId)
      .where(sql`${t.proposalId} is not null`),
    orgIsolation('ai_log_isolation', t.orgId),
    pgPolicy('ai_log_admin', {
      as: 'permissive',
      for: 'all',
      to: appRole,
      using: adminOutsideOrg,
      withCheck: sql`${adminOutsideOrg} and ${t.orgId} is null`,
    }),
    // Строку пишут только от своего имени и своим временем: за другого и задним числом нельзя.
    pgPolicy('ai_log_insert_guard', {
      as: 'restrictive',
      for: 'insert',
      to: appRole,
      withCheck: sql`${t.userId} = ${currentUserId} and ${t.at} = now()`,
    }),
  ],
).enableRLS();

/**
 * Предложение ИИ (П6, П11, П12): видит и решает только тот, чей ИИ его прислал; без ответа 7 дней — закрыто
 * (`expires_at`, состояние не меняется). `direct` — записано сразу, в режиме «Делать сразу».
 */
export const aiProposals = pgTable(
  'ai_proposals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .default(currentOrgId)
      .references(() => organizations.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .default(currentUserId)
      .references(() => users.id, { onDelete: 'restrict' }),
    connectionId: uuid('connection_id').references(() => aiConnections.id, {
      onDelete: 'set null',
    }),
    /** Вид: `sums`, `kpi`, `tasks`, `comments`, `message` и виды администратора — проверяет код. */
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    /** «Предложение № 12»: по номеру его просят показать снова в чате (миграция 0219). */
    no: integer('no').notNull().generatedAlwaysAsIdentity({ name: 'ai_proposals_no_seq' }),
    /** «Не вошли в предложение: …» — что сервер отсеял при создании (прототип `p.note`). */
    note: text('note').notNull().default(''),
    state: text('state', { enum: AI_PROPOSAL_STATES }).notNull().default('wait'),
    direct: boolean('direct').notNull().default(false),
    createdAt: at('created_at').notNull().defaultNow(),
    expiresAt: at('expires_at').notNull(),
    decidedAt: at('decided_at'),
    version: recordVersion(),
  },
  (t) => [
    unique('ai_proposals_id_user_unique').on(t.id, t.userId),
    uniqueIndex('ai_proposals_no_key').on(t.no),
    check(
      'ai_proposals_check',
      sql`${t.kind} ~ '^[a-z_]{2,20}$' and ${t.state} in (${oneOf(AI_PROPOSAL_STATES)}) and char_length(${t.title}) between 1 and 200 and char_length(${t.note}) <= 1000`,
    ),
    index('ai_proposals_user_idx').on(t.userId, t.createdAt),
    index('ai_proposals_org_idx').on(t.orgId),
    index('ai_proposals_connection_idx').on(t.connectionId),
    orgIsolation('ai_proposals_isolation', t.orgId),
    pgPolicy('ai_proposals_admin', {
      as: 'permissive',
      for: 'all',
      to: appRole,
      using: sql`${adminOutsideOrg} and ${t.orgId} is null`,
      withCheck: sql`${adminOutsideOrg} and ${t.orgId} is null`,
    }),
    // Только своё: предложение видит и решает тот, чей ИИ его прислал, — и владелец чужого не видит.
    pgPolicy('ai_proposals_own', {
      as: 'restrictive',
      for: 'all',
      to: appRole,
      using: sql`${t.userId} = ${currentUserId}`,
      withCheck: sql`${t.userId} = ${currentUserId}`,
    }),
  ],
).enableRLS();

/** Значения записи до и после изменения ИИ: одни и те же поля. */
export interface AiUndoData {
  from: Record<string, unknown>;
  to: Record<string, unknown>;
}

/** Строка предложения: «Было / Станет» и версия записи, на которой оно собрано. */
export const aiProposalLines = pgTable(
  'ai_proposal_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    proposalId: uuid('proposal_id').notNull(),
    orgId: uuid('org_id')
      .default(currentOrgId)
      .references(() => organizations.id, { onDelete: 'restrict' }),
    userId: uuid('user_id').notNull().default(currentUserId),
    ord: smallint('ord').notNull(),
    /** Запись, которую меняет строка: вид и номер; у новой записи номер пуст. */
    entity: text('entity').notNull(),
    entityId: text('entity_id'),
    title: text('title').notNull(),
    before: jsonb('before').$type<Record<string, unknown>>(),
    after: jsonb('after').$type<Record<string, unknown>>().notNull(),
    /** Версия записи при предложении: другая при «Принять» — строка «изменилось». */
    baseVersion: integer('base_version'),
    state: text('state', { enum: AI_LINE_STATES }).notNull().default('wait'),
    /** Почему строка не записана. */
    note: text('note'),
    /** Что получилось: номер созданной или изменённой записи. */
    resultId: text('result_id'),
    /** «Отменить изменение» (П16): что было перед записью (`from`) и что записано (`to`); сейчас не `to` — нельзя. */
    undo: jsonb('undo').$type<AiUndoData>(),
    /** «Отменить изменение»: ставит только функция `app.ai_undo_mark`, один раз. */
    undoneAt: at('undone_at'),
    undoneBy: uuid('undone_by').references(() => users.id, { onDelete: 'restrict' }),
    decidedAt: at('decided_at'),
  },
  (t) => [
    foreignKey({
      name: 'ai_proposal_lines_proposal_fk',
      columns: [t.proposalId, t.userId],
      foreignColumns: [aiProposals.id, aiProposals.userId],
    }).onDelete('cascade'),
    uniqueIndex('ai_proposal_lines_ord_key').on(t.proposalId, t.ord),
    check(
      'ai_proposal_lines_check',
      sql`${t.entity} ~ '^[a-z_]{2,40}$' and ${t.state} in (${oneOf(AI_LINE_STATES)}) and ${t.ord} between 1 and 200 and char_length(${t.title}) between 1 and 300 and char_length(coalesce(${t.note}, '')) <= 500`,
    ),
    check(
      'ai_proposal_lines_undone_check',
      sql`(${t.undoneAt} is null) = (${t.undoneBy} is null) and (${t.undoneAt} is null or ${t.state} = 'accepted')`,
    ),
    index('ai_proposal_lines_org_idx').on(t.orgId),
    // Сколько строк записано сегодня: предел в сутки считается при каждой записи.
    index('ai_proposal_lines_day_idx')
      .on(t.userId, t.decidedAt)
      .where(sql`${t.state} = 'accepted'`),
    orgIsolation('ai_proposal_lines_isolation', t.orgId),
    pgPolicy('ai_proposal_lines_admin', {
      as: 'permissive',
      for: 'all',
      to: appRole,
      using: sql`${adminOutsideOrg} and ${t.orgId} is null`,
      withCheck: sql`${adminOutsideOrg} and ${t.orgId} is null`,
    }),
    // Только своё: предложение видит и решает тот, чей ИИ его прислал, — и владелец чужого не видит.
    pgPolicy('ai_proposal_lines_own', {
      as: 'restrictive',
      for: 'all',
      to: appRole,
      using: sql`${t.userId} = ${currentUserId}`,
      withCheck: sql`${t.userId} = ${currentUserId}`,
    }),
  ],
).enableRLS();

/**
 * Настройки ИИ платформы — одна строка (П12; прототип `AI_PLAT`): вход для ИИ у всех организаций сразу,
 * доступы ИИ администратора по разделам и его режим «Делать сразу». Читают все, меняет администратор.
 */
export const aiPlatform = pgTable(
  'ai_platform',
  {
    id: smallint('id').primaryKey().default(1),
    enabled: boolean('enabled').notNull().default(true),
    access: jsonb('access')
      .$type<Record<string, { r: boolean; w: boolean }>>()
      .notNull()
      .default({}),
    fast: boolean('fast').notNull().default(false),
    /** «Одобрять изменения прямо в чате» у администратора платформы (версия 224, П1). */
    chat: boolean('chat').notNull().default(true),
    updatedAt: at('updated_at').notNull().defaultNow(),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'restrict' }),
    version: recordVersion(),
  },
  (t) => [
    check('ai_platform_one_check', sql`${t.id} = 1`),
    pgPolicy('ai_platform_read', {
      as: 'permissive',
      for: 'select',
      to: appRole,
      using: sql`true`,
    }),
    pgPolicy('ai_platform_admin', {
      as: 'permissive',
      for: 'update',
      to: appRole,
      using: adminOutsideOrg,
      withCheck: adminOutsideOrg,
    }),
  ],
).enableRLS();
