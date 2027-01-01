import { canAcceptFeePayment, firmExpenseLeft, type IsoDate, type Tyiyn } from '@buhuchet/domain';
import { and, asc, eq, isNotNull, isNull, ne, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../../client';
import { feeLedgers } from '../../fees/fees';
import { bonusBalances } from '../../finance/bonuses';
import {
  contractors,
  employees,
  oneOffServicePayments,
  oneOffServices,
  projectPayments,
  projects,
} from '../../schema';
import { firmCategories, firmSuppliers } from '../../schema';
import { firmExpenseFacts, openExpenses } from './common';

/*
 * Выбор после «Приход: что это?» и «Расход: что это?» (прототип v229 modules/mgmt-main.js — `maFeePick`,
 * `maSvcPick`, `maBillPick`, `maBonPick`): короткий список, нажали на строку — открылась её форма.
 */

export interface FirmPickRow {
  kind: 'fee' | 'svc' | 'proj' | 'bill' | 'bon';
  id: string;
  title: string;
  /** Чья услуга или проект; статья счёта. */
  sub: string;
  contractorId: string | null;
  due: IsoDate | null;
  sum: Tyiyn;
  /** Бонус: сколько из остатка ещё у фирмы (со стоимости обслуживания без списанного). */
  firm: Tyiyn;
}
const row = (x: Partial<FirmPickRow> & Pick<FirmPickRow, 'kind' | 'id' | 'title' | 'sum'>) => ({
  sub: '',
  contractorId: null,
  due: null,
  firm: 0,
  ...x,
});

/** «Кто заплатил?»: контрагенты на обслуживании в области сотрудника, сначала должники. */
export async function pickFee(
  tx: Tx,
  o: { today: IsoDate; scope: SQL | undefined },
): Promise<FirmPickRow[]> {
  const fees = await feeLedgers(tx, o);
  const names = await tx
    .select({ id: contractors.id, name: contractors.name })
    .from(contractors)
    .where(and(ne(contractors.serviceStatus, 'archived'), o.scope));
  return names
    .flatMap((c) => {
      const f = fees.get(c.id);
      return f?.months.length && canAcceptFeePayment(false, f)
        ? [row({ kind: 'fee', id: c.id, title: c.name, contractorId: c.id, sum: f.debt })]
        : [];
    })
    .sort((a, b) => b.sum - a.sum || a.title.localeCompare(b.title, 'ru'));
}

/** «За что заплатили?»: услуги и проекты с остатком, видимые сотруднику. */
export async function pickServices(
  tx: Tx,
  o: {
    scope: SQL | undefined;
    services: boolean;
    projects: { where: SQL | undefined } | null;
  },
): Promise<FirmPickRow[]> {
  const svcPaid = sql<number>`(select coalesce(sum(case when p.back then -p.amount else p.amount end), 0) from ${oneOffServicePayments} p where p.service_id = "one_off_services"."id" and p.deleted_at is null)`;
  const projPaid = sql<number>`(select coalesce(sum(case when p.back then -p.amount else p.amount end), 0) from ${projectPayments} p where p.project_id = "projects"."id" and p.deleted_at is null)`;
  const svc = o.services
    ? await tx
        .select({
          id: oneOffServices.id,
          title: oneOffServices.name,
          sub: contractors.name,
          contractorId: contractors.id,
          amount: oneOffServices.amount,
          paid: svcPaid,
        })
        .from(oneOffServices)
        .innerJoin(contractors, eq(contractors.id, oneOffServices.contractorId))
        .where(
          and(isNull(oneOffServices.deletedAt), ne(contractors.serviceStatus, 'archived'), o.scope),
        )
        .orderBy(asc(oneOffServices.serviceDate), asc(oneOffServices.id))
    : [];
  const proj = o.projects
    ? await tx
        .select({
          id: projects.id,
          title: projects.name,
          sub: contractors.name,
          contractorId: contractors.id,
          amount: projects.plan,
          paid: projPaid,
        })
        .from(projects)
        .innerJoin(contractors, eq(contractors.id, projects.contractorId))
        .where(
          and(
            isNotNull(projects.plan),
            ne(projects.status, 'cancelled'),
            ne(contractors.serviceStatus, 'archived'),
            o.projects.where,
          ),
        )
        .orderBy(asc(projects.createdAt), asc(projects.id))
    : [];
  const out = (kind: 'svc' | 'proj') => (x: (typeof svc)[number] | (typeof proj)[number]) => {
    const sum = Number(x.amount ?? 0) - Number(x.paid);
    return sum > 0
      ? [
          row({
            kind,
            id: x.id,
            title: x.title,
            sub: x.sub,
            contractorId: x.contractorId,
            sum,
          }),
        ]
      : [];
  };
  return [...svc.flatMap(out('svc')), ...proj.flatMap(out('proj'))];
}

/** «Какой счёт оплатили?»: неоплаченные счета поставщиков, сначала самые срочные. */
export async function pickBills(tx: Tx): Promise<FirmPickRow[]> {
  const categories = new Map(
    (
      await tx.select({ id: firmCategories.id, name: firmCategories.name }).from(firmCategories)
    ).map((x) => [x.id, x.name]),
  );
  const suppliers = new Map(
    (await tx.select({ id: firmSuppliers.id, name: firmSuppliers.name }).from(firmSuppliers)).map(
      (x) => [x.id, x.name],
    ),
  );
  return openExpenses(await firmExpenseFacts(tx))
    .map((e) =>
      row({
        kind: 'bill',
        id: e.id,
        title: suppliers.get(e.supplierId ?? '') ?? categories.get(e.categoryId) ?? '',
        sub: categories.get(e.categoryId) ?? '',
        due: e.dueOn,
        sum: firmExpenseLeft(e),
      }),
    )
    .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'));
}

/** «Кому выдали бонус?»: сотрудники с накопленным остатком. */
export async function pickBonuses(tx: Tx): Promise<FirmPickRow[]> {
  const people = await tx
    .select({ id: employees.id, name: employees.fullName })
    .from(employees)
    .orderBy(asc(employees.fullName));
  const balances = await bonusBalances(
    tx,
    people.map((p) => p.id),
  );
  return people.flatMap((p) => {
    const b = balances.get(p.id);
    return b && b.bal > 0
      ? [row({ kind: 'bon', id: p.id, title: p.name, sum: b.bal, firm: b.svc - b.out })]
      : [];
  });
}
