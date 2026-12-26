import { describe, expect, it } from 'vitest';
import {
  archivedFeeLimit,
  canAcceptFeePayment,
  feeOwed,
  feeRefundProblem,
  feeToRemind,
  type ContractorFees,
} from './charges';

// Версия 223: долг контрагента в архиве (П1) и возврат аванса (П8).

const month = (charge: number, got: number) =>
  ({ charge, got }) as unknown as ContractorFees['months'][number];

describe('контрагент в архиве: долг — всё неоплаченное', () => {
  // Срок второго месяца ещё не подошёл: просроченный долг 1 000, всё неоплаченное — 1 500.
  const fees = { months: [month(1_000, 0), month(1_000, 500)], debt: 1_000 };
  const paid = { months: [month(1_000, 1_000)], debt: 0 };

  it('напоминание и предел оплаты: в архиве — всё неоплаченное, у остальных — просроченное', () => {
    expect(feeOwed(fees)).toBe(1_500);
    expect(feeToRemind(true, fees)).toBe(1_500);
    expect(feeToRemind(false, fees)).toBe(1_000);
    expect(archivedFeeLimit(false, fees)).toBeNull();
    expect(archivedFeeLimit(true, fees)).toBe(1_500);
    // Правка прежней оплаты: её сумму уменьшать не заставляем.
    expect(archivedFeeLimit(true, paid, 700)).toBe(700);
  });

  it('«Принять оплату» в архиве — пока есть долг', () => {
    expect(canAcceptFeePayment(true, fees)).toBe(true);
    expect(canAcceptFeePayment(true, paid)).toBe(false);
    expect(canAcceptFeePayment(false, paid)).toBe(true);
    // Переплата одного месяца не гасит долг другого.
    expect(feeOwed({ months: [month(100, 300), month(100, 0)] })).toBe(100);
  });
});

describe('возврат аванса', () => {
  const today = '2026-10-18';

  it('сумма от 1 тыйына до всего аванса, дата не позже сегодня', () => {
    expect(feeRefundProblem(null, 2_000, today, today)).toBe('amount_required');
    expect(feeRefundProblem(0, 2_000, today, today)).toBe('amount_required');
    expect(feeRefundProblem(2_001, 2_000, today, today)).toBe('refund_over');
    expect(feeRefundProblem(2_000, 2_000, null, today)).toBe('date_required');
    expect(feeRefundProblem(2_000, 2_000, '2026-10-19', today)).toBe('date_future');
    expect(feeRefundProblem(2_000, 2_000, today, today)).toBeNull();
  });
});
