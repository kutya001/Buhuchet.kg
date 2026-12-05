import {
  CP_PARAM_RULES,
  CP_PARAMS,
  cpParamMissing,
  cpParamShown,
  monthLabelGen,
  pluralForm,
  type CpParam,
  type CpParamFeature,
  type CpParamValues,
  type PermissionId,
  type Translate,
  type UiTextKey,
  type YearMonth,
} from '@buhuchet/domain';
import type { CpBulkParamsResult } from '@buhuchet/shared';

/*
 * Окно «Изменить параметры» у выбранных контрагентов (доработки 03.12.2026, часть Б, П2; прототип v189
 * `cpParamsDlg`): выбор полей, что уходит на сервер, строки «Что изменится» и «Пропускаются». Кому что
 * изменится, решает сервер (`cpParamsPlan` домена) — окно только показывает его ответ.
 */

/** Выбор окна строкой поля: '' — «Не менять». */
export type ParamsDraft = Record<CpParam, string>;
export const EMPTY_PARAMS_DRAFT: ParamsDraft = {
  pays: '',
  one: '',
  needf: '',
  needpf: '',
  page: '',
  svc: '',
  resp: '',
};

/** Варианты полей, кроме «Ответственного» (его варианты — действующие сотрудники). */
export const PARAM_OPTIONS: Record<
  Exclude<CpParam, 'resp'>,
  readonly (readonly [string, UiTextKey])[]
> = {
  pays: [
    ['emp', 'cp.params.opt.pays.emp'],
    ['org', 'cp.params.opt.pays.org'],
  ],
  one: [
    ['1', 'cp.params.opt.yes'],
    ['0', 'cp.params.opt.no'],
  ],
  needf: [
    ['1', 'cp.params.opt.yes'],
    ['0', 'cp.params.opt.no'],
  ],
  needpf: [
    ['1', 'cp.params.opt.yes'],
    ['0', 'cp.params.opt.no'],
  ],
  page: [
    ['on', 'cp.params.opt.page.on'],
    ['off', 'cp.params.opt.page.off'],
  ],
  svc: [
    ['pause', 'cp.params.opt.svc.pause'],
    ['resume', 'cp.params.opt.svc.resume'],
  ],
};

/** Подпись поля в окне. */
export const paramLabel = (t: Translate, p: CpParam) => t(`cp.params.label.${p}`);

/** Параметр в «Пропускаются» — до двоеточия подписи (прототип `d.l.split(':')[0]`). */
export const paramShort = (t: Translate, p: CpParam) => paramLabel(t, p).split(':')[0]!;

/** Параметры окна: без выключенной функции организации параметра в окне нет (прототип `feat`). */
export const shownParams = (feature: (f: CpParamFeature) => boolean): CpParam[] =>
  CP_PARAMS.filter((p) => cpParamShown(p, feature));

const PERM_NAME: Partial<Record<PermissionId, UiTextKey>> = {
  createCp: 'cp.params.perm.create_cp',
  fee: 'cp.params.perm.fee',
  cpPage: 'cp.params.perm.cp_page',
  cpPause: 'cp.params.perm.cp_pause',
  assign: 'cp.params.perm.assign',
};

/**
 * «Нужно право «…»» у поля без своего права (прототип `miss`): нужны все — через запятую, хватит одного
 * — через «или»; null — право есть, поле открыто.
 */
export function paramNeed(
  t: Translate,
  p: CpParam,
  can: (perm: PermissionId) => boolean,
): string | null {
  const missing = cpParamMissing(p, can);
  if (!missing.length) return null;
  const name = (perm: PermissionId) => {
    const key = PERM_NAME[perm];
    return key ? t(key) : perm;
  };
  const [a, b] = missing;
  if (!b) return t('cp.params.need', { a: name(a!) });
  return t(CP_PARAM_RULES[p].any ? 'cp.params.need_or' : 'cp.params.need_and', {
    a: name(a!),
    b: name(b),
  });
}

/** Значения запроса из выбора окна: только открытые поля; «Не менять» не уходит. */
export function paramsValues(draft: ParamsDraft, open: readonly CpParam[]): CpParamValues {
  const out: CpParamValues = {};
  for (const p of open) {
    const v = draft[p];
    if (!v) continue;
    if (p === 'pays') out.pays = v === 'org' ? 'org' : 'emp';
    else if (p === 'one') out.one = v === '1';
    else if (p === 'needf') out.needf = v === '1';
    else if (p === 'needpf') out.needpf = v === '1';
    else if (p === 'page') out.page = v === 'on' ? 'on' : 'off';
    else if (p === 'svc') out.svc = v === 'pause' ? 'pause' : 'resume';
    else out.resp = v;
  }
  return out;
}

/** Выбранное значение словами (прототип `vTxt`): «приостановить с января 2027», имя сотрудника. */
export function paramValueText(
  t: Translate,
  p: CpParam,
  draft: ParamsDraft,
  month: YearMonth,
  employees: readonly { id: string; shortName: string }[],
): string {
  const v = draft[p];
  if (p === 'svc' && v === 'pause')
    return t('cp.params.pause_value', { month: monthLabelGen(month) });
  if (p === 'resp') return employees.find((e) => e.id === v)?.shortName ?? '';
  const opt = PARAM_OPTIONS[p].find(([x]) => x === v);
  return opt ? t(opt[1]) : v;
}

/** «{n} контрагент / контрагента / контрагентов». */
export const contractorsText = (t: Translate, n: number) => t(`cp.count.${pluralForm(n)}`, { n });

/** Строки «Пропускаются» — первые 40, остальные одной строкой «и ещё N» (прототип). */
export const SKIPPED_SHOWN = 40;

export function skippedLines(
  t: Translate,
  skipped: CpBulkParamsResult['skipped'],
): { lines: string[]; more: number } {
  return {
    lines: skipped
      .slice(0, SKIPPED_SHOWN)
      .map((s) => `${s.name} — ${paramShort(t, s.param)}: ${t(`cp.params.skip.${s.reason}`)}`),
    more: Math.max(0, skipped.length - SKIPPED_SHOWN),
  };
}

/** Итог «Применить»: «Изменено: 3 контрагента; пропущено: 1» (пропущены — выбранные без изменений). */
export const paramsDoneText = (t: Translate, r: CpBulkParamsResult) =>
  t('cp.params.done', { changed: contractorsText(t, r.changed), skipped: r.selected - r.changed });
