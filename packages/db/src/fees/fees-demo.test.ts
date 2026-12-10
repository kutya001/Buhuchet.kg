import { UI_TEXTS } from '@buhuchet/domain';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrgContext } from '../context';
import { contractorSummary } from '../contractors/contractors';
import { contractorFeeView, feeLedgers, feeSubjectsOf } from './fees';
import {
  contractorFeeLate,
  contractorFeeMonths,
  contractors,
  feeAllocations,
  feePayments,
} from '../schema';
import { DEMO_ORG_ID, demoId, seedAll } from '../seed';
import { createTestDatabase, databaseAvailable, type TestDatabase } from '../testing';

// Плата за обслуживание демо-организации (задача 2.21): оплаты `feePayments` из demoDB.json; долги — как
// `feeDebt` контрагентов прототипа на день выгрузки (25.10.2026).
describe.skipIf(!databaseAvailable())('Плата за обслуживание демо-организации', () => {
  let db: TestDatabase;
  const DAY = '2026-10-25';
  const inDemo = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
    withOrgContext(db.app.db, { orgId: DEMO_ORG_ID, userId: demoId('user', 'e1') }, fn);

  const count = async () => ({
    payments: (
      await db.admin.db.select().from(feePayments).where(eq(feePayments.orgId, DEMO_ORG_ID))
    ).length,
    allocations: (
      await db.admin.db.select().from(feeAllocations).where(eq(feeAllocations.orgId, DEMO_ORG_ID))
    ).length,
  });

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedAll(db.admin.db, { update: false, demo: true });
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('оплаты по месяцам на счёт организации, «Платит одной суммой»; повтор не дублирует', async () => {
    expect(await count()).toEqual({ payments: 443, allocations: 443 });
    const [first] = await db.admin.db
      .select()
      .from(feePayments)
      .where(eq(feePayments.id, demoId('fee_payment', 'f1')));
    expect(first).toMatchObject({
      contractorId: demoId('contractor', '1'),
      amount: 2_800_000,
      paidOn: '2026-01-09',
      toKind: 'org',
      toLabel: 'Счёт организации',
      operationId: null,
    });
    const one = await db.admin.db
      .select({ id: contractors.id })
      .from(contractors)
      .where(and(eq(contractors.orgId, DEMO_ORG_ID), eq(contractors.oneSum, true)));
    expect(one.map((c) => c.id).sort()).toEqual(
      ['4', '23'].map((id) => demoId('contractor', id)).sort(),
    );

    await seedAll(db.admin.db, { update: true, demo: true });
    expect(await count()).toEqual({ payments: 443, allocations: 443 });
  });

  it('стенд с оплатами до v197: сумма первого месяца исправляется, пока оплату никто не менял', async () => {
    // До v197 первый месяц обслуживания 2025 года был оплачен полной ставкой: f258 — 7 500 сом,
    // теперь — 6 290 (пропорционально дням); f273 — 13 500 и 2 177, но её изменили на стенде.
    const old = async (id: string, amount: number, version: number) => {
      await db.admin.db
        .update(feePayments)
        .set({ amount, version })
        .where(eq(feePayments.id, demoId('fee_payment', id)));
      await db.admin.db
        .update(feeAllocations)
        .set({ amount })
        .where(eq(feeAllocations.paymentId, demoId('fee_payment', id)));
    };
    const amounts = async (id: string) => {
      const [p] = await db.admin.db
        .select({ amount: feePayments.amount })
        .from(feePayments)
        .where(eq(feePayments.id, demoId('fee_payment', id)));
      const allocs = await db.admin.db
        .select({ amount: feeAllocations.amount })
        .from(feeAllocations)
        .where(eq(feeAllocations.paymentId, demoId('fee_payment', id)));
      return [p?.amount, ...allocs.map((a) => a.amount)];
    };
    try {
      await old('f258', 750_000, 1);
      await old('f273', 1_350_000, 2);
      // Без --update наполнение только досоздаёт недостающее.
      await seedAll(db.admin.db, { update: false, demo: true });
      expect(await amounts('f258')).toEqual([750_000, 750_000]);
      await seedAll(db.admin.db, { update: true, demo: true });
      expect(await amounts('f258')).toEqual([629_000, 629_000]);
      expect(await amounts('f273')).toEqual([1_350_000, 1_350_000]);
      expect(await count()).toEqual({ payments: 443, allocations: 443 });
    } finally {
      // Следующий тест считает долги по демо-данным.
      await old('f258', 629_000, 1);
      await old('f273', 217_700, 1);
    }
  });

  it('«Должники» на день выгрузки — как в прототипе: 4 контрагента, 151 000 сом', async () => {
    const summary = await inDemo((tx) =>
      contractorSummary(tx, {
        t: (key) => (UI_TEXTS as Record<string, { ru: string }>)[key]?.ru ?? key,
        today: DAY,
        fee: true,
        scope: undefined,
      }),
    );
    expect(summary.debtors).toEqual({ count: 4, sum: 15_100_000 });
    const view = await inDemo((tx) =>
      contractorFeeView(tx, demoId('contractor', '5'), { today: DAY, scope: undefined }),
    );
    expect(view?.fees.debt).toBe(2_800_000);
  });

  it('доработки 10.12.2026, этап 0: миграция 0196 ничего не пересчитывает — долг каждого контрагента прежний', async () => {
    // Галочки, отметок месяца и досчитанных частей после обновления нет ни у кого.
    expect(
      await db.admin.db.select().from(contractors).where(eq(contractors.feeFromStart, true)),
    ).toEqual([]);
    expect(await db.admin.db.select().from(contractorFeeMonths)).toEqual([]);
    expect(await db.admin.db.select().from(contractorFeeLate)).toEqual([]);
    // Долг, аванс и число должников — как у кода до пакета (main 35799beb): посчитаны им на тех же
    // демо-данных 10.12.2026 и сверены по каждому контрагенту и месяцу, с напоминаниями — до тыйына.
    const before: Record<
      string,
      { debt: number; advance: number; debtors: number; months: number }
    > = {
      [DAY]: { debt: 15_100_000, advance: 0, debtors: 4, months: 549 },
      // Месяцы с 10.12.2026 — и без начисления у трёх контрагентов без ставки (прототип v202):
      // 31 и 32 — с ноября, 33 — с декабря (+5, к марту +14); долг и аванс от них не меняются.
      '2026-12-10': { debt: 87_700_000, advance: 0, debtors: 25, months: 606 },
      '2027-03-01': { debt: 227_900_000, advance: 0, debtors: 26, months: 693 },
    };
    for (const [today, want] of Object.entries(before)) {
      const ledgers = await inDemo((tx) => feeLedgers(tx, { scope: undefined, today }));
      const subjects = await inDemo((tx) => feeSubjectsOf(tx, [...ledgers.keys()]));
      const all = [...ledgers.entries()];
      // 29 контрагентов со ставкой и трое без неё из прототипа v202 (31–33, долга и месяцев нет).
      expect(all).toHaveLength(32);
      expect({
        debt: all.reduce((a, [, f]) => a + f.debt, 0),
        advance: all.reduce((a, [, f]) => a + f.advance, 0),
        debtors: all.filter(([id, f]) => f.debt > 0 && !subjects.get(id)!.archived).length,
        months: all.reduce((a, [, f]) => a + f.months.length, 0),
      }).toEqual(want);
      for (const [id, f] of all) {
        expect([
          subjects.get(id)!.fromStart,
          subjects.get(id)!.marks,
          subjects.get(id)!.late,
        ]).toEqual([false, [], []]);
        expect(f.soon, id).toBe(0);
        expect(f.months.every((m) => m.mark === null && m.soon === 0 && m.soonDue === null)).toBe(
          true,
        );
      }
    }
  });
});
