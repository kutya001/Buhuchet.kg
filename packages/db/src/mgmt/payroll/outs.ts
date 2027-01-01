import {
  formatSomWithUnit,
  MONEY_AMOUNT_MAX,
  monthLabel,
  PAY_ADVANCE_PERCENT,
  payAdvanceSum,
  payTaxDue,
  payTermAt,
  payWithholdMax,
  payWithholdProblem,
  RecordChangedError,
  type IsoDate,
  type PayOutKind,
  type PayTaxDue,
  type PayTaxKind,
  type PayWithholdingReason,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { dateOfMonth } from '../../contractors/service-periods';
import type { Tx } from '../../client';
import { createdByMe, replayed, requestBody } from '../../request-key';
import { payListRows, payLists, payOuts, payTaxPayments, payWithholdings } from '../../schema';
import { monthLock } from '../closing/month-lock';
import { monthOfDate, type PayBook, type PayListInfo } from './book';
import {
  assertPayDate,
  me,
  notFound,
  openPayroll,
  payoutAccountOf,
  payAccounts,
  payHistory,
  personKey,
  personOf,
  type PayAccountNames,
  type PayCtx,
} from './common';
import { PayrollError } from './errors';
import { sheetRefusal } from './sheets';

/*
 * Ведомость на выплату, выплаты по одному человеку, налог и взносы, «Удержать лишнее» (П9, К5, часть 8 Т6;
 * прототип mgmt-outs.js, mgmt-pay.js). Деньги платформа не переводит: здесь отметки о сделанных переводах.
 */

const gone = (reason: string) => ({
  deletedAt: sql`now()`,
  deletedBy: me,
  deleteReason: reason.slice(0, 500),
  updatedAt: sql`now()`,
  updatedBy: me,
});
/** Ключ счёта из строки: у своего счёта — его id, у кассы и владельца — вид. */
const accountKeyOf = (x: { accountKind: string; accountId: string | null }): string =>
  x.accountId ?? x.accountKind;
const required = (reason: string) => {
  const s = reason.trim();
  if (!s) throw new PayrollError('pay_reason_required', 400, 'reason');
  return s;
};

/** Сколько можно выплатить человеку по ведомости: аванс — без предела, зарплата — остаток документа. */
export function payListMax(book: PayBook, kind: PayOutKind, month: YearMonth, id: string): Tyiyn {
  if (kind === 'adv') return MONEY_AMOUNT_MAX;
  const s = book.sheet(month);
  const r = s?.status === 'ok' ? s.rows.find((x) => x.personId === id) : undefined;
  return r ? book.balances.left(r, month) : 0;
}

/** Кому и сколько предложить (прототип `maPlFill`). */
export function payListFill(
  book: PayBook,
  kind: PayOutKind,
  month: YearMonth,
  percent: number,
): { personId: string; amount: Tyiyn; off: boolean }[] {
  if (kind === 'adv')
    return book
      .inMonth(month)
      .filter((p) => !book.balances.paid(p.id, month, 'adv'))
      .map((p) => ({
        personId: p.id,
        amount: payAdvanceSum(payTermAt(p.terms, month), percent),
        off: false,
      }))
      .filter((x) => x.amount > 0);
  const s = book.sheet(month);
  return s?.status === 'ok'
    ? s.rows
        .map((r) => ({ personId: r.personId, amount: book.balances.left(r, month), off: false }))
        .filter((x) => x.amount > 0)
    : [];
}

/** Месяцы ведомости от новых к старым: зарплата — где осталось выплатить, аванс — где документ не утверждён. */
export async function payListMonths(tx: Tx, book: PayBook, kind: PayOutKind): Promise<YearMonth[]> {
  const out: YearMonth[] = [];
  for (const m of book.months) {
    const ok = book.sheet(m)?.status === 'ok';
    if (
      kind === 'pay'
        ? ok && book.balances.sheetLeft(m) > 0
        : !ok && !(await sheetRefusal(tx, book, m))
    )
      out.push(m);
  }
  return out;
}

export const listOut = (book: PayBook, listId: string, personId: string) =>
  book.outs.find((o) => o.listId === listId && o.personId === personId);
export const listHasOuts = (book: PayBook, l: PayListInfo): boolean =>
  book.outs.some((o) => o.listId === l.id);

const listBy = (book: PayBook, id: string, version?: number): PayListInfo => {
  const l = book.lists.find((x) => x.id === id);
  if (!l) throw notFound('pay_list', id);
  if (version !== undefined && l.version !== version)
    throw new RecordChangedError('pay_list', id, l.version);
  return l;
};

async function saveListRows(
  tx: Tx,
  book: PayBook,
  listId: string,
  rows: readonly { personId: string; amount: Tyiyn; off: boolean }[],
) {
  await tx.delete(payListRows).where(eq(payListRows.listId, listId));
  if (rows.length)
    await tx.insert(payListRows).values(
      rows.map((r, i) => ({
        listId,
        ...personKey(personOf(book, r.personId)),
        amount: r.amount,
        off: r.off,
        sortOrder: i,
      })),
    );
}

/**
 * «Ведомость» без вопросов (прототип `maPlNew`): есть что выплатить по утверждённым документам — зарплата за
 * самый ранний месяц, иначе аванс; начатый черновик такой же ведомости открывается снова.
 */
export async function createPayList(
  tx: Tx,
  ctx: PayCtx,
  names: PayAccountNames,
  want: { kind?: PayOutKind; month?: YearMonth } = {},
): Promise<{ id: string; created: boolean }> {
  const book = await openPayroll(tx, ctx);
  const payMonths = await payListMonths(tx, book, 'pay');
  const kind = want.kind ?? (payMonths.length ? 'pay' : 'adv');
  const months = kind === 'pay' ? payMonths : await payListMonths(tx, book, 'adv');
  const month =
    want.month ??
    (kind === 'pay'
      ? months.at(-1)
      : (months.find((m) => payListFill(book, 'adv', m, PAY_ADVANCE_PERCENT).length) ?? months[0]));
  if (!month || !months.includes(month))
    throw new PayrollError(kind === 'pay' ? 'pay_list_nothing' : 'pay_list_no_advance', 409);
  const draft = book.lists.find(
    (l) => l.kind === kind && l.month === month && !listHasOuts(book, l),
  );
  if (draft) {
    if (kind === 'pay') {
      const rows = [
        ...draft.rows,
        ...payListFill(book, kind, month, 0).filter(
          (x) => !draft.rows.some((y) => y.personId === x.personId),
        ),
      ]
        .map((x) => ({
          ...x,
          amount: Math.min(x.amount, payListMax(book, kind, month, x.personId)),
        }))
        .filter((x) => x.amount > 0);
      if (!sameRows(rows, draft.rows)) {
        await saveListRows(tx, book, draft.id, rows);
        await touchList(tx, draft.id);
        await payHistory(tx, 'pay_list', draft.id, 'update', [
          { field: 'listSum', from: rowsSum(draft.rows), to: rowsSum(rows) },
        ]);
      }
    }
    return { id: draft.id, created: false };
  }
  const last = book.lists.at(-1);
  const accounts = await payAccounts(tx, names);
  const account =
    accounts.find((a) => last && a.kind === last.account.kind && a.id === last.account.id) ??
    accounts[0]!;
  const percent = kind === 'adv' ? PAY_ADVANCE_PERCENT : null;
  const [row] = await tx
    .insert(payLists)
    .values({
      month: dateOfMonth(month),
      kind,
      accountKind: account.kind,
      accountId: account.id,
      accountLabel: account.label,
      paidOn: ctx.today,
      percent,
      createdBy: me,
      updatedBy: me,
    })
    .returning({ id: payLists.id });
  await saveListRows(tx, book, row!.id, payListFill(book, kind, month, percent ?? 0));
  await payHistory(tx, 'pay_list', row!.id, 'create', [
    { field: 'outKind', to: kind },
    { field: 'month', to: month },
  ]);
  return { id: row!.id, created: true };
}

const touchList = (tx: Tx, id: string, set: Partial<typeof payLists.$inferInsert> = {}) =>
  tx
    .update(payLists)
    .set({ ...set, updatedAt: sql`now()`, updatedBy: me, version: sql`${payLists.version} + 1` })
    .where(eq(payLists.id, id));

/** Сумма ведомости: без снятых строк. */
const rowsSum = (rows: readonly PayListRowInput[]): Tyiyn =>
  rows.reduce((a, r) => a + (r.off ? 0 : r.amount), 0);
const sameRows = (a: readonly PayListRowInput[], b: readonly PayListRowInput[]): boolean =>
  a.length === b.length &&
  a.every((r, i) => {
    const x = b[i]!;
    return r.personId === x.personId && r.amount === x.amount && r.off === x.off;
  });

export interface PayListRowInput {
  personId: string;
  amount: Tyiyn;
  off: boolean;
}
export interface PayListEdit {
  kind?: PayOutKind;
  month?: YearMonth;
  account?: string;
  paidOn?: IsoDate;
  percent?: number;
  /** Строки целиком; выплаченные остаются, даже если их не прислали. */
  rows?: readonly PayListRowInput[];
}

const checkRows = (rows: readonly PayListRowInput[]) => {
  if (new Set(rows.map((r) => r.personId)).size !== rows.length)
    throw new PayrollError('pay_list_changed', 409);
  for (const r of rows)
    if (r.amount < 0 || r.amount > MONEY_AMOUNT_MAX)
      throw new PayrollError('pay_amount_required', 400, r.personId);
};

/** Правка ведомости внутри окна: что, за какой месяц, счёт, дата, процент аванса, строки. */
export async function editPayList(
  tx: Tx,
  ctx: PayCtx,
  names: PayAccountNames,
  id: string,
  version: number,
  edit: PayListEdit,
): Promise<void> {
  const book = await openPayroll(tx, ctx);
  const l = listBy(book, id, version);
  const any = listHasOuts(book, l);
  const set: Partial<typeof payLists.$inferInsert> = {};
  let { kind, month } = l;
  let percent = l.percent ?? PAY_ADVANCE_PERCENT;
  let rows: PayListRowInput[] = l.rows;
  if ((edit.kind && edit.kind !== kind) || (edit.month && edit.month !== month)) {
    if (any) throw new PayrollError('pay_list_paid', 409);
    const changed = edit.kind && edit.kind !== kind;
    kind = edit.kind ?? kind;
    const months = await payListMonths(tx, book, kind);
    month = edit.month ?? (kind === 'pay' ? months.at(-1) : months[0]) ?? '';
    if (!months.includes(month) && month !== l.month)
      throw new PayrollError(kind === 'pay' ? 'pay_list_nothing' : 'pay_list_no_advance', 409);
    if (changed) percent = PAY_ADVANCE_PERCENT;
    rows = payListFill(book, kind, month, percent);
    Object.assign(set, {
      kind,
      month: dateOfMonth(month),
      percent: kind === 'adv' ? percent : null,
    });
  }
  if (edit.percent !== undefined && kind === 'adv') {
    if (!Number.isInteger(edit.percent) || edit.percent < 1 || edit.percent > 100)
      throw new PayrollError('pay_list_percent', 400, 'percent');
    percent = edit.percent;
    set.percent = percent;
    rows = rows.map((r) => ({
      ...r,
      amount: listOut(book, id, r.personId)
        ? r.amount
        : payAdvanceSum(payTermAt(personOf(book, r.personId).terms, month), percent) || r.amount,
    }));
  }
  if (edit.account) Object.assign(set, await payoutAccountOf(tx, edit.account, names));
  if (edit.paidOn) {
    if (edit.paidOn > ctx.today) throw new PayrollError('pay_date_future', 400, 'paidOn');
    set.paidOn = edit.paidOn;
  }
  if (edit.rows) {
    checkRows(edit.rows);
    const paid = rows.filter((r) => listOut(book, id, r.personId));
    rows = [...paid, ...edit.rows.filter((r) => !paid.some((x) => x.personId === r.personId))];
  }
  const moved = !sameRows(rows, l.rows);
  if (moved) await saveListRows(tx, book, id, rows);
  await touchList(tx, id, set);
  const now = {
    outKind: kind,
    month,
    account: set.accountLabel ?? l.account.label,
    paidOn: set.paidOn ?? l.paidOn,
    listSum: rowsSum(rows),
  };
  const was = {
    outKind: l.kind,
    month: l.month,
    account: l.account.label,
    paidOn: l.paidOn,
    listSum: rowsSum(l.rows),
  };
  const changes = (Object.keys(now) as (keyof typeof now)[])
    .filter((k) => now[k] !== was[k])
    .map((k) => ({ field: k, from: was[k], to: now[k] }));
  if (moved || changes.length) await payHistory(tx, 'pay_list', id, 'update', changes);
}

/** «Удалить» черновик ведомости. */
export async function deletePayList(
  tx: Tx,
  ctx: PayCtx,
  id: string,
  version: number,
): Promise<void> {
  const book = await openPayroll(tx, ctx);
  const l = listBy(book, id, version);
  if (listHasOuts(book, l)) throw new PayrollError('pay_list_paid', 409);
  await tx
    .update(payLists)
    .set({ ...gone('черновик удалён'), version: l.version + 1 })
    .where(eq(payLists.id, id));
  await payHistory(tx, 'pay_list', id, 'delete', [{ field: 'month', from: l.month }]);
}

export interface PayListPayInput {
  version: number;
  account: string;
  paidOn: IsoDate;
  /** Отмеченные невыплаченные строки: ровно то, что показано в окне. */
  rows: readonly { personId: string; amount: Tyiyn }[];
  requestKey: string;
}

/** «Выплатить»: каждому отмеченному — своя операция; повтор запроса второй раз не платит. */
export async function payPayList(
  tx: Tx,
  ctx: PayCtx,
  names: PayAccountNames,
  id: string,
  input: PayListPayInput,
): Promise<{ count: number; total: Tyiyn }> {
  const book = await openPayroll(tx, ctx);
  const total = input.rows.reduce((a, r) => a + r.amount, 0);
  const [found] = await tx
    .select({
      id: payOuts.id,
      mine: createdByMe(payOuts.createdBy),
      listId: payOuts.listId,
      paidOn: payOuts.paidOn,
      accountKind: payOuts.accountKind,
      accountId: payOuts.accountId,
      createdAt: payOuts.createdAt,
    })
    .from(payOuts)
    .where(eq(payOuts.requestKey, input.requestKey));
  if (found) {
    // Ключ стоит на первой строке; остальные записаны той же транзакцией — у них то же время создания.
    const batch = await tx
      .select({ personId: payOuts.personId, amount: payOuts.amount })
      .from(payOuts)
      .where(
        and(
          found.listId ? eq(payOuts.listId, found.listId) : isNull(payOuts.listId),
          sql`${payOuts.createdAt} = (select x.created_at from ${payOuts} x where x.id = ${found.id})`,
        ),
      );
    const people = (rows: readonly { personId: string | null; amount: Tyiyn }[]) =>
      rows.map((r) => `${r.personId}:${r.amount}`).sort();
    replayed(
      {
        ...found,
        body: requestBody([found.listId, found.paidOn, accountKeyOf(found), people(batch)]),
      },
      requestBody([id, input.paidOn, input.account, people(input.rows)]),
    );
    return { count: input.rows.length, total };
  }
  const l = listBy(book, id, input.version);
  if (!input.rows.length) throw new PayrollError('pay_list_empty', 400);
  checkRows(input.rows.map((r) => ({ ...r, off: false })));
  if (input.paidOn > ctx.today) throw new PayrollError('pay_date_future', 400, 'paidOn');
  await assertPayDate(tx, book, input.paidOn, 'paidOn');
  if (l.kind === 'adv' && book.sheet(l.month)?.status === 'ok')
    throw new PayrollError('pay_list_approved', 409, undefined, { month: monthLabel(l.month) });
  const account = await payoutAccountOf(tx, input.account, names);
  for (const r of input.rows) {
    if (listOut(book, id, r.personId)) throw new PayrollError('pay_list_changed', 409);
    if (r.amount <= 0) throw new PayrollError('pay_amount_required', 400, r.personId);
    const max = payListMax(book, l.kind, l.month, r.personId);
    if (r.amount > max)
      throw new PayrollError('pay_list_over', 400, r.personId, { amount: formatSomWithUnit(max) });
    if (l.kind === 'adv' && !payTermAt(personOf(book, r.personId).terms, l.month))
      throw new PayrollError('pay_term_missing', 409, r.personId);
  }
  const rows: PayListRowInput[] = l.rows.map((x) => {
    const r = input.rows.find((y) => y.personId === x.personId);
    return r
      ? { ...x, amount: r.amount, off: false }
      : listOut(book, id, x.personId)
        ? x
        : { ...x, off: true };
  });
  for (const r of input.rows)
    if (!rows.some((x) => x.personId === r.personId)) rows.push({ ...r, off: false });
  await saveListRows(tx, book, id, rows);
  await tx.insert(payOuts).values(
    input.rows.map((r, i) => ({
      listId: id,
      month: dateOfMonth(l.month),
      kind: l.kind,
      ...personKey(personOf(book, r.personId)),
      amount: r.amount,
      paidOn: input.paidOn,
      ...account,
      requestKey: i === 0 ? input.requestKey : null,
      createdBy: me,
      updatedBy: me,
    })),
  );
  await touchList(tx, id, { ...account, paidOn: input.paidOn });
  await payHistory(tx, 'pay_list', id, 'update', [
    { field: 'paid', to: total },
    { field: 'people', to: input.rows.length },
    { field: 'paidOn', to: input.paidOn },
    { field: 'account', to: account.accountLabel },
    ...input.rows.map((r) => ({
      field: 'personPaid',
      from: personOf(book, r.personId).name,
      to: r.amount,
    })),
  ]);
  return { count: input.rows.length, total };
}

/** «Отменить выплату» одного человека с причиной. */
export async function cancelPayOut(tx: Tx, ctx: PayCtx, id: string, reason: string): Promise<void> {
  const book = await openPayroll(tx, ctx);
  const o = book.outs.find((x) => x.id === id);
  if (!o) throw notFound('pay_list', id);
  const why = required(reason);
  await assertPayDate(tx, book, o.date);
  await tx
    .update(payOuts)
    .set({ ...gone(why), version: o.version + 1 })
    .where(eq(payOuts.id, id));
  if (o.listId) await touchList(tx, o.listId);
  await payHistory(
    tx,
    'pay_list',
    o.listId ?? id,
    'update',
    [
      { field: 'payCancelled', from: personOf(book, o.personId).name, to: o.sum },
      { field: 'paidOn', to: o.date },
    ],
    why,
  );
}

/* ── Налог и взносы ── */

export const payTaxes = (book: PayBook): PayTaxDue[] =>
  payTaxDue(book.facts, book.outs, book.withheld, book.taxPayments, book.calendar);

export interface PayTaxInput {
  month: YearMonth;
  kind: PayTaxKind;
  amount: Tyiyn;
  paidOn: IsoDate;
  account: string;
  note: string;
  requestKey: string;
}

/** «Уплатить» взносы или подоходный налог с зарплаты месяца. */
export async function payPayrollTax(
  tx: Tx,
  ctx: PayCtx,
  names: PayAccountNames,
  input: PayTaxInput,
): Promise<{ id: string }> {
  const book = await openPayroll(tx, ctx);
  const note = input.note.trim().slice(0, 500);
  const [found] = await tx
    .select({
      id: payTaxPayments.id,
      mine: createdByMe(payTaxPayments.createdBy),
      month: payTaxPayments.month,
      kind: payTaxPayments.kind,
      amount: payTaxPayments.amount,
      paidOn: payTaxPayments.paidOn,
      accountKind: payTaxPayments.accountKind,
      accountId: payTaxPayments.accountId,
      note: payTaxPayments.note,
    })
    .from(payTaxPayments)
    .where(eq(payTaxPayments.requestKey, input.requestKey));
  if (found)
    return replayed(
      {
        ...found,
        body: requestBody([
          monthOfDate(found.month),
          found.kind,
          found.amount,
          found.paidOn,
          accountKeyOf(found),
          found.note,
        ]),
      },
      requestBody([input.month, input.kind, input.amount, input.paidOn, input.account, note]),
    )!;
  const due = payTaxes(book).find((x) => x.month === input.month && x.kind === input.kind);
  if (!due || due.left <= 0) throw new PayrollError('pay_tax_nothing', 409);
  if (input.amount <= 0) throw new PayrollError('pay_amount_required', 400, 'amount');
  if (input.amount > due.left)
    throw new PayrollError('pay_tax_over', 400, 'amount', { amount: formatSomWithUnit(due.left) });
  if (input.paidOn > ctx.today) throw new PayrollError('pay_date_future', 400, 'paidOn');
  await assertPayDate(tx, book, input.paidOn, 'paidOn');
  const account = await payoutAccountOf(tx, input.account, names);
  const [row] = await tx
    .insert(payTaxPayments)
    .values({
      month: dateOfMonth(input.month),
      kind: input.kind,
      amount: input.amount,
      paidOn: input.paidOn,
      ...account,
      note,
      requestKey: input.requestKey,
      createdBy: me,
      updatedBy: me,
    })
    .returning({ id: payTaxPayments.id });
  await payHistory(tx, 'pay_sheet', book.sheet(input.month)!.id, 'update', [
    { field: input.kind === 'soc' ? 'socPaid' : 'taxPaid', to: input.amount },
    { field: 'paidOn', to: input.paidOn },
    { field: 'account', to: account.accountLabel },
  ]);
  return { id: row!.id };
}

export async function cancelPayrollTax(
  tx: Tx,
  ctx: PayCtx,
  id: string,
  reason: string,
): Promise<void> {
  const book = await openPayroll(tx, ctx);
  const x = book.taxPayments.find((y) => y.id === id);
  if (!x) throw notFound('pay_sheet', id);
  const why = required(reason);
  await assertPayDate(tx, book, x.date);
  await tx
    .update(payTaxPayments)
    .set({ ...gone(why), version: sql`${payTaxPayments.version} + 1` })
    .where(and(eq(payTaxPayments.id, id), isNull(payTaxPayments.deletedAt)));
  await payHistory(
    tx,
    'pay_sheet',
    book.sheet(x.month)?.id ?? id,
    'update',
    [{ field: x.kind === 'soc' ? 'socPaid' : 'taxPaid', from: x.sum, to: null }],
    why,
  );
}

/* ── «Удержать лишнее» (часть 8, Т6) ── */

/** Из зарплаты каких месяцев и сколько ещё можно удержать у человека за лишнее месяца `from`. */
export async function withholdMonths(
  tx: Tx,
  book: PayBook,
  personId: string,
  from: YearMonth,
): Promise<{ month: YearMonth; max: Tyiyn }[]> {
  const lock = await monthLock(tx);
  const excess = book.balances.excess(personId, from);
  return book.sheets
    .filter((s) => s.status === 'ok' && !s.fix && s.month > from && !lock.shut('pay', s.month))
    .flatMap((s) => {
      const r = s.rows.find((x) => x.personId === personId);
      const max = r
        ? payWithholdMax({
            net: r.net,
            withheld: book.balances.withheld(personId, s.month),
            left: book.balances.left(r, s.month),
            excess,
          })
        : 0;
      return max > 0 ? [{ month: s.month, max }] : [];
    });
}

export interface PayWithholdInput {
  personId: string;
  overpaidMonth: YearMonth;
  month: YearMonth;
  reason: PayWithholdingReason;
  amount: Tyiyn;
  paidOn: IsoDate | null;
  agreed: boolean;
  requestKey: string;
}

export async function withholdOverpaid(
  tx: Tx,
  ctx: PayCtx,
  input: PayWithholdInput,
): Promise<{ id: string }> {
  const book = await openPayroll(tx, ctx);
  const p = personOf(book, input.personId);
  const [found] = await tx
    .select({
      id: payWithholdings.id,
      mine: createdByMe(payWithholdings.createdBy),
      personId: payWithholdings.personId,
      from: payWithholdings.overpaidMonth,
      month: payWithholdings.month,
      amount: payWithholdings.amount,
      reason: payWithholdings.reason,
      paidOn: payWithholdings.paidOn,
      agreed: payWithholdings.undisputed,
    })
    .from(payWithholdings)
    .where(eq(payWithholdings.requestKey, input.requestKey));
  if (found)
    return replayed(
      {
        ...found,
        body: requestBody([
          found.personId,
          monthOfDate(found.from),
          monthOfDate(found.month),
          found.amount,
          found.reason,
          found.paidOn,
          found.agreed,
        ]),
      },
      requestBody([
        p.id,
        input.overpaidMonth,
        input.month,
        input.amount,
        input.reason,
        input.reason === 'error' ? input.paidOn : null,
        input.reason === 'error' && input.agreed,
      ]),
    )!;
  if (!book.balances.excess(p.id, input.overpaidMonth))
    throw new PayrollError('pay_withhold_none', 409);
  await assertPayDate(tx, book, dateOfMonth(input.month), 'month');
  const max =
    (await withholdMonths(tx, book, p.id, input.overpaidMonth)).find((x) => x.month === input.month)
      ?.max ?? 0;
  const error = input.reason === 'error';
  const problem = payWithholdProblem({
    reason: input.reason,
    paidOn: input.paidOn,
    agreed: input.agreed,
    sum: input.amount,
    max,
    today: ctx.today,
  });
  if (problem)
    throw new PayrollError(
      problem,
      400,
      problem === 'pay_withhold_disputed'
        ? 'agreed'
        : problem.includes('date') || problem === 'pay_withhold_late'
          ? 'paidOn'
          : 'amount',
      { amount: formatSomWithUnit(max) },
    );
  const [row] = await tx
    .insert(payWithholdings)
    .values({
      ...personKey(p),
      overpaidMonth: dateOfMonth(input.overpaidMonth),
      month: dateOfMonth(input.month),
      reason: input.reason,
      paidOn: error ? input.paidOn : null,
      undisputed: error && input.agreed,
      amount: input.amount,
      requestKey: input.requestKey,
      createdBy: me,
      updatedBy: me,
    })
    .returning({ id: payWithholdings.id });
  await payHistory(tx, 'pay_terms', p.id, 'create', [
    { field: 'withheld', to: input.amount },
    { field: 'withheldReason', to: input.reason },
    { field: 'overpaidMonth', to: input.overpaidMonth },
    { field: 'month', to: input.month },
  ]);
  return { id: row!.id };
}

/** Ошибочное удержание отменяется, пока месяц открыт: сумма снова «Выдано лишнего» (прототип `maHoldDel`). */
export async function cancelWithhold(tx: Tx, ctx: PayCtx, id: string): Promise<void> {
  const book = await openPayroll(tx, ctx);
  const h = book.withheld.find((x) => x.id === id);
  if (!h) throw notFound('pay_terms', id);
  await assertPayDate(tx, book, dateOfMonth(h.month));
  await tx
    .update(payWithholdings)
    .set({ ...gone('удержание отменено'), version: sql`${payWithholdings.version} + 1` })
    .where(eq(payWithholdings.id, id));
  await payHistory(tx, 'pay_terms', h.personId, 'delete', [
    { field: 'withheld', from: h.sum },
    { field: 'overpaidMonth', from: h.fromMonth },
    { field: 'month', from: h.month },
  ]);
}
