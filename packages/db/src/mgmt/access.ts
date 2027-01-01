import { sql } from 'drizzle-orm';
import type { Tx } from '../client';

/** Временно, до этапа 0. */
export async function withPayAccess<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  await tx.execute(sql`select set_config('app.pay_access', 'on', true)`);
  try {
    return await fn();
  } finally {
    await tx.execute(sql`select set_config('app.pay_access', '', true)`);
  }
}
