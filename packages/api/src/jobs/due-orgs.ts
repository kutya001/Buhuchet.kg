import { jobOrgTimes, type JobOrgTimes } from '@buhuchet/db';
import type { JobContext } from '../deps';

/*
 * Кому пора (аудит 06.12.2026, Н-51): задачи «каждые 5 минут» сначала одним запросом читают времена
 * всех организаций и открывают транзакцию только тем, у кого время пришлось на этот запуск. Внутри
 * транзакции задача проверяет время ещё раз — по тем же правилам, — так что отбор лишь отсекает лишние
 * транзакции и ничего не решает сам.
 */

/** «Час напоминаний», если строки настроек нет (`org_settings.digest_time` по умолчанию). */
export const DIGEST_AT_DEFAULT = '09:00';

/** Организации, для которых `due` говорит «пора»; `seriesSince` — с какого момента искать события повторов. */
export async function dueOrgIds(
  ctx: JobContext,
  due: (t: JobOrgTimes) => boolean,
  seriesSince?: Date,
): Promise<string[]> {
  const times = await jobOrgTimes(ctx.db, seriesSince ?? ctx.clock.now());
  return times.filter(due).map((t) => t.orgId);
}
