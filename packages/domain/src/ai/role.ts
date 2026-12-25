import { AI_ACTION_RULES, AI_ACTIONS, aiActOpen, type AiAction, type AiActs } from './actions';
import { AI_SECTIONS, aiReadOpen, withAiAccess, type AiAccess, type AiSection } from './ai';

/*
 * Доступы ИИ в правах роли (версия 222, П1; прототип v222 `aiRoleSt`, `aiRoleSave`): одна роль — что ИИ может
 * читать и менять. Хранятся там же, где и раньше, — в учётной политике (`aiAccess`, `aiActs`), поэтому прежние
 * настройки остаются в силе. Меняет их только владелец организации.
 */

export interface AiRoleAccess {
  read: ReadonlySet<AiSection>;
  acts: ReadonlySet<AiAction>;
}

export interface AiRoleStore {
  aiAccess: AiAccess;
  aiActs: AiActs;
}

/** Действие только для владельца организации другой роли не открыть (`cp_fee`). */
export const aiActForRole = (action: AiAction, ownerRole: boolean): boolean =>
  ownerRole || !AI_ACTION_RULES[action].owner;

/** Что сейчас открыто роли. */
export const aiRoleAccess = (store: AiRoleStore, roleId: string): AiRoleAccess => ({
  read: new Set(AI_SECTIONS.filter((s) => aiReadOpen(store.aiAccess, roleId, s))),
  acts: new Set(AI_ACTIONS.filter((a) => aiActOpen(store.aiActs, roleId, a))),
});

export const sameAiRole = (a: AiRoleAccess, b: AiRoleAccess): boolean =>
  AI_SECTIONS.every((s) => a.read.has(s) === b.read.has(s)) &&
  AI_ACTIONS.every((x) => a.acts.has(x) === b.acts.has(x));

/**
 * Перенести на свежую учётную политику только то, что поменяли в окне (`was` → `now`): другие роли и правки,
 * сделанные за это время, остаются. Возвращает только изменившиеся поля.
 */
export function withAiRole(
  store: AiRoleStore,
  roleId: string,
  was: AiRoleAccess,
  now: AiRoleAccess,
): Partial<AiRoleStore> {
  const out: Partial<AiRoleStore> = {};
  for (const s of AI_SECTIONS) {
    const on = now.read.has(s);
    const access = out.aiAccess ?? store.aiAccess;
    if (on !== was.read.has(s) && on !== aiReadOpen(access, roleId, s)) {
      out.aiAccess = withAiAccess(access, roleId, s, on);
    }
  }
  for (const a of AI_ACTIONS) {
    const on = now.acts.has(a);
    const acts = out.aiActs ?? store.aiActs;
    if (on === was.acts.has(a) || on === aiActOpen(acts, roleId, a)) continue;
    const { [a]: list = [], ...rest } = acts;
    const roles = on ? [...list, roleId] : list.filter((id) => id !== roleId);
    out.aiActs = roles.length ? { ...rest, [a]: roles } : rest;
  }
  return out;
}
