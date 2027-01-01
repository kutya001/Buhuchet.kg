import {
  archivedFeeLimit,
  feeOwed,
  feeRefundProblem,
  allocationText,
  canAcceptFeePayment,
  contractorFees,
  currentTariff,
  feePaymentErrorCode,
  feePaymentForm,
  feeFirstMonth,
  feeCharge,
  feeImpact,
  feeMarkAt,
  feeMarkReason,
  feeOffProblem,
  feeOwnProblem,
  feePaymentProblem,
  keptMonths,
  tariffSpan,
  feeStartsEarly,
  firstMonthEditable,
  fromStartEditable,
  formatSomWithUnit,
  localPhoneText,
  MONEY_NOTE_MAX,
  monthLabel,
  monthLabelGen,
  monthOf,
  OP_REASON_MAX,
  orgMainAccount,
  periodLabel,
  purposeServes,
  RecordChangedError,
  RecordNotFoundError,
  requisiteText,
  savedAllocation,
  tariffDeletable,
  tariffEditChanges,
  tariffEditProblems,
  tariffErrorCode,
  tariffProblem,
  type TariffProblem,
  type Allocation,
  type ContractorFees,
  type FeeChange,
  type FeeContractor,
  type FeeImpact,
  type FeeLate,
  type FeeMarkProblem,
  type FeeMonthMark,
  type FeeMessageKey,
  type FeePayment,
  type FeePaymentForm,
  type FeeToKind,
  type FirstMonthMode,
  type HistoryChange,
  type IsoDate,
  type PaysTo,
  type Tariff,
  type TariffEntry,
  type TariffPeriod,
  type Translate,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { assertMonthOpen, monthLock } from '../mgmt/closing/month-lock';
import type { Tx } from '../client';
import type { FileListPart } from '../files/files';
import { createdByMe, replayed, requestBody } from '../request-key';
import { updateWithHistory, writeHistory } from '../history';
import { somUnitText, type ListTexts } from '../list';
import {
  banks,
  contractors,
  contractorFeeLate,
  contractorFeeMonths,
  contractorTariffs,
  employees,
  feeAllocations,
  feePayments,
  files,
  orgAccounts,
  orgSettings,
  reports as reportsTable,
  reportTypes,
} from '../schema';
import { dictLiteral } from '../sql-text';
import { applyFeeOffToReports } from '../contractors/contractor-service';
import { everServed, dateOfMonth, servicePeriodsOf } from '../contractors/service-periods';
import { cancelOffMonthTasks } from '../tasks/tasks';
import { phoneCodeList } from '../staff/staff';
import { monthClosed } from '../finance/finance-journal';
import { titleWithPlace } from '../reports/place-title';

/*
 * Плата за обслуживание (задача 2.21; ТЗ «Контрагенты» → «Плата за обслуживание»; прототип
 * modules/contractor-card.js — вкладка «Обслуживание», `tariffDlg`, `feePayDlg`; core/derive.js).
 * Правила — @buhuchet/domain (`contractorFees`, `feePaymentForm`, `tariffProblem`); начисления не
 * хранятся — их считает домен по журналу тарифов и периодам обслуживания (docs/decisions.md п. В-7).
 * Здесь — что прочитать и что записать; запись и история — в одной транзакции.
 */

/** Отказ действия платы за обслуживание: код — `FEE_MESSAGES`; 400 — неверный ввод, 409 — не сейчас. */
export class FeeRefusedError extends Error {
  constructor(
    readonly code: FeeMessageKey,
    readonly status: 400 | 404 | 409 = 409,
    readonly field?: string,
    readonly params?: Readonly<Record<string, string | number>>,
  ) {
    super(code);
    this.name = 'FeeRefusedError';
  }
}

const UUID = /^[0-9a-f-]{36}$/i;
const monthOfDate = (d: string): YearMonth => d.slice(0, 7);

/** Контрагент глазами платы за обслуживание: поля для домена и для окон. */
export interface FeeSubject extends FeeContractor {
  id: string;
  name: string;
  phone: string;
  archived: boolean;
  paysTo: PaysTo;
  oneSum: boolean;
  version: number;
}

/** Оплата за обслуживание с распределением по месяцам. */
export interface FeePaymentRow extends FeePayment {
  note: string;
  id: string;
  date: IsoDate;
  operationId: string | null;
  /** Изменена после ввода (задача 2.22): ярлык «изменена» во вкладке «Обслуживание». */
  edited: boolean;
  author: string | null;
  /** Контрагент, от которого перенесена оплата (версия 223, П7). */
  movedFrom: string | null;
  createdAt: Date;
}

/** Запись журнала тарифов для вкладки: кто и когда внёс, примечание, правка. */
export interface TariffRow extends Tariff {
  id: string;
  note: string;
  author: string | null;
  at: IsoDate;
  version: number;
  /** Правка ошибочно внесённой ставки (прототип v86): кто, когда и почему; null — не правили. */
  edited: { by: string | null; at: Date; reason: string } | null;
}

/** Кто правил ставку — для ярлыка «изменена» журнала. */
const movedFromPayment = alias(feePayments, 'moved_from_payment');
const movedFromContractor = alias(contractors, 'moved_from_contractor');
const tariffEditor = alias(employees, 'tariff_editor');

const baseFields = {
  id: contractors.id,
  name: contractors.name,
  phone: contractors.phone,
  kind: contractors.kind,
  start: contractors.startDate,
  createdOn: sql<string>`to_char(${contractors.createdAt} at time zone 'Asia/Bishkek', 'YYYY-MM-DD')`,
  feeDay: contractors.feeDay,
  firstMonth: contractors.firstMonthMode,
  fromStart: contractors.feeFromStart,
  archived: sql<boolean>`${contractors.serviceStatus} = 'archived'`,
  paysTo: contractors.paysTo,
  oneSum: contractors.oneSum,
  version: contractors.version,
};

/**
 * Контрагенты с журналом тарифов и периодами: `ids` — эти (в области `scope`), null — все
 * контрагенты организации, кроме разовых, которые не были на постоянном обслуживании (для «Должников» и столбца «Долг за обслуживание»).
 */
async function feeSubjects(
  tx: Tx,
  ids: readonly string[] | null,
  scope?: SQL,
): Promise<Map<string, FeeSubject>> {
  const rows = await tx
    .select(baseFields)
    .from(contractors)
    .where(and(ids ? inArray(contractors.id, [...ids]) : everServed(), scope));
  const list = rows.map((r) => r.id);
  const [periods, tariffs, marks, late] = await Promise.all([
    servicePeriodsOf(tx, list),
    list.length
      ? tx
          .select({
            contractorId: contractorTariffs.contractorId,
            amount: contractorTariffs.amount,
            period: contractorTariffs.period,
            validFrom: contractorTariffs.validFrom,
          })
          .from(contractorTariffs)
          .where(ids ? inArray(contractorTariffs.contractorId, list) : undefined)
          .orderBy(asc(contractorTariffs.validFrom), asc(contractorTariffs.createdAt))
      : [],
    // Отметки месяца и досчитанные задним числом части (доработки 10.12.2026, блоки 2 и 3).
    list.length
      ? tx
          .select({
            contractorId: contractorFeeMonths.contractorId,
            month: contractorFeeMonths.month,
            kind: contractorFeeMonths.kind,
            amount: contractorFeeMonths.amount,
          })
          .from(contractorFeeMonths)
          .where(ids ? inArray(contractorFeeMonths.contractorId, list) : undefined)
          .orderBy(asc(contractorFeeMonths.month))
      : [],
    list.length
      ? tx
          .select({
            contractorId: contractorFeeLate.contractorId,
            month: contractorFeeLate.month,
            amount: contractorFeeLate.amount,
            due: contractorFeeLate.dueDate,
          })
          .from(contractorFeeLate)
          .where(ids ? inArray(contractorFeeLate.contractorId, list) : undefined)
          .orderBy(asc(contractorFeeLate.month))
      : [],
  ]);
  const byId = new Map<string, Tariff[]>();
  for (const t of tariffs) {
    const l = byId.get(t.contractorId) ?? [];
    l.push({ amount: t.amount, period: t.period as TariffPeriod, from: monthOfDate(t.validFrom) });
    byId.set(t.contractorId, l);
  }
  const marksOf = new Map<string, FeeMonthMark[]>();
  for (const m of marks) {
    const month = monthOfDate(m.month);
    const l = marksOf.get(m.contractorId) ?? [];
    l.push(
      m.kind === 'own' ? { month, kind: 'own', amount: m.amount ?? 0 } : { month, kind: 'off' },
    );
    marksOf.set(m.contractorId, l);
  }
  const lateOf = new Map<string, FeeLate[]>();
  for (const x of late) {
    const l = lateOf.get(x.contractorId) ?? [];
    l.push({ month: monthOfDate(x.month), amount: x.amount, due: x.due });
    lateOf.set(x.contractorId, l);
  }
  return new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        name: r.name,
        phone: r.phone,
        oneOff: r.kind === 'oneoff',
        start: r.start,
        createdOn: r.createdOn,
        feeDay: r.feeDay,
        firstMonth: r.firstMonth as FirstMonthMode,
        periods: (periods.get(r.id) ?? []).map(({ from, to }) => ({ from, to })),
        tariffs: byId.get(r.id) ?? [],
        fromStart: r.fromStart,
        marks: marksOf.get(r.id) ?? [],
        late: lateOf.get(r.id) ?? [],
        archived: r.archived,
        paysTo: r.paysTo as PaysTo,
        oneSum: r.oneSum,
        version: r.version,
      },
    ]),
  );
}

/**
 * Оплаты контрагентов (`ids`; null — все в организации) с распределением, по дате и времени записи.
 * Удалённые (вместе с общим поступлением — задача 2.20) в долг и итоги не входят; `exceptOperation` —
 * без частей этого поступления (его изменяют: свои части не считаются «уже оплаченным», задача 2.22).
 */
async function feePaymentsOf(
  tx: Tx,
  ids: readonly string[] | null,
  exceptOperation?: string,
): Promise<Map<string, FeePaymentRow[]>> {
  if (ids && ids.length === 0) return new Map();
  const where = and(
    ids ? inArray(feePayments.contractorId, [...ids]) : undefined,
    isNull(feePayments.deletedAt),
    exceptOperation
      ? sql`${feePayments.operationId} is distinct from ${exceptOperation}::uuid`
      : undefined,
  );
  const [pays, allocs] = await Promise.all([
    tx
      .select({
        id: feePayments.id,
        contractorId: feePayments.contractorId,
        amount: feePayments.amount,
        back: feePayments.back,
        note: feePayments.note,
        date: feePayments.paidOn,
        operationId: feePayments.operationId,
        edited: feePayments.edited,
        author: employees.shortName,
        movedFrom: movedFromContractor.name,
        createdAt: feePayments.createdAt,
      })
      .from(feePayments)
      .leftJoin(employees, eq(employees.userId, feePayments.createdBy))
      .leftJoin(movedFromPayment, eq(movedFromPayment.id, feePayments.movedFromId))
      .leftJoin(movedFromContractor, eq(movedFromContractor.id, movedFromPayment.contractorId))
      .where(where)
      .orderBy(asc(feePayments.paidOn), asc(feePayments.createdAt), asc(feePayments.id)),
    tx
      .select({
        paymentId: feeAllocations.paymentId,
        month: feeAllocations.month,
        amount: feeAllocations.amount,
      })
      .from(feeAllocations)
      .innerJoin(feePayments, eq(feePayments.id, feeAllocations.paymentId))
      .where(where)
      .orderBy(asc(feeAllocations.month)),
  ]);
  const alloc = new Map<string, { month: YearMonth; amount: Tyiyn }[]>();
  for (const a of allocs) {
    const l = alloc.get(a.paymentId) ?? [];
    l.push({ month: monthOfDate(a.month), amount: a.amount });
    alloc.set(a.paymentId, l);
  }
  const out = new Map<string, FeePaymentRow[]>();
  for (const p of pays) {
    const l = out.get(p.contractorId) ?? [];
    l.push({
      id: p.id,
      amount: p.amount,
      back: p.back,
      note: p.note,
      allocation: alloc.get(p.id) ?? [],
      date: p.date,
      operationId: p.operationId,
      edited: p.edited,
      author: p.author,
      movedFrom: p.movedFrom,
      createdAt: p.createdAt,
    });
    out.set(p.contractorId, l);
  }
  return out;
}

/** Контрагент в области `scope` с оплатами; null — нет такого или он не виден. */
export async function feeSubject(
  tx: Tx,
  contractorId: string,
  scope: SQL | undefined,
  exceptOperation?: string,
): Promise<{ subject: FeeSubject; payments: FeePaymentRow[] } | null> {
  if (!UUID.test(contractorId)) return null;
  const subject = (await feeSubjects(tx, [contractorId], scope)).get(contractorId);
  if (!subject) return null;
  const payments =
    (await feePaymentsOf(tx, [contractorId], exceptOperation)).get(contractorId) ?? [];
  return { subject, payments };
}

/** Вкладка «Обслуживание» (прототип contractor-card.js, `st.tab==='fee'`). */
export interface ContractorFeeView {
  subject: FeeSubject;
  fees: ContractorFees;
  payments: FeePaymentRow[];
  tariffs: TariffRow[];
  current: Tariff | null;
  canAccept: boolean;
  /** Отметки месяцев с автором и причиной (доработки 10.12.2026, блок 3). */
  marks: FeeMarkInfo[];
}

/** Начисления, оплаты, долг, аванс и журнал тарифов контрагента; null — нет такого в области. */
export async function contractorFeeView(
  tx: Tx,
  contractorId: string,
  o: { today: IsoDate; scope: SQL | undefined },
): Promise<ContractorFeeView | null> {
  const found = await feeSubject(tx, contractorId, o.scope);
  if (!found) return null;
  const { subject, payments } = found;
  const fees = contractorFees(subject, payments, o.today);
  const tariffs = await tx
    .select({
      id: contractorTariffs.id,
      amount: contractorTariffs.amount,
      period: contractorTariffs.period,
      from: contractorTariffs.validFrom,
      note: contractorTariffs.note,
      author: employees.shortName,
      at: sql<string>`to_char(${contractorTariffs.createdAt} at time zone 'Asia/Bishkek', 'YYYY-MM-DD')`,
      version: contractorTariffs.version,
      editedBy: tariffEditor.shortName,
      editedAt: contractorTariffs.editedAt,
      editReason: contractorTariffs.editReason,
    })
    .from(contractorTariffs)
    .leftJoin(employees, eq(employees.userId, contractorTariffs.createdBy))
    .leftJoin(tariffEditor, eq(tariffEditor.userId, contractorTariffs.editedBy))
    .where(eq(contractorTariffs.contractorId, contractorId))
    .orderBy(asc(contractorTariffs.validFrom), asc(contractorTariffs.createdAt));
  return {
    subject,
    fees,
    payments,
    tariffs: tariffs.map(({ editedBy, editedAt, editReason, ...x }) => ({
      ...x,
      period: x.period as TariffPeriod,
      from: monthOfDate(x.from),
      edited: editedAt ? { by: editedBy, at: editedAt, reason: editReason ?? '' } : null,
    })),
    current: currentTariff(subject.tariffs, o.today),
    canAccept: canAcceptFeePayment(subject.archived, fees),
    marks: await feeMarksOf(tx, contractorId),
  };
}

/**
 * Начисления и долг за обслуживание контрагентов в области `scope`, кроме разовых (аналитика «Главной»,
 * задача 2.34): по правилам домена `contractorFees`, как вкладка «Обслуживание».
 */
export async function feeLedgers(
  tx: Tx,
  o: { scope: SQL | undefined; today: IsoDate },
): Promise<Map<string, ContractorFees>> {
  const subjects = await feeSubjects(tx, null, o.scope);
  const payments = await feePaymentsOf(tx, [...subjects.keys()]);
  return new Map(
    [...subjects.values()].map((s) => [s.id, contractorFees(s, payments.get(s.id) ?? [], o.today)]),
  );
}

/** Должник за обслуживание: контрагент, день оплаты и его начисления с долгом. */
export interface FeeDebtor {
  id: string;
  name: string;
  feeDay: number;
  fees: ContractorFees;
}

/**
 * Должники за обслуживание в области `scope` — раздел «Долги за обслуживание» сводки недели в Telegram
 * (поток Т, задача Т3; прототип v100 `tgDebtors`): контрагенты не в архиве с долгом больше нуля, долг — по
 * тем же правилам домена, что вкладка «Обслуживание» и столбец «Долг» списка.
 */
export async function feeDebtorList(
  tx: Tx,
  o: { scope: SQL | undefined; today: IsoDate },
): Promise<FeeDebtor[]> {
  const subjects = await feeSubjects(tx, null, o.scope);
  const payments = await feePaymentsOf(tx, [...subjects.keys()]);
  const out: FeeDebtor[] = [];
  for (const s of subjects.values()) {
    if (s.archived) continue;
    const fees = contractorFees(s, payments.get(s.id) ?? [], o.today);
    if (fees.debt > 0) out.push({ id: s.id, name: s.name, feeDay: s.feeDay, fees });
  }
  return out;
}

/** Сколько всего должны за обслуживание эти контрагенты — всё неоплаченное, как у архивного (версия 223, П1). */
export async function feeOwedTotal(tx: Tx, ids: readonly string[], today: IsoDate): Promise<Tyiyn> {
  if (!ids.length) return 0;
  const [subjects, payments] = await Promise.all([feeSubjects(tx, ids), feePaymentsOf(tx, ids)]);
  let total = 0;
  for (const s of subjects.values())
    total += feeOwed(contractorFees(s, payments.get(s.id) ?? [], today));
  return total;
}

/** Журналы тарифов и периоды обслуживания контрагентов по id (карточка организации в Админке). */
export function feeSubjectsOf(tx: Tx, ids: readonly string[]): Promise<Map<string, FeeSubject>> {
  return ids.length ? feeSubjects(tx, ids) : Promise.resolve(new Map());
}

/**
 * Контрагенты с оплатами по id — «Деньги» окна «Изменить параметры» у выбранных (доработки 10.12.2026, блок 1,
 * пункт 4). Область проверяет вызывающий.
 */
export async function feeSubjectsWithPayments(
  tx: Tx,
  ids: readonly string[],
): Promise<Map<string, { subject: FeeSubject; payments: FeePaymentRow[] }>> {
  if (ids.length === 0) return new Map();
  const [subjects, payments] = await Promise.all([feeSubjects(tx, ids), feePaymentsOf(tx, ids)]);
  return new Map(
    [...subjects].map(([id, subject]) => [id, { subject, payments: payments.get(id) ?? [] }]),
  );
}

/** Пометка записи истории «массовое изменение» (окно «Изменить параметры» у выбранных). */
const bulkMark = (bulk?: boolean): HistoryChange[] => (bulk ? [{ field: 'bulk', to: true }] : []);

/** Поле таблицы долгов `fd` — для столбца, фильтра и плашки списка контрагентов. */
export const FEE_DEBT = {
  id: sql.raw('"fd"."id"'),
  debt: sql.raw('"fd"."debt"'),
  /** Досчитано задним числом, срок впереди (доработки 10.12.2026, блок 2, пункт 6). */
  soon: sql.raw('"fd"."soon"'),
  charged: sql.raw('"fd"."charged"'),
  /** Всё неоплаченное, и со сроком впереди: долг архивного (версия 223, П1). */
  owed: sql.raw('"fd"."owed"'),
  /** Аванс: «Вернуть аванс» в меню строки (версия 223, П8). */
  advance: sql.raw('"fd"."advance"'),
};

/**
 * Долг за обслуживание контрагентов организации (прототип derive: `c.feeDebt`): считается доменом по
 * журналу тарифов, периодам и оплатам и подставляется в запрос списка таблицей `fd` (id, debt,
 * soon — досчитано задним числом со сроком впереди, charged — есть начисление больше 0, прототип
 * `feeAccOk`). Разовых и контрагентов без начислений, долга и аванса в таблице нет; должник — `debt > 0`.
 */
export async function feeDebtTable(tx: Tx, today: IsoDate): Promise<SQL> {
  const [subjects, payments] = await Promise.all([feeSubjects(tx, null), feePaymentsOf(tx, null)]);
  const out: {
    id: string;
    debt: number;
    soon: number;
    charged: boolean;
    owed: number;
    advance: number;
  }[] = [];
  for (const s of subjects.values()) {
    const fees = contractorFees(s, payments.get(s.id) ?? [], today);
    const { debt, soon, months, advance } = fees;
    const charged = months.some((m) => m.charge > 0);
    if (debt > 0 || soon > 0 || charged || advance > 0)
      out.push({ id: s.id, debt, soon, charged, owed: feeOwed(fees), advance });
  }
  return sql`jsonb_to_recordset(${JSON.stringify(out)}::jsonb) as fd(id uuid, debt bigint, soon bigint, charged boolean, owed bigint, advance bigint)`;
}

/** «Что изменится» с тем, где действует ставка и какие месяцы она не пересчитывает (без контрагента «после»). */
export interface FeeImpactView extends Omit<FeeImpact, 'after'> {
  span: { from: YearMonth; to: YearMonth | null; next: Tariff | null } | null;
  kept: FeeMonthMark[];
}

/**
 * «Что изменится» в окне контрагента (доработки 10.12.2026, блок 2, пункт 2; блок 3; прототип v202
 * `feeImpact`, `span`, `feeKeepNote`): расчёт домена по сохранённым журналу, отметкам, досчитанному и оплатам;
 * ничего не пишет. У ставки — до какого месяца она действует и какие месяцы не пересчитываются. null — нет
 * такого контрагента в области.
 */
export async function feeImpactOf(
  tx: Tx,
  contractorId: string,
  changes: readonly FeeChange[],
  o: { today: IsoDate; scope: SQL | undefined },
): Promise<FeeImpactView | null> {
  const found = await feeSubject(tx, contractorId, o.scope);
  if (!found) return null;
  const { subject, payments } = found;
  const { after: _after, ...impact } = feeImpact(subject, changes, payments, o.today);
  const rate = changes.find((c) => c.type === 'tariff' || c.type === 'tariffEdit');
  const journal =
    rate?.type === 'tariffEdit'
      ? subject.tariffs.filter((t) => t.from !== rate.was)
      : subject.tariffs;
  const span = rate ? tariffSpan(journal, rate.from) : null;
  return { ...impact, span, kept: span ? keptMonths(subject, span.from, span.to) : [] };
}

/** Куда поступили деньги (прототип `fpTo`): счета организации для обслуживания, иначе «Счёт организации»; «Владельцу». */
export interface FeeToOption {
  /** `acc:<номер счёта>`, `org` (счетов нет) или `owner`. */
  key: string;
  label: string;
  main: boolean;
}

/**
 * Варианты «Куда поступили деньги» (прототип `fpTo`): счета организации с назначением «Обслуживание»
 * (основной — первым), если их нет — «Счёт организации»; последним — «Владельцу организации».
 */
export async function feeToOptions(tx: Tx, t: Translate): Promise<FeeToOption[]> {
  const [accounts, codes] = await Promise.all([
    tx
      .select({
        id: orgAccounts.id,
        kind: orgAccounts.kind,
        purpose: orgAccounts.purpose,
        mainTax: orgAccounts.mainTax,
        mainFee: orgAccounts.mainFee,
        phone: orgAccounts.phone,
        phoneBanks: orgAccounts.phoneBanks,
        bankName: banks.name,
      })
      .from(orgAccounts)
      .leftJoin(banks, eq(banks.code, orgAccounts.bankCode))
      .orderBy(asc(orgAccounts.createdAt), asc(orgAccounts.id)),
    phoneCodeList(tx),
  ]);
  const bankNames = await bankNamesOf(
    tx,
    accounts.flatMap((a) => a.phoneBanks),
  );
  const serving = accounts.filter((a) => purposeServes(a.purpose, 'fee'));
  const main = orgMainAccount(serving, 'fee');
  const ordered = main ? [main, ...serving.filter((a) => a !== main)] : serving;
  const options: FeeToOption[] = ordered.map((a) => {
    const bank =
      a.kind === 'phone'
        ? a.phoneBanks.map((c) => bankNames.get(c) ?? c).join(', ')
        : (a.bankName ?? '');
    const text =
      a.kind === 'phone' && a.phone
        ? t('fee.to.account_phone', { bank, phone: localPhoneText(a.phone, codes) })
        : t('fee.to.account', { bank });
    return {
      key: `acc:${a.id}`,
      label: a.id === main?.id ? t('fee.to.main', { text }) : text,
      main: a.id === main?.id,
    };
  });
  if (!options.length) options.push({ key: 'org', label: t('fee.to.org'), main: false });
  options.push({ key: 'owner', label: t('fee.to.owner'), main: false });
  return options;
}

/** Названия банков и кошельков по кодам справочника платформы. */
export async function bankNamesOf(tx: Tx, codes: readonly string[]): Promise<Map<string, string>> {
  const list = [...new Set(codes)];
  if (!list.length) return new Map();
  const rows = await tx
    .select({ code: banks.code, name: banks.name })
    .from(banks)
    .where(inArray(banks.code, list));
  return new Map(rows.map((r) => [r.code, r.name]));
}

/**
 * Основной счёт организации для обслуживания строкой для сообщения контрагенту (прототип `rqTxt` у
 * `orgMain('fee')`); null — счетов для обслуживания нет.
 */
export async function mainFeeRequisite(
  tx: Tx,
  t: Translate,
): Promise<{ text: string; bank: string; number: string; phone: boolean; holder: string } | null> {
  const accounts = await tx
    .select({
      id: orgAccounts.id,
      kind: orgAccounts.kind,
      purpose: orgAccounts.purpose,
      mainTax: orgAccounts.mainTax,
      mainFee: orgAccounts.mainFee,
      accountNo: orgAccounts.accountNo,
      bik: orgAccounts.bik,
      phone: orgAccounts.phone,
      phoneBanks: orgAccounts.phoneBanks,
      holderName: orgAccounts.holderName,
      bankName: banks.name,
    })
    .from(orgAccounts)
    .leftJoin(banks, eq(banks.code, orgAccounts.bankCode))
    .orderBy(asc(orgAccounts.createdAt), asc(orgAccounts.id));
  const a = orgMainAccount(accounts, 'fee');
  if (!a) return null;
  const [codes, names] = await Promise.all([phoneCodeList(tx), bankNamesOf(tx, a.phoneBanks)]);
  const bankNames =
    a.kind === 'phone' ? a.phoneBanks.map((c) => names.get(c) ?? c) : [a.bankName ?? ''];
  const phoneText = a.phone ? localPhoneText(a.phone, codes) : '';
  return {
    text: requisiteText(
      {
        kind: a.kind,
        bankNames,
        accountNo: a.accountNo,
        bik: a.bik,
        phoneText,
        holderName: a.holderName,
      },
      'org',
      t,
    ),
    bank: bankNames.join(', '),
    number: a.kind === 'phone' ? phoneText : (a.accountNo ?? ''),
    phone: a.kind === 'phone',
    holder: a.holderName,
  };
}

/**
 * Досчитанные задним числом части контрагента — целым набором, если набор изменился (доработки 10.12.2026,
 * блок 2, пункт 6): строки не правятся (права UPDATE у приложения нет, миграция 0196), а удаляются и
 * записываются заново. Вызывать под блокировкой контрагента (`lockFeeSubject`).
 */
export async function saveFeeLate(
  tx: Tx,
  contractorId: string,
  before: readonly FeeLate[],
  after: readonly FeeLate[],
): Promise<void> {
  const key = (l: readonly FeeLate[]) =>
    JSON.stringify(
      [...l].sort((a, b) => (a.month < b.month ? -1 : 1)).map((x) => [x.month, x.amount, x.due]),
    );
  if (key(before) === key(after)) return;
  await tx.delete(contractorFeeLate).where(eq(contractorFeeLate.contractorId, contractorId));
  if (!after.length) return;
  await tx.insert(contractorFeeLate).values(
    after.map((l) => ({
      orgId: sql`app.current_org_id()`,
      contractorId,
      month: dateOfMonth(l.month),
      amount: l.amount,
      dueDate: l.due,
    })),
  );
}

/**
 * Контрагент заблокирован до конца транзакции (как у денег по отчётам, `no key update`): оплаты и
 * ставки по нему пишет одно действие, долг считается под блокировкой.
 */
export async function lockFeeSubject(
  tx: Tx,
  contractorId: string,
  scope: SQL | undefined,
): Promise<{ subject: FeeSubject; payments: FeePaymentRow[] }> {
  if (!UUID.test(contractorId)) throw new RecordNotFoundError('contractor', contractorId);
  const [locked] = await tx
    .select({ id: contractors.id })
    .from(contractors)
    .where(and(eq(contractors.id, contractorId), scope))
    .for('no key update');
  const found = locked ? await feeSubject(tx, contractorId, scope) : null;
  if (!found) throw new RecordNotFoundError('contractor', contractorId);
  return found;
}

/**
 * Ввод окна «Новая ставка обслуживания» и «Стоимость обслуживания: <контрагент>» (доработки 10.12.2026,
 * блок 1, пункт 1; блок 2): `note` — примечание новой записи журнала (причина, иначе текст по умолчанию).
 */
export interface TariffInput {
  amount: Tyiyn;
  period: TariffPeriod;
  from: YearMonth;
  reason: string;
  note: string;
  /** Галочка «Начислить и за месяцы до заведения в программе» (блок 2, пункт 3). */
  fromStart: boolean;
  /**
   * Версия ставки этого месяца, которую видело окно; null — окно ставки на месяце не видело. Не совпала —
   * «Запись изменена другим пользователем» (409): чужую ставку, внесённую после открытия окна, молча не
   * переписываем (доработки 10.12.2026, блок 4, пункт 3). Не передана — без проверки (вызовы сервера).
   */
  version?: number | null;
}

/** Ставка записана: id записи; на месяц ставка уже была и изменена; изменилось ли что-то; долг. */
export interface TariffSavedResult {
  id: string;
  edited: boolean;
  changed: boolean;
  debtDelta: Tyiyn;
}

const tariffRefusal = (
  problem: TariffProblem,
  subject: FeeSubject,
  fromStart: boolean,
): FeeRefusedError => {
  if (problem === 'month_early') {
    const pre = feeStartsEarly(subject) && !subject.fromStart && !fromStart;
    return new FeeRefusedError(pre ? 'tariff_month_early_pre' : 'tariff_month_early', 400, 'from', {
      month: monthLabel(feeFirstMonth(subject, fromStart || subject.fromStart)),
    });
  }
  return new FeeRefusedError(
    tariffErrorCode(problem),
    400,
    problem === 'amount_required' ? 'amount' : problem === 'reason_required' ? 'reason' : 'from',
  );
};

/**
 * «Сохранить» в окне ставки (доработки 10.12.2026, блок 2; прототип v202 `feeRateDlg`): ставка с любого месяца
 * начислений — прошлого, текущего или будущего; на месяц, где ставка уже есть, она изменяется (с ярлыком
 * «изменена»), вторая не добавляется (блок 2, пункт 5). Галочка «Начислить и за месяцы до заведения»
 * запоминается у контрагента. Начисления считаются из журнала и пересчитываются сами; записанные оплаты не
 * меняются; досчитанное задним числом получает срок «ближайший день оплаты» (блок 2, пункт 6). У разового
 * ставок не вносят (у архивного — можно, как в прототипе `tariffDlg`). В истории — ставка, причина и долг
 * «было → стало» (блок 2, пункт 8).
 */
export async function addTariff(
  tx: Tx,
  contractorId: string,
  input: TariffInput,
  ctx: { today: IsoDate; scope: SQL | undefined; bulk?: boolean },
): Promise<TariffSavedResult> {
  const { subject, payments } = await lockFeeSubject(tx, contractorId, ctx.scope);
  // У архивного ставку внести можно, как в прототипе (`tariffDlg` — по одному праву); начислений по ней
  // нет, пока контрагент в архиве.
  if (subject.oneOff) throw new FeeRefusedError('tariff_oneoff');
  (await monthLock(tx)).assertFrom(
    'fee',
    input.fromStart && feeStartsEarly(subject) && !subject.fromStart
      ? monthOf(subject.start)
      : input.from,
  );
  const reason = input.reason.trim().slice(0, OP_REASON_MAX);
  // Галочка ставится, только когда она есть в окне: начало раньше заведения и её ещё нет.
  const setFromStart = input.fromStart && feeStartsEarly(subject) && !subject.fromStart;
  const problem = tariffProblem(
    subject,
    { amount: input.amount, from: input.from, reason, fromStart: setFromStart },
    ctx.today,
  );
  if (problem) throw tariffRefusal(problem, subject, setFromStart);
  const [existing] = await tx
    .select({
      id: contractorTariffs.id,
      amount: contractorTariffs.amount,
      period: contractorTariffs.period,
      version: contractorTariffs.version,
    })
    .from(contractorTariffs)
    .where(
      and(
        eq(contractorTariffs.contractorId, contractorId),
        eq(contractorTariffs.validFrom, dateOfMonth(input.from)),
      ),
    );
  if (input.version !== undefined && (existing?.version ?? null) !== input.version)
    throw new RecordChangedError(
      'contractor_tariff',
      existing?.id ?? contractorId,
      existing?.version ?? 0,
    );
  // Внесённую ставку архивного не меняют, как в «Изменить ставку» (`tariffEditDlg`: `!c.archived`).
  if (existing && subject.archived) throw new FeeRefusedError('tariff_archived');
  if (
    existing &&
    existing.amount === input.amount &&
    existing.period === input.period &&
    !setFromStart
  )
    return { id: existing.id, edited: true, changed: false, debtDelta: 0 };
  const impact = feeImpact(
    subject,
    [
      {
        type: 'tariff',
        amount: input.amount,
        period: input.period,
        from: input.from,
        ...(setFromStart ? { fromStart: true } : {}),
      },
    ],
    payments,
    ctx.today,
  );
  let id: string;
  if (existing) {
    id = existing.id;
    await tx
      .update(contractorTariffs)
      .set({
        amount: input.amount,
        period: input.period,
        editedBy: sql`app.current_user_id()`,
        editedAt: sql`now()`,
        editReason: reason,
        version: sql`${contractorTariffs.version} + 1`,
      })
      .where(eq(contractorTariffs.id, existing.id));
  } else {
    const [row] = await tx
      .insert(contractorTariffs)
      .values({
        orgId: sql`app.current_org_id()`,
        contractorId,
        amount: input.amount,
        period: input.period,
        validFrom: dateOfMonth(input.from),
        note: input.note.trim().slice(0, MONEY_NOTE_MAX),
        createdBy: sql`app.current_user_id()`,
      })
      .returning({ id: contractorTariffs.id });
    id = row!.id;
  }
  // Ставка — правка контрагента: «изменён» и «кем»; галочка — поле контрагента, с ней растёт и версия.
  await tx
    .update(contractors)
    .set({
      ...(setFromStart ? { feeFromStart: true, version: sql`${contractors.version} + 1` } : {}),
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(eq(contractors.id, contractorId));
  await saveFeeLate(tx, contractorId, subject.late ?? [], impact.after.late ?? []);
  const value = { amount: input.amount, period: input.period, from: input.from };
  // «(задним числом)»: ставка с прошлого или текущего месяца (блок 2, пункт 8).
  const back = input.from <= monthOf(ctx.today);
  await writeHistory(tx, {
    entity: 'contractor',
    entityId: contractorId,
    action: 'update',
    changes: [
      existing
        ? {
            field: 'tariffEdited',
            from: tariffHistoryValue({
              amount: existing.amount,
              period: existing.period as TariffPeriod,
              from: input.from,
            }),
            // Правка из окна «Новая ставка» — текстом прототипа «Изменена ставка с <месяца>: X → Y
            // (задним числом)» (`feeRateDlg`), не перечнем полей «Изменить ставку».
            to: { ...tariffHistoryValue(value), rate: true, ...(back ? { back: true } : {}) },
          }
        : {
            field: 'tariffAdded',
            to: {
              ...tariffHistoryValue(value),
              note: input.note.trim().slice(0, MONEY_NOTE_MAX),
              ...(back ? { back: true } : {}),
            },
          },
      ...(setFromStart
        ? [{ field: 'feeFromStart', from: false, to: dateOfMonth(monthOf(subject.start)) }]
        : []),
      { field: 'feeDebt', from: impact.debtBefore, to: impact.debtAfter },
      ...bulkMark(ctx.bulk),
    ],
    ...(reason ? { reason } : {}),
    contractorId,
  });
  return { id, edited: !!existing, changed: true, debtDelta: impact.debtAfter - impact.debtBefore };
}

/* ───────────── Месяц без обслуживания и своя сумма (доработки 10.12.2026, блок 3) ───────────── */

/** Отказ отметки месяца: разовый и архивный — 409, остальное — неверный ввод. */
const markRefusal = (problem: FeeMarkProblem, field = 'month'): FeeRefusedError =>
  problem === 'oneoff' || problem === 'archived'
    ? new FeeRefusedError(`fee_mark_${problem}`)
    : new FeeRefusedError(
        `fee_mark_${problem}`,
        400,
        problem === 'reason_required' ? 'reason' : problem === 'amount_required' ? 'amount' : field,
      );

/** Тексты системы для отчётов и задач месяца: «{month} без обслуживания», «{month} снова с обслуживанием». */
export interface FeeOffTexts {
  reportOff: string;
  reportBack: string;
  taskOff: string;
}

/** Что сделала отметка «Без обслуживания»: месяцев изменено, отчёты, задачи, долг. */
export interface FeeOffResult {
  changed: number;
  notRequired: number;
  cancelled: number;
  restored: number;
  debtDelta: Tyiyn;
  /** Отчёты, которые стали «Не требуется», по порядку периодов. */
  reportIds: string[];
  /** Удалённые отчёты «К сдаче» без движения и сколько можно было удалить. */
  deletedIds: string[];
  droppable: number;
}

/** Отказ «только посчитать»: откатывает точку сохранения `previewFeeOff`. */
class FeeOffPreview extends Error {
  constructor(readonly result: FeeOffResult) {
    super('fee_off_preview');
  }
}

/**
 * Окно «Без обслуживания в этом месяце» до «Сохранить» (прототип v202 `feeOffDlg`: «Отчётов получат
 * «Не требуется»: N (ЕН 11.2026, …); регулярных задач отменится: N»): та же запись `markFeeOff` в точке
 * сохранения, которая откатывается, — счёт тот же, что при «Сохранить». Причина не обязательна.
 */
export async function previewFeeOff(
  tx: Tx,
  contractorId: string,
  input: Parameters<typeof markFeeOff>[2],
  ctx: { today: IsoDate; scope: SQL | undefined; texts: FeeOffTexts },
): Promise<FeeOffResult> {
  try {
    await tx.transaction(async (sp) => {
      throw new FeeOffPreview(await markFeeOff(sp, contractorId, input, { ...ctx, preview: true }));
    });
  } catch (e) {
    if (e instanceof FeeOffPreview) return e.result;
    throw e;
  }
  /* c8 ignore next */
  throw new Error('previewFeeOff: точка сохранения не откатилась');
}

/**
 * «ЕН 11.2026» — вид кратко и период отчётов по порядку `ids`, только тех, что сотрудник видит: `scope` —
 * область над отчётом и его контрагентом (`reportScope`), `false` — права «Просматривать отчёты» нет, названий
 * нет (число отчётов окно берёт из `notRequired`; защита строже прототипа `feeOffDlg`, docs/decisions.md п. О-91).
 */
export async function feeOffReportLabels(
  tx: Tx,
  ids: readonly string[],
  t: Translate,
  scope: SQL | undefined | false,
): Promise<string[]> {
  if (ids.length === 0 || scope === false) return [];
  const rows = await tx
    .select({
      id: reportsTable.id,
      short: titleWithPlace(reportTypes.shortName, reportsTable.placeId),
      period: reportsTable.period,
      periodStart: reportsTable.periodStart,
      eventDate: reportsTable.eventDate,
      termDays: reportsTable.termDays,
    })
    .from(reportsTable)
    .innerJoin(reportTypes, eq(reportTypes.code, reportsTable.reportTypeCode))
    .innerJoin(contractors, eq(contractors.id, reportsTable.contractorId))
    .where(and(inArray(reportsTable.id, [...ids]), scope));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    return r
      ? [
          `${r.short} ${periodLabel({ period: r.period, start: r.periodStart, event: r.eventDate, days: r.termDays }, t)}`,
        ]
      : [];
  });
}

/** Отметка месяца для вкладки: кто и когда поставил, причина, начисление по ставке, версия. */
export interface FeeMarkInfo {
  month: YearMonth;
  kind: FeeMonthMark['kind'];
  by: string | null;
  at: Date;
  reason: string;
  rate: Tyiyn | null;
  version: number;
}

/** Отметки месяцев контрагента с автором (подсказка «Отметил …, причина …» и «своя сумма» прототипа). */
export async function feeMarksOf(tx: Tx, contractorId: string): Promise<FeeMarkInfo[]> {
  const rows = await tx
    .select({
      month: contractorFeeMonths.month,
      kind: contractorFeeMonths.kind,
      by: employees.shortName,
      at: sql<Date>`coalesce(${contractorFeeMonths.updatedAt}, ${contractorFeeMonths.createdAt})`,
      reason: contractorFeeMonths.reason,
      rate: contractorFeeMonths.rateAmount,
      version: contractorFeeMonths.version,
    })
    .from(contractorFeeMonths)
    .leftJoin(
      employees,
      eq(
        employees.userId,
        sql`coalesce(${contractorFeeMonths.updatedBy}, ${contractorFeeMonths.createdBy})`,
      ),
    )
    .where(eq(contractorFeeMonths.contractorId, contractorId))
    .orderBy(asc(contractorFeeMonths.month));
  return rows.map((r) => ({
    ...r,
    month: monthOfDate(r.month),
    kind: r.kind as FeeMonthMark['kind'],
    at: new Date(r.at),
  }));
}

/**
 * «Без обслуживания в этом месяце», «Вернуть обслуживание за этот месяц» и «Месяцы без обслуживания»
 * (доработки 10.12.2026, блок 3, пункт 1; прототип v202 `feeOffDlg`, `feeOffListDlg`, `feeOffApply`): месяц
 * без начисления, отчётов и задач, статус контрагента остаётся «Обслуживается». Поставить — вместо своей
 * суммы; оплата за месяц не удаляется, а становится авансом. Отчёты месяца — «Не требуется» от системы,
 * открытые задачи регулярных повторов месяца — «Отменена»; снять — «Не требуется» системы снова «К сдаче»,
 * недостающие отчёты досоздаются, отменённые задачи не восстанавливаются. Досчитанное задним числом получает
 * срок «ближайший день оплаты» (блок 2, пункт 6). Месяцы в нужном состоянии пропускаются: повторное
 * «Сохранить» ничего не меняет.
 */
export async function markFeeOff(
  tx: Tx,
  contractorId: string,
  input: {
    months: readonly { month: YearMonth; on: boolean }[];
    reason: string;
    /** Галочки «Отчёты этого месяца» новых отметок (доработки 11.12.2026, отчёты месяца без обслуживания). */
    reports?: boolean;
    drop?: boolean;
  },
  ctx: {
    today: IsoDate;
    scope: SQL | undefined;
    texts: FeeOffTexts;
    preview?: boolean;
    bulk?: boolean;
  },
): Promise<FeeOffResult> {
  const withReports = input.reports === false;
  const drop = !withReports && input.drop === true;
  const { subject, payments } = await lockFeeSubject(tx, contractorId, ctx.scope);
  // Расчёт до «Сохранить» откатывается: причина ему не нужна, а база без неё строку не примет.
  const reason = feeMarkReason(input.reason) || (ctx.preview ? '-' : '');
  for (const m of input.months) {
    const marked = feeMarkAt(subject, m.month)?.kind === 'off';
    // Уже в нужном состоянии — не отказ: окно открыли до чужого «Сохранить» с тем же.
    if (marked === m.on) continue;
    const problem = feeOffProblem(subject, { month: m.month, on: m.on, reason }, ctx.today);
    if (problem) throw markRefusal(problem);
  }
  if (!reason) throw markRefusal('reason_required');
  const changes = input.months.filter(
    (m, i, all) =>
      all.findIndex((x) => x.month === m.month) === i &&
      (feeMarkAt(subject, m.month)?.kind === 'off') !== m.on,
  );
  await assertMonthOpen(tx, { section: 'fee', dates: changes.map((m) => m.month) });
  if (changes.length === 0)
    return {
      changed: 0,
      notRequired: 0,
      cancelled: 0,
      restored: 0,
      debtDelta: 0,
      reportIds: [],
      deletedIds: [],
      droppable: 0,
    };
  const impact = feeImpact(
    subject,
    changes.map((m) => ({ type: 'off', month: m.month, on: m.on })),
    payments,
    ctx.today,
  );
  for (const m of changes) {
    const month = dateOfMonth(m.month);
    const where = and(
      eq(contractorFeeMonths.contractorId, contractorId),
      eq(contractorFeeMonths.month, month),
    );
    if (!m.on) {
      await tx.delete(contractorFeeMonths).where(and(where, eq(contractorFeeMonths.kind, 'off')));
      continue;
    }
    // Своя сумма месяца уступает «Без обслуживания» (прототип `feeOffApply`: `delete c.feeOwn[m]`).
    await tx.delete(contractorFeeMonths).where(where);
    await tx.insert(contractorFeeMonths).values({
      orgId: sql`app.current_org_id()`,
      contractorId,
      month,
      kind: 'off',
      reason,
      withReports,
      createdBy: sql`app.current_user_id()`,
    });
  }
  await tx
    .update(contractors)
    .set({ updatedAt: sql`now()`, updatedBy: sql`app.current_user_id()` })
    .where(eq(contractors.id, contractorId));
  await saveFeeLate(tx, contractorId, subject.late ?? [], impact.after.late ?? []);
  const reports = subject.oneOff
    ? { notRequired: 0, restored: 0, offIds: [], deletedIds: [], droppable: 0 }
    : await applyFeeOffToReports(tx, contractorId, changes, {
        today: ctx.today,
        texts: { off: ctx.texts.reportOff, back: ctx.texts.reportBack },
        reports: !withReports,
        drop,
      });
  const deletedIds = reports.deletedIds ?? [];
  const cancelled = await cancelOffMonthTasks(
    tx,
    contractorId,
    changes.filter((m) => m.on).map((m) => m.month),
    (month) => ctx.texts.taskOff.replace('{month}', monthLabel(month)),
  );
  await writeHistory(tx, {
    entity: 'contractor',
    entityId: contractorId,
    action: 'update',
    changes: [
      {
        field: 'feeOff',
        to: {
          on: changes.filter((m) => m.on).map((m) => m.month),
          off: changes.filter((m) => !m.on).map((m) => m.month),
          notRequired: reports.notRequired,
          cancelled,
          restored: reports.restored,
          ...(deletedIds.length ? { deleted: deletedIds.length } : {}),
          ...(withReports && changes.some((m) => m.on) ? { withReports: true } : {}),
        },
      },
      { field: 'feeDebt', from: impact.debtBefore, to: impact.debtAfter },
      ...bulkMark(ctx.bulk),
    ],
    reason,
    contractorId,
  });
  return {
    changed: changes.length,
    notRequired: reports.notRequired,
    cancelled,
    restored: reports.restored,
    debtDelta: impact.debtAfter - impact.debtBefore,
    reportIds: reports.offIds,
    deletedIds,
    droppable: reports.droppable ?? 0,
  };
}

/**
 * «Своя сумма за этот месяц» и «Вернуть сумму по ставке» (доработки 10.12.2026, блок 3, пункт 2; прототип v202
 * `feeOwnDlg`): начисление месяца равно своей сумме (0 — за месяц не платит, а отчёты сдаём), смена ставки
 * месяц не пересчитывает; записанные оплаты не меняются — излишек становится авансом, недостающее — долгом.
 * `amount` null — сумма снова по ставке. `version` — версия своей суммы месяца, которую видело окно (null —
 * её не было): не совпала — 409 «запись изменена»; не передана — без проверки («Изменить параметры» у
 * выбранных считает по данным под блокировкой).
 */
export async function markFeeOwn(
  tx: Tx,
  contractorId: string,
  input: { month: YearMonth; amount: Tyiyn | null; reason: string; version?: number | null },
  ctx: { today: IsoDate; scope: SQL | undefined; bulk?: boolean },
): Promise<{ changed: boolean; debtDelta: Tyiyn }> {
  const { subject, payments } = await lockFeeSubject(tx, contractorId, ctx.scope);
  await assertMonthOpen(tx, { section: 'fee', dates: [input.month] });
  const reason = feeMarkReason(input.reason);
  const rate = input.amount === null;
  const [existing] = await tx
    .select({
      id: contractorFeeMonths.id,
      kind: contractorFeeMonths.kind,
      amount: contractorFeeMonths.amount,
      version: contractorFeeMonths.version,
    })
    .from(contractorFeeMonths)
    .where(
      and(
        eq(contractorFeeMonths.contractorId, contractorId),
        eq(contractorFeeMonths.month, dateOfMonth(input.month)),
      ),
    );
  const own = existing?.kind === 'own' ? existing : null;
  if (input.version !== undefined && (own?.version ?? null) !== input.version)
    throw new RecordChangedError(
      'contractor_fee_month',
      own?.id ?? contractorId,
      own?.version ?? 0,
    );
  const problem = feeOwnProblem(
    subject,
    { month: input.month, amount: input.amount, rate, reason },
    ctx.today,
  );
  if (problem) throw markRefusal(problem);
  if (!rate && own?.amount === input.amount) return { changed: false, debtDelta: 0 };
  // Начисление по ставке без своей суммы — подсказка «По ставке: …» и история.
  const byRate = feeCharge(
    { ...subject, marks: (subject.marks ?? []).filter((m) => m.month !== input.month) },
    input.month,
  );
  const impact = feeImpact(
    subject,
    [{ type: 'own', month: input.month, amount: input.amount }],
    payments,
    ctx.today,
  );
  if (rate) await tx.delete(contractorFeeMonths).where(eq(contractorFeeMonths.id, own!.id));
  else if (own)
    await tx
      .update(contractorFeeMonths)
      .set({
        amount: input.amount,
        rateAmount: byRate,
        reason,
        updatedBy: sql`app.current_user_id()`,
        updatedAt: sql`now()`,
        version: sql`${contractorFeeMonths.version} + 1`,
      })
      .where(eq(contractorFeeMonths.id, own.id));
  else
    await tx.insert(contractorFeeMonths).values({
      orgId: sql`app.current_org_id()`,
      contractorId,
      month: dateOfMonth(input.month),
      kind: 'own',
      amount: input.amount,
      rateAmount: byRate,
      reason,
      createdBy: sql`app.current_user_id()`,
    });
  await tx
    .update(contractors)
    .set({ updatedAt: sql`now()`, updatedBy: sql`app.current_user_id()` })
    .where(eq(contractors.id, contractorId));
  await saveFeeLate(tx, contractorId, subject.late ?? [], impact.after.late ?? []);
  await writeHistory(tx, {
    entity: 'contractor',
    entityId: contractorId,
    action: 'update',
    changes: [
      {
        field: 'feeOwn',
        from: own ? { month: input.month, amount: own.amount } : null,
        to: { month: input.month, amount: input.amount, rate: byRate },
      },
      { field: 'feeDebt', from: impact.debtBefore, to: impact.debtAfter },
      ...bulkMark(ctx.bulk),
    ],
    reason,
    contractorId,
  });
  return { changed: true, debtDelta: impact.debtAfter - impact.debtBefore };
}

/**
 * «Первый неполный месяц» из окна «Изменить параметры» у выбранных (доработки 10.12.2026, блок 1, пункт 4;
 * прототип v202 `cpFeeDefs` `first`): правило контрагента; досчитанное за месяц, чей срок оплаты прошёл, получает
 * срок «ближайший день оплаты», в истории — «было → стало» и долг. Кому правило можно менять, решает
 * `cpFeeParamSkip`. То же правило — без изменений.
 */
export async function setFeeFirstMonth(
  tx: Tx,
  contractorId: string,
  mode: FirstMonthMode,
  ctx: { today: IsoDate; scope: SQL | undefined; bulk?: boolean; reason?: string },
): Promise<boolean> {
  const { subject, payments } = await lockFeeSubject(tx, contractorId, ctx.scope);
  if (subject.firstMonth === mode) return false;
  await assertMonthOpen(tx, { section: 'fee', dates: [subject.start] });
  const impact = feeImpact(subject, [{ type: 'firstMonth', mode }], payments, ctx.today);
  await updateWithHistory(tx, {
    table: contractors,
    entity: 'contractor',
    id: contractorId,
    version: subject.version,
    patch: { firstMonthMode: mode },
    contractorId,
    changes: [
      ...(impact.debtAfter !== impact.debtBefore
        ? [{ field: 'feeDebt', from: impact.debtBefore, to: impact.debtAfter }]
        : []),
      ...bulkMark(ctx.bulk),
    ],
    // Причина окна (прототип `cpParamsDlg`: «… . Причина: …» у строки денег).
    ...(ctx.reason ? { reason: ctx.reason } : {}),
  });
  await saveFeeLate(tx, contractorId, subject.late ?? [], impact.after.late ?? []);
  return true;
}

/* ───────────── «Изменить ставку обслуживания» (прототип v86 `tariffEditDlg`) ───────────── */

export interface TariffEditInput {
  amount: Tyiyn;
  period: TariffPeriod;
  from: YearMonth;
  /** Правило первого неполного месяца — только у первой ставки, у которой это поле есть в окне. */
  firstMonth?: FirstMonthMode;
  /** false — снять галочку «Начислять и за месяцы до заведения» (первая ставка, блок 2, пункт 3). */
  fromStart?: boolean;
  reason: string;
  version: number;
}

interface TariffEntryRow extends TariffEntry {
  version: number;
}

/**
 * Журнал контрагента и запись, которую правят: контрагент заблокирован, он не разовый и не в архиве
 * (кнопки «Изменить ставку» у архивного в прототипе нет), запись — его и той же версии, что в окне.
 */
async function lockTariff(
  tx: Tx,
  contractorId: string,
  tariffId: string,
  version: number,
  scope: SQL | undefined,
) {
  const { subject, payments } = await lockFeeSubject(tx, contractorId, scope);
  if (subject.oneOff) throw new FeeRefusedError('tariff_oneoff');
  if (subject.archived) throw new FeeRefusedError('tariff_archived');
  const rows = UUID.test(tariffId)
    ? await tx
        .select({
          id: contractorTariffs.id,
          amount: contractorTariffs.amount,
          period: contractorTariffs.period,
          validFrom: contractorTariffs.validFrom,
          version: contractorTariffs.version,
        })
        .from(contractorTariffs)
        .where(eq(contractorTariffs.contractorId, contractorId))
    : [];
  const journal: TariffEntryRow[] = rows.map((r) => ({
    id: r.id,
    amount: r.amount,
    period: r.period as TariffPeriod,
    from: monthOfDate(r.validFrom),
    version: r.version,
  }));
  const tariff = journal.find((r) => r.id === tariffId);
  if (!tariff) throw new FeeRefusedError('tariff_not_found', 404);
  if (tariff.version !== version)
    throw new RecordChangedError('contractor_tariff', tariffId, tariff.version);
  return { subject, payments, journal, tariff };
}

const tariffHistoryValue = (t: Tariff, firstMonth?: FirstMonthMode) => ({
  amount: t.amount,
  period: t.period,
  validFrom: dateOfMonth(t.from),
  ...(firstMonth ? { firstMonth } : {}),
});

/**
 * «Сохранить» в окне «Изменить ставку» (прототип `tariffEditDlg`): сумма, периодичность, месяц и — у
 * первой ставки неполного месяца — правило первого месяца; причина обязательна. Начисления считаются
 * из журнала, поэтому пересчитываются сами; оплаты не меняются. Правка без изменений ничего не пишет.
 * Ответ — на сколько изменился долг за обслуживание (для сообщения «долг вырос / уменьшился на …»).
 */
export async function editTariff(
  tx: Tx,
  contractorId: string,
  tariffId: string,
  input: TariffEditInput,
  ctx: { today: IsoDate; scope: SQL | undefined },
): Promise<{ changed: boolean; debtDelta: Tyiyn }> {
  const { subject, payments, journal, tariff } = await lockTariff(
    tx,
    contractorId,
    tariffId,
    input.version,
    ctx.scope,
  );
  const withFirst = firstMonthEditable(journal, tariff, subject.start);
  if (input.firstMonth !== undefined && !withFirst && input.firstMonth !== subject.firstMonth)
    throw new FeeRefusedError('tariff_edit_first_month', 400, 'firstMonth');
  // Галочку «Начислять и за месяцы до заведения» снимают только у первой ставки (блок 2, пункт 3).
  const withFromStart = fromStartEditable(journal, tariff, subject.fromStart);
  if (input.fromStart === false && subject.fromStart && !withFromStart)
    throw new FeeRefusedError('tariff_from_start_first', 400, 'fromStart');
  const reason = input.reason.trim().slice(0, OP_REASON_MAX);
  const edit = {
    amount: input.amount,
    period: input.period,
    from: input.from,
    firstMonth: withFirst ? input.firstMonth : undefined,
    fromStart: withFromStart ? input.fromStart : undefined,
    reason,
  };
  const problems = tariffEditProblems(journal, tariff, edit, subject.start);
  for (const field of ['amount', 'from', 'reason'] as const) {
    const problem = problems[field];
    if (!problem) continue;
    throw new FeeRefusedError(
      `tariff_${problem}`,
      400,
      field,
      problem === 'edit_before_start' ? { month: monthLabel(monthOf(subject.start)) } : undefined,
    );
  }
  const changes = tariffEditChanges(tariff, edit, subject.firstMonth, subject.fromStart);
  if (!changes.length) return { changed: false, debtDelta: 0 };
  (await monthLock(tx)).assertFrom('fee', input.from < tariff.from ? input.from : tariff.from);
  const firstMonth = changes.includes('firstMonth') ? edit.firstMonth! : subject.firstMonth;
  const dropFromStart = changes.includes('fromStart');
  const tariffChanged = changes.some((c) => c === 'amount' || c === 'period' || c === 'from');
  if (tariffChanged)
    await tx
      .update(contractorTariffs)
      .set({
        amount: edit.amount,
        period: edit.period,
        validFrom: dateOfMonth(edit.from),
        editedBy: sql`app.current_user_id()`,
        editedAt: sql`now()`,
        editReason: reason,
        version: sql`${contractorTariffs.version} + 1`,
      })
      .where(eq(contractorTariffs.id, tariffId));
  // Правка ставки — правка контрагента: «изменён» и «кем» обновляются (прототип `cp.upd`, `cp.updBy`).
  // Правило первого месяца и галочка — поля контрагента: с ними растёт и версия, чтобы открытое «Изменить»
  // не сохранило устаревшую карточку поверх.
  const ownField = firstMonth !== subject.firstMonth || dropFromStart;
  await tx
    .update(contractors)
    .set({
      ...(firstMonth !== subject.firstMonth ? { firstMonthMode: firstMonth } : {}),
      ...(dropFromStart ? { feeFromStart: false } : {}),
      ...(ownField ? { version: sql`${contractors.version} + 1` } : {}),
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(eq(contractors.id, contractorId));
  const impact = feeImpact(
    subject,
    [
      {
        type: 'tariffEdit',
        was: tariff.from,
        amount: edit.amount,
        period: edit.period,
        from: edit.from,
      },
      { type: 'firstMonth', mode: firstMonth },
      ...(dropFromStart ? [{ type: 'fromStart' as const, on: false }] : []),
    ],
    payments,
    ctx.today,
  );
  await saveFeeLate(tx, contractorId, subject.late ?? [], impact.after.late ?? []);
  await writeHistory(tx, {
    entity: 'contractor',
    entityId: contractorId,
    action: 'update',
    changes: [
      {
        field: 'tariffEdited',
        from: tariffHistoryValue(tariff, withFirst ? subject.firstMonth : undefined),
        to: tariffHistoryValue(
          { amount: edit.amount, period: edit.period, from: edit.from },
          withFirst ? firstMonth : undefined,
        ),
      },
      ...(dropFromStart
        ? [{ field: 'feeFromStart', from: dateOfMonth(monthOf(subject.start)), to: false }]
        : []),
      { field: 'feeDebt', from: impact.debtBefore, to: impact.debtAfter },
    ],
    reason,
    contractorId,
  });
  return { changed: true, debtDelta: impact.debtAfter - impact.debtBefore };
}

/** Записи журнала тарифов контрагентов с номером и версией; область проверяет вызывающий. */
export async function tariffEntriesOf(
  tx: Tx,
  contractorIds: readonly string[],
): Promise<(TariffEntryRow & { contractorId: string })[]> {
  if (!contractorIds.length) return [];
  const rows = await tx
    .select({
      id: contractorTariffs.id,
      contractorId: contractorTariffs.contractorId,
      amount: contractorTariffs.amount,
      period: contractorTariffs.period,
      validFrom: contractorTariffs.validFrom,
      version: contractorTariffs.version,
    })
    .from(contractorTariffs)
    .where(inArray(contractorTariffs.contractorId, [...contractorIds]));
  return rows.map(({ validFrom, period, ...r }) => ({
    ...r,
    period: period as TariffPeriod,
    from: monthOfDate(validFrom),
  }));
}

/**
 * Убрать ставку, которую внёс ИИ («Отменить изменение», версия 222, П3; прототип v222 `AI_ROW.cp_fee.back`): и
 * уже начавшую действовать. Начисления считаются снова, досчитанное задним числом убирается, в истории — долг
 * «было → стало». Записанные оплаты не меняются.
 */
export async function withdrawTariff(
  tx: Tx,
  contractorId: string,
  tariffId: string,
  input: { reason: string; version: number },
  ctx: { today: IsoDate; scope: SQL | undefined },
): Promise<void> {
  const { subject, payments, tariff } = await lockTariff(
    tx,
    contractorId,
    tariffId,
    input.version,
    ctx.scope,
  );
  (await monthLock(tx)).assertFrom('fee', tariff.from);
  const impact = feeImpact(
    subject,
    [{ type: 'tariffDrop', from: tariff.from }],
    payments,
    ctx.today,
  );
  await tx.delete(contractorTariffs).where(eq(contractorTariffs.id, tariffId));
  await tx
    .update(contractors)
    .set({ updatedAt: sql`now()`, updatedBy: sql`app.current_user_id()` })
    .where(eq(contractors.id, contractorId));
  await saveFeeLate(tx, contractorId, subject.late ?? [], impact.after.late ?? []);
  await writeHistory(tx, {
    entity: 'contractor',
    entityId: contractorId,
    action: 'update',
    changes: [
      { field: 'tariffDeleted', from: tariffHistoryValue(tariff) },
      { field: 'feeDebt', from: impact.debtBefore, to: impact.debtAfter },
    ],
    reason: input.reason.trim().slice(0, OP_REASON_MAX),
    contractorId,
  });
}

/**
 * «Удалить ставку» (прототип `tariffEditDlg`, `te-del`): только ставку, которая ещё не начала
 * действовать, и не единственную; причина обязательна, удаление — в истории контрагента.
 */
export async function deleteTariff(
  tx: Tx,
  contractorId: string,
  tariffId: string,
  input: { reason: string; version: number },
  ctx: { today: IsoDate; scope: SQL | undefined },
): Promise<void> {
  const { journal, tariff } = await lockTariff(
    tx,
    contractorId,
    tariffId,
    input.version,
    ctx.scope,
  );
  (await monthLock(tx)).assertFrom('fee', tariff.from);
  const reason = input.reason.trim().slice(0, OP_REASON_MAX);
  if (!reason) throw new FeeRefusedError('tariff_edit_reason_required', 400, 'reason');
  if (!tariffDeletable(journal, tariff, ctx.today))
    throw new FeeRefusedError(journal.length > 1 ? 'tariff_delete_started' : 'tariff_delete_last');
  await tx.delete(contractorTariffs).where(eq(contractorTariffs.id, tariffId));
  await tx
    .update(contractors)
    .set({ updatedAt: sql`now()`, updatedBy: sql`app.current_user_id()` })
    .where(eq(contractors.id, contractorId));
  await writeHistory(tx, {
    entity: 'contractor',
    entityId: contractorId,
    action: 'update',
    changes: [{ field: 'tariffDeleted', from: tariffHistoryValue(tariff) }],
    reason,
    contractorId,
  });
}

/** Окно «Принять оплату за обслуживание»: строки месяцев, сумма и распределение по умолчанию. */
export async function feePaymentFormOf(
  tx: Tx,
  contractorId: string,
  o: { today: IsoDate; scope: SQL | undefined },
): Promise<{ subject: FeeSubject; fees: ContractorFees; form: FeePaymentForm } | null> {
  const found = await feeSubject(tx, contractorId, o.scope);
  if (!found) return null;
  const fees = contractorFees(found.subject, found.payments, o.today);
  return {
    subject: found.subject,
    fees,
    form: feePaymentForm(
      found.subject,
      found.payments,
      fees.debt,
      o.today,
      null,
      found.subject.archived,
    ),
  };
}

/** Ввод окна «Принять оплату за обслуживание». */
export interface FeePaymentInput {
  amount: Tyiyn;
  date: IsoDate;
  /** `acc:<номер счёта>`, `org` или `owner` — из `feeToOptions`. */
  to: string;
  allocation: Allocation;
  note: string;
  /** Ключ повтора от окна (аудит 06.12, Н-4): повтор с ним отвечает первой записью. */
  requestKey?: string | null;
}

/**
 * «Принять оплату» (прототип `feePayDlg`, ТЗ «Принять оплату за обслуживание»): у контрагента есть
 * начисления, он не разовый и не в архиве; сумма больше 0, строки — неоплаченные месяцы, каждая не
 * больше долга за месяц, сумма строк не больше суммы (остальное — аванс), дата не позже сегодня; деньги —
 * только организации (её счёт для обслуживания или владельцу). В истории — «Оплата за обслуживание …».
 */
export async function createFeePayment(
  tx: Tx,
  contractorId: string,
  input: FeePaymentInput,
  ctx: {
    today: IsoDate;
    scope: SQL | undefined;
    t: Translate;
    /** Перенос от другого контрагента (версия 223, П7): счёт — как был, даже если его уже нет в списке. */
    moved?: Pick<typeof feePayments.$inferSelect, 'id' | 'toKind' | 'toAccountId' | 'toLabel'>;
  },
): Promise<{ id: string }> {
  const { subject, payments } = await lockFeeSubject(tx, contractorId, ctx.scope);
  // Повтор по ключу (Н-4) — под той же блокировкой контрагента.
  if (input.requestKey) {
    const again = await feePaymentReplay(tx, contractorId, input.requestKey, input);
    if (again) return again;
  }
  await assertMonthOpen(tx, { section: 'fee', dates: [input.date] });
  const fees = contractorFees(subject, payments, ctx.today);
  if (!canAcceptFeePayment(subject.archived, fees)) {
    throw new FeeRefusedError('fee_not_accepted');
  }
  const form = feePaymentForm(subject, payments, fees.debt, ctx.today);
  const allocation = savedAllocation(input.allocation);
  if (new Set(allocation.map((x) => x.month)).size !== allocation.length) {
    throw new FeeRefusedError('fee_month_invalid', 400, 'allocation');
  }
  const open = new Set(form.months.map((m) => m.month));
  if (allocation.some((x) => !open.has(x.month))) {
    throw new FeeRefusedError('fee_month_invalid', 400, 'allocation');
  }
  // В архиве — не больше долга (версия 223, П1): под той же блокировкой контрагента, аванса не остаётся.
  assertArchivedLimit(archivedFeeLimit(subject.archived, fees), input.amount);
  if (subject.archived && input.amount > allocation.reduce((a, x) => a + x.amount, 0))
    throw new FeeRefusedError('fee_archived_rest', 400, 'amount');
  const problem = feePaymentProblem(form.months, input.amount, allocation, input.date, ctx.today);
  if (problem) {
    throw new FeeRefusedError(
      feePaymentErrorCode(problem.problem),
      400,
      problem.field === 'date'
        ? 'date'
        : problem.problem === 'row_over_debt'
          ? 'allocation'
          : 'amount',
      problem.over !== undefined ? { amount: formatSomWithUnit(problem.over) } : undefined,
    );
  }
  const to = ctx.moved ?? (await feeToOf(tx, input.to, ctx.t));
  const [row] = await tx
    .insert(feePayments)
    .values({
      contractorId,
      amount: input.amount,
      paidOn: input.date,
      toKind: to.toKind,
      toAccountId: to.toAccountId,
      toLabel: to.toLabel,
      movedFromId: ctx.moved?.id ?? null,
      note: input.note.trim().slice(0, MONEY_NOTE_MAX),
      requestKey: input.requestKey ?? null,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .returning({ id: feePayments.id });
  await insertAllocations(tx, row!.id, allocation);
  await writeHistory(tx, {
    entity: 'fee_payment',
    entityId: row!.id,
    action: 'create',
    changes: [
      { field: 'amount', to: input.amount },
      { field: 'paidOn', to: input.date },
      { field: 'allocation', to: allocation.map((x) => ({ month: x.month, amount: x.amount })) },
      { field: 'to', to: to.toLabel },
    ],
    contractorId,
  });
  return { id: row!.id };
}

/** «Куда» оплаты по ключу из `feeToOptions`; такого счёта нет — отказ. */
async function feeToOf(tx: Tx, key: string, t: Translate) {
  const to = (await feeToOptions(tx, t)).find((x) => x.key === key);
  if (!to) throw new FeeRefusedError('fee_to_invalid', 400, 'to');
  const toKind: FeeToKind = to.key === 'owner' ? 'owner' : 'org';
  return {
    toKind,
    toAccountId: to.key.startsWith('acc:') ? to.key.slice(4) : null,
    toLabel: to.label,
  };
}

/** Сумма оплаты от контрагента в архиве — не больше долга; `limit` null — предела нет. */
export function assertArchivedLimit(limit: Tyiyn | null, amount: Tyiyn): void {
  if (limit !== null && amount > limit)
    throw new FeeRefusedError('fee_archived_over', 400, 'amount', {
      amount: formatSomWithUnit(limit),
    });
}

/**
 * Правка, удаление и перенос денег клиента не оставляют возвращённый аванс без покрытия (версия 223, П8):
 * `short` считают до правки (`feeShort`), после неё он не должен вырасти — иначе правка отменяется целиком.
 */
export async function feeShort(tx: Tx, contractorId: string, today: IsoDate): Promise<Tyiyn> {
  const found = await feeSubject(tx, contractorId, undefined);
  return found ? contractorFees(found.subject, found.payments, today).short : 0;
}

export async function assertRefundCovered(
  tx: Tx,
  contractorId: string,
  today: IsoDate,
  before: Tyiyn,
): Promise<void> {
  const over = (await feeShort(tx, contractorId, today)) - before;
  if (over > 0)
    throw new FeeRefusedError('fee_refund_spent', 409, 'amount', {
      amount: formatSomWithUnit(over),
    });
}

/* ───────────── «Вернуть аванс» (версия 223, П8) ───────────── */

/** Счёт окна «Вернуть аванс» и сколько за обслуживание на нём осталось по всей организации. */
export interface FeeRefundAccount extends FeeToOption {
  amount: Tyiyn;
}

const accountKeyOf = (p: { toKind: string; toAccountId: string | null }) =>
  p.toKind === 'owner' ? 'owner' : p.toAccountId ? `acc:${p.toAccountId}` : 'org';

/**
 * «С какого счёта» (версия 223, П8; прототип feeBackDlg, `feeAccBal`): счета приёма оплаты и те, куда уже
 * платил этот контрагент; остаток — оплаты за обслуживание всей организации на этот счёт за вычетом возвратов.
 * `current` — счёт последней оплаты контрагента. `except` — изменяемый возврат: его сумма не вычитается, а его
 * счёт — текущий.
 */
export async function feeRefundAccounts(
  tx: Tx,
  contractorId: string,
  t: Translate,
  except?: string,
): Promise<{ accounts: FeeRefundAccount[]; current: string }> {
  const options = await feeToOptions(tx, t);
  const own = await tx
    .select({
      id: feePayments.id,
      back: feePayments.back,
      toKind: feePayments.toKind,
      toAccountId: feePayments.toAccountId,
      label: feePayments.toLabel,
    })
    .from(feePayments)
    .where(and(eq(feePayments.contractorId, contractorId), isNull(feePayments.deletedAt)))
    .orderBy(desc(feePayments.paidOn), desc(feePayments.createdAt), desc(feePayments.id));
  const list: FeeToOption[] = [...options];
  for (const p of own) {
    const key = accountKeyOf(p);
    if ((p.back && p.id !== except) || list.some((a) => a.key === key)) continue;
    list.unshift({ key, label: p.label, main: false });
  }
  const sums = await tx
    .select({
      toKind: feePayments.toKind,
      toAccountId: feePayments.toAccountId,
      amount: sql<string>`sum(case when ${feePayments.back} then -${feePayments.amount} else ${feePayments.amount} end)`,
    })
    .from(feePayments)
    .where(
      and(isNull(feePayments.deletedAt), except ? sql`${feePayments.id} <> ${except}` : undefined),
    )
    .groupBy(feePayments.toKind, feePayments.toAccountId);
  const left = new Map(sums.map((x) => [accountKeyOf(x), Number(x.amount)]));
  const last = own.find((p) => (except ? p.id === except : !p.back));
  return {
    accounts: list.map((a) => ({ ...a, amount: Math.max(0, left.get(a.key) ?? 0) })),
    current: last ? accountKeyOf(last) : (list[0]?.key ?? 'org'),
  };
}

/** Ввод окна «Вернуть аванс»: `reason` — причина возврата, остаётся в записи. */
export interface FeeRefundInput {
  amount: Tyiyn;
  date: IsoDate;
  from: string;
  reason: string;
  requestKey?: string | null;
}

/**
 * Проверки возврата аванса — общие для нового и правки; возвращает счёт. `dateWas` — прежняя дата возврата: её
 * месяц проверяет замок операции, а не форма.
 */
export async function checkFeeRefund(
  tx: Tx,
  input: Pick<FeeRefundInput, 'amount' | 'date' | 'from'>,
  o: {
    advance: Tyiyn;
    accounts: readonly FeeRefundAccount[];
    today: IsoDate;
    dateWas?: IsoDate;
  },
): Promise<FeeRefundAccount> {
  const problem = feeRefundProblem(input.amount, o.advance, input.date, o.today);
  if (problem === 'refund_over')
    throw new FeeRefusedError('fee_refund_over', 400, 'amount', {
      amount: formatSomWithUnit(o.advance),
    });
  if (problem)
    throw new FeeRefusedError(
      `fee_${problem}`,
      400,
      problem === 'amount_required' ? 'amount' : 'date',
    );
  if (input.date !== o.dateWas && (await monthClosed(tx, input.date)))
    throw new FeeRefusedError('fee_refund_month_closed', 400, 'date');
  const account = o.accounts.find((a) => a.key === input.from);
  if (!account) throw new FeeRefusedError('fee_refund_from_invalid', 400, 'from');
  if (input.amount > account.amount)
    throw new FeeRefusedError('fee_refund_from_over', 400, 'from', {
      amount: formatSomWithUnit(account.amount),
    });
  return account;
}

/** Возвраты с общих счетов обслуживания — по очереди: остаток счёта считается по всем контрагентам. */
export const lockFeeAccounts = (tx: Tx) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('fee_refund:' || app.current_org_id()::text, 0))`,
  );

/** Окно «Вернуть аванс»: аванс и счета; null — нет такого контрагента в области. */
export async function feeRefundForm(
  tx: Tx,
  contractorId: string,
  o: { today: IsoDate; scope: SQL | undefined; t: Translate },
): Promise<{
  subject: FeeSubject;
  advance: Tyiyn;
  accounts: FeeRefundAccount[];
  current: string;
} | null> {
  const found = await feeSubject(tx, contractorId, o.scope);
  if (!found) return null;
  const { advance } = contractorFees(found.subject, found.payments, o.today);
  return { subject: found.subject, advance, ...(await feeRefundAccounts(tx, contractorId, o.t)) };
}

/**
 * «Вернуть аванс» (версия 223, П8): и у контрагента в архиве; не больше аванса и не больше
 * остатка за обслуживание на выбранном счёте; причина обязательна. Запись — оплата с `back` и положительной суммой: аванс и выручка
 * уменьшаются на дате возврата.
 */
export async function createFeeRefund(
  tx: Tx,
  contractorId: string,
  input: FeeRefundInput,
  ctx: { today: IsoDate; scope: SQL | undefined; t: Translate },
): Promise<{ id: string }> {
  const { subject, payments } = await lockFeeSubject(tx, contractorId, ctx.scope);
  const note = input.reason.trim().slice(0, MONEY_NOTE_MAX);
  if (input.requestKey) {
    const [found] = await tx
      .select({
        id: feePayments.id,
        mine: createdByMe(feePayments.createdBy),
        contractorId: feePayments.contractorId,
        back: feePayments.back,
        amount: feePayments.amount,
        date: feePayments.paidOn,
        toKind: feePayments.toKind,
        toAccountId: feePayments.toAccountId,
        note: feePayments.note,
      })
      .from(feePayments)
      .where(eq(feePayments.requestKey, input.requestKey));
    if (found)
      return replayed(
        {
          ...found,
          body: requestBody([
            found.contractorId,
            found.back,
            Number(found.amount),
            found.date,
            accountKeyOf(found),
            found.note,
          ]),
        },
        requestBody([contractorId, true, input.amount, input.date, input.from, note]),
      )!;
  }
  await assertMonthOpen(tx, { section: 'fee', dates: [input.date] });
  const { advance } = contractorFees(subject, payments, ctx.today);
  if (advance <= 0) throw new FeeRefusedError('fee_refund_none');
  if (!note) throw new FeeRefusedError('fee_reason_required', 400, 'reason');
  // Остаток счёта общий для организации: два возврата разных контрагентов с одного счёта — по очереди.
  await lockFeeAccounts(tx);
  const { accounts } = await feeRefundAccounts(tx, contractorId, ctx.t);
  const account = await checkFeeRefund(tx, input, { advance, accounts, today: ctx.today });
  const [row] = await tx
    .insert(feePayments)
    .values({
      contractorId,
      back: true,
      amount: input.amount,
      paidOn: input.date,
      toKind: account.key === 'owner' ? 'owner' : 'org',
      toAccountId: account.key.startsWith('acc:') ? account.key.slice(4) : null,
      toLabel: account.label,
      note,
      requestKey: input.requestKey ?? null,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .returning({ id: feePayments.id });
  await writeHistory(tx, {
    entity: 'fee_payment',
    entityId: row!.id,
    action: 'create',
    changes: [
      { field: 'back', to: true },
      { field: 'amount', to: input.amount },
      { field: 'paidOn', to: input.date },
      { field: 'from', to: account.label },
    ],
    reason: note,
    contractorId,
  });
  return { id: row!.id };
}

/** Данные оплаты за обслуживание для сравнения повтора. */
const feePaymentBody = (
  contractorId: string,
  p: { amount: Tyiyn; date: IsoDate; to: string; note: string },
  allocation: readonly { month: string; amount: Tyiyn }[],
) =>
  requestBody([
    contractorId,
    p.amount,
    p.date,
    p.to,
    p.note.trim().slice(0, MONEY_NOTE_MAX),
    allocation
      .filter((x) => x.amount > 0)
      .map((x) => `${x.month}:${x.amount}`)
      .sort(),
  ]);

/** Оплата за обслуживание с этим ключом повтора (аудит 06.12, Н-4): совпала — её id, нет — null, иначе 409. */
async function feePaymentReplay(
  tx: Tx,
  contractorId: string,
  key: string,
  input: FeePaymentInput,
): Promise<{ id: string } | null> {
  const [p] = await tx
    .select({
      id: feePayments.id,
      mine: createdByMe(feePayments.createdBy),
      contractorId: feePayments.contractorId,
      amount: feePayments.amount,
      date: feePayments.paidOn,
      toKind: feePayments.toKind,
      toAccountId: feePayments.toAccountId,
      note: feePayments.note,
    })
    .from(feePayments)
    .where(eq(feePayments.requestKey, key));
  if (!p) return null;
  const alloc = await tx
    .select({ month: feeAllocations.month, amount: feeAllocations.amount })
    .from(feeAllocations)
    .where(eq(feeAllocations.paymentId, p.id));
  const to = accountKeyOf(p);
  return replayed(
    {
      id: p.id,
      mine: p.mine,
      body: feePaymentBody(
        p.contractorId,
        { amount: Number(p.amount), date: p.date, to, note: p.note },
        alloc.map((x) => ({ month: String(x.month).slice(0, 7), amount: Number(x.amount) })),
      ),
    },
    feePaymentBody(contractorId, input, savedAllocation(input.allocation)),
  );
}

async function insertAllocations(tx: Tx, paymentId: string, allocation: Allocation) {
  if (!allocation.length) return;
  await tx.insert(feeAllocations).values(
    allocation.map((x) => ({
      paymentId,
      month: dateOfMonth(x.month),
      amount: x.amount,
    })),
  );
}

/**
 * Месяцы с недоплатой для части за обслуживание в окне поступления (прототип inDlg: `fms`, `fLeft`);
 * у разового контрагента — пусто.
 */
export async function receiptFeeRows(
  tx: Tx,
  contractorId: string,
  today: IsoDate,
  editOperation?: string,
): Promise<ReceiptFeeMonth[]> {
  const found = await feeSubject(tx, contractorId, undefined, editOperation);
  if (!found) return [];
  const months = receiptFeeMonths(found.subject, found.payments, today);
  if (!editOperation) return months;
  // Изменение поступления (задача 2.22; прототип inDlg: `fms` — и месяцы, которые оно уже закрывало).
  const own = await receiptFeeParts(tx, editOperation);
  const all = contractorFees(found.subject, found.payments, today).months;
  const listed = new Set(months.map((m) => m.month));
  for (const p of own) {
    if (listed.has(p.month)) continue;
    const m = all.find((x) => x.month === p.month);
    if (!m) continue;
    months.push({ month: m.month, charge: m.charge, got: m.got, left: 0, due: m.due });
    listed.add(m.month);
  }
  return months.sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));
}

/** Сколько осталось получить за месяц — для проверки поступления; контрагент уже заблокирован. */
export async function receiptFeeLeft(
  tx: Tx,
  contractorId: string,
  today: IsoDate,
  editOperation?: string,
): Promise<Map<YearMonth, Tyiyn>> {
  return new Map(
    (await receiptFeeRows(tx, contractorId, today, editOperation)).map((m) => [m.month, m.left]),
  );
}

/** Части за обслуживание поступления (не удалённые): по месяцу на оплату. */
export async function receiptFeeParts(
  tx: Tx,
  operationId: string,
): Promise<{ id: string; month: YearMonth; amount: Tyiyn }[]> {
  const rows = await tx
    .select({ id: feePayments.id, month: feeAllocations.month, amount: feeAllocations.amount })
    .from(feePayments)
    .innerJoin(feeAllocations, eq(feeAllocations.paymentId, feePayments.id))
    .where(and(eq(feePayments.operationId, operationId), isNull(feePayments.deletedAt)))
    .orderBy(asc(feeAllocations.month));
  return rows.map((r) => ({ id: r.id, month: monthOfDate(r.month), amount: Number(r.amount) }));
}

/**
 * Часть за обслуживание из поступления от контрагента (прототип inDlg: на каждый месяц `feeAlloc` —
 * своя запись `FEEPAYS` со ссылкой на поступление): по оплате на месяц, на счёт организации. Строки
 * уже проверены вызывающим (`receiptFeeLeft`).
 */
export async function insertReceiptFeePayments(
  tx: Tx,
  contractorId: string,
  input: { operationId: string; date: IsoDate; rows: Allocation },
  t: Translate,
): Promise<void> {
  for (const x of input.rows) {
    const [row] = await tx
      .insert(feePayments)
      .values({
        contractorId,
        amount: x.amount,
        paidOn: input.date,
        toKind: 'org',
        toLabel: t('fee.to.org'),
        operationId: input.operationId,
        createdBy: sql`app.current_user_id()`,
        updatedBy: sql`app.current_user_id()`,
      })
      .returning({ id: feePayments.id });
    await insertAllocations(tx, row!.id, [x]);
  }
}

/** Строка обслуживания в окне поступления (прототип inDlg, `fms`): месяц, начислено, уже получено, осталось. */
export interface ReceiptFeeMonth {
  month: YearMonth;
  charge: Tyiyn;
  got: Tyiyn;
  left: Tyiyn;
  due: IsoDate;
}

/** Месяцы с недоплатой — для части за обслуживание в поступлении (прототип inDlg: `fLeft(mm) > 0`). */
export function receiptFeeMonths(
  subject: FeeSubject,
  payments: readonly FeePayment[],
  today: IsoDate,
): ReceiptFeeMonth[] {
  return contractorFees(subject, payments, today)
    .months.filter((m) => m.charge - m.got > 0)
    .map((m) => ({
      month: m.month,
      charge: m.charge,
      got: m.got,
      left: m.charge - m.got,
      due: m.due,
    }));
}

/**
 * «Напомнить в WhatsApp» нажато (прототип waDlg с `fee`: «Напоминание в WhatsApp о долге за
 * обслуживание»): запись в истории контрагента.
 */
export async function logFeeReminder(tx: Tx, contractorId: string): Promise<void> {
  await writeHistory(tx, {
    entity: 'contractor',
    entityId: contractorId,
    action: 'remind',
    changes: [{ field: 'feeReminder' }],
    contractorId,
  });
}

/** «Платит одной суммой» (прототип contractor-card.js, `cp-one`): с версией и историей контрагента. */
export function oneSumHistory(on: boolean) {
  return { field: 'oneSum', from: !on, to: on };
}

/** Есть ли оплаты за обслуживание у контрагента: его можно только отправить в архив. */
export async function contractorHasFeePayments(tx: Tx, contractorId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: feePayments.id })
    .from(feePayments)
    .where(eq(feePayments.contractorId, contractorId))
    .limit(1);
  return !!row;
}

/** «Оплата за обслуживание 30 000 сом: октябрь 2026 — 30 000» — для сообщений и проверок. */
export function feePaymentLogText(t: Translate, total: Tyiyn, allocation: Allocation): string {
  return t('fee.hist.payment', {
    amount: formatSomWithUnit(total),
    what: allocationText(t, total, allocation),
  });
}

/** «Новая ставка 40 000 сом в месяц с сентября 2026». */
export function tariffLogText(t: Translate, x: Tariff): string {
  return t('fee.hist.tariff', {
    amount: formatSomWithUnit(x.amount),
    per: t(x.period === 'Y' ? 'fee.tariffs.per_year' : 'fee.tariffs.per_month'),
    month: monthLabelGen(x.from),
  });
}

/**
 * Оплата за обслуживание как источник файлов (скрин перевода, квитанция): контрагент в области `scope`
 * и включена ли «Плата за обслуживание»; null — нет такой оплаты или контрагент вне области.
 */
export async function feePaymentFileSource(
  tx: Tx,
  id: string,
  scope: SQL | undefined,
): Promise<{
  contractor: { id: string; responsibleEmployeeId: string | null; archived: boolean };
  /** «Плата за обслуживание» включена в учётной политике. */
  feeOn: boolean;
} | null> {
  if (!UUID.test(id)) return null;
  const [row] = await tx
    .select({
      id: contractors.id,
      responsibleEmployeeId: contractors.responsibleEmployeeId,
      archived: sql<boolean>`${contractors.serviceStatus} = 'archived'`,
      feeOn: sql<boolean>`coalesce((select (${orgSettings.features} ->> 'fee')::boolean from ${orgSettings} where ${orgSettings.orgId} = app.current_org_id()), false)`,
    })
    .from(feePayments)
    .innerJoin(contractors, eq(contractors.id, feePayments.contractorId))
    .where(and(eq(feePayments.id, id), scope));
  if (!row) return null;
  return {
    contractor: {
      id: row.id,
      responsibleEmployeeId: row.responsibleEmployeeId,
      archived: row.archived,
    },
    feeOn: row.feeOn,
  };
}

/** Файл оплаты за обслуживание виден в списках: оплата не удалена, контрагент — в области `scope`. */
export function feePaymentFileShown(scope: SQL | undefined): SQL {
  return sql`exists (select 1 from ${feePayments} join ${contractors} on ${contractors.id} = ${feePayments.contractorId} where ${feePayments.id} = ${files.sourceId} and ${feePayments.deletedAt} is null and ${scope ?? sql`true`})`;
}

/**
 * Файлы оплат за обслуживание в «Файловом менеджере» (доработки 20.11.2026, пакет 2, блок 5, пункт 1):
 * оплата не удалена, контрагент — в области `scope`, где сотрудник видит плату (область группы
 * «Контрагенты» над `contractors`); источник — «Оплата за обслуживание 3 000 сом от 05.10.2026».
 * Право «Видеть плату за обслуживание» и функцию проверяет вызывающий.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#К-25
export function feePaymentFilesPart(scope: SQL | undefined, t: ListTexts): FileListPart {
  const label = sql`replace(replace((case when ${feePayments.back} then ${dictLiteral(t('files.src.fee_refund'))} else ${dictLiteral(t('files.src.fee_payment'))} end)::text, '{amount}', ${somUnitText(feePayments.amount)}), '{date}', to_char(${feePayments.paidOn}, 'DD.MM.YYYY'))`;
  return {
    visible: feePaymentFileShown(scope),
    source: sql`(select ${label} from ${feePayments} where ${feePayments.id} = ${files.sourceId})`,
  };
}
