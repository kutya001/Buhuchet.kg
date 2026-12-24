import {
  activeSingleTax,
  assignmentRateText,
  defaultSingleTaxRates,
  dueRuleText,
  gkedFitOf,
  incompatibilityHelp,
  incompatibilityText,
  isSingleTaxType,
  RecordNotFoundError,
  typeIncompatibility,
  type AssignmentEnRate,
  type CompatibilityRate,
  type ContractorRegistration,
  type CompatibilitySubject,
  type GkedRule,
  type GkedSubject,
  type IsoDate,
  type PayerKind,
  type ReportKind,
  type ReportPeriod,
  type Translate,
  type IncompatibilityHelp,
} from '@buhuchet/domain';
import { and, asc, eq, inArray, isNull, ne, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Tx } from '../client';
import { contractorGkedDicts } from '../contractors/contractors';
import { matrixPlaces, type MatrixPlaceRow } from './matrix-places';
import { searchCondition, type ListColumns } from '../list';
import {
  AssignmentFromError,
  massAssignPlans,
  reportDropCounts,
  reportTypeInfos,
  singleTaxRateRows,
  type ReportDropCounts,
} from './reports';
import {
  assignments,
  authorities,
  contractorBenefits,
  contractorGkedExtra,
  contractors,
  orgReportTypes,
  ownershipForms,
  reportTypeRegimes,
  reportTypes,
  taxOffices,
  taxRegimes,
} from '../schema';

/*
 * «Кто что сдаёт» и окно «Назначить отчёт нескольким контрагентам» (задача 2.15; ТЗ «Назначение отчётов
 * контрагентам» → «Массово» и «Вкладка «Кто что сдаёт»»; прототип modules/reports.js `renderMatrix`,
 * modules/contractors.js `massAssignDlg`, `unassignDlg`): контрагенты в области «Свои» без архивных,
 * виды, подключённые в организации, действующие назначения и почему вид не подходит. Назначает и
 * снимает `createAssignment` и `endAssignment`.
 */

const regime1 = alias(taxRegimes, 'mx_regime1');
const regime2 = alias(taxRegimes, 'mx_regime2');

/** Действующее назначение контрагента. */
interface ActiveAssignment {
  id: string;
  version: number;
  reportTypeCode: string;
  fromMonth: IsoDate;
  enRates: AssignmentEnRate[];
}

/** Контрагент сетки и окна массового назначения: всё, что нужно для проверок и ставки по ГКЭД. */
interface Assignee {
  id: string;
  name: string;
  inn: string;
  kind: string;
  startDate: IsoDate;
  regimes: { code: string; name: string }[];
  form: { code: string; name: string; declarationFor: 'org' | 'ip' };
  gked: string | null;
  gkedExtra: string[];
  benefits: string[];
  place: string;
  assignments: ActiveAssignment[];
}

/** Поиск над сеткой: название и ИНН, как поиск списков (без регистра и «ё», ИНН — и без пробелов). */
const SEARCH_COLUMNS: ListColumns = {
  name: { type: 'text', label: 'report.col.cp', value: contractors.name },
  inn: { type: 'text', label: 'report.col.inn', value: contractors.inn, compact: true },
};

/**
 * Контрагенты в области `scope` без архивных (прототип `visCps(false, 'reports')`) по названию, с
 * режимами, формой собственности, ГКЭД, статусами, местом деятельности и действующими назначениями.
 */
async function assignees(tx: Tx, scope: SQL | undefined, q?: string): Promise<Assignee[]> {
  const rows = await tx
    .select({
      id: contractors.id,
      name: contractors.name,
      inn: contractors.inn,
      kind: contractors.kind,
      startDate: contractors.startDate,
      formCode: contractors.formCode,
      formName: ownershipForms.name,
      declarationFor: ownershipForms.declarationFor,
      regime: regime1.code,
      regimeName: regime1.name,
      regime2: regime2.code,
      regime2Name: regime2.name,
      gked: contractors.gked,
      region: taxOffices.region,
      registration: contractors.registration,
    })
    .from(contractors)
    .innerJoin(ownershipForms, eq(ownershipForms.code, contractors.formCode))
    .leftJoin(regime1, eq(regime1.code, contractors.regimeCode))
    .leftJoin(regime2, eq(regime2.code, contractors.regime2Code))
    .leftJoin(taxOffices, eq(taxOffices.code, contractors.taxOfficeCode))
    .where(
      and(
        ne(contractors.serviceStatus, 'archived'),
        scope,
        q ? searchCondition(SEARCH_COLUMNS, { q, keys: [] }) : undefined,
      ),
    )
    .orderBy(asc(contractors.name), asc(contractors.id));
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [extra, benefits, active] = await Promise.all([
    tx
      .select({ contractorId: contractorGkedExtra.contractorId, code: contractorGkedExtra.gked })
      .from(contractorGkedExtra)
      .where(inArray(contractorGkedExtra.contractorId, ids))
      .orderBy(asc(contractorGkedExtra.sortOrder)),
    tx
      .select({
        contractorId: contractorBenefits.contractorId,
        code: contractorBenefits.benefitCode,
      })
      .from(contractorBenefits)
      .where(inArray(contractorBenefits.contractorId, ids)),
    tx
      .select({
        id: assignments.id,
        version: assignments.version,
        contractorId: assignments.contractorId,
        reportTypeCode: assignments.reportTypeCode,
        fromMonth: assignments.fromMonth,
        enRates: assignments.enRates,
      })
      .from(assignments)
      .where(and(inArray(assignments.contractorId, ids), isNull(assignments.endedOn)))
      .orderBy(asc(assignments.createdAt), asc(assignments.id)),
  ]);
  const group = <T extends { contractorId: string }>(list: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of list) m.set(x.contractorId, [...(m.get(x.contractorId) ?? []), x]);
    return m;
  };
  const extraOf = group(extra);
  const benefitsOf = group(benefits);
  const activeOf = group(active);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    inn: r.inn,
    kind: r.kind,
    startDate: r.startDate,
    regimes: [
      ...(r.regime ? [{ code: r.regime, name: r.regimeName! }] : []),
      ...(r.regime2 ? [{ code: r.regime2, name: r.regime2Name! }] : []),
    ],
    form: { code: r.formCode, name: r.formName, declarationFor: r.declarationFor },
    gked: r.gked,
    gkedExtra: (extraOf.get(r.id) ?? []).map((x) => x.code),
    benefits: (benefitsOf.get(r.id) ?? []).map((x) => x.code),
    place: [r.region, (r.registration as ContractorRegistration).address ?? '']
      .filter(Boolean)
      .join(' '),
    assignments: (activeOf.get(r.id) ?? []).map((a) => ({
      id: a.id,
      version: a.version,
      reportTypeCode: a.reportTypeCode,
      fromMonth: a.fromMonth,
      enRates: a.enRates as AssignmentEnRate[],
    })),
  }));
}

/** Основной режим под названием контрагента (прототип `c.regime`); пусто — не указан. */
const regimeText = (c: Assignee) => c.regimes[0]?.name ?? null;

/** Вид, подключённый в организации: подходит ли контрагенту, ставки, правило ГКЭД, орган. */
interface ConnectedType {
  code: string;
  name: string;
  shortName: string;
  active: boolean;
  payer: PayerKind;
  kind: ReportKind;
  oneOff: boolean;
  periodPerAssignment: boolean;
  regimes: string[];
  /** Названия «Применимых режимов» — для «Почему не подходит» (прототип v188 `compatHelp`). */
  regimeNames: string[];
  rates: string[];
  gked: GkedRule | null;
  organ: string;
}

/** Виды, подключённые в организации, по порядку каталога (прототип `RT.filter(… ORG.types[t.id].on)`). */
async function connectedTypes(tx: Tx, activeOnly: boolean): Promise<ConnectedType[]> {
  const rows = await tx
    .select({
      code: reportTypes.code,
      name: reportTypes.name,
      shortName: reportTypes.shortName,
      active: reportTypes.active,
      payer: reportTypes.payer,
      kind: reportTypes.kind,
      oneOff: reportTypes.oneOff,
      periodPerAssignment: reportTypes.periodPerAssignment,
      rates: reportTypes.rates,
      gked: reportTypes.gked,
      organ: authorities.name,
    })
    .from(reportTypes)
    .innerJoin(orgReportTypes, eq(orgReportTypes.reportTypeCode, reportTypes.code))
    .innerJoin(authorities, eq(authorities.code, reportTypes.authorityCode))
    .where(
      and(eq(orgReportTypes.enabled, true), activeOnly ? eq(reportTypes.active, true) : undefined),
    )
    .orderBy(asc(reportTypes.sortOrder), asc(reportTypes.code));
  if (rows.length === 0) return [];
  // Только «применяется»: «не применяется» — не режим вида (как каталог `listReportTypes` и `assignableType`).
  const regimes = await tx
    .select({
      type: reportTypeRegimes.reportTypeCode,
      code: reportTypeRegimes.regimeCode,
      name: taxRegimes.name,
    })
    .from(reportTypeRegimes)
    .innerJoin(taxRegimes, eq(taxRegimes.code, reportTypeRegimes.regimeCode))
    .where(
      and(
        inArray(
          reportTypeRegimes.reportTypeCode,
          rows.map((r) => r.code),
        ),
        eq(reportTypeRegimes.relation, 'applies'),
      ),
    )
    .orderBy(asc(taxRegimes.code));
  return rows.map((r) => {
    const own = regimes.filter((x) => x.type === r.code);
    return {
      ...r,
      rates: r.rates ?? [],
      gked: r.gked ?? null,
      regimes: own.map((x) => x.code),
      regimeNames: own.map((x) => x.name),
    };
  });
}

/**
 * Ставка нового назначения из сетки и окна (прототип assignTypes: `rates[Math.min(1, rates.length - 1)]`
 * — вторая ставка вида или единственная); у единого налога — строки ЕНС по ГКЭД (их ставит сервер).
 */
export function defaultAssignmentRate(type: { code: string; rates: readonly string[] }) {
  if (isSingleTaxType(type.code) || type.rates.length === 0) return null;
  return type.rates[Math.min(1, type.rates.length - 1)]!;
}

/** Контрагент для проверки «подходит ли вид». */
const compatibilityOf = (c: Assignee): CompatibilitySubject => ({
  form: c.form,
  regimes: c.regimes,
  singleTax: activeSingleTax(c.assignments.map((a) => ({ ...a, endedOn: null }))),
});

/** Почему вид не назначается: коротко и развёрнуто с «что сделать». */
interface WhyNot {
  why: string;
  help: IncompatibilityHelp;
}

/**
 * Почему вид не назначается контрагенту (прототип `compatible`, развёрнуто — v188 `compatHelp`);
 * разовому — регулярные не назначаются.
 */
function whyNot(
  type: ConnectedType,
  c: Assignee,
  rates: readonly CompatibilityRate[],
  today: IsoDate,
  t: Translate,
): WhyNot | null {
  // ОТКЛОНЕНИЕ: docs/deviations.md#О-134 — у разового своя причина и «что сделать», в прототипе их нет.
  if (c.kind === 'oneoff') {
    return {
      why: t('err.contractor_oneoff'),
      help: { why: t('report.compat.oneoff.why'), todo: t('report.compat.oneoff.todo') },
    };
  }
  const x = typeIncompatibility(type, compatibilityOf(c), rates, today, t);
  return x
    ? {
        why: incompatibilityText(x, t),
        help: incompatibilityHelp(x, { shortName: type.shortName, regimes: type.regimeNames }, t),
      }
    : null;
}

export interface ReportMatrixResult {
  types: {
    code: string;
    name: string;
    shortName: string;
    active: boolean;
    defaultRate: string | null;
    direct: boolean;
  }[];
  rows: {
    contractor: { id: string; name: string; inn: string; regime: string | null };
    cells: {
      assignment: { id: string; version: number } | null;
      why: string | null;
      help: IncompatibilityHelp | null;
      places: MatrixPlaceRow[] | null;
    }[];
  }[];
}

/**
 * Сетка «Кто что сдаёт» (прототип renderMatrix): строки — контрагенты, столбцы — подключённые виды, в
 * клетке — действующее назначение, почему вид не подходит (заштрихованная клетка) и отчёты по районам
 * у вида, который сдаётся и по дополнительному месту учёта (доработки 11.12.2026, места учёта, П4).
 */
export async function reportMatrix(
  tx: Tx,
  options: { scope: SQL | undefined; q?: string; today: IsoDate; t: Translate },
): Promise<ReportMatrixResult> {
  const [types, cps, rates] = await Promise.all([
    connectedTypes(tx, false),
    assignees(tx, options.scope, options.q),
    singleTaxRateRows(tx),
  ]);
  const places = await matrixPlaces(tx, {
    contractorIds: cps.map((c) => c.id),
    typeCodes: types.map((x) => x.code),
    today: options.today,
    t: options.t,
  });
  return {
    types: types.map((x) => ({
      code: x.code,
      name: x.name,
      shortName: x.shortName,
      active: x.active,
      defaultRate: defaultAssignmentRate(x),
      // Разовый, внутренняя отчётность, период у каждого назначения свой — галочка назначает сразу, без
      // окна «С какого периода создавать отчёты?» (прототип v184 `perOwn`, `t.oneOff`).
      direct: x.oneOff || x.kind === 'internal' || x.periodPerAssignment,
    })),
    rows: cps.map((c) => ({
      contractor: { id: c.id, name: c.name, inn: c.inn, regime: regimeText(c) },
      cells: types.map((type) => {
        const a = c.assignments.find((x) => x.reportTypeCode === type.code);
        const no = whyNot(type, c, rates, options.today, options.t);
        return {
          assignment: a ? { id: a.id, version: a.version } : null,
          why: no?.why ?? null,
          help: no?.help ?? null,
          // П4 (места учёта): число отчётов по районам — только у назначенного вида (прототип v210 `mxPlChip`).
          places: a ? (places.get(`${c.id}|${type.code}`) ?? null) : null,
        };
      }),
    })),
  };
}

export interface MassAssignOptions {
  types: { code: string; name: string; organ: string }[];
  type: {
    code: string;
    name: string;
    shortName: string;
    dueText: string;
    rates: string[];
    defaultRate: string | null;
    singleTax: boolean;
    /** Период вида в каталоге — «сдаёт с …» в строке. */
    period: ReportPeriod;
    /**
     * «С какого периода» (доработки 03.12.2026, часть Б, П1): вид периода, текущий и прошлые на выбор;
     * null — вид без выбора периода (разовый, внутренний, со своим периодом в назначении).
     */
    periods: { period: ReportPeriod; current: IsoDate; past: IsoDate[] } | null;
  } | null;
  /** Выбранный прошлый период; пусто — «С текущего периода». */
  fromMonth: IsoDate | null;
  contractors: {
    id: string;
    name: string;
    regime: string | null;
    assigned: boolean;
    why: string | null;
    help: IncompatibilityHelp | null;
    singleTaxRate: string | null;
    gkedFit: boolean;
    /** Начало действующего назначения вида (уже сдаёт). */
    since: IsoDate | null;
    /** Сдаёт, а «с какого периода» сдвинется назад — на этот период («изменится период»). */
    change: IsoDate | null;
    /** Сдаёт, и отчёты за выбранные прошлые периоды уже есть. */
    none: boolean;
    /** Сколько отчётов создаст «Назначить», из них с прошедшим сроком и за прошлые периоды. */
    reports: { n: number; late: number; past: number } | null;
  }[];
}

/**
 * Окно «Назначить отчёт нескольким контрагентам» (прототип massAssignDlg): подключённые действующие
 * виды, выбранный (по умолчанию — НДС, иначе первый) и контрагенты: уже сдаёт, не подходит (причина),
 * какие строки ЕНС встанут у единого налога, подходит ли вид по ГКЭД.
 */
export async function massAssignOptions(
  tx: Tx,
  code: string | undefined,
  options: { scope: SQL | undefined; today: IsoDate; t: Translate; from?: IsoDate | null },
): Promise<MassAssignOptions> {
  const from = options.from ?? null;
  const types = await connectedTypes(tx, true);
  const type =
    types.find((x) => x.code === code) ??
    (code ? undefined : (types.find((x) => x.code === 'nds') ?? types[0]));
  const list = types.map((x) => ({ code: x.code, name: x.name, organ: x.organ }));
  if (!type) {
    if (from) throw new AssignmentFromError(from);
    return { types: list, type: null, fromMonth: null, contractors: [] };
  }
  const direct = type.oneOff || type.kind === 'internal' || type.periodPerAssignment;
  if (direct && from) throw new AssignmentFromError(from);
  const [cps, rates, info] = await Promise.all([
    assignees(tx, options.scope),
    singleTaxRateRows(tx),
    reportTypeInfos(tx, [type.code]),
  ]);
  const singleTax = isSingleTaxType(type.code);
  const dicts = await contractorGkedDicts(tx, [
    ...new Set(cps.flatMap((c) => [c.gked, ...c.gkedExtra].filter((x): x is string => !!x))),
  ]);
  const wrong = new Map(
    cps.map((c) => [
      c.id,
      c.assignments.some((a) => a.reportTypeCode === type.code)
        ? null
        : whyNot(type, c, rates, options.today, options.t),
    ]),
  );
  // Планы — только тем, кому вид подходит или кто его уже сдаёт.
  const plan = direct
    ? null
    : await massAssignPlans(
        tx,
        {
          reportTypeCode: type.code,
          from,
          contractors: cps.filter((c) => !wrong.get(c.id)),
        },
        options.today,
      );
  return {
    types: list,
    type: {
      code: type.code,
      name: type.name,
      shortName: type.shortName,
      dueText: dueRuleText(info.get(type.code)!, options.t),
      rates: type.rates,
      defaultRate: defaultAssignmentRate(type),
      singleTax,
      period: info.get(type.code)!.period,
      periods: plan && { period: plan.period, current: plan.current, past: plan.past },
    },
    fromMonth: from,
    contractors: cps.map((c) => {
      const active = c.assignments.find((a) => a.reportTypeCode === type.code);
      const assigned = !!active;
      const no = wrong.get(c.id) ?? null;
      const free = !assigned && !no;
      const p = plan?.plans.get(c.id);
      const made = p && p.kind !== 'has' ? p.created : null;
      const subject: GkedSubject = {
        gked: c.gked,
        gkedExtra: c.gkedExtra,
        form: c.form,
        regimes: c.regimes.map((r) => r.code),
        benefits: c.benefits,
      };
      return {
        id: c.id,
        name: c.name,
        regime: regimeText(c),
        assigned,
        why: no?.why ?? null,
        help: no?.help ?? null,
        singleTaxRate:
          free && singleTax
            ? assignmentRateText(
                {
                  reportTypeCode: type.code,
                  rate: null,
                  rateAdditions: [],
                  enRates: defaultSingleTaxRates(c, dicts.rates, dicts.index),
                },
                { rateAdditions: [] },
                rates,
                { date: options.today, short: true },
                options.t,
              )
            : null,
        gkedFit: free && !!gkedFitOf(type.gked, subject, dicts.index).fit?.length,
        since: p?.since ?? active?.fromMonth ?? null,
        change: p?.kind === 'chg' ? p.fromMonth : null,
        none: p?.none ?? false,
        reports: made && {
          n: made.length,
          late: made.filter((r) => r.late).length,
          past: made.filter((r) => r.past).length,
        },
      };
    }),
  };
}

/**
 * Окно «Снять назначение» (прототип v193 `unassignDlg` → `pkDropBox`; ТЗ «Доработки 05.12.2026», П4):
 * сколько уже созданных отчётов вида можно убрать (текущий и будущие периоды, прошлые) и сколько останется
 * «с движением» — то же правило, что у `endAssignment`.
 */
export async function assignmentEndPreview(
  tx: Tx,
  id: string,
  options: { scope: SQL | undefined; today: IsoDate },
): Promise<ReportDropCounts> {
  const [a] = await tx
    .select({ contractorId: assignments.contractorId, code: assignments.reportTypeCode })
    .from(assignments)
    .innerJoin(contractors, eq(contractors.id, assignments.contractorId))
    .where(and(eq(assignments.id, id), options.scope));
  if (!a) throw new RecordNotFoundError('assignment', id);
  return reportDropCounts(tx, a.contractorId, [a.code], options.today);
}
