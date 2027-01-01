import {
  formatDateRu,
  payFixChanges,
  payVersion,
  PAY_METHODS,
  PAY_WITHHOLD_SHARE,
  RecordChangedError,
  type IsoDate,
  type PayFixChange,
  type PayMethod,
  type PayRow,
  type PaySheetConfig,
  type YearMonth,
} from '@buhuchet/domain';
import { and, eq, sql } from 'drizzle-orm';
import { dateOfMonth } from '../../contractors/service-periods';
import type { Tx } from '../../client';
import { paySheetReports, paySheets, payWithholdings } from '../../schema';
import { monthLock } from '../closing/month-lock';
import { loadPayBook, monthOfDate, payMonthRows, type PayBook, type PaySheetInfo } from './book';
import {
  assertPayDate,
  me,
  notFound,
  openPayroll,
  payHistory,
  recalcSheet,
  saveSheetRows,
  sheetOpen,
  sheetRates,
  type PayCtx,
} from './common';
import { PayrollError } from './errors';

/* Документ начисления (П8, К3, К4; прототип mgmt-doc.js): создать, пересчитать, утвердить, исправить, удалить. */

export const sheetRowsNow = (s: PaySheetInfo): readonly PayRow[] => (s.fix ? s.fixRows : s.rows);

/** Отпечаток показанных чисел: утверждают именно то, что видели. */
export const sheetPrint = (book: PayBook, month: YearMonth, rows: readonly PayRow[]): string =>
  payVersion(
    rows,
    (id) => book.balances.paid(id, month, 'adv') + book.balances.withheld(id, month),
  );

/** Почему документ за месяц создать нельзя (прототип `maSheetWhy`); null — можно. */
export async function sheetRefusal(
  tx: Tx,
  book: PayBook,
  month: YearMonth,
): Promise<'pay_before_start' | 'pay_month_future' | 'mgmt_month_closed' | 'pay_nobody' | null> {
  if (month < monthOfDate(book.start)) return 'pay_before_start';
  if (month > monthOfDate(book.today)) return 'pay_month_future';
  if ((await monthLock(tx)).shut('pay', month)) return 'mgmt_month_closed';
  return book.inMonth(month).length ? null : 'pay_nobody';
}

/** Месяцы без документа, за которые его можно создать, от старых к новым (прототип `maFreeM`). */
export async function freeSheetMonths(tx: Tx, book: PayBook): Promise<YearMonth[]> {
  const out: YearMonth[] = [];
  for (const m of [...book.months].reverse())
    if (!book.sheet(m) && !(await sheetRefusal(tx, book, m))) out.push(m);
  return out;
}

async function assertSheetMonth(tx: Tx, book: PayBook, month: YearMonth): Promise<void> {
  const why = await sheetRefusal(tx, book, month);
  if (why === 'mgmt_month_closed') await assertPayDate(tx, book, dateOfMonth(month));
  else if (why) throw new PayrollError(why, 409, 'month', { date: formatDateRu(book.start) });
  if (book.sheet(month)) throw new PayrollError('pay_sheet_exists', 409, 'month');
}

const sheetBy = (book: PayBook, id: string, version?: number): PaySheetInfo => {
  const s = book.sheets.find((x) => x.id === id);
  if (!s) throw notFound('pay_sheet', id);
  if (version !== undefined && s.version !== version)
    throw new RecordChangedError('pay_sheet', id, s.version);
  return s;
};

/** Новый документ: без вопросов — за самый ранний месяц, где его ещё нет; месяц меняется внутри. */
export async function createPaySheet(
  tx: Tx,
  ctx: PayCtx,
  month?: YearMonth,
): Promise<{ id: string; month: YearMonth }> {
  const book = await openPayroll(tx, ctx);
  const m = month ?? (await freeSheetMonths(tx, book))[0] ?? monthOfDate(ctx.today);
  await assertSheetMonth(tx, book, m);
  const rows = await payMonthRows(tx, book, m);
  const [row] = await tx
    .insert(paySheets)
    .values({
      month: dateOfMonth(m),
      accruedOn: ctx.today,
      calculatedAt: sql`now()`,
      rates: sheetRates(book, m),
      createdBy: me,
      updatedBy: me,
    })
    .returning({ id: paySheets.id });
  await saveSheetRows(tx, book, row!.id, 'current', rows);
  await payHistory(tx, 'pay_sheet', row!.id, 'create', [
    { field: 'month', to: m },
    { field: 'gross', to: sum(rows, 'gross') },
    { field: 'people', to: rows.length },
  ]);
  return { id: row!.id, month: m };
}

const sum = (rows: readonly PayRow[], k: 'gross' | 'net') => rows.reduce((a, r) => a + r[k], 0);

/** «Пересчитать» по сегодняшним данным. */
export async function recalcPaySheet(
  tx: Tx,
  ctx: PayCtx,
  id: string,
): Promise<{ was: number; net: number }> {
  const book = await openPayroll(tx, ctx);
  const s = sheetBy(book, id);
  if (!sheetOpen(s)) throw new PayrollError('pay_sheet_not_draft', 409);
  await assertPayDate(tx, book, dateOfMonth(s.month));
  const was = sum(sheetRowsNow(s), 'net');
  const gross = sum(sheetRowsNow(s), 'gross');
  const rows = await recalcSheet(tx, book, s);
  if (gross !== sum(rows, 'gross') || was !== sum(rows, 'net'))
    await payHistory(tx, 'pay_sheet', id, 'update', [
      { field: 'gross', from: gross, to: sum(rows, 'gross') },
      { field: 'net', from: was, to: sum(rows, 'net') },
    ]);
  return { was, net: sum(rows, 'net') };
}

export interface PaySheetEdit {
  month?: YearMonth;
  accruedOn?: IsoDate;
  config?: PaySheetConfig;
}

/** Месяц и дата начисления в шапке черновика, «Настроить». */
export async function editPaySheet(
  tx: Tx,
  ctx: PayCtx,
  id: string,
  version: number,
  edit: PaySheetEdit,
): Promise<void> {
  let book = await openPayroll(tx, ctx);
  let s = sheetBy(book, id, version);
  if (!sheetOpen(s)) throw new PayrollError('pay_sheet_not_draft', 409);
  await assertPayDate(tx, book, dateOfMonth(s.month));
  const set = (values: Partial<typeof paySheets.$inferInsert>) =>
    tx
      .update(paySheets)
      .set({ ...values, updatedAt: sql`now()`, updatedBy: me })
      .where(eq(paySheets.id, id));
  if (edit.month && edit.month !== s.month) {
    if (s.fix || s.status === 'ok') throw new PayrollError('pay_sheet_not_draft', 409);
    if (book.outs.some((o) => o.month === s.month))
      throw new PayrollError('pay_sheet_has_outs', 409);
    await assertSheetMonth(tx, book, edit.month);
    await set({
      month: dateOfMonth(edit.month),
      config: {},
      ...(s.accruedOn < dateOfMonth(edit.month) ? { accruedOn: ctx.today } : {}),
    });
    await payHistory(tx, 'pay_sheet', id, 'update', [
      { field: 'month', from: s.month, to: edit.month },
    ]);
    book = await loadPayBook(tx, ctx.today);
    s = sheetBy(book, id);
  }
  if (edit.accruedOn && edit.accruedOn !== s.accruedOn) {
    if (s.fix) throw new PayrollError('pay_sheet_not_draft', 409);
    if (edit.accruedOn > ctx.today || edit.accruedOn < dateOfMonth(s.month))
      throw new PayrollError('pay_sheet_date', 400, 'accruedOn');
    await set({ accruedOn: edit.accruedOn });
    await payHistory(tx, 'pay_sheet', id, 'update', [
      { field: 'accruedOn', from: s.accruedOn, to: edit.accruedOn },
    ]);
  }
  if (edit.config) {
    const people = book.inMonth(s.month);
    const ids = new Set(people.map((p) => p.id));
    const off = [...new Set(edit.config.off ?? [])].filter((x) => ids.has(x));
    if (off.length === people.length) throw new PayrollError('pay_sheet_nobody', 400, 'config');
    const met: Record<string, PayMethod[]> = {};
    for (const [pid, list] of Object.entries(edit.config.met ?? {})) {
      const known = PAY_METHODS.filter((k) => list.includes(k));
      if (ids.has(pid) && known.length) met[pid] = known;
    }
    await set({ config: { off, met } });
    const names = (list: readonly string[]) =>
      list.map((x) => book.person(x)?.short ?? '').join(', ');
    await payHistory(tx, 'pay_sheet', id, 'update', [
      { field: 'off', from: names(s.config.off ?? []), to: names(off) },
      { field: 'met', from: names(Object.keys(s.config.met ?? {})), to: names(Object.keys(met)) },
    ]);
    s = { ...s, config: { off, met } };
  }
  await recalcSheet(tx, book, s);
}

/** Кому сообщить о листке после утверждения или исправления. */
export interface PaySheetNotice {
  month: YearMonth;
  sheetId: string;
  fixed: boolean;
  /** Учётные записи сотрудников, чей листок появился или изменился. */
  userIds: string[];
  /** Ключ события: повторное сообщение о том же утверждении не уходит. */
  key: string;
}

/** «Утвердить» и «Записать исправление»: только то, что показано, и только свежий расчёт. */
export async function approvePaySheet(
  tx: Tx,
  ctx: PayCtx,
  id: string,
  seen: { version: number; print: string },
): Promise<PaySheetNotice> {
  const book = await openPayroll(tx, ctx);
  const s = sheetBy(book, id, seen.version);
  if (!sheetOpen(s)) throw new PayrollError('pay_sheet_not_draft', 409);
  await assertPayDate(tx, book, dateOfMonth(s.month));
  const rows = sheetRowsNow(s);
  const fresh = await payMonthRows(tx, book, s.month, s.config);
  const print = sheetPrint(book, s.month, rows);
  if (print !== sheetPrint(book, s.month, fresh) || print !== seen.print)
    throw new PayrollError('pay_sheet_stale', 409);
  if (!rows.length) throw new PayrollError('pay_sheet_nobody', 409);

  const changes = s.fix ? fixChanges(book, s) : [];
  // Свежие строки, а не сохранённые: числа те же, а подробности («Как посчитано», отчёты) — сегодняшние.
  if (s.fix) await saveSheetRows(tx, book, id, 'fix', []);
  await saveSheetRows(tx, book, id, 'current', fresh);
  if (s.fix) await trimWithholdings(tx, book, s, fresh);
  await tx
    .update(paySheets)
    .set({
      status: 'ok',
      approvedAt: sql`now()`,
      approvedBy: me,
      rates: sheetRates(book, s.month),
      fixAt: null,
      fixBy: null,
      fixReason: null,
      ...(s.fix ? { fixCount: s.fixCount + 1 } : {}),
      updatedAt: sql`now()`,
      updatedBy: me,
      version: s.version + 1,
    })
    .where(eq(paySheets.id, id));
  await refreshPaidReports(tx);
  await payHistory(
    tx,
    'pay_sheet',
    id,
    'update',
    s.fix
      ? [
          { field: 'fixed', to: s.fixCount + 1 },
          { field: 'net', from: sum(s.rows, 'net'), to: sum(fresh, 'net') },
          ...changes.map((c) => ({
            field: 'personNet',
            from: `${c.name}: ${c.was.net}`,
            to: c.now.net,
          })),
        ]
      : [
          { field: 'status', from: 'draft', to: 'ok' },
          { field: 'net', to: sum(fresh, 'net') },
        ],
    s.fix?.reason,
  );
  const who = new Set(s.fix ? changes.map((c) => c.personId) : fresh.map((r) => r.personId));
  return {
    month: s.month,
    sheetId: id,
    fixed: !!s.fix,
    userIds: book.people.flatMap((p) => (p.userId && p.active && who.has(p.id) ? [p.userId] : [])),
    key: `ma_slip:${id}:${s.version + 1}`,
  };
}

/** «Что изменится» исправления: выплачено и удержано остаётся на месте (прототип `maFixDiff`). */
export const fixChanges = (book: PayBook, s: PaySheetInfo): PayFixChange[] =>
  payFixChanges(
    s.rows,
    s.fixRows,
    (id) => book.balances.paid(id, s.month) + book.balances.withheld(id, s.month),
  );

/** После исправления удержания месяца не больше 20 % от новой суммы на руки: лишнее снимается с последних. */
async function trimWithholdings(
  tx: Tx,
  book: PayBook,
  s: PaySheetInfo,
  rows: readonly PayRow[],
): Promise<void> {
  const mine = book.withheld.filter((h) => h.month === s.month);
  for (const personId of new Set(mine.map((h) => h.personId))) {
    const net = rows.find((r) => r.personId === personId)?.net ?? 0;
    const list = mine.filter((h) => h.personId === personId);
    let over = list.reduce((a, h) => a + h.sum, 0) - Math.floor(net * PAY_WITHHOLD_SHARE);
    for (const h of [...list].reverse()) {
      if (over <= 0) break;
      const cut = Math.min(over, h.sum);
      over -= cut;
      await tx
        .update(payWithholdings)
        .set(
          cut === h.sum
            ? {
                deletedAt: sql`now()`,
                deletedBy: me,
                deleteReason: s.fix?.reason ?? '',
                updatedAt: sql`now()`,
                updatedBy: me,
              }
            : { amount: h.sum - cut, updatedAt: sql`now()`, updatedBy: me },
        )
        .where(eq(payWithholdings.id, h.id));
      await payHistory(tx, 'pay_terms', personId, 'update', [
        { field: 'withheld', from: h.sum, to: h.sum - cut },
        { field: 'month', to: s.month },
      ]);
    }
  }
}

/** Действующие оплаты за отчёты: за один отчёт одному человеку платим один раз (прототип `maRepPaid`). */
async function refreshPaidReports(tx: Tx): Promise<void> {
  const rows = await tx
    .select({
      id: paySheetReports.id,
      reportId: paySheetReports.reportId,
      personId: paySheetReports.personId,
      back: paySheetReports.back,
      active: paySheetReports.active,
    })
    .from(paySheetReports)
    .innerJoin(paySheets, eq(paySheets.id, paySheetReports.sheetId))
    .where(
      and(
        eq(paySheets.status, 'ok'),
        sql`${paySheets.deletedAt} is null`,
        eq(paySheetReports.variant, 'current'),
      ),
    )
    .orderBy(paySheets.month, paySheetReports.back);
  const live = new Map<string, string>();
  for (const r of rows) {
    const key = `${r.reportId}|${r.personId}`;
    if (r.back) live.delete(key);
    else live.set(key, r.id);
  }
  const on = new Set(live.values());
  const set = async (ids: string[], active: boolean) => {
    for (let i = 0; i < ids.length; i += 5_000)
      await tx
        .update(paySheetReports)
        .set({ active })
        .where(sql`${paySheetReports.id} in ${ids.slice(i, i + 5_000)}`);
  };
  await set(
    rows.filter((r) => r.active && !on.has(r.id)).map((r) => r.id),
    false,
  );
  await set(
    rows.filter((r) => !r.active && on.has(r.id)).map((r) => r.id),
    true,
  );
}

/** «Исправить»: до записи действует прежний расчёт, выплаты остаются на месте. */
export async function startPayFix(
  tx: Tx,
  ctx: PayCtx,
  id: string,
  version: number,
  reason: string,
): Promise<void> {
  const book = await openPayroll(tx, ctx);
  const s = sheetBy(book, id, version);
  if (s.status !== 'ok') throw new PayrollError('pay_sheet_not_approved', 409);
  if (s.fix) throw new PayrollError('pay_fix_started', 409);
  const why = reason.trim().slice(0, 500);
  if (!why) throw new PayrollError('pay_reason_required', 400, 'reason');
  await assertPayDate(tx, book, dateOfMonth(s.month));
  await saveSheetRows(tx, book, id, 'fix', s.rows);
  await tx
    .update(paySheets)
    .set({
      fixAt: sql`now()`,
      fixBy: me,
      fixReason: why,
      updatedAt: sql`now()`,
      updatedBy: me,
      version: s.version + 1,
    })
    .where(eq(paySheets.id, id));
  await payHistory(tx, 'pay_sheet', id, 'update', [{ field: 'fix', to: 'started' }], why);
}

/** «Отменить исправление»: документ остаётся таким, каким был утверждён. */
export async function cancelPayFix(
  tx: Tx,
  ctx: PayCtx,
  id: string,
  version: number,
): Promise<void> {
  const book = await openPayroll(tx, ctx);
  const s = sheetBy(book, id, version);
  if (!s.fix) throw new PayrollError('pay_fix_missing', 409);
  await assertPayDate(tx, book, dateOfMonth(s.month));
  await saveSheetRows(tx, book, id, 'fix', []);
  await tx
    .update(paySheets)
    .set({
      fixAt: null,
      fixBy: null,
      fixReason: null,
      updatedAt: sql`now()`,
      updatedBy: me,
      version: s.version + 1,
    })
    .where(eq(paySheets.id, id));
  await payHistory(tx, 'pay_sheet', id, 'update', [
    { field: 'fix', from: 'started', to: 'cancelled' },
  ]);
}

/** «Удалить документ»: только черновик без выплат за месяц. */
export async function deletePaySheet(
  tx: Tx,
  ctx: PayCtx,
  id: string,
  version: number,
): Promise<void> {
  const book = await openPayroll(tx, ctx);
  const s = sheetBy(book, id, version);
  if (s.status !== 'draft') throw new PayrollError('pay_sheet_not_draft', 409);
  if (book.outs.some((o) => o.month === s.month)) throw new PayrollError('pay_sheet_has_outs', 409);
  await assertPayDate(tx, book, dateOfMonth(s.month));
  await tx
    .update(paySheets)
    .set({
      deletedAt: sql`now()`,
      deletedBy: me,
      deleteReason: 'черновик удалён',
      updatedAt: sql`now()`,
      updatedBy: me,
      version: s.version + 1,
    })
    .where(eq(paySheets.id, id));
  await payHistory(tx, 'pay_sheet', id, 'delete', [{ field: 'month', from: s.month }]);
}
