import { fixedClock } from '@buhuchet/adapters';
import { schema, withOrgContext } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaffFixture } from '../../../testing';
import { mgmtDueJob } from './notices-job';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

describe.skipIf(!databaseAvailable())('«Учёт»: напоминания об оплате', () => {
  let f: Fixture;
  let rent = '';
  const db = () => f.t.admin.db;
  const on = (day: string) => {
    const clock = fixedClock(`${day}T03:00:00Z`);
    return mgmtDueJob.run({ ...f.deps, clock }, clock.now());
  };
  const rows = (event: 'ma_due') =>
    db()
      .select({
        userId: schema.bellNotifications.userId,
        text: schema.bellNotifications.text,
        need: schema.bellNotifications.need,
        key: schema.bellNotifications.eventKey,
        target: schema.bellNotifications.targetId,
      })
      .from(schema.bellNotifications)
      .where(eq(schema.bellNotifications.event, event));

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(db());
    for (const o of [f.a, f.b]) {
      await db()
        .update(schema.orgSettings)
        .set({ features: { mgmt: o === f.a } })
        .where(eq(schema.orgSettings.orgId, o.orgId));
      await db().insert(schema.firmSettings).values({ orgId: o.orgId, since: '2026-10-01' });
      const [cat] = await db()
        .insert(schema.firmCategories)
        .values({ orgId: o.orgId, name: 'Аренда' })
        .returning({ id: schema.firmCategories.id });
      const [r] = await db()
        .insert(schema.firmRecurring)
        .values({
          orgId: o.orgId,
          direction: 'out',
          amount: 40_000_00,
          estimated: true,
          categoryId: cat!.id,
          frequency: 'm',
          fromMonth: '2026-10-01',
          day: 25,
          name: 'Аренда офиса',
        })
        .returning({ id: schema.firmRecurring.id });
      if (o === f.a) rent = r!.id;
    }
    // «Учёт» видит роль «старший»: зарплату всех — нет.
    await db()
      .insert(schema.rolePermissions)
      .values({ orgId: f.a.orgId, roleId: f.roleIds.senior, permissionId: 'maView' })
      .onConflictDoNothing();
  });
  afterAll(() => f.t.drop());

  it('платёж: за 3 дня, в день срока и один раз после него, без повторов', async () => {
    expect(await on('2026-10-21')).toBe(0);
    const seers = [f.a.ownerUserId, f.people['senior-a']!.userId];
    await on('2026-10-22');
    const first = await rows('ma_due');
    expect(first.map((r) => r.userId)).toEqual(expect.arrayContaining(seers));
    expect(first.map((r) => r.userId)).not.toContain(f.people['acc-a']!.userId);
    expect(new Set(first.map((r) => r.key))).toEqual(
      new Set([`ma_due:r${rent}:2026-10:2026-10-25:soon`]),
    );
    expect(first[0]).toMatchObject({ need: 'maView', target: 'cal' });
    expect(first[0]!.text.replace(/\u00a0/g, ' ')).toBe(
      'Аренда офиса: оплатить примерно 40 000 сом до 25.10.2026',
    );
    expect(await on('2026-10-22')).toBe(0);
    expect(await on('2026-10-23')).toBe(0);
    expect(await on('2026-10-25')).toBe(first.length);
    expect(await on('2026-10-26')).toBe(first.length);
    expect(await on('2026-10-27')).toBe(0);
  });

  it('счёт поставщика — точной суммой, оплаченный — без напоминания', async () => {
    const [cat] = await db()
      .select({ id: schema.firmCategories.id })
      .from(schema.firmCategories)
      .where(eq(schema.firmCategories.orgId, f.a.orgId));
    const bill = async (note: string, paid: boolean) => {
      const [e] = await db()
        .insert(schema.firmExpenses)
        .values({
          orgId: f.a.orgId,
          expenseDate: '2026-11-01',
          categoryId: cat!.id,
          month: '2026-11-01',
          amount: 12_345_00,
          dueDate: '2026-11-12',
          note,
        })
        .returning({ id: schema.firmExpenses.id });
      if (paid)
        await db().insert(schema.firmExpensePayments).values({
          orgId: f.a.orgId,
          expenseId: e!.id,
          paidOn: '2026-11-02',
          amount: 12_345_00,
          accountKind: 'cash',
        });
      return e!.id;
    };
    const [due, paid] = [await bill('Ждёт', false), await bill('Оплачен', true)];
    await on('2026-11-09');
    const keys = (await rows('ma_due')).filter((r) => r.key?.includes('2026-11-12'));
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.every((r) => r.key!.includes(due))).toBe(true);
    expect(keys.some((r) => r.key!.includes(paid))).toBe(false);
    expect(keys[0]!.text.replace(/\u00a0/g, ' ')).toContain('оплатить 12 345 сом до 12.11.2026');
  });

  it('учёт выключен — напоминаний нет, чужая организация их не видит', async () => {
    const ids = await db()
      .select({ id: schema.bellNotifications.id })
      .from(schema.bellNotifications)
      .where(
        and(
          eq(schema.bellNotifications.orgId, f.b.orgId),
          eq(schema.bellNotifications.event, 'ma_due'),
        ),
      );
    expect(ids).toEqual([]);
    const seen = await withOrgContext(
      f.t.app.db,
      { orgId: f.b.orgId, userId: f.b.ownerUserId },
      (tx) =>
        tx
          .select({ id: schema.bellNotifications.id })
          .from(schema.bellNotifications)
          .where(eq(schema.bellNotifications.event, 'ma_due')),
    );
    expect(seen).toEqual([]);
  });
});
