import type { IsoDate, LedgerRow, Translate } from '@buhuchet/domain';
import type { Tx } from '../../client';

/**
 * Движение денег фирмы (прототип `maLedger`) за срок. `payView` — видны ли имена в выплатах и бонусах: без права
 * сервер отдаёт одну сумму на ведомость. `t` — тексты словаря, взятые до транзакции (`serverTexts`).
 * Делает поток 1; до его части строк нет.
 */
export async function ledger(
  _tx: Tx,
  _opts: { from: IsoDate; to: IsoDate; payView: boolean; t: Translate },
): Promise<LedgerRow[]> {
  return [];
}
