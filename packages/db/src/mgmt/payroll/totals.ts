import { bishkekDate, type PayPersonRow, type PayTotals, type YearMonth } from '@buhuchet/domain';
import type { Tx } from '../../client';
import { withPayAccess } from './access';
import { loadPayBook } from './book';
import { payMonths, payTaxDue } from './facts';

/** Итоги зарплаты месяца без имён: их показывает и одно «Видеть деньги и отчёты фирмы». */
export async function payTotals(
  tx: Tx,
  month: YearMonth,
  today = bishkekDate(new Date()),
): Promise<PayTotals> {
  const [m] = await payMonths(tx, { from: month, to: month, today, names: false });
  const due = (await payTaxDue(tx, today)).filter((x) => x.month === month);
  const of = (kind: 'soc' | 'tax') => {
    const x = due.find((y) => y.kind === kind);
    return { due: x?.sum ?? 0, paid: x ? x.sum - x.left : 0 };
  };
  return {
    month,
    gross: m ? m.gross - m.internGross : 0,
    intern: m?.internGross ?? 0,
    cost: m?.cost ?? 0,
    due: m?.left ?? 0,
    soc: of('soc'),
    tax: of('tax'),
  };
}

/** Люди документа месяца с суммами — только с «Видеть зарплату всех» (проверяет метод API и политика базы). */
export function payRows(
  tx: Tx,
  month: YearMonth,
  today = bishkekDate(new Date()),
): Promise<PayPersonRow[]> {
  return withPayAccess(tx, async () => {
    const book = await loadPayBook(tx, today);
    return (book.sheet(month)?.rows ?? []).map((r) => ({
      person: {
        kind: book.person(r.personId)?.login === false ? 'worker' : 'employee',
        id: r.personId,
        name: r.name,
      },
      gross: r.gross,
      net: r.net,
      cost: r.cost,
      paid: book.balances.paid(r.personId, month),
      due: book.balances.left(r, month),
    }));
  });
}
