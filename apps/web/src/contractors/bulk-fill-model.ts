import {
  CONTRACTOR_TEXT_MAX,
  CP_FILL_COLS,
  CP_FILL_ON,
  cpFillCurrentRate,
  cpFillDate,
  cpFillDay,
  cpFillFromDefault,
  cpFillMissing,
  cpFillMonth,
  cpFillNo,
  cpFillPeriod,
  cpFillPlan,
  cpFillReasonNeeded,
  cpFillShown,
  feeStartsEarly,
  formatDateRu,
  formatPhone,
  formatSom,
  formatSomWithUnit,
  importFee,
  importPhone,
  monthLabel,
  monthLabelGen,
  MONEY_AMOUNT_MAX,
  type CpFillCol,
  type CpFillNo,
  type CpFillPlan,
  type CpFillSubject,
  type CpFillValues,
  type IsoDate,
  type PermissionId,
  type PhoneCode,
  type Translate,
  type YearMonth,
} from '@buhuchet/domain';
import type {
  CpBulkFillCurrent,
  CpBulkFillLine,
  CpBulkFillResult,
  CpBulkFillRow,
} from '@buhuchet/shared';
import { needText, perText } from './bulk-params-model';

/*
 * Окно «Заполнить по списку» (доработки 10.12.2026, параметры оплаты, блок 1, пункт 3; прототип v202
 * `cpFillDlg`): разбор ячеек таблицы как в Excel, серые текущие значения, неверные ячейки с причиной,
 * обязательна ли причина, что уходит на сервер, строки «было → станет» и «Пропускаются». Что изменится и что
 * неверно, считают общие правила домена `cpFillPlan` — те же, что у сервера; правила даты начала, которым
 * нужны оплаты и сданные отчёты, проверяет только сервер, его ответ возвращается в ячейки.
 */

export type FillCurrentRow = CpBulkFillCurrent['rows'][number];
/** Введённое: контрагент → столбец → текст ячейки; пустой ячейки в записи нет. */
export type FillRaw = Readonly<Record<string, Partial<Record<CpFillCol, string>>>>;
/** Причина неверной ячейки по контрагенту и столбцу. */
export type FillErrors = ReadonlyMap<string, Partial<Record<CpFillCol, string>>>;

/** Столбцы, которые набираются цифрами (сумма и день — с запятой, месяцы и даты — цифры с точкой). */
const NUM_COLS: readonly CpFillCol[] = ['fee', 'fday'];
const DIGIT_COLS: readonly CpFillCol[] = ['from', 'start', 'cdate'];

export const fillNumeric = (col: CpFillCol) => NUM_COLS.includes(col);
export const fillKeyboard = (col: CpFillCol): 'decimal' | 'numeric' | 'text' =>
  NUM_COLS.includes(col) ? 'decimal' : DIGIT_COLS.includes(col) ? 'numeric' : 'text';

export const fillColLabel = (t: Translate, col: CpFillCol) => t(`cp.fill.col.${col}`);

/** Ширина столбца таблицы, px (прототип `FILL_COLS`, `w`). */
export const FILL_COL_WIDTH: Record<CpFillCol, number> = {
  fee: 150,
  per: 120,
  from: 130,
  fday: 120,
  start: 130,
  phone: 150,
  head: 170,
  contact: 170,
  cno: 120,
  cdate: 120,
  note: 200,
};

/** Столбцы окна (прототип `FILL_COLS`): оплаты — только тому, кто видит плату при включённой функции. */
export const fillCols = (feeSeen: boolean): CpFillCol[] =>
  CP_FILL_COLS.filter((c) => cpFillShown(c, feeSeen));

/** Включены заранее (прототип: «Стоимость» и «Действует с месяца», если на них есть права). */
export const fillColsOn = (shown: readonly CpFillCol[], can: (p: PermissionId) => boolean) =>
  new Set(shown.filter((c) => CP_FILL_ON.includes(c) && !cpFillMissing(c, can).length));

/** «Нужно право «…»» у столбца без своих прав (нужны все). */
export const fillNeed = (t: Translate, col: CpFillCol, can: (p: PermissionId) => boolean) =>
  needText(t, cpFillMissing(col, can));

/** Почему ячейки контрагента не меняются: «в архиве», «разовый контрагент». */
export const fillNoText = (t: Translate, no: CpFillNo) => t(`cp.params.skip.${no}`);

/** Контрагент глазами общих правил: без платы — у того, кто плату не видит. */
export function fillSubject(r: FillCurrentRow): CpFillSubject {
  return {
    id: r.id,
    archived: r.archived,
    oneOff: r.oneOff,
    start: r.start,
    phone: r.phone,
    head: r.head,
    contact: r.contact,
    note: r.note,
    contractNo: r.contractNo,
    contractDate: r.contractDate,
    feeDay: r.fee?.feeDay ?? 1,
    ...(r.fee
      ? {
          fee: {
            oneOff: r.oneOff,
            start: r.start,
            createdOn: r.fee.createdOn,
            feeDay: r.fee.feeDay,
            // Первый неполный месяц и периоды обслуживания окну не нужны: деньги считает сервер.
            firstMonth: 'full' as const,
            periods: [],
            tariffs: r.fee.tariffs,
            fromStart: r.fee.fromStart,
          },
        }
      : {}),
  };
}

/** Месяц ячейки в виде «11.2026» (прототип `fillMonTxt`). */
const monthCell = (m: YearMonth) => `${m.slice(5)}.${m.slice(0, 4)}`;

/** Серое текущее значение ячейки (прототип `cur`). */
export function fillCurrentText(
  t: Translate,
  col: CpFillCol,
  r: FillCurrentRow,
  o: { pre: boolean; today: IsoDate; codes: readonly PhoneCode[] },
): string {
  const rate = r.fee ? cpFillCurrentRate(r.fee.tariffs, o.today) : null;
  switch (col) {
    case 'fee':
      return rate ? formatSom(rate.amount, 'auto') : '';
    case 'per':
      return rate ? perText(t, rate.period) : '';
    case 'from':
      return r.fee
        ? monthCell(cpFillFromDefault({ ...r.fee, start: r.start }, o.pre, o.today))
        : '';
    case 'fday':
      return r.fee ? String(r.fee.feeDay) : '';
    case 'start':
      return formatDateRu(r.start);
    case 'phone':
      return r.phone ? formatPhone(r.phone, o.codes) : '';
    case 'head':
      return r.head;
    case 'contact':
      return r.contact;
    case 'cno':
      return r.contractNo;
    case 'cdate':
      return r.contractDate ? formatDateRu(r.contractDate) : '';
    case 'note':
      return r.note;
  }
}

/** Сумма ячейки (прототип `parseNum`): «1 250,50», «1250.5»; минус — отдельная причина. */
function feeCell(raw: string): { amount: number } | { err: 'not_number' | 'negative' | 'big' } {
  const s = raw.replace(/[\s\u00a0]/g, '').replace('\u2212', '-');
  if (s.startsWith('-'))
    return importFee(s.slice(1)) === null ? { err: 'not_number' } : { err: 'negative' };
  const amount = importFee(s);
  if (amount === null) return { err: 'not_number' };
  return amount > MONEY_AMOUNT_MAX ? { err: 'big' } : { amount };
}

const TEXT_MAX: Partial<Record<CpFillCol, number>> = {
  head: CONTRACTOR_TEXT_MAX.person,
  contact: CONTRACTOR_TEXT_MAX.person,
  note: CONTRACTOR_TEXT_MAX.note,
  cno: CONTRACTOR_TEXT_MAX.contractNo,
};

/**
 * Разбор строки (прототип `row`): значения, которые уйдут на сервер, и неверные ячейки. Ставка — сумма,
 * периодичность и месяц вместе: без суммы в строке периодичность и месяц неверны; не указанные периодичность
 * и месяц берутся как в окне «Стоимость обслуживания» (текущая ставка, месяц заранее).
 */
export function fillParseRow(
  t: Translate,
  r: FillCurrentRow,
  raw: Partial<Record<CpFillCol, string>>,
  on: ReadonlySet<CpFillCol>,
  o: { pre: boolean; today: IsoDate; codes: readonly PhoneCode[] },
): { values: CpFillValues; err: Partial<Record<CpFillCol, string>> } {
  const values: CpFillValues = {};
  const err: Partial<Record<CpFillCol, string>> = {};
  const cell = (k: CpFillCol) => (on.has(k) && !cpFillNo(k, r) ? (raw[k] ?? '').trim() : '');
  if (r.fee && (cell('fee') || cell('per') || cell('from'))) {
    let amount: number | null = null;
    if (!cell('fee')) err[cell('per') ? 'per' : 'from'] = t('cp.fill.err.need_fee');
    else {
      const x = feeCell(cell('fee'));
      if ('err' in x) err.fee = t(`cp.fill.err.${x.err}`);
      else amount = x.amount;
    }
    let period = cpFillCurrentRate(r.fee.tariffs, o.today)?.period ?? 'M';
    if (cell('per')) {
      const p = cpFillPeriod(cell('per'));
      if (p) period = p;
      else err.per = t('cp.fill.err.period');
    }
    let from = cpFillFromDefault({ ...r.fee, start: r.start }, o.pre, o.today);
    if (cell('from')) {
      const m = cpFillMonth(cell('from'));
      if (m) from = m;
      else err.from = t('cp.fill.err.month');
    }
    if (amount !== null && !err.per && !err.from) values.fee = { amount, period, from };
  }
  if (r.fee && cell('fday')) {
    const d = cpFillDay(cell('fday'));
    if (d === null) err.fday = t('cp.fill.err.day');
    else values.fday = d;
  }
  for (const [k, to] of [
    ['start', 'start'],
    ['cdate', 'contractDate'],
  ] as const) {
    if (!cell(k)) continue;
    const d = cpFillDate(cell(k));
    if (d === null) err[k] = t('cp.fill.err.date');
    else values[to] = d;
  }
  if (cell('phone')) {
    const p = importPhone(cell('phone'), o.codes);
    if ('problem' in p) err.phone = t('cp.fill.err.phone');
    else values.phone = p.phone;
  }
  for (const [k, to] of [
    ['head', 'head'],
    ['contact', 'contact'],
    ['note', 'note'],
    ['cno', 'contractNo'],
  ] as const) {
    if (!cell(k)) continue;
    const text = k === 'cno' ? cell(k).replace(/^№\s*/, '') : cell(k);
    const max = TEXT_MAX[k]!;
    if (text.length > max) err[k] = t('cp.fill.err.long', { n: max });
    else values[to] = text;
  }
  return { values, err };
}

/** Неверная ячейка по правилам домена и по ответу сервера (прототип: подсветка с причиной). */
export function fillErrorText(
  t: Translate,
  e: Pick<CpBulkFillResult['errors'][number], 'code' | 'month' | 'report' | 'date'>,
  preHint: boolean,
): string {
  const month = e.month ? monthLabel(e.month) : '';
  switch (e.code) {
    case 'month_early':
      // Как «Пропускаются» окна «Изменить параметры»: «не раньше октября 2026».
      return t(preHint ? 'cp.fill.err.month_early_pre' : 'cp.fill.err.month_early', {
        month: e.month ? monthLabelGen(e.month) : '',
      });
    case 'future':
      return t('cp.fill.err.future');
    case 'year':
      return t('cp.fill.err.year');
    case 'start_period':
    case 'start_paid':
      return t(`cp.params.skip.${e.code}`, { month });
    case 'start_report':
      return t('cp.params.skip.start_report', {
        name: e.report ?? '',
        date: e.date ? formatDateRu(e.date) : '',
      });
    case 'start_limit':
      return e.date
        ? t('cp.params.skip.start_limit_date', { date: formatDateRu(e.date) })
        : t('cp.params.skip.start_limit', { month });
  }
}

/** Подсказку про галочку «до заведения» видно у контрагента, которому она поможет (прототип). */
const preHintOf = (r: FillCurrentRow, pre: boolean) =>
  !!r.fee &&
  !pre &&
  !r.fee.fromStart &&
  feeStartsEarly({ ...r.fee, oneOff: r.oneOff, start: r.start });

export interface FillState {
  /** Значения строк, которые уйдут на сервер (только строки, где что-то указано). */
  rows: CpBulkFillRow[];
  /** Неверные ячейки: разбор, правила домена и ответ сервера. */
  errors: FillErrors;
  /** Сколько неверных ячеек. */
  bad: number;
  plan: CpFillPlan;
  reasonNeeded: boolean;
}

/**
 * Всё окно по введённому (прототип `chk`): значения строк, неверные ячейки и нужна ли причина. Ответ
 * сервера (`server`, по ключу «контрагент|столбец») держится, пока ячейку не исправят.
 */
export function fillState(
  t: Translate,
  current: readonly FillCurrentRow[],
  raw: FillRaw,
  on: ReadonlySet<CpFillCol>,
  o: {
    pre: boolean;
    today: IsoDate;
    codes: readonly PhoneCode[];
    server: ReadonlyMap<string, string>;
  },
): FillState {
  const errors = new Map<string, Partial<Record<CpFillCol, string>>>();
  const values = new Map<string, CpFillValues>();
  for (const r of current) {
    const p = fillParseRow(t, r, raw[r.id] ?? {}, on, o);
    values.set(r.id, p.values);
    if (Object.keys(p.err).length) errors.set(r.id, p.err);
  }
  const byId = new Map(current.map((r) => [r.id, r]));
  const plan = cpFillPlan(current.map(fillSubject), values, {
    pre: o.pre,
    today: o.today,
    cols: [...on],
  });
  for (const e of plan.errors) {
    const r = byId.get(e.id)!;
    errors.set(e.id, {
      ...errors.get(e.id),
      [e.col]: fillErrorText(t, e, preHintOf(r, o.pre)),
    });
  }
  for (const [key, text] of o.server) {
    const [id, col] = key.split('|') as [string, CpFillCol];
    if (!on.has(col) || !byId.has(id) || errors.get(id)?.[col]) continue;
    errors.set(id, { ...errors.get(id), [col]: text });
  }
  const rows: CpBulkFillRow[] = [];
  for (const r of current) {
    const v = values.get(r.id)!;
    if (!Object.keys(v).length || errors.has(r.id)) continue;
    rows.push({ id: r.id, ...v });
  }
  let bad = 0;
  for (const e of errors.values()) bad += Object.keys(e).length;
  return {
    rows,
    errors,
    bad,
    plan,
    reasonNeeded: cpFillReasonNeeded(plan.change, o.today),
  };
}

/** Ответ сервера с неверными ячейками — тексты по ключу «контрагент|столбец». */
export function fillServerErrors(
  t: Translate,
  current: readonly FillCurrentRow[],
  errors: CpBulkFillResult['errors'],
  pre: boolean,
): Map<string, string> {
  const byId = new Map(current.map((r) => [r.id, r]));
  return new Map(
    errors.map((e) => {
      const r = byId.get(e.id);
      return [`${e.id}|${e.col}`, fillErrorText(t, e, !!r && preHintOf(r, pre))];
    }),
  );
}

/** Строки «было → станет» контрагента (прототип `txt`). */
export function fillLines(
  t: Translate,
  lines: readonly CpBulkFillLine[],
  o: { today: IsoDate; codes: readonly PhoneCode[] },
): string[] {
  const dash = (v: string) => v || '—';
  return lines.map((l) => {
    switch (l.k) {
      case 'tariff': {
        const amount = formatSomWithUnit(l.amount);
        const per = perText(t, l.period);
        if (l.was)
          return t('cp.fill.line.rate_edit', {
            month: monthLabelGen(l.from),
            was: formatSomWithUnit(l.was.amount),
            amount,
            per,
          });
        const text = t('cp.fill.line.rate_new', { amount, per, month: monthLabelGen(l.from) });
        // «(задним числом)» — ставка с прошлого или текущего месяца.
        return l.from <= o.today.slice(0, 7) ? t('cp.params.back_value', { text }) : text;
      }
      case 'fday':
        return t('cp.fill.line.field', {
          label: t('cp.fill.line.fday'),
          from: String(l.from),
          to: String(l.to),
        });
      case 'start':
      case 'contractDate':
        return t('cp.fill.line.field', {
          // В ключах словаря — только строчные буквы.
          label: t(l.k === 'contractDate' ? 'cp.fill.line.contract_date' : 'cp.fill.line.start'),
          from: l.from ? formatDateRu(l.from) : '—',
          to: formatDateRu(l.to),
        });
      case 'phone':
        return t('cp.fill.line.field', {
          label: t('cp.fill.line.phone'),
          from: dash(l.from && formatPhone(l.from, o.codes)),
          to: formatPhone(l.to, o.codes),
        });
      default:
        return t('cp.fill.line.field', {
          label: t(l.k === 'contractNo' ? 'cp.fill.line.contract_no' : `cp.fill.line.${l.k}`),
          from: dash(l.from),
          to: dash(l.to),
        });
    }
  });
}

/** «Пропускаются»: первые 40 (прототип), дальше — «и ещё N». */
export const FILL_SKIPPED_SHOWN = 40;

export function fillSkippedLines(
  t: Translate,
  skipped: CpBulkFillResult['skipped'],
): { lines: string[]; more: number } {
  return {
    lines: skipped.slice(0, FILL_SKIPPED_SHOWN).map((s) =>
      t('cp.fill.skip_line', {
        name: s.name,
        why:
          s.reason === 'same'
            ? t('cp.fill.skip.same')
            : t('cp.fill.skip.no', { why: fillNoText(t, s.reason) }),
      }),
    ),
    more: Math.max(0, skipped.length - FILL_SKIPPED_SHOWN),
  };
}
