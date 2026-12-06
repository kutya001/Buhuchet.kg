import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { maintenanceUntil, setMaintenance } from './maintenance';
import { createTestDatabase, databaseAvailable, type TestDatabase } from './testing';

const permissionDenied = expect.objectContaining({
  cause: expect.objectContaining({ message: expect.stringMatching(/permission denied/) }),
});

describe.skipIf(!databaseAvailable())(
  'Режим технических работ (ТЗ «Доработки 06.12.2026», П19; аудит Н-69)',
  () => {
    let t: TestDatabase;

    beforeAll(async () => {
      t = await createTestDatabase();
    });

    afterAll(async () => {
      await t?.drop();
    });

    it('включает и выключает владелец схемы; сайт только читает срок; прошедший срок — выключено', async () => {
      expect(await maintenanceUntil(t.app.db)).toBeNull();
      const until = await setMaintenance(t.admin.db, 20);
      expect(until).toBeInstanceOf(Date);
      const seen = await maintenanceUntil(t.app.db);
      expect(seen?.getTime()).toBe(until!.getTime());
      expect(seen!.getTime() - Date.now()).toBeGreaterThan(19 * 60_000);
      // Повтор продлевает: действует самый поздний срок.
      const later = await setMaintenance(t.admin.db, 30);
      expect((await maintenanceUntil(t.app.db))?.getTime()).toBe(later!.getTime());

      // Роль сайта сама режим не включает: таблица частоты ей закрыта.
      await expect(setMaintenance(t.app.db, 20)).rejects.toThrow(permissionDenied);
      // …и функциями счёта частоты (они SECURITY DEFINER) вид `maintenance` не занять и не отпустить.
      const [ticket] = await t.admin.db.execute<{ id: string }>(
        sql`select id from rate_limits where kind = 'maintenance' order by id desc limit 1`,
      );
      await t.app.db.execute(
        sql`select app.rate_limit_release(${ticket!.id}, 'maintenance', 'all')`,
      );
      expect((await maintenanceUntil(t.app.db))?.getTime()).toBe(later!.getTime());
      await setMaintenance(t.admin.db, 0);
      const [took] = await t.app.db.execute<{ outcome: string }>(
        sql`select outcome from app.rate_limit_take('maintenance', 'all', 100, 3600, 86400)`,
      );
      expect(took?.outcome).toBe('limited');
      expect(await maintenanceUntil(t.app.db)).toBeNull();
      // Другие виды функция занимает, как прежде.
      const [other] = await t.app.db.execute<{ outcome: string }>(
        sql`select outcome from app.rate_limit_take('maintenance_x', 'all', 1, 60, 60)`,
      );
      expect(other?.outcome).toBe('ok');

      expect(await setMaintenance(t.admin.db, 0)).toBeNull();
      expect(await maintenanceUntil(t.app.db)).toBeNull();
    });
  },
);
