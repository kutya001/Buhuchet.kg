import { describe, expect, it } from 'vitest';
import { productionCalendar } from '../platform-dicts/calendar';
import { reportDue, type EffectiveRule } from '../reports/due';
import {
  calChips,
  calCounts,
  calDefaultFilters,
  calEvents,
  calFiltersDefault,
  calForecastStarts,
  calGrid,
  calHorizon,
  calIsoWeek,
  calMonthGrid,
  calOverdue,
  calSeriesDates,
  calStats,
  calStatStatus,
  calWeekStart,
  type CalEvent,
  type CalFilters,
  type CalInput,
  type CalReport,
  type CalSeries,
  type CalStatReport,
  type CalTask,
  type CalView,
} from './events';

// Правила календаря — по прототипу v172–v175 (modules/calendar.js: calEvents, calOverdue, calSerDates,
// calForecast, calCounts, calGroupRows, calStatData); случаи разобраны по коду прототипа.

const TODAY = '2026-11-18';
const ME = 'e1';

const rep = (o: Partial<CalReport> & Pick<CalReport, 'id' | 'due'>): CalReport => ({
  contractorId: 'c1',
  typeCode: 'EN',
  act: 'both',
  status: 'todo',
  payDue: null,
  amount: 0,
  paid: 0,
  overdue: false,
  payOverdue: false,
  responsibleId: ME,
  ...o,
});

const task = (o: Partial<CalTask> & Pick<CalTask, 'id' | 'date'>): CalTask => ({
  term: 'day',
  status: 'todo',
  overdue: false,
  executorId: ME,
  authorId: ME,
  contractorId: null,
  category: 'Прочее',
  ...o,
});

const series = (o: Partial<CalSeries> & Pick<CalSeries, 'id'>): CalSeries => ({
  rule: { every: 1, unit: 'week', weekDays: [0], end: { kind: 'never' } },
  start: '2026-11-02',
  term: 'day',
  state: 'active',
  lastDate: '2026-11-16',
  made: 3,
  executorId: ME,
  authorId: ME,
  contractorId: null,
  category: 'Прочее',
  ...o,
});

const input = (o: Partial<CalInput> = {}): CalInput => ({
  reports: [],
  tasks: [],
  series: [],
  forecast: [],
  taxpay: true,
  ...o,
});

const view = (
  o: Partial<Omit<CalView, 'filters'>> & { filters?: Partial<CalFilters> } = {},
): CalView => {
  const place = o.place ?? 'home';
  return {
    place,
    grp: o.grp ?? 'all',
    me: ME,
    today: TODAY,
    filters: { ...calDefaultFilters(place), ...o.filters },
  };
};

/** Номер записи события (у прогноза номера нет). */
const idOf = (e: CalEvent) => ('id' in e.ref ? e.ref.id : '');
const kinds = (ev: { k: string; date: string }[]) => ev.map((e) => `${e.k}:${e.date}`);

describe('даты и сетка', () => {
  it('неделя с понедельника и номер недели по ISO', () => {
    expect(calWeekStart('2026-11-18')).toBe('2026-11-16');
    expect(calWeekStart('2026-11-16')).toBe('2026-11-16');
    expect(calWeekStart('2026-11-22')).toBe('2026-11-16');
    expect(calIsoWeek('2026-11-18')).toBe(47);
    expect(calIsoWeek('2026-01-01')).toBe(1);
    // 2026 год начался в четверг: в нём 53 недели, 1 января 2027 — ещё 53-я.
    expect(calIsoWeek('2026-12-31')).toBe(53);
    expect(calIsoWeek('2027-01-01')).toBe(53);
    expect(calIsoWeek('2027-01-04')).toBe(1);
    expect(calIsoWeek('2025-12-29')).toBe(1);
  });

  it('сетка месяца — 6 недель с понедельника, будущее — до конца месяца через 12 месяцев', () => {
    expect(calMonthGrid('2026-11')).toEqual({ from: '2026-10-26', to: '2026-12-06' });
    expect(calHorizon(TODAY)).toBe('2027-11-30');
  });

  it('фильтры по умолчанию у каждого места', () => {
    expect(calDefaultFilters('home').kinds).toEqual(['due', 'fc', 'pay', 'task', 'ser']);
    expect(calDefaultFilters('rep').kinds).toEqual(['due', 'fc', 'pay', 'done']);
    expect(calDefaultFilters('task').kinds).toEqual(['task', 'ser']);
    expect(calFiltersDefault('home', calDefaultFilters('home'))).toBe(true);
    expect(calFiltersDefault('home', { ...calDefaultFilters('home'), over: true })).toBe(false);
    expect(
      calFiltersDefault('home', { ...calDefaultFilters('home'), kinds: ['due', 'fc', 'pay'] }),
    ).toBe(false);
    expect(
      calFiltersDefault('home', {
        ...calDefaultFilters('home'),
        kinds: ['ser', 'task', 'pay', 'fc', 'due'],
      }),
    ).toBe(true);
  });
});

describe('события отчётов', () => {
  const reports = [
    rep({ id: 'r1', due: '2026-11-20', payDue: '2026-11-25', amount: 1000, paid: 0 }),
    rep({ id: 'r2', due: '2026-11-20', status: 'submitted', amount: 500, paid: 500 }),
    rep({
      id: 'r3',
      due: '2026-11-10',
      overdue: true,
      payDue: '2026-11-10',
      amount: 300,
      paid: 100,
      payOverdue: true,
    }),
    // «Уплата»: сдавать нечего — только оплата.
    rep({ id: 'r4', due: '2026-11-21', act: 'pay', payDue: '2026-11-21', amount: 200 }),
    // «Сдача»: оплаты нет, даже с суммой.
    rep({ id: 'r5', due: '2026-11-22', act: 'sub', payDue: '2026-11-22', amount: 200 }),
  ];

  it('к сдаче, сдано и оплаты за период', () => {
    const ev = calEvents(
      input({ reports }),
      view({ filters: { kinds: ['due', 'pay', 'done'] } }),
      '2026-11-01',
      '2026-11-30',
    );
    expect(kinds(ev)).toEqual([
      'due:2026-11-20',
      'pay:2026-11-25',
      'done:2026-11-20',
      'due:2026-11-10',
      'pay:2026-11-10',
      'pay:2026-11-21',
      'due:2026-11-22',
    ]);
    expect(ev.filter((e) => e.over).map((e) => `${e.k}:${idOf(e)}`)).toEqual(['due:r3', 'pay:r3']);
  });

  it('без «Учёта оплаты налогов» оплат нет; «Только просроченное» оставляет просроченное', () => {
    const v = view({ filters: { kinds: ['due', 'pay', 'done'] } });
    expect(
      calEvents(input({ reports, taxpay: false }), v, '2026-11-01', '2026-11-30').some(
        (e) => e.k === 'pay',
      ),
    ).toBe(false);
    const over = calEvents(
      input({ reports }),
      view({ filters: { kinds: ['due', 'pay', 'done'], over: true } }),
      '2026-11-01',
      '2026-11-30',
    );
    expect(kinds(over)).toEqual(['due:2026-11-10', 'pay:2026-11-10']);
  });

  it('по умолчанию на «Главной» сданных нет, мини-кнопка «Задачи» прячет отчёты', () => {
    const ev = calEvents(input({ reports }), view(), '2026-11-01', '2026-11-30');
    expect(ev.some((e) => e.k === 'done')).toBe(false);
    expect(
      calEvents(input({ reports }), view({ grp: 'task' }), '2026-11-01', '2026-11-30'),
    ).toEqual([]);
  });

  it('«Только моё», сотрудник, контрагент и вид отчёта', () => {
    const list = [
      rep({ id: 'a', due: '2026-11-20' }),
      rep({ id: 'b', due: '2026-11-20', responsibleId: 'e2', contractorId: 'c2', typeCode: 'NDS' }),
      rep({ id: 'c', due: '2026-11-20', responsibleId: null }),
    ];
    const ids = (f: Partial<CalFilters>) =>
      calEvents(input({ reports: list }), view({ filters: f }), '2026-11-01', '2026-11-30').map(
        idOf,
      );
    expect(ids({})).toEqual(['a', 'b', 'c']);
    expect(ids({ who: 'mine' })).toEqual(['a']);
    expect(ids({ emp: 'e2' })).toEqual(['b']);
    expect(ids({ cp: 'c2' })).toEqual(['b']);
    expect(ids({ rt: 'EN' })).toEqual(['a', 'c']);
  });

  it('прогноз — с завтрашнего дня и не дальше 12 месяцев', () => {
    const forecast = [
      {
        contractorId: 'c1',
        typeCode: 'EN',
        due: TODAY,
        periodStart: '2026-10-01',
        responsibleId: ME,
      },
      {
        contractorId: 'c1',
        typeCode: 'EN',
        due: '2026-11-19',
        periodStart: '2026-10-01',
        responsibleId: ME,
      },
      {
        contractorId: 'c1',
        typeCode: 'EN',
        due: '2027-12-01',
        periodStart: '2027-11-01',
        responsibleId: ME,
      },
      {
        contractorId: 'c2',
        typeCode: 'EN',
        due: '2026-11-20',
        periodStart: '2026-10-01',
        responsibleId: 'e2',
      },
    ];
    expect(kinds(calEvents(input({ forecast }), view(), '2026-11-01', '2027-12-31'))).toEqual([
      'fc:2026-11-19',
      'fc:2026-11-20',
    ]);
    expect(
      kinds(
        calEvents(
          input({ forecast }),
          view({ filters: { who: 'mine' } }),
          '2026-11-01',
          '2026-11-30',
        ),
      ),
    ).toEqual(['fc:2026-11-19']);
    expect(
      calEvents(input({ forecast }), view({ filters: { over: true } }), '2026-11-01', '2026-11-30'),
    ).toEqual([]);
  });

  it('в «Задачах» отчётов нет, в «Отчетах» — нет задач', () => {
    const tasks = [task({ id: 't1', date: '2026-11-20' })];
    expect(
      calEvents(input({ reports, tasks }), view({ place: 'task' }), '2026-11-01', '2026-11-30').map(
        (e) => e.k,
      ),
    ).toEqual(['task']);
    expect(
      calEvents(input({ reports, tasks }), view({ place: 'rep' }), '2026-11-01', '2026-11-30').some(
        (e) => e.k === 'task',
      ),
    ).toBe(false);
  });
});

describe('события задач и повторов', () => {
  it('задачи дня, «На месяц» — по месяцу, выполненные и отменённые', () => {
    const tasks = [
      task({ id: 'd', date: '2026-11-20' }),
      task({ id: 'm', date: '2026-11-30', term: 'month' }),
      task({ id: 'ok', date: '2026-11-21', status: 'done' }),
      task({ id: 'pend', date: '2026-11-21', status: 'on_confirm' }),
      task({ id: 'x', date: '2026-11-21', status: 'cancelled' }),
      task({ id: 'late', date: '2026-11-02', overdue: true }),
    ];
    const v = view({ filters: { kinds: ['task', 'tdone'] } });
    // Срез одного дня: «На месяц» попадает в любой день своего месяца.
    const day = calEvents(input({ tasks }), v, '2026-11-20', '2026-11-20');
    expect(day.map((e) => `${e.k}:${idOf(e)}:${e.month}`)).toEqual(['task:d:false', 'task:m:true']);
    const month = calEvents(input({ tasks }), v, '2026-11-01', '2026-11-30');
    expect(month.map((e) => `${e.k}:${idOf(e)}`)).toEqual([
      'task:d',
      'task:m',
      'tdone:ok',
      'task:pend',
      'task:late',
    ]);
    expect(month.find((e) => idOf(e) === 'late')?.over).toBe(true);
  });

  it('«Мои», «Поставленные мной», исполнитель, «Общие задачи» и категория', () => {
    const tasks = [
      task({ id: 'a', date: '2026-11-20' }),
      task({
        id: 'b',
        date: '2026-11-20',
        executorId: 'e2',
        contractorId: 'c1',
        category: 'Отчёт',
      }),
      task({ id: 'c', date: '2026-11-20', executorId: 'e2', authorId: 'e2' }),
    ];
    const ids = (f: Partial<CalFilters>) =>
      calEvents(
        input({ tasks }),
        view({ place: 'task', filters: f }),
        '2026-11-01',
        '2026-11-30',
      ).map(idOf);
    expect(ids({ who: 'mine' })).toEqual(['a']);
    expect(ids({ who: 'byme' })).toEqual(['a', 'b']);
    expect(ids({ emp: 'e2' })).toEqual(['b', 'c']);
    expect(ids({ cp: 'gen' })).toEqual(['a', 'c']);
    expect(ids({ cp: 'c1' })).toEqual(['b']);
    expect(ids({ cat: 'Отчёт' })).toEqual(['b']);
  });

  it('будущие даты повтора — после последней задачи, по числу повторов и не дальше 12 месяцев', () => {
    const s = series({ id: 's' });
    // Еженедельно по понедельникам, последняя задача — 16.11: дальше 23.11, 30.11, …
    expect(calSeriesDates(s, '2026-11-01', '2026-12-14', TODAY)).toEqual([
      '2026-11-23',
      '2026-11-30',
      '2026-12-07',
      '2026-12-14',
    ]);
    // «После 5 повторов», поставлено 3 — ещё два.
    const count = series({
      id: 'n',
      rule: { every: 1, unit: 'week', weekDays: [0], end: { kind: 'count', count: 5 } },
    });
    expect(calSeriesDates(count, '2026-11-01', '2027-01-31', TODAY)).toEqual([
      '2026-11-23',
      '2026-11-30',
    ]);
    // Период позже горизонта — пусто; даты до начала периода не входят, но счёт повторов идёт.
    expect(calSeriesDates(s, '2027-12-01', '2027-12-31', TODAY)).toEqual([]);
    expect(calSeriesDates(count, '2026-11-25', '2026-12-31', TODAY)).toEqual(['2026-11-30']);
    const last = calSeriesDates(s, '2027-11-01', '2027-12-31', TODAY);
    expect(last.at(-1)).toBe('2027-11-29');
  });

  it('в календаре — только действующие серии; «На месяц» — по месяцу', () => {
    const list = [
      series({ id: 'on' }),
      series({ id: 'off', state: 'stopped' }),
      series({
        id: 'm',
        term: 'month',
        start: '2026-10-31',
        lastDate: '2026-11-30',
        rule: { every: 1, unit: 'month', end: { kind: 'never' } },
      }),
    ];
    const ev = calEvents(input({ series: list }), view(), '2026-12-01', '2026-12-07');
    expect(ev.map((e) => `${idOf(e)}:${e.date}:${e.month}`)).toEqual([
      'on:2026-12-07:false',
      'm:2026-12-31:true',
    ]);
    expect(
      calEvents(
        input({ series: list }),
        view({ filters: { over: true } }),
        '2026-12-01',
        '2026-12-07',
      ),
    ).toEqual([]);
  });
});

describe('просроченное у среза с сегодняшним днём', () => {
  it('отчёты, оплаты и задачи до начала периода; «На месяц» — по концу месяца', () => {
    const data = input({
      reports: [
        rep({
          id: 'r',
          due: '2026-11-10',
          overdue: true,
          payDue: '2026-11-05',
          payOverdue: true,
          amount: 10,
        }),
        rep({ id: 'in', due: '2026-11-18', overdue: false }),
      ],
      tasks: [
        task({ id: 't', date: '2026-11-17', overdue: true }),
        task({ id: 'm', date: '2026-10-31', term: 'month', overdue: true }),
        task({ id: 'mNow', date: '2026-11-30', term: 'month', overdue: false }),
      ],
    });
    expect(calOverdue(data, view(), TODAY).map((e) => `${e.k}:${idOf(e)}`)).toEqual([
      'due:r',
      'pay:r',
      'task:t',
      'task:m',
    ]);
    expect(
      calOverdue({ ...data, taxpay: false }, view({ grp: 'rep' }), TODAY).map((e) => e.k),
    ).toEqual(['due']);
    expect(calOverdue(data, view({ filters: { kinds: ['task'] } }), TODAY).map((e) => e.k)).toEqual(
      ['task', 'task'],
    );
  });
});

describe('числа клеток и строки дня', () => {
  const reports = [
    rep({ id: 'a', due: '2026-11-20' }),
    rep({ id: 'b', due: '2026-11-20', typeCode: 'NDS' }),
    rep({ id: 'c', due: '2026-11-20', typeCode: 'NDS' }),
    rep({ id: 'd', due: '2026-11-20', overdue: true }),
  ];
  const tasks = [
    task({ id: 't', date: '2026-11-20' }),
    task({ id: 'm', date: '2026-11-30', term: 'month' }),
  ];

  it('просроченное — отдельным числом, «На месяц» — полосой месяца', () => {
    const ev = calEvents(input({ reports, tasks }), view(), '2026-11-01', '2026-11-30');
    expect(calCounts(ev)).toEqual({ due: 3, 'due!': 1, task: 2 });
    const grid = calGrid(ev);
    expect(grid.days['2026-11-20']).toEqual({ due: 3, 'due!': 1, task: 1 });
    expect(grid.months['2026-11']).toEqual({ task: 1 });
  });

  it('группы видов отчётов — просроченные и большие сверху, задачи — после', () => {
    const ev = calEvents(input({ reports, tasks }), view(), '2026-11-20', '2026-11-20');
    expect(calChips(ev)).toEqual([
      { k: 'due', over: true, typeCode: 'EN', n: 1 },
      { k: 'due', over: false, typeCode: 'NDS', n: 2 },
      { k: 'due', over: false, typeCode: 'EN', n: 1 },
      { k: 'task', over: false, id: 't' },
      { k: 'task', over: false, id: 'm' },
    ]);
  });
});

describe('«Статистика»', () => {
  const sr = (o: Partial<CalStatReport> & Pick<CalStatReport, 'id' | 'due'>): CalStatReport => ({
    ...rep(o),
    stat: o.stat ?? calStatStatus(o.status ?? 'todo', null),
  });
  const reports = [
    sr({ id: 'a', due: '2026-11-20' }),
    sr({
      id: 'b',
      due: '2026-11-21',
      status: 'submitted',
      stat: calStatStatus('submitted', 'waiting'),
      responsibleId: 'e2',
    }),
    sr({ id: 'c', due: '2026-11-02', overdue: true, status: 'needs_fix' }),
    sr({ id: 'pay', due: '2026-11-20', act: 'pay' }),
    sr({ id: 'out', due: '2026-12-01' }),
  ];
  const tasks = [
    task({ id: 't1', date: '2026-11-20', status: 'done' }),
    task({ id: 't2', date: '2026-11-21', overdue: true, executorId: 'e2' }),
    task({ id: 'm', date: '2026-11-30', term: 'month', status: 'on_confirm' }),
    task({ id: 'x', date: '2026-11-21', status: 'cancelled' }),
  ];

  it('статус «Сдан» делится по отметке подтверждения', () => {
    expect(calStatStatus('submitted', null)).toBe('submitted');
    expect(calStatStatus('submitted', 'waiting')).toBe('waiting');
    expect(calStatStatus('submitted', 'confirmed')).toBe('confirmed');
    expect(calStatStatus('needs_fix', null)).toBe('needs_fix');
  });

  it('отчёты со сроком сдачи и задачи периода по статусам, флажки видов не действуют', () => {
    const s = calStats(
      { reports, tasks, tasksOn: true },
      view({ filters: { kinds: [], over: true } }),
      '2026-11-01',
      '2026-11-30',
      { reportsAll: false, tasksAll: false },
    );
    expect(s.reports).toEqual({
      total: 3,
      over: 1,
      byStatus: [
        { status: 'todo', n: 1 },
        { status: 'needs_fix', n: 1 },
        { status: 'waiting', n: 1 },
      ],
    });
    expect(s.tasks).toEqual({
      total: 3,
      over: 1,
      byStatus: [
        { status: 'todo', n: 1 },
        { status: 'on_confirm', n: 1 },
        { status: 'done', n: 1 },
      ],
    });
    expect(s.employees).toBeNull();
  });

  it('по сотрудникам — только тем, кто видит чужое; мини-кнопка убирает часть', () => {
    const s = calStats({ reports, tasks, tasksOn: true }, view(), '2026-11-01', '2026-11-30', {
      reportsAll: true,
      tasksAll: false,
    });
    expect(s.employees).toEqual([
      { employeeId: ME, reports: { n: 2, done: 0, over: 1 }, tasks: null },
      { employeeId: 'e2', reports: { n: 1, done: 1, over: 0 }, tasks: null },
    ]);
    const onlyTasks = calStats(
      { reports, tasks, tasksOn: true },
      view({ grp: 'task' }),
      '2026-11-01',
      '2026-11-30',
      {
        reportsAll: true,
        tasksAll: true,
      },
    );
    expect(onlyTasks.reports).toBeNull();
    expect(onlyTasks.employees).toEqual([
      { employeeId: ME, reports: null, tasks: { n: 2, done: 2, over: 0 } },
      { employeeId: 'e2', reports: null, tasks: { n: 1, done: 0, over: 1 } },
    ]);
    expect(
      calStats({ reports, tasks, tasksOn: false }, view(), '2026-11-01', '2026-11-30', {
        reportsAll: false,
        tasksAll: true,
      }).tasks,
    ).toBeNull();
  });
});

describe('прогноз: периоды назначения со сроком в периоде', () => {
  const calendar = productionCalendar([]);
  const rule = (o: Partial<EffectiveRule> = {}): EffectiveRule => ({
    code: 'X',
    kind: 'regime',
    period: 'Q',
    dueDay: 25,
    dueAfter: 1,
    dueMonth: null,
    dueFrom: 'end',
    oneOff: false,
    act: 'sub',
    payDay: null,
    payAfter: null,
    payMonth: null,
    paySchedule: null,
    shiftToWorkday: false,
    skipQuarters: [],
    periodPerAssignment: false,
    benefitCode: null,
    termDays: null,
    ...o,
  });

  it('срок каждого периода — по правилу сроков', () => {
    const r = rule();
    const got = calForecastStarts(
      r,
      { from: '2026-01-01', to: '2027-12-31', assignFrom: null, assignUntil: null },
      calendar,
    );
    expect(got.length).toBeGreaterThan(0);
    for (const x of got)
      expect(x.due).toBe(reportDue(r, { period: 'Q', start: x.start }, calendar).due);
    expect(got.every((x) => x.due >= '2026-01-01' && x.due <= '2027-12-31')).toBe(true);
  });

  it('пропущенный квартал, окно назначения и разовые виды', () => {
    const all = calForecastStarts(
      rule(),
      { from: '2026-01-01', to: '2026-12-31', assignFrom: null, assignUntil: null },
      calendar,
    ).map((x) => x.start);
    const skip = calForecastStarts(
      rule({ skipQuarters: [4] }),
      { from: '2026-01-01', to: '2026-12-31', assignFrom: null, assignUntil: null },
      calendar,
    ).map((x) => x.start);
    // IV квартал 2025 года сдаётся в январе 2026-го.
    expect(all).toContain('2025-10-01');
    expect(skip).not.toContain('2025-10-01');
    expect(skip).toHaveLength(all.length - 1);
    const win = calForecastStarts(
      rule(),
      { from: '2026-01-01', to: '2026-12-31', assignFrom: '2026-04-01', assignUntil: '2026-07-01' },
      calendar,
    ).map((x) => x.start);
    expect(win.every((s) => s >= '2026-04-01' && s <= '2026-07-01')).toBe(true);
    expect(win.length).toBeGreaterThan(0);
    expect(
      calForecastStarts(
        rule({ oneOff: true }),
        { from: '2026-01-01', to: '2026-12-31', assignFrom: null, assignUntil: null },
        calendar,
      ),
    ).toEqual([]);
  });
});
