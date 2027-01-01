import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../client';
import { firmCategories, firmExpenses, firmPlan, firmRecurring, firmSuppliers } from '../schema';
import type { DemoMgmtContext } from './demo-mgmt';

const tyiyn = (som: number) => Math.round(som * 100);

/** Момент прототипа «2026-11-02 10:11» — по Бишкеку. */
const stamp = (s: string) => new Date(`${s.replace(' ', 'T')}:00+06:00`);

const DemoRecurring = z.object({
  id: z.string(),
  on: z.number().default(1),
  dir: z.enum(['in', 'out']).default('out'),
  from: z.string().regex(/^\d{4}-\d{2}$/),
  sum: z.number().nonnegative(),
  est: z.number().default(0),
  cat: z.string().optional(),
  mv: z.enum(['inc', 'own+', 'own-', 'loan+', 'loan-']).optional(),
  sup: z.string().default(''),
  day: z.number().int().min(1).max(31),
  freq: z.enum(['m', 'q', 'y']).default('m'),
  name: z.string().default(''),
  note: z.string().default(''),
  _cb: z.string(),
  _ca: z.string(),
});

const DemoMgmt = z.object({
  recur: z.array(DemoRecurring).default([]),
  exps: z
    .array(z.object({ id: z.string(), month: z.string(), rec: z.string().optional() }))
    .default([]),
  plan: z.record(z.string(), z.record(z.string(), z.number())).default({}),
});

/**
 * Демо-данные «Учёта» из `mgmt` demoDB.json: платёжный календарь и план расходов (поток 4). Повтор досоздаёт
 * только недостающее. Расходы потока 1 (`exps.rec`) привязываются к своему плановому платежу здесь: платежи
 * создаются после расходов.
 */
export async function seedDemoMgmtReports(db: Db, file: unknown, ctx: DemoMgmtContext) {
  const { orgId, demoId } = ctx;
  const data = DemoMgmt.parse((file as { mgmt?: unknown }).mgmt ?? {});
  const categories = new Set(
    (
      await db
        .select({ id: firmCategories.id })
        .from(firmCategories)
        .where(eq(firmCategories.orgId, orgId))
    ).map((x) => x.id),
  );
  const suppliers = new Set(
    (
      await db
        .select({ id: firmSuppliers.id })
        .from(firmSuppliers)
        .where(eq(firmSuppliers.orgId, orgId))
    ).map((x) => x.id),
  );
  const category = (code: string) => {
    const id = demoId('firm_category', code);
    return categories.has(id) ? id : null;
  };
  const rows = data.recur.flatMap((r) => {
    const categoryId = r.cat ? category(r.cat) : null;
    if (!r.mv && !categoryId) return [];
    const supplierId = r.sup ? demoId('firm_supplier', r.sup) : null;
    const by = demoId('user', r._cb);
    return [
      {
        id: demoId('firm_recurring', r.id),
        orgId,
        direction: r.dir,
        frequency: r.freq,
        fromMonth: `${r.from}-01`,
        day: r.day,
        amount: tyiyn(r.sum),
        estimated: !!r.est,
        categoryId: r.mv ? null : categoryId,
        moveKind: r.mv ?? null,
        supplierId: supplierId && suppliers.has(supplierId) ? supplierId : null,
        name: r.name,
        note: r.note,
        active: !!r.on,
        createdBy: by,
        updatedBy: by,
        createdAt: stamp(r._ca),
        updatedAt: stamp(r._ca),
      },
    ];
  });
  if (rows.length) await db.insert(firmRecurring).values(rows).onConflictDoNothing();

  const known = new Map(data.recur.map((r) => [demoId('firm_recurring', r.id), r]));
  const made = new Set(rows.map((r) => r.id));
  for (const e of data.exps) {
    const id = e.rec ? demoId('firm_recurring', e.rec) : '';
    if (!made.has(id)) continue;
    await db
      .update(firmExpenses)
      .set({ recurringId: id, recurringKey: e.month, recurringAmount: tyiyn(known.get(id)!.sum) })
      .where(
        and(
          eq(firmExpenses.orgId, orgId),
          eq(firmExpenses.id, demoId('firm_expense', e.id)),
          isNull(firmExpenses.recurringId),
        ),
      );
  }

  const plan = Object.entries(data.plan).flatMap(([month, cells]) =>
    Object.entries(cells).flatMap(([code, sum]) => {
      const categoryId = category(code);
      return categoryId ? [{ orgId, month: `${month}-01`, categoryId, amount: tyiyn(sum) }] : [];
    }),
  );
  if (plan.length) await db.insert(firmPlan).values(plan).onConflictDoNothing();
}
