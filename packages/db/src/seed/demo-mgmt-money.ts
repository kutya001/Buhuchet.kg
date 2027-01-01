import { FIRM_BANK_CATEGORY, type FirmPayMethods } from '@buhuchet/domain';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../client';
import type { FirmAccountColumns } from '../mgmt/money/accounts';
import {
  firmAccountOpenings,
  firmCategories,
  firmExpensePayments,
  firmExpenses,
  firmMoves,
  firmPlan,
  firmReconciliations,
  firmRecurring,
  firmSettings,
  firmSuppliers,
} from '../schema';
import type { DemoMgmtContext } from './demo-mgmt';

/*
 * Деньги фирмы в демо-организации (поток 1): `mgmt` demoDB.json — настройка, остатки на начало, статьи,
 * поставщики, расходы с оплатами, переводы и сверки. Суммы в прототипе — в сомах, в базе — в тыйынах.
 * Файлы расходов не наполняются: в демо-хранилище их нет (как у разовых услуг). Плановые платежи и
 * привязку расходов к ним заводит поток 4 (`demo-mgmt-reports.ts`). Повтор досоздаёт недостающее.
 */

const tyiyn = (som: number) => Math.round(som * 100);
/** Момент прототипа «2026-11-02 10:11» — по Бишкеку. */
const stampOf = (s: string) => new Date(`${s.replace(' ', 'T')}:00+06:00`);

const Stamped = { _cb: z.string(), _ub: z.string(), _ca: z.string(), _ua: z.string() };
const Month = z.string().regex(/^\d{4}-\d{2}$/);
const Method = z.object({ on: z.number(), v: z.number().default(0) });

const DemoMoney = z.object({
  organization: z.object({
    accounts: z.array(
      z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('acc'), bank: z.string(), acc: z.string() }),
        z.object({ kind: z.literal('phone'), phone: z.object({ digits: z.string() }) }),
      ]),
    ),
  }),
  mgmt: z
    .object({
      since: z.iso.date(),
      tariff: z.string(),
      acc0: z.record(z.string(), z.number()),
      met: z.object({
        salary: Method,
        fee: Method,
        cp: Method,
        rep: Method.extend({ by: z.record(z.string(), z.number()).default({}) }),
        prem: z.object({ on: z.number() }),
      }),
      done: z.record(z.string(), z.string()),
      cats: z.array(z.object({ id: z.string(), name: z.string(), sys: z.number().optional() })),
      sups: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          inn: z.string(),
          phone: z.string(),
          rq: z.string(),
          ...Stamped,
        }),
      ),
      exps: z.array(
        z.object({
          id: z.string(),
          date: z.iso.date(),
          sum: z.number().positive(),
          cat: z.string(),
          month: Month,
          sup: z.string().nullish(),
          note: z.string(),
          spread: z.number().int(),
          due: z.iso.date().optional(),
          old: z.number().optional(),
          pays: z.array(
            z.object({
              id: z.string(),
              by: z.string(),
              sum: z.number().positive(),
              date: z.iso.date(),
              acc: z.string(),
            }),
          ),
          ...Stamped,
        }),
      ),
      moves: z.array(
        z.object({
          id: z.string(),
          kind: z.enum(['tr', 'own+', 'own-', 'loan+', 'loan-', 'inc']),
          from: z.string().optional(),
          to: z.string().optional(),
          acc: z.string().optional(),
          sum: z.number().positive(),
          fee: z.number().default(0),
          date: z.iso.date(),
          note: z.string(),
          ...Stamped,
        }),
      ),
      recs: z.array(
        z.object({
          id: z.string(),
          acc: z.string(),
          date: z.iso.date(),
          bank: z.number(),
          diff: z.number(),
          ...Stamped,
        }),
      ),
    })
    .optional(),
});

/** Демо-данные «Учёта» из `mgmt` demoDB.json: деньги фирмы: операции, расходы, поставщики, настройка (поток 1). Повтор досоздаёт только недостающее. */
export async function seedDemoMgmtMoney(
  db: Db,
  file: unknown,
  { orgId, demoId, employees }: DemoMgmtContext,
): Promise<void> {
  const demo = DemoMoney.parse(file);
  const m = demo.mgmt;
  if (!m) return;
  const user = (protoId: string) => (employees.includes(protoId) ? demoId('user', protoId) : null);
  const authored = (x: { _cb: string; _ub: string; _ca: string; _ua: string }) => ({
    createdBy: user(x._cb),
    updatedBy: user(x._ub),
    createdAt: stampOf(x._ca),
    updatedAt: stampOf(x._ua),
  });
  /** Счёт прототипа (`acc:номер`, `ph:цифры`, `cash`, `owner`) → ссылка в записи. */
  const account = (key: string): FirmAccountColumns => {
    if (key === 'cash' || key === 'owner')
      return { accountKind: key, accountId: null, accountLabel: '' };
    const i = demo.organization.accounts.findIndex((a) =>
      a.kind === 'acc' ? key === `acc:${a.acc}` : key === `ph:${a.phone.digits}`,
    );
    const a = demo.organization.accounts[i];
    if (!a) throw new Error(`demoDB.json: счёта «${key}» нет у организации`);
    return {
      accountKind: 'account',
      accountId: demoId('requisite', `org:${i}`),
      accountLabel: a.kind === 'acc' ? a.bank : `Кошелёк 0${a.phone.digits.slice(3)}`,
    };
  };

  const methods: FirmPayMethods = {
    salary: { on: !!m.met.salary.on, v: tyiyn(m.met.salary.v) },
    fee: { on: !!m.met.fee.on, v: m.met.fee.v },
    cp: { on: !!m.met.cp.on, v: tyiyn(m.met.cp.v) },
    rep: {
      on: !!m.met.rep.on,
      v: tyiyn(m.met.rep.v),
      by: Object.fromEntries(Object.entries(m.met.rep.by).map(([k, v]) => [k, tyiyn(v)])),
    },
    prem: { on: !!m.met.prem.on },
  };
  const settings = {
    since: m.since,
    tariff: m.tariff,
    methods,
    steps: Object.fromEntries(
      Object.entries(m.done).map(([step, at]) => [step, stampOf(at).toISOString()]),
    ),
  };
  // Модуль уже открывали: настройка заведена с текущим месяцем и без шагов — заполняем её; пройден хоть
  // один шаг — её настраивал человек, не трогаем.
  await db
    .insert(firmSettings)
    .values({ orgId, ...settings })
    .onConflictDoUpdate({
      target: firmSettings.orgId,
      set: settings,
      setWhere: sql`${firmSettings.steps} = '{}'::jsonb`,
    });
  await adoptCategories(db, orgId, m.cats, (id) => demoId('firm_category', id));
  await db
    .insert(firmCategories)
    .values(
      m.cats.map((c, sortOrder) => ({
        id: demoId('firm_category', c.id),
        orgId,
        name: c.name,
        code: (c.sys || c.id === FIRM_BANK_CATEGORY
          ? c.id
          : null) as (typeof firmCategories.$inferInsert)['code'],
        sortOrder,
      })),
    )
    .onConflictDoNothing();

  await db
    .insert(firmAccountOpenings)
    .values(
      Object.entries(m.acc0).map(([key, som]) => ({
        orgId,
        ...account(key),
        balance: tyiyn(som),
      })),
    )
    .onConflictDoNothing();

  if (m.sups.length)
    await db
      .insert(firmSuppliers)
      .values(
        m.sups.map((s) => ({
          id: demoId('firm_supplier', s.id),
          orgId,
          name: s.name,
          inn: s.inn,
          phone: s.phone,
          requisites: s.rq,
          ...authored(s),
        })),
      )
      .onConflictDoNothing();

  if (m.exps.length) {
    await db
      .insert(firmExpenses)
      .values(
        m.exps.map((e) => ({
          id: demoId('firm_expense', e.id),
          orgId,
          expenseDate: e.date,
          categoryId: demoId('firm_category', e.cat),
          supplierId: e.sup ? demoId('firm_supplier', e.sup) : null,
          month: `${e.month}-01`,
          amount: tyiyn(e.sum),
          dueDate: e.due ?? null,
          note: e.note,
          spread: e.spread,
          oldDebt: !!e.old,
          ...authored(e),
        })),
      )
      .onConflictDoNothing();
    const pays = m.exps.flatMap((e) =>
      e.pays.map((p) => ({
        id: demoId('firm_expense_payment', p.id),
        orgId,
        expenseId: demoId('firm_expense', e.id),
        paidOn: p.date,
        amount: tyiyn(p.sum),
        ...account(p.acc),
        createdBy: user(p.by),
        updatedBy: user(p.by),
        createdAt: stampOf(`${p.date} 10:00`),
        updatedAt: stampOf(`${p.date} 10:00`),
      })),
    );
    if (pays.length) await db.insert(firmExpensePayments).values(pays).onConflictDoNothing();
  }

  if (m.moves.length)
    await db
      .insert(firmMoves)
      .values(
        m.moves.map((v) => {
          const to = v.kind === 'tr' ? account(v.to ?? '') : null;
          return {
            id: demoId('firm_move', v.id),
            orgId,
            kind: v.kind,
            movedOn: v.date,
            ...account((v.kind === 'tr' ? v.from : v.acc) ?? ''),
            toAccountKind: to?.accountKind ?? null,
            toAccountId: to?.accountId ?? null,
            toAccountLabel: to?.accountLabel ?? '',
            amount: tyiyn(v.sum),
            fee: tyiyn(v.fee),
            note: v.note,
            ...authored(v),
          };
        }),
      )
      .onConflictDoNothing();

  if (m.recs.length)
    await db
      .insert(firmReconciliations)
      .values(
        m.recs.map((r) => ({
          id: demoId('firm_reconciliation', r.id),
          orgId,
          ...account(r.acc),
          onDate: r.date,
          bankBalance: tyiyn(r.bank),
          difference: tyiyn(r.diff),
          ...authored(r),
        })),
      )
      .onConflictDoNothing();
}

/**
 * Статьи уже завёл сам модуль (его открыли до наполнения) — те же названия, но свои номера. Пока по статье
 * ничего не записано, ей даётся номер демо-статьи: расходы и план ссылаются на него.
 */
async function adoptCategories(
  db: Db,
  orgId: string,
  cats: readonly { id: string; name: string }[],
  idOf: (protoId: string) => string,
): Promise<void> {
  const found = await db
    .select({ id: firmCategories.id, name: firmCategories.name })
    .from(firmCategories)
    .where(
      and(
        eq(firmCategories.orgId, orgId),
        inArray(
          firmCategories.name,
          cats.map((c) => c.name),
        ),
      ),
    );
  for (const c of cats) {
    const row = found.find((x) => x.name === c.name);
    if (!row || row.id === idOf(c.id)) continue;
    await db
      .update(firmCategories)
      .set({ id: idOf(c.id) })
      .where(
        and(
          eq(firmCategories.id, row.id),
          sql`not exists (select 1 from ${firmExpenses} where ${firmExpenses.categoryId} = ${row.id})`,
          sql`not exists (select 1 from ${firmPlan} where ${firmPlan.categoryId} = ${row.id})`,
          sql`not exists (select 1 from ${firmRecurring} where ${firmRecurring.categoryId} = ${row.id})`,
        ),
      );
  }
}
