import type { IsoDate } from '../common/dates';
import type { Tyiyn } from '../common/money';
import { addMonths, monthDay, monthOf, type YearMonth } from '../common/months';
import type { FirstMonthMode, TariffPeriod } from '../contractors/rules';
import {
  contractorFees,
  feeCharge,
  feeDue,
  feeMonths,
  paidByMonth,
  type FeeContractor,
  type FeeLate,
  type FeeMonthMark,
  type FeePayment,
} from './charges';
import type { Tariff } from './tariffs';

/*
 * Общий расчёт «Что изменится» для всех окон платы за обслуживание (доработки 10.12.2026, параметры оплаты,
 * блок 2, пункты 2, 4, 6; блок 3; блок 4, пункт 2 — этап 0; прототип v202 modules/fee-month.js `feeImpact`,
 * `feeMarkLate`, `feeNextPay`, `feeTot`). Окно описывает правку (`FeeChange`), расчёт применяет её к копии
 * контрагента и сравнивает начисления, долг и аванс до и после. Начисления по-прежнему не хранятся:
 * записываются только ставка, отметки месяцев, галочка и срок досчитанных сумм. Все суммы — тыйыны.
 */

/** Правка платы за обслуживание, которую показывает «Что изменится» и потом записывает сервер. */
export type FeeChange =
  /** Новая ставка с месяца `from` или правка той, что уже есть на этот месяц (блок 2, пункты 1, 5). */
  | {
      type: 'tariff';
      amount: Tyiyn;
      period: TariffPeriod;
      from: YearMonth;
      /** Галочка «Начислить и за месяцы до заведения в программе» (блок 2, пункт 3). */
      fromStart?: boolean;
    }
  /**
   * «Изменить ставку»: запись журнала, действующая с месяца `was`, получает сумму, периодичность и месяц
   * (прототип v86 и v202 `tariffEditDlg`).
   */
  | { type: 'tariffEdit'; was: YearMonth; amount: Tyiyn; period: TariffPeriod; from: YearMonth }
  /** Убрать ставку месяца `from`: отмена изменения, которое внёс ИИ (версия 222, П3). */
  | { type: 'tariffDrop'; from: YearMonth }
  /** Поставить или снять галочку «Начислить и за месяцы до заведения в программе». */
  | { type: 'fromStart'; on: boolean }
  /** «Без обслуживания в этом месяце» и «Вернуть обслуживание за этот месяц» (блок 3, пункт 1). */
  | { type: 'off'; month: YearMonth; on: boolean }
  /** «Своя сумма за этот месяц»; null — «Вернуть сумму по ставке» (блок 3, пункт 2). */
  | { type: 'own'; month: YearMonth; amount: Tyiyn | null }
  /** Дата начала обслуживания (блок 2, пункт 7). */
  | { type: 'start'; date: IsoDate }
  /** Первый неполный месяц (блок 1, пункт 4). */
  | { type: 'firstMonth'; mode: FirstMonthMode };

/** Ставка на месяц: та, что действует с этого месяца, если она уже есть в журнале (блок 2, пункт 5). */
export const tariffFrom = <T extends Tariff>(tariffs: readonly T[], from: YearMonth): T | null =>
  tariffs.find((t) => t.from === from) ?? null;

/**
 * Применить правки к копии контрагента (прототип v202 `feeClone` + `mut`). Месяц без обслуживания снимает
 * свою сумму этого месяца; сдвиг даты начала двигает начало первого периода обслуживания, если оно совпадало
 * с прежним месяцем начала (прототип `feeStartMut`, как «Изменить дату начала»).
 */
export function applyFeeChanges<C extends FeeContractor>(c: C, changes: readonly FeeChange[]): C {
  let tariffs: Tariff[] = c.tariffs.map((t) => ({ ...t }));
  let marks: FeeMonthMark[] = [...(c.marks ?? [])];
  let periods = c.periods.map((p) => ({ ...p }));
  let { start, firstMonth } = c;
  let fromStart = c.fromStart ?? false;
  const unmark = (month: YearMonth) => (marks = marks.filter((m) => m.month !== month));
  for (const ch of changes) {
    switch (ch.type) {
      case 'tariff': {
        const t: Tariff = { amount: ch.amount, period: ch.period, from: ch.from };
        tariffs = [...tariffs.filter((x) => x.from !== ch.from), t];
        if (ch.fromStart !== undefined) fromStart = ch.fromStart;
        break;
      }
      case 'tariffEdit': {
        const t: Tariff = { amount: ch.amount, period: ch.period, from: ch.from };
        tariffs = [...tariffs.filter((x) => x.from !== ch.was && x.from !== ch.from), t];
        break;
      }
      case 'tariffDrop':
        tariffs = tariffs.filter((x) => x.from !== ch.from);
        break;
      case 'fromStart':
        fromStart = ch.on;
        break;
      case 'off':
        // Поставить — вместо своей суммы; снять — только «Без обслуживания», своя сумма остаётся
        // (прототип v202 `feeOffApply`).
        if (ch.on) {
          unmark(ch.month);
          marks.push({ month: ch.month, kind: 'off' });
        } else marks = marks.filter((m) => !(m.month === ch.month && m.kind === 'off'));
        break;
      case 'own':
        if (marks.some((m) => m.month === ch.month && m.kind === 'off')) break;
        unmark(ch.month);
        if (ch.amount !== null) marks.push({ month: ch.month, kind: 'own', amount: ch.amount });
        break;
      case 'start': {
        const was = monthOf(start);
        start = ch.date;
        periods = periods.map((p, i) =>
          i === 0 && p.from === was ? { ...p, from: monthOf(ch.date) } : p,
        );
        break;
      }
      case 'firstMonth':
        firstMonth = ch.mode;
        break;
    }
  }
  return { ...c, tariffs, marks, periods, start, firstMonth, fromStart };
}

/**
 * Ближайший «День оплаты обслуживания» после дня изменения (блок 2, пункт 6; прототип v202 `feeNextPay`):
 * в этом месяце, если он ещё впереди, иначе в следующем.
 */
export function feeNextPayDay(feeDay: number, today: IsoDate): IsoDate {
  const day = Math.min(28, Math.max(1, feeDay || 1));
  const here = monthDay(monthOf(today), day);
  return here > today ? here : monthDay(addMonths(monthOf(today), 1), day);
}

/** Начисления по месяцам на сегодня (прототип v202 `feeSnap`). */
export function feeChargesByMonth(c: FeeContractor, today: IsoDate): Map<YearMonth, Tyiyn> {
  return new Map(feeMonths(c, today).map((m) => [m, feeCharge(c, m)]));
}

/**
 * Срок досчитанных сумм после правки (прототип v202 `feeMarkLate`): у месяца, чей обычный срок оплаты уже
 * наступил, начисление выросло — добавленная часть получает срок «ближайший день оплаты»; уменьшилось — сначала
 * уменьшается ещё не наступившая досчитанная часть. Долг, просроченный до правки, остаётся просроченным.
 * `before` — контрагент до правки, `after` — после (его `late` — прежние досчитанные части).
 */
export function lateAfterChange(
  before: FeeContractor,
  after: FeeContractor,
  today: IsoDate,
): FeeLate[] {
  const was = feeChargesByMonth(before, today);
  const now = feeChargesByMonth(after, today);
  const due = feeNextPayDay(after.feeDay, today);
  const late = new Map((after.late ?? []).map((l) => [l.month, { ...l }]));
  for (const month of new Set([...was.keys(), ...now.keys()])) {
    const diff = (now.get(month) ?? 0) - (was.get(month) ?? 0);
    if (!diff || feeDue(after, month) > today) continue;
    const l = late.get(month);
    const pending = l && l.due > today ? l.amount : 0;
    if (diff > 0) late.set(month, { month, amount: pending + diff, due });
    else if (pending) {
      const left = Math.max(0, pending + diff);
      if (left) late.set(month, { ...l!, amount: left });
      else late.delete(month);
    }
  }
  return [...late.values()].sort((a, b) => (a.month < b.month ? -1 : 1));
}

/** Строка «Что изменится»: месяц, было начислено, станет, оплачено (распределением оплат). */
export interface FeeImpactRow {
  month: YearMonth;
  before: Tyiyn;
  after: Tyiyn;
  paid: Tyiyn;
  /** Начисление выросло у месяца, чей срок оплаты наступил: сумма получает срок «ближайший день оплаты». */
  late: boolean;
}

/** «Что изменится» (прототип v202 `feeImpact`). */
export interface FeeImpact {
  rows: FeeImpactRow[];
  /** Долг за обслуживание до и после: всё, чей обычный срок наступил, — и просроченное, и досчитанное. */
  debtBefore: Tyiyn;
  debtAfter: Tyiyn;
  advanceBefore: Tyiyn;
  advanceAfter: Tyiyn;
  /** Срок оплаты добавленных сумм; null — таких нет. */
  lateDue: IsoDate | null;
  /** Контрагент после правки, с новым сроком досчитанных сумм — то, что запишет сервер. */
  after: FeeContractor;
}

/**
 * «Что изменится» по правкам (прототип v202 `feeImpact`, `feeTot`): по каждому месяцу, где начисление
 * меняется, — было, станет и оплачено; долг и аванс до и после; срок добавленных сумм. Записанные оплаты не
 * меняются: недоплата становится долгом, излишек — авансом и закрывает неоплаченные месяцы от старых к новым
 * (блок 2, пункт 4).
 */
export function feeImpact<C extends FeeContractor>(
  c: C,
  changes: readonly FeeChange[],
  payments: readonly FeePayment[],
  today: IsoDate,
): FeeImpact & { after: C } {
  return feeImpactBetween(c, applyFeeChanges(c, changes), payments, today);
}

/**
 * «Что изменится» между двумя состояниями контрагента: `moved` — после правки, в том числе не платой, а месяцем
 * обслуживания (версия 223, П2).
 */
export function feeImpactBetween<C extends FeeContractor>(
  c: C,
  moved: C,
  payments: readonly FeePayment[],
  today: IsoDate,
): FeeImpact & { after: C } {
  const after = { ...moved, late: lateAfterChange(c, moved, today) };
  const was = feeChargesByMonth(c, today);
  const now = feeChargesByMonth(after, today);
  const paid = paidByMonth(payments);
  const rows = [...new Set([...was.keys(), ...now.keys()])]
    .sort()
    .filter((m) => (was.get(m) ?? 0) !== (now.get(m) ?? 0))
    .map((month): FeeImpactRow => ({
      month,
      before: was.get(month) ?? 0,
      after: now.get(month) ?? 0,
      paid: paid.get(month) ?? 0,
      late: (now.get(month) ?? 0) > (was.get(month) ?? 0) && feeDue(after, month) <= today,
    }));
  const f0 = contractorFees(c, payments, today);
  const f1 = contractorFees(after, payments, today);
  return {
    rows,
    debtBefore: f0.debt + f0.soon,
    debtAfter: f1.debt + f1.soon,
    advanceBefore: f0.advance,
    advanceAfter: f1.advance,
    lateDue: rows.some((r) => r.late) ? feeNextPayDay(after.feeDay, today) : null,
    after,
  };
}

/**
 * Где действует ставка с месяца `from` (блок 2, пункт 4; прототип v202 `span`): до месяца следующей ставки
 * журнала — «Действует с октября по декабрь 2026; с января 2027 остаётся ставка 7 000».
 */
export function tariffSpan(
  tariffs: readonly Tariff[],
  from: YearMonth,
): { from: YearMonth; to: YearMonth | null; next: Tariff | null } {
  const next =
    [...tariffs].filter((t) => t.from > from).sort((a, b) => (a.from < b.from ? -1 : 1))[0] ?? null;
  return { from, to: next ? addMonths(next.from, -1) : null, next };
}

/**
 * Месяцы со своей суммой и без обслуживания в диапазоне ставки — смена ставки их не пересчитывает (блок 2,
 * пункт 4; прототип v202 `feeKeepNote`).
 */
export function keptMonths(
  c: Pick<FeeContractor, 'marks'>,
  from: YearMonth,
  to: YearMonth | null,
): FeeMonthMark[] {
  return (c.marks ?? [])
    .filter((m) => m.month >= from && (!to || m.month <= to))
    .sort((a, b) => (a.month < b.month ? -1 : 1));
}
