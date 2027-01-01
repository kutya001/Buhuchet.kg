import { addDays, diffDays, isIsoDate, weekdayMondayFirst, type IsoDate } from '../../common/dates';
import type { Tyiyn } from '../../common/money';
import {
  addMonths,
  daysInMonth,
  monthOf,
  monthLabel,
  monthRange,
  type YearMonth,
} from '../../common/months';
import { formatDateRu } from '../../common/dates';
import type { Translate, UiTextKey } from '../../l10n/texts';
import { seriesDayMonthText } from '../../tasks/series';
import type { FirmPlanFrequency } from '../constants';

/*
 * «Учёт» → «Платёжный календарь»: расписание повторяющихся и разовых плановых платежей (доработки
 * 01.01.2027, И4; прототип v229 modules/mgmt-plan.js — `maRecDates`, `maDayIn`, `maRecDue`, `maRecurDlg`).
 */

/** Как часто: один раз, каждый день, каждую неделю, каждый месяц, раз в квартал, раз в год. */
export type RecurFreq = FirmPlanFrequency;

/** Виды движения, которые можно запланировать: приход и расход (прототип `maRecurDlg`). */
export const RECUR_IN_MOVES = ['inc', 'loan+', 'own+'] as const;
export const RECUR_OUT_MOVES = ['loan-', 'own-'] as const;
export type RecurMove = (typeof RECUR_IN_MOVES)[number] | (typeof RECUR_OUT_MOVES)[number];

export const RECUR_NAME_MAX = 60;
/** Повторов на организацию: чтобы календарь считался быстро. */
export const RECUR_MAX = 500;
/** Из них «каждый день» и «каждую неделю»: у таких в году сотни строк. */
export const RECUR_OFTEN_MAX = 50;
/** Первый раз — не дальше пяти лет вперёд, «До какой даты» — тридцати: год 9999 не повесит расчёт. */
export const RECUR_AHEAD_YEARS = 5;
const RECUR_UNTIL_YEARS = 30;

/** День через столько лет: сравнивается строкой, поэтому 29 февраля не мешает. */
const yearsAhead = (today: IsoDate, years: number): IsoDate =>
  `${Number(today.slice(0, 4)) + years}${today.slice(4)}`;

export interface RecurRule {
  freq: RecurFreq;
  /** Первый месяц — у «каждый месяц», «раз в квартал», «раз в год». */
  fromMonth: YearMonth | null;
  /** Число месяца 1–31; нет такого числа в месяце — последний день. */
  day: number | null;
  /** Первый день — у «один раз», «каждый день», «каждую неделю». */
  startDate: IsoDate | null;
  /** До какой даты, включительно. */
  until: IsoDate | null;
}

/** Один раз повтора: ключ — месяц (у месячных) или дата, и день платежа. */
export interface RecurTime {
  key: string;
  due: IsoDate;
}

/** Повтор считается по месяцам (прототип `maByMon`). */
export const recurByMonth = (freq: RecurFreq): boolean =>
  freq === 'm' || freq === 'q' || freq === 'y';

const STEP = { m: 1, q: 3, y: 12 } as const;

/** День месяца; 31-е в коротком месяце — последний день (прототип `maDayIn`). */
export const dayInMonth = (month: YearMonth, day: number): IsoDate =>
  `${month}-${String(Math.min(day, daysInMonth(month))).padStart(2, '0')}`;

/** Дни платежа между двумя датами включительно (прототип `maRecDates`). */
export function recurTimes(r: RecurRule, from: IsoDate, to: IsoDate): RecurTime[] {
  const end = r.until && r.until < to ? r.until : to;
  const out: RecurTime[] = [];
  const put = (key: string, due: IsoDate) => {
    if (due >= from && due <= end) out.push({ key, due });
  };
  if (r.freq === 'm' || r.freq === 'q' || r.freq === 'y') {
    if (!r.fromMonth || !r.day) return out;
    for (let m = r.fromMonth; m <= monthOf(end); m = addMonths(m, STEP[r.freq]))
      put(m, dayInMonth(m, r.day));
    return out;
  }
  if (!r.startDate) return out;
  if (r.freq === 'once') {
    put(r.startDate, r.startDate);
    return out;
  }
  const step = r.freq === 'w' ? 7 : 1;
  let d = r.startDate;
  if (d < from) d = addDays(d, Math.ceil(diffDays(from, d) / step) * step);
  for (; d <= end; d = addDays(d, step)) put(d, d);
  return out;
}

/** День раза по ключу: у месячных ключ — месяц. Ключа в расписании нет — null (прототип `maInPlan`). */
export function recurTimeOf(r: RecurRule, key: string, since: IsoDate): RecurTime | null {
  const byMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(key);
  if (!byMonth && !isIsoDate(key)) return null;
  if (Number(key.slice(0, 4)) > Number(since.slice(0, 4)) + 100) return null;
  const end = byMonth ? dayInMonth(key, 31) : key;
  const start = byMonth ? `${key}-01` : key;
  return recurTimes(r, start < since ? since : start, end).find((x) => x.key === key) ?? null;
}

/** День недели для «каждую неделю, по средам»: понедельник — 0. */
export const recurWeekday = (date: IsoDate): number => weekdayMondayFirst(date);

export type RecurProblem =
  | 'amount_required'
  | 'what_required'
  | 'day_range'
  | 'month_required'
  | 'date_required'
  | 'before_start'
  | 'until_before'
  | 'too_far';

export interface RecurFields extends RecurRule {
  dir: 'in' | 'out';
  amount: Tyiyn | null;
  /** «Сумма примерная»: сумму можно не указывать. */
  estimated: boolean;
  categoryId: string | null;
  move: RecurMove | null;
}

/** Проверка окна планового платежа — одна на экран и сервер (прототип `maRecurDlg` → `save`). */
export function recurProblems(
  f: RecurFields,
  since: IsoDate,
  today: IsoDate,
): { field: string; problem: RecurProblem }[] {
  const out: { field: string; problem: RecurProblem }[] = [];
  if (f.amount === null || f.amount < 0 || (f.amount === 0 && !f.estimated))
    out.push({ field: 'amount', problem: 'amount_required' });
  const moves: readonly string[] = f.dir === 'in' ? RECUR_IN_MOVES : RECUR_OUT_MOVES;
  const whatOk = f.move
    ? moves.includes(f.move) && !f.categoryId
    : f.dir === 'out' && !!f.categoryId;
  if (!whatOk) out.push({ field: 'what', problem: 'what_required' });
  if (recurByMonth(f.freq)) {
    if (!f.day || !Number.isInteger(f.day) || f.day < 1 || f.day > 31)
      out.push({ field: 'day', problem: 'day_range' });
    if (!f.fromMonth) out.push({ field: 'fromMonth', problem: 'month_required' });
    else if (f.fromMonth < monthOf(since))
      out.push({ field: 'fromMonth', problem: 'before_start' });
    else if (f.fromMonth > monthOf(yearsAhead(today, RECUR_AHEAD_YEARS)))
      out.push({ field: 'fromMonth', problem: 'too_far' });
  } else if (!f.startDate) out.push({ field: 'startDate', problem: 'date_required' });
  else if (f.startDate < since) out.push({ field: 'startDate', problem: 'before_start' });
  else if (f.startDate > yearsAhead(today, RECUR_AHEAD_YEARS))
    out.push({ field: 'startDate', problem: 'too_far' });
  const first = recurByMonth(f.freq)
    ? f.fromMonth && dayInMonth(f.fromMonth, f.day || 1)
    : f.startDate;
  if (f.freq !== 'once' && f.until && first && f.until < first)
    out.push({ field: 'until', problem: 'until_before' });
  else if (f.freq !== 'once' && f.until && f.until > yearsAhead(today, RECUR_UNTIL_YEARS))
    out.push({ field: 'until', problem: 'too_far' });
  return out;
}

/** «Ближайшие даты» в окне (прототип `maRecurDlg` → `prev`): до четырёх от сегодня. */
export function recurPreview(r: RecurRule, today: IsoDate): RecurTime[] {
  const days = r.freq === 'y' ? 1100 : r.freq === 'q' ? 400 : 130;
  return recurTimes(r, today, addDays(today, days)).slice(0, 4);
}

/** Сколько месяцев вперёд и назад предлагает «Начиная с» (прототип: 30 месяцев, год назад). */
export const recurMonthChoices = (today: IsoDate, since: IsoDate): YearMonth[] => {
  const cur = monthOf(today);
  return monthRange(addMonths(cur, -12), addMonths(cur, 17)).filter((m) => m >= monthOf(since));
};

/** «каждый месяц, 5-го числа, до 31.12.2027» (прототип `maRecTxt`). */
export function recurringWhen(r: RecurRule, t: Translate): string {
  const day = String(r.day ?? '');
  const params = {
    day,
    date: r.startDate ? formatDateRu(r.startDate) : '',
    month: r.fromMonth ? monthLabel(r.fromMonth) : '',
    dayMonth: r.fromMonth && r.day ? seriesDayMonthText(dayInMonth(r.fromMonth, r.day)) : '',
    weekday: r.startDate ? t(`mar.wd.${recurWeekday(r.startDate)}` as UiTextKey) : '',
  };
  const text = t(`mar.when.${r.freq}`, params);
  return r.until ? t('mar.when.until', { text, date: formatDateRu(r.until) }) : text;
}
