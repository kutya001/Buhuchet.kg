import {
  addDays,
  firmAccountKey,
  firmBalance,
  firmOpRows,
  firmOpTotals,
  FIRM_BANK_CATEGORY,
  FIRM_NO_ACCOUNT,
  formatText,
  lastDayOf,
  monthLabel,
  monthOf,
  type FirmAccountRef,
  type FirmMoney,
  type IsoDate,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import { and, desc, eq, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../../client';
import type { ListTexts } from '../../list';
import {
  bonusWriteoffs,
  contractors,
  employees,
  feePayments,
  firmCategories,
  firmExpensePayments,
  firmExpenses,
  firmMoves,
  firmReconciliations,
  firmSuppliers,
  oneOffServicePayments,
  oneOffServices,
  payOuts,
  payTaxPayments,
  payWorkers,
  projectPayments,
  projects,
} from '../../schema';
import { withPayAccess } from '../access';
import { firmAccountName, firmAccounts, type FirmAccountInfo } from './accounts';
import { ensureFirmBooks, firmOpenings } from './books';

/*
 * Движение денег фирмы (ТЗ «Доработки 01.01.2027», П2; прототип modules/mgmt-core.js — `maLedger`). Каждая
 * строка — деньги на одном счёте: оплаты обслуживания, услуг и проектов, расходы, переводы и вложения,
 * выплаты людям, налог и взносы, бонусы. Отдельной таблицы нет: строки собираются из самих записей, поэтому
 * с «Финансами» не расходятся. Деньги клиентов на налоги сюда не входят.
 *
 * Кто не видит зарплату (`payView: false`), получает выплаты одной суммой на ведомость, дату и счёт, без
 * имён; стажёрские — отдельной строкой.
 */

export const LEDGER_KINDS = [
  'fee',
  'svc',
  'proj',
  'expense',
  'move',
  'out',
  'tax',
  'bonus',
] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

/** Запись, из которой получилась строка. */
export interface LedgerRef {
  kind: LedgerKind;
  /** Оплата услуги или проекта, расход, движение, выплата, налог, бонус; у выплат без имён — null. */
  id: string | null;
  contractorId: string | null;
  supplierId: string | null;
  /** Кому выплачено — только с `payView`. */
  personId: string | null;
}

export interface LedgerRow extends FirmMoney {
  /** Ключ строки: у перевода и стажёрских своя строка на ту же запись. */
  id: string;
  accountName: string;
  /** «За что»: обслуживание, статья, вид движения — словами. */
  groupName: string;
  /** Служебный код статьи (`pay`, `paytax`, `intern`, `bonus`, `bank`) — у расходов; иначе null. */
  categoryCode: string | null;
  title: string;
  /** Контрагент, поставщик или сотрудник; имя сотрудника — только с `payView`. */
  party: string;
  ref: LedgerRef;
  /** За какой месяц — у расходов, выплат и налога. */
  month: YearMonth | null;
  /** У перевода: счёт второй стороны. */
  otherAccount: string | null;
  otherAccountName: string | null;
  createdAt: string;
  createdBy: string | null;
}

export interface LedgerOptions {
  /** По умолчанию — с начала учёта; раньше начала строк не бывает. */
  from?: IsoDate;
  to?: IsoDate;
  /** Видит ли смотрящий зарплату всех: решает API. */
  payView: boolean;
  /** Тексты словаря (`serverTexts(deps)` — до транзакции). */
  t: ListTexts;
}

const stamp = (c: unknown) => sql<string>`to_json(${c}) #>> '{}'`;

interface RawAccount {
  accountKind: FirmAccountRef['kind'] | null;
  accountId: string | null;
  accountLabel: string;
}
const keyOf = (r: RawAccount): string =>
  r.accountKind ? firmAccountKey({ kind: r.accountKind, id: r.accountId }) : FIRM_NO_ACCOUNT;

/** Все строки движения денег, новые первыми. */
export async function ledger(tx: Tx, o: LedgerOptions): Promise<LedgerRow[]> {
  const books = await ensureFirmBooks(tx);
  return ledgerRows(tx, await firmAccounts(tx, o.t), {
    ...o,
    from: o.from && o.from > books.startsOn ? o.from : books.startsOn,
  });
}

export async function ledgerRows(
  tx: Tx,
  accounts: readonly FirmAccountInfo[],
  o: LedgerOptions & { from: IsoDate },
): Promise<LedgerRow[]> {
  const { t } = o;
  const within = (c: Parameters<typeof eq>[0]): SQL =>
    o.to ? sql`${c} between ${o.from}::date and ${o.to}::date` : sql`${c} >= ${o.from}::date`;
  const nameOf = (r: RawAccount) =>
    r.accountKind ? firmAccountName(accounts, keyOf(r), r.accountLabel, t) : t('ma.acc.none');
  const rows: LedgerRow[] = [];
  const add = (
    r: RawAccount,
    x: Omit<
      LedgerRow,
      | 'account'
      | 'accountName'
      | 'otherAccount'
      | 'otherAccountName'
      | 'categoryCode'
      | 'month'
      | 'party'
      | 'ref'
    > &
      Partial<Omit<LedgerRow, 'ref'>> & { ref: Partial<LedgerRef> & { kind: LedgerKind } },
  ) => {
    if (!x.sum) return;
    rows.push({
      account: keyOf(r),
      accountName: nameOf(r),
      otherAccount: null,
      otherAccountName: null,
      categoryCode: null,
      month: null,
      party: '',
      ...x,
      ref: { id: null, contractorId: null, supplierId: null, personId: null, ...x.ref },
    });
  };
  const dot = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ');

  const categories = await tx
    .select({ id: firmCategories.id, name: firmCategories.name, code: firmCategories.code })
    .from(firmCategories);
  const byCode = (code: string) => {
    const c = categories.find((x) => x.code === code);
    return {
      group: `exp:${c?.id ?? code}`,
      groupName: c?.name ?? '',
      categoryCode: code,
    };
  };

  const [fees, services, projectRows, spent, moves, taxes, bonuses] = await Promise.all([
    tx
      .select({
        id: feePayments.id,
        date: feePayments.paidOn,
        amount: feePayments.amount,
        back: feePayments.back,
        toKind: feePayments.toKind,
        toAccountId: feePayments.toAccountId,
        toLabel: feePayments.toLabel,
        contractorId: contractors.id,
        contractor: contractors.name,
        createdAt: stamp(feePayments.createdAt),
        createdBy: feePayments.createdBy,
      })
      .from(feePayments)
      .innerJoin(contractors, eq(contractors.id, feePayments.contractorId))
      .where(and(isNull(feePayments.deletedAt), within(feePayments.paidOn))),
    tx
      .select({
        id: oneOffServicePayments.id,
        date: oneOffServicePayments.paidOn,
        amount: oneOffServicePayments.amount,
        back: oneOffServicePayments.back,
        accountKind: oneOffServicePayments.accountKind,
        accountId: oneOffServicePayments.accountId,
        accountLabel: oneOffServicePayments.accountLabel,
        name: oneOffServices.name,
        contractorId: contractors.id,
        contractor: contractors.name,
        createdAt: stamp(oneOffServicePayments.createdAt),
        createdBy: oneOffServicePayments.createdBy,
      })
      .from(oneOffServicePayments)
      .innerJoin(oneOffServices, eq(oneOffServices.id, oneOffServicePayments.serviceId))
      .innerJoin(contractors, eq(contractors.id, oneOffServices.contractorId))
      .where(
        and(
          isNull(oneOffServicePayments.deletedAt),
          isNull(oneOffServices.deletedAt),
          within(oneOffServicePayments.paidOn),
        ),
      ),
    tx
      .select({
        id: projectPayments.id,
        date: projectPayments.paidOn,
        amount: projectPayments.amount,
        back: projectPayments.back,
        accountKind: projectPayments.accountKind,
        accountId: projectPayments.accountId,
        accountLabel: projectPayments.accountLabel,
        name: projects.name,
        contractorId: contractors.id,
        contractor: contractors.name,
        createdAt: stamp(projectPayments.createdAt),
        createdBy: projectPayments.createdBy,
      })
      .from(projectPayments)
      .innerJoin(projects, eq(projects.id, projectPayments.projectId))
      .innerJoin(contractors, eq(contractors.id, projects.contractorId))
      .where(and(isNull(projectPayments.deletedAt), within(projectPayments.paidOn))),
    tx
      .select({
        id: firmExpensePayments.id,
        expenseId: firmExpenses.id,
        date: firmExpensePayments.paidOn,
        amount: firmExpensePayments.amount,
        accountKind: firmExpensePayments.accountKind,
        accountId: firmExpensePayments.accountId,
        accountLabel: firmExpensePayments.accountLabel,
        categoryId: firmCategories.id,
        category: firmCategories.name,
        code: firmCategories.code,
        supplierId: firmExpenses.supplierId,
        supplier: firmSuppliers.name,
        note: firmExpenses.note,
        month: firmExpenses.month,
        createdAt: stamp(firmExpensePayments.createdAt),
        createdBy: firmExpensePayments.createdBy,
      })
      .from(firmExpensePayments)
      .innerJoin(firmExpenses, eq(firmExpenses.id, firmExpensePayments.expenseId))
      .innerJoin(firmCategories, eq(firmCategories.id, firmExpenses.categoryId))
      .leftJoin(firmSuppliers, eq(firmSuppliers.id, firmExpenses.supplierId))
      .where(
        and(
          isNull(firmExpensePayments.deletedAt),
          isNull(firmExpenses.deletedAt),
          eq(firmExpensePayments.fromAdvance, false),
          within(firmExpensePayments.paidOn),
        ),
      ),
    tx
      .select({
        id: firmMoves.id,
        kind: firmMoves.kind,
        date: firmMoves.movedOn,
        amount: firmMoves.amount,
        fee: firmMoves.fee,
        accountKind: firmMoves.accountKind,
        accountId: firmMoves.accountId,
        accountLabel: firmMoves.accountLabel,
        toKind: firmMoves.toAccountKind,
        toId: firmMoves.toAccountId,
        toLabel: firmMoves.toAccountLabel,
        note: firmMoves.note,
        createdAt: stamp(firmMoves.createdAt),
        createdBy: firmMoves.createdBy,
      })
      .from(firmMoves)
      .where(and(isNull(firmMoves.deletedAt), within(firmMoves.movedOn))),
    withPayAccess(tx, () =>
      tx
        .select({
          id: payTaxPayments.id,
          kind: payTaxPayments.kind,
          date: payTaxPayments.paidOn,
          month: payTaxPayments.month,
          amount: payTaxPayments.amount,
          accountKind: payTaxPayments.accountKind,
          accountId: payTaxPayments.accountId,
          accountLabel: payTaxPayments.accountLabel,
          createdAt: stamp(payTaxPayments.createdAt),
          createdBy: payTaxPayments.createdBy,
        })
        .from(payTaxPayments)
        .where(and(isNull(payTaxPayments.deletedAt), within(payTaxPayments.paidOn))),
    ),
    tx
      .select({
        id: bonusWriteoffs.id,
        date: bonusWriteoffs.paidOn,
        amount: bonusWriteoffs.amount,
        accountKind: bonusWriteoffs.accountKind,
        accountId: bonusWriteoffs.accountId,
        accountLabel: bonusWriteoffs.accountLabel,
        employeeId: employees.id,
        employee: employees.shortName,
        createdAt: stamp(bonusWriteoffs.createdAt),
        createdBy: bonusWriteoffs.createdBy,
      })
      .from(bonusWriteoffs)
      .innerJoin(employees, eq(employees.id, bonusWriteoffs.employeeId))
      .where(
        and(
          isNull(bonusWriteoffs.deletedAt),
          // Бонусы без счёта — прежние: деньги фирмы не меняют (прототип: `b.acc`).
          isNotNull(bonusWriteoffs.accountKind),
          within(bonusWriteoffs.paidOn),
        ),
      ),
  ]);

  // Оплата обслуживания «на счёт организации» без выбранного счёта — основной счёт для обслуживания.
  const mainFee = accounts.find((a) => a.mainFee);
  for (const f of fees) {
    const account: RawAccount =
      f.toKind === 'owner'
        ? { accountKind: 'owner', accountId: null, accountLabel: '' }
        : f.toAccountId
          ? { accountKind: 'account', accountId: f.toAccountId, accountLabel: f.toLabel }
          : mainFee
            ? { accountKind: 'account', accountId: mainFee.key, accountLabel: '' }
            : { accountKind: null, accountId: null, accountLabel: '' };
    add(account, {
      id: f.id,
      date: f.date,
      sum: f.back ? -Number(f.amount) : Number(f.amount),
      group: 'fee',
      groupName: t('ma.grp.fee'),
      title: f.back ? formatText(t('ma.led.fee_back'), { name: f.contractor }) : f.contractor,
      party: f.contractor,
      ref: { kind: 'fee', id: f.id, contractorId: f.contractorId },
      createdAt: f.createdAt,
      createdBy: f.createdBy,
    });
  }
  for (const [kind, list] of [
    ['svc', services],
    ['proj', projectRows],
  ] as const)
    for (const p of list)
      add(p, {
        id: p.id,
        date: p.date,
        sum: p.back ? -Number(p.amount) : Number(p.amount),
        group: kind,
        groupName: t(`ma.grp.${kind}`),
        title: dot(p.name, p.contractor),
        party: p.contractor,
        ref: { kind, id: p.id, contractorId: p.contractorId },
        createdAt: p.createdAt,
        createdBy: p.createdBy,
      });
  for (const e of spent)
    add(e, {
      id: e.id,
      date: e.date,
      sum: -Number(e.amount),
      group: `exp:${e.categoryId}`,
      groupName: e.category,
      categoryCode: e.code,
      title: dot(e.category, e.supplier, e.note),
      month: monthOf(e.month),
      party: e.supplier ?? '',
      ref: { kind: 'expense', id: e.expenseId, supplierId: e.supplierId },
      createdAt: e.createdAt,
      createdBy: e.createdBy,
    });
  for (const v of moves) {
    const kind = t(`ma.mv.${v.kind}`);
    const sum = Number(v.amount);
    const common = {
      date: v.date,
      ref: { kind: 'move' as const, id: v.id },
      createdAt: v.createdAt,
      createdBy: v.createdBy,
    };
    if (v.kind !== 'tr') {
      add(v, {
        ...common,
        id: v.id,
        sum: v.kind === 'own-' || v.kind === 'loan-' ? -sum : sum,
        group: v.kind,
        groupName: kind,
        title: v.note ? formatText(t('ma.led.move_note'), { kind, note: v.note }) : kind,
      });
      continue;
    }
    const to: RawAccount = { accountKind: v.toKind, accountId: v.toId, accountLabel: v.toLabel };
    const title = v.note || t('ma.led.tr_note');
    const tr = { ...common, group: 'tr', groupName: t('ma.grp.tr'), title };
    add(v, {
      ...tr,
      id: v.id,
      sum: -sum,
      otherAccount: keyOf(to),
      otherAccountName: nameOf(to),
    });
    add(to, {
      ...tr,
      id: `${v.id}:to`,
      sum,
      otherAccount: keyOf(v),
      otherAccountName: nameOf(v),
    });
    add(v, {
      ...common,
      ...byCode(FIRM_BANK_CATEGORY),
      id: `${v.id}:fee`,
      sum: -Number(v.fee),
      title: t('ma.led.move_fee'),
    });
  }
  for (const o1 of await payoutRows(tx, within(payOuts.paidOn), o.payView)) {
    const month = monthLabel(o1.month);
    const title = (key: 'adv' | 'pay' | 'intern') => {
      const text = formatText(t(`ma.led.${key}`), { month });
      return o1.name ? formatText(t('ma.led.named'), { title: text, name: o1.name }) : text;
    };
    add(o1, {
      ...byCode(o1.intern ? 'intern' : 'pay'),
      id: `${o1.key}${o1.intern ? ':st' : ''}`,
      date: o1.date,
      sum: -o1.amount,
      title: title(o1.intern ? 'intern' : o1.kind),
      month: o1.month,
      party: o1.name ?? '',
      ref: { kind: 'out', id: o1.id, personId: o1.personId },
      createdAt: o1.createdAt,
      createdBy: o1.createdBy,
    });
  }
  for (const x of taxes)
    add(x, {
      ...byCode('paytax'),
      id: x.id,
      date: x.date,
      sum: -Number(x.amount),
      title: formatText(t(`ma.led.${x.kind}`), { month: monthLabel(monthOf(x.month)) }),
      month: monthOf(x.month),
      ref: { kind: 'tax', id: x.id },
      createdAt: x.createdAt,
      createdBy: x.createdBy,
    });
  for (const b of bonuses)
    add(b, {
      ...byCode('bonus'),
      id: b.id,
      date: b.date,
      sum: -Number(b.amount),
      // Кому выплачен бонус, видит только тот, кто видит зарплату.
      title: o.payView
        ? formatText(t('ma.led.bonus_name'), { name: b.employee })
        : t('ma.led.bonus'),
      party: o.payView ? b.employee : '',
      ref: { kind: 'bonus', id: b.id, personId: o.payView ? b.employeeId : null },
      createdAt: b.createdAt,
      createdBy: b.createdBy,
    });
  const order = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);
  return rows.sort(
    (a, b) => order(a.date, b.date) || order(a.createdAt, b.createdAt) || order(b.id, a.id),
  );
}

interface PayoutRow extends RawAccount {
  /** Ключ строки: выплата, а без имён — ведомость, дата и счёт. */
  key: string;
  id: string | null;
  date: IsoDate;
  month: YearMonth;
  kind: 'adv' | 'pay';
  amount: Tyiyn;
  intern: boolean;
  name: string | null;
  personId: string | null;
  createdAt: string;
  createdBy: string | null;
}

/**
 * Выплаты аванса и зарплаты. Стажёрские — по условиям оплаты человека на конец месяца, за который платят.
 * Без права на зарплату — сложенные базой: имена и суммы по людям из неё не выходят.
 */
async function payoutRows(tx: Tx, within: SQL, payView: boolean): Promise<PayoutRow[]> {
  const intern = sql<boolean>`coalesce((select pt.kind = 'st' from pay_terms pt where pt.person_id = ${payOuts.personId} and pt.org_id = ${payOuts.orgId} and pt.deleted_at is null and pt.from_date <= (${payOuts.month} + interval '1 month' - interval '1 day')::date order by pt.from_date desc limit 1), false)`;
  const base = {
    date: payOuts.paidOn,
    month: payOuts.month,
    kind: payOuts.kind,
    accountKind: payOuts.accountKind,
    accountId: payOuts.accountId,
    accountLabel: payOuts.accountLabel,
  };
  const rows = await withPayAccess(tx, async () => {
    if (payView)
      return tx
        .select({
          ...base,
          key: sql<string>`${payOuts.id}::text`,
          id: sql<string | null>`${payOuts.id}`,
          amount: sql<string>`${payOuts.amount}`,
          intern,
          name: sql<string | null>`coalesce(${employees.shortName}, ${payWorkers.name})`,
          personId: sql<string | null>`${payOuts.personId}`,
          createdAt: stamp(payOuts.createdAt),
          createdBy: sql<string | null>`${payOuts.createdBy}`,
        })
        .from(payOuts)
        .leftJoin(employees, eq(employees.id, payOuts.employeeId))
        .leftJoin(payWorkers, eq(payWorkers.id, payOuts.workerId))
        .where(and(isNull(payOuts.deletedAt), within));
    const one = tx
      .select({
        ...base,
        listId: payOuts.listId,
        amount: payOuts.amount,
        intern: intern.as('intern'),
        createdAt: payOuts.createdAt,
        createdBy: payOuts.createdBy,
      })
      .from(payOuts)
      .where(and(isNull(payOuts.deletedAt), within))
      .as('one');
    return tx
      .select({
        date: one.date,
        month: one.month,
        kind: one.kind,
        accountKind: one.accountKind,
        accountId: one.accountId,
        accountLabel: sql<string>`max(${one.accountLabel})`,
        key: sql<string>`concat_ws(':', ${one.listId}, ${one.date}, ${one.month}, ${one.kind}, ${one.accountKind}, ${one.accountId})`,
        id: sql<string | null>`null`,
        amount: sql<string>`sum(${one.amount})`,
        intern: sql<boolean>`${one.intern}`,
        name: sql<string | null>`null`,
        personId: sql<string | null>`null`,
        createdAt: stamp(sql`min(${one.createdAt})`),
        createdBy: sql<string | null>`null`,
      })
      .from(one)
      .groupBy(
        one.listId,
        one.date,
        one.month,
        one.kind,
        one.accountKind,
        one.accountId,
        one.intern,
      );
  });
  return rows.map((r) => ({ ...r, month: monthOf(r.month), amount: Number(r.amount) }));
}

/* ───────────── Итоги по счетам ───────────── */

/** Деньги фирмы за месяц для закрытия: пришло, ушло, остатки на начало и конец, оплаты без счёта. */
export async function firmMonthMoney(tx: Tx, month: YearMonth, t: ListTexts) {
  const end = lastDayOf(month);
  const [accounts, openings] = [await firmAccounts(tx, t), await firmOpenings(tx)];
  const rows = await ledger(tx, { to: end, payView: false, t });
  const total = (till: IsoDate) =>
    accounts.reduce((a, x) => a + firmBalance(openings.get(x.key) ?? 0, rows, x.key, till), 0);
  const inMonth = rows.filter((x) => monthOf(x.date) === month);
  const sums = firmOpTotals(firmOpRows(inMonth));
  const free = inMonth.filter((x) => x.account === FIRM_NO_ACCOUNT);
  return {
    in: sums.in,
    out: sums.out,
    b0: total(addDays(`${month}-01`, -1)),
    b1: total(end),
    noAccount: { count: free.length, sum: free.reduce((a, x) => a + x.sum, 0) },
  };
}

/** По каждому счёту и кошельку из реквизитов — дата последней сверки. */
export async function firmReconciledThrough(
  tx: Tx,
  t: ListTexts,
): Promise<{ key: string; name: string; date: IsoDate | null }[]> {
  const accounts = await firmAccounts(tx, t);
  const last = await lastReconciliations(tx);
  return accounts
    .filter((a) => a.kind === 'acc' || a.kind === 'phone')
    .map((a) => ({ key: a.key, name: a.name, date: last.get(a.key)?.date ?? null }));
}

/** Последняя сверка каждого счёта. */
export async function lastReconciliations(
  tx: Tx,
): Promise<Map<string, { date: IsoDate; diff: Tyiyn }>> {
  const rows = await tx
    .selectDistinctOn([firmReconciliations.accountKind, firmReconciliations.accountId], {
      kind: firmReconciliations.accountKind,
      id: firmReconciliations.accountId,
      date: firmReconciliations.onDate,
      diff: firmReconciliations.difference,
    })
    .from(firmReconciliations)
    .orderBy(
      firmReconciliations.accountKind,
      firmReconciliations.accountId,
      desc(firmReconciliations.onDate),
      desc(firmReconciliations.createdAt),
    );
  return new Map(rows.map((r) => [firmAccountKey(r), { date: r.date, diff: Number(r.diff) }]));
}
