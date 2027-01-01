import {
  addMonths,
  CASH_GAP_REASONS,
  cashGroupIn,
  contractorProfit,
  firmCash,
  firmCashGap,
  firmDebts,
  firmForecast,
  firmMonths,
  firmProfit,
  firmState,
  INCOME_GROUPS,
  lastDayOf,
  ledgerGroupName,
  monthOf,
  RecordChangedError,
  responsibleDay,
  sumOf,
  type EntryRef,
  type FirmBook,
  type FirmProfit,
  type IncomeGroup,
  type IsoDate,
  type ListQuery,
  type ProfitEntry,
  type Translate,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import { and, count, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Tx } from '../../client';
import { writeHistory } from '../../history';
import {
  contractorResponsibleLog,
  contractors,
  employees,
  firmCategories,
  firmPlan as firmPlanRows,
  reports,
  tasks,
} from '../../schema';
import { CONTRACTOR_EXTRA_KEYS, contractorExtras, type ExtraCells } from '../extra-columns';
import { ensureFirmBooks } from '../money/books';
import { lockFirmBooks } from '../money/common';
import { visibleClients } from '../money/views';
import { computedList, extraOf, type ComputedColumn } from '../money/computed-list';
import { assertMonthOpen, readClosedMonths } from '../closing';
import { sectionClosed } from '@buhuchet/domain';
import { loadFirmMoney, type FirmMoneyView } from './accounts';
import { loadFirmBook, type FirmBookData, type FirmBookOptions } from './book';
import { ledgerEntry, type EntryView, type MgmtTargetView } from './calendar';
import { extraColumns } from './columns';
import { MgmtPlanRefusedError } from './refused';

/*
 * «Отчёты» (доработки 01.01.2027, П12, М1–М7; прототип v229 modules/mgmt-rep.js): прибыль, движение денег, что
 * есть и что должны, по контрагентам, план расходов. Год и месяц — отдельно; месяца нет — весь год.
 */

export type ReportOptions = Omit<FirmBookOptions, 'until'>;
export interface PeriodOptions extends ReportOptions {
  year: string;
  /** «01»–«12»; нет — весь год. */
  month?: string;
}

/** Месяцы года, которые уже есть в учёте. */
const monthsOfYear = (book: Pick<FirmBook, 'since' | 'today'>, year: string): YearMonth[] =>
  firmMonths(book).filter((m) => m.startsWith(year));
const monthsOfPeriod = (book: Pick<FirmBook, 'since' | 'today'>, o: PeriodOptions) =>
  monthsOfYear(book, o.year).filter((m) => !o.month || m.slice(5) === o.month);

/** Список месяцев для «Год» и «Месяц». */
export async function firmReportInfo(tx: Tx, o: { today: IsoDate }) {
  const { startsOn } = await ensureFirmBooks(tx, o.today);
  return { today: o.today, months: firmMonths({ since: startsOn, today: o.today }) };
}

const incomeName = (t: Translate, g: IncomeGroup) =>
  t(g === 'proj' ? 'mar.g.proj_paid' : g === 'inc' ? 'mar.mv.inc' : `mar.g.${g}`);

/* ───────────── «Прибыль» ───────────── */

export async function firmProfitReport(tx: Tx, o: ReportOptions & { year: string }) {
  const book = await loadFirmBook(tx, o);
  const months = monthsOfYear(book, o.year);
  const list = months.map((m) => firmProfit(book, m, o.t));
  const gaps = list.map((p) => firmCashGap(book, p));
  const groups = INCOME_GROUPS.filter((g) => list.some((p) => p.income.some((x) => x.group === g)));
  const categories = book.categories
    .map((c) => c.id)
    .filter((id) => list.some((p) => p.expenses.has(id)));
  return {
    months,
    income: groups.map((g) => ({
      key: g,
      name: incomeName(o.t, g),
      values: list.map((p) =>
        sumOf(
          p.income.filter((x) => x.group === g),
          (x) => x.sum,
        ),
      ),
    })),
    expenses: categories.map((id) => ({
      key: id,
      name: ledgerGroupName(book, `exp:${id}`, o.t),
      values: list.map((p) => sumOf(p.expenses.get(id) ?? [], (x) => x.sum)),
    })),
    inc: list.map((p) => p.inc),
    exp: list.map((p) => p.exp),
    net: list.map((p) => p.net),
    noPay: noPayMonths(book, list),
    gap: CASH_GAP_REASONS.map((reason) => ({
      reason,
      values: gaps.map((g) => g.reasons.find((x) => x.reason === reason)?.sum ?? 0),
    })).filter((g) => g.values.some(Boolean)),
    cash: gaps.map((g) => g.cash),
  };
}

/** Месяцы, где есть кому платить, а зарплата не утверждена (прототип `maNoPayNote`). */
const noPayMonths = (book: FirmBook, list: readonly FirmProfit[]) =>
  list
    .filter((p) => p.noPay && (book.pay.find((x) => x.month === p.month)?.people ?? 0) > 0)
    .map((p) => p.month);

/* ───────────── «Движение денег» ───────────── */

export async function firmCashReport(tx: Tx, o: ReportOptions & { year: string }) {
  const book = await loadFirmBook(tx, o);
  const money = await loadFirmMoney(tx, book, o.t);
  const months = monthsOfYear(book, o.year);
  const list = firmCash(book, months, money.keys, money.opening);
  const keys = [...new Set(list.flatMap((m) => [...m.groups.keys()]))];
  const inn = new Set(keys.filter((g) => cashGroupIn(book, g, money.keys)));
  const line = (key: string, sign: 1 | -1) => ({
    key,
    name: ledgerGroupName(book, key, o.t),
    values: list.map((m) => sign * (m.groups.get(key) ?? 0) + 0),
  });
  return {
    months,
    start: list.map((m) => m.start),
    end: list.map((m) => m.end),
    income: keys.filter((g) => inn.has(g)).map((g) => line(g, 1)),
    expenses: keys.filter((g) => !inn.has(g)).map((g) => line(g, -1)),
    noAccount: months.map((m) => {
      const own = book.ledger.filter((x) => x.account === null && monthOf(x.date) === m);
      return { count: own.length, sum: sumOf(own, (x) => x.sum) };
    }),
  };
}

/* ───────────── Записи строки отчёта ───────────── */

const entryTarget = (r: EntryRef | null): MgmtTargetView | null =>
  r?.kind === 'contractor' ? { kind: 'contractor', id: r.id, tab: 'fee' } : r;
const profitEntry = (x: ProfitEntry, id: string): EntryView => ({
  id,
  title: x.title,
  hint: '',
  date: x.date,
  sum: x.sum,
  target: entryTarget(x.ref),
});

export async function firmReportEntries(
  tx: Tx,
  o: PeriodOptions & { report: 'profit' | 'cash'; side: 'in' | 'out'; key: string },
): Promise<EntryView[]> {
  const book = await loadFirmBook(tx, o);
  const months = monthsOfPeriod(book, o);
  if (o.report === 'cash') {
    const money: FirmMoneyView = await loadFirmMoney(tx, book, o.t);
    return book.ledger
      .filter(
        (x) =>
          x.group === o.key &&
          x.account !== null &&
          money.keys.has(x.account) &&
          months.includes(monthOf(x.date)),
      )
      .map((x, n) => ledgerEntry(x, n, money.names, o.t));
  }
  return months
    .map((m) => firmProfit(book, m, o.t))
    .flatMap((p) =>
      (o.side === 'in'
        ? p.income.filter((x) => x.group === o.key)
        : (p.expenses.get(o.key) ?? [])
      ).map((x, n) => profitEntry(x, `${p.month}:${n}`)),
    );
}

/* ───────────── «Что есть и что должны» ───────────── */

export async function firmStateReport(tx: Tx, o: ReportOptions) {
  const book = await loadFirmBook(tx, o);
  const money = await loadFirmMoney(tx, book, o.t);
  return {
    today: o.today,
    ...firmState(firmDebts(book, o.t), money.total),
    accounts: money.accounts,
  };
}

/* ───────────── «По контрагентам» ───────────── */

interface ContractorView {
  id: string;
  name: string;
  responsible: string;
  income: Tyiyn;
  work: Tyiyn | null;
  net: Tyiyn | null;
  percent: number | null;
  tariff: Tyiyn;
  debt: Tyiyn;
  advance: Tyiyn;
  reports: number;
  tasks: number;
  cells: ExtraCells;
}

/** Кто отвечал за контрагента в этот день: журнал смен, а до первой записи — прежний или нынешний. */
async function responsibleOn(tx: Tx): Promise<(id: string, day: IsoDate) => string | null> {
  const [log, now] = await Promise.all([
    tx
      .select({
        id: contractorResponsibleLog.contractorId,
        from: contractorResponsibleLog.fromDate,
        who: contractorResponsibleLog.employeeId,
        before: contractorResponsibleLog.previousEmployeeId,
      })
      .from(contractorResponsibleLog)
      .orderBy(contractorResponsibleLog.fromDate),
    tx.select({ id: contractors.id, who: contractors.responsibleEmployeeId }).from(contractors),
  ]);
  const byId = new Map<string, typeof log>();
  for (const x of log) byId.set(x.id, [...(byId.get(x.id) ?? []), x]);
  const current = new Map(now.map((c) => [c.id, c.who]));
  return (id, day) => {
    const own = byId.get(id);
    if (!own) return current.get(id) ?? null;
    const last = own.findLast((x) => x.from <= day);
    // Прежнего у первой записи (создание карточки) нет — нынешний, как в зарплате (`calc.ts`).
    return last ? last.who : (own[0]!.before ?? current.get(id) ?? null);
  };
}

async function contractorRows(tx: Tx, o: PeriodOptions) {
  const book: FirmBookData = await loadFirmBook(tx, o);
  const months = monthsOfPeriod(book, o);
  const whoOn = await responsibleOn(tx);
  const profits = months.map((m) => firmProfit(book, m, o.t));
  const rows = new Map<
    string,
    { income: Tyiyn; work: Tyiyn | null; responsibleId: string | null }
  >();
  for (const p of profits) {
    const day = responsibleDay(p.month, o.today);
    const served = book
      .served(p.month)
      .map((contractorId) => ({ contractorId, responsibleId: whoOn(contractorId, day) }));
    const others = new Map(
      p.income.flatMap((x) =>
        x.contractorId ? [[x.contractorId, whoOn(x.contractorId, day)]] : [],
      ),
    );
    for (const x of contractorProfit(book, p, served, others)) {
      const was = rows.get(x.contractorId);
      rows.set(x.contractorId, {
        income: (was?.income ?? 0) + x.inc,
        work: x.work === null ? null : (was?.work ?? 0) + x.work,
        responsibleId: x.responsibleId,
      });
    }
  }
  return { book, months, profits, rows };
}

export async function firmContractorSummary(tx: Tx, o: PeriodOptions) {
  const { book, profits, rows } = await contractorRows(tx, o);
  const list = [...rows.values()];
  const income = sumOf(list, (x) => x.income);
  const work = book.payView ? sumOf(list, (x) => x.work ?? 0) : null;
  return {
    income,
    work,
    net: work === null ? null : income - work,
    loss: work === null ? 0 : list.filter((x) => x.income - (x.work ?? 0) < 0).length,
    noPay: noPayMonths(book, profits),
  };
}

const contractorHidden = (): ComputedColumn<ContractorView>[] => [
  ...extraColumns<ContractorView>(CONTRACTOR_EXTRA_KEYS.filter((k) => k !== 'c_resp')),
  { key: 'tariff', type: 'money', label: 'mar.cp.tariff', val: (x) => x.tariff },
  { key: 'debt', type: 'money', label: 'mar.cp.debt', val: (x) => x.debt, total: true },
  { key: 'advance', type: 'money', label: 'mar.cp.advance', val: (x) => x.advance, total: true },
  { key: 'reports', type: 'int', label: 'mar.cp.reports', val: (x) => x.reports, total: true },
  { key: 'tasks', type: 'int', label: 'mar.cp.tasks', val: (x) => x.tasks, total: true },
];
const contractorColumns = (payView: boolean): ComputedColumn<ContractorView>[] => [
  { key: 'name', type: 'text', label: 'mar.cp.name', val: (x) => x.name },
  { key: 'responsible', type: 'enum', label: 'mac.c_resp', val: (x) => x.responsible },
  { key: 'income', type: 'money', label: 'mar.cp.income', val: (x) => x.income, total: true },
  // По стоимости работы видна зарплата сотрудника: без «Видеть зарплату всех» столбцов нет совсем.
  ...(payView
    ? ([
        { key: 'work', type: 'money', label: 'mar.cp.work', val: (x) => x.work, total: true },
        { key: 'net', type: 'money', label: 'mar.cp.net', val: (x) => x.net, total: true },
        { key: 'percent', type: 'int', label: 'mar.cp.percent', val: (x) => x.percent },
      ] satisfies ComputedColumn<ContractorView>[])
    : []),
  ...contractorHidden(),
];

async function contractorViews(tx: Tx, o: PeriodOptions): Promise<ContractorView[]> {
  const { book, months, rows } = await contractorRows(tx, o);
  const ids = [...rows.keys()];
  const from = `${months[0] ?? o.today.slice(0, 7)}-01`;
  const to = lastDayOf(months.at(-1) ?? monthOf(o.today));
  const names = new Map(
    (await tx.select({ id: employees.id, name: employees.shortName }).from(employees)).map((e) => [
      e.id,
      e.name,
    ]),
  );
  const extras = await contractorExtras(tx, await visibleClients(tx, ids, o.clients), o.t);
  const done = ids.length
    ? await tx
        .select({ id: reports.contractorId, n: count() })
        .from(reports)
        .where(
          and(
            inArray(reports.contractorId, ids),
            eq(reports.status, 'submitted'),
            eq(reports.superseded, false),
            sql`${reports.dueDate} between ${from}::date and ${to}::date`,
          ),
        )
        .groupBy(reports.contractorId)
    : [];
  const doneDay = sql`(${tasks.doneAt} at time zone 'Asia/Bishkek')::date`;
  const finished = ids.length
    ? await tx
        .select({ id: tasks.contractorId, n: count() })
        .from(tasks)
        .where(
          and(
            inArray(tasks.contractorId, ids),
            isNotNull(tasks.doneAt),
            sql`${doneDay} between ${from}::date and ${to}::date`,
          ),
        )
        .groupBy(tasks.contractorId)
    : [];
  const reportsOf = new Map(done.map((x) => [x.id, x.n]));
  const tasksOf = new Map(finished.map((x) => [x.id, x.n]));
  const fees = new Map(book.contractors.map((c) => [c.id, c]));
  const cur = monthOf(o.today);
  return ids.map((id): ContractorView => {
    const x = rows.get(id)!;
    const fee = fees.get(id);
    const net = x.work === null ? null : x.income - x.work;
    return {
      id,
      name: book.contractorNames.get(id) ?? '—',
      responsible: names.get(x.responsibleId ?? '') ?? '',
      income: x.income,
      work: x.work,
      net,
      percent: net !== null && x.income > 0 ? Math.round((net / x.income) * 100) : null,
      tariff: fee?.fees.find((f) => f.month === months.at(-1))?.charge ?? 0,
      debt: sumOf(fee?.fees.filter((f) => f.month <= cur && !f.soonDue) ?? [], (f) =>
        Math.max(0, f.charge - f.got),
      ),
      advance: fee?.advance ?? 0,
      reports: reportsOf.get(id) ?? 0,
      tasks: tasksOf.get(id) ?? 0,
      cells: extras.get(id) ?? {},
    };
  });
}

const contractorList = async (tx: Tx, o: PeriodOptions) =>
  computedList(await contractorViews(tx, o), contractorColumns(o.payView), {
    key: o.payView ? 'net' : 'income',
    dir: 'desc',
  });

/** Контрагенты периода от больших к меньшим — строки шаблона «Витрины». */
export const contractorRowsOf = async (tx: Tx, o: PeriodOptions): Promise<ContractorView[]> =>
  (await contractorViews(tx, o)).sort((a, b) =>
    o.payView ? (b.net ?? 0) - (a.net ?? 0) : b.income - a.income,
  );

export async function listFirmContractors(tx: Tx, o: PeriodOptions, query: ListQuery) {
  const page = await (await contractorList(tx, o)).page(tx, query);
  const hidden = contractorHidden();
  return { ...page, rows: page.rows.map((x) => ({ ...x, extra: extraOf(x, hidden) })) };
}
export const firmContractorValues = async (tx: Tx, o: PeriodOptions, key: string, q?: string) =>
  (await contractorList(tx, o)).values(tx, key, q);
export const exportFirmContractors = async (
  tx: Tx,
  o: PeriodOptions,
  query: ListQuery,
  keys: readonly string[],
) => (await contractorList(tx, o)).export(tx, query, keys);

/* ───────────── «План расходов» ───────────── */

const planOf = async (tx: Tx, months: readonly YearMonth[]) =>
  months.length
    ? tx
        .select({
          month: firmPlanRows.month,
          categoryId: firmPlanRows.categoryId,
          amount: firmPlanRows.amount,
          version: firmPlanRows.version,
        })
        .from(firmPlanRows)
        .where(
          inArray(
            firmPlanRows.month,
            months.map((m) => `${m}-01`),
          ),
        )
    : [];

/** Отметка версии месяца: строки плана не удаляются, поэтому число и сумма версий только растут. */
const planStamp = (rows: readonly { version: number }[]) =>
  `${rows.length}.${rows.reduce((a, r) => a + r.version, 0)}`;

export async function firmPlanReport(tx: Tx, o: PeriodOptions & { canEdit: boolean }) {
  const book = await loadFirmBook(tx, o);
  const money = await loadFirmMoney(tx, book, o.t);
  const months = monthsOfPeriod(book, o);
  const one = o.month && months.length === 1 ? months[0]! : null;
  const plan = await planOf(tx, months);
  const list = months.map((m) => firmProfit(book, m, o.t));
  const forecast = firmForecast(book, money.total, o.t);
  const open =
    one && o.canEdit ? !sectionClosed((await readClosedMonths(tx)).get(one), 'ops') : false;
  return {
    rows: book.categories
      .map((c) => ({
        categoryId: c.id,
        name: c.name,
        hidden: c.hidden,
        plan: sumOf(
          plan.filter((x) => x.categoryId === c.id),
          (x) => x.amount,
        ),
        fact: sumOf(list, (p) => sumOf(p.expenses.get(c.id) ?? [], (x) => x.sum)),
      }))
      .filter((c) => !c.hidden || c.plan || c.fact),
    forecast: { month: monthOf(o.today), ...forecast },
    edit:
      one && open
        ? {
            month: one,
            stamp: planStamp(plan),
            previous: (await planOf(tx, [addMonths(one, -1)]))
              .filter((x) => x.amount > 0)
              .map(({ categoryId, amount }) => ({ categoryId, amount })),
          }
        : null,
  };
}

export async function saveFirmPlan(
  tx: Tx,
  o: {
    month: YearMonth;
    stamp: string;
    rows: readonly { categoryId: string; amount: Tyiyn }[];
  },
  ctx: { today: IsoDate },
): Promise<void> {
  const { startsOn, orgId } = await lockFirmBooks(tx, ctx.today);
  if (o.month < monthOf(startsOn) || o.month > monthOf(ctx.today))
    throw new MgmtPlanRefusedError('past', 400, 'month');
  await assertMonthOpen(tx, { section: 'ops', month: o.month });
  const was = await planOf(tx, [o.month]);
  if (planStamp(was) !== o.stamp) throw new RecordChangedError('firm_plan', orgId, 0);
  const known = await tx.select({ id: firmCategories.id }).from(firmCategories);
  const ids = new Set(known.map((c) => c.id));
  if (o.rows.some((r) => !ids.has(r.categoryId)))
    throw new MgmtPlanRefusedError('category', 400, 'rows');
  const before = new Map(was.map((x) => [x.categoryId, x.amount]));
  // Не пришла статья — её плана больше нет (прототип сохраняет план месяца целиком).
  const next = new Map(o.rows.map((r) => [r.categoryId, r.amount]));
  const changed = [...new Set([...before.keys(), ...next.keys()])].filter(
    (id) => (before.get(id) ?? 0) !== (next.get(id) ?? 0),
  );
  if (!changed.length) return;
  await tx
    .insert(firmPlanRows)
    .values(
      changed.map((categoryId) => ({
        month: `${o.month}-01`,
        categoryId,
        amount: next.get(categoryId) ?? 0,
        createdBy: sql`app.current_user_id()`,
        updatedBy: sql`app.current_user_id()`,
      })),
    )
    .onConflictDoUpdate({
      target: [firmPlanRows.orgId, firmPlanRows.month, firmPlanRows.categoryId],
      set: {
        amount: sql`excluded.amount`,
        version: sql`${firmPlanRows.version} + 1`,
        updatedAt: sql`now()`,
        updatedBy: sql`app.current_user_id()`,
      },
    });
  await writeHistory(tx, {
    entity: 'firm_settings',
    entityId: orgId,
    action: 'update',
    changes: [
      { field: 'month', to: o.month },
      ...changed.map((id) => ({
        field: `category:${id}`,
        from: before.get(id) ?? 0,
        to: next.get(id) ?? 0,
      })),
    ],
  });
}
