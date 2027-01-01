import { describe, expect, it } from 'vitest';
import { MONTH_TOTAL_KEYS, type MonthTotals } from '../constants';
import {
  closingBroken,
  closingBrokenShown,
  closingConditions,
  closingDiff,
  closingLater,
  closingMoveDates,
  closingMovedDue,
  closingProgress,
  closingState,
  closingWorkMonth,
  type ClosingFacts,
} from './document';
import {
  closedFromText,
  closedReportMoveAllowed,
  closedValueLocked,
  firstOpenMonth,
  monthsOf,
  sectionClosed,
} from './lock';

/* Документ «Закрытие месяца» и закрытый месяц (правила v229 Н1–Н10, О1–О5; прототип modules/mgmt-close.js). */

const facts = (patch: Partial<ClosingFacts> = {}): ClosingFacts => ({
  month: '2026-11',
  today: '2026-12-10',
  since: '2026-10',
  previousClosed: true,
  people: 2,
  sheet: 'ok',
  reportsOpen: 0,
  reportsWaiting: 0,
  tasksLeft: 0,
  tasksPending: 0,
  unreconciled: [],
  withoutAccount: 0,
  kpiEmpty: 0,
  plannedDue: 0,
  ...patch,
});
const failed = (patch: Partial<ClosingFacts>) =>
  closingConditions(facts(patch))
    .filter((c) => !c.ok)
    .map((c) => c.key);
const totals = (patch: Partial<MonthTotals> = {}): MonthTotals => ({
  ...(Object.fromEntries(MONTH_TOTAL_KEYS.map((k) => [k, 0])) as MonthTotals),
  ...patch,
});

describe('условия закрытия', () => {
  it('всё выполнено — 7 из 7; каждое нарушение называет своё условие', () => {
    expect(closingProgress(closingConditions(facts()))).toEqual({ done: 7, total: 7, ready: true });
    expect(failed({ today: '2026-11-30' })).toEqual(['end']);
    expect(failed({ previousClosed: false })).toEqual(['prev']);
    expect(failed({ sheet: 'draft' })).toEqual(['pay']);
    expect(failed({ reportsOpen: 1 })).toEqual(['rep']);
    expect(failed({ reportsWaiting: 1 })).toEqual(['rep']);
    expect(failed({ tasksLeft: 1 })).toEqual(['task']);
    expect(failed({ withoutAccount: 1 })).toEqual(['acc']);
  });

  it('первый месяц учёта прошлого не ждёт; без людей на зарплате начисление не нужно', () => {
    const first = closingConditions(facts({ since: '2026-11', previousClosed: false }));
    expect(first.map((c) => c.key)).not.toContain('prev');
    expect(closingProgress(first).ready).toBe(true);
    expect(failed({ people: 0, sheet: 'none' })).toEqual([]);
  });

  it('сверка: в условии все счета без неё, кнопка открывает первый', () => {
    const rec = closingConditions(
      facts({
        unreconciled: [
          { key: 'a', name: 'МБанк' },
          { key: 'b', name: 'Оптима' },
        ],
      }),
    ).find((c) => c.key === 'rec');
    expect(rec).toMatchObject({
      ok: false,
      date: '2026-11-30',
      names: ['МБанк', 'Оптима'],
      account: 'a',
    });
  });

  it('пустые показатели и плановые платежи предупреждают, но закрыть дают', () => {
    const list = closingConditions(facts({ kpiEmpty: 3, plannedDue: 2 }));
    expect(list.filter((c) => c.warning).map((c) => [c.key, c.n])).toEqual([
      ['kpi', 3],
      ['bill', 2],
    ]);
    expect(closingProgress(list)).toMatchObject({ total: 7, ready: true });
  });
});

describe('состояние, итоги и разделы', () => {
  it('состояние документа', () => {
    expect(closingState('draft', { ready: false, open: 0 })).toBe('draft');
    expect(closingState('draft', { ready: true, open: 0 })).toBe('ready');
    expect(closingState('closed', { ready: true, open: 0 })).toBe('closed');
    expect(closingState('closed', { ready: true, open: 1 })).toBe('part');
    expect(closingState('reopened', { ready: true, open: 0 })).toBe('reopened');
  });

  it('«Изменилось после закрытия»: только отличия; цифры, которой раньше не было, в списке нет', () => {
    expect(closingDiff(null, totals({ inc: 5 }))).toEqual([]);
    expect(closingDiff({ inc: 100, task: 2 }, totals({ inc: 150, task: 2, exp: 7 }))).toEqual([
      { key: 'inc', from: 100, to: 150 },
    ]);
  });

  it('раздел не закрыть, пока в нём есть незаконченное; задачи прошлых месяцев не считаются', () => {
    const list = closingConditions(
      facts({ reportsOpen: 1, tasksLeft: 4, sheet: 'draft', withoutAccount: 2 }),
    );
    expect(closingBroken(list, 0).map((b) => b.section)).toEqual(['rep', 'pay', 'ops']);
    const all = closingBroken(list, 1);
    expect(all.map((b) => b.section)).toEqual(['rep', 'task', 'pay', 'ops']);
    // Закрытые «Отчёты» открывает отказ органа (Н7а), остальное — только открытый раздел.
    expect(closingBrokenShown(all, ['task']).map((b) => b.section)).toEqual(['rep', 'task']);
  });
});

describe('какой месяц закрывать и куда переносить задачи', () => {
  it('новый документ — за самый ранний незакрытый месяц, не позже текущего', () => {
    expect(closingWorkMonth('2026-10', new Set(), '2026-12-10')).toBe('2026-10');
    expect(closingWorkMonth('2026-10', new Set(['2026-10', '2026-11']), '2026-12-10')).toBe(
      '2026-12',
    );
    expect(closingWorkMonth('2027-03', new Set(), '2026-12-10')).toBe('2026-12');
  });

  it('открывают с последнего закрытого', () => {
    expect(closingLater('2026-10', ['2026-10', '2026-12', '2026-11'])).toBe('2026-12');
    expect(closingLater('2026-12', ['2026-10', '2026-12'])).toBeNull();
  });

  it('срок переноса: не раньше сегодня и первого числа следующего месяца; «до конца месяца» — его последний день', () => {
    const workday = (d: string) => (d === '2026-12-17' ? '2026-12-18' : d);
    expect(closingMoveDates('2026-11', '2026-12-10', workday)).toEqual({
      min: '2026-12-10',
      by: '2026-12-18',
    });
    expect(closingMoveDates('2026-11', '2026-11-20', workday)).toEqual({
      min: '2026-12-01',
      by: '2026-12-08',
    });
    expect(closingMovedDue('month', '2026-12-17')).toBe('2026-12-31');
    expect(closingMovedDue('day', '2026-12-17')).toBe('2026-12-17');
  });
});

describe('закрытый месяц', () => {
  it('раздел закрыт, пока владелец его не открыл', () => {
    const c = { month: '2026-11', closedAt: new Date(), open: new Set(['task' as const]) };
    expect(sectionClosed(c, 'task')).toBe(false);
    expect(sectionClosed(c, 'rep')).toBe(true);
    expect(sectionClosed(undefined, 'rep')).toBe(false);
  });

  it('отчёт: только отказ органа и повторная сдача (Н7а)', () => {
    expect(closedReportMoveAllowed('submitted', 'needs_fix')).toBe(true);
    expect(closedReportMoveAllowed('needs_fix', 'submitted')).toBe(true);
    expect(closedReportMoveAllowed('todo', 'submitted')).toBe(false);
    expect(closedReportMoveAllowed('submitted', 'todo')).toBe(false);
    expect(closedReportMoveAllowed('needs_fix', 'not_required')).toBe(false);
  });

  it('показатель: внесённый до закрытия заперт, пустой и внесённый позже — нет', () => {
    const at = new Date('2026-12-05T10:00:00Z');
    expect(closedValueLocked(new Date('2026-12-05T10:00:00Z'), at)).toBe(true);
    expect(closedValueLocked(new Date('2026-12-06T10:00:00Z'), at)).toBe(false);
    expect(closedValueLocked(null, at)).toBe(false);
  });

  it('первый открытый месяц, подпись и месяцы дат', () => {
    expect(firstOpenMonth(['2026-11', '2026-12'])).toBe('2027-01');
    expect(firstOpenMonth([])).toBeNull();
    expect(closedFromText('2026-12')).toBe(
      'Не раньше декабря 2026: прошлые месяцы закрыты в «Учёте»',
    );
    expect(monthsOf(['2026-12-01', null, '2026-11', '2026-12-31'])).toEqual(['2026-11', '2026-12']);
  });
});
