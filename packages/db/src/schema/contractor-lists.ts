import {
  CONTACT_EMAIL_MAX,
  CONTACT_POSITION_MAX,
  CONTRACTOR_INFO_FIELDS,
  OP_REASON_MAX,
  PLANNED_CHANGE_STATUSES,
  type ContractorGkedConfirmation,
  type ContractorInfoValues,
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
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { recordVersion, timestamps } from './columns';
import { contractors } from './contractors';
import { files } from './files';
import { organizations } from './organizations';
import { appRole, currentOrgId, orgIsolation } from './rls';
import { users } from './users';

/*
 * Списки и журналы карточки контрагента (доработки 26.12.2026, П5 и П10; миграция 0217).
 *
 * Столбцы `contractors.phone`, `contact`, `contract_no`, `contract_date` остаются зеркалом основного контакта и
 * действующего договора: их читают список, поиск, Excel, Витрина, страница контрагента и бот. Кто меняет эти
 * столбцы (форма, импорт, массовая правка, ИИ), списков не касается: за ним строку правит триггер
 * `app.contractor_lists_sync`. Кто меняет список — сначала список, потом столбцы: триггер увидит то же значение
 * и ничего не сделает. Журнал «Сведения по месяцам» пишет только база (`app.contractor_info_log`).
 */

const orgColumn = () =>
  uuid('org_id')
    .notNull()
    .default(currentOrgId)
    .references(() => organizations.id, { onDelete: 'restrict' });

const contractorRef = (name: string, t: { contractorId: AnyPgColumn; orgId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.contractorId, t.orgId],
    foreignColumns: [contractors.id, contractors.orgId],
  }).onDelete('cascade');

/** Объект JSON только из полей «Сведений по месяцам», не пустой. */
const infoFields = (column: AnyPgColumn) =>
  sql`jsonb_typeof(${column}) = 'object' and ${column} <> '{}'::jsonb and ${column} - ${sql.raw(
    `array[${CONTRACTOR_INFO_FIELDS.map((k) => `'${k}'`).join(', ')}]`,
  )} = '{}'::jsonb`;

/** Контакты контрагента (П10): основной — не больше одного, на него идут WhatsApp и напоминания. */
export const contractorContacts = pgTable(
  'contractor_contacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    contractorId: uuid('contractor_id').notNull(),
    name: text('name').notNull().default(''),
    /** Должность: «директор», «бухгалтер на месте». */
    title: text('title').notNull().default(''),
    /** В формате +996…: код страны и цифры. */
    phone: text('phone').notNull().default(''),
    email: text('email').notNull().default(''),
    isMain: boolean('is_main').notNull().default(false),
    position: integer('position').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id),
    updatedBy: uuid('updated_by').references(() => users.id),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    contractorRef('contractor_contacts_contractor_fk', t),
    index('contractor_contacts_contractor_idx').on(t.orgId, t.contractorId),
    uniqueIndex('contractor_contacts_main_key')
      .on(t.contractorId)
      .where(sql`${t.isMain}`),
    check(
      'contractor_contacts_text_check',
      sql`char_length(${t.name}) <= 1000 and char_length(${t.phone}) <= 100 and char_length(${t.title}) <= ${sql.raw(String(CONTACT_POSITION_MAX))} and char_length(${t.email}) <= ${sql.raw(String(CONTACT_EMAIL_MAX))} and btrim(${t.name} || ${t.phone} || ${t.email}) <> ''`,
    ),
    orgIsolation('contractor_contacts_isolation', t.orgId),
  ],
).enableRLS();

/** Договоры обслуживания (П10): действующий — не больше одного, прежние остаются в списке. */
export const contractorContracts = pgTable(
  'contractor_contracts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    contractorId: uuid('contractor_id').notNull(),
    no: text('no').notNull().default(''),
    signedOn: date('signed_on', { mode: 'string' }),
    /** «Действует до», включительно; пусто — без срока и без напоминания. */
    endsOn: date('ends_on', { mode: 'string' }),
    /** Файл договора из «Файлов» этого контрагента (что файл его — проверяет API). */
    fileId: uuid('file_id'),
    isCurrent: boolean('is_current').notNull().default(false),
    createdBy: uuid('created_by').references(() => users.id),
    updatedBy: uuid('updated_by').references(() => users.id),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    contractorRef('contractor_contracts_contractor_fk', t),
    foreignKey({
      name: 'contractor_contracts_file_fk',
      columns: [t.fileId, t.orgId],
      foreignColumns: [files.id, files.orgId],
    }),
    index('contractor_contracts_contractor_idx').on(t.orgId, t.contractorId),
    uniqueIndex('contractor_contracts_current_key')
      .on(t.contractorId)
      .where(sql`${t.isCurrent}`),
    // Напоминание за 30 дней и плашка «Договор заканчивается».
    index('contractor_contracts_ends_idx')
      .on(t.orgId, t.endsOn)
      .where(sql`${t.isCurrent} and ${t.endsOn} is not null`),
    check(
      'contractor_contracts_text_check',
      sql`char_length(${t.no}) <= 1000 and (btrim(${t.no}) <> '' or ${t.signedOn} is not null or ${t.fileId} is not null)`,
    ),
    check(
      'contractor_contracts_dates_check',
      sql`${t.signedOn} is null or ${t.endsOn} is null or ${t.endsOn} >= ${t.signedOn}`,
    ),
    orgIsolation('contractor_contracts_isolation', t.orgId),
  ],
).enableRLS();

/**
 * «Сведения по месяцам» (П5): с какого месяца какое значение и кто изменил; строка — только изменённые поля.
 * Значение месяца M — у самой поздней по номеру строки с `from_month` ≤ M, где есть это поле. Строки пишут
 * только триггеры; месяц — из `app.info_from` транзакции, без него — текущий по Бишкеку.
 */
export const contractorInfoMonths = pgTable(
  'contractor_info_months',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    orgId: orgColumn(),
    contractorId: uuid('contractor_id').notNull(),
    fromMonth: date('from_month', { mode: 'string' }).notNull(),
    fields: jsonb('fields').$type<ContractorInfoValues>().notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    contractorRef('contractor_info_months_contractor_fk', t),
    index('contractor_info_months_contractor_idx').on(t.orgId, t.contractorId, t.id),
    check(
      'contractor_info_months_month_check',
      sql`${t.fromMonth} = date_trunc('month', ${t.fromMonth})::date`,
    ),
    check('contractor_info_months_fields_check', infoFields(t.fields)),
    orgIsolation('contractor_info_months_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Перемена с будущего месяца (П5): какие поля станут какими и какие отчёты снять и назначить (`reports`,
 * пусто — «Отчёты не выбраны»). У контрагента на одно поле — одна ждущая перемена: уникальный индекс на
 * каждое поле. Применяет задача по расписанию под блокировкой строки, поэтому повтор ничего не удваивает.
 */
export const contractorPlannedChanges = pgTable(
  'contractor_planned_changes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    contractorId: uuid('contractor_id').notNull(),
    month: date('month', { mode: 'string' }).notNull(),
    fields: jsonb('fields').$type<ContractorInfoValues>().notNull(),
    /** Выбор «Подбора отчётов»; строгую схему проверяет API. */
    reports: jsonb('reports').$type<Record<string, unknown>>(),
    /** Право на режим подтвердили, когда планировали: переносится в карточку, если сведения те же. */
    gkedConfirmation: jsonb('gked_confirmation').$type<ContractorGkedConfirmation>(),
    status: text('status', { enum: PLANNED_CHANGE_STATUSES }).notNull().default('waiting'),
    /** Почему отменена или не вышла. */
    reason: text('reason').notNull().default(''),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decidedBy: uuid('decided_by').references(() => users.id),
    createdBy: uuid('created_by').references(() => users.id),
    updatedBy: uuid('updated_by').references(() => users.id),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    unique('contractor_planned_changes_id_org_unique').on(t.id, t.orgId),
    contractorRef('contractor_planned_changes_contractor_fk', t),
    index('contractor_planned_changes_contractor_idx').on(t.orgId, t.contractorId),
    index('contractor_planned_changes_waiting_idx')
      .on(t.orgId, t.month)
      .where(sql`${t.status} = 'waiting'`),
    ...CONTRACTOR_INFO_FIELDS.map((k) =>
      uniqueIndex(
        `contractor_planned_changes_${k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}_key`,
      )
        .on(t.contractorId)
        .where(sql`${t.status} = 'waiting' and ${t.fields} -> ${sql.raw(`'${k}'`)} is not null`),
    ),
    check(
      'contractor_planned_changes_month_check',
      sql`${t.month} = date_trunc('month', ${t.month})::date`,
    ),
    check('contractor_planned_changes_fields_check', infoFields(t.fields)),
    check(
      'contractor_planned_changes_reports_check',
      sql`${t.reports} is null or (jsonb_typeof(${t.reports}) = 'object' and octet_length(${t.reports}::text) <= 100000)`,
    ),
    check(
      'contractor_planned_changes_status_check',
      sql`${t.status} in (${sql.raw(PLANNED_CHANGE_STATUSES.map((s) => `'${s}'`).join(', '))}) and (${t.status} = 'waiting') = (${t.decidedAt} is null) and char_length(${t.reason}) <= ${sql.raw(String(OP_REASON_MAX))}`,
    ),
    orgIsolation('contractor_planned_changes_isolation', t.orgId),
    pgPolicy('contractor_planned_changes_insert_guard', {
      as: 'restrictive',
      for: 'insert',
      to: appRole,
      withCheck: sql`${t.createdBy} = app.current_user_id() and ${t.status} = 'waiting'`,
    }),
  ],
).enableRLS();
