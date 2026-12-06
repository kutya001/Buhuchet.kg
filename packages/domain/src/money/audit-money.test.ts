import { describe, expect, it } from 'vitest';
import { employeeAccount, orgHeld, type HeldOp } from './ops';
import { contractorMoney, fundsBalance, paymentProblem, type TaxReport } from './tax';

/*
 * Ошибки денег из аудита 06.12.2026 (ТЗ «Доработки 06.12.2026: исправления по аудиту», блок 1),
 * воспроизведённые на функциях домена до исправления. `it.fails` — тест описывает правильное поведение
 * и сейчас падает; исправление потока Ф снимает `.fails` в той же правке.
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

  it.fails('оплату 8 000 по А деньгами контрагента окно не принимает: 3 000 приняты под Б', () => {
    const fundsA = contractorMoney(available, [a, b]).reports.get('A')!.funds;
    expect(paymentProblem(som(8_000), false, fundsA, available)).not.toBeNull();
  });

  it.fails('принятая оплата по А не делает Б «Недостачей»', () => {
    const fundsA = contractorMoney(available, [a, b]).reports.get('A')!.funds;
    const amount = som(8_000);
    // Окно пропускает оплату — тогда она не должна забрать деньги Б.
    if (paymentProblem(amount, false, fundsA, available) !== null) return;
    const after = contractorMoney(available - amount, [{ ...a, paid: amount }, b]);
    expect(after.reports.get('B')?.funds?.state).toBe('enough');
  });
});

describe('Н-81, П8: деньги контрагента на счетах сходятся с остатком контрагента', () => {
  // Как в продукте: поступление на счёт организации, «Перевод на счёт сотрудника», оплата налога —
  // всегда со счёта организации (`holderOf`).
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
  const ops = [op('in', som(10_000)), op('xfer', som(6_000), 'e1'), op('pay', som(10_000))];

  it('у контрагента денег не осталось', () => {
    expect(fundsBalance(ops)).toBe(0);
  });

  it.fails('на счёте сотрудника не остаётся денег, которых уже нет', () => {
    expect(employeeAccount(ops, 'e1').balance).toBe(0);
  });

  it.fails('сумма по счетам (организация и сотрудник) равна деньгам контрагента', () => {
    const onAccounts = orgHeld(ops) + employeeAccount(ops, 'e1').balance;
    expect(onAccounts).toBe(fundsBalance(ops));
  });
});
