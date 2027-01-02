import { addDays, type IsoDate } from '../../common/dates';
import type { Tyiyn } from '../../common/money';
import {
  addMonths,
  lastDayOf,
  monthLabel,
  monthOf,
  monthRange,
  type YearMonth,
} from '../../common/months';
import type { Translate } from '../../l10n/texts';
import {
  categoryIdOf,
  expenseIn,
  joinParts,
  sumOf,
  supplierName,
  type BookLedgerRow,
  type FirmBook,
} from './book';
import { categoryName, firmDue, moveName } from './plan';

/*
 * «Отчёты» «Учёта»: прибыль, движение денег, «Почему прибыль не равна деньгам»,
 * по контрагентам, план расходов и прогноз (доработки 01.01.2027, П12, М1–М7; прототип v229
 * modules/mgmt-core.js — `maProfit`, `maWhy`, `maByCp`, `maForecast`; modules/mgmt-rep.js). «Что есть и что
 * должны» и «Баланс» — в `balance.ts`.
 */

/** Доходы отчёта «Прибыль»: обслуживание, разовые услуги, проекты по оплатам, прочий доход. */
export const INCOME_GROUPS = ['fee', 'svc', 'proj', 'inc'] as const;
export type IncomeGroup = (typeof INCOME_GROUPS)[number];

/** Запись, из которой сложилась сумма отчёта. */
export type EntryRef =
  | { kind: 'contractor'; id: string }
  | { kind: 'expense'; id: string }
  | { kind: 'move'; id: string }
  | { kind: 'sheet'; month: YearMonth };

export interface ProfitEntry {
  title: string;
  sum: Tyiyn;
  date: IsoDate | null;
  ref: EntryRef | null;
  /** Расход из «Операций» или счёта поставщика: причина «Счета поставщиков» (`firmCashGap`). */
  supplier?: boolean;
}

export interface FirmProfit {
  month: YearMonth;
  income: (ProfitEntry & { group: IncomeGroup; contractorId: string | null })[];
  /** Расходы: статья → записи. */
  expenses: Map<string, ProfitEntry[]>;
  inc: Tyiyn;
  exp: Tyiyn;
  net: Tyiyn;
  /** Зарплата месяца не утверждена: прибыль показана больше настоящей. */
  noPay: boolean;
}

/** Прибыль месяца: начисленные доходы минус расходы месяца (прототип `maProfit`). */
export function firmProfit(book: FirmBook, month: YearMonth, t: Translate): FirmProfit {
  const income: FirmProfit['income'] = [];
  const expenses = new Map<string, ProfitEntry[]>();
  const spend = (categoryId: string, e: ProfitEntry) => {
    if (!e.sum) return;
    const list = expenses.get(categoryId);
    if (list) list.push(e);
    else expenses.set(categoryId, [e]);
  };
  const cur = monthOf(book.today);

  for (const c of book.contractors)
    for (const f of c.fees)
      if (f.month === month && month <= cur && f.charge)
        income.push({
          group: 'fee',
          title: c.name,
          sum: f.charge,
          date: null,
          contractorId: c.id,
          ref: { kind: 'contractor', id: c.id },
        });
  for (const s of book.services)
    if (monthOf(s.date) === month && s.date >= book.since)
      income.push({
        group: 'svc',
        title: joinParts(s.name, book.contractorNames.get(s.contractorId) ?? '—'),
        sum: s.amount,
        date: s.date,
        contractorId: s.contractorId,
        ref: { kind: 'contractor', id: s.contractorId },
      });
  const flow = book.ledger.filter((x) => monthOf(x.date) === month);
  for (const x of flow)
    if (x.group === 'proj' || x.group === 'inc')
      income.push({
        group: x.group,
        title: x.title,
        sum: x.sum,
        date: x.date,
        contractorId: x.ref.contractorId ?? null,
        ref:
          x.group === 'inc'
            ? { kind: 'move', id: x.ref.id }
            : x.ref.contractorId
              ? { kind: 'contractor', id: x.ref.contractorId }
              : null,
      });

  for (const e of book.expenses)
    spend(e.categoryId, {
      title:
        joinParts(supplierName(book, e.supplierId), e.note) || categoryName(book, e.categoryId, t),
      sum: expenseIn(e, month),
      date: e.date,
      ref: { kind: 'expense', id: e.id },
      supplier: true,
    });
  const bank = categoryIdOf(book, 'bank');
  for (const v of book.moves)
    if (v.fee && monthOf(v.date) === month)
      spend(bank, {
        title: t('mar.move_fee'),
        sum: v.fee,
        date: v.date,
        ref: { kind: 'move', id: v.id },
      });

  const pay = book.pay.find((p) => p.month === month);
  if (pay?.approved) {
    const sheet = { date: null, ref: { kind: 'sheet' as const, month } };
    spend(categoryIdOf(book, 'pay'), {
      title: t(book.payView ? 'mar.profit.pay' : 'mar.profit.pay_sum'),
      sum: pay.gross,
      ...sheet,
    });
    spend(categoryIdOf(book, 'intern'), {
      title: t('mar.profit.intern'),
      sum: pay.internGross,
      ...sheet,
    });
    spend(categoryIdOf(book, 'paytax'), {
      title: t('mar.profit.paytax'),
      sum: pay.firm + pay.top,
      ...sheet,
    });
  }
  const bonus = categoryIdOf(book, 'bonus');
  for (const x of flow)
    if (x.ref.kind === 'bonus')
      spend(bonus, { title: x.title, sum: -x.sum, date: x.date, ref: null });

  const inc = sumOf(income, (x) => x.sum);
  const exp = sumOf([...expenses.values()].flat(), (x) => x.sum);
  return { month, income, expenses, inc, exp, net: inc - exp, noPay: !pay?.approved };
}

/** Причины, по которым деньги месяца не равны прибыли (прототип `maWhy`). */
export const CASH_GAP_REASONS = ['fee', 'svc', 'pay', 'supplier', 'owner', 'rest'] as const;
export type CashGapReason = (typeof CASH_GAP_REASONS)[number];

export interface CashGap {
  cash: Tyiyn;
  reasons: { reason: CashGapReason; sum: Tyiyn }[];
}

/** «Почему прибыль не равна деньгам»: разница из названных причин, остаток — «Прочее». */
export function firmCashGap(book: FirmBook, p: FirmProfit): CashGap {
  const flow = book.ledger.filter((x) => monthOf(x.date) === p.month);
  const cashOf = (f: (x: BookLedgerRow) => boolean) => sumOf(flow.filter(f), (x) => x.sum);
  const accrued = (g: IncomeGroup) =>
    sumOf(
      p.income.filter((x) => x.group === g),
      (x) => x.sum,
    );
  const cash = cashOf((x) => x.group !== 'tr');
  const payIds = ['pay', 'intern', 'paytax'].map((c) => categoryIdOf(book, c));
  const named: { reason: CashGapReason; sum: Tyiyn }[] = [
    { reason: 'fee', sum: cashOf((x) => x.group === 'fee') - accrued('fee') },
    { reason: 'svc', sum: cashOf((x) => x.group === 'svc') - accrued('svc') },
    {
      reason: 'pay',
      sum: sumOf(
        payIds,
        (id) =>
          cashOf((x) => x.group === `exp:${id}`) + sumOf(p.expenses.get(id) ?? [], (e) => e.sum),
      ),
    },
    {
      reason: 'supplier',
      sum:
        cashOf((x) => x.ref.kind === 'expense') +
        sumOf(
          [...p.expenses.values()].flat().filter((e) => e.supplier),
          (e) => e.sum,
        ),
    },
    { reason: 'owner', sum: cashOf((x) => /^(own|loan)/.test(x.group)) },
  ];
  const rest = cash - p.net - sumOf(named, (x) => x.sum);
  return { cash, reasons: rest ? [...named, { reason: 'rest', sum: rest }] : named };
}

/** «Движение денег» месяца: оплаты без счёта не входят (прототип `maRepCash`). */
export interface CashMonth {
  month: YearMonth;
  start: Tyiyn;
  end: Tyiyn;
  groups: Map<string, Tyiyn>;
}

/**
 * Движение денег по месяцам (прототип `maRepCash`): `opening` — остатки всех счетов на дату начала учёта,
 * `accounts` — действующие счета фирмы. Переводы между своими счетами в «Пришло» и «Ушло» не входят.
 */
export function firmCash(
  book: Pick<FirmBook, 'ledger'>,
  months: readonly YearMonth[],
  accounts: ReadonlySet<string>,
  opening: Tyiyn,
): CashMonth[] {
  const rows = book.ledger.filter((x) => x.account !== null && accounts.has(x.account));
  return months.map((month) => {
    const own = rows.filter((x) => monthOf(x.date) === month);
    const start =
      opening +
      sumOf(
        rows.filter((x) => x.date < `${month}-01`),
        (x) => x.sum,
      );
    const groups = new Map<string, Tyiyn>();
    for (const x of own)
      if (x.group !== 'tr') groups.set(x.group, (groups.get(x.group) ?? 0) + x.sum);
    return { month, start, end: start + sumOf(own, (x) => x.sum), groups };
  });
}

/** День «Движения денег»: деньги на начало и конец дня и суммы групп (прототип `maRepCashD`). */
export interface CashDay {
  date: IsoDate;
  start: Tyiyn;
  end: Tyiyn;
  groups: Map<string, Tyiyn>;
}

/** Движение денег по дням месяца — по сегодня включительно; правила те же, что у `firmCash`. */
export function firmCashDays(
  book: Pick<FirmBook, 'ledger' | 'today'>,
  month: YearMonth,
  accounts: ReadonlySet<string>,
  opening: Tyiyn,
): CashDay[] {
  const rows = book.ledger.filter((x) => x.account !== null && accounts.has(x.account));
  const first = `${month}-01`;
  const last = lastDayOf(month) < book.today ? lastDayOf(month) : book.today;
  let end =
    opening +
    sumOf(
      rows.filter((x) => x.date < first),
      (x) => x.sum,
    );
  const out: CashDay[] = [];
  for (let date = first; date <= last; date = addDays(date, 1)) {
    const own = rows.filter((x) => x.date === date);
    const groups = new Map<string, Tyiyn>();
    for (const x of own)
      if (x.group !== 'tr') groups.set(x.group, (groups.get(x.group) ?? 0) + x.sum);
    const start = end;
    end += sumOf(own, (x) => x.sum);
    out.push({ date, start, end, groups });
  }
  return out;
}

/** Приход по виду записи, а не по знаку: возврат клиенту уменьшает «Пришло» (Ц1). */
export const incomeGroup = (group: string): boolean =>
  !group.startsWith('exp:') && !group.endsWith('-');

/**
 * Группа — приход (прототип `inG`): за год по ней хоть раз приходили деньги, и это не расход, не изъятие и
 * не возврат займа.
 */
export const cashGroupIn = (
  book: Pick<FirmBook, 'ledger'>,
  group: string,
  accounts: ReadonlySet<string>,
): boolean =>
  incomeGroup(group) &&
  book.ledger.some(
    (x) => x.group === group && x.sum > 0 && x.account !== null && accounts.has(x.account),
  );

/** Название группы движения денег (прототип `maGrp`). */
export function ledgerGroupName(
  book: Pick<FirmBook, 'categories'>,
  group: string,
  t: Translate,
): string {
  if (group.startsWith('exp:')) return categoryName(book, group.slice(4), t);
  if (group === 'fee') return t('mar.g.fee');
  if (group === 'svc') return t('mar.g.svc');
  if (group === 'proj') return t('mar.g.proj');
  return moveName(t, group as Parameters<typeof moveName>[1]);
}

/** Контрагент на обслуживании в месяце и кто за него отвечал в последний день (или сегодня). */
export interface ServedContractor {
  contractorId: string;
  responsibleId: string | null;
}

export interface ContractorProfit {
  contractorId: string;
  responsibleId: string | null;
  inc: Tyiyn;
  /** Стоимость работы ответственного; null — нет права «Видеть зарплату всех». */
  work: Tyiyn | null;
  net: Tyiyn | null;
}

/** День, на который берут ответственного месяца (прототип `maByCp`): последний день, но не позже сегодня. */
export const responsibleDay = (month: YearMonth, today: IsoDate): IsoDate =>
  lastDayOf(month) > today ? today : lastDayOf(month);

/**
 * Прибыль по контрагентам (прототип `maByCp`): стоимость работы сотрудника делится поровну между
 * контрагентами, за которых он отвечал. Без `payView` стоимость работы не считается: по ней видна зарплата.
 */
export function contractorProfit(
  book: FirmBook,
  profit: FirmProfit,
  served: readonly ServedContractor[],
  responsible: ReadonlyMap<string, string | null>,
): ContractorProfit[] {
  const pay = book.pay.find((p) => p.month === profit.month && p.approved);
  const costs = new Map((book.payView && pay?.rows ? pay.rows : []).map((r) => [r.id, r.cost]));
  const count = new Map<string, number>();
  for (const s of served)
    if (s.responsibleId) count.set(s.responsibleId, (count.get(s.responsibleId) ?? 0) + 1);
  const byId = new Map(served.map((s) => [s.contractorId, s.responsibleId]));
  const inc = new Map<string, Tyiyn>();
  for (const x of profit.income)
    if (x.contractorId) inc.set(x.contractorId, (inc.get(x.contractorId) ?? 0) + x.sum);
  return [...new Set([...byId.keys(), ...inc.keys()])].map((contractorId) => {
    const who = byId.get(contractorId) ?? null;
    const sum = inc.get(contractorId) ?? 0;
    const responsibleId = byId.has(contractorId) ? who : (responsible.get(contractorId) ?? null);
    if (!book.payView) return { contractorId, responsibleId, inc: sum, work: null, net: null };
    const work = who ? Math.round((costs.get(who) ?? 0) / count.get(who)!) : 0;
    return { contractorId, responsibleId, inc: sum, work, net: sum - work };
  });
}

/** «Денег к концу месяца» (прототип `maForecast`). */
export interface FirmForecast {
  now: Tyiyn;
  expected: Tyiyn;
  due: Tyiyn;
  pay: Tyiyn;
  end: Tyiyn;
}

export function firmForecast(book: FirmBook, money: Tyiyn, t: Translate): FirmForecast {
  const m = monthOf(book.today);
  const got = sumOf(
    book.ledger.filter((x) => x.group === 'fee' && monthOf(x.date) === m),
    (x) => x.sum,
  );
  const charged = sumOf(book.contractors, (c) =>
    sumOf(
      c.fees.filter((f) => f.month === m),
      (f) => f.charge,
    ),
  );
  const due = sumOf(
    firmDue(book, t).filter((x) => x.due <= lastDayOf(m)),
    (x) => x.sum,
  );
  const prev = book.pay.find((p) => p.month === addMonths(m, -1));
  const pay = !prev ? 0 : prev.approved ? prev.left : prev.net;
  const expected = Math.max(0, charged - got);
  return { now: money, expected, due, pay, end: money + expected - due - pay };
}

/** Месяцы отчётов: с начала учёта по текущий. */
export const firmMonths = (book: Pick<FirmBook, 'since' | 'today'>): YearMonth[] =>
  monthRange(monthOf(book.since), monthOf(book.today));

/** «Декабрь 2026» — с заглавной (прототип `maCap(ymLabel(m))`). */
export function monthTitle(month: YearMonth): string {
  const s = monthLabel(month);
  return s.charAt(0).toUpperCase() + s.slice(1);
}
