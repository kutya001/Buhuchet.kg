import { describe, expect, it } from 'vitest';
import {
  monthOverview,
  monthOverviewTone,
  monthOverviewWindow,
  type MonthOverviewReport,
} from './month-overview';

// Обзор «Какие отчёты в каком месяце» (доработки 29.11.2026, «Отчеты для сдачи», п. 3; прототип v176
// modules/report-months.js: rmOvWin, rmOvHtml).

const report = (over: Partial<MonthOverviewReport> = {}): MonthOverviewReport => ({
  id: 'r1',
  act: 'both',
  status: 'todo',
  period: 'M',
  periodStart: '2026-10-01',
  eventDate: null,
  dueDate: '2026-11-25',
  payDue: '2026-11-25',
  amount: 500_000,
  paid: 0,
  overdue: false,
  payOverdue: false,
  typeCode: 'nds',
  typeShort: 'НДС',
  typeName: 'Налог на добавленную стоимость',
  typeOrder: 10,
  ...over,
});

describe('monthOverviewWindow — 12 месяцев, выбранный всегда виден', () => {
  it('по умолчанию — с 9 месяцев до текущего по 2 месяца после', () => {
    const w = monthOverviewWindow('2026-10', '2026-10');
    expect(w).toHaveLength(12);
    expect(w[0]).toBe('2026-01');
    expect(w[11]).toBe('2026-12');
  });
  it('выбранный месяц раньше окна — окно начинается с него', () => {
    expect(monthOverviewWindow('2025-06', '2026-10')[0]).toBe('2025-06');
  });
  it('выбранный месяц позже окна — окно кончается на нём', () => {
    const w = monthOverviewWindow('2027-05', '2026-10');
    expect(w[11]).toBe('2027-05');
    expect(w[0]).toBe('2026-06');
  });
  it('месяц внутри окна окно не сдвигает', () => {
    expect(monthOverviewWindow('2026-03', '2026-10')[0]).toBe('2026-01');
  });
});

describe('monthOverview — клетки «закрыто / всего» по видам и месяцам', () => {
  const months = monthOverviewWindow('2026-10', '2026-10');
  const at = (m: string) => months.indexOf(m as (typeof months)[number]);

  it('считает всего, закрыто и просрочено; строка «Всего» — сумма видов', () => {
    const o = monthOverview(
      [
        report({ id: 'a', status: 'submitted', paid: 500_000 }),
        report({ id: 'b', overdue: true }),
        report({ id: 'c' }),
        report({
          id: 'd',
          typeCode: 'ens',
          typeShort: 'ЕН',
          typeName: 'Единый налог',
          typeOrder: 5,
          act: 'sub',
          status: 'submitted',
        }),
      ],
      { months, taxpay: true, quick: 'all' },
    );
    expect(o.rows.map((r) => r.short)).toEqual(['ЕН', 'НДС']);
    expect(o.rows[1]?.cells[at('2026-10')]).toEqual({ n: 3, done: 1, late: 1 });
    expect(o.rows[0]?.cells[at('2026-10')]).toEqual({ n: 1, done: 1, late: 0 });
    expect(o.rows[1]?.cells[at('2026-09')]).toBeNull();
    expect(o.total[at('2026-10')]).toEqual({ n: 4, done: 2, late: 1 });
    expect(o.total[at('2026-09')]).toBeNull();
  });

  it('месяц отчёта — по концу периода: квартал стоит в последнем месяце', () => {
    const o = monthOverview([report({ period: 'Q', periodStart: '2026-07-01' })], {
      months,
      taxpay: true,
      quick: 'all',
    });
    expect(o.rows[0]?.cells[at('2026-09')]).toEqual({ n: 1, done: 0, late: 0 });
  });

  it('вне окна, прежние версии и «Не требуется» не считаются; пусто — блока нет', () => {
    const o = monthOverview(
      [
        report({ periodStart: '2024-01-01' }),
        report({ superseded: true }),
        report({ status: 'not_required' }),
      ],
      { months, taxpay: true, quick: 'all' },
    );
    expect(o.rows).toEqual([]);
    expect(o.total.every((c) => c === null)).toBe(true);
  });

  it('учитывает «Сдать / Уплатить»: сданный, но не оплаченный — только в «Уплатить»', () => {
    const rs = [report({ status: 'submitted' })];
    expect(monthOverview(rs, { months, taxpay: true, quick: 'sub' }).rows).toEqual([]);
    expect(
      monthOverview(rs, { months, taxpay: true, quick: 'pay' }).rows[0]?.cells[at('2026-10')],
    ).toEqual({ n: 1, done: 0, late: 0 });
  });

  it('без «Учёта оплаты налогов» клетку закрывает сдача', () => {
    const o = monthOverview([report({ status: 'submitted' })], {
      months,
      taxpay: false,
      quick: 'all',
    });
    expect(o.rows[0]?.cells[at('2026-10')]).toEqual({ n: 1, done: 1, late: 0 });
  });
});

describe('monthOverviewTone — цвет клетки', () => {
  it('всё закрыто — зелёный, есть просрочка — красный, иначе — синий', () => {
    expect(monthOverviewTone({ n: 2, done: 2, late: 0 })).toBe('ok');
    expect(monthOverviewTone({ n: 2, done: 1, late: 1 })).toBe('late');
    expect(monthOverviewTone({ n: 2, done: 0, late: 0 })).toBe('open');
  });
});
