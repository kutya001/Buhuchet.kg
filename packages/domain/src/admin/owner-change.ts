import { formatSomWithUnit, type Tyiyn } from '../common/money';

/*
 * Смена владельца организации администратором платформы (доработки 25.12.2026, В1–В11; прототип
 * admin/owner-change.js). Владелец в организации всегда один; меняет его только администратор платформы.
 */

/** «Основание» — не длиннее стольких знаков (прототип `OC_WHY_MAX`). */
export const OWNER_CHANGE_REASON_MAX = 300;

/** Что будет с прежним владельцем: остаётся сотрудником или отключается. */
export const OWNER_PREVIOUS_MODES = ['keep', 'off'] as const;
export type OwnerPreviousMode = (typeof OWNER_PREVIOUS_MODES)[number];

/** Что перешло новому владельцу при «Отключить». */
export interface OwnerChangeHeld {
  contractors: number;
  reports: number;
  tasks: number;
  series: number;
  projects: number;
  money: Tyiyn;
}

export interface OwnerChangeFacts {
  from: { fullName: string; login: string };
  to: { fullName: string; login: string };
  reason: string;
  mode: OwnerPreviousMode;
  roleName: string;
  /** null — прежний владелец остался сотрудником, дела у него. */
  held: OwnerChangeHeld | null;
  sessions: number;
  ai: number;
  proposals: number;
  tokens: number;
  links: number;
}

/** Строка истории организации и обоих сотрудников (прототип `ownerChange`, `w`). */
export function ownerChangeHistoryText(f: OwnerChangeFacts): string {
  const who = (p: { fullName: string; login: string }) => `${p.fullName} (${p.login})`;
  const h = f.held;
  return (
    `Владелец организации сменён: ${who(f.from)} → ${who(f.to)}. Основание: ${f.reason}. ` +
    `Прежний владелец: ${f.mode === 'off' ? 'отключён' : 'оставлен сотрудником'}, роль «${f.roleName}»` +
    (h
      ? `; новому владельцу переданы контрагенты — ${h.contractors}, незавершённые отчёты — ${h.reports}, ` +
        `открытые задачи — ${h.tasks}, серии задач — ${h.series}, проекты — ${h.projects}, остаток на налоги — ${formatSomWithUnit(h.money)}`
      : '') +
    `. Закрыто сеансов — ${f.sessions}, подключений ИИ — ${f.ai}, отменено предложений ИИ — ${f.proposals}, ` +
    `отозвано токенов — ${f.tokens}, ссылок — ${f.links}`
  );
}
