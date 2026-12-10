/*
 * Месяц без обслуживания и своя сумма за месяц (доработки 10.12.2026, блок 3; прототип v202
 * modules/fee-month.js: `feeOffOk`, `feeOwnOk`, `feeOffListDlg`, `feeOffReps`; core/org.js `pInService`).
 * Чистые правила: какие месяцы можно отметить, периоды для отчётов без месяцев «Без обслуживания», что
 * станет с отчётом месяца. Деньги считает `feeImpact` (`./impact.ts`).
 */
import type { IsoDate } from '../common/dates';
import type { Tyiyn } from '../common/money';
import { addMonths, monthOf, monthRange, type YearMonth } from '../common/months';
import { inService, servedWithin, type ServicePeriod } from '../contractors/service';
import { FEE_MARK_REASON_MAX, feeMarkAt, type FeeContractor } from './charges';
import { tariffAt } from './tariffs';

/** На сколько месяцев вперёд от текущего можно отметить месяц (прототип `feeOffListDlg`: 12 месяцев). */
export const FEE_MARK_AHEAD = 12;

/**
 * Периоды обслуживания без месяцев «Без обслуживания» (прототип v202 `pInService`: `inService && !feeOffM`):
 * по ним создаются отчёты, решается, нужен ли отчёт периода, и где регулярные задачи пропускают месяц. Статус
 * контрагента и начисления считаются по настоящим периодам — месяц без обслуживания не приостановка.
 */
export function periodsWithoutOff<P extends ServicePeriod>(
  periods: readonly P[],
  off: Iterable<YearMonth>,
): P[] {
  const offs = [...new Set(off)].sort();
  if (offs.length === 0) return [...periods];
  const out: P[] = [];
  for (const p of periods) {
    let from = p.from;
    for (const m of offs) {
      if (m < from) continue;
      if (p.to !== null && m > p.to) break;
      if (m > from) out.push({ ...p, from, to: addMonths(m, -1) });
      from = addMonths(m, 1);
    }
    if (p.to === null || from <= p.to) out.push({ ...p, from, to: p.to });
  }
  return out;
}

/** Месяцы «Без обслуживания» контрагента по порядку. */
export const feeOffMonths = (c: Pick<FeeContractor, 'marks'>): YearMonth[] =>
  (c.marks ?? [])
    .filter((m) => m.kind === 'off')
    .map((m) => m.month)
    .sort();

/** Почему отметку месяца поставить нельзя; null — можно. */
export type FeeMarkProblem =
  | 'oneoff'
  | 'archived'
  | 'month_range'
  | 'month_off'
  | 'own_tariff'
  | 'amount_required'
  | 'reason_required';

/** Контрагент, у которого месяц отмечают. */
export type FeeMarkSubject = Pick<
  FeeContractor,
  'oneOff' | 'start' | 'periods' | 'tariffs' | 'marks'
> & { archived: boolean };

/**
 * Месяц, который можно отметить: обслуживаемый, не раньше месяца начала обслуживания и не дальше 12 месяцев
 * вперёд (прототип: строки «Начисления и оплаты» и окно «Месяцы без обслуживания» — с начала обслуживания до
 * 12 месяцев вперёд, только обслуживаемые).
 */
export const feeMarkMonthOk = (
  c: Pick<FeeContractor, 'start' | 'periods'>,
  month: YearMonth,
  today: IsoDate,
): boolean =>
  month >= monthOf(c.start) &&
  month <= addMonths(monthOf(today), FEE_MARK_AHEAD) &&
  inService(c.periods, month);

/**
 * Месяцы окна «Месяцы без обслуживания» (прототип `feeOffListDlg`): обслуживаемые, с месяца начала обслуживания
 * до 12 месяцев вперёд, по порядку.
 */
export const feeMarkMonths = (c: Pick<FeeContractor, 'start' | 'periods'>, today: IsoDate) =>
  monthRange(monthOf(c.start), addMonths(monthOf(today), FEE_MARK_AHEAD)).filter((m) =>
    inService(c.periods, m),
  );

/** Общие условия обеих отметок (прототип `feeOffOk`, `feeOwnOk`): не разовый и не в архиве. */
function subjectProblem(c: FeeMarkSubject): FeeMarkProblem | null {
  if (c.oneOff) return 'oneoff';
  if (c.archived) return 'archived';
  return null;
}

const reasonProblem = (reason: string): FeeMarkProblem | null =>
  reason.trim() ? null : 'reason_required';

/**
 * «Без обслуживания в этом месяце» / «Вернуть обслуживание за этот месяц» (прототип `feeOffDlg`): поставить —
 * месяц обслуживаемый, в пределах окна; снять — только там, где отметка стоит. Причина обязательна.
 */
export function feeOffProblem(
  c: FeeMarkSubject,
  input: { month: YearMonth; on: boolean; reason: string },
  today: IsoDate,
): FeeMarkProblem | null {
  const base = subjectProblem(c);
  if (base) return base;
  const marked = feeMarkAt(c, input.month)?.kind === 'off';
  if (input.on ? !feeMarkMonthOk(c, input.month, today) : !marked) return 'month_range';
  return reasonProblem(input.reason);
}

/**
 * «Своя сумма за этот месяц» / «Вернуть сумму по ставке» (прототип `feeOwnOk`, `feeOwnDlg`): у месяца есть ставка
 * «в месяц», месяц не «Без обслуживания»; сумма — 0 или больше (0 — за месяц не платит, а отчёты сдаём);
 * вернуть по ставке — только там, где своя сумма стоит. Причина обязательна.
 */
export function feeOwnProblem(
  c: FeeMarkSubject,
  input: { month: YearMonth; amount: Tyiyn | null; rate: boolean; reason: string },
  today: IsoDate,
): FeeMarkProblem | null {
  const base = subjectProblem(c);
  if (base) return base;
  const mark = feeMarkAt(c, input.month);
  if (input.rate) return mark?.kind === 'own' ? reasonProblem(input.reason) : 'month_range';
  if (!feeMarkMonthOk(c, input.month, today)) return 'month_range';
  if (mark?.kind === 'off') return 'month_off';
  if (!feeOwnTariffOk(c, input.month)) return 'own_tariff';
  if (input.amount === null || input.amount < 0) return 'amount_required';
  return reasonProblem(input.reason);
}

/** У месяца ставка «в месяц» (прототип `feeOwnOk`: `tariffAt(c, m).per === 'M'`): своя сумма возможна. */
export const feeOwnTariffOk = (c: Pick<FeeContractor, 'tariffs'>, month: YearMonth): boolean =>
  tariffAt(c.tariffs, month)?.period === 'M';

/** Причина отметки — не длиннее, чем принимает база. */
export const feeMarkReason = (reason: string) => reason.trim().slice(0, FEE_MARK_REASON_MAX);

/** Отчёт глазами отметки месяца: месяцы периода, открыт ли, сдан ли, кто поставил «Не требуется». */
export interface FeeOffReport {
  month: YearMonth;
  last: YearMonth;
  status: 'open' | 'not_required' | 'other';
  submitted: boolean;
  /** «Не требуется» поставила система (приостановка, архив, месяц без обслуживания). */
  byService: boolean;
  /** Вид назначен контрагенту и назначение действует в периоде отчёта. */
  assigned: boolean;
}

/**
 * Что станет с отчётом, период которого задевает отмеченный месяц (прототип v202 `feeOffApply`):
 * поставили «Без обслуживания» — открытый несданный отчёт, у периода которого не осталось обслуживаемых
 * месяцев, получает «Не требуется» (квартальный и годовой остаются, если в периоде есть месяц с
 * обслуживанием); сняли — «Не требуется», поставленный системой, снова «К сдаче», в том числе с прошедшим
 * сроком. `periods` — периоды без месяцев «Без обслуживания» после правки (`periodsWithoutOff`).
 */
export function reportAfterFeeOff(
  r: FeeOffReport,
  month: YearMonth,
  on: boolean,
  periods: readonly ServicePeriod[],
): 'not_required' | 'to_submit' | null {
  if (r.month > month || r.last < month || r.submitted) return null;
  const served = servedWithin(periods, r.month, r.last);
  if (on) return !served && r.status === 'open' ? 'not_required' : null;
  return served && r.status === 'not_required' && r.byService && r.assigned ? 'to_submit' : null;
}
