import { describe, expect, it } from 'vitest';
import {
  accountProblem,
  contractorAccounts,
  defaultAccount,
  employeeAccount,
  orgHeld,
  type HeldOp,
} from './ops';
import {
  contractorMoney,
  fundsBalance,
  paymentFreeShort,
  paymentProblem,
  paymentProblemText,
  type TaxReport,
} from './tax';

/*
 * Ошибки денег из аудита 06.12.2026 (ТЗ «Доработки 06.12.2026: исправления по аудиту», блок 1),
 * на функциях домена: сначала воспроизведены падающими тестами, потом исправлены (этап 1, поток Ф).
 */

const som = (v: number) => v * 100;

describe('Н-2, П2: оплата с пеней берёт сверх «к уплате» только свободный остаток', () => {
  // Контрагент: поступление 8 000 сом, из них 3 000 приняты под отчёт Б. Отчёт А — к уплате 5 000.
  const a: TaxReport = {
    id: 'A',
    act: 'both',
    status: 'todo',
    sum: som(5_000),
    paid: 0,
    selfPaid: 0,
    received: 0,
    superseded: false,
    payDue: '2026-10-25',
  };
  const b: TaxReport = { ...a, id: 'B', sum: som(3_000), received: som(3_000) };
  const available = som(8_000);

  it('до оплаты: А — «Достаточно», Б — «Достаточно», свободного остатка нет', () => {
    const m = contractorMoney(available, [a, b]);
    expect(m.reports.get('A')?.funds).toEqual({ state: 'enough', need: som(5_000) });
    expect(m.reports.get('B')?.funds).toEqual({ state: 'enough', need: som(3_000) });
    expect(m.free).toBe(0);
  });

  it('оплату 8 000 по А деньгами контрагента окно не принимает: 3 000 приняты под Б', () => {
    const m = contractorMoney(available, [a, b]);
    const fundsA = m.reports.get('A')!.funds;
    const x = { need: som(5_000), free: m.free };
    expect(paymentProblem(som(8_000), false, fundsA, available, null, x)).toBe('free_short');
    expect(paymentFreeShort(som(8_000), x)).toBe(som(3_000));
    expect(paymentProblemText('free_short', fundsA, available, som(3_000))).toBe(
      'Не хватает 3\u00a0000\u00a0сом свободного остатка',
    );
    // Ровно остаток к уплате — можно; «Оплатил контрагент сам» — правило не действует.
    expect(paymentProblem(som(5_000), false, fundsA, available, null, x)).toBeNull();
    expect(paymentProblem(som(8_000), true, fundsA, available, null, x)).toBeNull();
  });

  it('пеня из свободного остатка: свободно 1 000 — сверх к уплате можно до 1 000, Б остаётся «Достаточно»', () => {
    const more = som(9_000);
    const m = contractorMoney(more, [a, b]);
    expect(m.free).toBe(som(1_000));
    const fundsA = m.reports.get('A')!.funds;
    const x = { need: som(5_000), free: m.free };
    expect(paymentProblem(som(6_000), false, fundsA, more, null, x)).toBeNull();
    expect(paymentProblem(som(6_000) + 1, false, fundsA, more, null, x)).toBe('free_short');
    const after = contractorMoney(more - som(6_000), [{ ...a, paid: som(6_000) }, b]);
    expect(after.reports.get('B')?.funds?.state).toBe('enough');
  });
});

describe('Н-81, П8: с какого счёта платится налог', () => {
  // Поступление 10 000 на счёт организации, «Перевод на счёт сотрудника» 6 000.
  const op = (
    kind: HeldOp['kind'],
    amount: number,
    employee: string | null = null,
  ): HeldOp & { contractorId: string } => ({
    contractorId: 'c1',
    kind,
    amount,
    holderKind: employee ? 'employee' : 'org',
    holderEmployeeId: employee,
  });
  const before = [op('in', som(10_000)), op('xfer', som(6_000), 'e1')];

  it('деньги лежат на двух счетах: сначала счёт сотрудника, потом организации', () => {
    const accounts = contractorAccounts(before);
    expect(accounts).toEqual([
      { account: 'e1', amount: som(6_000) },
      { account: 'org', amount: som(4_000) },
    ]);
    expect(defaultAccount(accounts, 'org')).toBe('e1');
    expect(defaultAccount([], 'e2')).toBe('e2');
  });

  it('«Со счёта»: не больше денег контрагента на выбранном счёте, счёт — только из списка', () => {
    const accounts = contractorAccounts(before);
    expect(accountProblem(accounts, 'e1', som(10_000))).toEqual({
      code: 'payment_account_short',
      amount: som(6_000),
    });
    expect(accountProblem(accounts, 'e1', som(6_000))).toBeNull();
    expect(accountProblem(accounts, 'e2', som(100))).toEqual({ code: 'payment_account_invalid' });
    // Деньги на одном счёте — выбора нет, хватает проверки денег на счетах.
    expect(accountProblem(contractorAccounts([op('in', som(500))]), 'org', som(500))).toBeNull();
  });

  it('оплата с обоих счетов: на счетах ничего не остаётся, сумма по счетам равна деньгам контрагента', () => {
    const ops = [...before, op('pay', som(6_000), 'e1'), op('pay', som(4_000))];
    expect(fundsBalance(ops)).toBe(0);
    expect(employeeAccount(ops, 'e1').balance).toBe(0);
    expect(orgHeld(ops)).toBe(0);
    expect(contractorAccounts(ops)).toEqual([]);
  });

  it('прежняя запись (оплата со счёта организации после перевода): остаток организации не обрезается', () => {
    const ops = [...before, op('pay', som(10_000))];
    expect(orgHeld(ops)).toBe(-som(6_000));
    expect(orgHeld(ops) + employeeAccount(ops, 'e1').balance).toBe(fundsBalance(ops));
  });
});
