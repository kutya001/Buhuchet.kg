/*
 * «Передать дела» (доработки 26.12.2026, версия 223, П3; прототип modules/handover.js, `heldOf`, `handDo`):
 * что числится за сотрудником, кому какая строка, и итог передачи словами.
 */

/** Что числится за сотрудником. Нулевых строк окно не показывает и получателя для них не требует. */
export interface HandoverHeld {
  contractors: readonly { id: string }[];
  /** Незавершённые отчёты чужих контрагентов, где он ответственный. */
  reports: number;
  /** Его назначения у чужих контрагентов на текущий и будущие периоды. */
  assignments: number;
  /** Открытые задачи без контрагента и по чужим контрагентам. */
  tasks: number;
  series: number;
  projects: number;
}

/** Кому что: контрагенты — поштучно, остальные строки — целиком одному. */
export interface HandoverPlan {
  contractors: ReadonlyMap<string, string>;
  reports: string | null;
  tasks: string | null;
  projects: string | null;
}

export interface HandoverTotals {
  contractors: number;
  reports: number;
  tasks: number;
  projects: number;
}

export const HANDOVER_ROWS = ['contractors', 'reports', 'tasks', 'projects'] as const;
export type HandoverRow = (typeof HANDOVER_ROWS)[number];

/** Число в строке окна: у отчётов — отчёты, а если их нет — назначения на будущее (прототип `R`). */
export function handoverRowCount(held: HandoverHeld, row: HandoverRow): number {
  if (row === 'contractors') return held.contractors.length;
  if (row === 'reports') return held.reports || held.assignments;
  if (row === 'tasks') return held.tasks + held.series;
  return held.projects;
}

export const handoverRows = (held: HandoverHeld): HandoverRow[] =>
  HANDOVER_ROWS.filter((row) => handoverRowCount(held, row) > 0);

/**
 * Что не так с планом: `changed` — список контрагентов уже не тот, что видел пользователь; `missing` — у
 * непустой строки нет получателя; `self` — получатель тот же человек. null — можно передавать.
 */
export function handoverProblem(
  from: string,
  held: HandoverHeld,
  plan: HandoverPlan,
): { code: 'changed' } | { code: 'missing' | 'self'; row: HandoverRow } | null {
  const ids = new Set(held.contractors.map((c) => c.id));
  if (plan.contractors.size !== ids.size || [...plan.contractors.keys()].some((id) => !ids.has(id)))
    return { code: 'changed' };
  for (const row of handoverRows(held)) {
    if (row !== 'contractors' && !plan[row]) return { code: 'missing', row };
    const to = row === 'contractors' ? [...plan.contractors.values()] : [plan[row]];
    if (to.includes(from)) return { code: 'self', row };
  }
  return null;
}

/** Кто получает хоть что-то: без строк, которых у сотрудника нет. */
export function handoverRecipients(held: HandoverHeld, plan: HandoverPlan): string[] {
  const to = handoverRows(held).flatMap((row) =>
    row === 'contractors' ? [...plan.contractors.values()] : plan[row] ? [plan[row]] : [],
  );
  return [...new Set(to)];
}

const TOTAL_WORDS: Readonly<Record<HandoverRow, string>> = {
  contractors: 'контрагентов',
  reports: 'отчётов',
  tasks: 'задач',
  projects: 'проектов',
};

/** «контрагентов 3, отчётов 2» — в сообщении получателю и в истории (прототип `tx`). */
export const handoverTotalsText = (t: HandoverTotals): string =>
  HANDOVER_ROWS.filter((row) => t[row] > 0)
    .map((row) => `${TOTAL_WORDS[row]} ${t[row]}`)
    .join(', ');
