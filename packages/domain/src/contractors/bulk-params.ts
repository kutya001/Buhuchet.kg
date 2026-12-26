import type { IsoDate } from '../common/dates';
import { addMonths, monthOf, type YearMonth } from '../common/months';
import type { PermissionId } from '../roles/permissions';
import {
  CP_FEE_PARAMS,
  CP_FEE_SKIPS,
  cpFeeParamSkip,
  type CpFeeParam,
  type CpFeeSkipInfo,
  type CpFeeSubject,
  type CpFeeValues,
} from './bulk-fee-params';
import {
  sameInfo,
  infoKindsOf,
  sinceMode,
  sinceProblem,
  type ContractorInfo,
  type ContractorInfoValues,
} from './info-changes';
import type { BizSize } from '../platform-dicts/catalog';
import { plannedPause, type ServicePeriod } from './service';

/*
 * «Изменить параметры» у выбранных контрагентов (доработки 03.12.2026, часть Б, П2; прототип v189
 * `cpParamDefs`, `cpParamsDlg` в modules/contractors.js). Право «Массово изменять параметры
 * контрагентов» (`cpBulk`) и у каждого параметра — его собственное право, как в карточке. Что изменится
 * и кто пропускается — одни правила у окна и у сервера; пропуск — код, текст — словарь.
 */

/**
 * Параметры окна в порядке прототипа: `cpParamDefs`, затем параметры оплаты `cpFeeDefs` (доработки
 * 10.12.2026, блок 1, пункт 4; `./bulk-fee-params.ts`).
 */
/**
 * Сведения, от которых зависят отчёты, — с общим «Действует с» (доработки 26.12.2026, П5; прототип v223
 * `cpInfoDefs` в modules/cp-plan.js).
 */
export const CP_INFO_PARAMS = ['regime', 'form', 'office', 'size', 'benOn', 'benOff'] as const;
export type CpInfoParam = (typeof CP_INFO_PARAMS)[number];

export const CP_PARAMS = [
  'pays',
  'one',
  'needf',
  'needpf',
  'page',
  'svc',
  'resp',
  ...CP_FEE_PARAMS,
  ...CP_INFO_PARAMS,
] as const;
export type CpParam = (typeof CP_PARAMS)[number];

const isFeeParam = (p: CpParam): p is CpFeeParam =>
  (CP_FEE_PARAMS as readonly string[]).includes(p);
export const isInfoParam = (p: CpParam): p is CpInfoParam =>
  (CP_INFO_PARAMS as readonly string[]).includes(p);

/** Значения окна: не указан — «Не менять». */
export interface CpParamValues extends CpFeeValues {
  /** «Деньги на налоги переводит»: на кошелёк ответственного или на счёт организации. */
  pays?: 'emp' | 'org';
  /** «Платит одной суммой: налоги и обслуживание вместе». */
  one?: boolean;
  /** «Обязательно требовать прикрепления при поступлении». */
  needf?: boolean;
  /** «Обязательно требовать файл при оплате налога» (доработки 05.12.2026, прототип v194). */
  needpf?: boolean;
  /** «Страница контрагента»: включить или выключить. */
  page?: 'on' | 'off';
  /** «Обслуживание»: приостановить с месяца или возобновить. */
  svc?: 'pause' | 'resume';
  /** «Ответственный бухгалтер» — номер сотрудника. */
  resp?: string;
  /** Режим налогообложения; '-' — «Не указан». */
  regime?: string;
  form?: string;
  office?: string;
  size?: BizSize;
  /** Отметить льготу или статус. */
  benOn?: string;
  /** Снять льготу или статус. */
  benOff?: string;
}

/** Функции организации, без которых параметра в окне нет (прототип `feat`). */
export type CpParamFeature = 'taxpay' | 'fee' | 'cppage' | 'files';

/**
 * Права и функции параметра (прототип `perm`, `any`): `any` — хватит одного из прав, иначе нужны все.
 */
export const CP_PARAM_RULES: Record<
  CpParam,
  { perms: readonly PermissionId[]; any?: true; features: readonly CpParamFeature[] }
> = {
  pays: { perms: ['createCp'], features: ['taxpay'] },
  one: { perms: ['createCp', 'fee'], features: ['taxpay', 'fee'] },
  needf: { perms: ['createCp'], features: ['taxpay'] },
  needpf: { perms: ['createCp'], features: ['taxpay', 'files'] },
  page: { perms: ['cpPage'], features: ['cppage'] },
  svc: { perms: ['cpPause'], features: [] },
  resp: { perms: ['assign', 'createCp'], any: true, features: [] },
  // Параметры оплаты (прототип v202 `cpFeeDefs`: только с функцией «Плата за обслуживание»).
  start: { perms: ['createCp'], features: ['fee'] },
  fee: { perms: ['fee', 'tariff'], features: ['fee'] },
  first: { perms: ['fee', 'tariff'], features: ['fee'] },
  fday: { perms: ['createCp', 'fee'], features: ['fee'] },
  off: { perms: ['cpPause', 'tariff', 'fee'], features: ['fee'] },
  own: { perms: ['tariff', 'fee'], features: ['fee'] },
  regime: { perms: ['createCp'], features: [] },
  form: { perms: ['createCp'], features: [] },
  office: { perms: ['createCp'], features: [] },
  size: { perms: ['createCp'], features: [] },
  benOn: { perms: ['createCp'], features: [] },
  benOff: { perms: ['createCp'], features: [] },
};

/** Есть ли параметр в окне при функциях организации. */
export const cpParamShown = (param: CpParam, feature: (f: CpParamFeature) => boolean): boolean =>
  CP_PARAM_RULES[param].features.every(feature);

/**
 * Каких прав не хватает для параметра (прототип `miss`): пусто — можно менять. У «любого из» — все его
 * права (подсказка «Нужно право «…» или «…»»).
 */
export function cpParamMissing(param: CpParam, can: (p: PermissionId) => boolean): PermissionId[] {
  const rule = CP_PARAM_RULES[param];
  if (rule.any) return rule.perms.some(can) ? [] : [...rule.perms];
  return rule.perms.filter((p) => !can(p));
}

/** Контрагент глазами окна. */
export interface CpParamSubject {
  id: string;
  archived: boolean;
  oneOff: boolean;
  paysTo: 'emp' | 'org';
  oneSum: boolean;
  needReceiptFile: boolean;
  needPayFile: boolean;
  pageOn: boolean;
  periods: readonly ServicePeriod[];
  responsibleId: string | null;
  /** Плата за обслуживание — есть, когда в окне выбран параметр оплаты. */
  fee?: CpFeeSubject;
  /** Сведения — есть, когда в окне выбран параметр «Действует с». */
  info?: ContractorInfo & {
    /** Начало обслуживания: раньше него сведения не действуют. */
    start: IsoDate;
    /** Почему параметр не подходит этому контрагенту: запрет режима, место учёта, выключенное значение. */
    blocked?: Partial<Record<CpInfoParam, string>>;
  };
}

/**
 * Почему контрагент пропускается по параметру (прототип `skip` и «значение уже такое»): в архиве,
 * разовый, значение уже такое, приостановка уже запланирована, обслуживание уже приостановлено,
 * обслуживается.
 */
export const CP_PARAM_SKIPS = [
  'archived',
  'one_off',
  'same',
  'pause_planned',
  'paused',
  'serving',
  'since_start',
  'blocked',
  ...CP_FEE_SKIPS,
] as const;
export type CpParamSkip = (typeof CP_PARAM_SKIPS)[number];

const lastOf = (ps: readonly ServicePeriod[]) => ps[ps.length - 1];

/** Обслуживается сейчас и приостановки не запланировано (прототип `active`). */
function serving(c: CpParamSubject, month: YearMonth): boolean {
  const l = lastOf(c.periods);
  return !!l && l.to === null && l.from <= month && !plannedPause(c, month);
}

/** Приостановлен: у последнего периода есть конец (прототип `paused`). */
const pausedNow = (c: CpParamSubject) => {
  const l = lastOf(c.periods);
  return !!l && l.to !== null;
};

/**
 * Месяц возобновления (прототип `run` у «Возобновить»): не раньше идущего и не раньше второго месяца
 * после конца обслуживания — хотя бы один месяц паузы остаётся.
 */
export function cpResumeFrom(periods: readonly ServicePeriod[], month: YearMonth): YearMonth {
  const l = lastOf(periods);
  const after = l?.to ? addMonths(l.to, 2) : month;
  return after > month ? after : month;
}

/** Текущее значение параметра у контрагента (прототип `cur`); у «Обслуживания» его нет. */
function current(param: CpParam, c: CpParamSubject): string | null {
  switch (param) {
    case 'pays':
      return c.paysTo;
    case 'one':
      return String(c.oneSum);
    case 'needf':
      return String(c.needReceiptFile);
    case 'needpf':
      return String(c.needPayFile);
    case 'page':
      return c.pageOn ? 'on' : 'off';
    case 'svc':
      return null;
    case 'resp':
      return c.responsibleId;
    default:
      return null;
  }
}

/**
 * Пропускается ли контрагент по параметру со значением (прототип `skip`, затем «значение уже такое»).
 * Ответственного у контрагента в архиве продукт не меняет — как «Назначить ответственного»
 * (`contractor_archived`), в прототипе — меняет.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-136
export function cpParamSkip(
  param: CpParam,
  value: string,
  c: CpParamSubject,
  month: YearMonth,
): CpParamSkip | null {
  switch (param) {
    case 'pays':
    case 'needf':
    case 'needpf':
    case 'resp':
      if (c.archived) return 'archived';
      break;
    case 'start':
    case 'fee':
    case 'first':
    case 'fday':
    case 'off':
    case 'own':
    case 'regime':
    case 'form':
    case 'office':
    case 'size':
    case 'benOn':
    case 'benOff':
      throw new Error(`cpParamSkip: параметр ${param} — через cpParamSkipOf`);
    case 'one':
      if (c.archived) return 'archived';
      if (c.oneOff) return 'one_off';
      break;
    case 'page':
      if (value === 'on' && c.archived) return 'archived';
      break;
    case 'svc':
      if (c.archived) return 'archived';
      if (c.oneOff) return 'one_off';
      if (value === 'pause') {
        if (serving(c, month)) return null;
        return plannedPause(c, month) ? 'pause_planned' : 'paused';
      }
      return pausedNow(c) && !plannedPause(c, month) ? null : 'serving';
  }
  return current(param, c) === value ? 'same' : null;
}

/**
 * Значение параметра строкой — как его сравнивает `cpParamSkip`; у параметров оплаты — только «выбран ли»
 * (их сравнивает `cpFeeParamSkip`).
 */
export function cpParamValue(param: CpParam, values: CpParamValues): string | null {
  const v = values[param];
  if (v === undefined) return null;
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  return typeof v === 'string' ? v : JSON.stringify(v);
}

/** Пропуск с подстановками текста (у параметров оплаты: месяц, отчёт и дата). */
export type CpParamSkipInfo = Omit<CpFeeSkipInfo, 'reason'> & {
  reason: CpParamSkip;
  /** Причина словами — у `blocked`. */
  text?: string;
};

/** Сведения контрагента после выбранных параметров: только их поля (прототип `nx`). */
export function cpInfoFields(
  params: readonly CpParam[],
  values: CpParamValues,
  info: ContractorInfo,
): ContractorInfoValues {
  const has = (p: CpInfoParam) => params.includes(p) && values[p] !== undefined;
  const out: ContractorInfoValues = {};
  if (has('regime')) {
    const regime = values.regime === '-' ? null : values.regime!;
    out.regimeCode = regime;
    // Дополнительный режим остаётся, если он не стал основным.
    out.regime2Code = regime === null || info.regime2Code === regime ? null : info.regime2Code;
  }
  if (has('form')) out.formCode = values.form!;
  if (has('office')) out.taxOfficeCode = values.office!;
  if (has('size')) out.bizSize = values.size!;
  if (has('benOn') || has('benOff')) {
    const on = has('benOn') ? values.benOn! : null;
    const off = has('benOff') ? values.benOff! : null;
    out.benefits = info.benefits.filter((b) => b.code !== off);
    if (on && on !== off && !out.benefits.some((b) => b.code === on))
      out.benefits.push({ code: on, from: null, to: null });
  }
  return out;
}

/** Пропуск параметра сведений: в архиве, месяц раньше начала, не подходит, значение уже такое. */
function cpInfoSkip(
  param: CpInfoParam,
  values: CpParamValues,
  c: CpParamSubject,
  today: IsoDate,
  since: YearMonth | null,
): CpParamSkipInfo | null {
  if (c.archived) return { reason: 'archived' };
  const { info } = c;
  if (!info) throw new Error(`cpParamSkipOf: нет сведений у ${c.id}`);
  const current = monthOf(today);
  if (
    since &&
    sinceMode(since, current) !== 'now' &&
    sinceProblem(since, current, info.start) === 'before_start'
  )
    return { reason: 'since_start', month: monthOf(info.start) };
  const fields = cpInfoFields([param], values, info);
  if (infoKindsOf(fields).every((k) => sameInfo(k, info, fields))) return { reason: 'same' };
  const text = info.blocked?.[param];
  return text ? { reason: 'blocked', text } : null;
}

/**
 * Пропускается ли контрагент по параметру со значениями окна: у параметров оплаты — в архиве, разовый
 * (прототип `no(c)`), затем правила `cpFeeParamSkip`; остальные — `cpParamSkip`.
 */
export function cpParamSkipOf(
  param: CpParam,
  values: CpParamValues,
  c: CpParamSubject,
  today: IsoDate,
  since: YearMonth | null = null,
): CpParamSkipInfo | null {
  if (isInfoParam(param)) return cpInfoSkip(param, values, c, today, since);
  if (!isFeeParam(param)) {
    const reason = cpParamSkip(param, cpParamValue(param, values)!, c, monthOf(today));
    return reason ? { reason } : null;
  }
  if (c.archived) return { reason: 'archived' };
  if (c.oneOff) return { reason: 'one_off' };
  if (!c.fee) throw new Error(`cpParamSkipOf: нет платы за обслуживание у ${c.id}`);
  return cpFeeParamSkip(param, values, c.fee);
}

/** Что изменится (прототип `plan`): параметры каждого контрагента и пропуски с причиной. */
export interface CpParamsPlan {
  /** Номер контрагента → его параметры, которые изменятся (по порядку окна). */
  change: Map<string, CpParam[]>;
  skipped: ({ id: string; param: CpParam } & CpParamSkipInfo)[];
}

export function cpParamsPlan(
  cs: readonly CpParamSubject[],
  values: CpParamValues,
  today: IsoDate,
  /** «Действует с» — у параметров сведений. */
  since: YearMonth | null = null,
): CpParamsPlan {
  const change = new Map<string, CpParam[]>();
  const skipped: CpParamsPlan['skipped'] = [];
  for (const param of CP_PARAMS) {
    if (cpParamValue(param, values) === null) continue;
    for (const c of cs) {
      const skip = cpParamSkipOf(param, values, c, today, since);
      if (skip) skipped.push({ id: c.id, param, ...skip });
      else change.set(c.id, [...(change.get(c.id) ?? []), param]);
    }
  }
  return { change, skipped };
}

/** Сколько контрагентов изменится по каждому выбранному параметру (строки «Что изменится»). */
export function cpParamsCounts(
  plan: CpParamsPlan,
  values: CpParamValues,
): { param: CpParam; n: number }[] {
  return CP_PARAMS.filter((p) => cpParamValue(p, values) !== null).map((param) => ({
    param,
    n: [...plan.change.values()].filter((ps) => ps.includes(param)).length,
  }));
}

/** Месяц приостановки по умолчанию — следующий (прототип `st.month`). */
export const cpPauseDefault = (month: YearMonth): YearMonth => addMonths(month, 1);

/** Больше контрагентов одним запросом не меняется (как «Включить страницу» у выбранных). */
export const CP_PARAMS_MAX = 500;
