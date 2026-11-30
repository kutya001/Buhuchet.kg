import { describe, expect, it } from 'vitest';
import { calDefaultFilters } from './events';
import { calSliceQuery, calSliceRead } from './slice-list';

// Таблица среза «Отчетов» и «Задач»: период и «Фильтры» календаря уходят в запрос списка и читаются
// сервером только в пределах своего места.

describe('Параметры таблицы среза', () => {
  it('по умолчанию — только период и включённые виды места', () => {
    expect(calSliceQuery('rep', calDefaultFilters('rep'), '2026-11-01', '2026-11-30')).toEqual({
      from: '2026-11-01',
      to: '2026-11-30',
      ck: 'due,fc,pay,done',
    });
    expect(calSliceQuery('task', calDefaultFilters('task'), '2026-11-30', '2026-11-30').ck).toBe(
      'task,ser',
    );
  });

  it('изменённые фильтры уходят параметрами и читаются обратно', () => {
    const f = {
      ...calDefaultFilters('task'),
      kinds: ['task', 'tdone'] as const,
      who: 'byme' as const,
      emp: 'e1',
      cp: 'gen',
      cat: 'КАТ-1',
      over: true,
    };
    const q = calSliceQuery('task', { ...f, kinds: [...f.kinds] }, '2026-11-01', '2026-11-07');
    expect(q).toEqual({
      from: '2026-11-01',
      to: '2026-11-07',
      ck: 'task,tdone',
      cwho: 'byme',
      cemp: 'e1',
      ccp: 'gen',
      ccat: 'КАТ-1',
      cover: '1',
    });
    const read = calSliceRead('task', q);
    expect([...read.kinds]).toEqual(['task', 'tdone']);
    expect(read).toMatchObject({ who: 'byme', emp: 'e1', cp: 'gen', cat: 'КАТ-1', over: true });
  });

  it('сервер отбрасывает чужие виды, «Поставленные мной» и «Общие задачи» у отчётов', () => {
    const read = calSliceRead('rep', {
      from: '2026-11-01',
      to: '2026-11-30',
      ck: 'due,task,done,x',
      cwho: 'byme',
      ccp: 'gen',
      ccat: 'КАТ-1',
      crt: 'en',
    });
    expect([...read.kinds]).toEqual(['due', 'done']);
    expect(read).toMatchObject({ who: 'all', cp: null, cat: null, rt: 'en', over: false });
    expect(
      calSliceRead('task', { from: '2026-11-01', to: '2026-11-01', ck: '', crt: 'en' }).rt,
    ).toBe(null);
  });
});
