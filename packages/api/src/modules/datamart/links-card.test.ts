import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  DmAdminLinkList,
  DmAdminLinkRow,
  DmLinkCard,
  DmLinkCodeResult,
  DmLinkList,
  DmLinkNotifyInput,
  DmLinkPage,
  DmLinkReady,
} from '@buhuchet/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  apiRequest,
  createStaffFixture,
  signIn,
  TEST_ORIGIN,
  TEST_PASSWORD,
  withRoleScopes,
} from '../../testing';

/*
 * Окно ссылки, «Сменить код», «Сообщать мне об открытиях» и ссылки в Админке (доработки 11.12.2026:
 * дашборды в Витрине данных и просмотр по ссылке, блок 5, пункты 6, 12; блок 6, пункты 1 и 3; этап 2;
 * прототип v207 `dlDlg`, `dlLogGrid`, `dlRecode`, `dlRevoke`, `renderDmLinks` у администратора): адрес и
 * код видит только организация, журнал открытий — новыми сверху, новый код отличается от старого и сразу
 * заменяет его, галочку меняет только выдавший, администратор платформы видит ссылки всех организаций без
 * адреса и кода и отзывает их — организация видит «администратор платформы».
 */

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
const { contractors, dmDashboards, dmLinks, dmTemplates, dmTemplateSql, rolePermissions } = schema;

const col = (code: string, type = 'text', extra: Record<string, unknown> = {}) => ({
  code,
  name: `Столбец ${code}`,
  type,
  total: false,
  contractor: false,
  ...extra,
});
const MONTH = { code: 'month', name: 'Месяц', type: 'month', required: true, default: 'month' };
const DASH = {
  pages: [
    {
      id: 'p1',
      n: 'Сводка',
      items: [
        {
          id: 'i1',
          k: 'table',
          x: 0,
          y: 0,
          w: 12,
          h: 4,
          rows: ['name'],
          v: [{ f: 'fee', a: 'sum' }],
        },
      ],
    },
  ],
  flt: [],
};

describe.skipIf(!databaseAvailable())('Витрина данных: окно ссылки и ссылки в Админке', () => {
  let f: Fixture;
  const cookies: Record<string, string> = {};
  let tplId = '';
  let alpha = '';

  const call = (login: string | null, method: 'GET' | 'POST', path: string, body?: unknown) =>
    apiRequest(f.app, method, path, login ? cookies[login] : undefined, body);
  const ok = async <S extends z.ZodType>(
    res: Response,
    status: number,
    s: S,
  ): Promise<z.infer<S>> => {
    expect(res.status, await res.clone().text()).toBe(status);
    return s.parse(await res.json());
  };
  const fail = async (res: Response, status: number) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return ApiError.parse(await res.json()).error;
  };
  const issued = async (over: Record<string, unknown> = {}, login = 'owner-a') =>
    ok(
      await call(login, 'POST', '/api/dm/links', {
        templateId: tplId,
        name: 'Для банка',
        term: 30,
        contractorId: null,
        params: null,
        code: '34df',
        notify: false,
        ...over,
      }),
      201,
      DmLinkReady,
    );
  const card = async (id: string, login = 'owner-a') =>
    ok(await call(login, 'GET', `/api/dm/links/${id}`), 200, DmLinkCard);

  /** Страница по ссылке без входа: свой адрес IP у каждого запроса. */
  let ipN = 0;
  const enter = async (slug: string, code: string, name = 'Айбек') => {
    const res = await f.app.request(`/api/d/${slug}/code`, {
      method: 'POST',
      headers: {
        origin: TEST_ORIGIN,
        'x-forwarded-for': `198.51.100.${++ipN}, 10.0.0.1`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ code, name }),
    });
    return {
      outcome: DmLinkCodeResult.parse(await res.json()).outcome,
      cookie: (res.headers.get('set-cookie') ?? '').split(';')[0]!,
    };
  };
  const page = async (slug: string, cookie: string) =>
    DmLinkPage.parse(
      await (
        await f.app.request(`/api/d/${slug}`, {
          headers: { origin: TEST_ORIGIN, 'x-forwarded-for': `198.51.100.${++ipN}`, cookie },
        })
      ).json(),
    );

  beforeAll(async () => {
    f = await createStaffFixture();
    for (const login of ['owner-a', 'senior-a', 'acc-a', 'owner-b', 'platform-admin']) {
      cookies[login] = await signIn(f.app, login, TEST_PASSWORD);
    }
    const db = f.t.admin.db;
    await seedAllPlatformDictionaries(db);
    // Старший — «Выдавать ссылки на дашборды»: видит ссылки коллег, но галочка «Сообщать мне» — не его.
    await db.insert(rolePermissions).values(
      ['dmView', 'dmLinks'].map((permissionId) => ({
        orgId: f.a.orgId,
        roleId: f.roleIds.senior,
        permissionId,
      })),
    );
    for (const orgId of [f.a.orgId, f.b.orgId]) {
      await db
        .update(schema.orgSettings)
        .set({ features: { cppage: true, fee: true }, dashLinks: true })
        .where(eq(schema.orgSettings.orgId, orgId));
    }
    const [c] = await db
      .insert(contractors)
      .values({
        orgId: f.a.orgId,
        name: 'Альфа',
        inn: '07777777777771',
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-07-01',
      })
      .returning({ id: contractors.id });
    alpha = c!.id;
    const [t] = await db
      .insert(dmTemplates)
      .values({
        code: 'dash-cps',
        name: 'Шаблон dash-cps',
        module: 'cps',
        state: 'published',
        params: [MONTH],
        columns: [
          col('name'),
          col('contractor_id', 'cp', { contractor: true }),
          col('fee', 'money', { total: true }),
          col('m', 'month'),
        ],
      })
      .returning({ id: dmTemplates.id });
    tplId = t!.id;
    await db.insert(dmTemplateSql).values({
      templateId: tplId,
      query:
        'select c.id as contractor_id, c.name as name, 125050::bigint as fee, :month as m from contractors c order by c.name',
    });
    await db.insert(dmDashboards).values({ templateId: tplId, body: DASH, number: 1 });
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('окно ссылки: адрес и код — организации, параметры подписями, журнал новыми сверху; другая организация — 404, без права — 403', async () => {
    const ready = await issued({
      contractorId: alpha,
      params: { month: '2026-09' },
      code: '7aB3',
    });
    const slug = ready.path.slice(3);
    expect((await enter(slug, '1aB2')).outcome).toBe('wrong');
    expect((await enter(slug, '7aB3')).outcome).toBe('ok');
    const k = await card(ready.id);
    expect(k).toMatchObject({
      name: 'Для банка',
      state: 'active',
      url: ready.url,
      path: ready.path,
      code: '7aB3',
      pinned: true,
      cpName: 'Альфа',
      params: [{ name: 'Месяц', value: '2026-09' }],
      mine: true,
      canRecode: true,
      canRevoke: true,
      off: false,
      revokedAt: null,
      logTotal: 2,
    });
    expect(k.codeAt).not.toBeNull();
    expect(k.log.map((x) => x.result)).toEqual(['open', 'wrong']);
    expect(k.log[0]).toMatchObject({ name: 'Айбек', fromPage: false });
    expect(k.log[0]!.ip).toMatch(/^198\.51\.100\.\d+$/);
    // Коллега с правом и областью «Свои контрагенты» видит окно, но не ссылку и код и сменить код не может:
    // по ссылке видны строки всех контрагентов шаблона (docs/deviations.md п. О-189).
    expect(await card(ready.id, 'senior-a')).toMatchObject({
      mine: false,
      url: null,
      path: null,
      code: null,
      codeAt: null,
      canRecode: false,
      logTotal: 2,
    });
    const re = await call('senior-a', 'POST', `/api/dm/links/${ready.id}/code`);
    expect((await fail(re, 403)).code).toBe('dm_link_scope');
    // В списке у него «Сменить код» тоже нет, у владельца — есть.
    const rowOf = async (login: string) =>
      (await ok(await call(login, 'GET', '/api/dm/links'), 200, DmLinkList)).items.find(
        (r) => r.id === ready.id,
      );
    expect(await rowOf('senior-a')).toMatchObject({ canRevoke: true, canRecode: false });
    expect(await rowOf('owner-a')).toMatchObject({ canRevoke: true, canRecode: true });
    // Шаблон «Сломан»: ссылка действует, владелец видит код и может его сменить, пока шаблон чинят.
    await f.t.admin.db
      .update(dmTemplates)
      .set({ state: 'broken' })
      .where(eq(dmTemplates.id, tplId));
    try {
      expect(await card(ready.id)).toMatchObject({ code: '7aB3', canRecode: true });
    } finally {
      await f.t.admin.db
        .update(dmTemplates)
        .set({ state: 'published' })
        .where(eq(dmTemplates.id, tplId));
    }
    expect((await enter(slug, '7aB3')).outcome).toBe('ok');
    // С областью «Все контрагенты» — видит ссылку и код, хотя выдал её не он.
    await withRoleScopes(
      f.t.admin.db,
      f.people['senior-a']!.employeeId,
      { cps: 'all' },
      async () => {
        expect(await card(ready.id, 'senior-a')).toMatchObject({
          mine: false,
          url: ready.url,
          code: '7aB3',
          canRecode: true,
        });
      },
    );
    expect((await fail(await call('owner-b', 'GET', `/api/dm/links/${ready.id}`), 404)).code).toBe(
      'dm_link_not_found',
    );
    expect((await call('acc-a', 'GET', `/api/dm/links/${ready.id}`)).status).toBe(403);
    expect((await call(null, 'GET', `/api/dm/links/${ready.id}`)).status).toBe(401);
    // «Дашборды по ссылке» выключили — окно говорит об этом.
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ dashLinks: false })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    try {
      expect((await card(ready.id)).off).toBe(true);
    } finally {
      await f.t.admin.db
        .update(schema.orgSettings)
        .set({ dashLinks: true })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
    }
  });

  it('«Сменить код»: новый код другой и действует сразу, старый и запомненный браузер — нет; закрытая неверными кодами открывается', async () => {
    const ready = await issued({ name: 'Смена кода', code: '5gH7' });
    const slug = ready.path.slice(3);
    const remembered = await enter(slug, '5gH7');
    expect((await page(slug, remembered.cookie)).state).toBe('open');
    // Ссылка закрыта неверными кодами.
    await f.t.admin.db
      .update(dmLinks)
      .set({ closedAt: new Date() })
      .where(eq(dmLinks.id, ready.id));
    expect((await card(ready.id)).state).toBe('closed');
    const next = await ok(
      await call('owner-a', 'POST', `/api/dm/links/${ready.id}/code`),
      200,
      DmLinkReady,
    );
    expect(next).toMatchObject({ id: ready.id, url: ready.url, path: ready.path, pinned: false });
    expect(next.code).not.toBe('5gH7');
    expect(next.code).toMatch(/^[0-9A-Za-z]{4}$/);
    const k = await card(ready.id);
    expect(k).toMatchObject({ state: 'active', code: next.code });
    // Запомненный браузер снова спрашивает код, старый код не подходит, новый — открывает.
    expect((await page(slug, remembered.cookie)).state).not.toBe('open');
    expect((await enter(slug, '5gH7')).outcome).toBe('wrong');
    expect((await enter(slug, next.code)).outcome).toBe('ok');
    // В истории — смена кода без самого кода.
    const history = await f.t.admin.db
      .select({ action: schema.auditLog.action, changes: schema.auditLog.changes })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entity, 'dm_link'), eq(schema.auditLog.entityId, ready.id)));
    expect(history.map((h) => h.action)).toContain('dm_code');
    expect(JSON.stringify(history)).not.toContain(next.code);
    // Другая организация и без права — нельзя; отозванной — 409.
    expect(
      (await fail(await call('owner-b', 'POST', `/api/dm/links/${ready.id}/code`), 404)).code,
    ).toBe('dm_link_not_found');
    expect((await call('acc-a', 'POST', `/api/dm/links/${ready.id}/code`)).status).toBe(403);
    await call('owner-a', 'POST', `/api/dm/links/${ready.id}/revoke`);
    expect(
      (await fail(await call('owner-a', 'POST', `/api/dm/links/${ready.id}/code`), 409)).code,
    ).toBe('dm_link_dead');
    expect(await card(ready.id)).toMatchObject({ canRecode: false, canRevoke: false });
  });

  it('«Сообщать мне об открытиях»: меняет только выдавший, пишется в историю; отозванная — 409', async () => {
    const ready = await issued({ name: 'Сообщения' });
    const set = (login: string, notify: boolean) =>
      call(login, 'POST', `/api/dm/links/${ready.id}/notify`, { notify });
    expect((await fail(await set('senior-a', true), 409)).code).toBe('dm_link_not_mine');
    expect(await ok(await set('owner-a', true), 200, DmLinkNotifyInput)).toEqual({ notify: true });
    expect((await card(ready.id)).notify).toBe(true);
    expect((await card(ready.id, 'senior-a')).notify).toBe(true);
    // Повтор того же значения историю не пишет.
    await ok(await set('owner-a', true), 200, DmLinkNotifyInput);
    const history = await f.t.admin.db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entity, 'dm_link'), eq(schema.auditLog.entityId, ready.id)));
    expect(history.filter((h) => h.action === 'update')).toHaveLength(1);
    expect((await fail(await set('owner-b', false), 404)).code).toBe('dm_link_not_found');
    // Без права «Выдавать ссылки на дашборды» — 403, неверное тело — 400.
    expect((await set('acc-a', true)).status).toBe(403);
    expect(
      (await call('owner-a', 'POST', `/api/dm/links/${ready.id}/notify`, { notify: 'да' })).status,
    ).toBe(400);
    await call('owner-a', 'POST', `/api/dm/links/${ready.id}/revoke`);
    expect((await fail(await set('owner-a', false), 409)).code).toBe('dm_link_not_mine');
  });

  it('Админка: ссылки всех организаций с «Организация», окно без адреса и кода; отзыв — в историю платформы, организация видит «администратор платформы»', async () => {
    const mine = await issued({ name: 'Утечка', code: '8kL2' });
    const other = await issued({ name: 'Ссылка Б', code: '9mN3' }, 'owner-b');
    const all = await ok(
      await call('platform-admin', 'GET', '/api/admin/dm/links'),
      200,
      DmAdminLinkList,
    );
    const names = Object.fromEntries(all.items.map((x) => [x.name, x.orgName]));
    expect(names['Утечка']).toBeTruthy();
    expect(names['Ссылка Б']).toBeTruthy();
    expect(names['Утечка']).not.toBe(names['Ссылка Б']);
    const values = await call('platform-admin', 'GET', '/api/admin/dm/links/values?col=org');
    expect(values.status, await values.clone().text()).toBe(200);
    // Организации Админка закрыта.
    for (const path of [
      '/api/admin/dm/links',
      `/api/admin/dm/links/${mine.id}`,
      '/api/admin/dm/links/values?col=org',
    ]) {
      expect((await call('owner-a', 'GET', path)).status, path).toBe(403);
    }
    expect((await call('owner-a', 'POST', `/api/admin/dm/links/${mine.id}/revoke`)).status).toBe(
      403,
    );
    const k = await ok(
      await call('platform-admin', 'GET', `/api/admin/dm/links/${mine.id}`),
      200,
      DmLinkCard,
    );
    expect(k).toMatchObject({
      name: 'Утечка',
      url: null,
      path: null,
      code: null,
      codeAt: null,
      canRecode: false,
      canRevoke: true,
      mine: false,
    });
    expect(k.orgName).toBe(names['Утечка']);
    expect(JSON.stringify(k)).not.toContain('8kL2');
    expect(JSON.stringify(k)).not.toContain(mine.path.slice(3));
    const row = await ok(
      await call('platform-admin', 'POST', `/api/admin/dm/links/${mine.id}/revoke`),
      200,
      DmAdminLinkRow,
    );
    expect(row).toMatchObject({ state: 'revoked', canRevoke: false, orgName: names['Утечка'] });
    expect(
      (
        await fail(
          await call('platform-admin', 'POST', `/api/admin/dm/links/${mine.id}/revoke`),
          409,
        )
      ).code,
    ).toBe('dm_link_dead');
    // Организация видит, кто отозвал; ссылка другой организации не тронута.
    expect(await card(mine.id)).toMatchObject({
      state: 'revoked',
      revokedBy: 'администратор платформы',
    });
    expect((await card(other.id, 'owner-b')).state).toBe('active');
    const platform = await f.t.admin.db
      .select({ action: schema.platformAuditLog.action, changes: schema.platformAuditLog.changes })
      .from(schema.platformAuditLog)
      .where(
        and(
          eq(schema.platformAuditLog.entity, 'dm_link'),
          eq(schema.platformAuditLog.entityId, mine.id),
        ),
      );
    expect(platform.map((p) => p.action)).toEqual(['dm_revoke']);
    expect(JSON.stringify(platform[0]!.changes)).toContain('Утечка');
    expect(
      (
        await fail(
          await call(
            'platform-admin',
            'GET',
            '/api/admin/dm/links/00000000-0000-4000-8000-000000000001',
          ),
          404,
        )
      ).code,
    ).toBe('dm_link_not_found');
  });
});
