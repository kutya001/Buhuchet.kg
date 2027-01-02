import {
  sumOf,
  type BalanceAccount,
  type FirmBook,
  type Translate,
  type Tyiyn,
} from '@buhuchet/domain';
import type { Tx } from '../../client';
import { firmAccounts } from '../money/accounts';
import { listTexts } from './texts';
import { firmOpenings } from '../money/books';

/** Счета фирмы с остатками на сегодня: по ним «Сейчас», «Было» и «Деньги фирмы». */
export interface FirmMoneyView {
  accounts: (BalanceAccount & { sum: Tyiyn })[];
  names: ReadonlyMap<string, string>;
  keys: ReadonlySet<string>;
  /** Остатки всех счетов на дату начала учёта. */
  opening: Tyiyn;
  /** Сейчас на всех счетах. */
  total: Tyiyn;
}

export async function loadFirmMoney(
  tx: Tx,
  book: Pick<FirmBook, 'ledger'>,
  t: Translate,
): Promise<FirmMoneyView> {
  const [list, openings] = [await firmAccounts(tx, listTexts(t)), await firmOpenings(tx)];
  const moved = new Map<string, Tyiyn>();
  for (const x of book.ledger)
    if (x.account) moved.set(x.account, (moved.get(x.account) ?? 0) + x.sum);
  const accounts = list.map(({ key, name, sub }) => ({
    key,
    name,
    hint: sub,
    opening: openings.get(key) ?? 0,
    sum: (openings.get(key) ?? 0) + (moved.get(key) ?? 0),
  }));
  return {
    accounts,
    names: new Map(accounts.map((a) => [a.key, a.name])),
    keys: new Set(accounts.map((a) => a.key)),
    opening: sumOf(accounts, (a) => a.opening),
    total: sumOf(accounts, (a) => a.sum),
  };
}
