import { addDays, bishkekDate, formatDateRu, type IsoDate } from '../common/dates';
import { addMonths, monthOf, type YearMonth } from '../common/months';
import type { Translate } from '../l10n/texts';
import { isWorkingDay, type ProductionCalendar } from '../platform-dicts/calendar';
import { periodStartOf, shiftPeriod, type PeriodRef } from '../reports/periods';
import type { BizSize, ReportPeriod } from '../platform-dicts/catalog';

/*
 * «Действует с» (доработки 26.12.2026, П5): сведения контрагента, от которых зависят отчёты, меняются с
 * выбранного месяца. Ключи — поля карточки; ими подписаны запланированные перемены и журнал «Сведения по
 * месяцам» (`contractor_planned_changes.fields`, `contractor_info_months.fields`).
 */
export const CONTRACTOR_INFO_FIELDS = [
  'regimeCode',
  'regime2Code',
  'formCode',
  'taxOfficeCode',
  'bizSize',
  'benefits',
] as const;
export type ContractorInfoField = (typeof CONTRACTOR_INFO_FIELDS)[number];

/** Льгота в журнале и в запланированной перемене: код и срок действия. */
export interface ContractorInfoBenefit {
  code: string;
  from: string | null;
  to: string | null;
}

/** Значения сведений: только изменённые поля. */
export interface ContractorInfoValues {
  regimeCode?: string | null;
  regime2Code?: string | null;
  formCode?: string;
  taxOfficeCode?: string | null;
  bizSize?: BizSize;
  benefits?: ContractorInfoBenefit[];
}

/** Ждёт своего месяца — применена — отменена — не вышло (причина в карточке и сообщении). */
export const PLANNED_CHANGE_STATUSES = ['waiting', 'applied', 'cancelled', 'failed'] as const;
export type PlannedChangeStatus = (typeof PLANNED_CHANGE_STATUSES)[number];

/* ── Правила «Действует с» (прототип modules/cp-plan.js) ── */

/** Строки «Сведений по месяцам»: режим хранится парой с дополнительным и меняется вместе с ним. */
export const INFO_KINDS = ['regime', 'form', 'office', 'size', 'benefits'] as const;
export type InfoKind = (typeof INFO_KINDS)[number];

const KIND_FIELDS: Record<InfoKind, readonly ContractorInfoField[]> = {
  regime: ['regimeCode', 'regime2Code'],
  form: ['formCode'],
  office: ['taxOfficeCode'],
  size: ['bizSize'],
  benefits: ['benefits'],
};

/** Все сведения контрагента. */
export type ContractorInfo = Required<ContractorInfoValues>;

export const sortedInfoBenefits = (
  list: readonly ContractorInfoBenefit[],
): ContractorInfoBenefit[] =>
  [...list]
    .map((b) => ({ code: b.code, from: b.from, to: b.to }))
    .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));

const keyOf = (field: ContractorInfoField, v: ContractorInfoValues): string => {
  const x = v[field] ?? null;
  return JSON.stringify(field === 'benefits' ? sortedInfoBenefits((x ?? []) as never) : x);
};

export const sameInfo = (kind: InfoKind, a: ContractorInfoValues, b: ContractorInfoValues) =>
  KIND_FIELDS[kind].every((f) => keyOf(f, a) === keyOf(f, b));

/** Какие строки сведений есть в перемене. */
export const infoKindsOf = (v: ContractorInfoValues): InfoKind[] =>
  INFO_KINDS.filter((k) => KIND_FIELDS[k].some((f) => v[f] !== undefined));

/** Только поля выбранных строк. */
export function pickInfo(v: ContractorInfoValues, kinds: readonly InfoKind[]) {
  const fields = new Set(kinds.flatMap((k) => KIND_FIELDS[k]));
  return Object.fromEntries(
    CONTRACTOR_INFO_FIELDS.filter((f) => fields.has(f) && v[f] !== undefined).map((f) => [f, v[f]]),
  ) as ContractorInfoValues;
}

/** Что изменится: поля изменённых строк — целиком (режим вместе с дополнительным). */
export const infoDiff = (before: ContractorInfo, next: ContractorInfo): ContractorInfoValues =>
  pickInfo(
    next,
    INFO_KINDS.filter((k) => !sameInfo(k, before, next)),
  );

/** Строка журнала `contractor_info_months`: значения только изменённых полей. */
export interface InfoRow {
  id: number;
  /** Первое число месяца, с которого значение действует. */
  month: IsoDate;
  fields: ContractorInfoValues;
  /** Логин; null — применила система. */
  by: string | null;
  at: Date;
}

interface Segment {
  id: number;
  month: YearMonth;
  value: unknown;
  key: string;
  by: string | null;
  at: Date;
  /** Перемена с месяца, а не «сейчас»: сроки отчётов до неё считаются по прежним сведениям. */
  dated: boolean;
}

/**
 * Значения поля по месяцам: запись с месяца отменяет записи этого и следующих месяцев, сделанные раньше
 * (прототип `cpSinceDo`). Первая запись — с начала обслуживания — действует и до него.
 */
function segmentsOf(rows: readonly InfoRow[], field: ContractorInfoField): Segment[] {
  const out: Segment[] = [];
  for (const r of [...rows].sort((a, b) => a.id - b.id)) {
    if (r.fields[field] === undefined) continue;
    const month = monthOf(r.month);
    const key = keyOf(field, r.fields);
    while (out.length > 1 && out.at(-1)!.month >= month) out.pop();
    if (out.at(-1)?.key === key) continue;
    out.push({
      id: r.id,
      month,
      value: r.fields[field],
      key,
      by: r.by,
      at: r.at,
      dated: r.by === null || month !== monthOf(bishkekDate(r.at)),
    });
  }
  return out;
}

const valueAt = (list: readonly Segment[], month: YearMonth) =>
  (list.findLast((s, i) => i === 0 || s.month <= month) ?? list[0])?.value;

/** Сведения месяца по журналу; чего в журнале нет — как сейчас. */
export function infoAt(
  rows: readonly InfoRow[],
  current: ContractorInfo,
  month: YearMonth,
): ContractorInfo {
  const out: Record<string, unknown> = { ...current };
  for (const f of CONTRACTOR_INFO_FIELDS) {
    const list = segmentsOf(rows, f);
    if (list.length) out[f] = valueAt(list, month);
  }
  return out as unknown as ContractorInfo;
}

/**
 * Льготы месяца для срока отчёта (прототип `cpiAt(…, dueOnly)`): перемены «сейчас» меняют сроки всех открытых
 * отчётов, как раньше; перемены с месяца — только отчётов с этого месяца. null — перемен с месяца не было.
 */
export function dueBenefitsAt(
  rows: readonly InfoRow[],
): ((month: YearMonth, current: ContractorInfoBenefit[]) => ContractorInfoBenefit[]) | null {
  const list = segmentsOf(rows, 'benefits');
  if (!list.some((s, i) => i > 0 && s.dated)) return null;
  return (month, current) => {
    let v = current;
    for (let i = list.length - 1; i > 0; i--) {
      if (list[i]!.month <= month) break;
      if (list[i]!.dated) v = list[i - 1]!.value as ContractorInfoBenefit[];
    }
    return v;
  };
}

/** Строка «Сведений по месяцам» карточки. */
export interface InfoJournalRow {
  month: YearMonth;
  kind: InfoKind;
  was: ContractorInfoValues;
  now: ContractorInfoValues;
  by: string | null;
  at: Date;
}

/** «Сведения по месяцам», от новых к старым (прототип `cpInfoHtml`). */
export function infoJournal(rows: readonly InfoRow[]): InfoJournalRow[] {
  const out: (InfoJournalRow & { id: number })[] = [];
  for (const kind of INFO_KINDS) {
    const lists = KIND_FIELDS[kind].map((f) => [f, segmentsOf(rows, f)] as const);
    const months = new Set(lists.flatMap(([, l]) => l.slice(1).map((s) => s.month)));
    for (const month of months) {
      const last = lists
        .flatMap(([, l]) => l.slice(1).filter((s) => s.month === month))
        .sort((a, b) => b.id - a.id)[0]!;
      const at = (m: YearMonth) =>
        Object.fromEntries(lists.map(([f, l]) => [f, valueAt(l, m) ?? null])) as never;
      out.push({
        id: last.id,
        month,
        kind,
        was: at(addMonths(month, -1)),
        now: at(month),
        by: last.by,
        at: last.at,
      });
    }
  }
  return out
    .sort((a, b) => (a.month === b.month ? b.id - a.id : a.month < b.month ? 1 : -1))
    .map(({ id: _id, ...row }) => row);
}

/** «Действует с»: сейчас, с будущего месяца, с прошлого. */
export const sinceMode = (month: YearMonth | null | undefined, current: YearMonth): SinceMode =>
  !month || month === current ? 'now' : month > current ? 'plan' : 'past';
export type SinceMode = 'now' | 'plan' | 'past';

/** Не дальше двух лет вперёд (прототип `cpSinceWhy`). */
export const SINCE_MONTHS_AHEAD = 24;

/** Почему месяц не подходит: раньше начала обслуживания или дальше двух лет. */
export function sinceProblem(
  month: YearMonth,
  current: YearMonth,
  start: IsoDate,
): 'before_start' | 'too_far' | null {
  if (month < monthOf(start)) return month === current ? null : 'before_start';
  return month > addMonths(current, SINCE_MONTHS_AHEAD) ? 'too_far' : null;
}

/** Период, внутрь которого попала перемена: отчёт остаётся по прежним сведениям (прототип `cpSinceIn`). */
export function insidePeriod(period: ReportPeriod, month: YearMonth): PeriodRef | null {
  if (period === 'M') return null;
  const start = periodStartOf(period, `${month}-01`);
  return monthOf(start) < month ? { period, start } : null;
}

/** С какого периода назначается вид, выбранный для перемены: период, начатый раньше месяца, не создаётся. */
export function firstPeriodFrom(period: ReportPeriod, month: YearMonth): IsoDate {
  const first = `${month}-01`;
  const start = periodStartOf(period, first);
  return start === first ? first : shiftPeriod(period, start, 1);
}

/** Напоминание о перемене — за три рабочих дня до первого числа (прототип `workBefore`). */
export function planReminderFrom(calendar: ProductionCalendar, month: YearMonth): IsoDate {
  let d: IsoDate = `${month}-01`;
  for (let left = 3; left > 0;) {
    d = addDays(d, -1);
    if (isWorkingDay(calendar, d)) left -= 1;
  }
  return d;
}

/** Названия справочных значений для текста. */
export interface InfoNames {
  regimes: Readonly<Record<string, string>>;
  forms: Readonly<Record<string, string>>;
  offices: Readonly<Record<string, string>>;
  benefits: Readonly<Record<string, string>>;
}

/** Значение строки сведений словами (прототип `cpiTxt`). */
export function infoValueText(
  kind: InfoKind,
  v: ContractorInfoValues,
  names: InfoNames,
  t: Translate,
): string {
  const name = (dict: Readonly<Record<string, string>>, code: string) => dict[code] ?? code;
  switch (kind) {
    case 'regime':
      return v.regimeCode
        ? [v.regimeCode, v.regime2Code]
            .filter((x): x is string => !!x)
            .map((x) => name(names.regimes, x))
            .join(' + ')
        : t('since.none');
    case 'form':
      return v.formCode ? name(names.forms, v.formCode) : t('since.none_f');
    case 'office':
      return v.taxOfficeCode ? name(names.offices, v.taxOfficeCode) : t('since.none');
    case 'size':
      return t(`cp.biz.${v.bizSize ?? 'small'}`);
    case 'benefits':
      return v.benefits?.length
        ? v.benefits
            .map(
              (b) =>
                name(names.benefits, b.code) +
                (b.to ? t('since.benefit_to', { date: formatDateRu(b.to) }) : ''),
            )
            .join(', ')
        : t('since.none_n');
  }
}

/** «режим: Общий режим; размер бизнеса: Малый» — для истории, плашки и сообщения (прототип `cpiWhat`). */
export const infoWhatText = (v: ContractorInfoValues, names: InfoNames, t: Translate): string =>
  infoKindsOf(v)
    .map(
      (k) =>
        `${t(`since.kind.${k}`).replace(/^./, (s) => s.toLowerCase())}: ${infoValueText(k, v, names, t)}`,
    )
    .join('; ');

/** «Режим: Патент → Общий режим; …» — для истории. */
export const infoChangeText = (
  was: ContractorInfoValues,
  now: ContractorInfoValues,
  names: InfoNames,
  t: Translate,
): string =>
  infoKindsOf(now)
    .map(
      (k) =>
        `${t(`since.kind.${k}`)}: ${infoValueText(k, was, names, t)} → ${infoValueText(k, now, names, t)}`,
    )
    .join('; ');

/** Выбор «Подбора отчётов» для перемены. */
export interface PlannedReports {
  add: string[];
  remove: string[];
}
