import { describe, expect, it } from 'vitest';
import { payGroupSum } from './texts';

describe('столбцы «Подробнее» (версия 229, С1)', () => {
  const lines = [
    { k: 'salary', sum: 1000 },
    { k: 'rep', sum: 500 },
    { k: 'repBack', sum: -200 },
    { k: 'prem', sum: 300 },
    { k: 'premFloor', sum: 50 },
  ];
  it('возврат отчётов — в «Отчётах», «не меньше нуля» — в «Премии»', () => {
    expect(payGroupSum(lines, 'rep')).toBe(300);
    expect(payGroupSum(lines, 'prem')).toBe(350);
    expect(payGroupSum(lines, 'salary')).toBe(1000);
    expect(payGroupSum(lines, 'vac')).toBe(0);
  });
});
