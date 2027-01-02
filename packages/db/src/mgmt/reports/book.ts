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
  type BookFeePay,
  type BookFeeMonth,
  type BookRef,
  type BookRecurring,
  type FirmBook,
  type FirmMoveKind,
  type IsoDate,
  type RecurMove,
  type Translate,
  type YearMonth,
  type LedgerKind,
} from '@buhuchet/domain';
import { and, asc, eq, isNull, type SQL } from 'drizzle-orm';
import type { Tx } from '../../client';
import { feeSubjectsWithPayments } from '../../fees/fees';
import { bonusBook } from '../../finance/bonuses';
import { productionCalendarEntries } from '../../platform-dicts/platform-dicts';
import {
  closedMonths,
  contractors,
  firmCategories,
  firmExpensePayments,
  firmExpenses,
  firmMoves,
  firmRecurring,
  firmSuppliers,
  monthClosings,
  oneOffServicePayments,
  oneOffServices,
  projectPayments,
  projects,
} from '../../schema';
import { ledger as ledgerRowsOf } from '../money/ledger';
import { loadPayBook } from './pay-book';
import { listTexts } from './texts';
import { ensureFirmBooks } from '../money/books';

/*
 * «Учёт»: снимок данных фирмы для «Платёжного календаря», «Долгов» и «Отчётов» (поток 4; прототип v229
 * modules/mgmt-core.js). Читается одной транзакцией, считает — домен (`firmPlan`, `firmDebts`, `firmProfit`).
 * Область — вся организация: право «Учёт: просматривать» (`maView`) области не имеет.
 */

export interface FirmBookOptions {
  today: IsoDate;
  t: Translate;
  /** Видны имена и суммы сотрудников (право «Видеть зарплату всех»). */
  payView: boolean;
  /** До какого месяца нужны начисления за обслуживание (календарь); по умолчанию — текущий. */
  until?: YearMonth;
  /**
   * Чьи карточки контрагентов видит сотрудник: условие «Свои», `null` — ничьи, пусто — все. Реквизиты
   * остальных в дополнительных столбцах пустые (как в «Операциях»).
   */
  clients?: SQL | null;
}

const LEDGER_REF = {
  fee: 'fee',
  svc: 'service',
  proj: 'project',
  expense: 'expense',
  move: 'move',
  out: 'pay',
  tax: 'paytax',
  bonus: 'bonus',
} as const satisfies Record<LedgerKind, BookRef['kind']>;

const byOwner = <T, K>(rows: readonly T[], of: (x: T) => K): Map<K, T[]> => {
  const out = new Map<K, T[]>();
  for (const x of rows) {
    const list = out.get(of(x));
    if (list) list.push(x);
    else out.set(of(x), [x]);
  }
  return out;
};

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
): Promise<{
  list: BookContractor[];
  pays: BookFeePay[];
  served: (month: YearMonth) => string[];
}> {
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
  return {
    list: out,
    // И у тех, кого не обслуживали: деньги пришли — фирма их должна.
    pays: [...subjects.values()].flatMap(({ subject: c, payments }) =>
      payments.map((p) => ({
        contractorId: c.id,
        date: p.date,
        sum: p.back ? -p.amount : p.amount,
      })),
    ),
    served: (month) =>
      [...subjects.values()]
        .filter(
          ({ subject: c }) =>
            !neverServed({ kind: c.oneOff ? 'oneoff' : 'regular', periods: c.periods }) &&
            inService(c.periods, month),
        )
        .map(({ subject: c }) => c.id),
  };
}

/** Снимок вместе с обслуживанием контрагентов: кто в каком месяце обслуживался — для «По контрагентам». */
export interface FirmBookData extends FirmBook {
  served: (month: YearMonth) => string[];
}

export async function loadFirmBook(tx: Tx, o: FirmBookOptions): Promise<FirmBookData> {
  const books = await ensureFirmBooks(tx, o.today);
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
        id: oneOffServicePayments.id,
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
        id: projectPayments.id,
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
        date: firmExpensePayments.paidOn,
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
    ledgerRowsOf(tx, { from: books.startsOn, payView: o.payView, t: listTexts(o.t) }),
    bonusBook(tx),
  ]);
  // После журнала, не вместе с ним: доступ к строкам зарплаты — настройка транзакции, одна на все запросы.
  const pay = await loadPayBook(tx, {
    from: monthOf(books.startsOn),
    to: cur,
    today: o.today,
    names: o.payView,
  });

  const servicePaysOf = byOwner(servicePays, (p) => p.owner);
  const projectPaysOf = byOwner(projectPays, (p) => p.owner);
  const expensePaysOf = byOwner(expensePays, (p) => p.owner);
  // Расчётам нужна сама услуга или проект, а не их оплата.
  const ownerOf = new Map([...servicePays, ...projectPays].map((p) => [p.id, p.owner]));
  return {
    today: o.today,
    since: books.startsOn,
    payDay: books.payDay,
    nextWorkingDay: shift,
    closed,
    contractors: fees.list,
    served: fees.served,
    contractorNames: new Map(names.map((c) => [c.id, c.name])),
    services: services.map((s) => ({ ...s, pays: servicePaysOf.get(s.id) ?? [] })),
    projects: projectRows.map(({ status, ...p }) => ({
      ...p,
      cancelled: status === 'cancelled',
      pays: projectPaysOf.get(p.id) ?? [],
    })),
    categories,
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
      note: v.note,
      recurringId: v.recurringId,
      recurringKey: v.recurringKey,
      plannedSum: v.recurringAmount,
    })),
    recurring: recurring.map(recurringOf),
    ledger: ledger.map((x) => ({
      date: x.date,
      account: x.account || null,
      sum: x.sum,
      group: x.group,
      title: x.title,
      ref: {
        kind: LEDGER_REF[x.ref.kind],
        id: x.ref.personId ?? ownerOf.get(x.ref.id ?? '') ?? x.ref.id ?? '',
        contractorId: x.ref.contractorId,
      },
    })),
    pay: pay.months,
    payTax: pay.tax,
    bonuses: bonuses.rows
      .filter((b) => b.bal > 0)
      .map((b) => ({ employeeId: b.id, name: b.fullName, balance: b.bal })),
    feePays: fees.pays,
    bonusLog: bonuses.log
      .filter((x) => x.kind !== 'wait')
      .map((x) => ({ employeeId: x.employeeId, date: x.date, sum: x.amount })),
    payroll: pay.flows,
    people: o.payView
      ? new Map([...pay.people, ...bonuses.rows.map((b) => [b.id, b.fullName] as const)])
      : new Map(),
    payView: o.payView,
  };
}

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
