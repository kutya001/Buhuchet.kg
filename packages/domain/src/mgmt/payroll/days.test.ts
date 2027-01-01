import { describe, expect, it } from 'vitest';
import {
  payAbsencePlan,
  payHoursToStore,
  payMarkOfText,
  payMarkRanges,
  type PayAbsenceRecord,
} from './days';
import { payResponsibleAt, payVacationLeft } from './calc';
import type { PayTerm } from './types';

const abs = (
  id: string,
  from: string,
  to: string,
  kind: 'vac' | 'sick' = 'vac',
  sum: number | null = null,
): PayAbsenceRecord => ({ id, kind, from, to, sum });

describe('правка отсутствий из табеля', () => {
  it('часы посреди отпуска делят его на два', () => {
    expect(
      payAbsencePlan([abs('1', '2027-01-11', '2027-01-20')], '2027-01-14', '2027-01-15', null),
    ).toEqual({
      remove: [],
      update: [abs('1', '2027-01-11', '2027-01-13')],
      create: [{ kind: 'vac', from: '2027-01-16', to: '2027-01-20', sum: null }],
    });
  });
  it('соседние дни того же вида продлевают и соединяют', () => {
    const plan = payAbsencePlan(
      [abs('1', '2027-01-11', '2027-01-12'), abs('2', '2027-01-14', '2027-01-15')],
      '2027-01-13',
      '2027-01-13',
      'vac',
    );
    expect(plan).toEqual({
      remove: ['2'],
      update: [abs('1', '2027-01-11', '2027-01-15')],
      create: [],
    });
  });
  it('больничный в новый месяц не переходит, у отделённого конца сумма 0', () => {
    expect(
      payAbsencePlan(
        [abs('1', '2027-01-30', '2027-01-31', 'sick', 500)],
        '2027-02-01',
        '2027-02-01',
        'sick',
      ).create,
    ).toEqual([{ kind: 'sick', from: '2027-02-01', to: '2027-02-01', sum: null }]);
    expect(
      payAbsencePlan(
        [abs('1', '2027-01-11', '2027-01-20', 'sick', 500)],
        '2027-01-14',
        '2027-01-14',
        null,
      ).create[0]?.sum,
    ).toBe(0);
  });
  it('уже отмеченные дни не меняются, накрытое целиком удаляется', () => {
    const one = [abs('1', '2027-01-11', '2027-01-20')];
    expect(payAbsencePlan(one, '2027-01-12', '2027-01-13', 'vac')).toEqual({
      remove: [],
      update: [],
      create: [],
    });
    expect(payAbsencePlan(one, '2027-01-11', '2027-01-20', 'sick').remove).toEqual(['1']);
  });
});

describe('клетка табеля', () => {
  const full = { rate: 1 };
  it.each([
    ['О', true, 'vac'],
    ['б', true, 'sick'],
    ['бс', true, 'free'],
    ['', true, null],
    ['В', true, null],
    ['½', true, 4],
    ['½', false, undefined],
    ['7,5', true, 7.5],
    ['0', false, null],
    ['25', true, 'bad'],
    ['x', true, 'bad'],
  ] as const)('«%s», рабочий %s → %s', (text, working, want) =>
    expect(payMarkOfText(text, full, working)).toBe(want),
  );
  it('часы по графику не хранятся', () => {
    expect(payHoursToStore(8, full, true)).toBeNull();
    expect(payHoursToStore(0, full, false)).toBeNull();
    expect(payHoursToStore(0, full, true)).toBe(0);
    expect(payHoursToStore('vac', full, true)).toBeNull();
    expect(payHoursToStore(4, { rate: 0.5 }, true)).toBeNull();
  });
  it('подряд идущие одинаковые отметки — один отрезок', () => {
    expect(
      payMarkRanges([
        { day: '2027-01-12', mark: 'vac' },
        { day: '2027-01-11', mark: 'vac' },
        { day: '2027-01-14', mark: 'vac' },
        { day: '2027-01-13', mark: 8 },
      ]),
    ).toEqual([
      { from: '2027-01-11', to: '2027-01-12', kind: 'vac' },
      { from: '2027-01-13', to: '2027-01-13', kind: null },
      { from: '2027-01-14', to: '2027-01-14', kind: 'vac' },
    ]);
  });
});

describe('ответственный по дням', () => {
  const r = {
    current: 'c',
    log: [
      { from: '2027-01-20', personId: 'c', was: 'b' },
      { from: '2027-01-10', personId: 'b', was: 'a' },
    ],
  };
  it('до первой записи — прежний, дальше — по датам', () => {
    expect(payResponsibleAt(r, '2027-01-09')).toBe('a');
    expect(payResponsibleAt(r, '2027-01-10')).toBe('b');
    expect(payResponsibleAt(r, '2027-01-25')).toBe('c');
    expect(payResponsibleAt({ current: 'c', log: [] }, '2027-01-01')).toBe('c');
  });
});

describe('остаток отпуска', () => {
  const term = { from: '2026-01-01', hired: '2026-01-01', kind: 'td' } as PayTerm;
  it('28 дней за год минус использованные; у стажёра и ИП — нет', () => {
    expect(
      payVacationLeft(
        { terms: [term], absences: [abs('1', '2026-07-01', '2026-07-14')] },
        0,
        '2026-01-01',
        '2026-12-31',
      ),
    ).toBe(14);
    expect(
      payVacationLeft(
        { terms: [{ ...term, kind: 'ip' }], absences: [] },
        5,
        '2026-01-01',
        '2026-12-31',
      ),
    ).toBeNull();
  });
});
