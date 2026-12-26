import { addMonths, type YearMonth } from '../common/months';

/*
 * «Перерегистрация (новый ИНН)» (доработки 26.12.2026, П6; прототип modules/rereg.js `reregErrF`, `reregErrT`):
 * с какого месяца ведётся новая карточка и по какой обслуживается старая.
 */

/** Оба месяца — не дальше стольких месяцев от идущего. */
export const REREG_MONTHS_AHEAD = 12;

/** Причина закрытия прошлым месяцем — не длиннее. */
export const REREG_REASON_MAX = 300;

export interface ReregMonths {
  /** Месяц новой карточки. */
  from: YearMonth;
  /** Последний месяц обслуживания старой. */
  till: YearMonth;
}

export type ReregMonthProblem =
  'rereg_from_before' | 'rereg_till_before' | 'rereg_too_far' | 'service_past_right';

/** Что не так с месяцами; null — всё подходит. `start` — месяц начала обслуживания старой карточки. */
export function reregProblem(
  m: ReregMonths,
  o: { current: YearMonth; start: YearMonth; oneOff: boolean; past: boolean },
): { field: 'from' | 'till'; code: ReregMonthProblem } | null {
  const max = addMonths(o.current, REREG_MONTHS_AHEAD);
  if (!o.past && m.from < o.current) return { field: 'from', code: 'service_past_right' };
  if (o.past && m.from < o.start) return { field: 'from', code: 'rereg_from_before' };
  if (m.from > max) return { field: 'from', code: 'rereg_too_far' };
  if (!o.past && m.till < o.current) return { field: 'till', code: 'service_past_right' };
  if (!o.oneOff && m.till < o.start) return { field: 'till', code: 'rereg_till_before' };
  if (m.till > max) return { field: 'till', code: 'rereg_too_far' };
  return null;
}

/** Заранее в форме: новая карточка — со следующего месяца, старая — по идущий. */
export const reregDefaults = (current: YearMonth): ReregMonths => ({
  from: addMonths(current, 1),
  till: current,
});

/** Сменили месяц новой: месяц старой идёт следом, пока его не выбрали сами. */
export const reregWithFrom = (m: ReregMonths, from: YearMonth): ReregMonths => ({
  from,
  till: !m.till || m.till === addMonths(m.from, -1) ? addMonths(from, -1) : m.till,
});

/** Старая карточка уходит в архив сразу после сохранения. */
export const reregAtOnce = (till: YearMonth, current: YearMonth): boolean => till <= current;
