import { MonthClosedError, monthOf, type IsoDate } from '@buhuchet/domain';
import type { Tx } from '../../client';
import { assertMonthOpen, monthLock } from '../closing/month-lock';

/* Закрытый месяц в разделе «Операции»: общая проверка — `closing/month-lock.ts` (правила Н6, Н7). */

export const assertOpsOpen = (tx: Tx, dates: readonly IsoDate[]): Promise<void> =>
  assertMonthOpen(tx, { section: 'ops', dates });

/** Почему запись нельзя менять — тем же текстом, что и отказ; null — можно. */
export async function opsLock(tx: Tx, dates: readonly IsoDate[]): Promise<string | null> {
  const lock = await monthLock(tx);
  const shut = dates.find((d) => lock.shut('ops', d));
  return shut ? new MonthClosedError('ops', monthOf(shut)).message : null;
}
