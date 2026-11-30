import { describe, expect, it } from 'vitest';
import { calDefaultFilters } from './events';
import {
  calIsInit,
  calListTarget,
  calPeriod,
  calQuick,
  calReset,
  calSavedOf,
  calShift,
  calStatTarget,
  calStateOf,
  calSwipeSel,
  calViewRange,
} from './view';

// Сегодня — среда, 18.11.2026 (прототип: TODAY демо-данных).
const TODAY = '2026-11-18';

describe('вид календаря (прототип calendar.js)', () => {
  it('состояние из сохранённого: неизвестное — по умолчанию, мини-кнопки — только на «Главной»', () => {
    const fresh = calStateOf('home', undefined, TODAY);
    expect(fresh).toMatchObject({ view: 'month', anchor: TODAY, grp: 'all', hol: true, sel: null });
    expect(fresh.f).toEqual(calDefaultFilters('home'));
    expect(calIsInit('home', fresh, TODAY)).toBe(true);

    const saved = calStateOf(
      'rep',
      {
        view: 'week',
        grp: 'task',
        hol: false,
        f: { kinds: ['due', 'task', 'x' as never], who: 'byme', over: true },
      },
      TODAY,
    );
    expect(saved).toMatchObject({ view: 'week', grp: 'all', hol: false });
    // «Задачи» в «Отчетах» не бывает; «Поставленные мной» — только в «Задачах».
    expect(saved.f).toMatchObject({ kinds: ['due'], who: 'all', over: true });
    expect(calIsInit('rep', saved, TODAY)).toBe(false);
    expect(calStateOf('task', { f: { who: 'byme' } }, TODAY).f.who).toBe('byme');
    expect(calStateOf('home', { view: 'year' as never, grp: 'rep' }, TODAY)).toMatchObject({
      view: 'month',
      grp: 'rep',
    });

    // Сохраняется вид, мини-кнопки, праздники и фильтры — не якорь и не срез.
    const back = calStateOf('rep', calSavedOf(saved), '2027-01-05');
    expect(back).toEqual({ ...saved, anchor: '2027-01-05' });
  });

  it('первоначальный вид: срез, «Весь календарь», другой месяц — уже не он; «Сбросить» возвращает', () => {
    const st = calStateOf('home', undefined, TODAY);
    expect(calIsInit('home', { ...st, sel: { from: TODAY, to: TODAY } }, TODAY)).toBe(false);
    expect(calIsInit('home', { ...st, noDef: true }, TODAY)).toBe(false);
    expect(calIsInit('home', { ...st, anchor: '2026-12-01' }, TODAY)).toBe(false);
    expect(calIsInit('home', { ...st, anchor: '2026-11-01' }, TODAY)).toBe(true);
    expect(calIsInit('home', { ...st, hol: false }, TODAY)).toBe(false);
    expect(calIsInit('home', calReset('home', TODAY), TODAY)).toBe(true);
  });

  it('период вида, стрелки и быстрый срез', () => {
    expect(calViewRange('month', TODAY)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(calViewRange('list', TODAY)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(calViewRange('week', TODAY)).toEqual({ from: '2026-11-16', to: '2026-11-22' });
    expect(calViewRange('day', TODAY)).toEqual({ from: TODAY, to: TODAY });

    expect(calShift('month', TODAY, 1, TODAY)).toBe('2026-12-01');
    expect(calShift('month', '2026-12-01', -1, TODAY)).toBe(TODAY);
    expect(calShift('list', '2027-01-01', -1, TODAY)).toBe('2026-12-01');
    expect(calShift('week', TODAY, -1, TODAY)).toBe('2026-11-11');
    expect(calShift('day', TODAY, 1, TODAY)).toBe('2026-11-19');
    expect(calShift('week', '2026-01-01', 0, TODAY)).toBe(TODAY);

    expect(calQuick('d', TODAY)).toEqual({ from: TODAY, to: TODAY });
    expect(calQuick('w', TODAY)).toEqual({ from: '2026-11-16', to: '2026-11-22' });
    expect(calQuick('m', TODAY)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });

  it('период «Статистики»: срез или то, что показывает календарь; листание среза на телефоне', () => {
    const st = calStateOf('home', undefined, TODAY);
    expect(calPeriod(st)).toEqual({ from: '2026-11-01', to: '2026-11-30', sel: false });
    expect(calPeriod({ ...st, view: 'week' })).toEqual({
      from: '2026-11-16',
      to: '2026-11-22',
      sel: false,
    });
    expect(calPeriod({ ...st, view: 'list' })).toEqual({
      from: '2026-11-01',
      to: '2026-11-30',
      sel: false,
    });
    expect(calPeriod({ ...st, sel: { from: '2026-11-05', to: '2026-11-05' } })).toEqual({
      from: '2026-11-05',
      to: '2026-11-05',
      sel: true,
    });
    expect(calSwipeSel({ from: TODAY, to: TODAY }, 1)).toEqual({
      from: '2026-11-25',
      to: '2026-11-25',
    });
    expect(calSwipeSel({ from: '2026-11-18', to: '2026-11-24' }, -1)).toEqual({
      from: '2026-11-09',
      to: '2026-11-15',
    });
  });

  it('«Открыть списком» и чипы «Статистики» — список с фильтром периода', () => {
    const r = { type: 'date', from: '2026-11-01', to: '2026-11-30' };
    expect(calListTarget('due', r.from, r.to, false)).toEqual({
      module: 'reports',
      tab: 'all',
      filters: { status: { type: 'enum', vals: ['todo', 'in_progress', 'needs_fix'] }, due: r },
    });
    expect(calListTarget('done', r.from, r.to, false).filters.status).toEqual({
      type: 'enum',
      vals: ['submitted'],
    });
    expect(calListTarget('pay', r.from, r.to, false).filters).toEqual({
      paymentStatus: { type: 'enum', vals: ['unpaid', 'partial'] },
      payDue: r,
      amount: { type: 'num', from: 1 },
    });
    expect(calListTarget('task', r.from, r.to, true)).toMatchObject({
      module: 'tasks',
      tab: 'all',
    });
    expect(calListTarget('task', r.from, r.to, false).tab).toBe('mine');

    expect(calStatTarget('rep', 'needs_fix', r.from, r.to, false).filters).toEqual({
      status: { type: 'enum', vals: ['needs_fix'] },
      due: r,
    });
    expect(calStatTarget('rep', 'waiting', r.from, r.to, false).filters).toEqual({
      status: { type: 'enum', vals: ['submitted'] },
      due: r,
      confirm: { type: 'enum', vals: ['waiting'] },
    });
    expect(calStatTarget('rep', 'confirmed', r.from, r.to, false).filters.status).toEqual({
      type: 'enum',
      vals: ['submitted'],
    });
    expect(calStatTarget('task', 'rework', r.from, r.to, false)).toEqual({
      module: 'tasks',
      tab: 'mine',
      filters: { status: { type: 'enum', vals: ['rework'] }, date: r },
    });
  });
});
