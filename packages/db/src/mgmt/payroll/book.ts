import {
  addDays,
  addMonths,
  bishkekDate,
  FIRM_PAY_METHODS_DEFAULT,
  FIRM_TARIFF_DEFAULT,
  PayBalances,
  payBuild,
  payInMonth,
  payRates,
  payTermAt,
  productionCalendar,
  requisiteNumberText,
  type FirmAccountKind,
  type FirmPayMethods,
  type IsoDate,
  type PayAbsenceRecord,
  type PayDismissal,
  type PayFacts,
  type PayOutFact,
  type PayOutKind,
  type PayPerson,
  type PayPremium,
  type PayRates,
  type PayRow,
  type PayRowLine,
  type PayRowVariant,
  type PaySheetConfig,
  type PaySheetFact,
  type PayTaxKind,
  type PayTerm,
  type PayWithholdFact,
  type PayWithholdingReason,
  type ProductionCalendar,
  type SocfundTariff,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import { and, asc, eq, gte, isNull, lte, or, sql } from 'drizzle-orm';
import { dateOfMonth } from '../../contractors/service-periods';
import type { Tx } from '../../client';
import { bankNamesOf } from '../../fees/fees';
import { feeOffMonthsOf, servicePeriodsOf } from '../../contractors/service-periods';
import { socfundDict } from '../../money/socfund';
import { productionCalendarEntries } from '../../platform-dicts/platform-dicts';
import {
  avgWages,
  banks,
  contractorResponsibleLog,
  contractors,
  employees,
  employeeWallets,
  feePayments,
  firmSettings,
  orgSettings,
  payAbsences,
  payDismissals,
  payListRows,
  payLists,
  payOpenings,
  payOuts,
  payPremiums,
  paySheetReports,
  paySheetRows,
  paySheets,
  payTaxPayments,
  payTerms,
  payTimesheetDays,
  payWithholdings,
  payWorkers,
  reports,
  roles,
} from '../../schema';
import { phoneCodeList } from '../../staff/staff';

/*
 * «Книга» зарплаты фирмы: люди с условиями, документы, ведомости, выплаты, налог — всё, что в прототипе лежит в
 * `DB.mgmt` (modules/mgmt-core.js). Людей в бухгалтерской фирме десятки, документов — один в месяц, поэтому
 * книга читается целиком, а остатки, состояния и отчёты считают чистые функции домена.
 */

export const monthOfDate = (d: string): YearMonth => d.slice(0, 7);

export interface PayTermRecord extends PayTerm {
  id: string;
  version: number;
  contractNumber: string;
  contractDate: IsoDate | null;
  author: string | null;
}
export interface PayAbsenceInfo extends PayAbsenceRecord {
  version: number;
}
export interface PayPremiumInfo extends PayPremium {
  id: string;
  version: number;
}
export interface PayOpeningInfo {
  ytdGross: Tyiyn;
  ytdSocial: Tyiyn;
  ytdTax: Tyiyn;
  vacationLeft: number | null;
  averageEarnings: Tyiyn | null;
  version: number;
}

/** Сотрудник организации или работник без входа. */
export interface PayPersonInfo {
  id: string;
  name: string;
  short: string;
  /** Есть вход в программу (сотрудник организации). */
  login: boolean;
  active: boolean;
  userId: string | null;
  roleName: string;
  owner: boolean;
  requisites: string;
  /** Версия работника без входа. */
  version: number | null;
  terms: PayTermRecord[];
  absences: PayAbsenceInfo[];
  premiums: PayPremiumInfo[];
  dismissal: PayDismissal | null;
  opening: PayOpeningInfo | null;
  hours: Record<IsoDate, number>;
}

export interface PayAccountRef {
  kind: FirmAccountKind;
  id: string | null;
  label: string;
}

export interface PaySheetInfo {
  id: string;
  /** Номер по порядку месяцев (прототип `maDocNo`). */
  no: number;
  month: YearMonth;
  status: 'draft' | 'ok';
  accruedOn: IsoDate;
  calculatedAt: Date | null;
  approvedAt: Date | null;
  approvedBy: string | null;
  config: PaySheetConfig;
  fix: { reason: string; at: Date } | null;
  fixCount: number;
  version: number;
  /** Ставки, по которым посчитан документ. */
  rates: PayRates | null;
  rows: PayRow[];
  fixRows: PayRow[];
}

export interface PayListInfo {
  id: string;
  no: number;
  month: YearMonth;
  kind: PayOutKind;
  account: PayAccountRef;
  paidOn: IsoDate;
  percent: number | null;
  version: number;
  rows: { personId: string; amount: Tyiyn; off: boolean }[];
}

export interface PayOutInfo extends PayOutFact {
  id: string;
  listId: string | null;
  account: PayAccountRef;
  version: number;
}
export interface PayTaxPaymentInfo {
  id: string;
  month: YearMonth;
  kind: PayTaxKind;
  sum: Tyiyn;
  date: IsoDate;
  account: PayAccountRef;
  note: string;
}
export interface PayWithholdInfo extends PayWithholdFact {
  id: string;
  reason: PayWithholdingReason;
}

function byId<T extends { personId: string | null }>(rows: readonly T[]) {
  const map = new Map<string, T[]>();
  for (const r of rows) {
    const list = map.get(r.personId!);
    if (list) list.push(r);
    else map.set(r.personId!, [r]);
  }
  return (id: string): T[] => map.get(id) ?? [];
}

export class PayBook {
  constructor(
    readonly today: IsoDate,
    /** «Вести учёт с»; пока настройку не прошли — с начала этого месяца (прототип `maStart`). */
    readonly start: IsoDate,
    readonly settings: { tariff: string; methods: FirmPayMethods; payDay: number },
    readonly calendar: ProductionCalendar,
    private readonly tariff: Pick<SocfundTariff, 'parts' | 'caps'> | null,
    private readonly wages: readonly { from: IsoDate; amount: Tyiyn }[],
    readonly people: readonly PayPersonInfo[],
    readonly sheets: readonly PaySheetInfo[],
    readonly lists: readonly PayListInfo[],
    readonly outs: readonly PayOutInfo[],
    readonly taxPayments: readonly PayTaxPaymentInfo[],
    readonly withheld: readonly PayWithholdInfo[],
    private readonly paid: readonly {
      reportId: string;
      personId: string;
      value: Tyiyn;
      month: YearMonth;
      stillDone: boolean;
    }[],
  ) {
    this.persons = new Map(people.map((p) => [p.id, p]));
    this.balances = new PayBalances<PayRow>(this.facts, outs, withheld);
  }

  private readonly persons: ReadonlyMap<string, PayPersonInfo>;
  readonly balances: PayBalances<PayRow>;

  get facts(): PaySheetFact<PayRow>[] {
    return this.sheets.map((s) => ({ month: s.month, status: s.status, rows: s.rows }));
  }
  /** Месяцы учёта от нового к старому (прототип `maMonths`). */
  get months(): YearMonth[] {
    const out: YearMonth[] = [];
    for (let m = monthOfDate(this.today); m >= monthOfDate(this.start); m = addMonths(m, -1))
      out.push(m);
    return out;
  }
  person(id: string): PayPersonInfo | undefined {
    return this.persons.get(id);
  }
  sheet(month: YearMonth): PaySheetInfo | undefined {
    return this.sheets.find((s) => s.month === month);
  }
  rates(month: YearMonth) {
    const wage = this.wages.filter((w) => w.from <= `${month}-31`).at(-1)?.amount ?? 0;
    return payRates(this.tariff, month, wage);
  }
  inMonth(month: YearMonth): PayPersonInfo[] {
    return this.people.filter((p) => payInMonth(p, month));
  }
  termNow(p: PayPersonInfo): PayTermRecord | null {
    return payTermAt(p.terms, monthOfDate(this.today));
  }
  /** Человек для расчёта месяца: с утверждёнными начислениями и суммами года до этого месяца. */
  personAt(p: PayPersonInfo, month: YearMonth): PayPerson {
    const approvedGross: Record<YearMonth, Tyiyn> = {};
    const yearBefore = { avg: 0, base: 0, top: 0 };
    for (const s of this.sheets) {
      if (s.status !== 'ok') continue;
      const r = s.rows.find((x) => x.personId === p.id);
      if (!r) continue;
      approvedGross[s.month] = r.gross - r.sick;
      if (s.month < month && s.month.slice(0, 4) === month.slice(0, 4) && r.wageForTax) {
        yearBefore.avg += r.wage;
        yearBefore.base += r.base;
        yearBefore.top += r.top;
      }
    }
    return { ...p, avgManual: p.opening?.averageEarnings ?? 0, approvedGross, yearBefore };
  }
  paidReports(month: YearMonth): PayFacts['paidReports'] {
    return this.paid.filter((x) => x.month < month);
  }
}

const asRow = (
  r: typeof paySheetRows.$inferSelect,
  reps: readonly (typeof paySheetReports.$inferSelect)[],
): PayRow => ({
  personId: r.personId!,
  name: r.personName,
  kind: r.kind,
  post: r.position,
  lines: r.lines as unknown as PayRowLine[],
  gross: r.gross,
  sick: r.sick,
  soc: r.social,
  tax: r.tax,
  net: r.net,
  firm: r.firmSocial,
  top: r.taxTopUp,
  cost: r.cost,
  deduction: r.deduction,
  wage: r.average,
  wageForTax: r.averageApplied,
  base: r.taxBase,
  reports: reps.map((x) => ({
    reportId: x.reportId,
    value: x.back ? -x.amount : x.amount,
    back: x.back,
  })),
  noContract: false,
});

const ratesOf = (x: Record<string, number>): PayRates | null =>
  x.emp === undefined || x.firm === undefined
    ? null
    : { emp: x.emp, firm: x.firm, cap: x.cap ?? null, avgWage: x.avgWage ?? 0 };

const accountOf = (r: {
  accountKind: FirmAccountKind;
  accountId: string | null;
  accountLabel: string;
}): PayAccountRef => ({ kind: r.accountKind, id: r.accountId, label: r.accountLabel });

/** Прочитать книгу. Кому она видна, решает база: «Видеть зарплату всех», «Рассчитывать зарплату», владелец. */
export async function loadPayBook(tx: Tx, today: IsoDate): Promise<PayBook> {
  const live = (t: { deletedAt: typeof payTerms.deletedAt }) => isNull(t.deletedAt);
  const [
    [settings],
    staff,
    workers,
    wallets,
    phoneCodes,
    terms,
    openings,
    dismissals,
    absences,
    premiums,
    hours,
    sheets,
    rows,
    reps,
    lists,
    listRows,
    outs,
    taxes,
    holds,
    calendar,
    socfund,
    wages,
  ] = await Promise.all([
    tx.select().from(firmSettings),
    tx
      .select({
        id: employees.id,
        name: employees.fullName,
        short: employees.shortName,
        active: employees.active,
        userId: employees.userId,
        roleName: roles.name,
        owner: roles.isOwner,
      })
      .from(employees)
      .innerJoin(roles, eq(roles.id, employees.roleId))
      .orderBy(asc(employees.fullName), asc(employees.id)),
    tx.select().from(payWorkers).orderBy(asc(payWorkers.name), asc(payWorkers.id)),
    tx
      .select({
        employeeId: employeeWallets.employeeId,
        kind: employeeWallets.kind,
        accountNo: employeeWallets.accountNo,
        phone: employeeWallets.phone,
        phoneBanks: employeeWallets.phoneBanks,
        bank: banks.name,
      })
      .from(employeeWallets)
      .leftJoin(banks, eq(banks.code, employeeWallets.bankCode))
      .orderBy(sql`${employeeWallets.isMain} desc`, asc(employeeWallets.createdAt)),
    phoneCodeList(tx),
    tx
      .select({
        term: payTerms,
        author: sql<
          string | null
        >`(select e.short_name from employees e where e.user_id = ${payTerms.createdBy} limit 1)`,
      })
      .from(payTerms)
      .where(live(payTerms))
      .orderBy(asc(payTerms.fromDate)),
    tx.select().from(payOpenings),
    tx.select().from(payDismissals).where(isNull(payDismissals.deletedAt)),
    tx
      .select()
      .from(payAbsences)
      .where(isNull(payAbsences.deletedAt))
      .orderBy(asc(payAbsences.fromDate), asc(payAbsences.id)),
    tx
      .select()
      .from(payPremiums)
      .where(isNull(payPremiums.deletedAt))
      .orderBy(asc(payPremiums.createdAt), asc(payPremiums.id)),
    tx.select().from(payTimesheetDays),
    tx
      .select({
        sheet: paySheets,
        approver: sql<
          string | null
        >`(select e.short_name from employees e where e.user_id = ${paySheets.approvedBy} limit 1)`,
      })
      .from(paySheets)
      .where(isNull(paySheets.deletedAt))
      .orderBy(asc(paySheets.month)),
    tx.select().from(paySheetRows).orderBy(asc(paySheetRows.sortOrder)),
    tx
      .select({ rep: paySheetReports, status: reports.status })
      .from(paySheetReports)
      .innerJoin(reports, eq(reports.id, paySheetReports.reportId)),
    tx.select().from(payLists).orderBy(asc(payLists.createdAt), asc(payLists.id)),
    tx.select().from(payListRows).orderBy(asc(payListRows.sortOrder), asc(payListRows.id)),
    tx
      .select()
      .from(payOuts)
      .where(isNull(payOuts.deletedAt))
      .orderBy(asc(payOuts.paidOn), asc(payOuts.createdAt)),
    tx
      .select()
      .from(payTaxPayments)
      .where(isNull(payTaxPayments.deletedAt))
      .orderBy(asc(payTaxPayments.paidOn), asc(payTaxPayments.createdAt)),
    tx
      .select()
      .from(payWithholdings)
      .where(isNull(payWithholdings.deletedAt))
      .orderBy(asc(payWithholdings.createdAt)),
    productionCalendarEntries(tx),
    socfundDict(tx, []),
    // ОТКЛОНЕНИЕ: docs/deviations.md#У2-3 — района у организации в продукте нет: берётся Бишкек, как в прототипе без района.
    tx
      .select({
        from: avgWages.validFrom,
        amount: sql<number>`coalesce(${avgWages.fullAmount}, ${avgWages.amount})`.mapWith(Number),
      })
      .from(avgWages)
      .where(
        and(
          eq(avgWages.active, true),
          sql`${avgWages.place} like '%Бишкек%'`,
          sql`coalesce(${avgWages.fullAmount}, ${avgWages.amount}) is not null`,
        ),
      )
      .orderBy(asc(avgWages.validFrom)),
  ]);

  const termsOf = byId(terms.map((x) => ({ ...x.term, author: x.author })));
  const absencesOf = byId(absences);
  const premiumsOf = byId(premiums);
  const hoursOf = byId(hours);
  const openingOf = byId(openings);
  const firedOf = byId(dismissals);
  const info = (
    base: Pick<
      PayPersonInfo,
      | 'id'
      | 'name'
      | 'short'
      | 'login'
      | 'active'
      | 'userId'
      | 'roleName'
      | 'owner'
      | 'requisites'
      | 'version'
    >,
  ): PayPersonInfo => {
    const [opening] = openingOf(base.id);
    const [fired] = firedOf(base.id);
    return {
      ...base,
      terms: termsOf(base.id).map((t) => ({
        id: t.id,
        version: t.version,
        author: t.author,
        from: t.fromDate,
        kind: t.kind,
        post: t.position,
        hired: t.hiredOn,
        rate: t.rate,
        extraDeduction: t.extraDeduction,
        methods: t.methods,
        trialUntil: t.internshipUntil,
        hasContract: t.contractNumber !== '',
        contractNumber: t.contractNumber,
        contractDate: t.contractDate,
        noAvg: t.noAvg,
      })),
      absences: absencesOf(base.id).map((a) => ({
        id: a.id,
        version: a.version,
        kind: a.kind,
        from: a.fromDate,
        to: a.toDate,
        sum: a.sickAmount,
      })),
      premiums: premiumsOf(base.id).map((x) => ({
        id: x.id,
        version: x.version,
        month: monthOfDate(x.month),
        sum: x.amount,
        reason: x.reason,
        monthly: x.everyMonth,
        until: x.untilMonth ? monthOfDate(x.untilMonth) : null,
        correction: x.correction,
      })),
      dismissal: fired ? { date: fired.dismissedOn, days: fired.compensationDays } : null,
      opening: opening
        ? {
            ytdGross: opening.ytdGross,
            ytdSocial: opening.ytdSocial,
            ytdTax: opening.ytdTax,
            vacationLeft: opening.vacationLeft,
            averageEarnings: opening.averageEarnings,
            version: opening.version,
          }
        : null,
      hours: Object.fromEntries(hoursOf(base.id).map((h) => [h.day, h.hours])),
    };
  };
  const bankNames = await bankNamesOf(
    tx,
    wallets.flatMap((w) => w.phoneBanks),
  );
  const walletOf = (employeeId: string): string => {
    const w = wallets.find((x) => x.employeeId === employeeId);
    if (!w) return '';
    const bank =
      w.kind === 'phone' ? w.phoneBanks.map((c) => bankNames.get(c) ?? c).join(', ') : w.bank;
    return [bank, requisiteNumberText(w, phoneCodes)].filter(Boolean).join(' ');
  };
  const people = [
    ...staff.map((e) => info({ ...e, login: true, requisites: walletOf(e.id), version: null })),
    ...workers.map((w) =>
      info({
        id: w.id,
        name: w.name,
        short: w.name,
        login: false,
        active: w.active,
        userId: null,
        roleName: '',
        owner: false,
        requisites: w.requisites,
        version: w.version,
      }),
    ),
  ];

  const repsBy = new Map<string, (typeof paySheetReports.$inferSelect)[]>();
  for (const { rep } of reps) {
    const key = `${rep.sheetId}|${rep.variant}|${rep.personId}`;
    repsBy.set(key, [...(repsBy.get(key) ?? []), rep]);
  }
  const rowsOf = (sheetId: string, variant: PayRowVariant) =>
    rows
      .filter((r) => r.sheetId === sheetId && r.variant === variant)
      .map((r) => asRow(r, repsBy.get(`${sheetId}|${variant}|${r.personId}`) ?? []));
  const personOf = new Map(people.map((p) => [p.id, p]));
  const sheetInfos = sheets.map(({ sheet: s, approver }, i): PaySheetInfo => {
    const month = monthOfDate(s.month);
    const contract = (r: PayRow): PayRow => ({
      ...r,
      noContract:
        r.kind === 'st' && !payTermAt(personOf.get(r.personId)?.terms ?? [], month)?.hasContract,
    });
    return {
      id: s.id,
      no: i + 1,
      month,
      status: s.status,
      accruedOn: s.accruedOn ?? bishkekDate(s.createdAt),
      calculatedAt: s.calculatedAt,
      approvedAt: s.approvedAt,
      approvedBy: approver,
      config: s.config,
      fix: s.fixAt ? { reason: s.fixReason ?? '', at: s.fixAt } : null,
      fixCount: s.fixCount,
      version: s.version,
      rates: ratesOf(s.rates),
      rows: rowsOf(s.id, 'current').map(contract),
      fixRows: rowsOf(s.id, 'fix').map(contract),
    };
  });
  const monthOfSheet = new Map(sheetInfos.map((s) => [s.id, s.month]));

  return new PayBook(
    today,
    settings?.since ?? dateOfMonth(monthOfDate(today)),
    {
      tariff: settings?.tariff ?? FIRM_TARIFF_DEFAULT,
      methods: settings?.methods ?? FIRM_PAY_METHODS_DEFAULT,
      payDay: settings?.payDay ?? 5,
    },
    productionCalendar(calendar),
    socfund.guide.tariffs.find((t) => t.id === (settings?.tariff ?? FIRM_TARIFF_DEFAULT)) ?? null,
    wages,
    people,
    sheetInfos,
    lists.flatMap((l, i): PayListInfo[] =>
      l.deletedAt
        ? []
        : [
            {
              id: l.id,
              no: i + 1,
              month: monthOfDate(l.month),
              kind: l.kind,
              account: accountOf(l),
              paidOn: l.paidOn,
              percent: l.percent,
              version: l.version,
              rows: listRows
                .filter((r) => r.listId === l.id)
                .map((r) => ({ personId: r.personId!, amount: r.amount, off: r.off })),
            },
          ],
    ),
    outs.map((o) => ({
      id: o.id,
      listId: o.listId,
      personId: o.personId!,
      month: monthOfDate(o.month),
      kind: o.kind,
      date: o.paidOn,
      sum: o.amount,
      account: accountOf(o),
      version: o.version,
    })),
    taxes.map((x) => ({
      id: x.id,
      month: monthOfDate(x.month),
      kind: x.kind,
      sum: x.amount,
      date: x.paidOn,
      account: accountOf(x),
      note: x.note,
    })),
    holds.map((h) => ({
      id: h.id,
      personId: h.personId!,
      fromMonth: monthOfDate(h.overpaidMonth),
      month: monthOfDate(h.month),
      sum: h.amount,
      reason: h.reason,
    })),
    reps.flatMap(({ rep, status }) => {
      const month = monthOfSheet.get(rep.sheetId);
      return rep.active && month
        ? [
            {
              reportId: rep.reportId,
              personId: rep.personId!,
              value: rep.amount,
              month,
              stillDone: status === 'submitted',
            },
          ]
        : [];
    }),
  );
}

/** Контрагенты, которых обслуживают в месяце: не разовые, без паузы и «Месяца без обслуживания». */
export async function servedContractors(tx: Tx, month: YearMonth): Promise<string[]> {
  const list = await tx
    .select({ id: contractors.id })
    .from(contractors)
    .where(sql`${contractors.kind} <> 'oneoff'`);
  const ids = list.map((c) => c.id);
  const [periods, off] = await Promise.all([servicePeriodsOf(tx, ids), feeOffMonthsOf(tx, ids)]);
  return ids.filter(
    (id) =>
      periods.get(id)!.some((p) => p.from <= month && (p.to === null || p.to >= month)) &&
      !off.get(id)!.includes(month),
  );
}

/** От чего зависит расчёт месяца: люди, оплаты за обслуживание, отчёты, ответственные, табель. */
export async function payFactsOf(
  tx: Tx,
  book: PayBook,
  month: YearMonth,
  config: PaySheetConfig,
): Promise<PayFacts> {
  const from = dateOfMonth(month);
  const to = addDays(dateOfMonth(addMonths(month, 1)), -1);
  const people = book.inMonth(month);
  const uses = (k: 'fee' | 'cp' | 'rep') =>
    people.some((p) => payTermAt(p.terms, month)?.methods[k]);
  const byContractor = uses('fee') || uses('cp');
  const [served, payments, responsible, log, [org], done] = await Promise.all([
    uses('cp') ? servedContractors(tx, month) : [],
    uses('fee')
      ? tx
          .select({
            contractorId: feePayments.contractorId,
            date: feePayments.paidOn,
            amount: feePayments.amount,
            back: feePayments.back,
          })
          .from(feePayments)
          .where(
            and(
              isNull(feePayments.deletedAt),
              gte(feePayments.paidOn, from),
              lte(feePayments.paidOn, to),
            ),
          )
      : [],
    byContractor
      ? tx
          .select({ id: contractors.id, current: contractors.responsibleEmployeeId })
          .from(contractors)
      : [],
    byContractor ? tx.select().from(contractorResponsibleLog) : [],
    tx.select({ confirm: orgSettings.reportConfirm }).from(orgSettings),
    uses('rep')
      ? tx
          .select({
            id: reports.id,
            type: reports.reportTypeCode,
            submittedOn: reports.submittedOn,
            submittedAt: reports.submittedAt,
            confirmedAt: reports.confirmedAt,
            responsible: reports.responsibleEmployeeId,
            author: sql<
              string | null
            >`(select e.id from employees e where e.user_id = ${reports.submittedBy} limit 1)`,
          })
          .from(reports)
          .where(
            and(
              eq(reports.status, 'submitted'),
              eq(reports.superseded, false),
              // Закрытый владельцем за прошлое («Закрыть прошлые отчёты») в сданные за месяц не входит.
              eq(reports.closedSubmit, false),
              // С запасом в сутки: день считается по Бишкеку ниже.
              or(
                sql`${reports.submittedAt} between ${addDays(from, -1)}::date and ${addDays(to, 2)}::date`,
                sql`${reports.confirmedAt} between ${addDays(from, -1)}::date and ${addDays(to, 2)}::date`,
                and(
                  isNull(reports.submittedAt),
                  gte(reports.submittedOn, from),
                  lte(reports.submittedOn, to),
                ),
              ),
            ),
          )
      : [],
  ]);
  const logs = new Map<string, (typeof log)[number][]>();
  for (const x of log) logs.set(x.contractorId, [...(logs.get(x.contractorId) ?? []), x]);
  return {
    month,
    start: book.start,
    calendar: book.calendar,
    rates: book.rates(month),
    people: people.map((p) => book.personAt(p, month)),
    config,
    responsible: new Map(
      responsible.map((c) => [
        c.id,
        {
          current: c.current,
          log: (logs.get(c.id) ?? []).map((x) => ({
            from: x.fromDate,
            personId: x.employeeId,
            was: x.previousEmployeeId,
          })),
        },
      ]),
    ),
    served,
    feePayments: payments,
    reports: done.flatMap((r) => {
      const at = org?.confirm ? r.confirmedAt : r.submittedAt;
      const doneOn = at ? bishkekDate(at) : org?.confirm ? null : r.submittedOn;
      return doneOn && monthOfDate(doneOn) === month
        ? [{ id: r.id, type: r.type, personId: r.author ?? r.responsible, doneOn }]
        : [];
    }),
    reportSums: book.settings.methods.rep.by,
    paidReports: book.paidReports(month),
  };
}

/** Расчёт месяца по сегодняшним данным (прототип `maBuild`). */
export async function payMonthRows(
  tx: Tx,
  book: PayBook,
  month: YearMonth,
  config: PaySheetConfig = {},
): Promise<PayRow[]> {
  return payBuild(await payFactsOf(tx, book, month, config));
}
