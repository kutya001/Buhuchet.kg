import { addDays, weekdayMondayFirst, type IsoDate } from '../common/dates';
import { isEveryYear } from './calendar';
import {
  CALENDAR_NORM_KEYS,
  calendarCount,
  calendarDraft,
  calendarMonthDays,
  calendarView,
  calendarYearDays,
  emptyCalendarYear,
  isLunarHoliday,
  type CalendarAverages,
  type CalendarCount,
  type CalendarMark,
  type CalendarNorm,
  type CalendarNormKey,
  type CalendarState,
  type CalendarViewKind,
} from './calendar-year';

/*
 * «Загрузить файл года» (доработки 23.12.2026, П5; прототип pcalParse, pcalDiff, pcalApply): из текста
 * приказа Министерства труда — праздники, сокращённые дни, выходные по решению и таблица нормы. PDF
 * превращает в текст браузер; сервер получает только текст и разбирает его этой же функцией сам.
 */

/** Предел текста приказа: в приложениях обоих приказов — до 60 тысяч знаков. */
export const CALENDAR_TEXT_MAX = 200_000;
export const CALENDAR_ORDER_NO_MAX = 20;
export const CALENDAR_FILE_NAME_MAX = 200;

/** Предупреждения предпросмотра: загрузить всё равно можно. */
export type CalendarFileWarning =
  | { code: 'no_short' }
  | { code: 'transfers' }
  | { code: 'no_norm' }
  /** Итоги таблицы не сходятся с месяцами: строки. */
  | { code: 'norm_totals'; keys: CalendarNormKey[] }
  /** Рабочие дни по списку праздников и по таблице расходятся: месяц, по списку, в таблице. */
  | { code: 'days_mismatch'; months: { month: number; list: number; table: number }[] };

export interface CalendarFile {
  year: number;
  orderNo: string;
  orderDate: IsoDate | null;
  replaces: string;
  averages: CalendarAverages | null;
  /** Государственные праздники, нерабочие праздничные дни, выходные по решению: дата → название. */
  state: Record<IsoDate, string>;
  holidays: Record<IsoDate, string>;
  decided: Record<IsoDate, string>;
  short: IsoDate[];
  norm: CalendarNorm | null;
  note: string;
  /** Подсчёт по списку праздников файла — 12 месяцев. */
  counted: CalendarCount[];
  warnings: CalendarFileWarning[];
}

export type CalendarFileError =
  { code: 'scan' } | { code: 'not_calendar' } | { code: 'no_holidays'; year: number };

export type CalendarFileResult =
  { ok: true; file: CalendarFile } | { ok: false; error: CalendarFileError };

const MONTHS_GEN = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];
const MONTHS_NOM = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь',
];
const MONTH_RX = `(${MONTHS_GEN.join('|')})`;
// Разделитель обязателен, а чисел в перечислении — не больше, чем бывает дней в месяце (с запасом): иначе
// длинный ряд цифр разбирался бы перебором.
const DAYS_RX = '(?<!\\d)(\\d{1,2}(?:(?:\\s*,\\s*|\\s+и\\s+|\\s*[-–]\\s*)\\d{1,2}){0,40})';

const pad = (n: number) => String(n).padStart(2, '0');
const monthNo = (name: string) => MONTHS_GEN.indexOf(name.toLowerCase()) + 1;

/** Дата года; такого числа в месяце нет — `null`. */
function dayOf(year: number, month: number, day: number): IsoDate | null {
  return calendarMonthDays(year, month)[day - 1] ?? null;
}

const capital = (raw: string) => {
  const s = raw.replace(/\s+/g, ' ').replace(/[«»*]/g, '').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** «1, 2 и 5 января – название» → даты; диапазон «1–7 января» раскрывается (прототип pcalDates). */
function datesOf(year: number, text: string, named: boolean): Record<IsoDate, string> {
  const found: Record<IsoDate, string> = {};
  const re = new RegExp(
    `${DAYS_RX}\\s*[-–]?\\s*${MONTH_RX}${named ? '\\s*[–—-]\\s*([^;.]+)' : ''}`,
    'gi',
  );
  for (const m of text.matchAll(re)) {
    const month = monthNo(m[2]!);
    const name = named ? capital(m[3]!.replace(/\s+явля(ют|ет)ся.*$/i, '')) : '';
    for (const part of m[1]!.split(/,|\sи\s/)) {
      const range = part
        .trim()
        .split(/\s*[-–]\s*/)
        .filter(Boolean)
        .map(Number);
      const from = range[0];
      if (from === undefined) continue;
      for (let i = from; i <= (range[1] ?? from); i++) {
        const date = dayOf(year, month, i);
        if (date) found[date] = name;
      }
    }
  }
  return found;
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.06;
const sumOf = (a: readonly number[]) => a.reduce((s, x) => s + x, 0);

/** Строка таблицы нормы — 17 чисел: по три месяца и квартал, последним — год. */
function normRow(numbers: readonly number[]) {
  const quarters = [0, 1, 2, 3].map((q) => numbers.slice(q * 4, q * 4 + 4));
  return {
    months: quarters.flatMap((q) => q.slice(0, 3)),
    total: numbers[16]!,
    ok:
      quarters.every((q) => near(sumOf(q.slice(0, 3)), q[3]!)) &&
      near(sumOf(quarters.map((q) => q[3]!)), numbers[16]!),
  };
}

/** Разобрать текст приказа (прототип pcalParse). */
export function parseCalendarFile(raw: string): CalendarFileResult {
  const text = raw
    .split('\n')
    .filter((l) => !/Powered by TCPDF|Кол койгон/.test(l))
    .join('\n')
    .replace(/\s+/g, ' ');
  const head = /Производственный календарь на (\d{4}) год/i.exec(text);
  if (!head) {
    return { ok: false, error: { code: raw.trim().length < 200 ? 'scan' : 'not_calendar' } };
  }
  const year = Number(head[1]);
  const warnings: CalendarFileWarning[] = [];

  let orderNo = '';
  let orderDate: IsoDate | null = null;
  const signed =
    /№\s*(\d+)\s*,\s*(\d\d)\.(\d\d)\.(\d{4})\s+Кол койгон|Кол койгон[^\n№]*№\s*(\d+)\s*,\s*(\d\d)\.(\d\d)\.(\d{4})/.exec(
      raw.replace(/\n/g, ' '),
    );
  if (signed) {
    const [no, d, m, y] = signed[1] ? signed.slice(1, 5) : signed.slice(5, 9);
    orderNo = no!.slice(0, CALENDAR_ORDER_NO_MAX);
    const month = Number(m);
    orderDate = month >= 1 && month <= 12 ? dayOf(Number(y), month, Number(d)) : null;
  }
  const cancels = new RegExp(
    `Отменить приказ[^№]*№\\s*(\\d+)\\s+от\\s+(\\d{1,2})\\s+${MONTH_RX}\\s+(\\d{4})`,
    'i',
  ).exec(text);
  const replaces = cancels
    ? `№ ${cancels[1]} от ${pad(Number(cancels[2]))}.${pad(monthNo(cancels[3]!))}.${cancels[4]}`
    : '';

  const averages: CalendarAverages = {};
  for (const x of text.matchAll(/при (40|36|24)-часовой рабочей неделе\s*[–-]\s*([\d,]+)/g)) {
    const value = Number(x[2]!.replace(',', '.'));
    if (Number.isFinite(value)) averages[`h${x[1]}` as keyof CalendarAverages] = value;
  }

  const segment = (from: RegExp, to: RegExp) => {
    const at = text.search(from);
    if (at < 0) return '';
    const rest = text.slice(at);
    const end = rest.slice(5).search(to);
    return end < 0 ? rest.slice(0, 3000) : rest.slice(0, end + 5);
  };
  const state = datesOf(
    year,
    segment(/Государственны[а-я]+ праздничны[а-я]+ дн/i, /Нерабочие праздничные дни/i),
    true,
  );
  const holidays = datesOf(
    year,
    segment(/Нерабочие праздничные дни/i, /Предпраздничные сокращ/i).replace(
      /определяемые по лунному календарю, и /i,
      '; ',
    ),
    true,
  );
  const short = Object.keys(
    datesOf(
      year,
      segment(
        /Предпраздничные сокращ/i,
        /День голосования|Приложение|Норма рабочего|Примечание|является выходным/i,
      ),
      false,
    ),
  );
  const decided: Record<IsoDate, string> = {};
  for (const x of text.matchAll(
    new RegExp(`([^.;]{3,160}?)\\s(\\d{1,2})\\s+${MONTH_RX}\\s+явля(?:ется|ются) выходным`, 'gi'),
  )) {
    const date = dayOf(year, monthNo(x[3]!), Number(x[2]));
    if (date) decided[date] = capital(x[1]!);
  }
  if (!Object.keys(holidays).length) return { ok: false, error: { code: 'no_holidays', year } };
  if (!short.length) warnings.push({ code: 'no_short' });
  if (/перенос[а-я]*\s+(выходн|рабоч)|переносится\s+(выходн|рабоч|на)/i.test(text))
    warnings.push({ code: 'transfers' });

  // Норма: 10 строк по 17 чисел — 12 месяцев, 4 квартала и год.
  const table = segment(
    /Норма рабочего времени (на|в) \d{4}/i,
    /Примечание|жылга иш убакты|Кыргыз Республикасынын/i,
  );
  const rows = [...table.matchAll(/(?<![\d,-])(?:\d+(?:,\d+)?\s+){16}\d+(?:,\d+)?(?![\d,-])/g)]
    .slice(0, CALENDAR_NORM_KEYS.length)
    .map((x) => normRow(x[0].split(/\s+/).map((v) => Number(v.replace(',', '.')))));
  let norm: CalendarNorm | null = null;
  if (
    rows.length === CALENDAR_NORM_KEYS.length &&
    rows[CALENDAR_NORM_KEYS.indexOf('cal')]!.total === calendarYearDays(year).length
  ) {
    norm = Object.fromEntries(
      CALENDAR_NORM_KEYS.map((k, i) => [k, rows[i]!.months]),
    ) as CalendarNorm;
    const keys = CALENDAR_NORM_KEYS.filter((_, i) => !rows[i]!.ok);
    if (keys.length) warnings.push({ code: 'norm_totals', keys });
  } else {
    warnings.push({ code: 'no_norm' });
  }

  // Сверка списка праздников с таблицей: рабочие дни и часы каждого месяца.
  const shortDays = new Set(short);
  const counted = Array.from({ length: 12 }, (_, i) =>
    calendarCount(calendarMonthDays(year, i + 1), {
      holiday: (d) => d in holidays,
      decided: (d) => d in decided,
      workday: () => false,
      short: (d) => shortDays.has(d),
    }),
  );
  let note = '';
  if (norm) {
    const { d5, h40 } = norm;
    const months = counted.flatMap((r, i) =>
      r.d5 === d5[i] ? [] : [{ month: i + 1, list: r.d5, table: d5[i]! }],
    );
    if (months.length) warnings.push({ code: 'days_mismatch', months });
    const hours = counted.flatMap((r, i) =>
      r.d5 === d5[i] && r.h40 !== h40[i] ? [MONTHS_NOM[i]!] : [],
    );
    if (hours.length)
      note = `В приказе часы за ${hours.join(', ')} посчитаны без вычета часа за сокращённые дни.`;
  }
  return {
    ok: true,
    file: {
      year,
      orderNo,
      orderDate,
      replaces,
      averages: Object.keys(averages).length ? averages : null,
      state,
      holidays,
      decided,
      short,
      norm,
      note,
      counted,
      warnings,
    },
  };
}

export interface CalendarFileChange {
  date: IsoDate;
  from: CalendarViewKind;
  to: CalendarViewKind;
  name: string;
  /** Вид дня прежний, уточняется только отметка. */
  soft: boolean;
}

/**
 * Чем файл отличается от календаря (прототип pcalDiff). Орозо айт и Курман айт в файле без дат, поэтому
 * остаются как есть.
 */
export function calendarFileChanges(
  state: CalendarState,
  file: CalendarFile,
): CalendarFileChange[] {
  const view = calendarView(state);
  const short = new Set(file.short);
  return calendarYearDays(file.year).flatMap((date): CalendarFileChange[] => {
    if (isLunarHoliday(view.holiday(date)) && !(date in file.holidays)) return [];
    const from = view.kind(date);
    const to: CalendarViewKind =
      date in file.holidays
        ? 'hol'
        : date in file.decided
          ? 'off'
          : weekdayMondayFirst(date) >= 5
            ? 'wk'
            : short.has(date)
              ? 'short'
              : date in file.state
                ? 'sth'
                : 'std';
    if (from !== to) {
      const name = file.holidays[date] || file.decided[date] || file.state[date] || view.name(date);
      return [{ date, from, to, name, soft: false }];
    }
    const mark = view.mark(date);
    const same = !!mark?.s === short.has(date) && !!mark?.h === date in file.state;
    if (to === 'hol' || same) return [];
    const name = file.state[date] ?? 'Сокращённый день для шестидневной недели';
    return [{ date, from, to, name, soft: true }];
  });
}

function shortName(file: CalendarFile, date: IsoDate): string {
  const next = file.holidays[addDays(date, 1)];
  if (file.state[date]) return file.state[date];
  if (next) return `Перед праздником: ${next}`;
  return date.slice(5) === '12-31' ? 'Перед Новым годом' : 'Предпраздничный день';
}

/**
 * Записать год из файла (прототип pcalApply): прежние дни года, кроме Орозо айт и Курман айт,
 * заменяются; праздник «каждый год», которого в приказе нет, в этом году отменяется.
 */
export function applyCalendarFile(
  state: CalendarState,
  file: CalendarFile,
  fileName: string,
): CalendarState {
  const draft = calendarDraft(state);
  const prefix = `${file.year}-`;
  for (const e of state.entries) {
    if (isEveryYear(e.day) || !e.day.startsWith(prefix)) continue;
    if (e.kind === 'workday' || !isLunarHoliday(e.name) || e.day in file.holidays)
      draft.entries.delete(e.day);
  }
  const days = new Set(calendarYearDays(file.year));
  for (const e of state.entries) {
    const date = prefix + e.day;
    if (!isEveryYear(e.day) || !days.has(date)) continue;
    if (!(date in file.holidays) && !(date in file.decided) && !draft.entries.has(date))
      draft.setHoliday(date, '');
  }
  for (const [date, name] of Object.entries(file.holidays))
    if (!draft.entries.get(date.slice(5))?.name) draft.setHoliday(date, name);
  const marks: Record<IsoDate, CalendarMark> = {};
  for (const [date, name] of Object.entries(file.decided)) {
    draft.setHoliday(date, name);
    marks[date] = { n: name, o: 1 };
  }
  for (const [date, name] of Object.entries(file.state))
    if (!(date in file.holidays)) marks[date] = { n: name, h: 1 };
  for (const date of file.short)
    marks[date] = { n: shortName(file, date), s: 1, ...(date in file.state ? { h: 1 } : {}) };
  draft.years.set(file.year, {
    ...emptyCalendarYear(file.year),
    orderNo: file.orderNo,
    orderDate: file.orderDate,
    replaces: file.replaces,
    fileName,
    note: file.note,
    marks,
    norm: file.norm,
    averages: file.averages,
    loaded: true,
  });
  return draft.state();
}
