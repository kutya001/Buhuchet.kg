import type { IsoDate, ResponsibleAt } from '@buhuchet/domain';
import { asc, desc, inArray, sql } from 'drizzle-orm';
import type { Tx } from '../client';
import { contractorResponsibleLog } from '../schema';

/**
 * Кто отвечал за контрагентов на дату (правила П7): журнал `contractor_responsible_log` ведёт триггер базы —
 * любая смена ответственного попадает в него сама, последняя за день. До первой строки журнала (контрагент
 * появился позже даты) — null.
 */
export async function responsibleAt(
  tx: Tx,
  contractorIds: readonly string[],
  date: IsoDate,
): Promise<ResponsibleAt> {
  if (!contractorIds.length) return new Map();
  const l = contractorResponsibleLog;
  const rows = await tx
    .selectDistinctOn([l.contractorId], { contractorId: l.contractorId, employeeId: l.employeeId })
    .from(l)
    .where(inArray(l.contractorId, [...contractorIds]))
    // Последняя смена не позже даты; дата раньше журнала — первая известная запись: прежних смен в базе нет (О-127).
    .orderBy(
      l.contractorId,
      desc(sql`${l.fromDate} <= ${date}::date`),
      sql`case when ${l.fromDate} <= ${date}::date then ${l.fromDate} end desc`,
      asc(l.fromDate),
    );
  const found = new Map(rows.map((r) => [r.contractorId, r.employeeId]));
  return new Map(contractorIds.map((id) => [id, found.get(id) ?? null]));
}
