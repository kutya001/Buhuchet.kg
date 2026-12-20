import { addMonths, monthRange, type YearMonth } from '../common/months';
import { formatSom, type Tyiyn } from '../common/money';
import {
  socfundCapAt,
  socfundCapSom,
  socfundCaps,
  type SocfundTariff,
} from '../contractors/socfund';
import type { Translate, UiTextKey } from '../l10n/texts';
import type { ReportAct, ReportRowPeriod } from '../platform-dicts/catalog';
import { lineTax, reportHasAmount } from '../reports/submit';
import type { IndicatorTaxRole, IndicatorValue } from './indicators';

/*
 * Показатели в расчёте налогов (прототип v80 modules/kpi-tax.js: kTaxNeed, kRepMs, kTaxBase, kTaxSoc,
 * kRevPct, kTaxHtml): окна «Сумма к уплате» и «Отметить сданным» берут базу налога из показателей
 * контрагента за месяцы периода отчёта. Расчёт — подсказка: суммы подставляются в поля окна кнопкой
 * «Подставить», сохраняет их сотрудник. ТЗ блока ещё не описывает — docs/deviations.md п. О-62.
 *
 * Значения показателей — сотые (`IndicatorValue`): у выручки и ФОТ это тыйыны, у численности — человек
 * × 100. Суммы расчёта — тыйыны, округлённые до сома, как в прототипе.
 */

/** Виды отчётов, у которых база налога — выручка (прототип KTX_REV); у НДС выручка — справочно. */
export const TAX_REVENUE_REPORT_TYPES: readonly string[] = [
  'enq',
  'enm',
  'nspm',
  'nspq',
  'pvt',
  'nds',
];
/** Отчёт «Соцфонд»: подоходный налог и страховые взносы от ФОТ. */
export const TAX_SOCFUND_REPORT_TYPE = 'soc';
const TAX_VAT_REPORT_TYPE = 'nds';
const TAX_PVT_REPORT_TYPE = 'pvt';
/** Отчисления резидента ПВТ / ПКИ, когда ставки в назначении нет. */
const TAX_PVT_RATE = '1 %';
/** Подоходный налог у резидента ПВТ / ПКИ и общая ставка, если её нет в «Налогах и ставках». */
const INCOME_RATE_RESIDENT = 5;
const INCOME_RATE_DEFAULT = 10;

/** Процент числом: «4 %» → 4, «12,25 %» → 12.25; не число — 0 (прототип pctNum). */
const pctNumber = (pct: string) => Number.parseFloat(pct.replace(',', '.')) || 0;

/**
 * Какие показатели нужны отчёту (прототип kTaxNeed): «Соцфонд» — ФОТ и численность, виды с налогом от
 * выручки — выручка; первый — основной (без него расчёта нет). У вида без суммы и у остальных — null.
 */
export function reportTaxRoles(typeCode: string, act: ReportAct): IndicatorTaxRole[] | null {
  if (!reportHasAmount(act)) return null;
  if (typeCode === TAX_SOCFUND_REPORT_TYPE) return ['fot', 'emp'];
  return TAX_REVENUE_REPORT_TYPES.includes(typeCode) ? ['rev'] : null;
}

const PERIOD_MONTHS: Readonly<Record<ReportRowPeriod, number>> = { M: 1, Q: 3, H: 6, Y: 12, D: 1 };

/** Месяцы периода отчёта (прототип kRepMs): период начинается не с первого числа — месяцев нет. */
export function reportTaxMonths(period: ReportRowPeriod, periodStart: string): YearMonth[] {
  if (!/^\d{4}-\d{2}-01$/.test(periodStart)) return [];
  const first = periodStart.slice(0, 7);
  return monthRange(first, addMonths(first, PERIOD_MONTHS[period] - 1));
}

/** Значения показателя за месяцы периода: сумма заполненных и месяцы без значения. */
export interface TaxBase {
  values: (IndicatorValue | null)[];
  sum: number;
  missing: YearMonth[];
}

export function taxBase(
  months: readonly YearMonth[],
  valueOf: (month: YearMonth) => IndicatorValue | null,
): TaxBase {
  const values = months.map(valueOf);
  return {
    values,
    sum: values.reduce<number>((a, v) => a + (v ?? 0), 0),
    missing: months.filter((_, j) => values[j] === null),
  };
}

/**
 * «Итого» строки показателя (при периоде длиннее месяца): у выручки и ФОТ — сумма, у численности —
 * среднее по заполненным месяцам, округлённое до человека; ни одного значения — null («—»).
 */
export function taxBaseTotal(role: IndicatorTaxRole, base: TaxBase): IndicatorValue | null {
  const filled = base.values.length - base.missing.length;
  if (filled === 0) return null;
  return role === 'emp' ? Math.round(base.sum / 100 / filled) * 100 : base.sum;
}

/** Расчёт подоходного налога и взносов по ФОТ. */
export interface SocfundTax {
  /** Подоходный налог, тыйыны (до сома). */
  incomeTax: Tyiyn;
  /** Страховые взносы, тыйыны (до сома). */
  contributions: Tyiyn;
  /** Ставка подоходного налога, %. */
  incomeRate: number;
  /** Взносы работника, % — вычитаются из базы подоходного налога. */
  workerRate: number;
  /** База хотя бы одного месяца ограничена пределом на работника. */
  capped: boolean;
  /**
   * Предел на работника в месяц, тыйыны: последнего ограниченного месяца, без ограничения — последнего месяца с
   * ФОТ; 0 — предела нет.
   */
  cap: Tyiyn;
  /**
   * Ограниченные месяцы и предел каждого (доработки 20.12.2026, налоги, Д1 п. 2): у отчёта, где в периоде два
   * предела, пометка называет оба с месяцами; без `months` — пусто.
   */
  capMonths: { month: YearMonth; cap: Tyiyn }[];
  /**
   * Месяцы с ФОТ, где предел базы не применён: численность не внесена (П12 аудита 06.12; прототип v196
   * `noEmp`); у тарифа без предела — пусто.
   */
  noHeadcount: YearMonth[];
}

/**
 * Подоходный налог и взносы по ФОТ (прототип kTaxSoc): взносы — тариф от ФОТ месяца, а если внесена
 * численность и ФОТ больше предельной базы на работника × численность — от предела; подоходный налог —
 * ставка от ФОТ за вычетом взносов работника. Ставка налога — первая из «Налогов и ставок» (`rateText`),
 * у тарифа ПВТ / ПКИ — 5 %. Стандартный вычет и вычеты на иждивенцев не учитываются. Месяц без ФОТ
 * пропускается. Считается в сомах, как в прототипе, и округляется до сома.
 */
export function socfundTax(input: {
  tariff: Pick<SocfundTariff, 'id' | 'total' | 'parts' | 'caps'>;
  /** Ставка подоходного налога из «Налогов и ставок» («10 %»); пусто — 10 %. */
  rateText: string;
  fot: readonly (IndicatorValue | null)[];
  /** Численность по месяцам; null — показателя с отметкой «Численность» нет. */
  emp: readonly (IndicatorValue | null)[] | null;
  /** Месяцы значений `fot` по порядку — для `noHeadcount`. */
  months?: readonly YearMonth[];
}): SocfundTax {
  const { tariff } = input;
  const incomeRate =
    tariff.id === 'pvtpki'
      ? INCOME_RATE_RESIDENT
      : pctNumber(input.rateText || `${INCOME_RATE_DEFAULT} %`) || INCOME_RATE_DEFAULT;
  const total = pctNumber(tariff.total);
  const worker = tariff.parts.find((p) => /^работник/i.test(p.payer));
  const workerRate = worker ? pctNumber(worker.rate) : 0;
  // Предел — по месяцу, за который начислена зарплата (Д1 п. 2; прототип v213 kTaxSoc): декабрь 2026 года — по
  // пределу 2026 года, хотя отчёт сдаётся в январе. Месяц без известного месяца — предел на сегодня не берётся:
  // считается по самой ранней строке, как было одиночным значением.
  const firstCap = socfundCapSom(socfundCaps(tariff)[0] ?? null);
  const capOf = (month: YearMonth | undefined) =>
    month ? socfundCapSom(socfundCapAt(tariff, month)) : firstCap;
  let contributions = 0;
  let incomeTax = 0;
  let capped = false;
  let capHit = 0;
  let capAny = 0;
  const capMonths: { month: YearMonth; cap: Tyiyn }[] = [];
  const noHeadcount: YearMonth[] = [];
  input.fot.forEach((value, j) => {
    if (value === null) return;
    const fot = value / 100;
    const people = input.emp ? (input.emp[j] ?? null) : null;
    const month = input.months?.[j];
    const capSom = capOf(month);
    capAny = capSom;
    if (capSom && fot > 0 && !(people !== null && people > 0) && month) noHeadcount.push(month);
    let base = fot;
    if (capSom && people !== null && people > 0 && fot > (capSom * people) / 100) {
      base = (capSom * people) / 100;
      capped = true;
      capHit = capSom;
      if (month) capMonths.push({ month, cap: Math.round(capSom * 100) });
    }
    contributions += (base * total) / 100;
    incomeTax += (Math.max(0, fot - (base * workerRate) / 100) * incomeRate) / 100;
  });
  return {
    incomeTax: Math.round(incomeTax) * 100,
    contributions: Math.round(contributions) * 100,
    incomeRate,
    workerRate,
    capped,
    // Предел ограниченного месяца; без ограничения — предел последнего месяца с ФОТ (как прежде — предел тарифа).
    cap: Math.round((capped ? capHit : capAny || firstCap) * 100),
    capMonths,
    noHeadcount,
  };
}

/**
 * Пометка «база ограничена …» расчёта взносов (прототип v213 kTaxSoc `capTxt`): один предел — «; база ограничена
 * 720 940 сом на работника»; в периоде два предела (доработки 20.12.2026, налоги, Д1 п. 2) — каждый со своими
 * месяцами: «720 940 сом за декабрь 2026 и 849 860 сом за январь 2027».
 */
export function socfundCapNote(t: Translate, x: Pick<SocfundTax, 'cap' | 'capMonths'>): string {
  const caps = [...new Set(x.capMonths.map((m) => m.cap))];
  if (caps.length < 2) return t('kpi.tax.contrib_cap', { cap: formatSom(x.cap, 'auto') });
  const month = (m: YearMonth) =>
    `${t(`month.${Number(m.slice(5, 7))}` as UiTextKey).toLowerCase()} ${m.slice(0, 4)}`;
  return t('kpi.tax.contrib_caps', {
    caps: caps
      .map((cap) =>
        t('kpi.tax.contrib_caps_part', {
          cap: formatSom(cap, 'auto'),
          months: x.capMonths
            .filter((m) => m.cap === cap)
            .map((m) => month(m.month))
            .join(', '),
        }),
      )
      .join(` ${t('kpi.tax.contrib_caps_and')} `),
  });
}

/**
 * Ставка налога с выручки, когда строк по ставкам нет (прототип kRevPct): у НДС ставки нет (сумма
 * зависит от зачёта); иначе ставка назначения с числом; у отчислений ПВТ без ставки — 1 %; иначе пусто.
 */
export function revenuePct(typeCode: string, assignmentRate: string | null): string {
  if (typeCode === TAX_VAT_REPORT_TYPE) return '';
  if (assignmentRate && /\d/.test(assignmentRate)) return assignmentRate;
  return typeCode === TAX_PVT_REPORT_TYPE ? TAX_PVT_RATE : '';
}

/** Налог от выручки по ставке, до сома (прототип: Math.round(B.sum * pct / 100)). */
export const revenueTax = (revenue: Tyiyn, pct: string): Tyiyn =>
  Math.round(((revenue / 100) * pctNumber(pct)) / 100) * 100;

/** Итог блока «Расчёт по показателям» — что показать под таблицей показателей. */
export type TaxResult =
  /** Нет показателя с отметкой основной роли — только подсказка, где его отметить. */
  | { kind: 'no_indicator' }
  /** Нет значения основного показателя за месяцы. */
  | { kind: 'missing'; indicator: string; months: YearMonth[] }
  /** Тариф Соцфонда у контрагента не определён. */
  | { kind: 'no_tariff' }
  | ({ kind: 'socfund'; tariff: string; total: string } & SocfundTax)
  /** Одна строка по ставке: выручка идёт в неё, налог считает окно. */
  | { kind: 'line'; key: string; label: string; revenue: Tyiyn; tax: Tyiyn }
  /** Несколько строк по ставкам: выручку подставляют в нужную строку. */
  | { kind: 'lines'; revenue: Tyiyn; lines: { key: string; label: string }[] }
  /** Ставки нет: сумму вписывают сами (`vat` — НДС, зависит от зачёта). */
  | { kind: 'no_rate'; revenue: Tyiyn; vat: boolean }
  | { kind: 'rate'; pct: string; revenue: Tyiyn; amount: Tyiyn };

/**
 * Итог блока (прототип kTaxHtml после таблицы): `main` — база основного показателя (null — показателя с
 * отметкой нет); у «Соцфонда» — тариф контрагента (выбранный или по условиям) и численность; у налога
 * от выручки — строки по ставкам отчёта, иначе ставка назначения.
 */
export function taxResult(input: {
  typeCode: string;
  main: { name: string; base: TaxBase } | null;
  socfund?: {
    tariff: (Pick<SocfundTariff, 'id' | 'total' | 'parts' | 'caps'> & { short: string }) | null;
    rateText: string;
    emp: TaxBase | null;
  };
  rateLines: readonly { key: string; label: string; pct: string }[];
  assignmentRate: string | null;
  /** Месяцы базы по порядку (подсказка «нет численности за <месяц>»). */
  months?: readonly YearMonth[];
}): TaxResult {
  const { main } = input;
  if (!main) return { kind: 'no_indicator' };
  if (main.base.missing.length) {
    return { kind: 'missing', indicator: main.name, months: main.base.missing };
  }
  if (input.typeCode === TAX_SOCFUND_REPORT_TYPE) {
    const tariff = input.socfund?.tariff;
    if (!tariff) return { kind: 'no_tariff' };
    return {
      kind: 'socfund',
      tariff: tariff.short,
      total: tariff.total,
      ...socfundTax({
        tariff,
        rateText: input.socfund!.rateText,
        fot: main.base.values,
        emp: input.socfund!.emp?.values ?? null,
        months: input.months,
      }),
    };
  }
  const revenue = main.base.sum;
  const [first] = input.rateLines;
  if (input.rateLines.length === 1 && first) {
    return {
      kind: 'line',
      key: first.key,
      label: first.label,
      revenue,
      tax: lineTax(revenue, first.pct),
    };
  }
  if (input.rateLines.length > 1) {
    return {
      kind: 'lines',
      revenue,
      lines: input.rateLines.map((l) => ({ key: l.key, label: l.label })),
    };
  }
  const pct = revenuePct(input.typeCode, input.assignmentRate);
  if (!pct) return { kind: 'no_rate', revenue, vat: input.typeCode === TAX_VAT_REPORT_TYPE };
  return { kind: 'rate', pct, revenue, amount: revenueTax(revenue, pct) };
}
