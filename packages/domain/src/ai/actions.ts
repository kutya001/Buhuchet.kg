import { hasPermission } from '../roles/access';
import type { PermissionId } from '../roles/permissions';
import { aiSectionStop, type AiSection, type AiSectionState, type AiSectionStop } from './ai';

/*
 * «Что ИИ может менять» (доработки 25.12.2026, П13, П14, П16): каждое изменение — отдельное действие. Сначала
 * все закрыты, у роли «Владелец» тоже; открывает их ролям владелец. Нужны оба условия: действие открыто роли
 * и у сотрудника есть обычное право. Чего нет в списке (деньги клиентов, удаление, архив, права), включить
 * нельзя; учёт самой фирмы (П14, 01.01.2027) открыт, но каждая запись ждёт кнопку.
 * Стоимость обслуживания (версия 222, П3) меняет только владелец организации: другой роли действие не открыть.
 */

export const AI_ACTIONS = [
  'cp_new',
  'cp_edit',
  'cp_tax',
  'cp_resp',
  'cp_types',
  'cp_pause',
  'cp_fee',
  'rep_sum',
  'rep_work',
  'rep_done',
  'rep_none',
  'rep_due',
  'rep_resp',
  'rep_make',
  'kpi',
  'tasks',
  'comments',
  'message',
  // Учёт самой фирмы (доработки 01.01.2027, П14).
  'ma_exp',
  'ma_pay',
  'ma_move',
  'ma_calc',
  'ma_prem',
  'ma_ok',
  'ma_out',
] as const;
export type AiAction = (typeof AI_ACTIONS)[number];

/** `mode` — по общему режиму, `accept` — всегда ждёт «Принять», `steps` — своими шагами (П11). */
export type AiActionConfirm = 'mode' | 'accept' | 'steps';

interface AiActionRule {
  /** Раздел таблицы «Читать»: закрыт — действие тоже не работает. */
  section: AiSection;
  /** Обычное право сотрудника: хватает любого из названных; пусто — хватает доступа к самой записи. */
  permissions: readonly PermissionId[];
  confirm: AiActionConfirm;
  /** «Отменить изменение»: вернуть «Было»; `rollback` — нужны право «Откат статусов» и причина. */
  undo: 'value' | 'rollback' | null;
  /** Только владелец организации: ни открыть другой роли, ни выполнить за другого нельзя. */
  owner?: true;
}

export const AI_ACTION_RULES: Readonly<Record<AiAction, AiActionRule>> = {
  cp_new: { section: 'cps', permissions: ['createCp'], confirm: 'accept', undo: null },
  cp_edit: { section: 'cps', permissions: ['createCp'], confirm: 'mode', undo: 'value' },
  cp_tax: { section: 'cps', permissions: ['createCp'], confirm: 'accept', undo: 'value' },
  cp_resp: { section: 'cps', permissions: ['createCp', 'assign'], confirm: 'mode', undo: 'value' },
  cp_types: { section: 'cps', permissions: ['assign'], confirm: 'accept', undo: 'value' },
  cp_pause: { section: 'cps', permissions: ['cpPause'], confirm: 'accept', undo: 'rollback' },
  cp_fee: {
    section: 'fee',
    permissions: ['tariff'],
    confirm: 'accept',
    undo: 'value',
    owner: true,
  },
  rep_sum: { section: 'rep', permissions: ['changeSum'], confirm: 'mode', undo: 'value' },
  rep_work: { section: 'rep', permissions: ['changeStatus'], confirm: 'mode', undo: 'rollback' },
  rep_done: { section: 'rep', permissions: ['changeStatus'], confirm: 'accept', undo: 'rollback' },
  rep_none: { section: 'rep', permissions: ['changeStatus'], confirm: 'accept', undo: 'rollback' },
  rep_due: { section: 'rep', permissions: ['repDue'], confirm: 'accept', undo: 'value' },
  rep_resp: { section: 'rep', permissions: ['assign'], confirm: 'mode', undo: 'value' },
  rep_make: { section: 'rep', permissions: ['changeStatus'], confirm: 'accept', undo: null },
  kpi: { section: 'kpi', permissions: ['kpiEdit'], confirm: 'mode', undo: 'value' },
  tasks: { section: 'tasks', permissions: ['tasksCreate'], confirm: 'mode', undo: null },
  comments: { section: 'tasks', permissions: [], confirm: 'mode', undo: null },
  message: { section: 'msg', permissions: ['cpPage'], confirm: 'steps', undo: null },
  ma_exp: { section: 'ma_m', permissions: ['maEdit'], confirm: 'accept', undo: 'value' },
  ma_pay: { section: 'ma_m', permissions: ['maEdit'], confirm: 'accept', undo: null },
  ma_move: { section: 'ma_m', permissions: ['maEdit'], confirm: 'accept', undo: 'value' },
  // Расчёт — только черновик ведомости: денег не трогает, сотрудники его не видят.
  ma_calc: { section: 'ma_p', permissions: ['payRun'], confirm: 'mode', undo: null },
  ma_prem: { section: 'ma_p', permissions: ['payRun'], confirm: 'accept', undo: 'value' },
  ma_ok: { section: 'ma_p', permissions: ['payRun'], confirm: 'accept', undo: null },
  ma_out: { section: 'ma_p', permissions: ['payRun'], confirm: 'accept', undo: null },
};

/** Какие роли что получили: действие → номера ролей; нет записи — «Никому». */
export type AiActs = Partial<Record<AiAction, string[]>>;

export const aiActOpen = (acts: AiActs, roleId: string, action: AiAction): boolean =>
  acts[action]?.includes(roleId) ?? false;

/** Хватает ли обычных прав: их же видно у роли в окне «Кому открыть действие». */
export const aiActAllowed = (action: AiAction, has: (p: PermissionId) => boolean): boolean => {
  const { permissions } = AI_ACTION_RULES[action];
  return !permissions.length || permissions.some(has);
};

/** Почему ИИ сейчас не может это действие; `act_closed` — владелец не включил его роли. */
export type AiActionStop =
  | AiSectionStop
  | { why: 'act_owner' }
  | { why: 'act_closed' }
  | { why: 'act_right'; permissions: readonly PermissionId[] };

/** Только владелец, раздел, доступ роли, обычное право — в этом порядке, как в прототипе (`aiActWhy`). */
export function aiActionStop(
  state: AiSectionState & { acts: AiActs },
  action: AiAction,
): AiActionStop | null {
  const rule = AI_ACTION_RULES[action];
  if (rule.owner && !state.subject.isOwner) return { why: 'act_owner' };
  const closed = aiSectionStop(state, rule.section);
  if (closed) return closed;
  if (!aiActOpen(state.acts, state.roleId, action)) return { why: 'act_closed' };
  return aiActAllowed(action, (p) => hasPermission(state.subject, p))
    ? null
    : { why: 'act_right', permissions: rule.permissions };
}

/** Чем отличаются доступы: действие, роли было и стало — строка истории организации. */
export interface AiActsChange {
  act: AiAction;
  from: string[];
  to: string[];
}

export function aiActsChanges(from: AiActs, to: AiActs): AiActsChange[] {
  return AI_ACTIONS.flatMap((act) => {
    const was = from[act] ?? [];
    const now = to[act] ?? [];
    const same = was.length === now.length && was.every((r) => now.includes(r));
    return same ? [] : [{ act, from: [...was], to: [...now] }];
  });
}

/** Предел изменений на сотрудника в сутки по Бишкеку (П16): владелец меняет число. */
export const AI_DAY_LIMIT = 200;
export const AI_DAY_LIMIT_MAX = 1000;
