import { describe, expect, it } from 'vitest';
import {
  firmAdvanceFor,
  firmDateProblem,
  firmExpenseLeft,
  firmExpenseOverdue,
  firmExpensePaid,
  firmExpenseMonths,
  firmExpenseShare,
  firmExpenseStatus,
  firmPayProblem,
  firmSupplierAdvance,
  firmSupplierDebt,
} from './expenses';
import {
  firmAccountMonths,
  firmBalance,
  firmBalanceLine,
  firmClientMoney,
  firmIncomeExpense,
  firmMoveSign,
  firmOpKind,
  firmOpRows,
  firmOpTotals,
  firmReconcileDiff,
  type FirmMoney,
} from './ledger';
import { firmNameKey, firmStartProblem } from './setup';
import fixture from './__fixtures__/money.json';

const ledger = fixture.ledger as FirmMoney[];
const openings = fixture.openings as Record<string, number>;

// Эталон — функции прототипа на demoDB.json (scripts/oracle-mgmt-money.mjs).
describe('Расходы и долги поставщикам — как в прототипе', () => {
  it.each(fixture.expenses.map((e) => [e.id, e] as const))('расход %s', (_, e) => {
    expect(firmExpensePaid(e)).toBe(e.want.paid);
    expect(firmExpenseLeft(e)).toBe(e.want.left);
    expect(firmExpenseOverdue(e, fixture.today)).toBe(e.want.overdue);
    expect(firmExpenseStatus(e)).toBe(e.want.status);
    for (const [month, share] of Object.entries(e.want.shares))
      expect(firmExpenseShare(e, month), month).toBe(share);
  });

  it('раскладка по месяцам в сумме равна расходу, копейки — в последнем месяце', () => {
    const e = { amount: 100_000, month: '2026-11', spread: 3, beforeStart: false };
    expect(
      ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02'].map((m) => firmExpenseShare(e, m)),
    ).toEqual([0, 33_333, 33_333, 33_334, 0]);
    expect(firmExpenseShare({ ...e, beforeStart: true }, '2026-11')).toBe(0);
    expect(firmExpenseMonths({ ...e, beforeStart: true })).toEqual([]);
    // Месяцы расхода — ровно те, где есть его доля.
    expect(firmExpenseMonths(e).every((m) => firmExpenseShare(e, m) > 0)).toBe(true);
    expect(firmExpenseMonths(e)).toHaveLength(e.spread);
  });

  it.each(fixture.suppliers.map((s) => [s.id, s] as const))('поставщик %s', (id, s) => {
    const own = fixture.expenses.filter((e) => e.supplier === id);
    expect(firmSupplierDebt(own)).toBe(s.debt);
    expect(firmSupplierAdvance(own)).toBe(s.advance);
  });

  it('оплата: аванса не больше, чем есть; больше остатка — только с поставщиком', () => {
    const e = { amount: 12_000, dueOn: '2026-12-31', payments: [] };
    const pay = { amount: 12_000, fromAdvance: false, hasSupplier: true, advance: 0 };
    expect(firmPayProblem(e, pay)).toBeNull();
    expect(firmPayProblem(e, { ...pay, amount: 20_000 })).toBeNull();
    expect(firmPayProblem(e, { ...pay, amount: 20_000, hasSupplier: false })).toEqual({
      code: 'over_without_supplier',
    });
    expect(firmPayProblem(e, { ...pay, fromAdvance: true, advance: 5_000 })).toEqual({
      code: 'advance_short',
      amount: 5_000,
    });
    expect(firmPayProblem(e, { ...pay, fromAdvance: true, advance: 50_000 })).toBeNull();
    expect(
      firmPayProblem(e, { ...pay, fromAdvance: true, advance: 50_000, hasSupplier: false }),
    ).toEqual({ code: 'advance_short', amount: 0 });
    expect(firmAdvanceFor(e, -100)).toBe(0);
  });

  it('дата: не позже сегодняшней и не раньше начала учёта', () => {
    const o = { today: '2027-01-02', startsOn: '2026-11-01' };
    expect(firmDateProblem('2027-01-02', o)).toBeNull();
    expect(firmDateProblem('2027-01-03', o)).toBe('future');
    expect(firmDateProblem('2027-01-03', { ...o, future: true })).toBeNull();
    expect(firmDateProblem('2026-10-31', o)).toBe('before_start');
  });
});

describe('Движение денег — как в прототипе', () => {
  it.each(fixture.balances.map((b) => [`${b.account} на ${b.till ?? 'сегодня'}`, b] as const))(
    'остаток %s',
    (_, b) => {
      expect(firmBalance(openings[b.account]!, ledger, b.account, b.till ?? undefined)).toBe(
        b.balance,
      );
    },
  );

  it('доходы и расходы по месяцам: переводы, вложения и займы не считаются', () => {
    expect(
      firmIncomeExpense(
        ledger,
        fixture.months.map((m) => m.month),
      ),
    ).toEqual(fixture.months);
  });

  it('в «Операциях» перевод — одна строка', () => {
    const rows = firmOpRows(ledger);
    expect(rows).toHaveLength(fixture.ops.rows);
    const names = { in: 'Приход', out: 'Расход', tr: 'Перевод' };
    expect(rows.map((x) => names[firmOpKind(x)]).sort()).toEqual([...fixture.ops.kinds].sort());
    const t = firmOpTotals(rows);
    expect(t.inCount + t.outCount + t.moves).toBe(rows.length);
    expect(t.net).toBe(t.in - t.out);
  });

  it('окно счёта: конец месяца равен началу следующего', () => {
    const months = ['2026-11', '2026-12', '2027-01'];
    for (const account of Object.keys(openings)) {
      const rows = firmAccountMonths(openings[account]!, ledger, account, months);
      expect(rows.map((r) => r.month)).toEqual([...months].reverse());
      for (const r of rows) expect(r.start + r.in - r.out).toBe(r.end);
      expect(rows[1]!.end).toBe(rows[0]!.start);
      expect(rows[2]!.start).toBe(openings[account]);
    }
  });

  it('линия остатка: не раньше начала учёта, последний день — нынешний остаток', () => {
    const o = { today: '2027-01-02', startsOn: '2026-11-01' };
    const line = firmBalanceLine(openings['acc-1']!, ledger, 'acc-1', o);
    expect(line).toHaveLength(61);
    expect(line.at(-1)).toBe(firmBalance(openings['acc-1']!, ledger, 'acc-1', o.today));
    expect(firmBalanceLine(0, ledger, 'cash', { ...o, startsOn: '2026-12-31' })).toEqual([]);
    expect(firmBalanceLine(0, [], 'cash', { ...o, startsOn: '2026-12-28' })).toEqual([
      0, 0, 0, 0, 0, 0,
    ]);
  });

  it('знак движения, сверка и деньги клиентов', () => {
    expect((['tr', 'own+', 'own-', 'loan+', 'loan-', 'inc'] as const).map(firmMoveSign)).toEqual([
      -1, 1, -1, 1, -1, 1,
    ]);
    expect(firmReconcileDiff(100_000, 60_000, 40_000)).toBe(0);
    expect(firmReconcileDiff(99_000, 60_000, 40_000)).toBe(-1_000);
    expect(firmClientMoney(5_000, [1_000, -700, 300])).toEqual({ org: 5_000, staff: 1_300 });
  });
});

describe('Настройка учёта', () => {
  const o = { current: '2026-12', today: '2027-01', hasClosed: false, firstApproved: null };
  it('дата начала: не будущий месяц, не позже утверждённого документа, не при закрытом месяце', () => {
    expect(firmStartProblem('2026-11', o)).toBeNull();
    expect(firmStartProblem('2027-02', o)).toEqual({ code: 'not_started' });
    expect(firmStartProblem('2027-01', { ...o, firstApproved: '2026-12' })).toEqual({
      code: 'after_sheet',
      month: '2026-12',
    });
    expect(firmStartProblem('2026-11', { ...o, hasClosed: true })).toEqual({ code: 'has_closed' });
    expect(firmStartProblem('2026-12', { ...o, hasClosed: true })).toBeNull();
  });
  it('названия сравниваются без регистра и лишних пробелов', () => {
    expect(firmNameKey('  Арча   ЦЕНТР ')).toBe(firmNameKey('арча центр'));
  });
});
