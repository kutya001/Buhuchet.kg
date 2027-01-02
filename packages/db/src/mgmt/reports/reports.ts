import {
  accountMonth,
  addDays,
  addMonths,
  CASH_GAP_REASONS,
  cashGroupIn,
  contractorProfit,
  firmCash,
  firmCashDays,
  firmCashGap,
  firmDebts,
  firmIcon,
  firmForecast,
  firmMonths,
  firmProfit,
  INCOME_GROUPS,
  incomeGroup,
  isWorkingDay,
  holidayName,
  formatDateRu,
  productionCalendar,
  STATE_GROUP,
  STATE_HAS,
  STATE_OWE,
  lastDayOf,
  ledgerGroupName,
  monthOf,
  RecordChangedError,
  responsibleDay,
  sumOf,
  type EntryRef,
  FirmBalances,
  type CapitalKey,
  type FirmBook,
  type IncomeGroup,
  type IsoDate,
  type ListQuery,
  type ProfitEntry,
  type StateKey,
  type StateRecord,
  type Translate,
  type Tyiyn,
  type YearMonth,
  weekdayMondayFirst,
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
import { productionCalendarEntries } from '../../platform-dicts/platform-dicts';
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
      icon: g as string,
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
      icon: firmIcon(book.categories, `exp:${id}`),
      name: ledgerGroupName(book, `exp:${id}`, o.t),
      values: list.map((p) => sumOf(p.expenses.get(id) ?? [], (x) => x.sum)),
    })),
    inc: list.map((p) => p.inc),
    exp: list.map((p) => p.exp),
    net: list.map((p) => p.net),
    noPay: noPayMonths(
      book,
      list.map((p) => p.month),
    ),
    gap: CASH_GAP_REASONS.map((reason) => ({
      reason,
      values: gaps.map((g) => g.reasons.find((x) => x.reason === reason)?.sum ?? 0),
    })).filter((g) => g.values.some(Boolean)),
    cash: gaps.map((g) => g.cash),
  };
}

/** Месяцы, где есть кому платить, а зарплата не утверждена (прототип `maNoPayNote`). */
const noPayMonths = (book: FirmBook, months: readonly YearMonth[]) =>
  months.filter((m) => {
    const pay = book.pay.find((x) => x.month === m);
    return !!pay && !pay.approved && pay.people > 0;
  });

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
    icon: firmIcon(book.categories, key),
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

/**
 * «Движение денег» по дням месяца (Ц1): те же строки, столбцы — дни по сегодня. Приход и расход делит вид
 * записи: возврат клиенту уменьшает «Пришло». Рабочие дни и праздники — производственный календарь.
 */
export async function firmCashDaysReport(tx: Tx, o: ReportOptions & { month: YearMonth }) {
  const book = await loadFirmBook(tx, o);
  const money = await loadFirmMoney(tx, book, o.t);
  const calendar = productionCalendar(await productionCalendarEntries(tx));
  const known = o.month >= monthOf(book.since) && o.month <= monthOf(o.today);
  const list = known ? firmCashDays(book, o.month, money.keys, money.opening) : [];
  const keys = [...new Set(list.flatMap((d) => [...d.groups.keys()]))];
  const line = (key: string, sign: 1 | -1) => ({
    key,
    icon: firmIcon(book.categories, key),
    name: ledgerGroupName(book, key, o.t),
    values: list.map((d) => sign * (d.groups.get(key) ?? 0) + 0),
  });
  const days: { date: IsoDate; kind: 'work' | 'off' | 'holiday' | 'work_sat'; name: string }[] = [];
  for (let d = `${o.month}-01`; d <= lastDayOf(o.month); d = addDays(d, 1)) {
    const name = holidayName(calendar, d);
    days.push(
      isWorkingDay(calendar, d)
        ? { date: d, kind: calendar.workingSaturdays.has(d) ? 'work_sat' : 'work', name: '' }
        : { date: d, kind: name ? 'holiday' : 'off', name },
    );
  }
  const own = book.ledger.filter((x) => x.account === null && monthOf(x.date) === o.month);
  return {
    today: o.today,
    month: o.month,
    /** Все дни месяца; суммы — только у прошедших и сегодняшнего. */
    days,
    start: list.map((d) => d.start),
    end: list.map((d) => d.end),
    income: keys.filter(incomeGroup).map((g) => line(g, 1)),
    expenses: keys.filter((g) => !incomeGroup(g)).map((g) => line(g, -1)),
    noAccount: { count: own.length, sum: sumOf(own, (x) => x.sum) },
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
  o: PeriodOptions & {
    report: 'profit' | 'cash';
    side?: 'in' | 'out';
    /** Строка отчёта; нет — все строки движения денег, кроме переводов между своими счетами. */
    key?: string;
    /** Один день: «Движение денег» по дням. */
    date?: IsoDate;
    /** День недели, понедельник — 0. */
    weekday?: number;
    /** Один счёт: строки внутри «Денег» отчёта «Что есть и что должны»; перевод — по своей стороне. */
    account?: string;
  },
): Promise<EntryView[]> {
  const book = await loadFirmBook(tx, o);
  const months = monthsOfPeriod(book, o);
  if (o.report === 'cash') {
    const money: FirmMoneyView = await loadFirmMoney(tx, book, o.t);
    return book.ledger
      .filter(
        (x) =>
          (o.key ? x.group === o.key : x.group !== 'tr') &&
          x.account !== null &&
          money.keys.has(x.account) &&
          months.includes(monthOf(x.date)) &&
          (!o.date || x.date === o.date) &&
          (o.weekday === undefined || weekdayMondayFirst(x.date) === o.weekday) &&
          (!o.account || x.account === o.account) &&
          (x.group !== 'tr' || (o.side === 'in' ? x.sum > 0 : x.sum < 0)),
      )
      .map((x, n) => ledgerEntry(x, n, money.names, o.t));
  }
  const key = o.key ?? '';
  return months
    .map((m) => firmProfit(book, m, o.t))
    .flatMap((p) =>
      (o.side === 'in' ? p.income.filter((x) => x.group === key) : (p.expenses.get(key) ?? [])).map(
        (x, n) => profitEntry(x, `${p.month}:${n}`),
      ),
    );
}

/* ───────────── «Что есть и что должны» и «Баланс» ───────────── */

/** Запись баланса в ответе: строка отчёта, группа внутри неё, сама запись и что открыть. */
export interface StateRecordView {
  id: string;
  key: string;
  sub: string;
  title: string;
  hint: string;
  due: IsoDate | null;
  late: number;
  sum: Tyiyn;
  target: MgmtTargetView | null;
}

const recordView = (
  x: StateRecord,
  n: number,
  names: ReadonlyMap<string, string>,
  t: Translate,
): StateRecordView => ({
  id: `${x.key}:${n}`,
  key: x.key,
  sub: x.sub,
  title: x.title,
  hint: x.hint,
  due: x.due,
  late: x.late,
  sum: x.sum,
  // Оплата без счёта открывает саму запись, как в «Операциях».
  target: x.row ? ledgerEntry(x.row, n, names, t).target : x.ref,
});

const balancesOf = async (tx: Tx, o: ReportOptions) => {
  const book = await loadFirmBook(tx, o);
  const money = await loadFirmMoney(tx, book, o.t);
  return { book, money, balances: new FirmBalances(book, money.accounts, o.t) };
};

export async function firmStateReport(tx: Tx, o: ReportOptions) {
  const { book, money, balances } = await balancesOf(tx, o);
  const now = balances.at(monthOf(o.today));
  const projects = firmDebts(book, o.t).filter((x) => x.kind === 'proj');
  const line = ({ key, sum }: { key: StateKey; sum: Tyiyn }) => ({
    key,
    icon: STATE_GROUP[key],
    sum,
  });
  return {
    today: o.today,
    has: now.has.map(line),
    owe: now.owe.map(line),
    hasTotal: now.hasTotal,
    oweTotal: now.oweTotal,
    net: now.hasTotal - now.oweTotal,
    records: now.records.map((x, n) => recordView(x, n, money.names, o.t)),
    /** Внутри счёта: начало последнего месяца с операциями и за что пришло и ушло. */
    accounts: money.accounts.map((a) => {
      const { month, start, rows } = accountMonth(book, a);
      return {
        key: a.key,
        name: a.name,
        month,
        start,
        rows: rows.map((r) => ({
          group: r.group,
          name: ledgerGroupName(book, r.group, o.t),
          dir: r.dir,
          sum: r.sum,
          count: r.count,
        })),
      };
    }),
    /** Доход по проекту считается по оплате, поэтому остаток показан отдельно и в итог не входит. */
    projects: {
      sum: sumOf(projects, (x) => x.sum),
      items: projects.map((x, n): EntryView => ({
        id: `proj:${n}`,
        title: x.who,
        hint: x.note,
        date: null,
        sum: x.sum,
        target: x.ref,
      })),
    },
  };
}

/** «Все записи» под отчётом «Что есть и что должны» (Ц2): та же картина, одной таблицей. */
const STATE_COLUMNS = (t: Translate): ComputedColumn<StateRecordView>[] => {
  const has = (x: StateRecordView) => (STATE_HAS as readonly string[]).includes(x.key);
  const own = (x: StateRecordView) => (x.title === x.sub ? '' : x.title);
  return [
    {
      key: 'side',
      type: 'enum',
      label: 'mar.bal.col.side',
      val: (x) => (has(x) ? 'in' : 'out'),
      text: (x) => t(has(x) ? 'mar.state.has' : 'mar.state.owe'),
    },
    {
      key: 'k',
      type: 'enum',
      label: 'mar.bal.col.line',
      val: (x) => t(`mar.state.${x.key as StateKey}`),
    },
    { key: 'sub', type: 'text', label: 'mar.bal.col.sub', val: (x) => x.sub },
    {
      key: 't',
      type: 'text',
      label: 'mar.bal.col.record',
      val: (x) => [own(x), x.hint].filter(Boolean).join(' · '),
    },
    { key: 'due', type: 'date', label: 'mar.bal.col.due', val: (x) => x.due },
    { key: 'late', type: 'int', label: 'mar.bal.col.late', val: (x) => x.late },
    { key: 'sum', type: 'money', label: 'mar.state.sum', val: (x) => x.sum },
  ];
};
const stateList = async (tx: Tx, o: ReportOptions) => {
  const { money, balances } = await balancesOf(tx, o);
  return computedList(
    balances.at(monthOf(o.today)).records.map((x, n) => recordView(x, n, money.names, o.t)),
    STATE_COLUMNS(o.t),
    { key: 'sum', dir: 'desc' },
  );
};
export const listFirmState = async (tx: Tx, o: ReportOptions, query: ListQuery) =>
  (await stateList(tx, o)).page(tx, query);
export const firmStateValues = async (tx: Tx, o: ReportOptions, key: string, q?: string) =>
  (await stateList(tx, o)).values(tx, key, q);
export const exportFirmState = async (
  tx: Tx,
  o: ReportOptions,
  query: ListQuery,
  keys: readonly string[],
) => (await stateList(tx, o)).export(tx, query, keys);

/** Строки капитала, у которых есть свои записи; прибыль открывает отчёт «Прибыль». */
export const BALANCE_RECORD_KEYS = [
  ...STATE_HAS,
  ...STATE_OWE,
  'cap0',
  'own+',
  'own-',
  'bon',
] as const;
export type BalanceRecordKey = (typeof BALANCE_RECORD_KEYS)[number];

/** «Баланс» года: активы, обязательства и капитал на конец каждого месяца; идущий — на сегодня. */
export async function firmBalanceReport(tx: Tx, o: ReportOptions & { year: string }) {
  const { book, balances } = await balancesOf(tx, o);
  const months = monthsOfYear(book, o.year);
  const list = months.map((m) => balances.at(m));
  const lines = <K extends StateKey | CapitalKey>(
    of: (b: (typeof list)[number]) => readonly { key: K; sum: Tyiyn }[],
  ) =>
    (list[0] ? of(list[0]) : []).map(({ key }, i) => ({
      key,
      icon: STATE_GROUP[key],
      values: list.map((b) => of(b)[i]!.sum),
    }));
  const cur = monthOf(o.today);
  return {
    today: o.today,
    since: book.since,
    months,
    has: lines((b) => b.has),
    owe: lines((b) => b.owe),
    capital: lines((b) => b.capital),
    hasTotal: list.map((b) => b.hasTotal),
    oweTotal: list.map((b) => b.oweTotal),
    capitalTotal: list.map((b) => b.capitalTotal),
    diff: list.map((b) => b.diff),
    // Неутверждённая зарплата прошлых месяцев завышает капитал всех следующих, поэтому — с начала учёта.
    noPay: noPayMonths(
      book,
      firmMonths(book)
        .filter((m) => m < cur)
        .sort(),
    ),
  };
}

/** Записи строки «Баланса» на конец месяца; `cap0` — всё, что было на начало учёта. */
export async function firmBalanceRecords(
  tx: Tx,
  o: ReportOptions & { month: YearMonth; key: BalanceRecordKey },
): Promise<StateRecordView[]> {
  const { book, money, balances } = await balancesOf(tx, o);
  if (o.month < monthOf(book.since) || o.month > monthOf(o.today)) return [];
  if (o.key === 'own+' || o.key === 'own-') {
    const name = o.t(o.key === 'own+' ? 'mar.mv.own_in' : 'mar.mv.own_out');
    return book.moves
      .filter((v) => v.kind === o.key && v.date <= lastDayOf(o.month))
      .map((v) => ({
        id: v.id,
        key: o.key,
        sub: name,
        title: v.note || name,
        hint: formatDateRu(v.date),
        due: null,
        late: 0,
        sum: v.sum,
        target: { kind: 'move', id: v.id },
      }));
  }
  const rows =
    o.key === 'cap0'
      ? balances.records(balances.before)
      : balances.records(o.month).filter((x) => x.key === (o.key === 'bon' ? 'bonus' : o.key));
  return rows.map((x, n) => recordView(x, n, money.names, o.t));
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
    noPay: noPayMonths(
      book,
      profits.map((p) => p.month),
    ),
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
        icon: firmIcon(book.categories, `exp:${c.id}`),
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
