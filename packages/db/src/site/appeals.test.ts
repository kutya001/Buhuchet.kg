import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withUserContext } from '../auth/auth';
import type { Tx } from '../client';
import { withOrgContext } from '../context';
import { contractorScope } from '../contractors/contractors';
import { createOrganization, type CreatedOrganization } from '../organizations';
import {
  auditLog,
  contractorPages,
  contractors,
  organizations,
  orgSettings,
  orgSites,
  orgSlugHistory,
  orgSubscriptions,
  siteAppealMessages,
  siteAppeals,
  siteViews,
  subscriptionPlans,
  users,
} from '../schema';
import {
  createTestDatabase,
  databaseAvailable,
  seedAccessReference,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from '../testing';
import {
  contractorPageMessage,
  contractorPageMessages,
  getSiteAppeal,
  insertSiteAppealAnswer,
  patchSiteAppeal,
  siteAppealAdd,
  siteAppealCounts,
  siteAppealRepeatMark,
  siteAppealRepeatOrgs,
  siteAppealStaff,
  siteCleanup,
  siteMoved,
  siteSpamPhone,
  siteViewAdd,
} from './appeals';
import { siteViewDays, adminSiteSetOff, adminSiteWrites, adminSites, sitePublic } from './site';

/**
 * Доработки 20.12.2026, этап 2 плана стенда v212–v214 — миграция 0208: обращения посетителей и контрагентов
 * (функции `SECURITY DEFINER`), прежний адрес организации 90 дней, «Написать нам» у администратора, повторное
 * уведомление и уборка. Роль приложения обращения не заводит и не удаляет, прежние адреса не пишет.
 */

const TODAY = '2026-12-22';
const DAY = 24 * 60 * 60 * 1000;
const PHONE = '+996555100200';
const pgError = (code: string) =>
  expect.objectContaining({ cause: expect.objectContaining({ code }) });
const SNAP = { tpl: 'std', theme: {}, blocks: [], btns: [], seo: {} };

describe.skipIf(!databaseAvailable())('Миграция 0208: обращения и прежние адреса', () => {
  let db: TestDatabase;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  let adminId = '';
  let cpA = '';
  let cpB = '';
  const asAdmin = <T>(fn: (tx: Tx) => Promise<T>) => withUserContext(db.app.db, adminId, fn);
  const asOwner = <T>(o: CreatedOrganization, fn: (tx: Tx) => Promise<T>) =>
    withOrgContext(db.app.db, { orgId: o.orgId, userId: o.ownerUserId }, fn);
  const guest = <T>(o: CreatedOrganization, fn: (tx: Tx) => Promise<T>) =>
    withOrgContext(db.app.db, { orgId: o.orgId, userId: null }, fn);
  const lead = (phone: string, over: Partial<Parameters<typeof siteAppealAdd>[1]> = {}) => ({
    kind: 'lead' as const,
    name: 'Айгуль',
    phone,
    tg: null,
    firm: null,
    needs: [] as string[],
    body: 'Нужен бухгалтер',
    ipHash: 'h',
    today: TODAY,
    ...over,
  });
  const all = { cps: undefined };
  const setSite = (o: CreatedOrganization, v: Partial<typeof orgSites.$inferInsert>) =>
    db.admin.db.update(orgSites).set(v).where(eq(orgSites.orgId, o.orgId));
  const slugOf = async (o: CreatedOrganization, slug: string) => {
    await asOwner(o, (tx) =>
      tx.update(organizations).set({ slug }).where(eq(organizations.id, o.orgId)),
    );
  };

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedAccessReference(db.admin.db);
    await seedAllPlatformDictionaries(db.admin.db);
    const owner = (login: string) => ({ fullName: 'Владелец', login, passwordHash: 'x' });
    a = await createOrganization(db.app.db, {
      name: 'Организация А',
      inn: '01912202110461',
      slug: 'ap-a',
      owner: owner('ap-owner-a'),
    });
    b = await createOrganization(db.app.db, {
      name: 'Организация Б',
      inn: '02912202110462',
      slug: 'ap-b',
      owner: owner('ap-owner-b'),
    });
    const [admin] = await db.admin.db
      .insert(users)
      .values({ login: 'ap-platform', passwordHash: '!', isPlatformAdmin: true })
      .returning({ id: users.id });
    adminId = admin!.id;
    const [plan] = await db.admin.db
      .select({ id: subscriptionPlans.id })
      .from(subscriptionPlans)
      .limit(1);
    const ids: string[] = [];
    for (const o of [a, b]) {
      await db.admin.db
        .insert(orgSubscriptions)
        .values({ orgId: o.orgId, planId: plan!.id, seats: 10, paidUntil: '2099-12-31' })
        .onConflictDoUpdate({ target: orgSubscriptions.orgId, set: { paidUntil: '2099-12-31' } });
      await db.admin.db
        .update(orgSettings)
        .set({ features: sql`${orgSettings.features} || '{"site": true, "cppage": true}'::jsonb` })
        .where(eq(orgSettings.orgId, o.orgId));
      const [cp] = await db.admin.db
        .insert(contractors)
        .values({
          orgId: o.orgId,
          name: `Контрагент ${o === a ? 'А' : 'Б'}`,
          inn: o === a ? '01111199910011' : '02222199910022',
          phone: '+996700111222',
          formCode: sql`(select code from ownership_forms order by code limit 1)`,
          startDate: '2026-01-01',
        })
        .returning({ id: contractors.id });
      ids.push(cp!.id);
      await db.admin.db
        .insert(contractorPages)
        .values({ orgId: o.orgId, contractorId: cp!.id, code: '123456', enabled: true })
        .onConflictDoUpdate({ target: contractorPages.contractorId, set: { enabled: true } });
    }
    [cpA, cpB] = ids as [string, string];
    await db.admin.db.insert(orgSites).values(
      [a, b].map((o) => ({
        orgId: o.orgId,
        draft: SNAP,
        published: SNAP,
        publishedAt: new Date(),
        rulesOk: true,
      })),
    );
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('«Написать нам»: новое, повтор с того же телефона за сутки дописывается, через сутки — новое', async () => {
    const first = await guest(a, (tx) => siteAppealAdd(tx, lead(PHONE)));
    expect(first).toEqual({ outcome: 'new', id: expect.any(String) });
    const again = await guest(a, (tx) =>
      siteAppealAdd(
        tx,
        lead(PHONE, { kind: 'q', body: 'И ещё вопрос', tg: '@drugoy', needs: ['Отчёты'] }),
      ),
    );
    expect(again).toEqual({ outcome: 'merged', id: first.id });
    const card = await asOwner(a, (tx) => getSiteAppeal(tx, all, first.id!));
    expect(card).toMatchObject({
      kind: 'lead',
      status: 'new',
      text: 'Нужен бухгалтер',
      // Telegram повтора первое обращение не меняет: чужой так подменил бы контакт.
      tg: null,
      repeats: 1,
      more: [{ kind: 'q', body: 'И ещё вопрос', needs: ['Отчёты'], tg: '@drugoy' }],
    });
    // Тот же телефон у другой организации — её обращение, а не дописанное к чужому.
    const other = await guest(b, (tx) => siteAppealAdd(tx, lead(PHONE)));
    expect(other.outcome).toBe('new');
    expect(other.id).not.toBe(first.id);
    await db.admin.db
      .update(siteAppeals)
      .set({ createdAt: new Date(Date.now() - DAY - 60_000) })
      .where(eq(siteAppeals.id, first.id!));
    const later = await guest(a, (tx) => siteAppealAdd(tx, lead(PHONE)));
    expect(later.outcome).toBe('new');
    expect(later.id).not.toBe(first.id);
    const hist = await db.admin.db
      .select({ action: auditLog.action, actor: auditLog.actorUserId, changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.entity, 'site_appeal'), eq(auditLog.entityId, first.id!)))
      .orderBy(asc(auditLog.at));
    expect(hist).toEqual([
      { action: 'create', actor: null, changes: [] },
      { action: 'ap_repeat', actor: null, changes: [] },
    ]);
  });

  it('две одновременные отправки с одного телефона — одно обращение', async () => {
    const res = await Promise.all(
      [1, 2, 3].map((n) =>
        guest(a, (tx) => siteAppealAdd(tx, lead('+996555100333', { body: `Раз ${n}` }))),
      ),
    );
    expect(res.map((x) => x.outcome).sort()).toEqual(['merged', 'merged', 'new']);
    expect(new Set(res.map((x) => x.id)).size).toBe(1);
  });

  it('форма выключена администратором, сайт снят, демо, спам и вошедший — обращения нет', async () => {
    const send = (phone: string) => guest(a, (tx) => siteAppealAdd(tx, lead(phone)));
    const count = async (phone: string) =>
      (await db.admin.db.select().from(siteAppeals).where(eq(siteAppeals.phone, phone))).length;
    const p = '+996555100444';
    // Сотрудник сам выключатель не трогает.
    expect(await asOwner(a, (tx) => adminSiteWrites(tx, a.orgId, true))).toBeNull();
    expect(await asAdmin((tx) => adminSiteWrites(tx, a.orgId, true))).toEqual(expect.any(Number));
    expect(await asAdmin((tx) => adminSiteWrites(tx, a.orgId, true))).toBeNull();
    try {
      expect(await sitePublic(db.app.db, 'ap-a', TODAY)).toMatchObject({
        formsOff: false,
        writesOff: true,
      });
      expect(await send(p)).toEqual({ outcome: 'closed', id: null });
    } finally {
      expect(await asAdmin((tx) => adminSiteWrites(tx, a.orgId, false))).toEqual(
        expect.any(Number),
      );
    }
    await asAdmin((tx) => adminSiteSetOff(tx, a.orgId, 'Чужие фото'));
    try {
      expect((await send(p)).outcome).toBe('closed');
    } finally {
      await asAdmin((tx) => adminSiteSetOff(tx, a.orgId, null));
    }
    await db.admin.db
      .update(organizations)
      .set({ isDemo: true })
      .where(eq(organizations.id, a.orgId));
    try {
      expect((await send(p)).outcome).toBe('demo');
    } finally {
      await db.admin.db
        .update(organizations)
        .set({ isDemo: false })
        .where(eq(organizations.id, a.orgId));
    }
    expect(await count(p)).toBe(0);
    await expect(asOwner(a, (tx) => siteAppealAdd(tx, lead(p)))).rejects.toThrow(pgError('42501'));
    // «Спам»: только телефон из обращения этой организации; работает и у снятого с публикации сайта.
    await asOwner(a, (tx) => siteSpamPhone(tx, p, true));
    expect((await send(p)).outcome).toBe('new');
    await setSite(a, { offReason: 'Проверка', offAt: new Date() });
    await asOwner(a, (tx) => siteSpamPhone(tx, p, true));
    await setSite(a, { offReason: null, offAt: null });
    expect((await send(p)).outcome).toBe('spam');
    expect((await guest(b, (tx) => siteAppealAdd(tx, lead(p)))).outcome).toBe('new');
    expect(await count(p)).toBe(2);
    await asOwner(a, (tx) => siteSpamPhone(tx, p, false));
    expect((await send(p)).outcome).toBe('merged');
  });

  it('роль приложения обращения не заводит и не удаляет, прежние адреса не пишет', async () => {
    await expect(
      asOwner(a, (tx) => tx.insert(siteAppeals).values({ kind: 'lead', name: 'x', phone: PHONE })),
    ).rejects.toThrow(pgError('42501'));
    await expect(asOwner(a, (tx) => tx.delete(siteAppeals))).rejects.toThrow(pgError('42501'));
    await expect(
      asOwner(a, (tx) => tx.insert(orgSlugHistory).values({ slug: 'free', until: TODAY })),
    ).rejects.toThrow(pgError('42501'));
    await expect(asOwner(a, (tx) => tx.delete(orgSlugHistory))).rejects.toThrow(pgError('42501'));
  });

  it('«Написать бухгалтеру»: в открытое обращение или новое; чужой контрагент, скрытый раздел и закрытая страница — нет', async () => {
    const say = (text: string, cp = cpA) => guest(a, (tx) => contractorPageMessage(tx, cp, text));
    const m1 = await say('Когда сдадите отчёт?');
    const m2 = await say('И ещё: сколько платить?');
    expect(m2!.appealId).toBe(m1!.appealId);
    await asOwner(a, async (tx) => {
      const card = await getSiteAppeal(tx, all, m1!.appealId, { lock: true });
      expect(card).toMatchObject({ kind: 'cp', name: 'Контрагент А', contractorId: cpA });
      await insertSiteAppealAnswer(tx, {
        appealId: m1!.appealId,
        userId: a.ownerUserId,
        body: 'Завтра',
      });
      await patchSiteAppeal(tx, m1!.appealId, {
        status: 'done',
        result: 'answered',
        closedAt: new Date(),
      });
    });
    const page = await guest(a, (tx) => contractorPageMessages(tx, cpA, 2));
    expect(page).toMatchObject({ total: 3, answers: 1 });
    expect(page.items.map((x) => [x.mine, x.text])).toEqual([
      [true, 'И ещё: сколько платить?'],
      [false, 'Завтра'],
    ]);
    const m3 = await say('Новый вопрос');
    expect(m3!.appealId).not.toBe(m1!.appealId);
    // Двойная отправка того же текста — в то же обращение и без второй строки; через минуту — уже новое сообщение.
    expect(await say('Новый вопрос')).toEqual({ appealId: m3!.appealId, messageId: null });
    const twice = await Promise.all([say('Разом'), say('Разом')]);
    expect(twice.filter((x) => x!.messageId)).toHaveLength(1);
    await db.admin.db
      .update(siteAppealMessages)
      .set({ createdAt: new Date(Date.now() - 61_000) })
      .where(eq(siteAppealMessages.id, m3!.messageId!));
    expect((await say('Новый вопрос'))!.messageId).not.toBeNull();
    // Контрагент другой организации.
    expect(await say('Чужой', cpB)).toBeNull();
    const pages = (v: Partial<typeof contractorPages.$inferInsert>) =>
      db.admin.db.update(contractorPages).set(v).where(eq(contractorPages.contractorId, cpA));
    try {
      await pages({ hiddenSections: ['msg'] });
      expect(await say('Скрыт')).toBeNull();
      await pages({ hiddenSections: [], closedAt: new Date() });
      expect(await say('Закрыта')).toBeNull();
    } finally {
      await pages({ hiddenSections: [], closedAt: null });
    }
    await expect(
      asOwner(a, (tx) => contractorPageMessage(tx, cpA, 'От сотрудника')),
    ).rejects.toThrow(pgError('42501'));
  });

  it('видимость: сообщения контрагента — по области «Контрагентов», обращения с сайта — всем; чужая организация не видна', async () => {
    const [own] = await siteStaff(a);
    const [ap] = await db.admin.db
      .select({ id: siteAppeals.id })
      .from(siteAppeals)
      .where(and(eq(siteAppeals.orgId, a.orgId), eq(siteAppeals.kind, 'cp')))
      .limit(1);
    const get = (o: CreatedOrganization, viewer: Parameters<typeof getSiteAppeal>[1]) =>
      asOwner(o, (tx) => getSiteAppeal(tx, viewer, ap!.id));
    expect(await get(a, all)).not.toBeNull();
    // Контрагент не закреплён за сотрудником — область «Свои» сообщение не показывает.
    expect(await get(a, { cps: contractorScope(own!.employeeId) })).toBeNull();
    expect(await get(a, { cps: false })).toBeNull();
    expect(await get(b, all)).toBeNull();
    const counts = (v: Parameters<typeof siteAppealCounts>[1]) =>
      asOwner(a, (tx) => siteAppealCounts(tx, v));
    // Счёт сверяем с самими строками: другие тесты файла заводят свои обращения.
    const fresh = async (o: CreatedOrganization) =>
      db.admin.db
        .select({ kind: siteAppeals.kind })
        .from(siteAppeals)
        .where(and(eq(siteAppeals.orgId, o.orgId), eq(siteAppeals.status, 'new')));
    const own2 = await fresh(a);
    expect(own2.some((x) => x.kind === 'cp')).toBe(true);
    expect((await counts(all)).new).toBe(own2.length);
    expect((await counts({ cps: false })).new).toBe(own2.filter((x) => x.kind !== 'cp').length);
    expect((await asOwner(b, (tx) => siteAppealCounts(tx, all))).new).toBe((await fresh(b)).length);
    // Правка — только своей организации: строки чужой нет.
    await asOwner(b, (tx) => patchSiteAppeal(tx, ap!.id, { note: 'чужая' }));
    expect((await get(a, all))?.note).toBe('');
  });
  const siteStaff = (o: CreatedOrganization) => asOwner(o, (tx) => siteAppealStaff(tx));

  it('прежний адрес 90 дней ведёт на новый и другой организации не отдаётся; вернулась на свой — запись уходит', async () => {
    await slugOf(a, 'ap-a-new');
    expect(await siteMoved(db.app.db, 'AP-A', TODAY)).toBe('ap-a-new');
    const rows = () =>
      asOwner(a, (tx) =>
        tx.select({ slug: orgSlugHistory.slug, until: orgSlugHistory.until }).from(orgSlugHistory),
      );
    const [row] = await rows();
    expect(row!.slug).toBe('ap-a');
    const bishkek = new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
    expect(Math.round((Date.parse(row!.until) - Date.parse(bishkek)) / DAY)).toBe(90);
    // Чужая организация адрес не займёт ни сменой, ни созданием — ответ как у занятого адреса.
    const taken = expect.objectContaining({
      cause: expect.objectContaining({
        code: '23505',
        constraint_name: 'organizations_slug_unique',
      }),
    });
    await expect(slugOf(b, 'ap-a')).rejects.toThrow(taken);
    await expect(
      createOrganization(db.app.db, {
        name: 'Организация В',
        inn: '03912202110463',
        slug: 'ap-a',
        owner: { fullName: 'Владелец', login: 'ap-owner-c', passwordHash: 'x' },
      }),
    ).rejects.toThrow('занят');
    // Срок вышел: переадресации нет, адрес свободен.
    expect(await siteMoved(db.app.db, 'ap-a', '2099-01-01')).toBeNull();
    // Сайт по новому адресу не виден — прежний ничего не выдаёт.
    await setSite(a, { offReason: 'Проверка', offAt: new Date() });
    expect(await siteMoved(db.app.db, 'ap-a', TODAY)).toBeNull();
    await setSite(a, { offReason: null, offAt: null });
    await slugOf(a, 'ap-a');
    expect((await rows()).map((x) => x.slug)).toEqual(['ap-a-new']);
    expect(await siteMoved(db.app.db, 'ap-a-new', TODAY)).toBe('ap-a');
    expect(await asOwner(b, (tx) => tx.select().from(orgSlugHistory))).toEqual([]);
    await db.admin.db
      .update(orgSlugHistory)
      .set({ until: '2020-01-01' })
      .where(eq(orgSlugHistory.slug, 'ap-a-new'));
    await slugOf(b, 'ap-a-new');
    await slugOf(b, 'ap-b');
  });

  it('триггерную функцию прежних адресов роль приложения на свою таблицу не повесит', async () => {
    await expect(
      asOwner(a, async (tx) => {
        await tx.execute(sql`create temp table slug_fake (id uuid, slug text)`);
        await tx.execute(sql`create trigger slug_fake_t after insert on slug_fake
          for each row execute function app.org_slug_history_keep()`);
      }),
    ).rejects.toThrow(pgError('42501'));
  });

  it('просмотры — по дням и только видимого сайта; «обращений за 30 дней» — без сообщений контрагентов', async () => {
    await siteViewAdd(db.app.db, 'ap-a', TODAY);
    await siteViewAdd(db.app.db, 'ap-a', TODAY);
    await siteViewAdd(db.app.db, 'no-such-site', TODAY);
    expect(
      await db.admin.db.select({ org: siteViews.orgId, n: siteViews.views }).from(siteViews),
    ).toEqual([{ org: a.orgId, n: 2 }]);
    // Счётчик редактора: свои дни с начала срока; чужая организация их не видит.
    expect(await asOwner(a, (tx) => siteViewDays(tx, TODAY))).toEqual([{ day: TODAY, n: 2 }]);
    expect(await asOwner(a, (tx) => siteViewDays(tx, '2099-01-01'))).toEqual([]);
    expect(await asOwner(b, (tx) => siteViewDays(tx, TODAY))).toEqual([]);
    const rows = await asAdmin((tx) => adminSites(tx, TODAY));
    const web = await db.admin.db
      .select({ id: siteAppeals.id })
      .from(siteAppeals)
      .where(and(eq(siteAppeals.orgId, a.orgId), sql`${siteAppeals.kind} <> 'cp'`));
    expect(rows.find((x) => x.orgId === a.orgId)).toMatchObject({
      views30: 2,
      appeals30: web.length,
    });
  });

  it('повторное уведомление: только «Новые» с сайта, отметка — один раз; функции — только задаче', async () => {
    const orgs = await siteAppealRepeatOrgs(db.app.db, new Date(Date.now() + DAY));
    expect(orgs.sort()).toEqual([a.orgId, b.orgId].sort());
    expect(await siteAppealRepeatOrgs(db.app.db, new Date(Date.now() - 30 * DAY))).toEqual([]);
    const [ap] = await db.admin.db
      .select({ id: siteAppeals.id })
      .from(siteAppeals)
      .where(and(eq(siteAppeals.orgId, b.orgId), eq(siteAppeals.status, 'new')))
      .limit(1);
    const mark = (o: CreatedOrganization) => guest(o, (tx) => siteAppealRepeatMark(tx, ap!.id));
    expect(await mark(a)).toBe(false);
    expect(await asOwner(b, (tx) => siteAppealRepeatMark(tx, ap!.id))).toBe(false);
    expect(await mark(b)).toBe(true);
    expect(await mark(b)).toBe(false);
  });

  it('уборка: закрытые старше 12 месяцев удаляются, из которых создан контрагент — остаются', async () => {
    const old = new Date(Date.now() - 370 * DAY);
    const add = async (phone: string, created: string | null) => {
      const x = await guest(a, (tx) => siteAppealAdd(tx, lead(phone)));
      await db.admin.db
        .update(siteAppeals)
        .set({
          status: 'done',
          result: 'answered',
          closedAt: old,
          createdContractorId: created,
        })
        .where(eq(siteAppeals.id, x.id!));
      return x.id!;
    };
    const gone = await add('+996555100501', null);
    const kept = await add('+996555100502', cpA);
    await expect(asOwner(a, (tx) => tx.execute(sql`select app.site_cleanup()`))).rejects.toThrow(
      pgError('42501'),
    );
    expect(await siteCleanup(db.app.db)).toBe(1);
    const left = (await db.admin.db.select({ id: siteAppeals.id }).from(siteAppeals)).map(
      (x) => x.id,
    );
    expect(left).toContain(kept);
    expect(left).not.toContain(gone);
  });
});
