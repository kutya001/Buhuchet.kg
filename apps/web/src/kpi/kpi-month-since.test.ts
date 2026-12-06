import { describe, expect, it } from 'vitest';
import { monthOpenedAt, monthStatusSince } from './kpi-month-since';

describe('Н-107: дата под «Статусом месяца»', () => {
  it('месяц открывается 1-го числа следующего месяца в 00:00 по Бишкеку', () => {
    expect(monthOpenedAt('2026-11').toISOString()).toBe('2026-11-30T18:00:00.000Z');
    expect(monthOpenedAt('2026-12').toISOString()).toBe('2026-12-31T18:00:00.000Z');
  });

  it('статус поставлен — его дата и автор; строки месяца нет — дата открытия, «Система»', () => {
    expect(
      monthStatusSince({ at: '2026-12-02T05:00:00.000Z', actor: 'Иванов А.' }, '2026-11'),
    ).toEqual({
      at: new Date('2026-12-02T05:00:00.000Z'),
      actor: 'Иванов А.',
    });
    expect(monthStatusSince(null, '2026-11')).toEqual({
      at: new Date('2026-11-30T18:00:00.000Z'),
      actor: null,
    });
  });

  it('идущий месяц — дата впереди, как в прототипе; месяц без номера — без даты', () => {
    expect(monthStatusSince(null, '2026-12')?.at.toISOString()).toBe('2026-12-31T18:00:00.000Z');
    expect(monthStatusSince(null, undefined)).toBeNull();
  });
});
