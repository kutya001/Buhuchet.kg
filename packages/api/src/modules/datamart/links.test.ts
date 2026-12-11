import { dmLinkCodeHash, dmLinkSlugHash, newDmLinkSlug } from '@buhuchet/adapters/secret-box';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { DM_LINKS_LIVE_MAX } from '@buhuchet/domain';
import {
  ApiError,
  ContractorHistory,
  ContractorPage,
  DmDashData,
  DmLinkCodeResult,
  DmLinkForm,
  DmLinkList,
  DmLinkPage,
  DmLinkReady,
  DmLinkRow,
  OrgDashLinks,
  OrgPolicy,
  PublicPage,
} from '@buhuchet/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  apiRequest,
  createStaffFixture,
  signIn,
  TEST_ORIGIN,
  TEST_PASSWORD,
  unzipTexts,
} from '../../testing';
import { DM_LINK_ISSUE_RATE_LIMIT } from './links';

/*
 * «Витрина данных» → «Ссылки» и блок «Дашборды» страницы контрагента (доработки 11.12.2026: дашборды в
 * Витрине данных и просмотр по ссылке, блок 5, пункты 1–4, 10, 11; блок 7; этап 1; прототип v207
 * `vitrina-links.js`): право «Выдавать ссылки на дашборды», порядок отказов выдачи, проверки окна, предел
 * 20 действующих, адрес и код — только в ответе выдачи (в базе — хеши и шифр), отзыв, изоляция
 * организаций; выключатель «Дашборды по ссылке» (демо — нельзя) и число действующих ссылок; блок страницы
 * контрагента — только его ссылки и его строки.
 */

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
const {
  contractors,
  dmDashboards,
  dmLinks,
  dmTemplateOrgs,
  dmTemplates,
  dmTemplateSql,
  organizations,
  rolePermissions,
  roleScopes,
} = schema;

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

describe.skipIf(!databaseAvailable())(
  'Витрина данных: «Ссылки» и блок «Дашборды» контрагента',
  () => {
    let f: Fixture;
    const cookies: Record<string, string> = {};
    const tpl: Record<string, string> = {};
    const cp: Record<string, { id: string; inn: string }> = {};

    const call = (
      login: string | null,
      method: 'GET' | 'POST' | 'PATCH',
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
    const form = (login = 'owner-a') => call(login, 'GET', '/api/dm/links/form');
    const list = async (login = 'owner-a') =>
      ok(await call(login, 'GET', '/api/dm/links'), 200, DmLinkList);
    const body = (over: Record<string, unknown> = {}) => ({
      templateId: tpl['dash-cps'],
      name: 'Для банка',
      term: 30,
      contractorId: null,
      params: null,
      code: '34df',
      notify: false,
      ...over,
    });
    const issue = (over: Record<string, unknown> = {}, login = 'owner-a') =>
      call(login, 'POST', '/api/dm/links', body(over));
    const issued = async (over: Record<string, unknown> = {}) =>
      ok(await issue(over), 201, DmLinkReady);
    const dashLinks = (orgId: string, on: boolean) =>
      f.t.admin.db
        .update(schema.orgSettings)
        .set({ dashLinks: on })
        .where(eq(schema.orgSettings.orgId, orgId));
    const live = async (login = 'owner-a') =>
      ok(await call(login, 'GET', '/api/org/dash-links'), 200, OrgDashLinks);

    /** Страница по ссылке без входа: свой адрес IP у каждого запроса. */
    let ipN = 0;
    const pub = (
      method: 'GET' | 'POST',
      path: string,
      o: { cookie?: string; body?: unknown } = {},
    ) =>
      f.app.request(path, {
        method,
        headers: {
          origin: TEST_ORIGIN,
          'x-forwarded-for': `203.0.113.${++ipN}, 10.0.0.1`,
          ...(o.cookie ? { cookie: o.cookie } : {}),
          ...(o.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: o.body === undefined ? undefined : JSON.stringify(o.body),
      });

    beforeAll(async () => {
      f = await createStaffFixture();
      for (const login of ['owner-a', 'senior-a', 'acc-a', 'owner-b']) {
        cookies[login] = await signIn(f.app, login, TEST_PASSWORD);
      }
      const db = f.t.admin.db;
      await seedAllPlatformDictionaries(db);
      // «Смотреть витрину данных» без «Выдавать ссылки на дашборды».
      await db
        .insert(schema.rolePermissions)
        .values({ orgId: f.a.orgId, roleId: f.roleIds.senior, permissionId: 'dmView' });
      for (const orgId of [f.a.orgId, f.b.orgId]) {
        await db
          .update(schema.orgSettings)
          .set({ features: { cppage: true, fee: true } })
          .where(eq(schema.orgSettings.orgId, orgId));
      }
      const addCp = async (key: string, orgId: string, name: string, archived = false) => {
        const inn = `0${String(Object.keys(cp).length + 1).padStart(13, '7')}`;
        const [row] = await db
          .insert(contractors)
          .values({
            orgId,
            name,
            inn,
            phone: '+996505890076',
            formCode: 'ФС-01',
            regimeCode: 'РЕЖ-01',
            startDate: '2026-07-01',
            ...(archived ? { serviceStatus: 'archived' as const } : {}),
          })
          .returning({ id: contractors.id });
        cp[key] = { id: row!.id, inn };
      };
      await addCp('alpha', f.a.orgId, 'Альфа');
      await addCp('beta', f.a.orgId, 'Бета');
      await addCp('old', f.a.orgId, 'Архивный', true);
      await addCp('gamma', f.b.orgId, 'Гамма');
      const add = async (code: string, o: { dash: boolean; cp: boolean; only?: string }) => {
        const [t] = await db
          .insert(dmTemplates)
          .values({
            code,
            name: `Шаблон ${code}`,
            module: 'cps',
            state: 'published',
            ...(o.only ? { access: 'selected' as const } : {}),
            params: [MONTH],
            columns: [
              col('name'),
              ...(o.cp ? [col('contractor_id', 'cp', { contractor: true })] : []),
              col('fee', 'money', { total: true }),
              col('secret'),
              col('m', 'month'),
            ],
          })
          .returning({ id: dmTemplates.id });
        tpl[code] = t!.id;
        await db.insert(dmTemplateSql).values({
          templateId: t!.id,
          query: o.cp
            ? "select c.id as contractor_id, c.name as name, 125050::bigint as fee, 'секрет'::text as secret, :month as m from contractors c order by c.name"
            : "select 'Итого'::text as name, 1::bigint as fee, 'секрет'::text as secret, :month as m",
        });
        if (o.dash)
          await db.insert(dmDashboards).values({ templateId: t!.id, body: DASH, number: 1 });
        if (o.only) await db.insert(dmTemplateOrgs).values({ templateId: t!.id, orgId: o.only });
      };
      await add('dash-cps', { dash: true, cp: true });
      await add('dash-plain', { dash: true, cp: false });
      await add('dash-none', { dash: false, cp: true });
      // Доступ «Выбранные»: только организация Б.
      await add('dash-closed', { dash: true, cp: true, only: f.b.orgId });
      await dashLinks(f.a.orgId, true);
      await dashLinks(f.b.orgId, true);
    });

    afterAll(async () => {
      await f?.t.drop();
    });

    it('права: без входа — 401; без «Выдавать ссылки на дашборды» — 403 у списка, окна, выдачи и отзыва', async () => {
      const id = '00000000-0000-4000-8000-000000000001';
      expect((await fail(await call(null, 'GET', '/api/dm/links'), 401)).code).toBeTruthy();
      for (const login of ['senior-a', 'acc-a']) {
        for (const [method, path] of [
          ['GET', '/api/dm/links'],
          ['GET', '/api/dm/links/form'],
          ['GET', '/api/dm/links/values?col=name'],
          ['GET', '/api/dm/links/export?cols=name'],
          ['POST', '/api/dm/links'],
          ['POST', `/api/dm/links/${id}/revoke`],
        ] as const) {
          const res = await call(login, method, path, method === 'POST' ? body() : undefined);
          expect(res.status, `${login} ${method} ${path}`).toBe(403);
        }
      }
    });

    it('окно выдачи: шаблоны только с дашбордом, контрагенты своей организации с ИНН и без архива', async () => {
      const view = await ok(await form(), 200, DmLinkForm);
      expect(view).toMatchObject({
        refusal: null,
        demo: false,
        on: true,
        owner: true,
        max: DM_LINKS_LIVE_MAX,
      });
      const codes = view.templates.map((t) => t.code);
      expect(codes).toEqual(expect.arrayContaining(['dash-cps', 'dash-plain']));
      expect(codes).not.toContain('dash-none');
      // Шаблон, закрытый для организации (доступ «Выбранные» — другая), не виден; организации Б — виден.
      expect(codes).not.toContain('dash-closed');
      const viewB = await ok(await form('owner-b'), 200, DmLinkForm);
      expect(viewB.templates.map((t) => t.code)).toContain('dash-closed');
      expect(view.templates.find((t) => t.code === 'dash-cps')).toMatchObject({ cp: true });
      expect(view.templates.find((t) => t.code === 'dash-plain')).toMatchObject({ cp: false });
      expect(view.contractors).toEqual([
        { id: cp.alpha!.id, name: 'Альфа', inn: cp.alpha!.inn },
        { id: cp.beta!.id, name: 'Бета', inn: cp.beta!.inn },
      ]);
      // Выключено — причина, контрагентов окну не отдают.
      await dashLinks(f.a.orgId, false);
      try {
        const off = await ok(await form(), 200, DmLinkForm);
        expect(off).toMatchObject({ refusal: 'dm_link_off', on: false, contractors: [] });
        expect((await fail(await issue(), 403)).code).toBe('dm_link_off');
      } finally {
        await dashLinks(f.a.orgId, true);
      }
    });

    it('выдача: название, срок, код, шаблон, контрагент и параметры проверяются — 400 с полем', async () => {
      const cases: [Record<string, unknown>, string, string][] = [
        [{ name: '   ' }, 'dm_link_title_required', 'name'],
        [{ name: 'я'.repeat(81) }, 'dm_link_title_too_long', 'name'],
        // Только невидимые и управляющие знаки — после очистки названия нет.
        [{ name: '\u200b\u202e\u0007' }, 'dm_link_title_required', 'name'],
        [{ term: 5 }, 'dm_link_term', 'term'],
        [{ code: 'abcd' }, 'dm_link_code_format', 'code'],
        [{ code: '1234' }, 'dm_link_code_format', 'code'],
        [{ templateId: tpl['dash-none'] }, 'dm_link_template', 'templateId'],
        [{ templateId: tpl['dash-closed'] }, 'dm_link_template', 'templateId'],
        [
          { templateId: tpl['dash-plain'], contractorId: cp.alpha!.id },
          'dm_link_cp_column',
          'contractorId',
        ],
        [{ contractorId: cp.gamma!.id }, 'dm_link_cp', 'contractorId'],
        [{ contractorId: cp.old!.id }, 'dm_link_cp', 'contractorId'],
        [{ params: { month: 'не месяц' } }, 'dm_bad_param', 'month'],
      ];
      for (const [over, code, field] of cases) {
        const err = await fail(await issue(over), 400);
        expect(err.code, JSON.stringify(over)).toBe(code);
        expect(err.details).toMatchObject({ field });
      }
      expect((await list()).total).toBe(0);
    });

    it('выдача: адрес и код — только в ответе, в базе хеши и шифр; ссылка открывается выданным кодом', async () => {
      const ready = await issued({
        contractorId: cp.alpha!.id,
        params: { month: '2026-09' },
        code: '7aB3',
      });
      expect(ready.path).toMatch(/^\/d\/[A-Za-z0-9]{22}$/);
      expect(ready.url.endsWith(ready.path)).toBe(true);
      expect(ready).toMatchObject({ code: '7aB3', pinned: true, tplName: 'Шаблон dash-cps' });
      const slug = ready.path.slice(3);
      const [row] = await f.t.admin.db.select().from(dmLinks).where(eq(dmLinks.id, ready.id));
      expect(row).toMatchObject({
        orgId: f.a.orgId,
        contractorId: cp.alpha!.id,
        params: { month: '2026-09' },
        slugHash: dmLinkSlugHash(slug),
        codeHash: dmLinkCodeHash(slug, '7aB3'),
      });
      expect(row!.slugEnc).not.toContain(slug);
      expect(row!.codeEnc).not.toContain('7aB3');
      // История — без адреса и кода.
      const history = await f.t.admin.db
        .select({ changes: schema.auditLog.changes })
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.entity, 'dm_link'), eq(schema.auditLog.entityId, ready.id)));
      expect(history).toHaveLength(1);
      const text = JSON.stringify(history[0]!.changes);
      expect(text).toContain('Для банка');
      expect(text).not.toContain(slug);
      expect(text).not.toContain('7aB3');
      // Снаружи: верный код открывает дашборд закреплённого контрагента.
      const entered = await pub('POST', `/api/d/${slug}/code`, {
        body: { code: '7aB3', name: 'Айбек' },
      });
      expect(DmLinkCodeResult.parse(await entered.json()).outcome).toBe('ok');
      const cookie = (entered.headers.get('set-cookie') ?? '').split(';')[0]!;
      const page = DmLinkPage.parse(await (await pub('GET', `/api/d/${slug}`, { cookie })).json());
      expect(page).toMatchObject({
        state: 'open',
        page: { pinned: true, contractorName: 'Альфа' },
      });
    });

    it('список: ссылки своей организации с состоянием и контрагентом; другая организация их не видит', async () => {
      const own = await list();
      expect(own.total).toBe(1);
      expect(own.items[0]).toMatchObject({
        name: 'Для банка',
        tplName: 'Шаблон dash-cps',
        cpName: 'Альфа',
        state: 'active',
        canRevoke: true,
        // Вход по коду в прошлом тесте — открытие в журнале.
        n30: 1,
        lastName: 'Айбек',
      });
      expect((await list('owner-b')).total).toBe(0);
      const other = await ok(await form('owner-b'), 200, DmLinkForm);
      expect(other.contractors.map((c) => c.name)).toEqual(['Гамма']);
    });

    it('отзыв: «Отозвана», второй раз — 409; ссылка другой организации — 404; снаружи — как неизвестная', async () => {
      const ready = await issued({ name: 'На отзыв' });
      const slug = ready.path.slice(3);
      expect(
        (await fail(await call('owner-b', 'POST', `/api/dm/links/${ready.id}/revoke`), 404)).code,
      ).toBe('dm_link_not_found');
      const row = await ok(
        await call('owner-a', 'POST', `/api/dm/links/${ready.id}/revoke`),
        200,
        DmLinkRow,
      );
      expect(row).toMatchObject({ state: 'revoked', canRevoke: false });
      expect(
        (await fail(await call('owner-a', 'POST', `/api/dm/links/${ready.id}/revoke`), 409)).code,
      ).toBe('dm_link_dead');
      const unknown = DmLinkPage.parse(
        await (await pub('GET', `/api/d/${newDmLinkSlug()}`)).json(),
      );
      const revoked = DmLinkPage.parse(await (await pub('GET', `/api/d/${slug}`)).json());
      expect(revoked).toEqual(unknown);
    });

    it('ссылка на одного контрагента: выдача и отзыв — в истории контрагента, смена кода — нет', async () => {
      const ready = await issued({ name: 'В историю', contractorId: cp.beta!.id });
      await ok(await call('owner-a', 'POST', `/api/dm/links/${ready.id}/code`), 200, DmLinkReady);
      await ok(await call('owner-a', 'POST', `/api/dm/links/${ready.id}/revoke`), 200, DmLinkRow);
      const history = await ok(
        await call('owner-a', 'GET', `/api/contractors/${cp.beta!.id}/history`),
        200,
        ContractorHistory,
      );
      const mine = history.items.filter(
        (e) => e.entity === 'dm_link' && JSON.stringify(e.changes).includes('В историю'),
      );
      expect(mine.map((e) => e.action).sort()).toEqual(['create', 'dm_revoke']);
      // У другого контрагента этих записей нет.
      const other = await ok(
        await call('owner-a', 'GET', `/api/contractors/${cp.alpha!.id}/history`),
        200,
        ContractorHistory,
      );
      expect(JSON.stringify(other.items)).not.toContain('В историю');
    });

    it('выключатель «Дашборды по ссылке»: в демо-организации не меняется — 400; число действующих видят сотрудники', async () => {
      const db = f.t.admin.db;
      const policy = async (login: string) =>
        ok(await call(login, 'GET', '/api/org/policy'), 200, OrgPolicy);
      expect(await live('acc-a')).toEqual({ demo: false, live: 1 });
      expect(await live('owner-b')).toEqual({ demo: false, live: 0 });
      await db.update(organizations).set({ isDemo: true }).where(eq(organizations.id, f.b.orgId));
      try {
        expect((await live('owner-b')).demo).toBe(true);
        const res = await call('owner-b', 'PATCH', '/api/org/policy', {
          version: (await policy('owner-b')).version,
          dashLinks: false,
        });
        expect((await fail(res, 400)).code).toBe('dash_links_demo');
        expect((await policy('owner-b')).dashLinks).toBe(true);
        expect((await fail(await issue({}, 'owner-b'), 403)).code).toBe('dm_link_demo');
        // Вкладка «Ссылки» в демо открывается (п. О-181): окно говорит «демо», список отвечает.
        expect((await ok(await form('owner-b'), 200, DmLinkForm)).demo).toBe(true);
        expect((await list('owner-b')).total).toBe(0);
      } finally {
        await db
          .update(organizations)
          .set({ isDemo: false })
          .where(eq(organizations.id, f.b.orgId));
      }
    });

    describe('блок «Дашборды» страницы контрагента', () => {
      let pageCookie: string;
      let alpha: z.infer<typeof DmLinkReady>;
      let beta: z.infer<typeof DmLinkReady>;
      const path = () => `org-a/${cp.alpha!.inn}`;
      const visit = async (cookie = pageCookie) => {
        const res = await f.app.request(`/api/page/${path()}`, {
          headers: cookie ? { cookie } : {},
        });
        expect(res.status).toBe(200);
        return PublicPage.parse(await res.json());
      };
      const dashData = (id: string, cookie = pageCookie, body: Record<string, unknown> = {}) =>
        f.app.request(`/api/page/${path()}/dash/${id}/data`, {
          method: 'POST',
          headers: {
            origin: TEST_ORIGIN,
            'content-type': 'application/json',
            ...(cookie ? { cookie } : {}),
          },
          body: JSON.stringify(body),
        });
      const journal = (linkId: string) =>
        f.t.admin.db
          .select({
            result: schema.dmLinkLog.result,
            name: schema.dmLinkLog.name,
            fromPage: schema.dmLinkLog.fromPage,
            note: schema.dmLinkLog.note,
          })
          .from(schema.dmLinkLog)
          .where(eq(schema.dmLinkLog.linkId, linkId))
          .orderBy(schema.dmLinkLog.id);

      beforeAll(async () => {
        const enabled = await ok(
          await call('owner-a', 'POST', `/api/contractors/${cp.alpha!.id}/page/enable`),
          200,
          ContractorPage,
        );
        const res = await f.app.request(`/api/page/${path()}/code`, {
          method: 'POST',
          headers: { origin: TEST_ORIGIN, 'content-type': 'application/json' },
          body: JSON.stringify({ code: enabled.code }),
        });
        expect(res.status).toBe(200);
        pageCookie = (res.headers.get('set-cookie') ?? '').split(';')[0]!;
        alpha = await issued({ name: 'Альфе', contractorId: cp.alpha!.id, code: 'Qq12' });
        beta = await issued({ name: 'Бете', contractorId: cp.beta!.id });
      });

      it('в блоке — только действующие ссылки этого контрагента, с адресом и кодом', async () => {
        const opened = await visit();
        if (opened.state !== 'open') throw new Error(opened.state);
        const names = (opened.page.dash ?? []).map((d) => d.name).sort();
        // «Для банка» выдана Альфе раньше и ещё действует; «Бете» и ссылка на всех — не здесь.
        expect(names).toEqual(['Альфе', 'Для банка']);
        expect(opened.page.dash!.find((d) => d.id === alpha.id)).toMatchObject({
          templateName: 'Шаблон dash-cps',
          path: alpha.path,
          code: 'Qq12',
        });
      });

      it('данные — только строки контрагента и поля дашборда; чужая ссылка и без кода страницы — 404', async () => {
        const res = await dashData(alpha.id);
        const out = await ok(res, 200, DmDashData);
        expect(res.headers.get('cache-control')).toBe('no-store');
        const name = out.columns.findIndex((c) => c.code === 'name');
        expect(out.rows.map((r) => r[name])).toEqual(['Альфа']);
        expect(out.columns.map((c) => c.code)).not.toContain('secret');
        expect(out.dash).not.toBeNull();
        expect((await fail(await dashData(beta.id), 404)).code).toBe('page_unavailable');
        expect((await fail(await dashData(alpha.id, ''), 404)).code).toBe('page_unavailable');
      });

      it('журнал ссылки: открытие и «Обновить данные» со страницы — с названием контрагента и «Со страницы контрагента»', async () => {
        const before = (await journal(alpha.id)).length;
        await ok(await dashData(alpha.id), 200, DmDashData);
        await ok(await dashData(alpha.id, pageCookie, { refresh: true }), 200, DmDashData);
        const rows = (await journal(alpha.id)).slice(before);
        expect(rows).toEqual([
          { result: 'open', name: 'Альфа', fromPage: true, note: 'Со страницы контрагента' },
          { result: 'refresh', name: 'Альфа', fromPage: true, note: null },
        ]);
        // Отказ (чужая ссылка, нет кода страницы) в журнал ссылки не пишется.
        await fail(await dashData(alpha.id, ''), 404);
        expect(await journal(alpha.id)).toHaveLength(before + 2);
      });

      it('«Сообщать мне об открытиях»: открытие со страницы — выдавшему колокольчик с названием контрагента; без галочки и «Обновить данные» — нет', async () => {
        const bells = () =>
          f.t.admin.db
            .select({
              userId: schema.bellNotifications.userId,
              text: schema.bellNotifications.text,
            })
            .from(schema.bellNotifications)
            .where(
              and(
                eq(schema.bellNotifications.targetKind, 'dm_link'),
                eq(schema.bellNotifications.targetId, alpha.id),
              ),
            );
        // Без галочки — ничего.
        await ok(await dashData(alpha.id), 200, DmDashData);
        expect(await bells()).toEqual([]);
        expect(
          (await call('owner-a', 'POST', `/api/dm/links/${alpha.id}/notify`, { notify: true }))
            .status,
        ).toBe(200);
        try {
          await ok(await dashData(alpha.id, pageCookie, { refresh: true }), 200, DmDashData);
          expect(await bells()).toEqual([]);
          await ok(await dashData(alpha.id), 200, DmDashData);
          const got = await bells();
          const [issuer] = await f.t.admin.db
            .select({ by: schema.dmLinks.createdBy })
            .from(schema.dmLinks)
            .where(eq(schema.dmLinks.id, alpha.id));
          expect(got.map((b) => b.userId)).toEqual([issuer!.by]);
          expect(got[0]!.text).toContain('Альфа');
        } finally {
          await call('owner-a', 'POST', `/api/dm/links/${alpha.id}/notify`, { notify: false });
        }
      });

      it('«Дашборды по ссылке» выключены или раздел скрыт — блока нет, данные — 404', async () => {
        await dashLinks(f.a.orgId, false);
        try {
          const off = await visit();
          if (off.state !== 'open') throw new Error(off.state);
          expect(off.page.dash ?? []).toEqual([]);
          expect((await fail(await dashData(alpha.id), 404)).code).toBe('page_unavailable');
        } finally {
          await dashLinks(f.a.orgId, true);
        }
        await f.t.admin.db
          .update(schema.contractorPages)
          .set({ hiddenSections: ['dash'] })
          .where(eq(schema.contractorPages.contractorId, cp.alpha!.id));
        try {
          const hidden = await visit();
          if (hidden.state !== 'open') throw new Error(hidden.state);
          expect(hidden.page.dash).toBeNull();
          expect((await fail(await dashData(alpha.id), 404)).code).toBe('page_unavailable');
        } finally {
          await f.t.admin.db
            .update(schema.contractorPages)
            .set({ hiddenSections: [] })
            .where(eq(schema.contractorPages.contractorId, cp.alpha!.id));
        }
      });
    });

    it('не больше 20 действующих ссылок у организации; отозванные не считаются', async () => {
      const db = f.t.admin.db;
      const now = (await live()).live;
      const rows = Array.from({ length: DM_LINKS_LIVE_MAX - now }, (_, i) => {
        const slug = newDmLinkSlug();
        return {
          orgId: f.a.orgId,
          templateId: tpl['dash-cps']!,
          name: `Предел ${i}`,
          term: 30,
          till: '2099-01-10',
          slugHash: dmLinkSlugHash(slug),
          slugEnc: 'v1.x',
          codeHash: dmLinkCodeHash(slug, '34df'),
          codeEnc: 'v1.y',
          createdBy: f.a.ownerUserId,
        };
      });
      await db.insert(dmLinks).values(rows);
      expect((await live()).live).toBe(DM_LINKS_LIVE_MAX);
      const err = await fail(await issue(), 409);
      expect(err).toMatchObject({ code: 'dm_link_limit', details: { max: DM_LINKS_LIVE_MAX } });
      expect((await ok(await form(), 200, DmLinkForm)).refusal).toBe('dm_link_limit');
      // У другой организации свой счёт.
      expect((await ok(await form('owner-b'), 200, DmLinkForm)).refusal).toBeNull();
      // Отозвали одну — можно снова.
      const [first] = await db
        .select({ id: dmLinks.id })
        .from(dmLinks)
        .where(
          and(
            eq(dmLinks.orgId, f.a.orgId),
            isNull(dmLinks.revokedAt),
            eq(dmLinks.name, 'Предел 0'),
          ),
        );
      await ok(await call('owner-a', 'POST', `/api/dm/links/${first!.id}/revoke`), 200, DmLinkRow);
      await issued({ name: 'После отзыва' });
    });

    it('право есть, но область «Свои» в группе модуля шаблона — шаблонов нет: окно и выдача отказывают; «Все» — шаблон виден', async () => {
      const db = f.t.admin.db;
      const role = f.roleIds.senior;
      await db
        .insert(rolePermissions)
        .values({ orgId: f.a.orgId, roleId: role, permissionId: 'dmLinks' });
      try {
        const own = await ok(await form('senior-a'), 200, DmLinkForm);
        expect(own).toMatchObject({ refusal: 'dm_link_no_template', templates: [] });
        expect((await fail(await issue({}, 'senior-a'), 409)).code).toBe('dm_link_no_template');
        await db
          .update(roleScopes)
          .set({ scope: 'all' })
          .where(and(eq(roleScopes.roleId, role), eq(roleScopes.permGroup, 'cps')));
        const all = await ok(await form('senior-a'), 200, DmLinkForm);
        expect(all.templates.map((t) => t.code)).toContain('dash-cps');
      } finally {
        await db
          .update(roleScopes)
          .set({ scope: 'own' })
          .where(and(eq(roleScopes.roleId, role), eq(roleScopes.permGroup, 'cps')));
        await db
          .delete(rolePermissions)
          .where(
            and(eq(rolePermissions.roleId, role), eq(rolePermissions.permissionId, 'dmLinks')),
          );
      }
    });

    it('список: значения фильтра «Состояние» и выгрузка в Excel без адреса и кода; другая организация чужих ссылок не выгружает', async () => {
      const values = await call('owner-a', 'GET', '/api/dm/links/values?col=st');
      expect(values.status, await values.clone().text()).toBe(200);
      const labels = ((await values.json()) as { items: { label: string }[] }).items.map(
        (v) => v.label,
      );
      expect(labels).toEqual(expect.arrayContaining(['Действует', 'Отозвана']));
      const sheet = async (login: string) => {
        const res = await call(login, 'GET', '/api/dm/links/export?cols=name,tpl,cp,st,till');
        expect(res.status, await res.clone().text()).toBe(200);
        expect(res.headers.get('content-type')).toContain('spreadsheetml');
        return Object.values(unzipTexts(new Uint8Array(await res.arrayBuffer()))).join('\n');
      };
      const mine = await sheet('owner-a');
      expect(mine).toContain('Для банка');
      expect(mine).toContain('Альфа');
      // Код ссылки «7aB3» и её адрес в выгрузку не попадают.
      expect(mine).not.toContain('7aB3');
      expect(mine).not.toMatch(/\/d\/[A-Za-z0-9]{22}/);
      expect(await sheet('owner-b')).not.toContain('Для банка');
    });

    it('частота: выдач одним человеком — не больше 60 за час, дальше 429', async () => {
      const db = f.t.admin.db;
      const userId = f.a.ownerUserId;
      const mine = and(
        eq(schema.rateLimits.kind, DM_LINK_ISSUE_RATE_LIMIT.kind),
        eq(schema.rateLimits.subject, userId),
      );
      const [taken = { n: 0 }] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.rateLimits)
        .where(mine);
      await db.insert(schema.rateLimits).values(
        Array.from({ length: Math.max(DM_LINK_ISSUE_RATE_LIMIT.max - taken.n, 0) }, () => ({
          kind: DM_LINK_ISSUE_RATE_LIMIT.kind,
          subject: userId,
        })),
      );
      const before = (await list()).total;
      expect((await fail(await issue({ name: 'Сверх предела' }), 429)).code).toBe(
        'dm_link_issue_rate',
      );
      expect((await list()).total).toBe(before);
    });
  },
);
