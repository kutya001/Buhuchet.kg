import {
  FIRM_CATEGORY_NAME_MAX,
  FIRM_MOVE_KINDS,
  FIRM_NAME_MAX,
  FIRM_NOTE_MAX,
  FIRM_PAY_DAY_DEFAULT,
  FIRM_PLAN_DIRECTIONS,
  FIRM_PLAN_FREQUENCIES,
  FIRM_REQUISITES_MAX,
  FIRM_SPREAD_MAX,
  FIRM_SYSTEM_CATEGORY_CODES,
  FIRM_TARIFF_DEFAULT,
  type FirmPayMethods,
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
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { money } from './columns';
import {
  accountCheck,
  accountKind,
  AMOUNT_MAX,
  authored,
  codes,
  deleteCheck,
  monthCheck,
  num,
  orgColumn,
  softDeleted,
} from './mgmt-columns';
import { orgIsolation } from './rls';

/*
 * «Управленческий учёт» — деньги и расходы самой фирмы (ТЗ «Доработки 01.01.2027: управленческий учёт и
 * зарплата», П1–П4, И1–И5; прототип modules/mgmt-core.js, `DB.mgmt`). Деньги клиентов сюда не входят.
 */

/** Настройка учёта фирмы («Учётная политика»): одна строка на организацию. */
export const firmSettings = pgTable(
  'firm_settings',
  {
    orgId: orgColumn().primaryKey(),
    /** «Вести учёт с» — первое число месяца; пусто — настройку ещё не прошли. */
    since: date('since', { mode: 'string' }),
    /** Тариф Соцфонда фирмы — код справочника тарифов. */
    tariff: text('tariff').notNull().default(FIRM_TARIFF_DEFAULT),
    /** Методы начисления с обычными суммами; пусто — как на старте (`FIRM_PAY_METHODS_DEFAULT`). */
    methods: jsonb('methods').$type<FirmPayMethods>(),
    payDay: integer('pay_day').notNull().default(FIRM_PAY_DAY_DEFAULT),
    /** Пройденные шаги настройки: шаг → когда. */
    steps: jsonb('steps').$type<Record<string, string>>().notNull().default({}),
    ...authored(),
  },
  (t) => [
    check('firm_settings_since_check', sql`${t.since} is null or ${monthCheck(t.since)}`),
    check('firm_settings_pay_day_check', sql`${t.payDay} between 1 and 31`),
    check(
      'firm_settings_json_check',
      sql`(${t.methods} is null or jsonb_typeof(${t.methods}) = 'object') and jsonb_typeof(${t.steps}) = 'object' and char_length(${t.tariff}) between 1 and 60`,
    ),
    orgIsolation('firm_settings_isolation', t.orgId),
  ],
).enableRLS();

/** Остаток счёта на дату начала учёта. */
export const firmAccountOpenings = pgTable(
  'firm_account_openings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    accountKind: accountKind().notNull(),
    accountId: uuid('account_id'),
    accountLabel: text('account_label').notNull().default(''),
    /** Может быть отрицательным: овердрафт, владелец должен фирме. */
    balance: money('balance').notNull(),
    ...authored(),
  },
  (t) => [
    unique('firm_account_openings_account_unique')
      .on(t.orgId, t.accountKind, t.accountId)
      .nullsNotDistinct(),
    check('firm_account_openings_balance_check', sql`abs(${t.balance}) <= ${AMOUNT_MAX}`),
    check(
      'firm_account_openings_account_check',
      accountCheck(t.accountKind, t.accountId, t.accountLabel),
    ),
    orgIsolation('firm_account_openings_isolation', t.orgId),
  ],
).enableRLS();

/** Статья расходов; `code` — только у служебных: их заполняют зарплата и бонусы, вручную не выбирают. */
export const firmCategories = pgTable(
  'firm_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    name: text('name').notNull(),
    /** Служебные статьи; `bank` — обычная статья, на неё сама записывается комиссия за перевод. */
    code: text('code', { enum: [...FIRM_SYSTEM_CATEGORY_CODES, 'bank'] }),
    hidden: boolean('hidden').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    ...authored(),
  },
  (t) => [
    unique('firm_categories_id_org_unique').on(t.id, t.orgId),
    uniqueIndex('firm_categories_name_key').on(t.orgId, sql`lower(btrim(${t.name}))`),
    uniqueIndex('firm_categories_code_key')
      .on(t.orgId, t.code)
      .where(sql`${t.code} is not null`),
    check(
      'firm_categories_name_check',
      sql`char_length(btrim(${t.name})) > 0 and char_length(${t.name}) <= ${num(FIRM_CATEGORY_NAME_MAX)}`,
    ),
    check(
      'firm_categories_code_check',
      sql`${t.code} is null or ${t.code} = 'bank' or (${t.code} in (${codes(FIRM_SYSTEM_CATEGORY_CODES)}) and not ${t.hidden})`,
    ),
    orgIsolation('firm_categories_isolation', t.orgId),
  ],
).enableRLS();

/** Поставщик фирмы: аренда, связь, программы — не контрагент. */
export const firmSuppliers = pgTable(
  'firm_suppliers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    name: text('name').notNull(),
    inn: text('inn').notNull().default(''),
    phone: text('phone').notNull().default(''),
    requisites: text('requisites').notNull().default(''),
    note: text('note').notNull().default(''),
    ...softDeleted(),
    ...authored(),
  },
  (t) => [
    unique('firm_suppliers_id_org_unique').on(t.id, t.orgId),
    uniqueIndex('firm_suppliers_name_key')
      .on(t.orgId, sql`lower(btrim(${t.name}))`)
      .where(sql`${t.deletedAt} is null`),
    check(
      'firm_suppliers_text_check',
      sql`char_length(btrim(${t.name})) > 0 and char_length(${t.name}) <= ${num(FIRM_NAME_MAX)} and ${t.inn} ~ '^([0-9]{14})?$' and char_length(${t.phone}) <= 60 and char_length(${t.requisites}) <= ${num(FIRM_REQUISITES_MAX)} and char_length(${t.note}) <= ${num(FIRM_NOTE_MAX)}`,
    ),
    check('firm_suppliers_delete_check', deleteCheck(t)),
    orgIsolation('firm_suppliers_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Плановый платёж или поступление (И4; прототип `MA.recur`). «Каждый месяц», «раз в квартал», «раз в год» —
 * первый месяц и день (31-е в коротком месяце — последний день); остальные — дата первого дня.
 */
export const firmRecurring = pgTable(
  'firm_recurring',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    direction: text('direction', { enum: FIRM_PLAN_DIRECTIONS }).notNull(),
    frequency: text('frequency', { enum: FIRM_PLAN_FREQUENCIES }).notNull(),
    fromMonth: date('from_month', { mode: 'string' }),
    day: integer('day'),
    startDate: date('start_date', { mode: 'string' }),
    until: date('until', { mode: 'string' }),
    /** Ноль — «сумма по факту»: только у примерной. */
    amount: money('amount').notNull(),
    estimated: boolean('estimated').notNull().default(false),
    categoryId: uuid('category_id'),
    moveKind: text('move_kind', { enum: FIRM_MOVE_KINDS }),
    supplierId: uuid('supplier_id'),
    /** Пусто — «счёт по факту». */
    accountKind: accountKind(),
    accountId: uuid('account_id'),
    accountLabel: text('account_label').notNull().default(''),
    name: text('name').notNull().default(''),
    note: text('note').notNull().default(''),
    active: boolean('active').notNull().default(true),
    /** Ключи пропущенных раз: «2027-01» у месячных, «2027-01-15» у остальных. */
    skipped: text('skipped').array().notNull().default([]),
    requestKey: uuid('request_key'),
    ...softDeleted(),
    ...authored(),
  },
  (t) => [
    unique('firm_recurring_id_org_unique').on(t.id, t.orgId),
    foreignKey({
      name: 'firm_recurring_category_fk',
      columns: [t.categoryId, t.orgId],
      foreignColumns: [firmCategories.id, firmCategories.orgId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'firm_recurring_supplier_fk',
      columns: [t.supplierId, t.orgId],
      foreignColumns: [firmSuppliers.id, firmSuppliers.orgId],
    }).onDelete('restrict'),
    uniqueIndex('firm_recurring_request_key')
      .on(t.orgId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    index('firm_recurring_org_idx').on(t.orgId, t.fromMonth),
    index('firm_recurring_category_idx').on(t.categoryId),
    index('firm_recurring_supplier_idx').on(t.supplierId),
    check(
      'firm_recurring_kind_check',
      sql`${t.direction} in (${codes(FIRM_PLAN_DIRECTIONS)}) and ${t.frequency} in (${codes(FIRM_PLAN_FREQUENCIES)}) and num_nonnulls(${t.categoryId}, ${t.moveKind}) = 1 and (${t.moveKind} is null or ${t.moveKind} in ('own+', 'own-', 'loan+', 'loan-', 'inc')) and (${t.direction} = 'in') = (${t.moveKind} is not null and ${t.moveKind} in ('own+', 'loan+', 'inc'))`,
    ),
    check(
      'firm_recurring_when_check',
      sql`case when ${t.frequency} in ('m', 'q', 'y') then ${t.fromMonth} is not null and ${monthCheck(t.fromMonth)} and ${t.day} is not null and ${t.day} between 1 and 31 and ${t.startDate} is null else ${t.startDate} is not null and ${t.fromMonth} is null and ${t.day} is null end`,
    ),
    check(
      'firm_recurring_amount_check',
      sql`${t.amount} <= ${AMOUNT_MAX} and (${t.amount} > 0 or (${t.amount} = 0 and ${t.estimated}))`,
    ),
    check(
      'firm_recurring_account_check',
      accountCheck(t.accountKind, t.accountId, t.accountLabel, true),
    ),
    check(
      'firm_recurring_text_check',
      sql`char_length(${t.name}) <= 60 and char_length(${t.note}) <= ${num(FIRM_NOTE_MAX)} and cardinality(${t.skipped}) <= 1000`,
    ),
    check('firm_recurring_delete_check', deleteCheck(t)),
    orgIsolation('firm_recurring_isolation', t.orgId),
  ],
).enableRLS();

/** Связь записи с разом планового платежа: платёж, ключ раза и сумма плана на тот момент — вместе или никак. */
const planned = () => ({
  recurringId: uuid('recurring_id'),
  recurringKey: text('recurring_key'),
  recurringAmount: money('recurring_amount'),
});
const plannedCheck = (t: { recurringId: AnyPgColumn; recurringKey: AnyPgColumn }) =>
  sql`(${t.recurringId} is null) = (${t.recurringKey} is null) and (${t.recurringKey} is null or ${t.recurringKey} ~ '^[0-9]{4}-[0-9]{2}(-[0-9]{2})?$')`;

/** Расход или счёт поставщика: оплачен сразу, частями или ещё нет (П3, П4). */
export const firmExpenses = pgTable(
  'firm_expenses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    expenseDate: date('expense_date', { mode: 'string' }).notNull(),
    categoryId: uuid('category_id').notNull(),
    supplierId: uuid('supplier_id'),
    /** Месяц расхода (первое число): в прибыль входит сюда, а не в день оплаты. */
    month: date('month', { mode: 'string' }).notNull(),
    amount: money('amount').notNull(),
    dueDate: date('due_date', { mode: 'string' }),
    note: text('note').notNull().default(''),
    /** На сколько месяцев разложить, начиная с `month`. */
    spread: integer('spread').notNull().default(1),
    /** Долг до начала учёта: в прибыль не входит. */
    oldDebt: boolean('old_debt').notNull().default(false),
    ...planned(),
    requestKey: uuid('request_key'),
    ...softDeleted(),
    ...authored(),
  },
  (t) => [
    unique('firm_expenses_id_org_unique').on(t.id, t.orgId),
    foreignKey({
      name: 'firm_expenses_category_fk',
      columns: [t.categoryId, t.orgId],
      foreignColumns: [firmCategories.id, firmCategories.orgId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'firm_expenses_supplier_fk',
      columns: [t.supplierId, t.orgId],
      foreignColumns: [firmSuppliers.id, firmSuppliers.orgId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'firm_expenses_recurring_fk',
      columns: [t.recurringId, t.orgId],
      foreignColumns: [firmRecurring.id, firmRecurring.orgId],
    }).onDelete('restrict'),
    uniqueIndex('firm_expenses_recurring_key')
      .on(t.recurringId, t.recurringKey)
      .where(sql`${t.recurringId} is not null and ${t.deletedAt} is null`),
    uniqueIndex('firm_expenses_request_key')
      .on(t.orgId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    index('firm_expenses_month_idx').on(t.orgId, t.month),
    index('firm_expenses_supplier_idx').on(t.supplierId),
    index('firm_expenses_category_idx').on(t.categoryId),
    check('firm_expenses_amount_check', sql`${t.amount} > 0 and ${t.amount} <= ${AMOUNT_MAX}`),
    check(
      'firm_expenses_month_check',
      sql`${monthCheck(t.month)} and ${t.spread} between 1 and ${num(FIRM_SPREAD_MAX)}`,
    ),
    check('firm_expenses_note_check', sql`char_length(${t.note}) <= ${num(FIRM_NOTE_MAX)}`),
    check('firm_expenses_recurring_check', plannedCheck(t)),
    check('firm_expenses_delete_check', deleteCheck(t)),
    orgIsolation('firm_expenses_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Оплата расхода: со счёта или зачётом аванса поставщику (`fromAdvance` — денег со счёта не уходит).
 * Оплатили больше суммы расхода — разница и есть аванс поставщику.
 */
export const firmExpensePayments = pgTable(
  'firm_expense_payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    expenseId: uuid('expense_id').notNull(),
    paidOn: date('paid_on', { mode: 'string' }).notNull(),
    amount: money('amount').notNull(),
    fromAdvance: boolean('from_advance').notNull().default(false),
    accountKind: accountKind(),
    accountId: uuid('account_id'),
    accountLabel: text('account_label').notNull().default(''),
    requestKey: uuid('request_key'),
    ...softDeleted(),
    ...authored(),
  },
  (t) => [
    unique('firm_expense_payments_id_org_unique').on(t.id, t.orgId),
    foreignKey({
      name: 'firm_expense_payments_expense_fk',
      columns: [t.expenseId, t.orgId],
      foreignColumns: [firmExpenses.id, firmExpenses.orgId],
    }).onDelete('restrict'),
    uniqueIndex('firm_expense_payments_request_key')
      .on(t.orgId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    index('firm_expense_payments_expense_idx').on(t.expenseId),
    index('firm_expense_payments_date_idx').on(t.orgId, t.paidOn),
    check(
      'firm_expense_payments_amount_check',
      sql`${t.amount} > 0 and ${t.amount} <= ${AMOUNT_MAX}`,
    ),
    check(
      'firm_expense_payments_account_check',
      sql`${t.fromAdvance} = (${t.accountKind} is null) and ${accountCheck(t.accountKind, t.accountId, t.accountLabel, true)}`,
    ),
    check('firm_expense_payments_delete_check', deleteCheck(t)),
    orgIsolation('firm_expense_payments_isolation', t.orgId),
  ],
).enableRLS();

/** Движение, которое не расход: перевод, вложил и забрал владелец, займы, прочий доход (П2). */
export const firmMoves = pgTable(
  'firm_moves',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    kind: text('kind', { enum: FIRM_MOVE_KINDS }).notNull(),
    movedOn: date('moved_on', { mode: 'string' }).notNull(),
    /** Счёт движения; у перевода — «откуда». */
    accountKind: accountKind().notNull(),
    accountId: uuid('account_id'),
    accountLabel: text('account_label').notNull().default(''),
    /** «Куда» — только у перевода. */
    toAccountKind: accountKind('to_account_kind'),
    toAccountId: uuid('to_account_id'),
    toAccountLabel: text('to_account_label').notNull().default(''),
    amount: money('amount').notNull(),
    /** Комиссия банка — только у перевода; уходит со счёта «откуда» сверх суммы. */
    fee: money('fee').notNull().default(0),
    note: text('note').notNull().default(''),
    ...planned(),
    requestKey: uuid('request_key'),
    ...softDeleted(),
    ...authored(),
  },
  (t) => [
    unique('firm_moves_id_org_unique').on(t.id, t.orgId),
    foreignKey({
      name: 'firm_moves_recurring_fk',
      columns: [t.recurringId, t.orgId],
      foreignColumns: [firmRecurring.id, firmRecurring.orgId],
    }).onDelete('restrict'),
    uniqueIndex('firm_moves_recurring_key')
      .on(t.recurringId, t.recurringKey)
      .where(sql`${t.recurringId} is not null and ${t.deletedAt} is null`),
    uniqueIndex('firm_moves_request_key')
      .on(t.orgId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    index('firm_moves_date_idx').on(t.orgId, t.movedOn),
    check('firm_moves_kind_check', sql`${t.kind} in (${codes(FIRM_MOVE_KINDS)})`),
    check(
      'firm_moves_amount_check',
      sql`${t.amount} > 0 and ${t.amount} <= ${AMOUNT_MAX} and ${t.fee} >= 0 and ${t.fee} <= ${AMOUNT_MAX} and (${t.kind} = 'tr' or ${t.fee} = 0)`,
    ),
    check('firm_moves_account_check', accountCheck(t.accountKind, t.accountId, t.accountLabel)),
    check(
      'firm_moves_to_check',
      sql`(${t.kind} = 'tr') = (${t.toAccountKind} is not null) and ${accountCheck(t.toAccountKind, t.toAccountId, t.toAccountLabel, true)} and (${t.toAccountKind} is null or (${t.accountKind}, ${t.accountId}) is distinct from (${t.toAccountKind}, ${t.toAccountId}))`,
    ),
    check('firm_moves_note_check', sql`char_length(${t.note}) <= ${num(FIRM_NOTE_MAX)}`),
    check('firm_moves_recurring_check', plannedCheck(t)),
    check('firm_moves_delete_check', deleteCheck(t)),
    orgIsolation('firm_moves_isolation', t.orgId),
  ],
).enableRLS();

/** Сверка счёта с банком: остаток по банку и разница с учётом (учёт минус банк — как записал API). */
export const firmReconciliations = pgTable(
  'firm_reconciliations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    accountKind: accountKind().notNull(),
    accountId: uuid('account_id'),
    accountLabel: text('account_label').notNull().default(''),
    onDate: date('on_date', { mode: 'string' }).notNull(),
    bankBalance: money('bank_balance').notNull(),
    difference: money('difference').notNull(),
    requestKey: uuid('request_key'),
    ...authored(),
  },
  (t) => [
    unique('firm_reconciliations_id_org_unique').on(t.id, t.orgId),
    uniqueIndex('firm_reconciliations_request_key')
      .on(t.orgId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    index('firm_reconciliations_date_idx').on(t.orgId, t.onDate),
    check(
      'firm_reconciliations_account_check',
      accountCheck(t.accountKind, t.accountId, t.accountLabel),
    ),
    check('firm_reconciliations_amount_check', sql`abs(${t.bankBalance}) <= ${AMOUNT_MAX}`),
    orgIsolation('firm_reconciliations_isolation', t.orgId),
  ],
).enableRLS();

/** «План и факт»: план расхода по статье на месяц. */
export const firmPlan = pgTable(
  'firm_plan',
  {
    orgId: orgColumn(),
    month: date('month', { mode: 'string' }).notNull(),
    categoryId: uuid('category_id').notNull(),
    amount: money('amount').notNull(),
    ...authored(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.month, t.categoryId] }),
    foreignKey({
      name: 'firm_plan_category_fk',
      columns: [t.categoryId, t.orgId],
      foreignColumns: [firmCategories.id, firmCategories.orgId],
    }).onDelete('restrict'),
    index('firm_plan_category_idx').on(t.categoryId),
    check(
      'firm_plan_check',
      sql`${monthCheck(t.month)} and ${t.amount} >= 0 and ${t.amount} <= ${AMOUNT_MAX}`,
    ),
    orgIsolation('firm_plan_isolation', t.orgId),
  ],
).enableRLS();
