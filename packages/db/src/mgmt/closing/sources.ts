import {
  addDays,
  firmBalance,
  firmOpRows,
  firmOpTotals,
  FIRM_NO_ACCOUNT,
  firmProfit,
  lastDayOf,
  ledgerGroupName,
  monthOf,
  recurringDue,
  sumOf,
  type ClosingSheetState,
  type IsoDate,
  type LedgerRow,
  type ProfitEntry,
  type YearMonth,
} from '@buhuchet/domain';
import type { Tx } from '../../client';
import type { ListTexts } from '../../list';
import { firmAccounts } from '../money/accounts';
import { ensureFirmBooks, firmOpenings } from '../money/books';
import { firmReconciledThrough, ledgerRows } from '../money/ledger';
import { payMonthState } from '../payroll/facts';
import { loadFirmBook, type FirmBookData } from '../reports/book';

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
/** Вид дохода или статья расходов с записями, из которых сложилась сумма. */
export interface ProfitLine {
  id: string;
  name: string;
  sum: number;
  rows: { title: string; date: IsoDate | null; sum: number }[];
}
export interface MonthProfit {
  inc: number;
  exp: number;
  net: number;
  income: { contractorId: string | null; sum: number }[];
  /** Доходы по видам и расходы по статьям, по убыванию. */
  groups: ProfitLine[];
  expenses: ProfitLine[];
}
export interface MonthBooks {
  profit: MonthProfit;
  money: MonthMoney;
  /** Плановые платежи месяца, которые не оплатили и не пропустили (прототип `maRecDue`). */
  plannedDue: number;
  /** Движение денег фирмы за месяц: строки «Операций» и «Заплатил» у контрагентов. Имён в зарплате нет. */
  ledger: LedgerRow[];
}

/** Прибыль месяца — та же, что в «Отчётах»: доходы по контрагентам и видам, расходы по статьям. Имён в зарплате нет. */
function profitOf(book: FirmBookData, month: YearMonth, t: ListTexts): MonthProfit {
  const p = firmProfit(book, month, t);
  const income = new Map<string | null, number>();
  const groups = new Map<string, ProfitEntry[]>();
  for (const x of p.income) {
    income.set(x.contractorId, (income.get(x.contractorId) ?? 0) + x.sum);
    groups.set(x.group, [...(groups.get(x.group) ?? []), x]);
  }
  const lines = (by: Map<string, ProfitEntry[]>, group: (id: string) => string): ProfitLine[] =>
    [...by]
      .map(([id, list]) => ({
        id,
        name: ledgerGroupName(book, group(id), t),
        sum: sumOf(list, (x) => x.sum),
        rows: list.map((x) => ({ title: x.title, date: x.date, sum: x.sum })),
      }))
      .sort((a, b) => b.sum - a.sum);
  return {
    inc: p.inc,
    exp: p.exp,
    net: p.net,
    income: [...income].map(([contractorId, sum]) => ({ contractorId, sum })),
    groups: lines(groups, (id) => id),
    expenses: lines(p.expenses, (id) => `exp:${id}`),
  };
}

/** Деньги и прибыль фирмы по месяцам: журнал читается один раз на все месяцы. */
export async function monthBooks(
  tx: Tx,
  months: readonly YearMonth[],
  { t, today }: { today: IsoDate; t: ListTexts },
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
  const book = await loadFirmBook(tx, { today, payView: false, t });
  const due = recurringDue(book);
  const total = (till: IsoDate) =>
    accounts.reduce((a, x) => a + firmBalance(openings.get(x.key) ?? 0, rows, x.key, till), 0);
  for (const month of months) {
    const own = rows.filter((x) => monthOf(x.date) === month);
    const sums = firmOpTotals(firmOpRows(own));
    const free = own.filter((x) => x.account === FIRM_NO_ACCOUNT);
    out.set(month, {
      profit: profitOf(book, month, t),
      plannedDue: due.filter((x) => monthOf(x.due) === month).length,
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

/** Только для условий: сверка банковских счетов и документ начисления. */
export interface MonthChecks {
  reconciled: { key: string; name: string; date: IsoDate | null }[];
  pay: { people: number; sheet: ClosingSheetState };
}
export async function monthChecks(
  tx: Tx,
  month: YearMonth,
  { t, today }: { today: IsoDate; t: ListTexts },
): Promise<MonthChecks> {
  return {
    reconciled: await firmReconciledThrough(tx, t),
    pay: await payMonthState(tx, month, today),
  };
}

/** «Вести учёт с»: месяц начала (по умолчанию — месяц, когда «Учёт» открыли первый раз). */
export const accountingSince = async (tx: Tx, today: IsoDate): Promise<YearMonth> =>
  monthOf((await ensureFirmBooks(tx, today)).startsOn);
