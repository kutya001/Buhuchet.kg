import {
  PAY_ADVANCE_PERCENT,
  PAY_OUT_KINDS,
  PAY_TAX_KINDS,
  PAY_WORK_KINDS,
  type PayLine,
  type PayRowLine,
  type PayTermMethods,
} from '@buhuchet/domain';
import { z } from 'zod';
import type { Db } from '../client';
import {
  payListRows,
  payLists,
  payOpenings,
  payOuts,
  payPremiums,
  paySheetRows,
  paySheets,
  payTaxPayments,
  payTerms,
  payWorkers,
} from '../schema';
import type { DemoMgmtContext } from './demo-mgmt';

/*
 * Зарплата демо-организации из `mgmt` demoDB.json: условия оплаты, работник без входа, утверждённый документ
 * начисления, выплаты с ведомостями, налог и взносы, премия, остатки отпуска (поток 2). Суммы в прототипе — в
 * сомах, в базе — в тыйынах. Повтор досоздаёт только недостающее.
 */

const tyiyn = (som: number) => Math.round(som * 100);
const stampOf = (s: string) => new Date(`${s.replace(' ', 'T')}:00+06:00`);
const Month = z.string().regex(/^\d{4}-\d{2}$/);
const Authored = { _cb: z.string(), _ca: z.string(), _ub: z.string(), _ua: z.string() };
const Method = z.object({ v: z.number().positive(), net: z.unknown().optional() });

const File = z.object({
  organization: z.object({
    accounts: z
      .array(
        z.object({
          kind: z.string(),
          acc: z.string().optional(),
          phone: z.object({ digits: z.string() }).optional(),
        }),
      )
      .default([]),
  }),
  mgmt: z
    .object({
      workers: z
        .array(z.object({ id: z.string(), name: z.string(), rq: z.string(), ...Authored }))
        .default([]),
      terms: z
        .array(
          z.object({
            id: z.string(),
            emp: z.string(),
            from: z.iso.date(),
            kind: z.enum(PAY_WORK_KINDS),
            post: z.string(),
            hired: z.iso.date(),
            met: z.object({
              salary: Method.optional(),
              fee: Method.optional(),
              cp: Method.optional(),
              rep: Method.optional(),
            }),
            till: z.iso.date().optional(),
            ctr: z.object({ no: z.string(), date: z.iso.date() }).optional(),
            ...Authored,
          }),
        )
        .default([]),
      sheets: z
        .array(
          z.object({
            id: z.string(),
            m: Month,
            st: z.enum(['ok', 'draft']),
            okAt: z.string().optional(),
            okBy: z.string().optional(),
            rows: z.array(
              z.object({
                emp: z.string(),
                name: z.string(),
                kind: z.enum(PAY_WORK_KINDS),
                post: z.string(),
                lines: z.array(
                  z.object({
                    k: z.enum(['salary', 'fee', 'cp']),
                    how: z.string(),
                    sum: z.number(),
                  }),
                ),
                gross: z.number(),
                soc: z.number(),
                tax: z.number(),
                net: z.number(),
                firm: z.number(),
                top: z.number(),
                cost: z.number(),
                av: z.number(),
                ta: z.number(),
                tb: z.number(),
                dd: z.number(),
                sick: z.number(),
              }),
            ),
            ...Authored,
          }),
        )
        .default([]),
      outs: z
        .array(
          z.object({
            id: z.string(),
            m: Month,
            kind: z.enum(PAY_OUT_KINDS),
            acc: z.string(),
            date: z.iso.date(),
            items: z.record(z.string(), z.number().positive()),
            ...Authored,
          }),
        )
        .default([]),
      taxp: z
        .array(
          z.object({
            id: z.string(),
            m: Month,
            kind: z.enum(PAY_TAX_KINDS),
            sum: z.number().positive(),
            date: z.iso.date(),
            acc: z.string(),
            ...Authored,
          }),
        )
        .default([]),
      prems: z
        .array(
          z.object({
            id: z.string(),
            emp: z.string(),
            m: Month,
            sum: z.number(),
            why: z.string(),
            every: z.number(),
            ...Authored,
          }),
        )
        .default([]),
      vac: z.record(z.string(), z.object({ left: z.number() })).default({}),
    })
    .optional(),
});

/** «15 % от 137 000 сом, оплат: 7» → [15, 137000, 7]: числа строки расчёта из её пояснения. */
const numbersOf = (how: string): number[] =>
  (how.replace(/(\d)[\s\u00a0](?=\d{3})/g, '$1').match(/\d+(?:[.,]\d+)?/g) ?? []).map((x) =>
    Number(x.replace(',', '.')),
  );

function lineOf(l: { k: 'salary' | 'fee' | 'cp'; how: string; sum: number }, intern: boolean) {
  const n = numbersOf(l.how);
  const sum = tyiyn(l.sum);
  const line: PayRowLine =
    l.k === 'salary'
      ? {
          k: 'salary',
          sum,
          base: tyiyn(n[0]!),
          net: null,
          rate: 1,
          worked: n.at(-1)!,
          workdays: n.at(-1)!,
          intern,
        }
      : l.k === 'fee'
        ? { k: 'fee', sum, percent: n[0]!, base: tyiyn(n[1]!), count: n[2]! }
        : { k: 'cp', sum, each: tyiyn(n[0]!), count: n[1]!, part: n[1]! };
  return line as unknown as PayLine;
}

export async function seedDemoMgmtPayroll(
  db: Db,
  file: unknown,
  { orgId, demoId, employees }: DemoMgmtContext,
) {
  const { mgmt, organization } = File.parse(file);
  if (!mgmt?.terms.length) return;
  const workers = new Set(mgmt.workers.map((w) => w.id));
  const person = (id: string) => {
    if (workers.has(id)) return { employeeId: null, workerId: demoId('pay_worker', id) };
    if (!employees.includes(id)) throw new Error(`demoDB.json: в зарплате нет сотрудника ${id}`);
    return { employeeId: demoId('employee', id), workerId: null };
  };
  const user = (id: string | undefined) =>
    id && employees.includes(id) ? demoId('user', id) : null;
  const authored = (x: { _cb: string; _ca: string; _ub: string; _ua: string }) => ({
    createdBy: user(x._cb),
    createdAt: stampOf(x._ca),
    updatedBy: user(x._ub),
    updatedAt: stampOf(x._ua),
  });
  /** «acc:1091 …» и «ph:996…» — счёт из реквизитов организации, остальное — касса и «У владельца». */
  const account = (key: string) => {
    if (key === 'cash' || key === 'owner')
      return { accountKind: key, accountId: null, accountLabel: '' } as const;
    const [kind, no] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    const i = organization.accounts.findIndex((a) =>
      kind === 'acc' ? a.acc === no : a.phone?.digits === no,
    );
    if (i < 0) throw new Error(`demoDB.json: счёта «${key}» нет в реквизитах`);
    return {
      accountKind: 'account',
      accountId: demoId('requisite', `org:${i}`),
      accountLabel: no,
    } as const;
  };
  const day = (m: string) => `${m}-01`;

  if (mgmt.workers.length)
    await db
      .insert(payWorkers)
      .values(
        mgmt.workers.map((w) => ({
          id: demoId('pay_worker', w.id),
          orgId,
          name: w.name,
          requisites: w.rq,
          ...authored(w),
        })),
      )
      .onConflictDoNothing();

  await db
    .insert(payTerms)
    .values(
      mgmt.terms.map((x) => {
        const methods: PayTermMethods = {};
        if (x.met.salary) methods.salary = { v: tyiyn(x.met.salary.v) };
        if (x.met.fee) methods.fee = { v: x.met.fee.v };
        if (x.met.cp) methods.cp = { v: tyiyn(x.met.cp.v) };
        if (x.met.rep) methods.rep = { v: tyiyn(x.met.rep.v) };
        return {
          id: demoId('pay_term', x.id),
          orgId,
          ...person(x.emp),
          fromDate: x.from,
          kind: x.kind,
          position: x.post,
          hiredOn: x.hired,
          methods,
          internshipUntil: x.till ?? null,
          contractNumber: x.ctr?.no ?? '',
          contractDate: x.ctr?.date ?? null,
          ...authored(x),
        };
      }),
    )
    .onConflictDoNothing();

  const left = Object.entries(mgmt.vac);
  if (left.length)
    await db
      .insert(payOpenings)
      .values(
        left.map(([id, v]) => ({
          orgId,
          ...person(id),
          vacationLeft: v.left,
        })),
      )
      .onConflictDoNothing();

  if (mgmt.prems.length)
    await db
      .insert(payPremiums)
      .values(
        mgmt.prems.map((x) => ({
          id: demoId('pay_premium', x.id),
          orgId,
          ...person(x.emp),
          month: day(x.m),
          amount: tyiyn(x.sum),
          reason: x.why,
          everyMonth: !!x.every,
          ...authored(x),
        })),
      )
      .onConflictDoNothing();

  for (const s of mgmt.sheets) {
    const id = demoId('pay_sheet', s.id);
    const ok = s.st === 'ok';
    const [made] = await db
      .insert(paySheets)
      .values({
        id,
        orgId,
        month: day(s.m),
        status: s.st,
        accruedOn: s._ca.slice(0, 10),
        calculatedAt: stampOf(s._ca),
        approvedBy: ok ? user(s.okBy) : null,
        approvedAt: ok ? stampOf(s.okAt ?? s._ua) : null,
        ...authored(s),
      })
      .onConflictDoNothing()
      .returning({ id: paySheets.id });
    // Документ уже есть — его строки мог исправить человек: не трогаем.
    if (!made) continue;
    await db.insert(paySheetRows).values(
      s.rows.map((r, i) => ({
        id: demoId('pay_sheet_row', `${s.id}:${r.emp}`),
        orgId,
        sheetId: id,
        ...person(r.emp),
        personName: r.name,
        kind: r.kind,
        position: r.post,
        lines: r.lines.map((l) => lineOf(l, r.kind === 'st')),
        gross: tyiyn(r.gross),
        social: tyiyn(r.soc),
        tax: tyiyn(r.tax),
        net: tyiyn(r.net),
        firmSocial: tyiyn(r.firm),
        taxTopUp: tyiyn(r.top),
        cost: tyiyn(r.cost),
        deduction: tyiyn(r.dd),
        average: tyiyn(r.av),
        averageApplied: r.ta > 0,
        taxBase: tyiyn(r.tb || Math.max(0, r.gross - r.soc - r.dd)),
        sick: tyiyn(r.sick),
        sortOrder: i,
      })),
    );
  }

  // Выплаты прототипа — по нескольку человек: в продукте это ведомость и своя операция каждому.
  for (const o of mgmt.outs) {
    const listId = demoId('pay_list', o.id);
    const common = { orgId, month: day(o.m), kind: o.kind, paidOn: o.date, ...account(o.acc) };
    const [made] = await db
      .insert(payLists)
      .values({
        id: listId,
        ...common,
        percent: o.kind === 'adv' ? PAY_ADVANCE_PERCENT : null,
        ...authored(o),
      })
      .onConflictDoNothing()
      .returning({ id: payLists.id });
    if (!made) continue;
    const items = Object.entries(o.items);
    await db.insert(payListRows).values(
      items.map(([emp, sum], i) => ({
        id: demoId('pay_list_row', `${o.id}:${emp}`),
        orgId,
        listId,
        ...person(emp),
        amount: tyiyn(sum),
        sortOrder: i,
      })),
    );
    await db.insert(payOuts).values(
      items.map(([emp, sum]) => ({
        id: demoId('pay_out', `${o.id}:${emp}`),
        listId,
        ...common,
        ...person(emp),
        amount: tyiyn(sum),
        ...authored(o),
      })),
    );
  }

  if (mgmt.taxp.length)
    await db
      .insert(payTaxPayments)
      .values(
        mgmt.taxp.map((x) => ({
          id: demoId('pay_tax_payment', x.id),
          orgId,
          month: day(x.m),
          kind: x.kind,
          amount: tyiyn(x.sum),
          paidOn: x.date,
          ...account(x.acc),
          ...authored(x),
        })),
      )
      .onConflictDoNothing();
}
