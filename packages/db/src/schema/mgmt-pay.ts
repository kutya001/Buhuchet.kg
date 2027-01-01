import {
  FIRM_NAME_MAX,
  FIRM_NOTE_MAX,
  FIRM_REASON_MAX,
  FIRM_REQUISITES_MAX,
  PAY_ABSENCE_KINDS,
  PAY_OUT_KINDS,
  PAY_ROW_VARIANTS,
  PAY_SHEET_STATUSES,
  PAY_TAX_KINDS,
  PAY_WITHHOLDING_REASONS,
  PAY_WORK_KINDS,
  type PayLine,
  type PaySheetConfig,
  type PayTermMethods,
} from '@buhuchet/domain';
import { sql, type SQL } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgPolicy,
  pgTable,
  text,
  timestamp,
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
import { reports } from './reports';
import { appRole, orgIsolation } from './rls';
import { employees } from './staff';
import { users } from './users';

/*
 * Зарплата сотрудников фирмы (П5–П11, К3–К7; прототип modules/mgmt-core.js и mgmt-pay.js). Человек — сотрудник
 * организации ИЛИ работник без входа (`pay_workers`), ровно одно; `person_id` — кто из двух, по нему
 * уникальность и соединения.
 *
 * Чужую зарплату закрывает сама база: к изоляции организаций добавлена вторая, ограничивающая политика —
 * строки `pay_*` видит и пишет тот, у кого «Видеть зарплату всех» или «Рассчитывать зарплату», владелец и
 * обезличенный итог или задача по расписанию (`withPayAccess`); сотрудник — только свои строки утверждённых документов
 * и свои выплаты (`app.pay_access()`, `app.pay_own_employee()`, миграция 0223).
 */

const ACCESS = sql`(select app.pay_access())`;
const OWN = sql`(select app.pay_own_employee())`;

/** Ограничивающие политики таблицы `pay_*`; `own` — условие «своя строка» для чтения сотрудником. */
const payGuards = (table: string, own?: SQL) => [
  pgPolicy(`${table}_pay_read`, {
    as: 'restrictive',
    for: 'select',
    to: appRole,
    using: own ? sql`${ACCESS} or (${own})` : ACCESS,
  }),
  pgPolicy(`${table}_pay_insert`, {
    as: 'restrictive',
    for: 'insert',
    to: appRole,
    withCheck: ACCESS,
  }),
  pgPolicy(`${table}_pay_update`, {
    as: 'restrictive',
    for: 'update',
    to: appRole,
    using: ACCESS,
    withCheck: ACCESS,
  }),
  pgPolicy(`${table}_pay_delete`, {
    as: 'restrictive',
    for: 'delete',
    to: appRole,
    using: ACCESS,
  }),
];

/** Работник без входа: уборщица, курьер — не занимает место в подписке. */
export const payWorkers = pgTable(
  'pay_workers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    name: text('name').notNull(),
    requisites: text('requisites').notNull().default(''),
    active: boolean('active').notNull().default(true),
    ...authored(),
  },
  (t) => [
    unique('pay_workers_id_org_unique').on(t.id, t.orgId),
    check(
      'pay_workers_text_check',
      sql`char_length(btrim(${t.name})) > 0 and char_length(${t.name}) <= ${num(FIRM_NAME_MAX)} and char_length(${t.requisites}) <= ${num(FIRM_REQUISITES_MAX)}`,
    ),
    orgIsolation('pay_workers_isolation', t.orgId),
    ...payGuards('pay_workers'),
  ],
).enableRLS();

const person = () => ({
  employeeId: uuid('employee_id'),
  workerId: uuid('worker_id'),
  personId: uuid('person_id')
    .notNull()
    .generatedAlwaysAs(sql`coalesce(employee_id, worker_id)`),
});
interface PersonTable {
  orgId: AnyPgColumn;
  employeeId: AnyPgColumn;
  workerId: AnyPgColumn;
}
const personRules = (table: string, t: PersonTable) => [
  foreignKey({
    name: `${table}_employee_fk`,
    columns: [t.employeeId, t.orgId],
    foreignColumns: [employees.id, employees.orgId],
  }).onDelete('restrict'),
  foreignKey({
    name: `${table}_worker_fk`,
    columns: [t.workerId, t.orgId],
    foreignColumns: [payWorkers.id, payWorkers.orgId],
  }).onDelete('restrict'),
  check(`${table}_person_check`, sql`num_nonnulls(${t.employeeId}, ${t.workerId}) = 1`),
];

/** Условия оплаты человека «Действует с»: на месяц берётся последняя строка до его конца. */
export const payTerms = pgTable(
  'pay_terms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    ...person(),
    fromDate: date('from_date', { mode: 'string' }).notNull(),
    kind: text('kind', { enum: PAY_WORK_KINDS }).notNull(),
    position: text('position').notNull().default(''),
    hiredOn: date('hired_on', { mode: 'string' }).notNull(),
    /** Доля ставки: 1 — полная, 0,5 — половина. */
    rate: numeric('rate', { precision: 4, scale: 2, mode: 'number' }).notNull().default(1),
    /** Вычет сверх обычных 1 000 сом. */
    extraDeduction: money('extra_deduction').notNull().default(0),
    /** «Средняя зарплата не применяется» (часть 8, Т3): инвалид, младший обслуживающий персонал — доплаты налога нет. */
    noAvg: boolean('no_avg').notNull().default(false),
    methods: jsonb('methods').$type<PayTermMethods>().notNull(),
    /** Стажёр: до какого числа стажировка, номер и дата ученического договора (файлы — `files`). */
    internshipUntil: date('internship_until', { mode: 'string' }),
    contractNumber: text('contract_number').notNull().default(''),
    contractDate: date('contract_date', { mode: 'string' }),
    ...softDeleted(),
    ...authored(),
  },
  (t) => [
    unique('pay_terms_id_org_unique').on(t.id, t.orgId),
    ...personRules('pay_terms', t),
    uniqueIndex('pay_terms_person_from_key')
      .on(t.personId, t.fromDate)
      .where(sql`${t.deletedAt} is null`),
    index('pay_terms_org_idx').on(t.orgId, t.personId),
    check(
      'pay_terms_check',
      sql`${t.kind} in (${codes(PAY_WORK_KINDS)}) and ${t.rate} > 0 and ${t.rate} <= 2 and ${t.extraDeduction} >= 0 and ${t.extraDeduction} <= ${AMOUNT_MAX} and jsonb_typeof(${t.methods}) = 'object' and char_length(${t.position}) <= ${num(FIRM_NAME_MAX)} and char_length(${t.contractNumber}) <= 60`,
    ),
    check('pay_terms_delete_check', deleteCheck(t)),
    orgIsolation('pay_terms_isolation', t.orgId),
    ...payGuards('pay_terms'),
  ],
).enableRLS();

/** Начальные данные человека: с начала года до начала учёта, остаток отпуска, средний заработок. */
export const payOpenings = pgTable(
  'pay_openings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    ...person(),
    ytdGross: money('ytd_gross').notNull().default(0),
    ytdSocial: money('ytd_social').notNull().default(0),
    ytdTax: money('ytd_tax').notNull().default(0),
    vacationLeft: numeric('vacation_left', { precision: 6, scale: 2, mode: 'number' }),
    averageEarnings: money('average_earnings'),
    ...authored(),
  },
  (t) => [
    ...personRules('pay_openings', t),
    unique('pay_openings_person_unique').on(t.personId),
    index('pay_openings_org_idx').on(t.orgId),
    check(
      'pay_openings_check',
      sql`${t.ytdGross} between 0 and ${AMOUNT_MAX} and ${t.ytdSocial} between 0 and ${AMOUNT_MAX} and ${t.ytdTax} between 0 and ${AMOUNT_MAX} and coalesce(${t.averageEarnings}, 0) between 0 and ${AMOUNT_MAX} and coalesce(${t.vacationLeft}, 0) between -366 and 1000`,
    ),
    orgIsolation('pay_openings_isolation', t.orgId),
    ...payGuards('pay_openings'),
  ],
).enableRLS();

/** Увольнение: последний рабочий день и дни компенсации отпуска. Приняли снова — строка удаляется мягко. */
export const payDismissals = pgTable(
  'pay_dismissals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    ...person(),
    dismissedOn: date('dismissed_on', { mode: 'string' }).notNull(),
    compensationDays: numeric('compensation_days', {
      precision: 6,
      scale: 2,
      mode: 'number',
    })
      .notNull()
      .default(0),
    ...softDeleted(),
    ...authored(),
  },
  (t) => [
    ...personRules('pay_dismissals', t),
    uniqueIndex('pay_dismissals_person_key')
      .on(t.personId)
      .where(sql`${t.deletedAt} is null`),
    index('pay_dismissals_org_idx').on(t.orgId),
    check('pay_dismissals_check', sql`${t.compensationDays} between 0 and 1000`),
    check('pay_dismissals_delete_check', deleteCheck(t)),
    orgIsolation('pay_dismissals_isolation', t.orgId),
    ...payGuards('pay_dismissals'),
  ],
).enableRLS();

/** Отпуск, больничный, без содержания — с и по включительно; сумма — только у больничного. */
export const payAbsences = pgTable(
  'pay_absences',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    ...person(),
    kind: text('kind', { enum: PAY_ABSENCE_KINDS }).notNull(),
    fromDate: date('from_date', { mode: 'string' }).notNull(),
    toDate: date('to_date', { mode: 'string' }).notNull(),
    /** Пусто — сумма больничного ещё не введена. */
    sickAmount: money('sick_amount'),
    ...softDeleted(),
    ...authored(),
  },
  (t) => [
    ...personRules('pay_absences', t),
    index('pay_absences_person_idx').on(t.personId, t.fromDate),
    index('pay_absences_org_idx').on(t.orgId, t.fromDate),
    check(
      'pay_absences_check',
      sql`${t.kind} in (${codes(PAY_ABSENCE_KINDS)}) and ${t.fromDate} <= ${t.toDate} and (${t.sickAmount} is null or (${t.kind} = 'sick' and ${t.sickAmount} between 0 and ${AMOUNT_MAX}))`,
    ),
    check('pay_absences_delete_check', deleteCheck(t)),
    orgIsolation('pay_absences_isolation', t.orgId),
    ...payGuards('pay_absences'),
  ],
).enableRLS();

/** Премия (разовая или каждый месяц) либо корректировка утверждённого месяца — может быть с минусом. */
export const payPremiums = pgTable(
  'pay_premiums',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    ...person(),
    month: date('month', { mode: 'string' }).notNull(),
    amount: money('amount').notNull(),
    reason: text('reason').notNull(),
    everyMonth: boolean('every_month').notNull().default(false),
    /** До какого месяца повторять включительно; пусто — без срока. */
    untilMonth: date('until_month', { mode: 'string' }),
    correction: boolean('correction').notNull().default(false),
    requestKey: uuid('request_key'),
    ...softDeleted(),
    ...authored(),
  },
  (t) => [
    ...personRules('pay_premiums', t),
    uniqueIndex('pay_premiums_request_key')
      .on(t.orgId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    index('pay_premiums_person_idx').on(t.personId, t.month),
    index('pay_premiums_org_idx').on(t.orgId, t.month),
    check(
      'pay_premiums_check',
      sql`${monthCheck(t.month)} and ${t.amount} <> 0 and abs(${t.amount}) <= ${AMOUNT_MAX} and char_length(btrim(${t.reason})) > 0 and char_length(${t.reason}) <= ${num(FIRM_REASON_MAX)} and (${t.untilMonth} is null or (${t.everyMonth} and ${monthCheck(t.untilMonth)} and ${t.untilMonth} >= ${t.month}))`,
    ),
    check('pay_premiums_delete_check', deleteCheck(t)),
    orgIsolation('pay_premiums_isolation', t.orgId),
    ...payGuards('pay_premiums'),
  ],
).enableRLS();

/** Поправка табеля: часы дня, если они не как по графику. */
export const payTimesheetDays = pgTable(
  'pay_timesheet_days',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    ...person(),
    day: date('day', { mode: 'string' }).notNull(),
    hours: numeric('hours', { precision: 4, scale: 2, mode: 'number' }).notNull(),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    ...personRules('pay_timesheet_days', t),
    unique('pay_timesheet_days_person_day_unique').on(t.personId, t.day),
    index('pay_timesheet_days_org_idx').on(t.orgId, t.day),
    check('pay_timesheet_days_hours_check', sql`${t.hours} between 0 and 24`),
    orgIsolation('pay_timesheet_days_isolation', t.orgId),
    ...payGuards('pay_timesheet_days'),
  ],
).enableRLS();

/** Документ начисления: один на месяц. */
export const paySheets = pgTable(
  'pay_sheets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    month: date('month', { mode: 'string' }).notNull(),
    status: text('status', { enum: PAY_SHEET_STATUSES }).notNull().default('draft'),
    accruedOn: date('accrued_on', { mode: 'string' }),
    calculatedAt: timestamp('calculated_at', { withTimezone: true }),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    config: jsonb('config').$type<PaySheetConfig>().notNull().default({}),
    /** Ставки, по которым посчитан документ: взносы, предел, средняя — старый расчёт не меняет проценты. */
    rates: jsonb('rates').$type<Record<string, number>>().notNull().default({}),
    /** «Исправляется»: утверждён, начато исправление — действуют прежние строки (`variant = current`). */
    fixAt: timestamp('fix_at', { withTimezone: true }),
    fixBy: uuid('fix_by').references(() => users.id),
    fixReason: text('fix_reason'),
    /** Сколько раз документ уже исправляли. */
    fixCount: integer('fix_count').notNull().default(0),
    ...softDeleted(),
    ...authored(),
  },
  (t) => [
    unique('pay_sheets_id_org_unique').on(t.id, t.orgId),
    uniqueIndex('pay_sheets_month_key')
      .on(t.orgId, t.month)
      .where(sql`${t.deletedAt} is null`),
    check(
      'pay_sheets_check',
      sql`${monthCheck(t.month)} and ${t.status} in (${codes(PAY_SHEET_STATUSES)}) and (${t.status} = 'ok') = (${t.approvedAt} is not null) and (${t.fixAt} is null or ${t.status} = 'ok') and (${t.fixAt} is null) = (${t.fixReason} is null) and char_length(coalesce(${t.fixReason}, '')) <= ${num(FIRM_REASON_MAX)} and jsonb_typeof(${t.config}) = 'object' and jsonb_typeof(${t.rates}) = 'object'`,
    ),
    check('pay_sheets_delete_check', deleteCheck(t)),
    orgIsolation('pay_sheets_isolation', t.orgId),
    ...payGuards('pay_sheets', sql`app.pay_own_sheet(${t.id})`),
  ],
).enableRLS();

/** Строка документа: человек и расчёт; имя, вид и должность — снимком. */
export const paySheetRows = pgTable(
  'pay_sheet_rows',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    sheetId: uuid('sheet_id').notNull(),
    variant: text('variant', { enum: PAY_ROW_VARIANTS }).notNull().default('current'),
    ...person(),
    personName: text('person_name').notNull(),
    kind: text('kind', { enum: PAY_WORK_KINDS }).notNull(),
    position: text('position').notNull().default(''),
    lines: jsonb('lines').$type<PayLine[]>().notNull(),
    gross: money('gross').notNull(),
    social: money('social').notNull(),
    tax: money('tax').notNull(),
    net: money('net').notNull(),
    /** Взносы работодателя, доплата налога за счёт фирмы, стоит фирме всего. */
    firmSocial: money('firm_social').notNull(),
    taxTopUp: money('tax_top_up').notNull(),
    cost: money('cost').notNull(),
    /** Применённый вычет. */
    deduction: money('deduction').notNull(),
    /** Средняя зарплата месяца этого человека, база налога, больничный вне налога (часть 8, Т1, Т2, Т5). */
    average: money('average').notNull().default(0),
    /**
     * Применялась ли средняя для доплаты налога: у совместителя и «Средняя не применяется» взнос фирмы со средней
     * считается, а доплаты нет — по одной средней этого не видно, а от неё зависят следующие месяцы года.
     */
    averageApplied: boolean('average_applied').notNull().default(false),
    taxBase: money('tax_base').notNull().default(0),
    sick: money('sick').notNull().default(0),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    unique('pay_sheet_rows_id_org_unique').on(t.id, t.orgId),
    foreignKey({
      name: 'pay_sheet_rows_sheet_fk',
      columns: [t.sheetId, t.orgId],
      foreignColumns: [paySheets.id, paySheets.orgId],
    }).onDelete('cascade'),
    ...personRules('pay_sheet_rows', t),
    unique('pay_sheet_rows_person_unique').on(t.sheetId, t.variant, t.personId),
    index('pay_sheet_rows_person_idx').on(t.orgId, t.personId),
    check(
      'pay_sheet_rows_check',
      sql`${t.variant} in (${codes(PAY_ROW_VARIANTS)}) and ${t.kind} in (${codes(PAY_WORK_KINDS)}) and jsonb_typeof(${t.lines}) = 'array' and greatest(abs(${t.gross}), abs(${t.social}), abs(${t.tax}), abs(${t.net}), abs(${t.firmSocial}), abs(${t.taxTopUp}), abs(${t.cost}), abs(${t.deduction}), abs(${t.average}), abs(${t.taxBase}), abs(${t.sick})) <= ${AMOUNT_MAX}`,
    ),
    orgIsolation('pay_sheet_rows_isolation', t.orgId),
    ...payGuards(
      'pay_sheet_rows',
      sql`${t.employeeId} = ${OWN} and ${t.variant} = 'current' and app.pay_own_sheet(${t.sheetId})`,
    ),
  ],
).enableRLS();

/**
 * За какие отчёты заплачено (метод «Сумма за сданный отчёт»). `active` — оплата действует: документ
 * утверждён и её не вернули; за один отчёт одному человеку действующая оплата одна. `back` — возврат за отчёт,
 * который после выплаты перестал быть сданным.
 */
export const paySheetReports = pgTable(
  'pay_sheet_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    sheetId: uuid('sheet_id').notNull(),
    variant: text('variant', { enum: PAY_ROW_VARIANTS }).notNull().default('current'),
    ...person(),
    reportId: uuid('report_id').notNull(),
    amount: money('amount').notNull(),
    back: boolean('back').notNull().default(false),
    active: boolean('active').notNull().default(false),
  },
  (t) => [
    foreignKey({
      name: 'pay_sheet_reports_sheet_fk',
      columns: [t.sheetId, t.orgId],
      foreignColumns: [paySheets.id, paySheets.orgId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'pay_sheet_reports_report_fk',
      columns: [t.reportId, t.orgId],
      foreignColumns: [reports.id, reports.orgId],
    }).onDelete('cascade'),
    ...personRules('pay_sheet_reports', t),
    unique('pay_sheet_reports_row_unique').on(t.sheetId, t.variant, t.personId, t.reportId, t.back),
    uniqueIndex('pay_sheet_reports_paid_key')
      .on(t.reportId, t.personId)
      .where(sql`${t.active}`),
    index('pay_sheet_reports_org_idx').on(t.orgId, t.personId),
    index('pay_sheet_reports_report_idx').on(t.reportId),
    check(
      'pay_sheet_reports_check',
      sql`${t.variant} in (${codes(PAY_ROW_VARIANTS)}) and ${t.amount} >= 0 and ${t.amount} <= ${AMOUNT_MAX} and (not ${t.active} or (not ${t.back} and ${t.variant} = 'current'))`,
    ),
    orgIsolation('pay_sheet_reports_isolation', t.orgId),
    ...payGuards('pay_sheet_reports'),
  ],
).enableRLS();

/** Ведомость на выплату: аванс или зарплата за месяц. */
export const payLists = pgTable(
  'pay_lists',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    month: date('month', { mode: 'string' }).notNull(),
    kind: text('kind', { enum: PAY_OUT_KINDS }).notNull(),
    accountKind: accountKind().notNull(),
    accountId: uuid('account_id'),
    accountLabel: text('account_label').notNull().default(''),
    paidOn: date('paid_on', { mode: 'string' }).notNull(),
    /** Процент аванса от оклада. */
    percent: integer('percent'),
    requestKey: uuid('request_key'),
    ...softDeleted(),
    ...authored(),
  },
  (t) => [
    unique('pay_lists_id_org_unique').on(t.id, t.orgId),
    uniqueIndex('pay_lists_request_key')
      .on(t.orgId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    index('pay_lists_month_idx').on(t.orgId, t.month),
    check(
      'pay_lists_check',
      sql`${monthCheck(t.month)} and ${t.kind} in (${codes(PAY_OUT_KINDS)}) and (${t.percent} is null or (${t.kind} = 'adv' and ${t.percent} between 1 and 100))`,
    ),
    check('pay_lists_account_check', accountCheck(t.accountKind, t.accountId, t.accountLabel)),
    check('pay_lists_delete_check', deleteCheck(t)),
    orgIsolation('pay_lists_isolation', t.orgId),
    ...payGuards('pay_lists'),
  ],
).enableRLS();

/** Строка ведомости: кому и сколько; выключенная — в этот раз не платим. */
export const payListRows = pgTable(
  'pay_list_rows',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    listId: uuid('list_id').notNull(),
    ...person(),
    amount: money('amount').notNull(),
    off: boolean('off').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    foreignKey({
      name: 'pay_list_rows_list_fk',
      columns: [t.listId, t.orgId],
      foreignColumns: [payLists.id, payLists.orgId],
    }).onDelete('cascade'),
    ...personRules('pay_list_rows', t),
    unique('pay_list_rows_person_unique').on(t.listId, t.personId),
    index('pay_list_rows_org_idx').on(t.orgId, t.personId),
    check('pay_list_rows_amount_check', sql`${t.amount} between 0 and ${AMOUNT_MAX}`),
    orgIsolation('pay_list_rows_isolation', t.orgId),
    ...payGuards('pay_list_rows'),
  ],
).enableRLS();

/** Выплата: один человек — одна операция. */
export const payOuts = pgTable(
  'pay_outs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    listId: uuid('list_id'),
    month: date('month', { mode: 'string' }).notNull(),
    kind: text('kind', { enum: PAY_OUT_KINDS }).notNull(),
    ...person(),
    amount: money('amount').notNull(),
    paidOn: date('paid_on', { mode: 'string' }).notNull(),
    accountKind: accountKind().notNull(),
    accountId: uuid('account_id'),
    accountLabel: text('account_label').notNull().default(''),
    requestKey: uuid('request_key'),
    ...softDeleted(),
    ...authored(),
  },
  (t) => [
    unique('pay_outs_id_org_unique').on(t.id, t.orgId),
    foreignKey({
      name: 'pay_outs_list_fk',
      columns: [t.listId, t.orgId],
      foreignColumns: [payLists.id, payLists.orgId],
    }).onDelete('restrict'),
    ...personRules('pay_outs', t),
    // Ведомость платит человеку один раз: двойное нажатие и два бухгалтера сразу.
    uniqueIndex('pay_outs_list_person_key')
      .on(t.listId, t.personId)
      .where(sql`${t.listId} is not null and ${t.deletedAt} is null`),
    uniqueIndex('pay_outs_request_key')
      .on(t.orgId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    index('pay_outs_person_idx').on(t.personId, t.month),
    index('pay_outs_date_idx').on(t.orgId, t.paidOn),
    index('pay_outs_month_idx').on(t.orgId, t.month),
    check(
      'pay_outs_check',
      sql`${monthCheck(t.month)} and ${t.kind} in (${codes(PAY_OUT_KINDS)}) and ${t.amount} > 0 and ${t.amount} <= ${AMOUNT_MAX}`,
    ),
    check('pay_outs_account_check', accountCheck(t.accountKind, t.accountId, t.accountLabel)),
    check('pay_outs_delete_check', deleteCheck(t)),
    orgIsolation('pay_outs_isolation', t.orgId),
    ...payGuards('pay_outs', sql`${t.employeeId} = ${OWN} and ${t.deletedAt} is null`),
  ],
).enableRLS();

/** Уплачено с зарплаты месяца: взносы в Соцфонд или подоходный налог. */
export const payTaxPayments = pgTable(
  'pay_tax_payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    month: date('month', { mode: 'string' }).notNull(),
    kind: text('kind', { enum: PAY_TAX_KINDS }).notNull(),
    amount: money('amount').notNull(),
    paidOn: date('paid_on', { mode: 'string' }).notNull(),
    accountKind: accountKind().notNull(),
    accountId: uuid('account_id'),
    accountLabel: text('account_label').notNull().default(''),
    note: text('note').notNull().default(''),
    requestKey: uuid('request_key'),
    ...softDeleted(),
    ...authored(),
  },
  (t) => [
    unique('pay_tax_payments_id_org_unique').on(t.id, t.orgId),
    uniqueIndex('pay_tax_payments_request_key')
      .on(t.orgId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    index('pay_tax_payments_month_idx').on(t.orgId, t.month),
    index('pay_tax_payments_date_idx').on(t.orgId, t.paidOn),
    check(
      'pay_tax_payments_check',
      sql`${monthCheck(t.month)} and ${t.kind} in (${codes(PAY_TAX_KINDS)}) and ${t.amount} > 0 and ${t.amount} <= ${AMOUNT_MAX} and char_length(${t.note}) <= ${num(FIRM_NOTE_MAX)}`,
    ),
    check(
      'pay_tax_payments_account_check',
      accountCheck(t.accountKind, t.accountId, t.accountLabel),
    ),
    check('pay_tax_payments_delete_check', deleteCheck(t)),
    orgIsolation('pay_tax_payments_isolation', t.orgId),
    ...payGuards('pay_tax_payments'),
  ],
).enableRLS();

/**
 * «Удержать» лишне выданное (часть 8, Т6): само не вычитается — отдельное действие с причиной. У счётной ошибки —
 * дата ошибочной выплаты и отметка «сотрудник не оспаривает». Предел 20 % от «на руки» месяца проверяет API.
 */
export const payWithholdings = pgTable(
  'pay_withholdings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    ...person(),
    /** Месяц, за который выдали лишнее, и месяц, из зарплаты которого удерживаем. */
    overpaidMonth: date('overpaid_month', { mode: 'string' }).notNull(),
    month: date('month', { mode: 'string' }).notNull(),
    reason: text('reason', { enum: PAY_WITHHOLDING_REASONS }).notNull(),
    paidOn: date('paid_on', { mode: 'string' }),
    undisputed: boolean('undisputed').notNull().default(false),
    amount: money('amount').notNull(),
    requestKey: uuid('request_key'),
    ...softDeleted(),
    ...authored(),
  },
  (t) => [
    unique('pay_withholdings_id_org_unique').on(t.id, t.orgId),
    ...personRules('pay_withholdings', t),
    uniqueIndex('pay_withholdings_request_key')
      .on(t.orgId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    index('pay_withholdings_person_idx').on(t.personId, t.month),
    index('pay_withholdings_org_idx').on(t.orgId, t.month),
    check(
      'pay_withholdings_check',
      sql`${monthCheck(t.month)} and ${monthCheck(t.overpaidMonth)} and ${t.overpaidMonth} <= ${t.month} and ${t.reason} in (${codes(PAY_WITHHOLDING_REASONS)}) and ${t.amount} > 0 and ${t.amount} <= ${AMOUNT_MAX} and (${t.reason} <> 'error' or (${t.paidOn} is not null and ${t.undisputed}))`,
    ),
    check('pay_withholdings_delete_check', deleteCheck(t)),
    orgIsolation('pay_withholdings_isolation', t.orgId),
    ...payGuards('pay_withholdings'),
  ],
).enableRLS();
