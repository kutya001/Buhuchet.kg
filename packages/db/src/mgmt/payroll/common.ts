import {
  monthLabel,
  formatDateRu,
  RecordNotFoundError,
  type HistoryAction,
  type HistoryChange,
  type IsoDate,
  type PayLine,
  type PayRow,
  type PayRowVariant,
  type YearMonth,
} from '@buhuchet/domain';
import { asc, eq, sql, type SQL } from 'drizzle-orm';
import { dateOfMonth } from '../../contractors/service-periods';
import type { Tx } from '../../client';
import { bankNamesOf } from '../../fees/fees';
import { writeHistory } from '../../history';
import { banks, orgAccounts, paySheetReports, paySheetRows, paySheets } from '../../schema';
import { monthLock } from '../closing/month-lock';
import {
  loadPayBook,
  payMonthRows,
  type PayAccountRef,
  type PayBook,
  type PayPersonInfo,
  type PaySheetInfo,
} from './book';
import { PayrollError } from './errors';

/* Общее для записи зарплаты: очередь, закрытый месяц, пересчёт открытых документов, счёт, история. */

export const me = sql`app.current_user_id()`;
export const PAY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Что нужно любой записи: сегодняшний день по Бишкеку. */
export interface PayCtx {
  today: IsoDate;
}

/**
 * Начать запись: зарплата организации пишется по очереди (два бухгалтера, двойное нажатие), книга читается
 * уже под блокировкой. Блокировка закрытия месяца берётся раньше — в том же порядке, что и у закрытия.
 */
export async function openPayroll(tx: Tx, ctx: PayCtx): Promise<PayBook> {
  await monthLock(tx);
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('mgmt-payroll:' || app.current_org_id()::text, 0))`,
  );
  return loadPayBook(tx, ctx.today);
}

export const personOf = (book: PayBook, id: string): PayPersonInfo => {
  const p = book.person(id);
  if (!p) throw new PayrollError('pay_person_unknown', 400, 'personId');
  return p;
};
/** Столбцы «сотрудник или работник без входа». */
export const personKey = (p: PayPersonInfo) =>
  p.login ? { employeeId: p.id, workerId: null } : { employeeId: null, workerId: p.id };

/** Дата в учёте: не раньше начала и не в закрытом месяце (прототип `maShutErr`). */
export async function assertPayDate(
  tx: Tx,
  book: PayBook,
  date: IsoDate,
  field?: string,
): Promise<void> {
  if (date < book.start)
    throw new PayrollError('pay_before_start', 400, field, { date: formatDateRu(book.start) });
  (await monthLock(tx)).assert('pay', date);
}

export const sheetOpen = (s: Pick<PaySheetInfo, 'status' | 'fix'>): boolean =>
  s.status !== 'ok' || !!s.fix;

/** Месяц начисления ещё можно менять: не закрыт, документ — черновик или исправляется (`maLockErr`). */
export async function assertMonthEditable(
  tx: Tx,
  book: PayBook,
  month: YearMonth,
  field?: string,
): Promise<void> {
  await assertPayDate(tx, book, dateOfMonth(month), field);
  const s = book.sheet(month);
  if (s && !sheetOpen(s))
    throw new PayrollError('pay_sheet_locked', 409, field, { month: monthLabel(month) });
}

export async function saveSheetRows(
  tx: Tx,
  book: PayBook,
  sheetId: string,
  variant: PayRowVariant,
  rows: readonly PayRow[],
): Promise<void> {
  const mine = (t: typeof paySheetRows | typeof paySheetReports): SQL =>
    sql`${t.sheetId} = ${sheetId} and ${t.variant} = ${variant}`;
  await tx.delete(paySheetReports).where(mine(paySheetReports));
  await tx.delete(paySheetRows).where(mine(paySheetRows));
  if (!rows.length) return;
  const who = (id: string) => personKey(personOf(book, id));
  await tx.insert(paySheetRows).values(
    rows.map((r, i) => ({
      sheetId,
      variant,
      ...who(r.personId),
      personName: r.name,
      kind: r.kind,
      position: r.post,
      lines: r.lines as unknown as PayLine[],
      gross: r.gross,
      social: r.soc,
      tax: r.tax,
      net: r.net,
      firmSocial: r.firm,
      taxTopUp: r.top,
      cost: r.cost,
      deduction: r.deduction,
      average: r.wage,
      averageApplied: r.wageForTax,
      taxBase: r.base,
      sick: r.sick,
      sortOrder: i,
    })),
  );
  const reps = rows.flatMap((r) =>
    r.reports.map((x) => ({
      sheetId,
      variant,
      ...who(r.personId),
      reportId: x.reportId,
      amount: Math.abs(x.value),
      back: x.back,
    })),
  );
  for (let i = 0; i < reps.length; i += 2_000)
    await tx.insert(paySheetReports).values(reps.slice(i, i + 2_000));
}

/**
 * Премия, отсутствие, табель и условия сразу попадают в открытые документы (прототип `maRecalc`): пересчитать
 * черновики и исправления с месяца `from`. Закрытые месяцы не трогаются.
 */
export async function recalcOpen(tx: Tx, ctx: PayCtx, from: YearMonth): Promise<void> {
  const lock = await monthLock(tx);
  const book = await loadPayBook(tx, ctx.today);
  for (const s of book.sheets)
    if (s.month >= from && sheetOpen(s) && !lock.shut('pay', s.month))
      await recalcSheet(tx, book, s);
}

export async function recalcSheet(tx: Tx, book: PayBook, s: PaySheetInfo): Promise<PayRow[]> {
  const rows = await payMonthRows(tx, book, s.month, s.config);
  await saveSheetRows(tx, book, s.id, s.fix ? 'fix' : 'current', rows);
  await tx
    .update(paySheets)
    .set({
      calculatedAt: sql`now()`,
      updatedAt: sql`now()`,
      updatedBy: me,
      version: sql`${paySheets.version} + 1`,
    })
    .where(eq(paySheets.id, s.id));
  return rows;
}

/** Счета фирмы для выплаты: из «Реквизитов организации», касса и «У владельца» (прототип `maAccs`). */
export async function payAccounts(
  tx: Tx,
  names: { cash: string; owner: string },
): Promise<(PayAccountRef & { key: string })[]> {
  const rows = await tx
    .select({
      id: orgAccounts.id,
      kind: orgAccounts.kind,
      accountNo: orgAccounts.accountNo,
      phone: orgAccounts.phone,
      phoneBanks: orgAccounts.phoneBanks,
      bank: banks.name,
    })
    .from(orgAccounts)
    .leftJoin(banks, eq(banks.code, orgAccounts.bankCode))
    .orderBy(asc(orgAccounts.createdAt), asc(orgAccounts.id));
  const bankNames = await bankNamesOf(
    tx,
    rows.flatMap((r) => r.phoneBanks),
  );
  return [
    ...rows.map((r) => ({
      key: r.id,
      kind: 'account' as const,
      id: r.id,
      label:
        r.kind === 'phone'
          ? [r.phoneBanks.map((c) => bankNames.get(c) ?? c).join(', '), r.phone]
              .filter(Boolean)
              .join(' ')
          : [r.bank, r.accountNo?.slice(-4)].filter(Boolean).join(' ··'),
    })),
    { key: 'cash', kind: 'cash' as const, id: null, label: names.cash },
    { key: 'owner', kind: 'owner' as const, id: null, label: names.owner },
  ];
}

export interface PayAccountNames {
  cash: string;
  owner: string;
}
/** Счёт из формы: свой счёт организации, касса или владелец. */
export async function payAccountOf(
  tx: Tx,
  key: string,
  names: PayAccountNames,
): Promise<{ accountKind: PayAccountRef['kind']; accountId: string | null; accountLabel: string }> {
  const a = (await payAccounts(tx, names)).find((x) => x.key === key);
  if (!a) throw new PayrollError('pay_account_invalid', 400, 'account');
  return { accountKind: a.kind, accountId: a.id, accountLabel: a.label };
}

export const payHistory = (
  tx: Tx,
  entity: 'pay_sheet' | 'pay_list' | 'pay_terms',
  entityId: string,
  action: HistoryAction,
  changes: HistoryChange[],
  reason?: string | null,
) => writeHistory(tx, { entity, entityId, action, changes, reason });

export const notFound = (entity: 'pay_sheet' | 'pay_list' | 'pay_terms', id: string) =>
  new RecordNotFoundError(entity, id);
