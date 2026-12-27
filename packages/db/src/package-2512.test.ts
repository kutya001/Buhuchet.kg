import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aiUndoRows, markAiUndone } from './ai/ai-undo';
import type { Tx } from './client';
import { withOrgContext } from './context';
import { withUserContext } from './auth/auth';
import { createOrganization, type CreatedOrganization } from './organizations';
import { aiProposalLines, aiProposals, users } from './schema';
import {
  createTestDatabase,
  databaseAvailable,
  seedAccessReference,
  type TestDatabase,
} from './testing';

/**
 * Миграция 0214 (доработки 25.12.2026, П16): функции «Отменить изменение» сами отказывают чужой организации и
 * не автору; суточная уборка забывает анкету нового контрагента, которую так и не приняли.
 */
describe.skipIf(!databaseAvailable())('Миграция 0214: отмена изменения ИИ', () => {
  let db: TestDatabase;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  let other = '';
  const as = <T>(orgId: string, userId: string, fn: (tx: Tx) => Promise<T>) =>
    withOrgContext(db.app.db, { orgId, userId }, fn);

  /** Предложение сотрудника организации А с одной строкой. */
  const proposal = async (
    userId: string,
    line: { state: 'wait' | 'accepted'; after: Record<string, unknown> },
    p: { kind?: string; expiresAt?: Date; org?: null } = {},
  ) => {
    const id = randomUUID();
    const lineId = randomUUID();
    await db.admin.db.insert(aiProposals).values({
      id,
      orgId: p.org === null ? null : a.orgId,
      userId,
      kind: p.kind ?? 'sums',
      title: 'Проверка',
      state: line.state === 'accepted' ? 'done' : 'wait',
      expiresAt: p.expiresAt ?? new Date(Date.now() + 86_400_000),
    });
    await db.admin.db.insert(aiProposalLines).values({
      id: lineId,
      proposalId: id,
      orgId: p.org === null ? null : a.orgId,
      userId,
      ord: 1,
      entity: 'report',
      title: 'Строка',
      after: line.after,
      state: line.state,
      ...(line.state === 'accepted' ? { decidedAt: new Date() } : {}),
    });
    return { id, lineId };
  };

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedAccessReference(db.admin.db);
    const org = (n: 'a' | 'b', inn: string) =>
      createOrganization(db.app.db, {
        name: `Организация ${n}`,
        inn,
        slug: `pkg2512-${n}`,
        owner: { fullName: 'Владелец', login: `pkg2512-owner-${n}`, passwordHash: 'x' },
      });
    a = await org('a', '02512202610461');
    b = await org('b', '02512202610462');
    const [u] = await db.admin.db
      .insert(users)
      .values({ orgId: a.orgId, login: 'pkg2512-other', passwordHash: 'x' })
      .returning({ id: users.id });
    other = u!.id;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
  });

  it('чужая организация и не автор строк не видят и не отменяют; владелец — один раз', async () => {
    const { id, lineId } = await proposal(other, { state: 'accepted', after: { cells: ['x'] } });
    const third = randomUUID();
    for (const [org, user] of [
      [b.orgId, b.ownerUserId],
      [b.orgId, other],
      [a.orgId, third],
    ] as const) {
      expect(await as(org, user, (tx) => aiUndoRows(tx, id))).toEqual([]);
      expect(await as(org, user, (tx) => markAiUndone(tx, lineId))).toBe(false);
    }
    expect(await as(a.orgId, other, (tx) => aiUndoRows(tx, id))).toHaveLength(1);
    expect(await as(a.orgId, a.ownerUserId, (tx) => aiUndoRows(tx, id))).toHaveLength(1);
    expect(await as(a.orgId, a.ownerUserId, (tx) => markAiUndone(tx, lineId))).toBe(true);
    expect(await as(a.orgId, a.ownerUserId, (tx) => markAiUndone(tx, lineId))).toBe(false);
  });

  it('предложение администратора платформы (без организации): отменяет только он сам и не в организации', async () => {
    const made = await db.admin.db
      .insert(users)
      .values([
        { login: 'pkg224-admin', passwordHash: 'x', isPlatformAdmin: true },
        { login: 'pkg224-second', passwordHash: 'x', isPlatformAdmin: true },
      ])
      .returning({ id: users.id });
    const [author, second] = [made[0]!.id, made[1]!.id];
    const { id, lineId } = await proposal(
      author,
      { state: 'accepted', after: { cells: ['x'] } },
      { org: null },
    );
    const mark = (user: string) =>
      withUserContext(db.app.db, user, (tx) => markAiUndone(tx, lineId));
    expect(await mark(second)).toBe(false);
    expect(await as(a.orgId, author, (tx) => markAiUndone(tx, lineId))).toBe(false);
    expect(await withUserContext(db.app.db, second, (tx) => aiUndoRows(tx, id))).toEqual([]);
    expect(await mark(author)).toBe(true);
    expect(await mark(author)).toBe(false);
  });

  it('внутренняя проверка «автор или владелец» приложению закрыта', async () => {
    await expect(
      as(a.orgId, a.ownerUserId, (tx) =>
        tx.execute(sql`select app.ai_undo_allowed(${a.orgId}::uuid, ${other}::uuid)`),
      ),
    ).rejects.toThrow(
      expect.objectContaining({ cause: expect.objectContaining({ code: '42501' }) }),
    );
  });

  it('уборка: срок вышел — анкета забыта, у ждущего предложения остаётся', async () => {
    const after = { cells: ['ОсОО'], draft: { phone: '+996555100111' } };
    const past = await proposal(
      other,
      { state: 'wait', after },
      {
        kind: 'cp_new',
        expiresAt: new Date(Date.now() - 1000),
      },
    );
    const live = await proposal(other, { state: 'wait', after }, { kind: 'cp_new' });
    await db.app.db.execute(sql`select app.ai_cleanup(365, 90, 30)`);
    const saved = async (id: string) =>
      (await db.admin.db.select().from(aiProposalLines).where(eq(aiProposalLines.id, id)))[0]!
        .after;
    expect(await saved(past.lineId)).toEqual({ cells: ['ОсОО'] });
    expect(await saved(live.lineId)).toEqual(after);
  });
});
