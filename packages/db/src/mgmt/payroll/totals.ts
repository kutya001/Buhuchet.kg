import type { PayPersonRow, PayTotals, YearMonth } from '@buhuchet/domain';
import type { Tx } from '../../client';

/**
 * Итоги зарплаты месяца без имён (прототип `maPayTot`): можно показать с одним maView — внутри `withPayAccess`.
 * Делает поток 2; до его части — нули.
 */
export async function payTotals(_tx: Tx, month: YearMonth): Promise<PayTotals> {
  return {
    month,
    gross: 0,
    intern: 0,
    cost: 0,
    due: 0,
    soc: { due: 0, paid: 0 },
    tax: { due: 0, paid: 0 },
  };
}

/** Люди документа месяца с суммами — только с «Видеть зарплату всех» (проверяет метод API и политика базы). */
export async function payRows(_tx: Tx, _month: YearMonth): Promise<PayPersonRow[]> {
  return [];
}
