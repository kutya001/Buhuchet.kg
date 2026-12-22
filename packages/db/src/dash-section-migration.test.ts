import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabaseAt, databaseAvailable, type TestDatabase } from './testing';

/*
 * Миграция 0200 (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке, блок 7, пункт 6;
 * этап 1; docs/decisions.md п. О-98): организациям, заведённым до выпуска, раздел «Дашборды» страницы
 * контрагента дописывается в конец, порядок остальных разделов не меняется, версия настроек растёт
 * (открытая до выпуска форма «Учётной политики» получит «запись изменена»), повтор ничего не меняет. За ней —
 * 0208 (сайт организации, этап 2): так же дописан раздел «Сообщения» (`msg`), версия выросла ещё на 1.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION = readFileSync(
  path.join(here, '../migrations/0200_dashboard_page_section.sql'),
  'utf8',
);

const ORGS = {
  full: '00000000-0000-4000-8000-000000002001',
  short: '00000000-0000-4000-8000-000000002002',
  none: '00000000-0000-4000-8000-000000002003',
} as const;

describe.skipIf(!databaseAvailable())(
  'Миграция 0200: раздел «Дашборды» страницы контрагента',
  () => {
    let db: TestDatabase & { migrateRest(): Promise<void> };
    const exec = <T>(q: ReturnType<typeof sql>) =>
      db.admin.db.execute(q) as unknown as Promise<T[]>;
    const settings = () =>
      exec<{ org_id: string; page_sections: string[]; version: number }>(
        sql`select org_id, page_sections, version from org_settings order by org_id`,
      );

    beforeAll(async () => {
      db = await createTestDatabaseAt('0199_dashboard_links');
      await exec(sql`
      insert into organizations (id, name, slug, inn, status) values
        (${ORGS.full}::uuid, 'Фирма А', 'dash-a', '01811201810461', 'active'),
        (${ORGS.short}::uuid, 'Фирма Б', 'dash-b', '01811201810462', 'active'),
        (${ORGS.none}::uuid, 'Фирма В', 'dash-c', '01811201810463', 'active')`);
      await exec(sql`
      insert into org_settings (org_id, features, page_sections) values
        (${ORGS.full}::uuid, '{}', '{pay,reports,files,money,fee,kpi,contacts,tg}'),
        (${ORGS.short}::uuid, '{}', '{reports,pay}'),
        (${ORGS.none}::uuid, '{}', '{}')`);
      // До 0200 раздела «Дашборды» нет: скрыть его у контрагента нельзя.
      const [check] = await exec<{ def: string }>(sql`
      select pg_get_constraintdef(oid) as def from pg_constraint
      where conname = 'contractor_pages_hidden_check'`);
      expect(check!.def).not.toContain('dash');
      await db.migrateRest();
    });

    afterAll(async () => {
      await db?.drop();
    });

    it('раздел дописан в конец, порядок остальных — прежний, версия выросла на 1 с каждой миграцией', async () => {
      expect(await settings()).toEqual([
        {
          org_id: ORGS.full,
          page_sections: [
            'pay',
            'reports',
            'files',
            'money',
            'fee',
            'kpi',
            'contacts',
            'tg',
            'dash',
            'msg',
          ],
          version: 3,
        },
        { org_id: ORGS.short, page_sections: ['reports', 'pay', 'dash', 'msg'], version: 3 },
        { org_id: ORGS.none, page_sections: ['dash', 'msg'], version: 3 },
      ]);
    });

    it('новой организации — по умолчанию с «Дашбордами»; скрыть их у контрагента можно, чужой раздел — нет', async () => {
      const [dflt] = await exec<{ d: string }>(sql`
      select column_default as d from information_schema.columns
      where table_name = 'org_settings' and column_name = 'page_sections'`);
      expect(dflt!.d).toContain('dash');
      const [check] = await exec<{ def: string }>(sql`
      select pg_get_constraintdef(oid) as def from pg_constraint
      where conname = 'contractor_pages_hidden_check'`);
      expect(check!.def).toContain("'dash'");
      // Сама проверка строк: «Дашборды» скрыть можно, неизвестный раздел — нет (23514). Внешние ключи
      // строки не нужны для проверки — их отключает `session_replication_role` в этой транзакции.
      const hide = (sections: string) =>
        db.admin.db.transaction(async (tx) => {
          await tx.execute(sql`set local session_replication_role = replica`);
          await tx.execute(sql`
          insert into contractor_pages (contractor_id, org_id, code, hidden_sections)
          values (gen_random_uuid(), ${ORGS.full}::uuid, '123456', ${sections}::text[])`);
          tx.rollback();
        });
      await expect(hide('{dash,tg}')).rejects.toThrow(/rollback/i);
      await expect(hide('{xyz}')).rejects.toMatchObject({
        cause: expect.objectContaining({ code: '23514' }),
      });
    });

    it('повтор миграции ничего не меняет', async () => {
      const before = await settings();
      await db.admin.db.transaction(async (tx) => {
        for (const part of MIGRATION.split('--> statement-breakpoint')) {
          if (part.trim()) await tx.execute(sql.raw(part));
        }
      });
      expect(await settings()).toEqual(before);
    });
  },
);
