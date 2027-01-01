import {
  addMonths,
  monthOf,
  type BookPayMonth,
  type BookPayTax,
  type IsoDate,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import { and, eq, gte, inArray, isNull } from 'drizzle-orm';
import type { Tx } from '../../client';
import { payOuts, paySheetRows, paySheets, payTaxPayments, payWithholdings } from '../../schema';

/*
 * Зарплата для «Календаря», «Долгов» и «Отчётов» (поток 4): суммы месяца по документам начисления, выплатам и
 * удержаниям (прототип `maSheet`, `maLeft`, `maPayTax`; правила v229, часть 8, Т6). Зовётся внутри
 * `withPayAccess`: обезличенные суммы видны и без «Видеть зарплату всех», имена (`rows`) — только с ним.
 */

interface Row {
  personId: string;
  name: string;
  intern: boolean;
  gross: Tyiyn;
  net: Tyiyn;
  soc: Tyiyn;
  firm: Tyiyn;
  tax: Tyiyn;
  top: Tyiyn;
  cost: Tyiyn;
}

export interface PayBook {
  months: BookPayMonth[];
  tax: BookPayTax[];
}

const key = (person: string, month: YearMonth) => `${person}:${month}`;
const total = <T>(rows: readonly T[], f: (x: T) => number) => rows.reduce((a, x) => a + f(x), 0);

export async function loadPayBook(
  tx: Tx,
  o: {
    since: IsoDate;
    today: IsoDate;
    /** Поимённо — только у «Видеть зарплату всех». */
    names: boolean;
    nextWorkingDay: (d: IsoDate) => IsoDate;
  },
): Promise<PayBook> {
  const sheets = await tx
    .select({ id: paySheets.id, month: paySheets.month, status: paySheets.status })
    .from(paySheets)
    .where(and(isNull(paySheets.deletedAt), gte(paySheets.month, o.since)));
  const [rows, outs, held, paidTax] = await Promise.all([
    sheets.length
      ? tx
          .select()
          .from(paySheetRows)
          .where(
            and(
              inArray(
                paySheetRows.sheetId,
                sheets.map((s) => s.id),
              ),
              eq(paySheetRows.variant, 'current'),
            ),
          )
      : Promise.resolve([]),
    tx
      .select({
        personId: payOuts.personId,
        month: payOuts.month,
        amount: payOuts.amount,
        paidOn: payOuts.paidOn,
      })
      .from(payOuts)
      .where(and(isNull(payOuts.deletedAt), gte(payOuts.month, o.since))),
    tx
      .select({
        personId: payWithholdings.personId,
        overpaidMonth: payWithholdings.overpaidMonth,
        month: payWithholdings.month,
        amount: payWithholdings.amount,
      })
      .from(payWithholdings)
      .where(isNull(payWithholdings.deletedAt)),
    tx
      .select({
        kind: payTaxPayments.kind,
        month: payTaxPayments.month,
        amount: payTaxPayments.amount,
      })
      .from(payTaxPayments)
      .where(and(isNull(payTaxPayments.deletedAt), gte(payTaxPayments.month, o.since))),
  ]);

  const got = new Map<string, Tyiyn>();
  const lastOut = new Map<YearMonth, IsoDate>();
  const paidOf = new Map<YearMonth, Tyiyn>();
  const add = (m: Map<string, Tyiyn>, k: string, v: Tyiyn) => m.set(k, (m.get(k) ?? 0) + v);
  for (const x of outs) {
    const month = monthOf(x.month);
    add(got, key(x.personId!, month), x.amount);
    add(paidOf, month, x.amount);
    if (x.paidOn > (lastOut.get(month) ?? '')) lastOut.set(month, x.paidOn);
  }
  const withheld = new Map<string, Tyiyn>();
  const returned = new Map<string, Tyiyn>();
  for (const x of held) {
    add(withheld, key(x.personId!, monthOf(x.month)), x.amount);
    add(returned, key(x.personId!, monthOf(x.overpaidMonth)), x.amount);
  }
  const taxPaid = new Map<string, Tyiyn>();
  for (const x of paidTax) add(taxPaid, `${x.kind}:${monthOf(x.month)}`, x.amount);

  const bySheet = new Map<string, Row[]>();
  for (const r of rows) {
    const list = bySheet.get(r.sheetId) ?? [];
    list.push({
      personId: r.personId!,
      name: r.personName,
      intern: r.kind === 'st',
      gross: r.gross,
      net: r.net,
      soc: r.social,
      firm: r.firmSocial,
      tax: r.tax,
      top: r.taxTopUp,
      cost: r.cost,
    });
    bySheet.set(r.sheetId, list);
  }

  const months: BookPayMonth[] = [];
  const tax: BookPayTax[] = [];
  for (const s of [...sheets].sort((a, b) => (a.month < b.month ? -1 : 1))) {
    const month = monthOf(s.month);
    const own = bySheet.get(s.id) ?? [];
    const approved = s.status === 'ok';
    const g = (r: Row) => got.get(key(r.personId, month)) ?? 0;
    const left = (r: Row) =>
      Math.max(0, r.net - g(r) - (withheld.get(key(r.personId, month)) ?? 0));
    const over = (r: Row) =>
      Math.max(0, g(r) - r.net - (returned.get(key(r.personId, month)) ?? 0));
    months.push({
      month,
      approved,
      people: own.length,
      gross: total(own, (r) => (r.intern ? 0 : r.gross)),
      internGross: total(own, (r) => (r.intern ? r.gross : 0)),
      net: total(own, (r) => r.net),
      soc: total(own, (r) => r.soc),
      firm: total(own, (r) => r.firm),
      tax: total(own, (r) => r.tax),
      top: total(own, (r) => r.top),
      paid: paidOf.get(month) ?? 0,
      left: total(own, left),
      over: total(own, over),
      rows:
        approved && o.names
          ? own.map((r) => ({
              id: r.personId,
              name: r.name,
              left: left(r),
              over: over(r),
              cost: r.cost,
            }))
          : null,
    });
    if (!approved) continue;
    const due = (m: YearMonth) => o.nextWorkingDay(`${addMonths(m, 1)}-20`);
    const put = (kind: 'soc' | 'tax', sum: Tyiyn, at: IsoDate) => {
      const paid = taxPaid.get(`${kind}:${month}`) ?? 0;
      if (sum > 0 || paid > 0) tax.push({ kind, month, sum, left: sum - paid, due: at });
    };
    put(
      'soc',
      total(own, (r) => r.soc + r.firm),
      due(month),
    );
    // Налог возникает в день выплаты: доля выплаченного, срок — по последней выплате (прототип `maPayTax`).
    put(
      'tax',
      Math.round(total(own, (r) => (r.tax + r.top) * (r.net > 0 ? Math.min(1, g(r) / r.net) : 0))),
      due(lastOut.has(month) ? monthOf(lastOut.get(month)!) : month),
    );
  }
  return { months, tax };
}
