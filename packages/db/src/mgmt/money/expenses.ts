import {
  bishkekDate,
  FIRM_NO_ACCOUNT,
  firmAccountKey,
  firmExpenseLeft,
  firmExpenseMonths,
  firmExpenseOverdue,
  firmExpensePaid,
  firmExpenseStatus,
  firmNameKey,
  firmPayProblem,
  firmSupplierAdvance,
  formatSomWithUnit,
  monthLabel,
  monthOf,
  RecordNotFoundError,
  type FirmExpenseStatus,
  type HistoryChange,
  type IsoDate,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../../client';
import { writeHistory } from '../../history';
import type { ListTexts } from '../../list';
import { createdByMe, replayed, requestBody } from '../../request-key';
import { firmCategories, firmExpensePayments, firmExpenses, firmSuppliers } from '../../schema';
import {
  firmAccountColumns,
  firmAccountName,
  firmAccounts,
  type FirmAccountInfo,
} from './accounts';
import { checkFirmDate } from './books';
import {
  auditColumns,
  auditOut,
  checkVersion,
  FIRM_ENTITIES,
  firmExpenseFacts,
  isUuid,
  lockFirmBooks,
  me,
  plannedColumns,
  firmHistory,
  type FirmAudit,
  type FirmHistoryRow,
  type FirmExpenseFacts,
} from './common';
import { FirmRefusedError } from './errors';
import { assertOpsOpen, opsLock } from './lock';

/*
 * Расходы фирмы и счета поставщиков (ТЗ «Доработки 01.01.2027», П3, П4; прототип modules/mgmt-money.js —
 * `maExpDlg`, `maExpCard`, `maExpPayDlg`, `maDelAsk`). Неоплаченный счёт — тот же расход со сроком; оплата
 * больше остатка — аванс поставщику; зачёт аванса денег со счёта не снимает.
 */

interface Ctx {
  today?: IsoDate;
  t: ListTexts;
}
const todayOf = (ctx: Ctx) => ctx.today ?? bishkekDate(new Date());

/** Статья, в которую можно записать расход: не служебная; скрытая — только если уже стоит в записи. */
async function checkCategory(tx: Tx, id: string, current?: string) {
  const [c] = isUuid(id)
    ? await tx
        .select({
          id: firmCategories.id,
          name: firmCategories.name,
          code: firmCategories.code,
          hidden: firmCategories.hidden,
        })
        .from(firmCategories)
        .where(eq(firmCategories.id, id))
    : [];
  const system = !!c?.code && (c.code as string) !== 'bank';
  if (!c || system || (c.hidden && id !== current))
    throw new FirmRefusedError('firm_category_invalid', 400, 'categoryId');
  return c;
}

/** Поставщик по номеру или названию; нового названия ещё нет — заводит. */
async function supplierOf(
  tx: Tx,
  input: { supplierId?: string | null; supplierName?: string },
): Promise<{ id: string; name: string } | null> {
  if (input.supplierName) {
    const name = input.supplierName.trim();
    const all = await tx
      .select({ id: firmSuppliers.id, name: firmSuppliers.name })
      .from(firmSuppliers)
      .where(isNull(firmSuppliers.deletedAt));
    const has = all.find((s) => firmNameKey(s.name) === firmNameKey(name));
    if (has) return has;
    const [created] = await tx
      .insert(firmSuppliers)
      .values({ name, createdBy: me, updatedBy: me })
      .returning({ id: firmSuppliers.id, name: firmSuppliers.name });
    await writeHistory(tx, {
      entity: FIRM_ENTITIES.supplier,
      entityId: created!.id,
      action: 'create',
      changes: [{ field: 'name', to: name }],
    });
    return created!;
  }
  if (!input.supplierId) return null;
  const [s] = isUuid(input.supplierId)
    ? await tx
        .select({ id: firmSuppliers.id, name: firmSuppliers.name })
        .from(firmSuppliers)
        .where(and(eq(firmSuppliers.id, input.supplierId), isNull(firmSuppliers.deletedAt)))
    : [];
  if (!s) throw new FirmRefusedError('firm_supplier_invalid', 400, 'supplierId');
  return s;
}

export interface FirmExpenseInput {
  amount: Tyiyn;
  categoryId: string;
  month: YearMonth;
  supplierId?: string | null;
  supplierName?: string;
  note: string;
  spread: number;
  pay?: { account: string; date: IsoDate };
  dueOn?: IsoDate;
  beforeStart: boolean;
  recurring?: { id: string; key: string };
  repeatOk: boolean;
  requestKey?: string;
}

const expenseBody = (i: FirmExpenseInput) =>
  requestBody([
    i.amount,
    i.categoryId,
    i.month,
    i.supplierName ? firmNameKey(i.supplierName) : (i.supplierId ?? null),
    i.note,
    i.spread,
    i.pay?.account ?? null,
    i.pay?.date ?? null,
    i.dueOn ?? null,
    i.beforeStart,
  ]);

/** Записать расход: оплаченный сразу или счёт поставщика со сроком. */
export async function createFirmExpense(
  tx: Tx,
  input: FirmExpenseInput,
  ctx: Ctx,
): Promise<{ id: string }> {
  const today = todayOf(ctx);
  const books = await lockFirmBooks(tx, today);
  if (input.requestKey) {
    const [found] = await tx
      .select({
        id: firmExpenses.id,
        mine: createdByMe(firmExpenses.createdBy),
        amount: firmExpenses.amount,
        categoryId: firmExpenses.categoryId,
        month: firmExpenses.month,
        supplierId: firmExpenses.supplierId,
        supplier: firmSuppliers.name,
        note: firmExpenses.note,
        spread: firmExpenses.spread,
        dueOn: firmExpenses.dueDate,
        beforeStart: firmExpenses.oldDebt,
      })
      .from(firmExpenses)
      .leftJoin(firmSuppliers, eq(firmSuppliers.id, firmExpenses.supplierId))
      .where(eq(firmExpenses.requestKey, input.requestKey));
    if (found) {
      const [first] = await tx
        .select()
        .from(firmExpensePayments)
        .where(
          and(
            eq(firmExpensePayments.expenseId, found.id),
            eq(firmExpensePayments.requestKey, input.requestKey),
          ),
        );
      const again = replayed(
        {
          id: found.id,
          mine: found.mine,
          body: requestBody([
            Number(found.amount),
            found.categoryId,
            monthOf(found.month),
            input.supplierName ? firmNameKey(found.supplier ?? '') : found.supplierId,
            found.note,
            found.spread,
            first?.accountKind
              ? firmAccountKey({ kind: first.accountKind, id: first.accountId })
              : null,
            first?.paidOn ?? null,
            found.dueOn,
            found.beforeStart,
          ]),
        },
        expenseBody(input),
      );
      if (again) return again;
    }
  }
  const accounts = await firmAccounts(tx, ctx.t);
  const category = await checkCategory(tx, input.categoryId);
  if (input.pay) checkFirmDate(input.pay.date, { today, startsOn: books.startsOn });
  const account = input.pay ? firmAccountColumns(accounts, input.pay.account) : null;
  if (!input.pay && !input.supplierId && !input.supplierName)
    throw new FirmRefusedError('firm_supplier_required', 400, 'supplierId');
  if (!input.beforeStart && input.month < monthOf(books.startsOn))
    checkFirmDate(`${input.month}-01`, { today, startsOn: books.startsOn }, 'month');
  // Долг до начала учёта ни в прибыль, ни в деньги закрытого месяца не входит.
  await assertOpsOpen(tx, [...monthDates(input), ...(input.pay ? [input.pay.date] : [])]);
  const planned = await plannedColumns(tx, input.recurring, firmExpenses);
  if (!input.repeatOk) await refuseRepeat(tx, input);
  const supplier = await supplierOf(tx, input);
  const [row] = await tx
    .insert(firmExpenses)
    .values({
      expenseDate: input.pay?.date ?? today,
      categoryId: category.id,
      supplierId: supplier?.id ?? null,
      month: `${input.month}-01`,
      amount: input.amount,
      dueDate: input.dueOn ?? null,
      note: input.note,
      spread: input.spread,
      oldDebt: input.beforeStart,
      ...planned,
      requestKey: input.requestKey ?? null,
      createdBy: me,
      updatedBy: me,
    })
    .returning({ id: firmExpenses.id });
  const id = row!.id;
  if (input.pay && account)
    await tx.insert(firmExpensePayments).values({
      expenseId: id,
      paidOn: input.pay.date,
      amount: input.amount,
      ...account,
      requestKey: input.requestKey ?? null,
      createdBy: me,
      updatedBy: me,
    });
  const changes: HistoryChange[] = [
    { field: 'amount', to: input.amount },
    { field: 'category', to: category.name },
    { field: 'month', to: input.month },
  ];
  if (supplier) changes.push({ field: 'supplier', to: supplier.name });
  if (input.pay && account)
    changes.push(
      { field: 'account', to: firmAccountName(accounts, input.pay.account, '', ctx.t) },
      { field: 'paidOn', to: input.pay.date },
    );
  else changes.push({ field: 'dueDate', to: input.dueOn ?? null });
  if (input.spread > 1) changes.push({ field: 'spread', to: input.spread });
  if (input.beforeStart) changes.push({ field: 'oldDebt', to: true });
  await writeHistory(tx, {
    entity: FIRM_ENTITIES.expense,
    entityId: id,
    action: 'create',
    changes,
  });
  return { id };
}

/** «Похоже на повтор»: та же сумма с того же счёта в тот же день или такой же счёт поставщика. */
async function refuseRepeat(tx: Tx, input: FirmExpenseInput): Promise<void> {
  const list = (await firmExpenseFacts(tx)).filter((e) => e.amount === input.amount);
  const same = list.find((e) =>
    input.pay
      ? e.payments.some(
          (p) =>
            p.date === input.pay!.date &&
            p.accountKind &&
            firmAccountKey({ kind: p.accountKind, id: p.accountId }) === input.pay!.account,
        )
      : !!input.supplierId && e.supplierId === input.supplierId && e.dueOn === input.dueOn,
  );
  if (!same) return;
  const [c] = await tx
    .select({ name: firmCategories.name })
    .from(firmCategories)
    .where(eq(firmCategories.id, same.categoryId));
  throw new FirmRefusedError('firm_repeat', 409, undefined, {
    amount: formatSomWithUnit(input.amount),
    category: c?.name ?? '',
    month: monthLabel(same.month),
  });
}

async function lockExpense(tx: Tx, id: string) {
  const [row] = isUuid(id)
    ? await tx.select().from(firmExpenses).where(eq(firmExpenses.id, id)).for('update')
    : [];
  return row;
}
const factsOf = async (tx: Tx, id: string): Promise<FirmExpenseFacts> => {
  const [e] = await firmExpenseFacts(tx, { ids: [id], withDeleted: true });
  if (!e) throw new RecordNotFoundError(FIRM_ENTITIES.expense, id);
  return e;
};

/** Аванс поставщика без этого расхода и вместе с ним. */
export async function supplierAdvance(tx: Tx, supplierId: string | null): Promise<Tyiyn> {
  if (!supplierId) return 0;
  return firmSupplierAdvance(await firmExpenseFacts(tx, { supplierId }));
}

export interface FirmExpenseEdit {
  version: number;
  amount: Tyiyn;
  categoryId: string;
  month: YearMonth;
  supplierId?: string | null;
  supplierName?: string;
  note: string;
  spread: number;
  dueOn: IsoDate | null;
}

/** Изменить расход: оплаты остаются, сумма — не меньше уже оплаченного. */
export async function updateFirmExpense(
  tx: Tx,
  id: string,
  input: FirmExpenseEdit,
  ctx: Ctx,
): Promise<{ id: string }> {
  const today = todayOf(ctx);
  const books = await lockFirmBooks(tx, today);
  const row = await lockExpense(tx, id);
  checkVersion(FIRM_ENTITIES.expense, id, row, input.version);
  const facts = await factsOf(tx, id);
  const was = monthOf(row!.month);
  if (!row!.oldDebt) {
    if (input.month !== was && input.month < monthOf(books.startsOn))
      checkFirmDate(`${input.month}-01`, { today, startsOn: books.startsOn }, 'month');
    await assertOpsOpen(tx, [
      ...monthDates(facts),
      ...monthDates({ ...input, beforeStart: false }),
    ]);
  }
  const category = await checkCategory(tx, input.categoryId, row!.categoryId);
  // Статья делит и деньги: сменить её — переписать закрытые месяцы, в которых за расход платили.
  if (category.id !== row!.categoryId)
    await assertOpsOpen(
      tx,
      facts.payments.map((p) => p.date),
    );
  const paid = firmExpensePaid(facts);
  if (input.amount < paid && input.amount !== facts.amount)
    throw new FirmRefusedError('firm_less_paid', 409, 'amount', {
      amount: formatSomWithUnit(paid),
    });
  // Сумма выросла — переплата этого расхода меньше: зачтённый из неё аванс не может остаться без денег.
  const less =
    firmSupplierAdvance([facts]) - firmSupplierAdvance([{ ...facts, amount: input.amount }]);
  if (less > 0 && (await supplierAdvance(tx, facts.supplierId)) - less < 0)
    throw new FirmRefusedError('firm_advance_used', 409, 'amount');
  // Был счётом поставщика — срок и поставщик остаются обязательными.
  if (row!.dueDate && !input.dueOn) input = { ...input, dueOn: row!.dueDate };
  const supplier = await supplierOf(tx, input);
  if (input.dueOn && !supplier)
    throw new FirmRefusedError('firm_supplier_required', 400, 'supplierId');
  // Аванс и зачёты держатся за поставщика: сменить его после них — потерять деньги из учёта.
  if (
    (supplier?.id ?? null) !== row!.supplierId &&
    (paid > facts.amount || facts.payments.some((p) => p.fromAdvance))
  )
    throw new FirmRefusedError('firm_supplier_advance', 409, 'supplierId');
  const [old] = await tx
    .select({ category: firmCategories.name, supplier: firmSuppliers.name })
    .from(firmExpenses)
    .innerJoin(firmCategories, eq(firmCategories.id, firmExpenses.categoryId))
    .leftJoin(firmSuppliers, eq(firmSuppliers.id, firmExpenses.supplierId))
    .where(eq(firmExpenses.id, id));
  // В историю — названия, а не номера статьи и поставщика.
  const changes = (
    [
      { field: 'amount', from: facts.amount, to: input.amount },
      { field: 'category', from: old?.category ?? '', to: category.name },
      { field: 'month', from: was, to: input.month },
      { field: 'supplier', from: old?.supplier ?? null, to: supplier?.name ?? null },
      { field: 'dueDate', from: row!.dueDate, to: input.dueOn },
      { field: 'spread', from: row!.spread, to: input.spread },
      { field: 'note', from: row!.note, to: input.note },
    ] satisfies HistoryChange[]
  ).filter((c) => c.from !== c.to);
  if (!changes.length) return { id };
  await tx
    .update(firmExpenses)
    .set({
      amount: input.amount,
      categoryId: category.id,
      supplierId: supplier?.id ?? null,
      month: `${input.month}-01`,
      note: input.note,
      spread: input.spread,
      dueDate: input.dueOn,
      version: sql`${firmExpenses.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: me,
    })
    .where(eq(firmExpenses.id, id));
  await writeHistory(tx, {
    entity: FIRM_ENTITIES.expense,
    entityId: id,
    action: 'update',
    changes,
  });
  return { id };
}

/** «Оплачено»: сумма со счёта или зачёт аванса поставщика. */
export async function payFirmExpense(
  tx: Tx,
  id: string,
  input: {
    version: number;
    amount: Tyiyn;
    date: IsoDate;
    /** Ключ счёта или `advance`. */
    account: string;
    requestKey?: string;
  },
  ctx: Ctx,
): Promise<{ id: string; paymentId: string; left: Tyiyn; over: Tyiyn }> {
  const today = todayOf(ctx);
  const books = await lockFirmBooks(tx, today);
  const row = await lockExpense(tx, id);
  const fromAdvance = input.account === 'advance';
  if (input.requestKey) {
    const [found] = await tx
      .select({
        id: firmExpensePayments.id,
        mine: createdByMe(firmExpensePayments.createdBy),
        expenseId: firmExpensePayments.expenseId,
        amount: firmExpensePayments.amount,
        date: firmExpensePayments.paidOn,
        kind: firmExpensePayments.accountKind,
        accountId: firmExpensePayments.accountId,
      })
      .from(firmExpensePayments)
      .where(eq(firmExpensePayments.requestKey, input.requestKey));
    const again = replayed(
      found && {
        id: found.id,
        mine: found.mine,
        body: requestBody([
          found.expenseId,
          Number(found.amount),
          found.date,
          found.kind ? firmAccountKey({ kind: found.kind, id: found.accountId }) : 'advance',
        ]),
      },
      requestBody([id, input.amount, input.date, input.account]),
    );
    if (again) {
      const e = await factsOf(tx, id);
      return {
        id,
        paymentId: again.id,
        left: firmExpenseLeft(e),
        over: Math.max(0, firmExpensePaid(e) - e.amount),
      };
    }
  }
  checkVersion(FIRM_ENTITIES.expense, id, row, input.version);
  const e = await factsOf(tx, id);
  const left = firmExpenseLeft(e);
  if (left <= 0) throw new FirmRefusedError('firm_paid_already', 409);
  checkFirmDate(input.date, { today, startsOn: books.startsOn });
  await assertOpsOpen(tx, [input.date]);
  const accounts = await firmAccounts(tx, ctx.t);
  const account = fromAdvance ? null : firmAccountColumns(accounts, input.account);
  const problem = firmPayProblem(e, {
    amount: input.amount,
    fromAdvance,
    hasSupplier: !!e.supplierId,
    advance: fromAdvance ? await supplierAdvance(tx, e.supplierId) : 0,
  });
  if (problem?.code === 'advance_short')
    throw new FirmRefusedError('firm_advance_short', 400, 'account', {
      amount: formatSomWithUnit(problem.amount),
    });
  if (problem) throw new FirmRefusedError('firm_over_without_supplier', 400, 'amount');
  const [payment] = await tx
    .insert(firmExpensePayments)
    .values({
      expenseId: id,
      paidOn: input.date,
      amount: input.amount,
      fromAdvance,
      ...(account ?? {}),
      requestKey: input.requestKey ?? null,
      createdBy: me,
      updatedBy: me,
    })
    .returning({ id: firmExpensePayments.id });
  await touchExpense(tx, id);
  await writeHistory(tx, {
    entity: FIRM_ENTITIES.expense,
    entityId: id,
    action: 'update',
    changes: [
      { field: 'payment', to: input.amount },
      { field: 'paidOn', to: input.date },
      {
        field: 'account',
        to: fromAdvance
          ? ctx.t('ma.exp.adv_used')
          : firmAccountName(accounts, input.account, '', ctx.t),
      },
    ],
  });
  return {
    id,
    paymentId: payment!.id,
    left: Math.max(0, left - input.amount),
    over: Math.max(0, input.amount - left),
  };
}

const touchExpense = (tx: Tx, id: string) =>
  tx
    .update(firmExpenses)
    .set({ version: sql`${firmExpenses.version} + 1`, updatedAt: sql`now()`, updatedBy: me })
    .where(eq(firmExpenses.id, id));

/** Даты, которые расход занимает: месяц расхода и дни оплат. */
const monthDates = (e: Parameters<typeof firmExpenseMonths>[0]): IsoDate[] =>
  firmExpenseMonths(e).map((m) => `${m}-01`);
const expenseDates = (e: FirmExpenseFacts): IsoDate[] => [
  ...monthDates(e),
  ...e.payments.map((p) => p.date),
];

/** Удалить расход вместе с оплатами: с причиной, запись остаётся в истории. */
export async function deleteFirmExpense(
  tx: Tx,
  id: string,
  input: { version: number; reason: string },
  ctx: Ctx,
): Promise<void> {
  await lockFirmBooks(tx, todayOf(ctx));
  const row = await lockExpense(tx, id);
  checkVersion(FIRM_ENTITIES.expense, id, row, input.version);
  const e = await factsOf(tx, id);
  await assertOpsOpen(tx, expenseDates(e));
  // Переплату из этого расхода уже зачли в другом: без него аванс поставщика стал бы меньше нуля.
  const advance = await supplierAdvance(tx, e.supplierId);
  const own = firmSupplierAdvance([e]);
  if (own > 0 && advance - own < 0) throw new FirmRefusedError('firm_advance_used', 409);
  const gone = { deletedAt: sql`now()`, deletedBy: me, deleteReason: input.reason };
  await tx
    .update(firmExpensePayments)
    .set({ ...gone, version: sql`${firmExpensePayments.version} + 1`, updatedAt: sql`now()` })
    .where(and(eq(firmExpensePayments.expenseId, id), isNull(firmExpensePayments.deletedAt)));
  await tx
    .update(firmExpenses)
    .set({
      ...gone,
      version: sql`${firmExpenses.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: me,
    })
    .where(eq(firmExpenses.id, id));
  await writeHistory(tx, {
    entity: FIRM_ENTITIES.expense,
    entityId: id,
    action: 'delete',
    changes: [{ field: 'amount', from: e.amount }],
    reason: input.reason,
  });
}

export interface FirmExpenseCardData {
  id: string;
  version: number;
  amount: Tyiyn;
  left: Tyiyn;
  paid: Tyiyn;
  status: FirmExpenseStatus;
  overdue: boolean;
  category: { id: string; name: string };
  month: YearMonth;
  spread: number;
  supplier: { id: string; name: string; advance: Tyiyn } | null;
  dueOn: IsoDate | null;
  beforeStart: boolean;
  note: string;
  recurringId: string | null;
  payments: {
    id: string;
    date: IsoDate;
    amount: Tyiyn;
    account: string | null;
    accountKey: string | null;
  }[];
  deleted: boolean;
  /** Почему нельзя удалить: закрыт месяц расхода или одной из оплат. */
  lock: string | null;
  /** Почему нельзя изменить: закрыт месяц расхода (у разложенного — любой из его месяцев). */
  editLock: string | null;
  audit: FirmAudit;
  history: FirmHistoryRow[];
}

/** Карточка расхода. */
export async function firmExpenseCard(
  tx: Tx,
  id: string,
  ctx: Ctx & { accounts?: readonly FirmAccountInfo[] },
): Promise<FirmExpenseCardData> {
  const [row] = isUuid(id)
    ? await tx
        .select({
          version: firmExpenses.version,
          recurringId: firmExpenses.recurringId,
          deleted: sql<boolean>`${firmExpenses.deletedAt} is not null`,
          category: firmCategories.name,
          supplier: firmSuppliers.name,
          ...auditColumns(firmExpenses),
        })
        .from(firmExpenses)
        .innerJoin(firmCategories, eq(firmCategories.id, firmExpenses.categoryId))
        .leftJoin(firmSuppliers, eq(firmSuppliers.id, firmExpenses.supplierId))
        .where(eq(firmExpenses.id, id))
    : [];
  if (!row) throw new RecordNotFoundError(FIRM_ENTITIES.expense, id);
  const e = await factsOf(tx, id);
  const accounts = ctx.accounts ?? (await firmAccounts(tx, ctx.t));
  return {
    id,
    version: row.version,
    amount: e.amount,
    left: firmExpenseLeft(e),
    paid: firmExpensePaid(e),
    status: firmExpenseStatus(e),
    overdue: firmExpenseOverdue(e, todayOf(ctx)),
    category: { id: e.categoryId, name: row.category },
    month: e.month,
    spread: e.spread,
    supplier: e.supplierId
      ? {
          id: e.supplierId,
          name: row.supplier ?? '',
          advance: Math.max(0, await supplierAdvance(tx, e.supplierId)),
        }
      : null,
    dueOn: e.dueOn,
    beforeStart: e.beforeStart,
    note: e.note,
    recurringId: row.recurringId,
    payments: e.payments.map((p) => {
      const key = p.accountKind
        ? firmAccountKey({ kind: p.accountKind, id: p.accountId })
        : FIRM_NO_ACCOUNT;
      return {
        id: p.id,
        date: p.date,
        amount: p.amount,
        account: p.accountKind ? firmAccountName(accounts, key, p.accountLabel, ctx.t) : null,
        accountKey: p.accountKind ? key : null,
      };
    }),
    deleted: row.deleted,
    lock: row.deleted ? null : await opsLock(tx, expenseDates(e)),
    editLock: row.deleted ? null : await opsLock(tx, monthDates(e)),
    audit: auditOut(row),
    history: await firmHistory(tx, FIRM_ENTITIES.expense, id),
  };
}
