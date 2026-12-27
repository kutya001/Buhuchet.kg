import {
  BIZ_SIZES,
  CP_PARAM_RULES,
  CP_PARAMS,
  cpFeeReasonNeeded,
  cpParamMissing,
  cpParamShown,
  FEE_DAY_MAX,
  formatDateRu,
  formatSom,
  formatSomWithUnit,
  isInfoParam,
  monthLabel,
  monthLabelGen,
  parseSom,
  pluralForm,
  START_DATE_MIN,
  type CpInfoParam,
  type CpParam,
  type CpParamFeature,
  type CpParamValues,
  type IsoDate,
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
  start: '',
  fee: '',
  first: '',
  fday: '',
  off: '',
  own: '',
  regime: '',
  form: '',
  office: '',
  size: '',
  benOn: '',
  benOff: '',
};

/**
 * Варианты полей, кроме «Ответственного» (его варианты — действующие сотрудники) и «Дня оплаты» (1–28,
 * `FDAY_OPTIONS`).
 */
export const PARAM_OPTIONS: Record<
  Exclude<CpParam, 'resp' | 'fday' | CpInfoParam>,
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
  // Параметры оплаты (доработки 10.12.2026, блок 1, пункт 4; прототип v202 `cpFeeDefs` `opts`).
  start: [['set', 'cp.params.opt.start.set']],
  fee: [['set', 'cp.params.opt.fee.set']],
  first: [
    ['full', 'cp.form.first.full'],
    ['prorate', 'cp.form.first.prorate'],
    ['next', 'cp.form.first.next'],
  ],
  off: [
    ['on', 'cp.params.opt.off.on'],
    ['off', 'cp.params.opt.off.off'],
  ],
  own: [
    ['set', 'cp.params.opt.own.set'],
    ['rate', 'cp.params.opt.own.rate'],
  ],
};

/** Варианты сведений (доработки 26.12.2026, П5; прототип v223 `cpInfoDefs`): действующие значения справочников. */
export type InfoOptions = Record<CpInfoParam, readonly (readonly [string, string])[]>;

export function infoOptions(
  t: Translate,
  d: {
    regimes: readonly { code: string; name: string; fullName: string; active: boolean }[];
    benefits: readonly { code: string; name: string; active: boolean }[];
    forms: readonly { code: string; name: string; active: boolean }[];
    offices: readonly { code: string; name: string; gnsCode: string | null; active: boolean }[];
  },
): InfoOptions {
  const on = <T extends { code: string; active: boolean }>(
    list: readonly T[],
    name: (x: T) => string,
  ) => list.filter((x) => x.active).map((x) => [x.code, name(x)] as const);
  const benefits = on(d.benefits, (x) => x.name);
  return {
    regime: [['-', t('cp.params.opt.regime.none')], ...on(d.regimes, (x) => x.fullName || x.name)],
    form: on(d.forms, (x) => x.name),
    office: on(d.offices, (x) => (x.gnsCode ? `${x.gnsCode} · ${x.name}` : x.name)),
    size: BIZ_SIZES.map((x) => [x, t(`cp.biz.${x}`)] as const),
    benOn: benefits,
    benOff: benefits,
  };
}

/** «День оплаты обслуживания»: 1–28 (прототип: «1-е число» … «28-е число»). */
export const FDAY_OPTIONS = Array.from({ length: FEE_DAY_MAX }, (_, i) => String(i + 1));

/** Параметры оплаты, которые меняют начисления (прототип `money`): у поля — подсказка про разовых и архив. */
export const MONEY_PARAMS: readonly CpParam[] = ['start', 'fee', 'first', 'off', 'own'];

/** Параметры с полем «Причина» в окне (прототип `why`). */
const WHY_PARAMS: readonly CpParam[] = ['start', 'fee', 'first', 'fday', 'off', 'own'];

/**
 * Поля параметров оплаты под выбором (прототип `ex`, `st.x`): дата начала, сумма, периодичность, месяц,
 * «Только тем, у кого ставки нет» (по умолчанию отмечена), галочка «за месяцы до заведения», месяцы и сумма.
 */
export interface FeeDraft {
  start: string;
  amount: string;
  period: 'M' | 'Y';
  from: string;
  only: boolean;
  fromStart: boolean;
  offMonth: string;
  /** Галочки «Не создавать отчёты за этот месяц» и «Удалить уже созданные отчёты без движения» (v209). */
  offRep: boolean;
  offDel: boolean;
  ownMonth: string;
  ownAmount: string;
}

/** Поля по умолчанию: месяцы — текущий (прототип `x.ffrom || cur`, `x.om || cur`, `x.wm || cur`). */
export const emptyFeeDraft = (current: YearMonth): FeeDraft => ({
  start: '',
  amount: '',
  period: 'M',
  from: current,
  only: true,
  fromStart: false,
  offMonth: current,
  offRep: true,
  offDel: false,
  ownMonth: current,
  ownAmount: '',
});

const isMonth = (v: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Подпись поля в окне. */
export const paramLabel = (t: Translate, p: CpParam) =>
  t(
    p === 'benOn'
      ? 'cp.params.label.ben_on'
      : p === 'benOff'
        ? 'cp.params.label.ben_off'
        : `cp.params.label.${p}`,
  );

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
  tariff: 'cp.params.perm.tariff',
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
  return needText(t, cpParamMissing(p, can), CP_PARAM_RULES[p].any);
}

/** «Нужно право «…»» по правам, которых не хватает (`any` — хватит одного); null — всех хватает. */
export function needText(
  t: Translate,
  missing: readonly PermissionId[],
  any = false,
): string | null {
  if (!missing.length) return null;
  const name = (perm: PermissionId) => {
    const key = PERM_NAME[perm];
    return key ? t(key) : perm;
  };
  const [a, b] = missing;
  if (!b) return t('cp.params.need', { a: name(a!) });
  return t(any ? 'cp.params.need_or' : 'cp.params.need_and', { a: name(a!), b: name(b) });
}

/** Значения запроса из выбора окна: только открытые поля; «Не менять» не уходит. */
export function paramsValues(
  draft: ParamsDraft,
  open: readonly CpParam[],
  fee?: FeeDraft,
): CpParamValues {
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
    else if (p === 'resp') out.resp = v;
    else if (p === 'size') out.size = BIZ_SIZES.find((x) => x === v) ?? 'small';
    else if (isInfoParam(p)) out[p] = v;
    else if (fee) feeValue(out, p, v, fee);
  }
  return out;
}

/** Значение параметра оплаты из полей окна (неверное поле — без значения: его покажет `feeDraftErrors`). */
function feeValue(out: CpParamValues, p: CpParam, v: string, fee: FeeDraft) {
  if (p === 'start' && isDate(fee.start)) out.start = fee.start;
  else if (p === 'fee') {
    const amount = parseSom(fee.amount);
    if (amount !== null && amount >= 0 && isMonth(fee.from))
      out.fee = {
        amount,
        period: fee.period,
        from: fee.from,
        only: fee.only,
        fromStart: fee.fromStart,
      };
  } else if (p === 'first')
    out.first = v === 'prorate' ? 'prorate' : v === 'next' ? 'next' : 'full';
  else if (p === 'fday') out.fday = Number(v);
  else if (p === 'off' && isMonth(fee.offMonth))
    out.off =
      v === 'on'
        ? { month: fee.offMonth, on: true, reports: fee.offRep, drop: fee.offRep && fee.offDel }
        : { month: fee.offMonth, on: false };
  else if (p === 'own' && isMonth(fee.ownMonth)) {
    const amount = v === 'set' ? parseSom(fee.ownAmount) : null;
    if (v === 'rate') out.own = { month: fee.ownMonth, amount: null };
    else if (amount !== null && amount >= 0) out.own = { month: fee.ownMonth, amount };
  }
}

/**
 * Подпись галочек «Отчёты этого месяца» у «Месяц без обслуживания» (прототип v209 `cpFeeDefs.off.vTxt`):
 * «, отчёты создаются» или «, созданные отчёты без движения удаляются».
 */
function offRepSuffix(t: Translate, off: NonNullable<CpParamValues['off']>): string {
  if (!off.on) return '';
  if (off.reports === false) return t('cp.params.off.rep_txt');
  return off.drop ? t('cp.params.off.del_txt') : '';
}

/**
 * Число отчётов у строки контрагента (доработки 19.12.2026, П1; прототип v209 `cpFeeDefs.off.txt` и `feeOffSplit`):
 * «, удалится отчётов: 2, «Не требуется»: 1»; нулевые части не пишутся.
 */
function offSplitSuffix(t: Translate, split: { drop: number; na: number }): string {
  return (
    (split.drop ? t('cp.params.row.off_del', { n: split.drop }) : '') +
    (split.na ? t('cp.params.row.off_na', { n: split.na }) : '')
  );
}

/** Есть ли в окне поле «Причина» (прототип: `act.some(d => d.why)`). */
export const reasonShown = (draft: ParamsDraft, open: readonly CpParam[]) =>
  open.some((p) => WHY_PARAMS.includes(p) && draft[p]);

/** Причина обязательна (прототип `needWhy`): меняются деньги за прошлые месяцы или дата начала. */
export const reasonNeeded = (values: CpParamValues, today: IsoDate) =>
  cpFeeReasonNeeded(values, today);

/**
 * Ошибки полей параметров оплаты при «Далее» (прототип `bad` и «Укажите причину»): ключ — параметр или
 * `reason`.
 */
export function feeDraftErrors(
  t: Translate,
  draft: ParamsDraft,
  open: readonly CpParam[],
  fee: FeeDraft,
  reason: string,
  today: IsoDate,
): Partial<Record<CpParam | 'reason', string>> {
  const out: Partial<Record<CpParam | 'reason', string>> = {};
  const on = (p: CpParam) => open.includes(p) && !!draft[p];
  if (on('start')) {
    if (!isDate(fee.start)) out.start = t('cp.params.err.date');
    else if (fee.start > today) out.start = t('err.start_future');
    else if (fee.start < START_DATE_MIN) out.start = t('err.start_year');
  }
  if (on('fee')) {
    const amount = parseSom(fee.amount);
    if (amount === null || amount < 0) out.fee = t('cp.params.err.amount');
    else if (!isMonth(fee.from)) out.fee = t('cp.params.err.month');
  }
  if (on('off') && !isMonth(fee.offMonth)) out.off = t('cp.params.err.month');
  if (on('own')) {
    const amount = parseSom(fee.ownAmount);
    if (!isMonth(fee.ownMonth)) out.own = t('cp.params.err.month');
    else if (draft.own === 'set' && (amount === null || amount < 0))
      out.own = t('cp.params.err.amount');
  }
  if (reasonNeeded(paramsValues(draft, open, fee), today) && !reason.trim())
    out.reason = t('cp.params.err.reason');
  return out;
}

export const perText = (t: Translate, period: 'M' | 'Y') =>
  t(period === 'Y' ? 'fee.tariffs.per_year' : 'fee.tariffs.per_month');

/** Выбранное значение словами (прототип `vTxt`): «приостановить с января 2027», имя сотрудника. */
export function paramValueText(
  t: Translate,
  p: CpParam,
  draft: ParamsDraft,
  month: YearMonth,
  employees: readonly { id: string; shortName: string }[],
  values: CpParamValues = {},
  today?: IsoDate,
  info?: { options: InfoOptions | null; since: YearMonth | null },
): string {
  const v = draft[p];
  if (isInfoParam(p)) {
    const text = info?.options?.[p].find(([x]) => x === v)?.[1] ?? v;
    return info?.since
      ? t('cp.params.since_value', { text, month: monthLabelGen(info.since) })
      : text;
  }
  if (p === 'svc' && v === 'pause')
    return t('cp.params.pause_value', { month: monthLabelGen(month) });
  if (p === 'resp') return employees.find((e) => e.id === v)?.shortName ?? '';
  if (p === 'fday') return t('cp.params.opt.fday', { n: v });
  if (p === 'start' && values.start) return formatDateRu(values.start);
  if (p === 'fee' && values.fee) {
    const text = t('cp.params.fee_value', {
      amount: formatSomWithUnit(values.fee.amount),
      per: perText(t, values.fee.period),
      month: monthLabelGen(values.fee.from),
    });
    // «(задним числом)» — ставка с прошлого или текущего месяца.
    return today && values.fee.from <= today.slice(0, 7)
      ? t('cp.params.back_value', { text })
      : text;
  }
  const opt = PARAM_OPTIONS[p].find(([x]) => x === v);
  const optText = opt ? t(opt[1]) : v;
  if (p === 'off' && values.off)
    return t('cp.params.opt_value', {
      opt: optText,
      text: monthLabel(values.off.month) + offRepSuffix(t, values.off),
    });
  if (p === 'own' && values.own) {
    const month = monthLabel(values.own.month);
    return t('cp.params.opt_value', {
      opt: optText,
      text:
        values.own.amount === null
          ? t('cp.params.own_rate_value', { month })
          : t('cp.params.own_value', { month, amount: formatSomWithUnit(values.own.amount) }),
    });
  }
  return optText;
}

/**
 * Строки «Было → станет» контрагента (прототип `txt`): «Дата начала обслуживания: 10.07.2026 → 01.05.2026»,
 * «Стоимость обслуживания: — → 5 000 сом в месяц с ноября 2026», месяц без обслуживания, своя сумма.
 */
export function rowLines(
  t: Translate,
  row: CpBulkParamsResult['rows'][number],
  values: CpParamValues,
): string[] {
  const line = (p: CpParam, text: string) => t('cp.params.row', { label: paramLabel(t, p), text });
  const out: string[] = [];
  const has = (p: CpParam) => row.params.includes(p);
  if (has('start') && row.start !== undefined && values.start)
    out.push(
      line(
        'start',
        t('cp.params.row.arrow', { from: formatDateRu(row.start), to: formatDateRu(values.start) }),
      ),
    );
  if (has('fee') && row.tariff !== undefined && values.fee)
    out.push(
      line(
        'fee',
        t('cp.params.row.fee', {
          was: row.tariff === null ? '—' : formatSomWithUnit(row.tariff),
          amount: formatSomWithUnit(values.fee.amount),
          per: perText(t, values.fee.period),
          month: monthLabelGen(values.fee.from),
        }),
      ),
    );
  if (has('off') && values.off)
    out.push(
      line(
        'off',
        t(values.off.on ? 'cp.params.row.off_on' : 'cp.params.row.off_off', {
          month: monthLabel(values.off.month),
        }) + (row.off ? offSplitSuffix(t, row.off) : offRepSuffix(t, values.off)),
      ),
    );
  if (has('own') && values.own)
    out.push(
      line(
        'own',
        values.own.amount === null || row.own === undefined
          ? t('cp.params.row.own_rate', { month: monthLabel(values.own.month) })
          : t('cp.params.row.own_set', {
              month: monthLabel(values.own.month),
              was: formatSomWithUnit(row.own),
              amount: formatSomWithUnit(values.own.amount),
            }),
      ),
    );
  for (const x of row.info ?? [])
    out.push(line(x.param, t('cp.params.row.arrow', { from: x.was, to: x.now })));
  return out;
}

/** Долг строки: «120 000,00 → 90 000,00» (прототип `fmtM(x.d0) → fmtM(x.d1)`); null — не меняется. */
export const rowDebt = (row: Pick<CpBulkParamsResult['rows'][number], 'debt'>) =>
  row.debt ? { from: formatSom(row.debt.before), to: formatSom(row.debt.after) } : null;

/** «Деньги» (прототип `grow`, `fall`, `adv`, `nd`): пилюли и строка «Долг появится у N контрагентов». */
export function moneyTexts(t: Translate, m: NonNullable<CpBulkParamsResult['money']>) {
  return {
    grow: m.grow ? t('cp.params.money.grow', { amount: formatSomWithUnit(m.grow) }) : null,
    fall: m.fall ? t('cp.params.money.fall', { amount: formatSomWithUnit(m.fall) }) : null,
    advance: m.advance ? t('cp.params.money.adv', { amount: formatSomWithUnit(m.advance) }) : null,
    none: !m.grow && !m.fall && !m.advance ? t('cp.params.money.none') : null,
    newDebt: t(`cp.params.money.new_debt.${pluralForm(m.newDebt)}`, { n: m.newDebt }),
    late: m.late ? t('cp.params.money.late') : null,
  };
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
      .map((s) => `${s.name} — ${paramShort(t, s.param)}: ${skipText(t, s)}`),
    more: Math.max(0, skipped.length - SKIPPED_SHOWN),
  };
}

/** Причина пропуска словами; у параметров оплаты — с месяцем, отчётом и датой. */
function skipText(t: Translate, s: CpBulkParamsResult['skipped'][number]): string {
  const month = s.month ? monthLabel(s.month) : '';
  switch (s.reason) {
    case 'blocked':
      return t('cp.params.skip.blocked', { text: s.text ?? '' });
    case 'since_start':
      return t('cp.params.skip.since_start', { month });
    case 'month_early':
      return t('cp.params.skip.month_early', { month: s.month ? monthLabelGen(s.month) : '' });
    case 'start_period':
    case 'start_paid':
      return t(`cp.params.skip.${s.reason}`, { month });
    case 'start_report':
      return t('cp.params.skip.start_report', {
        name: s.report ?? '',
        date: s.date ? formatDateRu(s.date) : '',
      });
    case 'start_limit':
      return s.date
        ? t('cp.params.skip.start_limit_date', { date: formatDateRu(s.date) })
        : t('cp.params.skip.start_limit', { month });
    default:
      return t(`cp.params.skip.${s.reason}`);
  }
}

/** Итог «Применить»: «Изменено: 3 контрагента; пропущено: 1» (пропущены — выбранные без изменений). */
export const paramsDoneText = (t: Translate, r: Pick<CpBulkParamsResult, 'changed' | 'selected'>) =>
  t('cp.params.done', { changed: contractorsText(t, r.changed), skipped: r.selected - r.changed });
