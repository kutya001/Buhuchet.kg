import { hasPermission, scopeOf, type AccessSubject } from '../roles/access';
import {
  PERMISSION_GROUPS,
  PERMISSION_IDS,
  PERMISSIONS,
  SCOPE_GROUPS,
  type Feature,
  type PermissionId,
  type ScopeGroupId,
} from '../roles/permissions';
import type { DM_MODULES, DM_TEMPLATE_STATES } from './datamart';
import { DM_ALSO_SCOPED, dmOwnScope } from './scope';

/*
 * Кому из сотрудников организации виден шаблон «Витрины данных» (доработки 20.11.2026: Витрина данных,
 * блок 2, пункт 6) — прототип v155 `modules/vitrina.js` `dmSee`. Доступ организации к шаблону
 * («Все организации» или «Выбранные») проверяет база (RLS `dm_templates_org_read`), здесь — права
 * сотрудника. Тем же правилом выбираются шаблоны окна «Новый API-токен».
 */

export type DmModule = (typeof DM_MODULES)[number];
export type DmTemplateState = (typeof DM_TEMPLATE_STATES)[number];

/** Что нужно знать о шаблоне для правила видимости. */
export interface DmTemplateSight {
  audience: 'org' | 'admin';
  state: DmTemplateState;
  module: DmModule | null;
  /** Ещё одно обязательное право из 40 (`need_permission`). */
  needPermission: string | null;
  /** Столбцы шаблона: есть ли «Контрагент» для области «Свои» (`contractor` или вид `cp`). */
  columns: unknown;
  /** Код шаблона: область второго модуля у готовых (`DM_ALSO_SCOPED`, п. К-28). */
  code?: string;
}

/** Есть ли у шаблона столбец «Контрагент» (прототип `cpCol`). */
export function dmHasContractorColumn(columns: unknown): boolean {
  return (
    Array.isArray(columns) &&
    columns.some(
      (c) =>
        typeof c === 'object' &&
        c !== null &&
        ((c as { contractor?: unknown }).contractor === true ||
          (c as { type?: unknown }).type === 'cp'),
    )
  );
}

const GROUP_OF = new Map<string, (typeof PERMISSION_GROUPS)[number]>(
  PERMISSION_GROUPS.map((g) => [g.id, g]),
);
/** Модуль права (`PERMISSIONS`): у права из модуля, который выключается, — функция этого модуля. */
const FEATURE_OF_PERMISSION = new Map<string, Feature>(
  PERMISSIONS.flatMap(([id, group]) => {
    const feature = GROUP_OF.get(group)?.feature;
    return feature ? [[id, feature] as const] : [];
  }),
);
const isScopeGroup = (id: string): id is ScopeGroupId =>
  (SCOPE_GROUPS as readonly string[]).includes(id);
/** Дополнительное право шаблона: неизвестный код не открывает шаблон никому, кроме владельца. */
const isPermission = (id: string, subject: AccessSubject): boolean =>
  (PERMISSION_IDS as readonly string[]).includes(id)
    ? hasPermission(subject, id as PermissionId)
    : subject.isOwner;

/**
 * Виден ли шаблон сотруднику (прототип `dmSee`): «Для организаций», не черновик и не выключен; функция
 * модуля шаблона включена (у «Видеть плату за обслуживание» — ещё функция «Плата за обслуживание»);
 * есть просмотр модуля и дополнительное право шаблона (его модуль, если выключается, — включён: п. К-28);
 * шаблон без столбца «Контрагент» (итоги по всей организации) — только при «Все контрагенты» в группе
 * прав модуля (владельцу — всегда), у модуля без области («Сотрудники») — в группе «Контрагенты», как
 * его отбор «Свои» (`dmOwnScope`), и в группах второго модуля готового шаблона (`DM_ALSO_SCOPED`).
 */
export function dmTemplateSeen(
  t: DmTemplateSight,
  subject: AccessSubject,
  features: Readonly<Partial<Record<Feature, boolean>>>,
): boolean {
  if (t.audience !== 'org' || t.state === 'draft' || t.state === 'off' || !t.module) return false;
  const group = GROUP_OF.get(t.module);
  if (group?.feature && features[group.feature] !== true) return false;
  if (t.needPermission === 'fee' && features.fee !== true) return false;
  // Дополнительное право из модуля, выключенного в учётной политике (готовый «Задачи» — «Видеть задачи
  // всех» модуля «Задачи», п. К-27): шаблона нет, как нет и самого модуля (прототип `dmSee` смотрит
  // только функцию модуля шаблона).
  // ОТКЛОНЕНИЕ: docs/deviations.md#К-28
  const needFeature = t.needPermission ? FEATURE_OF_PERMISSION.get(t.needPermission) : undefined;
  if (needFeature && features[needFeature] !== true) return false;
  if (group?.view && !hasPermission(subject, group.view)) return false;
  if (t.needPermission && !isPermission(t.needPermission, subject)) return false;
  // «Учёт» — деньги самой фирмы, области «Свои» у него нет: «Видеть деньги и отчёты фирмы», а поимённая
  // зарплата — «Видеть зарплату всех»; какое бы другое право ни поставили шаблону в Админке.
  if (t.module === 'ma') return t.needPermission === 'payView' || hasPermission(subject, 'maView');
  if (dmHasContractorColumn(t.columns)) return true;
  // ОТКЛОНЕНИЕ: docs/deviations.md#О-95 — модуль без области без «Контрагента» — по «Контрагентам».
  // ОТКЛОНЕНИЕ: docs/deviations.md#К-28 — и по группам второго модуля готового шаблона.
  const groups = [
    isScopeGroup(t.module) ? t.module : ('cps' as const),
    ...(t.code ? (DM_ALSO_SCOPED[t.code] ?? []) : []),
  ];
  return groups.every((g) => scopeOf(subject, g) === 'all');
}

/**
 * Уходят ли шаблоны модуля наружу — по токену и по ссылке с кодом. «Учёт» (деньги фирмы и зарплата) —
 * никогда: ни новые токены и ссылки, ни выданные раньше (план «Учёта», п. 2.16).
 */
export const dmModuleShared = (module: string | null): boolean => module !== 'ma';

/**
 * Можно ли выпустить или перевыпустить токен к шаблону (строже прототипа `dmNewDlg`): токен отдаёт
 * строки всей организации, как владельцу, — область «Свои контрагенты» по токену не действует
 * (организация не сотрудник). Поэтому шаблон должен быть виден сотруднику (`dmTemplateSeen`) и «Вывод»
 * не отбирал бы ему строки по «Свои» (`dmOwnScope` — то же правило, что у «Показать»: у модуля с
 * областью — группа прав модуля, у «Сотрудников» со столбцом «Контрагент» — группа «Контрагенты»):
 * иначе сотрудник с областью «Свои» вынес бы через токен строки чужих контрагентов.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#Т-26
export function dmTemplateTokenable(
  t: DmTemplateSight,
  subject: AccessSubject,
  features: Readonly<Partial<Record<Feature, boolean>>>,
): boolean {
  return (
    dmModuleShared(t.module) &&
    dmTemplateSeen(t, subject, features) &&
    !dmOwnScope(t.module, subject, t.columns, t.code)
  );
}
