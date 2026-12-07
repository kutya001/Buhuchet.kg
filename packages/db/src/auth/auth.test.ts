import { createHash, randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  changeOwnPassword,
  cleanupLoginAttempts,
  clearLoginAttempts,
  currentOrganization,
  endSession,
  findLogin,
  issueAdminCode,
  loadEmployeeAccess,
  recordLoginFailure,
  reserveLoginAttempt,
  sessionByToken,
  startSession,
  takeAdminCodeAttempt,
  useAdminCode,
  withUserContext,
} from './auth';
import { withOrgContext } from '../context';
import { createOrganization, type CreatedOrganization } from '../organizations';
import {
  adminLoginCodes,
  employees,
  loginAttempts,
  organizations,
  sessions,
  users,
} from '../schema';
import {
  createTestDatabase,
  databaseAvailable,
  seedAccessReference,
  type TestDatabase,
} from '../testing';

const newHash = () => createHash('sha256').update(randomBytes(32)).digest('hex');
const checkViolation = expect.objectContaining({
  cause: expect.objectContaining({ code: '23514' }),
});
const permissionDenied = expect.objectContaining({
  cause: expect.objectContaining({ code: '42501' }),
});

describe.skipIf(!databaseAvailable())('вход и сеансы в базе', () => {
  let t: TestDatabase;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  let adminId: string;

  const user = async (id: string) =>
    (await t.admin.db.select().from(users).where(eq(users.id, id)))[0]!;
  const attempts = async (login: string) =>
    (await t.admin.db.select().from(loginAttempts).where(eq(loginAttempts.login, login)))[0];

  beforeAll(async () => {
    t = await createTestDatabase();
    await seedAccessReference(t.admin.db);
    const [admin] = await t.admin.db
      .insert(users)
      .values({ login: 'platform-admin', passwordHash: 'hash-admin', isPlatformAdmin: true })
      .returning({ id: users.id });
    adminId = admin!.id;
    a = await createOrganization(t.app.db, {
      name: 'Организация А',
      inn: '01811201810456',
      slug: 'org-a',
      owner: { fullName: 'Токтомаматов Бекзат', login: 'Owner-A', passwordHash: 'hash-a' },
    });
    b = await createOrganization(t.app.db, {
      name: 'Организация Б',
      inn: '02811201810457',
      slug: 'org-b',
      owner: { fullName: 'Абдыкадырова Айгуль', login: 'owner-b', passwordHash: 'hash-b' },
    });
  });

  afterAll(async () => {
    await t?.drop();
  });

  it('логин ищется без учёта регистра, вместе с состоянием организации и сотрудника', async () => {
    const found = await findLogin(t.app.db, 'OWNER-a');
    expect(found).toMatchObject({
      userId: a.ownerUserId,
      orgId: a.orgId,
      login: 'owner-a',
      passwordHash: 'hash-a',
      isPlatformAdmin: false,
      userBlocked: false,
      mustChangePassword: true,
      employeeId: a.ownerEmployeeId,
      employeeActive: true,
      orgStatus: 'active',
      orgName: 'Организация А',
    });
    expect(await findLogin(t.app.db, 'nobody')).toBeNull();
    expect(await findLogin(t.app.db, 'platform-admin')).toMatchObject({
      isPlatformAdmin: true,
      orgId: null,
      employeeActive: null,
      orgStatus: null,
    });
  });

  it('попытка входа занимается до проверки пароля; пятая подряд закрывает вход на 15 минут', async () => {
    for (let i = 1; i <= 4; i++) {
      expect(await reserveLoginAttempt(t.app.db, 'owner-b')).toEqual({
        allowed: true,
        locked: false,
        lockedUntil: null,
      });
    }
    const before = Date.now();
    const fifth = await reserveLoginAttempt(t.app.db, 'owner-b');
    expect(fifth).toMatchObject({ allowed: true, locked: true });
    const minutes = (fifth.lockedUntil!.getTime() - before) / 60_000;
    expect(minutes).toBeGreaterThan(14.9);
    expect(minutes).toBeLessThan(15.1);
    // Пока вход закрыт, попытка не занимается и срок не продлевается — и при другом регистре логина.
    expect(await reserveLoginAttempt(t.app.db, ' OWNER-B ')).toEqual({
      allowed: false,
      locked: true,
      lockedUntil: fifth.lockedUntil,
    });

    // Прошло 15 минут: верный пароль снимает счёт, сеанс создаётся.
    await t.admin.db
      .update(loginAttempts)
      .set({ lockedUntil: new Date(Date.now() - 1000), failures: 3 })
      .where(eq(loginAttempts.login, 'owner-b'));
    expect(await reserveLoginAttempt(t.app.db, 'owner-b')).toMatchObject({
      allowed: true,
      locked: false,
    });
    await clearLoginAttempts(t.app.db, 'Owner-B');
    expect(await attempts('owner-b')).toBeUndefined();
    await startSession(t.app.db, { userId: b.ownerUserId, tokenHash: newHash() });
    expect((await user(b.ownerUserId)).lastLoginAt).not.toBeNull();
  });

  it('логин, которого нет, считается так же: пятая попытка закрывает вход', async () => {
    for (let i = 1; i <= 4; i++) {
      expect(await reserveLoginAttempt(t.app.db, 'nobody-here')).toMatchObject({
        allowed: true,
        locked: false,
      });
    }
    expect(await reserveLoginAttempt(t.app.db, 'nobody-here')).toMatchObject({
      allowed: true,
      locked: true,
    });
    expect(await reserveLoginAttempt(t.app.db, 'nobody-here')).toMatchObject({ allowed: false });
  });

  it('через час после последней попытки счёт забывается; очистка удаляет такие строки', async () => {
    const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);
    await t.admin.db.insert(loginAttempts).values([
      { login: 'old-tries', failures: 4, lastAttemptAt: minutesAgo(61) },
      { login: 'new-tries', failures: 4, lastAttemptAt: minutesAgo(59) },
    ]);
    // Четыре неверных больше часа назад — эта попытка снова первая.
    expect(await reserveLoginAttempt(t.app.db, 'old-tries')).toMatchObject({ locked: false });
    expect(await attempts('old-tries')).toMatchObject({ failures: 1 });
    // Четыре неверных меньше часа назад — эта пятая.
    expect(await reserveLoginAttempt(t.app.db, 'new-tries')).toMatchObject({ locked: true });

    await t.admin.db
      .update(loginAttempts)
      .set({ lastAttemptAt: minutesAgo(61) })
      .where(eq(loginAttempts.login, 'old-tries'));
    expect(await cleanupLoginAttempts(t.app.db)).toBeGreaterThanOrEqual(1);
    expect(await attempts('old-tries')).toBeUndefined();
    // Вход ещё закрыт — строка остаётся.
    expect(await attempts('new-tries')).toMatchObject({ failures: 0 });
  });

  it('счёт неверных паролей роль приложения не читает и не меняет напрямую', async () => {
    await expect(t.app.db.select().from(loginAttempts)).rejects.toThrow(permissionDenied);
    await expect(
      t.app.db.insert(loginAttempts).values({ login: 'forged', failures: 0 }),
    ).rejects.toThrow(permissionDenied);
    await expect(t.app.db.delete(loginAttempts)).rejects.toThrow(permissionDenied);
  });

  it('одновременные попытки: занять можно ровно пять, остальные отклоняются', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => reserveLoginAttempt(t.app.db, 'race-login')),
    );
    expect(results.filter((x) => x.allowed)).toHaveLength(5);
    expect(results.filter((x) => x.allowed && !x.locked)).toHaveLength(4);
  });

  // Блокировка входа после 10 неверных паролей подряд (docs/deviations.md п. О-11, миграция 0095).
  it('неверные пароли учётной записи: десятый закрывает вход — ровно одна из одновременных попыток', async () => {
    const results = await Promise.all(
      Array.from({ length: 15 }, () => recordLoginFailure(t.app.db, b.ownerUserId)),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    const row = await user(b.ownerUserId);
    expect(row.loginFailures).toBe(10);
    expect(row.loginLockedAt).not.toBeNull();
    expect(await findLogin(t.app.db, 'owner-b')).toMatchObject({
      loginLocked: true,
      isOwner: true,
    });
    // Логина нет — ничего не меняется; у администратора платформы счёта нет.
    expect(await recordLoginFailure(t.app.db, null)).toBe(false);
    for (let i = 0; i < 12; i++) expect(await recordLoginFailure(t.app.db, adminId)).toBe(false);
    expect(await user(adminId)).toMatchObject({ loginFailures: 0, loginLockedAt: null });
  });

  it('верный пароль снимает счёт, но не закрытый вход; его снимает новый пароль в своей организации', async () => {
    for (let i = 0; i < 3; i++) await recordLoginFailure(t.app.db, a.ownerUserId);
    expect((await user(a.ownerUserId)).loginFailures).toBe(3);
    await clearLoginAttempts(t.app.db, 'Owner-A');
    expect((await user(a.ownerUserId)).loginFailures).toBe(0);

    await clearLoginAttempts(t.app.db, 'owner-b');
    expect((await user(b.ownerUserId)).loginLockedAt).not.toBeNull();
    const unlock = (orgId: string, userId: string) =>
      withOrgContext(t.app.db, { orgId, userId }, async (tx) => {
        const [r] = await tx.execute<{ was: boolean }>(
          sql`select app.auth_account_unlock(${b.ownerUserId}) as was`,
        );
        return r!.was;
      });
    // Из чужой организации не снять.
    expect(await unlock(a.orgId, a.ownerUserId)).toBe(false);
    expect((await user(b.ownerUserId)).loginLockedAt).not.toBeNull();
    expect(await unlock(b.orgId, b.ownerUserId)).toBe(true);
    expect(await user(b.ownerUserId)).toMatchObject({ loginFailures: 0, loginLockedAt: null });
  });

  it('счёт и блокировку входа роль приложения напрямую не меняет', async () => {
    await expect(
      withOrgContext(t.app.db, { orgId: b.orgId, userId: b.ownerUserId }, (tx) =>
        tx
          .update(users)
          .set({ loginLockedAt: null, loginFailures: 0 })
          .where(eq(users.id, b.ownerUserId)),
      ),
    ).rejects.toThrow(permissionDenied);
  });

  // Код из Telegram при входе администратора платформы (docs/deviations.md п. О-13, миграция 0098).
  it('код входа администратора: только администратору, новый отменяет прежний, не больше 3 за 15 минут', async () => {
    const issue = (userId: string, token = newHash()) =>
      issueAdminCode(t.app.db, { userId, tokenHash: token, codeHash: 'code-hash' });
    expect(await issue(a.ownerUserId)).toEqual({ outcome: 'denied' });
    const first = newHash();
    expect(await issue(adminId, first)).toMatchObject({ outcome: 'ok' });
    const second = newHash();
    expect(await issue(adminId, second)).toMatchObject({ outcome: 'ok' });
    expect(await takeAdminCodeAttempt(t.app.db, first)).toBeNull();
    const attempt = await takeAdminCodeAttempt(t.app.db, second);
    expect(attempt).toMatchObject({
      userId: adminId,
      login: 'platform-admin',
      codeHash: 'code-hash',
    });
    expect(await issue(adminId)).toMatchObject({ outcome: 'ok' });
    expect(await issue(adminId)).toEqual({ outcome: 'limited' });
    // Окно прошло — снова можно; строки старше суток удаляются при следующем коде.
    await t.admin.db
      .update(adminLoginCodes)
      .set({ createdAt: new Date(Date.now() - 2 * 86_400_000) })
      .where(eq(adminLoginCodes.userId, adminId));
    expect(await issue(adminId)).toMatchObject({ outcome: 'ok' });
    expect(
      await t.admin.db.select().from(adminLoginCodes).where(eq(adminLoginCodes.userId, adminId)),
    ).toHaveLength(1);
  });

  it('код входа администратора: вводов не больше 5 даже одновременно; использовать — один раз', async () => {
    const token = newHash();
    await t.admin.db.delete(adminLoginCodes);
    await issueAdminCode(t.app.db, { userId: adminId, tokenHash: token, codeHash: 'h' });
    const results = await Promise.all(
      Array.from({ length: 12 }, () => takeAdminCodeAttempt(t.app.db, token)),
    );
    expect(results.filter(Boolean)).toHaveLength(5);
    const codeId = results.find(Boolean)!.codeId;
    const used = await Promise.all([
      useAdminCode(t.app.db, codeId),
      useAdminCode(t.app.db, codeId),
    ]);
    expect(used.filter(Boolean)).toHaveLength(1);
    // Истёкший код не используется.
    const late = newHash();
    await t.admin.db.delete(adminLoginCodes);
    await issueAdminCode(t.app.db, { userId: adminId, tokenHash: late, codeHash: 'h' });
    const [row] = await t.admin.db
      .update(adminLoginCodes)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .returning({ id: adminLoginCodes.id });
    expect(await takeAdminCodeAttempt(t.app.db, late)).toBeNull();
    expect(await useAdminCode(t.app.db, row!.id)).toBe(false);
  });

  it('код входа администратора: сменили пароль — код не действует, пределы считаются заново', async () => {
    const setPassword = (hash: string) =>
      t.admin.db.update(users).set({ passwordHash: hash }).where(eq(users.id, adminId));
    const issue = (token = newHash()) =>
      issueAdminCode(t.app.db, { userId: adminId, tokenHash: token, codeHash: 'h' });
    await t.admin.db.delete(adminLoginCodes);
    try {
      const token = newHash();
      await issue(token);
      const attempt = await takeAdminCodeAttempt(t.app.db, token);
      expect(attempt).not.toBeNull();
      await setPassword('hash-admin-2');
      expect(await takeAdminCodeAttempt(t.app.db, token)).toBeNull();
      expect(await useAdminCode(t.app.db, attempt!.codeId)).toBe(false);

      // Не больше 10 кодов за сутки без входа: окно 15 минут каждый раз «прошло».
      await t.admin.db.delete(adminLoginCodes);
      const back = () =>
        t.admin.db
          .update(adminLoginCodes)
          .set({ createdAt: new Date(Date.now() - 3600_000) })
          .where(eq(adminLoginCodes.userId, adminId));
      for (let i = 0; i < 10; i++) {
        expect(await issue()).toMatchObject({ outcome: 'ok' });
        await back();
      }
      expect(await issue()).toEqual({ outcome: 'limited_day' });

      // Коды, по которым вошли, в суточный предел не считаются.
      await t.admin.db.delete(adminLoginCodes);
      for (let i = 0; i < 10; i++) {
        const ok = newHash();
        expect(await issue(ok)).toMatchObject({ outcome: 'ok' });
        const taken = await takeAdminCodeAttempt(t.app.db, ok);
        expect(await useAdminCode(t.app.db, taken!.codeId)).toBe(true);
        await back();
      }
      expect(await issue()).toMatchObject({ outcome: 'ok' });

      // Новый пароль снимает и суточный предел, и предел за 15 минут.
      await t.admin.db.delete(adminLoginCodes);
      for (let i = 0; i < 10; i++) {
        await issue();
        await back();
      }
      expect(await issue()).toEqual({ outcome: 'limited_day' });
      await setPassword('hash-admin-3');
      expect(await issue()).toMatchObject({ outcome: 'ok' });
      await issue();
      await issue();
      expect(await issue()).toEqual({ outcome: 'limited' });
      await setPassword('hash-admin-4');
      expect(await issue()).toMatchObject({ outcome: 'ok' });
    } finally {
      await setPassword('hash-admin');
      await t.admin.db.delete(adminLoginCodes);
    }
  });

  it('коды входа администратора роль приложения не читает и не меняет напрямую', async () => {
    await expect(t.app.db.select().from(adminLoginCodes)).rejects.toThrow(permissionDenied);
    await expect(
      t.app.db.insert(adminLoginCodes).values({
        userId: adminId,
        tokenHash: newHash(),
        codeHash: 'x',
        passwordTag: 'x',
        expiresAt: new Date(),
      }),
    ).rejects.toThrow(permissionDenied);
    await expect(t.app.db.delete(adminLoginCodes)).rejects.toThrow(permissionDenied);
  });

  it('сеанс находится по хешу токена; продлевается не чаще раза в час', async () => {
    const tokenHash = newHash();
    const id = await startSession(t.app.db, { userId: a.ownerUserId, tokenHash });
    const s = await sessionByToken(t.app.db, tokenHash);
    expect(s).toEqual({
      sessionId: id,
      userId: a.ownerUserId,
      orgId: a.orgId,
      login: 'owner-a',
      isPlatformAdmin: false,
      mustChangePassword: true,
      userBlocked: false,
      employeeId: a.ownerEmployeeId,
      employeeActive: true,
      orgStatus: 'active',
      orgName: 'Организация А',
      touched: false,
    });
    expect(await sessionByToken(t.app.db, newHash())).toBeNull();

    const twoHoursAgo = new Date(Date.now() - 2 * 3600_000);
    await t.admin.db
      .update(sessions)
      .set({ lastSeenAt: twoHoursAgo, expiresAt: new Date(Date.now() + 3600_000) })
      .where(eq(sessions.id, id));
    expect(await sessionByToken(t.app.db, tokenHash)).toMatchObject({ touched: true });
    const [row] = await t.admin.db.select().from(sessions).where(eq(sessions.id, id));
    // Продлён на 1 день с этого обращения (docs/deviations.md, п. 5, решение 30.10.2026), но не дальше
    // 12 часов с входа (п. О-10): сеанс только что начат, поэтому до конца — 12 часов.
    const left = row!.expiresAt.getTime() - Date.now();
    expect(left).toBeGreaterThan(12 * 3600_000 - 60_000);
    expect(left).toBeLessThan(12 * 3600_000 + 60_000);
    expect(await sessionByToken(t.app.db, tokenHash)).toMatchObject({ touched: false });
  });

  it('сеанс не дольше 12 часов с входа, даже если им пользуются (п. О-10)', async () => {
    const tokenHash = newHash();
    const id = await startSession(t.app.db, { userId: a.ownerUserId, tokenHash });
    const elevenHoursAgo = new Date(Date.now() - 11 * 3600_000);
    await t.admin.db
      .update(sessions)
      .set({ createdAt: elevenHoursAgo, lastSeenAt: new Date(Date.now() - 2 * 3600_000) })
      .where(eq(sessions.id, id));
    expect(await sessionByToken(t.app.db, tokenHash)).toMatchObject({ touched: true });
    const [row] = await t.admin.db.select().from(sessions).where(eq(sessions.id, id));
    // Продление упирается в 12 часов с входа: остался час, а не сутки.
    const left = row!.expiresAt.getTime() - Date.now();
    expect(left).toBeGreaterThan(3600_000 - 60_000);
    expect(left).toBeLessThan(3600_000 + 60_000);

    await t.admin.db
      .update(sessions)
      .set({ createdAt: new Date(Date.now() - 12 * 3600_000 - 1000) })
      .where(eq(sessions.id, id));
    expect(await sessionByToken(t.app.db, tokenHash)).toBeNull();
    expect(await sessionByToken(t.app.db, tokenHash, { touch: false })).toBeNull();
  });

  it('прежний вызов без предела (старая версия сайта при выкладке) тоже соблюдает 12 часов', async () => {
    const tokenHash = newHash();
    const id = await startSession(t.app.db, { userId: a.ownerUserId, tokenHash });
    const call = () =>
      t.app.sql`select session_id from app.auth_session(${tokenHash}, 1, 60)`.then((r) => r.length);
    expect(await call()).toBe(1);
    await t.admin.db
      .update(sessions)
      .set({ createdAt: new Date(Date.now() - 12 * 3600_000 - 1000) })
      .where(eq(sessions.id, id));
    expect(await call()).toBe(0);
  });

  it('истёкший сеанс не действует, выход удаляет сеанс', async () => {
    const expired = newHash();
    const id = await startSession(t.app.db, { userId: a.ownerUserId, tokenHash: expired });
    await t.admin.db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(sessions.id, id));
    expect(await sessionByToken(t.app.db, expired)).toBeNull();

    const live = newHash();
    await startSession(t.app.db, { userId: a.ownerUserId, tokenHash: live });
    await endSession(t.app.db, live);
    expect(await sessionByToken(t.app.db, live)).toBeNull();
  });

  it('смена пароля: у текущего сеанса новый токен, остальные сеансы удалены', async () => {
    const current = newHash();
    const other = newHash();
    const sessionId = await startSession(t.app.db, { userId: a.ownerUserId, tokenHash: current });
    await startSession(t.app.db, { userId: a.ownerUserId, tokenHash: other });
    const bSession = newHash();
    await startSession(t.app.db, { userId: b.ownerUserId, tokenHash: bSession });
    await t.admin.db.insert(loginAttempts).values({ login: 'owner-a', failures: 2 });
    const version = (await user(a.ownerUserId)).version;

    const rotated = newHash();
    await withOrgContext(t.app.db, { orgId: a.orgId, userId: a.ownerUserId }, (tx) =>
      changeOwnPassword(tx, { sessionId, passwordHash: 'hash-a2', newTokenHash: rotated }),
    );
    expect(await sessionByToken(t.app.db, current)).toBeNull();
    expect(await sessionByToken(t.app.db, other)).toBeNull();
    expect(await sessionByToken(t.app.db, rotated)).toMatchObject({
      sessionId,
      mustChangePassword: false,
    });
    const after = await user(a.ownerUserId);
    expect(after.passwordHash).toBe('hash-a2');
    expect(after.version).toBe(version + 1);
    expect(await attempts('owner-a')).toBeUndefined();
    // Сеансы другого пользователя не тронуты.
    expect(await sessionByToken(t.app.db, bSession)).not.toBeNull();
  });

  it('сменить пароль можно только себе и только в своём сеансе', async () => {
    const bToken = newHash();
    const bSessionId = await startSession(t.app.db, { userId: b.ownerUserId, tokenHash: bToken });
    await expect(
      withOrgContext(t.app.db, { orgId: a.orgId, userId: a.ownerUserId }, (tx) =>
        changeOwnPassword(tx, {
          sessionId: bSessionId,
          passwordHash: 'stolen',
          newTokenHash: newHash(),
        }),
      ),
    ).rejects.toThrow();
    await expect(
      withOrgContext(t.app.db, { orgId: b.orgId }, (tx) =>
        changeOwnPassword(tx, {
          sessionId: bSessionId,
          passwordHash: 'stolen',
          newTokenHash: newHash(),
        }),
      ),
    ).rejects.toThrow();
    expect((await user(b.ownerUserId)).passwordHash).toBe('hash-b');
    expect(await sessionByToken(t.app.db, bToken)).not.toBeNull();
  });

  it('администратор платформы: сеанс без организации, пароль меняет без неё', async () => {
    const token = newHash();
    const sessionId = await startSession(t.app.db, { userId: adminId, tokenHash: token });
    expect(await sessionByToken(t.app.db, token)).toMatchObject({
      orgId: null,
      isPlatformAdmin: true,
      employeeId: null,
      orgStatus: null,
    });
    const rotated = newHash();
    await withUserContext(t.app.db, adminId, (tx) =>
      changeOwnPassword(tx, { sessionId, passwordHash: 'hash-admin2', newTokenHash: rotated }),
    );
    expect(await sessionByToken(t.app.db, rotated)).toMatchObject({ userId: adminId });
    expect((await user(adminId)).passwordHash).toBe('hash-admin2');
  });

  it('чужая организация не видна: сеансы организации Б из контекста А не читаются', async () => {
    const seen = await withOrgContext(t.app.db, { orgId: a.orgId }, (tx) =>
      tx.select().from(sessions),
    );
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((s) => s.orgId === a.orgId)).toBe(true);
    // Сеансов без контекста роль приложения не видит вовсе.
    expect(await t.app.db.select().from(sessions)).toEqual([]);
  });

  it('чужая организация не меняется и не создаётся: сеансы Б из контекста А', async () => {
    const bToken = newHash();
    await startSession(t.app.db, { userId: b.ownerUserId, tokenHash: bToken });
    const ctxA = { orgId: a.orgId, userId: a.ownerUserId };
    const changed = await withOrgContext(t.app.db, ctxA, (tx) =>
      tx
        .update(sessions)
        .set({ expiresAt: new Date(Date.now() + 365 * 86_400_000) })
        .where(eq(sessions.orgId, b.orgId))
        .returning({ id: sessions.id }),
    );
    expect(changed).toEqual([]);
    const deleted = await withOrgContext(t.app.db, ctxA, (tx) =>
      tx.delete(sessions).where(eq(sessions.orgId, b.orgId)).returning({ id: sessions.id }),
    );
    expect(deleted).toEqual([]);
    expect(await sessionByToken(t.app.db, bToken)).not.toBeNull();
    await expect(
      withOrgContext(t.app.db, ctxA, (tx) =>
        tx.insert(sessions).values({
          userId: b.ownerUserId,
          orgId: b.orgId,
          tokenHash: newHash(),
          expiresAt: new Date(Date.now() + 86_400_000),
        }),
      ),
    ).rejects.toThrow(
      expect.objectContaining({
        cause: expect.objectContaining({ message: expect.stringMatching(/row-level security/) }),
      }),
    );
  });

  it('права сотрудника: роль, права и области; сотрудник чужой организации не находится', async () => {
    const chiefRole = a.roles.find((r) => r.templateCode === 'chief')!;
    const [chiefUser] = await t.admin.db
      .insert(users)
      .values({ orgId: a.orgId, login: 'chief-a', passwordHash: 'hash' })
      .returning({ id: users.id });
    const [chief] = await t.admin.db
      .insert(employees)
      .values({
        orgId: a.orgId,
        userId: chiefUser!.id,
        fullName: 'Тилекова Алина',
        shortName: 'Тилекова А.',
        roleId: chiefRole.id,
      })
      .returning({ id: employees.id });

    const access = await withOrgContext(t.app.db, { orgId: a.orgId }, (tx) =>
      loadEmployeeAccess(tx, chief!.id),
    );
    expect(access).toMatchObject({
      fullName: 'Тилекова Алина',
      shortName: 'Тилекова А.',
      roleId: chiefRole.id,
      roleName: chiefRole.name,
      subject: { employeeId: chief!.id, isOwner: false },
    });
    expect(access!.subject.permissions.size).toBeGreaterThan(0);

    const owner = await withOrgContext(t.app.db, { orgId: a.orgId }, (tx) =>
      loadEmployeeAccess(tx, a.ownerEmployeeId),
    );
    expect(owner!.subject.isOwner).toBe(true);

    const foreign = await withOrgContext(t.app.db, { orgId: b.orgId }, (tx) =>
      loadEmployeeAccess(tx, chief!.id),
    );
    expect(foreign).toBeNull();
    expect(
      await withOrgContext(t.app.db, { orgId: b.orgId }, (tx) => currentOrganization(tx, a.orgId)),
    ).toBeNull();
    expect(
      await withOrgContext(t.app.db, { orgId: a.orgId }, (tx) => currentOrganization(tx, a.orgId)),
    ).toEqual({ id: a.orgId, name: 'Организация А', slug: 'org-a', inn: '01811201810456' });
  });

  it('состояние организации — только «активна» или «заблокирована»; причина необязательна', async () => {
    await expect(
      t.admin.db
        .update(organizations)
        .set({ status: 'paused' })
        .where(eq(organizations.id, b.orgId)),
    ).rejects.toThrow(checkViolation);
    await t.admin.db
      .update(organizations)
      .set({ status: 'blocked' })
      .where(eq(organizations.id, b.orgId));
    expect(await findLogin(t.app.db, 'owner-b')).toMatchObject({ orgStatus: 'blocked' });
  });
});
