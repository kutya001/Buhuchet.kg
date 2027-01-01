import {
  FIRM_ACCOUNT_KINDS,
  FIRM_ACCOUNT_LABEL_MAX,
  FIRM_REASON_MAX,
  MONEY_AMOUNT_MAX,
} from '@buhuchet/domain';
import { sql, type SQL } from 'drizzle-orm';
import { text, timestamp, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { recordVersion, timestamps } from './columns';
import { organizations } from './organizations';
import { currentOrgId } from './rls';
import { users } from './users';

/* Общие столбцы и проверки таблиц «Учёта»: `mgmt.ts` (деньги фирмы), `mgmt-pay.ts`, `mgmt-closing.ts`. */

export const orgColumn = () =>
  uuid('org_id')
    .notNull()
    .default(currentOrgId)
    .references(() => organizations.id, { onDelete: 'restrict' });

export const codes = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));
export const num = (value: number) => sql.raw(String(value));
export const AMOUNT_MAX = num(MONEY_AMOUNT_MAX);

/** Автор, время и версия записи. */
export const authored = () => ({
  createdBy: uuid('created_by').references(() => users.id),
  updatedBy: uuid('updated_by').references(() => users.id),
  ...timestamps(),
  version: recordVersion(),
});

/** Мягкое удаление: кто, когда, почему. Удалённая запись в суммы не входит. */
export const softDeleted = () => ({
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  deletedBy: uuid('deleted_by').references(() => users.id),
  deleteReason: text('delete_reason'),
});
export const deleteCheck = (t: {
  deletedAt: AnyPgColumn;
  deletedBy: AnyPgColumn;
  deleteReason: AnyPgColumn;
}) =>
  sql`(${t.deletedAt} is null) = (${t.deletedBy} is null) and (${t.deletedAt} is null) = (${t.deleteReason} is null) and char_length(coalesce(${t.deleteReason}, '')) <= ${num(FIRM_REASON_MAX)}`;

/**
 * Счёт фирмы: вид, id счёта из «Реквизитов организации» (только у вида `account`) и подпись на случай,
 * если счёт потом удалят. Внешнего ключа нет — как у `fee_payments.to_account_id`: удалённый счёт записей
 * не держит; что счёт свой, проверяет API (`resolveFirmAccount`).
 */
export const accountKind = (name = 'account_kind') => text(name, { enum: FIRM_ACCOUNT_KINDS });
export const accountCheck = (
  kind: AnyPgColumn,
  id: AnyPgColumn,
  label: AnyPgColumn,
  optional = false,
): SQL => {
  const body = sql`${kind} in (${codes(FIRM_ACCOUNT_KINDS)}) and (${kind} = 'account') = (${id} is not null) and char_length(${label}) <= ${num(FIRM_ACCOUNT_LABEL_MAX)}`;
  return optional
    ? sql`case when ${kind} is null then ${id} is null and ${label} = '' else ${body} end`
    : body;
};

export const monthCheck = (c: AnyPgColumn) => sql`${c} = date_trunc('month', ${c})::date`;
