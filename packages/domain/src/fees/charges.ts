import { addDays, type IsoDate } from '../common/dates';
import type { Tyiyn } from '../common/money';
import {
  addMonths,
  daysInMonth,
  monthDay,
  monthOf,
  monthRange,
  type YearMonth,
} from '../common/months';
import type { FirstMonthMode } from '../contractors/rules';
import { inService, neverServed, type ServicePeriod } from '../contractors/service';
import { tariffAt, type Tariff } from './tariffs';

/*
 * Начисления платы за обслуживание, оплаты по месяцам, аванс и долг (ТЗ «Контрагенты» → «Плата за
 * обслуживание»; прототип core/org.js `feeMonths`, `feeCharge`, `feeDue`, core/derive.js `fpAlloc`,
 * `fpAdv`, `feeAdvSplit`, `feeGot`, `derive`, вкладка «Обслуживание» карточки контрагента,
 * ui/status-scale.js `waDlg` с `fee`). Все суммы — целые тыйыны.
 */

/**
 * Отметка месяца (доработки 10.12.2026, параметры оплаты, блок 3): «Без обслуживания» (`off`) — нет начисления,
 * отчётов и задач месяца, статус «Обслуживается»; «Своя сумма за этот месяц» (`own`) — начисление равно сумме.
 */
export const FEE_MONTH_MARKS = ['off', 'own'] as const;
export type FeeMonthMarkKind = (typeof FEE_MONTH_MARKS)[number];

/** Длина причины отметки месяца «Без обслуживания» и «Своя сумма» (доработки 10.12.2026, блок 3). */
export const FEE_MARK_REASON_MAX = 500;

export type FeeMonthMark =
  { month: YearMonth; kind: 'off' } | { month: YearMonth; kind: 'own'; amount: Tyiyn };

/**
 * Часть начисления месяца, досчитанная задним числом, и её срок оплаты — ближайший «День оплаты
 * обслуживания» после дня изменения (блок 2, пункт 6; прототип v202 `c.feeLate`): до срока она видна в долге,
 * но не красная, в «Должники» и в напоминания не попадает.
 */
export interface FeeLate {
  month: YearMonth;
  amount: Tyiyn;
  due: IsoDate;
}

/** Контрагент глазами платы за обслуживание. */
export interface FeeContractor {
  /** Разовый контрагент — без начислений. */
  oneOff: boolean;
  /** Дата начала обслуживания. */
  start: IsoDate;
  /** День, когда контрагента завели в программе (по Бишкеку). */
  createdOn: IsoDate;
  /** День месяца, до которого платят за обслуживание, 1–28. */
  feeDay: number;
  /** Первый неполный месяц: полный, пропорционально дням, со следующего месяца. */
  firstMonth: FirstMonthMode;
  periods: readonly ServicePeriod[];
  tariffs: readonly Tariff[];
  /**
   * Галочка «Начислить и за месяцы до заведения в программе» (доработки 10.12.2026, блок 2, пункт 3; прототип
   * v202 `c.feeFromStart`): начисления — с месяца начала обслуживания. Нет — как раньше.
   */
  fromStart?: boolean;
  /** Месяцы без обслуживания и со своей суммой (блок 3; прототип v202 `c.feeOff`, `c.feeOwn`). */
  marks?: readonly FeeMonthMark[];
  /** Досчитанные задним числом части начислений (блок 2, пункт 6). */
  late?: readonly FeeLate[];
}

/** Отметка месяца или null (прототип v202 `feeOffM`, `feeOwnM`). */
export const feeMarkAt = (c: Pick<FeeContractor, 'marks'>, month: YearMonth): FeeMonthMark | null =>
  c.marks?.find((m) => m.month === month) ?? null;

/**
 * Первый месяц, за который могут идти начисления (прототип v202 `feeMin`): с галочкой «Начислить и за месяцы
 * до заведения в программе» — месяц начала обслуживания, иначе более поздний из месяца начала и месяца, когда
 * контрагента завели в программе (решение заказчика 27.10.2026).
 */
export function feeFirstMonth(
  c: Pick<FeeContractor, 'start' | 'createdOn' | 'fromStart'>,
  fromStart = c.fromStart ?? false,
): YearMonth {
  return fromStart ? monthOf(c.start) : [monthOf(c.start), monthOf(c.createdOn)].sort()[1]!;
}

/**
 * Начало обслуживания раньше месяца, когда контрагента завели в программе: в окне ставки есть галочка
 * «Начислить и за месяцы до заведения в программе» (блок 2, пункт 3; прототип v202 `feeEarly`).
 */
export const feeStartsEarly = (c: Pick<FeeContractor, 'oneOff' | 'start' | 'createdOn'>): boolean =>
  !c.oneOff && monthOf(c.start) < monthOf(c.createdOn);

/** Разовый, который не был на постоянном обслуживании (правило `neverServed`): начислений нет. */
const noFee = (c: Pick<FeeContractor, 'oneOff' | 'periods'>): boolean =>
  neverServed({ kind: c.oneOff ? 'oneoff' : 'regular', periods: c.periods });

/**
 * Месяцы, за которые к сегодняшнему дню есть начисление: месяцы обслуживания с месяца начала, но не
 * раньше месяца, когда контрагента завели в программе, по текущий (прототип `feeMonths`; решение
 * заказчика 27.10.2026, docs/deviations.md п. В-5); с галочкой «Начислить и за месяцы до заведения в
 * программе» — с месяца начала (доработки 10.12.2026, блок 2, пункт 3). У разового, который не был на постоянном
 * обслуживании, периодов и начислений нет, у переведённого в разовые остаются прежние (25.12.2026, П2). Месяц без обслуживания остаётся в списке с начислением 0 (прототип v202).
 */
export function feeMonths(c: FeeContractor, today: IsoDate): YearMonth[] {
  if (noFee(c)) return [];
  return monthRange(feeFirstMonth(c), monthOf(today)).filter((m) => inService(c.periods, m));
}

/**
 * Начисление за месяц по действующей в нём ставке (прототип `feeCharge`): годовая — только в месяце
 * «действует с» каждый год; первый неполный месяц — полный, пропорционально оставшимся дням с днём
 * начала (с округлением до сома) или ничего. Месяц без обслуживания — 0, своя сумма — она сама; при годовой
 * ставке отметки начисление не меняют (доработки 10.12.2026, блок 3; прототип v202).
 */
export function feeCharge(
  c: Pick<FeeContractor, 'start' | 'firstMonth' | 'tariffs' | 'marks'>,
  month: YearMonth,
): Tyiyn {
  const t = tariffAt(c.tariffs, month);
  if (!t) return 0;
  if (t.period === 'Y') return month.slice(5) === t.from.slice(5) ? t.amount : 0;
  const mark = feeMarkAt(c, month);
  if (mark?.kind === 'off') return 0;
  if (mark?.kind === 'own') return mark.amount;
  const startDay = Number(c.start.slice(8));
  if (month === monthOf(c.start) && startDay !== 1) {
    if (c.firstMonth === 'next') return 0;
    if (c.firstMonth === 'prorate') {
      const days = daysInMonth(month);
      return Math.round((t.amount * (days - startDay + 1)) / (days * 100)) * 100;
    }
  }
  return t.amount;
}

/**
 * Срок оплаты за месяц — «день оплаты» этого месяца; если он раньше начала обслуживания или не позже
 * дня, когда контрагента завели, — тот же день следующего месяца (прототип `feeDue`).
 */
export function feeDue(
  c: Pick<FeeContractor, 'start' | 'createdOn' | 'feeDay'>,
  month: YearMonth,
): IsoDate {
  const due = monthDay(month, c.feeDay);
  return due < c.start || due <= c.createdOn ? monthDay(addMonths(month, 1), c.feeDay) : due;
}

/** Оплата за обслуживание: сумма и какие месяцы она закрывает; остальное — аванс. */
export interface FeePayment {
  amount: Tyiyn;
  /** «Вернуть аванс» (версия 223, П8): деньги отданы клиенту, сумма положительная и вычитается из аванса. */
  back?: boolean;
  allocation: readonly { month: YearMonth; amount: Tyiyn }[];
}

/** Аванс оплаты — всё, что сверх распределённого по месяцам (прототип `fpAdv`). */
export const paymentAdvance = (p: FeePayment): Tyiyn =>
  p.back ? 0 : Math.max(0, p.amount - p.allocation.reduce((a, x) => a + x.amount, 0));

/** Возвращено клиенту из аванса (версия 223, П8). */
export const advanceReturned = (payments: readonly FeePayment[]): Tyiyn =>
  payments.reduce((a, p) => a + (p.back ? p.amount : 0), 0);

/** Оплачено за месяцы по распределению оплат (прототип `c.feePaid`). */
export function paidByMonth(payments: readonly FeePayment[]): Map<YearMonth, Tyiyn> {
  const out = new Map<YearMonth, Tyiyn>();
  for (const p of payments)
    for (const x of p.allocation) out.set(x.month, (out.get(x.month) ?? 0) + x.amount);
  return out;
}

/**
 * Аванс сам засчитывается в неоплаченные начисления от старых к новым (решение заказчика 24.10.2026;
 * прототип `feeAdvSplit`): сколько аванса пошло на каждый месяц и сколько осталось.
 */
export function advanceSplit(
  months: readonly YearMonth[],
  chargeOf: (m: YearMonth) => Tyiyn,
  paidOf: (m: YearMonth) => Tyiyn,
  advance: Tyiyn,
): { use: Map<YearMonth, Tyiyn>; left: Tyiyn } {
  const use = new Map<YearMonth, Tyiyn>();
  let left = advance;
  for (const m of months) {
    const need = chargeOf(m) - paidOf(m);
    if (left > 0 && need > 0) {
      const x = Math.min(need, left);
      use.set(m, x);
      left -= x;
    }
  }
  return { use, left };
}

/** Статус оплаты начисления — шкала `payment` (`common/status.ts`). */
export type FeeMonthStatus = 'unpaid' | 'partial' | 'paid';

export interface FeeMonth {
  month: YearMonth;
  charge: Tyiyn;
  /** Оплачено распределением оплат. */
  paid: Tyiyn;
  /** Засчитано из аванса. */
  fromAdvance: Tyiyn;
  /** Всего получено за месяц: `paid` + `fromAdvance`. */
  got: Tyiyn;
  due: IsoDate;
  status: FeeMonthStatus;
  /** Срок оплаты прошёл, а оплачено не всё («просрочено»); досчитанная часть со своим сроком не в счёт. */
  overdue: boolean;
  /** Отметка месяца: без обслуживания, своя сумма; null — по ставке (доработки 10.12.2026, блок 3). */
  mark: FeeMonthMarkKind | null;
  /** Долг месяца, срок которого наступил, кроме досчитанной части со своим сроком (прототип v202 `over`). */
  over: Tyiyn;
  /** Досчитанная задним числом часть, срок оплаты которой ещё не наступил (прототип v202 `soon`). */
  soon: Tyiyn;
  /** Срок оплаты досчитанной части; null — её нет. */
  soonDue: IsoDate | null;
}

export interface ContractorFees {
  months: FeeMonth[];
  /**
   * Долг: недоплата по начислениям, срок оплаты которых наступил (сегодня или раньше), кроме досчитанных
   * задним числом частей, чей срок ещё впереди (`soon`): красный, «Должники», напоминания.
   */
  debt: Tyiyn;
  /**
   * Досчитано задним числом, срок оплаты ещё не наступил (доработки 10.12.2026, блок 2, пункт 6): видно в
   * долге, но не красное, в «Должники» и в напоминания не попадает.
   */
  soon: Tyiyn;
  /** Аванс, ещё не засчитанный в начисления. */
  advance: Tyiyn;
  /** Возвращено клиенту больше, чем осталось аванса (версия 223, П8): эти месяцы снова в долге. */
  short: Tyiyn;
}

/**
 * Начисления и оплаты контрагента по месяцам, долг и аванс (прототип `derive`, вкладка «Обслуживание»).
 * Начисления считаются, не хранятся, ручного исправления нет — как в прототипе.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#В-17
export function contractorFees(
  c: FeeContractor,
  payments: readonly FeePayment[],
  today: IsoDate,
): ContractorFees {
  const months = feeMonths(c, today);
  const paid = new Map(paidByMonth(payments));
  const charges = new Map(months.map((m) => [m, feeCharge(c, m)]));
  // Месяц, за который начисления нет вообще (прототип v204 `feeIn`, `feeChIn`): раньше первого месяца
  // начислений (сняли галочку «Начислить и за месяцы до заведения») или вне периода обслуживания — оплата за
  // него целиком становится авансом (доработки 10.12.2026, блок 2, пункт 3; docs/deviations.md п. О-158).
  const first = feeFirstMonth(c);
  const feeIn = (m: YearMonth) => !noFee(c) && m >= first && inService(c.periods, m);
  const chargeOf = (m: YearMonth) => charges.get(m) ?? (feeIn(m) ? feeCharge(c, m) : 0);
  // Аудит 06.12, Н-3 (прототип v196 `feePaidIn`, `feeOver`): оплачено за месяц больше начисленного
  // (ставку снизили задним числом, месяц в паузе) — в месяце засчитывается начисленное, излишек — в аванс.
  const paidOf = (m: YearMonth) => Math.min(paid.get(m) ?? 0, chargeOf(m));
  const over = [...paid].reduce((a, [m, x]) => a + Math.max(0, x - chargeOf(m)), 0);
  const pool =
    payments.reduce((a, p) => a + paymentAdvance(p), 0) + over - advanceReturned(payments);
  // Аванс вернули, а потом начисления выросли задним числом (версия 223, П8): возвращённых денег у нас нет —
  // они снимаются с оплаченных месяцев от новых к старым, и месяц снова становится долгом.
  // «Возвращено» у такого месяца (прототип: из аванса — с минусом) — `returned`.
  let short = Math.max(0, -pool);
  const returned = new Map<YearMonth, Tyiyn>();
  for (const m of short ? [...paid.keys()].sort().reverse() : []) {
    const take = Math.min(short, paidOf(m));
    paid.set(m, paidOf(m) - take);
    if (take) returned.set(m, take);
    short -= take;
  }
  const split = advanceSplit(months, chargeOf, paidOf, Math.max(0, pool));
  let debt = 0;
  let soon = 0;
  const rows = months.map((month): FeeMonth => {
    const charge = charges.get(month)!;
    const back = returned.get(month) ?? 0;
    const fromAdvance = (split.use.get(month) ?? 0) - back;
    const got = paidOf(month) + back + fromAdvance;
    const due = feeDue(c, month);
    // Прототип v202 `feeLeftAt`: досчитанная часть со сроком впереди — `soon`, остальное — просрочено.
    const left = due <= today ? Math.max(0, charge - got) : 0;
    const late = c.late?.find((l) => l.month === month);
    const monthSoon = left && late && late.due > today ? Math.min(left, late.amount) : 0;
    debt += left - monthSoon;
    soon += monthSoon;
    return {
      month,
      charge,
      paid: paidOf(month) + back,
      fromAdvance,
      got,
      due,
      status: got >= charge ? 'paid' : got > 0 ? 'partial' : 'unpaid',
      overdue: got < charge && due < today && left - monthSoon > 0,
      mark: feeMarkAt(c, month)?.kind ?? null,
      over: left - monthSoon,
      soon: monthSoon,
      soonDue: monthSoon ? late!.due : null,
    };
  });
  return { months: rows, debt, soon, advance: split.left, short: Math.max(0, -pool) };
}

/** Всё неоплаченное по начислениям, в том числе месяц, срок оплаты которого ещё впереди. */
export const feeOwed = (fees: Pick<ContractorFees, 'months'>): Tyiyn =>
  fees.months.reduce((a, m) => a + Math.max(0, m.charge - m.got), 0);

/** О каком долге напоминать: у архивного — всё неоплаченное (версия 223, П1), у остальных — просроченное. */
export const feeToRemind = (
  archived: boolean,
  fees: Pick<ContractorFees, 'months' | 'debt'>,
): Tyiyn => (archived ? feeOwed(fees) : fees.debt);

/**
 * «Принять оплату за обслуживание» есть у контрагента, у которого хотя бы одно начисление больше 0 (прототип
 * `feeAccOk`; включённая функция и права проверяет сервер); в архиве — пока есть долг (версия 223, П1).
 */
export const canAcceptFeePayment = (
  archived: boolean,
  fees: Pick<ContractorFees, 'months'>,
): boolean => (archived ? feeOwed(fees) > 0 : fees.months.some((m) => m.charge > 0));

/**
 * Сколько можно принять от контрагента в архиве (версия 223, П1): не больше долга — аванс архивному не
 * создаётся. `fees` — без изменяемой оплаты, `was` — её сумма: прежнюю сумму уменьшать не заставляем. null —
 * не в архиве, предела нет.
 */
export const archivedFeeLimit = (
  archived: boolean,
  fees: Pick<ContractorFees, 'months'>,
  was: Tyiyn = 0,
): Tyiyn | null => (archived ? Math.max(feeOwed(fees), was) : null);

/**
 * «Вернуть аванс» и правка возврата (версия 223, П8): не больше аванса. `advance` — аванс вместе с уже
 * записанной суммой этого возврата.
 */
export function feeRefundProblem(
  amount: Tyiyn | null,
  advance: Tyiyn,
  date: IsoDate | null,
  today: IsoDate,
): 'amount_required' | 'refund_over' | 'date_required' | 'date_future' | null {
  if (amount === null || amount <= 0) return 'amount_required';
  if (amount > advance) return 'refund_over';
  if (!date) return 'date_required';
  return date > today ? 'date_future' : null;
}

/**
 * Подстановки напоминания о долге за обслуживание в WhatsApp (прототип `waDlg` с `fee`): {месяц} —
 * месяцы долга (решение заказчика 27.10.2026, docs/deviations.md п. В-6), {сумма} — долг, {дата} — день оплаты месяца после
 * последнего из них, но не раньше завтрашнего дня.
 */
export function feeReminder(
  fees: ContractorFees,
  feeDay: number,
  today: IsoDate,
  archived = false,
): { months: YearMonth[]; amount: Tyiyn; payBy: IsoDate } {
  // Досчитанное задним числом до своего срока в напоминание не попадает (доработки 10.12.2026, блок 2, п. 6);
  // у архивного долг — всё неоплаченное (версия 223, П1).
  const months = fees.months
    .filter((m) => (archived ? m.charge > m.got : m.over > 0 && m.due <= today))
    .map((m) => m.month);
  const last = months.at(-1);
  const payBy = last ? monthDay(addMonths(last, 1), feeDay) : today;
  return {
    months,
    amount: archived ? feeOwed(fees) : fees.debt,
    payBy: payBy < today ? addDays(today, 1) : payBy,
  };
}
