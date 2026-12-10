import type { IsoDate } from '../common/dates';
import type { Tyiyn } from '../common/money';
import { addMonths, monthOf, type YearMonth } from '../common/months';
import type { FirstMonthMode, TariffPeriod } from '../contractors/rules';
import { feeFirstMonth, feeStartsEarly, type FeeContractor } from './charges';

/*
 * Журнал тарифов платы за обслуживание (ТЗ «Контрагенты» → «Плата за обслуживание»; прототип
 * core/org.js `tariffAt`, `curTariff`, modules/fee-month.js `feeRateDlg`, contractor-card.js
 * `tariffEditDlg`). Новая ставка — новая запись, действует с 1-го числа месяца `from`, с любого месяца
 * начислений: прошлого, текущего или будущего (доработки 10.12.2026, блок 2); на месяц, где ставка уже есть,
 * окно меняет её. Ошибочно внесённую ставку можно изменить с причиной, а ещё не начавшую действовать —
 * удалить (прототип v86).
 */

export interface Tariff {
  /** Сумма за период, тыйыны; 0 допустим. */
  amount: Tyiyn;
  /** В месяц (`M`) или в год (`Y`: одна оплата в месяце «действует с»). */
  period: TariffPeriod;
  /** Месяц, с которого действует ставка. */
  from: YearMonth;
}

/** Ставка, действующая в месяце: последняя по «действует с», не позже месяца (прототип `tariffAt`). */
export function tariffAt<T extends Tariff>(tariffs: readonly T[], month: YearMonth): T | null {
  let found: T | null = null;
  for (const t of [...tariffs].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0)))
    if (t.from <= month) found = t;
  return found;
}

/** Текущая ставка (прототип `curTariff`). */
export const currentTariff = <T extends Tariff>(tariffs: readonly T[], today: IsoDate): T | null =>
  tariffAt(tariffs, monthOf(today));

/** Контрагент для окна ставки: журнал, начало обслуживания, день заведения, галочка. */
export type TariffSubject = Pick<
  FeeContractor,
  'tariffs' | 'start' | 'createdOn' | 'fromStart' | 'oneOff'
>;

/**
 * Что подставлено в окне «Новая ставка» и «Стоимость обслуживания: <контрагент>» (доработки 10.12.2026,
 * параметры оплаты, блок 1, пункт 1; блок 2, пункты 1, 3; прототип v202 `feeRateDlg`): сумма и
 * периодичность действующей (иначе последней) ставки; месяц — у контрагента без ставки первый месяц, за
 * который идут начисления, со ставкой — следующий, а из списка контрагентов — текущий. Самый ранний месяц —
 * первый месяц начислений (с галочкой «Начислить и за месяцы до заведения в программе» — месяц начала
 * обслуживания); `early` — галочка в окне есть.
 */
export function tariffDefaults(c: TariffSubject, today: IsoDate, o: { list?: boolean } = {}) {
  const cur = monthOf(today);
  const has = c.tariffs.length > 0;
  const last = [...c.tariffs].sort((a, b) => (a.from < b.from ? 1 : a.from > b.from ? -1 : 0))[0];
  const current = currentTariff(c.tariffs, today) ?? last ?? null;
  return {
    amount: current?.amount ?? null,
    period: current?.period ?? ('M' as TariffPeriod),
    from: has ? (o.list ? cur : addMonths(cur, 1)) : feeFirstMonth(c),
    minFrom: feeFirstMonth(c),
    early: feeStartsEarly(c) && !c.fromStart,
    startMonth: monthOf(c.start),
  };
}

/** Ввод окна ставки (прототип v202 `feeRateDlg`). */
export interface TariffInputDraft {
  amount: Tyiyn | null;
  from: YearMonth | null;
  reason: string;
  /** Галочка «Начислить и за месяцы до заведения в программе» отмечена в окне. */
  fromStart: boolean;
}

export const TARIFF_PROBLEMS = [
  'amount_required',
  'month_required',
  'month_early',
  'reason_required',
] as const;
export type TariffProblem = (typeof TARIFF_PROBLEMS)[number];

/**
 * Причина обязательна (блок 1, пункт 1; блок 2, пункт 2; прототип v202 `needWhy`): меняется уже внесённая
 * ставка этого месяца или месяц прошлый либо текущий; у ставки с будущего месяца — нет.
 */
export const tariffNeedsReason = (
  tariffs: readonly Tariff[],
  from: YearMonth | null,
  today: IsoDate,
): boolean => !!from && (tariffs.some((t) => t.from === from) || from <= monthOf(today));

/**
 * Проверка окна ставки (доработки 10.12.2026, блок 2, пункты 1–3; прототип v202 `feeRateDlg`): сумма не меньше
 * 0; месяц задан и не раньше первого месяца начислений (с галочкой — месяца начала обслуживания); причина —
 * когда нужна. Месяц, на который ставка уже есть, — не ошибка: окно меняет её (блок 2, пункт 5).
 */
export function tariffProblem(
  c: TariffSubject,
  input: TariffInputDraft,
  today: IsoDate,
): TariffProblem | null {
  if (input.amount === null || input.amount < 0) return 'amount_required';
  if (!input.from) return 'month_required';
  if (input.from < feeFirstMonth(c, input.fromStart || c.fromStart)) return 'month_early';
  if (tariffNeedsReason(c.tariffs, input.from, today) && !input.reason.trim())
    return 'reason_required';
  return null;
}

/** Коды ошибок окна «Новая ставка» для API: `tariff_<проблема>`, тексты — `err.tariff_<проблема>`. */
export const tariffErrorCode = (problem: TariffProblem) => `tariff_${problem}` as const;

/* ───────────── «Изменить ставку обслуживания» (прототип v86 `tariffEditDlg`) ───────────── */

/** Запись журнала тарифов, которую правят. */
export interface TariffEntry extends Tariff {
  id: string;
}

/** Первая ставка журнала — самая ранняя по «действует с» (прототип `first`). */
export function isFirstTariff(tariffs: readonly TariffEntry[], id: string): boolean {
  const first = [...tariffs].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))[0];
  return first?.id === id;
}

/**
 * Поле «Первый неполный месяц» есть только у первой ставки «в месяц», которая действует с месяца
 * начала обслуживания, начатого не с 1-го числа (прототип `part`).
 */
export function firstMonthEditable(
  tariffs: readonly TariffEntry[],
  tariff: TariffEntry,
  start: IsoDate,
): boolean {
  return (
    isFirstTariff(tariffs, tariff.id) &&
    tariff.from === monthOf(start) &&
    start.slice(8) !== '01' &&
    tariff.period === 'M'
  );
}

/** Ставку можно удалить, пока она не начала действовать и в журнале есть другая (прототип `future`). */
export const tariffDeletable = (
  tariffs: readonly TariffEntry[],
  tariff: TariffEntry,
  today: IsoDate,
): boolean => tariff.from > monthOf(today) && tariffs.length > 1;

export interface TariffEdit {
  amount: Tyiyn | null;
  period: TariffPeriod;
  from: YearMonth | null;
  /** Задано, только когда поле есть в окне (`firstMonthEditable`). */
  firstMonth?: FirstMonthMode;
  /**
   * Галочка «Начислять и за месяцы до заведения в программе» у первой ставки, у контрагента с этой галочкой
   * (`fromStartEditable`): false — снять (доработки 10.12.2026, блок 2, пункт 3).
   */
  fromStart?: boolean;
  reason: string;
}

/**
 * Галочку «Начислять и за месяцы до заведения в программе» снимают в «Изменить ставку» первой ставки
 * (доработки 10.12.2026, блок 2, пункт 3; прототип v202 `tariffEditDlg`, `pre`).
 */
export const fromStartEditable = (
  tariffs: readonly TariffEntry[],
  tariff: TariffEntry,
  fromStart: boolean | undefined,
): boolean => !!fromStart && isFirstTariff(tariffs, tariff.id);

export const TARIFF_EDIT_PROBLEMS = [
  'amount_required',
  'month_required',
  'edit_month_taken',
  'edit_before_start',
  'edit_reason_required',
] as const;
export type TariffEditProblem = (typeof TARIFF_EDIT_PROBLEMS)[number];

/**
 * Проверка окна «Изменить ставку» (прототип `tariffEditDlg`): сумма не меньше 0; месяц задан, не занят
 * другой ставкой, у первой ставки — не раньше месяца начала обслуживания; причина обязательна. Ошибка —
 * у каждого поля своя, как в окне.
 */
export function tariffEditProblems(
  tariffs: readonly TariffEntry[],
  tariff: TariffEntry,
  edit: TariffEdit,
  start: IsoDate,
): { amount?: TariffEditProblem; from?: TariffEditProblem; reason?: TariffEditProblem } {
  const out: ReturnType<typeof tariffEditProblems> = {};
  if (edit.amount === null || edit.amount < 0) out.amount = 'amount_required';
  if (!edit.from) out.from = 'month_required';
  else if (tariffs.some((t) => t.id !== tariff.id && t.from === edit.from))
    out.from = 'edit_month_taken';
  else if (isFirstTariff(tariffs, tariff.id) && edit.from < monthOf(start))
    out.from = 'edit_before_start';
  if (!edit.reason.trim()) out.reason = 'edit_reason_required';
  return out;
}

export const TARIFF_EDIT_FIELDS = ['amount', 'period', 'from', 'firstMonth', 'fromStart'] as const;
export type TariffEditField = (typeof TARIFF_EDIT_FIELDS)[number];

/**
 * Что изменилось (прототип `ch`): пусто — «Изменений нет», запись не трогается. Правило первого
 * неполного месяца и галочка «Начислять и за месяцы до заведения» считаются, только когда поле есть в окне;
 * галочку можно только снять.
 */
export function tariffEditChanges(
  tariff: Tariff,
  edit: Pick<TariffEdit, 'amount' | 'period' | 'from' | 'firstMonth' | 'fromStart'>,
  firstMonth: FirstMonthMode,
  fromStart = false,
): TariffEditField[] {
  const out: TariffEditField[] = [];
  if (edit.amount !== tariff.amount) out.push('amount');
  if (edit.period !== tariff.period) out.push('period');
  if (edit.from !== tariff.from) out.push('from');
  if (edit.firstMonth !== undefined && edit.firstMonth !== firstMonth) out.push('firstMonth');
  if (edit.fromStart === false && fromStart) out.push('fromStart');
  return out;
}
