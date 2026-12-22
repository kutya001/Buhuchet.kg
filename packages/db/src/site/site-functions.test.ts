import { randomUUID } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withUserContext } from '../auth/auth';
import type { Tx } from '../client';
import { withOrgContext } from '../context';
import { createOrganization, type CreatedOrganization } from '../organizations';
import {
  auditLog,
  bellNotifications,
  organizations,
  orgSettings,
  orgSitePhotos,
  orgSites,
  orgSubscriptions,
  siteComplaints,
  subscriptionPlans,
  users,
} from '../schema';
import {
  adminSiteComplaintDone,
  adminSiteComplaints,
  adminSiteSetOff,
  adminSites,
  adminSiteTemplateSave,
  siteComplaintAdd,
  siteMapRows,
  sitePublic,
  siteReviewNotice,
} from './site';
import {
  createTestDatabase,
  databaseAvailable,
  seedAccessReference,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from '../testing';

/**
 * Доработки 20.12.2026, этап 1 плана стенда v212–v214 — миграция 0207: функции сайта без входа и Админки
 * (`SECURITY DEFINER`, видят все организации): site_public, site_map, site_complaint_add, site_review_notice,
 * admin_sites, admin_site_set_off, admin_site_complaint_done, admin_site_template_save; права роли приложения
 * на полку фото (`org_site_photos_insert_guard`, `org_site_photos_update_guard`). Сайт без входа — только опубликованный, не снятый, с функцией
 * «Сайт», у активной организации с подпиской не старше 30 дней; функции Админки работают только у
 * администратора платформы — сотрудник организации получает пустой ответ.
 */

const TODAY = '2026-12-21';

/** Отказ базы с кодом ошибки (42501 — права и политика). */
const pgError = (code: string) =>
  expect.objectContaining({ cause: expect.objectContaining({ code }) });
const SNAP = { tpl: 'std', theme: {}, blocks: [], btns: [], seo: {} };

describe.skipIf(!databaseAvailable())('Миграция 0207: функции сайта организации', () => {
  let db: TestDatabase;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  let adminId = '';
  const asAdmin = <T>(fn: (tx: Tx) => Promise<T>) => withUserContext(db.app.db, adminId, fn);
  const asOwnerA = <T>(fn: (tx: Tx) => Promise<T>) =>
    withOrgContext(db.app.db, { orgId: a.orgId, userId: a.ownerUserId }, fn);
  const visible = (slug: string) => sitePublic(db.app.db, slug, TODAY);

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedAccessReference(db.admin.db);
    await seedAllPlatformDictionaries(db.admin.db);
    const owner = (login: string) => ({ fullName: 'Владелец', login, passwordHash: 'x' });
    a = await createOrganization(db.app.db, {
      name: 'Организация А',
      inn: '01912202110461',
      slug: 'site1-a',
      owner: owner('site1-owner-a'),
    });
    b = await createOrganization(db.app.db, {
      name: 'Организация Б',
      inn: '02912202110462',
      slug: 'site1-b',
      owner: owner('site1-owner-b'),
    });
    const [admin] = await db.admin.db
      .insert(users)
      .values({ login: 'site1-platform', passwordHash: '!', isPlatformAdmin: true })
      .returning({ id: users.id });
    adminId = admin!.id;
    const [plan] = await db.admin.db
      .select({ id: subscriptionPlans.id })
      .from(subscriptionPlans)
      .limit(1);
    for (const o of [a, b]) {
      // Подписку новой организации заводит createOrganization — ставим «Оплачено до» далеко вперёд.
      await db.admin.db
        .insert(orgSubscriptions)
        .values({ orgId: o.orgId, planId: plan!.id, seats: 10, paidUntil: '2099-12-31' })
        .onConflictDoUpdate({ target: orgSubscriptions.orgId, set: { paidUntil: '2099-12-31' } });
      await db.admin.db
        .update(orgSettings)
        .set({ features: sql`${orgSettings.features} || '{"site": true}'::jsonb` })
        .where(eq(orgSettings.orgId, o.orgId));
    }
    // А — опубликованный сайт, Б — только черновик.
    await db.admin.db.insert(orgSites).values([
      { orgId: a.orgId, draft: SNAP, published: SNAP, publishedAt: new Date(), rulesOk: true },
      { orgId: b.orgId, draft: SNAP },
    ]);
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('сайт без входа: только опубликованный сайт активной организации с функцией «Сайт»; черновик — нет', async () => {
    expect(await visible('site1-a')).toMatchObject({ orgId: a.orgId, formsOff: false });
    expect(await visible('site1-b')).toBeNull();
    expect(await visible('no-such-site')).toBeNull();
    expect((await siteMapRows(db.app.db, TODAY)).map((x) => x.slug)).toEqual(['site1-a']);

    const setA = (v: Partial<typeof organizations.$inferInsert>) =>
      db.admin.db.update(organizations).set(v).where(eq(organizations.id, a.orgId));
    const paid = (paidUntil: string) =>
      db.admin.db
        .update(orgSubscriptions)
        .set({ paidUntil })
        .where(eq(orgSubscriptions.orgId, a.orgId));
    try {
      await paid('2026-12-01');
      expect(await visible('site1-a')).toMatchObject({ formsOff: true });
      await paid('2026-11-20');
      expect(await visible('site1-a')).toBeNull();
    } finally {
      await paid('2099-12-31');
    }
    try {
      await setA({ status: 'blocked' });
      expect(await visible('site1-a')).toBeNull();
    } finally {
      await setA({ status: 'active' });
    }
    try {
      await db.admin.db
        .update(orgSettings)
        .set({ features: sql`${orgSettings.features} || '{"site": false}'::jsonb` })
        .where(eq(orgSettings.orgId, a.orgId));
      expect(await visible('site1-a')).toBeNull();
    } finally {
      await db.admin.db
        .update(orgSettings)
        .set({ features: sql`${orgSettings.features} || '{"site": true}'::jsonb` })
        .where(eq(orgSettings.orgId, a.orgId));
    }
    expect(await visible('site1-a')).not.toBeNull();
  });

  it('функции Админки: сотрудник организации получает пустой ответ, администратор — снимает и разрешает', async () => {
    expect(await asOwnerA((tx) => adminSites(tx, TODAY))).toEqual([]);
    expect(await asOwnerA((tx) => adminSiteSetOff(tx, a.orgId, 'Своими руками'))).toBeNull();
    expect(
      await asOwnerA((tx) =>
        adminSiteTemplateSave(tx, {
          code: 'site1-own',
          name: 'Свой',
          description: '',
          style: 'std',
          theme: {},
          blocks: ['head', 'foot'],
          active: true,
          sort: 900,
          version: null,
        }),
      ),
    ).toBeNull();
    expect(await visible('site1-a')).not.toBeNull();

    const rows = await asAdmin((tx) => adminSites(tx, TODAY));
    // В списке — опубликованные и снятые сайты; черновик Б, который ещё не публиковали, — нет.
    expect(rows.map((x) => x.orgId)).toEqual([a.orgId]);
    expect(await asAdmin((tx) => adminSiteSetOff(tx, a.orgId, 'Чужой логотип'))).toEqual(
      expect.any(Number),
    );
    expect(await visible('site1-a')).toBeNull();
    expect(await asAdmin((tx) => adminSiteSetOff(tx, a.orgId, null))).toEqual(expect.any(Number));
    expect(await visible('site1-a')).not.toBeNull();
  });

  it('жалоба: только на видимый сайт; разбирает только администратор и один раз; роль приложения таблицу не читает', async () => {
    const add = (slug: string) =>
      siteComplaintAdd(db.app.db, {
        slug,
        reason: 'stolen',
        body: 'Фото с чужого сайта',
        ipHash: 'h',
        today: TODAY,
        tgText: 'Жалоба',
        bellText: 'Жалоба',
        now: new Date(),
      });
    expect(await add('site1-b')).toBeNull();
    const c = await add('site1-a');
    expect(c).toMatchObject({ orgId: a.orgId, orgName: 'Организация А' });
    await expect(asOwnerA((tx) => tx.select().from(siteComplaints))).rejects.toThrow();
    // Тексты жалоб всех организаций — только администратору платформы: сотруднику — пусто.
    expect(await asOwnerA((tx) => adminSiteComplaints(tx))).toEqual([]);
    expect((await asAdmin((tx) => adminSiteComplaints(tx))).map((x) => x.id)).toContain(c!.id);
    expect(await asOwnerA((tx) => adminSiteComplaintDone(tx, c!.id, 'Нарушения нет'))).toBeNull();
    expect(await asAdmin((tx) => adminSiteComplaintDone(tx, c!.id, 'Нарушения нет'))).toBe(a.orgId);
    expect(await asAdmin((tx) => adminSiteComplaintDone(tx, c!.id, 'Ещё раз'))).toBeNull();
  });

  it('жалоба пишется в историю организации: причина без текста и без автора', async () => {
    const before = await db.admin.db
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(and(eq(auditLog.orgId, a.orgId), eq(auditLog.action, 'site_complaint')));
    const saved = await siteComplaintAdd(db.app.db, {
      slug: 'site1-a',
      reason: 'fraud',
      body: 'Текст жалобы не для истории',
      ipHash: 'hist',
      today: TODAY,
      tgText: '',
      bellText: 'Жалоба на сайт',
      now: new Date(),
    });
    expect(saved?.orgId).toBe(a.orgId);
    const rows = await db.admin.db
      .select({
        entity: auditLog.entity,
        entityId: auditLog.entityId,
        reason: auditLog.reason,
        actor: auditLog.actorUserId,
        changes: auditLog.changes,
      })
      .from(auditLog)
      .where(and(eq(auditLog.orgId, a.orgId), eq(auditLog.action, 'site_complaint')))
      .orderBy(asc(auditLog.at), asc(auditLog.id));
    expect(rows).toHaveLength(before.length + 1);
    expect(rows.at(-1)).toEqual({
      entity: 'organization',
      entityId: a.orgId,
      reason: 'fraud',
      actor: null,
      changes: [],
    });
    expect(JSON.stringify(rows)).not.toContain('Текст жалобы');
  });

  it('«Отправить на проверку»: администраторам — только у снятого сайта, ждущего проверки, и один раз', async () => {
    const notice = () =>
      asOwnerA((tx) =>
        siteReviewNotice(tx, { tgText: '', bellText: 'На проверку', now: new Date() }),
      );
    await expect(notice()).rejects.toThrow(pgError('42501'));
    const reviewAt = new Date();
    await db.admin.db
      .update(orgSites)
      .set({ offReason: 'Чужие фото', offAt: reviewAt, reviewAt })
      .where(eq(orgSites.orgId, a.orgId));
    try {
      expect(await notice()).toBe(0);
      await notice();
      const bell = await db.admin.db
        .select({ target: bellNotifications.targetKind, id: bellNotifications.targetId })
        .from(bellNotifications)
        .where(
          and(eq(bellNotifications.userId, adminId), eq(bellNotifications.event, 'site_review')),
        );
      expect(bell).toEqual([{ target: 'admin_site', id: 'sites' }]);
      // Без вошедшего и без организации — отказ.
      await expect(
        withUserContext(db.app.db, adminId, (tx) =>
          siteReviewNotice(tx, { tgText: '', bellText: 'x', now: new Date() }),
        ),
      ).rejects.toThrow(pgError('42501'));
    } finally {
      await db.admin.db
        .update(orgSites)
        .set({ offReason: null, offAt: null, reviewAt: null })
        .where(eq(orgSites.orgId, a.orgId));
    }
  });

  it('полка фото: строку вставляют только от своего имени и без отметки; меняют только «убрано», обратно и у обложки — нет', async () => {
    const row = (o: Partial<typeof orgSitePhotos.$inferInsert> = {}) => ({
      id: randomUUID(),
      storageKey: `org/${a.orgId}/site-photo/${randomUUID()}.png`,
      shape: 'wide' as const,
      width: 10,
      height: 10,
      bytes: 100,
      ...o,
    });
    const inA = <T>(fn: (tx: Tx) => Promise<T>) => asOwnerA(fn);
    await expect(
      inA((tx) => tx.insert(orgSitePhotos).values(row({ createdBy: b.ownerUserId }))),
    ).rejects.toThrow(pgError('42501'));
    await expect(
      inA((tx) => tx.insert(orgSitePhotos).values(row({ deletedAt: new Date() }))),
    ).rejects.toThrow(pgError('42501'));
    const own = row();
    const cover = row({ yt: 'dQw4w9WgXcQ' });
    await inA((tx) => tx.insert(orgSitePhotos).values([own, cover]));
    // Другие столбцы закрыты, «убрано» — можно один раз.
    await expect(
      inA((tx) => tx.update(orgSitePhotos).set({ width: 20 }).where(eq(orgSitePhotos.id, own.id))),
    ).rejects.toThrow(pgError('42501'));
    const mark = (id: string) =>
      inA((tx) =>
        tx
          .update(orgSitePhotos)
          .set({ deletedAt: new Date() })
          .where(eq(orgSitePhotos.id, id))
          .returning({ id: orgSitePhotos.id }),
      );
    // Чужая организация не помечает фото А: строки не видно.
    expect(
      await withOrgContext(db.app.db, { orgId: b.orgId, userId: b.ownerUserId }, (tx) =>
        tx
          .update(orgSitePhotos)
          .set({ deletedAt: new Date() })
          .where(eq(orgSitePhotos.id, own.id))
          .returning({ id: orgSitePhotos.id }),
      ),
    ).toEqual([]);
    expect(await mark(own.id)).toEqual([{ id: own.id }]);
    expect(await mark(own.id)).toEqual([]);
    expect(await mark(cover.id)).toEqual([]);
    await expect(
      inA((tx) =>
        tx.update(orgSitePhotos).set({ deletedAt: null }).where(eq(orgSitePhotos.id, own.id)),
      ),
    ).resolves.toBeDefined();
    const [back] = await db.admin.db
      .select({ deletedAt: orgSitePhotos.deletedAt })
      .from(orgSitePhotos)
      .where(eq(orgSitePhotos.id, own.id));
    expect(back?.deletedAt).not.toBeNull();
  });
});
