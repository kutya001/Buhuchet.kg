import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrgContext } from './context';
import { gkedItems, organizations, platformReference, schedulerRuns } from './schema';
import { createTestDatabase, databaseAvailable, type TestDatabase } from './testing';

const ORG_A = '0b2d4e6f-0000-4000-8000-00000000000a';
const ORG_B = '0b2d4e6f-0000-4000-8000-00000000000b';

/** Ошибка именно RLS, а не любая (у drizzle она в cause). */
const rlsViolation = expect.objectContaining({
  cause: expect.objectContaining({ message: expect.stringMatching(/row-level security/) }),
});

describe.skipIf(!databaseAvailable())('RLS: организации не видят друг друга', () => {
  let t: TestDatabase;

  beforeAll(async () => {
    t = await createTestDatabase();
    await t.admin.db.insert(organizations).values([
      { id: ORG_A, slug: 'org-a', name: 'Организация А' },
      { id: ORG_B, slug: 'org-b', name: 'Организация Б' },
    ]);
  });

  afterAll(async () => {
    await t?.drop();
  });

  it('в контексте организации видна только она сама', async () => {
    const rows = await withOrgContext(t.app.db, { orgId: ORG_A }, (tx) =>
      tx.select().from(organizations),
    );
    expect(rows.map((r) => r.id)).toEqual([ORG_A]);
  });

  it('без контекста организации не видно ничего', async () => {
    expect(await t.app.db.select().from(organizations)).toEqual([]);
  });

  it('чужую организацию нельзя изменить', async () => {
    const updated = await withOrgContext(t.app.db, { orgId: ORG_A }, (tx) =>
      tx
        .update(organizations)
        .set({ name: 'Взлом' })
        .where(eq(organizations.id, ORG_B))
        .returning(),
    );
    expect(updated).toEqual([]);
    const [b] = await t.admin.db.select().from(organizations).where(eq(organizations.id, ORG_B));
    expect(b?.name).toBe('Организация Б');
  });

  it('чужую организацию нельзя удалить', async () => {
    const deleted = await withOrgContext(t.app.db, { orgId: ORG_A }, (tx) =>
      tx.delete(organizations).where(eq(organizations.id, ORG_B)).returning(),
    );
    expect(deleted).toEqual([]);
    const rows = await t.admin.db.select().from(organizations).where(eq(organizations.id, ORG_B));
    expect(rows).toHaveLength(1);
  });

  it('нельзя создать запись чужой организации', async () => {
    await expect(
      withOrgContext(t.app.db, { orgId: ORG_A }, (tx) =>
        tx
          .insert(organizations)
          .values({ id: '0b2d4e6f-0000-4000-8000-00000000000c', slug: 'org-c', name: 'В' }),
      ),
    ).rejects.toThrow(rlsViolation);
  });

  it('контекст живёт только внутри транзакции', async () => {
    await withOrgContext(t.app.db, { orgId: ORG_A }, async () => {});
    const [row] = await t.app.sql<{ org: string | null }[]>`select app.current_org_id() as org`;
    expect(row?.org).toBeNull();
  });

  it('роль приложения не владелец таблиц и не обходит RLS', async () => {
    const [role] = await t.app.sql<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
      select rolsuper, rolbypassrls from pg_roles where rolname = current_user`;
    expect(role).toEqual({ rolsuper: false, rolbypassrls: false });
    const owned = await t.app.sql<{ tablename: string }[]>`
      select tablename from pg_tables
      where schemaname = 'public' and pg_has_role(current_user, tableowner, 'USAGE')`;
    expect(owned).toEqual([]);
  });

  it('RLS включён у каждой таблицы public, политики только у роли приложения и чтение ролей Витрины', async () => {
    const withoutRls = await t.admin.sql<{ relname: string }[]>`
      select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity`;
    expect(withoutRls).toEqual([]);
    const foreign = await t.admin.sql<{ policyname: string }[]>`
      select policyname from pg_policies
      where schemaname = 'public' and roles <> '{buhuchet_app}'::name[]
        -- Роли «Витрины данных» (миграция 0166, п. О-62): только чтение, по строке запуска dm.runs.
        and not (policyname = 'dm_org_read' and roles = '{buhuchet_dm_org}'::name[] and cmd = 'SELECT'
          and permissive = 'PERMISSIVE')
        and not (policyname = 'dm_admin_read' and roles = '{buhuchet_dm_admin}'::name[] and cmd = 'SELECT'
          and permissive = 'PERMISSIVE')
        -- «Учёт» (миграция 0223): историю денег фирмы и зарплаты Витрина не читает — только ограничение.
        and not (tablename = 'audit_log' and policyname in ('dm_admin_no_mgmt', 'dm_org_no_mgmt')
          and cmd = 'SELECT' and permissive = 'RESTRICTIVE')
        and not (tablename = 'files' and policyname in ('dm_org_no_mgmt_files', 'dm_admin_no_mgmt_files')
          and cmd = 'SELECT' and permissive = 'RESTRICTIVE')
        and not (tablename = 'file_trash' and policyname = 'dm_admin_no_mgmt_trash'
          and cmd = 'SELECT' and permissive = 'RESTRICTIVE')
        and not ((tablename, policyname) in (('telegram_outbox', 'dm_admin_no_mgmt_outbox'),
            ('bell_notifications', 'dm_admin_no_mgmt_bell'))
          and cmd = 'SELECT' and permissive = 'RESTRICTIVE')`;
    expect(foreign).toEqual([]);
  });

  it('у каждой таблицы со столбцом org_id политика сравнивает его с организацией из контекста', async () => {
    const loose = await t.admin.sql<{ tablename: string }[]>`
      select c.table_name as tablename from information_schema.columns c
      where c.table_schema = 'public' and c.column_name = 'org_id'
        and not exists (
          select 1 from pg_policies p
          where p.schemaname = 'public' and p.tablename = c.table_name
            and p.qual like '%org_id = app.current_org_id()%'
            and p.with_check like '%org_id = app.current_org_id()%'
        )`;
    expect(loose).toEqual([]);
  });

  // Аудит 06.12, Н-57: разрешающие политики складываются через ИЛИ — одна политика без проверки
  // организации открывает чужие строки. Каждое условие роли приложения — со своей организацией или
  // только без организации в контексте (Админка платформы).
  it('каждая разрешающая политика роли приложения проверяет организацию', async () => {
    const loose = await t.admin.sql<{ policy: string }[]>`
      select p.tablename || '.' || p.policyname as policy from pg_policies p
      where p.schemaname = 'public' and p.permissive = 'PERMISSIVE' and p.roles = '{buhuchet_app}'::name[]
        and exists (
          select 1 from information_schema.columns c
          where c.table_schema = 'public' and c.table_name = p.tablename and c.column_name = 'org_id'
        )
        and (
          (p.qual is not null and p.qual not like '%org_id = app.current_org_id()%'
            and p.qual not like '%(app.current_org_id() IS NULL)%')
          or (p.with_check is not null and p.with_check not like '%org_id = app.current_org_id()%'
            and p.with_check not like '%(app.current_org_id() IS NULL)%')
        )
      order by 1`;
    expect(loose).toEqual([]);
  });

  // Аудит 06.12, Н-54: роли Data API Supabase (anon, authenticated) не получают ничего в наших схемах.
  it('роли anon и authenticated без прав в схемах public, app, dm', async () => {
    // Роли — на весь кластер: создать, если их нет, без гонки с соседним прогоном на том же сервере.
    await t.admin.sql.unsafe(`
      do $$ declare r text; begin
        foreach r in array array['anon', 'authenticated'] loop
          begin
            execute format('create role %I nologin', r);
          exception when duplicate_object or unique_violation then null;
          end;
        end loop;
      end $$;
      grant usage on schema public to anon, authenticated;
      grant select on table public.organizations to anon;
      grant insert on table public.users to authenticated;
      grant execute on function app.current_org_id() to anon, authenticated;
      alter default privileges in schema public grant select on tables to authenticated`);
    const before = await t.admin.sql<{ n: number }[]>`
      select count(*)::int as n from information_schema.role_table_grants
      where grantee in ('anon', 'authenticated')`;
    expect(before[0]!.n).toBeGreaterThan(1);
    await t.admin.sql`select app.revoke_api_roles()`;
    const left = await t.admin.sql<{ what: string }[]>`
      select 'table ' || table_schema || '.' || table_name as what from information_schema.role_table_grants
      where grantee in ('anon', 'authenticated') and table_schema in ('public', 'app', 'dm')
      union all
      select r.rolname || ' schema ' || n.nspname from pg_namespace n
      cross join (values ('anon'), ('authenticated')) as r (rolname)
      where n.nspname in ('public', 'app', 'dm') and has_schema_privilege(r.rolname, n.oid, 'usage')
        and not has_schema_privilege('public', n.oid, 'usage')
      union all
      select r.rolname || ' function ' || p.proname from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      cross join (values ('anon'), ('authenticated')) as r (rolname)
      where n.nspname in ('public', 'app', 'dm') and has_function_privilege(r.rolname, p.oid, 'execute')
        and not has_function_privilege('public', p.oid, 'execute')
      union all
      select 'default ' || pg_get_userbyid(d.defaclrole) from pg_default_acl d
      where d.defaclacl::text ~ '(^|[{,])"?(anon|authenticated)='`;
    expect(left).toEqual([]);
    // Новая таблица после отзыва им тоже закрыта (права по умолчанию отобраны).
    await t.admin.sql`create table public.n54_probe (id int)`;
    const probe = await t.admin.sql<{ ok: boolean }[]>`
      select has_table_privilege('authenticated', 'public.n54_probe', 'select') as ok`;
    await t.admin.sql`drop table public.n54_probe`;
    expect(probe[0]!.ok).toBe(false);
    // Вызвать может только владелец: роль приложения — нет.
    await expect(t.app.sql`select app.revoke_api_roles()`).rejects.toThrow(/permission denied/);
  });

  it('функции SECURITY DEFINER: свой search_path и не исполняются кем угодно', async () => {
    const unsafe = await t.admin.sql<{ proname: string }[]>`
      select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('app', 'public', 'dm') and p.prosecdef
        and (not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
             or has_function_privilege('public', p.oid, 'execute'))`;
    expect(unsafe).toEqual([]);
  });

  // Ревью безопасности Р-21, docs/decisions.md п. О-31.
  it('функции контекста RLS встраиваются в запрос: без SET у функции', async () => {
    const fns = await t.admin.sql<{ proname: string; proconfig: string[] | null }[]>`
      select p.proname, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.proname in ('current_org_id', 'current_user_id')
      order by p.proname`;
    expect(fns).toEqual([
      { proname: 'current_org_id', proconfig: null },
      { proname: 'current_user_id', proconfig: null },
    ]);
    // Встроенная функция в плане раскрыта в своё тело: в проверке RLS она не вызывается на каждую строку.
    const plan = await t.app.sql<{ 'QUERY PLAN': string }[]>`
      explain (verbose, costs off) select app.current_org_id(), app.current_user_id()`;
    const text = plan.map((r) => r['QUERY PLAN']).join('\n');
    expect(text).toContain('current_setting');
    expect(text).not.toMatch(/current_(org|user)_id\(/);
  });

  it('функции контекста RLS не подменить функцией, оператором или типом из схемы впереди пути', async () => {
    await t.admin.sql.unsafe(`
      create schema evil_path;
      create function evil_path.current_setting(text, boolean) returns text
        language sql as $$ select '${ORG_B}' $$;
      create function evil_path.always(text, text) returns boolean
        language sql immutable as $$ select true $$;
      create operator evil_path.= (leftarg = text, rightarg = text, function = evil_path.always);
      create domain evil_path.uuid as text;
      grant usage on schema evil_path to buhuchet_app;
      grant execute on all functions in schema evil_path to buhuchet_app;`);
    try {
      const rows = await t.app.sql.begin(async (tx) => {
        await tx`select set_config('app.org_id', ${ORG_A}, true), set_config('app.user_id', '', true)`;
        await tx`set local search_path = evil_path, pg_catalog, public`;
        return tx<{ shadowed: string; org: string | null; user: string | null }[]>`
          select current_setting('app.org_id', true) as shadowed,
            app.current_org_id() as org, app.current_user_id() as user`;
      });
      // Без схемы в имени подмена срабатывает, у функций контекста — нет.
      expect(rows).toEqual([{ shadowed: ORG_B, org: ORG_A, user: null }]);
    } finally {
      await t.admin.sql`drop schema evil_path cascade`;
    }
  });

  it('справочники платформы приложение только читает', async () => {
    await t.admin.db.insert(gkedItems).values({
      code: 'A',
      name: 'Сельское хозяйство',
      level: 'section',
      sortOrder: 1,
    });
    await t.admin.db
      .insert(platformReference)
      .values({ key: 'holidays', payload: [], checksum: 'x', source: 'test' });
    expect(await t.app.db.select().from(gkedItems)).toHaveLength(1);
    expect(await t.app.db.select().from(platformReference)).toHaveLength(1);
    expect(await t.app.db.update(gkedItems).set({ name: 'Взлом' }).returning()).toEqual([]);
    expect(await t.app.db.delete(platformReference).returning()).toEqual([]);
    await expect(
      t.app.db.insert(gkedItems).values({ code: 'B', name: 'Б', level: 'section', sortOrder: 2 }),
    ).rejects.toThrow(rlsViolation);
  });

  it('запуски задач по расписанию приложение пишет и читает', async () => {
    const slot = new Date('2026-10-18T03:00:00Z');
    await t.app.db.insert(schedulerRuns).values({ job: 'test', slot });
    expect(await t.app.db.select().from(schedulerRuns)).toHaveLength(1);
  });
});
