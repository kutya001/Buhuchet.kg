import {
  firmProfit,
  ledgerGroupName,
  monthOf,
  recurringDue,
  sumOf,
  type IsoDate,
  type Translate,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import type { Tx } from '../../client';
import { loadFirmBook } from './book';

/* Итоги календаря и «Прибыли» для «Закрытия месяца» (поток 3): только месяц, зарплата — без имён. */

export async function firmMonthProfit(tx: Tx, month: YearMonth, today: IsoDate, t: Translate) {
  const book = await loadFirmBook(tx, { today, payView: false, t });
  const p = firmProfit(book, month, t);
  const income = new Map<string | null, Tyiyn>();
  for (const x of p.income) income.set(x.contractorId, (income.get(x.contractorId) ?? 0) + x.sum);
  return {
    inc: p.inc,
    exp: p.exp,
    net: p.net,
    income: [...income].map(([contractorId, sum]) => ({ contractorId, sum })),
    expenses: [...p.expenses].map(([id, rows]) => ({
      id,
      name: ledgerGroupName(book, `exp:${id}`, t),
      sum: sumOf(rows, (x) => x.sum),
    })),
  };
}

/** Плановые платежи месяца, которые не оплатили и не пропустили (прототип `maRecDue`). */
export async function firmPlannedUnmarked(
  tx: Tx,
  month: YearMonth,
  today: IsoDate,
  t: Translate,
): Promise<number> {
  const book = await loadFirmBook(tx, { today, payView: false, t });
  return recurringDue(book).filter((x) => monthOf(x.due) === month).length;
}
