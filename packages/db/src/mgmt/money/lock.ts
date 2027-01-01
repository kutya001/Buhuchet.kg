import { MonthClosedError, monthClosedText, type IsoDate } from '@buhuchet/domain';
import type { Tx } from '../../client';
import { assertMonthOpen } from '../closing';

/* Закрытый месяц в разделе «Операции»: общая проверка — `mgmt/closing` (правила Н4, Н6, Н7). */

export const assertOpsOpen = (tx: Tx, dates: readonly IsoDate[]): Promise<void> =>
  assertMonthOpen(tx, { section: 'ops', dates });

/** Почему запись нельзя менять — тем же текстом, что и отказ; null — можно. */
export async function opsLock(tx: Tx, dates: readonly IsoDate[]): Promise<string | null> {
  try {
    await assertOpsOpen(tx, dates);
    return null;
  } catch (e) {
    if (e instanceof MonthClosedError) return monthClosedText(e.section, e.month);
    throw e;
  }
}
