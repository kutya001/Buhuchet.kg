import { addDays, type IsoDate } from '../common/dates';
import { addMonths, lastDayOf, monthOf } from '../common/months';
import type { HomePlateTarget } from '../home/home';
import {
  CAL_GROUPS,
  CAL_PLACE_KINDS,
  CAL_WHO,
  calDefaultFilters,
  calFiltersDefault,
  calWeekStart,
  type CalFilters,
  type CalGroup,
  type CalKind,
  type CalPlace,
  type CalStatReportStatus,
  type CalWho,
} from './events';

/*
 * Вид календаря (прототип v172–v175 modules/calendar.js: `calState`, `calRender`, `calQuick`,
 * `calPeriod`, `calOpenList`): какой период показан, листание, быстрый срез, первоначальный вид и куда
 * ведут «Открыть списком» и чипы «Статистики». Вид, мини-кнопки, праздники и фильтры запоминаются для
 * пользователя и места (ТЗ «Доработки 29.11.2026: календарь», блок 7: «в настройках вида списков»).
 */

export const CAL_VIEWS = ['day', 'week', 'month', 'list'] as const;
export type CalViewKind = (typeof CAL_VIEWS)[number];

/** Сохранённый вид места (поле `cal` настроек вида `cal.<место>`). */
export interface CalSaved {
  view?: CalViewKind;
  grp?: CalGroup;
  hol?: boolean;
  f?: {
    kinds?: CalKind[];
    who?: CalWho;
    emp?: string | null;
    cp?: string | null;
    rt?: string | null;
    cat?: string | null;
    over?: boolean;
  };
}

/** Ключ настроек вида календаря места. */
export const CAL_VIEW_KEYS = ['cal.home', 'cal.rep', 'cal.task'] as const;
export type CalViewKey = (typeof CAL_VIEW_KEYS)[number];
export const calViewKey = (place: CalPlace): CalViewKey => `cal.${place}`;

/** Что запомнено и сейчас выбрано (прототип `st`): `sel` — срез, `noDef` — «Весь календарь» на «Главной». */
export interface CalState {
  view: CalViewKind;
  anchor: IsoDate;
  sel: { from: IsoDate; to: IsoDate } | null;
  full: boolean;
  noDef: boolean;
  grp: CalGroup;
  hol: boolean;
  f: CalFilters;
}

/**
 * Состояние из сохранённого (прототип `calState`): неизвестный вид — «Месяц», мини-кнопки — только на
 * «Главной», виды событий — только бывающие в месте.
 */
export function calStateOf(place: CalPlace, saved: CalSaved | undefined, today: IsoDate): CalState {
  const sv = saved ?? {};
  const def = calDefaultFilters(place);
  const f = sv.f ?? {};
  const kinds = (f.kinds ?? def.kinds).filter((k): k is CalKind =>
    (CAL_PLACE_KINDS[place] as readonly string[]).includes(k),
  );
  const who = (CAL_WHO as readonly string[]).includes(f.who ?? '')
    ? (f.who as CalFilters['who'])
    : 'all';
  return {
    view: (CAL_VIEWS as readonly string[]).includes(sv.view ?? '') ? sv.view! : 'month',
    anchor: today,
    sel: null,
    full: false,
    noDef: false,
    grp:
      place === 'home' && (CAL_GROUPS as readonly string[]).includes(sv.grp ?? '')
        ? sv.grp!
        : 'all',
    hol: sv.hol !== false,
    f: {
      kinds,
      who: place !== 'task' && who === 'byme' ? 'all' : who,
      emp: f.emp || null,
      cp: f.cp || null,
      rt: f.rt || null,
      cat: f.cat || null,
      over: f.over === true,
    },
  };
}

/** Что сохранить (прототип `calSave`): вид, фильтры, мини-кнопки, праздники. */
export const calSavedOf = (st: CalState): CalSaved => ({
  view: st.view,
  grp: st.grp,
  hol: st.hol,
  f: { ...st.f, kinds: [...st.f.kinds] },
});

/** Первоначальный вид (прототип `calIsInit`): месяц на текущем месяце, без среза, фильтров и «Весь календарь». */
export const calIsInit = (place: CalPlace, st: CalState, today: IsoDate): boolean =>
  st.view === 'month' &&
  monthOf(st.anchor) === monthOf(today) &&
  !st.sel &&
  !st.full &&
  !st.noDef &&
  calFiltersDefault(place, st.f) &&
  st.grp === 'all' &&
  st.hol;

/** «Сбросить» (прототип `data-creset`): месяц на сегодня, без среза, «Все», праздники, фильтры места. */
export const calReset = (place: CalPlace, today: IsoDate): CalState => ({
  view: 'month',
  anchor: today,
  sel: null,
  full: false,
  noDef: false,
  grp: 'all',
  hol: true,
  f: calDefaultFilters(place),
});

/** Период, который показывает вид (прототип `calRender`): месяц и «Список» — месяц якоря. */
export function calViewRange(view: CalViewKind, anchor: IsoDate): { from: IsoDate; to: IsoDate } {
  if (view === 'week') {
    const from = calWeekStart(anchor);
    return { from, to: addDays(from, 6) };
  }
  if (view === 'day') return { from: anchor, to: anchor };
  const m = monthOf(anchor);
  return { from: `${m}-01`, to: lastDayOf(m) };
}

/**
 * Стрелки «Назад» и «Вперёд» (прототип `data-cm`): 0 — «Сегодня»; месяц и «Список» — на месяц (на
 * текущий месяц — сегодняшним днём, иначе первым числом), неделя — на 7 дней, день — на день.
 */
export function calShift(
  view: CalViewKind,
  anchor: IsoDate,
  k: -1 | 0 | 1,
  today: IsoDate,
): IsoDate {
  if (k === 0) return today;
  if (view === 'month' || view === 'list') {
    const m = addMonths(monthOf(anchor), k);
    return m === monthOf(today) ? today : `${m}-01`;
  }
  return addDays(anchor, k * (view === 'week' ? 7 : 1));
}

/** Быстрый срез «Сегодня / Неделя / Месяц» (прототип `calQuick`). */
export function calQuick(k: 'd' | 'w' | 'm', today: IsoDate): { from: IsoDate; to: IsoDate } {
  if (k === 'd') return { from: today, to: today };
  if (k === 'w') {
    const s = calWeekStart(today);
    return { from: s, to: addDays(s, 6) };
  }
  const m = monthOf(today);
  return { from: `${m}-01`, to: lastDayOf(m) };
}

/** Период «Статистики» (прототип `calPeriod`): выбранный срез или то, что показывает календарь. */
export function calPeriod(st: CalState): { from: IsoDate; to: IsoDate; sel: boolean } {
  if (st.sel) return { ...st.sel, sel: true };
  return { ...calViewRange(st.view === 'list' ? 'month' : st.view, st.anchor), sel: false };
}

/** Срез на телефоне листается пальцем (прототип `touchend`): день — на неделю, неделя — на неделю. */
export function calSwipeSel(
  sel: { from: IsoDate; to: IsoDate },
  k: -1 | 1,
): { from: IsoDate; to: IsoDate } {
  if (sel.from === sel.to) {
    const d = addDays(sel.from, 7 * k);
    return { from: d, to: d };
  }
  const f = addDays(calWeekStart(sel.from), 7 * k);
  return { from: f, to: addDays(f, 6) };
}

const OPEN_STATUSES = ['todo', 'in_progress', 'needs_fix'];

/**
 * «Открыть списком» раздела среза (прототип `calOpenList`): тот же набор в модуле с фильтром — к сдаче,
 * сданные, оплатить (с суммой), открытые задачи (вкладка «Все» с «Видеть задачи всех», иначе «Мои»).
 */
export function calListTarget(
  id: 'due' | 'done' | 'pay' | 'task',
  from: IsoDate,
  to: IsoDate,
  tasksAll: boolean,
): HomePlateTarget {
  const range = { type: 'date', from, to } as const;
  if (id === 'due')
    return {
      module: 'reports',
      tab: 'all',
      filters: { status: { type: 'enum', vals: OPEN_STATUSES }, due: range },
    };
  if (id === 'done')
    return {
      module: 'reports',
      tab: 'all',
      filters: { status: { type: 'enum', vals: ['submitted'] }, due: range },
    };
  if (id === 'pay')
    return {
      module: 'reports',
      tab: 'all',
      filters: {
        paymentStatus: { type: 'enum', vals: ['unpaid', 'partial'] },
        payDue: range,
        amount: { type: 'num', from: 1 },
      },
    };
  return {
    module: 'tasks',
    tab: tasksAll ? 'all' : 'mine',
    filters: { date: range, open: { type: 'enum', vals: ['yes'] } },
  };
}

/**
 * Чип «Статистики» (прототип `data-stl`): список со статусом и сроком периода. «Ждёт подтверждения» —
 * «Сдан» с «Подтверждение: Ждёт подтверждения»; «Подтверждено» — «Сдан» (подтверждения в списке — по
 * каждому подтвердившему).
 */
export function calStatTarget(
  part: 'rep' | 'task',
  status: string,
  from: IsoDate,
  to: IsoDate,
  tasksAll: boolean,
): HomePlateTarget {
  const range = { type: 'date', from, to } as const;
  if (part === 'task')
    return {
      module: 'tasks',
      tab: tasksAll ? 'all' : 'mine',
      filters: { status: { type: 'enum', vals: [status] }, date: range },
    };
  const s = status as CalStatReportStatus;
  const filters: HomePlateTarget['filters'] = {
    status: { type: 'enum', vals: [s === 'waiting' || s === 'confirmed' ? 'submitted' : s] },
    due: range,
  };
  if (s === 'waiting') filters.confirm = { type: 'enum', vals: ['waiting'] };
  return { module: 'reports', tab: 'all', filters };
}
