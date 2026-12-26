import {
  formatSomWithUnit,
  HANDOVER_ROWS,
  handoverRowCount,
  type HandoverHeld,
  type HandoverRow,
} from '@buhuchet/domain';
import type { Employee, HandoverPreview, HandoverRequest } from '@buhuchet/shared';
import type { Translate } from '../l10n/translate';

/*
 * Состояние окна «Передать дела» (версия 223, П3; прототип modules/handover.js, `handDlg`): «Кому всё»
 * заполняет все строки, контрагентов можно раздать разным.
 */
export interface HandoverChoice {
  all: string;
  /** Контрагент → кому; '' — не выбрано. */
  contractors: Readonly<Record<string, string>>;
  reports: string;
  tasks: string;
  projects: string;
}

export const emptyChoice = (p: HandoverPreview): HandoverChoice => ({
  ...toAll(p, ''),
});

export function toAll(p: HandoverPreview, to: string): HandoverChoice {
  return {
    all: to,
    contractors: Object.fromEntries(p.contractors.map((c) => [c.id, to])),
    reports: to,
    tasks: to,
    projects: to,
  };
}

export const setRow = (c: HandoverChoice, row: HandoverRow, to: string): HandoverChoice =>
  row === 'contractors'
    ? {
        ...c,
        contractors: Object.fromEntries(Object.keys(c.contractors).map((id) => [id, to])),
      }
    : { ...c, [row]: to };

/** Кому сколько контрагентов; порядок — как встретились. */
export function contractorSplit(c: HandoverChoice): [to: string, n: number][] {
  const m = new Map<string, number>();
  for (const to of Object.values(c.contractors)) m.set(to, (m.get(to) ?? 0) + 1);
  return [...m];
}

/** «Кому» строки; null — контрагенты розданы разным. */
export function rowValue(c: HandoverChoice, row: HandoverRow): string | null {
  if (row !== 'contractors') return c[row];
  const split = contractorSplit(c);
  return split.length > 1 ? null : (split[0]?.[0] ?? '');
}

export const visibleRows = (p: HandoverHeld): { row: HandoverRow; count: number }[] =>
  HANDOVER_ROWS.map((row) => ({ row, count: handoverRowCount(p, row) })).filter((r) => r.count > 0);

/** Строки, где не выбрано, кому. */
export const missingRows = (p: HandoverHeld, c: HandoverChoice): HandoverRow[] =>
  visibleRows(p)
    .map((r) => r.row)
    .filter((row) =>
      row === 'contractors' ? Object.values(c.contractors).some((to) => !to) : !c[row],
    );

export const handoverRequest = (
  employee: Pick<Employee, 'version'>,
  block: boolean,
  c: HandoverChoice,
): HandoverRequest => ({
  version: employee.version,
  block,
  contractors: Object.entries(c.contractors).map(([id, to]) => ({ id, to })),
  reports: c.reports || null,
  tasks: c.tasks || null,
  projects: c.projects || null,
});

/** Пояснение под названием строки (прототип `sub`). */
export function rowNote(p: HandoverPreview, row: HandoverRow, t: Translate): string {
  const join = (parts: (string | false)[]) => parts.filter(Boolean).join(', ');
  if (row === 'contractors') {
    const archived = p.contractors.filter((c) => c.archived).length;
    return join([
      archived > 0 && t('staff.hand.note.archived', { n: archived }),
      t('staff.hand.note.with_reports', { n: p.with.reports }),
      t('staff.hand.note.with_tasks', { n: p.with.tasks }),
      !!p.with.money && t('staff.hand.note.money', { sum: formatSomWithUnit(p.with.money) }),
    ]);
  }
  if (row === 'reports')
    return join([
      t('staff.hand.note.reports', { n: p.reports }),
      p.assignments > 0 && t('staff.hand.note.assignments', { n: p.assignments }),
    ]);
  if (row === 'tasks')
    return join([
      t('staff.hand.note.tasks', { n: p.tasks }),
      p.series > 0 && t('staff.hand.note.series', { n: p.series }),
    ]);
  return t('staff.hand.note.projects');
}
