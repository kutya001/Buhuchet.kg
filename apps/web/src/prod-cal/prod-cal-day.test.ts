import type { CalendarReport } from '@buhuchet/shared';
import { describe, expect, it } from 'vitest';
import { dayReports } from './prod-cal-day';

// «Ваши сроки в этот день» (доработки 23.12.2026, П2; прототип v215 pcalDayHtml `due`, `pay`).

const DAY = '2027-01-08';
const report = (id: string, over: Partial<CalendarReport> = {}): CalendarReport => ({
  id,
  contractorId: 'c',
  contractorName: 'ОсОО «Проверка»',
  typeCode: 'vat',
  typeShort: 'НДС',
  act: 'both',
  status: 'todo',
  stat: 'todo',
  periodLabel: 'Декабрь 2026',
  due: DAY,
  payDue: null,
  amount: 0,
  paid: 0,
  overdue: false,
  payOverdue: false,
  responsibleId: null,
  responsibleName: null,
  ...over,
});
const ids = (list: readonly CalendarReport[]) => list.map((r) => r.id);

describe('«Ваши сроки в этот день»', () => {
  it('сдать — несданные со сроком в этот день, перенесённые считаются; оплатить — неоплаченный остаток, не дважды', () => {
    const { due, pay, moved } = dayReports(
      [
        report('due'),
        report('moved', { dueMoved: true }),
        report('both', { payDue: DAY, amount: 500 }),
        report('done', { status: 'submitted', stat: 'submitted' }),
        report('other', { due: '2027-01-11' }),
        report('pay', { due: '2027-01-05', payDue: DAY, amount: 500, paid: 100 }),
        report('paid', { due: '2027-01-05', payDue: DAY, amount: 500, paid: 500 }),
        report('payOnly', { act: 'pay', payDue: DAY, amount: 300 }),
      ],
      DAY,
    );
    expect(ids(due)).toEqual(['due', 'moved', 'both']);
    expect(ids(pay)).toEqual(['pay', 'payOnly']);
    expect(moved).toBe(1);
  });
});
