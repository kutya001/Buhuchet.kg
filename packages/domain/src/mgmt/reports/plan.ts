import { addDays, type IsoDate } from '../../common/dates';
import type { Tyiyn } from '../../common/money';
import { addMonths, lastDayOf, monthLabel, monthOf, type YearMonth } from '../../common/months';
import type { Translate, UiTextKey } from '../../l10n/texts';
import {
  categoryIdOf,
  categoryOf,
  expenseLeft,
  expensePaid,
  joinParts,
  paidOf,
  sumOf,
  supplierName,
  type BookExpense,
  type BookLedgerRow,
  type BookMove,
  type BookPayMonth,
  type BookRecurring,
  type FirmBook,
} from './book';
import type { FirmMoveKind } from '../constants';
import { recurTimeOf, recurTimes, recurringWhen, dayInMonth } from './schedule';

/*
 * «Платёжный календарь»: всё, что должно прийти и уйти, «Оплачено», «Без плана», «План и факт» (доработки
 * 01.01.2027, И4; прототип v229 modules/mgmt-plan.js — `maPlan`, `maPlSt`, `maNoPlan`, `maPfData`,
 * modules/mgmt-core.js — `maDue`).
 */

/** Из какой записи строка плана: по ней экран открывает карточку и окно оплаты. */
export type PlanSource =
  | { kind: 'fee'; contractorId: string; month: YearMonth }
  | { kind: 'service'; serviceId: string; contractorId: string }
  | { kind: 'project'; projectId: string; contractorId: string }
  | { kind: 'expense'; expenseId: string }
  | {
      kind: 'recurring';
      recurringId: string;
      key: string;
      expenseId: string | null;
      moveId: string | null;
    }
  | { kind: 'pay'; month: YearMonth }
  | {
      kind: 'paytax';
      month: YearMonth;
      tax: 'soc' | 'tax';
      /** Уже можно заплатить: документ утверждён (взносы), зарплата выплачена (налог). */
      payable: boolean;
    };

/** Вид строки: `fee`, `svc`, `proj`, `cat:<статья>`, `mv:<вид движения>`. */
export type PlanGroup = string;

export interface PlanRow {
  key: string;
  date: IsoDate;
  /** 1 — приход, −1 — расход. */
  dir: 1 | -1;
  group: PlanGroup;
  groupName: string;
  title: string;
  note: string;
  sum: Tyiyn;
  fact: Tyiyn;
  left: Tyiyn;
  /** Сумма примерная: знак «≈». */
  estimated: boolean;
  /** «Счёт по факту». */
  noAccount: boolean;
  /** Раз повтора ещё не записан. */
  open: boolean;
  /** «Пропущено» — в суммы не входит. */
  skipped: boolean;
  source: PlanSource;
}

export const PLAN_STATUSES = [
  'skipped',
  'received',
  'paid',
  'partial',
  'overdue',
  'wait',
  'to_pay',
] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

/** Состояние строки плана на сегодня (прототип `maPlSt`). */
export function planStatus(
  x: Pick<PlanRow, 'skipped' | 'open' | 'left' | 'fact' | 'dir' | 'date'>,
  today: IsoDate,
): PlanStatus {
  if (x.skipped) return 'skipped';
  if (!x.open && x.left <= 0) return x.dir > 0 ? 'received' : 'paid';
  if (x.fact > 0 && x.date >= today) return 'partial';
  if (x.date < today) return 'overdue';
  return x.dir > 0 ? 'wait' : 'to_pay';
}

/** Оплата ещё ждёт: есть что получить или заплатить (прототип `maPlCan` без прав). */
export const planPending = (x: Pick<PlanRow, 'skipped' | 'open' | 'left'>): boolean =>
  !x.skipped && (x.open || x.left > 0);

export const moveName = (t: Translate, kind: FirmMoveKind): string =>
  t(`mar.mv.${kind.replace('+', '_in').replace('-', '_out')}` as UiTextKey);

/** «Аренда» или «Займ возвращён» — вид планового платежа (прототип `maRecKind`). */
export const recurringKind = (
  book: Pick<FirmBook, 'categories'>,
  r: Pick<BookRecurring, 'move' | 'categoryId'>,
  t: Translate,
): string =>
  r.move ? moveName(t, r.move) : (categoryOf(book, r.categoryId)?.name ?? t('mar.other'));

/** Название: своё, поставщик или вид (прототип `maRecName`). */
export const recurringName = (
  book: Pick<FirmBook, 'categories' | 'suppliers'>,
  r: Pick<BookRecurring, 'name' | 'supplierId' | 'move' | 'categoryId'>,
  t: Translate,
): string => r.name || supplierName(book, r.supplierId) || recurringKind(book, r, t);

/** Чем закрыт этот раз: расход или движение, записанные из календаря (прототип `maRecLink`). */
function recurringLinks(book: Pick<FirmBook, 'expenses' | 'moves'>) {
  const expenses = new Map<string, BookExpense>();
  const moves = new Map<string, BookMove>();
  for (const e of book.expenses) {
    const k = `${e.recurringId}:${e.recurringKey ?? e.month}`;
    if (e.recurringId && !expenses.has(k)) expenses.set(k, e);
  }
  for (const v of book.moves) {
    const k = `${v.recurringId}:${v.recurringKey}`;
    if (v.recurringId && v.recurringKey && !moves.has(k)) moves.set(k, v);
  }
  return (id: string, key: string) => ({
    expense: expenses.get(`${id}:${key}`) ?? null,
    move: moves.get(`${id}:${key}`) ?? null,
  });
}

/** Повторяющиеся расходы, день которых наступил или наступит за три дня (прототип `maRecDue`). */
export function recurringDue(
  book: FirmBook,
): { recurring: BookRecurring; key: string; due: IsoDate }[] {
  const links = recurringLinks(book);
  const to = addDays(book.today, 3);
  return book.recurring
    .filter((r) => r.active && r.dir === 'out' && !r.move)
    .flatMap((r) =>
      recurTimes(r, book.since, to)
        .filter(
          (x) =>
            !links(r.id, x.key).expense &&
            !r.skipped.includes(x.key) &&
            !book.closed.has(monthOf(x.due)),
        )
        .map((x) => ({ recurring: r, key: x.key, due: x.due })),
    );
}

/** Что заплатить сейчас: счета поставщиков, повторы, взносы и налог (прототип `maDue`). */
export interface DueRow {
  key: string;
  title: string;
  sum: Tyiyn;
  due: IsoDate;
  kind: 'expense' | 'recurring' | 'paytax';
  estimated: boolean;
}

export function firmDue(book: FirmBook, t: Translate): DueRow[] {
  const rows: DueRow[] = [
    ...book.expenses
      .filter((e) => expenseLeft(e) > 0)
      .map((e) => ({
        key: `e${e.id}`,
        title: supplierName(book, e.supplierId) || categoryName(book, e.categoryId, t),
        sum: expenseLeft(e),
        due: e.due ?? `${e.month}-01`,
        kind: 'expense' as const,
        estimated: false,
      })),
    ...recurringDue(book).map((x) => ({
      key: `r${x.recurring.id}:${x.key}`,
      title: recurringName(book, x.recurring, t),
      sum: x.recurring.amount,
      due: x.due,
      kind: 'recurring' as const,
      estimated: x.recurring.estimated,
    })),
    ...book.payTax
      .filter((x) => x.left > 0)
      .map((x) => ({
        key: `t${x.kind}:${x.month}`,
        title: payTaxName(t, x.kind, x.month),
        sum: x.left,
        due: x.due,
        kind: 'paytax' as const,
        estimated: false,
      })),
  ];
  return rows.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
}

export const categoryName = (
  book: Pick<FirmBook, 'categories'>,
  id: string,
  t: Translate,
): string => categoryOf(book, id)?.name ?? t('mar.other');

export const payTaxName = (t: Translate, kind: 'soc' | 'tax', month: YearMonth): string =>
  t(kind === 'soc' ? 'mar.paytax.soc' : 'mar.paytax.tax', { month: monthLabel(month) });

/** Суммы месяца для плана: на руки, взносы работника и фирмы, налог с доплатой. */
const payOf = (p: BookPayMonth) => ({
  net: p.net,
  soc: p.soc + p.firm,
  tax: p.tax + p.top,
});

/**
 * Всё, что должно прийти и уйти между двумя датами (прототип `maPlan`). Повторы, обслуживание, неоплаченные
 * услуги и проекты, счета поставщиков, зарплата, взносы и налог; ещё не рассчитанная зарплата — примерно.
 */
export function firmPlan(book: FirmBook, from: IsoDate, to: IsoDate, t: Translate): PlanRow[] {
  const a = from < book.since ? book.since : from;
  const out: PlanRow[] = [];
  const put = (
    x: Omit<PlanRow, 'estimated' | 'noAccount' | 'open' | 'skipped'> &
      Partial<Pick<PlanRow, 'estimated' | 'noAccount' | 'open' | 'skipped'>>,
  ) => {
    if (x.date < a || x.date > to || !(x.sum > 0 || x.estimated)) return;
    out.push({
      estimated: false,
      noAccount: false,
      open: false,
      skipped: false,
      ...x,
      left: Math.max(0, x.left),
    });
  };
  const person = (id: string) => book.contractorNames.get(id) ?? '—';

  for (const c of book.contractors)
    for (const f of c.fees) {
      if (f.month < addMonths(monthOf(a), -1) || f.month > monthOf(to) || f.charge <= 0) continue;
      const got = Math.min(f.charge, f.got);
      put({
        key: `f${c.id}:${f.month}`,
        date: f.due,
        dir: 1,
        group: 'fee',
        groupName: t('mar.g.fee'),
        title: c.name,
        note: t('mar.for_month', { month: monthLabel(f.month) }),
        sum: f.charge,
        fact: got,
        left: f.charge - got,
        source: { kind: 'fee', contractorId: c.id, month: f.month },
      });
    }

  for (const s of book.services) {
    const paid = paidOf(s.pays);
    put({
      key: `s${s.id}`,
      date: s.date,
      dir: 1,
      group: 'svc',
      groupName: t('mar.g.svc'),
      title: person(s.contractorId),
      note: s.name,
      sum: s.amount,
      fact: paid,
      left: s.amount - paid,
      source: { kind: 'service', serviceId: s.id, contractorId: s.contractorId },
    });
  }

  for (const p of book.projects) {
    if (!p.plan || !p.endsOn || p.cancelled) continue;
    const before = paidOf(p.pays.filter((x) => x.date < book.since));
    const paid = paidOf(p.pays);
    put({
      key: `p${p.id}`,
      date: p.endsOn,
      dir: 1,
      group: 'proj',
      groupName: t('mar.g.proj'),
      title: person(p.contractorId),
      note: p.name,
      sum: p.plan - before,
      fact: paid - before,
      left: p.plan - paid,
      source: { kind: 'project', projectId: p.id, contractorId: p.contractorId },
    });
  }

  for (const e of book.expenses) {
    if (!e.due || e.recurringId) continue;
    const cat = categoryName(book, e.categoryId, t);
    put({
      key: `e${e.id}`,
      date: e.due,
      dir: -1,
      group: `cat:${e.categoryId}`,
      groupName: cat,
      title: supplierName(book, e.supplierId) || cat,
      note: joinParts(cat, e.note),
      sum: e.sum,
      fact: expensePaid(e),
      left: expenseLeft(e),
      source: { kind: 'expense', expenseId: e.id },
    });
  }

  const links = recurringLinks(book);
  for (const r of book.recurring)
    for (const x of recurTimes(r, a, to)) {
      const { expense, move } = links(r.id, x.key);
      const linked = expense ?? move;
      const skip = r.skipped.includes(x.key);
      if (!linked && (!r.active || (book.closed.has(monthOf(x.due)) && !skip))) continue;
      const plan = linked?.plannedSum ?? r.amount;
      const kind = recurringKind(book, r, t);
      put({
        key: `r${r.id}:${x.key}`,
        date: x.due,
        dir: r.dir === 'in' ? 1 : -1,
        group: r.move ? `mv:${r.move}` : `cat:${r.categoryId}`,
        groupName: kind,
        title: recurringName(book, r, t),
        // Ни названия, ни поставщика, ни примечания: «за что» — расписание (прототип `maRecTxt`).
        note: joinParts(r.name || r.supplierId ? kind : '', r.note) || recurringWhen(r, t),
        sum: plan,
        fact: expense ? expensePaid(expense) : (move?.sum ?? 0),
        left: skip || move ? 0 : expense ? expenseLeft(expense) : plan,
        skipped: skip && !linked,
        estimated: r.estimated,
        open: !linked && !skip,
        noAccount: !r.account,
        source: {
          kind: 'recurring',
          recurringId: r.id,
          key: x.key,
          expenseId: expense?.id ?? null,
          moveId: move?.id ?? null,
        },
      });
    }

  payPlan(book, a, to, t, put);
  return out.sort((x, y) =>
    x.date < y.date ? -1 : x.date > y.date ? 1 : x.dir - y.dir || y.sum - x.sum,
  );
}

type PutRow = (
  x: Omit<PlanRow, 'estimated' | 'noAccount' | 'open' | 'skipped'> &
    Partial<Pick<PlanRow, 'estimated' | 'noAccount' | 'open' | 'skipped'>>,
) => void;

/** Зарплата, взносы и налог: по утверждённому документу — точно, дальше — примерно, по последнему. */
function payPlan(book: FirmBook, a: IsoDate, to: IsoDate, t: Translate, put: PutRow) {
  const cur = monthOf(book.today);
  const byMonth = new Map(book.pay.map((p) => [p.month, p]));
  const lastOk = book.pay
    .filter((p) => p.approved)
    .reduce<BookPayMonth | null>((x, p) => (!x || p.month > x.month ? p : x), null);
  const next = lastOk ?? byMonth.get(cur);
  const payCat = categoryIdOf(book, 'pay');
  const taxCat = categoryIdOf(book, 'paytax');
  const payName = categoryName(book, payCat, t);
  const taxName = categoryName(book, taxCat, t);
  const twentieth = (m: YearMonth) => book.nextWorkingDay(`${m}-20`);

  for (let m = monthOf(book.since); addMonths(m, 1) <= monthOf(to); m = addMonths(m, 1)) {
    const payOn = dayInMonth(addMonths(m, 1), book.payDay);
    const socOn = twentieth(addMonths(m, 1));
    const taxOn = twentieth(addMonths(m, 2));
    if (payOn < a && socOn < a && taxOn < a && m < addMonths(monthOf(a), -3)) continue;
    const p = byMonth.get(m);
    const fix = !!p?.approved;
    if (!fix && book.closed.has(m)) continue;
    const src = m <= cur ? p : next;
    if (!src) continue;
    const v = payOf(src);
    if (!v.net) continue;
    const got = p?.paid ?? 0;
    const left = fix ? p!.left : Math.max(0, v.net - got);
    put({
      key: `z${m}`,
      date: payOn,
      dir: -1,
      group: `cat:${payCat}`,
      groupName: payName,
      title: t('mar.pay.title', { month: monthLabel(m) }),
      note: t(fix ? 'mar.pay.approved' : 'mar.pay.estimate'),
      sum: v.net,
      fact: Math.min(got, v.net),
      left,
      estimated: !fix,
      noAccount: true,
      source: { kind: 'pay', month: m },
    });

    const soc = book.payTax.find((x) => x.kind === 'soc' && x.month === m);
    const tax = book.payTax.find((x) => x.kind === 'tax' && x.month === m);
    const row = { dir: -1, group: `cat:${taxCat}`, groupName: taxName, noAccount: true } as const;
    if (soc)
      put({
        ...row,
        key: `tsoc:${m}`,
        date: soc.due,
        title: payTaxName(t, 'soc', m),
        note: t('mar.paytax.soc_note'),
        sum: soc.sum,
        fact: soc.sum - soc.left,
        left: soc.left,
        source: { kind: 'paytax', month: m, tax: 'soc', payable: true },
      });
    else if (!fix)
      put({
        ...row,
        key: `tsoc:${m}`,
        date: socOn,
        title: payTaxName(t, 'soc', m),
        note: t('mar.estimate'),
        sum: v.soc,
        fact: 0,
        left: v.soc,
        estimated: true,
        source: { kind: 'paytax', month: m, tax: 'soc', payable: false },
      });
    const paid = tax ? tax.sum - tax.left : 0;
    if (tax && fix && left <= 0)
      put({
        ...row,
        key: `ttax:${m}`,
        date: tax.due,
        title: payTaxName(t, 'tax', m),
        note: t('mar.paytax.tax_note'),
        sum: tax.sum,
        fact: paid,
        left: tax.left,
        source: { kind: 'paytax', month: m, tax: 'tax', payable: true },
      });
    else {
      const payable = !!tax && tax.left > 0;
      put({
        ...row,
        key: `ttax:${m}`,
        date: payable ? tax.due : taxOn,
        title: payTaxName(t, 'tax', m),
        note: t(fix ? 'mar.paytax.after_pay' : 'mar.estimate'),
        sum: v.tax,
        fact: paid,
        left: v.tax - paid,
        estimated: !fix,
        source: { kind: 'paytax', month: m, tax: 'tax', payable },
      });
    }
  }
}

/** Сумма строк плана, кроме пропущенных (прототип `maPS`). */
export const planSum = (rows: readonly PlanRow[], dir: 1 | -1, k: 'sum' | 'fact' | 'left'): Tyiyn =>
  sumOf(
    rows.filter((x) => x.dir === dir && !x.skipped),
    (x) => x[k],
  );

/**
 * Прошло без плана: движение денег, которому в календаре ничего не соответствует (прототип `maNoPlan`).
 * Переводы между своими счетами — не в счёт; повтор удалили или сменили частоту — оплата идёт сюда.
 */
export function unplannedRows(book: FirmBook): BookLedgerRow[] {
  const expenses = new Map(book.expenses.map((e) => [e.id, e]));
  const moves = new Map(book.moves.map((v) => [v.id, v]));
  const services = new Map(book.services.map((s) => [s.id, s]));
  const projects = new Map(book.projects.map((p) => [p.id, p]));
  const recurring = new Map(book.recurring.map((r) => [r.id, r]));
  const inPlan = (id: string, key: string | null) => {
    const r = recurring.get(id);
    return !!r && !!key && recurTimeOf(r, key, book.since) !== null;
  };
  return book.ledger.filter((x) => {
    if (x.group === 'tr' || x.group === 'fee') return false;
    switch (x.ref.kind) {
      case 'pay':
      case 'paytax':
        return false;
      case 'expense': {
        const e = expenses.get(x.ref.id);
        if (!e) return true;
        return e.recurringId ? !inPlan(e.recurringId, e.recurringKey ?? e.month) : !e.due;
      }
      case 'move': {
        const v = moves.get(x.ref.id);
        return !v?.recurringId || !inPlan(v.recurringId, v.recurringKey);
      }
      case 'service': {
        const s = services.get(x.ref.id);
        return !s || s.date < book.since;
      }
      case 'project': {
        const p = projects.get(x.ref.id);
        return !(p?.plan && p.endsOn && p.endsOn >= book.since);
      }
      default:
        return true;
    }
  });
}

/** Сторона плана: всего, уже прошло, осталось (прототип `maLR`). */
export interface PlanPart {
  sum: Tyiyn;
  fact: Tyiyn;
  left: Tyiyn;
  /** Среди того, что осталось, есть примерные суммы. */
  estimated: boolean;
}
const planPart = (rows: readonly PlanRow[], dir: 1 | -1): PlanPart => ({
  sum: planSum(rows, dir, 'sum'),
  fact: planSum(rows, dir, 'fact'),
  left: planSum(rows, dir, 'left'),
  estimated: rows.some((x) => x.dir === dir && x.estimated && planPending(x)),
});

/** Месяц на листе «Год» (прототип `maYearCal`). */
export interface PlanMonth {
  month: YearMonth;
  /** До начала учёта. */
  off: boolean;
  in: PlanPart;
  out: PlanPart;
  /** Сколько прошло по счетам: в плане было или нет. */
  factIn: Tyiyn;
  factOut: Tyiyn;
  overdue: number;
  /** «Останется ≈» — с текущего месяца. */
  end: Tyiyn | null;
}

export function planYear(
  book: FirmBook,
  year: string,
  plan: readonly PlanRow[],
  money: Tyiyn,
): PlanMonth[] {
  const flow = book.ledger.filter((x) => x.group !== 'tr');
  const cur = monthOf(book.today);
  return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).map(
    (month) => {
      const own = plan.filter((x) => monthOf(x.date) === month);
      const went = flow.filter((x) => monthOf(x.date) === month);
      return {
        month,
        off: month < monthOf(book.since),
        in: planPart(own, 1),
        out: planPart(own, -1),
        factIn: sumOf(
          went.filter((x) => x.sum > 0),
          (x) => x.sum,
        ),
        factOut: sumOf(
          went.filter((x) => x.sum < 0),
          (x) => -x.sum,
        ),
        overdue: own.filter((x) => planStatus(x, book.today) === 'overdue').length,
        end:
          month < cur
            ? null
            : money +
              sumOf(
                plan.filter((x) => !x.skipped && monthOf(x.date) <= month),
                (x) => x.dir * x.left,
              ),
      };
    },
  );
}

/** Сторона «План и факт» (прототип `maPfHtml`): по видам и отдельно «Без плана». */
export interface PlanFactSide {
  plan: Tyiyn;
  fact: Tyiyn;
  left: Tyiyn;
  percent: number;
  /** По закрытым строкам вышло больше или меньше плана. */
  diff: Tyiyn;
  unplanned: Tyiyn;
  groups: {
    group: PlanGroup;
    name: string;
    plan: Tyiyn;
    fact: Tyiyn;
    left: Tyiyn;
    estimated: boolean;
  }[];
}

export function planFactSide(
  rows: readonly PlanRow[],
  unplanned: readonly BookLedgerRow[],
  dir: 1 | -1,
): PlanFactSide {
  const own = rows.filter((x) => x.dir === dir && !x.skipped);
  const plan = sumOf(own, (x) => x.sum);
  const fact = sumOf(own, (x) => x.fact);
  // Группы с одинаковым названием (повтор «Зарплата» и сама зарплата) в прототипе — одна строка.
  const groups = new Map<PlanGroup, PlanFactSide['groups'][number]>();
  for (const x of own) {
    const g = groups.get(x.group) ?? {
      group: x.group,
      name: x.groupName,
      plan: 0,
      fact: 0,
      left: 0,
      estimated: false,
    };
    g.plan += x.sum;
    g.fact += x.fact;
    g.left += x.left;
    g.estimated ||= x.estimated && x.left > 0;
    groups.set(x.group, g);
  }
  return {
    plan,
    fact,
    left: sumOf(own, (x) => x.left),
    percent: plan ? Math.min(100, Math.round((fact / plan) * 100)) : 0,
    diff: sumOf(
      own.filter((x) => !x.open && x.left <= 0),
      (x) => x.fact - x.sum,
    ),
    unplanned: sumOf(
      unplanned.filter((x) => x.sum * dir > 0),
      (x) => Math.abs(x.sum),
    ),
    groups: [...groups.values()],
  };
}

/** Строки плана месяца. */
export const planOfMonth = (rows: readonly PlanRow[], month: YearMonth): PlanRow[] =>
  rows.filter((x) => x.date >= `${month}-01` && x.date <= lastDayOf(month));

/** Последний месяц, до которого считают план платежей: дальше двух лет вперёд — одни повторы. */
export const planLastMonth = (today: IsoDate): YearMonth => `${Number(today.slice(0, 4)) + 2}-12`;
