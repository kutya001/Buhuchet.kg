import { calDefaultFilters, calStateOf, defaultUiTexts, type CalState } from '@buhuchet/domain';
import type { CalendarData } from '@buhuchet/shared';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import { waitingText } from '../home/home-waiting';
import { seriesCurrent, seriesEndText } from './calendar-series';
import {
  calLookups,
  countList,
  countText,
  dayTitle,
  fetchRange,
  filterChips,
  monthCells,
  prodCalendarOf,
  rangeLabel,
  viewTitle,
  dayFacts,
  extraRanges,
  mergeCalendarData,
  whoText,
} from './calendar-model';

// Подписи и правила экрана календаря (доработки 29.11.2026; прототип modules/calendar.js): числа
// клеток словами, подписи периода, какой период спросить у сервера, чипы фильтров, праздники,
// окно повтора и «Ждут моих действий».

const t = makeTranslate(defaultUiTexts());
const TODAY = '2026-11-30';

const options: CalendarData['options'] = {
  employees: [{ id: 'e1', name: 'Айгуль' }],
  contractors: [{ id: 'c1', name: 'ОсОО Альфа' }],
  reportTypes: [{ id: 'en', name: 'ЕН' }],
  categories: [{ id: 'gen', name: 'Общее' }],
};

describe('Календарь: подписи', () => {
  it('числа клетки — по порядку прототипа, словами с формами числа', () => {
    expect(countList({ task: 2, 'due!': 1, due: 3, fc: 4 }).map((x) => x.key)).toEqual([
      'due!',
      'due',
      'task',
      'fc',
    ]);
    expect(countText(t, 'due', 3)).toBe('3 к сдаче');
    expect(countText(t, 'task', 2)).toBe('2 задачи');
    expect(countText(t, 'task', 5)).toBe('5 задач');
    expect(countText(t, 'pay!', 1)).toBe('1 оплата');
    expect(countText(t, 'fc', 4)).toBe('≈ 4 прогноз');
  });

  it('период: день, целый месяц, неделя через тире; заголовок шапки с годом', () => {
    expect(dayTitle(t, '2026-10-19')).toBe('Понедельник, 19 октября');
    expect(rangeLabel(t, '2026-10-19', '2026-10-19')).toBe('Понедельник, 19 октября');
    expect(rangeLabel(t, '2026-10-01', '2026-10-31')).toBe('Октябрь 2026');
    expect(rangeLabel(t, '2026-10-19', '2026-10-25')).toBe('19 октября — 25 октября');
    expect(viewTitle(t, { view: 'month', anchor: '2026-11-30' })).toBe('Ноябрь 2026');
    expect(viewTitle(t, { view: 'list', anchor: '2026-11-30' })).toBe('Ноябрь 2026');
    expect(viewTitle(t, { view: 'week', anchor: '2026-11-30' })).toBe('30 ноября — 6 декабря 2026');
    expect(viewTitle(t, { view: 'day', anchor: '2026-11-30' })).toBe('Понедельник, 30 ноября 2026');
  });

  it('у сервера спрашивается вся сетка месяца (6 недель), у недели и дня — они сами', () => {
    expect(fetchRange({ view: 'month', anchor: '2026-11-30' })).toEqual({
      from: '2026-10-26',
      to: '2026-12-06',
    });
    expect(fetchRange({ view: 'list', anchor: '2026-11-10' })).toEqual({
      from: '2026-10-26',
      to: '2026-12-06',
    });
    expect(fetchRange({ view: 'week', anchor: '2026-11-26' })).toEqual({
      from: '2026-11-23',
      to: '2026-11-29',
    });
    expect(fetchRange({ view: 'day', anchor: '2026-11-26' })).toEqual({
      from: '2026-11-26',
      to: '2026-11-26',
    });
  });

  it('сверх сетки спрашиваются срез, период «Статистики» и сегодня, если их в сетке нет', () => {
    const base = calStateOf('home', undefined, TODAY);
    const grid = { from: '2026-10-26', to: '2026-12-06' };
    expect(extraRanges(base, TODAY, grid)).toEqual([]);
    // Листнули на январь: «Сегодня и просроченное» остаётся — сегодня спрашивается отдельно.
    const jan: CalState = { ...base, anchor: '2027-01-15' };
    expect(extraRanges(jan, TODAY, fetchRange(jan))).toEqual([{ from: TODAY, to: TODAY }]);
    // Неделя со срезом «Месяц»: месяц целиком.
    const week: CalState = {
      ...base,
      view: 'week',
      sel: { from: '2026-11-01', to: '2026-11-30' },
    };
    expect(extraRanges(week, TODAY, fetchRange(week))).toEqual([
      { from: '2026-11-01', to: '2026-11-30' },
    ]);
  });

  it('ответы периодов сливаются без повторов одной записи', () => {
    const d = (reports: string[], tasks: string[]) =>
      ({
        reports: reports.map((id) => ({ id })),
        forecast: [{ contractorId: 'c', typeCode: 'en', periodStart: '2026-10-01' }],
        tasks: tasks.map((id) => ({ id })),
        series: [{ id: 's1' }],
      }) as never;
    const m = mergeCalendarData(d(['r1', 'r2'], ['t1']), [d(['r2', 'r3'], ['t1', 't2'])]);
    expect(m.reports.map((x) => x.id)).toEqual(['r1', 'r2', 'r3']);
    expect(m.tasks.map((x) => x.id)).toEqual(['t1', 't2']);
    expect(m.forecast).toHaveLength(1);
    expect(m.series).toHaveLength(1);
  });

  it('сетка месяца — 6 недель с понедельника; на телефоне со срезом — неделя выбранного дня', () => {
    expect(monthCells({ anchor: '2026-11-30', sel: null }, true)).toEqual({
      start: '2026-10-26',
      weeks: 6,
    });
    const sel = { from: '2026-11-12', to: '2026-11-12' };
    expect(monthCells({ anchor: '2026-11-30', sel }, true)).toEqual({
      start: '2026-11-09',
      weeks: 1,
    });
    expect(monthCells({ anchor: '2026-11-30', sel }, false).weeks).toBe(6);
  });
});

describe('Календарь: фильтры и праздники', () => {
  it('чипы — только при изменённых фильтрах, в порядке прототипа', () => {
    expect(filterChips(t, 'home', calDefaultFilters('home'), options)).toEqual([]);
    const f = {
      ...calDefaultFilters('home'),
      kinds: calDefaultFilters('home')
        .kinds.filter((k) => k !== 'fc')
        .concat('done'),
      who: 'mine' as const,
      emp: 'e1',
      cp: 'gen',
      rt: 'en',
      over: true,
    };
    expect(filterChips(t, 'home', f, options)).toEqual([
      'Скрыто: прогноз отчётов',
      'Показаны: сданные отчёты',
      'Только моё',
      'Сотрудник: Айгуль',
      'Контрагент: Общие задачи',
      'Вид отчёта: ЕН',
      'Только просроченное',
    ]);
    const task = { ...calDefaultFilters('task'), who: 'mine' as const, emp: 'e1' };
    expect(filterChips(t, 'task', task, options)).toEqual(['Мои', 'Исполнитель: Айгуль']);
  });

  it('праздник и рабочая суббота — только при «Праздники»; выходной — всегда', () => {
    const cal = prodCalendarOf([
      {
        year: 2026,
        days: [
          { date: '2026-11-07', kind: 'holiday', name: 'День истории' },
          { date: '2026-11-14', kind: 'workday', name: null },
        ],
      } as never,
    ]);
    expect(dayFacts(cal, '2026-11-07', true)).toMatchObject({
      working: false,
      holiday: 'День истории',
    });
    expect(dayFacts(cal, '2026-11-07', false).holiday).toBe('');
    expect(dayFacts(cal, '2026-11-14', true)).toMatchObject({ working: true, workSat: true });
    expect(dayFacts(cal, '2026-11-14', false).workSat).toBe(false);
    expect(dayFacts(cal, '2026-11-15', true).working).toBe(false);
  });

  it('сохранённый вид проходит через состояние без чужих значений', () => {
    const st = calStateOf('home', { view: 'list', grp: 'rep', hol: false }, TODAY);
    expect(st).toMatchObject({ view: 'list', grp: 'rep', hol: false, sel: null });
  });
});

describe('Календарь: названия строк, окно повтора, «Ждут моих действий»', () => {
  it('короткое имя вида — из отчётов и прогноза, иначе из списка «Фильтров»', () => {
    const look = calLookups({
      reports: [{ typeCode: 'soc', typeShort: 'Соцфонд' }],
      forecast: [],
      tasks: [{ id: 't1', title: 'Сверка' }],
      series: [{ id: 's1', title: 'Отчёт в банк' }],
      options,
    } as never);
    expect(look.typeShort.get('soc')).toBe('Соцфонд');
    expect(look.typeShort.get('en')).toBe('ЕН');
    expect(look.task.get('t1')?.title).toBe('Сверка');
    expect(look.seriesTitle.get('s1')).toBe('Отчёт в банк');
    expect(whoText(t, null)).toBe('нет ответственного');
  });

  it('ближайшая задача повтора — первая со сроком с сегодня, иначе последняя; окончание словами', () => {
    const items = [
      { id: 'c', dueDate: '2026-12-30', term: 'day', executor: null, status: 'todo' },
      { id: 'b', dueDate: '2026-11-30', term: 'day', executor: null, status: 'todo' },
      { id: 'a', dueDate: '2026-10-30', term: 'day', executor: null, status: 'done' },
    ] as never[];
    expect(seriesCurrent(items, TODAY)?.id).toBe('b');
    expect(seriesCurrent(items, '2027-01-01')?.id).toBe('c');
    expect(seriesCurrent([], TODAY)).toBeNull();
    expect(seriesEndText(t, { kind: 'never' })).toBe('Никогда');
    expect(seriesEndText(t, { kind: 'date', date: '2027-03-01' })).toBe('До 01.03.2027');
    expect(seriesEndText(t, { kind: 'count', count: 3 })).toBe('3 повтора');
  });

  it('вторая строка «Ждут моих действий»: причина и кто выполнил', () => {
    const row = (kind: string, reason = '', who: string | null = 'Айгуль') =>
      ({ kind, id: 'x', title: 'T', reason, who }) as never;
    expect(waitingText(t, row('report_fix'))).toBe('Отчёт вернули на исправление');
    expect(waitingText(t, row('task_rework'))).toBe('Задачу вернули на доработку');
    expect(waitingText(t, row('task_rework', 'нет файла'))).toBe(
      'Задачу вернули на доработку: нет файла',
    );
    expect(waitingText(t, row('task_confirm'))).toBe('Ждёт вашего подтверждения · выполнил Айгуль');
    expect(waitingText(t, row('series_stopped', 'исполнитель заблокирован'))).toBe(
      'Повтор остановлен: исполнитель заблокирован',
    );
    expect(waitingText(t, row('report_confirm', '', null))).toBe(
      'Сдан, ждёт вашего подтверждения · —',
    );
    const ai = { kind: 'ai_prop', id: 'x', title: 'T', reason: '', who: null };
    expect(waitingText(t, { ...ai, ai: { kind: 'sums', till: '2026-10-25' } } as never)).toBe(
      'Предложение от ИИ: суммы к уплате · до 25.10.2026',
    );
    expect(waitingText(t, row('ai_send'))).toBe('Текст принят, осталось отправить клиенту');
  });
});
