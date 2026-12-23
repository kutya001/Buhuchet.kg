import { sql } from 'drizzle-orm';
import type { Tx } from '../client';

/**
 * Загрузки, откаты и правки производственного календаря — по одному: последняя загрузка не меняется, пока
 * идёт откат или «Применить», а календарь — пока сохраняется файл года.
 */
export async function lockDictLoads(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('dict_loads'))`);
}
