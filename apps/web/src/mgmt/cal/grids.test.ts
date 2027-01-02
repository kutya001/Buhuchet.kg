import type { MgmtPlanRow } from '@buhuchet/shared';
import { describe, expect, it } from 'vitest';
import { cellLines, plannedPreset } from './grids';

// Клетка дня и «Запланировать» (прототип v229 `maMonthG`, `maCalPre`; правила Х5, Х7).

const row = (o: Partial<MgmtPlanRow>) =>
  ({
    groupKey: 'rent',
    group: 'Аренда',
    icon: 'exp:rent',
    dir: 'out',
    status: 'wait',
    sum: 0,
    fact: 0,
    left: 0,
    estimated: false,
    ...o,
  }) as MgmtPlanRow;

describe('клетка дня календаря', () => {
  it('платежи одного вида — одной строкой, расход выше прихода, просрочка видна', () => {
    const lines = cellLines([
      row({ groupKey: 'fee', group: 'Обслуживание', dir: 'in', left: 900 }),
      row({ left: 300 }),
      row({ left: 200, status: 'overdue', estimated: true }),
    ]);
    expect(lines.map((x) => [x.name, x.sum, x.late, x.estimated])).toEqual([
      ['Аренда', 500, true, true],
      ['Обслуживание', 900, false, false],
    ]);
  });
});

describe('с чем открывается «Запланировать»', () => {
  const o = { view: 'm', month: '2027-02', day: '', today: '2027-01-02' } as const;
  it('выбранный день, иначе первое число не текущего месяца', () => {
    expect(plannedPreset({ ...o, day: '2027-02-10' })).toEqual({
      month: '2027-02',
      date: '2027-02-10',
    });
    expect(plannedPreset(o)).toEqual({ month: '2027-02', date: '2027-02-01' });
    expect(plannedPreset({ ...o, month: '2027-01' })).toEqual({ month: '2027-01' });
  });
  it('день другого месяца, виды «Год» и «Повторяющиеся» его не подставляют', () => {
    expect(plannedPreset({ ...o, day: '2027-01-10' }).date).toBe('2027-02-01');
    expect(plannedPreset({ ...o, view: 'y', day: '2027-02-10' }).date).toBe('2027-02-01');
    expect(plannedPreset({ ...o, view: 'rec', day: '2027-02-10' })).toEqual({});
  });
});
