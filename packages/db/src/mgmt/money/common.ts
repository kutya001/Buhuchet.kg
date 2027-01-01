import {
  bishkekDate,
  firmExpenseLeft,
  monthOf,
  RecordChangedError,
  RecordNotFoundError,
  type FirmExpenseLike,
  type HistoryAction,
  type HistoryChange,
  type HistoryEntity,
  type IsoDate,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  sql,
  type AnyColumn,
  type SQL,
  getTableName,
} from 'drizzle-orm';
import type { Tx } from '../../client';
import {
  auditLog,
  firmExpensePayments,
  firmExpenses,
  firmRecurring,
  firmSettings,
  type firmMoves,
} from '../../schema';
import { ensureFirmBooks, type FirmBooks } from './books';
import { FirmRefusedError } from './errors';

/* Общее записей «Учёта»: блокировка, кто записал, связь с календарём, расходы вместе с оплатами. */

export const FIRM_ENTITIES = {
  settings: 'firm_settings',
  expense: 'firm_expense',
  move: 'firm_move',
  supplier: 'firm_supplier',
  category: 'firm_category',
  reconciliation: 'firm_reconciliation',
} as const satisfies Record<string, HistoryEntity>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (id: string): boolean => UUID.test(id);

/** Кто сейчас пишет. */
export const me = sql`app.current_user_id()`;
// В запросе из одной таблицы Drizzle пишет столбец без имени таблицы, и внутри подзапроса он стал бы
// столбцом `employees`, — поэтому имя целиком.
export const byName = (user: AnyColumn): SQL<string | null> =>
  sql<
    string | null
  >`(select e.short_name from employees e where e.user_id = ${sql.raw(`"${getTableName(user.table)}"."${user.name}"`)} limit 1)`;
export const isoStamp = (c: AnyColumn): SQL<string> => sql<string>`to_json(${c}) #>> '{}'`;

interface AuthoredTable {
  createdAt: AnyColumn;
  createdBy: AnyColumn;
  updatedAt: AnyColumn;
  updatedBy: AnyColumn;
}
export const auditColumns = (t: AuthoredTable) => ({
  createdAt: isoStamp(t.createdAt),
  createdBy: byName(t.createdBy),
  updatedAt: isoStamp(t.updatedAt),
  updatedBy: byName(t.updatedBy),
});
export interface FirmAudit {
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  updatedBy: string | null;
}
export const auditOut = (r: FirmAudit): FirmAudit => ({
  createdAt: new Date(r.createdAt).toISOString(),
  createdBy: r.createdBy,
  updatedAt: new Date(r.updatedAt).toISOString(),
  updatedBy: r.updatedBy,
});

/** Запись истории карточки: что изменили, текстом её пишет экран. */
export interface FirmHistoryRow {
  id: number;
  at: string;
  actor: string | null;
  action: HistoryAction;
  changes: HistoryChange[];
  reason: string | null;
}

/** История расхода, движения или поставщика: сначала новые (прототип `histBox('ma', id)`). */
export async function firmHistory(
  tx: Tx,
  entity: HistoryEntity,
  id: string,
): Promise<FirmHistoryRow[]> {
  const rows = await tx
    .select({
      id: auditLog.id,
      at: isoStamp(auditLog.at),
      actor: byName(auditLog.actorUserId),
      action: auditLog.action,
      changes: auditLog.changes,
      reason: auditLog.reason,
    })
    .from(auditLog)
    .where(and(eq(auditLog.entity, entity), eq(auditLog.entityId, id)))
    .orderBy(desc(auditLog.at), desc(auditLog.id));
  return rows.map((r) => ({
    ...r,
    at: new Date(r.at).toISOString(),
    action: r.action as HistoryAction,
    changes: r.changes as HistoryChange[],
  }));
}

/**
 * Запись денег фирмы: строка настройки блокируется первой, поэтому записи одной организации идут по
 * очереди — аванс поставщика не зачтут дважды, а дата начала не сдвинется посреди записи.
 */
export async function lockFirmBooks(
  tx: Tx,
  today: IsoDate = bishkekDate(new Date()),
): Promise<FirmBooks> {
  const books = await ensureFirmBooks(tx, today);
  const [row] = await tx
    .select({ version: firmSettings.version, since: firmSettings.since })
    .from(firmSettings)
    .for('no key update');
  return row?.version === books.version ? books : ensureFirmBooks(tx, today);
}

/** Плановый платёж, из которого записывают: свой, не удалён, этот раз ещё не записан. */
export async function plannedColumns(
  tx: Tx,
  recurring: { id: string; key: string } | undefined,
  table: typeof firmExpenses | typeof firmMoves,
) {
  if (!recurring) return { recurringId: null, recurringKey: null, recurringAmount: null };
  const [plan] = isUuid(recurring.id)
    ? await tx
        .select({ id: firmRecurring.id, amount: firmRecurring.amount })
        .from(firmRecurring)
        .where(and(eq(firmRecurring.id, recurring.id), isNull(firmRecurring.deletedAt)))
    : [];
  if (!plan || !/^\d{4}-\d{2}(-\d{2})?$/.test(recurring.key))
    throw new RecordNotFoundError('firm_recurring', recurring.id);
  const [taken] = await tx
    .select({ id: table.id })
    .from(table)
    .where(
      and(
        eq(table.recurringId, plan.id),
        eq(table.recurringKey, recurring.key),
        isNull(table.deletedAt),
      ),
    );
  if (taken) throw new FirmRefusedError('firm_recurring_taken', 409);
  return { recurringId: plan.id, recurringKey: recurring.key, recurringAmount: plan.amount };
}

/** Запись изменили или удалили, пока окно было открыто. */
export function checkVersion(
  entity: HistoryEntity,
  id: string,
  row: { version: number; deletedAt?: Date | null } | undefined,
  version: number,
): void {
  if (!row) throw new RecordNotFoundError(entity, id);
  if (row.deletedAt) throw new FirmRefusedError('firm_deleted', 409);
  if (row.version !== version) throw new RecordChangedError(entity, id, row.version);
}

/* ───────────── Расходы с оплатами ───────────── */

export interface FirmExpenseFacts extends FirmExpenseLike {
  id: string;
  categoryId: string;
  supplierId: string | null;
  month: YearMonth;
  date: IsoDate;
  note: string;
  spread: number;
  beforeStart: boolean;
  payments: {
    id: string;
    date: IsoDate;
    amount: Tyiyn;
    fromAdvance: boolean;
    accountKind: 'account' | 'cash' | 'owner' | null;
    accountId: string | null;
    accountLabel: string;
  }[];
}

/** Действующие расходы с действующими оплатами, новые месяцы первыми. */
export async function firmExpenseFacts(
  tx: Tx,
  o: { ids?: readonly string[]; supplierId?: string; withDeleted?: boolean } = {},
): Promise<FirmExpenseFacts[]> {
  if (o.ids && !o.ids.length) return [];
  const where = and(
    o.withDeleted ? undefined : isNull(firmExpenses.deletedAt),
    o.ids ? inArray(firmExpenses.id, [...o.ids]) : undefined,
    o.supplierId ? eq(firmExpenses.supplierId, o.supplierId) : undefined,
  );
  const rows = await tx
    .select({
      id: firmExpenses.id,
      amount: firmExpenses.amount,
      dueOn: firmExpenses.dueDate,
      categoryId: firmExpenses.categoryId,
      supplierId: firmExpenses.supplierId,
      month: firmExpenses.month,
      date: firmExpenses.expenseDate,
      note: firmExpenses.note,
      spread: firmExpenses.spread,
      beforeStart: firmExpenses.oldDebt,
    })
    .from(firmExpenses)
    .where(where)
    .orderBy(desc(firmExpenses.month), desc(firmExpenses.createdAt), asc(firmExpenses.id));
  const pays = await tx
    .select({
      id: firmExpensePayments.id,
      expenseId: firmExpensePayments.expenseId,
      date: firmExpensePayments.paidOn,
      amount: firmExpensePayments.amount,
      fromAdvance: firmExpensePayments.fromAdvance,
      accountKind: firmExpensePayments.accountKind,
      accountId: firmExpensePayments.accountId,
      accountLabel: firmExpensePayments.accountLabel,
    })
    .from(firmExpensePayments)
    .innerJoin(firmExpenses, eq(firmExpenses.id, firmExpensePayments.expenseId))
    .where(and(where, isNull(firmExpensePayments.deletedAt)))
    .orderBy(asc(firmExpensePayments.paidOn), asc(firmExpensePayments.createdAt));
  const byExpense = new Map<string, FirmExpenseFacts['payments']>();
  for (const { expenseId, ...p } of pays) {
    const list = byExpense.get(expenseId) ?? [];
    list.push({ ...p, amount: Number(p.amount) });
    byExpense.set(expenseId, list);
  }
  return rows.map((r) => ({
    ...r,
    amount: Number(r.amount),
    month: monthOf(r.month),
    payments: byExpense.get(r.id) ?? [],
  }));
}

export const openExpenses = (list: readonly FirmExpenseFacts[]) =>
  list.filter((e) => firmExpenseLeft(e) > 0);
