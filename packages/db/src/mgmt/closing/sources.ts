import {
  addDays,
  firmBalance,
  firmOpRows,
  firmOpTotals,
  FIRM_NO_ACCOUNT,
  lastDayOf,
  monthOf,
  type ClosingSheetState,
  type IsoDate,
  type YearMonth,
} from '@buhuchet/domain';
import type { Tx } from '../../client';
import type { ListTexts } from '../../list';
import { firmAccounts } from '../money/accounts';
import { ensureFirmBooks, firmOpenings } from '../money/books';
import { firmReconciledThrough, ledgerRows, type LedgerRow } from '../money/ledger';
import { payMonthState } from '../payroll/facts';

/*
 * Что закрытие берёт у соседних частей «Учёта»: деньги фирмы (поток 1), прибыль и плановые платежи (поток 4),
 * зарплата (поток 2). Единственное место, где закрытие их зовёт.
 */
export interface MonthMoney {
  in: number;
  out: number;
  b0: number;
  b1: number;
  noAccount: { count: number; sum: number };
}
export interface MonthProfit {
  inc: number;
  exp: number;
  net: number;
  income: { contractorId: string | null; sum: number }[];
  /** Доходы по видам и расходы по статьям, по убыванию. */
  groups: { id: string; name: string; sum: number }[];
  expenses: { id: string; name: string; sum: number }[];
}
export interface MonthBooks {
  profit: MonthProfit;
  money: MonthMoney;
  /** Движение денег фирмы за месяц: строки «Операций» и «Заплатил» у контрагентов. Имён в зарплате нет. */
  ledger: LedgerRow[];
}

/** Деньги и прибыль фирмы по месяцам: журнал читается один раз на все месяцы. */
export async function monthBooks(
  tx: Tx,
  months: readonly YearMonth[],
  { t }: { today: IsoDate; t: ListTexts },
): Promise<Map<YearMonth, MonthBooks>> {
  const out = new Map<YearMonth, MonthBooks>();
  const last = [...months].sort().at(-1);
  if (!last) return out;
  const books = await ensureFirmBooks(tx);
  const accounts = await firmAccounts(tx, t);
  const openings = await firmOpenings(tx);
  const rows = await ledgerRows(tx, accounts, {
    from: books.startsOn,
    to: lastDayOf(last),
    payView: false,
    t,
  });
  const total = (till: IsoDate) =>
    accounts.reduce((a, x) => a + firmBalance(openings.get(x.key) ?? 0, rows, x.key, till), 0);
  for (const month of months) {
    const own = rows.filter((x) => monthOf(x.date) === month);
    const sums = firmOpTotals(firmOpRows(own));
    const free = own.filter((x) => x.account === FIRM_NO_ACCOUNT);
    out.set(month, {
      profit: { inc: 0, exp: 0, net: 0, income: [], groups: [], expenses: [] },
      money: {
        in: sums.in,
        out: sums.out,
        b0: total(addDays(`${month}-01`, -1)),
        b1: total(lastDayOf(month)),
        noAccount: { count: free.length, sum: free.reduce((a, x) => a + x.sum, 0) },
      },
      ledger: own,
    });
  }
  return out;
}

/** Только для условий: сверка банковских счетов, документ начисления, неотмеченные плановые платежи. */
export interface MonthChecks {
  reconciled: { key: string; name: string; date: IsoDate | null }[];
  pay: { people: number; sheet: ClosingSheetState };
  plannedDue: number;
}
export async function monthChecks(
  tx: Tx,
  month: YearMonth,
  { t, today }: { today: IsoDate; t: ListTexts },
): Promise<MonthChecks> {
  return {
    reconciled: await firmReconciledThrough(tx, t),
    pay: await payMonthState(tx, month, today),
    plannedDue: 0,
  };
}

/** «Вести учёт с»: месяц начала (по умолчанию — месяц, когда «Учёт» открыли первый раз). */
export const accountingSince = async (tx: Tx, today: IsoDate): Promise<YearMonth> =>
  monthOf((await ensureFirmBooks(tx, today)).startsOn);
