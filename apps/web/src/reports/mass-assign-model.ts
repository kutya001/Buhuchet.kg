import { monthLabelGen, periodFull, pluralForm, type IsoDate } from '@buhuchet/domain';
import type { AssignmentBulkResult, AssignmentMassOptions } from '@buhuchet/shared';
import type { Translate } from '../l10n/translate';

/** Вид периода отчёта: месяц, квартал, полугодие, год. */
export type PeriodKind = 'M' | 'Q' | 'H' | 'Y';

type MassRow = AssignmentMassOptions['contractors'][number];
type MassType = NonNullable<AssignmentMassOptions['type']>;

/**
 * «С какого периода» назначения словами (прототип v189 `maSince`): месяц — «ноября 2026», другой период —
 * «периода «III квартал 2026»»; без периода — месяцем.
 */
export function sinceText(t: Translate, period: PeriodKind | null, start: IsoDate): string {
  if (!period || period === 'M') return monthLabelGen(start.slice(0, 7));
  return t('cp.hist.asg.since_period', { period: periodFull({ period, start }, t) });
}

/**
 * Строку можно отметить (прототип v189 `maRow`): вид ещё не назначен и подходит, или уже назначен, а
 * выбранный прошлый период раньше его начала («изменится период»).
 */
export const massSelectable = (c: MassRow): boolean => (!c.assigned && !c.why) || !!c.change;

/**
 * Пояснение справа в строке (прототип v189 `massAssignDlg`): не подходит — причина; изменится период —
 * «сдаёт с июля 2026 → с апреля 2026»; уже сдаёт — с какого периода (при выбранном прошлом — «Уже сдаёт
 * с …», а если отчёты за прошлые периоды уже есть — «…; отчёты за прошлые периоды уже есть»); новый —
 * режим и у единого налога строки ЕНС.
 */
export function massRowNote(t: Translate, type: MassType, c: MassRow, old: boolean): string {
  const period = type.periods?.period ?? type.period;
  if (c.assigned || c.change) {
    const since = c.since ? sinceText(t, period, c.since) : '';
    if (c.change)
      return t('report.mass.since_change', { since, from: sinceText(t, period, c.change) });
    if (c.none) return t('report.mass.since_none', { since });
    if (!since) return t('report.mass.has');
    return t(old && type.periods ? 'report.mass.since_old' : 'report.mass.since', { since });
  }
  if (c.why) return c.why;
  return [c.regime, type.singleTax ? c.singleTaxRate : null].filter(Boolean).join(' · ');
}

/**
 * Что создаст «Назначить» у отмеченных (прототип v189: строка «Будет создано отчётов: N у M контрагентов,
 * из них с прошедшим сроком: K» и вопрос «Изменить период назначения?»): назначить, изменить период,
 * отчётов всего, с прошедшим сроком и за прошлые периоды — у всех отмеченных, и новых, и тех, кому
 * меняется период (прототип `nOld`; ТЗ, блок 1, п. 3).
 */
export interface MassPicked {
  add: number;
  change: number;
  reports: number;
  late: number;
  past: number;
}

export function massPicked(rows: readonly MassRow[], sel: ReadonlySet<string>): MassPicked {
  const out: MassPicked = { add: 0, change: 0, reports: 0, late: 0, past: 0 };
  for (const c of rows) {
    if (!sel.has(c.id) || !massSelectable(c)) continue;
    if (c.change) out.change++;
    else out.add++;
    out.reports += c.reports?.n ?? 0;
    out.late += c.reports?.late ?? 0;
    out.past += c.reports?.past ?? 0;
  }
  return out;
}

/** Строка под списком: «Будет создано отчётов: …»; null — никого не отметили или вид без периодов. */
export function massSummary(t: Translate, type: MassType, p: MassPicked): string | null {
  const m = p.add + p.change;
  if (!m || !type.periods) return null;
  return t(`report.mass.will.${pluralForm(m)}`, { n: p.reports, m, late: p.late });
}

/** Подвал: «Назначить: N» или «Назначить: N · изменить период: M». */
export const massCount = (t: Translate, p: MassPicked): string =>
  p.change
    ? t('report.mass.count_change', { n: p.add, m: p.change })
    : t('report.mass.count', { n: p.add });

/** Вопрос перед «Назначить», когда у кого-то изменится период (прототип v189 `confirmDlg`). */
export const massAskText = (t: Translate, p: MassPicked): string =>
  t(`report.mass.ask.text.${pluralForm(p.change)}`, {
    n: p.change,
    count: t(`report.count.${pluralForm(p.past)}`, { n: p.past }),
  });

/**
 * Уведомление после «Назначить» (прототип v189: «НДС: назначен 3 контрагентам, период изменён у 1;
 * отчётов за прошлые периоды — 4»), с пропущенными — «… Пропущено: N — …».
 */
export function massDoneText(t: Translate, short: string, r: AssignmentBulkResult): string {
  let text = t(`report.mass.done.${pluralForm(r.done)}`, { type: short, n: r.done });
  if (r.changed) text = t('report.mass.done_changed', { text, n: r.changed });
  if (r.past) text = t('report.mass.done_past', { text, n: r.past });
  return r.skipped ? t('report.mass.skipped', { text, n: r.skipped }) : text;
}
