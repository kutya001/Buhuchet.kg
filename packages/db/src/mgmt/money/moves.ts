import {
  bishkekDate,
  firmAccountKey,
  RecordNotFoundError,
  type FirmMoveKind,
  type HistoryChange,
  type IsoDate,
  type Tyiyn,
} from '@buhuchet/domain';
import { eq, sql } from 'drizzle-orm';
import type { Tx } from '../../client';
import { writeHistory } from '../../history';
import type { ListTexts } from '../../list';
import { createdByMe, replayed, requestBody } from '../../request-key';
import { firmMoves } from '../../schema';
import { firmAccountColumns, firmAccountName, firmAccounts } from './accounts';
import { checkFirmDate } from './books';
import {
  auditColumns,
  auditOut,
  checkVersion,
  FIRM_ENTITIES,
  isUuid,
  lockFirmBooks,
  me,
  plannedColumns,
  firmHistory,
  type FirmAudit,
  type FirmHistoryRow,
} from './common';
import { FirmRefusedError } from './errors';
import { assertOpsOpen, opsLock } from './lock';

/*
 * Движения, которые не расход (ТЗ «Доработки 01.01.2027», П2; прототип modules/mgmt-money.js — `maMoveDlg`,
 * `maMoveCard`): перевод между счетами с комиссией, вложил и забрал владелец, займы, прочий доход.
 */

export interface FirmMoveInput {
  kind: FirmMoveKind;
  account: string;
  toAccount?: string;
  amount: Tyiyn;
  fee: Tyiyn;
  date: IsoDate;
  note: string;
  recurring?: { id: string; key: string };
  requestKey?: string;
}
interface Ctx {
  today?: IsoDate;
  t: ListTexts;
}

const bodyOf = (i: Omit<FirmMoveInput, 'recurring' | 'requestKey'>) =>
  requestBody([i.kind, i.account, i.toAccount ?? null, i.amount, i.fee, i.date, i.note]);

export async function createFirmMove(
  tx: Tx,
  input: FirmMoveInput,
  ctx: Ctx,
): Promise<{ id: string }> {
  const today = ctx.today ?? bishkekDate(new Date());
  const books = await lockFirmBooks(tx, today);
  if (input.requestKey) {
    const [found] = await tx
      .select({ row: firmMoves, mine: createdByMe(firmMoves.createdBy) })
      .from(firmMoves)
      .where(eq(firmMoves.requestKey, input.requestKey));
    const r = found?.row;
    const again = replayed(
      r && {
        id: r.id,
        mine: found.mine,
        body: bodyOf({
          kind: r.kind,
          account: firmAccountKey({ kind: r.accountKind, id: r.accountId }),
          toAccount: r.toAccountKind
            ? firmAccountKey({ kind: r.toAccountKind, id: r.toAccountId })
            : undefined,
          amount: Number(r.amount),
          fee: Number(r.fee),
          date: r.movedOn,
          note: r.note,
        }),
      },
      bodyOf(input),
    );
    if (again) return again;
  }
  checkFirmDate(input.date, { today, startsOn: books.startsOn });
  if (input.kind === 'inc' && !input.note)
    throw new FirmRefusedError('firm_note_required', 400, 'note');
  const accounts = await firmAccounts(tx, ctx.t);
  const from = firmAccountColumns(accounts, input.account);
  const to = input.toAccount ? firmAccountColumns(accounts, input.toAccount, 'toAccount') : null;
  if (input.toAccount === input.account)
    throw new FirmRefusedError('firm_same_account', 400, 'toAccount');
  await assertOpsOpen(tx, [input.date]);
  const planned = await plannedColumns(tx, input.recurring, firmMoves);
  const [row] = await tx
    .insert(firmMoves)
    .values({
      kind: input.kind,
      movedOn: input.date,
      ...from,
      toAccountKind: to?.accountKind ?? null,
      toAccountId: to?.accountId ?? null,
      toAccountLabel: to?.accountLabel ?? '',
      amount: input.amount,
      fee: input.fee,
      note: input.note,
      ...planned,
      requestKey: input.requestKey ?? null,
      createdBy: me,
      updatedBy: me,
    })
    .returning({ id: firmMoves.id });
  const name = (key: string) => firmAccountName(accounts, key, '', ctx.t);
  const changes: HistoryChange[] = [
    { field: 'kind', to: input.kind },
    { field: 'amount', to: input.amount },
    { field: 'date', to: input.date },
    { field: 'account', to: name(input.account) },
  ];
  if (input.toAccount) changes.push({ field: 'toAccount', to: name(input.toAccount) });
  if (input.fee) changes.push({ field: 'fee', to: input.fee });
  if (input.note) changes.push({ field: 'note', to: input.note });
  await writeHistory(tx, {
    entity: FIRM_ENTITIES.move,
    entityId: row!.id,
    action: 'create',
    changes,
  });
  return { id: row!.id };
}

/** Удалить движение с причиной. */
export async function deleteFirmMove(
  tx: Tx,
  id: string,
  input: { version: number; reason: string },
  ctx: Ctx,
): Promise<void> {
  await lockFirmBooks(tx, ctx.today);
  const [row] = isUuid(id)
    ? await tx.select().from(firmMoves).where(eq(firmMoves.id, id)).for('update')
    : [];
  checkVersion(FIRM_ENTITIES.move, id, row, input.version);
  await assertOpsOpen(tx, [row!.movedOn]);
  await tx
    .update(firmMoves)
    .set({
      deletedAt: sql`now()`,
      deletedBy: me,
      deleteReason: input.reason,
      version: sql`${firmMoves.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: me,
    })
    .where(eq(firmMoves.id, id));
  await writeHistory(tx, {
    entity: FIRM_ENTITIES.move,
    entityId: id,
    action: 'delete',
    changes: [{ field: 'amount', from: Number(row!.amount) }],
    reason: input.reason,
  });
}

export interface FirmMoveCardData {
  id: string;
  version: number;
  kind: FirmMoveKind;
  account: string;
  accountKey: string;
  toAccount: string | null;
  amount: Tyiyn;
  fee: Tyiyn;
  date: IsoDate;
  note: string;
  recurringId: string | null;
  deleted: boolean;
  lock: string | null;
  audit: FirmAudit;
  history: FirmHistoryRow[];
}

export async function firmMoveCard(tx: Tx, id: string, t: ListTexts): Promise<FirmMoveCardData> {
  const [found] = isUuid(id)
    ? await tx
        .select({ row: firmMoves, ...auditColumns(firmMoves) })
        .from(firmMoves)
        .where(eq(firmMoves.id, id))
    : [];
  if (!found) throw new RecordNotFoundError(FIRM_ENTITIES.move, id);
  const { row: r, ...audit } = found;
  const accounts = await firmAccounts(tx, t);
  const accountKey = firmAccountKey({ kind: r.accountKind, id: r.accountId });
  return {
    id,
    version: r.version,
    kind: r.kind,
    account: firmAccountName(accounts, accountKey, r.accountLabel, t),
    accountKey,
    toAccount: r.toAccountKind
      ? firmAccountName(
          accounts,
          firmAccountKey({ kind: r.toAccountKind, id: r.toAccountId }),
          r.toAccountLabel,
          t,
        )
      : null,
    amount: Number(r.amount),
    fee: Number(r.fee),
    date: r.movedOn,
    note: r.note,
    recurringId: r.recurringId,
    deleted: !!r.deletedAt,
    lock: r.deletedAt ? null : await opsLock(tx, [r.movedOn]),
    audit: auditOut(audit),
    history: await firmHistory(tx, FIRM_ENTITIES.move, id),
  };
}
