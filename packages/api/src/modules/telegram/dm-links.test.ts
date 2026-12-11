import { fixedClock } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { bishkekDate, DM_LINK_DAY_MAX, formatDateRu } from '@buhuchet/domain';
import { DmLinkCodeResult, DmLinkReady } from '@buhuchet/shared';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import {
  apiRequest,
  createStaffFixture,
  createTestDeps,
  linkTelegram,
  signIn,
  TEST_ORIGIN,
  TEST_PASSWORD,
} from '../../testing';
import { DM_LINK_NOTICE_KEYS, dmLinkExpiryJob, dmLinkSiteUrl } from './dm-links';

/*
 * Сообщения о ссылках на дашборды (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке,
 * блок 5, пункт 12; этап 2; прототип v207 `dlTell`, `dlDaily`, шаблоны `tgDlClosed`, `tgDlSoon`,
 * `tgDlOpened`): «закрыта неверными кодами» и «до конца срока 7 дней» — выдавшему и владельцам,
 * «открыт дашборд» — только выдавшему и только с «Сообщать мне об открытиях». Telegram с кнопкой
 * «Открыть» на окно ссылки и строка колокольчика; повтор ничего не добавляет.
 */

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
const { bellNotifications, dmDashboards, dmLinkLog, dmLinks, dmTemplates, telegramOutbox } = schema;

const BASE = 'https://test.buhuchet.kg';
const DAY_MS = 86_400_000;
const CHAT = { ownerA: 7301, seniorA: 7302, ownerB: 7303 } as const;
const DASH = {
  pages: [
    {
      id: 'p1',
      n: 'Сводка',
      items: [{ id: 'i1', k: 'card', x: 0, y: 0, w: 3, h: 2, v: [{ f: 'n', a: 'sum' }] }],
    },
  ],
  flt: [],
};

describe.skipIf(!databaseAvailable())('Витрина данных: сообщения о ссылках на дашборды', () => {
  let f: Fixture;
  let app: ReturnType<typeof createApp>;
  const cookies: Record<string, string> = {};
  let tplId = '';

  const userOf = (login: string) =>
    login === 'owner-a'
      ? f.a.ownerUserId
      : login === 'owner-b'
        ? f.b.ownerUserId
        : f.people[login]!.userId;
  const issue = async (login: string, name: string, notify = false) => {
    const res = await apiRequest(app, 'POST', '/api/dm/links', cookies[login], {
      templateId: tplId,
      name,
      term: 30,
      contractorId: null,
      params: null,
      code: '7aB3',
      notify,
    });
    expect(res.status, await res.clone().text()).toBe(201);
    return DmLinkReady.parse(await res.json());
  };
  let ipN = 0;
  const enter = async (slug: string, code: string, name = 'Айбек') => {
    const res = await app.request(`/api/d/${slug}/code`, {
      method: 'POST',
      headers: {
        origin: TEST_ORIGIN,
        'x-forwarded-for': `192.0.2.${++ipN}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ code, name }),
    });
    return DmLinkCodeResult.parse(await res.json()).outcome;
  };
  const outbox = (linkId: string) =>
    f.t.admin.db
      .select()
      .from(telegramOutbox)
      .where(
        and(
          eq(telegramOutbox.kind, 'dm_link'),
          sql`${telegramOutbox.dedupeKey} like ${`%${linkId}%`}`,
        ),
      )
      .orderBy(telegramOutbox.createdAt, telegramOutbox.id);
  const bell = (linkId: string) =>
    f.t.admin.db
      .select()
      .from(bellNotifications)
      .where(
        and(eq(bellNotifications.targetKind, 'dm_link'), eq(bellNotifications.targetId, linkId)),
      )
      .orderBy(bellNotifications.createdAt, bellNotifications.id);

  beforeAll(async () => {
    f = await createStaffFixture();
    app = createApp(
      createTestDeps({
        db: f.t.app.db,
        config: { ...createTestDeps().config, APP_BASE_URL: BASE },
      }),
    );
    for (const login of ['owner-a', 'senior-a', 'owner-b']) {
      cookies[login] = await signIn(app, login, TEST_PASSWORD);
    }
    await linkTelegram(app, cookies['owner-a']!, CHAT.ownerA, 'owner_a');
    await linkTelegram(app, cookies['senior-a']!, CHAT.seniorA, 'senior_a');
    await linkTelegram(app, cookies['owner-b']!, CHAT.ownerB, 'owner_b');
    const db = f.t.admin.db;
    await seedAllPlatformDictionaries(db);
    // «Старший» в А выдаёт ссылки, но не владелец.
    await db.insert(schema.rolePermissions).values(
      ['dmView', 'dmLinks'].map((permissionId) => ({
        orgId: f.a.orgId,
        roleId: f.roleIds.senior,
        permissionId,
      })),
    );
    await db
      .update(schema.roleScopes)
      .set({ scope: 'all' })
      .where(
        and(eq(schema.roleScopes.roleId, f.roleIds.senior), eq(schema.roleScopes.permGroup, 'cps')),
      );
    for (const orgId of [f.a.orgId, f.b.orgId]) {
      await db
        .update(schema.orgSettings)
        .set({ dashLinks: true })
        .where(eq(schema.orgSettings.orgId, orgId));
    }
    const [t] = await db
      .insert(dmTemplates)
      .values({
        code: 'msg-dash',
        name: 'Дашборд для ссылки',
        module: 'cps',
        state: 'published',
        columns: [{ code: 'n', name: 'Число', type: 'int', total: true, contractor: false }],
      })
      .returning({ id: dmTemplates.id });
    tplId = t!.id;
    await db.insert(schema.dmTemplateSql).values({ templateId: tplId, query: 'select 1 as n' });
    await db.insert(dmDashboards).values({ templateId: tplId, body: DASH, number: 1 });
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('закрыта неверными кодами — выдавшему и владельцам: Telegram с «Открыть» и колокольчик, один раз', async () => {
    const link = await issue('senior-a', 'Для банка');
    const slug = link.path.slice(3);
    // До предела — один неверный код.
    await f.t.admin.db.insert(dmLinkLog).values(
      Array.from({ length: DM_LINK_DAY_MAX - 1 }, () => ({
        orgId: f.a.orgId,
        linkId: link.id,
        result: 'wrong' as const,
      })),
    );
    expect(await enter(slug, '1aB2')).toBe('closed');
    // Следующие неверные коды по закрытой ссылке сообщений не добавляют.
    await enter(slug, '1aB2');
    const rows = await outbox(link.id);
    expect(rows.map((r) => r.userId).sort()).toEqual(
      [userOf('owner-a'), userOf('senior-a')].sort(),
    );
    expect(rows[0]!.text).toContain('Для банка');
    expect(JSON.stringify(rows[0])).toContain(dmLinkSiteUrl(BASE, link.id)!);
    expect(JSON.stringify(rows)).not.toContain('7aB3');
    expect((await bell(link.id)).map((b) => b.userId).sort()).toEqual(
      [userOf('owner-a'), userOf('senior-a')].sort(),
    );
    // Другой организации — ничего.
    expect(rows.some((r) => r.userId === userOf('owner-b'))).toBe(false);
  });

  it('«открыт дашборд» — только выдавшему и только с «Сообщать мне об открытиях»', async () => {
    const quiet = await issue('senior-a', 'Без сообщений');
    expect(await enter(quiet.path.slice(3), '7aB3')).toBe('ok');
    expect(await outbox(quiet.id)).toEqual([]);
    const loud = await issue('senior-a', 'С сообщениями', true);
    expect(await enter(loud.path.slice(3), '7aB3', 'Нурлан')).toBe('ok');
    const rows = await outbox(loud.id);
    expect(rows.map((r) => r.userId)).toEqual([userOf('senior-a')]);
    expect(rows[0]!.text).toContain('Нурлан');
    expect(rows[0]!.text).toContain('С сообщениями');
    expect((await bell(loud.id)).map((b) => b.userId)).toEqual([userOf('senior-a')]);
    // «Открыли» — не чаще одного на ссылку в минуту: ключ — ссылка и минута.
    const key = (at: string) => DM_LINK_NOTICE_KEYS.opened(loud.id, new Date(at));
    expect(key('2026-12-11T10:00:05Z')).toBe(key('2026-12-11T10:00:59Z'));
    expect(key('2026-12-11T10:01:00Z')).not.toBe(key('2026-12-11T10:00:59Z'));
  });

  it('«до конца срока 7 дней» — один раз на ссылку; короткие, отозванные и истёкшие — нет', async () => {
    const now = new Date();
    const slot = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
    // Дни — по Бишкеку, как у задачи: с 18:00 UTC там уже завтра.
    const today = (n: number) => bishkekDate(new Date(slot.getTime() + n * DAY_MS));
    const soon = await issue('senior-a', 'Истекает');
    const short = await issue('senior-a', 'На 7 дней');
    const revoked = await issue('owner-a', 'Отозвана');
    const later = await issue('owner-a', 'Ещё долго');
    const other = await issue('owner-b', 'Б истекает');
    const db = f.t.admin.db;
    const set = (id: string, v: Partial<typeof dmLinks.$inferInsert>) =>
      db.update(dmLinks).set(v).where(eq(dmLinks.id, id));
    await set(soon.id, { till: today(5) });
    await set(short.id, { till: today(5), term: 7 });
    await set(revoked.id, { till: today(5), revokedAt: new Date(), revokedBy: userOf('owner-a') });
    await set(later.id, { till: today(10) });
    await set(other.id, { till: today(3) });
    const deps = createTestDeps({ db: f.t.app.db, clock: fixedClock(slot.toISOString()) });
    const job = dmLinkExpiryJob(BASE);
    expect(await job.run(deps, slot)).toBe(2);
    // Повтор ничего не добавляет.
    expect(await job.run(deps, slot)).toBe(0);
    const soonRows = await outbox(soon.id);
    expect(soonRows.map((r) => r.userId).sort()).toEqual(
      [userOf('owner-a'), userOf('senior-a')].sort(),
    );
    expect(soonRows[0]!.text).toContain(formatDateRu(today(5)));
    expect(await outbox(short.id)).toEqual([]);
    expect(await outbox(revoked.id)).toEqual([]);
    expect(await outbox(later.id)).toEqual([]);
    expect((await outbox(other.id)).map((r) => r.userId)).toEqual([userOf('owner-b')]);
  });
});
