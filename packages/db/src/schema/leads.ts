import {
  FILE_MAX_BYTES,
  FILE_NAME_MAX_LENGTH,
  LEAD_ADDRESS_MAX,
  LEAD_DOC_CONTENT_TYPE,
  LEAD_DOC_CONTENT_TYPES,
  LEAD_DOC_KINDS,
  LEAD_EVENT_KINDS,
  LEAD_HEAD_MAX,
  LEAD_PHOTO_MAX,
  LEAD_STATUSES,
  ORG_LEGAL_FORMS,
} from '@buhuchet/domain';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { recordVersion } from './columns';
import { organizations } from './organizations';
import { users } from './users';

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

/**
 * Заявки с лендинга (ТЗ «Лендинг» → «Форма «Оставить заявку»», «Админка» → «Вкладка «Заявки»»;
 * прототип admin/leads.js, решение заказчика 01.11.2026). Данные платформы, а не организации, поэтому
 * без org_id: организация, созданная по заявке, — `created_org_id`. Роль приложения таблицу не видит и
 * не меняет (RLS без политик): заявку пишет только функция базы метода без входа `app.lead_submit`,
 * читает и меняет только администратор платформы — представлением `app.admin_leads` и функциями
 * `app.admin_lead_*` от владельца схемы (миграция после этой), как у `app.admin_organizations`.
 */
export const platformLeads = pgTable(
  'platform_leads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** «Имя и фамилия». */
    name: text('name').notNull(),
    /** «Название фирмы»; у короткой заявки (доработки 23.12.2026, П1) — пусто до документов. */
    firm: text('firm').notNull(),
    /** «+», код страны и цифры, как телефон сотрудника; по нему узнаётся повторная заявка. */
    phone: text('phone').notNull(),
    /** «Сколько клиентов ведёте» — вариант из словаря (`land.f.size.opts`). */
    size: text('size').notNull(),
    telegram: text('telegram'),
    /** Комментарий; повторная заявка с того же телефона дописывает свой с новой строки. */
    note: text('note'),
    status: text('status', { enum: LEAD_STATUSES }).notNull().default('new'),
    /** Статус до «Отказа»: «Снять «Отказ»» возвращает заявку в него. */
    statusBefore: text('status_before', { enum: LEAD_STATUSES }),
    /** Организация, созданная по заявке («Создать организацию»). */
    createdOrgId: uuid('created_org_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    /** «Заметка администратора» — видит только администратор платформы. */
    adminNote: text('admin_note'),
    /** Заявка с тестового стенда: в истории «Заявка с сайта (тестовый стенд)». */
    fromStand: boolean('from_stand').notNull().default(false),
    /**
     * Регистрация по документам (доработки 14.11.2026, блок 1): «Форма» и данные из выписки и
     * свидетельства, которые заявитель проверил и поправил до отправки. Название — `firm`. У заявок до
     * 14.11.2026 и без документов — пусто (у них «Создать организацию», а не «Одобрить»).
     */
    legalForm: text('legal_form', { enum: ORG_LEGAL_FORMS }),
    inn: text('inn'),
    okpo: text('okpo'),
    address: text('address'),
    head: text('head'),
    /**
     * Документы заявки: `pending` — заявка создана, файлы ещё грузятся (Админка её не показывает);
     * `ready` — все файлы загружены и проверены. Пусто — заявка без документов.
     */
    docsState: text('docs_state'),
    /** Когда приложены документы: от этого дня — 30 дней хранения (у заявки без них — пусто). */
    docsAt: timestamp('docs_at', { withTimezone: true }),
    /**
     * Когда удалить файлы заявки: через 30 дней после отправки, после отказа — через 7 дней; после
     * «Одобрить» файлы переходят в организацию и отметка снимается.
     */
    docsPurgeAt: timestamp('docs_purge_at', { withTimezone: true }),
    /**
     * Telegram заявителя (блок 1, пункт 2): чат, нажавший «Старт» по одноразовой ссылке заявки, — туда
     * придут решение и ссылка для входа. Пусто — «Telegram не подключён», «Одобрить» недоступна.
     */
    tgChatId: bigint('tg_chat_id', { mode: 'number' }),
    tgLinkedAt: timestamp('tg_linked_at', { withTimezone: true }),
    /** Имя из Telegram подключившего: после «Одобрить» переходит в привязку Telegram владельца. */
    tgUsername: text('tg_username'),
    tgFirstName: text('tg_first_name'),
    /**
     * Запись истории «Отказ», причину которой бот уже прислал заявителю: каждую причину — один раз,
     * при отказе или при «Старте» после него (функции `app.lead_tg_refusal_take`, `app.lead_tg_start`).
     */
    tgRefusalEvent: bigint('tg_refusal_event', { mode: 'number' }),
    version: recordVersion(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    index('platform_leads_created_idx').on(t.createdAt),
    index('platform_leads_phone_idx').on(t.phone, t.createdAt),
    check('platform_leads_status_check', sql`${t.status} in (${inList(LEAD_STATUSES)})`),
    check(
      'platform_leads_status_before_check',
      sql`${t.statusBefore} is null or ${t.statusBefore} in (${inList(LEAD_STATUSES)})`,
    ),
    check(
      'platform_leads_legal_form_check',
      sql`${t.legalForm} is null or ${t.legalForm} in (${inList(ORG_LEGAL_FORMS)})`,
    ),
    check('platform_leads_inn_check', sql`${t.inn} is null or ${t.inn} ~ '^[0-9]{14}$'`),
    check('platform_leads_okpo_check', sql`${t.okpo} is null or ${t.okpo} ~ '^[0-9]{8}$'`),
    check(
      'platform_leads_doc_fields_check',
      sql`char_length(coalesce(${t.address}, '')) <= ${sql.raw(String(LEAD_ADDRESS_MAX))} and char_length(coalesce(${t.head}, '')) <= ${sql.raw(String(LEAD_HEAD_MAX))}`,
    ),
    // Документы есть только у заявки с формой: ИП или ОсОО определяет, какие файлы нужны.
    check(
      'platform_leads_docs_state_check',
      sql`${t.docsState} is null or (${t.docsState} in ('pending', 'ready') and ${t.legalForm} is not null)`,
    ),
    check(
      'platform_leads_tg_check',
      sql`(${t.tgChatId} is null) = (${t.tgLinkedAt} is null) and (${t.tgChatId} is null or ${t.tgChatId} > 0)`,
    ),
    index('platform_leads_docs_purge_idx')
      .on(t.docsPurgeAt)
      .where(sql`${t.docsPurgeAt} is not null`),
  ],
).enableRLS();

/**
 * Документы заявки (доработки 14.11.2026, блок 1, пункт 1): ИП — «Свидетельство ГНС», ОсОО — «Выписка» и
 * «Свидетельство Минюста»; PDF до 20 МБ или до 5 фото JPG, PNG, HEIC, WEBP на документ (доработки
 * 19.12.2026, П11: `part` — номер фото, у PDF — 1). Файл лежит в хранилище под ключом
 * `leads/<заявка>/<номер файла>` — вне папок организаций, его видит только администратор платформы.
 * Загрузка идёт мимо API по подписанной ссылке: строка `pending`, после проверки размера и первых байтов
 * — `ready`. Роль приложения таблицу не видит и не меняет (RLS без политик): пишут и читают только
 * функции базы метода без входа и Админки (их добавляют задачи блока 1). Стирается вместе с заявкой.
 */
export const platformLeadDocs = pgTable(
  'platform_lead_docs',
  {
    /** Номер задаёт API до вставки: из него строится ключ хранилища. */
    id: uuid('id').primaryKey(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => platformLeads.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: LEAD_DOC_KINDS }).notNull(),
    name: text('name').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    storageKey: text('storage_key').notNull().unique(),
    state: text('state').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Номер файла документа: у PDF — 1, у фото — 1–5 по порядку выбора (П11). */
    part: smallint('part').notNull().default(1),
  },
  (t) => [
    // Один файл каждого вида и номера у заявки (у PDF — один файл вида).
    unique('platform_lead_docs_part_key').on(t.leadId, t.kind, t.part),
    check('platform_lead_docs_kind_check', sql`${t.kind} in (${inList(LEAD_DOC_KINDS)})`),
    check(
      'platform_lead_docs_part_check',
      sql`${t.part} between 1 and ${sql.raw(String(LEAD_PHOTO_MAX))}`,
    ),
    check(
      'platform_lead_docs_name_check',
      sql`char_length(${t.name}) between 1 and ${sql.raw(String(FILE_NAME_MAX_LENGTH))}`,
    ),
    check(
      'platform_lead_docs_type_check',
      sql`${t.contentType} in (${inList(LEAD_DOC_CONTENT_TYPES)})`,
    ),
    check(
      'platform_lead_docs_size_check',
      sql`${t.sizeBytes} between 0 and ${sql.raw(String(FILE_MAX_BYTES))}`,
    ),
    check('platform_lead_docs_state_check', sql`${t.state} in ('pending', 'ready')`),
    check(
      'platform_lead_docs_key_check',
      sql`${t.storageKey} = ('leads/' || ${t.leadId}::text || '/' || ${t.id}::text)`,
    ),
  ],
).enableRLS();

/**
 * Документы формы заявки до её отправки — черновик (доработки 14.11.2026, блок 1, пункт 1; прототип
 * v114 ldParse): посетитель выбрал PDF, файл лёг в хранилище под ключом `leads/upload/<номер>` по
 * подписанной ссылке и сразу разобран — найденное подставляется в форму. Отправка заявки переносит
 * документы черновика в `platform_lead_docs`; черновик, не ставший заявкой, через сутки удаляется вместе
 * с файлами. Номер черновика знает только браузер посетителя. Роль приложения таблицу не видит и не
 * меняет (RLS без политик): только функции базы методов лендинга без входа `app.lead_upload_*`.
 * Заменённая, отброшенная и отправленная загрузка не удаляется сразу, а получает `gone`: по ещё
 * действующей ссылке файл могут положить и после этого — строка нужна, чтобы задача по расписанию
 * через сутки удалила и его (docs/deviations.md п. И-9).
 */
export const platformLeadUploads = pgTable(
  'platform_lead_uploads',
  {
    /** Номер задаёт API до вставки: из него строится ключ хранилища. */
    id: uuid('id').primaryKey(),
    draftId: uuid('draft_id').notNull(),
    kind: text('kind', { enum: LEAD_DOC_KINDS }).notNull(),
    name: text('name').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    /**
     * `pending` — загрузка начата; `ready` — PDF проверен по первым байтам и разобран; `gone` — заменена,
     * отброшена или ушла в заявку (файл удалён, строка ждёт задачи по расписанию).
     */
    state: text('state').notNull().default('pending'),
    /** Что нашёл разбор (документ без текста): пусто — не распознан, скан или фото. */
    doc: jsonb('doc'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Тип, который назвал браузер (PDF или фото, П11): с ним подписана ссылка, чтение сверяет с ним
     * первые байты файла.
     */
    contentType: text('content_type').notNull().default(LEAD_DOC_CONTENT_TYPE),
    /** Номер файла документа: у PDF — 1, у фото — 1–5 по порядку выбора (П11). */
    part: smallint('part').notNull().default(1),
  },
  (t) => [
    // Один файл каждого вида и номера в черновике: новый выбор файлов документа (первый файл) заменяет
    // все прежние файлы этого вида (прежние — `gone`).
    uniqueIndex('platform_lead_uploads_part_key')
      .on(t.draftId, t.kind, t.part)
      .where(sql`${t.state} <> 'gone'`),
    index('platform_lead_uploads_created_idx').on(t.createdAt),
    check('platform_lead_uploads_kind_check', sql`${t.kind} in (${inList(LEAD_DOC_KINDS)})`),
    check(
      'platform_lead_uploads_name_check',
      sql`char_length(${t.name}) between 1 and ${sql.raw(String(FILE_NAME_MAX_LENGTH))}`,
    ),
    check(
      'platform_lead_uploads_size_check',
      sql`${t.sizeBytes} between 1 and ${sql.raw(String(FILE_MAX_BYTES))}`,
    ),
    check('platform_lead_uploads_state_check', sql`${t.state} in ('pending', 'ready', 'gone')`),
    check(
      'platform_lead_uploads_type_check',
      sql`${t.contentType} in (${inList(LEAD_DOC_CONTENT_TYPES)})`,
    ),
    check(
      'platform_lead_uploads_part_check',
      sql`${t.part} between 1 and ${sql.raw(String(LEAD_PHOTO_MAX))}`,
    ),
    // Разбор хранится только у проверенного файла и не больше 64 КБ.
    check(
      'platform_lead_uploads_doc_check',
      sql`${t.doc} is null or (${t.state} = 'ready' and pg_column_size(${t.doc}) <= 65536)`,
    ),
  ],
).enableRLS();

/**
 * Одноразовые ссылки «Подключить Telegram» заявителя (доработки 14.11.2026, блок 1, пункт 2): здесь —
 * только SHA-256 токена; ссылка действует 24 часа и один раз. Роль приложения таблицу не видит и не
 * меняет (RLS без политик): только функции базы метода без входа и бота.
 */
export const platformLeadTgTokens = pgTable(
  'platform_lead_tg_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => platformLeads.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    /** Чат, который использовал ссылку: повтор того же сообщения от Telegram остаётся без ответа. */
    usedChatId: bigint('used_chat_id', { mode: 'number' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('platform_lead_tg_tokens_lead_idx').on(t.leadId),
    index('platform_lead_tg_tokens_expires_idx').on(t.expiresAt),
    check(
      'platform_lead_tg_tokens_used_check',
      sql`${t.usedChatId} is null or ${t.usedAt} is not null`,
    ),
  ],
).enableRLS();

/**
 * Ключи второго шага заявки (доработки 23.12.2026, П1; прототип v215 `docsTok`, `leadDocsUrl`): здесь —
 * только SHA-256 ключа. `form` и `repeat` — ключ браузеру, отправившему короткую заявку (новую или
 * повторную), на сутки; `admin` — ссылка «Запросить документы» на 30 дней: её показывают администратору
 * снова, поэтому ключ лежит и зашифрованным (`sealed`, `packages/adapters/src/secret-box.ts`). Документы
 * приложены — все ключи заявки удаляются: ключ действует один раз. Роль приложения таблицу не видит и не меняет.
 */
export const LEAD_DOCS_TOKEN_SOURCES = ['form', 'repeat', 'admin'] as const;
export type LeadDocsTokenSource = (typeof LEAD_DOCS_TOKEN_SOURCES)[number];

export const platformLeadDocsTokens = pgTable(
  'platform_lead_docs_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => platformLeads.id, { onDelete: 'cascade' }),
    source: text('source', { enum: LEAD_DOCS_TOKEN_SOURCES }).notNull(),
    sealed: text('sealed'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('platform_lead_docs_tokens_lead_idx').on(t.leadId),
    index('platform_lead_docs_tokens_expires_idx').on(t.expiresAt),
    check(
      'platform_lead_docs_tokens_source_check',
      sql`${t.source} in (${inList(LEAD_DOCS_TOKEN_SOURCES)})`,
    ),
    check(
      'platform_lead_docs_tokens_sealed_check',
      sql`(${t.source} = 'admin') = (${t.sealed} is not null)`,
    ),
  ],
).enableRLS();

/**
 * История заявки: кто, когда, с какого статуса на какой, причина или комментарий (ТЗ «В историю заявки
 * пишется…»). Хранится вместе с заявкой и стирается с ней («Удалить» — заявка стирается полностью).
 * `actor_user_id` пусто — запись гостя с лендинга.
 */
export const platformLeadEvents = pgTable(
  'platform_lead_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => platformLeads.id, { onDelete: 'cascade' }),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    kind: text('kind', { enum: LEAD_EVENT_KINDS }).notNull(),
    fromStatus: text('from_status', { enum: LEAD_STATUSES }),
    toStatus: text('to_status', { enum: LEAD_STATUSES }),
    /** Причина отката и отказа, название созданной организации; у повторной заявки — её комментарий. */
    text: text('text'),
    /**
     * Откуда сделана запись, если не с сайта: `telegram` — кнопкой или ответом в чате бота («через
     * Telegram»; поток Т, задача Т6). Ставит база из отметки транзакции `app.via` (`markViaTelegram`).
     */
    via: text('via').default(sql`nullif(current_setting('app.via', true), '')`),
  },
  (t) => [
    index('platform_lead_events_lead_idx').on(t.leadId, t.at),
    check('platform_lead_events_kind_check', sql`${t.kind} in (${inList(LEAD_EVENT_KINDS)})`),
    check(
      'platform_lead_events_via_check',
      sql`${t.via} is null or ${t.via} in ('telegram', 'ai')`,
    ),
  ],
).enableRLS();
