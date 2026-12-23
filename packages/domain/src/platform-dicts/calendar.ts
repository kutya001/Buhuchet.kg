import { addDays, isIsoDate, weekdayMondayFirst, type IsoDate } from '../common/dates';

/**
 * Производственный календарь КР (ТЗ «Справочники платформы» → «Производственный календарь»; прототип
 * core/reference.js: holidayName, isWorking, shiftWork; admin/platform-dicts-edit.js: holidayRows).
 * Запись календаря — день с названием:
 * - `holiday` — праздник; ключ `MM-DD` — каждый год (государственный праздник по закону), `YYYY-MM-DD` —
 *   только в этом году (плавающие Орозо айт и Курман айт);
 * - `transfer` — нерабочий день по переносу Кабинета министров (только в этом году);
 * - `workday` — перенесённая рабочая суббота (только в этом году).
 * Праздник с датой и пустым названием отменяет праздник «каждый год» на эту дату (доработки 23.12.2026).
 */
export const CALENDAR_DAY_KINDS = ['holiday', 'transfer', 'workday'] as const;
export type CalendarDayKind = (typeof CALENDAR_DAY_KINDS)[number];

export interface CalendarEntry {
  /** `MM-DD` — каждый год, `YYYY-MM-DD` — только этот день. */
  day: string;
  kind: CalendarDayKind;
  name: string;
}

/** День календаря конкретного года (вкладка «Календарь» и метод API). */
export interface CalendarDay {
  date: IsoDate;
  kind: CalendarDayKind;
  name: string;
  /** Праздник повторяется каждый год (ключ `MM-DD`). */
  everyYear: boolean;
}

const MONTH_DAY = /^(\d{2})-(\d{2})$/;

/** Ключ записи календаря: `MM-DD` (существующий день, 29 февраля можно) или дата `YYYY-MM-DD`. */
export function isCalendarDay(day: string): boolean {
  const m = MONTH_DAY.exec(day);
  return m ? isIsoDate(`2024-${day}`) : isIsoDate(day);
}

/** Запись повторяется каждый год. */
export const isEveryYear = (day: string): boolean => MONTH_DAY.test(day);

/** Запись «на эту дату праздника «каждый год» нет»: праздник с датой и без названия. */
export const isCancelledHoliday = (entry: CalendarEntry): boolean =>
  entry.kind === 'holiday' && !entry.name.trim() && !isEveryYear(entry.day);

/**
 * Что не так с записью календаря (для наполнения и будущей загрузки из Excel): ключ, вид и название.
 * Каждый год повторяется только праздник; у рабочей субботы — суббота.
 */
export function calendarEntryProblem(entry: CalendarEntry): string | null {
  if (!isCalendarDay(entry.day)) return `«${entry.day}» — не дата`;
  if (!CALENDAR_DAY_KINDS.includes(entry.kind)) return `«${entry.kind}» — неизвестный вид дня`;
  if (isEveryYear(entry.day) && entry.kind !== 'holiday')
    return `${entry.day}: каждый год повторяется только праздник`;
  if (entry.kind === 'workday' && weekdayMondayFirst(entry.day) !== 5)
    return `${entry.day}: рабочая суббота — не суббота`;
  if (entry.kind !== 'workday' && !entry.name.trim() && !isCancelledHoliday(entry))
    return `${entry.day}: нет названия`;
  return null;
}

/**
 * Вид дня по записи прототипа: рабочая суббота — из списка `workingSaturdays`, перенос — название
 * начинается с «Перенос» (прототип holidayRows), остальное — праздник.
 */
export function calendarKindOf(name: string, workingSaturday: boolean): CalendarDayKind {
  if (workingSaturday) return 'workday';
  return /^Перенос/.test(name) ? 'transfer' : 'holiday';
}

export interface ProductionCalendar {
  /** Нерабочие дни: ключ `MM-DD` или `YYYY-MM-DD` → название. */
  readonly offDays: ReadonlyMap<string, string>;
  readonly workingSaturdays: ReadonlySet<IsoDate>;
}

export function productionCalendar(entries: readonly CalendarEntry[]): ProductionCalendar {
  const offDays = new Map<string, string>();
  const workingSaturdays = new Set<IsoDate>();
  for (const e of entries) {
    if (e.kind === 'workday') workingSaturdays.add(e.day);
    else offDays.set(e.day, e.name);
  }
  return { offDays, workingSaturdays };
}

/** Название праздника или переноса; дата года важнее праздника «каждый год». Рабочий день — ''. */
export function holidayName(calendar: ProductionCalendar, date: IsoDate): string {
  return calendar.offDays.get(date) ?? calendar.offDays.get(date.slice(5)) ?? '';
}

/**
 * Рабочий ли день: рабочая суббота — рабочий; суббота и воскресенье — нет; праздник и перенос — нет.
 */
export function isWorkingDay(calendar: ProductionCalendar, date: IsoDate): boolean {
  if (calendar.workingSaturdays.has(date)) return true;
  if (weekdayMondayFirst(date) >= 5) return false;
  return !holidayName(calendar, date);
}

/** Сколько дней подряд срок может сдвигаться: как в прототипе (shiftWork), нерабочих дней больше не бывает. */
const MAX_SHIFT_DAYS = 20;

/**
 * Срок на нерабочем дне сдвигается на следующий день и так далее, пока не попадёт на рабочий день по
 * календарю; правило «суббота → понедельник» не используется, рабочая суббота — рабочий день (ТЗ).
 */
export function nextWorkingDay(calendar: ProductionCalendar, date: IsoDate): IsoDate {
  let day = date;
  for (let n = 0; n < MAX_SHIFT_DAYS && !isWorkingDay(calendar, day); n++) day = addDays(day, 1);
  return day;
}

/**
 * Дни календаря года по дате: праздники «каждый год» на этот год и записи этого года. Праздник «каждый
 * год» уступает записи на ту же дату; отменённый на дату — в список не попадает (прототип holidayRows).
 */
export function calendarYear(entries: readonly CalendarEntry[], year: number): CalendarDay[] {
  const y = String(year).padStart(4, '0');
  const exact = new Set(entries.filter((e) => e.kind !== 'workday').map((e) => e.day));
  return entries
    .flatMap((e): CalendarDay[] => {
      const everyYear = isEveryYear(e.day);
      const date = everyYear ? `${y}-${e.day}` : e.day;
      if (isCancelledHoliday(e) || (everyYear && exact.has(date))) return [];
      // 29 февраля «каждый год» в невисокосном году не наступает.
      if (!date.startsWith(`${y}-`) || !isIsoDate(date)) return [];
      return [{ date, kind: e.kind, name: e.name, everyYear }];
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind < b.kind ? -1 : 1));
}

/* ───────────── Админка → «Справочники платформы» → «Календарь» (задача 2.36) ───────────── */

/** Годы вкладки «Календарь»: текущий по Бишкеку и следующий (прототип: holidayRows(y) и holidayRows(y + 1)). */
export function calendarAdminYears(today: IsoDate): readonly [number, number] {
  const year = Number(today.slice(0, 4));
  return [year, year + 1];
}

/** День, который «Календарь на следующий год копированием» перенесёт на год вперёд. */
export interface CalendarCopyItem {
  from: IsoDate;
  to: IsoDate;
  kind: CalendarDayKind;
  name: string;
}

// ОТКЛОНЕНИЕ: docs/deviations.md#Д-5
/**
 * Что скопировать из года `year` в следующий (прототип calCopyDlg): праздники «каждый год» уже есть в
 * следующем году, копируются записи «только в этом году» — переносы и плавающие праздники — на ту же
 * дату следующего года, чтобы потом поправить даты. Не копируются: рабочая суббота, если та же дата
 * следующего года — не суббота (а так всегда: год сдвигает день недели); день, дата которого в
 * следующем году уже есть в календаре (одна запись на дату; прототип сверял дату с типом); 29 февраля
 * в невисокосный год.
 */
export function calendarCopyPlan(
  entries: readonly CalendarEntry[],
  year: number,
): CalendarCopyItem[] {
  const taken = new Set([
    ...calendarYear(entries, year + 1).map((d) => d.date),
    ...entries.map((e) => e.day),
  ]);
  return calendarYear(entries, year)
    .filter((d) => !d.everyYear)
    .map((d) => ({ from: d.date, to: `${year + 1}${d.date.slice(4)}`, kind: d.kind, name: d.name }))
    .filter(
      (x) =>
        isIsoDate(x.to) &&
        !taken.has(x.to) &&
        (x.kind !== 'workday' || weekdayMondayFirst(x.to) === 5),
    );
}
