import {
  lastDayOf,
  type FillStatus,
  type IsoDate,
  type ReportStatus,
  type TaskStatus,
  type YearMonth,
} from '@buhuchet/domain';
import { and, asc, eq, gte, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../../client';
import { kpiContractorRecords } from '../../kpi/kpi';
import type { ListTexts } from '../../list';
import { reportPeriodText, reportTitleText } from '../../reports/report-list';
import { contractors, employees, indicatorMonths, reports, reportTypes, tasks } from '../../schema';
import { firmOpOut, type FirmOpRow } from '../money/views';
import type { LedgerRow } from '../money/ledger';
import { responsibleAt } from '../responsible';
import type { MonthFeatures, MonthKpi, MonthStats } from './month-stats';

/*
 * Строки за цифрами документа закрытия (прототип v229 `mcSec`). Итог считается по всей организации, а строки каждый
 * видит по своим правам: условие области передаёт API, сколько строк не видно — разница с итогом.
 */

/** Первые строки; остальные — по «Показать все». */
export const CLOSING_ROWS = 40;
export const CLOSING_ROWS_MAX = 3000;

export interface ClosingRows<R> {
  rows: R[];
  /** Сколько видно по правам (строк в ответе может быть меньше). */
  visible: number;
  /** Сколько есть в организации, но по правам не видно. */
  hidden: number;
}
const cut = <R>(rows: R[], total: number, all: boolean): ClosingRows<R> => ({
  rows: rows.slice(0, all ? CLOSING_ROWS_MAX : CLOSING_ROWS),
  visible: rows.length,
  hidden: Math.max(0, total - rows.length),
});

export interface ClosingReportRow {
  id: string;
  contractorId: string;
  contractor: string;
  title: string;
  period: string;
  dueDate: IsoDate;
  status: ReportStatus;
  waiting: boolean;
  responsible: string | null;
}

/** Отчёты со сроком в месяце: осталось (не сданы и ждут подтверждения) и готово. `scope: null` — права нет. */
export async function closingReports(
  tx: Tx,
  month: YearMonth,
  o: { scope: SQL | undefined | null; features: MonthFeatures; all: boolean; t: ListTexts },
  stats: MonthStats,
): Promise<{ left: ClosingRows<ClosingReportRow>; done: ClosingRows<ClosingReportRow> }> {
  const waiting = sql<boolean>`(${o.features.reportConfirm} and ${reports.status} = 'submitted' and ${reports.confirmedAt} is null)`;
  const rows =
    o.scope === null
      ? []
      : await tx
          .select({
            id: reports.id,
            contractorId: reports.contractorId,
            contractor: contractors.name,
            title: reportTitleText,
            period: reportPeriodText(o.t),
            dueDate: reports.dueDate,
            status: reports.status,
            waiting,
            responsible: employees.shortName,
          })
          .from(reports)
          .innerJoin(contractors, eq(contractors.id, reports.contractorId))
          .innerJoin(reportTypes, eq(reportTypes.code, reports.reportTypeCode))
          .leftJoin(employees, eq(employees.id, reports.responsibleEmployeeId))
          .where(
            and(
              o.scope,
              gte(reports.dueDate, `${month}-01`),
              lte(reports.dueDate, lastDayOf(month)),
              eq(reports.superseded, false),
              sql`${reports.act} <> 'pay'`,
              sql`not (${contractors.serviceStatus} = 'archived' and ${reports.status} not in ('submitted', 'not_required'))`,
            ),
          )
          .orderBy(asc(reports.dueDate), asc(contractors.name), asc(reports.id));
  const isLeft = (r: ClosingReportRow) =>
    r.waiting || (r.status !== 'submitted' && r.status !== 'not_required');
  const w = stats.work;
  return {
    left: cut(rows.filter(isLeft), w.reportsOpen + w.reportsWaiting, o.all),
    done: cut(
      rows.filter((r) => !isLeft(r)),
      w.reportsDone - w.reportsWaiting + w.reportsNotRequired,
      o.all,
    ),
  };
}

export interface ClosingTaskRow {
  id: string;
  title: string;
  contractor: string | null;
  executor: string;
  dueDate: IsoDate;
  status: TaskStatus;
}

/** Задачи: незаконченные со сроком до конца месяца, сделанные в месяце, отменённые и не выполненные. */
export async function closingTasks(
  tx: Tx,
  month: YearMonth,
  o: { scope: SQL | undefined | null; all: boolean },
  stats: MonthStats,
): Promise<Record<'left' | 'done' | 'off', ClosingRows<ClosingTaskRow>>> {
  const left = inArray(tasks.status, ['todo', 'in_progress', 'rework', 'on_confirm']);
  const inPeriod = and(
    lte(tasks.dueDate, lastDayOf(month)),
    or(gte(tasks.dueDate, `${month}-01`), left),
  );
  const rows =
    o.scope === null
      ? []
      : await tx
          .select({
            id: tasks.id,
            title: tasks.title,
            contractor: contractors.name,
            executor: employees.shortName,
            dueDate: tasks.dueDate,
            status: tasks.status,
          })
          .from(tasks)
          .innerJoin(employees, eq(employees.id, tasks.executorEmployeeId))
          .leftJoin(contractors, eq(contractors.id, tasks.contractorId))
          .where(and(inPeriod, o.scope))
          .orderBy(asc(tasks.dueDate), asc(tasks.id));
  const of = (...s: TaskStatus[]) => rows.filter((r) => s.includes(r.status));
  const [off] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(tasks)
    .where(and(inPeriod, inArray(tasks.status, ['cancelled', 'failed'])));
  return {
    left: cut(of('todo', 'in_progress', 'rework', 'on_confirm'), stats.work.tasksLeft, o.all),
    done: cut(of('done', 'confirmed'), stats.work.tasksDone, o.all),
    off: cut(of('cancelled', 'failed'), off!.n, o.all),
  };
}

export interface ClosingKpiRow {
  contractorId: string;
  name: string;
  status: FillStatus;
  responsible: string | null;
}

/** Показатели месяца: сначала незаполненные, дальше по названию. */
export async function closingKpi(
  tx: Tx,
  month: YearMonth,
  kpi: MonthKpi,
  o: { scope: SQL | undefined | null; all: boolean },
): Promise<ClosingRows<ClosingKpiRow>> {
  const list =
    o.scope === null || !kpi.need.length
      ? []
      : await kpiContractorRecords(tx, { scope: o.scope, archived: true, ids: kpi.need });
  const marks = list.length
    ? await tx
        .select({ id: indicatorMonths.contractorId, status: indicatorMonths.status })
        .from(indicatorMonths)
        .where(eq(indicatorMonths.month, `${month}-01`))
    : [];
  const status = new Map(marks.map((m) => [m.id, m.status]));
  const rows = list.map((c): ClosingKpiRow => ({
    contractorId: c.id,
    name: c.name,
    status: status.get(c.id) ?? (kpi.filled.has(c.id) ? 'filled' : 'empty'),
    responsible: c.responsibleName,
  }));
  const empty = (r: ClosingKpiRow) => (r.status === 'empty' ? 0 : 1);
  return cut(
    rows.sort((a, b) => empty(a) - empty(b)),
    kpi.need.length,
    o.all,
  );
}

export interface ClosingContractorRow {
  id: string;
  name: string;
  isNew: boolean;
  responsible: string | null;
  reportsDone: number;
  reportsTotal: number;
  accrued: number;
  paid: number;
}

/** Контрагенты на обслуживании в месяце: отчёты, сколько начислили и сколько они заплатили фирме. */
export async function closingContractors(
  tx: Tx,
  month: YearMonth,
  o: { scope: SQL | undefined | null; all: boolean },
  stats: MonthStats,
): Promise<ClosingRows<ClosingContractorRow> & { gone: string[] }> {
  const served = (m: SQL) =>
    sql<boolean>`exists (select 1 from contractor_service_periods p where p.contractor_id = ${contractors.id} and p.from_month <= ${m} and (p.to_month is null or p.to_month >= ${m}))`;
  const first = sql`${`${month}-01`}::date`;
  const before = sql`(${first} - interval '1 month')::date`;
  const rows =
    o.scope === null
      ? []
      : await tx
          .select({
            id: contractors.id,
            name: contractors.name,
            now: served(first),
            was: served(before),
          })
          .from(contractors)
          .where(and(o.scope, or(served(first), served(before))))
          .orderBy(sql`${contractors.name} collate app.ru_natural`, asc(contractors.id));
  const now = rows.filter((r) => r.now);
  const shown = now.slice(0, o.all ? CLOSING_ROWS_MAX : CLOSING_ROWS);
  const ids = shown.map((r) => r.id);
  const counts = ids.length
    ? await tx
        .select({
          id: reports.contractorId,
          done: sql<number>`count(*) filter (where ${reports.status} = 'submitted')::int`,
          total: sql<number>`count(*) filter (where ${reports.status} <> 'not_required')::int`,
        })
        .from(reports)
        .where(
          and(
            inArray(reports.contractorId, ids),
            gte(reports.dueDate, `${month}-01`),
            lte(reports.dueDate, lastDayOf(month)),
            eq(reports.superseded, false),
            sql`${reports.act} <> 'pay'`,
          ),
        )
        .groupBy(reports.contractorId)
    : [];
  const reportsOf = new Map(counts.map((r) => [r.id, r]));
  const boss = await responsibleAt(tx, ids, lastDayOf(month));
  const bossIds = [...new Set([...boss.values()].filter((x): x is string => !!x))];
  const names = new Map(
    bossIds.length
      ? (
          await tx
            .select({ id: employees.id, name: employees.shortName })
            .from(employees)
            .where(inArray(employees.id, bossIds))
        ).map((e) => [e.id, e.name])
      : [],
  );
  const sumOf = (list: readonly { id: string | null; sum: number }[]) => {
    const m = new Map<string, number>();
    for (const x of list) if (x.id) m.set(x.id, (m.get(x.id) ?? 0) + x.sum);
    return m;
  };
  const accrued = sumOf(stats.profit.income.map((x) => ({ id: x.contractorId, sum: x.sum })));
  const paid = sumOf(stats.ledger.map((x) => ({ id: x.ref.contractorId, sum: x.sum })));
  return {
    rows: shown.map((r) => ({
      id: r.id,
      name: r.name,
      isNew: !r.was,
      responsible: names.get(boss.get(r.id) ?? '') ?? null,
      reportsDone: reportsOf.get(r.id)?.done ?? 0,
      reportsTotal: reportsOf.get(r.id)?.total ?? 0,
      accrued: accrued.get(r.id) ?? 0,
      paid: paid.get(r.id) ?? 0,
    })),
    visible: now.length,
    hidden: Math.max(0, stats.work.contractors - now.length),
    gone: rows.filter((r) => !r.now).map((r) => r.name),
  };
}

/** «Операции» месяца: последние сверху, зарплата — без имён. */
export function closingOps(ledger: readonly LedgerRow[], all: boolean): ClosingRows<FirmOpRow> {
  const rows = ledger
    .map(firmOpOut)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return cut(rows, rows.length, all);
}
