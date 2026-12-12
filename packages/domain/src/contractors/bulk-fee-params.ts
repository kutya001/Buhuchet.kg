import type { IsoDate } from '../common/dates';
import type { Tyiyn } from '../common/money';
import { addMonths, monthOf, type YearMonth } from '../common/months';
import { feeFirstMonth, feeMarkAt, feeStartsEarly, type FeeContractor } from '../fees/charges';
import type { FeeChange, FeeImpact } from '../fees/impact';
import { FEE_MARK_AHEAD, feeOwnTariffOk } from '../fees/marks';
import { tariffAt } from '../fees/tariffs';
import type { FirstMonthMode, TariffPeriod } from './rules';
import { inService } from './service';
import { START_DATE_MIN, startDateProblem, type StartDateFacts } from './start-date';

/*
 * Параметры оплаты в окне «Изменить параметры» у выбранных контрагентов (доработки 10.12.2026, параметры
 * оплаты, блок 1, пункт 4; прототип v202 `cpFeeDefs` в modules/contractors.js): дата начала обслуживания,
 * стоимость обслуживания, первый неполный месяц, день оплаты, месяц без обслуживания и своя сумма за месяц.
 * Кто пропускается — правила прототипа `skip` и «значение уже такое»; деньги каждого контрагента считает
 * общий `feeImpact` по правкам `cpFeeChanges`. Есть только при включённой «Плате за обслуживание».
 */

/** Параметры оплаты в порядке прототипа — после параметров `cpParamDefs`. */
export const CP_FEE_PARAMS = ['start', 'fee', 'first', 'fday', 'off', 'own'] as const;
export type CpFeeParam = (typeof CP_FEE_PARAMS)[number];

/** Параметры, которые меняют начисления (прототип `money: true`): у них «Деньги» и долг в строке. */
export const CP_FEE_MONEY: readonly CpFeeParam[] = ['start', 'fee', 'first', 'off', 'own'];

/** Значения параметров оплаты: не указан — «Не менять». Суммы — тыйыны. */
export interface CpFeeValues {
  /** «Дата начала обслуживания». */
  start?: IsoDate;
  /**
   * «Стоимость обслуживания»: ставка с месяца `from` (прошлого, текущего или будущего); `only` — «Только
   * тем, у кого ставки нет»; `fromStart` — «Начислить и за месяцы до заведения в программе».
   */
  fee?: { amount: Tyiyn; period: TariffPeriod; from: YearMonth; only: boolean; fromStart: boolean };
  /** «Первый неполный месяц». */
  first?: FirstMonthMode;
  /** «День оплаты обслуживания», 1–28. */
  fday?: number;
  /** «Месяц без обслуживания»: поставить (`on`) или снять. */
  /** `reports`, `drop` — галочки «Отчёты этого месяца» (доработки 11.12.2026, П1–П3). */
  off?: { month: YearMonth; on: boolean; reports?: boolean; drop?: boolean };
  /** «Своя сумма за месяц»; null — «Вернуть сумму по ставке». */
  own?: { month: YearMonth; amount: Tyiyn | null };
}

/**
 * Почему контрагент пропускается по параметру оплаты (прототип `skip`): ставка уже есть, месяц раньше
 * допустимого, обслуживание начато с 1-го числа, ставка в год, месяц до начала обслуживания, месяц вне
 * обслуживания (приостановка), месяц вне обслуживания, месяц без обслуживания, нет ставки «в месяц», дату
 * начала не дают период, оплата или сданный отчёт (`start_limit` — то же без того, что мешает: тому, кто
 * не видит плату или этот отчёт).
 */
export const CP_FEE_SKIPS = [
  'has_rate',
  'month_early',
  'first_day',
  'yearly_rate',
  'month_before_start',
  'month_paused',
  'month_not_served',
  'month_off',
  'no_monthly_rate',
  'start_period',
  'start_paid',
  'start_report',
  'start_limit',
] as const;
export type CpFeeSkip = (typeof CP_FEE_SKIPS)[number];

/** Пропуск по параметру оплаты с подстановками текста: месяц, отчёт и дата его сдачи. */
export interface CpFeeSkipInfo {
  reason: CpFeeSkip | 'same';
  month?: YearMonth;
  report?: string;
  date?: IsoDate;
}

/** Контрагент глазами параметров оплаты; `startFacts` — что мешает новой дате начала (если она меняется). */
export interface CpFeeSubject extends FeeContractor {
  startFacts?: StartDateFacts | null;
}

/** Галочка «Начислить и за месяцы до заведения» ставится этому контрагенту (прототип `x.fpre && feeEarly(c)`). */
export const cpFeePre = (v: CpFeeValues, f: CpFeeSubject): boolean =>
  !!v.fee?.fromStart && feeStartsEarly(f) && !f.fromStart;

/**
 * Пропускается ли контрагент по параметру оплаты (прототип `skip`, затем «значение уже такое»); архив и
 * разовый проверены раньше (`cpParamSkipOf`). Новая дата начала уже проверена на «не позже сегодня» и год
 * (`cpFeeValuesProblem`).
 */
export function cpFeeParamSkip(
  param: CpFeeParam,
  v: CpFeeValues,
  f: CpFeeSubject,
): CpFeeSkipInfo | null {
  switch (param) {
    case 'start': {
      const date = v.start!;
      if (f.start === date) return { reason: 'same' };
      const p = f.startFacts ? startDateProblem(date, f.startFacts) : null;
      if (!p) return null;
      if (p.code === 'period') return { reason: 'start_period', month: p.month };
      if (p.code === 'paid') return { reason: 'start_paid', month: p.month };
      if (p.code === 'report') return { reason: 'start_report', report: p.name, date: p.date };
      throw new Error(`cpFeeParamSkip: дата начала не проверена (${p.code})`);
    }
    case 'fee': {
      const x = v.fee!;
      if (x.only && f.tariffs.length) return { reason: 'has_rate' };
      const pre = cpFeePre(v, f);
      const min = feeFirstMonth(f, pre || f.fromStart);
      if (x.from < min) return { reason: 'month_early', month: min };
      const e = f.tariffs.find((t) => t.from === x.from);
      return e && e.amount === x.amount && e.period === x.period && !pre
        ? { reason: 'same' }
        : null;
    }
    case 'first':
      if (f.start.slice(8) === '01') return { reason: 'first_day' };
      if (tariffAt(f.tariffs, monthOf(f.start))?.period === 'Y') return { reason: 'yearly_rate' };
      return f.firstMonth === v.first ? { reason: 'same' } : null;
    case 'fday':
      return f.feeDay === v.fday ? { reason: 'same' } : null;
    case 'off': {
      const { month, on } = v.off!;
      if (on && !inService(f.periods, month))
        return { reason: month < monthOf(f.start) ? 'month_before_start' : 'month_paused' };
      return (feeMarkAt(f, month)?.kind === 'off') === on ? { reason: 'same' } : null;
    }
    case 'own': {
      const { month, amount } = v.own!;
      const mark = feeMarkAt(f, month);
      if (amount === null) return mark?.kind === 'own' ? null : { reason: 'same' };
      if (mark?.kind === 'off') return { reason: 'month_off' };
      if (month < monthOf(f.start) || !inService(f.periods, month))
        return { reason: 'month_not_served' };
      if (!feeOwnTariffOk(f, month)) return { reason: 'no_monthly_rate' };
      return mark?.kind === 'own' && mark.amount === amount ? { reason: 'same' } : null;
    }
  }
}

/** Неверное значение параметра оплаты — отказ всего окна у поля (прототип `bad`). */
export interface CpFeeValuesProblem {
  field: 'start' | 'off' | 'own';
  code: 'start_future' | 'start_year' | 'month_range';
}

/**
 * Проверка значений до плана (прототип `bad` и пределы окон карточки): дата начала не позже сегодня и не
 * раньше 2000 года; месяц «Без обслуживания» и своей суммы — не дальше 12 месяцев вперёд, как в карточке.
 */
export function cpFeeValuesProblem(v: CpFeeValues, today: IsoDate): CpFeeValuesProblem | null {
  if (v.start !== undefined) {
    if (v.start > today) return { field: 'start', code: 'start_future' };
    if (v.start < START_DATE_MIN) return { field: 'start', code: 'start_year' };
  }
  const last = addMonths(monthOf(today), FEE_MARK_AHEAD);
  if (v.off && v.off.month > last) return { field: 'off', code: 'month_range' };
  if (v.own && v.own.month > last) return { field: 'own', code: 'month_range' };
  return null;
}

/**
 * Причина обязательна (прототип `needWhy`: «меняются деньги за прошлые месяцы или дата начала»): дата начала,
 * месяц без обслуживания, своя сумма; ставка — не только тем, у кого её нет, или с прошлого либо текущего
 * месяца.
 */
export const cpFeeReasonNeeded = (v: CpFeeValues, today: IsoDate): boolean =>
  v.start !== undefined ||
  v.off !== undefined ||
  v.own !== undefined ||
  (!!v.fee && (!v.fee.only || v.fee.from <= monthOf(today)));

/** Правки платы контрагента по его изменяемым параметрам (прототип `mut` у `money`) — для `feeImpact`. */
export function cpFeeChanges(
  params: readonly string[],
  v: CpFeeValues,
  f: CpFeeSubject,
): FeeChange[] {
  const out: FeeChange[] = [];
  for (const p of CP_FEE_MONEY) {
    if (!params.includes(p)) continue;
    if (p === 'start') out.push({ type: 'start', date: v.start! });
    else if (p === 'fee') {
      const { amount, period, from } = v.fee!;
      out.push({
        type: 'tariff',
        amount,
        period,
        from,
        ...(cpFeePre(v, f) ? { fromStart: true } : {}),
      });
    } else if (p === 'first') out.push({ type: 'firstMonth', mode: v.first! });
    else if (p === 'off') out.push({ type: 'off', ...v.off! });
    else out.push({ type: 'own', ...v.own! });
  }
  return out;
}

/** Итог «Деньги» по контрагентам (прототип `grow`, `fall`, `adv`, `nd`, подсказка о сроке). */
export interface CpFeeMoney {
  grow: Tyiyn;
  fall: Tyiyn;
  advance: Tyiyn;
  /** У скольких долга не было, а станет. */
  newDebt: number;
  /** Есть суммы, досчитанные за месяцы, чей срок оплаты прошёл. */
  late: boolean;
}

export function cpFeeMoney(
  impacts: readonly Pick<
    FeeImpact,
    'debtBefore' | 'debtAfter' | 'advanceBefore' | 'advanceAfter' | 'lateDue'
  >[],
): CpFeeMoney {
  const sum = (f: (x: (typeof impacts)[number]) => number) =>
    impacts.reduce((a, x) => a + Math.max(0, f(x)), 0);
  return {
    grow: sum((x) => x.debtAfter - x.debtBefore),
    fall: sum((x) => x.debtBefore - x.debtAfter),
    advance: sum((x) => x.advanceAfter - x.advanceBefore),
    newDebt: impacts.filter((x) => x.debtBefore <= 0 && x.debtAfter > 0).length,
    late: impacts.some((x) => x.lateDue !== null),
  };
}
