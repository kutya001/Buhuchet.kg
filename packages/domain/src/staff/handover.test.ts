import { describe, expect, it } from 'vitest';
import {
  handoverProblem,
  handoverRecipients,
  handoverRows,
  handoverTotalsText,
  type HandoverHeld,
  type HandoverPlan,
} from './handover';

const held = (x: Partial<HandoverHeld> = {}): HandoverHeld => ({
  contractors: [],
  reports: 0,
  assignments: 0,
  tasks: 0,
  series: 0,
  projects: 0,
  ...x,
});
const plan = (
  x: Partial<Omit<HandoverPlan, 'contractors'>> & { contractors?: Record<string, string> } = {},
): HandoverPlan => ({
  reports: null,
  tasks: null,
  projects: null,
  ...x,
  contractors: new Map(Object.entries(x.contractors ?? {})),
});

describe('«Передать дела»', () => {
  it('строки — только непустые; отчётов нет, а назначения есть — строка «Отдельные отчёты» остаётся', () => {
    expect(handoverRows(held())).toEqual([]);
    expect(handoverRows(held({ assignments: 1, series: 2 }))).toEqual(['reports', 'tasks']);
  });

  it('список контрагентов изменился: пропал, появился, заменён', () => {
    const two = held({ contractors: [{ id: 'a' }, { id: 'b' }] });
    const changed: Record<string, string>[] = [
      { a: 'x' },
      { a: 'x', b: 'x', c: 'x' },
      { a: 'x', c: 'x' },
    ];
    for (const contractors of changed)
      expect(handoverProblem('me', two, plan({ contractors }))).toEqual({ code: 'changed' });
    expect(handoverProblem('me', two, plan({ contractors: { a: 'x', b: 'y' } }))).toBeNull();
  });

  it('получатель нужен непустой строке и не может быть тем же человеком', () => {
    const h = held({ contractors: [{ id: 'a' }], projects: 1 });
    expect(handoverProblem('me', h, plan({ contractors: { a: 'x' } }))).toEqual({
      code: 'missing',
      row: 'projects',
    });
    expect(handoverProblem('me', h, plan({ contractors: { a: 'me' }, projects: 'x' }))).toEqual({
      code: 'self',
      row: 'contractors',
    });
    expect(handoverProblem('me', held(), plan({ tasks: 'me' }))).toBeNull();
  });

  it('получатели — без повторов и без пустых строк; итог словами', () => {
    const h = held({ contractors: [{ id: 'a' }, { id: 'b' }], reports: 1 });
    expect(
      handoverRecipients(h, plan({ contractors: { a: 'x', b: 'y' }, reports: 'x', tasks: 'z' })),
    ).toEqual(['x', 'y']);
    expect(handoverTotalsText({ contractors: 3, reports: 0, tasks: 2, projects: 0 })).toBe(
      'контрагентов 3, задач 2',
    );
  });
});
