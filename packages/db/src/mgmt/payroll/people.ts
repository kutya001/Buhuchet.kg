import {
  addDays,
  diffDays,
  FIRM_NAME_MAX,
  FIRM_REASON_MAX,
  FIRM_REQUISITES_MAX,
  formatSomWithUnit,
  isWorkingDay,
  PAY_METHODS,
  payAbsencePlan,
  payDayHours,
  payEmployedOn,
  monthLabel,
  payFree,
  payHoursToStore,
  payMarkRanges,
  payPremiumIn,
  payTermAt,
  RecordChangedError,
  RecordNotFoundError,
  type HistoryChange,
  type IsoDate,
  type PayAbsenceKind,
  type PayMark,
  type PayTermMethods,
  type PayWorkKind,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { dateOfMonth } from '../../contractors/service-periods';
import type { Tx } from '../../client';
import { createdByMe, replayed, requestBody } from '../../request-key';
import {
  payAbsences,
  payDismissals,
  payOpenings,
  payPremiums,
  payTerms,
  payTimesheetDays,
  payWorkers,
} from '../../schema';
import { monthLock } from '../closing/month-lock';
import { monthOfDate, payMonthRows, type PayBook, type PayPersonInfo } from './book';
import {
  assertMonthEditable,
  me,
  openPayroll,
  payHistory,
  personKey,
  personOf,
  recalcOpen,
  sheetOpen,
  type PayCtx,
} from './common';
import { PayrollError } from './errors';

/* Люди зарплаты: условия, приём и увольнение, отсутствия, премии и корректировки, табель (П5–П7, П11). */

const removed = (reason: string) => ({
  deletedAt: sql`now()`,
  deletedBy: me,
  deleteReason: reason.trim().slice(0, FIRM_REASON_MAX),
  updatedAt: sql`now()`,
  updatedBy: me,
});
const reasonOf = (reason: string, field = 'reason'): string => {
  const s = reason.trim().slice(0, FIRM_REASON_MAX);
  if (!s) throw new PayrollError('pay_reason_required', 400, field);
  return s;
};

/* ── Работник без входа ── */

export interface PayWorkerInput {
  name: string;
  requisites: string;
}

export async function savePayWorker(
  tx: Tx,
  ctx: PayCtx,
  target: { id: string; version: number } | null,
  input: PayWorkerInput,
): Promise<{ id: string }> {
  const book = await openPayroll(tx, ctx);
  const name = input.name.replace(/\s+/g, ' ').trim().slice(0, FIRM_NAME_MAX);
  if (name.split(' ').length < 2) throw new PayrollError('pay_worker_name', 400, 'name');
  const requisites = input.requisites.trim().slice(0, FIRM_REQUISITES_MAX);
  if (!target) {
    const [row] = await tx
      .insert(payWorkers)
      .values({ name, requisites, createdBy: me, updatedBy: me })
      .returning({ id: payWorkers.id });
    await payHistory(tx, 'pay_terms', row!.id, 'create', [{ field: 'name', to: name }]);
    return { id: row!.id };
  }
  const p = book.person(target.id);
  if (!p || p.login) throw new RecordNotFoundError('pay_terms', target.id);
  if (p.version !== target.version) throw new RecordChangedError('pay_terms', p.id, p.version ?? 0);
  const changes: HistoryChange[] = [];
  if (p.name !== name) changes.push({ field: 'name', from: p.name, to: name });
  if (p.requisites !== requisites)
    changes.push({ field: 'requisites', from: p.requisites, to: requisites });
  if (!changes.length) return { id: p.id };
  await tx
    .update(payWorkers)
    .set({
      name,
      requisites,
      updatedAt: sql`now()`,
      updatedBy: me,
      version: sql`${payWorkers.version} + 1`,
    })
    .where(eq(payWorkers.id, p.id));
  await payHistory(tx, 'pay_terms', p.id, 'update', changes);
  return { id: p.id };
}

/* ── Условия оплаты ── */

export interface PayTermsInput {
  kind: PayWorkKind;
  post: string;
  hired: IsoDate;
  /** «Действует с»; у первых условий не спрашивается. */
  from: IsoDate | null;
  rate: number;
  extraDeduction: Tyiyn;
  noAvg: boolean;
  methods: PayTermMethods;
  trialUntil: IsoDate | null;
  contractNumber: string;
  contractDate: IsoDate | null;
  /** Окно «Принять на работу»: стажёр становится сотрудником. */
  hire: boolean;
  /** Отметка условий, которые видел пользователь (`payTermsStamp`); null — условий не было. */
  seen: string | null;
}

/** Отметка «какие условия видел пользователь»: чужая правка между чтением и записью не затирается. */
export const payTermsStamp = (p: Pick<PayPersonInfo, 'terms' | 'dismissal'>): string | null => {
  const last = p.terms.at(-1);
  return last || p.dismissal
    ? `${last?.id ?? ''}:${last?.version ?? 0}:${p.terms.length}:${p.dismissal?.date ?? ''}`
    : null;
};

export async function savePayTerms(
  tx: Tx,
  ctx: PayCtx,
  personId: string,
  input: PayTermsInput,
): Promise<{ id: string; from: IsoDate }> {
  const book = await openPayroll(tx, ctx);
  const p = personOf(book, personId);
  if (payTermsStamp(p) !== input.seen)
    throw new RecordChangedError('pay_terms', p.id, p.terms.at(-1)?.version ?? 0);
  const now = book.termNow(p);
  if (input.hire && now?.kind !== 'st') throw new PayrollError('pay_not_intern', 409);
  if (input.hire && input.kind === 'st') throw new PayrollError('pay_term_intern', 400, 'kind');

  const methods: PayTermMethods = {};
  for (const k of PAY_METHODS) {
    const m = input.methods[k];
    if (!m || k === 'prem') continue;
    const v = (m as { v: number }).v;
    if (!Number.isFinite(v) || v <= 0) throw new PayrollError('pay_term_method', 400, k);
    if (k === 'fee' && v > 100) throw new PayrollError('pay_term_percent', 400, k);
    if (!book.settings.methods[k].on && !now?.methods[k])
      throw new PayrollError('pay_term_method_off', 400, k);
    if (k === 'salary')
      methods.salary = {
        v,
        ...(input.methods.salary?.net && !payFree(input.kind) ? { net: true } : {}),
      };
    else if (k === 'fee') methods.fee = { v };
    else methods[k] = { v };
  }
  const free = payFree(input.kind);
  const rate = input.kind === 'st' ? 1 : Math.round(input.rate * 100) / 100;
  if (!(rate >= 0.1 && rate <= 2)) throw new PayrollError('pay_term_rate', 400, 'rate');
  const first = p.terms.length === 0;
  const from =
    input.from && !first ? input.from : input.hired > book.start ? input.hired : book.start;
  const hired = input.hire ? from : input.hired;
  if (!first) await assertMonthEditable(tx, book, monthOfDate(from), 'from');

  const values = {
    kind: input.kind,
    position: input.post.trim().slice(0, FIRM_NAME_MAX),
    hiredOn: hired,
    rate,
    extraDeduction: free ? 0 : input.extraDeduction,
    noAvg: input.kind === 'td' && input.noAvg,
    methods,
    internshipUntil: input.kind === 'st' ? input.trialUntil : null,
    contractNumber: input.kind === 'st' ? input.contractNumber.trim().slice(0, 60) : '',
    contractDate: input.kind === 'st' && input.contractNumber.trim() ? input.contractDate : null,
  };
  const same = p.terms.find((t) => t.from === from);
  if (same)
    await tx
      .update(payTerms)
      .set({ ...removed('заменены'), version: sql`${payTerms.version} + 1` })
      .where(eq(payTerms.id, same.id));
  await tx
    .update(payDismissals)
    .set(removed('снова работает'))
    .where(and(eq(payDismissals.personId, p.id), isNull(payDismissals.deletedAt)));
  if (!p.login && !p.active)
    await tx
      .update(payWorkers)
      .set({
        active: true,
        updatedAt: sql`now()`,
        updatedBy: me,
        version: sql`${payWorkers.version} + 1`,
      })
      .where(eq(payWorkers.id, p.id));
  const [row] = await tx
    .insert(payTerms)
    .values({ ...personKey(p), fromDate: from, ...values, createdBy: me, updatedBy: me })
    .returning({ id: payTerms.id });
  const was = payTermAt(p.terms, monthOfDate(from));
  const changes: HistoryChange[] = [
    { field: 'from', to: from },
    { field: 'hired', from: was?.hired ?? null, to: hired },
    { field: 'kind', from: was?.kind ?? null, to: values.kind },
    { field: 'position', from: was?.post ?? null, to: values.position },
    { field: 'rate', from: was?.rate ?? null, to: rate },
    { field: 'extraDeduction', from: was?.extraDeduction ?? null, to: values.extraDeduction },
    { field: 'noAvg', from: was?.noAvg ?? null, to: values.noAvg },
    ...(['salary', 'fee', 'cp', 'rep'] as const).map((k) => ({
      field: k,
      from: was?.methods[k]?.v ?? null,
      to: methods[k]?.v ?? null,
    })),
    { field: 'trialUntil', from: was?.trialUntil ?? null, to: values.internshipUntil },
    { field: 'contract', from: was?.contractNumber ?? null, to: values.contractNumber },
  ].filter((x) => !('from' in x) || x.from !== x.to);
  await payHistory(tx, 'pay_terms', p.id, first ? 'create' : 'update', changes);
  await recalcOpen(tx, ctx, monthOfDate(from));
  return { id: row!.id, from };
}

/** «Продлить стажировку». */
export async function extendInternship(
  tx: Tx,
  ctx: PayCtx,
  personId: string,
  until: IsoDate,
  seen: string | null,
): Promise<void> {
  const book = await openPayroll(tx, ctx);
  const p = personOf(book, personId);
  const t = book.termNow(p);
  if (payTermsStamp(p) !== seen)
    throw new RecordChangedError('pay_terms', p.id, p.terms.at(-1)?.version ?? 0);
  if (!t || t.kind !== 'st' || p.dismissal) throw new PayrollError('pay_not_intern', 409);
  if (until <= ctx.today) throw new PayrollError('pay_until_past', 400, 'until');
  await tx
    .update(payTerms)
    .set({
      internshipUntil: until,
      updatedAt: sql`now()`,
      updatedBy: me,
      version: sql`${payTerms.version} + 1`,
    })
    .where(eq(payTerms.id, t.id));
  await payHistory(tx, 'pay_terms', p.id, 'update', [
    { field: 'trialUntil', from: t.trialUntil, to: until },
  ]);
}

/* ── Увольнение и начальные данные ── */

export async function dismissPayPerson(
  tx: Tx,
  ctx: PayCtx,
  personId: string,
  input: { date: IsoDate; days: number; seen: string | null },
): Promise<void> {
  const book = await openPayroll(tx, ctx);
  const p = personOf(book, personId);
  const t = book.termNow(p) ?? p.terms.at(-1);
  if (!t) throw new PayrollError('pay_term_missing', 409);
  if (p.dismissal) throw new PayrollError('pay_dismissed', 409);
  if (payTermsStamp(p) !== input.seen)
    throw new RecordChangedError('pay_terms', p.id, p.terms.at(-1)?.version ?? 0);
  if (input.date < t.hired) throw new PayrollError('pay_dismiss_before', 400, 'date');
  await assertMonthEditable(tx, book, monthOfDate(input.date), 'date');
  const days = payFree(t.kind) ? 0 : Math.round(input.days * 100) / 100;
  await tx.insert(payDismissals).values({
    ...personKey(p),
    dismissedOn: input.date,
    compensationDays: days,
    createdBy: me,
    updatedBy: me,
  });
  if (!p.login)
    await tx
      .update(payWorkers)
      .set({
        active: false,
        updatedAt: sql`now()`,
        updatedBy: me,
        version: sql`${payWorkers.version} + 1`,
      })
      .where(eq(payWorkers.id, p.id));
  await payHistory(tx, 'pay_terms', p.id, 'update', [
    { field: 'dismissedOn', to: input.date },
    ...(days ? [{ field: 'compensationDays', to: days }] : []),
  ]);
  await recalcOpen(tx, ctx, monthOfDate(input.date));
}

export type PayOpeningInput =
  | { vacationLeft: number; averageEarnings: Tyiyn }
  | { ytdGross: Tyiyn; ytdSocial: Tyiyn; ytdTax: Tyiyn };

/** «Остаток отпуска и средний заработок», «Начислено с начала года». */
export async function savePayOpening(
  tx: Tx,
  ctx: PayCtx,
  personId: string,
  version: number | null,
  input: PayOpeningInput,
): Promise<void> {
  const book = await openPayroll(tx, ctx);
  const p = personOf(book, personId);
  if ((p.opening?.version ?? null) !== version)
    throw new RecordChangedError('pay_terms', p.id, p.opening?.version ?? 0);
  const was = p.opening as unknown as Record<string, number | null> | null;
  const changes = Object.entries(input)
    .map(([field, to]) => ({ field, from: was?.[field] ?? null, to: to as number }))
    .filter((x) => (x.from ?? 0) !== x.to);
  if (p.opening)
    await tx
      .update(payOpenings)
      .set({
        ...input,
        updatedAt: sql`now()`,
        updatedBy: me,
        version: sql`${payOpenings.version} + 1`,
      })
      .where(eq(payOpenings.personId, p.id));
  else
    await tx
      .insert(payOpenings)
      .values({ ...personKey(p), ...input, createdBy: me, updatedBy: me });
  if (changes.length) await payHistory(tx, 'pay_terms', p.id, 'update', changes);
  if ('averageEarnings' in input) await recalcOpen(tx, ctx, monthOfDate(book.start));
}

/* ── Премия и корректировка ── */

/** Начислено человеку сейчас: по документу месяца или по предварительному расчёту (прототип `base`). */
export async function payGrossNow(
  tx: Tx,
  book: PayBook,
  personId: string,
  month: YearMonth,
): Promise<Tyiyn> {
  const s = book.sheet(month);
  const rows = s ? (s.fix ? s.fixRows : s.rows) : await payMonthRows(tx, book, month);
  return rows.find((r) => r.personId === personId)?.gross ?? 0;
}

export type PayPremiumInput = {
  personId: string;
  month: YearMonth;
  amount: Tyiyn;
  reason: string;
  requestKey: string | null;
} & (
  | { kind: 'premium'; way: '+' | '-'; everyMonth: boolean }
  | { kind: 'correction'; way: '+' | '-' | '=' }
);

export async function addPayPremium(
  tx: Tx,
  ctx: PayCtx,
  input: PayPremiumInput,
): Promise<{ id: string }> {
  const book = await openPayroll(tx, ctx);
  const p = personOf(book, input.personId);
  const reason = reasonOf(input.reason);
  if (input.requestKey) {
    const [found] = await tx
      .select({
        id: payPremiums.id,
        mine: createdByMe(payPremiums.createdBy),
        personId: payPremiums.personId,
        month: payPremiums.month,
        reason: payPremiums.reason,
        correction: payPremiums.correction,
        amount: payPremiums.amount,
        everyMonth: payPremiums.everyMonth,
      })
      .from(payPremiums)
      .where(eq(payPremiums.requestKey, input.requestKey));
    // У «сделать ровно» в базе лежит разница с начисленным, поэтому её сумму не сравнить.
    const sum = (n: Tyiyn) => (input.way === '=' ? null : n);
    const every = input.kind === 'premium' && input.way === '+' && input.everyMonth;
    if (found)
      return replayed(
        {
          ...found,
          body: requestBody([
            found.personId,
            monthOfDate(found.month),
            found.reason,
            found.correction,
            sum(found.amount),
            found.everyMonth,
          ]),
        },
        requestBody([
          p.id,
          input.month,
          reason,
          input.kind === 'correction',
          sum(input.way === '-' ? -input.amount : input.amount),
          every,
        ]),
      )!;
  }
  if (!payTermAt(p.terms, input.month)) throw new PayrollError('pay_term_missing', 409, 'personId');
  if (input.month > monthOfDate(ctx.today))
    throw new PayrollError('pay_month_future', 400, 'month');
  await assertMonthEditable(tx, book, input.month, 'month');
  let sum: Tyiyn;
  if (input.kind === 'premium') {
    if (input.amount <= 0) throw new PayrollError('pay_amount_required', 400, 'amount');
    sum = input.way === '-' ? -input.amount : input.amount;
    const have = p.premiums
      .filter((x) => payPremiumIn(x, input.month))
      .reduce((a, x) => a + x.sum, 0);
    if (sum < 0 && input.amount > have)
      throw new PayrollError('pay_premium_over', 400, 'amount', {
        amount: formatSomWithUnit(Math.max(0, have)),
      });
  } else {
    const base = await payGrossNow(tx, book, p.id, input.month);
    if (input.amount < 0 || (input.way !== '=' && input.amount === 0))
      throw new PayrollError('pay_amount_required', 400, 'amount');
    sum =
      input.way === '=' ? input.amount - base : input.way === '-' ? -input.amount : input.amount;
    if (sum === 0) throw new PayrollError('pay_correction_zero', 400, 'amount');
    if (base + sum < 0)
      throw new PayrollError('pay_correction_over', 400, 'amount', {
        amount: formatSomWithUnit(base),
      });
  }
  const everyMonth = input.kind === 'premium' && input.everyMonth && sum > 0;
  const [row] = await tx
    .insert(payPremiums)
    .values({
      ...personKey(p),
      month: dateOfMonth(input.month),
      amount: sum,
      reason,
      everyMonth,
      correction: input.kind === 'correction',
      requestKey: input.requestKey,
      createdBy: me,
      updatedBy: me,
    })
    .returning({ id: payPremiums.id });
  await payHistory(
    tx,
    'pay_terms',
    p.id,
    'create',
    [
      { field: input.kind === 'correction' ? 'correction' : 'premium', to: sum },
      { field: 'month', to: input.month },
      ...(everyMonth ? [{ field: 'everyMonth', to: true }] : []),
    ],
    reason,
  );
  await recalcOpen(tx, ctx, input.month);
  return { id: row!.id };
}

/**
 * Удалить премию или корректировку. Ежемесячная, которая уже вошла в утверждённые документы, не стирается, а
 * заканчивается последним из них: прошлые месяцы остаются как были.
 */
export async function deletePayPremium(
  tx: Tx,
  ctx: PayCtx,
  id: string,
  reason: string,
): Promise<void> {
  const book = await openPayroll(tx, ctx);
  const p = book.people.find((x) => x.premiums.some((y) => y.id === id));
  const x = p?.premiums.find((y) => y.id === id);
  if (!p || !x) throw new RecordNotFoundError('pay_terms', id);
  const why = reasonOf(reason);
  const lock = await monthLock(tx);
  const closed = (m: YearMonth) => {
    const s = book.sheet(m);
    return lock.shut('pay', m) || (!!s && !sheetOpen(s));
  };
  const last = x.monthly ? book.months.find((m) => payPremiumIn(x, m) && closed(m)) : undefined;
  if (last) {
    if (x.until === last)
      throw new PayrollError('pay_sheet_locked', 409, undefined, { month: monthLabel(last) });
    await tx
      .update(payPremiums)
      .set({
        untilMonth: dateOfMonth(last),
        updatedAt: sql`now()`,
        updatedBy: me,
        version: sql`${payPremiums.version} + 1`,
      })
      .where(eq(payPremiums.id, id));
    await payHistory(
      tx,
      'pay_terms',
      p.id,
      'update',
      [{ field: 'premiumUntil', from: x.until, to: last }],
      why,
    );
  } else {
    await assertMonthEditable(tx, book, x.month);
    await tx.update(payPremiums).set(removed(why)).where(eq(payPremiums.id, id));
    await payHistory(
      tx,
      'pay_terms',
      p.id,
      'delete',
      [
        { field: x.correction ? 'correction' : 'premium', from: x.sum },
        { field: 'month', from: x.month },
      ],
      why,
    );
  }
  await recalcOpen(tx, ctx, x.month);
}

/* ── Отсутствия ── */

const PAY_ABSENCE_MAX_DAYS = 366;

export async function addPayAbsence(
  tx: Tx,
  ctx: PayCtx,
  input: {
    personId: string;
    kind: PayAbsenceKind;
    from: IsoDate;
    to: IsoDate;
    amount: Tyiyn | null;
  },
): Promise<{ id: string }> {
  const book = await openPayroll(tx, ctx);
  const p = personOf(book, input.personId);
  if (!payTermAt(p.terms, monthOfDate(input.to)))
    throw new PayrollError('pay_term_missing', 409, 'personId');
  if (input.to < input.from) throw new PayrollError('pay_absence_order', 400, 'to');
  if (diffDays(input.to, input.from) >= PAY_ABSENCE_MAX_DAYS)
    throw new PayrollError('pay_absence_long', 400, 'to');
  if (p.absences.some((a) => a.from <= input.to && a.to >= input.from))
    throw new PayrollError('pay_absence_overlap', 409, 'to');
  if (input.kind === 'sick' && (input.amount === null || input.amount < 0))
    throw new PayrollError('pay_sick_sum', 400, 'amount');
  for (const m of monthsBetween(input.from, input.to))
    await assertMonthEditable(tx, book, m, 'from');
  const [row] = await tx
    .insert(payAbsences)
    .values({
      ...personKey(p),
      kind: input.kind,
      fromDate: input.from,
      toDate: input.to,
      sickAmount: input.kind === 'sick' ? input.amount : null,
      createdBy: me,
      updatedBy: me,
    })
    .returning({ id: payAbsences.id });
  await payHistory(tx, 'pay_terms', p.id, 'create', [
    { field: 'absence', to: input.kind },
    { field: 'absenceFrom', to: input.from },
    { field: 'absenceTo', to: input.to },
    ...(input.kind === 'sick' ? [{ field: 'sickAmount', to: input.amount }] : []),
  ]);
  await recalcOpen(tx, ctx, monthOfDate(input.from));
  return { id: row!.id };
}

const monthsBetween = (from: IsoDate, to: IsoDate): YearMonth[] => {
  const out = new Set<YearMonth>();
  for (let d = from; d <= to; d = addDays(d, 1)) out.add(monthOfDate(d));
  return [...out];
};

const absenceOf = (book: PayBook, id: string) => {
  for (const p of book.people) {
    const a = p.absences.find((x) => x.id === id);
    if (a) return { p, a };
  }
  throw new RecordNotFoundError('pay_terms', id);
};

export async function deletePayAbsence(
  tx: Tx,
  ctx: PayCtx,
  id: string,
  reason: string,
): Promise<void> {
  const book = await openPayroll(tx, ctx);
  const { p, a } = absenceOf(book, id);
  const why = reasonOf(reason);
  for (const m of monthsBetween(a.from, a.to)) await assertMonthEditable(tx, book, m);
  await tx.update(payAbsences).set(removed(why)).where(eq(payAbsences.id, id));
  await payHistory(
    tx,
    'pay_terms',
    p.id,
    'delete',
    [
      { field: 'absence', from: a.kind },
      { field: 'absenceFrom', from: a.from },
      { field: 'absenceTo', from: a.to },
    ],
    why,
  );
  await recalcOpen(tx, ctx, monthOfDate(a.from));
}

/** «Сумма больничного» — по отмеченным в табеле больничным. */
export async function setSickAmounts(
  tx: Tx,
  ctx: PayCtx,
  items: readonly { id: string; amount: Tyiyn; version: number }[],
): Promise<void> {
  const book = await openPayroll(tx, ctx);
  let from: YearMonth | null = null;
  for (const x of items) {
    const { p, a } = absenceOf(book, x.id);
    if (a.version !== x.version) throw new RecordChangedError('pay_terms', p.id, a.version);
    if (a.kind !== 'sick' || x.amount < 0) throw new PayrollError('pay_sick_sum', 400, x.id);
    await assertMonthEditable(tx, book, monthOfDate(a.from));
    if (a.sum === x.amount) continue;
    await tx
      .update(payAbsences)
      .set({
        sickAmount: x.amount,
        updatedAt: sql`now()`,
        updatedBy: me,
        version: sql`${payAbsences.version} + 1`,
      })
      .where(eq(payAbsences.id, x.id));
    await payHistory(tx, 'pay_terms', p.id, 'update', [
      { field: 'sickAmount', from: a.sum, to: x.amount },
      { field: 'absenceFrom', to: a.from },
    ]);
    const m = monthOfDate(a.from);
    if (!from || m < from) from = m;
  }
  if (from) await recalcOpen(tx, ctx, from);
}

/* ── Табель ── */

export interface PayTimesheetMark {
  personId: string;
  day: IsoDate;
  mark: PayMark;
}

/** Отметки табеля одного месяца: часы, отпуск, больничный, без содержания, «по графику» (прототип `put`). */
export async function markTimesheet(
  tx: Tx,
  ctx: PayCtx,
  month: YearMonth,
  marks: readonly PayTimesheetMark[],
): Promise<void> {
  const book = await openPayroll(tx, ctx);
  await assertMonthEditable(tx, book, month);
  const byPerson = new Map<string, Map<IsoDate, PayMark>>();
  for (const m of marks) {
    if (monthOfDate(m.day) !== month) throw new PayrollError('pay_day_outside', 400, 'day');
    if (typeof m.mark === 'number' && !(m.mark >= 0 && m.mark <= 24))
      throw new PayrollError('pay_hours_invalid', 400, 'mark');
    const days = byPerson.get(m.personId) ?? new Map<IsoDate, PayMark>();
    days.set(m.day, m.mark);
    byPerson.set(m.personId, days);
  }
  for (const [personId, days] of byPerson) {
    const p = personOf(book, personId);
    const t = payTermAt(p.terms, month);
    const list = [...days]
      .map(([day, mark]) => ({ day, mark }))
      .sort((a, b) => (a.day < b.day ? -1 : 1));
    if (!t || list.some((x) => !payEmployedOn(t, p.dismissal, x.day)))
      throw new PayrollError('pay_day_outside', 400, 'day');
    for (const g of payMarkRanges(list)) {
      const have = (
        await tx
          .select()
          .from(payAbsences)
          .where(and(eq(payAbsences.personId, p.id), isNull(payAbsences.deletedAt)))
      ).map((a) => ({ id: a.id, kind: a.kind, from: a.fromDate, to: a.toDate, sum: a.sickAmount }));
      const plan = payAbsencePlan(have, g.from, g.to, g.kind);
      if (plan.remove.length)
        await tx
          .update(payAbsences)
          .set(removed('изменено в табеле'))
          .where(inArray(payAbsences.id, plan.remove));
      for (const a of plan.update)
        await tx
          .update(payAbsences)
          .set({
            fromDate: a.from,
            toDate: a.to,
            sickAmount: a.kind === 'sick' ? a.sum : null,
            updatedAt: sql`now()`,
            updatedBy: me,
            version: sql`${payAbsences.version} + 1`,
          })
          .where(eq(payAbsences.id, a.id));
      if (plan.create.length)
        await tx.insert(payAbsences).values(
          plan.create.map((a) => ({
            ...personKey(p),
            kind: a.kind,
            fromDate: a.from,
            toDate: a.to,
            sickAmount: a.kind === 'sick' ? a.sum : null,
            createdBy: me,
            updatedBy: me,
          })),
        );
    }
    await tx.delete(payTimesheetDays).where(
      and(
        eq(payTimesheetDays.personId, p.id),
        inArray(
          payTimesheetDays.day,
          list.map((x) => x.day),
        ),
      ),
    );
    const store = list.flatMap((x) => {
      const hours = payHoursToStore(x.mark, t, isWorkingDay(book.calendar, x.day));
      return hours === null ? [] : [{ ...personKey(p), day: x.day, hours, updatedBy: me }];
    });
    if (store.length) await tx.insert(payTimesheetDays).values(store);
    const same = list.every((x) => x.mark === list[0]!.mark);
    await payHistory(tx, 'pay_terms', p.id, 'update', [
      { field: 'timesheetFrom', to: list[0]!.day },
      { field: 'timesheetTo', to: list.at(-1)!.day },
      { field: 'timesheetMark', to: same ? (list[0]!.mark ?? payDayHours(t)) : null },
    ]);
  }
  await recalcOpen(tx, ctx, month);
}
