import type { PayRowView } from '@buhuchet/shared';
import { describe, expect, it } from 'vitest';
import { wideGroups } from './sheet-wide';

const t = ((key: string) => key) as Parameters<typeof wideGroups>[2];
const row: PayRowView = {
  personId: 'p',
  name: 'Асанова',
  kind: 'td',
  lines: [
    { k: 'salary', sum: 30_000 },
    { k: 'rep', sum: 5_000 },
    { k: 'repBack', sum: -1_000 },
  ] as PayRowView['lines'],
  gross: 34_000,
  soc: 3_400,
  tax: 2_060,
  net: 28_540,
  advance: 12_000,
  due: 16_540,
  paid: 20_000,
  withheld: 2_000,
  left: 6_540,
  over: 0,
  firm: 1_000,
  top: 0,
  cost: 35_000,
  noContract: false,
};
const sums = (groups: ReturnType<typeof wideGroups>) =>
  Object.fromEntries(
    groups.map((g) => [g.key, Object.fromEntries(g.columns.map((c) => [c.key, c.sum(row)]))]),
  );

describe('«Подробнее» в документе начисления (версия 229, С1)', () => {
  it('столбцы складываются в итоги: начислено, удержано, выплачено и остаток, стоимость', () => {
    const s = sums(wideGroups([row], false, t));
    expect(s.gross).toEqual({ salary: 30_000, rep: 4_000, gross: 34_000 });
    expect(s.held).toEqual({ soc: 3_400, tax: 2_060, held: 5_460 });
    // Аванс — без удержанного лишнего; аванс, выплаты, удержанное и остаток дают «на руки».
    expect(s.paid).toEqual({ adv: 10_000, pay: 10_000, over: 2_000, left: 6_540 });
    expect(Object.values(s.paid!).reduce((a, x) => a + x, 0)).toBe(row.net);
    expect(s.cost).toEqual({ firm: 1_000, cost: 35_000 });
  });

  it('у стажёров нет удержаний и взносов фирмы', () => {
    expect(wideGroups([row], true, t).map((g) => g.key)).toEqual(['gross', 'net', 'paid', 'cost']);
  });
});
