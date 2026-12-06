import {
  CODE_KINDS,
  INBOX_ERROR_MAX,
  INBOX_FILE_NAME_MAX,
  INBOX_KINDS,
  INBOX_SENDER_MAX,
  INBOX_STATUSES,
  INBOX_TEXT_MAX,
  JOURNAL_CHAT_KINDS,
  JOURNAL_HIDES,
  NOTIFY_STORED_KINDS,
  NOTIFY_MODES,
  OUTBOX_KINDS,
  OUTBOX_STATUSES,
  TG_NOTICE_CODES,
  TG_NOTICE_DAYS,
  type BotMessage,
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
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { recordVersion, timestamps } from './columns';
import { organizations } from './organizations';
import { orgIsolation } from './rls';
import { users } from './users';

/** Пользователь и его организация (пусто у администратора платформы) — общая пара столбцов. */
const owner = () => ({
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** Пусто — администратор платформы. */
  orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'restrict' }),
});

/**
 * Привязанный Telegram (ТЗ «Телеграм бот для любых уведомлений»): у пользователя — один чат, а один
 * Telegram можно привязать к нескольким логинам (тогда в сообщениях указывается организация).
 * Бот пишет в чат по chat_id; имя пользователя и имя в Telegram — чтобы показать, куда привязано.
 */
export const telegramLinks = pgTable(
  'telegram_links',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'restrict' }),
    chatId: bigint('chat_id', { mode: 'number' }).notNull(),
    username: text('username'),
    firstName: text('first_name'),
    linkedAt: timestamp('linked_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Бот остановлен: человек заблокировал или удалил бота, Telegram отвечает 403 (ТЗ «Доработки
     * 06.12.2026: исправления по аудиту», П15). Сообщения ему в очередь не ставятся; «Запустить»
     * (/start) снимает отметку. Пусто — бот работает.
     */
    botStoppedAt: timestamp('bot_stopped_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'telegram_links_user_org_fk',
      columns: [t.userId, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('cascade'),
    index('telegram_links_chat_idx').on(t.chatId),
    orgIsolation('telegram_links_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Одноразовые токены ссылки t.me/бот?start=токен (15 минут). В базе — только SHA-256 токена; у
 * пользователя действует только последняя ссылка. Использованный токен остаётся с отметкой, чтобы
 * повтор того же сообщения от Telegram не ответил «ссылка недействительна».
 */
export const telegramLinkTokens = pgTable(
  'telegram_link_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    ...owner(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'telegram_link_tokens_user_org_fk',
      columns: [t.userId, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('cascade'),
    index('telegram_link_tokens_user_idx').on(t.userId),
    orgIsolation('telegram_link_tokens_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Коды «Забыли пароль?» (ТЗ «Восстановление пароля через Telegram»): 10 минут, не больше 3 в час на
 * логин (поэтому строки хранятся и после использования), действует только последний код, не больше
 * 5 неверных вводов. В базе — хеш argon2id кода, не сам код.
 */
export const passwordResetCodes = pgTable(
  'password_reset_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...owner(),
    codeHash: text('code_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'password_reset_codes_user_org_fk',
      columns: [t.userId, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('cascade'),
    index('password_reset_codes_user_idx').on(t.userId, t.createdAt),
    orgIsolation('password_reset_codes_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Чем подтверждается следующая привязка Telegram пользователя (решение заказчика 07.11.2026, Р-13 Б;
 * docs/deviations.md п. О-20). `chat_id` — чат, отвязанный последним: новый чат после «Отвязать»
 * подтверждается кодом из него, как и замена привязанного; `username`, `first_name` — его имя для
 * подсказки «Прежний Telegram …» в «Мой профиль» (у отвязавших до миграции 0104 — пусто).
 * `free_until` — до какого момента Telegram привязывается без кода (владелец или администратор
 * платформы сбросил пароль: доступа к прежнему Telegram у пользователя может не быть). Удачная
 * привязка строку удаляет. Меняют строку только функции app.telegram_* (миграции
 * telegram_relink_functions, telegram_prev_name).
 */
export const telegramLinkGuards = pgTable(
  'telegram_link_guards',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'restrict' }),
    chatId: bigint('chat_id', { mode: 'number' }),
    username: text('username'),
    firstName: text('first_name'),
    freeUntil: timestamp('free_until', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'telegram_link_guards_user_org_fk',
      columns: [t.userId, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('cascade'),
    orgIsolation('telegram_link_guards_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Коды подтверждения замены Telegram (docs/deviations.md п. О-20): ссылку открыли в новом чате
 * (`chat_id`, имя — чтобы привязать после кода), бот прислал код в прежний; код вводят в новом чате.
 * 10 минут, не больше 3 в час на логин, 5 неверных вводов на код и 10 за сутки — поэтому строки
 * хранятся сутки и после использования. `token_hash` — ссылка, из которой пришёл код (повтор того же
 * сообщения от Telegram не ответит «ссылка недействительна»). В базе — хеш argon2id кода.
 */
export const telegramRelinkCodes = pgTable(
  'telegram_relink_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...owner(),
    tokenHash: text('token_hash').notNull(),
    chatId: bigint('chat_id', { mode: 'number' }).notNull(),
    username: text('username'),
    firstName: text('first_name'),
    codeHash: text('code_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'telegram_relink_codes_user_org_fk',
      columns: [t.userId, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('cascade'),
    index('telegram_relink_codes_user_idx').on(t.userId, t.createdAt),
    index('telegram_relink_codes_chat_idx').on(t.chatId, t.createdAt),
    orgIsolation('telegram_relink_codes_isolation', t.orgId),
  ],
).enableRLS();

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

/**
 * Журнал отправок и очередь Telegram (ТЗ «Уведомления в Telegram», Админка → «Модуль Телеграмм»:
 * журнал и повтор; прототип admin/telegram.js, `TG_LOG`; задача 2.25, docs/decisions.md, п. Б-5).
 * Напоминания и события ждут в очереди (`pending`) и уходят пачками с повторами; служебные сообщения
 * бота уходят сразу и пишутся после отправки — у кода восстановления без текста, и повторно он не
 * отправляется (docs/deviations.md, п. 12). Строки организации видны только ей (RLS); строки
 * администраторов платформы (без организации) пишет и читает только функция `app.telegram_log`
 * (миграция 0079) — экран журнала в Админке добавит задача 2.41. `dedupe_key` — одно напоминание за
 * день одному человеку, даже если расписание запустилось дважды.
 */
export const telegramOutbox = pgTable(
  'telegram_outbox',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Пусто — администратор платформы. */
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    chatId: bigint('chat_id', { mode: 'number' }).notNull(),
    kind: text('kind', { enum: OUTBOX_KINDS }).notNull(),
    /** Текст сообщения; у кода восстановления — пусто (в журнал код не пишется). */
    text: text('text'),
    status: text('status', { enum: OUTBOX_STATUSES }).notNull().default('pending'),
    tries: integer('tries').notNull().default(0),
    /** Когда отправлять (или повторить). */
    nextAt: timestamp('next_at', { withTimezone: true }).notNull().defaultNow(),
    lastError: text('last_error'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    dedupeKey: text('dedupe_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Описание сообщения с таблицами и кнопками (`BotMessage`; поток Т, задача Т1): по нему строятся оба
     * вида сообщения и принимаются нажатия кнопок. Пусто — обычный текст; у кода — всегда пусто.
     */
    payload: jsonb('payload').$type<BotMessage>(),
    /** Номер сообщения в чате (ответ Telegram): по чату и номеру бот находит сообщение при нажатии. */
    messageId: bigint('message_id', { mode: 'number' }),
  },
  (t) => [
    foreignKey({
      name: 'telegram_outbox_user_org_fk',
      columns: [t.userId, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('cascade'),
    unique('telegram_outbox_dedupe_key').on(t.dedupeKey),
    index('telegram_outbox_due_idx')
      .on(t.orgId, t.nextAt)
      .where(sql`${t.status} = 'pending'`),
    index('telegram_outbox_org_created_idx').on(t.orgId, t.createdAt),
    // Журнал переписки Админки (docs/decisions.md п. Т-16): период по всем организациям и «Вся
    // переписка» одного чата.
    index('telegram_outbox_created_idx').on(t.createdAt),
    index('telegram_outbox_chat_created_idx').on(t.chatId, t.createdAt),
    check('telegram_outbox_kind_check', sql`${t.kind} in (${inList(OUTBOX_KINDS)})`),
    check('telegram_outbox_status_check', sql`${t.status} in (${inList(OUTBOX_STATUSES)})`),
    check('telegram_outbox_tries_check', sql`${t.tries} >= 0`),
    check(
      'telegram_outbox_code_text_check',
      sql`${t.kind} not in (${inList(CODE_KINDS)}) or ${t.text} is null`,
    ),
    check(
      'telegram_outbox_code_payload_check',
      sql`${t.kind} not in (${inList(CODE_KINDS)}) or ${t.payload} is null`,
    ),
    index('telegram_outbox_message_idx')
      .on(t.chatId, t.messageId)
      .where(sql`${t.messageId} is not null and ${t.payload} is not null`),
    orgIsolation('telegram_outbox_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Какие уведомления получает сотрудник (ТЗ «Уведомления в Telegram»; прототип modules/profile.js,
 * `notifyBox`): режим владельца и главного бухгалтера и отключённые переключатели. Нет строки —
 * «Все», всё включено.
 */
export const telegramNotifySettings = pgTable(
  'telegram_notify_settings',
  {
    userId: uuid('user_id').primaryKey(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    mode: text('mode', { enum: NOTIFY_MODES }).notNull().default('all'),
    off: text('off')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').references(() => users.id),
    version: recordVersion(),
  },
  (t) => [
    foreignKey({
      name: 'telegram_notify_settings_user_org_fk',
      columns: [t.userId, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('cascade'),
    check('telegram_notify_settings_mode_check', sql`${t.mode} in (${inList(NOTIFY_MODES)})`),
    check(
      'telegram_notify_settings_off_check',
      sql`${t.off} <@ array[${inList(NOTIFY_STORED_KINDS)}]::text[]`,
    ),
    orgIsolation('telegram_notify_settings_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Напоминания за день организации собраны (одно сообщение в день каждому): отметка дня, чтобы
 * расписание каждую минуту не собирало их заново. Дату ставит задача по Бишкеку.
 */
export const telegramDigestDays = pgTable(
  'telegram_digest_days',
  {
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    day: date('day', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'telegram_digest_days_pk', columns: [t.orgId, t.day] }),
    orgIsolation('telegram_digest_days_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Строки блока «Telegram-уведомления» в настройках организации (доработки 14.11.2026, блок 3): в какие
 * дни и во сколько уходят недельная сводка сотрудникам, «К оплате» и «Оплата за обслуживание»
 * контрагентам. Включено или нет — по-прежнему в учётной политике (`org_settings`) и у общего чата
 * (`telegram_groups`). Нет строки — значения по умолчанию из ТЗ: сводка — понедельник в общий час
 * напоминаний, «К оплате» — за 5 дней в 10:00, «Оплата за обслуживание» — за 5 дней в 10:00 (новое
 * сообщение: отправляет его задача потока К на этапе 2). Меняет только владелец организации, изменение
 * пишется в историю организации.
 */
export const orgTelegramNotices = pgTable(
  'org_telegram_notices',
  {
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: text('code', { enum: TG_NOTICE_CODES }).notNull(),
    /** Галочки «за N дней» до срока оплаты (1–5). */
    days: smallint('days')
      .array()
      .notNull()
      .default(sql`'{}'::smallint[]`),
    /** День недели по ISO (1 — понедельник): у сводки и напоминания о долге после срока. */
    weekday: smallint('weekday'),
    /** Час по Бишкеку; пусто у сводки — общий час напоминаний (`org_settings.digest_time`). */
    atTime: time('at_time'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by'),
    version: recordVersion(),
  },
  (t) => [
    primaryKey({ name: 'org_telegram_notices_pk', columns: [t.orgId, t.code] }),
    foreignKey({
      name: 'org_telegram_notices_updated_by_fk',
      columns: [t.updatedBy, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('restrict'),
    check('org_telegram_notices_code_check', sql`${t.code} in (${inList(TG_NOTICE_CODES)})`),
    check(
      'org_telegram_notices_days_check',
      sql`${t.days} <@ '{${sql.raw(TG_NOTICE_DAYS.join(','))}}'::smallint[] and (${t.code} <> 'staff_week' or cardinality(${t.days}) = 0)`,
    ),
    check(
      'org_telegram_notices_weekday_check',
      sql`(${t.weekday} is null or ${t.weekday} between 1 and 7) and (${t.code} <> 'cp_pay' or ${t.weekday} is null)`,
    ),
    check(
      'org_telegram_notices_time_check',
      sql`${t.code} = 'staff_week' or ${t.atTime} is not null`,
    ),
    orgIsolation('org_telegram_notices_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Какой порог памяти организации уже сообщён владельцам (доработки 20.11.2026, блок 2, пункт 5; поток Т,
 * этап 1, П13; задача «Подписки: память и чеки на проверке»): 0 — ниже 80 %, 80 — сообщено «80 %»,
 * 100 — сообщено «память заполнена». Каждое сообщение приходит один раз, пока занятое снова не опустится
 * ниже порога: спустилось — порог запоминается ниже, следующий подъём сообщается снова. Нет строки — 0.
 * Пишет задача в контексте своей организации.
 */
export const orgMemoryNotices = pgTable(
  'org_memory_notices',
  {
    orgId: uuid('org_id')
      .primaryKey()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    level: smallint('level').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('org_memory_notices_level_check', sql`${t.level} in (0, 80, 100)`),
    orgIsolation('org_memory_notices_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Общий рабочий чат фирмы (поток Т, задача Т8; docs/decisions.md п. Т-8; прототип v105
 * modules/tg-group.js): у организации — одна группа Telegram, куда бот пишет сводку дня. Номер группы
 * у Telegram отрицательный и один на всю платформу: группа не бывает общим чатом двух организаций.
 * `linked_by` — владелец, который подключил группу: от его имени строки очереди в группу (у строки очереди
 * всегда есть пользователь). `gone_at` — бота удалили из группы: сводки прекращаются.
 */
export const telegramGroups = pgTable(
  'telegram_groups',
  {
    orgId: uuid('org_id')
      .primaryKey()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    chatId: bigint('chat_id', { mode: 'number' }).notNull(),
    title: text('title').notNull(),
    linkedBy: uuid('linked_by').notNull(),
    linkedAt: timestamp('linked_at', { withTimezone: true }).notNull().defaultNow(),
    summary: boolean('summary').notNull().default(true),
    goneAt: timestamp('gone_at', { withTimezone: true }),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    foreignKey({
      name: 'telegram_groups_linked_by_fk',
      columns: [t.linkedBy, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('cascade'),
    unique('telegram_groups_chat_key').on(t.chatId),
    check('telegram_groups_chat_check', sql`${t.chatId} < 0`),
    check('telegram_groups_title_check', sql`char_length(${t.title}) between 1 and 128`),
    orgIsolation('telegram_groups_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Одноразовые ссылки подключения общего чата фирмы (поток Т, задача Т8): хеш ключа из
 * `t.me/<бот>?startgroup=g_<ключ>`, 15 минут. Создаёт владелец на сайте; группа приносит ключ в
 * «/start@<бот> g_<ключ>» — организацию по нему вебхук узнаёт функцией `app.telegram_group_token`.
 */
export const telegramGroupTokens = pgTable(
  'telegram_group_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'telegram_group_tokens_user_org_fk',
      columns: [t.createdBy, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('cascade'),
    index('telegram_group_tokens_org_idx').on(t.orgId),
    orgIsolation('telegram_group_tokens_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Виджет «Мои отчёты на неделю» (поток Т, задача Т9; прототип v106 modules/tg-widget.js): у сотрудника —
 * один действующий виджет, последний присланный (прежний бот помечает «устарел»). `items` — номера
 * отчётов строк виджета по порядку: виджет присылает боту номер строки, а не номер отчёта. `data` —
 * данные виджета (`chat_data`) в том виде, в каком они сейчас в чате.
 */
export const telegramWidgets = pgTable(
  'telegram_widgets',
  {
    userId: uuid('user_id').primaryKey(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    chatId: bigint('chat_id', { mode: 'number' }).notNull(),
    messageId: integer('message_id').notNull(),
    items: jsonb('items').$type<string[]>().notNull(),
    data: text('data').notNull(),
    sentOn: date('sent_on', { mode: 'string' }).notNull(),
    ...timestamps(),
  },
  (t) => [
    foreignKey({
      name: 'telegram_widgets_user_org_fk',
      columns: [t.userId, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('cascade'),
    check('telegram_widgets_chat_check', sql`${t.chatId} > 0`),
    check('telegram_widgets_data_check', sql`octet_length(${t.data}) <= 1024`),
    index('telegram_widgets_org_idx').on(t.orgId, t.sentOn),
    orgIsolation('telegram_widgets_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Что бот получил (решение заказчика 17.11.2026; прототип v132 admin/tg-log.js; docs/decisions.md
 * п. Т-16): нажатие кнопки, команда, текст, файл, код, ссылка привязки, «бота добавили в чат». Строку
 * пишет вебхук до разбора обновления, итог — после. Код и одноразовая ссылка идут без текста: его не
 * получает и функция базы. Роль приложения таблицу не видит и не меняет: пишут функции
 * `app.telegram_inbox_begin` и `app.telegram_inbox_finish`, читает администратор платформы через
 * представление `app.admin_telegram_journal`, строки старше 90 дней удаляет задача очистки
 * (`app.telegram_inbox_cleanup`).
 */
export const telegramInbox = pgTable(
  'telegram_inbox',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Номер обновления Telegram: повторная доставка второй строки не даёт. */
    updateId: bigint('update_id', { mode: 'number' }),
    chatId: bigint('chat_id', { mode: 'number' }).notNull(),
    chatKind: text('chat_kind', { enum: JOURNAL_CHAT_KINDS }).notNull(),
    /** Чья организация (по привязке чата на момент сообщения); пусто — чат ни к кому не привязан. */
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'restrict' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    /** Контрагент чата клиента; ссылки нет: удалённый контрагент остаётся в журнале без названия. */
    contractorId: uuid('contractor_id'),
    /** «Имя @имя» со слов Telegram. */
    sender: text('sender'),
    kind: text('kind', { enum: INBOX_KINDS }).notNull(),
    text: text('text'),
    hide: text('hide', { enum: JOURNAL_HIDES }),
    /** Подпись нажатой кнопки — из отправленного сообщения на момент нажатия. */
    button: text('button'),
    /** Номер сообщения бота в чате, к которому относится нажатие или ответ. */
    replyMessageId: bigint('reply_message_id', { mode: 'number' }),
    fileName: text('file_name'),
    fileSize: bigint('file_size', { mode: 'number' }),
    status: text('status', { enum: INBOX_STATUSES }).notNull().default('new'),
    error: text('error'),
  },
  (t) => [
    unique('telegram_inbox_update_key').on(t.updateId),
    index('telegram_inbox_created_idx').on(t.createdAt),
    index('telegram_inbox_chat_idx').on(t.chatId, t.createdAt),
    check('telegram_inbox_kind_check', sql`${t.kind} in (${inList(INBOX_KINDS)})`),
    check('telegram_inbox_status_check', sql`${t.status} in (${inList(INBOX_STATUSES)})`),
    check('telegram_inbox_chat_kind_check', sql`${t.chatKind} in (${inList(JOURNAL_CHAT_KINDS)})`),
    check(
      'telegram_inbox_hide_check',
      sql`${t.hide} is null or (${t.hide} in (${inList(JOURNAL_HIDES)}) and ${t.text} is null)`,
    ),
    // Код и ссылка привязки — всегда без текста.
    check(
      'telegram_inbox_secret_check',
      sql`${t.kind} not in ('code', 'link') or (${t.hide} is not null and ${t.text} is null)`,
    ),
    check(
      'telegram_inbox_size_check',
      sql.raw(
        `char_length(coalesce("text", '')) <= ${INBOX_TEXT_MAX} and char_length(coalesce("sender", '')) <= ${INBOX_SENDER_MAX} and char_length(coalesce("error", '')) <= ${INBOX_ERROR_MAX} and char_length(coalesce("file_name", '')) <= ${INBOX_FILE_NAME_MAX} and char_length(coalesce("button", '')) <= 64`,
      ),
    ),
    check('telegram_inbox_file_size_check', sql`${t.fileSize} is null or ${t.fileSize} >= 0`),
    // У роли приложения прав на таблицу нет (миграция журнала); политика — как у всех таблиц с org_id.
    orgIsolation('telegram_inbox_isolation', t.orgId),
  ],
).enableRLS();
