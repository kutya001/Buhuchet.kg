import type { IsoDate } from '../common/dates';
import type { Tyiyn } from '../common/money';
import { LAW_BAD_CHARS, LAW_BAD_CHARS_LINES } from './law';

/*
 * Админка → «Справочники платформы» → «Среднемесячная зарплата» (доработки 04.12.2026, ТЗ «Доработки
 * 04.12.2026: взнос ИП за себя — расчёт 6 % от среднемесячной зарплаты в «Сумме к уплате»», П5; прототип
 * v192 admin/avg-wage.js: awDlg, awRateDlg, DX.smz). Записи среднемесячной зарплаты района или города с
 * датой действия и ставка взноса ИП за себя — база строки «Взнос ИП за себя» (`reports/ip-self.ts`).
 */

/** Ключ записи и ставки: латиница, цифры и дефис (прототип DX.smz: `^[a-z0-9-]+$`). */
export const AVG_WAGE_KEY_RE = /^[a-z0-9-]{1,60}$/;

/** Пределы длины — как проверки базы (миграция 0185). */
export const AVG_WAGE_LIMITS = {
  place: 200,
  region: 200,
  source: 1000,
  note: 2000,
  basis: 500,
  /** УГНС у одной записи. */
  offices: 50,
} as const;

/** Наибольшая сумма записи, сомы: 12 знаков — с запасом для зарплаты и в пределах `bigint` тыйынов. */
export const AVG_WAGE_MAX_SOM = 999_999_999;

/** Запись среднемесячной зарплаты в Админке и в файле. */
export interface AvgWageValue {
  key: string;
  place: string;
  region: string;
  /** Коды УГНС; пусто — запись справочная (город без своего УГНС). */
  offices: readonly string[];
  /** «Действует с». */
  from: IsoDate;
  /** Целые сомы в тыйынах; null — значения ещё нет. */
  amount: Tyiyn | null;
  /**
   * «Полная средняя» — для зарплаты сотрудников фирм в «Учёте» (v229, Т1); на взнос ИП не влияет. null — как
   * сумма; поля нет (прежний файл, старая страница) — сохранённое значение остаётся.
   */
  fullAmount?: Tyiyn | null;
  source: string;
  note: string;
  verify: boolean;
  active: boolean;
}

/** Ставка взноса ИП за себя в Админке. */
export interface IpSelfRateValue {
  key: string;
  from: IsoDate;
  /** Проценты, до сотых. */
  rate: number;
  /** «Основание». */
  basis: string;
  note: string;
  verify: boolean;
}

export type AvgWageField =
  'place' | 'region' | 'from' | 'amount' | 'fullAmount' | 'source' | 'note' | 'offices';
/**
 * Что не так: `required` — пусто, `date` — не дата, `dup` — с этой даты уже есть запись с теми же УГНС,
 * `amount` — сумма не больше 0 или слишком большая, `chars` — управляющие знаки, `long` — длиннее предела,
 * `office` — УГНС нет в справочнике.
 */
export type AvgWageProblem = 'required' | 'date' | 'dup' | 'amount' | 'chars' | 'long' | 'office';

export type IpSelfRateField = 'from' | 'rate' | 'basis' | 'note';
/** `dup` — с этой даты ставка уже есть, `rate` — не число от 0 до 100. */
export type IpSelfRateProblem = 'required' | 'date' | 'dup' | 'rate' | 'chars' | 'long';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Дата `YYYY-MM-DD`, которая есть в календаре. */
export function avgWageDateValid(date: string): boolean {
  if (!ISO_DATE_RE.test(date)) return false;
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

const textProblem = (value: string, max: number, lines = false): 'chars' | 'long' | null =>
  (lines ? LAW_BAD_CHARS_LINES : LAW_BAD_CHARS).test(value)
    ? 'chars'
    : value.length > max
      ? 'long'
      : null;

/**
 * Запись, с которой совпадает дата и хоть один УГНС (прототип awDlg и DX.smz.check: «С этой даты уже есть
 * запись «…» с теми же УГНС»); `key` — своя запись не считается.
 */
export function avgWageDuplicate<T extends Pick<AvgWageValue, 'key' | 'from' | 'offices'>>(
  value: Pick<AvgWageValue, 'key' | 'from' | 'offices'>,
  all: readonly T[],
): T | undefined {
  return all.find(
    (x) =>
      x.key !== value.key &&
      x.from === value.from &&
      x.offices.some((o) => value.offices.includes(o)),
  );
}

/**
 * Проверка записи перед сохранением (прототип awDlg «Сохранить»): район или город, дата, сумма больше 0
 * или пусто, повтор даты с общим УГНС; сверх прототипа — управляющие знаки, длина и УГНС из справочника
 * (те же проверки делает база).
 */
export function avgWageProblems(
  value: AvgWageValue,
  ctx: {
    all: readonly Pick<AvgWageValue, 'key' | 'from' | 'offices'>[];
    offices: ReadonlySet<string>;
  },
): Partial<Record<AvgWageField, AvgWageProblem>> {
  const out: Partial<Record<AvgWageField, AvgWageProblem>> = {};
  const set = (f: AvgWageField, p: AvgWageProblem | null) => {
    if (p && !out[f]) out[f] = p;
  };
  set('place', value.place.trim() ? textProblem(value.place, AVG_WAGE_LIMITS.place) : 'required');
  set('region', textProblem(value.region, AVG_WAGE_LIMITS.region));
  set(
    'from',
    !value.from
      ? 'required'
      : !avgWageDateValid(value.from)
        ? 'date'
        : avgWageDuplicate(value, ctx.all)
          ? 'dup'
          : null,
  );
  for (const field of ['amount', 'fullAmount'] as const) {
    const v = value[field] ?? null;
    if (
      v !== null &&
      (!Number.isInteger(v) || v <= 0 || v % 100 !== 0 || v > AVG_WAGE_MAX_SOM * 100)
    ) {
      set(field, 'amount');
    }
  }
  set('source', textProblem(value.source, AVG_WAGE_LIMITS.source, true));
  set('note', textProblem(value.note, AVG_WAGE_LIMITS.note, true));
  if (value.offices.length > AVG_WAGE_LIMITS.offices) set('offices', 'long');
  if (value.offices.some((o) => !ctx.offices.has(o))) set('offices', 'office');
  return out;
}

/** Ставка: число от 0 до 100, не больше двух знаков после запятой — округляется (прототип awRateDlg). */
export const ipSelfRateRound = (n: number) => Math.round(n * 100) / 100;

/** Проверка ставки (прототип awRateDlg): дата, одна ставка на дату, ставка от 0 до 100. */
export function ipSelfRateProblems(
  value: IpSelfRateValue,
  all: readonly Pick<IpSelfRateValue, 'key' | 'from'>[],
): Partial<Record<IpSelfRateField, IpSelfRateProblem>> {
  const out: Partial<Record<IpSelfRateField, IpSelfRateProblem>> = {};
  const set = (f: IpSelfRateField, p: IpSelfRateProblem | null) => {
    if (p && !out[f]) out[f] = p;
  };
  set(
    'from',
    !value.from
      ? 'required'
      : !avgWageDateValid(value.from)
        ? 'date'
        : all.some((x) => x.key !== value.key && x.from === value.from)
          ? 'dup'
          : null,
  );
  if (!Number.isFinite(value.rate) || value.rate <= 0 || value.rate > 100) set('rate', 'rate');
  set('basis', textProblem(value.basis, AVG_WAGE_LIMITS.basis));
  set('note', textProblem(value.note, AVG_WAGE_LIMITS.note, true));
  return out;
}

/** Ставка словами: «6», «6,5» (прототип awPct). */
export const ipSelfRateText = (rate: number) => String(rate).replace('.', ',');

/**
 * Предупреждения вкладки (прототип renderAvgWage): сколько действующих записей без суммы и нет ли записей
 * с 1 января следующего года, когда уже 1 ноября или позже (значения публикуются до 1 ноября).
 */
export function avgWageWarnings(
  items: readonly Pick<AvgWageValue, 'from' | 'amount' | 'active'>[],
  today: IsoDate,
): { empty: number; nextYear: IsoDate | null } {
  const ny = `${Number(today.slice(0, 4)) + 1}-01-01`;
  return {
    empty: items.filter((x) => x.active && x.amount === null).length,
    nextYear: today.slice(5) >= '11-01' && !items.some((x) => x.from === ny) ? ny : null,
  };
}

/** Ставка, которая действует сегодня (прототип: последняя с «Действует с» не позже сегодня). */
export function ipSelfRateCurrent<T extends Pick<IpSelfRateValue, 'from'>>(
  rates: readonly T[],
  today: IsoDate,
): T | undefined {
  let best: T | undefined;
  for (const r of rates) if (r.from <= today && (!best || r.from > best.from)) best = r;
  return best;
}
