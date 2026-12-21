import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabaseAt, databaseAvailable, type TestDatabase } from './testing';

/*
 * Миграция 0206 (доработки 20.12.2026, мини П6; docs/deviations.md п. О-202): при выходе правки каждому
 * действующему сотруднику без фото — одна строка колокольчика «Дополните профиль: добавьте фото» (открывает
 * «Мой профиль»); заблокированному — нет; строка с тем же ключом события второй раз не появляется.
 */

const ORG = {
  a: '00000000-0000-4000-8000-000000020601',
  b: '00000000-0000-4000-8000-000000020602',
} as const;
const ROLE = {
  a: '00000000-0000-4000-8000-000000020611',
  b: '00000000-0000-4000-8000-000000020612',
} as const;
const USER = {
  ownerA: '00000000-0000-4000-8000-000000020621',
  blockedA: '00000000-0000-4000-8000-000000020622',
  ownerB: '00000000-0000-4000-8000-000000020623',
  seededB: '00000000-0000-4000-8000-000000020624',
} as const;

describe.skipIf(!databaseAvailable())(
  'Миграция 0206: строка колокольчика «Дополните профиль» действующим сотрудникам',
  () => {
    let db: TestDatabase & { migrateRest(): Promise<void> };
    const exec = <T>(q: ReturnType<typeof sql>) =>
      db.admin.db.execute(q) as unknown as Promise<T[]>;

    beforeAll(async () => {
      db = await createTestDatabaseAt('0205_tax_urgent_2012');
      await exec(sql`
        insert into organizations (id, name, slug, inn, status) values
          (${ORG.a}::uuid, 'Фирма А', 'bell-0206-a', '02012202010461', 'active'),
          (${ORG.b}::uuid, 'Фирма Б', 'bell-0206-b', '02012202010462', 'active')`);
      await exec(sql`
        insert into roles (id, org_id, name) values
          (${ROLE.a}::uuid, ${ORG.a}::uuid, 'Бухгалтер'),
          (${ROLE.b}::uuid, ${ORG.b}::uuid, 'Бухгалтер')`);
      await exec(sql`
        insert into users (id, login, password_hash, org_id) values
          (${USER.ownerA}::uuid, 'bell-0206-owner-a', 'x', ${ORG.a}::uuid),
          (${USER.blockedA}::uuid, 'bell-0206-blocked-a', 'x', ${ORG.a}::uuid),
          (${USER.ownerB}::uuid, 'bell-0206-owner-b', 'x', ${ORG.b}::uuid),
          (${USER.seededB}::uuid, 'bell-0206-seeded-b', 'x', ${ORG.b}::uuid)`);
      await exec(sql`
        insert into employees (org_id, user_id, full_name, short_name, role_id, active) values
          (${ORG.a}::uuid, ${USER.ownerA}::uuid, 'Асанов Асан', 'Асан А.', ${ROLE.a}::uuid, true),
          (${ORG.a}::uuid, ${USER.blockedA}::uuid, 'Бекова Бермет', 'Бермет Б.', ${ROLE.a}::uuid, false),
          (${ORG.b}::uuid, ${USER.ownerB}::uuid, 'Сыдыков Эркин', 'Эркин С.', ${ROLE.b}::uuid, true),
          (${ORG.b}::uuid, ${USER.seededB}::uuid, 'Токтосунова Айгуль', 'Айгуль Т.', ${ROLE.b}::uuid, true)`);
      // Строка с ключом события уже есть (повторный запуск правки) — второй не будет.
      await exec(sql`
        insert into bell_notifications (org_id, user_id, kind, event, target_kind, target_id, text, event_key)
        select ${ORG.b}::uuid, ${USER.seededB}::uuid, 'other', 'profile_fill', 'profile', e.id::text,
          'Дополните профиль: добавьте фото', 'profile_fill_v214'
        from employees e where e.user_id = ${USER.seededB}::uuid`);
      await db.migrateRest();
    });

    afterAll(async () => {
      await db?.drop();
    });

    it('по одной строке действующим без фото в каждой организации; заблокированному — нет; повтора нет', async () => {
      const rows = await exec<{
        org_id: string;
        user_id: string;
        target_kind: string;
        text: string;
      }>(sql`
        select org_id, user_id, target_kind, text from bell_notifications
        where event_key = 'profile_fill_v214' order by user_id`);
      expect(rows).toEqual([
        {
          org_id: ORG.a,
          user_id: USER.ownerA,
          target_kind: 'profile',
          text: 'Дополните профиль: добавьте фото',
        },
        {
          org_id: ORG.b,
          user_id: USER.ownerB,
          target_kind: 'profile',
          text: 'Дополните профиль: добавьте фото',
        },
        {
          org_id: ORG.b,
          user_id: USER.seededB,
          target_kind: 'profile',
          text: 'Дополните профиль: добавьте фото',
        },
      ]);
    });
  },
);
