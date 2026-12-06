import { sql } from 'drizzle-orm';
import type { Db } from './client';
import { rateLimits } from './schema';

/**
 * Режим технических работ на время выпуска с миграциями (ТЗ «Доработки 06.12.2026», П19; аудит Н-69):
 * строка счёта частоты вида `maintenance` с концом режима в `busy_until` — без новой таблицы. Сайт читает
 * её функцией `app.maintenance_until`, включает и выключает команда `pnpm db:maintenance` от владельца
 * схемы (роль приложения таблицу частоты не видит и не меняет).
 */
export const MAINTENANCE_KIND = 'maintenance';
const SUBJECT = 'all';

/** До какого момента идут технические работы; null — режим выключен (или срок прошёл). */
export async function maintenanceUntil(db: Db): Promise<Date | null> {
  const [row] = await db.execute<{ until: Date | string | null }>(
    sql`select app.maintenance_until() as until`,
  );
  const v = row?.until ?? null;
  return v === null ? null : v instanceof Date ? v : new Date(v);
}

/**
 * Включить режим на `minutes` минут (повтор продлевает: действует самый поздний срок) или выключить
 * (`minutes` 0). Только соединение владельца схемы (DATABASE_ADMIN_URL). Отдаёт новый срок или null.
 */
export async function setMaintenance(adminDb: Db, minutes: number): Promise<Date | null> {
  if (minutes <= 0) {
    await adminDb
      .update(rateLimits)
      .set({ busyUntil: null })
      .where(sql`${rateLimits.kind} = ${MAINTENANCE_KIND} and ${rateLimits.busyUntil} is not null`);
    return null;
  }
  const [row] = await adminDb
    .insert(rateLimits)
    .values({
      kind: MAINTENANCE_KIND,
      subject: SUBJECT,
      busyUntil: sql`clock_timestamp() + make_interval(mins => ${Math.floor(minutes)})`,
    })
    .returning({ until: rateLimits.busyUntil });
  return row?.until ?? null;
}
