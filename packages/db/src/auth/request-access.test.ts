import { createHash, randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEmployeeAccess, sessionAccessByToken, sessionByToken, startSession } from './auth';
import { withOrgContext } from '../context';
import { createOrganization, type CreatedOrganization } from '../organizations';
import { employees, organizations, roles, users } from '../schema';
import { orgSubscriptionClosed } from '../subscriptions/subscriptions';
import {
  createTestDatabase,
  databaseAvailable,
  seedAccessReference,
  type TestDatabase,
} from '../testing';

/*
 * Аудит 06.12.2026, этап 3, поток С, Н-61 (миграция 0195): сеанс, права и подписка одним вызовом
 * `app.request_access` — те же ответы, что прежние три шага общего слоя API (`sessionByToken`,
 * `loadEmployeeAccess`, `orgSubscriptionClosed` в контексте организации), и только организация сеанса.
 */

const newHash = () => createHash('sha256').update(randomBytes(32)).digest('hex');

describe.skipIf(!databaseAvailable())('Сеанс, права и подписка одним вызовом (Н-61)', () => {
  let t: TestDatabase;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  let demo: CreatedOrganization;

  /** Прежний путь общего слоя: сеанс, затем права и подписка в контексте организации сеанса. */
  const before = async (tokenHash: string, today: string) => {
    const session = await sessionByToken(t.app.db, tokenHash, { touch: false });
    if (!session?.orgId || !session.employeeId) return { session, access: null, closed: false };
    const { access, closed } = await withOrgContext(
      t.app.db,
      { orgId: session.orgId, userId: session.userId },
      async (tx) => ({
        access: await loadEmployeeAccess(tx, session.employeeId!),
        closed: await orgSubscriptionClosed(tx, today),
      }),
    );
    return { session, access, closed };
  };
  const now = (tokenHash: string, today: string) =>
    sessionAccessByToken(t.app.db, tokenHash, { touch: false, today });
  /** Права как отсортированный список: Set в сравнении не порядок, а содержимое. */
  const plain = (x: Awaited<ReturnType<typeof before>>['access']) =>
    x && { ...x, subject: { ...x.subject, permissions: [...x.subject.permissions].sort() } };

  beforeAll(async () => {
    t = await createTestDatabase();
    await seedAccessReference(t.admin.db);
    const owner = (login: string) => ({ fullName: 'Владелец Тестовый', login, passwordHash: 'x' });
    a = await createOrganization(t.app.db, {
      name: 'Организация А',
      inn: '01712201810460',
      slug: 'ra-a',
      owner: owner('ra-owner-a'),
      subscription: null,
    });
    b = await createOrganization(t.app.db, {
      name: 'Организация Б',
      inn: '02712201810461',
      slug: 'ra-b',
      owner: owner('ra-owner-b'),
      subscription: null,
    });
    demo = await createOrganization(t.app.db, {
      name: 'Демо',
      inn: '02712201810462',
      slug: 'ra-demo',
      owner: owner('ra-owner-demo'),
      subscription: null,
    });
    await t.admin.db
      .update(organizations)
      .set({ isDemo: true })
      .where(eq(organizations.id, demo.orgId));
    // Подписка А и Б — «Оплачено до» 20.12.2026 (запуск тарификации 20.11.2026 даёт 30 дней).
    await t.admin.db.execute(sql`select app.subscriptions_launch('2026-11-20'::date)`);
  });

  afterAll(async () => {
    await t?.drop();
  });

  it('сотрудник: сеанс, права, области и подписка — как прежние три шага', async () => {
    // Бухгалтер А с ролью шаблона «Бухгалтер»: права и области не как у владельца.
    const accRole = a.roles.find((r) => r.templateCode === 'acc')!;
    const [accUser] = await t.admin.db
      .insert(users)
      .values({ login: 'ra-acc-a', passwordHash: 'x', orgId: a.orgId })
      .returning({ id: users.id });
    await t.admin.db.insert(employees).values({
      orgId: a.orgId,
      userId: accUser!.id,
      fullName: 'Бухгалтер Тестовый',
      shortName: 'Бухгалтер Т.',
      roleId: accRole.id,
    });
    for (const userId of [a.ownerUserId, accUser!.id, b.ownerUserId, demo.ownerUserId]) {
      const tokenHash = newHash();
      await startSession(t.app.db, { userId, tokenHash });
      for (const today of ['2026-12-07', '2026-12-25']) {
        const was = await before(tokenHash, today);
        const got = await now(tokenHash, today);
        expect(got!.session).toEqual(was.session);
        expect(plain(got!.access)).toEqual(plain(was.access));
        expect(got!.closed, `${userId} ${today}`).toBe(was.closed);
      }
    }
  });

  it('подписка: до «Оплачено до» открыт, после — закрыт, у демо — никогда', async () => {
    const sessionOf = async (userId: string) => {
      const tokenHash = newHash();
      await startSession(t.app.db, { userId, tokenHash });
      return tokenHash;
    };
    const ha = await sessionOf(a.ownerUserId);
    const hd = await sessionOf(demo.ownerUserId);
    expect((await now(ha, '2026-12-20'))!.closed).toBe(false);
    expect((await now(ha, '2026-12-21'))!.closed).toBe(true);
    expect((await now(hd, '2030-01-01'))!.closed).toBe(false);
  });

  it('только организация сеанса: роль и права — своей организации; чужой токен и администратор платформы', async () => {
    const hb = newHash();
    await startSession(t.app.db, { userId: b.ownerUserId, tokenHash: hb });
    const got = (await now(hb, '2026-12-07'))!;
    expect(got.session.orgId).toBe(b.orgId);
    expect(got.access!.subject.employeeId).toBe(b.ownerEmployeeId);
    expect(b.roles.map((r) => r.id)).toContain(got.access!.roleId);
    expect(a.roles.map((r) => r.id)).not.toContain(got.access!.roleId);
    const [role] = await t.admin.db
      .select({ orgId: roles.orgId })
      .from(roles)
      .where(eq(roles.id, got.access!.roleId));
    expect(role!.orgId).toBe(b.orgId);
    // Второй рубеж к условиям `org_id` функции: сотрудника нельзя привязать к роли чужой организации —
    // внешний ключ (role_id, org_id), поэтому чужие права через роль в ответ не попадут.
    await expect(
      t.admin.db
        .update(employees)
        .set({ roleId: a.roles[0]!.id })
        .where(eq(employees.id, b.ownerEmployeeId)),
    ).rejects.toThrow();

    // Неизвестный токен — ничего.
    expect(await now(newHash(), '2026-12-07')).toBeNull();

    // Администратор платформы — сеанс без прав организации и без подписки.
    const [admin] = await t.admin.db
      .insert(users)
      .values({ login: 'ra-platform', passwordHash: 'x', isPlatformAdmin: true })
      .returning({ id: users.id });
    const ha = newHash();
    await startSession(t.app.db, { userId: admin!.id, tokenHash: ha });
    expect(await now(ha, '2026-12-25')).toMatchObject({
      session: { userId: admin!.id, orgId: null, isPlatformAdmin: true },
      access: null,
      closed: false,
    });
  });

  it('функцию зовёт только роль приложения', async () => {
    const [row] = await t.admin.db.execute<{ app: boolean; pub: boolean; dm: boolean }>(sql`
      select
        has_function_privilege('buhuchet_app', 'app.request_access(text, integer, integer, integer, date)', 'execute') as app,
        has_function_privilege('public', 'app.request_access(text, integer, integer, integer, date)', 'execute') as pub,
        has_function_privilege('buhuchet_dm_org', 'app.request_access(text, integer, integer, integer, date)', 'execute') as dm`);
    expect(row).toEqual({ app: true, pub: false, dm: false });
  });
});
