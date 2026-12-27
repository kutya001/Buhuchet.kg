import {
  calendarGrid,
  calFiltersDefault,
  CAL_COUNT_KEYS,
  CAL_PLACE_ON,
  calMonthGrid,
  calPeriod,
  calViewRange,
  calWeekStart,
  addDays,
  isWorkingDay,
  holidayName,
  lastDayOf,
  monthOf,
  pluralForm,
  productionCalendar,
  weekdayMondayFirst,
  type CalCountKey,
  type CalCounts,
  type CalFilters,
  type CalInput,
  type CalKind,
  type CalPlace,
  type CalState,
  type CalView,
  type IsoDate,
  type ProductionCalendar,
  type UiTextKey,
} from '@buhuchet/domain';
import type { CalendarData, ProductionCalendarYear } from '@buhuchet/shared';
import type { Translate } from '../l10n/translate';

/*
 * Чистые правила экрана календаря (прототип modules/calendar.js): подписи периода, числа клеток
 * словами, чипы фильтров, какой период спросить у сервера и производственный календарь из ответа API.
 * События, сетку и числа считает `@buhuchet/domain` (calendar/events.ts, calendar/view.ts).
 */

/** Цвет вида события (прототип `CAL_K[k].color`); «Просрочено» — красный. */
export type CalColor = 'red' | 'yellow' | 'faint' | 'purple' | 'blue' | 'green' | 'orange';

export const CAL_KIND_COLOR: Readonly<Record<CalKind, CalColor>> = {
  due: 'yellow',
  fc: 'faint',
  pay: 'purple',
  task: 'blue',
  ser: 'faint',
  done: 'green',
  tdone: 'green',
};

/** Значок вида события (прототип `CAL_K[k].icon`). */
export const CAL_KIND_ICON = {
  due: 'send',
  fc: 'file',
  pay: 'coins',
  task: 'task',
  ser: 'repeat',
  done: 'check',
  tdone: 'ok',
} as const satisfies Record<CalKind, string>;

/** Фон точки и полосы по цвету (классы темы). */
export const DOT_CLASS: Readonly<Record<CalColor, string>> = {
  red: 'bg-danger',
  yellow: 'bg-warn',
  green: 'bg-ok',
  purple: 'bg-violet',
  blue: 'bg-info',
  orange: 'bg-caution',
  faint: 'bg-transparent shadow-[inset_0_0_0_1.5px_var(--color-faint)]',
};

/** Метка `Pill` по цвету (у `faint` — пунктир, как `.pill.cal-fc`). */
export const PILL_TONE = {
  red: 'bad',
  yellow: 'warn',
  green: 'ok',
  purple: 'violet',
  blue: 'info',
  orange: 'caution',
  faint: 'plain',
} as const satisfies Record<CalColor, string>;

/** Полоса слева у строки дня (`.cchip.<цвет>`). */
export const CHIP_BORDER: Readonly<Record<CalColor, string>> = {
  red: 'border-l-danger',
  yellow: 'border-l-warn',
  green: 'border-l-ok',
  purple: 'border-l-violet',
  blue: 'border-l-info',
  orange: 'border-l-caution',
  faint: 'border-l-faint border-dashed',
};

export const countKind = (k: CalCountKey) => k.replace('!', '') as CalKind;
export const countColor = (k: CalCountKey): CalColor =>
  k.endsWith('!') ? 'red' : CAL_KIND_COLOR[countKind(k)];

/** «3 к сдаче», «2 задачи», «≈ 4 прогноз» (прототип `calPills`). */
export function countText(t: Translate, k: CalCountKey, n: number): string {
  const kind = countKind(k);
  if (kind === 'pay' || kind === 'task' || kind === 'ser')
    return t(`cal.n.${kind}.${pluralForm(n)}` as UiTextKey, { n });
  return t(`cal.n.${kind}` as UiTextKey, { n });
}

/** Числа клетки по порядку прототипа, только ненулевые. */
export const countList = (c: CalCounts): { key: CalCountKey; n: number }[] =>
  CAL_COUNT_KEYS.filter((k) => c[k]).map((key) => ({ key, n: c[key]! }));

export const countTotal = (c: CalCounts) => countList(c).reduce((a, x) => a + x.n, 0);

/* ── Подписи периода ── */

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** «Октябрь 2026» (прототип `ymLabel` с заглавной). */
export const monthTitle = (t: Translate, m: string) =>
  `${t(`report.month.${Number(m.slice(5, 7))}` as UiTextKey)} ${m.slice(0, 4)}`;

/** «19 октября». */
export const dayMonth = (t: Translate, d: IsoDate) =>
  t('cal.dm', {
    d: Number(d.slice(8, 10)),
    month: t(`rule.month_gen.${Number(d.slice(5, 7))}` as UiTextKey),
  });

/** «Понедельник, 19 октября» (прототип `calDayTitle`). */
export const dayTitle = (t: Translate, d: IsoDate) =>
  t('cal.dow_dm', {
    dow: cap(t(`pdicts.cal.dow.${weekdayMondayFirst(d)}` as UiTextKey)),
    d: Number(d.slice(8, 10)),
    month: t(`rule.month_gen.${Number(d.slice(5, 7))}` as UiTextKey),
  });

/** Короткий день недели «Пн» по номеру с понедельника (0–6). */
export const dowShort = (t: Translate, i: number) => t(`report.cal.dow.${i + 1}` as UiTextKey);

/** Подпись периода (прототип `calRangeLabel`): день, целый месяц или «19 октября — 25 октября». */
export function rangeLabel(t: Translate, a: IsoDate, b: IsoDate): string {
  if (a === b) return dayTitle(t, a);
  if (monthOf(a) === monthOf(b) && a.slice(8) === '01' && b === lastDayOf(monthOf(a)))
    return monthTitle(t, monthOf(a));
  return t('cal.range', { from: dayMonth(t, a), to: dayMonth(t, b) });
}

/** Заголовок шапки (прототип `calRender`): месяц, неделя с годом, день с годом. */
export function viewTitle(t: Translate, st: Pick<CalState, 'view' | 'anchor'>): string {
  const r = calViewRange(st.view, st.anchor);
  if (st.view === 'week') return `${rangeLabel(t, r.from, r.to)} ${r.to.slice(0, 4)}`;
  if (st.view === 'day') return `${dayTitle(t, st.anchor)} ${st.anchor.slice(0, 4)}`;
  return monthTitle(t, monthOf(st.anchor));
}

/**
 * Какие дни спросить у сервера: у месяца и «Списка» — вся сетка месяца (6 недель, туда же попадают
 * срез недели и полоса недели телефона), у недели и дня — они сами.
 */
export function fetchRange(st: Pick<CalState, 'view' | 'anchor'>): { from: IsoDate; to: IsoDate } {
  if (st.view === 'month' || st.view === 'list') return calMonthGrid(monthOf(st.anchor));
  return calViewRange(st.view, st.anchor);
}

type DayRange = { from: IsoDate; to: IsoDate };

/**
 * Что спросить у сервера сверх сетки (прототип считает события по всем данным): срез или период
 * «Статистики» (быстрый срез «Месяц» в виде «Неделя») и сегодняшний день — «Сегодня и
 * просроченное» сбоку «Главной» остаётся и после листания на другой месяц. Каждый период не длиннее
 * месяца, поэтому укладывается в предел сервера.
 */
export function extraRanges(st: CalState, today: IsoDate, main: DayRange): DayRange[] {
  const p = calPeriod(st);
  const want: DayRange[] = [{ from: p.from, to: p.to }];
  if (!st.sel) want.push({ from: today, to: today });
  const out: DayRange[] = [];
  for (const r of want) {
    const inside = r.from >= main.from && r.to <= main.to;
    if (!inside && !out.some((o) => o.from === r.from && o.to === r.to)) out.push(r);
  }
  return out;
}

const uniqBy = <T>(rows: readonly T[], key: (x: T) => string) => {
  const seen = new Set<string>();
  return rows.filter((x) => {
    const k = key(x);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

/** Ответы сетки и добавочных периодов — одним набором, без повторов одной записи. */
export function mergeCalendarData(
  main: CalendarData,
  extra: readonly CalendarData[],
): CalendarData {
  if (!extra.length) return main;
  const all = [main, ...extra];
  return {
    ...main,
    reports: uniqBy(
      all.flatMap((d) => d.reports),
      (x) => x.id,
    ),
    forecast: uniqBy(
      all.flatMap((d) => d.forecast),
      (x) => `${x.contractorId}:${x.typeCode}:${x.periodStart}`,
    ),
    tasks: uniqBy(
      all.flatMap((d) => d.tasks),
      (x) => x.id,
    ),
    series: uniqBy(
      all.flatMap((d) => d.series),
      (x) => x.id,
    ),
  };
}

/** Дни сетки месяца с понедельника: 6 недель или одна неделя (телефон со срезом). */
export function monthCells(
  st: Pick<CalState, 'anchor' | 'sel'>,
  oneWeek: boolean,
): { start: IsoDate; weeks: number } {
  if (oneWeek && st.sel) return { start: calWeekStart(st.sel.from), weeks: 1 };
  return { start: calendarGrid(monthOf(st.anchor))[0]!, weeks: 6 };
}

/** Даты недели с понедельника. */
export const weekDays = (start: IsoDate) => Array.from({ length: 7 }, (_, i) => addDays(start, i));

/* ── Производственный календарь из ответа API ── */

export function prodCalendarOf(years: readonly (ProductionCalendarYear | undefined)[]) {
  return productionCalendar(
    years.flatMap((y) => y?.days ?? []).map((d) => ({ day: d.date, kind: d.kind, name: d.name })),
  );
}

/** День по календарю КР: рабочий, праздник, рабочая суббота (прототип `isWorking`, `holidayName`). */
export function dayFacts(cal: ProductionCalendar, d: IsoDate, hol: boolean) {
  const working = isWorkingDay(cal, d);
  const holiday = holidayName(cal, d);
  return {
    working,
    holiday: hol ? holiday : '',
    workSat: hol && cal.workingSaturdays.has(d),
  };
}

/* ── Входы домена из ответа API ── */

export const calInputOf = (d: CalendarData): CalInput => ({
  reports: d.reports,
  tasks: d.tasks,
  series: d.series,
  forecast: d.forecast,
  taxpay: d.taxpay,
});

/** Названия для строк недели и списка: короткое имя вида отчёта, задача и повтор по номеру. */
export interface CalLookups {
  typeShort: ReadonlyMap<string, string>;
  task: ReadonlyMap<string, CalendarData['tasks'][number]>;
  seriesTitle: ReadonlyMap<string, string>;
}

export function calLookups(d: CalendarData | undefined): CalLookups {
  const typeShort = new Map<string, string>();
  for (const x of [...(d?.reports ?? []), ...(d?.forecast ?? [])])
    typeShort.set(x.typeCode, x.typeShort);
  for (const o of d?.options.reportTypes ?? [])
    if (!typeShort.has(o.id)) typeShort.set(o.id, o.name);
  return {
    typeShort,
    task: new Map((d?.tasks ?? []).map((x) => [x.id, x])),
    seriesTitle: new Map((d?.series ?? []).map((x) => [x.id, x.title])),
  };
}

export const calViewOf = (
  place: CalPlace,
  st: Pick<CalState, 'f' | 'grp'>,
  me: string,
  today: IsoDate,
  /** Кого вошедший сегодня замещает: «Только моё» показывает и их дела. */
  acting: readonly string[] = [],
): CalView => ({ place, filters: st.f, grp: st.grp, me, acting, today });

/* ── Чипы фильтров над календарём (прототип `calChips`) ── */

type Options = CalendarData['options'];
const nameIn = (list: Options[keyof Options], id: string) => list.find((o) => o.id === id)?.name;

export function filterChips(t: Translate, place: CalPlace, f: CalFilters, o: Options): string[] {
  if (calFiltersDefault(place, f)) return [];
  const on = CAL_PLACE_ON[place];
  const kindName = (k: CalKind) => t(`cal.kind.${k}` as UiTextKey).toLowerCase();
  const off = on.filter((k) => !f.kinds.includes(k));
  const add = f.kinds.filter((k) => !on.includes(k));
  const out: string[] = [];
  if (off.length) out.push(t('cal.chip.off', { list: off.map(kindName).join(', ') }));
  if (add.length) out.push(t('cal.chip.add', { list: add.map(kindName).join(', ') }));
  if (f.who === 'mine') out.push(t(place === 'task' ? 'cal.chip.mine_task' : 'cal.chip.mine'));
  if (f.who === 'byme') out.push(t('cal.chip.byme'));
  if (f.emp)
    out.push(
      t(place === 'task' ? 'cal.chip.exec' : 'cal.chip.emp', {
        name: nameIn(o.employees, f.emp) ?? '',
      }),
    );
  if (f.cp)
    out.push(
      t('cal.chip.cp', {
        name: f.cp === 'gen' ? t('cal.general') : (nameIn(o.contractors, f.cp) ?? ''),
      }),
    );
  if (f.rt) out.push(t('cal.chip.rt', { name: nameIn(o.reportTypes, f.rt) ?? f.rt }));
  if (f.cat) out.push(t('cal.chip.cat', { name: nameIn(o.categories, f.cat) ?? f.cat }));
  if (f.over) out.push(t('cal.chip.over'));
  return out;
}

/** Строка «нет ответственного», если имени нет. */
export const whoText = (t: Translate, name: string | null) => name || t('cal.row.no_resp');
