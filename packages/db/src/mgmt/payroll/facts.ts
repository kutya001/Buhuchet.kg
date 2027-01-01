import {
  payTaxDue as taxDue,
  payTotalsOf,
  type IsoDate,
  type PayTaxDue,
  type PaySums,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import type { Tx } from '../../client';
import { withPayAccess } from './access';
import { loadPayBook, payMonthRows, type PayBook } from './book';

/*
 * Зарплата для других вкладок «Учёта»: отчёт о прибыли, долги, календарь, закрытие месяца. Читается под
 * `withPayAccess`: итоги видны с «Видеть деньги и отчёты фирмы», а имена отдаёт только вызов с `names`.
 */

/** ok — утверждён, draft — черновик, calc — документа ещё нет, посчитано по сегодняшним данным. */
export type PayMonthSource = 'ok' | 'draft' | 'calc';

export interface PayMonthFacts extends PaySums {
  month: YearMonth;
  state: PayMonthSource;
  people: number;
  /** Из начисленного — стажёрские. */
  internGross: Tyiyn;
  /** Выдано за месяц, осталось выплатить и выдано лишнего. */
  paid: Tyiyn;
  left: Tyiyn;
  over: Tyiyn;
  /** По людям — только с «Видеть зарплату всех»; без права — null. */
  rows: { personId: string; name: string; left: Tyiyn; over: Tyiyn; cost: Tyiyn }[] | null;
}

async function monthFacts(
  tx: Tx,
  book: PayBook,
  month: YearMonth,
  names: boolean,
): Promise<PayMonthFacts> {
  const sheet = book.sheet(month);
  const rows = sheet ? sheet.rows : await payMonthRows(tx, book, month);
  const ok = sheet?.status === 'ok';
  const list = rows.map((r) => ({
    personId: r.personId,
    name: r.name,
    cost: r.cost,
    left: ok ? book.balances.left(r, month) : 0,
    over: book.balances.excess(r.personId, month),
  }));
  // Лишнее бывает и у того, кого исправление убрало из документа.
  for (const id of new Set(book.outs.filter((o) => o.month === month).map((o) => o.personId)))
    if (!list.some((r) => r.personId === id)) {
      const over = book.balances.excess(id, month);
      if (over > 0)
        list.push({ personId: id, name: book.person(id)?.name ?? '', cost: 0, left: 0, over });
    }
  return {
    month,
    state: ok ? 'ok' : sheet ? 'draft' : 'calc',
    people: rows.length,
    ...payTotalsOf(rows),
    internGross: rows.reduce((a, r) => a + (r.kind === 'st' ? r.gross : 0), 0),
    paid: book.outs.reduce((a, o) => a + (o.month === month ? o.sum : 0), 0),
    left: list.reduce((a, r) => a + r.left, 0),
    over: list.reduce((a, r) => a + r.over, 0),
    rows: names ? list : null,
  };
}

/** Зарплата по месяцам с `from` по `to`, от старых к новым; месяцы до «Вести учёт с» не входят. */
export function payMonths(
  tx: Tx,
  o: { from: YearMonth; to: YearMonth; today: IsoDate; names: boolean },
): Promise<PayMonthFacts[]> {
  return withPayAccess(tx, async () => {
    const book = await loadPayBook(tx, o.today);
    const out: PayMonthFacts[] = [];
    for (const m of [...book.months].reverse())
      if (m >= o.from && m <= o.to) out.push(await monthFacts(tx, book, m, o.names));
    return out;
  });
}

/** Взносы и подоходный налог к уплате: сумма, осталось, срок. Имён нет. */
export function payTaxDue(tx: Tx, today: IsoDate): Promise<PayTaxDue[]> {
  return withPayAccess(tx, async () => {
    const book = await loadPayBook(tx, today);
    return taxDue(book.facts, book.outs, book.withheld, book.taxPayments, book.calendar);
  });
}

/** Документ месяца для «Закрытия месяца»: есть ли кому начислять и утверждён ли он. */
export function payMonthState(
  tx: Tx,
  month: YearMonth,
  today: IsoDate,
): Promise<{ people: number; sheet: 'none' | 'draft' | 'fix' | 'ok' }> {
  return withPayAccess(tx, async () => {
    const book = await loadPayBook(tx, today);
    const s = book.sheet(month);
    return {
      people: month < book.start.slice(0, 7) ? 0 : book.inMonth(month).length,
      sheet: !s ? 'none' : s.fix ? 'fix' : s.status,
    };
  });
}
