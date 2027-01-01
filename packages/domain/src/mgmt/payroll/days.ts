import { addDays, type IsoDate } from '../../common/dates';
import { daysInMonth, type YearMonth } from '../../common/months';
import { isWorkingDay, type ProductionCalendar } from '../../platform-dicts/calendar';
import { PAY_DAY_HOURS, payRound } from './rates';
import type { PayAbsenceKind } from '../constants';
import type { PayAbsence, PayPerson, PayTerm } from './types';

/* Дни, табель и отсутствия (прототип mgmt-core.js «Дни месяца», mgmt-time.js). */

export const payFirstDay = (month: YearMonth): IsoDate => `${month}-01`;
export const payLastDay = (month: YearMonth): IsoDate => `${month}-${daysInMonth(month)}`;

export function payDays(month: YearMonth): IsoDate[] {
  const n = daysInMonth(month);
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}

/** Условия, действующие в месяце: последние с «Действует с» не позже его конца (прототип `maTerm`). */
export function payTermAt<T extends Pick<PayTerm, 'from'>>(
  terms: readonly T[],
  month: YearMonth,
): T | null {
  const end = payLastDay(month);
  let found: T | null = null;
  for (const t of terms) if (t.from <= end && (!found || t.from >= found.from)) found = t;
  return found;
}

/** Участвует ли человек в расчёте месяца: принят до его конца и не уволен до его начала (`maInMonth`). */
export function payInMonth(p: Pick<PayPerson, 'terms' | 'dismissal'>, month: YearMonth): boolean {
  const t = payTermAt(p.terms, month);
  return (
    !!t && t.hired <= payLastDay(month) && (!p.dismissal || p.dismissal.date >= payFirstDay(month))
  );
}

/** Работает ли человек в этот день: после приёма и до увольнения. */
export const payEmployedOn = (
  term: Pick<PayTerm, 'hired'>,
  dismissal: PayPerson['dismissal'],
  day: IsoDate,
): boolean => day >= term.hired && (!dismissal || day <= dismissal.date);

/** Дни отсутствия, попавшие в месяц. */
export const payAbsenceDays = (a: Pick<PayAbsence, 'from' | 'to'>, month: YearMonth): IsoDate[] =>
  payDays(month).filter((d) => d >= a.from && d <= a.to);

/** Обычные часы дня по ставке: полная и больше — 8 (прототип `maHours`). */
export const payDayHours = (term: Pick<PayTerm, 'rate'>): number =>
  PAY_DAY_HOURS * Math.min(1, term.rate || 1);

/** Клетка табеля (прототип `maTabCell`). */
export type PayTimesheetCell =
  | { kind: 'none'; hours: 0 }
  | { kind: 'absence'; absence: PayAbsenceKind; hours: 0 }
  | { kind: 'edited'; hours: number }
  | { kind: 'work'; hours: number }
  | { kind: 'off'; hours: 0 };

export function payTimesheetCell(
  person: Pick<PayPerson, 'terms' | 'dismissal' | 'absences' | 'hours'>,
  calendar: ProductionCalendar,
  day: IsoDate,
): PayTimesheetCell {
  const term = payTermAt(person.terms, day.slice(0, 7));
  if (!term || !payEmployedOn(term, person.dismissal, day)) return { kind: 'none', hours: 0 };
  const absence = person.absences.find((a) => a.from <= day && a.to >= day);
  if (absence) return { kind: 'absence', absence: absence.kind, hours: 0 };
  const own = person.hours[day];
  if (own !== undefined) return { kind: 'edited', hours: own };
  return isWorkingDay(calendar, day)
    ? { kind: 'work', hours: payDayHours(term) }
    : { kind: 'off', hours: 0 };
}

export interface PayTimesheetRow {
  cells: PayTimesheetCell[];
  days: number;
  hours: number;
  absences: Record<PayAbsenceKind, number>;
}

/** Табель человека за месяц с итогами (прототип `maTabSum`). */
export function payTimesheetRow(
  person: Pick<PayPerson, 'terms' | 'dismissal' | 'absences' | 'hours'>,
  calendar: ProductionCalendar,
  month: YearMonth,
): PayTimesheetRow {
  const cells = payDays(month).map((d) => payTimesheetCell(person, calendar, d));
  const absences: Record<PayAbsenceKind, number> = { vac: 0, sick: 0, free: 0 };
  for (const c of cells) if (c.kind === 'absence') absences[c.absence]++;
  return {
    cells,
    days: cells.filter((c) => c.hours > 0).length,
    hours: payRound(cells.reduce((a, c) => a + c.hours, 0) * 100) / 100,
    absences,
  };
}

/** Отметка табеля: часы, вид отсутствия или null — «по графику». */
export type PayMark = number | PayAbsenceKind | null;

/** Записанное отсутствие с номером: при правке табеля его укорачивают, делят или удаляют. */
export interface PayAbsenceRecord extends PayAbsence {
  id: string;
}

export interface PayAbsencePlan {
  remove: string[];
  update: PayAbsenceRecord[];
  create: PayAbsence[];
}

/**
 * Снять отметки с дней `from`–`to` и поставить `kind` (прототип `maAbsPut`): прежнее отсутствие
 * укорачивается или делится, соседнее такого же вида продлевается. Больничный не переходит через месяц,
 * у отделённого конца больничного сумма — 0.
 */
export function payAbsencePlan(
  have: readonly PayAbsenceRecord[],
  from: IsoDate,
  to: IsoDate,
  kind: PayAbsenceKind | null,
): PayAbsencePlan {
  const list = new Map(have.map((a) => [a.id, { ...a }]));
  const touched = new Set<string>();
  const remove = new Set<string>();
  const create: PayAbsence[] = [];
  const live = () => [...list.values()].filter((a) => !remove.has(a.id));
  for (const a of live().filter((x) => x.from <= to && x.to >= from)) {
    if (a.kind === kind && a.from <= from && a.to >= to) continue;
    if (a.from >= from && a.to <= to) {
      remove.add(a.id);
      continue;
    }
    if (a.from < from && a.to > to) {
      create.push({
        kind: a.kind,
        from: addDays(to, 1),
        to: a.to,
        sum: a.kind === 'sick' ? 0 : a.sum,
      });
      a.to = addDays(from, -1);
    } else if (a.from < from) a.to = addDays(from, -1);
    else a.from = addDays(to, 1);
    touched.add(a.id);
  }
  if (kind && !live().some((a) => a.kind === kind && a.from <= from && a.to >= to)) {
    const near = (side: -1 | 1) =>
      live().find(
        (a) =>
          a.kind === kind &&
          (side < 0 ? a.to === addDays(from, -1) : a.from === addDays(to, 1)) &&
          (kind !== 'sick' || a.from.slice(0, 7) === from.slice(0, 7)),
      );
    const left = near(-1);
    const right = near(1);
    if (left) {
      left.to = right ? right.to : to;
      if (right) {
        if (right.sum) left.sum = (left.sum ?? 0) + right.sum;
        remove.add(right.id);
      }
      touched.add(left.id);
    } else if (right) {
      right.from = from;
      touched.add(right.id);
    } else create.push({ kind, from, to, sum: null });
  }
  return {
    remove: [...remove],
    update: [...touched].filter((id) => !remove.has(id)).map((id) => list.get(id)!),
    create,
  };
}

/** Подряд идущие дни с одинаковой отметкой отсутствия (прототип `put` табеля): так пишутся отсутствия. */
export function payMarkRanges(
  marks: readonly { day: IsoDate; mark: PayMark }[],
): { from: IsoDate; to: IsoDate; kind: PayAbsenceKind | null }[] {
  const out: { from: IsoDate; to: IsoDate; kind: PayAbsenceKind | null }[] = [];
  for (const { day, mark } of [...marks].sort((a, b) => (a.day < b.day ? -1 : 1))) {
    const kind = typeof mark === 'string' ? mark : null;
    const last = out[out.length - 1];
    if (last && last.kind === kind && addDays(last.to, 1) === day) last.to = day;
    else out.push({ from: day, to: day, kind });
  }
  return out;
}

/**
 * Что хранить в поправке дня: часы, которые не отличаются от графика, не хранятся (прототип `maTabSet`).
 * null — строки не должно быть.
 */
export const payHoursToStore = (
  mark: PayMark,
  term: Pick<PayTerm, 'rate'>,
  working: boolean,
): number | null =>
  typeof mark !== 'number' || (working ? mark === payDayHours(term) : mark === 0)
    ? null
    : Math.round(mark * 100) / 100;

const MARK_WORDS: Readonly<Record<string, PayAbsenceKind>> = {
  о: 'vac',
  o: 'vac',
  отпуск: 'vac',
  б: 'sick',
  больничный: 'sick',
  бс: 'free',
};

/**
 * Текст клетки табеля → отметка (прототип `put`): часы, О, Б, БС; пусто и «В» — по графику; «½» — полдня,
 * выходные не трогает (`undefined` — клетку не менять). `bad` — непонятный текст.
 */
export function payMarkOfText(
  text: string,
  term: Pick<PayTerm, 'rate'>,
  working: boolean,
): PayMark | undefined | 'bad' {
  const s = text.trim().toLowerCase();
  const word = MARK_WORDS[s];
  if (word) return word;
  if (!s || s === 'в') return null;
  if (s === '½') return working ? payDayHours(term) / 2 : undefined;
  if (!/^\d{1,2}([.,]\d{1,2})?$/.test(s)) return 'bad';
  const n = Number(s.replace(',', '.'));
  if (n > 24) return 'bad';
  return !working && !n ? null : n;
}

/** Кнопки над табелем: текст ячейки, подпись, вид отсутствия. */
export const PAY_TIME_MARKS = [
  ['', 'plan', null],
  ['½', 'half', null],
  ['0', 'zero', null],
  ['О', 'vac', 'vac'],
  ['Б', 'sick', 'sick'],
  ['БС', 'free', 'free'],
] as const;
