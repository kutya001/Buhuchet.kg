import type { IsoDate } from '../../common/dates';
import type { Tyiyn } from '../../common/money';
import { addMonths, monthOf, type YearMonth } from '../../common/months';

/*
 * Расходы фирмы и долги поставщикам (ТЗ «Доработки 01.01.2027», П3, П4; прототип modules/mgmt-core.js —
 * `maPaid`, `maExpLeft`, `maExpOver`, `maExpSt`, `maSupAdv`, `maSupDebt`, `maExpIn`).
 */

export interface FirmExpensePaymentLike {
  amount: Tyiyn;
  /** Зачёт аванса поставщика: денег со счёта не было. */
  fromAdvance: boolean;
}

export interface FirmExpenseLike {
  amount: Tyiyn;
  /** «Оплатить до»: пусто у расхода, оплаченного сразу. */
  dueOn: IsoDate | null;
  /** Действующие оплаты. */
  payments: readonly FirmExpensePaymentLike[];
}

const total = (values: readonly { amount: Tyiyn }[]): Tyiyn =>
  values.reduce((a, x) => a + x.amount, 0);

export const firmExpensePaid = (e: FirmExpenseLike): Tyiyn => total(e.payments);
/** Осталось оплатить: переплата уходит в аванс поставщику, а не в минус. */
export const firmExpenseLeft = (e: FirmExpenseLike): Tyiyn =>
  Math.max(0, e.amount - firmExpensePaid(e));
export const firmExpenseOverdue = (e: FirmExpenseLike, today: IsoDate): boolean =>
  !!e.dueOn && e.dueOn < today && firmExpenseLeft(e) > 0;

export const FIRM_EXPENSE_STATUSES = ['unpaid', 'part', 'paid'] as const;
export type FirmExpenseStatus = (typeof FIRM_EXPENSE_STATUSES)[number];
export const firmExpenseStatus = (e: FirmExpenseLike): FirmExpenseStatus =>
  firmExpenseLeft(e) <= 0 ? 'paid' : firmExpensePaid(e) > 0 ? 'part' : 'unpaid';

/** Долг поставщику: остатки всех его счетов. */
export const firmSupplierDebt = (expenses: readonly FirmExpenseLike[]): Tyiyn =>
  expenses.reduce((a, e) => a + firmExpenseLeft(e), 0);

/**
 * Аванс у поставщика: переплаченное по его счетам минус уже зачтённое. Минус возможен, если оплату,
 * из которой сложился аванс, удалили после зачёта (прототип показывает ноль — `Math.max(0, …)`).
 */
export const firmSupplierAdvance = (expenses: readonly FirmExpenseLike[]): Tyiyn =>
  expenses.reduce(
    (a, e) =>
      a +
      Math.max(0, firmExpensePaid(e) - e.amount) -
      total(e.payments.filter((p) => p.fromAdvance)),
    0,
  );

/** Сколько аванса предложить к этому счёту: не больше его остатка. */
export const firmAdvanceFor = (e: FirmExpenseLike, advance: Tyiyn): Tyiyn =>
  Math.min(firmExpenseLeft(e), Math.max(0, advance));

const monthIndex = (m: YearMonth): number => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));

/**
 * Доля расхода в месяце: расход вперёд раскладывается на 2–12 месяцев поровну, копейки — в последнем.
 * Долг до начала учёта в прибыль не входит.
 */
export function firmExpenseShare(
  e: { amount: Tyiyn; month: YearMonth; spread: number; beforeStart: boolean },
  month: YearMonth,
): Tyiyn {
  if (e.beforeStart) return 0;
  const n = e.spread > 1 ? e.spread : 1;
  const k = monthIndex(month) - monthIndex(e.month);
  if (k < 0 || k >= n) return 0;
  const part = Math.round(e.amount / n);
  return k === n - 1 ? e.amount - part * (n - 1) : part;
}

/** Месяцы, в прибыль которых входит расход: разложенный вперёд — несколько, долг до начала учёта — ни одного. */
export function firmExpenseMonths(e: {
  month: YearMonth;
  spread: number;
  beforeStart: boolean;
}): YearMonth[] {
  if (e.beforeStart) return [];
  return Array.from({ length: Math.max(1, e.spread) }, (_, k) => addMonths(e.month, k));
}

/** Ограничения суммы оплаты счёта (окно «Оплачено»). */
export type FirmPayProblem =
  { code: 'advance_short'; amount: Tyiyn } | { code: 'over_without_supplier' };

export function firmPayProblem(
  e: FirmExpenseLike,
  p: { amount: Tyiyn; fromAdvance: boolean; hasSupplier: boolean; advance: Tyiyn },
): FirmPayProblem | null {
  if (p.fromAdvance) {
    const max = p.hasSupplier ? firmAdvanceFor(e, p.advance) : 0;
    return p.amount > max ? { code: 'advance_short', amount: max } : null;
  }
  return p.amount > firmExpenseLeft(e) && !p.hasSupplier ? { code: 'over_without_supplier' } : null;
}

/** Дата раньше начала учёта или позже сегодняшней (прототип `maDateErr`); закрытый месяц проверяет база. */
export type FirmDateProblem = 'future' | 'before_start';
export function firmDateProblem(
  date: IsoDate,
  o: { today: IsoDate; startsOn: IsoDate; future?: boolean },
): FirmDateProblem | null {
  if (!o.future && date > o.today) return 'future';
  return monthOf(date) < monthOf(o.startsOn) ? 'before_start' : null;
}
