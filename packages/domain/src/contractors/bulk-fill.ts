import type { IsoDate } from '../common/dates';
import type { Tyiyn } from '../common/money';
import { monthOf, type YearMonth } from '../common/months';
import { feeFirstMonth, feeStartsEarly } from '../fees/charges';
import type { FeeChange } from '../fees/impact';
import type { Tariff } from '../fees/tariffs';
import type { PermissionId } from '../roles/permissions';
import type { CpFeeSubject } from './bulk-fee-params';
import type { TariffPeriod } from './rules';
import { START_DATE_MIN, startDateProblem, type StartDateFacts } from './start-date';

/*
 * «Заполнить по списку» у выбранных контрагентов (доработки 10.12.2026, параметры оплаты, блок 1, пункт 3;
 * прототип v202 `cpFillDlg` в modules/cp-fill.js): таблица как в Excel — строка контрагент, столбец параметр,
 * у каждого контрагента своё значение; пустая ячейка — «не менять». Разбор ячеек, что изменится, что
 * пропускается и что неверно — одни правила у окна и у сервера. Деньги каждого контрагента считает общий
 * `feeImpact` по правкам `cpFillFeeChanges`.
 */

/** Столбцы таблицы в порядке прототипа `FILL_COLS`. */
export const CP_FILL_COLS = [
  'fee',
  'per',
  'from',
  'fday',
  'start',
  'phone',
  'head',
  'contact',
  'cno',
  'cdate',
  'note',
] as const;
export type CpFillCol = (typeof CP_FILL_COLS)[number];

/** Столбцы, включённые заранее (прототип: «Стоимость обслуживания, сом» и «Действует с месяца»). */
export const CP_FILL_ON: readonly CpFillCol[] = ['fee', 'from'];

/**
 * Столбцы оплаты: есть только у того, кто видит плату за обслуживание при включённой «Плате за
 * обслуживание» (прототип `fee = feat('fee') && can('fee')`); у разового и архивного не меняются.
 */
export const CP_FILL_PAY: readonly CpFillCol[] = ['fee', 'per', 'from', 'fday'];

/** Столбцы ставки: сумма, периодичность и месяц — одна правка журнала тарифов. */
export const CP_FILL_RATE: readonly CpFillCol[] = ['fee', 'per', 'from'];

/** Собственные права столбца (прототип `perm`): нужны все. */
export const CP_FILL_RULES: Record<CpFillCol, readonly PermissionId[]> = {
  fee: ['fee', 'tariff'],
  per: ['fee', 'tariff'],
  from: ['fee', 'tariff'],
  fday: ['createCp', 'fee'],
  start: ['createCp'],
  phone: ['createCp'],
  head: ['createCp'],
  contact: ['createCp'],
  cno: ['createCp'],
  cdate: ['createCp'],
  note: ['createCp'],
};

/** Есть ли столбец в окне: столбцов оплаты нет без «Видеть плату за обслуживание» или без функции. */
export const cpFillShown = (col: CpFillCol, feeSeen: boolean): boolean =>
  feeSeen || !CP_FILL_PAY.includes(col);

/** Каких прав не хватает для столбца: пусто — можно заполнять. */
export const cpFillMissing = (col: CpFillCol, can: (p: PermissionId) => boolean): PermissionId[] =>
  CP_FILL_RULES[col].filter((p) => !can(p));

/** Почему ячейка не меняется у этого контрагента (прототип `no`): в архиве или разовый. */
export type CpFillNo = 'archived' | 'one_off';

export function cpFillNo(
  col: CpFillCol,
  c: { archived: boolean; oneOff: boolean },
): CpFillNo | null {
  if (c.archived) return 'archived';
  if (c.oneOff && (CP_FILL_PAY.includes(col) || col === 'start')) return 'one_off';
  return null;
}

// ─── Разбор ячеек (прототип `fillMon`, `fillDate`, `parseNum`, периодичность) ───

const MONTH_STEMS = [
  'янв',
  'фев',
  'мар',
  'апр',
  'май',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек',
];
const two = (n: number) => String(n).padStart(2, '0');

/** Месяц из ячейки: «11.2026», «11/2026», «2026-11», «ноябрь 2026»; null — не месяц. */
export function cpFillMonth(raw: string): YearMonth | null {
  const t = raw.trim().toLowerCase();
  let m = /^(\d{1,2})[./-](\d{4})$/.exec(t);
  if (m) return +m[1]! >= 1 && +m[1]! <= 12 ? `${m[2]}-${two(+m[1]!)}` : null;
  m = /^(\d{4})-(\d{1,2})$/.exec(t);
  if (m) return +m[2]! >= 1 && +m[2]! <= 12 ? `${m[1]}-${two(+m[2]!)}` : null;
  m = /^([а-яё]+)\s+(\d{4})$/.exec(t);
  if (!m) return null;
  // По трём первым буквам, как в прототипе; «мая» — тоже май.
  const stem = m[1]!.slice(0, 3);
  const i = MONTH_STEMS.indexOf(stem === 'мая' ? 'май' : stem);
  return i >= 0 ? `${m[2]}-${two(i + 1)}` : null;
}

/** Дата из ячейки: «12.11.2026» или «2026-11-12»; null — не дата или такой даты нет. */
export function cpFillDate(raw: string): IsoDate | null {
  const t = raw.trim();
  let d: string | null = null;
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(t);
  if (m) d = `${m[3]}-${two(+m[2]!)}-${two(+m[1]!)}`;
  else if (/^\d{4}-\d{2}-\d{2}$/.test(t)) d = t;
  if (!d) return null;
  const x = new Date(`${d}T00:00:00Z`);
  return Number.isNaN(x.getTime()) || x.toISOString().slice(0, 10) !== d ? null : d;
}

/** Периодичность из ячейки: «в месяц», «месяц», «м» — в месяц; «в год», «год», «г» — в год. */
export function cpFillPeriod(raw: string): TariffPeriod | null {
  const p = raw.trim().toLowerCase();
  if (/^(в\s*)?(м|мес|месяц|m)$/.test(p)) return 'M';
  if (/^(в\s*)?(г|год|y)$/.test(p)) return 'Y';
  return null;
}

/** День оплаты из ячейки: целое 1–28 (как в карточке). */
export function cpFillDay(raw: string): number | null {
  const t = raw.trim();
  if (!/^\d{1,2}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 28 ? n : null;
}

// ─── Значения строки и план ───

/** Ставка строки: сумма, периодичность и месяц уже разобраны и подставлены (`cpFillRate`). */
export interface CpFillRate {
  amount: Tyiyn;
  period: TariffPeriod;
  from: YearMonth;
}

/** Значения строки, которые окно отправляет: не указано — «не менять». Суммы — тыйыны. */
export interface CpFillValues {
  fee?: CpFillRate;
  fday?: number;
  start?: IsoDate;
  /** Телефон в виде +996…: код страны и цифры. */
  phone?: string;
  head?: string;
  contact?: string;
  note?: string;
  contractNo?: string;
  contractDate?: IsoDate;
}

/** Контрагент глазами окна: текущие значения; плата — у того, кто видит плату за обслуживание. */
export interface CpFillSubject {
  id: string;
  archived: boolean;
  oneOff: boolean;
  start: IsoDate;
  phone: string;
  head: string;
  contact: string;
  note: string;
  contractNo: string;
  contractDate: IsoDate | null;
  feeDay: number;
  fee?: CpFeeSubject;
  /** Что мешает новой дате начала — когда она меняется. */
  startFacts?: StartDateFacts | null;
}

/**
 * Ставка, которая действует в текущем месяце (прототип `curTariff`): последняя с месяцем не позже текущего,
 * иначе ближайшая будущая; null — ставок нет.
 */
export function cpFillCurrentRate(tariffs: readonly Tariff[], today: IsoDate): Tariff | null {
  const now = monthOf(today);
  const sorted = [...tariffs].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  return sorted.filter((t) => t.from <= now).at(-1) ?? sorted[0] ?? null;
}

/**
 * Месяц заранее (прототип `fillFrom0`), как в окне «Стоимость обслуживания» из списка: без ставки — первый
 * месяц начислений (с галочкой «до заведения» — месяц начала), со ставкой — текущий.
 */
export function cpFillFromDefault(
  f: Pick<CpFeeSubject, 'tariffs' | 'start' | 'createdOn' | 'fromStart'>,
  pre: boolean,
  today: IsoDate,
): YearMonth {
  return f.tariffs.length ? monthOf(today) : feeFirstMonth(f, pre || !!f.fromStart);
}

/** Галочка «Начислить и за месяцы до заведения» ставится этому контрагенту. */
export const cpFillPre = (pre: boolean, f: CpFeeSubject): boolean =>
  pre && feeStartsEarly(f) && !f.fromStart;

/** Что меняется у контрагента: «было → станет» каждого поля, ставка — с прежней записью месяца. */
export interface CpFillChange {
  tariff?: CpFillRate & { was: Tariff | null; pre: boolean };
  fday?: { from: number; to: number };
  start?: { from: IsoDate; to: IsoDate };
  phone?: { from: string; to: string };
  head?: { from: string; to: string };
  contact?: { from: string; to: string };
  note?: { from: string; to: string };
  contractNo?: { from: string; to: string };
  contractDate?: { from: IsoDate | null; to: IsoDate };
}

/** Неверное значение ячейки (прототип: подсветка с причиной, «Далее» недоступно). */
export type CpFillError =
  | { id: string; col: 'from'; code: 'month_early'; month: YearMonth }
  | { id: string; col: 'start' | 'cdate'; code: 'future' }
  | { id: string; col: 'start'; code: 'year' }
  | { id: string; col: 'start'; code: 'start_period' | 'start_paid'; month: YearMonth }
  | { id: string; col: 'start'; code: 'start_report'; report: string; date: IsoDate };

/** Пропуск строки: в архиве, разовый (ячейки его не меняют) или пустые ячейки и значения уже такие. */
export interface CpFillSkip {
  id: string;
  reason: 'archived' | 'one_off' | 'same';
}

export interface CpFillPlan {
  /** Кому что меняется — в порядке выбранных. */
  change: Map<string, CpFillChange>;
  skipped: CpFillSkip[];
  errors: CpFillError[];
}

const TEXT_FIELDS = ['phone', 'head', 'contact', 'note', 'contractNo'] as const;

/** Столбцы, которые заполнены в строке (для причины пропуска «в архиве» и «разовый»). */
function filledCols(v: CpFillValues): CpFillCol[] {
  const out: CpFillCol[] = [];
  if (v.fee) out.push('fee');
  if (v.fday !== undefined) out.push('fday');
  if (v.start !== undefined) out.push('start');
  if (v.phone !== undefined) out.push('phone');
  if (v.head !== undefined) out.push('head');
  if (v.contact !== undefined) out.push('contact');
  if (v.contractNo !== undefined) out.push('cno');
  if (v.contractDate !== undefined) out.push('cdate');
  if (v.note !== undefined) out.push('note');
  return out;
}

/**
 * План окна (прототип `row`, шаг 2): у каждого контрагента — что меняется, что неверно и кто пропускается.
 * Ячейки, которые у контрагента не меняются (архив, разовый), не считаются; значение, равное текущему, — не
 * изменение. Ставка на месяц, где она уже есть, — правка этой записи (блок 2, пункт 5).
 */
export function cpFillPlan(
  subjects: readonly CpFillSubject[],
  rows: ReadonlyMap<string, CpFillValues>,
  o: {
    pre: boolean;
    today: IsoDate;
    /**
     * Столбцы, включённые в окне (прототип `cols()`): по ним — причина пропуска «в архиве» и «разовый»; без
     * них — по заполненным ячейкам.
     */
    cols?: readonly CpFillCol[];
  },
): CpFillPlan {
  const change = new Map<string, CpFillChange>();
  const skipped: CpFillSkip[] = [];
  const errors: CpFillError[] = [];
  for (const s of subjects) {
    const v = rows.get(s.id) ?? {};
    const ch: CpFillChange = {};
    const pay = !s.archived && !s.oneOff;
    if (v.fee && pay && s.fee) {
      const f = s.fee;
      const pre = cpFillPre(o.pre, f);
      const min = feeFirstMonth(f, pre || !!f.fromStart);
      if (v.fee.from < min) errors.push({ id: s.id, col: 'from', code: 'month_early', month: min });
      else {
        const was = f.tariffs.find((t) => t.from === v.fee!.from) ?? null;
        // Та же ставка на тот же месяц — не изменение и с галочкой «до заведения» (прототип `row`: галочка
        // ставится только вместе с изменением ставки).
        const same = was && was.amount === v.fee.amount && was.period === v.fee.period;
        if (!same) ch.tariff = { ...v.fee, was, pre };
      }
    }
    if (v.fday !== undefined && pay && v.fday !== s.feeDay)
      ch.fday = { from: s.feeDay, to: v.fday };
    if (v.start !== undefined && pay) {
      const e = startError(s, v.start, o.today);
      if (e) errors.push(e);
      else if (v.start !== s.start) ch.start = { from: s.start, to: v.start };
    }
    if (!s.archived) {
      for (const k of TEXT_FIELDS) {
        const to = v[k];
        if (to !== undefined && to !== s[k]) ch[k] = { from: s[k], to };
      }
      if (v.contractDate !== undefined) {
        if (v.contractDate > o.today) errors.push({ id: s.id, col: 'cdate', code: 'future' });
        else if (v.contractDate !== s.contractDate)
          ch.contractDate = { from: s.contractDate, to: v.contractDate };
      }
    }
    if (Object.keys(ch).length) {
      change.set(s.id, ch);
      continue;
    }
    if (errors.some((e) => e.id === s.id)) continue;
    const cols = o.cols ?? filledCols(v);
    const no = cols.length && cols.every((c) => cpFillNo(c, s)) ? cpFillNo(cols[0]!, s) : null;
    skipped.push({ id: s.id, reason: no ?? 'same' });
  }
  return { change, skipped, errors };
}

/** Новая дата начала (прототип `cpStartWhy`): не позже сегодня, не раньше 2000 года, правила изменения даты. */
function startError(s: CpFillSubject, date: IsoDate, today: IsoDate): CpFillError | null {
  if (date > today) return { id: s.id, col: 'start', code: 'future' };
  if (date < START_DATE_MIN) return { id: s.id, col: 'start', code: 'year' };
  if (date === s.start || !s.startFacts) return null;
  const p = startDateProblem(date, s.startFacts);
  if (!p || p.code === 'future' || p.code === 'year') return null;
  if (p.code === 'report')
    return { id: s.id, col: 'start', code: 'start_report', report: p.name, date: p.date };
  return {
    id: s.id,
    col: 'start',
    code: p.code === 'period' ? 'start_period' : 'start_paid',
    month: p.month,
  };
}

/**
 * Причина обязательна (прототип `needWhy`): меняется дата начала или ставка с прошлого либо текущего месяца
 * (или уже внесённая ставка месяца).
 */
export function cpFillReasonNeeded(
  change: ReadonlyMap<string, CpFillChange>,
  today: IsoDate,
): boolean {
  const now = monthOf(today);
  return [...change.values()].some(
    (c) => !!c.start || (!!c.tariff && (c.tariff.from <= now || c.tariff.was !== null)),
  );
}

/** Меняет ли правка начисления (прототип `money`): ставка или дата начала. */
export const cpFillMoney = (c: CpFillChange): boolean => !!c.tariff || !!c.start;

/** Правки платы контрагента (прототип `mut`) — для `feeImpact`. */
export function cpFillFeeChanges(c: CpFillChange): FeeChange[] {
  const out: FeeChange[] = [];
  if (c.start) out.push({ type: 'start', date: c.start.to });
  if (c.tariff) {
    const { amount, period, from, pre } = c.tariff;
    out.push({ type: 'tariff', amount, period, from, ...(pre ? { fromStart: true } : {}) });
  }
  return out;
}

/** Строк в окне — не больше, чем принимает «Изменить параметры». */
export const CP_FILL_MAX = 500;
