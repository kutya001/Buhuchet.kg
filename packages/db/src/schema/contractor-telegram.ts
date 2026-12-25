import {
  CP_TG_MESSAGE_KINDS,
  CP_TG_STATUSES,
  MONEY_AMOUNT_MAX,
  PAY_CLAIM_COMMENT_MAX,
  PAY_CLAIM_PURPOSES,
  PAY_CLAIM_SOURCES,
  PAY_CLAIM_STATUSES,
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
  jsonb,
  pgPolicy,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { money, recordVersion, timestamps } from './columns';
import { contractorPages } from './contractor-page';
import { aiProposalLines } from './ai';
import { contractors } from './contractors';
import { organizations } from './organizations';
import { appRole, orgIsolation } from './rls';
import { users } from './users';

const orgColumn = () =>
  uuid('org_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' });

/**
 * Telegram контрагента (доработки 13.11.2026, задача К3; прототип v92 modules/cp-telegram.js, `c.tgs`):
 * запрос на подключение и само подключение чата клиента к контрагенту. Клиент открывает одноразовую
 * ссылку со своей страницы и нажимает «Старт» в боте — появляется строка «ждёт подтверждения»;
 * подключает её только сотрудник организации. Чат запоминается по номеру чата Telegram, имя — только
 * для показа сотруднику. Строку создаёт только функция `app.contractor_telegram_start` по одноразовой
 * ссылке (у роли приложения нет INSERT и DELETE); роль приложения меняет только решение по строке.
 */
export const contractorTelegramLinks = pgTable(
  'contractor_telegram_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    contractorId: uuid('contractor_id').notNull(),
    chatId: bigint('chat_id', { mode: 'number' }).notNull(),
    /** Имя в Telegram на момент запроса: задаёт клиент, поэтому одной строкой и не длиннее 32 знаков. */
    name: text('name').notNull(),
    status: text('status', { enum: CP_TG_STATUSES }).notNull().default('wait'),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    /** Кто решил: сотрудник (подтвердил, отклонил, отключил) или сам клиент (`byClient`). */
    decidedBy: uuid('decided_by').references(() => users.id),
    byClient: boolean('by_client').notNull().default(false),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /**
     * Клиент выключил напоминания о долге кнопкой «Не напоминать» (задача К5; прототип `x.noDebt`).
     * Новое подключение этого чата — новая строка, напоминания в ней снова включены.
     */
    noDebt: boolean('no_debt').notNull().default(false),
    updatedBy: uuid('updated_by').references(() => users.id),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    foreignKey({
      name: 'contractor_telegram_links_contractor_fk',
      columns: [t.contractorId, t.orgId],
      foreignColumns: [contractors.id, contractors.orgId],
    }).onDelete('cascade'),
    check(
      'contractor_telegram_links_status_check',
      sql`${t.status} in (${sql.raw(CP_TG_STATUSES.map((s) => `'${s}'`).join(', '))})`,
    ),
    check('contractor_telegram_links_name_check', sql`char_length(${t.name}) between 1 and 32`),
    index('contractor_telegram_links_contractor_idx').on(t.orgId, t.contractorId),
    // Один чат у контрагента — одна действующая строка: второй запрос не создаётся.
    uniqueIndex('contractor_telegram_links_active_key')
      .on(t.contractorId, t.chatId)
      .where(sql`${t.status} in ('wait', 'on')`),
    index('contractor_telegram_links_chat_idx')
      .on(t.chatId)
      .where(sql`${t.status} = 'on'`),
    // Для составного ключа сообщений клиенту: сообщение — только в чат своего подключения.
    uniqueIndex('contractor_telegram_links_scope_key').on(t.id, t.orgId, t.contractorId, t.chatId),
    orgIsolation('contractor_telegram_links_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Одноразовые ссылки «Подключить Telegram» (t.me/бот?start=cp_<токен>): здесь — только SHA-256 токена.
 * Ссылку выдаёт функция `app.contractor_telegram_issue` и только браузеру, где запомнен код страницы;
 * действует 24 часа и один раз. Роль приложения таблицу не видит и не меняет.
 */
export const contractorTelegramTokens = pgTable(
  'contractor_telegram_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    orgId: orgColumn(),
    contractorId: uuid('contractor_id')
      .notNull()
      .references(() => contractorPages.contractorId, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    /** Чат, который использовал ссылку: повтор того же сообщения от Telegram остаётся без ответа. */
    usedChatId: bigint('used_chat_id', { mode: 'number' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'contractor_telegram_tokens_contractor_fk',
      columns: [t.contractorId, t.orgId],
      foreignColumns: [contractors.id, contractors.orgId],
    }).onDelete('cascade'),
    index('contractor_telegram_tokens_contractor_idx').on(t.contractorId),
    index('contractor_telegram_tokens_expires_idx').on(t.expiresAt),
    orgIsolation('contractor_telegram_tokens_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Сообщения бота клиенту, под которыми он принимает нажатия и ответы (доработки 13.11.2026, задача К4;
 * прототип v94 `pgPayMsg`, `tgAct('cp-paid')`, `tgAct('cp-ask')`): «К оплате» за месяц и «напишите ваш
 * вопрос». Клиент — не пользователь, поэтому журнал отправок сотрудникам (`telegram_outbox`) такое
 * сообщение не хранит. Нажатие кнопки бот сверяет с этой записью: чат, номер сообщения в чате и что
 * подключение ещё действует; месяц и сумму берёт из неё, а не из данных кнопки. Роль приложения строки
 * не удаляет, меняет только отметку отправки, кнопки (`payload`) и отметку ответа.
 */
export const contractorTelegramMessages = pgTable(
  'contractor_telegram_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    contractorId: uuid('contractor_id').notNull(),
    linkId: uuid('link_id').notNull(),
    chatId: bigint('chat_id', { mode: 'number' }).notNull(),
    /** Номер сообщения в чате Telegram; пусто — сообщение ещё не ушло. */
    messageId: bigint('message_id', { mode: 'number' }),
    kind: text('kind', { enum: CP_TG_MESSAGE_KINDS }).notNull(),
    /** Месяц отчёта «ГГГГ-ММ» и итог в тыйынах на момент отправки — у «К оплате». */
    month: text('month'),
    total: bigint('total', { mode: 'number' }),
    /** Отправлено само — в отмеченные дни «за N» до срока: одно на месяц, чат и день. */
    auto: boolean('auto').notNull().default(false),
    /** Понедельник недели напоминания о долге (задача К5): одно напоминание на неделю и чат. */
    week: date('week'),
    /**
     * День отправки по Бишкеку (доработки 14.11.2026, блок 3): у «Оплата за обслуживание до …» и у самого
     * «К оплате»; у самих — одно сообщение на чат в день (у «К оплате» — и на месяц).
     */
    day: date('day', { mode: 'string' }),
    /** Описание сообщения с кнопками (`BotMessage`): нажатая кнопка в нём гаснет. */
    payload: jsonb('payload').$type<BotMessage>().notNull(),
    /** Сколько раз пробовали отправить: задача по расписанию повторяет до трёх раз. */
    attempts: smallint('attempts').notNull().default(0),
    /** «Напишите ваш вопрос»: когда клиент ответил — второй раз тот же вопрос не принимается. */
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    sentBy: uuid('sent_by').references(() => users.id),
    /** Строка предложения ИИ, из которой отправлен текст: одна отправка на строку и чат. */
    aiLineId: uuid('ai_line_id').references(() => aiProposalLines.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Подключение, контрагент, организация и чат — одной ссылкой: сообщение не записать в чужой чат.
    foreignKey({
      name: 'contractor_telegram_messages_link_fk',
      columns: [t.linkId, t.orgId, t.contractorId, t.chatId],
      foreignColumns: [
        contractorTelegramLinks.id,
        contractorTelegramLinks.orgId,
        contractorTelegramLinks.contractorId,
        contractorTelegramLinks.chatId,
      ],
    }).onDelete('cascade'),
    check(
      'contractor_telegram_messages_kind_check',
      sql`${t.kind} in (${sql.raw(CP_TG_MESSAGE_KINDS.map((s) => `'${s}'`).join(', '))})`,
    ),
    check(
      'contractor_telegram_messages_month_check',
      sql`${t.month} is null or ${t.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`,
    ),
    check(
      'contractor_telegram_messages_debt_check',
      sql`(${t.kind} = 'debt') = (${t.week} is not null) and (${t.kind} <> 'debt' or (${t.total} is not null and ${t.total} > 0))`,
    ),
    check(
      'contractor_telegram_messages_pay_check',
      sql`${t.kind} <> 'pay' or (${t.month} is not null and ${t.total} is not null and ${t.total} > 0)`,
    ),
    // День — и у других видов (поток К переводит на него «К оплате» «за 5 … за 1 день», этап 2), поэтому
    // проверка односторонняя. У самого — месяц начисления: после «Оплатил» за месяц следующие не уходят.
    check(
      'contractor_telegram_messages_pay_day_check',
      sql`${t.kind} <> 'pay' or not ${t.auto} or ${t.day} is not null`,
    ),
    check(
      'contractor_telegram_messages_fee_check',
      sql`${t.kind} <> 'fee' or (${t.day} is not null and ${t.total} is not null and ${t.total} > 0 and (not ${t.auto} or ${t.month} is not null))`,
    ),
    uniqueIndex('contractor_telegram_messages_chat_key')
      .on(t.chatId, t.messageId)
      .where(sql`${t.messageId} is not null`),
    // Само «К оплате» уходит в каждый отмеченный день «за N» (доработки 14.11.2026, блок 3, этап 2) —
    // одно на месяц, чат и день: повтор задачи второе не создаёт. День у самого — всегда.
    uniqueIndex('contractor_telegram_messages_auto_key')
      .on(t.linkId, t.month, t.day)
      .where(sql`${t.kind} = 'pay' and ${t.auto}`),
    // Напоминание о долге — одно на неделю и чат: повтор задачи второе не создаёт.
    uniqueIndex('contractor_telegram_messages_debt_key')
      .on(t.linkId, t.week)
      .where(sql`${t.kind} = 'debt'`),
    // Само «Оплата за обслуживание до …» — одно на чат в день: повтор задачи второе не создаёт. Ручное
    // «Напомнить в Telegram» — не чаще раза в сутки на контрагента (проверяет код под блокировкой
    // контрагента) и на само не влияет (прототип v110 `c.tgFeeAt`).
    uniqueIndex('contractor_telegram_messages_fee_key')
      .on(t.linkId, t.day)
      .where(sql`${t.kind} = 'fee' and ${t.auto}`),
    // Двойное «Отправить» второе сообщение не создаёт (П11).
    uniqueIndex('contractor_telegram_messages_ai_key')
      .on(t.aiLineId, t.linkId)
      .where(sql`${t.aiLineId} is not null`),
    check(
      'contractor_telegram_messages_text_check',
      sql`(${t.kind} = 'text') = (${t.aiLineId} is not null)`,
    ),
    index('contractor_telegram_messages_contractor_idx').on(t.orgId, t.contractorId, t.createdAt),
    // Для составного ключа «Я оплатил»: оплаченное сообщение — только своего контрагента.
    uniqueIndex('contractor_telegram_messages_scope_key').on(t.id, t.orgId, t.contractorId),
    orgIsolation('contractor_telegram_messages_isolation', t.orgId),
  ],
).enableRLS();

const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

/**
 * «Я оплатил» со страницы контрагента и «Оплатил» в Telegram (доработки 14.11.2026, блоки 4 и 6): клиент
 * сообщает, что перевёл деньги. Пока бухгалтер не принял деньги, у месяца — «Ожидает подтверждения», и
 * следующие «К оплате» за этот месяц не уходят. Чек — отправленный файл того же контрагента (`sent_file_id`;
 * ключ с ON DELETE SET NULL (sent_file_id) — в миграции 0147: непринятый чек через 30 дней удаляется,
 * а сообщение об оплате остаётся). У «Оплатил» в боте сумма и месяц — из оплаченного
 * сообщения.
 *
 * Строку создаёт страница без входа и бот — функциями базы задач блоков 4 и 6; роль приложения
 * вставляет только ждущую подтверждения, меняет только решение — один раз и от своего имени (права на
 * столбцы — в миграции 0147) — и не удаляет.
 */
export const contractorPayClaims = pgTable(
  'contractor_pay_claims',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    contractorId: uuid('contractor_id').notNull(),
    source: text('source', { enum: PAY_CLAIM_SOURCES }).notNull(),
    purpose: text('purpose', { enum: PAY_CLAIM_PURPOSES }).notNull(),
    /**
     * Месяц «ГГГГ-ММ»: у «Перечислить» и «Оплатил» под «К оплате»; у обслуживания — месяц начисления
     * «Оплата за обслуживание до …» (у «Оплатил» под ручным напоминанием о долге — пусто).
     */
    month: text('month'),
    amount: money('amount'),
    comment: text('comment'),
    sentFileId: uuid('sent_file_id'),
    /** Сообщение «К оплате» или «Оплата за обслуживание», под которым нажали «Оплатил». */
    tgMessageId: uuid('tg_message_id'),
    status: text('status', { enum: PAY_CLAIM_STATUSES }).notNull().default('wait'),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    foreignKey({
      name: 'contractor_pay_claims_contractor_fk',
      columns: [t.contractorId, t.orgId],
      foreignColumns: [contractors.id, contractors.orgId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'contractor_pay_claims_message_fk',
      columns: [t.tgMessageId, t.orgId, t.contractorId],
      foreignColumns: [
        contractorTelegramMessages.id,
        contractorTelegramMessages.orgId,
        contractorTelegramMessages.contractorId,
      ],
    }),
    foreignKey({
      name: 'contractor_pay_claims_decided_by_fk',
      columns: [t.decidedBy, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('restrict'),
    check('contractor_pay_claims_source_check', sql`${t.source} in (${oneOf(PAY_CLAIM_SOURCES)})`),
    check(
      'contractor_pay_claims_purpose_check',
      sql`${t.purpose} in (${oneOf(PAY_CLAIM_PURPOSES)})`,
    ),
    check('contractor_pay_claims_status_check', sql`${t.status} in (${oneOf(PAY_CLAIM_STATUSES)})`),
    check(
      'contractor_pay_claims_month_check',
      sql`${t.month} is null or ${t.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`,
    ),
    check(
      'contractor_pay_claims_amount_check',
      sql`${t.amount} is null or (${t.amount} > 0 and ${t.amount} <= ${sql.raw(String(MONEY_AMOUNT_MAX))})`,
    ),
    check(
      'contractor_pay_claims_comment_check',
      sql`char_length(coalesce(${t.comment}, '')) <= ${sql.raw(String(PAY_CLAIM_COMMENT_MAX))}`,
    ),
    check(
      'contractor_pay_claims_message_check',
      sql`${t.source} = 'telegram' or ${t.tgMessageId} is null`,
    ),
    check(
      'contractor_pay_claims_decided_check',
      sql`(${t.status} = 'wait') = (${t.decidedAt} is null) and (${t.decidedBy} is null or ${t.decidedAt} is not null)`,
    ),
    index('contractor_pay_claims_contractor_idx').on(t.orgId, t.contractorId, t.createdAt),
    // «Ожидает подтверждения» у месяцев контрагента.
    index('contractor_pay_claims_wait_idx')
      .on(t.orgId, t.contractorId, t.month)
      .where(sql`${t.status} = 'wait'`),
    index('contractor_pay_claims_file_idx')
      .on(t.sentFileId)
      .where(sql`${t.sentFileId} is not null`),
    orgIsolation('contractor_pay_claims_isolation', t.orgId),
    pgPolicy('contractor_pay_claims_insert_guard', {
      as: 'restrictive',
      for: 'insert',
      to: appRole,
      withCheck: sql`${t.status} = 'wait'`,
    }),
    // Решение — один раз и от своего имени: страница и бот (без пользователя) решить не могут.
    pgPolicy('contractor_pay_claims_update_guard', {
      as: 'restrictive',
      for: 'update',
      to: appRole,
      using: sql`${t.status} = 'wait'`,
      withCheck: sql`${t.status} = 'wait' or ${t.decidedBy} = app.current_user_id()`,
    }),
  ],
).enableRLS();
