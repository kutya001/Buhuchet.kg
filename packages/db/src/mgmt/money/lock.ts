import { formatText, monthLabel, monthOf, type IsoDate } from '@buhuchet/domain';
import { and, eq, inArray } from 'drizzle-orm';
import type { Tx } from '../../client';
import type { ListTexts } from '../../list';
import { monthClosings } from '../../schema';
import { FirmRefusedError } from './errors';

/* Временно, до потока 3: проверка закрытого месяца раздела «Операции». */

async function closedOf(tx: Tx, dates: readonly IsoDate[]) {
  const months = [...new Set(dates.map((d) => `${monthOf(d)}-01`))];
  if (!months.length) return null;
  const rows = await tx
    .select({ month: monthClosings.month, access: monthClosings.access })
    .from(monthClosings)
    .where(and(eq(monthClosings.status, 'closed'), inArray(monthClosings.month, months)));
  const shut = rows.find((r) => !r.access.ops);
  return shut ? monthOf(shut.month) : null;
}

export async function assertOpsOpen(tx: Tx, dates: readonly IsoDate[]): Promise<void> {
  const month = await closedOf(tx, dates);
  if (month)
    throw new FirmRefusedError('firm_month_closed' as never, 409, undefined, {
      month: monthLabel(month),
    });
}

/** Почему запись нельзя менять; null — можно. */
export async function opsLock(
  tx: Tx,
  dates: readonly IsoDate[],
  t: ListTexts,
): Promise<string | null> {
  const month = await closedOf(tx, dates);
  return month ? formatText(t('err.mgmt_month_closed'), { month: monthLabel(month) }) : null;
}
