import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  REGISTRY,
  buildRegistry,
  comparable,
  functionsFromMigrations,
  moduleOf,
} from './sql-functions.mjs';

test('функция живёт по последнему определению, удалённая уходит из реестра (Н-77)', () => {
  const live = functionsFromMigrations([
    {
      name: '0001_a.sql',
      text: `CREATE FUNCTION app.lead_one(p uuid) RETURNS int LANGUAGE sql AS $$ select 1 $$;
CREATE OR REPLACE FUNCTION app.lead_two() RETURNS int LANGUAGE plpgsql SECURITY DEFINER AS $fn$
BEGIN RETURN 1; END $fn$;`,
    },
    {
      name: '0002_b.sql',
      text: `DROP FUNCTION app.lead_one(uuid);
CREATE OR REPLACE FUNCTION app.lead_two() RETURNS int LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN IF app.current_org_id() IS NULL THEN RETURN 0; END IF; RETURN 1; END $$;`,
    },
  ]);
  assert.deepEqual([...live.keys()], ['app.lead_two']);
  assert.deepEqual(live.get('app.lead_two'), { migration: '0002_b', definer: true, guard: true });
});

test('у каждой функции базы есть модуль-владелец, реестр docs/sql-functions.md не отстал от миграций', () => {
  const { live, text } = buildRegistry();
  assert.ok(live.size > 100);
  assert.deepEqual(
    [...live.keys()].filter((fn) => !moduleOf(fn)),
    [],
    'новое начало имени — строка в MODULE_RULES (scripts/sql-functions.mjs)',
  );
  assert.equal(
    comparable(readFileSync(REGISTRY, 'utf8')),
    comparable(text),
    'реестр отстал: node scripts/sql-functions.mjs --write',
  );
});
