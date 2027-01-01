import {
  monthFilled,
  monthIndicators,
  OPEN_REPORT_STATUSES,
  type IsoDate,
  type KpiContractor,
  type MonthTotals,
  type YearMonth,
} from '@buhuchet/domain';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../client';
import type { ListTexts } from '../../list';
import { kpiContractorOf, kpiContractorRecords, loadKpiData } from '../../kpi/kpi';
import { monthBooks, type MonthBooks } from './sources';

/*
 * Цифры месяца для документа закрытия (прототип v229 `mcStat`). Отчёт относится к месяцу срока сдачи, задача — к
 * месяцу срока, деньги — к дате операции, показатель — к своему месяцу. Все цифры — по всей организации: итог один
 * для всех, а строки за ним каждый видит по своим правам (`month-rows.ts`).
 */

/** Работа месяца: отчёты, задачи, контрагенты, деньги клиентов. */
export interface MonthWork {
  reportsDone: number;
  reportsOpen: number;
  /** Сданы, но ждут подтверждения: входят и в «сдано». */
  reportsWaiting: number;
  reportsNotRequired: number;
  tasksDone: number;
  /** Незаконченные со сроком до конца месяца — и прошлых месяцев. */
  tasksLeft: number;
  tasksPending: number;
  /** Незаконченные со сроком в самом месяце. */
  tasksLeftOwn: number;
  contractors: number;
  contractorsNew: number;
  clientIn: number;
  clientPaid: number;
}

const OPEN = sql.join(
  [...OPEN_REPORT_STATUSES].map((s) => sql`${s}`),
  sql`, `,
);
const LEFT = sql`('todo', 'in_progress', 'rework', 'on_confirm')`;

/** Какие функции учётной политики включены: выключенное в условия и итоги не входит. */
export interface MonthFeatures {
  tasks: boolean;
  indicators: boolean;
  /** «Сдача отчётов требует подтверждения». */
  reportConfirm: boolean;
}

export async function monthWork(
  tx: Tx,
  months: readonly YearMonth[],
  features: MonthFeatures,
): Promise<Map<YearMonth, MonthWork>> {
  if (!months.length) return new Map();
  const list = sql.join(
    months.map((m) => sql`(${`${m}-01`}::date)`),
    sql`, `,
  );
  const rows = await tx.execute<Record<keyof MonthWork, string | number> & { month: string }>(sql`
    with m as (select x.d, (x.d + interval '1 month')::date as next from (values ${list}) as x(d))
    select to_char(m.d, 'YYYY-MM') as month, r.*, t.*, c.*, o.*
    from m
    cross join lateral (
      select count(*) filter (where r.status = 'submitted') as "reportsDone",
        count(*) filter (where r.status in (${OPEN})) as "reportsOpen",
        count(*) filter (where ${features.reportConfirm} and r.status = 'submitted' and r.confirmed_at is null) as "reportsWaiting",
        count(*) filter (where r.status = 'not_required') as "reportsNotRequired"
      from reports r join contractors c on c.id = r.contractor_id
      where r.org_id = app.current_org_id() and r.due_date >= m.d and r.due_date < m.next
        and not r.superseded and r.act <> 'pay'
        and not (c.service_status = 'archived' and r.status in (${OPEN}))
    ) r
    cross join lateral (
      select count(*) filter (where t.status in ('done', 'confirmed') and t.due_date >= m.d) as "tasksDone",
        count(*) filter (where t.status in ${LEFT}) as "tasksLeft",
        count(*) filter (where t.status = 'on_confirm') as "tasksPending",
        count(*) filter (where t.status in ${LEFT} and t.due_date >= m.d) as "tasksLeftOwn"
      from tasks t
      where ${features.tasks} and t.org_id = app.current_org_id() and t.due_date < m.next
        and (t.due_date >= m.d or t.status in ${LEFT})
    ) t
    cross join lateral (
      select count(*) filter (where x.now) as contractors,
        count(*) filter (where x.now and not x.was) as "contractorsNew"
      from (
        select bool_or(p.from_month <= m.d and (p.to_month is null or p.to_month >= m.d)) as now,
          bool_or(p.from_month < m.d and (p.to_month is null or p.to_month >= (m.d - interval '1 month')::date)) as was
        from contractor_service_periods p
        where p.org_id = app.current_org_id()
        group by p.contractor_id
      ) x
    ) c
    cross join lateral (
      select coalesce(sum(o.amount) filter (where o.kind = 'in'), 0) as "clientIn",
        coalesce(sum(o.amount) filter (where o.kind = 'pay'), 0) as "clientPaid"
      from money_operations o
      where o.org_id = app.current_org_id() and o.op_date >= m.d and o.op_date < m.next
        and o.cancelled_at is null and o.kind in ('in', 'pay')
    ) o`);
  return new Map(
    rows.map(({ month, ...r }) => [
      month,
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v)])) as unknown as MonthWork,
    ]),
  );
}

/** Показатели месяца: у кого они нужны и у кого внесены все (прототип `kReq`, `kFilled`). */
export interface MonthKpi {
  need: string[];
  filled: Set<string>;
}
export async function monthKpi(
  tx: Tx,
  months: readonly YearMonth[],
  on: boolean,
): Promise<Map<YearMonth, MonthKpi>> {
  const out = new Map<YearMonth, MonthKpi>(
    months.map((m) => [m, { need: [], filled: new Set<string>() }]),
  );
  if (!on || !months.length) return out;
  const sorted = [...months].sort();
  const list: KpiContractor[] = (
    await kpiContractorRecords(tx, { scope: undefined, archived: true })
  ).map(kpiContractorOf);
  const data = await loadKpiData(tx, { from: sorted[0]!, to: sorted.at(-1)! });
  for (const [m, x] of out)
    for (const c of list) {
      if (c.oneOff || !monthIndicators(data.book, c, m).length) continue;
      x.need.push(c.id);
      if (monthFilled(data.book, c, m)) x.filled.add(c.id);
    }
  return out;
}

/** Все цифры месяца. */
export interface MonthStats extends MonthBooks {
  month: YearMonth;
  work: MonthWork;
  kpi: MonthKpi;
  totals: MonthTotals;
}

/** Цифры нескольких месяцев: работа и показатели — одним запросом на всех, журнал денег — один раз. */
export async function monthStats(
  tx: Tx,
  months: readonly YearMonth[],
  o: { today: IsoDate; features: MonthFeatures; t: ListTexts },
): Promise<Map<YearMonth, MonthStats>> {
  const list = [...new Set(months)].sort();
  const work = await monthWork(tx, list, o.features);
  const kpi = await monthKpi(tx, list, o.features.indicators);
  const all = await monthBooks(tx, list, o);
  const out = new Map<YearMonth, MonthStats>();
  for (const month of list) {
    const books = all.get(month)!;
    const w = work.get(month)!;
    const k = kpi.get(month)!;
    out.set(month, {
      ...books,
      month,
      work: w,
      kpi: k,
      totals: {
        inc: books.profit.inc,
        exp: books.profit.exp,
        net: books.profit.net,
        in: books.money.in,
        out: books.money.out,
        b0: books.money.b0,
        b1: books.money.b1,
        clIn: w.clientIn,
        clPay: w.clientPaid,
        rep: w.reportsDone,
        repL: w.reportsOpen,
        task: w.tasksDone,
        kpi: k.filled.size,
        cp: w.contractors,
      },
    });
  }
  return out;
}
