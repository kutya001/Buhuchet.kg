import { dmLinkCodeHash, dmLinkSlugHash, newDmLinkSlug } from '@buhuchet/adapters/secret-box';
import { releaseRateLimit, schema, takeRateLimit } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { DM_LINK_PER_MINUTE } from '@buhuchet/domain';
import { DmDashData, DmLinkCodeResult, DmLinkPage } from '@buhuchet/shared';
import { and, count, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiRequest,
  createStaffFixture,
  signIn,
  TEST_ORIGIN,
  TEST_PASSWORD,
  TEST_SUBSCRIPTION,
} from '../../testing';

/*
 * Дашборды «Витрины данных»: данные для дашборда сотруднику и страница по ссылке с кодом без входа
 * (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке, блок 1, пункты 3 и 7; блоки 5, 6
 * и 8; этап 0; docs/decisions.md п. О-97). Права и область, общая память 5 минут, изоляция организаций;
 * снаружи до верного кода все ссылки одинаковы; cookie своей ссылки; «Ссылка временно не работает»;
 * закреплённые параметры и контрагент; по ссылке — только поля дашборда; 30 открытий в минуту; своё место
 * запуска; журнал открытий, а не «Журнал запросов».
 */

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
const { contractors, dmDashboards, dmLinkLog, dmLinks, dmRequests, dmTemplates, dmTemplateSql } =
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
/** Дашборд показывает название, месяц и сумму; столбец `secret` шаблона на дашборде не нужен. */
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
          rows: ['name', 'm'],
          v: [{ f: 'fee', a: 'sum' }],
        },
      ],
    },
  ],
  flt: [],
};
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36';

describe.skipIf(!databaseAvailable())('Витрина данных: дашборды и ссылки с кодом', () => {
  let f: Fixture;
  const cookies: Record<string, string> = {};
  const tpl: Record<string, string> = {};
  const cp: Record<string, string> = {};
  let ipN = 0;
  const nextIp = () => `198.51.100.${++ipN}`;

  const call = (login: string | null, path: string, body: unknown) =>
    apiRequest(f.app, 'POST', path, login ? cookies[login] : undefined, body);
  const fail = async (res: Response, status: number) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return ((await res.json()) as { error: { code: string } }).error.code;
  };
  const data = async (login: string, body: Record<string, unknown>) => {
    const res = await call(login, '/api/dm/dash/data', body);
    expect(res.status, await res.clone().text()).toBe(200);
    return DmDashData.parse(await res.json());
  };
  /** Запрос страницы без входа: свой адрес IP у каждого запроса, если не задан. */
  const pub = (
    method: 'GET' | 'POST',
    path: string,
    o: { cookie?: string; body?: unknown; ip?: string } = {},
  ) =>
    f.app.request(path, {
      method,
      headers: {
        origin: TEST_ORIGIN,
        'x-forwarded-for': `${o.ip ?? nextIp()}, 10.0.0.1`,
        'user-agent': UA,
        'x-vercel-ip-country': 'KG',
        'x-vercel-ip-city': encodeURIComponent('Бишкек'),
        ...(o.cookie ? { cookie: o.cookie } : {}),
        ...(o.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
    });
  const page = async (slug: string, cookie?: string) => {
    const res = await pub('GET', `/api/d/${slug}`, { cookie });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    return DmLinkPage.parse(await res.json());
  };
  const enter = async (slug: string, code: string, o: { name?: string; ip?: string } = {}) => {
    const res = await pub('POST', `/api/d/${slug}/code`, {
      body: { code, name: o.name ?? 'Айбек Токтогулов' },
      ip: o.ip,
    });
    expect(res.status, await res.clone().text()).toBe(200);
    return {
      result: DmLinkCodeResult.parse(await res.json()),
      setCookie: res.headers.get('set-cookie') ?? '',
      cookie: (res.headers.get('set-cookie') ?? '').split(';')[0]!,
    };
  };
  const linkData = (slug: string, cookie: string | undefined, body: Record<string, unknown> = {}) =>
    pub('POST', `/api/d/${slug}/data`, { cookie, body });
  const linkRows = async (slug: string, cookie: string, body: Record<string, unknown> = {}) => {
    const res = await linkData(slug, cookie, body);
    expect(res.status, await res.clone().text()).toBe(200);
    return DmDashData.parse(await res.json());
  };

  /** Ссылка организации А (как выдаёт этап 2): адрес и код — хешами, зашифрованные — заглушки. */
  const newLink = async (
    over: Partial<typeof dmLinks.$inferInsert> = {},
    code = '34df',
  ): Promise<{ id: string; slug: string; code: string }> => {
    const slug = newDmLinkSlug();
    const [row] = await f.t.admin.db
      .insert(dmLinks)
      .values({
        orgId: f.a.orgId,
        templateId: tpl['dash-cps']!,
        name: 'Для банка',
        term: 30,
        till: '2099-01-10',
        slugHash: dmLinkSlugHash(slug),
        slugEnc: 'v1.x',
        codeHash: dmLinkCodeHash(slug, code),
        codeEnc: 'v1.y',
        createdBy: f.a.ownerUserId,
        ...over,
      })
      .returning({ id: dmLinks.id });
    return { id: row!.id, slug, code };
  };
  const open = async (link: { slug: string; code: string }) => {
    const { result, cookie } = await enter(link.slug, link.code);
    expect(result.outcome).toBe('ok');
    return cookie;
  };
  const dashLinks = (orgId: string, on: boolean) =>
    f.t.admin.db
      .update(schema.orgSettings)
      .set({ dashLinks: on })
      .where(eq(schema.orgSettings.orgId, orgId));
  const requestsOf = async (templateId: string) =>
    (
      await f.t.admin.db
        .select({ n: count() })
        .from(dmRequests)
        .where(eq(dmRequests.templateId, templateId))
    )[0]!.n;

  beforeAll(async () => {
    f = await createStaffFixture();
    for (const login of ['owner-a', 'senior-a', 'acc-a', 'owner-b']) {
      cookies[login] = await signIn(f.app, login, TEST_PASSWORD);
    }
    const db = f.t.admin.db;
    await seedAllPlatformDictionaries(db);
    await db
      .insert(schema.rolePermissions)
      .values({ orgId: f.a.orgId, roleId: f.roleIds.senior, permissionId: 'dmView' });
    const addCp = async (key: string, orgId: string, name: string, responsible: string | null) => {
      const [row] = await db
        .insert(contractors)
        .values({
          orgId,
          name,
          inn: `0${String(Object.keys(cp).length + 1).padStart(13, '6')}`,
          phone: '+996505890076',
          formCode: 'ФС-01',
          regimeCode: 'РЕЖ-01',
          startDate: '2026-07-01',
          responsibleEmployeeId: responsible,
        })
        .returning({ id: contractors.id });
      cp[key] = row!.id;
    };
    await addCp('mine', f.a.orgId, 'Альфа', f.people['senior-a']!.employeeId);
    await addCp('other', f.a.orgId, 'Бета', f.people['acc-a']!.employeeId);
    await addCp('b', f.b.orgId, 'Гамма', null);
    const add = async (code: string, dash: boolean) => {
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
            col('secret'),
            col('m', 'month'),
          ],
        })
        .returning({ id: dmTemplates.id });
      tpl[code] = t!.id;
      await db.insert(dmTemplateSql).values({
        templateId: t!.id,
        query:
          "select c.id as contractor_id, c.name as name, 125050::bigint as fee, 'секрет'::text as secret, :month as m from contractors c order by c.name",
      });
      if (dash) await db.insert(dmDashboards).values({ templateId: t!.id, body: DASH, number: 3 });
    };
    await add('dash-cps', true);
    await add('dash-none', false);
    await dashLinks(f.a.orgId, true);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  describe('данные для дашборда сотруднику', () => {
    it('права: без входа — 401, без «Смотреть витрину данных» — 403; шаблон без дашборда — 404', async () => {
      const body = { code: 'dash-cps', params: { month: '2026-11' } };
      expect((await call(null, '/api/dm/dash/data', body)).status).toBe(401);
      expect(await fail(await call('acc-a', '/api/dm/dash/data', body), 403)).toBe('forbidden');
      expect(
        await fail(await call('owner-a', '/api/dm/dash/data', { ...body, code: 'dash-none' }), 404),
      ).toBe('dm_dash_none');
      expect(
        await fail(await call('owner-a', '/api/dm/dash/data', { ...body, code: 'nope' }), 404),
      ).toBe('dm_template_not_found');
    });

    it('общая память 5 минут: второй запрос — из памяти, «Обновить данные» — свежий запуск; часть без памяти — 409', async () => {
      const before = await requestsOf(tpl['dash-cps']!);
      const first = await data('owner-a', { code: 'dash-cps', params: { month: '2026-11' } });
      expect(first).toMatchObject({ cached: false, part: 0, parts: 1, rowCount: 2, more: false });
      expect(first.columns.map((c) => c.code)).toEqual(['name', 'fee', 'secret', 'm']);
      expect(first.rows).toEqual([
        ['Альфа', 125050, 'секрет', '2026-11'],
        ['Бета', 125050, 'секрет', '2026-11'],
      ]);
      const again = await data('owner-a', { code: 'dash-cps', params: { month: '2026-11' } });
      expect(again).toMatchObject({ cached: true, at: first.at, rows: first.rows });
      // Свежий запуск пишется в «Журнал запросов», ответ из памяти — нет.
      expect(await requestsOf(tpl['dash-cps']!)).toBe(before + 1);
      const fresh = await data('owner-a', {
        code: 'dash-cps',
        params: { month: '2026-11' },
        refresh: true,
      });
      expect(fresh.cached).toBe(false);
      expect(Date.parse(fresh.at)).toBeGreaterThan(Date.parse(first.at));
      // Другие параметры — другой результат.
      const oct = await data('owner-a', { code: 'dash-cps', params: { month: '2026-10' } });
      expect(oct.cached).toBe(false);
      expect(oct.rows[0]![3]).toBe('2026-10');
      const stale = await call('owner-a', '/api/dm/dash/data', {
        code: 'dash-cps',
        params: { month: '2026-11' },
        part: 1,
        at: fresh.at,
      });
      expect(await fail(stale, 409)).toBe('dm_dash_stale');
    });

    it('область «Свои» и другая организация — свои результаты, память не общая', async () => {
      const own = await data('senior-a', { code: 'dash-cps', params: { month: '2026-11' } });
      expect(own.cached).toBe(false);
      expect(own.rows.map((r) => r[0])).toEqual(['Альфа']);
      const b = await data('owner-b', { code: 'dash-cps', params: { month: '2026-11' } });
      expect(b.cached).toBe(false);
      expect(b.rows.map((r) => r[0])).toEqual(['Гамма']);
    });
  });

  describe('страница по ссылке без входа', () => {
    it('до верного кода неизвестная, отозванная и истёкшая ссылка выглядят одинаково — ввод кода', async () => {
      const live = await newLink();
      const revoked = await newLink({ revokedAt: new Date(), revokedBy: f.a.ownerUserId });
      const expired = await newLink({ till: '2026-01-01' });
      const same = { state: 'code', until: null, page: null };
      for (const slug of [live.slug, revoked.slug, expired.slug, newDmLinkSlug(), 'x'.repeat(64)]) {
        expect(await page(slug)).toEqual(same);
      }
      // Верный код у отозванной и истёкшей — «больше не действует», cookie нет.
      for (const link of [revoked, expired]) {
        const { result, setCookie } = await enter(link.slug, link.code);
        expect(result.outcome).toBe('gone');
        expect(setCookie).toBe('');
      }
    });

    it('код и имя обязательны; неверный код — сколько попыток осталось с адреса; регистр букв различается', async () => {
      const link = await newLink();
      const ip = nextIp();
      const res = await pub('POST', `/api/d/${link.slug}/code`, { body: { code: ' ', name: 'А' } });
      expect(await fail(res, 400)).toBe('dm_link_code_required');
      const noName = await pub('POST', `/api/d/${link.slug}/code`, {
        body: { code: '34df', name: '   ' },
      });
      expect(await fail(noName, 400)).toBe('dm_link_name_required');
      expect((await enter(link.slug, '34DF', { ip })).result).toEqual({
        outcome: 'wrong',
        triesLeft: 2,
        until: null,
      });
      expect((await enter(link.slug, '00aa', { ip })).result.triesLeft).toBe(1);
      const third = await enter(link.slug, '00aa', { ip });
      expect(third.result.outcome).toBe('ip_locked');
      expect(Date.parse(third.result.until!)).toBeGreaterThan(Date.now() + 59 * 60_000);
      // Верный код с этого адреса — тоже перерыв; страница с этого адреса — «Слишком много неверных кодов».
      expect((await enter(link.slug, '34df', { ip })).result.outcome).toBe('ip_locked');
      const locked = await pub('GET', `/api/d/${link.slug}`, { ip });
      expect(DmLinkPage.parse(await locked.json()).state).toBe('ip_locked');
      const log = await f.t.admin.db
        .select({ result: dmLinkLog.result, city: dmLinkLog.city, device: dmLinkLog.device })
        .from(dmLinkLog)
        .where(eq(dmLinkLog.linkId, link.id));
      expect(log).toEqual([
        { result: 'wrong', city: 'Бишкек', device: 'ПК' },
        { result: 'wrong', city: 'Бишкек', device: 'ПК' },
        { result: 'wrong', city: 'Бишкек', device: 'ПК' },
      ]);
    });

    it('верный код: cookie своей ссылки на сутки; страница — дашборд без названия ссылки; «Выйти» забывает код', async () => {
      const link = await newLink();
      const other = await newLink();
      const { result, setCookie, cookie } = await enter(link.slug, link.code);
      expect(result).toEqual({ outcome: 'ok', triesLeft: null, until: null });
      expect(setCookie).toContain(`Path=/api/d/${link.slug}`);
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Lax');
      expect(setCookie).toContain('Max-Age=86400');
      const opened = await page(link.slug, cookie);
      expect(opened).toMatchObject({
        state: 'open',
        until: null,
        page: {
          orgName: 'Организация А',
          templateName: 'Шаблон dash-cps',
          visitor: 'Айбек Токтогулов',
          till: '2099-01-10',
          contractorName: null,
          pinned: false,
          number: 3,
          dash: DASH,
        },
      });
      expect(opened.page!.params).toEqual([
        expect.objectContaining({ code: 'month', value: expect.stringMatching(/^\d{4}-\d{2}$/) }),
      ]);
      expect(JSON.stringify(opened)).not.toContain('Для банка');
      // Cookie одной ссылки не открывает другую.
      expect((await page(other.slug, cookie)).state).toBe('code');
      const left = await pub('POST', `/api/d/${link.slug}/leave`, { cookie });
      expect(left.status).toBe(200);
      expect(left.headers.get('set-cookie') ?? '').toContain('Max-Age=0');
      expect((await page(link.slug, cookie)).state).toBe('code');
    });

    it('данные по ссылке: только поля дашборда, без «Контрагента»; без кода — 403; в «Журнал запросов» не пишутся', async () => {
      const link = await newLink();
      const cookie = await open(link);
      expect(await fail(await linkData(link.slug, undefined), 403)).toBe('dm_link_code');
      const before = await requestsOf(tpl['dash-cps']!);
      const got = await linkRows(link.slug, cookie, { params: { month: '2026-09' } });
      expect(got.columns.map((c) => c.code)).toEqual(['name', 'fee', 'm']);
      expect(got.rows).toEqual([
        ['Альфа', 125050, '2026-09'],
        ['Бета', 125050, '2026-09'],
      ]);
      expect(JSON.stringify(got)).not.toContain('секрет');
      expect(JSON.stringify(got)).not.toContain(cp.mine!);
      expect(await requestsOf(tpl['dash-cps']!)).toBe(before);
      // Смена параметра и «Обновить данные» — в журнал открытий с именем.
      await linkRows(link.slug, cookie, { params: { month: '2026-08' }, reason: 'param' });
      await linkRows(link.slug, cookie, {
        params: { month: '2026-08' },
        reason: 'refresh',
        refresh: true,
      });
      const log = await f.t.admin.db
        .select({ result: dmLinkLog.result, name: dmLinkLog.name, note: dmLinkLog.note })
        .from(dmLinkLog)
        .where(eq(dmLinkLog.linkId, link.id))
        .orderBy(dmLinkLog.id);
      expect(log).toEqual([
        { result: 'open', name: 'Айбек Токтогулов', note: null },
        { result: 'param', name: 'Айбек Токтогулов', note: 'Месяц: 2026-08' },
        { result: 'refresh', name: 'Айбек Токтогулов', note: null },
      ]);
    });

    it('закреплённые параметры и контрагент ссылки браузер не меняет', async () => {
      const link = await newLink({ contractorId: cp.mine!, params: { month: '2026-10' } });
      const cookie = await open(link);
      const opened = await page(link.slug, cookie);
      expect(opened.page).toMatchObject({ pinned: true, contractorName: 'Альфа' });
      expect(opened.page!.params[0]!.value).toBe('2026-10');
      const got = await linkRows(link.slug, cookie, { params: { month: '2026-01' } });
      expect(got.rows).toEqual([['Альфа', 125050, '2026-10']]);
    });

    it('«Ссылка временно не работает»: выключатель, блокировка, подписка, шаблон отключён или убран из доступа, нет дашборда', async () => {
      const link = await newLink();
      const cookie = await open(link);
      const paused = async () => {
        expect(await page(link.slug, cookie)).toEqual({ state: 'paused', until: null, page: null });
        expect(await fail(await linkData(link.slug, cookie), 409)).toBe('dm_link_paused');
      };
      const db = f.t.admin.db;
      await dashLinks(f.a.orgId, false);
      await paused();
      await dashLinks(f.a.orgId, true);

      await db
        .update(schema.organizations)
        .set({ status: 'blocked' })
        .where(eq(schema.organizations.id, f.a.orgId));
      await paused();
      await db
        .update(schema.organizations)
        .set({ status: 'active' })
        .where(eq(schema.organizations.id, f.a.orgId));

      await db.delete(schema.orgSubscriptions).where(eq(schema.orgSubscriptions.orgId, f.a.orgId));
      await paused();
      await db.insert(schema.orgSubscriptions).values({
        orgId: f.a.orgId,
        planId: 'm1',
        seats: TEST_SUBSCRIPTION.seats,
        paidUntil: TEST_SUBSCRIPTION.paidUntil,
      });

      const id = tpl['dash-cps']!;
      await db.update(dmTemplates).set({ state: 'off' }).where(eq(dmTemplates.id, id));
      await paused();
      await db.update(dmTemplates).set({ access: 'selected' }).where(eq(dmTemplates.id, id));
      await db.update(dmTemplates).set({ state: 'published' }).where(eq(dmTemplates.id, id));
      await paused();
      await db.update(dmTemplates).set({ access: 'all' }).where(eq(dmTemplates.id, id));

      await db.delete(dmDashboards).where(eq(dmDashboards.templateId, id));
      await paused();
      await db.insert(dmDashboards).values({ templateId: id, body: DASH, number: 3 });
      expect((await page(link.slug, cookie)).state).toBe('open');
    });

    it('не больше 30 открытий ссылки в минуту; места запуска ссылок свои — занято, 429', async () => {
      const link = await newLink();
      const cookie = await open(link);
      const limit = { kind: 'dm_run_link', max: 1_000_000, windowSeconds: 60, leaseSeconds: 30 };
      const slot = await takeRateLimit(f.t.app.db, limit, 'slot:0');
      expect(slot.ok).toBe(true);
      try {
        const busy = await linkData(link.slug, cookie, { params: { month: '2027-01' } });
        expect(await fail(busy, 429)).toBe('dm_link_busy');
        // Сотрудники этим местом не заняты.
        const staff = await data('owner-a', { code: 'dash-cps', params: { month: '2027-01' } });
        expect(staff.cached).toBe(false);
      } finally {
        if (slot.ok) await releaseRateLimit(f.t.app.db, limit, 'slot:0', slot.ticket);
      }
      await f.t.admin.db.execute(
        sql`insert into rate_limits (kind, subject) select 'dm_link_open', ${link.id} from generate_series(1, ${DM_LINK_PER_MINUTE})`,
      );
      expect(await fail(await linkData(link.slug, cookie), 429)).toBe('dm_link_rate');
      const rows = await f.t.admin.db
        .select({ n: count() })
        .from(schema.rateLimits)
        .where(
          and(eq(schema.rateLimits.kind, 'dm_link_open'), eq(schema.rateLimits.subject, link.id)),
        );
      expect(rows[0]!.n).toBe(DM_LINK_PER_MINUTE + 1);
    });
  });
});
