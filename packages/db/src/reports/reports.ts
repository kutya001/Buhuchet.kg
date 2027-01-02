import {
  activeSingleTax,
  assignmentRateOther,
  assignmentRateText,
  calForecastStarts,
  defaultAssignmentFrom,
  dueRuleText,
  effectiveRule,
  installmentPayDue,
  periodEnd,
  servedWithin,
  type AssignmentEnRate,
  type CompatibilityRate,
  type CompatibilitySubject,
  type DueRule,
  OPEN_REPORT_STATUSES,
  pastPeriods,
  shiftPeriod,
  periodInAssignment,
  periodsDue,
  placesForPeriod,
  periodStartOf,
  productionCalendar,
  RecordChangedError,
  RecordNotFoundError,
  reportDue,
  restoredByAssignment,
  revisionDue,
  type EffectiveRule,
  type HistoryChange,
  type IsoDate,
  type PayerKind,
  type ProductionCalendar,
  type ReportDue,
  type ReportAct,
  type ReportPeriod,
  type ReportRowPeriod,
  type ReportStatus,
  type ReportTypeRule,
  type RateAddition,
  type StatusDueRule,
  type Translate,
  type YearMonth,
  addDays,
  enZeroIp,
  nextWorkingDay,
  TERM_PERIOD,
  termEnd,
  dueBenefitsAt,
  monthOf,
} from '@buhuchet/domain';
import {
  and,
  asc,
  count,
  eq,
  getTableName,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias, type PgInsertValue } from 'drizzle-orm/pg-core';
import type { Tx } from '../client';
import { writeHistory } from '../history';
import { assertMonthOpen, monthLock } from '../mgmt/closing/month-lock';
import { productionCalendarEntries } from '../platform-dicts/platform-dicts';
import { contractorInfoRows } from '../contractors/contractor-info';
import { placesOf, type ContractorPlaceRow } from '../contractors/contractor-places';
import { everServed, reportPeriodsOf } from '../contractors/service-periods';
import {
  assignments,
  authorities,
  contractorBenefits,
  contractorPlaces,
  contractors,
  dueChangeReasons,
  employees,
  fileLinks,
  files,
  moneyAllocations,
  moneyOperations,
  orgReportTypes,
  ownershipForms,
  reportDueChanges,
  reports,
  reportTypeRegimes,
  reportTypes,
  singleTaxRates,
  statusHistory,
  taxBenefitDueRules,
  taxBenefits,
  taxOffices,
  taxRegimes,
} from '../schema';
import { mineSql } from '../staff/substitutions';

/**
 * Модуль «Отчеты для сдачи»: назначения отчётов контрагентам и отчёты к сдаче организации из контекста
 * `withOrgContext` (RLS). Сроки считает `@buhuchet/domain` (`effectiveRule`, `reportDue`,
 * `periodsDue`); здесь — что прочитать и что записать. Отчёты создаются только недостающие (ключ
 * «контрагент + вид + период + дата события + версия + место учёта», `reports_period_key`), поэтому задача по
 * расписанию и повтор действия безопасны. История назначений — в `audit_log` (entity `assignment`,
 * с `contractor_id`), смены статуса — в «Истории статусов».
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Вид отчёта: правило сроков и то, что нужно назначению и отчёту. */
export interface ReportTypeInfo extends ReportTypeRule {
  name: string;
  shortName: string;
  active: boolean;
  eventLabel: string;
  rates: string[];
}

/** Виды каталога по кодам (без кодов — все). */
export async function reportTypeInfos(
  tx: Tx,
  codes?: readonly string[],
): Promise<Map<string, ReportTypeInfo>> {
  if (codes && codes.length === 0) return new Map();
  const rows = await tx
    .select({
      code: reportTypes.code,
      name: reportTypes.name,
      shortName: reportTypes.shortName,
      active: reportTypes.active,
      kind: reportTypes.kind,
      period: reportTypes.period,
      dueDay: reportTypes.dueDay,
      dueAfter: reportTypes.dueAfter,
      dueMonth: reportTypes.dueMonth,
      dueFrom: reportTypes.dueFrom,
      payDay: reportTypes.payDay,
      payAfter: reportTypes.payAfter,
      payMonth: reportTypes.payMonth,
      paySchedule: reportTypes.paySchedule,
      shiftToWorkday: reportTypes.shiftToWorkday,
      skipQuarters: reportTypes.skipQuarters,
      oneOff: reportTypes.oneOff,
      eventLabel: reportTypes.eventLabel,
      periodPerAssignment: reportTypes.periodPerAssignment,
      perDays: reportTypes.perDays,
      act: reportTypes.act,
      rates: reportTypes.rates,
    })
    .from(reportTypes)
    .where(codes ? inArray(reportTypes.code, [...codes]) : undefined);
  return new Map(rows.map((r) => [r.code, r]));
}

/** Вид отчёта для проверок назначения и разового отчёта: правило, ставки, подключён ли в организации. */
export interface AssignableType extends ReportTypeInfo {
  rateAdditions: RateAddition[];
  /** «Плательщик» и коды «Применимых режимов» — подходит ли вид контрагенту. */
  payer: PayerKind;
  regimes: string[];
  /** Подключён в организации («Справочники → Виды отчётов»). */
  enabled: boolean;
}

/** Вид каталога с настройкой организации; null — такого вида нет. */
export async function assignableType(tx: Tx, code: string): Promise<AssignableType | null> {
  const info = (await reportTypeInfos(tx, [code])).get(code);
  if (!info) return null;
  const [[extra], regimes, [org]] = await Promise.all([
    tx
      .select({ rateAdditions: reportTypes.rateAdditions, payer: reportTypes.payer })
      .from(reportTypes)
      .where(eq(reportTypes.code, code)),
    // Только «применяется»: «не применяется» — не режим вида (как каталог `listReportTypes`, сетка и
    // окно массового назначения).
    tx
      .select({ code: reportTypeRegimes.regimeCode })
      .from(reportTypeRegimes)
      .where(
        and(eq(reportTypeRegimes.reportTypeCode, code), eq(reportTypeRegimes.relation, 'applies')),
      ),
    // FOR SHARE: одновременное отключение вида ждёт конца назначения и видит его (п. А-2 docs/decisions.md).
    tx
      .select({ enabled: orgReportTypes.enabled })
      .from(orgReportTypes)
      .where(eq(orgReportTypes.reportTypeCode, code))
      .for('share'),
  ]);
  return {
    ...info,
    rateAdditions: extra?.rateAdditions ?? [],
    payer: extra?.payer ?? 'all',
    regimes: regimes.map((r) => r.code),
    enabled: org?.enabled ?? false,
  };
}

const regime1 = alias(taxRegimes, 'cp_regime1');
const regime2 = alias(taxRegimes, 'cp_regime2');

/** Строки справочника «Ставки единого налога» для проверки и текста ставки. */
export async function singleTaxRateRows(tx: Tx): Promise<CompatibilityRate[]> {
  return tx
    .select({
      code: singleTaxRates.code,
      rate: singleTaxRates.rate,
      rateCashless: singleTaxRates.rateCashless,
      rateCash: singleTaxRates.rateCash,
      periods: singleTaxRates.periods,
      addsTo: singleTaxRates.addsTo,
    })
    .from(singleTaxRates);
}

/**
 * Контрагент для проверки «подходит ли вид» (прототип compatible): форма собственности, режимы по
 * порядку и строки ЕНС действующего назначения единого налога. Контрагента уже проверили на область.
 */
export async function compatibilitySubject(
  tx: Tx,
  contractorId: string,
): Promise<CompatibilitySubject> {
  const [[row], current] = await Promise.all([
    tx
      .select({
        formCode: contractors.formCode,
        formName: ownershipForms.name,
        declarationFor: ownershipForms.declarationFor,
        regime: regime1.code,
        regimeName: regime1.name,
        regime2: regime2.code,
        regime2Name: regime2.name,
      })
      .from(contractors)
      .innerJoin(ownershipForms, eq(ownershipForms.code, contractors.formCode))
      .leftJoin(regime1, eq(regime1.code, contractors.regimeCode))
      .leftJoin(regime2, eq(regime2.code, contractors.regime2Code))
      .where(eq(contractors.id, contractorId)),
    tx
      .select({
        reportTypeCode: assignments.reportTypeCode,
        endedOn: assignments.endedOn,
        enRates: assignments.enRates,
      })
      .from(assignments)
      .where(eq(assignments.contractorId, contractorId))
      .orderBy(asc(assignments.createdAt)),
  ]);
  if (!row) throw new RecordNotFoundError('contractor', contractorId);
  return {
    form: { code: row.formCode, name: row.formName, declarationFor: row.declarationFor },
    regimes: [
      ...(row.regime ? [{ code: row.regime, name: row.regimeName! }] : []),
      ...(row.regime2 ? [{ code: row.regime2, name: row.regime2Name! }] : []),
    ],
    singleTax: activeSingleTax(current),
  };
}

/** Причина из справочника «Причины изменения срока отчёта»; null — нет такой. */
export async function dueChangeReason(
  tx: Tx,
  code: string,
): Promise<{ name: string; active: boolean } | null> {
  const [row] = await tx
    .select({ name: dueChangeReasons.name, active: dueChangeReasons.active })
    .from(dueChangeReasons)
    .where(eq(dueChangeReasons.code, code));
  return row ?? null;
}

/** Производственный календарь КР для переноса сроков. */
export async function calendarOf(tx: Tx): Promise<ProductionCalendar> {
  return productionCalendar(await productionCalendarEntries(tx));
}

const ruleKey = (contractorId: string, typeCode: string) => `${contractorId}:${typeCode}`;

/**
 * Сроки по статусам контрагентов (прототип tOv, benLive): статус действует, пока сегодня в его датах
 * «Действует с / по» и он не отключён в справочнике; из нескольких статусов со своим сроком одного вида
 * берётся первый по коду.
 */
export async function statusDueRules(
  tx: Tx,
  contractorIds: readonly string[],
  today: IsoDate,
): Promise<Map<string, StatusDueRule>> {
  if (contractorIds.length === 0) return new Map();
  const rows = await tx
    .select({
      contractorId: contractorBenefits.contractorId,
      reportTypeCode: taxBenefitDueRules.reportTypeCode,
      benefitCode: taxBenefitDueRules.benefitCode,
      dueDay: taxBenefitDueRules.dueDay,
      dueAfter: taxBenefitDueRules.dueAfter,
      dueMonth: taxBenefitDueRules.dueMonth,
      payDay: taxBenefitDueRules.payDay,
      payAfter: taxBenefitDueRules.payAfter,
    })
    .from(contractorBenefits)
    .innerJoin(
      taxBenefitDueRules,
      eq(taxBenefitDueRules.benefitCode, contractorBenefits.benefitCode),
    )
    .innerJoin(taxBenefits, eq(taxBenefits.code, contractorBenefits.benefitCode))
    .where(
      and(
        inArray(contractorBenefits.contractorId, [...contractorIds]),
        eq(taxBenefits.active, true),
        or(isNull(contractorBenefits.validFrom), lte(contractorBenefits.validFrom, today)),
        or(isNull(contractorBenefits.validTo), gte(contractorBenefits.validTo, today)),
      ),
    )
    .orderBy(asc(contractorBenefits.benefitCode));
  const out = new Map<string, StatusDueRule>();
  for (const { contractorId, reportTypeCode, ...rule } of rows) {
    const key = ruleKey(contractorId, reportTypeCode);
    if (!out.has(key)) out.set(key, rule);
  }
  return out;
}

/** Правило срока по статусу контрагента для отчёта вида за период, начатый `start`. */
export type StatusRuleAt = (
  contractorId: string,
  reportTypeCode: string,
  start: IsoDate,
) => StatusDueRule | null;

/**
 * Льготы контрагента для срока отчёта за период, начатый `start` («Действует с», доработки 26.12.2026, П5;
 * прототип `cpAtRep(r, true)`): перемены с месяца на отчёты до него не действуют, перемены «сейчас» — как
 * раньше, для всех открытых отчётов. null — перемен с месяца не было: действуют нынешние льготы.
 */
export async function benefitsByPeriod(
  tx: Tx,
  contractorIds: readonly string[],
  today: IsoDate,
): Promise<(contractorId: string, start: IsoDate) => string[] | null> {
  const past = new Map(
    [...(await contractorInfoRows(tx, contractorIds))].flatMap(([id, rows]) => {
      const f = dueBenefitsAt(rows);
      return f ? [[id, f] as const] : [];
    }),
  );
  if (!past.size) return () => null;
  const rows = await tx
    .select()
    .from(contractorBenefits)
    .where(inArray(contractorBenefits.contractorId, [...past.keys()]));
  const now = (id: string) =>
    rows
      .filter((b) => b.contractorId === id)
      .map((b) => ({ code: b.benefitCode, from: b.validFrom, to: b.validTo }));
  return (id, start) => {
    const f = past.get(id);
    if (!f) return null;
    return f(monthOf(start), now(id))
      .filter((b) => (!b.from || b.from <= today) && (!b.to || b.to >= today))
      .map((b) => b.code)
      .sort();
  };
}

/** Сроки по статусам для каждого периода: `statusDueRules` с учётом «Действует с» (`benefitsByPeriod`). */
export async function statusRulesByPeriod(
  tx: Tx,
  contractorIds: readonly string[],
  today: IsoDate,
): Promise<{ at: StatusRuleAt; codes: string[] }> {
  const [now, byPeriod, rules] = await Promise.all([
    statusDueRules(tx, contractorIds, today),
    benefitsByPeriod(tx, contractorIds, today),
    tx
      .select({ rule: taxBenefitDueRules })
      .from(taxBenefitDueRules)
      .innerJoin(taxBenefits, eq(taxBenefits.code, taxBenefitDueRules.benefitCode))
      .where(eq(taxBenefits.active, true))
      .orderBy(asc(taxBenefitDueRules.benefitCode)),
  ]);
  return {
    codes: rules.map((x) => x.rule.benefitCode),
    at: (id, type, start) => {
      const held = byPeriod(id, start);
      if (!held) return now.get(ruleKey(id, type)) ?? null;
      const hit = rules.find(
        (x) => x.rule.reportTypeCode === type && held.includes(x.rule.benefitCode),
      );
      if (!hit) return null;
      const { reportTypeCode: _type, ...rule } = hit.rule;
      return rule;
    },
  };
}

/** Назначение с тем, что нужно для отчётов. */
type AssignmentRow = typeof assignments.$inferSelect;

/** Правило сроков отчётов назначения: вид, статус контрагента и срок в назначении. */
export function assignmentRule(
  type: ReportTypeRule,
  a: Pick<AssignmentRow, 'dueDay' | 'ownPeriod' | 'ownDay' | 'ownMonth'> & {
    ownDays?: number | null;
  },
  status: StatusDueRule | null,
): EffectiveRule {
  return effectiveRule(
    type,
    {
      dueDay: a.dueDay,
      ownPeriod: a.ownPeriod,
      ownDay: a.ownDay,
      ownMonth: a.ownMonth,
      ownDays: a.ownDays ?? null,
    },
    status,
  );
}

/** Форма собственности контрагента — ИП: для правила «ЕН 0 %» (`enZeroIp`). */
const IP_FORM = sql<boolean>`${ownershipForms.declarationFor} = 'ip'`;

/** Поля нового отчёта по правилу и периоду. */
function reportValues(
  rule: EffectiveRule,
  start: IsoDate,
  calendar: ProductionCalendar,
  base: {
    contractorId: string;
    assignmentId: string | null;
    responsibleEmployeeId: string | null;
    fixedAmount: number | null;
    /** Место учёта (доработки 11.12.2026): пусто — основное. */
    placeId?: string | null;
    /** ИП на ставке ЕН 0 %: отчёт сразу «Не требуется» (доработки 19.12.2026, П6). */
    enZero?: boolean;
    /** Срок строки «По сроку в днях»; задан — строка с периодом 'D' (доработки 19.12.2026, П6). */
    termDays?: number | null;
  },
): PgInsertValue<typeof reports> {
  const termDays = base.termDays ?? null;
  const ref =
    termDays === null
      ? { period: rule.period, start }
      : { period: TERM_PERIOD, start, days: termDays };
  const due = reportDue(rule, ref, calendar);
  const auto = base.fixedAmount !== null && rule.act !== 'sub';
  return {
    contractorId: base.contractorId,
    reportTypeCode: rule.code,
    assignmentId: base.assignmentId,
    period: ref.period,
    periodStart: start,
    termDays,
    ...(base.enZero ? { status: 'not_required' as const } : {}),
    act: rule.act,
    dueBase: due.base,
    dueDate: due.due,
    payDue: due.payDue,
    amount: auto ? base.fixedAmount : null,
    amountAuto: auto,
    responsibleEmployeeId: base.responsibleEmployeeId,
    placeId: base.placeId ?? null,
    createdBy: sql`app.current_user_id()`,
    updatedBy: sql`app.current_user_id()`,
  };
}

/**
 * Основное место и места учёта, где вид сдаётся за период (доработки 11.12.2026, места учёта, П3; прототип v208
 * `assignTypes`: `[null, ...plsFor(c, t, p)]`): контрагент + вид + период + место = один отчёт.
 */
function placeIdsFor(
  places: readonly ContractorPlaceRow[],
  rule: EffectiveRule,
  start: IsoDate,
): (string | null)[] {
  if (places.length === 0) return [null];
  return [
    null,
    ...placesForPeriod(places, rule.code, start.slice(0, 7), lastMonth(rule.period, start)).map(
      (p) => p.id,
    ),
  ];
}

/** Вставить отчёты, которых ещё нет; у новых — первая запись «Истории статусов». */
async function insertMissing(
  tx: Tx,
  all: PgInsertValue<typeof reports>[],
  reason?: string,
): Promise<{ id: string; status: ReportStatus }[]> {
  // Со сроком в закрытом месяце отчёт не создаётся (прототип v229: `mcDate(dueOf(…).due, 'rep')`).
  const lock = await monthLock(tx);
  const values = all.filter((v) => !lock.shut('rep', v.dueDate as IsoDate));
  const out: { id: string; status: ReportStatus }[] = [];
  // Пачками: у postgres.js не больше 65 535 параметров в запросе.
  for (let i = 0; i < values.length; i += 1000) {
    const inserted = await tx
      .insert(reports)
      .values(values.slice(i, i + 1000))
      .onConflictDoNothing()
      .returning({ id: reports.id, status: reports.status });
    out.push(...inserted);
  }
  for (let i = 0; i < out.length; i += 5000) {
    const part = out.slice(i, i + 5000);
    if (part.length) {
      await tx.insert(statusHistory).values(
        part.map((r) => ({
          scale: 'report' as const,
          entityId: r.id,
          toStatus: r.status,
          ...(reason ? { reason } : {}),
        })),
      );
    }
  }
  return out;
}

/** Последний месяц периода отчёта: у квартального — третий, у годового — декабрь. */
const lastMonth = (period: ReportPeriod, start: IsoDate): YearMonth =>
  periodEnd({ period, start }).slice(0, 7);

/**
 * Отчёты по действующим назначениям на сегодня (ТЗ «По каждому назначению система сама создаёт отчёт
 * на каждый период: на текущий и на один вперёд»; прототип assignTypes): только недостающие, только за
 * периоды, в которых контрагент обслуживался хоть месяц (ТЗ «Приостановить»: «с этого месяца не
 * создаются … новые отчёты»; квартал и год — `servedWithin`, docs/deviations.md п. В-11), не у архивных
 * и только по действующим видам каталога; разовые виды — через «Разовый отчёт». Без условий — все
 * назначения организации (задача по расписанию).
 */
export async function createDueReports(
  tx: Tx,
  options: {
    today: IsoDate;
    contractorIds?: readonly string[];
    assignmentIds?: readonly string[];
    calendar?: ProductionCalendar;
    /**
     * «Действует с» первой строки «По сроку в днях» по назначению (окно «Ставки и сроки отчётов»; доработки
     * 19.12.2026, П6); нет — сегодня.
     */
    termStarts?: ReadonlyMap<string, IsoDate>;
    /**
     * Назначили вид или сменили способ: первая строка «По сроку в днях» нужна сейчас, занятая дата — отказ
     * `TermLineExistsError`, а не пропуск; текст — причина в истории отчёта, который уступил дату.
     */
    termReason?: string;
  },
): Promise<number> {
  const { today } = options;
  // Сначала — контрагенты, по номеру: правка назначения (`lockAssignee`, `lockAssignment`) и действие с
  // обслуживанием (`changeService`) блокируют контрагента FOR UPDATE, поэтому сохранённое во время
  // задачи она дождётся, а назначения и периоды обслуживания прочитает после блокировки — свежими.
  await tx
    .select({ id: contractors.id })
    .from(contractors)
    .where(
      and(
        ne(contractors.serviceStatus, 'archived'),
        everServed(),
        options.contractorIds ? inArray(contractors.id, [...options.contractorIds]) : undefined,
        options.assignmentIds
          ? inArray(
              contractors.id,
              tx
                .select({ id: assignments.contractorId })
                .from(assignments)
                .where(inArray(assignments.id, [...options.assignmentIds])),
            )
          : undefined,
      ),
    )
    .orderBy(asc(contractors.id))
    .for('share');
  const rows = await tx
    .select({
      a: assignments,
      contractorResponsible: contractors.responsibleEmployeeId,
      ip: IP_FORM,
    })
    .from(assignments)
    .innerJoin(contractors, eq(contractors.id, assignments.contractorId))
    .innerJoin(ownershipForms, eq(ownershipForms.code, contractors.formCode))
    .innerJoin(reportTypes, eq(reportTypes.code, assignments.reportTypeCode))
    .where(
      and(
        isNull(assignments.endedOn),
        ne(contractors.serviceStatus, 'archived'),
        // У разового регулярных отчётов нет (ТЗ «Непостоянные контрагенты»); у переведённого из постоянных —
        // только за месяцы обслуживания: их границу держат периоды и «до какого периода» назначений.
        everServed(),
        eq(reportTypes.active, true),
        eq(reportTypes.oneOff, false),
        options.contractorIds
          ? inArray(assignments.contractorId, [...options.contractorIds])
          : undefined,
        options.assignmentIds ? inArray(assignments.id, [...options.assignmentIds]) : undefined,
      ),
    )
    .orderBy(asc(assignments.contractorId), asc(assignments.reportTypeCode));
  if (rows.length === 0) return 0;
  const contractorIds = [...new Set(rows.map((r) => r.a.contractorId))];
  const [types, calendar, statuses, periods, places] = await Promise.all([
    reportTypeInfos(tx, [...new Set(rows.map((r) => r.a.reportTypeCode))]),
    options.calendar ?? calendarOf(tx),
    statusDueRules(tx, contractorIds, today),
    reportPeriodsOf(tx, contractorIds),
    placesOf(tx, contractorIds),
  ]);
  const ruled = rows.map((row) => ({
    ...row,
    rule: assignmentRule(
      types.get(row.a.reportTypeCode)!,
      row.a,
      statuses.get(ruleKey(row.a.contractorId, row.a.reportTypeCode)) ?? null,
    ),
  }));
  const values = ruled.flatMap(({ a, contractorResponsible, ip, rule }) => {
    const served = periods.get(a.contractorId)!;
    const own = places.get(a.contractorId) ?? [];
    const enZero = enZeroIp({ typeCode: a.reportTypeCode, ip, enRates: a.enRates });
    // ОТКЛОНЕНИЕ: docs/deviations.md#В-12 — прототип создаёт отчёты и за месяцы паузы, сразу «Не требуется».
    return periodsDue(rule, { today, from: a.fromMonth, until: a.untilMonth }, calendar)
      .filter((start) => servedWithin(served, start.slice(0, 7), lastMonth(rule.period, start)))
      .flatMap((start) =>
        placeIdsFor(own, rule, start).map((placeId) =>
          reportValues(rule, start, calendar, {
            contractorId: a.contractorId,
            assignmentId: a.id,
            responsibleEmployeeId: a.responsibleEmployeeId ?? contractorResponsible,
            fixedAmount: a.fixedAmount,
            placeId,
            enZero,
          }),
        ),
      );
  });
  const terms = ruled.filter((r) => r.rule.termDays !== null);
  if (terms.length) {
    values.push(
      ...(await termLineValues(tx, terms, {
        today,
        calendar,
        // Первая строка — только при сохранении назначения или обслуживания, не задачей по расписанию.
        first: Boolean(options.contractorIds || options.assignmentIds),
        termStarts: options.termStarts,
        reason: options.termReason,
      })),
    );
  }
  return (await insertMissing(tx, values)).length;
}

/**
 * Строки «По сроку в днях» (доработки 19.12.2026, П6; прототип v211 assignTypes, dLinesTick): следующая —
 * когда последняя строка оплачена полностью, с дня после её «Действует по» и с тем же сроком; первая — при
 * сохранении назначения, если открытой строки нет, с «Действует с» из окна или с сегодняшнего дня. Строки
 * — только основного места; после «до какого периода» следующие не создаются.
 */
async function termLineValues(
  tx: Tx,
  terms: readonly {
    a: AssignmentRow;
    contractorResponsible: string | null;
    rule: EffectiveRule;
  }[],
  o: {
    today: IsoDate;
    calendar: ProductionCalendar;
    first: boolean;
    termStarts?: ReadonlyMap<string, IsoDate>;
    reason?: string;
  },
): Promise<PgInsertValue<typeof reports>[]> {
  const lines = await tx
    .select({
      id: reports.id,
      contractorId: reports.contractorId,
      typeCode: reports.reportTypeCode,
      start: reports.periodStart,
      days: reports.termDays,
      status: reports.status,
      amount: reports.amount,
      paid: reports.paid,
    })
    .from(reports)
    .where(
      and(
        eq(reports.period, TERM_PERIOD),
        eq(reports.superseded, false),
        isNull(reports.placeId),
        inArray(reports.contractorId, [...new Set(terms.map((x) => x.a.contractorId))]),
        inArray(reports.reportTypeCode, [...new Set(terms.map((x) => x.a.reportTypeCode))]),
      ),
    )
    .orderBy(asc(reports.periodStart));
  const out: PgInsertValue<typeof reports>[] = [];
  for (const { a, contractorResponsible, rule } of terms) {
    const own = lines.filter(
      (l) => l.contractorId === a.contractorId && l.typeCode === a.reportTypeCode,
    );
    const last = own.at(-1);
    const base = {
      contractorId: a.contractorId,
      assignmentId: a.id,
      responsibleEmployeeId: a.responsibleEmployeeId ?? contractorResponsible,
      fixedAmount: a.fixedAmount,
    };
    const paidUp = last && last.amount !== null && last.amount > 0 && last.paid >= last.amount;
    if (last && paidUp) {
      let start = addDays(termEnd(last.start, last.days), 1);
      const wanted = () =>
        !own.some((l) => l.start === start) &&
        (a.untilMonth === null || start.slice(0, 7) <= a.untilMonth.slice(0, 7));
      let free = false;
      while (wanted() && !free) {
        const taken = await freeTermStart(tx, a, start, o.reason);
        if (!taken) free = true;
        // Эти дни уже закрыты календарным отчётом, с которым работали: строка — со дня после его периода.
        else if (taken.period !== TERM_PERIOD)
          start = addDays(periodEnd({ period: taken.period, start }), 1);
        else break;
      }
      if (free) {
        out.push(
          reportValues(rule, start, o.calendar, { ...base, termDays: last.days ?? rule.termDays }),
        );
      }
      continue;
    }
    if (!o.first || own.some((l) => OPEN_REPORT_STATUSES.has(l.status))) continue;
    const start = o.termStarts?.get(a.id) ?? o.today;
    const twin =
      own.find((l) => l.start === start) ?? (await freeTermStart(tx, a, start, o.reason));
    if (twin) {
      if (o.reason) throw new TermLineExistsError(twin.id);
      continue;
    }
    out.push(reportValues(rule, start, o.calendar, { ...base, termDays: rule.termDays }));
  }
  return out;
}

/**
 * Освободить дату начала строки «По сроку в днях»: у отчётов вида один ключ на дату начала
 * (`reports_period_key`), и календарный отчёт за период с той же даты (патент за январь и «Действует с»
 * 01.01) не дал бы строке появиться — без ошибки, `insertMissing` такие пропускает (docs/typical-mistakes.md
 * № 184). Календарный отчёт назначения, с которым не работали, удаляется с записью в истории: его дни
 * закрывает строка. Остаются отчёт с движением, уточнённый, с изменённым вручную сроком и «Разовый отчёт»:
 * такой возвращается — дату решает вызывающий. null — дата свободна.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-253 — прототип оставляет обе строки.
async function freeTermStart(
  tx: Tx,
  a: AssignmentRow,
  start: IsoDate,
  reason: string | undefined,
): Promise<{ id: string; period: ReportRowPeriod } | null> {
  const taken = and(
    eq(reports.contractorId, a.contractorId),
    eq(reports.reportTypeCode, a.reportTypeCode),
    eq(reports.periodStart, start),
    isNull(reports.eventDate),
    isNull(reports.placeId),
    eq(reports.revision, 0),
  );
  // Блокировка раньше проверки движения — как при смене способа в `updateAssignment`.
  const [row] = await tx
    .select({
      id: reports.id,
      period: reports.period,
      dueDate: reports.dueDate,
      amount: reports.amount,
    })
    .from(reports)
    .where(taken)
    .for('update');
  if (!row) return null;
  const gone = await tx
    .delete(reports)
    .where(
      and(
        eq(reports.id, row.id),
        ne(reports.period, TERM_PERIOD),
        isNotNull(reports.assignmentId),
        inArray(reports.status, ['todo', 'in_progress', 'not_required']),
        eq(reports.superseded, false),
        eq(reports.dueManual, false),
        noMovementSql,
      ),
    )
    .returning({ id: reports.id });
  if (gone.length === 0) return row;
  await writeHistory(tx, {
    entity: 'report',
    entityId: row.id,
    action: 'delete',
    changes: [
      { field: 'dueDate', from: row.dueDate },
      ...(row.amount === null ? [] : [{ field: 'amount', from: row.amount }]),
    ],
    ...(reason ? { reason } : {}),
    contractorId: a.contractorId,
  });
  return null;
}

/** Отчёт, которого ещё нет, — прогноз календаря (прототип v172 `calForecast`). */
export interface CalendarForecastRow {
  contractorId: string;
  contractorName: string;
  typeCode: string;
  typeShort: string;
  period: ReportPeriod;
  periodStart: IsoDate;
  due: IsoDate;
  responsibleId: string | null;
}

/**
 * Прогноз отчётов по назначениям «Кто что сдаёт» со сроком сдачи в днях с `from` по `to` (прототип
 * `calForecast`): те же назначения, что у задачи `reports.create-due` (действующие, у постоянных
 * неархивных и не приостановленных контрагентов, по действующим неразовым видам), периоды — в окне
 * назначения и обслуживания (`servedWithin`), отчёта за период ещё нет. `scope` — область «Свои»:
 * контрагент или назначение закреплены за сотрудником (те, чей отчёт он увидит). Срок с завтрашнего дня
 * и не дальше 12 месяцев отсекает вызывающий (`calEvents` домена).
 */
export async function calendarForecast(
  tx: Tx,
  o: { from: IsoDate; to: IsoDate; today: IsoDate; ownEmployeeId: string | null },
): Promise<CalendarForecastRow[]> {
  if (o.from > o.to) return [];
  const rows = await tx
    .select({
      a: assignments,
      contractorName: contractors.name,
      contractorResponsible: contractors.responsibleEmployeeId,
      typeShort: reportTypes.shortName,
    })
    .from(assignments)
    .innerJoin(contractors, eq(contractors.id, assignments.contractorId))
    .innerJoin(reportTypes, eq(reportTypes.code, assignments.reportTypeCode))
    .where(
      and(
        isNull(assignments.endedOn),
        eq(contractors.serviceStatus, 'active'),
        everServed(),
        eq(reportTypes.active, true),
        eq(reportTypes.oneOff, false),
        o.ownEmployeeId
          ? or(
              mineSql(contractors.responsibleEmployeeId, o.ownEmployeeId),
              mineSql(assignments.responsibleEmployeeId, o.ownEmployeeId),
            )
          : undefined,
      ),
    )
    .orderBy(asc(contractors.name), asc(assignments.contractorId), asc(assignments.reportTypeCode));
  if (rows.length === 0) return [];
  const contractorIds = [...new Set(rows.map((r) => r.a.contractorId))];
  const [types, calendar, statuses, periods, have] = await Promise.all([
    reportTypeInfos(tx, [...new Set(rows.map((r) => r.a.reportTypeCode))]),
    calendarOf(tx),
    statusDueRules(tx, contractorIds, o.today),
    reportPeriodsOf(tx, contractorIds),
    tx
      .select({
        contractorId: reports.contractorId,
        typeCode: reports.reportTypeCode,
        start: reports.periodStart,
      })
      .from(reports)
      // Периоды прогноза начинаются не раньше чем за 2 года до `from` (годовой отчёт сдают в следующем
      // году): старые отчёты не читаются.
      .where(
        and(
          eq(reports.superseded, false),
          inArray(reports.contractorId, contractorIds),
          // Прогноз — по основному месту (п. О-101): отчёты мест учёта его не закрывают.
          isNull(reports.placeId),
          gte(reports.periodStart, sql`(${o.from}::date - interval '24 months')::date`),
        ),
      ),
  ]);
  const exists = new Set(have.map((r) => `${r.contractorId}|${r.typeCode}|${r.start}`));
  return rows.flatMap(({ a, contractorName, contractorResponsible, typeShort }) => {
    const rule = assignmentRule(
      types.get(a.reportTypeCode)!,
      a,
      statuses.get(ruleKey(a.contractorId, a.reportTypeCode)) ?? null,
    );
    const served = periods.get(a.contractorId)!;
    const responsibleId = a.responsibleEmployeeId ?? contractorResponsible;
    return calForecastStarts(
      rule,
      { from: o.from, to: o.to, assignFrom: a.fromMonth, assignUntil: a.untilMonth },
      calendar,
    )
      .filter(
        (x) =>
          !exists.has(`${a.contractorId}|${a.reportTypeCode}|${x.start}`) &&
          servedWithin(served, x.start.slice(0, 7), lastMonth(rule.period, x.start)),
      )
      .map((x) => ({
        contractorId: a.contractorId,
        contractorName,
        typeCode: a.reportTypeCode,
        typeShort,
        period: rule.period,
        periodStart: x.start,
        due: x.due,
        responsibleId,
      }));
  });
}

/**
 * Отчёты за прошлые месяцы, отмеченные «досоздать» при откате приостановки (ТЗ «Откат приостановки»:
 * «предлагает досоздать за них … отчёты»; задача 2.12): закончившиеся периоды действующих назначений
 * контрагента, в которые входит один из `months`, только недостающие, «К сдаче» (срок мог пройти).
 */
export async function createMonthReports(
  tx: Tx,
  options: { contractorId: string; months: readonly YearMonth[]; today: IsoDate },
): Promise<number> {
  const { contractorId, months, today } = options;
  if (months.length === 0) return 0;
  // Без блокировки назначений: контрагент уже взят FOR UPDATE (`changeService`), а правка назначения
  // сначала ждёт контрагента.
  const rows = await tx
    .select({
      a: assignments,
      contractorResponsible: contractors.responsibleEmployeeId,
      ip: IP_FORM,
    })
    .from(assignments)
    .innerJoin(contractors, eq(contractors.id, assignments.contractorId))
    .innerJoin(ownershipForms, eq(ownershipForms.code, contractors.formCode))
    .innerJoin(reportTypes, eq(reportTypes.code, assignments.reportTypeCode))
    .where(
      and(
        eq(assignments.contractorId, contractorId),
        isNull(assignments.endedOn),
        ne(contractors.serviceStatus, 'archived'),
        eq(contractors.kind, 'regular'),
        eq(reportTypes.active, true),
        eq(reportTypes.oneOff, false),
      ),
    );
  if (rows.length === 0) return 0;
  const [types, calendar, statuses, places] = await Promise.all([
    reportTypeInfos(tx, [...new Set(rows.map((r) => r.a.reportTypeCode))]),
    calendarOf(tx),
    statusDueRules(tx, [contractorId], today),
    placesOf(tx, [contractorId]),
  ]);
  const own = places.get(contractorId) ?? [];
  const values = rows.flatMap(({ a, contractorResponsible, ip }) => {
    const rule = assignmentRule(
      types.get(a.reportTypeCode)!,
      a,
      statuses.get(ruleKey(a.contractorId, a.reportTypeCode)) ?? null,
    );
    // Строки «По сроку в днях» за прошлые месяцы не досоздаются (доработки 19.12.2026, П6).
    if (rule.termDays !== null) return [];
    return pastPeriods(rule.period, a.fromMonth, today, rule.skipQuarters)
      .filter((start) => {
        const last = lastMonth(rule.period, start);
        const picked = months.some((m) => start.slice(0, 7) <= m && m <= last);
        return picked && (!a.untilMonth || start <= a.untilMonth);
      })
      .flatMap((start) =>
        placeIdsFor(own, rule, start).map((placeId) =>
          reportValues(rule, start, calendar, {
            contractorId,
            assignmentId: a.id,
            responsibleEmployeeId: a.responsibleEmployeeId ?? contractorResponsible,
            fixedAmount: a.fixedAmount,
            placeId,
            enZero: enZeroIp({ typeCode: a.reportTypeCode, ip, enRates: a.enRates }),
          }),
        ),
      );
  });
  return (await insertMissing(tx, values)).length;
}

/** Сколько периодов назад смотрит окно «С какого периода» (прототип `MX_BACK`): 12 месяцев, 4 квартала, 2 полугодия, 2 года. */
const PLACE_PAST_BACK: Record<ReportPeriod, number> = { M: 12, Q: 4, H: 2, Y: 2 };

/** Прошлый период места учёта: вид, период, срок. */
export interface PlacePastItem {
  typeCode: string;
  typeShort: string;
  period: ReportPeriod;
  start: IsoDate;
  due: IsoDate;
}

/**
 * «Прошлые периоды» в окне места учёта (доработки 11.12.2026, места учёта, П3; прототип v210 `plPast`, `plPastMake`):
 * периоды до текущего (не глубже окна «С какого периода», `PLACE_PAST_BACK`) по действующим назначениям видов
 * места, в которых место действует хоть месяц и контрагент обслуживался; без тех, что создаёт ночная задача
 * (`periodsDue`), и без отчётов этого места, которые уже есть. С `create` — создаёт их «К сдаче» с причиной
 * в «Истории статусов». Контрагент уже взят FOR UPDATE.
 */
export async function placePastReports(
  tx: Tx,
  options: {
    contractorId: string;
    placeId: string | null;
    place: { from: YearMonth; to: YearMonth | null; types: readonly string[] };
    today: IsoDate;
    create?: { placeId: string; reason: string };
  },
): Promise<PlacePastItem[]> {
  const { contractorId, place, today } = options;
  if (place.types.length === 0) return [];
  const rows = await tx
    .select({
      a: assignments,
      contractorResponsible: contractors.responsibleEmployeeId,
      ip: IP_FORM,
    })
    .from(assignments)
    .innerJoin(contractors, eq(contractors.id, assignments.contractorId))
    .innerJoin(ownershipForms, eq(ownershipForms.code, contractors.formCode))
    .innerJoin(reportTypes, eq(reportTypes.code, assignments.reportTypeCode))
    .where(
      and(
        eq(assignments.contractorId, contractorId),
        isNull(assignments.endedOn),
        ne(contractors.serviceStatus, 'archived'),
        eq(contractors.kind, 'regular'),
        eq(reportTypes.active, true),
        eq(reportTypes.oneOff, false),
        inArray(assignments.reportTypeCode, [...place.types]),
      ),
    )
    .orderBy(asc(assignments.reportTypeCode));
  if (rows.length === 0) return [];
  const placeId = options.create?.placeId ?? options.placeId;
  const [types, calendar, statuses, periods, existing] = await Promise.all([
    reportTypeInfos(
      tx,
      rows.map((r) => r.a.reportTypeCode),
    ),
    calendarOf(tx),
    statusDueRules(tx, [contractorId], today),
    reportPeriodsOf(tx, [contractorId]),
    placeId
      ? tx
          .select({ code: reports.reportTypeCode, start: reports.periodStart })
          .from(reports)
          .where(and(eq(reports.placeId, placeId), eq(reports.superseded, false)))
      : Promise.resolve([]),
  ]);
  const has = new Set(existing.map((r) => `${r.code}|${r.start}`));
  const served = periods.get(contractorId) ?? [];
  const lock = await monthLock(tx);
  const items: (PlacePastItem & { value: PgInsertValue<typeof reports> })[] = [];
  for (const { a, contractorResponsible, ip } of rows) {
    const info = types.get(a.reportTypeCode);
    if (!info) continue;
    const rule = assignmentRule(
      info,
      a,
      statuses.get(ruleKey(contractorId, a.reportTypeCode)) ?? null,
    );
    // Строки «По сроку в днях» — только основного места и без прошлых периодов (доработки 19.12.2026, П6).
    if (rule.termDays !== null) continue;
    if (rule.oneOff) continue;
    const due = new Set(
      periodsDue(rule, { today, from: a.fromMonth, until: a.untilMonth }, calendar),
    );
    const current = periodStartOf(rule.period, today);
    for (let k = 1; k <= PLACE_PAST_BACK[rule.period]; k++) {
      const start = shiftPeriod(rule.period, current, -k);
      const first = start.slice(0, 7);
      const last = lastMonth(rule.period, start);
      if (
        rule.period === 'Q' &&
        rule.skipQuarters.includes(Math.floor((+start.slice(5, 7) - 1) / 3) + 1)
      )
        continue;
      if (last < place.from || (place.to && first > place.to)) continue;
      if (due.has(start) || has.has(`${a.reportTypeCode}|${start}`)) continue;
      if (!servedWithin(served, first, last)) continue;
      const value = reportValues(rule, start, calendar, {
        contractorId,
        assignmentId: a.id,
        responsibleEmployeeId: a.responsibleEmployeeId ?? contractorResponsible,
        fixedAmount: a.fixedAmount,
        placeId,
        enZero: enZeroIp({ typeCode: a.reportTypeCode, ip, enRates: a.enRates }),
      });
      if (lock.shut('rep', value.dueDate as IsoDate)) continue;
      items.push({
        typeCode: a.reportTypeCode,
        typeShort: info.shortName || a.reportTypeCode,
        period: rule.period,
        start,
        due: value.dueDate as IsoDate,
        value,
      });
    }
  }
  items.sort((x, y) =>
    x.start < y.start ? -1 : x.start > y.start ? 1 : x.typeCode < y.typeCode ? -1 : 1,
  );
  if (options.create && items.length) {
    // Первая запись «Истории статусов» — с причиной «Создан за прошлый период по месту учёта …» (прототип `plPastMake`).
    await insertMissing(
      tx,
      items.map((x) => x.value),
      options.create.reason,
    );
  }
  return items.map(({ value: _v, ...x }) => x);
}

/** Смена статуса отчётов системой (назначение снято или возвращено) с записью «Истории статусов». */
async function setStatuses(
  tx: Tx,
  rows: readonly { id: string; status: ReportStatus }[],
  to: ReportStatus,
  reason: string,
): Promise<void> {
  if (rows.length === 0) return;
  await tx
    .update(reports)
    .set({
      status: to,
      version: sql`${reports.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(
      inArray(
        reports.id,
        rows.map((r) => r.id),
      ),
    );
  await tx.insert(statusHistory).values(
    rows.map((r) => ({
      scale: 'report' as const,
      entityId: r.id,
      fromStatus: r.status,
      toStatus: to,
      reason,
    })),
  );
}

/** Отчёты контрагента по виду (последние версии), заблокированные до конца транзакции. */
function lockTypeReports(tx: Tx, contractorId: string, typeCode: string) {
  return tx
    .select({
      id: reports.id,
      status: reports.status,
      periodStart: reports.periodStart,
      eventDate: reports.eventDate,
      period: reports.period,
      dueBase: reports.dueBase,
      dueDate: reports.dueDate,
      payDue: reports.payDue,
      dueManual: reports.dueManual,
      submittedOn: reports.submittedOn,
      responsibleEmployeeId: reports.responsibleEmployeeId,
      assignmentId: reports.assignmentId,
      amount: reports.amount,
      paid: reports.paid,
      act: reports.act,
      amountAuto: reports.amountAuto,
    })
    .from(reports)
    .where(
      and(
        eq(reports.contractorId, contractorId),
        eq(reports.reportTypeCode, typeCode),
        eq(reports.superseded, false),
      ),
    )
    .orderBy(asc(reports.periodStart), asc(reports.id))
    .for('update');
}

/** Тексты, которые система пишет причиной в «Историю статусов». */
export interface AssignmentTexts {
  ended: string;
  restored: string;
  until: string;
  /** Причина в «Истории статусов» у прошлого периода, созданного при назначении. */
  past: string;
  /** То же, отмеченного сданным. */
  pastMarked: string;
  /** То же, отмеченного сданным и подтверждённым (сдача требует подтверждения). */
  pastConfirmed: string;
  /** Примечание подтверждения у отмеченного сданным (прототип: «Прошлый период отмечен при назначении»). */
  pastConfirmNote: string;
  /** Причина удаления несданного отчёта, когда в назначении изменили периодичность или срок. */
  ownRuleChanged: string;
}

/** Ввод назначения (поля формы; проверки значений — в API). */
export interface AssignmentInput {
  fromMonth: IsoDate;
  untilMonth: IsoDate | null;
  responsibleEmployeeId: string | null;
  rate: string | null;
  enRates: readonly AssignmentEnRate[];
  rateAdditions: readonly string[];
  dueDay: number | null;
  ownPeriod: ReportRowPeriod | null;
  ownDay: number | null;
  ownMonth: number | null;
  /** Срок в днях у периода 'D' «По сроку в днях» (доработки 19.12.2026, П6). */
  ownDays?: number | null;
  fixedAmount: number | null;
  note: string;
}

/** Что сделало сохранение назначения с отчётами. */
export interface AssignmentEffect {
  created: number;
  past: number;
  restored: number;
  notRequired: number;
  redue: number;
}

/** Есть ли действующее назначение вида у контрагента. */
export class AssignmentExistsError extends Error {
  constructor(
    readonly contractorId: string,
    readonly reportTypeCode: string,
  ) {
    super(`assignments: ${reportTypeCode} уже назначен контрагенту ${contractorId}`);
    this.name = 'AssignmentExistsError';
  }
}

/** Контрагент в архиве: его назначения и отчёты не меняются (прототип: карточка архивного — только чтение). */
export class ContractorArchivedError extends Error {
  constructor(readonly contractorId: string) {
    super(`reports: контрагент ${contractorId} в архиве`);
    this.name = 'ContractorArchivedError';
  }
}

/** Разовому контрагенту регулярные отчёты не назначаются (ТЗ «Непостоянные контрагенты»). */
export class ContractorOneOffError extends Error {
  constructor(readonly contractorId: string) {
    super(`reports: контрагент ${contractorId} разовый`);
    this.name = 'ContractorOneOffError';
  }
}

/**
 * Контрагент для назначения: в области, заблокирован до конца транзакции, с ответственным и статусом
 * обслуживания. Нет или вне области — `RecordNotFoundError` (до проверок полей, чтобы они не выдали
 * чужого контрагента).
 */
export async function lockAssignee(
  tx: Tx,
  contractorId: string,
  scope: SQL | undefined,
  mode: 'update' | 'share' = 'update',
) {
  if (!UUID_RE.test(contractorId)) throw new RecordNotFoundError('contractor', contractorId);
  const [row] = await tx
    .select({
      id: contractors.id,
      kind: contractors.kind,
      responsibleEmployeeId: contractors.responsibleEmployeeId,
      serviceStatus: contractors.serviceStatus,
      startDate: contractors.startDate,
    })
    .from(contractors)
    .where(and(eq(contractors.id, contractorId), scope))
    .for(mode);
  if (!row) throw new RecordNotFoundError('contractor', contractorId);
  return row;
}

/**
 * Закончившиеся периоды с «с какого периода» до сегодня, кроме тех, отчёты за которые создаёт задача
 * по расписанию, и позже «до какого периода». У разовых видов периодов нет.
 */
function pastStarts(
  rule: EffectiveRule,
  a: { fromMonth: IsoDate; untilMonth: IsoDate | null },
  today: IsoDate,
  calendar: ProductionCalendar,
): IsoDate[] {
  if (rule.oneOff) return [];
  const due = new Set(
    periodsDue(rule, { today, from: a.fromMonth, until: a.untilMonth }, calendar),
  );
  return pastPeriods(rule.period, a.fromMonth, today, rule.skipQuarters).filter(
    (start) => !due.has(start) && (!a.untilMonth || start <= a.untilMonth),
  );
}

/**
 * Прошлые периоды назначения из окна «Кто что сдаёт» (прототип v184 `mxWill`): с «с какого периода» по
 * последний до текущего — закончившиеся и те, срок отчёта за которые ещё не прошёл; только периоды, в
 * которых контрагент обслуживался хоть месяц.
 */
async function matrixPastStarts(
  tx: Tx,
  a: Pick<AssignmentRow, 'contractorId' | 'fromMonth' | 'untilMonth'>,
  rule: EffectiveRule,
  today: IsoDate,
  calendar: ProductionCalendar,
): Promise<IsoDate[]> {
  if (rule.oneOff) return [];
  const current = periodStartOf(rule.period, today);
  const starts = [
    ...new Set([
      ...pastStarts(rule, a, today, calendar),
      ...periodsDue(rule, { today, from: a.fromMonth, until: a.untilMonth }, calendar),
    ]),
  ].filter((s) => s < current);
  if (starts.length === 0) return [];
  const served = (await reportPeriodsOf(tx, [a.contractorId])).get(a.contractorId) ?? [];
  return starts
    .filter((s) => servedWithin(served, s.slice(0, 7), lastMonth(rule.period, s)))
    .sort();
}

/**
 * Прошлые периоды назначения (ТЗ «Если «с какого периода» сдвинуто в прошлое, система предлагает
 * создать недостающие прошлые отчёты»; прототип asgDlg): закончившиеся периоды с «с какого периода»,
 * отчётов за которые нет. С отметкой — сразу «Сдан» (дата сдачи — срок по закону, сумма 0) и, если в
 * учётной политике сдача требует подтверждения, «Подтверждено».
 */
async function createPastReports(
  tx: Tx,
  a: AssignmentRow,
  rule: EffectiveRule,
  context: {
    today: IsoDate;
    calendar: ProductionCalendar;
    responsible: string | null;
    mark: boolean;
    confirm: boolean;
    texts: AssignmentTexts;
    /**
     * Окно «Кто что сдаёт» (прототип v184 `mxWill`): прошлые — все периоды до текущего, и те, срок
     * отчёта за которые ещё не прошёл, только периоды, в которых контрагент обслуживался хоть месяц.
     */
    matrix?: boolean;
    /**
     * «Изменить период» массового назначения (доработки 03.12.2026, часть Б, П1; прототип v189 `maMake`):
     * только периоды раньше прежнего начала назначения.
     */
    pastBefore?: IsoDate;
  },
): Promise<number> {
  // Строки «По сроку в днях» за прошлые периоды не создаются (доработки 19.12.2026, П6).
  if (rule.termDays !== null) return 0;
  const lock = await monthLock(tx);
  const starts = (
    context.matrix
      ? await matrixPastStarts(tx, a, rule, context.today, context.calendar)
      : pastStarts(rule, a, context.today, context.calendar)
  ).filter((start) => !context.pastBefore || start < context.pastBefore);
  if (starts.length === 0) return 0;
  const [form] = await tx
    .select({ ip: IP_FORM })
    .from(contractors)
    .innerJoin(ownershipForms, eq(ownershipForms.code, contractors.formCode))
    .where(eq(contractors.id, a.contractorId));
  // ИП на ставке ЕН 0 % — «Не требуется» и за прошлые периоды; отметка «сданы» сильнее (прототип makeReport, asgDlg).
  const enZero =
    !context.mark &&
    enZeroIp({ typeCode: a.reportTypeCode, ip: form?.ip ?? false, enRates: a.enRates });
  const values = starts.flatMap((start) => {
    const v = reportValues(rule, start, context.calendar, {
      contractorId: a.contractorId,
      assignmentId: a.id,
      responsibleEmployeeId: context.responsible,
      fixedAmount: a.fixedAmount,
      enZero,
    });
    if (lock.shut('rep', v.dueDate as IsoDate)) return [];
    if (!context.mark) return [v];
    return [
      {
        ...v,
        status: 'submitted' as const,
        submittedOn: v.dueBase,
        submittedAt: sql`now()`,
        submittedBy: sql`app.current_user_id()`,
        amount: v.amount ?? 0,
        ...(context.confirm
          ? {
              confirmedAt: sql`now()`,
              confirmedBy: sql`app.current_user_id()`,
              confirmNote: context.texts.pastConfirmNote,
            }
          : {}),
      },
    ];
  });
  const inserted: { id: string }[] = [];
  for (let i = 0; i < values.length; i += 1000) {
    inserted.push(
      ...(await tx
        .insert(reports)
        .values(values.slice(i, i + 1000))
        .onConflictDoNothing()
        .returning({ id: reports.id })),
    );
  }
  if (inserted.length) {
    await tx.insert(statusHistory).values(
      inserted.map((r) => ({
        scale: 'report' as const,
        entityId: r.id,
        toStatus: context.mark
          ? ('submitted' as const)
          : enZero
            ? ('not_required' as const)
            : ('todo' as const),
        reason: !context.mark
          ? context.texts.past
          : context.confirm
            ? context.texts.pastConfirmed
            : context.texts.pastMarked,
      })),
    );
  }
  return inserted.length;
}

/** Поля назначения, которые пишутся в историю создания. */
const assignmentChanges = (a: AssignmentRow): HistoryChange[] =>
  (
    [
      ['reportTypeCode', a.reportTypeCode],
      ['fromMonth', a.fromMonth],
      ['untilMonth', a.untilMonth],
      ['responsibleEmployeeId', a.responsibleEmployeeId],
      ['rate', a.rate],
      ['enRates', a.enRates.length ? a.enRates : null],
      ['rateAdditions', a.rateAdditions.length ? a.rateAdditions : null],
      ['dueDay', a.dueDay],
      ['ownPeriod', a.ownPeriod],
      ['ownDay', a.ownDay],
      ['ownMonth', a.ownMonth],
      ['ownDays', a.ownDays],
      ['fixedAmount', a.fixedAmount],
      ['note', a.note || null],
    ] as const
  )
    .filter(([, v]) => v !== null)
    .map(([field, to]) => ({ field, to: to as HistoryChange['to'] }));

/** «· массовое назначение» прототипа v189 — поле `bulk` в записи истории назначения. */
const bulkMark = (bulk: boolean | undefined): HistoryChange[] =>
  bulk ? [{ field: 'bulk', to: true }] : [];

/** Правило сроков будущего назначения, календарь и «с какого периода» по умолчанию. */
async function ruleFor(
  tx: Tx,
  input: Pick<
    AssignmentRow,
    'contractorId' | 'reportTypeCode' | 'dueDay' | 'ownPeriod' | 'ownDay' | 'ownMonth'
  >,
  today: IsoDate,
) {
  const [types, calendar, statuses] = await Promise.all([
    reportTypeInfos(tx, [input.reportTypeCode]),
    calendarOf(tx),
    statusDueRules(tx, [input.contractorId], today),
  ]);
  const type = types.get(input.reportTypeCode);
  if (!type) throw new RecordNotFoundError('report_type', input.reportTypeCode);
  const rule = assignmentRule(
    type,
    input,
    statuses.get(ruleKey(input.contractorId, input.reportTypeCode)) ?? null,
  );
  return { rule, calendar, defaultFrom: defaultAssignmentFrom(rule, today, calendar) };
}

/** «С какого периода» нового назначения по умолчанию: первый период, за который сегодня должен быть отчёт. */
export async function assignmentDefaultFrom(
  tx: Tx,
  input: Pick<
    AssignmentRow,
    'contractorId' | 'reportTypeCode' | 'dueDay' | 'ownPeriod' | 'ownDay' | 'ownMonth'
  >,
  today: IsoDate,
): Promise<IsoDate> {
  return (await ruleFor(tx, input, today)).defaultFrom;
}

/** Назначение в области сотрудника (через контрагента); null — нет или вне области. */
export async function findAssignment(
  tx: Tx,
  id: string,
  scope: SQL | undefined,
): Promise<AssignmentRow | null> {
  if (!UUID_RE.test(id)) return null;
  const [row] = await tx
    .select({ a: assignments })
    .from(assignments)
    .innerJoin(contractors, eq(contractors.id, assignments.contractorId))
    .where(and(eq(assignments.id, id), scope));
  return row?.a ?? null;
}

/**
 * Что сделает сохранение назначения с прошлыми периодами (прототип asgDlg: «Назначение начинается в
 * прошлом: нет отчётов за N прошлых периодов… Они будут созданы» и галочка «Сразу отметить прошлые
 * периоды сданными»): «с какого периода» по умолчанию и закончившиеся периоды без отчётов.
 */
export async function assignmentPreview(
  tx: Tx,
  input: Pick<AssignmentInput, 'untilMonth' | 'dueDay' | 'ownPeriod' | 'ownDay' | 'ownMonth'> & {
    contractorId: string;
    reportTypeCode: string;
    fromMonth: IsoDate | null;
  },
  context: { today: IsoDate; scope: SQL | undefined },
): Promise<{
  defaultFrom: IsoDate;
  fromMonth: IsoDate;
  missing: { period: ReportPeriod; start: IsoDate }[];
}> {
  // Предпросмотр только читает: контрагента не меняют, пока он идёт, но и не ждут его.
  await lockAssignee(tx, input.contractorId, context.scope, 'share');
  const { rule, calendar, defaultFrom } = await ruleFor(tx, input, context.today);
  const fromMonth = input.fromMonth ?? defaultFrom;
  const starts = pastStarts(
    rule,
    { fromMonth, untilMonth: input.untilMonth },
    context.today,
    calendar,
  );
  if (starts.length === 0) return { defaultFrom, fromMonth, missing: [] };
  const have = new Set(
    (
      await tx
        .select({ start: reports.periodStart })
        .from(reports)
        .where(
          and(
            eq(reports.contractorId, input.contractorId),
            eq(reports.reportTypeCode, input.reportTypeCode),
            inArray(reports.periodStart, starts),
            isNull(reports.eventDate),
          ),
        )
    ).map((r) => r.start),
  );
  return {
    defaultFrom,
    fromMonth,
    missing: starts.filter((s) => !have.has(s)).map((start) => ({ period: rule.period, start })),
  };
}

/** Сколько прошлых периодов предлагает окно «Кто что сдаёт» (прототип v184 `MX_BACK`). */
export const PAST_PERIODS_BACK: Readonly<Record<ReportPeriod, number>> = {
  M: 12,
  Q: 4,
  H: 2,
  Y: 2,
};

/**
 * Прошлые периоды на выбор (прототип v184 `mxPast`): от ближайшего к текущему назад, не больше
 * `PAST_PERIODS_BACK`, без кварталов `skipQuarters`; с `startDate` — не раньше периода, в котором
 * началось обслуживание (окно массового назначения предлагает один список всем — без него).
 */
function offeredPast(rule: EffectiveRule, current: IsoDate, startDate: IsoDate | null): IsoDate[] {
  const { period } = rule;
  const past: IsoDate[] = [];
  for (let k = 1; k <= PAST_PERIODS_BACK[period]; k++) {
    const start = shiftPeriod(period, current, -k);
    if (startDate && periodEnd({ period, start }) < startDate) break;
    if (period === 'Q' && rule.skipQuarters.includes((Number(start.slice(5, 7)) + 2) / 3)) continue;
    past.push(start);
  }
  return past;
}

/**
 * Окно «С какого периода создавать отчёты?» галочки «Кто что сдаёт» (доработки 03.12.2026; прототип v184
 * `mxPast`, `mxWill`): вид периода, текущий период, прошлые периоды вида на выбор — от ближайшего назад
 * (`PAST_PERIODS_BACK`; не раньше периода, в котором началось обслуживание, без кварталов `skipQuarters`),
 * срок отчёта за ближайший прошлый, если он ещё не прошёл, и отчёты, которые создаст назначение с периода `from` (пусто — с
 * текущего, как галочка до доработки): прошлые и те, что назначение создаёт само, кроме уже созданных и
 * периодов, в которых контрагент не обслуживался ни месяца.
 */
export async function assignmentPeriods(
  tx: Tx,
  input: { contractorId: string; reportTypeCode: string; from: IsoDate | null },
  context: { today: IsoDate; scope: SQL | undefined },
): Promise<{
  period: ReportPeriod;
  current: IsoDate;
  past: IsoDate[];
  nearDue: IsoDate | null;
  since: IsoDate;
  created: { start: IsoDate; due: IsoDate; late: boolean }[];
}> {
  // Только читает: контрагента не меняют, пока идёт запрос, но и не ждут его.
  const cp = await lockAssignee(tx, input.contractorId, context.scope, 'share');
  const own = { dueDay: null, ownPeriod: null, ownDay: null, ownMonth: null };
  const { rule, calendar, defaultFrom } = await ruleFor(
    tx,
    { contractorId: input.contractorId, reportTypeCode: input.reportTypeCode, ...own },
    context.today,
  );
  const { period } = rule;
  const current = periodStartOf(period, context.today);
  const past = offeredPast(rule, current, cp.startDate);
  const due = (start: IsoDate) => reportDue(rule, { period, start }, calendar).due;
  const fromMonth = input.from ?? defaultFrom;
  const window = { fromMonth, untilMonth: null };
  const served = (await reportPeriodsOf(tx, [cp.id])).get(cp.id) ?? [];
  const starts = [
    ...new Set([
      ...pastStarts(rule, window, context.today, calendar),
      ...periodsDue(rule, { today: context.today, from: fromMonth, until: null }, calendar),
    ]),
  ]
    .filter((s) => servedWithin(served, s.slice(0, 7), lastMonth(period, s)))
    .sort();
  const have = starts.length
    ? new Set(
        (
          await tx
            .select({ start: reports.periodStart })
            .from(reports)
            .where(
              and(
                eq(reports.contractorId, cp.id),
                eq(reports.reportTypeCode, input.reportTypeCode),
                inArray(reports.periodStart, starts),
                isNull(reports.eventDate),
                // Прошлые периоды — по основному месту (п. О-101).
                isNull(reports.placeId),
              ),
            )
        ).map((r) => r.start),
      )
    : new Set<string>();
  return {
    period,
    current,
    past,
    nearDue: past[0] && due(past[0]) >= context.today ? due(past[0]) : null,
    since: cp.startDate,
    created: starts
      .filter((s) => !have.has(s))
      .map((start) => ({ start, due: due(start), late: due(start) < context.today })),
  };
}

/** «С какого периода» массового назначения — не из прошлых периодов, которые предлагает окно (400). */
export class AssignmentFromError extends Error {
  constructor(readonly from: IsoDate) {
    super(`assignments: периода ${from} в окне нет`);
    this.name = 'AssignmentFromError';
  }
}

/** Отчёт, который создаст массовое назначение: начало периода, срок, прошёл ли он, прошлый ли период. */
export interface PlannedReport {
  start: IsoDate;
  due: IsoDate;
  late: boolean;
  past: boolean;
}

/**
 * Строка окна «Назначить отчёт нескольким контрагентам» (доработки 03.12.2026, часть Б, П1; прототип
 * v189 `maRow`): `new` — назначить, `has` — уже сдаёт (`none` — отчёты за выбранные прошлые периоды уже
 * есть), `chg` — сдаёт, «с какого периода» сдвинется назад на `fromMonth`.
 */
export interface MassAssignPlan {
  kind: 'new' | 'has' | 'chg';
  /** Начало действующего назначения (has, chg). */
  since: IsoDate | null;
  /** new — «с какого периода» нового назначения (пусто — по умолчанию), chg — новое начало. */
  fromMonth: IsoDate | null;
  none: boolean;
  assignment: { id: string; version: number } | null;
  /** Отчёты, которые будут созданы. */
  created: PlannedReport[];
}

/**
 * «С какого периода» окна массового назначения (прототип v189 `massAssignDlg`, `maRow`, `mxPast`,
 * `mxWill`): прошлые периоды вида — один список на всех (без начала обслуживания), `from` — выбранный из
 * них (пусто — «С текущего периода»). Новому назначению — с выбранного, а кого обслуживают позже, — с
 * начала обслуживания; отчёты — как в окне «Кто что сдаёт» (`assignmentPeriods`). Тем, кто вид уже сдаёт,
 * период сдвигается только назад: создаются недостающие отчёты раньше прежнего начала, в периодах
 * обслуживания. Только читает; вид с периодом (не разовый, не внутренний, не со своим периодом).
 */
export async function massAssignPlans(
  tx: Tx,
  input: {
    reportTypeCode: string;
    from: IsoDate | null;
    contractors: readonly { id: string; startDate: IsoDate }[];
  },
  today: IsoDate,
): Promise<{
  period: ReportPeriod;
  current: IsoDate;
  past: IsoDate[];
  plans: Map<string, MassAssignPlan>;
}> {
  const code = input.reportTypeCode;
  const ids = input.contractors.map((c) => c.id);
  const own = { dueDay: null, ownPeriod: null, ownDay: null, ownMonth: null };
  const [types, calendar, statuses, served, active, have] = await Promise.all([
    reportTypeInfos(tx, [code]),
    calendarOf(tx),
    statusDueRules(tx, ids, today),
    reportPeriodsOf(tx, ids),
    ids.length
      ? tx
          .select()
          .from(assignments)
          .where(
            and(
              inArray(assignments.contractorId, ids),
              eq(assignments.reportTypeCode, code),
              isNull(assignments.endedOn),
            ),
          )
      : [],
    ids.length
      ? tx
          .select({ contractorId: reports.contractorId, start: reports.periodStart })
          .from(reports)
          .where(
            and(
              inArray(reports.contractorId, ids),
              eq(reports.reportTypeCode, code),
              isNull(reports.eventDate),
            ),
          )
      : [],
  ]);
  const type = types.get(code);
  if (!type) throw new RecordNotFoundError('report_type', code);
  const base = assignmentRule(type, own, null);
  const current = periodStartOf(base.period, today);
  const past = offeredPast(base, current, null);
  if (input.from && !past.includes(input.from)) throw new AssignmentFromError(input.from);
  const activeOf = new Map(active.map((a) => [a.contractorId, a]));
  const haveOf = new Map<string, Set<string>>();
  for (const r of have)
    haveOf.set(r.contractorId, (haveOf.get(r.contractorId) ?? new Set()).add(r.start));
  const plans = new Map<string, MassAssignPlan>();
  for (const c of input.contractors) {
    const a = activeOf.get(c.id);
    const rule = assignmentRule(type, a ?? own, statuses.get(ruleKey(c.id, code)) ?? null);
    const { period } = rule;
    const servedOf = served.get(c.id) ?? [];
    const exists = haveOf.get(c.id) ?? new Set<string>();
    const open = (start: IsoDate) =>
      !exists.has(start) && servedWithin(servedOf, start.slice(0, 7), lastMonth(period, start));
    const planned = (start: IsoDate): PlannedReport => {
      const { due } = reportDue(rule, { period, start }, calendar);
      return { start, due, late: due < today, past: start < current };
    };
    const mine = offeredPast(rule, current, c.startDate);
    if (!a) {
      const old = input.from ? mine.filter((s) => s >= input.from!) : [];
      const fromMonth = old.length
        ? old.reduce((x, y) => (y < x ? y : x))
        : defaultAssignmentFrom(rule, today, calendar);
      const window = { fromMonth, untilMonth: null };
      const starts = [
        ...new Set([
          ...pastStarts(rule, window, today, calendar),
          ...periodsDue(rule, { today, from: fromMonth, until: null }, calendar),
        ]),
      ]
        .filter(open)
        .sort();
      plans.set(c.id, {
        kind: 'new',
        since: null,
        fromMonth: old.length ? fromMonth : null,
        none: false,
        assignment: null,
        created: starts.map(planned),
      });
      continue;
    }
    const since = periodStartOf(period, a.fromMonth);
    const assignment = { id: a.id, version: a.version };
    const has = { kind: 'has' as const, since, fromMonth: null, assignment, created: [] };
    if (!input.from || input.from >= since) {
      plans.set(c.id, { ...has, none: false });
      continue;
    }
    const old = mine.filter((s) => s >= input.from! && s < since && open(s)).sort();
    plans.set(
      c.id,
      old.length
        ? {
            kind: 'chg',
            since,
            fromMonth: old[0]!,
            none: false,
            assignment,
            created: old.map(planned),
          }
        : { ...has, none: true },
    );
  }
  return { period: base.period, current, past, plans };
}

/**
 * Назначить вид отчёта контрагенту (ТЗ «Назначение отчётов контрагентам»): один действующий вид у
 * контрагента; отчёты «Не требуется», срок которых не прошёл, возвращаются в «К сдаче»; отчёты на
 * сегодня создаются сразу; прошлые периоды — если «с какого периода» в прошлом.
 */
export async function createAssignment(
  tx: Tx,
  input: Omit<AssignmentInput, 'fromMonth'> & {
    contractorId: string;
    reportTypeCode: string;
    /** Пусто — первый период, за который сегодня должен быть отчёт (`defaultAssignmentFrom`). */
    fromMonth: IsoDate | null;
  },
  context: {
    today: IsoDate;
    scope: SQL | undefined;
    markPast: boolean;
    confirm: boolean;
    texts: AssignmentTexts;
    /** «Назначить» окна «Кто что сдаёт» (доработки 03.12.2026): прошлые — все периоды до текущего. */
    matrix?: boolean;
    /** Окно «Назначить отчёт нескольким контрагентам»: в истории — «массовое назначение» (поле `bulk`). */
    bulk?: boolean;
    /** «Действует с» первой строки «По сроку в днях» (доработки 19.12.2026, П6); пусто — сегодня. */
    termStart?: IsoDate | null;
  },
): Promise<{ assignment: AssignmentRow; effect: AssignmentEffect }> {
  const cp = await lockAssignee(tx, input.contractorId, context.scope);
  if (cp.serviceStatus === 'archived') throw new ContractorArchivedError(input.contractorId);
  if (cp.kind === 'oneoff') throw new ContractorOneOffError(input.contractorId);
  const fromMonth = input.fromMonth ?? (await ruleFor(tx, input, context.today)).defaultFrom;
  const [existing] = await tx
    .select({ id: assignments.id })
    .from(assignments)
    .where(
      and(
        eq(assignments.contractorId, input.contractorId),
        eq(assignments.reportTypeCode, input.reportTypeCode),
        isNull(assignments.endedOn),
      ),
    );
  if (existing) throw new AssignmentExistsError(input.contractorId, input.reportTypeCode);
  const [a] = await tx
    .insert(assignments)
    .values({
      contractorId: input.contractorId,
      reportTypeCode: input.reportTypeCode,
      fromMonth,
      untilMonth: input.untilMonth,
      responsibleEmployeeId: input.responsibleEmployeeId,
      rate: input.rate,
      enRates: [...input.enRates],
      rateAdditions: [...input.rateAdditions],
      dueDay: input.dueDay,
      ownPeriod: input.ownPeriod,
      ownDay: input.ownDay,
      ownMonth: input.ownMonth,
      ownDays: input.ownDays ?? null,
      fixedAmount: input.fixedAmount,
      note: input.note,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .returning();
  const effect = await applyAssignment(tx, a!, cp.responsibleEmployeeId, {
    ...context,
    restore: true,
    redue: false,
  });
  // Из окна «Кто что сдаёт» — «Назначен отчёт: НДС с ноября 2026; отчётов за прошлые периоды: 1»
  // (прототип v184 mxAsgDlg): вид периода, число прошлых отчётов и отметка сданными.
  const past = context.matrix
    ? [
        {
          field: 'past',
          to: {
            n: effect.past,
            period: (await ruleFor(tx, a!, context.today)).rule.period,
            marked: context.markPast,
          },
        },
      ]
    : [];
  await writeHistory(tx, {
    entity: 'assignment',
    entityId: a!.id,
    action: 'create',
    changes: [...assignmentChanges(a!), ...past, ...bulkMark(context.bulk)],
    contractorId: input.contractorId,
  });
  return { assignment: a!, effect };
}

/**
 * Отчёты после сохранения назначения: возврат «Не требуется» (при новом назначении), «Не требуется» позже
 * «до какого периода», у остальных несданных — назначение, ответственный, сроки по новому правилу (кроме
 * изменённых вручную и разовых) и повторяющаяся сумма; затем отчёты на сегодня и прошлые.
 */
async function applyAssignment(
  tx: Tx,
  a: AssignmentRow,
  contractorResponsible: string | null,
  context: {
    today: IsoDate;
    markPast: boolean;
    confirm: boolean;
    texts: AssignmentTexts;
    restore: boolean;
    redue: boolean;
    amountChanged?: boolean;
    /** Перевели на «По сроку в днях» (а не сменили число дней: «Действует с» в окне тогда нет). */
    toTerm?: boolean;
    matrix?: boolean;
    pastBefore?: IsoDate;
    termStart?: IsoDate | null;
  },
): Promise<AssignmentEffect> {
  const { today } = context;
  const [types, calendar, statuses] = await Promise.all([
    reportTypeInfos(tx, [a.reportTypeCode]),
    calendarOf(tx),
    statusRulesByPeriod(tx, [a.contractorId], today),
  ]);
  const type = types.get(a.reportTypeCode)!;
  const ruleAt = (start: IsoDate) =>
    assignmentRule(type, a, statuses.at(a.contractorId, a.reportTypeCode, start));
  const rule = ruleAt(today);
  const responsible = a.responsibleEmployeeId ?? contractorResponsible;
  const effect: AssignmentEffect = { created: 0, past: 0, restored: 0, notRequired: 0, redue: 0 };
  const lock = await monthLock(tx);
  const existing = (await lockTypeReports(tx, a.contractorId, a.reportTypeCode)).filter(
    (r) => !lock.shut('rep', r.dueDate),
  );
  const inRange = (start: IsoDate) =>
    start >= periodStartOf(rule.period, a.fromMonth) && (!a.untilMonth || start <= a.untilMonth);
  const touched = new Set<string>();

  if (context.restore) {
    const back = existing.filter(
      (r) =>
        restoredByAssignment(
          { status: r.status, dueDate: r.dueDate, submitted: r.submittedOn !== null },
          today,
        ) && inRange(r.periodStart),
    );
    await setStatuses(tx, back, 'todo', context.texts.restored);
    for (const r of back) {
      r.status = 'todo';
      touched.add(r.id);
    }
    effect.restored = back.length;
  }

  if (a.untilMonth) {
    const after = existing.filter(
      (r) => OPEN_REPORT_STATUSES.has(r.status) && r.periodStart > a.untilMonth!,
    );
    await setStatuses(tx, after, 'not_required', context.texts.until);
    for (const r of after) r.status = 'not_required';
    effect.notRequired = after.length;
  }

  const auto = a.fixedAmount !== null && type.act !== 'sub';
  for (const r of existing) {
    if (!OPEN_REPORT_STATUSES.has(r.status) || !(context.redue || touched.has(r.id))) continue;
    const set: Partial<typeof reports.$inferInsert> = {};
    if (r.responsibleEmployeeId !== responsible) set.responsibleEmployeeId = responsible;
    if (r.assignmentId !== null && r.assignmentId !== a.id) set.assignmentId = a.id;
    if (!r.dueManual && !r.eventDate && r.period === rule.period) {
      const d = withInstallments(
        reportDue(ruleAt(r.periodStart), { period: r.period, start: r.periodStart }, calendar),
        type,
        r,
        calendar,
      );
      if (lock.shut('rep', d.due)) continue;
      if (d.due !== r.dueDate) effect.redue++;
      if (d.base !== r.dueBase || d.due !== r.dueDate || d.payDue !== r.payDue) {
        Object.assign(set, { dueBase: d.base, dueDate: d.due, payDue: d.payDue });
      }
    }
    // Повторяющаяся сумма — в несданные без суммы или с прежней подставленной.
    if (context.amountChanged && auto && (r.amount === null || r.amountAuto)) {
      Object.assign(set, { amount: a.fixedAmount, amountAuto: true });
    }
    if (Object.keys(set).length === 0) continue;
    await tx
      .update(reports)
      .set({
        ...set,
        version: sql`${reports.version} + 1`,
        updatedAt: sql`now()`,
        updatedBy: sql`app.current_user_id()`,
      })
      .where(eq(reports.id, r.id));
  }

  const past = () =>
    createPastReports(tx, a, rule, {
      today,
      calendar,
      responsible,
      mark: context.markPast,
      confirm: context.confirm,
      texts: context.texts,
      matrix: context.matrix,
      pastBefore: context.pastBefore,
    });
  // Окно «Кто что сдаёт»: прошлые — раньше отчётов на сегодня, чтобы и прошлый период, срок которого
  // ещё не прошёл, был прошлым (с отметкой — сданным), как в прототипе v184.
  if (context.matrix) effect.past = await past();
  effect.created = await createDueReports(tx, {
    today,
    assignmentIds: [a.id],
    calendar,
    termStarts: context.termStart ? new Map([[a.id, context.termStart]]) : undefined,
    termReason: context.restore || context.toTerm ? context.texts.ownRuleChanged : undefined,
  });
  if (!context.matrix) effect.past = await past();
  return effect;
}

/** Назначение в области сотрудника (через контрагента), заблокированное до конца транзакции. */
async function lockAssignment(tx: Tx, id: string, scope: SQL | undefined) {
  if (!UUID_RE.test(id)) throw new RecordNotFoundError('assignment', id);
  const [row] = await tx
    .select({
      a: assignments,
      contractorResponsible: contractors.responsibleEmployeeId,
      serviceStatus: contractors.serviceStatus,
    })
    .from(assignments)
    .innerJoin(contractors, eq(contractors.id, assignments.contractorId))
    .where(and(eq(assignments.id, id), scope))
    // Контрагент тоже: ответственный и статус обслуживания не меняются до конца сохранения.
    .for('update', { of: [assignments, contractors] });
  if (!row) throw new RecordNotFoundError('assignment', id);
  return row;
}

/** Назначение изменено другим пользователем после того, как его открыли. */
export class AssignmentChangedError extends RecordChangedError {
  constructor(id: string, currentVersion: number) {
    super('assignment', id, currentVersion);
    this.name = 'AssignmentChangedError';
  }
}

/** Снятое назначение не меняется. */
export class AssignmentEndedError extends Error {
  constructor(readonly id: string) {
    super(`assignments: ${id} снято`);
    this.name = 'AssignmentEndedError';
  }
}

/** Поля назначения со своей периодичностью и сроком: их смена пересоздаёт несданные отчёты. */
const OWN_RULE_FIELDS = new Set(['ownPeriod', 'ownDay', 'ownMonth', 'ownDays']);

/**
 * «Изменить» назначение (ТЗ: с какого периода, до какого, ответственный, вариант срока, ставка,
 * повторяющаяся сумма, примечание; прототип asgDlg): несданные отчёты получают нового ответственного и
 * сроки по новому правилу (кроме изменённых вручную и разовых), отчёты позже «до какого периода» — «Не
 * требуется», прошлые периоды — если «с какого периода» сдвинуто в прошлое.
 */
export async function updateAssignment(
  tx: Tx,
  id: string,
  patch: Partial<AssignmentInput>,
  context: {
    version: number;
    today: IsoDate;
    scope: SQL | undefined;
    markPast: boolean;
    confirm: boolean;
    texts: AssignmentTexts;
    /**
     * «Изменить период» окна «Назначить отчёт нескольким контрагентам» (доработки 03.12.2026, часть Б,
     * П1; прототип v189 `maMake`): прошлые — как в окне «Кто что сдаёт», только раньше `pastBefore`; в
     * истории — их число и «массовое назначение».
     */
    matrix?: boolean;
    pastBefore?: IsoDate;
    bulk?: boolean;
    /**
     * false — несданные отчёты назначения не трогать (ответственный, сроки): «Изменить период» окна
     * массового назначения меняет только начало и создаёт прошлые (прототип v189 `maMake`).
     */
    redue?: boolean;
    /** «Действует с» первой строки «По сроку в днях» (доработки 19.12.2026, П6); пусто — сегодня. */
    termStart?: IsoDate | null;
  },
): Promise<{ assignment: AssignmentRow; effect: AssignmentEffect }> {
  const {
    a: before,
    contractorResponsible,
    serviceStatus,
  } = await lockAssignment(tx, id, context.scope);
  if (before.version !== context.version) throw new AssignmentChangedError(id, before.version);
  if (before.endedOn) throw new AssignmentEndedError(id);
  if (serviceStatus === 'archived') throw new ContractorArchivedError(before.contractorId);
  const next = { ...before, ...patch } as AssignmentRow;
  const fields = [
    'fromMonth',
    'untilMonth',
    'responsibleEmployeeId',
    'rate',
    'enRates',
    'rateAdditions',
    'dueDay',
    'ownPeriod',
    'ownDay',
    'ownMonth',
    'ownDays',
    'fixedAmount',
    'note',
  ] as const;
  const changes: HistoryChange[] = fields
    .filter((f) => JSON.stringify(before[f]) !== JSON.stringify(next[f]))
    .map((f) => ({
      field: f,
      from: before[f] as HistoryChange['from'],
      to: next[f] as HistoryChange['to'],
    }));
  if (changes.length === 0) {
    return {
      assignment: before,
      effect: { created: 0, past: 0, restored: 0, notRequired: 0, redue: 0 },
    };
  }
  const [a] = await tx
    .update(assignments)
    .set({
      ...Object.fromEntries(fields.map((f) => [f, next[f]])),
      version: sql`${assignments.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(eq(assignments.id, id))
    .returning();
  const history = (extra: HistoryChange[]) =>
    writeHistory(tx, {
      entity: 'assignment',
      entityId: id,
      action: 'update',
      changes: [...changes, ...extra],
      contractorId: before.contractorId,
    });
  // Массовое назначение пишет и число созданных прошлых отчётов — после них.
  if (!context.matrix) await history(bulkMark(context.bulk));
  // Новые периодичность или срок в назначении: несданные первичные отчёты этого назначения со сроком с
  // сегодняшнего дня удаляются и создаются заново по новому правилу (прототип asgDlg, «Настроить»).
  // Разовые и с изменённым вручную сроком остаются со своим журналом (docs/decisions.md п. А-2).
  // По сроку в днях → по сроку в днях с другим сроком: у неоплаченных открытых строк меняется только срок
  // (прототип v211: `dd`), новые строки не создаются (доработки 19.12.2026, П6).
  const lock = await monthLock(tx);
  const termToTerm = before.ownPeriod === TERM_PERIOD && next.ownPeriod === TERM_PERIOD;
  if (termToTerm && before.ownDays !== next.ownDays && next.ownDays !== null) {
    await tx
      .update(reports)
      .set({
        termDays: next.ownDays,
        version: sql`${reports.version} + 1`,
        updatedAt: sql`now()`,
        updatedBy: sql`app.current_user_id()`,
      })
      .where(
        and(
          eq(reports.contractorId, before.contractorId),
          eq(reports.reportTypeCode, before.reportTypeCode),
          eq(reports.period, TERM_PERIOD),
          eq(reports.superseded, false),
          eq(reports.paid, 0),
          inArray(reports.status, [...OPEN_REPORT_STATUSES]),
          lock.openSql('rep', reports.dueDate),
        ),
      );
  } else if (changes.some((c) => OWN_RULE_FIELDS.has(c.field))) {
    // Смена способа: неоплаченные открытые строки «По сроку в днях» тоже удаляются (прототип v211).
    const redone = and(
      eq(reports.assignmentId, id),
      inArray(reports.status, ['todo', 'in_progress']),
      or(
        gte(reports.dueDate, context.today),
        and(eq(reports.period, TERM_PERIOD), eq(reports.paid, 0)),
      ),
      eq(reports.revision, 0),
      eq(reports.dueManual, false),
      lock.openSql('rep', reports.dueDate),
    );
    // Строки блокируются раньше, чем проверяется движение: оплату или деньги, которые разносят на отчёт
    // в это время, удаление видит уже после блокировки (как «Снять назначение», П8).
    await tx.select({ id: reports.id }).from(reports).where(redone).for('update');
    // ОТКЛОНЕНИЕ: docs/deviations.md#О-150 — отчёт с движением не удаляется, его доводят вручную.
    const gone = await tx
      .delete(reports)
      .where(and(redone, noMovementSql))
      .returning({ id: reports.id });
    await writeHistory(
      tx,
      ...gone.map((r) => ({
        entity: 'report' as const,
        entityId: r.id,
        action: 'delete' as const,
        reason: context.texts.ownRuleChanged,
        contractorId: before.contractorId,
      })),
    );
  }
  const effect = await applyAssignment(tx, a!, contractorResponsible, {
    ...context,
    restore: false,
    redue: context.redue ?? true,
    amountChanged: changes.some((c) => c.field === 'fixedAmount'),
    toTerm: next.ownPeriod === TERM_PERIOD && before.ownPeriod !== TERM_PERIOD,
  });
  if (context.matrix) {
    const { period } = (await ruleFor(tx, a!, context.today)).rule;
    await history([
      { field: 'past', to: { n: effect.past, period, marked: context.markPast } },
      ...bulkMark(context.bulk),
    ]);
  }
  return { assignment: a!, effect };
}

/**
 * Что сделать с уже созданными отчётами снимаемого вида (ТЗ «Доработки 05.12.2026: снятие отчёта у
 * контрагента», П1–П5; прототип v193 `pkDropBox`): галочки «Убрать отчёты текущего и будущих периодов»
 * (по умолчанию отмечена) и «Убрать отчёты прошлых периодов, которые не сданы и не оплачены» (снята).
 */
export interface ReportDropChoice {
  cur: boolean;
  past: boolean;
}

/**
 * Несданные отчёты снимаемых видов (прототип `pkDropCalc`): убираются (`cur` — текущий и будущие периоды,
 * `past` — прошлые) и остаются «с движением» (`keepCur`, `keepPast`); `byType` — разбивка убираемых по
 * видам для подписи под галочкой.
 */
export interface ReportDropCounts {
  cur: number;
  past: number;
  keepCur: number;
  keepPast: number;
  byType: { code: string; cur: number; past: number }[];
}

// Столбец внешней строки — с именем таблицы: в выборке из одной таблицы drizzle пишет столбцы без него.
const reportIdRef = sql.raw(`"${getTableName(reports)}"."id"`);
const noFiles = sql`not exists (select 1 from ${files} f where f.source_id = ${reportIdRef} and f.state <> 'deleted')`;
const noLinkedFiles = sql`not exists (select 1 from ${fileLinks} l where l.source_kind = 'report' and l.source_id = ${reportIdRef})`;
// ОТКЛОНЕНИЕ: docs/deviations.md#О-142 — ссылка на файл и отменённая оплата тоже держат отчёт.
const noMoney = sql`not exists (select 1 from ${moneyOperations} o where o.report_id = ${reportIdRef}) and not exists (select 1 from ${moneyAllocations} m where m.report_id = ${reportIdRef})`;

/**
 * Движение по отчёту, которое не даёт его удалить (прототип `pkDropOk`): дата сдачи, «Оплачено» больше
 * нуля, разнесённые деньги, файлы. Сумма к уплате и изменённый вручную срок движением не считаются. Строже
 * прототипа (п. О-142): держат отчёт и оплата или возврат по нему, даже отменённые (строка операции
 * ссылается на отчёт внешним ключом), отметка «Закрыть прошлые отчёты» и файл контрагента, прикреплённый ссылкой. То же правило — у новых
 * периодичности или срока в назначении (п. О-150).
 */
const noMovementSql = sql<boolean>`(${reports.submittedOn} is null and ${reports.closedAt} is null and ${reports.paid} = 0 and ${noFiles} and ${noLinkedFiles} and ${noMoney})`;

/**
 * Какие отчёты убирает снятие вида — одно правило для прошлых, текущего и будущих периодов (П2; прототип
 * `pkDropOk`): «К сдаче», не уточнённая версия (уточнённая — тоже движение, прототип v194: `ver > 0`), без
 * движения (`noMovementSql`); журнал сроков удаляется вместе с отчётом.
 */
const droppableSql = sql<boolean>`(${reports.status} = 'todo' and ${reports.revision} = 0 and ${noMovementSql})`;

/** Какие из отчётов `ids` можно удалить по правилу `pkDropOk` сейчас (строки взяты FOR UPDATE вызывающим). */
export async function droppableReportIds(tx: Tx, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const open = (await monthLock(tx)).openSql('rep', reports.dueDate);
  const rows = await tx
    .select({ id: reports.id })
    .from(reports)
    .where(and(inArray(reports.id, [...ids]), eq(reports.superseded, false), droppableSql, open));
  return new Set(rows.map((r) => r.id));
}

/**
 * Удалить отчёты `ids`, которые отвечают правилу `pkDropOk` в момент удаления (месяц без обслуживания с галочкой
 * «Удалить уже созданные отчёты», доработки 11.12.2026, отчёты месяца без обслуживания, П3); журнал сроков
 * уходит вместе с отчётом. Возвращает удалённые.
 */
export async function deleteDroppableReports(tx: Tx, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const open = (await monthLock(tx)).openSql('rep', reports.dueDate);
  const gone = await tx
    .delete(reports)
    .where(and(inArray(reports.id, [...ids]), eq(reports.superseded, false), droppableSql, open))
    .returning({ id: reports.id });
  return gone.map((r) => r.id);
}

/**
 * Несданные отчёты снимаемых видов (прототип `pkDropCalc`): не заменённые уточнённым, «К сдаче», «В работе»,
 * «Требует исправления». Граница «текущий и будущие / прошлые» — начало периода вида, в который попадает
 * текущий месяц (у вида с периодичностью в назначении — текущий месяц, у разового — год, его период в
 * каталоге; прототип `pkBound`), по периоду отчёта, а не по сроку. С `lock` строки отчётов блокируются
 * раньше, чем считается правило: отчёт, который успели сдать, оплатить или на который разнесли деньги,
 * пока окно было открыто, не удаляется (П8) — второй запрос видит их уже после блокировки.
 */
async function dropCandidates(
  tx: Tx,
  contractorId: string,
  codes: readonly string[],
  today: IsoDate,
  lock: boolean,
  /** Граница «текущий и будущие» — с этой даты, а не с нынешнего периода («Действует с», П5). */
  from?: IsoDate,
): Promise<{ id: string; typeCode: string; past: boolean; droppable: boolean }[]> {
  if (codes.length === 0) return [];
  const types = await reportTypeInfos(tx, codes);
  const where = and(
    eq(reports.contractorId, contractorId),
    inArray(reports.reportTypeCode, [...codes]),
    eq(reports.superseded, false),
    inArray(reports.status, [...OPEN_REPORT_STATUSES]),
    (await monthLock(tx)).openSql('rep', reports.dueDate),
  );
  if (lock) await tx.select({ id: reports.id }).from(reports).where(where).for('update');
  const rows = await tx
    .select({
      id: reports.id,
      typeCode: reports.reportTypeCode,
      periodStart: reports.periodStart,
      droppable: droppableSql,
    })
    .from(reports)
    .where(where);
  const bound = new Map(
    [...types.values()].map((type) => [
      type.code,
      periodInAssignment(type) ? periodStartOf('M', today) : periodStartOf(type.period, today),
    ]),
  );
  return rows.map((r) => ({
    id: r.id,
    typeCode: r.typeCode,
    past: r.periodStart < (from ?? bound.get(r.typeCode)!),
    droppable: r.droppable,
  }));
}

/** Числа блока «Что сделать с уже созданными отчётами» (прототип `pkDropBox`); ничего не меняет. */
export async function reportDropCounts(
  tx: Tx,
  contractorId: string,
  codes: readonly string[],
  today: IsoDate,
): Promise<ReportDropCounts> {
  const list = await dropCandidates(tx, contractorId, codes, today, false);
  const n = (past: boolean, droppable: boolean) =>
    list.filter((r) => r.past === past && r.droppable === droppable).length;
  return {
    cur: n(false, true),
    past: n(true, true),
    keepCur: n(false, false),
    keepPast: n(true, false),
    byType: codes.map((code) => {
      const mine = list.filter((r) => r.typeCode === code && r.droppable);
      return {
        code,
        cur: mine.filter((r) => !r.past).length,
        past: mine.filter((r) => r.past).length,
      };
    }),
  };
}

/**
 * Убрать (удалить) отчёты снимаемых видов по отмеченным галочкам (прототип `pkDrop`); сколько удалено на
 * самом деле — по правилу на момент сохранения (П8). Историю удалённых отчётов пишет вызывающий.
 */
export async function dropReports(
  tx: Tx,
  contractorId: string,
  codes: readonly string[],
  today: IsoDate,
  choice: ReportDropChoice,
  from?: IsoDate,
): Promise<{ id: string; typeCode: string; past: boolean }[]> {
  if (!choice.cur && !choice.past) return [];
  const drop = (await dropCandidates(tx, contractorId, codes, today, true, from)).filter(
    (r) => r.droppable && (r.past ? choice.past : choice.cur),
  );
  if (drop.length === 0) return [];
  // Правило — ещё раз в самом удалении: удаляется и считается только то, что ему отвечает сейчас.
  const gone = await tx
    .delete(reports)
    .where(
      and(
        inArray(
          reports.id,
          drop.map((r) => r.id),
        ),
        droppableSql,
      ),
    )
    .returning({ id: reports.id });
  const ids = new Set(gone.map((r) => r.id));
  return drop
    .filter((r) => ids.has(r.id))
    .map(({ id, typeCode, past }) => ({ id, typeCode, past }));
}

/**
 * Снять назначение (прототип v193 `unassignDlg`; ТЗ «Доработки 05.12.2026», П4): назначение заканчивается
 * сегодня, сданные отчёты остаются; уже созданные отчёты без движения удаляются по галочкам окна (`drop`),
 * а не получают «Не требуется», как до 05.12.2026; отчёты с движением остаются и доводятся вручную. В
 * истории контрагента — снятие с причиной (`reason`: сколько удалено, из них за прошлые периоды) и каждый
 * удалённый отчёт.
 */
export async function endAssignment(
  tx: Tx,
  id: string,
  context: {
    version: number;
    today: IsoDate;
    scope: SQL | undefined;
    drop: ReportDropChoice;
    /** Причина в истории назначения по числам удалённых; пусто — без причины. */
    reason: (deleted: number, past: number) => string | undefined;
    deleteReason: string;
  },
): Promise<{ assignment: AssignmentRow; deleted: number; past: number }> {
  const { a: before, serviceStatus } = await lockAssignment(tx, id, context.scope);
  if (before.version !== context.version) throw new AssignmentChangedError(id, before.version);
  if (serviceStatus === 'archived') throw new ContractorArchivedError(before.contractorId);
  if (before.endedOn) throw new AssignmentEndedError(id);
  const [a] = await tx
    .update(assignments)
    .set({
      endedOn: context.today,
      version: sql`${assignments.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(eq(assignments.id, id))
    .returning();
  const gone = await dropReports(
    tx,
    before.contractorId,
    [before.reportTypeCode],
    context.today,
    context.drop,
  );
  const past = gone.filter((r) => r.past).length;
  await writeHistory(
    tx,
    {
      entity: 'assignment',
      entityId: id,
      action: 'update',
      changes: [{ field: 'endedOn', from: null, to: context.today }],
      reason: context.reason(gone.length, past),
      contractorId: before.contractorId,
    },
    ...gone.map((r) => ({
      entity: 'report' as const,
      entityId: r.id,
      action: 'delete' as const,
      reason: context.deleteReason,
      contractorId: before.contractorId,
    })),
  );
  return { assignment: a!, deleted: gone.length, past };
}

/** Назначение для экрана: поля, как называется вид, ставка словами и ответственный. */
export interface AssignmentRecord {
  id: string;
  contractorId: string;
  reportTypeCode: string;
  reportTypeName: string;
  reportTypeShort: string;
  fromMonth: IsoDate;
  untilMonth: IsoDate | null;
  endedOn: IsoDate | null;
  responsibleEmployeeId: string | null;
  /** Ответственный назначения, иначе — ответственный контрагента. */
  responsible: { id: string; shortName: string } | null;
  rate: string | null;
  enRates: AssignmentEnRate[];
  rateAdditions: string[];
  /** Ставка словами на сегодня (прототип aRateTxt); пусто — без ставки. */
  rateText: string;
  /**
   * Подсказка с другим периодом «Ставок по датам» (доработки 20.12.2026, налоги, Д1 п. 3; прототип v213
   * `aRateOther`): «ЕНС-12: с 01.01.2027 — 5 % (Бишкек и Ош)»; '' — у ставок назначения их нет.
   */
  rateOther: string;
  /** Орган, куда сдаётся вид. */
  authority: string;
  /** Срок сдачи словами по действующему правилу (прототип ruleText ∘ tEff). */
  dueText: string;
  /** Статус контрагента, который задаёт срок (метка «по статусу»); null — срок вида или назначения. */
  dueStatus: { code: string; name: string } | null;
  /** Периодичность отчётов назначения (у вида с периодичностью в назначении — своя). */
  period: ReportPeriod;
  periodInAssignment: boolean;
  oneOff: boolean;
  act: ReportAct;
  /** Вид действует в каталоге платформы; false — метка «Вид отключён». */
  typeActive: boolean;
  dueDay: number | null;
  ownPeriod: ReportRowPeriod | null;
  ownDay: number | null;
  ownMonth: number | null;
  /** Срок в днях у назначения «По сроку в днях» (доработки 19.12.2026, П6). */
  ownDays: number | null;
  /** У вида можно выбрать «По сроку в днях» (патент, полис ИП). */
  perDays: boolean;
  fixedAmount: number | null;
  note: string;
  version: number;
}

const assignee = alias(employees, 'assignee');

/** Назначения контрагента (в области): сначала действующие, по виду. */
export async function listAssignments(
  tx: Tx,
  contractorId: string,
  context: { scope: SQL | undefined; today: IsoDate; t: Translate },
): Promise<AssignmentRecord[]> {
  if (!UUID_RE.test(contractorId)) throw new RecordNotFoundError('contractor', contractorId);
  const [cp] = await tx
    .select({ id: contractors.id, responsibleEmployeeId: contractors.responsibleEmployeeId })
    .from(contractors)
    .where(and(eq(contractors.id, contractorId), context.scope));
  if (!cp) throw new RecordNotFoundError('contractor', contractorId);
  const [rows, rates, statuses] = await Promise.all([
    tx
      .select({
        a: assignments,
        typeName: reportTypes.name,
        typeShort: reportTypes.shortName,
        typeAdditions: reportTypes.rateAdditions,
        typeActive: reportTypes.active,
        authority: authorities.name,
        responsibleName: assignee.shortName,
      })
      .from(assignments)
      .innerJoin(reportTypes, eq(reportTypes.code, assignments.reportTypeCode))
      .innerJoin(authorities, eq(authorities.code, reportTypes.authorityCode))
      .leftJoin(
        assignee,
        eq(
          assignee.id,
          sql`coalesce(${assignments.responsibleEmployeeId}, ${cp.responsibleEmployeeId}::uuid)`,
        ),
      )
      .where(eq(assignments.contractorId, contractorId))
      .orderBy(
        sql`${assignments.endedOn} is not null`,
        asc(reportTypes.sortOrder),
        asc(assignments.createdAt),
      ),
    tx
      .select({
        code: singleTaxRates.code,
        rate: singleTaxRates.rate,
        rateCashless: singleTaxRates.rateCashless,
        rateCash: singleTaxRates.rateCash,
        periods: singleTaxRates.periods,
      })
      .from(singleTaxRates),
    statusDueRules(tx, [contractorId], context.today),
  ]);
  const types = await reportTypeInfos(tx, [...new Set(rows.map((r) => r.a.reportTypeCode))]);
  const benefitNames = new Map(
    (
      await tx
        .select({ code: taxBenefits.code, name: taxBenefits.name })
        .from(taxBenefits)
        .where(
          inArray(taxBenefits.code, [
            ...new Set([...statuses.values()].map((x) => x.benefitCode)),
            '',
          ]),
        )
    ).map((b) => [b.code, b.name]),
  );
  return rows.map(
    ({ a, typeName, typeShort, typeAdditions, typeActive, authority, responsibleName }) => {
      const responsibleId = a.responsibleEmployeeId ?? cp.responsibleEmployeeId;
      const type = types.get(a.reportTypeCode)!;
      const rule = assignmentRule(
        type,
        a,
        statuses.get(ruleKey(contractorId, a.reportTypeCode)) ?? null,
      );
      return {
        id: a.id,
        contractorId: a.contractorId,
        reportTypeCode: a.reportTypeCode,
        reportTypeName: typeName,
        reportTypeShort: typeShort,
        fromMonth: a.fromMonth,
        untilMonth: a.untilMonth,
        endedOn: a.endedOn,
        responsibleEmployeeId: a.responsibleEmployeeId,
        responsible: responsibleId ? { id: responsibleId, shortName: responsibleName ?? '' } : null,
        rate: a.rate,
        enRates: a.enRates,
        rateAdditions: a.rateAdditions,
        rateText: assignmentRateText(
          a,
          { rateAdditions: typeAdditions },
          rates,
          {
            date: context.today,
          },
          context.t,
        ),
        rateOther: assignmentRateOther(a, rates, context.today, context.t),
        authority,
        dueText: dueRuleText(rule, context.t),
        dueStatus: rule.benefitCode
          ? { code: rule.benefitCode, name: benefitNames.get(rule.benefitCode) ?? rule.benefitCode }
          : null,
        period: rule.period,
        periodInAssignment: periodInAssignment(type),
        oneOff: type.oneOff,
        act: type.act,
        typeActive,
        dueDay: a.dueDay,
        ownPeriod: a.ownPeriod,
        ownDay: a.ownDay,
        ownMonth: a.ownMonth,
        ownDays: a.ownDays,
        perDays: type.perDays ?? false,
        fixedAmount: a.fixedAmount,
        note: a.note,
        version: a.version,
      };
    },
  );
}

/**
 * Незавершённые отчёты переходят к новому ответственному контрагента (прототип transferCp): те, что
 * были за прежним ответственным или ни за кем. Отчёты, назначенные другому сотруднику (Соцфонд ведёт
 * кадровик), остаются за ним.
 */
export async function moveUnfinishedReports(
  tx: Tx,
  moves: readonly { contractorId: string; from: string | null; to: string }[],
): Promise<number> {
  let moved = 0;
  for (const m of moves) {
    const rows = await tx
      .update(reports)
      .set({
        responsibleEmployeeId: m.to,
        version: sql`${reports.version} + 1`,
        updatedAt: sql`now()`,
        updatedBy: sql`app.current_user_id()`,
      })
      .where(
        and(
          eq(reports.contractorId, m.contractorId),
          unfinishedSql(),
          m.from
            ? or(eq(reports.responsibleEmployeeId, m.from), isNull(reports.responsibleEmployeeId))
            : isNull(reports.responsibleEmployeeId),
        ),
      )
      .returning({ id: reports.id });
    moved += rows.length;
  }
  return moved;
}

/** Условие «незавершённый отчёт» (`reportUnfinished`) в SQL. */
function unfinishedSql(): SQL {
  return and(
    eq(reports.superseded, false),
    ne(reports.status, 'not_required'),
    ne(reports.status, 'submitted'),
  )!;
}

/** Сколько незавершённых отчётов перейдёт при передаче контрагентов сотрудника (прототип transferDlg). */
export async function unfinishedReportsCount(
  tx: Tx,
  contractorIds: readonly string[],
  fromEmployeeId: string,
): Promise<number> {
  if (contractorIds.length === 0) return 0;
  const [row] = await tx
    .select({ n: count() })
    .from(reports)
    .where(
      and(
        inArray(reports.contractorId, [...contractorIds]),
        unfinishedSql(),
        or(
          eq(reports.responsibleEmployeeId, fromEmployeeId),
          isNull(reports.responsibleEmployeeId),
        ),
      ),
    );
  return row?.n ?? 0;
}

/** Сколько незавершённых отчётов за сотрудником — без контрагентов `except` («Передать дела»). */
export async function unfinishedReportsOf(
  tx: Tx,
  employeeId: string,
  except: readonly string[] = [],
): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(reports)
    .where(
      and(
        eq(reports.responsibleEmployeeId, employeeId),
        unfinishedSql(),
        except.length ? notInArray(reports.contractorId, [...except]) : undefined,
      ),
    );
  return row?.n ?? 0;
}

/**
 * «Передать дела»: незавершённые отчёты, которые остались за сотрудником (у чужих контрагентов, в том
 * числе архивных), переходят к другому — с записью истории.
 */
export async function moveEmployeeReports(tx: Tx, from: string, to: string): Promise<number> {
  const rows = await tx
    .update(reports)
    .set({
      responsibleEmployeeId: to,
      version: sql`${reports.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(and(eq(reports.responsibleEmployeeId, from), unfinishedSql()))
    .returning({ id: reports.id, contractorId: reports.contractorId });
  await writeHistory(
    tx,
    ...rows.map((r) => ({
      entity: 'report' as const,
      entityId: r.id,
      action: 'update' as const,
      contractorId: r.contractorId,
      changes: [
        { field: 'responsibleEmployeeId', from, to },
        { field: 'handover', to: true },
      ],
    })),
  );
  return rows.length;
}

/** Причины пересчёта срока в истории отчёта (прототип cpRedue): шаблоны с `{name}` — название статуса. */
export interface RedueTexts {
  /** «Срок по статусу «…»». */
  byStatus: string;
  /** «Срок по каталогу». */
  byCatalog: string;
  /** «Срок по каталогу (снят статус «…»)». */
  byCatalogDropped: string;
}

/** Отчёт создан через «Разовый отчёт»: его первая запись изменения срока — без прежнего срока. */
const CREATED_BY_HAND = sql`exists (select 1 from ${reportDueChanges} where ${reportDueChanges.orgId} = ${reports.orgId} and ${reportDueChanges.reportId} = ${reports.id} and ${reportDueChanges.fromDue} is null)`;

/**
 * Сроки пересчёта (`reportDue`) с графиком платежей вида (аудит 06.12, Н-7): у налога долями с суммой
 * срок оплаты — первого неоплаченного платежа, как после оплаты (`syncPaymentState`), а не первого
 * платежа по правилу — иначе после первой доли пересчёт даёт ложную «Оплата просрочена».
 */
export function withInstallments(
  d: ReportDue,
  type: Pick<ReportTypeInfo, 'paySchedule'>,
  r: Pick<typeof reports.$inferSelect, 'act' | 'periodStart' | 'amount' | 'paid'>,
  calendar: ProductionCalendar,
): ReportDue {
  const payDue = installmentPayDue(
    type.paySchedule,
    {
      act: r.act,
      periodStart: r.periodStart,
      sum: r.amount === null ? null : Number(r.amount),
      paid: Number(r.paid),
    },
    d.payDue,
    calendar,
  );
  return payDue === d.payDue ? d : { ...d, payDue };
}

/**
 * Срок по правилу — только у отчётов, созданных по правилу: не разового вида (дата события), не
 * уточнённых и не созданных вручную (решение заказчика 30.10.2026, docs/deviations.md п. Д-18): их
 * срок не пересчитывают ни правка каталога (задача 2.37), ни статус контрагента.
 */
export const DUE_BY_RULE = and(
  isNull(reports.eventDate),
  eq(reports.revision, 0),
  sql`not ${CREATED_BY_HAND}`,
)!;

/**
 * Сроки несданных отчётов контрагента по его статусам на сегодня (прототип cpRedueList, cpRedue): при
 * установке или снятии статуса со своим сроком; изменённые вручную, уточнённые, созданные «Разовым
 * отчётом» и отчёты разовых видов не трогаются (`DUE_BY_RULE`). Каждый
 * изменённый отчёт — запись в его историю «было → стало» с причиной: срок по статусу или по каталогу;
 * `was` — статусы со своим сроком до правки (от них — «снят статус «…»»).
 */
export async function redueContractorReports(
  tx: Tx,
  contractorId: string,
  today: IsoDate,
  context: { was: StatusRuleAt; texts: RedueTexts },
): Promise<number> {
  const lock = await monthLock(tx);
  const rows = await tx
    .select({ r: reports, a: assignments })
    .from(reports)
    .leftJoin(assignments, eq(assignments.id, reports.assignmentId))
    .where(
      and(
        eq(reports.contractorId, contractorId),
        inArray(reports.status, [...OPEN_REPORT_STATUSES]),
        eq(reports.superseded, false),
        eq(reports.dueManual, false),
        DUE_BY_RULE,
        lock.openSql('rep', reports.dueDate),
      ),
    )
    .for('update', { of: reports });
  if (rows.length === 0) return 0;
  const [types, calendar, statuses] = await Promise.all([
    reportTypeInfos(tx, [...new Set(rows.map((x) => x.r.reportTypeCode))]),
    calendarOf(tx),
    statusRulesByPeriod(tx, [contractorId], today),
  ]);
  const codes = statuses.codes;
  const names = new Map(
    codes.length
      ? (
          await tx
            .select({ code: taxBenefits.code, name: taxBenefits.name })
            .from(taxBenefits)
            .where(inArray(taxBenefits.code, [...new Set(codes)]))
        ).map((b) => [b.code, b.name])
      : [],
  );
  const named = (template: string, code: string) =>
    template.replace('{name}', names.get(code) ?? code);
  const ruleOf = (type: ReportTypeInfo, a: AssignmentRow | null, status: StatusDueRule | null) =>
    a ? assignmentRule(type, a, status) : effectiveRule(type, null, status);
  let changed = 0;
  for (const { r, a } of rows) {
    const type = types.get(r.reportTypeCode);
    if (!type) continue;
    const at = [contractorId, r.reportTypeCode, r.periodStart] as const;
    const rule = ruleOf(type, a, statuses.at(...at));
    if (rule.period !== r.period) continue;
    const d = withInstallments(
      reportDue(rule, { period: r.period, start: r.periodStart }, calendar),
      type,
      r,
      calendar,
    );
    if (d.due === r.dueDate && d.base === r.dueBase && d.payDue === r.payDue) continue;
    if (lock.shut('rep', d.due)) continue;
    await tx
      .update(reports)
      .set({
        dueBase: d.base,
        dueDate: d.due,
        payDue: d.payDue,
        version: sql`${reports.version} + 1`,
        updatedAt: sql`now()`,
        updatedBy: sql`app.current_user_id()`,
      })
      .where(eq(reports.id, r.id));
    const dropped = ruleOf(type, a, context.was(...at)).benefitCode;
    await writeHistory(tx, {
      entity: 'report',
      entityId: r.id,
      action: 'update',
      changes: [
        ...(d.due !== r.dueDate ? [{ field: 'dueDate', from: r.dueDate, to: d.due }] : []),
        ...(d.payDue !== r.payDue ? [{ field: 'payDue', from: r.payDue, to: d.payDue }] : []),
      ],
      reason: rule.benefitCode
        ? named(context.texts.byStatus, rule.benefitCode)
        : dropped
          ? named(context.texts.byCatalogDropped, dropped)
          : context.texts.byCatalog,
      contractorId,
    });
    changed++;
  }
  return changed;
}

/** Сколько отчётов у контрагента (для запрета удаления). */
export async function contractorReportCount(tx: Tx, contractorId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(reports)
    .where(eq(reports.contractorId, contractorId));
  return row?.n ?? 0;
}

/** Сколько действующих назначений вида у контрагентов на обслуживании (вкладка «Виды отчётов»). */
export async function activeAssignmentCounts(tx: Tx): Promise<Map<string, number>> {
  const rows = await tx
    .select({ code: assignments.reportTypeCode, n: count() })
    .from(assignments)
    .innerJoin(contractors, eq(contractors.id, assignments.contractorId))
    .where(and(isNull(assignments.endedOn), ne(contractors.serviceStatus, 'archived')))
    .groupBy(assignments.reportTypeCode);
  return new Map(rows.map((r) => [r.code, r.n]));
}

/** Отчёт изменён другим пользователем после того, как его открыли. */
export class ReportChangedError extends RecordChangedError {
  constructor(id: string, currentVersion: number) {
    super('report', id, currentVersion);
    this.name = 'ReportChangedError';
  }
}

/** Такой отчёт уже есть: контрагент + вид + период (дата события) + версия. */
export class ReportExistsError extends Error {
  constructor(
    readonly contractorId: string,
    readonly reportTypeCode: string,
  ) {
    super(`reports: ${reportTypeCode} за этот период у контрагента ${contractorId} уже есть`);
    this.name = 'ReportExistsError';
  }
}

/** Действие недоступно в этом статусе отчёта (срок сданного, уточнённый несданного). */
export class ReportStateError extends Error {
  constructor(
    readonly id: string,
    readonly reason:
      'not_open' | 'not_submitted' | 'superseded' | 'pay_only' | 'term_not_line' | 'term_locked',
  ) {
    super(`reports: ${id} — ${reason}`);
    this.name = 'ReportStateError';
  }
}

/** Правило сроков отчёта на сегодня: вид, его назначение и статус контрагента. */
async function reportRule(
  tx: Tx,
  r: typeof reports.$inferSelect,
  today: IsoDate,
): Promise<EffectiveRule | null> {
  const [types, assignment, statuses] = await Promise.all([
    reportTypeInfos(tx, [r.reportTypeCode]),
    r.assignmentId
      ? tx
          .select()
          .from(assignments)
          .where(eq(assignments.id, r.assignmentId))
          .then(([a]) => a ?? null)
      : null,
    statusRulesByPeriod(tx, [r.contractorId], today),
  ]);
  const type = types.get(r.reportTypeCode);
  if (!type) return null;
  const status = statuses.at(r.contractorId, r.reportTypeCode, r.periodStart);
  return assignment ? assignmentRule(type, assignment, status) : effectiveRule(type, null, status);
}

/**
 * Срок оплаты идёт за сроком сдачи (прототип `schedule`: у вида без своего правила оплаты срок оплаты —
 * нынешний срок сдачи, в том числе изменённый вручную и у уточнённого; у разового — от даты события).
 */
const payFollowsDue = (rule: EffectiveRule | null, r: typeof reports.$inferSelect) =>
  r.payDue !== null && (r.eventDate !== null || !rule || rule.payDay === null);

/** Отчёт в области сотрудника (через контрагента), заблокированный до конца транзакции. */
export async function lockReport(tx: Tx, id: string, scope: SQL | undefined) {
  if (!UUID_RE.test(id)) throw new RecordNotFoundError('report', id);
  const [row] = await tx
    .select({ r: reports })
    .from(reports)
    .innerJoin(contractors, eq(contractors.id, reports.contractorId))
    .where(and(eq(reports.id, id), scope))
    .for('update', { of: reports });
  if (!row) throw new RecordNotFoundError('report', id);
  return row.r;
}

/**
 * «Изменить срок» (ТЗ: новый срок, причина из справочника платформы, комментарий; запись в историю
 * отчёта; прототип dueEditDlg): только у несданного отчёта со сдачей. Изменённый вручную срок не
 * пересчитывается при изменении правил вида и календаря.
 */
export async function changeReportDue(
  tx: Tx,
  id: string,
  input: { due: IsoDate; reasonCode: string; reasonName: string; comment: string },
  context: { version: number; today: IsoDate; scope: SQL | undefined },
): Promise<typeof reports.$inferSelect> {
  const r = await lockReport(tx, id, context.scope);
  if (r.version !== context.version) throw new ReportChangedError(id, r.version);
  if (r.superseded) throw new ReportStateError(id, 'superseded');
  if (!OPEN_REPORT_STATUSES.has(r.status)) throw new ReportStateError(id, 'not_open');
  if (r.act === 'pay') throw new ReportStateError(id, 'pay_only');
  if (input.due === r.dueDate) return r;
  const lock = await monthLock(tx);
  lock.assertReport(r);
  lock.assert('rep', input.due);
  const payDue = payFollowsDue(await reportRule(tx, r, context.today), r) ? input.due : r.payDue;
  const [updated] = await tx
    .update(reports)
    .set({
      dueDate: input.due,
      dueManual: true,
      payDue,
      version: sql`${reports.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(eq(reports.id, id))
    .returning();
  await tx.insert(reportDueChanges).values({
    reportId: id,
    fromDue: r.dueDate,
    toDue: input.due,
    reasonCode: input.reasonCode,
    comment: input.comment,
  });
  await writeHistory(tx, {
    entity: 'report',
    entityId: id,
    action: 'update',
    changes: [
      { field: 'dueDate', from: r.dueDate, to: input.due },
      ...(payDue !== r.payDue ? [{ field: 'payDue', from: r.payDue, to: payDue }] : []),
    ],
    reason: input.comment ? `${input.reasonName}, ${input.comment}` : input.reasonName,
    contractorId: r.contractorId,
  });
  return updated!;
}

/** Строка «По сроку в днях» с такой датой «Действует с» уже есть (доработки 19.12.2026, П6). */
export class TermLineExistsError extends Error {
  constructor(readonly id: string) {
    super(`reports: ${id} — строка с этой датой уже есть`);
    this.name = 'TermLineExistsError';
  }
}

/**
 * «изменить срок» строки «По сроку в днях» (доработки 19.12.2026, П6; прототип v211 dTermOk, dTermDlg):
 * только у последней версии, неоплаченной, не «Не требуется»; «Действует с» — и срок сдачи и оплаты;
 * дата не совпадает с другой строкой того же вида у контрагента. В историю отчёта — «Срок строки: было →
 * стало». Архив контрагента и право проверяет API.
 */
export async function changeReportTerm(
  tx: Tx,
  id: string,
  input: { start: IsoDate; days: number },
  context: { version: number; scope: SQL | undefined },
): Promise<typeof reports.$inferSelect> {
  const r = await lockReport(tx, id, context.scope);
  if (r.version !== context.version) throw new ReportChangedError(id, r.version);
  if (r.period !== TERM_PERIOD || r.termDays === null)
    throw new ReportStateError(id, 'term_not_line');
  if (r.superseded) throw new ReportStateError(id, 'superseded');
  if (r.paid > 0 || r.status === 'not_required') throw new ReportStateError(id, 'term_locked');
  if (input.start === r.periodStart && input.days === r.termDays) return r;
  const lock = await monthLock(tx);
  lock.assertReport(r);
  if (input.start !== r.periodStart) {
    const [twin] = await tx
      .select({ id: reports.id })
      .from(reports)
      .where(
        and(
          eq(reports.contractorId, r.contractorId),
          eq(reports.reportTypeCode, r.reportTypeCode),
          eq(reports.superseded, false),
          eq(reports.periodStart, input.start),
          ne(reports.id, id),
        ),
      )
      .limit(1);
    if (twin) throw new TermLineExistsError(id);
  }
  const due = reportDue(
    { act: r.act } as EffectiveRule,
    { period: TERM_PERIOD, start: input.start, days: input.days },
    productionCalendar([]),
  );
  lock.assert('rep', due.due);
  const [updated] = await tx
    .update(reports)
    .set({
      periodStart: input.start,
      termDays: input.days,
      dueBase: due.base,
      dueDate: due.due,
      payDue: due.payDue,
      version: sql`${reports.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(eq(reports.id, id))
    .returning();
  await writeHistory(tx, {
    entity: 'report',
    entityId: id,
    action: 'update',
    changes: [
      {
        field: 'term',
        from: { start: r.periodStart, days: r.termDays },
        to: { start: input.start, days: input.days, end: termEnd(input.start, input.days) },
      },
    ],
    contractorId: r.contractorId,
  });
  return updated!;
}

/**
 * Следующая строка «По сроку в днях» сразу после полной оплаты прошлой (доработки 19.12.2026, П6; прототип
 * v211 dLinesTick; в продукте — ещё и задачей по расписанию `createDueReports`): по действующему назначению
 * контрагента не в архиве.
 */
export async function createNextTermLine(tx: Tx, reportId: string): Promise<number> {
  const [r] = await tx
    .select({
      assignmentId: reports.assignmentId,
      period: reports.period,
      superseded: reports.superseded,
      amount: reports.amount,
      paid: reports.paid,
    })
    .from(reports)
    .where(eq(reports.id, reportId));
  if (!r || r.period !== TERM_PERIOD || r.superseded || r.assignmentId === null) return 0;
  if (r.amount === null || r.amount <= 0 || r.paid < r.amount) return 0;
  const [row] = await tx
    .select({ a: assignments, contractorResponsible: contractors.responsibleEmployeeId })
    .from(assignments)
    .innerJoin(contractors, eq(contractors.id, assignments.contractorId))
    .innerJoin(reportTypes, eq(reportTypes.code, assignments.reportTypeCode))
    .where(
      and(
        eq(assignments.id, r.assignmentId),
        isNull(assignments.endedOn),
        ne(contractors.serviceStatus, 'archived'),
        everServed(),
        eq(reportTypes.active, true),
      ),
    );
  if (!row) return 0;
  const type = (await reportTypeInfos(tx, [row.a.reportTypeCode])).get(row.a.reportTypeCode);
  if (!type) return 0;
  const rule = assignmentRule(type, row.a, null);
  if (rule.termDays === null) return 0;
  const values = await termLineValues(tx, [{ ...row, rule }], {
    today: '',
    calendar: productionCalendar([]),
    first: false,
  });
  return (await insertMissing(tx, values)).length;
}

/**
 * «сменить» ответственного в карточке отчёта (прототип report-card.js, `#rc-resp`: «Ответственный: было →
 * стало» в истории отчёта): любой отчёт, кроме прежней версии уточнённого; сотрудника проверяет API.
 * Тот же — без изменений.
 */
export async function changeReportResponsible(
  tx: Tx,
  id: string,
  employeeId: string,
  context: { version: number; scope: SQL | undefined },
): Promise<typeof reports.$inferSelect> {
  const r = await lockReport(tx, id, context.scope);
  if (r.version !== context.version) throw new ReportChangedError(id, r.version);
  if (r.superseded) throw new ReportStateError(id, 'superseded');
  if (r.responsibleEmployeeId === employeeId) return r;
  const [updated] = await tx
    .update(reports)
    .set({
      responsibleEmployeeId: employeeId,
      version: sql`${reports.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(eq(reports.id, id))
    .returning();
  await writeHistory(tx, {
    entity: 'report',
    entityId: id,
    action: 'update',
    changes: [{ field: 'responsibleEmployeeId', from: r.responsibleEmployeeId, to: employeeId }],
    contractorId: r.contractorId,
  });
  return updated!;
}

/** Ввод «Разового отчёта». */
export interface ManualReportInput {
  contractorId: string;
  reportTypeCode: string;
  /** Месяц периода (первое число); у разового вида — пусто, вместо него дата события. */
  month: IsoDate | null;
  eventDate: IsoDate | null;
  /** Срок сдачи; у разового вида пусто — по правилу вида от даты события. */
  due: IsoDate | null;
  reasonCode: string;
  reasonName: string;
  /** Место учёта (доработки 11.12.2026, места учёта, П3): действующее место контрагента; null — основное. */
  placeId?: string | null;
}

/** Место учёта «Разового отчёта» не подходит: не этого контрагента, закрыто или вид не по месту учёта. */
export class ReportPlaceError extends Error {
  constructor(readonly contractorId: string) {
    super('place_unknown');
  }
}

/**
 * «+ Добавить» → «Разовый отчёт» (ТЗ: контрагент, вид из подключённых, месяц периода — для квартальных
 * и годовых их период; у разового вида — дата события, срок от неё; причина из справочника; в историю
 * «Создан вручную (причина)»; прототип adhocDlg). Ответственный — ответственный контрагента;
 * повторяющаяся сумма действующего назначения вида подставляется, как у отчёта по назначению.
 */
export async function createManualReport(
  tx: Tx,
  input: ManualReportInput,
  context: { today: IsoDate; scope: SQL | undefined },
): Promise<typeof reports.$inferSelect> {
  const cp = await lockAssignee(tx, input.contractorId, context.scope);
  if (cp.serviceStatus === 'archived') throw new ContractorArchivedError(input.contractorId);
  const [types, calendar, statuses] = await Promise.all([
    reportTypeInfos(tx, [input.reportTypeCode]),
    calendarOf(tx),
    statusDueRules(tx, [input.contractorId], context.today),
  ]);
  const type = types.get(input.reportTypeCode)!;
  const placeId = input.placeId ?? null;
  if (placeId) {
    const [place] = await tx
      .select({ to: contractorPlaces.toMonth })
      .from(contractorPlaces)
      .innerJoin(reportTypes, eq(reportTypes.code, input.reportTypeCode))
      .where(
        and(
          eq(contractorPlaces.id, placeId),
          eq(contractorPlaces.contractorId, input.contractorId),
          ne(reportTypes.byPlace, ''),
        ),
      );
    if (!place || (place.to !== null && place.to.slice(0, 7) < context.today.slice(0, 7)))
      throw new ReportPlaceError(input.contractorId);
  }
  const [active] = await tx
    .select()
    .from(assignments)
    .where(
      and(
        eq(assignments.contractorId, input.contractorId),
        eq(assignments.reportTypeCode, input.reportTypeCode),
        isNull(assignments.endedOn),
      ),
    );
  const rule = effectiveRule(
    type,
    null,
    statuses.get(ruleKey(input.contractorId, input.reportTypeCode)) ?? null,
  );
  const event = type.oneOff ? input.eventDate! : null;
  const ref = event
    ? { period: 'M' as const, start: periodStartOf('M', event), event }
    : { period: rule.period, start: periodStartOf(rule.period, input.month!) };
  const computed = reportDue(rule, ref, calendar);
  // Введённый срок на нерабочем дне сразу переносится на рабочий (п. Д-18, решение А).
  const entered = input.due ?? computed.due;
  const due = rule.shiftToWorkday ? nextWorkingDay(calendar, entered) : entered;
  await assertMonthOpen(tx, { section: 'rep', dates: [due] });
  const [clash] = await tx
    .select({ id: reports.id })
    .from(reports)
    .where(
      and(
        eq(reports.contractorId, input.contractorId),
        eq(reports.reportTypeCode, input.reportTypeCode),
        eq(reports.periodStart, ref.start),
        event ? eq(reports.eventDate, event) : isNull(reports.eventDate),
        placeId ? eq(reports.placeId, placeId) : isNull(reports.placeId),
        eq(reports.superseded, false),
      ),
    );
  if (clash) throw new ReportExistsError(input.contractorId, input.reportTypeCode);
  const fixed = active?.fixedAmount ?? null;
  const auto = fixed !== null && type.act !== 'sub';
  // ИП на ставке ЕН 0 % отчёт не сдаёт — и разовый сразу «Не требуется» (прототип adhocDo → makeReport; О-125).
  const [form] = await tx
    .select({ ip: IP_FORM })
    .from(contractors)
    .leftJoin(ownershipForms, eq(ownershipForms.code, contractors.formCode))
    .where(eq(contractors.id, input.contractorId));
  const status: ReportStatus = enZeroIp({
    typeCode: input.reportTypeCode,
    ip: form?.ip ?? false,
    enRates: active?.enRates ?? [],
  })
    ? 'not_required'
    : 'todo';
  const payDue = type.act === 'sub' ? null : rule.payDay === null || event ? due : computed.payDue;
  const [created] = await tx
    .insert(reports)
    .values({
      contractorId: input.contractorId,
      reportTypeCode: input.reportTypeCode,
      assignmentId: null,
      placeId,
      period: ref.period,
      periodStart: ref.start,
      eventDate: event,
      act: type.act,
      // У разового вида срок по закону — от даты события; у остального — введённый руками.
      dueBase: event ? computed.base : entered,
      dueDate: due,
      dueManual: event ? due !== computed.due : false,
      payDue,
      status,
      amount: auto ? fixed : null,
      amountAuto: auto,
      responsibleEmployeeId: cp.responsibleEmployeeId,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .onConflictDoNothing()
    .returning();
  if (!created) throw new ReportExistsError(input.contractorId, input.reportTypeCode);
  await tx
    .insert(statusHistory)
    .values({ scale: 'report', entityId: created.id, toStatus: status });
  await tx.insert(reportDueChanges).values({
    reportId: created.id,
    fromDue: null,
    toDue: due,
    reasonCode: input.reasonCode,
  });
  await writeHistory(tx, {
    entity: 'report',
    entityId: created.id,
    action: 'create',
    changes: [
      { field: 'reportTypeCode', to: created.reportTypeCode },
      { field: 'periodStart', to: created.periodStart },
      ...(placeId ? [{ field: 'placeId', to: placeId }] : []),
      ...(event ? [{ field: 'eventDate', to: event }] : []),
      { field: 'dueDate', to: due },
      // Срок пришёлся на нерабочий день и перенесён (ТЗ: «в истории отчёта — на какой день срок перенесён»).
      ...(due !== entered ? [{ field: 'dueShift', from: entered, to: due }] : []),
    ],
    reason: input.reasonName,
    contractorId: input.contractorId,
  });
  return created;
}

/** Что можно выбрать в окне «Разовый отчёт». */
export interface ManualReportOptions {
  /** Контрагенты в области «Свои» группы «Отчеты для сдачи», кроме архивных (прототип visCps). */
  contractors: { id: string; name: string; inn: string; office: string | null }[];
  /** Подключённые в организации и действующие виды по порядку каталога, с правилом срока. */
  types: (DueRule & {
    code: string;
    name: string;
    shortName: string;
    eventLabel: string;
    byPlace: boolean;
  })[];
  /** Действующие места учёта этих контрагентов: «Первомайский р-н (004) · Склад». */
  places: { id: string; contractorId: string; label: string }[];
}

/** УГНС словами: «004 · Первомайский р-н» (как места учёта в карточке контрагента). */
const OFFICE_LABEL = sql<string>`concat_ws(' · ', nullif(${taxOffices.gnsCode}, ''), coalesce(nullif(${taxOffices.shortName}, ''), ${taxOffices.name}))`;

/** Списки окна «Разовый отчёт» (прототип adhocDlg). */
export async function manualReportOptions(
  tx: Tx,
  scope: SQL | undefined,
  today: IsoDate,
): Promise<ManualReportOptions> {
  const month = today.slice(0, 7) + '-01';
  const [cps, types, places] = await Promise.all([
    tx
      .select({
        id: contractors.id,
        name: contractors.name,
        inn: contractors.inn,
        // Основное УГНС — подпись «Основное: …» у «Места учёта» (прототип v209 adhocDlg).
        office: sql<
          string | null
        >`case when ${taxOffices.code} is null then null else ${OFFICE_LABEL} end`,
      })
      .from(contractors)
      .leftJoin(taxOffices, eq(taxOffices.code, contractors.taxOfficeCode))
      .where(and(ne(contractors.serviceStatus, 'archived'), scope))
      .orderBy(asc(contractors.name), asc(contractors.id)),
    tx
      .select({
        code: reportTypes.code,
        name: reportTypes.name,
        shortName: reportTypes.shortName,
        act: reportTypes.act,
        oneOff: reportTypes.oneOff,
        eventLabel: reportTypes.eventLabel,
        period: reportTypes.period,
        dueDay: reportTypes.dueDay,
        dueAfter: reportTypes.dueAfter,
        dueMonth: reportTypes.dueMonth,
        dueFrom: reportTypes.dueFrom,
        byPlace: sql<boolean>`${reportTypes.byPlace} <> ''`,
      })
      .from(reportTypes)
      .innerJoin(orgReportTypes, eq(orgReportTypes.reportTypeCode, reportTypes.code))
      .where(and(eq(orgReportTypes.enabled, true), eq(reportTypes.active, true)))
      .orderBy(asc(reportTypes.sortOrder), asc(reportTypes.code)),
    // Места — только контрагентов в области и не в архиве (прототип `plList(c).filter(p => !plClosed(p))`).
    tx
      .select({
        id: contractorPlaces.id,
        contractorId: contractorPlaces.contractorId,
        office: OFFICE_LABEL,
        name: contractorPlaces.name,
      })
      .from(contractorPlaces)
      .innerJoin(contractors, eq(contractors.id, contractorPlaces.contractorId))
      .innerJoin(taxOffices, eq(taxOffices.code, contractorPlaces.taxOfficeCode))
      .where(
        and(
          ne(contractors.serviceStatus, 'archived'),
          scope,
          sql`(${contractorPlaces.toMonth} is null or ${contractorPlaces.toMonth} >= ${month}::date)`,
        ),
      )
      .orderBy(asc(contractorPlaces.fromMonth), asc(contractorPlaces.createdAt)),
  ]);
  return {
    contractors: cps,
    types,
    places: places.map((p) => ({
      id: p.id,
      contractorId: p.contractorId,
      label: p.name ? `${p.office} · ${p.name}` : p.office,
    })),
  };
}

/**
 * Срок «Разового отчёта» после переноса с нерабочего дня — до сохранения (прототип adhocDlg, `offTxt`:
 * «21.11.2026 — нерабочий день: срок будет 23.11.2026»): у вида с переносом — ближайший рабочий день по
 * производственному календарю, иначе та же дата; вида нет — null.
 */
export async function manualDueShift(
  tx: Tx,
  typeCode: string,
  date: IsoDate,
): Promise<IsoDate | null> {
  const [types, calendar] = await Promise.all([reportTypeInfos(tx, [typeCode]), calendarOf(tx)]);
  const type = types.get(typeCode);
  if (!type) return null;
  return type.shiftToWorkday ? nextWorkingDay(calendar, date) : date;
}

/**
 * Срок «Разового отчёта» разового вида по дате события — до сохранения (прототип adhocDlg, `evDue`):
 * правило вида и статуса контрагента, перенос с нерабочего дня — как при создании. null — вид не
 * разовый или его нет. Контрагент вне области — `RecordNotFoundError`, архивный —
 * `ContractorArchivedError`, как при создании.
 */
export async function manualReportDue(
  tx: Tx,
  input: { contractorId: string; reportTypeCode: string; eventDate: IsoDate },
  context: { today: IsoDate; scope: SQL | undefined },
): Promise<IsoDate | null> {
  const cp = await lockAssignee(tx, input.contractorId, context.scope, 'share');
  if (cp.serviceStatus === 'archived') throw new ContractorArchivedError(input.contractorId);
  const [types, calendar, statuses] = await Promise.all([
    reportTypeInfos(tx, [input.reportTypeCode]),
    calendarOf(tx),
    statusDueRules(tx, [input.contractorId], context.today),
  ]);
  const type = types.get(input.reportTypeCode);
  if (!type?.oneOff) return null;
  const rule = effectiveRule(
    type,
    null,
    statuses.get(ruleKey(input.contractorId, input.reportTypeCode)) ?? null,
  );
  const ref = {
    period: 'M' as const,
    start: periodStartOf('M', input.eventDate),
    event: input.eventDate,
  };
  return reportDue(rule, ref, calendar).due;
}

/**
 * «Создать уточнённый» (ТЗ «Уточнённые отчёты»; прототип createRevision): у сданного отчёта — новая
 * версия того же периода со своей суммой, сроком и статусами; срок — не раньше прежнего и не раньше
 * чем через 10 дней; прежняя версия не меняется и уходит из списка по умолчанию.
 */
export async function createRevision(
  tx: Tx,
  id: string,
  context: { version: number; today: IsoDate; scope: SQL | undefined },
): Promise<typeof reports.$inferSelect> {
  const r = await lockReport(tx, id, context.scope);
  if (r.version !== context.version) throw new ReportChangedError(id, r.version);
  if (r.superseded) throw new ReportStateError(id, 'superseded');
  // У вида «Уплата» статуса сдачи нет — нет и уточнённого (прототип: статус «—», кнопки нет).
  if (r.act === 'pay') throw new ReportStateError(id, 'pay_only');
  if (r.status !== 'submitted') throw new ReportStateError(id, 'not_submitted');
  // Срок на нерабочем дне сразу переносится на рабочий, как у срока по правилу (п. Д-18, решение А).
  const rule = await reportRule(tx, r, context.today);
  const base = revisionDue(r.dueDate, context.today);
  const due = rule?.shiftToWorkday ? nextWorkingDay(await calendarOf(tx), base) : base;
  const follows = payFollowsDue(rule, r);
  const [created] = await tx
    .insert(reports)
    .values({
      contractorId: r.contractorId,
      reportTypeCode: r.reportTypeCode,
      assignmentId: r.assignmentId,
      period: r.period,
      periodStart: r.periodStart,
      eventDate: r.eventDate,
      act: r.act,
      // Уточнённый — в пределах своего места учёта (доработки 11.12.2026, места учёта, П3).
      placeId: r.placeId,
      revision: r.revision + 1,
      dueBase: base,
      dueDate: due,
      // Срок оплаты своим правилом вида остаётся прежним, иначе — как новый срок сдачи.
      payDue: follows ? due : r.payDue,
      // Оплаченное переходит в уточнённую версию (прототип createRevision: копия отчёта без суммы).
      paid: r.paid,
      closedPaid: r.closedPaid,
      responsibleEmployeeId: r.responsibleEmployeeId,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .returning();
  await tx
    .update(reports)
    .set({
      superseded: true,
      version: sql`${reports.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(eq(reports.id, id));
  await tx
    .insert(statusHistory)
    .values({ scale: 'report', entityId: created!.id, toStatus: 'todo' });
  await writeHistory(
    tx,
    {
      entity: 'report',
      entityId: id,
      action: 'update',
      changes: [{ field: 'superseded', from: false, to: true }],
      contractorId: r.contractorId,
    },
    {
      entity: 'report',
      entityId: created!.id,
      action: 'create',
      changes: [
        { field: 'revision', to: created!.revision },
        { field: 'dueDate', to: due },
      ],
      contractorId: r.contractorId,
    },
  );
  return created!;
}
