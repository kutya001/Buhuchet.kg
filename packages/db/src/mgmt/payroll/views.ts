import {
  addDays,
  addMonths,
  daysInMonth,
  isWorkingDay,
  monthLabel,
  payAdvanceSum,
  payAvgDay,
  payAvgText,
  PAY_ADVANCE_PERCENT,
  payFree,
  payLineHow,
  payLineTitle,
  payListStatus,
  payMethodsIn,
  payMethodsText,
  payResponsibleAt,
  payTermAt,
  payTimesheetRow,
  payVacationLeft,
  type FirmPayMethods,
  type IsoDate,
  type PayFixChange,
  type PayKind,
  type PayListStatus,
  type PayMethod,
  type PayRates,
  type PayRow,
  type PaySheetStage,
  type PayTaxDue,
  type PayTimesheetCell,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne } from 'drizzle-orm';
import type { Tx } from '../../client';
import { dateOfMonth } from '../../contractors/service-periods';
import { feeLedgers } from '../../fees/fees';
import { bonusWriteoffs, contractors, employeeSubstitutions, organizations } from '../../schema';
import { monthLock } from '../closing/month-lock';
import {
  monthOfDate,
  payFactsOf,
  payMonthRows,
  servedContractors,
  type PayAbsenceInfo,
  type PayBook,
  type PayListInfo,
  type PayOpeningInfo,
  type PayOutInfo,
  type PayPersonInfo,
  type PayPremiumInfo,
  type PaySheetInfo,
  type PayTermRecord,
} from './book';
import { notFound, payAccounts, personOf, sheetOpen, type PayTexts } from './common';
import {
  listHasOuts,
  listOut,
  payListFill,
  payListMax,
  payListMonths,
  payTaxes,
  withholdMonths,
} from './outs';
import { payTermsStamp } from './people';
import { fixChanges, freeSheetMonths, sheetPrint, sheetRefusal, sheetRowsNow } from './sheets';

/* Чтение зарплаты для экрана: окна, «Обзор», табель, отчёты, листок (прототип mgmt-pay.js, mgmt-doc.js, mgmt-outs.js, mgmt-time.js, mgmt-card.js). */

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const payMonthText = (m: YearMonth): string => cap(monthLabel(m));
const lastDay = (m: YearMonth): IsoDate => `${m}-${daysInMonth(m)}`;
const total = <T>(list: readonly T[], f: (x: T) => number): number =>
  list.reduce((a, x) => a + f(x), 0);

/* ── Строка документа и «Как посчитано» ── */

export interface PayRowView {
  personId: string;
  name: string;
  kind: PayKind;
  /** «За что» — начисления одной строкой. */
  lines: { k: string; title: string; how: string; sum: Tyiyn }[];
  gross: Tyiyn;
  soc: Tyiyn;
  tax: Tyiyn;
  net: Tyiyn;
  advance: Tyiyn;
  due: Tyiyn;
  paid: Tyiyn;
  withheld: Tyiyn;
  left: Tyiyn;
  over: Tyiyn;
  firm: Tyiyn;
  top: Tyiyn;
  cost: Tyiyn;
  noContract: boolean;
}

export function payRowView(book: PayBook, month: YearMonth, r: PayRow, t: PayTexts): PayRowView {
  const b = book.balances;
  return {
    personId: r.personId,
    name: r.name,
    kind: r.kind,
    lines: r.lines
      .filter((l) => l.sum !== 0)
      .map((l) => ({ k: l.k, title: payLineTitle(l, t), how: payLineHow(l, t), sum: l.sum })),
    gross: r.gross,
    soc: r.soc,
    tax: r.tax,
    net: r.net,
    // Аванс вместе с удержанным: «К выплате» = на руки − аванс (прототип `maAdvOf`).
    advance: b.paid(r.personId, month, 'adv') + b.withheld(r.personId, month),
    due: b.due(r, month),
    paid: b.paid(r.personId, month),
    withheld: b.withheld(r.personId, month),
    left: b.left(r, month),
    over: b.excess(r.personId, month),
    firm: r.firm,
    top: r.top,
    cost: r.cost,
    noContract: r.noContract,
  };
}

/** «Как посчитано» и расчётный листок. У листка сотрудника (`own`) сумм фирмы в ответе нет. */
export interface PayHow {
  personId: string;
  name: string;
  post: string;
  kind: PayKind;
  month: YearMonth;
  stage: PaySheetStage;
  lines: PayRowView['lines'];
  gross: Tyiyn;
  sick: Tyiyn;
  soc: Tyiyn;
  tax: Tyiyn;
  net: Tyiyn;
  deduction: Tyiyn;
  /** Взнос работника, %, и предельная база, если начислено больше неё. */
  employeePercent: number;
  cap: Tyiyn | null;
  payouts: { id: string; kind: 'pay' | 'adv'; date: IsoDate; sum: Tyiyn }[];
  withheld: { id: string; from: YearMonth; reason: 'error' | 'advance'; sum: Tyiyn }[];
  /** Удержание можно отменить: месяц открыт (кнопка — с правом payRun). */
  canCancelWithheld: boolean;
  over: Tyiyn;
  left: Tyiyn;
  bonuses: { date: IsoDate; note: string; sum: Tyiyn }[];
  year: { gross: Tyiyn; soc: Tyiyn; tax: Tyiyn } | null;
  noContract: boolean;
  firm: {
    percent: number;
    sum: Tyiyn;
    top: Tyiyn;
    cost: Tyiyn;
    /** Средняя зарплата, если взнос считается с неё. */
    average: Tyiyn | null;
    /** Из чего доплата налога: средняя и база с начала года, доплачено раньше. */
    topFrom: { average: Tyiyn; base: Tyiyn; before: Tyiyn } | null;
  } | null;
}

async function bonusesOf(tx: Tx, personId: string, month: YearMonth): Promise<PayHow['bonuses']> {
  return (
    await tx
      .select({
        date: bonusWriteoffs.paidOn,
        note: bonusWriteoffs.note,
        sum: bonusWriteoffs.amount,
      })
      .from(bonusWriteoffs)
      .where(
        and(
          eq(bonusWriteoffs.employeeId, personId),
          isNull(bonusWriteoffs.deletedAt),
          gte(bonusWriteoffs.paidOn, dateOfMonth(month)),
          lte(bonusWriteoffs.paidOn, lastDay(month)),
        ),
      )
      .orderBy(asc(bonusWriteoffs.paidOn), asc(bonusWriteoffs.createdAt))
  ).map((x) => ({ ...x }));
}

/** С начала года: утверждённые документы этого года и введённое до начала учёта (прототип `maYear`). */
export function payYear(book: PayBook, personId: string, month: YearMonth) {
  const y = month.slice(0, 4);
  const rows = book.sheets
    .filter((s) => s.status === 'ok' && s.month.slice(0, 4) === y && s.month <= month)
    .flatMap((s) => s.rows.filter((r) => r.personId === personId));
  const o = book.start.slice(0, 4) === y ? book.person(personId)?.opening : null;
  return {
    gross: (o?.ytdGross ?? 0) + total(rows, (r) => r.gross),
    soc: (o?.ytdSocial ?? 0) + total(rows, (r) => r.soc),
    tax: (o?.ytdTax ?? 0) + total(rows, (r) => r.tax),
  };
}

export async function payHowOf(
  tx: Tx,
  book: PayBook,
  personId: string,
  month: YearMonth,
  t: PayTexts,
  { own = false, fix = false }: { own?: boolean; fix?: boolean } = {},
): Promise<PayHow | null> {
  const s = book.sheet(month);
  if (own && s?.status !== 'ok') return null;
  // Незаконченное исправление видно только из самого документа; остальным экранам — утверждённые суммы.
  const fixing = fix && !own && !!s?.fix;
  const rows = s ? (fixing ? sheetRowsNow(s) : s.rows) : await payMonthRows(tx, book, month);
  const r = rows.find((x) => x.personId === personId);
  if (!r) return null;
  const rates: PayRates = (s?.status === 'ok' && !fixing ? s.rates : null) ?? book.rates(month);
  const v = payRowView(book, month, r, t);
  const taxed = r.gross - r.sick;
  const before = book.personAt(personOf(book, personId), month).yearBefore;
  const lock = await monthLock(tx);
  return {
    personId,
    name: r.name,
    post: r.post,
    kind: r.kind,
    month,
    stage: book.balances.stage(month, fixing),
    lines: v.lines,
    gross: r.gross,
    sick: r.sick,
    soc: r.soc,
    tax: r.tax,
    net: r.net,
    deduction: r.deduction,
    employeePercent: Math.round(rates.emp * 10_000) / 100,
    cap: rates.cap !== null && rates.cap < taxed ? rates.cap : null,
    payouts: book.outs
      .filter((o) => o.month === month && o.personId === personId)
      .map((o) => ({ id: o.id, kind: o.kind, date: o.date, sum: o.sum })),
    withheld: book.withheld
      .filter((h) => h.month === month && h.personId === personId)
      .map((h) => ({ id: h.id, from: h.fromMonth, reason: h.reason, sum: h.sum })),
    canCancelWithheld: !own && !lock.shut('pay', month),
    over: v.over,
    left: v.left,
    bonuses: book.person(personId)?.login ? await bonusesOf(tx, personId, month) : [],
    year: s?.status === 'ok' ? payYear(book, personId, month) : null,
    noContract: !own && r.noContract,
    firm: own
      ? null
      : {
          percent: Math.round(rates.firm * 10_000) / 100,
          sum: r.firm,
          top: r.top,
          cost: r.cost,
          average: !payFree(r.kind) && r.wage > taxed ? r.wage : null,
          topFrom:
            r.top > 0
              ? { average: before.avg + r.wage, base: before.base + r.base, before: before.top }
              : null,
        },
  };
}

/* ── Общее для экрана: люди, месяцы, настройки ── */

export interface PayOptions {
  start: IsoDate;
  today: IsoDate;
  payDay: number;
  methods: FirmPayMethods;
  /** Месяцы учёта, от нового к старому; `open` — премию и отсутствие ещё можно записать. */
  months: { month: YearMonth; open: boolean; shut: boolean }[];
  /** Рабочий месяц — первый не закрытый (прототип `maWorkM`). */
  workMonth: YearMonth;
  /** Люди с условиями оплаты. */
  people: {
    id: string;
    name: string;
    short: string;
    kind: PayKind;
    /** Уволен: премию и корректировку записать ещё можно. */
    dismissed: boolean;
    /** Последнее замещение: даты для окна «Отсутствие». */
    away: { from: IsoDate; to: IsoDate } | null;
  }[];
  /** Последний месяц с утверждённым документом: с него открываются «Отчёты». */
  lastApproved: YearMonth | null;
  /** Сотрудники без условий оплаты: в начисление не попадут. */
  missing: { id: string; short: string }[];
  /** Месяцы, где документ ещё можно создать, от старых к новым. */
  freeMonths: YearMonth[];
  /** Организация — юрлицо: наличными зарплату не платят (ТК ст. 91). */
  legalEntity: boolean;
  /** «Начислено с начала года» спрашивают, если учёт начат не с января. */
  askYear: boolean;
  /** Ставки этого месяца — для «Примера расчёта». */
  rates: PayRates;
}

export async function payOptionsOf(tx: Tx, book: PayBook): Promise<PayOptions> {
  const lock = await monthLock(tx);
  const [org] = await tx.select({ form: organizations.legalForm }).from(organizations);
  const away = await tx
    .select({
      id: employeeSubstitutions.absentEmployeeId,
      from: employeeSubstitutions.fromDate,
      to: employeeSubstitutions.toDate,
    })
    .from(employeeSubstitutions)
    .where(ne(employeeSubstitutions.status, 'declined'))
    .orderBy(desc(employeeSubstitutions.fromDate));
  const months = book.months.map((month) => {
    const s = book.sheet(month);
    const shut = lock.shut('pay', month);
    return { month, shut, open: !shut && (!s || sheetOpen(s)) };
  });
  return {
    start: book.start,
    today: book.today,
    payDay: book.settings.payDay,
    methods: book.settings.methods,
    months,
    lastApproved:
      book.months
        .filter((m) => book.sheet(m)?.status === 'ok')
        .sort()
        .at(-1) ?? null,
    workMonth: [...months].reverse().find((m) => !m.shut)?.month ?? monthOfDate(book.today),
    people: book.people.flatMap((p) => {
      const term = book.termNow(p) ?? (p.dismissal ? p.terms.at(-1) : null);
      const sub = away.find((x) => x.id === p.id);
      return term
        ? [
            {
              id: p.id,
              name: p.name,
              short: p.short,
              kind: term.kind,
              dismissed: !!p.dismissal,
              away: sub ? { from: sub.from, to: sub.to } : null,
            },
          ]
        : [];
    }),
    missing: book.people
      .filter((p) => p.login && p.active && !p.owner && !book.termNow(p))
      .map((p) => ({ id: p.id, short: p.short })),
    freeMonths: await freeSheetMonths(tx, book),
    legalEntity: org?.form !== 'ip',
    askYear: book.start.slice(5, 7) !== '01',
    rates: book.rates(monthOfDate(book.today)),
  };
}

/* ── «Обзор» ── */

export interface PayOverview {
  month: YearMonth;
  stage: PaySheetStage;
  sheetId: string | null;
  /** Почему документа быть не может; null — можно создать. */
  refusal: Awaited<ReturnType<typeof sheetRefusal>>;
  rows: PayRowView[];
  taxLeft: Tyiyn;
  /** Не выплачено за прошлые месяцы. */
  older: { month: YearMonth; left: Tyiyn }[];
}

export async function payOverviewOf(
  tx: Tx,
  book: PayBook,
  month: YearMonth,
  t: PayTexts,
): Promise<PayOverview> {
  const s = book.sheet(month);
  const refusal = await sheetRefusal(tx, book, month);
  const rows = s ? s.rows : refusal ? [] : await payMonthRows(tx, book, month);
  return {
    month,
    stage: book.balances.stage(month, !!s?.fix),
    sheetId: s?.id ?? null,
    refusal,
    rows: rows.map((r) => payRowView(book, month, r, t)),
    taxLeft: total(
      payTaxes(book).filter((x) => x.month === month && x.left > 0),
      (x) => x.left,
    ),
    older: book.sheets
      .filter((x) => x.month !== month && book.balances.sheetLeft(x.month) > 0)
      .map((x) => ({ month: x.month, left: book.balances.sheetLeft(x.month) })),
  };
}

/* ── Документ начисления ── */

export interface PaySheetView {
  id: string;
  no: number;
  month: YearMonth;
  stage: PaySheetStage;
  open: boolean;
  version: number;
  accruedOn: IsoDate;
  approvedOn: Date | null;
  /** Отпечаток показанных сумм: его присылают с «Утвердить». */
  print: string;
  /** После расчёта изменились условия, оплаты или отчёты. */
  stale: boolean;
  shut: boolean;
  hasOuts: boolean;
  months: YearMonth[];
  config: { off: string[]; met: Record<string, PayMethod[]> };
  people: { id: string; name: string; short: string; methods: PayMethod[] }[];
  fix: {
    reason: string;
    netWas: Tyiyn;
    netNow: Tyiyn;
    changes: (Omit<PayFixChange, 'was' | 'now'> & { was: Tyiyn; now: Tyiyn })[];
  } | null;
  rows: PayRowView[];
  /** Клиенты не заплатили за месяц, а сумма за них начислена: на расчёт не влияет (П8). */
  unpaid: { contractor: string; person: string; left: Tyiyn }[];
  /** «Цифры для отчёта по налогу и взносам»: работники по договору и совместители. */
  taxNumbers: {
    people: number;
    taxed: Tyiyn;
    sick: Tyiyn;
    soc: Tyiyn;
    firm: Tyiyn;
    tax: Tyiyn;
    top: Tyiyn;
  };
}

export const sheetInfoOf = (book: PayBook, id: string): PaySheetInfo => {
  const s = book.sheets.find((x) => x.id === id);
  if (!s) throw notFound('pay_sheet', id);
  return s;
};

export async function paySheetView(
  tx: Tx,
  book: PayBook,
  id: string,
  t: PayTexts,
): Promise<PaySheetView> {
  const s = sheetInfoOf(book, id);
  const open = sheetOpen(s);
  const rows = sheetRowsNow(s);
  const print = sheetPrint(book, s.month, rows);
  const fresh = open ? await payMonthRows(tx, book, s.month, s.config) : null;
  const shut = (await monthLock(tx)).shut('pay', s.month);
  const hasOuts = book.outs.some((o) => o.month === s.month);
  const taxed = rows.filter((r) => !payFree(r.kind));
  return {
    id,
    no: s.no,
    month: s.month,
    stage: book.balances.stage(s.month, !!s.fix),
    open,
    version: s.version,
    accruedOn: s.accruedOn,
    approvedOn: s.approvedAt,
    print,
    stale: !!fresh && sheetPrint(book, s.month, fresh) !== print,
    shut,
    hasOuts,
    months:
      s.status === 'draft' && !hasOuts
        ? [...(await freeSheetMonths(tx, book)), s.month].sort().reverse()
        : [s.month],
    config: { off: [...(s.config.off ?? [])], met: { ...(s.config.met ?? {}) } },
    people: open
      ? book.inMonth(s.month).map((p) => ({
          id: p.id,
          name: p.name,
          short: p.short,
          methods: payMethodsIn(book.personAt(p, s.month), s.month),
        }))
      : [],
    fix: s.fix
      ? {
          reason: s.fix.reason,
          netWas: total(s.rows, (r) => r.net),
          netNow: total(s.fixRows, (r) => r.net),
          changes: fixChanges(book, s).map((c) => ({
            ...c,
            name: c.name || (book.person(c.personId)?.name ?? ''),
            was: c.was.net,
            now: c.now.net,
          })),
        }
      : null,
    rows: rows.map((r) => payRowView(book, s.month, r, t)),
    unpaid: await unpaidOf(tx, book, s.month, rows),
    taxNumbers: {
      people: taxed.length,
      taxed: total(taxed, (r) => r.gross - r.sick),
      sick: total(taxed, (r) => r.sick),
      soc: total(taxed, (r) => r.soc),
      firm: total(taxed, (r) => r.firm),
      tax: total(taxed, (r) => r.tax),
      top: total(taxed, (r) => r.top),
    },
  };
}

async function unpaidOf(
  tx: Tx,
  book: PayBook,
  month: YearMonth,
  rows: readonly PayRow[],
): Promise<PaySheetView['unpaid']> {
  const paidFor = new Set(
    rows.filter((r) => r.lines.some((l) => l.k === 'cp' && l.sum > 0)).map((r) => r.personId),
  );
  if (!paidFor.size) return [];
  const served = await servedContractors(tx, month);
  if (!served.length) return [];
  const [names, ledgers, facts] = await Promise.all([
    tx
      .select({ id: contractors.id, name: contractors.name })
      .from(contractors)
      .where(inArray(contractors.id, served))
      .orderBy(asc(contractors.name)),
    feeLedgers(tx, { scope: inArray(contractors.id, served), today: book.today }),
    payFactsOf(tx, book, month, {}),
  ]);
  return names.flatMap((c) => {
    const who = facts.responsible.get(c.id);
    const person = who ? payResponsibleAt(who, lastDay(month)) : null;
    const m = ledgers.get(c.id)?.months.find((x) => x.month === month);
    const left = m ? Math.max(0, m.charge - m.got) : 0;
    return person && paidFor.has(person) && left > 0
      ? [{ contractor: c.name, person: book.person(person)?.name ?? '', left }]
      : [];
  });
}

/* ── Ведомость ── */

export interface PayListView {
  id: string;
  no: number;
  month: YearMonth;
  kind: 'pay' | 'adv';
  status: PayListStatus;
  version: number;
  account: string;
  paidOn: IsoDate;
  percent: number | null;
  hasOuts: boolean;
  months: YearMonth[];
  accounts: { key: string; label: string }[];
  rows: {
    personId: string;
    name: string;
    requisites: string;
    amount: Tyiyn;
    off: boolean;
    /** Осталось по документу; у аванса — оклад. */
    left: Tyiyn;
    salary: Tyiyn | null;
    out: { id: string; date: IsoDate; account: string; sum: Tyiyn } | null;
  }[];
  /** Кого ещё можно добавить и сколько ему предложить. */
  pool: { personId: string; name: string; amount: Tyiyn }[];
  /** Аванс за утверждённый месяц уже не выдаётся. */
  approved: boolean;
}

export const listInfoOf = (book: PayBook, id: string): PayListInfo => {
  const l = book.lists.find((x) => x.id === id);
  if (!l) throw notFound('pay_list', id);
  return l;
};
export const listStatusOf = (book: PayBook, l: PayListInfo): PayListStatus =>
  payListStatus(l.rows.map((r) => ({ off: r.off, paid: !!listOut(book, l.id, r.personId) })));
/** Сумма ведомости: выплаченное и ещё отмеченное (прототип `maPlSum`). */
export const listSumOf = (book: PayBook, l: PayListInfo): Tyiyn =>
  total(l.rows, (r) => listOut(book, l.id, r.personId)?.sum ?? (r.off ? 0 : r.amount));
export const listPaidOf = (book: PayBook, l: PayListInfo): Tyiyn =>
  total(l.rows, (r) => listOut(book, l.id, r.personId)?.sum ?? 0);

export async function payListView(
  tx: Tx,
  book: PayBook,
  id: string,
  t: PayTexts,
): Promise<PayListView> {
  const l = listInfoOf(book, id);
  const adv = l.kind === 'adv';
  const pct = l.percent ?? PAY_ADVANCE_PERCENT;
  const has = new Set(l.rows.map((r) => r.personId));
  const salaryOf = (personId: string) => {
    const p = book.person(personId);
    return p ? payTermAt(p.terms, l.month) : null;
  };
  const pool = adv
    ? book.inMonth(l.month).map((p) => ({
        personId: p.id,
        name: p.name,
        amount: payAdvanceSum(salaryOf(p.id), pct),
      }))
    : payListFill(book, 'pay', l.month, 0).map((x) => ({
        personId: x.personId,
        name: book.person(x.personId)?.name ?? '',
        amount: x.amount,
      }));
  const accounts = await payAccounts(tx, t);
  const key = l.account.id ?? l.account.kind;
  return {
    id,
    no: l.no,
    month: l.month,
    kind: l.kind,
    status: listStatusOf(book, l),
    version: l.version,
    account: accounts.some((a) => a.key === key) ? key : accounts[0]!.key,
    paidOn: l.paidOn,
    percent: l.percent,
    hasOuts: listHasOuts(book, l),
    months: [...new Set([l.month, ...(await payListMonths(tx, book, l.kind))])].sort().reverse(),
    accounts: accounts.map((a) => ({ key: a.key, label: a.label })),
    rows: l.rows.map((r) => {
      const p = book.person(r.personId);
      const out = listOut(book, id, r.personId);
      return {
        personId: r.personId,
        name: p?.name ?? '',
        requisites: p?.requisites ?? '',
        amount: r.amount,
        off: r.off,
        left: adv || out ? 0 : payListMax(book, 'pay', l.month, r.personId),
        salary: adv ? (salaryOf(r.personId)?.methods.salary?.v ?? null) : null,
        out: out ? { id: out.id, date: out.date, account: out.account.label, sum: out.sum } : null,
      };
    }),
    pool: pool.filter((x) => !has.has(x.personId)),
    approved: adv && book.sheet(l.month)?.status === 'ok',
  };
}

/** Карточка одной выплаты. */
export interface PayOutView {
  id: string;
  name: string;
  kind: 'pay' | 'adv';
  month: YearMonth;
  date: IsoDate;
  sum: Tyiyn;
  account: string;
  list: { id: string; no: number } | null;
  shut: boolean;
}
export async function payOutView(tx: Tx, book: PayBook, id: string): Promise<PayOutView> {
  const o = book.outs.find((x) => x.id === id);
  if (!o) throw notFound('pay_list', id);
  const l = book.lists.find((x) => x.id === o.listId);
  return {
    id,
    name: book.person(o.personId)?.name ?? '',
    kind: o.kind,
    month: o.month,
    date: o.date,
    sum: o.sum,
    account: o.account.label,
    list: l ? { id: l.id, no: l.no } : null,
    shut: (await monthLock(tx)).shut('pay', o.date),
  };
}

/* ── Табель ── */

export type TimesheetState = 'open' | 'approved' | 'closed';
export interface PayTimesheetView {
  month: YearMonth;
  state: TimesheetState;
  /** Утверждённый документ месяца: «Исправить документ». */
  sheetId: string | null;
  sheetVersion: number | null;
  days: { date: IsoDate; working: boolean }[];
  rows: {
    personId: string;
    name: string;
    short: string;
    /** Часов по графику в рабочий день. */
    norm: number;
    cells: PayTimesheetCell[];
    days: number;
    hours: number;
  }[];
  /** Больничные без суммы. */
  sick: {
    id: string;
    name: string;
    from: IsoDate;
    to: IsoDate;
    version: number;
  }[];
}

export async function timesheetState(
  tx: Tx,
  book: PayBook,
  month: YearMonth,
): Promise<TimesheetState> {
  if ((await monthLock(tx)).shut('pay', month)) return 'closed';
  const s = book.sheet(month);
  return s && !sheetOpen(s) ? 'approved' : 'open';
}

export async function payTimesheetView(
  tx: Tx,
  book: PayBook,
  month: YearMonth,
): Promise<PayTimesheetView> {
  const s = book.sheet(month);
  const n = daysInMonth(month);
  const days = Array.from({ length: n }, (_, i) => addDays(dateOfMonth(month), i));
  return {
    month,
    state: await timesheetState(tx, book, month),
    sheetId: s && !sheetOpen(s) ? s.id : null,
    sheetVersion: s && !sheetOpen(s) ? s.version : null,
    days: days.map((date) => ({ date, working: isWorkingDay(book.calendar, date) })),
    rows: book.inMonth(month).map((p) => {
      const r = payTimesheetRow(p, book.calendar, month);
      const term = payTermAt(p.terms, month)!;
      return {
        personId: p.id,
        name: p.name,
        short: p.short,
        norm: 8 * Math.min(1, term.rate || 1),
        cells: r.cells,
        days: r.days,
        hours: r.hours,
      };
    }),
    sick: book.people.flatMap((p) =>
      p.absences
        .filter((a) => a.kind === 'sick' && a.sum === null && monthOfDate(a.from) === month)
        .map((a) => ({ id: a.id, name: p.short, from: a.from, to: a.to, version: a.version })),
    ),
  };
}

/* ── Сотрудник: «Оплата труда» ── */

export interface PayPersonView {
  id: string;
  name: string;
  login: boolean;
  active: boolean;
  owner: boolean;
  requisites: string;
  version: number | null;
  stamp: string | null;
  term: PayTermRecord | null;
  terms: (Pick<PayTermRecord, 'id' | 'from' | 'kind' | 'author'> & { text: string })[];
  dismissal: { date: IsoDate } | null;
  opening: PayOpeningInfo | null;
  /** Отпуск на дату `on`: остаток и средний заработок в день; null — отпускные не считаются. */
  vacation: { left: number; perDay: Tyiyn; how: string; estimated: boolean } | null;
  /** Для «за полный месяц»: ставки и его контрагенты. */
  rates: PayRates;
  mine: { feeCharge: Tyiyn; contractors: number };
  /** С какого месяца можно менять условия. */
  from: YearMonth;
  months: {
    month: YearMonth;
    gross: Tyiyn;
    net: Tyiyn;
    paid: Tyiyn;
    left: Tyiyn;
  }[];
  premiums: (PayPremiumInfo & { shut: boolean })[];
  absences: (PayAbsenceInfo & { shut: boolean })[];
}

export async function payPersonView(
  tx: Tx,
  book: PayBook,
  id: string,
  on: IsoDate,
  t: PayTexts,
): Promise<PayPersonView> {
  const p = personOf(book, id);
  const now = monthOfDate(book.today);
  const lock = await monthLock(tx);
  const shut = (m: YearMonth) => {
    const s = book.sheet(m);
    return lock.shut('pay', m) || (!!s && !sheetOpen(s));
  };
  const term = book.termNow(p) ?? p.terms.at(-1) ?? null;
  const left = vacationLeftOf(book, p, on);
  const avg = payAvgDay(book.personAt(p, monthOfDate(on)), monthOfDate(on));
  let from = monthOfDate(book.start);
  while (from <= now && shut(from)) from = addMonths(from, 1);
  const served = new Set(p.login ? await servedContractors(tx, now) : []);
  const mine = served.size
    ? (
        await tx
          .select({ id: contractors.id })
          .from(contractors)
          .where(eq(contractors.responsibleEmployeeId, id))
      )
        .map((c) => c.id)
        .filter((x) => served.has(x))
    : [];
  const fees = mine.length
    ? await feeLedgers(tx, { scope: inArray(contractors.id, mine), today: book.today })
    : new Map<string, never>();
  return {
    id,
    name: p.name,
    login: p.login,
    active: p.active,
    owner: p.owner,
    requisites: p.requisites,
    version: p.version,
    stamp: payTermsStamp(p),
    term,
    terms: p.terms.map((x) => ({
      id: x.id,
      from: x.from,
      kind: x.kind,
      author: x.author,
      text: payMethodsText(x.methods, t),
    })),
    dismissal: p.dismissal ? { date: p.dismissal.date } : null,
    opening: p.opening,
    vacation:
      left === null
        ? null
        : {
            left,
            perDay: avg.perDay,
            how: payAvgText(avg.avg, t),
            estimated: avg.avg.src === 'salary',
          },
    rates: book.rates(now),
    mine: {
      contractors: mine.length,
      feeCharge: total(
        [...fees.values()],
        (f: { months: { month: string; charge: number }[] }) =>
          f.months.find((m) => m.month === now)?.charge ?? 0,
      ),
    },
    from: p.terms.length ? from : monthOfDate(book.start),
    months: slipsOf(book, id),
    premiums: p.premiums.map((x) => ({ ...x, shut: shut(x.month) })),
    absences: p.absences.map((a) => ({
      ...a,
      shut: shut(monthOfDate(a.from)) || shut(monthOfDate(a.to)),
    })),
  };
}

export const vacationLeftOf = (book: PayBook, p: PayPersonInfo, on: IsoDate): number | null =>
  payVacationLeft(p, p.opening?.vacationLeft ?? 0, book.start, on);

/** Листки человека по утверждённым документам, от новых к старым (прототип `maSlips`). */
export function slipsOf(book: PayBook, personId: string): PayPersonView['months'] {
  return book.sheets
    .filter((s) => s.status === 'ok')
    .flatMap((s) => {
      const r = s.rows.find((x) => x.personId === personId);
      return r
        ? [
            {
              month: s.month,
              gross: r.gross,
              net: r.net,
              paid: book.balances.paid(personId, s.month),
              left: book.balances.left(r, s.month),
            },
          ]
        : [];
    })
    .reverse();
}

/* ── Отчёты: «Свод», «По сотруднику» ── */

export interface PayTurn {
  /** Остаток на начало, начислено, удержано, выплачено, остаток на конец, стоит фирме. */
  before: Tyiyn;
  gross: Tyiyn;
  held: Tyiyn;
  paid: Tyiyn;
  after: Tyiyn;
  cost: Tyiyn;
  /** Есть утверждённый документ. */
  has: boolean;
}

/** Обороты человека за месяцы с `from` по `to` (прототип `maEmpQ`, `maTurn`). */
export function payTurnOf(
  book: PayBook,
  personId: string,
  from: YearMonth,
  to: YearMonth,
): PayTurn & { advance: Tyiyn; salary: Tyiyn } {
  const rows = book.sheets
    .filter((s) => s.status === 'ok' && s.month >= from && s.month <= to)
    .flatMap((s) => s.rows.filter((r) => r.personId === personId));
  const outs = book.outs.filter((o) => {
    const m = monthOfDate(o.date);
    return o.personId === personId && m >= from && m <= to;
  });
  const of = (kind: PayOutInfo['kind']) =>
    total(
      outs.filter((o) => o.kind === kind),
      (o) => o.sum,
    );
  return {
    before: book.balances.balance(personId, addDays(dateOfMonth(from), -1)),
    gross: total(rows, (r) => r.gross),
    held: total(rows, (r) => r.soc + r.tax),
    paid: total(outs, (o) => o.sum),
    after: book.balances.balance(personId, lastDay(to)),
    cost: total(rows, (r) => r.cost),
    has: rows.length > 0,
    advance: of('adv'),
    salary: of('pay'),
  };
}

/** Кто есть в отчётах: в утверждённом документе или с выплатой (прототип `maEmpAll`). */
export const payReportPeople = (book: PayBook): PayPersonInfo[] =>
  book.people.filter(
    (p) =>
      book.sheets.some((s) => s.status === 'ok' && s.rows.some((r) => r.personId === p.id)) ||
      book.outs.some((o) => o.personId === p.id),
  );

const turnOnly = (x: ReturnType<typeof payTurnOf>): PayTurn => ({
  before: x.before,
  gross: x.gross,
  held: x.held,
  paid: x.paid,
  after: x.after,
  cost: x.cost,
  has: x.has,
});

const sumTurns = (list: readonly PayTurn[]): PayTurn => ({
  before: total(list, (x) => x.before),
  gross: total(list, (x) => x.gross),
  held: total(list, (x) => x.held),
  paid: total(list, (x) => x.paid),
  after: total(list, (x) => x.after),
  cost: total(list, (x) => x.cost),
  has: list.some((x) => x.has),
});

export interface PaySummaryReport {
  people: { id: string; name: string }[];
  rows: ({ personId: string; name: string } & PayTurn)[];
  total: PayTurn;
  /** Месяцы без утверждённого документа. */
  missing: YearMonth[];
  /** Всего по месяцам года, от новых к старым. */
  year: ({ month: YearMonth } & PayTurn)[];
}

/** Месяцы учёта с `from` по `to`, от старых к новым. */
export const payPeriod = (book: PayBook, from: YearMonth, to: YearMonth): YearMonth[] =>
  [...book.months].reverse().filter((m) => m >= from && m <= to);

export function paySummaryReport(book: PayBook, from: YearMonth, to: YearMonth): PaySummaryReport {
  const people = payReportPeople(book);
  const rows = people
    .map((p) => ({ personId: p.id, name: p.name, ...turnOnly(payTurnOf(book, p.id, from, to)) }))
    .filter((x) => x.has || x.before || x.paid || x.after);
  const y = to.slice(0, 4);
  return {
    people: people.map((p) => ({ id: p.id, name: p.name })),
    rows,
    total: sumTurns(rows),
    missing: payPeriod(book, from, to).filter((m) => book.sheet(m)?.status !== 'ok'),
    year: payPeriod(book, `${y}-01`, `${y}-12`)
      .reverse()
      .map((month) => ({
        month,
        ...sumTurns(people.map((p) => turnOnly(payTurnOf(book, p.id, month, month)))),
      })),
  };
}

export interface PayPersonReport {
  people: { id: string; name: string }[];
  personId: string;
  name: string;
  months: ({ month: YearMonth; lines: { title: string; sum: Tyiyn }[] } & PayTurn)[];
  total: Tyiyn;
  average: Tyiyn;
  paid: Tyiyn;
  /** Осталось получить на сегодня. */
  balance: Tyiyn;
}

export function payPersonReport(
  book: PayBook,
  personId: string,
  from: YearMonth,
  to: YearMonth,
  t: PayTexts,
): PayPersonReport {
  const p = personOf(book, personId);
  const months = payPeriod(book, from, to).map((month) => {
    const s = book.sheet(month);
    const r = s?.status === 'ok' ? s.rows.find((x) => x.personId === personId) : undefined;
    const lines = new Map<string, Tyiyn>();
    for (const l of r?.lines ?? [])
      if (l.sum) {
        const title = payLineTitle(l, t);
        lines.set(title, (lines.get(title) ?? 0) + l.sum);
      }
    return {
      month,
      lines: [...lines].map(([title, sum]) => ({ title, sum })),
      ...turnOnly(payTurnOf(book, personId, month, month)),
    };
  });
  const n = months.filter((m) => m.has).length;
  const gross = total(months, (m) => m.gross);
  return {
    people: payReportPeople(book).map((x) => ({ id: x.id, name: x.name })),
    personId,
    name: p.name,
    months,
    total: gross,
    average: n ? Math.round(gross / n) : 0,
    paid: total(months, (m) => m.paid),
    balance: book.balances.balance(personId, book.today),
  };
}

/* ── Налог, удержание ── */

export const payTaxesView = (book: PayBook): PayTaxDue[] =>
  payTaxes(book).filter((x) => x.left > 0);

export interface PayWithholdView {
  personId: string;
  name: string;
  from: YearMonth;
  over: Tyiyn;
  lastPaidOn: IsoDate;
  months: { month: YearMonth; max: Tyiyn }[];
  done: { id: string; month: YearMonth; reason: 'error' | 'advance'; sum: Tyiyn }[];
}
export async function payWithholdView(
  tx: Tx,
  book: PayBook,
  personId: string,
  from: YearMonth,
): Promise<PayWithholdView> {
  const p = personOf(book, personId);
  return {
    personId,
    name: p.name,
    from,
    over: book.balances.excess(personId, from),
    lastPaidOn:
      book.outs
        .filter((o) => o.personId === personId && o.month === from)
        .map((o) => o.date)
        .sort()
        .at(-1) ?? book.today,
    months: await withholdMonths(tx, book, personId, from),
    done: book.withheld
      .filter((h) => h.personId === personId && h.fromMonth === from)
      .map((h) => ({ id: h.id, month: h.month, reason: h.reason, sum: h.sum })),
  };
}
