import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  DmAdminDash,
  DmAdminTemplateCard,
  DmAdminTemplateList,
  DmDashData,
  DmDashViewResult,
} from '@buhuchet/shared';
import { and, eq, isNotNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

/*
 * Своё представление дашборда и конструктор вида по умолчанию в Админке (доработки 11.12.2026: дашборды в
 * Витрине данных и просмотр по ссылке, блоки 2 и 3; этап 2; прототип v207 `ddSaveView`, `ddReset`,
 * `ddDesign`): своё представление видит и сбрасывает только его хозяин, поля — только столбцы шаблона,
 * совпавшее с видом по умолчанию не хранится; черновик, «Отменить черновик», «Опубликовать» с версией —
 * только администратор платформы, сотрудник со старым своим видом видит плашку («Версия N» вида больше);
 * данные шаблона организаций в Админке — только «глазами организации».
 */

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
const { contractors, dmDashboards, dmDashViews, dmTemplates, dmTemplateSql, rolePermissions } =
  schema;

const col = (code: string, type = 'text', extra: Record<string, unknown> = {}) => ({
  code,
  name: `Столбец ${code}`,
  type,
  total: false,
  contractor: false,
  ...extra,
});
const MONTH = { code: 'month', name: 'Месяц', type: 'month', required: true, default: 'month' };
const dash = (title: string, f = 'fee') => ({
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
          ttl: title,
          rows: ['name'],
          v: [{ f, a: 'sum' }],
        },
      ],
    },
  ],
  flt: [],
});
const DEFAULT = dash('Сводка по контрагентам');
const MINE = dash('Мой вид');

describe.skipIf(!databaseAvailable())('Витрина данных: своё представление и конструктор', () => {
  let f: Fixture;
  const cookies: Record<string, string> = {};
  const tpl: Record<string, string> = {};

  const call = (
    login: string | null,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ) => apiRequest(f.app, method, path, login ? cookies[login] : undefined, body);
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
  const save = (login: string, body: unknown, code = 'dash-cps', number = 1) =>
    call(login, 'PUT', '/api/dm/dash/view', { code, body, number });
  const data = async (login: string) =>
    ok(
      await call(login, 'POST', '/api/dm/dash/data', {
        code: 'dash-cps',
        params: { month: '2026-09' },
      }),
      200,
      DmDashData,
    );
  const admin = (method: 'GET' | 'PUT' | 'DELETE' | 'POST', tail: string, body?: unknown) =>
    call('platform-admin', method, `/api/admin/dm/templates/${tpl['dash-cps']}/dash${tail}`, body);

  beforeAll(async () => {
    f = await createStaffFixture();
    for (const login of ['owner-a', 'senior-a', 'acc-a', 'owner-b', 'platform-admin']) {
      cookies[login] = await signIn(f.app, login, TEST_PASSWORD);
    }
    const db = f.t.admin.db;
    await seedAllPlatformDictionaries(db);
    await db
      .insert(rolePermissions)
      .values({ orgId: f.a.orgId, roleId: f.roleIds.senior, permissionId: 'dmView' });
    await db.insert(contractors).values({
      orgId: f.a.orgId,
      name: 'Альфа',
      inn: '07777777777772',
      phone: '+996505890076',
      formCode: 'ФС-01',
      regimeCode: 'РЕЖ-01',
      startDate: '2026-07-01',
    });
    const add = async (code: string, withDash: boolean) => {
      const [t] = await db
        .insert(dmTemplates)
        .values({
          code,
          name: `Шаблон ${code}`,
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
      tpl[code] = t!.id;
      await db.insert(dmTemplateSql).values({
        templateId: t!.id,
        query:
          'select c.id as contractor_id, c.name as name, 125050::bigint as fee, :month as m from contractors c order by c.name',
      });
      if (withDash)
        await db.insert(dmDashboards).values({ templateId: t!.id, body: DEFAULT, number: 1 });
    };
    await add('dash-cps', true);
    await add('dash-none', false);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('своё представление: видит и сбрасывает только хозяин; совпавшее с видом по умолчанию не хранится', async () => {
    const own = await ok(await save('owner-a', MINE), 200, DmDashViewResult);
    expect(own.own).toMatchObject({ body: MINE, number: 1 });
    expect((await data('owner-a')).dash).toMatchObject({ number: 1, own: { body: MINE } });
    // Коллега видит вид по умолчанию, его «Сбросить» чужое представление не трогает.
    expect((await data('senior-a')).dash).toMatchObject({ body: DEFAULT, own: null });
    expect(
      await ok(
        await call('senior-a', 'DELETE', '/api/dm/dash/view/dash-cps'),
        200,
        DmDashViewResult,
      ),
    ).toEqual({ own: null });
    expect((await data('owner-a')).dash?.own).not.toBeNull();
    // Номер версии из браузера больше опубликованного — сохраняется опубликованный.
    const ahead = await ok(await save('senior-a', MINE, 'dash-cps', 7), 200, DmDashViewResult);
    expect(ahead.own?.number).toBe(1);
    const rows = await f.t.admin.db
      .select({ userId: dmDashViews.userId })
      .from(dmDashViews)
      .where(eq(dmDashViews.templateId, tpl['dash-cps']!));
    // Два своих представления: хозяина и коллеги.
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.userId)).toContain(f.a.ownerUserId);
    // Вид снова как по умолчанию — своего представления нет.
    expect(await ok(await save('senior-a', DEFAULT), 200, DmDashViewResult)).toEqual({ own: null });
    expect((await data('senior-a')).dash?.own).toBeNull();
  });

  it('своё представление: поля — только столбцы шаблона (400), шаблон без дашборда — 404, без права — 403', async () => {
    expect((await fail(await save('owner-a', dash('Чужое поле', 'secret')), 400)).code).toBe(
      'dm_dash_bad',
    );
    expect((await fail(await save('owner-a', MINE, 'dash-none'), 404)).code).toBe('dm_dash_none');
    // Другая организация шаблон видит, но своё представление у неё своё.
    expect((await ok(await save('owner-b', MINE), 200, DmDashViewResult)).own).not.toBeNull();
    expect((await data('owner-a')).dash?.own).toMatchObject({ body: MINE });
    expect(
      (await call('acc-a', 'PUT', '/api/dm/dash/view', { code: 'dash-cps', body: MINE, number: 1 }))
        .status,
    ).toBe(403);
    expect((await call('acc-a', 'DELETE', '/api/dm/dash/view/dash-cps')).status).toBe(403);
    expect(
      (await call(null, 'PUT', '/api/dm/dash/view', { code: 'dash-cps', body: MINE, number: 1 }))
        .status,
    ).toBe(401);
  });

  it('Админка: черновик, «Отменить черновик», «Опубликовать» с версией; сотрудник со своим видом видит новую версию', async () => {
    // Свой вид владельца на версии 1 — тест не зависит от предыдущих; считаются виды с телом.
    expect((await save('owner-a', MINE)).status).toBe(200);
    const saved = await f.t.admin.db
      .select({ id: dmDashViews.id })
      .from(dmDashViews)
      .where(and(eq(dmDashViews.templateId, tpl['dash-cps']!), isNotNull(dmDashViews.body)));
    const start = await ok(await admin('GET', ''), 200, DmAdminDash);
    expect(start).toMatchObject({ code: 'dash-cps', draft: null, views: saved.length });
    expect(saved.length).toBeGreaterThan(0);
    expect(start.published).toMatchObject({ number: 1, body: DEFAULT });
    const next = dash('Новая сводка');
    const drafted = await ok(
      await admin('PUT', '/draft', { body: next, version: null }),
      200,
      DmAdminDash,
    );
    expect(drafted.draft).toMatchObject({ body: next });
    // Черновик уже есть, а экран о нём не знал — 409; со своей версией — сохраняется.
    expect((await admin('PUT', '/draft', { body: next, version: null })).status).toBe(409);
    await ok(
      await admin('PUT', '/draft', { body: next, version: drafted.draft!.version }),
      200,
      DmAdminDash,
    );
    // Сотрудники черновик не видят.
    expect((await data('owner-a')).dash?.number).toBe(1);
    expect((await ok(await admin('DELETE', '/draft'), 200, DmAdminDash)).draft).toBeNull();
    expect(
      (await fail(await admin('PUT', '/draft', { body: dash('x', 'secret'), version: null }), 400))
        .code,
    ).toBe('dm_dash_bad');
    // Пустой дашборд не публикуется; устаревший номер — 409.
    expect(
      (
        await fail(
          await admin('POST', '/publish', {
            body: { pages: [{ id: 'p1', n: 'Пусто', items: [] }], flt: [] },
            number: 1,
          }),
          400,
        )
      ).code,
    ).toBe('dm_dash_empty');
    expect((await admin('POST', '/publish', { body: next, number: 0 })).status).toBe(409);
    const published = await ok(
      await admin('POST', '/publish', { body: next, number: 1 }),
      200,
      DmAdminDash,
    );
    expect(published.published).toMatchObject({ number: 2, body: next });
    // Свой вид сотрудника не сброшен и сделан на версии 1 — экран покажет плашку.
    expect((await data('owner-a')).dash).toMatchObject({
      number: 2,
      body: next,
      own: { number: 1 },
    });
    expect((await data('senior-a')).dash).toMatchObject({ number: 2, body: next, own: null });
    const history = await f.t.admin.db
      .select({ action: schema.platformAuditLog.action })
      .from(schema.platformAuditLog)
      .where(
        and(
          eq(schema.platformAuditLog.entity, 'dm_template'),
          eq(schema.platformAuditLog.entityId, tpl['dash-cps']!),
        ),
      );
    expect(history.map((h) => h.action)).toEqual(
      expect.arrayContaining(['dm_dash_draft', 'dm_dash_drop', 'dm_dash_publish']),
    );
    // В окне шаблона — строки истории словами (прототип `dmHist`).
    const card = await ok(
      await call('platform-admin', 'GET', `/api/admin/dm/templates/${tpl['dash-cps']}`),
      200,
      DmAdminTemplateCard,
    );
    expect(card.history.map((h) => h.what)).toEqual(
      expect.arrayContaining([
        'Дашборд опубликован: версия 2',
        'Дашборд: черновик сохранён',
        'Дашборд: черновик отменён',
      ]),
    );
    // Столбец «Дашборд» списка шаблонов: номер версии и черновик (экран пишет «Версия N», «Версия N +
    // черновик», «Нет»); сортировка по столбцу — по версии.
    const dashOf = async (dir = 'desc') => {
      const page = await ok(
        await call('platform-admin', 'GET', `/api/admin/dm/templates?size=all&sort=dash.${dir}`),
        200,
        DmAdminTemplateList,
      );
      const mine = page.items.filter((r) => r.code === 'dash-cps' || r.code === 'dash-none');
      return mine.map((r) => [r.code, r.dashNumber, r.dashDraft]);
    };
    expect(await dashOf()).toEqual([
      ['dash-cps', 2, false],
      ['dash-none', null, false],
    ]);
    // По возрастанию — наоборот: не по названию и не по тексту «Версия 2» / «Нет».
    expect(await dashOf('asc')).toEqual([
      ['dash-none', null, false],
      ['dash-cps', 2, false],
    ]);
    await ok(await admin('PUT', '/draft', { body: dash('Ещё'), version: null }), 200, DmAdminDash);
    try {
      expect(await dashOf()).toEqual([
        ['dash-cps', 2, true],
        ['dash-none', null, false],
      ]);
    } finally {
      await ok(await admin('DELETE', '/draft'), 200, DmAdminDash);
    }
    // Организациям конструктор закрыт.
    for (const [method, tail] of [
      ['GET', ''],
      ['PUT', '/draft'],
      ['DELETE', '/draft'],
      ['POST', '/publish'],
    ] as const) {
      const res = await call(
        'owner-a',
        method,
        `/api/admin/dm/templates/${tpl['dash-cps']}/dash${tail}`,
        method === 'GET' || method === 'DELETE'
          ? undefined
          : { body: next, number: 2, version: null },
      );
      expect(res.status, `${method} ${tail}`).toBe(403);
    }
  });

  it('Админка: данные шаблона организаций — только «глазами организации», открытие пишется в её историю (кроме демо-организации)', async () => {
    const body = { code: 'dash-cps', params: { month: '2026-09' } };
    expect(
      (await fail(await call('platform-admin', 'POST', '/api/admin/dm/dash/data', body), 400)).code,
    ).toBe('dm_org_required');
    const views = async () =>
      (
        await f.t.admin.db
          .select({ id: schema.auditLog.id })
          .from(schema.auditLog)
          .where(
            and(
              eq(schema.auditLog.orgId, f.a.orgId),
              eq(schema.auditLog.entity, 'organization'),
              eq(schema.auditLog.action, 'card_view'),
            ),
          )
      ).length;
    const before = await views();
    // Предпросмотр на демо-организации в историю не пишется (прототип v207 `ddDesign`).
    await f.t.admin.db
      .update(schema.organizations)
      .set({ isDemo: true })
      .where(eq(schema.organizations.id, f.a.orgId));
    try {
      await ok(
        await call('platform-admin', 'POST', '/api/admin/dm/dash/data', {
          ...body,
          orgId: f.a.orgId,
        }),
        200,
        DmDashData,
      );
      expect(await views()).toBe(before);
    } finally {
      await f.t.admin.db
        .update(schema.organizations)
        .set({ isDemo: false })
        .where(eq(schema.organizations.id, f.a.orgId));
    }
    const got = await ok(
      await call('platform-admin', 'POST', '/api/admin/dm/dash/data', {
        ...body,
        orgId: f.a.orgId,
      }),
      200,
      DmDashData,
    );
    expect(got.rowCount).toBe(1);
    const live = (await ok(await admin('GET', ''), 200, DmAdminDash)).published!.number;
    expect(got.dash).toMatchObject({ number: live, own: null, draft: false });
    expect(await views()).toBe(before + 1);
    expect(
      (await call('owner-a', 'POST', '/api/admin/dm/dash/data', { ...body, orgId: f.a.orgId }))
        .status,
    ).toBe(403);
  });

  it('Админка: шаблон Админки — данные без организации, отметка черновика; неизвестный шаблон — 404', async () => {
    const db = f.t.admin.db;
    const [t] = await db
      .insert(dmTemplates)
      .values({
        code: 'dash-adm',
        name: 'Шаблон dash-adm',
        audience: 'admin',
        module: null,
        state: 'published',
        params: [],
        columns: [col('name'), col('n', 'num', { total: true })],
      })
      .returning({ id: dmTemplates.id });
    await db
      .insert(dmTemplateSql)
      .values({ templateId: t!.id, query: "select 'Все'::text as name, 1::int as n" });
    await db
      .insert(dmDashboards)
      .values({ templateId: t!.id, body: dash('Организации', 'n'), number: 1 });
    const read = async () =>
      ok(
        await call('platform-admin', 'POST', '/api/admin/dm/dash/data', {
          code: 'dash-adm',
          params: {},
        }),
        200,
        DmDashData,
      );
    const first = await read();
    expect(first.rowCount).toBe(1);
    expect(first.dash).toMatchObject({ number: 1, own: null, draft: false });
    // Черновик у Админки: на экране — плашка «Черновик не опубликован», данные — опубликованной версии.
    await ok(
      await call('platform-admin', 'PUT', `/api/admin/dm/templates/${t!.id}/dash/draft`, {
        body: dash('Черновик', 'n'),
        version: null,
      }),
      200,
      DmAdminDash,
    );
    expect((await read()).dash).toMatchObject({ number: 1, draft: true });
    expect(
      (
        await fail(
          await call('platform-admin', 'POST', '/api/admin/dm/dash/data', {
            code: 'no-such-template',
            params: {},
          }),
          404,
        )
      ).code,
    ).toBe('dm_template_not_found');
  });
});
