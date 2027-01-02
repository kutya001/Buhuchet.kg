import type { PastReportRow } from '@buhuchet/shared';
import { describe, expect, it } from 'vitest';
import { pastMonths, pastShown, startMonths } from './past-model';

const row = (id: string, month: string, due: string, name = 'ОсОО «Ак-Суу»'): PastReportRow => ({
  id,
  version: 1,
  contractor: { id: `c-${id}`, name, inn: '01234567890123' },
  type: 'НДС',
  period: month,
  month,
  due,
  shownDue: due,
  submit: true,
  pay: false,
  received: false,
  closedAt: null,
});
const rows = [
  row('a', '2026-11', '2026-12-25'),
  row('b', '2026-10', '2026-11-25', 'ИП Асанов'),
  row('c', '2026-11', '2026-12-20'),
];
const ids = (list: readonly PastReportRow[]) => list.map((r) => r.id);

describe('окно «Закрыть прошлые отчёты»', () => {
  it('месяцы — от ранних к поздним, с числом отчётов', () => {
    expect(pastMonths(rows)).toEqual([
      { month: '2026-10', n: 1 },
      { month: '2026-11', n: 2 },
    ]);
  });

  it('при открытии: свой месяц, месяцы отчётов с этим сроком или ничего', () => {
    expect([...startMonths(rows, { month: '2026-10' })]).toEqual(['2026-10']);
    expect([...startMonths(rows, { month: '2026-01' })]).toEqual([]);
    expect([...startMonths(rows, { dueMonth: '2026-12' })]).toEqual(['2026-11']);
    expect([...startMonths(rows, {})]).toEqual([]);
  });

  it('список: отмеченные месяцы и поиск по названию и ИНН; названные отчёты — только они', () => {
    const months = new Set(['2026-10', '2026-11']);
    expect(ids(pastShown(rows, { months, query: '' }))).toEqual(['a', 'b', 'c']);
    expect(ids(pastShown(rows, { months: new Set(['2026-11']), query: '' }))).toEqual(['a', 'c']);
    expect(ids(pastShown(rows, { months, query: ' асанов ' }))).toEqual(['b']);
    expect(ids(pastShown(rows, { months: new Set(), query: '', ids: ['c'] }))).toEqual(['c']);
  });
});
