import { FEATURES, PAGE_SECTIONS, type Feature, type PageSection } from '@buhuchet/domain';
import type { OrgPolicy, UpdateOrgPolicyRequest } from '@buhuchet/shared';

/*
 * Черновик «Учётной политики» (доработки 29.11.2026, «Кнопка «Изменить»», п. 2; прототип v176
 * `polSnap`, `polDiff`, `polSave`): после «Изменить» правки копятся здесь и до «Сохранить» ни на что не
 * действуют; «Сохранить» уходит одним запросом с версией, каждая правка — своей строкой истории.
 */

export type PolicyDraft = Pick<
  OrgPolicy,
  | 'taskConfirm'
  | 'reportConfirm'
  | 'confirmWaitDays'
  | 'payBeforeSubmit'
  | 'inWorkStatus'
  | 'partialPay'
  | 'cpFilesUpload'
  | 'pageSections'
  | 'remindDays'
> & { features: Record<Feature, boolean> };

export type PolicyPatch = Omit<UpdateOrgPolicyRequest, 'version'>;

/** Снимок сохранённой политики — начало черновика. */
export function policySnap(p: OrgPolicy): PolicyDraft {
  return {
    features: Object.fromEntries(FEATURES.map((f) => [f, Boolean(p.features[f])])) as Record<
      Feature,
      boolean
    >,
    taskConfirm: p.taskConfirm,
    reportConfirm: p.reportConfirm,
    confirmWaitDays: p.confirmWaitDays,
    payBeforeSubmit: p.payBeforeSubmit,
    inWorkStatus: p.inWorkStatus,
    partialPay: p.partialPay,
    cpFilesUpload: p.cpFilesUpload,
    pageSections: [...p.pageSections],
    remindDays: [...p.remindDays],
  };
}

/** Политика, как её показывает экран с черновиком: сохранённое поверх — правки черновика. */
export const policyWith = (p: OrgPolicy, d: PolicyDraft | null): OrgPolicy =>
  d ? { ...p, ...d, features: { ...p.features, ...d.features } } : p;

const sameList = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Что уходит на сервер (только изменённое) и сколько правок — столько строк истории (прототип
 * `polDiff`): каждая функция, каждый раздел страницы, остальные поля — по одной; дни напоминания о
 * неподтверждённой сдаче — только при включённом подтверждении.
 */
export function policyDraftDiff(
  p: OrgPolicy,
  d: PolicyDraft,
): { patch: PolicyPatch; count: number; enabled: Feature[] } {
  const patch: PolicyPatch = {};
  let count = 0;
  const features: Partial<Record<Feature, boolean>> = {};
  const enabled: Feature[] = [];
  for (const f of FEATURES) {
    if (d.features[f] === Boolean(p.features[f])) continue;
    features[f] = d.features[f];
    count += 1;
    if (d.features[f]) enabled.push(f);
  }
  if (count) patch.features = features;
  const flag = <
    K extends
      | 'taskConfirm'
      | 'reportConfirm'
      | 'payBeforeSubmit'
      | 'inWorkStatus'
      | 'partialPay'
      | 'cpFilesUpload',
  >(
    k: K,
  ) => {
    if (d[k] === p[k]) return;
    patch[k] = d[k];
    count += 1;
  };
  flag('taskConfirm');
  flag('reportConfirm');
  if (d.reportConfirm && d.confirmWaitDays !== p.confirmWaitDays) {
    patch.confirmWaitDays = d.confirmWaitDays;
    count += 1;
  }
  flag('payBeforeSubmit');
  // Прототип v195 `POL_KEYS`: «Статус «В работе» у отчётов» и «Частичная оплата налога» — после «Сдачи только после оплаты».
  flag('inWorkStatus');
  flag('partialPay');
  flag('cpFilesUpload');
  const sections = PAGE_SECTIONS.filter(
    (s: PageSection) => d.pageSections.includes(s) !== p.pageSections.includes(s),
  ).length;
  if (sections) {
    patch.pageSections = [...d.pageSections];
    count += sections;
  }
  if (!sameList(d.remindDays, p.remindDays)) {
    patch.remindDays = [...d.remindDays];
    count += 1;
  }
  return { patch, count, enabled };
}

/**
 * Вопросы перед сохранением (прототип v195 `polSave`): выключается «Статус «В работе»», а отчёты «В
 * работе» есть, — сначала «Выключить статус «В работе»?» с их числом (`inWork`); выключается
 * подтверждение сдачи, а отчёты ждут подтверждения, — «Выключить подтверждение сдачи?» (`waiting`), после
 * первого вопроса, если выключаются оба. Нули — сохранить без вопросов.
 */
export function policyOffAsks(
  patch: Pick<Partial<PolicyDraft>, 'inWorkStatus' | 'reportConfirm'>,
  counts: { count: number; inWork: number },
): { inWork: number; waiting: number } {
  return {
    inWork: patch.inWorkStatus === false ? counts.inWork : 0,
    waiting: patch.reportConfirm === false ? counts.count : 0,
  };
}
