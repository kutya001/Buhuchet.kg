import {
  FIRM_REASON_MAX,
  MONTH_CLOSING_EVENT_KINDS,
  MONTH_CLOSING_STATUSES,
  MONTH_SECTIONS,
  type MonthAccess,
  type MonthTotals,
} from '@buhuchet/domain';
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { contractors } from './contractors';
import { authored, codes, monthCheck, num, orgColumn } from './mgmt-columns';
import { appRole, orgIsolation } from './rls';
import { employees } from './staff';
import { users } from './users';

/**
 * «Закрытие месяца» — один документ на месяц (правила v229, часть 6; прототип modules/mgmt-close.js). Закрытый
 * месяц запрещает запись во всех разделах `MONTH_SECTIONS`, кроме открытых в `access`. Прежняя
 * `closed_months` («Финансы») остаётся у фирм без «Учёта» и у фирм с ним тоже запрещает деньги.
 */
export const monthClosings = pgTable(
  'month_closings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    month: date('month', { mode: 'string' }).notNull(),
    status: text('status', { enum: MONTH_CLOSING_STATUSES }).notNull().default('draft'),
    closedBy: uuid('closed_by').references(() => users.id),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    /** Открытые разделы закрытого месяца: раздел → кто, когда, причина. */
    access: jsonb('access').$type<MonthAccess>().notNull().default({}),
    /** Итоги на момент закрытия (`MonthTotals`); пусто — ещё не закрывали. */
    totals: jsonb('totals').$type<MonthTotals>(),
    /** Задачи, перенесённые на следующий месяц при закрытии. */
    movedTaskIds: uuid('moved_task_ids').array().notNull().default([]),
    ...authored(),
  },
  (t) => [
    unique('month_closings_id_org_unique').on(t.id, t.orgId),
    unique('month_closings_org_month_unique').on(t.orgId, t.month),
    check('month_closings_month_check', monthCheck(t.month)),
    check(
      'month_closings_status_check',
      sql`${t.status} in (${codes(MONTH_CLOSING_STATUSES)}) and (${t.status} <> 'closed' or (${t.closedAt} is not null and ${t.totals} is not null))`,
    ),
    check(
      'month_closings_json_check',
      sql`jsonb_typeof(${t.access}) = 'object' and (${t.totals} is null or jsonb_typeof(${t.totals}) = 'object')`,
    ),
    orgIsolation('month_closings_isolation', t.orgId),
  ],
).enableRLS();

/** История закрытия: только добавление. */
export const monthClosingEvents = pgTable(
  'month_closing_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    closingId: uuid('closing_id').notNull(),
    kind: text('kind', { enum: MONTH_CLOSING_EVENT_KINDS }).notNull(),
    section: text('section', { enum: MONTH_SECTIONS }),
    reason: text('reason').notNull().default(''),
    /** Прежние итоги: при открытии и при «Принять новые итоги». */
    totals: jsonb('totals').$type<MonthTotals>(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'month_closing_events_closing_fk',
      columns: [t.closingId, t.orgId],
      foreignColumns: [monthClosings.id, monthClosings.orgId],
    }).onDelete('restrict'),
    index('month_closing_events_closing_idx').on(t.closingId, t.createdAt),
    check(
      'month_closing_events_kind_check',
      sql`${t.kind} in (${codes(MONTH_CLOSING_EVENT_KINDS)}) and (${t.section} is not null) = (${t.kind} in ('section_open', 'section_shut')) and (${t.section} is null or ${t.section} in (${codes(MONTH_SECTIONS)}))`,
    ),
    check(
      'month_closing_events_reason_check',
      sql`char_length(${t.reason}) <= ${num(FIRM_REASON_MAX)} and (${t.kind} not in ('reopened', 'section_open') or char_length(btrim(${t.reason})) > 0)`,
    ),
    orgIsolation('month_closing_events_isolation', t.orgId),
    pgPolicy('month_closing_events_no_update', {
      as: 'restrictive',
      for: 'update',
      to: appRole,
      using: sql`false`,
    }),
    pgPolicy('month_closing_events_no_delete', {
      as: 'restrictive',
      for: 'delete',
      to: appRole,
      using: sql`false`,
    }),
  ],
).enableRLS();

/**
 * Ответственный за контрагента по датам: начисление «за своих контрагентов» смотрит, чей он был в тот день.
 * Пишет только триггер `contractors_responsible_log` (миграция 0223): смен за день несколько — остаётся
 * последняя. Читать — `responsibleAt`.
 */
export const contractorResponsibleLog = pgTable(
  'contractor_responsible_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgColumn(),
    contractorId: uuid('contractor_id').notNull(),
    /** С какого дня (по Бишкеку). */
    fromDate: date('from_date', { mode: 'string' }).notNull(),
    employeeId: uuid('employee_id'),
    previousEmployeeId: uuid('previous_employee_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('contractor_responsible_log_day_unique').on(t.contractorId, t.fromDate),
    foreignKey({
      name: 'contractor_responsible_log_contractor_fk',
      columns: [t.contractorId, t.orgId],
      foreignColumns: [contractors.id, contractors.orgId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'contractor_responsible_log_employee_fk',
      columns: [t.employeeId, t.orgId],
      foreignColumns: [employees.id, employees.orgId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'contractor_responsible_log_previous_fk',
      columns: [t.previousEmployeeId, t.orgId],
      foreignColumns: [employees.id, employees.orgId],
    }).onDelete('restrict'),
    index('contractor_responsible_log_org_idx').on(t.orgId, t.employeeId),
    index('contractor_responsible_log_previous_idx').on(t.previousEmployeeId),
    orgIsolation('contractor_responsible_log_isolation', t.orgId),
  ],
).enableRLS();
