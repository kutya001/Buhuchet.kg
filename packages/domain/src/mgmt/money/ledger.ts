import { addDays, diffDays, type IsoDate } from '../../common/dates';
import type { Tyiyn } from '../../common/money';
import type { FirmMoveKind } from '../constants';
import { lastDayOf, monthOf, type YearMonth } from '../../common/months';

/*
 * Движение денег фирмы (ТЗ «Доработки 01.01.2027», П2, И1, И2; прототип modules/mgmt-core.js —
 * `maLedger`, `maBal`, `maMoney`; modules/mgmt-main.js — `maInc`, `maOut`, `maOpRows`, `maOpKind`,
 * `maLine`). Строка — деньги на одном счёте: приход с плюсом, уход с минусом; перевод — две строки.
 */

/** Знак движения на счёте; у перевода со счёта «Откуда» — минус. */
export const firmMoveSign = (kind: FirmMoveKind): 1 | -1 =>
  kind === 'tr' || kind === 'own-' || kind === 'loan-' ? -1 : 1;

export const FIRM_CASH = 'cash';
export const FIRM_OWNER = 'owner';
/** «Без счёта»: оплата услуги или проекта, у которой не указано, куда поступили деньги. */
export const FIRM_NO_ACCOUNT = '';

/** Что считать в балансах и итогах: счёт — ключ (`cash`, `owner`, id счёта организации). */
export interface FirmMoney {
  date: IsoDate;
  account: string;
  /** Со знаком. */
  sum: Tyiyn;
  /** `fee`, `svc`, `proj`, вид движения или `exp:<статья>`. */
  group: string;
}

/** Доход и расход — только движение с клиентами, поставщиками, людьми и государством. */
export const isFirmIncome = (x: Pick<FirmMoney, 'group'>): boolean =>
  x.group === 'fee' || x.group === 'svc' || x.group === 'proj' || x.group === 'inc';
export const isFirmExpense = (x: Pick<FirmMoney, 'group'>): boolean => x.group.startsWith('exp:');

export const FIRM_OP_KINDS = ['in', 'out', 'tr'] as const;
export type FirmOpKind = (typeof FIRM_OP_KINDS)[number];
export const firmOpKind = (x: Pick<FirmMoney, 'group' | 'sum'>): FirmOpKind =>
  x.group === 'tr' ? 'tr' : x.sum > 0 ? 'in' : 'out';

/** В «Операциях» перевод — одна строка «откуда → куда»: остаётся та, что с минусом. */
export const firmOpRows = <T extends FirmMoney>(rows: readonly T[]): T[] =>
  rows.filter((x) => x.group !== 'tr' || x.sum < 0);

/** «Статистика» операций: переводы в суммы не входят. */
export function firmOpTotals(rows: readonly FirmMoney[]) {
  const t = { in: 0, out: 0, net: 0, inCount: 0, outCount: 0, moves: 0, moved: 0 };
  for (const x of rows) {
    const kind = firmOpKind(x);
    if (kind === 'tr') {
      t.moves += 1;
      t.moved += Math.abs(x.sum);
    } else if (kind === 'in') {
      t.in += x.sum;
      t.inCount += 1;
    } else {
      t.out -= x.sum;
      t.outCount += 1;
    }
  }
  t.net = t.in - t.out;
  return t;
}

/** Остаток счёта: на дату начала плюс движение (по `till` включительно). */
export function firmBalance(
  opening: Tyiyn,
  rows: readonly FirmMoney[],
  account: string,
  till?: IsoDate,
): Tyiyn {
  let sum = opening;
  for (const x of rows) if (x.account === account && (!till || x.date <= till)) sum += x.sum;
  return sum;
}

/** Пришло и ушло на счёт за месяц (вместе с переводами между своими счетами). */
export function firmAccountMonth(
  rows: readonly FirmMoney[],
  account: string,
  month: YearMonth,
): { in: Tyiyn; out: Tyiyn } {
  const r = { in: 0, out: 0 };
  for (const x of rows)
    if (x.account === account && monthOf(x.date) === month) {
      if (x.sum > 0) r.in += x.sum;
      else r.out -= x.sum;
    }
  return r;
}

/** Окно счёта: остаток на начало и конец каждого месяца, новые месяцы первыми. */
export function firmAccountMonths(
  opening: Tyiyn,
  rows: readonly FirmMoney[],
  account: string,
  months: readonly YearMonth[],
) {
  return [...months].reverse().map((month) => ({
    month,
    start: firmBalance(opening, rows, account, addDays(`${month}-01`, -1)),
    ...firmAccountMonth(rows, account, month),
    end: firmBalance(opening, rows, account, lastDayOf(month)),
  }));
}

/** Доходы и расходы фирмы по месяцам — столбики «Главного». */
export function firmIncomeExpense(rows: readonly FirmMoney[], months: readonly YearMonth[]) {
  return months.map((month) => {
    let income = 0;
    let expense = 0;
    for (const x of rows) {
      if (monthOf(x.date) !== month) continue;
      if (isFirmIncome(x)) income += x.sum;
      else if (isFirmExpense(x)) expense -= x.sum;
    }
    // Прототип берёт сумму без знака: месяц, где возвратов больше, чем оплат, тоже виден столбиком.
    return { month, income: Math.abs(income), expense: Math.abs(expense) };
  });
}

/** Сколько дней показывает линия остатка и сколько дней учёта для неё нужно. */
const LINE_DAYS = 60;
const LINE_MIN_DAYS = 5;

/** Остаток счёта по дням за 60 дней, не раньше начала учёта; дней мало — пусто. */
export function firmBalanceLine(
  opening: Tyiyn,
  rows: readonly FirmMoney[],
  account: string,
  o: { today: IsoDate; startsOn: IsoDate },
): Tyiyn[] {
  const from =
    addDays(o.today, -LINE_DAYS) < o.startsOn ? o.startsOn : addDays(o.today, -LINE_DAYS);
  const n = diffDays(o.today, from);
  if (n < LINE_MIN_DAYS) return [];
  const byDay = new Map<IsoDate, Tyiyn>();
  for (const x of rows)
    if (x.account === account && x.date >= from)
      byDay.set(x.date, (byDay.get(x.date) ?? 0) + x.sum);
  let balance = firmBalance(opening, rows, account, addDays(from, -1));
  return Array.from({ length: n + 1 }, (_, i) => {
    balance += byDay.get(addDays(from, i)) ?? 0;
    return balance;
  });
}

/** «Сверить»: разница = по банку − (по учёту + деньги клиентов на этом счёте). Сама не исправляется. */
export const firmReconcileDiff = (bank: Tyiyn, book: Tyiyn, clients: Tyiyn): Tyiyn =>
  bank - book - clients;

/**
 * Деньги клиентов на налоги: на счёте организации и у сотрудников (прототип `maClient`). У сотрудника
 * меньше нуля не бывает: минус одного не уменьшает чужие деньги у другого.
 */
export const firmClientMoney = (org: Tyiyn, staff: readonly Tyiyn[]) => ({
  org,
  staff: staff.reduce((a, x) => a + Math.max(0, x), 0),
});

/** Ключ словаря с названием движения: «+» и «−» в ключах не бывает. */
export const firmMoveTextKey = (kind: FirmMoveKind) =>
  `ma.mv.${kind.replace('+', '_in').replace('-', '_out')}` as
    | 'ma.mv.tr'
    | 'ma.mv.own_in'
    | 'ma.mv.own_out'
    | 'ma.mv.loan_in'
    | 'ma.mv.loan_out'
    | 'ma.mv.inc';
