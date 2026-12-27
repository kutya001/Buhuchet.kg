import {
  CAL_GENERAL,
  type CalSliceList,
  type IsoDate,
  type SeriesEndKind,
  type SeriesMonthMode,
  type SeriesRule,
  type SeriesState,
  type SeriesStopReason,
  type SeriesUnit,
  type TaskStatus,
  type TaskTerm,
} from '@buhuchet/domain';
import { and, asc, eq, ne, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Tx } from '../client';
import {
  contractors,
  employees,
  reports,
  reportTypes,
  roles,
  taskCategories,
  taskSeries,
  tasks,
} from '../schema';
import { dateLiteral } from '../sql-text';
import { titleWithPlace } from '../reports/place-title';
import { mineSql } from '../staff/substitutions';

/*
 * Календарь событий (доработки 29.11.2026: календарь на «Главной», в «Отчетах для сдачи» и в «Задачах»;
 * прототип v172–v175 modules/calendar.js) и блок «Ждут моих действий» «Главной» (прототип
 * modules/home.js `homeActList`). Всё — в контексте организации (RLS) и в области сотрудника: условие
 * области даёт вызывающий. Какое событие в каком дне — правила `@buhuchet/domain` (calendar/events.ts);
 * отчёты — `calendarReportRows` (report-list.ts), прогноз — `calendarForecast` (reports.ts).
 */

/** Задача для календаря (прототип `calTasks`). */
export interface CalendarTaskRow {
  id: string;
  title: string;
  term: TaskTerm;
  date: IsoDate;
  status: TaskStatus;
  overdue: boolean;
  executorId: string;
  executorName: string;
  authorId: string;
  contractorId: string | null;
  contractorName: string | null;
  category: string;
  categoryName: string;
  seriesId: string | null;
}

const OPEN_TASK = sql`${tasks.status} in ('todo', 'in_progress', 'rework')`;
const executor = alias(employees, 'cal_task_executor');

/**
 * Задачи в области сотрудника (`where` — `taskVisibility`): без отменённых; со сроком в месяцах периода
 * (у «На месяц» срок — последний день месяца, а стоит она во всём месяце) и просроченные.
 */
export async function calendarTaskRows(
  tx: Tx,
  o: { where: SQL | undefined; today: IsoDate; from: IsoDate; to: IsoDate },
): Promise<CalendarTaskRow[]> {
  const first = `${o.from.slice(0, 7)}-01`;
  const rows = await tx
    .select({
      id: tasks.id,
      title: tasks.title,
      term: tasks.term,
      date: tasks.dueDate,
      status: tasks.status,
      overdue: sql<boolean>`(${OPEN_TASK} and ${tasks.dueDate} < ${dateLiteral(o.today)})`,
      executorId: tasks.executorEmployeeId,
      executorName: executor.shortName,
      authorId: tasks.authorEmployeeId,
      contractorId: tasks.contractorId,
      contractorName: contractors.name,
      category: tasks.categoryCode,
      categoryName: taskCategories.name,
      seriesId: tasks.seriesId,
    })
    .from(tasks)
    .innerJoin(executor, eq(executor.id, tasks.executorEmployeeId))
    .innerJoin(taskCategories, eq(taskCategories.code, tasks.categoryCode))
    .leftJoin(contractors, eq(contractors.id, tasks.contractorId))
    .where(
      and(
        ne(tasks.status, 'cancelled'),
        o.where,
        or(
          sql`${tasks.dueDate} between ${dateLiteral(first)} and (date_trunc('month', ${dateLiteral(o.to)}) + interval '1 month - 1 day')::date`,
          sql`(${OPEN_TASK} and ${tasks.dueDate} < ${dateLiteral(o.today)})`,
        ),
      ),
    )
    .orderBy(asc(tasks.dueDate), asc(tasks.createdAt), asc(tasks.id));
  return rows as CalendarTaskRow[];
}

/**
 * Задачи среза вкладки «Задачи» → «Календарь» (прототип `calMount` → `grid('tasks-cal')`: строки тех же
 * событий, что в клетках) — правила `calEvents` и `calOverdue` домена условием на `tasks`: открытые и
 * ждущие подтверждения (а при «Выполненные задачи» — и закрытые) со сроком в периоде, «На месяц» — в его
 * месяцах; у среза с сегодняшним днём — и просроченные раньше периода. `access` — область календаря
 * (`taskAccessOf`).
 */
export function calendarTaskListWhere(o: {
  access: SQL | undefined;
  today: IsoDate;
  slice: CalSliceList;
  me: string | null;
}): SQL {
  const c = o.slice;
  const live = sql`${tasks.status} in ('todo', 'in_progress', 'rework', 'on_confirm')`;
  const overdue = sql`(${OPEN_TASK} and ${tasks.dueDate} < ${dateLiteral(o.today)})`;
  const month = sql`${tasks.term} = 'month'`;
  const inRange = sql`(case when ${month} then date_trunc('month', ${tasks.dueDate}) between date_trunc('month', ${dateLiteral(c.from)}::date) and date_trunc('month', ${dateLiteral(c.to)}::date) else ${tasks.dueDate} between ${dateLiteral(c.from)} and ${dateLiteral(c.to)} end)`;
  const before = sql`(case when ${month} then (date_trunc('month', ${tasks.dueDate}) + interval '1 month - 1 day')::date else ${tasks.dueDate} end) < ${dateLiteral(c.from)}`;
  const parts: SQL[] = [];
  if (c.kinds.has('task')) parts.push(and(live, inRange, c.over ? overdue : undefined)!);
  if (c.kinds.has('tdone') && !c.over) parts.push(and(sql`not ${live}`, inRange)!);
  if (c.kinds.has('task') && c.from <= o.today && o.today <= c.to)
    parts.push(and(overdue, before)!);
  const me = o.me ?? '';
  return and(
    ne(tasks.status, 'cancelled'),
    o.access,
    c.who === 'mine' ? (me ? mineSql(tasks.executorEmployeeId, me) : sql`false`) : undefined,
    c.who === 'byme' ? eq(tasks.authorEmployeeId, me) : undefined,
    c.emp ? eq(tasks.executorEmployeeId, c.emp) : undefined,
    c.cp === CAL_GENERAL
      ? sql`${tasks.contractorId} is null`
      : c.cp
        ? eq(tasks.contractorId, c.cp)
        : undefined,
    c.cat ? eq(tasks.categoryCode, c.cat) : undefined,
    parts.length ? or(...parts) : sql`false`,
  )!;
}

/** Серия повторов для календаря и «Ждут моих действий» (прототип `calSeries`, `homeActList`). */
export interface CalendarSeriesRow {
  id: string;
  title: string;
  rule: SeriesRule;
  start: IsoDate;
  term: TaskTerm;
  state: SeriesState;
  stopReason: SeriesStopReason | null;
  lastDate: IsoDate | null;
  made: number;
  executorId: string;
  executorName: string;
  authorId: string;
  contractorId: string | null;
  contractorName: string | null;
  category: string;
  categoryName: string;
  updatedAt: Date;
}

const sExecutor = alias(employees, 'cal_series_executor');

/**
 * Серии, которые сотрудник видит (прототип `calSeries`): все — владельцу и «Видеть задачи всех»
 * (`employeeId` пусто), иначе — где он постановщик или исполнитель. `state` — только серии в этом
 * состоянии: в календаре — действующие, в «Ждут моих действий» — остановленные.
 */
export async function calendarSeriesRows(
  tx: Tx,
  o: { employeeId: string | null; state: SeriesState },
): Promise<CalendarSeriesRow[]> {
  const rows = await tx
    .select({
      id: taskSeries.id,
      title: taskSeries.title,
      every: taskSeries.every,
      unit: taskSeries.unit,
      weekDays: taskSeries.weekDays,
      monthMode: taskSeries.monthMode,
      endKind: taskSeries.endKind,
      endDate: taskSeries.endDate,
      endCount: taskSeries.endCount,
      start: taskSeries.startDate,
      term: taskSeries.term,
      state: taskSeries.state,
      stopReason: taskSeries.stopReason,
      lastDate: sql<
        string | null
      >`(select max(t.series_date) from ${tasks} t where t.series_id = ${taskSeries.id})`,
      made: taskSeries.made,
      executorId: taskSeries.executorEmployeeId,
      executorName: sExecutor.shortName,
      authorId: taskSeries.authorEmployeeId,
      contractorId: taskSeries.contractorId,
      contractorName: contractors.name,
      category: taskSeries.categoryCode,
      categoryName: taskCategories.name,
      updatedAt: taskSeries.updatedAt,
    })
    .from(taskSeries)
    .innerJoin(sExecutor, eq(sExecutor.id, taskSeries.executorEmployeeId))
    .innerJoin(taskCategories, eq(taskCategories.code, taskSeries.categoryCode))
    .leftJoin(contractors, eq(contractors.id, taskSeries.contractorId))
    .where(
      and(
        eq(taskSeries.state, o.state),
        o.employeeId
          ? or(
              eq(taskSeries.authorEmployeeId, o.employeeId),
              mineSql(taskSeries.executorEmployeeId, o.employeeId),
            )
          : undefined,
      ),
    )
    .orderBy(asc(taskSeries.title), asc(taskSeries.id));
  return rows.map((r) => {
    const kind = (r.endKind ?? 'never') as SeriesEndKind;
    const rule: SeriesRule = {
      every: r.every,
      unit: r.unit as SeriesUnit,
      ...(r.weekDays ? { weekDays: [...r.weekDays].sort((a, b) => a - b) } : {}),
      ...(r.monthMode ? { monthMode: r.monthMode as SeriesMonthMode } : {}),
      end:
        kind === 'date'
          ? { kind, date: r.endDate }
          : kind === 'count'
            ? { kind, count: r.endCount }
            : { kind: 'never' },
    };
    return {
      id: r.id,
      title: r.title,
      rule,
      start: r.start as IsoDate,
      term: r.term as TaskTerm,
      state: r.state as SeriesState,
      stopReason: (r.stopReason as SeriesStopReason | null) ?? null,
      lastDate: (r.lastDate as IsoDate | null) ?? null,
      made: r.made,
      executorId: r.executorId,
      executorName: r.executorName,
      authorId: r.authorId,
      contractorId: r.contractorId,
      contractorName: r.contractorName,
      category: r.category,
      categoryName: r.categoryName,
      updatedAt: r.updatedAt,
    };
  });
}

/** Сотрудник в «Фильтрах» календаря и в строках среза. */
export interface CalendarEmployee {
  id: string;
  shortName: string;
  active: boolean;
  owner: boolean;
}

/** Все сотрудники организации (имена в строках — и у заблокированных). */
export async function calendarEmployees(tx: Tx): Promise<CalendarEmployee[]> {
  return tx
    .select({
      id: employees.id,
      shortName: employees.shortName,
      active: employees.active,
      owner: roles.isOwner,
    })
    .from(employees)
    .innerJoin(roles, eq(roles.id, employees.roleId))
    .orderBy(sql`${employees.shortName} collate app.ru_natural`, employees.id);
}

/** Контрагенты «Фильтров» календаря: не архивные, в области (`where` — условие над `contractors`). */
export async function calendarContractors(
  tx: Tx,
  where: SQL | undefined,
): Promise<{ id: string; name: string }[]> {
  return tx
    .select({ id: contractors.id, name: contractors.name })
    .from(contractors)
    .where(and(ne(contractors.serviceStatus, 'archived'), where))
    .orderBy(sql`${contractors.name} collate app.ru_natural`, contractors.id);
}

/** Строка «Ждут моих действий» (прототип `homeActList`). */
export type HomeWaitingRow =
  | {
      kind: 'report_fix' | 'report_confirm';
      id: string;
      typeShort: string;
      contractorName: string;
      responsibleName: string | null;
      due: IsoDate;
      at: Date | null;
    }
  | {
      kind: 'task_rework' | 'task_confirm';
      id: string;
      title: string;
      reason: string;
      executorName: string;
      due: IsoDate;
      at: Date | null;
    };

const respName = alias(employees, 'wait_responsible');
const taskExec = alias(employees, 'wait_executor');

/**
 * Отчёты «Ждут моих действий»: возвращённые мне на исправление (я ответственный, в области отчётов) и,
 * при включённом подтверждении и праве, сданные и ждущие подтверждения — не свои сданные (кроме
 * владельца), у неархивных контрагентов (прототип `homeActList`, `repWaitList`, `repConfWhy`).
 */
export async function homeWaitingReports(
  tx: Tx,
  o: {
    scope: SQL | undefined;
    employeeId: string;
    confirm: { userId: string; owner: boolean } | null;
  },
): Promise<HomeWaitingRow[]> {
  const fix = and(
    eq(reports.status, 'needs_fix'),
    mineSql(reports.responsibleEmployeeId, o.employeeId),
  );
  const wait = o.confirm
    ? and(
        sql`${reports.status} = 'submitted' and ${reports.act} <> 'pay' and ${reports.confirmedAt} is null`,
        ne(contractors.serviceStatus, 'archived'),
        o.confirm.owner
          ? undefined
          : sql`${reports.submittedBy} is distinct from ${o.confirm.userId}::uuid`,
      )
    : undefined;
  const rows = await tx
    .select({
      id: reports.id,
      fix: sql<boolean>`${fix ?? sql`false`}`,
      typeShort: titleWithPlace(reportTypes.shortName),
      contractorName: contractors.name,
      responsibleName: respName.shortName,
      due: reports.dueDate,
      at: reports.submittedAt,
    })
    .from(reports)
    .innerJoin(contractors, eq(contractors.id, reports.contractorId))
    .innerJoin(reportTypes, eq(reportTypes.code, reports.reportTypeCode))
    .leftJoin(respName, eq(respName.id, reports.responsibleEmployeeId))
    .where(and(eq(reports.superseded, false), o.scope, wait ? or(fix, wait) : fix))
    .orderBy(asc(reports.dueDate), asc(contractors.name), asc(reports.id));
  const out = (fixFirst: boolean) =>
    rows
      .filter((r) => r.fix === fixFirst)
      .map((r): HomeWaitingRow => ({
        kind: fixFirst ? 'report_fix' : 'report_confirm',
        id: r.id,
        typeShort: r.typeShort,
        contractorName: r.contractorName,
        responsibleName: r.responsibleName,
        due: r.due as IsoDate,
        at: r.at,
      }));
  return [...out(true), ...out(false)];
}

/**
 * Задачи «Ждут моих действий»: мои на доработке и ждущие моего подтверждения — я постановщик или с
 * правом «Подтверждать задачи», но не исполнитель (прототип `homeActList`, `taskConfWhy`). `where` —
 * область задач (`taskVisibility`).
 */
export async function homeWaitingTasks(
  tx: Tx,
  o: { where: SQL | undefined; employeeId: string; canConfirm: boolean },
): Promise<{ rework: HomeWaitingRow[]; confirm: HomeWaitingRow[] }> {
  const rework = and(eq(tasks.status, 'rework'), mineSql(tasks.executorEmployeeId, o.employeeId));
  const confirm = and(
    eq(tasks.status, 'on_confirm'),
    sql`not ${mineSql(tasks.executorEmployeeId, o.employeeId)}`,
    o.canConfirm ? undefined : eq(tasks.authorEmployeeId, o.employeeId),
  );
  const rows = await tx
    .select({
      id: tasks.id,
      status: tasks.status,
      title: tasks.title,
      reason: tasks.reworkReason,
      executorName: taskExec.shortName,
      due: tasks.dueDate,
      at: tasks.doneAt,
    })
    .from(tasks)
    .innerJoin(taskExec, eq(taskExec.id, tasks.executorEmployeeId))
    // Условие области задач (`taskAccessOf`) смотрит на ответственного контрагента.
    .leftJoin(contractors, eq(contractors.id, tasks.contractorId))
    .where(and(o.where, or(rework, confirm)))
    .orderBy(asc(tasks.dueDate), asc(tasks.createdAt), asc(tasks.id));
  const of = (status: TaskStatus, kind: 'task_rework' | 'task_confirm') =>
    rows
      .filter((r) => r.status === status)
      .map((r): HomeWaitingRow => ({
        kind,
        id: r.id,
        title: r.title,
        reason: r.reason,
        executorName: r.executorName,
        due: r.due as IsoDate,
        at: r.at,
      }));
  return { rework: of('rework', 'task_rework'), confirm: of('on_confirm', 'task_confirm') };
}
