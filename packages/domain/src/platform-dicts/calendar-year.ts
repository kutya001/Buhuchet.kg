import { addDays, isIsoDate, weekdayMondayFirst, type IsoDate } from '../common/dates';
import { daysInMonth } from '../common/months';
import {
  calendarKindOf,
  holidayName,
  isEveryYear,
  isWorkingDay,
  productionCalendar,
  type CalendarEntry,
} from './calendar';

/*
 * Модуль «Производственный календарь» (доработки 23.12.2026; прототип modules/prod-cal.js и
 * admin/prod-cal-admin.js): вид каждого дня, норма рабочего времени, правка дня и сведения о годе из
 * приказа Министерства труда. Переносы сроков по-прежнему считают `isWorkingDay` и `nextWorkingDay` по
 * записям `production_calendar`; сведения о годе сроков не меняют.
 */

/** Виды дня (прототип PCAL_K): по ним — цвет, подпись и подсчёт. */
export const CALENDAR_VIEW_KINDS = [
  'std',
  'short',
  'sth',
  'wk',
  'hol',
  'mov',
  'off',
  'work',
] as const;
export type CalendarViewKind = (typeof CALENDAR_VIEW_KINDS)[number];

/** Виды, которые ставит окно «Изменить день календаря» (прототип PCAL_ED): выходной — по дню недели. */
export const CALENDAR_EDIT_KINDS = [
  'std',
  'hol',
  'mov',
  'off',
  'short',
  'sth',
  'work',
] as const satisfies readonly CalendarViewKind[];
export type CalendarEditKind = (typeof CALENDAR_EDIT_KINDS)[number];

/** Виды, которым нужно название (прототип PCAL_NEED). */
export const calendarNeedsName = (kind: CalendarEditKind): boolean =>
  kind !== 'std' && kind !== 'work';

/** Нерабочий ли вид дня (прототип pcalOff). */
export const calendarKindOff = (kind: CalendarViewKind): boolean =>
  kind === 'wk' || kind === 'hol' || kind === 'mov' || kind === 'off';

export const CALENDAR_NAME_MAX = 160;

/** Отметка дня из приказа: сокращённый, государственный праздник, выходной по решению. */
export interface CalendarMark {
  n: string;
  s?: 1;
  h?: 1;
  o?: 1;
}

/** Строки нормы рабочего времени приказа: по 12 чисел — по месяцам. */
export const CALENDAR_NORM_KEYS = [
  'd5',
  'w5',
  'h5',
  'd6',
  'w6',
  'h6',
  'cal',
  'h40',
  'h36',
  'h24',
] as const;
export type CalendarNormKey = (typeof CALENDAR_NORM_KEYS)[number];
export type CalendarNorm = Record<CalendarNormKey, number[]>;

export interface CalendarAverages {
  h40?: number;
  h36?: number;
  h24?: number;
}

/** Сведения о годе (прототип `refDB.calYears`). */
export interface CalendarYearInfo {
  year: number;
  /** Номер и дата приказа; в файле их может не быть — пусто. */
  orderNo: string;
  orderDate: IsoDate | null;
  /** Какой приказ отменён: «№ 197 от 20.08.2026». */
  replaces: string;
  fileName: string;
  /** Пояснение под нормой. */
  note: string;
  marks: Record<IsoDate, CalendarMark>;
  norm: CalendarNorm | null;
  averages: CalendarAverages | null;
  /** Год загружен файлом; `false` — только отметки, поставленные вручную. */
  loaded: boolean;
}

/** Календарь целиком: записи, по которым переносятся сроки, и сведения о годах. */
export interface CalendarState {
  entries: readonly CalendarEntry[];
  years: readonly CalendarYearInfo[];
}

/** Орозо айт и Курман айт: даты — по лунному календарю, в приказ не входят. */
export const isLunarHoliday = (name: string): boolean => /айт/i.test(name);

const pad = (n: number) => String(n).padStart(2, '0');

/** Дни месяца (`month` от 1 до 12). */
export function calendarMonthDays(year: number, month: number): IsoDate[] {
  const ym = `${String(year).padStart(4, '0')}-${pad(month)}`;
  return Array.from({ length: daysInMonth(ym) }, (_, i) => `${ym}-${pad(i + 1)}`);
}

export const calendarYearDays = (year: number): IsoDate[] =>
  Array.from({ length: 12 }, (_, i) => calendarMonthDays(year, i + 1)).flat();

export interface CalendarView {
  kind(date: IsoDate): CalendarViewKind;
  /** Название праздника или отметки; у рабочей субботы и обычных дней — пусто. */
  name(date: IsoDate): string;
  mark(date: IsoDate): CalendarMark | null;
  info(year: number): CalendarYearInfo | null;
  working(date: IsoDate): boolean;
  /** Нерабочий праздник, перенос или выходной по решению (без отметки рабочего дня). */
  holiday(date: IsoDate): string;
}

/** Календарь для чтения (прототип pcalKind, pcalName, calMark, calYear). */
export function calendarView(state: CalendarState): CalendarView {
  const calendar = productionCalendar(state.entries);
  const years = new Map(state.years.map((y) => [y.year, y]));
  const mark = (d: IsoDate) => years.get(Number(d.slice(0, 4)))?.marks[d] ?? null;
  const holiday = (d: IsoDate) => holidayName(calendar, d);
  return {
    mark,
    holiday,
    info: (year) => years.get(year) ?? null,
    working: (d) => isWorkingDay(calendar, d),
    name: (d) => holiday(d) || (mark(d)?.n ?? ''),
    kind(d) {
      if (calendar.workingSaturdays.has(d)) return 'work';
      const name = holiday(d);
      const m = mark(d);
      if (name) return m?.o ? 'off' : /^Перенос/.test(name) ? 'mov' : 'hol';
      if (weekdayMondayFirst(d) >= 5) return 'wk';
      return m?.s ? 'short' : m?.h ? 'sth' : 'std';
    },
  };
}

/* ───────────── Подсчёт ───────────── */

export const CALENDAR_COUNT_KEYS = [
  'cal',
  'd5',
  'w5',
  'h',
  'd6',
  'w6',
  'h40',
  'h36',
  'h24',
  'sh',
] as const;
export type CalendarCountKey = (typeof CALENDAR_COUNT_KEYS)[number];
export type CalendarCount = Record<CalendarCountKey, number>;

/** Как смотреть на день при подсчёте. */
export interface CalendarCountSource {
  holiday(d: IsoDate): boolean;
  /** Выходной по решению. */
  decided(d: IsoDate): boolean;
  workday(d: IsoDate): boolean;
  short(d: IsoDate): boolean;
}

const tenth = (n: number) => Math.round(n * 10) / 10;

/**
 * Дни и часы (прототип pcalCount; правила — как в приказах): праздник считается праздником и в
 * выходной; часы 40-часовой недели уменьшаются на час за сокращённый день, 36- и 24-часовой — нет.
 */
export function calendarCount(
  days: readonly IsoDate[],
  source: CalendarCountSource,
): CalendarCount {
  const r: CalendarCount = {
    cal: days.length,
    d5: 0,
    w5: 0,
    h: 0,
    d6: 0,
    w6: 0,
    h40: 0,
    h36: 0,
    h24: 0,
    sh: 0,
  };
  const worked = (hours: number) => {
    r.d5++;
    r.h40 += hours;
    r.h36 += 7.2;
    r.h24 += 4.8;
  };
  for (const d of days) {
    if (source.workday(d)) {
      r.d6++;
      worked(8);
      continue;
    }
    if (source.holiday(d)) {
      r.h++;
      continue;
    }
    if (source.decided(d)) {
      r.w5++;
      r.w6++;
      continue;
    }
    const dow = weekdayMondayFirst(d);
    if (dow === 6) r.w6++;
    else r.d6++;
    if (dow >= 5) {
      r.w5++;
      continue;
    }
    const short = source.short(d);
    if (short) r.sh++;
    worked(short ? 7 : 8);
  }
  r.h36 = tenth(r.h36);
  r.h24 = tenth(r.h24);
  return r;
}

/** Подсчёт по календарю; `noLunar` — без Орозо айт и Курман айт, как в приказе (прототип pcalLive). */
export function calendarLiveSource(view: CalendarView, noLunar: boolean): CalendarCountSource {
  return {
    holiday: (d) => {
      const name = view.holiday(d);
      return !!name && !view.mark(d)?.o && !(noLunar && isLunarHoliday(name));
    },
    decided: (d) => !!view.mark(d)?.o && !!view.holiday(d),
    workday: (d) => view.kind(d) === 'work',
    short: (d) => !!view.mark(d)?.s,
  };
}

const NORM_SHOWN = ['d5', 'w5', 'd6', 'w6', 'h40', 'h36', 'h24'] as const;

/** 12 месяцев года; `fromOrder` — числа из приказа, если они есть (прототип pcalMonths). */
export function calendarMonths(
  view: CalendarView,
  year: number,
  fromOrder: boolean,
): CalendarCount[] {
  const norm = fromOrder ? view.info(year)?.norm : null;
  const source = calendarLiveSource(view, fromOrder);
  return Array.from({ length: 12 }, (_, i) => {
    const r = calendarCount(calendarMonthDays(year, i + 1), source);
    for (const k of NORM_SHOWN) r[k] = norm?.[k]?.[i] ?? r[k];
    return r;
  });
}

/** Сумма месяцев (квартал, год; прототип pcalSum). */
export function calendarSum(months: readonly CalendarCount[]): CalendarCount {
  return Object.fromEntries(
    CALENDAR_COUNT_KEYS.map((k) => [k, tenth(months.reduce((s, m) => s + m[k], 0))]),
  ) as CalendarCount;
}

/** Предел «Рабочих дней между датами» — четыре года. */
export const CALENDAR_RANGE_MAX = 1500;

/** Дни с `from` по `to` включительно. */
export const calendarRangeDays = (from: IsoDate, count: number): IsoDate[] =>
  Array.from({ length: count }, (_, i) => addDays(from, i));

export interface CalendarSpecialDay {
  date: IsoDate;
  kind: CalendarViewKind;
  name: string;
}

/** Особые дни года — всё, что отличается от обычной недели (прототип pcalSpecial). */
export function calendarSpecialDays(view: CalendarView, year: number): CalendarSpecialDay[] {
  return calendarYearDays(year).flatMap((date) => {
    const kind = view.kind(date);
    if (kind === 'std' || (kind === 'wk' && !view.mark(date))) return [];
    return [{ date, kind, name: view.name(date) }];
  });
}

/** Номер недели по ISO (прототип calIsoWeek): неделя с четвергом этого года. */
export function isoWeekNumber(date: IsoDate): number {
  const thursday = addDays(date, 3 - weekdayMondayFirst(date));
  const first = `${thursday.slice(0, 4)}-01-01`;
  const days =
    (Date.parse(`${thursday}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000;
  return Math.floor(days / 7) + 1;
}

/* ───────────── Правка ───────────── */

/** Год без загруженного файла: сюда попадают отметки, поставленные вручную. */
export const emptyCalendarYear = (year: number): CalendarYearInfo => ({
  year,
  orderNo: '',
  orderDate: null,
  replaces: '',
  fileName: '',
  note: '',
  marks: {},
  norm: null,
  averages: null,
  loaded: false,
});

/** Записи и годы как изменяемые словари; `state` обратно — по порядку. */
export function calendarDraft(state: CalendarState) {
  const entries = new Map(state.entries.map((e) => [e.day, e]));
  const years = new Map(state.years.map((y) => [y.year, { ...y, marks: { ...y.marks } }]));
  return {
    entries,
    years,
    setHoliday(day: string, name: string) {
      entries.set(day, { day, kind: calendarKindOf(name, false), name });
    },
    state: (): CalendarState => ({
      entries: [...entries.values()].sort((a, b) => (a.day < b.day ? -1 : 1)),
      years: [...years.values()].sort((a, b) => a.year - b.year),
    }),
  };
}

export type CalendarPutProblem = 'date_year' | 'not_saturday' | 'name_required';

/** Проверки окна «Изменить день календаря»: год, рабочая суббота, название. */
export function calendarPutProblems(
  input: { date: string; kind: CalendarEditKind; name: string },
  years: readonly [number, number],
): CalendarPutProblem[] {
  const dated = isIsoDate(input.date);
  const problems: CalendarPutProblem[] = [];
  if (!dated || !years.includes(Number(input.date.slice(0, 4)))) problems.push('date_year');
  if (input.kind === 'work' && dated && weekdayMondayFirst(input.date) !== 5)
    problems.push('not_saturday');
  if (calendarNeedsName(input.kind) && !input.name.trim()) problems.push('name_required');
  return problems;
}

/**
 * Записать вид дня (прототип pcalPut): только на эту дату. Праздник «каждый год», отменённый на одну
 * дату, — запись с пустым названием: другие годы не меняются.
 */
export function calendarPut(
  state: CalendarState,
  date: IsoDate,
  kind: CalendarEditKind,
  rawName: string,
): CalendarState {
  const draft = calendarDraft(state);
  const year = Number(date.slice(0, 4));
  const name = rawName.trim();
  const yearly = draft.entries.get(date.slice(5))?.name ?? '';
  let info = draft.years.get(year);
  if (!info && (kind === 'short' || kind === 'sth' || kind === 'off')) {
    info = emptyCalendarYear(year);
    draft.years.set(year, info);
  }
  const wasState = !!info?.marks[date]?.h;
  if (info) delete info.marks[date];
  draft.entries.delete(date);
  if (kind === 'hol' || kind === 'mov' || kind === 'off') {
    const full = kind === 'mov' && !/^Перенос/.test(name) ? `Перенос: ${name}` : name;
    if (kind !== 'hol' || yearly !== full) draft.setHoliday(date, full);
    if (kind === 'off') info!.marks[date] = { n: name, o: 1 };
    else if (wasState) info!.marks[date] = { n: name, h: 1 };
    return draft.state();
  }
  if (kind === 'work') draft.entries.set(date, { day: date, kind: 'workday', name: '' });
  else if (yearly) draft.setHoliday(date, '');
  if (kind === 'short') info!.marks[date] = { n: name, s: 1, ...(wasState ? { h: 1 } : {}) };
  if (kind === 'sth') info!.marks[date] = { n: name, h: 1 };
  return draft.state();
}

/** Что показать в окне правки у дня: выходной по дню недели — по его отметке (прототип load). */
export function calendarEditKindOf(view: CalendarView, date: IsoDate): CalendarEditKind {
  const kind = view.kind(date);
  if (kind !== 'wk') return kind;
  const mark = view.mark(date);
  return mark?.s ? 'short' : mark?.h ? 'sth' : 'std';
}

/** Чем отличаются записи календаря двух состояний — что вставить, изменить и удалить. */
export function calendarEntryChanges(before: CalendarState, after: CalendarState) {
  const was = new Map(before.entries.map((e) => [e.day, e]));
  const now = new Map(after.entries.map((e) => [e.day, e]));
  return {
    removed: before.entries.filter((e) => !isEveryYear(e.day) && !now.has(e.day)),
    added: after.entries.filter((e) => !was.has(e.day)),
    changed: after.entries.filter((e) => {
      const old = was.get(e.day);
      return old && (old.kind !== e.kind || old.name !== e.name);
    }),
  };
}
