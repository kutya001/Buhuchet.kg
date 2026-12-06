import { defaultUiTexts } from '@buhuchet/domain';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../client';
import { feeAllocations, feePayments } from '../schema';
import type { DemoIdOf } from './demo';

/*
 * Плата за обслуживание демо-организации (задача 2.21): оплаты `feePayments` из demoDB.json — у
 * каждой месяц и сумма, деньги на счёте организации. Каждая оплата закрывает свой месяц (строка
 * распределения), начисления считаются по журналу тарифов контрагента. Суммы в прототипе — в сомах, в
 * базе — в тыйынах. Повторный запуск досоздаёт только недостающие оплаты.
 */

const tyiyn = (som: number) => Math.round(som * 100);

const DemoFeePayment = z.object({
  id: z.string(),
  cp: z.number().int(),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  amount: z.number().positive(),
  date: z.iso.date(),
  by: z.string(),
  holder: z.enum(['org', 'owner']).default('org'),
  note: z.string().default(''),
});

const DemoFeesFile = z.object({ feePayments: z.array(DemoFeePayment).default([]) });

export async function seedDemoFees(
  db: Db,
  file: unknown,
  { orgId, demoId, update = false }: { orgId: string; demoId: DemoIdOf; update?: boolean },
): Promise<void> {
  const demo = DemoFeesFile.parse(file);
  if (!demo.feePayments.length) return;
  const texts = defaultUiTexts();
  const label = { org: texts['fee.to.org'] ?? '', owner: texts['fee.to.owner'] ?? '' };
  const rows = demo.feePayments.map((f) => ({
    id: demoId('fee_payment', f.id),
    orgId,
    contractorId: demoId('contractor', String(f.cp)),
    amount: tyiyn(f.amount),
    paidOn: f.date,
    toKind: f.holder,
    toLabel: label[f.holder],
    note: f.note,
    createdBy: demoId('user', f.by),
    updatedBy: demoId('user', f.by),
    createdAt: new Date(`${f.date}T12:00:00+06:00`),
    updatedAt: new Date(`${f.date}T12:00:00+06:00`),
  }));
  const inserted = new Set<string>();
  for (let i = 0; i < rows.length; i += 500) {
    for (const { id } of await db
      .insert(feePayments)
      .values(rows.slice(i, i + 500))
      .onConflictDoNothing()
      .returning({ id: feePayments.id })) {
      inserted.add(id);
    }
  }
  const allocations = demo.feePayments
    .filter((f) => inserted.has(demoId('fee_payment', f.id)))
    .map((f) => ({
      orgId,
      paymentId: demoId('fee_payment', f.id),
      month: `${f.month}-01`,
      amount: tyiyn(f.amount),
    }));
  for (let i = 0; i < allocations.length; i += 500) {
    await db
      .insert(feeAllocations)
      .values(allocations.slice(i, i + 500))
      .onConflictDoNothing();
  }
  if (update) await fixDemoFeeAmounts(db, demo.feePayments, { orgId, demoId }, inserted);
}

/*
 * Прототип v197 посчитал первый месяц обслуживания 2025 года «пропорционально дням» — оплата этого
 * месяца стала меньше. На стенде оплата уже есть с прежней суммой: при `seed --update` сумма оплаты и
 * её месяца исправляется, только пока оплату никто не трогал (версия 1, без правки, удаления и общего
 * поступления).
 */
async function fixDemoFeeAmounts(
  db: Db,
  payments: readonly z.infer<typeof DemoFeePayment>[],
  { orgId, demoId }: { orgId: string; demoId: DemoIdOf },
  inserted: ReadonlySet<string>,
): Promise<void> {
  const byId = new Map(payments.map((f) => [demoId('fee_payment', f.id), f]));
  const seeded = [...byId.keys()].filter((id) => !inserted.has(id));
  for (let i = 0; i < seeded.length; i += 500) {
    const untouched = await db
      .select({ id: feePayments.id, amount: feePayments.amount })
      .from(feePayments)
      .where(
        and(
          eq(feePayments.orgId, orgId),
          inArray(feePayments.id, seeded.slice(i, i + 500)),
          eq(feePayments.version, 1),
          eq(feePayments.edited, false),
          isNull(feePayments.deletedAt),
          isNull(feePayments.operationId),
        ),
      );
    for (const p of untouched) {
      const f = byId.get(p.id)!;
      const amount = tyiyn(f.amount);
      if (p.amount === amount) continue;
      await db.transaction(async (tx) => {
        const allocs = await tx
          .select({ month: feeAllocations.month })
          .from(feeAllocations)
          .where(and(eq(feeAllocations.orgId, orgId), eq(feeAllocations.paymentId, p.id)));
        // Оплату разнесли иначе, чем в демо-данных, — её не трогаем.
        if (allocs.length !== 1 || allocs[0]!.month !== `${f.month}-01`) return;
        const changed = await tx
          .update(feePayments)
          .set({ amount })
          .where(
            and(eq(feePayments.orgId, orgId), eq(feePayments.id, p.id), eq(feePayments.version, 1)),
          )
          .returning({ id: feePayments.id });
        if (!changed.length) return;
        await tx
          .update(feeAllocations)
          .set({ amount })
          .where(and(eq(feeAllocations.orgId, orgId), eq(feeAllocations.paymentId, p.id)));
      });
    }
  }
}
