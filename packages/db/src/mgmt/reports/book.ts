import {
  contractorFees,
  feeCharge,
  feeDue,
  feeFirstMonth,
  firmAccountKey,
  inService,
  monthOf,
  monthRange,
  neverServed,
  nextWorkingDay,
  productionCalendar,
  type BookContractor,
  type BookFeeMonth,
  type BookLedgerRow,
  type BookRecurring,
  type FirmBook,
  type FirmMoveKind,
  type IsoDate,
  type RecurMove,
  type Translate,
  type YearMonth,
} from '@buhuchet/domain';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Tx } from '../../client';
import { feeSubjectsWithPayments } from '../../fees/fees';
import { bonusBalanceRows } from '../../finance/bonuses';
import { productionCalendarEntries } from '../../platform-dicts/platform-dicts';
import {
  closedMonths,
  contractors,
  firmCategories,
  firmExpensePayments,
  firmExpenses,
  firmMoves,
  firmRecurring,
  firmSettings,
  firmSuppliers,
  monthClosings,
  oneOffServicePayments,
  oneOffServices,
  projectPayments,
  projects,
} from '../../schema';
import { firmLedgerRows } from './ledger-rows';
import { loadPayBook } from './pay-book';
import { withPayAccess } from '../pay-access';

/*
 * «Учёт»: снимок данных фирмы для «Платёжного календаря», «Долгов» и «Отчётов» (поток 4; прототип v229
 * modules/mgmt-core.js). Читается одной транзакцией, считает — домен (`firmPlan`, `firmDebts`, `firmProfit`).
 * Область — вся организация: право «Учёт: просматривать» (`maView`) области не имеет.
 */

/** Учёт ещё не настроен: «Вести учёт с» пусто. */
export class FirmNotSetUpError extends Error {
  constructor() {
    super('ma_not_set_up');
    this.name = 'FirmNotSetUpError';
  }
}

export interface FirmBookOptions {
  today: IsoDate;
  t: Translate;
  /** Видны имена и суммы сотрудников (право «Видеть зарплату всех»). */
  payView: boolean;
  /** До какого месяца нужны начисления за обслуживание (календарь); по умолчанию — текущий. */
  until?: YearMonth;
}

const byOwner = <T, K>(rows: readonly T[], of: (x: T) => K): Map<K, T[]> => {
  const out = new Map<K, T[]>();
  for (const x of rows) {
    const list = out.get(of(x));
    if (list) list.push(x);
    else out.set(of(x), [x]);
  }
  return out;
};

/** Настройка учёта: с какого дня ведётся и день выплаты зарплаты; не настроен — null. */
export async function firmSince(tx: Tx): Promise<{ since: IsoDate; payDay: number } | null> {
  const [s] = await tx
    .select({ since: firmSettings.since, payDay: firmSettings.payDay })
    .from(firmSettings);
  return s?.since ? { since: s.since, payDay: s.payDay } : null;
}

/** Закрытые месяцы: документы «Закрытия месяца» без доступа к «Операциям» и прежние «Финансов». */
async function closedFor(tx: Tx): Promise<Set<YearMonth>> {
  const [docs, old] = await Promise.all([
    tx
      .select({ month: monthClosings.month, access: monthClosings.access })
      .from(monthClosings)
      .where(eq(monthClosings.status, 'closed')),
    tx.select({ month: closedMonths.month }).from(closedMonths),
  ]);
  const open = new Set(docs.filter((d) => d.access.ops).map((d) => monthOf(d.month)));
  return new Set([...docs, ...old].map((d) => monthOf(d.month)).filter((m) => !open.has(m)));
}

/** Начисления за обслуживание: прошлые — с зачётом оплат и авансов, будущие — по действующей ставке. */
async function contractorsBook(
  tx: Tx,
  ids: readonly string[],
  today: IsoDate,
  until: YearMonth,
): Promise<BookContractor[]> {
  const subjects = await feeSubjectsWithPayments(tx, ids);
  const cur = monthOf(today);
  const out: BookContractor[] = [];
  for (const { subject: c, payments } of subjects.values()) {
    if (neverServed({ kind: c.oneOff ? 'oneoff' : 'regular', periods: c.periods })) continue;
    const fees = contractorFees(c, payments, today);
    const rows: BookFeeMonth[] = fees.months
      .filter((m) => m.charge > 0)
      .map((m) => ({
        month: m.month,
        charge: m.charge,
        got: m.got,
        due: m.due,
        soonDue: m.soon && !m.over ? m.soonDue : null,
      }));
    if (until > cur) {
      const first = feeFirstMonth(c);
      const paid = new Map<YearMonth, number>();
      for (const p of payments)
        for (const a of p.allocation) paid.set(a.month, (paid.get(a.month) ?? 0) + a.amount);
      for (const month of monthRange(cur, until)) {
        if (month <= cur || month < first || !inService(c.periods, month)) continue;
        const charge = feeCharge(c, month);
        if (charge <= 0) continue;
        rows.push({
          month,
          charge,
          got: Math.min(charge, paid.get(month) ?? 0),
          due: feeDue(c, month),
          soonDue: null,
        });
      }
    }
    if (rows.length || fees.advance)
      out.push({ id: c.id, name: c.name, fees: rows, advance: Math.max(0, fees.advance) });
  }
  return out;
}

export async function loadFirmBook(tx: Tx, o: FirmBookOptions): Promise<FirmBook> {
  const settings = await firmSince(tx);
  if (!settings) throw new FirmNotSetUpError();
  const calendar = productionCalendar(await productionCalendarEntries(tx));
  const shift = (d: IsoDate) => nextWorkingDay(calendar, d);
  const cur = monthOf(o.today);

  const names = await tx
    .select({ id: contractors.id, name: contractors.name })
    .from(contractors)
    .orderBy(asc(contractors.name), asc(contractors.id));
  const [
    closed,
    fees,
    services,
    servicePays,
    projectRows,
    projectPays,
    categories,
    suppliers,
    expenses,
    expensePays,
    moves,
    recurring,
    ledger,
    pay,
    bonuses,
  ] = await Promise.all([
    closedFor(tx),
    contractorsBook(
      tx,
      names.map((c) => c.id),
      o.today,
      o.until ?? cur,
    ),
    tx
      .select({
        id: oneOffServices.id,
        contractorId: oneOffServices.contractorId,
        name: oneOffServices.name,
        date: oneOffServices.serviceDate,
        amount: oneOffServices.amount,
      })
      .from(oneOffServices)
      .where(isNull(oneOffServices.deletedAt)),
    tx
      .select({
        owner: oneOffServicePayments.serviceId,
        date: oneOffServicePayments.paidOn,
        amount: oneOffServicePayments.amount,
        back: oneOffServicePayments.back,
      })
      .from(oneOffServicePayments)
      .where(isNull(oneOffServicePayments.deletedAt)),
    tx
      .select({
        id: projects.id,
        contractorId: projects.contractorId,
        name: projects.name,
        plan: projects.plan,
        endsOn: projects.endsOn,
        status: projects.status,
      })
      .from(projects),
    tx
      .select({
        owner: projectPayments.projectId,
        date: projectPayments.paidOn,
        amount: projectPayments.amount,
        back: projectPayments.back,
      })
      .from(projectPayments)
      .where(isNull(projectPayments.deletedAt)),
    tx
      .select({
        id: firmCategories.id,
        name: firmCategories.name,
        code: firmCategories.code,
        hidden: firmCategories.hidden,
      })
      .from(firmCategories)
      .orderBy(asc(firmCategories.sortOrder), asc(firmCategories.name), asc(firmCategories.id)),
    // И удалённые: имя нужно в прежних записях; долги и авансы у них считаются так же.
    tx.select({ id: firmSuppliers.id, name: firmSuppliers.name }).from(firmSuppliers),
    tx
      .select()
      .from(firmExpenses)
      .where(isNull(firmExpenses.deletedAt))
      .orderBy(asc(firmExpenses.expenseDate), asc(firmExpenses.createdAt), asc(firmExpenses.id)),
    tx
      .select({
        owner: firmExpensePayments.expenseId,
        sum: firmExpensePayments.amount,
        advance: firmExpensePayments.fromAdvance,
      })
      .from(firmExpensePayments)
      .where(isNull(firmExpensePayments.deletedAt)),
    tx
      .select()
      .from(firmMoves)
      .where(isNull(firmMoves.deletedAt))
      .orderBy(asc(firmMoves.movedOn), asc(firmMoves.createdAt), asc(firmMoves.id)),
    tx
      .select()
      .from(firmRecurring)
      .where(isNull(firmRecurring.deletedAt))
      .orderBy(asc(firmRecurring.createdAt), asc(firmRecurring.id)),
    firmLedgerRows(tx, { from: settings.since, payView: o.payView, t: o.t }),
    withPayAccess(tx, () =>
      loadPayBook(tx, {
        since: settings.since,
        today: o.today,
        names: o.payView,
        nextWorkingDay: shift,
      }),
    ),
    bonusBalanceRows(tx),
  ]);

  const servicePaysOf = byOwner(servicePays, (p) => p.owner);
  const projectPaysOf = byOwner(projectPays, (p) => p.owner);
  const expensePaysOf = byOwner(expensePays, (p) => p.owner);
  return {
    today: o.today,
    since: settings.since,
    payDay: settings.payDay,
    nextWorkingDay: shift,
    closed,
    contractors: fees,
    contractorNames: new Map(names.map((c) => [c.id, c.name])),
    services: services.map((s) => ({ ...s, pays: servicePaysOf.get(s.id) ?? [] })),
    projects: projectRows.map(({ status, ...p }) => ({
      ...p,
      cancelled: status === 'cancelled',
      pays: projectPaysOf.get(p.id) ?? [],
    })),
    categories: withBank(categories),
    suppliers,
    expenses: expenses.map((e) => ({
      id: e.id,
      date: e.expenseDate,
      categoryId: e.categoryId,
      supplierId: e.supplierId,
      month: monthOf(e.month),
      sum: e.amount,
      due: e.dueDate,
      note: e.note,
      old: e.oldDebt,
      spread: e.spread,
      recurringId: e.recurringId,
      recurringKey: e.recurringKey,
      plannedSum: e.recurringAmount,
      pays: expensePaysOf.get(e.id) ?? [],
    })),
    moves: moves.map((v) => ({
      id: v.id,
      kind: v.kind as FirmMoveKind,
      date: v.movedOn,
      sum: v.amount,
      fee: v.fee,
      recurringId: v.recurringId,
      recurringKey: v.recurringKey,
      plannedSum: v.recurringAmount,
    })),
    recurring: recurring.map(recurringOf),
    ledger: ledger satisfies readonly BookLedgerRow[],
    pay: pay.months,
    payTax: pay.tax,
    bonuses: bonuses
      .filter((b) => b.bal > 0)
      .map((b) => ({ employeeId: b.id, name: b.fullName, balance: b.bal })),
    payView: o.payView,
  };
}

/** Комиссия за перевод — статья «Банк» (прототип: код `bank`): обычная, найти можно только по названию. */
export const BANK_CATEGORY = 'Банк';
const withBank = <T extends { name: string; code: string | null }>(rows: readonly T[]) => {
  const bank = rows.find((c) => c.name.trim().toLowerCase() === BANK_CATEGORY.toLowerCase());
  return rows.map((c) => (c === bank && !c.code ? { ...c, code: 'bank' } : c));
};

/** Строка таблицы повторов → правило домена. */
export const recurringOf = (r: typeof firmRecurring.$inferSelect): BookRecurring => ({
  id: r.id,
  dir: r.direction,
  freq: r.frequency,
  fromMonth: r.fromMonth ? monthOf(r.fromMonth) : null,
  day: r.day,
  startDate: r.startDate,
  until: r.until,
  amount: r.amount,
  estimated: r.estimated,
  categoryId: r.categoryId,
  move: r.moveKind as RecurMove | null,
  supplierId: r.supplierId,
  account: r.accountKind ? firmAccountKey({ kind: r.accountKind, id: r.accountId }) : null,
  name: r.name,
  note: r.note,
  active: r.active,
  skipped: r.skipped,
});

/** Плановый платёж по номеру, не удалённый. */
export const recurringRow = (tx: Tx, id: string) =>
  tx
    .select()
    .from(firmRecurring)
    .where(and(eq(firmRecurring.id, id), isNull(firmRecurring.deletedAt)));
