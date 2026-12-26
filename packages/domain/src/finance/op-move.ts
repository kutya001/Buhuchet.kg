import type { Tyiyn } from '../common/money';
import type { YearMonth } from '../common/months';
import type { Allocation } from '../fees/payment';

/*
 * «Перенести другому контрагенту» (версия 223, П7; прототип modules/op-move.js): поступление, оплата
 * обслуживания, разовой услуги или проекта, записанные не тому. Прежняя операция остаётся с отметкой
 * «Перенесена» и уходит из сумм, у нового контрагента создаётся такая же.
 */

/** Что переносится: поступление, оплата обслуживания, оплата услуги, оплата по проекту (`MOVE_K`). */
export const MOVE_KINDS = ['in', 'fee', 'sp', 'pt'] as const;
export type MoveKind = (typeof MOVE_KINDS)[number];

export interface MovePlan {
  /** Налоги: отчёт и сумма. */
  rows: { reportId: string; amount: Tyiyn }[];
  /** Обслуживание: месяц и сумма. */
  fee: Allocation;
  /** Не распределено: аванс; у архивного контрагента так нельзя. */
  rest: Tyiyn;
}

/**
 * Обычное распределение по долгам нового контрагента (прототип `opMovePlan`): сначала отчёты по сроку
 * оплаты, затем месяцы обслуживания от старых к новым, остаток — аванс.
 */
export function movePlan(
  amount: Tyiyn,
  reports: readonly { reportId: string; left: Tyiyn; payDue: string | null }[],
  months: readonly { month: YearMonth; left: Tyiyn }[],
): MovePlan {
  let rest = amount;
  const take = (left: Tyiyn) => {
    const x = Math.min(rest, Math.max(0, left));
    rest -= x;
    return x;
  };
  const rows = [...reports]
    // Отчёт без срока оплаты — последним.
    .sort((a, b) => {
      const x = a.payDue ?? '9999';
      const y = b.payDue ?? '9999';
      return x < y ? -1 : x > y ? 1 : 0;
    })
    .map((r) => ({ reportId: r.reportId, amount: take(r.left) }))
    .filter((r) => r.amount > 0);
  const fee = [...months]
    .sort((a, b) => (a.month < b.month ? -1 : 1))
    .map((m) => ({ month: m.month, amount: take(m.left) }))
    .filter((m) => m.amount > 0);
  return { rows, fee, rest };
}
