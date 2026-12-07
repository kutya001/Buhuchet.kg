import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  REGISTRY,
  buildRegistry,
  comparable,
  functionsFromMigrations,
  moduleOf,
  renderRegistry,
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

test('откат в комментарии не удаляет функцию, перегрузки удаляются по одной (Н-77)', () => {
  const live = functionsFromMigrations([
    {
      name: '0001_a.sql',
      text: `-- было: DROP FUNCTION app.lead_one(uuid);
CREATE FUNCTION app.lead_one(p uuid) RETURNS int LANGUAGE sql AS $$ select 1 $$;
CREATE FUNCTION app.lead_pair(p uuid) RETURNS int LANGUAGE sql AS $$ select 1 $$;
CREATE FUNCTION app.lead_pair(p uuid, q numeric(12, 2) DEFAULT round(1.0, 2)) RETURNS int
  LANGUAGE sql SECURITY DEFINER AS $$ select 2 $$;`,
    },
    {
      name: '0002_b.sql',
      text: `/* откат: DROP FUNCTION app.lead_one; */
DROP FUNCTION IF EXISTS app.lead_pair(uuid);
-- DROP FUNCTION app.lead_pair(uuid, numeric);`,
    },
  ]);
  assert.deepEqual([...live.keys()], ['app.lead_one', 'app.lead_pair']);
  assert.deepEqual(live.get('app.lead_pair'), { migration: '0001_a', definer: true, guard: false });
  const gone = functionsFromMigrations([
    {
      name: '0001_a.sql',
      text: 'CREATE FUNCTION app.lead_x() RETURNS int LANGUAGE sql AS $$ select 1 $$;',
    },
    { name: '0002_b.sql', text: 'DROP FUNCTION app.lead_x;' },
  ]);
  assert.equal(gone.size, 0);
});

test('проверка «администратор платформы» — тоже обращение к контексту; причина «нет» — в реестре (Н-77)', () => {
  const live = functionsFromMigrations([
    {
      name: '0001_a.sql',
      text: `CREATE FUNCTION app.admin_x() RETURNS int LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN IF NOT app.is_platform_admin() THEN RAISE EXCEPTION 'нет'; END IF; RETURN 1; END $$;
CREATE FUNCTION app.lead_flood_take(p_max integer, p_window_seconds integer) RETURNS boolean
  LANGUAGE sql SECURITY DEFINER AS $$ select true $$;`,
    },
  ]);
  assert.equal(live.get('app.admin_x').guard, true);
  assert.match(
    renderRegistry(live, new Map()),
    /`app\.lead_flood_take` .*\| нет — заявка с лендинга без входа/,
  );
});

test('модуль — по первому совпадению: частное правило раньше общего (Н-77)', () => {
  assert.equal(moduleOf('app.admin_dict_rows'), 'platform-dicts');
  assert.equal(moduleOf('app.admin_leads'), 'admin');
  assert.equal(moduleOf('app.contractor_page_open'), 'contractor-page');
  assert.equal(moduleOf('app.contractor_list'), 'contractors');
  assert.equal(moduleOf('app.unknown_thing'), null);
});

test('сверка реестра не зависит от столбца «Тесты» и строки счёта (Н-77)', () => {
  const live = new Map([['app.lead_one', { migration: '0001_a', definer: true, guard: true }]]);
  const without = renderRegistry(live, new Map());
  const withTests = renderRegistry(live, new Map([['app.lead_one', ['x.test.ts']]]));
  assert.notEqual(without, withTests);
  assert.equal(comparable(without), comparable(withTests));
  const moved = renderRegistry(
    new Map([['app.lead_one', { migration: '0002_b', definer: true, guard: true }]]),
    new Map(),
  );
  assert.notEqual(comparable(without), comparable(moved));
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
