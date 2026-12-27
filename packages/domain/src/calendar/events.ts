import { addDays, diffDays, weekdayMondayFirst, type IsoDate } from '../common/dates';
import { addMonths, lastDayOf, monthOf, type YearMonth } from '../common/months';
import type { ProductionCalendar } from '../platform-dicts/calendar';
import type { ReportAct } from '../platform-dicts/catalog';
import { reportDue, type EffectiveRule } from '../reports/due';
import { periodEnd, periodStartOf, shiftPeriod } from '../reports/periods';
import { OPEN_REPORT_STATUSES, type ReportStatus } from '../reports/rules';
import { taskOpen, taskPending, type TaskStatus, type TaskTerm } from '../tasks/rules';
import { seriesNextDate, seriesUpcoming, type SeriesFacts } from '../tasks/series';

/*
 * Общий календарь событий (доработки 29.11.2026: календарь на «Главной», в «Отчетах для сдачи» и в
 * «Задачах»; прототип v172–v175 modules/calendar.js): какие события стоят в каком дне, будущие даты
 * повторов, просроченное у среза с сегодняшним днём, числа клетки и «Статистика». Своего права нет:
 * отчёты, задачи и серии приходят уже в области сотрудника — здесь фильтры календаря и правила дня.
 */

/** Три места календаря: «Главная», «Отчеты для сдачи» → «Календарь», «Задачи» → «Календарь». */
export const CAL_PLACES = ['home', 'rep', 'task'] as const;
export type CalPlace = (typeof CAL_PLACES)[number];

/**
 * Виды событий (прототип `CAL_K`): к сдаче, прогноз отчётов, оплаты налогов, задачи, будущие повторы,
 * сданные отчёты и выполненные задачи.
 */
export const CAL_KINDS = ['due', 'fc', 'pay', 'task', 'ser', 'done', 'tdone'] as const;
export type CalKind = (typeof CAL_KINDS)[number];

/** Какие виды бывают в месте и какие включены сразу (прототип `CAL_P`). */
export const CAL_PLACE_KINDS: Readonly<Record<CalPlace, readonly CalKind[]>> = {
  home: ['due', 'fc', 'pay', 'task', 'ser', 'done', 'tdone'],
  rep: ['due', 'fc', 'pay', 'done'],
  task: ['task', 'ser', 'tdone'],
};
export const CAL_PLACE_ON: Readonly<Record<CalPlace, readonly CalKind[]>> = {
  home: ['due', 'fc', 'pay', 'task', 'ser'],
  rep: ['due', 'fc', 'pay', 'done'],
  task: ['task', 'ser'],
};

/** Мини-кнопки «Все / Задачи / Отчёты» «Главной» (прототип `CAL_G`): сужают показ поверх «Фильтров». */
export const CAL_GROUPS = ['all', 'task', 'rep'] as const;
export type CalGroup = (typeof CAL_GROUPS)[number];
const GROUP_KINDS: Readonly<Record<Exclude<CalGroup, 'all'>, readonly CalKind[]>> = {
  task: ['task', 'ser', 'tdone'],
  rep: ['due', 'fc', 'pay', 'done'],
};
export const calGroupHas = (grp: CalGroup, k: CalKind): boolean =>
  grp === 'all' || GROUP_KINDS[grp].includes(k);

/** «Чьё»: «Вся организация» / «Только моё»; в «Задачах» ещё «Поставленные мной». */
export const CAL_WHO = ['all', 'mine', 'byme'] as const;
export type CalWho = (typeof CAL_WHO)[number];

/** «Общие задачи» в фильтре «Контрагент» (задачи без контрагента). */
export const CAL_GENERAL = 'gen';

/** Фильтры календаря (прототип `st.f`): пусто — без фильтра. */
export interface CalFilters {
  kinds: readonly CalKind[];
  who: CalWho;
  /** Сотрудник (у отчётов — ответственный, у задач и повторов — исполнитель). */
  emp: string | null;
  /** Контрагент или `CAL_GENERAL`. */
  cp: string | null;
  /** Вид отчёта (код). */
  rt: string | null;
  /** Категория задачи. */
  cat: string | null;
  over: boolean;
}

/** Фильтры по умолчанию места (прототип `calFReset`). */
export function calDefaultFilters(place: CalPlace): CalFilters {
  return {
    kinds: [...CAL_PLACE_ON[place]],
    who: 'all',
    emp: null,
    cp: null,
    rt: null,
    cat: null,
    over: false,
  };
}

/** Фильтры не тронуты (прототип `calFDef`). */
export function calFiltersDefault(place: CalPlace, f: CalFilters): boolean {
  const on = CAL_PLACE_ON[place];
  return (
    f.who === 'all' &&
    !f.emp &&
    !f.cp &&
    !f.rt &&
    !f.cat &&
    !f.over &&
    f.kinds.length === on.length &&
    on.every((k) => f.kinds.includes(k))
  );
}

/** Будущие повторы и прогноз отчётов — не дальше 12 месяцев вперёд (прототип `CAL_AHEAD`). */
export const CAL_AHEAD_MONTHS = 12;

/** Последний день, до которого считается будущее (прототип `calHorizon`). */
export const calHorizon = (today: IsoDate): IsoDate =>
  lastDayOf(addMonths(monthOf(today), CAL_AHEAD_MONTHS));

/** Самый длинный период одного запроса: сетка месяца — 6 недель. */
export const CAL_RANGE_MAX_DAYS = 42;

/** Понедельник недели даты (прототип `calWeekStart`). */
export const calWeekStart = (d: IsoDate): IsoDate => addDays(d, -weekdayMondayFirst(d));

/** Номер недели по ISO 8601 (прототип `calIsoWeek`). */
export function calIsoWeek(d: IsoDate): number {
  const thursday = addDays(d, 3 - weekdayMondayFirst(d));
  const jan4 = `${thursday.slice(0, 4)}-01-04`;
  return 1 + Math.floor(diffDays(calWeekStart(thursday), calWeekStart(jan4)) / 7);
}

/** Сетка месяца: 6 недель с понедельника недели первого числа. */
export function calMonthGrid(month: YearMonth): { from: IsoDate; to: IsoDate } {
  const from = calWeekStart(`${month}-01`);
  return { from, to: addDays(from, CAL_RANGE_MAX_DAYS - 1) };
}

/* ── Входы: то, что сотрудник видит в списках ── */

/** Отчёт в области сотрудника: без «Не требуется», прежних версий и приостановленных контрагентов. */
export interface CalReport {
  id: string;
  contractorId: string;
  typeCode: string;
  act: ReportAct;
  status: ReportStatus;
  due: IsoDate;
  payDue: IsoDate | null;
  /** Сумма к уплате и оплачено — тыйыны. */
  amount: number;
  paid: number;
  overdue: boolean;
  payOverdue: boolean;
  responsibleId: string | null;
}

/** Задача в области сотрудника (без отменённых). */
export interface CalTask {
  id: string;
  term: TaskTerm;
  /** Срок; у «На месяц» — последний день месяца. */
  date: IsoDate;
  status: TaskStatus;
  overdue: boolean;
  executorId: string;
  authorId: string;
  contractorId: string | null;
  category: string;
}

/** Действующая серия повторов, которую сотрудник видит. */
export interface CalSeries extends SeriesFacts {
  id: string;
  executorId: string;
  authorId: string;
  contractorId: string | null;
  category: string;
}

/** Отчёт, которого ещё нет: период по назначению «Кто что сдаёт», срок которого попал в период. */
export interface CalForecast {
  contractorId: string;
  typeCode: string;
  due: IsoDate;
  periodStart: IsoDate;
  responsibleId: string | null;
}

/**
 * Периоды назначения, срок сдачи которых попал в [from, to] (прототип `calForecast`): периоды с года
 * до `from` по год после `to`, кроме пропущенных кварталов, в окне назначения «с какого периода» — «до
 * какого». Отчёты уже есть, контрагент не обслуживается, срок до завтра и дальше 12 месяцев —
 * отбрасывает вызывающий.
 */
export function calForecastStarts(
  rule: EffectiveRule,
  window: { from: IsoDate; to: IsoDate; assignFrom: IsoDate | null; assignUntil: IsoDate | null },
  calendar: ProductionCalendar,
): { start: IsoDate; due: IsoDate }[] {
  if (rule.oneOff) return [];
  const { from, to, assignFrom, assignUntil } = window;
  const out: { start: IsoDate; due: IsoDate }[] = [];
  const last = `${Number(to.slice(0, 4)) + 1}-12-31`;
  for (
    let start = periodStartOf(rule.period, `${Number(from.slice(0, 4)) - 1}-01-01`);
    start <= last;
    start = shiftPeriod(rule.period, start, 1)
  ) {
    const ref = { period: rule.period, start };
    if (rule.period === 'Q' && rule.skipQuarters.includes((Number(start.slice(5, 7)) + 2) / 3))
      continue;
    // ОТКЛОНЕНИЕ: docs/deviations.md#О-120 — прогноз не раньше «с какого периода» назначения.
    if (assignFrom && periodEnd(ref) < assignFrom) continue;
    if (assignUntil && start > assignUntil) continue;
    const { due } = reportDue(rule, ref, calendar);
    if (due >= from && due <= to) out.push({ start, due });
  }
  return out;
}

export interface CalInput {
  reports: readonly CalReport[];
  tasks: readonly CalTask[];
  series: readonly CalSeries[];
  forecast: readonly CalForecast[];
  /** «Учёт оплаты налогов» включён. */
  taxpay: boolean;
}

/** Кто смотрит и что выбрано над календарём. */
export interface CalView {
  place: CalPlace;
  filters: CalFilters;
  grp: CalGroup;
  me: string;
  /** Кого он сегодня замещает (версия 223, П4). */
  acting?: readonly string[];
  today: IsoDate;
}

/** Событие календаря: `ref` — номер отчёта, задачи или серии; у прогноза — номер в `forecast`. */
export type CalEvent =
  | { k: 'due' | 'done' | 'pay'; date: IsoDate; ref: CalReport; over: boolean; month: false }
  | { k: 'fc'; date: IsoDate; ref: CalForecast; over: false; month: false }
  | { k: 'task' | 'tdone'; date: IsoDate; ref: CalTask; over: boolean; month: boolean }
  | { k: 'ser'; date: IsoDate; ref: CalSeries; over: false; month: boolean };

/* ── Фильтры над входами (прототип `calReps`, `calTasks`, `calSeries`) ── */

const isMine = (id: string | null, v: CalView): boolean =>
  !!id && (id === v.me || !!v.acting?.includes(id));

const repPass = (
  r: { responsibleId: string | null; contractorId: string; typeCode: string },
  v: CalView,
) => {
  const f = v.filters;
  return (
    (f.who !== 'mine' || isMine(r.responsibleId, v)) &&
    (!f.emp || r.responsibleId === f.emp) &&
    (!f.cp || r.contractorId === f.cp) &&
    (!f.rt || r.typeCode === f.rt)
  );
};

const cpMatch = (cp: string | null, contractorId: string | null) =>
  !cp || (cp === CAL_GENERAL ? !contractorId : contractorId === cp);

const taskPass = (
  t: { executorId: string; authorId: string; contractorId: string | null; category: string },
  v: CalView,
) => {
  const f = v.filters;
  return (
    (f.who !== 'mine' || isMine(t.executorId, v)) &&
    (f.who !== 'byme' || t.authorId === v.me) &&
    (!f.emp || t.executorId === f.emp) &&
    cpMatch(f.cp, t.contractorId) &&
    (!f.cat || t.category === f.cat)
  );
};

/** Отчёты места после «Фильтров» (прототип `calReps`). */
export const calReports = (input: CalInput, v: CalView) =>
  input.reports.filter((r) => repPass(r, v));

/** Задачи места после «Фильтров» (прототип `calTasks`). */
export const calTasks = (input: CalInput, v: CalView) =>
  input.tasks.filter((t) => t.status !== 'cancelled' && taskPass(t, v));

/** Отчёт со сдачей: у вида «Уплата» сдавать нечего. */
const hasSubmission = (r: CalReport) => r.act !== 'pay';

/** Налог не оплачен полностью: у вида есть сумма, сумма больше 0, оплачено меньше. */
const unpaid = (r: CalReport) => r.act !== 'sub' && r.amount > 0 && r.paid < r.amount;

/** Задача ещё не закрыта: делают или ждёт подтверждения (прототип `taskOpen || taskPend`). */
const taskLive = (s: TaskStatus) => taskOpen(s) || taskPending(s);

/**
 * Будущие даты серии после уже поставленной задачи (прототип `calSerDates`): от следующей даты по
 * правилу, пока не кончится число повторов или 12 месяцев вперёд. Задач в базе не прибавляется.
 */
export function calSeriesDates(
  s: SeriesFacts,
  from: IsoDate,
  to: IsoDate,
  today: IsoDate,
): IsoDate[] {
  const out: IsoDate[] = [];
  const horizon = calHorizon(today);
  const until = to > horizon ? horizon : to;
  const end = s.rule.end;
  let left = end.kind === 'count' && end.count ? end.count - s.made : Number.POSITIVE_INFINITY;
  let d = seriesUpcoming(s, today);
  for (let guard = 0; d && d <= until && left > 0 && guard < 800; guard++) {
    if (d >= from) out.push(d);
    left--;
    d = seriesNextDate(s, addDays(d, 1));
  }
  return out;
}

const monthsOverlap = (date: IsoDate, from: IsoDate, to: IsoDate) =>
  monthOf(date) >= monthOf(from) && monthOf(date) <= monthOf(to);

/**
 * Все события места за период [from, to] (прототип `calEvents`): включённые виды из «Фильтров» и
 * мини-кнопки; «Только просроченное» оставляет просроченное. Задачи «На месяц» и их повторы стоят в
 * месяце («В течение месяца»), прогноз — с завтрашнего дня.
 */
export function calEvents(input: CalInput, v: CalView, from: IsoDate, to: IsoDate): CalEvent[] {
  const f = v.filters;
  const kinds = CAL_PLACE_KINDS[v.place];
  const on = (k: CalKind) => kinds.includes(k) && f.kinds.includes(k) && calGroupHas(v.grp, k);
  const ev: CalEvent[] = [];
  if (kinds.includes('due')) {
    for (const r of calReports(input, v)) {
      const open = OPEN_REPORT_STATUSES.has(r.status);
      if (hasSubmission(r) && r.due >= from && r.due <= to) {
        if (open && on('due') && (!f.over || r.overdue))
          ev.push({ k: 'due', date: r.due, ref: r, over: r.overdue, month: false });
        if (!open && on('done') && !f.over)
          ev.push({ k: 'done', date: r.due, ref: r, over: false, month: false });
      }
      if (
        on('pay') &&
        input.taxpay &&
        unpaid(r) &&
        r.payDue &&
        r.payDue >= from &&
        r.payDue <= to &&
        (!f.over || r.payOverdue)
      )
        ev.push({ k: 'pay', date: r.payDue, ref: r, over: r.payOverdue, month: false });
    }
    if (on('fc') && !f.over) {
      const start = from > v.today ? from : addDays(v.today, 1);
      const horizon = calHorizon(v.today);
      for (const x of input.forecast)
        if (x.due >= start && x.due <= to && x.due <= horizon && repPass(x, v))
          ev.push({ k: 'fc', date: x.due, ref: x, over: false, month: false });
    }
  }
  if (kinds.includes('task')) {
    for (const t of calTasks(input, v)) {
      const month = t.term === 'month';
      if (!(month ? monthsOverlap(t.date, from, to) : t.date >= from && t.date <= to)) continue;
      if (taskLive(t.status)) {
        if (on('task') && (!f.over || t.overdue))
          ev.push({ k: 'task', date: t.date, ref: t, over: t.overdue, month });
      } else if (on('tdone') && !f.over)
        ev.push({ k: 'tdone', date: t.date, ref: t, over: false, month });
    }
    if (on('ser') && !f.over)
      for (const s of input.series) {
        if (s.state !== 'active' || !taskPass(s, v)) continue;
        const month = s.term === 'month';
        const a = month ? `${monthOf(from)}-01` : from;
        const b = month ? lastDayOf(monthOf(to)) : to;
        for (const d of calSeriesDates(s, a, b, v.today))
          ev.push({ k: 'ser', date: d, ref: s, over: false, month });
      }
  }
  return ev;
}

/**
 * Просроченное до начала периода — у среза, в который входит сегодня (прототип `calOverdue`): отчёты
 * к сдаче, оплаты и задачи; «В течение месяца» — по последнему дню месяца.
 */
export function calOverdue(input: CalInput, v: CalView, from: IsoDate): CalEvent[] {
  const f = v.filters;
  const kinds = CAL_PLACE_KINDS[v.place];
  const on = (k: CalKind) => kinds.includes(k) && f.kinds.includes(k) && calGroupHas(v.grp, k);
  const ev: CalEvent[] = [];
  if (kinds.includes('due'))
    for (const r of calReports(input, v)) {
      if (r.overdue && r.due < from && on('due'))
        ev.push({ k: 'due', date: r.due, ref: r, over: true, month: false });
      if (input.taxpay && r.payOverdue && r.payDue && r.payDue < from && on('pay'))
        ev.push({ k: 'pay', date: r.payDue, ref: r, over: true, month: false });
    }
  if (kinds.includes('task') && on('task'))
    for (const t of calTasks(input, v)) {
      const month = t.term === 'month';
      if (t.overdue && (month ? lastDayOf(monthOf(t.date)) < from : t.date < from))
        ev.push({ k: 'task', date: t.date, ref: t, over: true, month: false });
    }
  return ev;
}

/** Ключ счётчика клетки: просроченное — с «!» (прототип `calCounts`). */
export const CAL_COUNT_KEYS = [
  'due!',
  'due',
  'pay!',
  'pay',
  'task!',
  'task',
  'ser',
  'fc',
  'done',
  'tdone',
] as const;
export type CalCountKey = (typeof CAL_COUNT_KEYS)[number];
export type CalCounts = Partial<Record<CalCountKey, number>>;

export const calCountKey = (e: Pick<CalEvent, 'k' | 'over'>): CalCountKey =>
  e.over && (e.k === 'due' || e.k === 'pay' || e.k === 'task') ? `${e.k}!` : e.k;

/** Числа по видам (прототип `calCounts`). */
export function calCounts(events: readonly CalEvent[]): CalCounts {
  const c: CalCounts = {};
  for (const e of events) {
    const k = calCountKey(e);
    c[k] = (c[k] ?? 0) + 1;
  }
  return c;
}

/** Числа клеток по дням и полосы «В течение месяца» по месяцам (прототип `calByDay`). */
export function calGrid(events: readonly CalEvent[]): {
  days: Record<IsoDate, CalCounts>;
  months: Record<YearMonth, CalCounts>;
} {
  const byDay = new Map<IsoDate, CalEvent[]>();
  const byMonth = new Map<YearMonth, CalEvent[]>();
  for (const e of events) {
    const map = e.month ? byMonth : byDay;
    const key = e.month ? monthOf(e.date) : e.date;
    const list = map.get(key) ?? [];
    list.push(e);
    map.set(key, list);
  }
  return {
    days: Object.fromEntries([...byDay].map(([d, l]) => [d, calCounts(l)])),
    months: Object.fromEntries([...byMonth].map(([m, l]) => [m, calCounts(l)])),
  };
}

/** Строка дня в виде «Неделя» и «Список»: отчёты группой по виду («ЕН · 14»), задачи — по одной. */
export type CalChip =
  | { k: 'due' | 'pay' | 'fc' | 'done'; over: boolean; typeCode: string; n: number }
  | { k: 'task' | 'tdone'; over: boolean; id: string }
  | { k: 'ser'; over: false; id: string };

/** Строки дня (прототип `calGroupRows`): группы видов отчётов — просроченные и большие сверху. */
export function calChips(events: readonly CalEvent[]): CalChip[] {
  const groups = new Map<string, Extract<CalChip, { n: number }>>();
  const rows: CalChip[] = [];
  for (const e of events) {
    if (e.k === 'due' || e.k === 'pay' || e.k === 'fc' || e.k === 'done') {
      const key = `${e.k}${e.over ? '!' : ''}|${e.ref.typeCode}`;
      const g = groups.get(key) ?? { k: e.k, over: e.over, typeCode: e.ref.typeCode, n: 0 };
      g.n++;
      groups.set(key, g);
    } else rows.push({ k: e.k, over: e.over, id: e.ref.id } as CalChip);
  }
  return [...groups.values()]
    .sort((a, b) => Number(b.over) - Number(a.over) || b.n - a.n)
    .concat(rows as never[]);
}

/* ── «Статистика» «Главной» (прототип `calStatData`, `calStatsHtml`) ── */

/** Статусы отчётов и задач по порядку частей статистики (прототип `CAL_RST`, `CAL_TST`). */
export const CAL_STAT_REPORT_STATUSES = [
  'todo',
  'in_progress',
  'needs_fix',
  'waiting',
  'submitted',
  'confirmed',
] as const;
export type CalStatReportStatus = (typeof CAL_STAT_REPORT_STATUSES)[number];
export const CAL_STAT_TASK_STATUSES = [
  'todo',
  'in_progress',
  'rework',
  'on_confirm',
  'done',
  'confirmed',
  'failed',
] as const;

/** Статус отчёта в «Статистике»: «Сдан» делится на «Ждёт подтверждения», «Сдан» и «Подтверждено». */
export interface CalStatReport extends CalReport {
  stat: CalStatReportStatus;
}

/** Статус отчёта в «Статистике» по статусу и отметке подтверждения на шаге «Сдан» (`reportMarkOf`). */
export const calStatStatus = (
  status: ReportStatus,
  mark: 'waiting' | 'confirmed' | null,
): CalStatReportStatus => (status === 'submitted' && mark ? mark : (status as CalStatReportStatus));

/** «Выполнено» у задач — «На подтверждении», «Выполнена», «Подтверждена» (прототип `calTDone`). */
export const calTaskDone = (s: TaskStatus) =>
  s === 'on_confirm' || s === 'done' || s === 'confirmed';

export interface CalStatPart {
  total: number;
  over: number;
  /** Число по статусу; только статусы, в которых что-то есть, — по порядку шкалы. */
  byStatus: { status: string; n: number }[];
}

export interface CalStatEmployee {
  employeeId: string;
  reports: { n: number; done: number; over: number } | null;
  tasks: { n: number; done: number; over: number } | null;
}

export interface CalStats {
  reports: CalStatPart | null;
  tasks: CalStatPart | null;
  /** «По сотрудникам» — только тому, кто видит чужое; иначе null. */
  employees: CalStatEmployee[] | null;
}

function part<T extends { status: string }>(
  list: readonly T[],
  order: readonly string[],
  over: number,
): CalStatPart {
  const c = new Map<string, number>();
  for (const x of list) c.set(x.status, (c.get(x.status) ?? 0) + 1);
  return {
    total: list.length,
    over,
    byStatus: order.filter((s) => c.get(s)).map((status) => ({ status, n: c.get(status)! })),
  };
}

/**
 * «Статистика» за период (прототип `calStatData`): отчёты со сроком сдачи в периоде и задачи со сроком
 * в периоде (у «На месяц» — по месяцу) после фильтров «Чьё», «Сотрудник», «Контрагент», «Вид
 * отчёта», «Категория» и мини-кнопки; флажки видов и «Только просроченное» не действуют. «По
 * сотрудникам»: отчёты — при области «Все», задачи — с «Видеть задачи всех».
 */
export function calStats(
  input: { reports: readonly CalStatReport[]; tasks: readonly CalTask[]; tasksOn: boolean },
  v: CalView,
  from: IsoDate,
  to: IsoDate,
  see: { reportsAll: boolean; tasksAll: boolean },
): CalStats {
  const asInput = { ...input, series: [], forecast: [], taxpay: false } as CalInput;
  const reports =
    v.grp === 'task'
      ? null
      : (calReports(asInput, v) as CalStatReport[]).filter(
          (r) => hasSubmission(r) && r.due >= from && r.due <= to,
        );
  const tasks =
    v.grp === 'rep' || !input.tasksOn
      ? null
      : calTasks(asInput, v).filter((t) =>
          t.term === 'month' ? monthsOverlap(t.date, from, to) : t.date >= from && t.date <= to,
        );
  const seeR = !!reports && see.reportsAll;
  const seeT = !!tasks && see.tasksAll;
  let employees: CalStatEmployee[] | null = null;
  if (seeR || seeT) {
    const ids = new Set<string>();
    if (seeR) for (const r of reports) if (r.responsibleId) ids.add(r.responsibleId);
    if (seeT) for (const t of tasks) ids.add(t.executorId);
    employees = [...ids].map((employeeId) => {
      const rr = seeR ? reports.filter((r) => r.responsibleId === employeeId) : [];
      const tt = seeT ? tasks.filter((t) => t.executorId === employeeId) : [];
      return {
        employeeId,
        reports: seeR
          ? {
              n: rr.length,
              done: rr.filter((r) => !OPEN_REPORT_STATUSES.has(r.status)).length,
              over: rr.filter((r) => r.overdue).length,
            }
          : null,
        tasks: seeT
          ? {
              n: tt.length,
              done: tt.filter((t) => calTaskDone(t.status)).length,
              over: tt.filter((t) => t.overdue).length,
            }
          : null,
      };
    });
  }
  return {
    reports: reports
      ? part(
          reports.map((r) => ({ status: r.stat })),
          CAL_STAT_REPORT_STATUSES,
          reports.filter((r) => r.overdue).length,
        )
      : null,
    tasks: tasks
      ? part(tasks, CAL_STAT_TASK_STATUSES, tasks.filter((t) => t.overdue).length)
      : null,
    employees,
  };
}
