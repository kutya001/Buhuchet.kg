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

      expect(await setMaintenance(t.admin.db, 0)).toBeNull();
      expect(await maintenanceUntil(t.app.db)).toBeNull();
    });
  },
);
