import type { BookLedgerRow, BookRef, IsoDate, Translate } from '@buhuchet/domain';
import type { Tx } from '../../client';
import { ledger } from '../money/ledger';

/** Движение денег для календаря и отчётов: строки общего `ledger` (поток 1) с видом записи расчётов. */
const KINDS: Readonly<Record<string, BookRef['kind']>> = {
  fee: 'fee',
  svc: 'service',
  service: 'service',
  proj: 'project',
  project: 'project',
  expense: 'expense',
  move: 'move',
  out: 'pay',
  pay: 'pay',
  tax: 'paytax',
  paytax: 'paytax',
  bonus: 'bonus',
};

export async function firmLedgerRows(
  tx: Tx,
  o: { from: IsoDate; payView: boolean; t: Translate },
): Promise<BookLedgerRow[]> {
  return (await ledger(tx, o)).map((x) => ({
    date: x.date,
    account: x.account || null,
    sum: x.sum,
    group: x.group,
    title: x.title,
    ref: {
      kind: KINDS[x.ref.kind]!,
      id: x.ref.expenseId ?? x.ref.id,
      contractorId: x.ref.contractorId,
    },
  }));
}
