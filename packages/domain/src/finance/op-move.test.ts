import { describe, expect, it } from 'vitest';
import { movePlan } from './op-move';

describe('«Куда ляжет» при переносе другому контрагенту (версия 223, П7; прототип opMovePlan)', () => {
  const reports = [
    { reportId: 'поздний', left: 300, payDue: '2026-10-25' },
    { reportId: 'ранний', left: 200, payDue: '2026-09-25' },
    { reportId: 'без срока', left: 50, payDue: null },
    { reportId: 'получен', left: 0, payDue: '2026-08-25' },
  ];
  const months = [
    { month: '2026-10' as const, left: 100 },
    { month: '2026-09' as const, left: 100 },
  ];

  it('сначала отчёты по сроку оплаты, потом месяцы от старых к новым, остаток — аванс', () => {
    expect(movePlan(800, reports, months)).toEqual({
      rows: [
        { reportId: 'ранний', amount: 200 },
        { reportId: 'поздний', amount: 300 },
        { reportId: 'без срока', amount: 50 },
      ],
      fee: [
        { month: '2026-09', amount: 100 },
        { month: '2026-10', amount: 100 },
      ],
      rest: 50,
    });
  });

  it('денег не хватает: последняя строка — частично, остальных нет', () => {
    expect(movePlan(250, reports, months)).toEqual({
      rows: [
        { reportId: 'ранний', amount: 200 },
        { reportId: 'поздний', amount: 50 },
      ],
      fee: [],
      rest: 0,
    });
  });

  it('долгов нет — вся сумма авансом', () => {
    expect(movePlan(250, [], [])).toEqual({ rows: [], fee: [], rest: 250 });
  });
});
