import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabaseAt, databaseAvailable, type TestDatabase } from './testing';

/*
 * Миграция 0215 (решение заказчика 25.12.2026, docs/deviations.md п. О-240): коды УГНС Бишкека — 001–004,
 * неверные коды Оша и областей убраны; запись, правленная в Админке, тоже исправляется, а код, который
 * администратор уже поставил сам, не меняется.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION = readFileSync(path.join(here, '../migrations/0215_ugns_codes.sql'), 'utf8');
const ADMIN = '00000000-0000-4000-8000-000000002151';

/** Коды до правки: ключ → код. */
const OLD = {
  'ugns-bishkek-lenin': '002',
  'ugns-bishkek-okt': '003',
  'ugns-bishkek-perv': '004',
  'ugns-bishkek-sverd': '005',
  'ugns-osh': '010',
  'ugns-chui-obl': '020',
  'ugns-batken-obl': '080',
  // Код, который администратор внёс сам.
  'ugns-chui-kemin': '007',
};

describe.skipIf(!databaseAvailable())('Миграция 0215: коды УГНС', () => {
  let db: TestDatabase & { migrateRest(): Promise<void> };
  const exec = <T>(q: ReturnType<typeof sql>) => db.admin.db.execute(q) as unknown as Promise<T[]>;
  const rows = async () =>
    Object.fromEntries(
      (
        await exec<{ code: string; gns_code: string | null; version: number }>(
          sql`select code, gns_code, version from tax_offices order by code`,
        )
      ).map((r) => [r.code, [r.gns_code, r.version]]),
    );

  beforeAll(async () => {
    db = await createTestDatabaseAt('0214_ai_actions');
    await exec(sql`
      insert into users (id, login, password_hash, is_platform_admin)
      values (${ADMIN}::uuid, 'ugns-admin', 'x', true)`);
    for (const [code, gns] of Object.entries(OLD))
      // Октябрьский правлен в Админке: наполнение его пропустит.
      await exec(sql`
        insert into tax_offices (code, name, short_name, gns_code, region, sort_order, updated_by)
        values (${code}, ${code}, ${code}, ${gns}, 'г. Бишкек', 1,
          ${code === 'ugns-bishkek-okt' ? ADMIN : null}::uuid)`);
    await db.migrateRest();
  });
  afterAll(() => db?.drop());

  const EXPECTED = {
    'ugns-batken-obl': [null, 2],
    'ugns-bishkek-lenin': ['002', 1],
    'ugns-bishkek-okt': ['001', 2],
    'ugns-bishkek-perv': ['004', 1],
    'ugns-bishkek-sverd': ['003', 2],
    'ugns-chui-kemin': ['007', 1],
    'ugns-chui-obl': [null, 2],
    'ugns-osh': [null, 2],
  };

  it('Бишкек — 001–004, коды Оша и областей пустые, свой код администратора остался', async () => {
    expect(await rows()).toEqual(EXPECTED);
  });

  it('повтор ничего не меняет', async () => {
    await db.admin.db.transaction(async (tx) => {
      for (const part of MIGRATION.split('--> statement-breakpoint'))
        if (part.trim()) await tx.execute(sql.raw(part));
    });
    expect(await rows()).toEqual(EXPECTED);
  });
});
