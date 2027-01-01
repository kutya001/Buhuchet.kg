import {
  AI_ACTION_RULES,
  AI_ACTIONS,
  AI_PERMISSION,
  AI_SECTION_RULES,
  AI_SECTIONS,
  aiActForRole,
  searchText,
  type AiAction,
  type AiRoleAccess,
  type AiSection,
  type PermissionId,
} from '@buhuchet/domain';
import type { Translate } from '../l10n/translate';

/*
 * «Доступы ИИ» в правах роли (версия 222, П1; прототип v222 `aiPgHtml`): две группы — что ИИ может читать и
 * менять. Предупреждения считаются по галочкам прав в той же форме и меняются вместе с ними.
 */

export type AiGroupId = 'read' | 'acts';

/** Доступы ИИ роли для карточки, формы и окна «Доступы ИИ». */
export interface RoleAi {
  access: AiRoleAccess;
  /** Роль владельца: у неё все обычные права и действия только для владельца. */
  ownerRole: boolean;
  /** Подключение ИИ у организации включено. */
  enabled: boolean;
  /** Нет — только просмотр. */
  onChange?: ((next: AiRoleAccess) => void) | undefined;
}

export interface AiRow {
  id: string;
  name: string;
  hint: string;
  /** Подзаголовок действий: контрагенты, отчёты, остальное — у первого в своей части. */
  head: string | null;
  act: AiAction | null;
  on: boolean;
  /** Включить нельзя: действие только для владельца организации. */
  locked: boolean;
  why: string;
}

export interface AiGroup {
  id: AiGroupId;
  title: string;
  shown: AiRow[];
  count: number;
  total: number;
  /** Все, что можно включить, уже включено: кнопка «Снять все». */
  full: boolean;
  open: boolean;
}

const groupOf = (act: AiAction) => {
  const { section } = AI_ACTION_RULES[act];
  // Стоимость обслуживания — о контрагенте, хотя раздел чтения у неё «Плата за обслуживание».
  return section === 'cps' || act === 'cp_fee'
    ? 'cps'
    : section === 'rep'
      ? 'rep'
      : section.startsWith('ma_')
        ? 'ma'
        : 'other';
};

/** Почему доступы пока не действуют: ИИ выключен у организации или у роли нет права «Подключать свой ИИ». */
export const aiOffNote = (
  ai: RoleAi,
  selected: ReadonlySet<PermissionId>,
): 'off' | 'no_own' | null =>
  !ai.enabled ? 'off' : ai.ownerRole || selected.has(AI_PERMISSION) ? null : 'no_own';

export function aiGroupsView(o: {
  ai: RoleAi;
  selected: ReadonlySet<PermissionId>;
  permissionName: (id: PermissionId) => string;
  query: string;
  toggled: ReadonlySet<string>;
  phone: boolean;
  t: Translate;
}): AiGroup[] {
  const { ai, t } = o;
  const { read, acts } = ai.access;
  const q = searchText(o.query);
  const has = (p: PermissionId) => ai.ownerRole || o.selected.has(p);
  const noRight = (ids: readonly PermissionId[]) =>
    t('ai.role.no_right', {
      права: ids.map((p) => `«${o.permissionName(p)}»`).join(` ${t('ai.stop.or')} `),
    });
  const sectionRow = (id: AiSection): AiRow => {
    const need = AI_SECTION_RULES[id].read;
    const on = read.has(id);
    return {
      id,
      name: t(`ai.sec.${id}`),
      hint: t(`ai.sec.${id}.x`),
      head: null,
      act: null,
      on,
      locked: false,
      why: on && need && !has(need) ? noRight([need]) : '',
    };
  };
  const actWhy = (id: AiAction): string => {
    const { permissions, section } = AI_ACTION_RULES[id];
    if (permissions.length && !permissions.some(has)) return noRight(permissions);
    return read.has(section) ? '' : t('ai.role.closed_read', { раздел: t(`ai.sec.${section}`) });
  };
  const actRow = (id: AiAction): AiRow => {
    const locked = !aiActForRole(id, ai.ownerRole);
    const on = acts.has(id) && !locked;
    return {
      id,
      name: t(`ai.act.${id}`),
      hint: '',
      head: null,
      act: id,
      on,
      locked,
      why: locked ? t('ai.role.owner_only') : on ? actWhy(id) : '',
    };
  };
  const group = (id: AiGroupId, title: string, rows: AiRow[]): AiGroup => {
    const shown = q
      ? rows.filter((r) => searchText(`${r.name} ${r.hint} ${title}`).includes(q))
      : rows;
    if (id === 'acts') {
      let last = '';
      for (const r of shown) {
        const g = groupOf(r.act!);
        if (g !== last) r.head = t(`ai.acts.g.${g}`);
        last = g;
      }
    }
    const free = rows.filter((r) => !r.locked);
    const count = rows.filter((r) => r.on).length;
    return {
      id,
      title,
      shown,
      count,
      total: rows.length,
      full: free.every((r) => r.on),
      open: q ? true : o.phone === o.toggled.has(`ai_${id}`),
    };
  };
  return [
    group('read', t('ai.acc.title'), AI_SECTIONS.map(sectionRow)),
    group('acts', t('ai.acts.title'), AI_ACTIONS.map(actRow)),
  ].filter((g) => g.shown.length);
}

/** Галочка одного раздела или действия. */
export function setAiRow(access: AiRoleAccess, group: AiGroupId, id: string, on: boolean) {
  const flip = <T extends string>(set: ReadonlySet<T>): ReadonlySet<T> => {
    const next = new Set(set);
    if (on) next.add(id as T);
    else next.delete(id as T);
    return next;
  };
  return group === 'read'
    ? { ...access, read: flip(access.read) }
    : { ...access, acts: flip(access.acts) };
}

/** «Выбрать все» и «Снять все» группы: действия только для владельца другой роли не достаются. */
export const setAiGroup = (ai: RoleAi, group: AiGroupId, on: boolean): AiRoleAccess =>
  group === 'read'
    ? { ...ai.access, read: new Set(on ? AI_SECTIONS : []) }
    : {
        ...ai.access,
        acts: new Set(on ? AI_ACTIONS.filter((a) => aiActForRole(a, ai.ownerRole)) : []),
      };
