import {
  addDays,
  addMonths,
  diffDays,
  FIRM_SYSTEM_CATEGORY_CODES,
  firmAccountKey,
  firmIcon,
  firmPlan,
  isWorkingDay,
  lastDayOf,
  monthOf,
  planFactSide,
  planOfMonth,
  planPending,
  planStatus,
  planSum,
  planYear,
  productionCalendar,
  recurringName,
  recurTimes,
  recurringWhen,
  sumOf,
  ledgerGroupName,
  unplannedRows,
  type BookLedgerRow,
  type FirmBook,
  type IsoDate,
  type ListQuery,
  type PlanRow,
  type Translate,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Tx } from '../../client';
import { productionCalendarEntries } from '../../platform-dicts/platform-dicts';
import { firmCategories, firmRecurring, firmSuppliers } from '../../schema';
import { contractorExtras, supplierExtras, type ExtraCells, type ExtraKey } from '../extra-columns';
import { visibleClients } from '../money/views';
import { computedList, extraOf, type ComputedColumn } from '../money/computed-list';
import { extraColumns } from './columns';
import { loadFirmMoney } from './accounts';
import { loadFirmBook, recurringOf, type FirmBookOptions } from './book';

/*
 * «Платёжный календарь» (доработки 01.01.2027, И4; прототип v229 modules/mgmt-plan.js): год листами, месяц,
 * «План и факт», «Повторяющиеся» и план «Главного». Считает домен (`firmPlan`), здесь — чтение и вид ответа.
 */

export type MgmtTargetView =
  | { kind: 'contractor'; id: string; tab: 'fee' | 'projects' }
  | { kind: 'expense' | 'move' | 'supplier' | 'recurring' | 'person' | 'bonus'; id: string }
  | { kind: 'account'; id: string }
  | { kind: 'over'; id: string; month: YearMonth }
  | { kind: 'sheet'; month: YearMonth }
  | { kind: 'paytax'; tax: 'soc' | 'tax'; month: YearMonth; left: Tyiyn }
  | { kind: 'taxover'; tax: 'soc' | 'tax'; month: YearMonth; sum: Tyiyn; paid: Tyiyn }
  | { kind: 'loans' };

export interface EntryView {
  id: string;
  title: string;
  hint: string;
  date: IsoDate | null;
  sum: Tyiyn;
  target: MgmtTargetView | null;
}

/** Служебная статья: её заполняют зарплата и бонусы, вручную не выбирают. */
export const systemCategory = (code: string | null): boolean =>
  (FIRM_SYSTEM_CATEGORY_CODES as readonly (string | null)[]).includes(code);

/** Строка движения денег в списке: дата, счёт и запись, которую откроет нажатие. */
export function ledgerEntry(
  x: BookLedgerRow,
  n: number,
  accounts: ReadonlyMap<string, string>,
  t: Translate,
): EntryView {
  const r = x.ref;
  const target: MgmtTargetView | null =
    r.kind === 'expense' || r.kind === 'move'
      ? { kind: r.kind, id: r.id }
      : r.contractorId
        ? {
            kind: 'contractor',
            id: r.contractorId,
            tab: r.kind === 'project' ? 'projects' : 'fee',
          }
        : r.kind === 'bonus' && r.id
          ? { kind: 'bonus', id: r.id }
          : null;
  return {
    id: `${r.kind}:${r.id}:${n}`,
    title: x.title,
    hint: x.account ? (accounts.get(x.account) ?? t('mar.account.gone')) : t('mar.account.none'),
    date: x.date,
    sum: x.sum,
    target,
  };
}

interface RowContext {
  book: FirmBook;
  versions: ReadonlyMap<string, number>;
}

function planTarget(x: PlanRow): MgmtTargetView {
  const s = x.source;
  switch (s.kind) {
    case 'fee':
    case 'service':
      return { kind: 'contractor', id: s.contractorId, tab: 'fee' };
    case 'project':
      return { kind: 'contractor', id: s.contractorId, tab: 'projects' };
    case 'expense':
      return { kind: 'expense', id: s.expenseId };
    case 'recurring':
      return s.expenseId
        ? { kind: 'expense', id: s.expenseId }
        : s.moveId
          ? { kind: 'move', id: s.moveId }
          : { kind: 'recurring', id: s.recurringId };
    case 'pay':
    case 'paytax':
      return { kind: 'sheet', month: s.month };
  }
}

/** Каким окном записать «Оплачено» или «Получено» (прототип `maPlCan`, `maPlPay`; права — на экране и в самом методе). */
function planPay(x: PlanRow, { book }: RowContext) {
  if (!planPending(x)) return null;
  const s = x.source;
  switch (s.kind) {
    case 'fee':
      return { kind: 'fee' as const, contractorId: s.contractorId };
    case 'service':
      return { kind: 'service' as const, serviceId: s.serviceId, contractorId: s.contractorId };
    case 'project':
      return { kind: 'project' as const, projectId: s.projectId, contractorId: s.contractorId };
    case 'expense':
      return { kind: 'expense' as const, id: s.expenseId };
    case 'pay':
      return x.estimated ? null : { kind: 'sheet' as const, month: s.month };
    case 'paytax':
      return s.payable
        ? { kind: 'paytax' as const, tax: s.tax, month: s.month, left: x.left }
        : null;
    case 'recurring': {
      if (s.expenseId) return { kind: 'expense' as const, id: s.expenseId };
      const r = book.recurring.find((y) => y.id === s.recurringId)!;
      return {
        kind: 'recurring' as const,
        id: r.id,
        key: s.key,
        move: r.move,
        categoryId: r.categoryId,
        supplierId: r.supplierId,
        account: r.account,
        amount: r.amount,
        estimated: r.estimated,
        name: x.title,
        note: [r.name, r.note].filter(Boolean).join(' · ') || x.title,
      };
    }
  }
}

function planRowView(x: PlanRow, c: RowContext) {
  const s = x.source;
  return {
    id: x.key,
    date: x.date,
    dir: x.dir > 0 ? ('in' as const) : ('out' as const),
    groupKey: x.group,
    icon: firmIcon(c.book.categories, x.group),
    group: x.groupName,
    title: x.title,
    note: x.note,
    sum: x.sum,
    fact: x.fact,
    left: x.left,
    status: planStatus(x, c.book.today),
    estimated: x.estimated,
    noAccount: x.noAccount,
    open: x.open,
    recurring:
      s.kind === 'recurring'
        ? { id: s.recurringId, key: s.key, version: c.versions.get(s.recurringId) ?? 1 }
        : null,
    target: planTarget(x),
    pay: planPay(x, c),
  };
}
export type PlanRowView = ReturnType<typeof planRowView>;

const recurringVersions = async (tx: Tx) =>
  new Map(
    (
      await tx
        .select({ id: firmRecurring.id, version: firmRecurring.version })
        .from(firmRecurring)
        .where(isNull(firmRecurring.deletedAt))
    ).map((r) => [r.id, r.version]),
  );

/** Год и месяц календаря; месяц раньше начала учёта показывается пустым. */
export async function firmCalendar(
  tx: Tx,
  o: Omit<FirmBookOptions, 'until'> & { month: YearMonth },
) {
  const year = o.month.slice(0, 4);
  const cur = monthOf(o.today);
  const until = `${year}-12`;
  const book = await loadFirmBook(tx, { ...o, until: until > cur ? until : cur });
  const [money, versions, calendar] = await Promise.all([
    loadFirmMoney(tx, book, o.t),
    recurringVersions(tx),
    productionCalendarEntries(tx).then(productionCalendar),
  ]);
  // «Останется ≈» складывает и несделанное прошлых месяцев, поэтому план — с начала учёта.
  const plan = firmPlan(book, book.since, lastDayOf(until), o.t);
  const months = planYear(book, year, plan, money.total);
  const daysOff: IsoDate[] = [];
  for (let d = `${o.month}-01`; d <= lastDayOf(o.month); d = addDays(d, 1))
    if (!isWorkingDay(calendar, d)) daysOff.push(d);
  const c = { book, versions };
  return {
    today: o.today,
    since: book.since,
    month: o.month,
    months,
    daysOff,
    rows: planOfMonth(plan, o.month).map((x) => planRowView(x, c)),
    unplanned: unplannedRows(book)
      .filter((x) => monthOf(x.date) === o.month)
      .map((x, n) => {
        const e = ledgerEntry(x, n, money.names, o.t);
        return {
          ...e,
          icon: firmIcon(book.categories, x.group),
          group: ledgerGroupName(book, x.group, o.t),
        };
      }),
  };
}

/* ───────────── «План и факт» ───────────── */

async function planMonth(tx: Tx, o: Omit<FirmBookOptions, 'until'> & { month: YearMonth }) {
  const book = await loadFirmBook(tx, { ...o, until: o.month });
  const rows = firmPlan(book, `${o.month}-01`, lastDayOf(o.month), o.t);
  return { book, rows };
}

export async function firmPlanFact(
  tx: Tx,
  o: Omit<FirmBookOptions, 'until'> & { month: YearMonth },
) {
  const { book, rows } = await planMonth(tx, o);
  const unplanned = unplannedRows(book).filter((x) => monthOf(x.date) === o.month);
  const side = (dir: 1 | -1) => {
    const s = planFactSide(rows, unplanned, dir);
    return {
      ...s,
      groups: s.groups.map(({ group, ...g }) => ({
        key: group,
        icon: firmIcon(book.categories, group),
        ...g,
      })),
    };
  };
  return { month: o.month, in: side(1), out: side(-1) };
}

const PLAN_CONTRACTOR: readonly ExtraKey[] = [
  'c_inn',
  'c_ph',
  'c_resp',
  'c_form',
  'c_reg',
  'c_ctr',
  'c_last',
];
const PLAN_SUPPLIER: readonly ExtraKey[] = ['s_inn', 's_ph', 's_rq', 's_last'];

interface PlanFactRow extends PlanRowView {
  late: number;
  account: string | null;
  source: 'recurring' | 'fee' | 'service' | 'project' | 'expense' | 'pay';
  cells: ExtraCells;
}

const planHidden = (t: Translate): ComputedColumn<PlanFactRow>[] => [
  { key: 'note', type: 'text', label: 'mar.col.for_note', val: (x) => x.note },
  { key: 'late', type: 'int', label: 'mar.col.late', val: (x) => x.late },
  { key: 'account', type: 'enum', label: 'mar.col.account', val: (x) => x.account },
  {
    key: 'source',
    type: 'enum',
    label: 'mar.col.source',
    val: (x) => x.source,
    text: (x) => t(`mar.src.${x.source}`),
  },
  ...extraColumns<PlanFactRow>([...PLAN_CONTRACTOR, ...PLAN_SUPPLIER]),
];
const planColumns = (t: Translate): ComputedColumn<PlanFactRow>[] => [
  { key: 'date', type: 'date', label: 'mar.col.due', val: (x) => x.date },
  {
    key: 'dir',
    type: 'enum',
    label: 'mar.col.dir',
    val: (x) => x.dir,
    text: (x) => t(x.dir === 'in' ? 'mar.in' : 'mar.out'),
  },
  { key: 'title', type: 'text', label: 'mar.col.who', val: (x) => x.title },
  { key: 'group', type: 'enum', label: 'mar.col.for', val: (x) => x.group },
  {
    key: 'status',
    type: 'enum',
    label: 'mar.col.status',
    val: (x) => x.status,
    text: (x) => t(`mar.st.${x.status}`),
  },
  { key: 'sum', type: 'money', label: 'mar.col.plan', val: (x) => x.sum, total: true },
  { key: 'fact', type: 'money', label: 'mar.col.fact', val: (x) => x.fact, total: true },
  { key: 'left', type: 'money', label: 'mar.col.left', val: (x) => x.left, total: true },
  ...planHidden(t),
];

async function planFactRows(tx: Tx, o: PlanFactOptions) {
  const { book, rows } = await planMonth(tx, o);
  const [money, versions] = [await loadFirmMoney(tx, book, o.t), await recurringVersions(tx)];
  const expenses = new Map(book.expenses.map((e) => [e.id, e]));
  const recurring = new Map(book.recurring.map((r) => [r.id, r]));
  const refs = rows.map(({ source: s }) => {
    const r = s.kind === 'recurring' ? recurring.get(s.recurringId) : undefined;
    const expense =
      s.kind === 'expense' || s.kind === 'recurring' ? expenses.get(s.expenseId ?? '') : undefined;
    return {
      contractorId: 'contractorId' in s ? s.contractorId : null,
      supplierId: expense ? expense.supplierId : (r?.supplierId ?? null),
      account: r?.account ? (money.names.get(r.account) ?? null) : null,
    };
  });
  const contractors = await contractorExtras(
    tx,
    await visibleClients(
      tx,
      refs.map((r) => r.contractorId),
      o.clients,
    ),
    o.t,
  );
  const suppliers = await supplierExtras(
    tx,
    refs.map((r) => r.supplierId),
  );
  const c = { book, versions };
  return computedList(
    rows.map((x, i): PlanFactRow => {
      const r = refs[i]!;
      const kind = x.source.kind;
      return {
        ...planRowView(x, c),
        late: planStatus(x, o.today) === 'overdue' ? Math.max(0, diffDays(o.today, x.date)) : 0,
        account: r.account,
        source: kind === 'paytax' ? 'pay' : kind,
        cells: {
          ...(r.contractorId ? contractors.get(r.contractorId) : {}),
          ...(r.supplierId ? suppliers.get(r.supplierId) : {}),
        },
      };
    }),
    planColumns(o.t),
    { key: 'date', dir: 'asc' },
  );
}

type PlanFactOptions = Omit<FirmBookOptions, 'until'> & { month: YearMonth };

export async function listPlanFact(tx: Tx, o: PlanFactOptions, query: ListQuery) {
  const page = await (await planFactRows(tx, o)).page(tx, query);
  const hidden = planHidden(o.t);
  return { ...page, rows: page.rows.map((x) => ({ ...x, extra: extraOf(x, hidden) })) };
}
export const planFactValues = async (tx: Tx, o: PlanFactOptions, key: string, q?: string) =>
  (await planFactRows(tx, o)).values(tx, key, q);
export const exportPlanFact = async (
  tx: Tx,
  o: PlanFactOptions,
  query: ListQuery,
  keys: readonly string[],
) => (await planFactRows(tx, o)).export(tx, query, keys);

/* ───────────── «Повторяющиеся» ───────────── */

export async function listRecurring(tx: Tx, o: FirmBookOptions) {
  const book = await loadFirmBook(tx, o);
  const money = await loadFirmMoney(tx, book, o.t);
  const paid = new Set(
    [...book.expenses, ...book.moves]
      .filter((x) => x.recurringId)
      .map((x) => `${x.recurringId}:${x.recurringKey}`),
  );
  return book.recurring.map((r) => ({
    id: r.id,
    dir: r.dir,
    icon: firmIcon(book.categories, r.move ?? `cat:${r.categoryId}`),
    name: recurringName(book, r, o.t),
    when: recurringWhen(r, o.t),
    account: r.account ? (money.names.get(r.account) ?? o.t('mar.account.gone')) : '',
    once: r.freq === 'once',
    active: r.active,
    next: r.active
      ? (recurTimes(r, o.today, addDays(o.today, 400)).find(
          (x) => !r.skipped.includes(x.key) && !paid.has(`${r.id}:${x.key}`),
        )?.due ?? null)
      : null,
    amount: r.amount,
    estimated: r.estimated,
  }));
}

/** Окно планового платежа: счета, статьи, поставщики и сама запись. */
export async function recurringForm(tx: Tx, o: FirmBookOptions & { id?: string }) {
  const [row] = o.id
    ? await tx
        .select()
        .from(firmRecurring)
        .where(and(eq(firmRecurring.id, o.id), isNull(firmRecurring.deletedAt)))
    : [];
  const book = await loadFirmBook(tx, o);
  const [money, categories, suppliers] = await Promise.all([
    loadFirmMoney(tx, book, o.t),
    tx
      .select({
        id: firmCategories.id,
        name: firmCategories.name,
        code: firmCategories.code,
        hidden: firmCategories.hidden,
      })
      .from(firmCategories)
      .orderBy(asc(firmCategories.sortOrder), asc(firmCategories.name), asc(firmCategories.id)),
    tx
      .select({
        id: firmSuppliers.id,
        name: firmSuppliers.name,
        deletedAt: firmSuppliers.deletedAt,
      })
      .from(firmSuppliers)
      .orderBy(asc(firmSuppliers.name), asc(firmSuppliers.id)),
  ]);
  const rule = row && recurringOf(row);
  const paid = new Set(
    [...book.expenses, ...book.moves]
      .filter((x) => x.recurringId === o.id)
      .map((x) => x.recurringKey),
  );
  // Правка предлагает ближайший неоплаченный раз: прошлые остаются как были (прототип `maRecurDlg`).
  const next =
    rule && rule.freq !== 'once'
      ? recurTimes(rule, book.since, addDays(o.today, 800)).find(
          (x) =>
            !paid.has(x.key) && (rule.fromMonth ? x.key >= monthOf(o.today) : x.due >= o.today),
        )
      : undefined;
  const accounts = money.accounts.map(({ key, name }) => ({ key, name }));
  if (rule?.account && !money.names.has(rule.account))
    accounts.push({ key: rule.account, name: o.t('mar.account.gone') });
  return {
    today: o.today,
    since: book.since,
    accounts,
    categories: categories
      .filter((c) => !systemCategory(c.code) && (!c.hidden || c.id === row?.categoryId))
      .map(({ id, name }) => ({ id, name })),
    suppliers: suppliers
      .filter((s) => !s.deletedAt || s.id === row?.supplierId)
      .map(({ id, name }) => ({ id, name })),
    card:
      row && rule
        ? {
            id: row.id,
            version: row.version,
            title: recurringName(book, rule, o.t),
            dir: rule.dir,
            amount: rule.amount,
            estimated: rule.estimated,
            categoryId: rule.categoryId,
            move: rule.move,
            supplierId: rule.supplierId,
            account: row.accountKind
              ? firmAccountKey({ kind: row.accountKind, id: row.accountId })
              : null,
            freq: rule.freq,
            fromMonth: rule.fromMonth,
            day: rule.day,
            startDate: rule.startDate,
            until: rule.until,
            name: rule.name,
            note: rule.note,
            active: rule.active,
            nextMonth: rule.fromMonth && next ? next.key : null,
            nextDate: next?.due ?? null,
          }
        : null,
  };
}

/* ───────────── План на «Главном» ───────────── */

/** Сколько дней вперёд показывает «Ближайшие платежи» и сколько строк. */
const MAIN_DAYS = 45;
const MAIN_ROWS = 7;

export async function firmMainPlan(tx: Tx, o: Omit<FirmBookOptions, 'until'>) {
  const cur = monthOf(o.today);
  const last = addMonths(cur, 5);
  const book = await loadFirmBook(tx, { ...o, until: last });
  const versions = await recurringVersions(tx);
  const plan = firmPlan(book, book.since, lastDayOf(last), o.t);
  const waiting = plan.filter((x) => planPending(x));
  const near = waiting.filter((x) => x.dir < 0 && x.date <= addDays(o.today, MAIN_DAYS));
  const soon = waiting.filter((x) => x.date <= lastDayOf(cur));
  // Столбики — доходы и расходы: займы и деньги владельца в них не входят (прототип `maPlIn`, `maPlOut`).
  const moveOf = new Map(book.recurring.map((r) => [r.id, r.move]));
  const counted = plan.filter((x) => {
    const move = x.source.kind === 'recurring' ? moveOf.get(x.source.recurringId) : null;
    return !move || move === 'inc';
  });
  const c = { book, versions };
  return {
    today: o.today,
    rows: near.slice(0, MAIN_ROWS).map((x) => planRowView(x, c)),
    total: near.length,
    months: Array.from({ length: 6 }, (_, i) => addMonths(cur, i)).map((month) => {
      const own = planOfMonth(counted, month);
      return { month, in: planSum(own, 1, 'sum'), out: planSum(own, -1, 'sum') };
    }),
    wait: planSum(soon, 1, 'left'),
    must: planSum(soon, -1, 'left'),
    lateCount: near.filter((x) => x.date < o.today).length,
  };
}
