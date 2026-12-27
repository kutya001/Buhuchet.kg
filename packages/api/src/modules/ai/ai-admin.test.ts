import { createHash, randomBytes } from 'node:crypto';
import { schema } from '@buhuchet/db';
import {
  databaseAvailable,
  seedAllPlatformDictionaries,
  seedUiTextsReference,
} from '@buhuchet/db/testing';
import {
  AiAdminConnectionList,
  AiAdminSummary,
  AiConsent,
  AiConsentAnswer,
  AiProposal,
  BellPage,
} from '@buhuchet/shared';
import { desc, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD, unzipTexts } from '../../testing';
import { parseTechDocs } from '../admin/techdocs-source';
import { CARD_TOOL } from './approve-card';
import { AI_TOOLS } from './tools';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const SITE = 'http://localhost:3000';
const MCP = `${SITE}/api/mcp`;

/** Описание базы: одна таблица — чтобы «Документация» отвечала. */
const DOCS = parseTechDocs({
  api: JSON.stringify({
    meta: { repo: '', branch: '', commit: '', date: '2026-12-25', methods: 0, schemaVersion: 1 },
    sections: {},
    views: {},
    fns: {},
    schemas: {},
    sql: [],
    methods: [],
  }),
  schema: JSON.stringify({
    meta: {
      title: 'База',
      schemaVersion: 1,
      updated: '2026-12-25',
      rules: [],
      statuses: { actual: { ru: 'Есть', desc: 'Есть' }, planned: { ru: 'Нет', desc: 'Нет' } },
      sources: [],
      maintain: [],
    },
    groups: [{ id: 'core', ru: 'Основное' }],
    types: {},
    enums: [],
    functions: [],
    tables: [
      {
        name: 'reports',
        ru: 'Отчёты',
        group: 'core',
        status: 'actual',
        desc: 'Налоговые отчёты',
        columns: [{ name: 'due_date', ru: 'Срок', type: 'date' }],
      },
    ],
  }),
  page: '',
});

/** ИИ администратора, помощь по платформе и готовые просьбы (доработки 25.12.2026, П8, П10, П12). */
describe.skipIf(!databaseAvailable())('ИИ администратора и помощь', () => {
  let f: Fixture;
  let admin: string;
  let owner: string;
  let acc: string;
  let clientId: string;
  let leadId: string;
  let requestId: string;

  async function connect(cookie: string) {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const start = await f.app.request(
      `/api/oauth/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: CLAUDE,
        code_challenge_method: 'S256',
        code_challenge: challenge,
        state: 's',
        resource: MCP,
      }).toString()}`,
    );
    const req = new URL(start.headers.get('location')!).searchParams.get('req')!;
    const seen = AiConsent.parse(
      await (await apiRequest(f.app, 'GET', `/api/ai/consent?req=${req}`, cookie)).json(),
    );
    const res = await apiRequest(f.app, 'POST', '/api/ai/consent', cookie, { req, allow: true });
    expect(res.status, await res.clone().text()).toBe(200);
    const code = new URL(AiConsentAnswer.parse(await res.json()).redirect).searchParams.get(
      'code',
    )!;
    const exchange = async () => {
      const token = await f.app.request('/api/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          redirect_uri: CLAUDE,
          resource: MCP,
          code,
          code_verifier: verifier,
        }).toString(),
      });
      expect(token.status, await token.clone().text()).toBe(200);
      return ((await token.json()) as { access_token: string }).access_token;
    };
    return { seen, exchange };
  }
  const tokenOf = async (cookie: string) => (await connect(cookie)).exchange();

  async function rpc<T>(token: string, method: string, params: object = {}): Promise<T> {
    const res = await f.app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const text = await res.text();
    expect(res.status, text).toBe(200);
    const body = JSON.parse(/^data: (.+)$/m.exec(text)?.[1] ?? text) as { result: T };
    return body.result;
  }
  async function call(token: string, name: string, args: object = {}) {
    const r = await rpc<{ content: { text: string }[]; isError?: boolean }>(token, 'tools/call', {
      name,
      arguments: args,
    });
    return { text: r.content[0]!.text, failed: r.isError === true };
  }

  const summary = async () =>
    AiAdminSummary.parse(
      await (await apiRequest(f.app, 'GET', '/api/admin/ai/summary', admin)).json(),
    );
  const setting = async (set: object, version?: number, cookie = admin) =>
    apiRequest(f.app, 'PATCH', '/api/admin/ai/settings', cookie, {
      version: version ?? (await summary()).version,
      set,
    });
  const lastLog = async () =>
    (await f.t.admin.db.select().from(schema.aiLog).orderBy(desc(schema.aiLog.id)).limit(1))[0]!;

  beforeAll(async () => {
    f = await createStaffFixture();
    f.deps.techDocs = { load: async () => DOCS };
    await seedAllPlatformDictionaries(f.t.admin.db);
    await seedUiTextsReference(f.t.admin.db);
    [admin, owner, acc] = await Promise.all([
      signIn(f.app, 'platform-admin', TEST_PASSWORD),
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
    ]);
    await f.t.admin.db
      .insert(schema.rolePermissions)
      .values({ orgId: f.a.orgId, roleId: f.templateRole(f.a, 'acc'), permissionId: 'aiOwn' });
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ aiEnabled: true })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    const [lead] = await f.t.admin.db
      .insert(schema.platformLeads)
      .values({
        name: 'Айбек',
        phone: '+996555112233',
        firm: 'ОсОО «Заявка»',
        size: '1–50',
      })
      .returning({ id: schema.platformLeads.id });
    leadId = lead!.id;
    const sent = await apiRequest(f.app, 'POST', '/api/requests', acc, {
      kind: 'q',
      formId: null,
      form: { topic: 'Как включить страницу', text: 'Не нахожу кнопку' },
      where: null,
    });
    expect(sent.status, await sent.clone().text()).toBeLessThan(300);
    const [rq] = await f.t.admin.db
      .select({ id: schema.dictChangeRequests.id })
      .from(schema.dictChangeRequests);
    requestId = rq!.id;
    const reg = await f.app.request('/api/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [CLAUDE], client_name: 'Claude' }),
    });
    clientId = ((await reg.json()) as { client_id: string }).client_id;
  }, 120_000);

  beforeEach(async () => {
    await f.t.admin.db.delete(schema.rateLimits);
    await f.t.admin.db.delete(schema.aiConnections);
    await f.t.admin.db
      .update(schema.aiPlatform)
      .set({ enabled: true, access: {}, fast: false, version: 1 });
  });

  afterAll(() => f?.t.drop());

  it('администратор подключает ИИ: сообщение всем администраторам — после выдачи доступа', async () => {
    const adminId = (
      await f.t.admin.db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.login, 'platform-admin'))
    )[0]!.id;
    const [second] = await f.t.admin.db
      .insert(schema.users)
      .values({ login: 'admin-two', passwordHash: 'x', isPlatformAdmin: true })
      .returning({ id: schema.users.id });
    await f.t.admin.db.insert(schema.telegramLinks).values([
      { userId: adminId, chatId: 7001 },
      { userId: second!.id, chatId: 7002 },
      { userId: f.people['acc-a']!.userId, chatId: 7003 },
    ]);
    const outbox = () =>
      f.t.admin.db
        .select()
        .from(schema.telegramOutbox)
        .where(eq(schema.telegramOutbox.kind, 'ai_admin'));

    const { seen, exchange } = await connect(admin);
    expect(seen).toMatchObject({ stop: null, orgName: null });
    // «Разрешить» нажато, но доступа ещё ни у кого нет.
    expect(await outbox()).toHaveLength(0);
    await exchange();
    const rows = await outbox();
    expect(rows.map((r) => r.chatId).sort()).toEqual([7001, 7002]);
    expect(rows[0]!.text).toContain('подключён ИИ администратора: Claude');
    expect(rows[0]!.text).not.toMatch(/[{}]/);

    const bell = BellPage.parse(await (await apiRequest(f.app, 'GET', '/api/bell', admin)).json());
    expect(bell.items.filter((x) => x.event === 'ai_adm')).toMatchObject([
      { open: { kind: 'ai_adm' } },
    ]);
    // Обычный сотрудник подключает ИИ без сообщений администраторам.
    await tokenOf(acc);
    expect(await outbox()).toHaveLength(2);
  });

  it('ChatGPT администратору не даётся: причина в окне, «Разрешить» — отказ, подключения нет', async () => {
    const start = await f.app.request(
      `/api/oauth/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id: 'https://chatgpt.com/oauth/client.json',
        redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
        code_challenge_method: 'S256',
        code_challenge: 'x'.repeat(43),
        resource: MCP,
      }).toString()}`,
    );
    const req = new URL(start.headers.get('location')!).searchParams.get('req')!;
    const open = async (cookie: string) =>
      AiConsent.parse(
        await (await apiRequest(f.app, 'GET', `/api/ai/consent?req=${req}`, cookie)).json(),
      );
    expect((await open(admin)).stop).toContain('только Claude');
    expect((await open(acc)).stop).toBeNull();
    const res = await apiRequest(f.app, 'POST', '/api/ai/consent', admin, { req, allow: true });
    expect(res.status).toBe(403);
    expect(await f.t.admin.db.select().from(schema.aiCodes)).toEqual(
      expect.not.arrayContaining([expect.objectContaining({ clientName: 'ChatGPT' })]),
    );
  });

  it('у администратора и сотрудника — разные функции и готовые просьбы', async () => {
    const [a, s] = [await tokenOf(admin), await tokenOf(acc)];
    const names = async (token: string) =>
      (await rpc<{ tools: { name: string }[] }>(token, 'tools/list')).tools.map((x) => x.name);
    const [adm, staff] = [await names(a), await names(s)];
    expect(adm).toEqual([
      ...AI_TOOLS.filter((x) => x.who === 'admin').map((x) => x.name),
      CARD_TOOL,
    ]);
    expect(staff).toContain('platform_help');
    expect(staff.filter((n) => n.startsWith('admin_'))).toEqual([]);
    // Чужая функция сотруднику не выполняется, даже если назвать её самому.
    const foreign = await f.app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${s}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'admin_organizations', arguments: {} },
      }),
    });
    const refusal = await foreign.text();
    expect(foreign.status, refusal).toBe(200);
    expect(refusal).toMatch(/"error":|"isError":true/);
    expect(refusal).toContain('admin_organizations');
    expect(refusal).not.toContain('Последний вход');
    const prompts = async (token: string) =>
      (await rpc<{ prompts: { name: string }[] }>(token, 'prompts/list')).prompts.map(
        (x) => x.name,
      );
    expect(await prompts(a)).toEqual(['fail', 'reqs', 'reply', 'leads']);
    expect(await prompts(s)).toEqual(['due', 'nosum', 'msg', 'sum', 'day', 'base']);
    const one = await rpc<{ messages: { content: { text: string } }[] }>(s, 'prompts/get', {
      name: 'due',
    });
    expect(one.messages[0]!.content.text).toBe('Что мне сдавать на этой неделе?');
  });

  it('функции администратора отвечают данными Админки, ни одна не меняет запретное', async () => {
    const token = await tokenOf(admin);
    const cases: [string, object, string][] = [
      ['admin_organizations', {}, 'Организаций:'],
      ['admin_organization', { id: f.a.orgId }, 'Владелец'],
      ['admin_organization', { id: f.a.orgId, part: 'staff' }, 'acc-a'],
      ['admin_organization', { id: f.a.orgId, part: 'contractors' }, 'Контрагентов'],
      ['admin_organization', { id: f.a.orgId, part: 'reports' }, 'Отчётов'],
      ['admin_leads', {}, 'ОсОО «Заявка»'],
      ['admin_lead', { id: leadId }, '+996555112233'],
      ['admin_subscriptions', {}, 'Подписок'],
      ['admin_requests', {}, 'Как включить страницу'],
      ['admin_request', { id: requestId }, 'Не нахожу кнопку'],
      ['admin_failures', {}, 'сбоев не было'],
      ['admin_storage', {}, 'Занято'],
      ['admin_dictionary', { dict: 'en_rates', q: 'ЕНС-01' }, 'ЕНС-01'],
      ['admin_dictionary', { dict: 'banks' }, 'Банки:'],
      ['admin_dictionary', { dict: 'texts', q: 'nav.ai' }, 'nav.ai'],
      ['admin_materials', { list: 'arts' }, 'Статьи'],
      ['admin_materials', { list: 'news' }, 'Новости'],
      ['admin_docs', { list: 'tables', q: 'reports' }, 'reports'],
      ['admin_docs', { table: 'reports' }, 'due_date'],
    ];
    for (const [name, args, part] of cases) {
      await f.t.admin.db.delete(schema.rateLimits);
      const r = await call(token, name, args);
      expect(r.failed, `${name}: ${r.text}`).toBe(false);
      expect(r.text, name).toContain(part);
      // Ключ словаря вместо текста — забытый перевод.
      expect(r.text, name).not.toMatch(/\bai\.(adm|col|link|args)\./);
    }
    expect(await lastLog()).toMatchObject({ section: 'docs', orgId: null, result: 'answer' });
    // Чтение запроса через ИИ не отмечает его прочитанным: ответа автор ещё не получил.
    const [rq] = await f.t.admin.db.select().from(schema.dictChangeRequests);
    expect(rq!.status).toBe('new');
    // Запретного среди функций нет: пишущие только в разделах, где это разрешено.
    expect(AI_TOOLS.filter((x) => x.who === 'admin' && x.write).map((x) => x.section)).toSatisfy(
      (l: string[]) =>
        l.every((s) => ['leads', 'reqs', 'dicts', 'kb', 'arts', 'dm', 'dash', 'cast'].includes(s)),
    );
  });

  it('«Журнал ИИ»: строки без ответов и условий, поиск по ответам не идёт', async () => {
    const token = await tokenOf(admin);
    // Журнал пишется настоящим временем базы, а «сегодня» у сервера теста — своё.
    const days = { from: '2026-01-01' };
    await call(token, 'admin_leads', { q: 'Секретное слово' });
    const { text, failed } = await call(token, 'admin_ai_log', days);
    expect(failed, text).toBe(false);
    expect(text).toContain('Заявки с сайта');
    expect(text).not.toContain('Секретное слово');
    expect(text).not.toContain('Айбек');
    // Имя заявителя есть только в ответах: по нему журнал ничего не находит.
    await call(token, 'admin_leads', {});
    expect((await call(token, 'admin_ai_log', { ...days, q: 'Айбек' })).text).toContain(
      'Обращений не было',
    );
    expect((await call(token, 'admin_ai_log', { ...days, result: 'error' })).text).toContain(
      'Обращений не было',
    );
  });

  it.each(['accepted', 'accepted_chat'] as const)(
    'журнал для ИИ: названия предложений и имена клиентов из решений не отдаются (%s)',
    async (result) => {
      const token = await tokenOf(admin);
      await f.t.admin.db.insert(schema.aiLog).values({
        at: new Date('2026-10-18T03:00:00Z'),
        orgId: f.a.orgId,
        userId: f.a.ownerUserId,
        userName: 'Владелец А',
        aiName: 'Claude',
        tool: 'propose_comments',
        title: 'Предложение: Комментарий к задаче «Штраф, не говорить клиенту»',
        section: 'tasks',
        args: '',
        result,
      });
      // Без дат — за сегодня по часам сервера (18.10.2026).
      const today = await call(token, 'admin_ai_log');
      expect(today.text).toContain('Решение по предложению');
      expect(today.text).not.toContain('Штраф');
      const found = await call(token, 'admin_ai_log', { from: '2026-01-01', q: 'Штраф' });
      expect(found.text).toContain('Обращений не было');
    },
  );

  it('сбои за сутки: упавший запуск и ошибка бота есть, старше суток — нет', async () => {
    const at = (iso: string) => new Date(iso);
    await f.t.admin.db.insert(schema.schedulerRuns).values(
      (
        [
          ['2026-10-18T01:00:00Z', 'ночной сбой'],
          ['2026-10-15T01:00:00Z', 'давний сбой'],
        ] as const
      ).map(([time, error]) => ({
        job: 'cleanup',
        slot: at(time),
        startedAt: at(time),
        finishedAt: at(time),
        ok: false,
        error,
      })),
    );
    await f.t.admin.db.insert(schema.telegramOutbox).values({
      userId: f.a.ownerUserId,
      chatId: 700_100_200,
      kind: 'reminders',
      text: 'Напоминание',
      status: 'error',
      lastError: '403: bot was blocked',
      createdAt: at('2026-10-18T02:00:00Z'),
    });
    const { text, failed } = await call(await tokenOf(admin), 'admin_failures');
    expect(failed, text).toBe(false);
    expect(text).toContain('ночной сбой');
    expect(text).toContain('bot was blocked');
    expect(text).not.toContain('давний сбой');
  });

  it('организации: дольше не заходившие — сверху, дата входа — без ограничения периодом', async () => {
    const at = (user: string, time: string | null) =>
      f.t.admin.db
        .update(schema.users)
        .set({ lastLoginAt: time ? new Date(time) : null })
        .where(eq(schema.users.id, user));
    const before = await f.t.admin.db
      .select({ id: schema.users.id, at: schema.users.lastLoginAt })
      .from(schema.users);
    try {
      await f.t.admin.db.update(schema.users).set({ lastLoginAt: null });
      const token = await tokenOf(admin);
      const names = async () => {
        const { text } = await call(token, 'admin_organizations');
        const [a, b] = [text.indexOf(f.a.orgId), text.indexOf(f.b.orgId)];
        expect(Math.min(a, b), text).toBeGreaterThan(0);
        return { text, order: a < b ? 'ab' : 'ba' };
      };
      await at(f.a.ownerUserId, '2025-03-05T05:00:00Z');
      const never = await names();
      expect(never.order).toBe('ba');
      expect(never.text).toContain('05.03.2025');
      expect(never.text).toContain('не заходили');
      await at(f.b.ownerUserId, '2026-10-17T05:00:00Z');
      expect((await names()).order).toBe('ab');
    } finally {
      for (const u of before) await at(u.id, u.at?.toISOString() ?? null);
    }
  });

  it('раздел закрыт в «Доступах» — отказ с причиной и строка журнала', async () => {
    const token = await tokenOf(admin);
    const res = await setting({ k: 'access', section: 'leads', what: 'r', v: false });
    expect(AiAdminSummary.parse(await res.json()).access.leads).toEqual({ r: false, w: false });
    const r = await call(token, 'admin_leads');
    expect(r).toMatchObject({ failed: true });
    expect(r.text).toContain('Заявки с сайта');
    expect(await lastLog()).toMatchObject({ result: 'refused', section: 'leads' });
    // Вернули «Читать» — прежнее «Предлагать изменения» на месте.
    const back = await setting({ k: 'access', section: 'leads', what: 'r', v: true });
    expect(AiAdminSummary.parse(await back.json()).access.leads).toEqual({ r: true, w: true });
  });

  it('настройки: история, устаревшая версия и раздел только для чтения', async () => {
    expect((await setting({ k: 'fast', v: true })).status).toBe(200);
    expect((await setting({ k: 'fast', v: false }, 1)).status).toBe(409);
    expect((await setting({ k: 'access', section: 'orgs', what: 'w', v: true })).status).toBe(400);
    // У рассылки и правки статей «Читать» нет.
    for (const section of ['arts', 'cast']) {
      expect((await setting({ k: 'access', section, what: 'r', v: false })).status).toBe(400);
    }
    const [row] = await f.t.admin.db
      .select()
      .from(schema.platformAuditLog)
      .where(eq(schema.platformAuditLog.entity, 'ai_platform'))
      .orderBy(desc(schema.platformAuditLog.id))
      .limit(1);
    expect(row!.changes).toEqual([{ field: 'fast', from: false, to: true }]);
    expect((await summary()).fast).toBe(true);
    // Одобрение в чате: свой выключатель администраторов, сначала включён.
    expect((await summary()).chat).toBe(true);
    expect((await setting({ k: 'chat', v: false }, undefined, owner)).status).toBe(403);
    const off = await setting({ k: 'chat', v: false });
    expect(AiAdminSummary.parse(await off.json())).toMatchObject({ chat: false, fast: true });
    expect((await setting({ k: 'chat', v: true })).status).toBe(200);
  });

  it('главный выключатель останавливает всех и возвращает прежние подключения', async () => {
    const [a, s] = [await tokenOf(admin), await tokenOf(acc)];
    await setting({ k: 'enabled', v: false });
    for (const [token, name] of [
      [a, 'admin_leads'],
      [s, 'my_deadlines'],
    ] as const) {
      expect(await call(token, name)).toMatchObject({
        failed: true,
        text: 'Вход для ИИ выключен администратором платформы',
      });
    }
    const list = AiAdminConnectionList.parse(
      await (
        await apiRequest(f.app, 'GET', '/api/admin/ai/connections?sort=last.desc', admin)
      ).json(),
    );
    expect(list.items.map((x) => x.state)).toEqual(['stopped', 'stopped']);
    await setting({ k: 'enabled', v: true });
    expect((await call(s, 'my_deadlines')).failed).toBe(false);
  });

  it('«Подключения»: все организации, число обращений, отключение любого', async () => {
    const [, s] = [await tokenOf(admin), await tokenOf(acc)];
    await call(s, 'my_deadlines');
    const list = AiAdminConnectionList.parse(
      await (await apiRequest(f.app, 'GET', '/api/admin/ai/connections?sort=n.desc', admin)).json(),
    );
    expect(list.total).toBe(2);
    expect(list.items[0]).toMatchObject({ person: 'acc-a', name: 'Claude', calls: 1, state: 'on' });
    expect(list.items[1]).toMatchObject({
      orgName: 'Платформа',
      person: 'Администратор платформы, platform-admin',
    });
    expect(await summary()).toMatchObject({ live: 2, orgs: 1, url: MCP, mine: [{}] });

    const xlsx = await apiRequest(
      f.app,
      'GET',
      '/api/admin/ai/connections/export?cols=org,who,st&sort=last.desc',
      admin,
    );
    expect(Object.values(unzipTexts(new Uint8Array(await xlsx.arrayBuffer()))).join('')).toContain(
      'Подключён',
    );

    const id = list.items[0]!.id;
    const close = () => apiRequest(f.app, 'POST', `/api/admin/ai/connections/${id}/close`, admin);
    expect((await close()).status).toBe(204);
    expect((await close()).status).toBe(404);
    const off = await f.app.request('/api/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${s}` },
      body: '{}',
    });
    expect(off.status).toBe(401);
    const got = await apiRequest(f.app, 'GET', '/api/admin/ai/connections/values?col=st', admin);
    expect(got.status, await got.clone().text()).toBe(200);
    const values = (await (
      await apiRequest(f.app, 'GET', '/api/admin/ai/connections/values?col=st', admin)
    ).json()) as { items: { label: string }[] };
    expect(values.items.map((v) => v.label).sort()).toEqual(['Отключён', 'Подключён']);
  });

  it('методы модуля «ИИ» — только администратору платформы', async () => {
    const some = '00000000-0000-4000-8000-000000000000';
    for (const cookie of [owner, acc]) {
      for (const [method, path] of [
        ['GET', 'summary'],
        ['GET', 'connections'],
        ['GET', 'connections/values?col=st'],
        ['GET', 'connections/export?cols=org'],
        ['POST', `connections/${some}/close`],
      ] as const) {
        const res = await apiRequest(f.app, method, `/api/admin/ai/${path}`, cookie);
        expect(res.status, path).toBe(403);
      }
      expect((await setting({ k: 'enabled', v: false }, 1, cookie)).status).toBe(403);
    }
    expect((await f.app.request('/api/admin/ai/summary')).status).toBe(401);
  });

  /* Предложения: путь администратора. */

  const proposals = () =>
    f.t.admin.db.select().from(schema.aiProposals).where(isNull(schema.aiProposals.orgId));
  const window = async (id: string) =>
    AiProposal.parse(
      await (await apiRequest(f.app, 'GET', `/api/ai/proposals/${id}`, admin)).json(),
    );
  /** Предложить и открыть окно: в ответе — ссылка на него. */
  async function offer(token: string, name: string, args: object) {
    const r = await call(token, name, args);
    expect(r.failed, r.text).toBe(false);
    expect(r.text).not.toMatch(/\bai\.(prop|tool|args)\./);
    const id = /\?ai=([0-9a-f-]{36})/.exec(r.text)![1]!;
    return { text: r.text, id, p: await window(id) };
  }
  const accept = async (p: AiProposal, cookie = admin) =>
    apiRequest(f.app, 'POST', `/api/ai/proposals/${p.id}/accept`, cookie, {
      lines: p.lines.map((l) => l.id),
    });
  const lead = async () =>
    (
      await f.t.admin.db
        .select()
        .from(schema.platformLeads)
        .where(eq(schema.platformLeads.id, leadId))
    )[0]!;
  const request = async () =>
    (
      await f.t.admin.db
        .select()
        .from(schema.dictChangeRequests)
        .where(eq(schema.dictChangeRequests.id, requestId))
    )[0]!;
  const rate = async () =>
    (
      await f.t.admin.db
        .select()
        .from(schema.singleTaxRates)
        .where(eq(schema.singleTaxRates.code, 'ЕНС-01'))
    )[0]!;

  it('ответ на запрос: ждёт «Принять», пишется в ленту автора; второй раз — ничего', async () => {
    const token = await tokenOf(admin);
    const text = 'Кнопка — в карточке контрагента, вкладка «Страница».';
    const { p } = await offer(token, 'admin_propose_reply', { id: requestId, text });
    expect(p).toMatchObject({ kind: 'reply', state: 'wait', stop: null });
    expect(p.lines[0]!.cells[1]).toBe(text);
    // До «Принять» в запросе ничего не изменилось.
    expect((await request()).status).toBe('new');
    // Ждёт решения — видно во вкладке «Доступы».
    const waiting = async () =>
      (
        (await (
          await apiRequest(f.app, 'GET', '/api/admin/ai/summary', admin)
        ).json()) as AiAdminSummary
      ).waiting.filter((x) => x.id === p.id);
    expect(await waiting()).toMatchObject([{ kind: 'reply', title: p.title }]);
    // Чужое предложение не видит и не принимает никто другой.
    for (const cookie of [owner, acc]) expect((await accept(p, cookie)).status).toBe(404);

    expect(await (await accept(p)).json()).toMatchObject({ written: 1 });
    expect(await waiting()).toEqual([]);
    expect((await request()).status).toBe('in_work');
    const card = (await (
      await apiRequest(f.app, 'GET', `/api/requests/${requestId}`, acc)
    ).json()) as { feed: { text: string; byAdmin: boolean }[] };
    expect(card.feed.filter((m) => m.text === text)).toMatchObject([{ byAdmin: true }]);
    const bell = BellPage.parse(await (await apiRequest(f.app, 'GET', '/api/bell', acc)).json());
    expect(bell.items.filter((x) => x.event === 'req_ans')).toHaveLength(1);
    expect(await lastLog()).toMatchObject({ result: 'accepted', section: 'reqs', orgId: null });

    expect(await (await accept(p)).json()).toMatchObject({ written: 0 });
    expect((await window(p.id)).state).toBe('done');
  });

  it('ответ на запрос ждёт «Принять» и в режиме «Делать сразу»: он уходит в чужую организацию', async () => {
    expect((await setting({ k: 'fast', v: true })).status).toBe(200);
    const text = 'Ответ без нажатия';
    const { p } = await offer(await tokenOf(admin), 'admin_propose_reply', { id: requestId, text });
    expect(p).toMatchObject({ state: 'wait', direct: false });
    const card = (await (
      await apiRequest(f.app, 'GET', `/api/requests/${requestId}`, acc)
    ).json()) as { feed: { text: string }[] };
    expect(card.feed.map((m) => m.text)).not.toContain(text);
  });

  it('ответ на запрос: автор успел написать — «изменилось», ничего не отправлено', async () => {
    const token = await tokenOf(admin);
    const { p } = await offer(token, 'admin_propose_reply', {
      id: requestId,
      text: 'Старый ответ',
    });
    const said = await apiRequest(f.app, 'POST', `/api/requests/${requestId}/messages`, acc, {
      text: 'Уже нашёл, спасибо',
    });
    expect(said.status, await said.clone().text()).toBeLessThan(300);
    expect((await window(p.id)).lines[0]!.why).toContain('новые сообщения');
    expect(await (await accept(p)).json()).toMatchObject({ written: 0 });
    const note = await offer(token, 'admin_propose_request_note', {
      id: requestId,
      text: 'Решено',
    });
    expect(await (await accept(note.p)).json()).toMatchObject({ written: 1 });
    const notes = await f.t.admin.db.select().from(schema.requestNotes);
    expect(notes.map((n) => n.text)).toEqual(['Решено']);
  });

  it('заявка: заметка и статус; заметку успели поправить — «изменилось»; «Отклонить» не пишет', async () => {
    const token = await tokenOf(admin);
    const first = await offer(token, 'admin_propose_lead_note', {
      id: leadId,
      note: 'Перезвонить',
    });
    const late = await offer(token, 'admin_propose_lead_note', { id: leadId, note: 'Опоздала' });
    expect(await (await accept(first.p)).json()).toMatchObject({ written: 1 });
    expect((await lead()).adminNote).toBe('Перезвонить');
    expect(await (await accept(late.p)).json()).toMatchObject({ written: 0 });
    expect((await window(late.id)).lines[0]!.why).toContain('заметку уже поправили');

    const no = await offer(token, 'admin_propose_lead_status', {
      id: leadId,
      status: 'in_progress',
    });
    expect(no.p.lines[0]!.cells.slice(2)).toEqual(['Новая', 'В работе']);
    await apiRequest(f.app, 'POST', `/api/ai/proposals/${no.id}/reject`, admin);
    expect((await lead()).status).toBe('new');
    // Через шаг статус не ставится.
    expect(
      await call(token, 'admin_propose_lead_status', { id: leadId, status: 'connected' }),
    ).toMatchObject({ failed: true });
    const yes = await offer(token, 'admin_propose_lead_status', {
      id: leadId,
      status: 'in_progress',
    });
    expect(await (await accept(yes.p)).json()).toMatchObject({ written: 1 });
    expect((await lead()).status).toBe('in_progress');
    const [event] = await f.t.admin.db
      .select()
      .from(schema.platformLeadEvents)
      .orderBy(desc(schema.platformLeadEvents.id))
      .limit(1);
    expect(event!.via).toBe('ai');
  });

  it('заявка с сайта и при «Делать сразу» ждёт «Принять»: её текст пишет посторонний', async () => {
    await setting({ k: 'fast', v: true });
    const token = await tokenOf(admin);
    await f.t.admin.db
      .update(schema.platformLeads)
      .set({ status: 'new' })
      .where(eq(schema.platformLeads.id, leadId));
    const was = await lead();
    for (const [tool, args] of [
      ['admin_propose_lead_note', { id: leadId, note: 'Сразу' }],
      ['admin_propose_lead_status', { id: leadId, status: 'in_progress' }],
    ] as const) {
      expect((await offer(token, tool, args)).p).toMatchObject({ state: 'wait', direct: false });
    }
    expect(await lead()).toMatchObject({ adminNote: was.adminNote, status: was.status });
  });

  it('новость и статья — только черновиком, и в режиме «Делать сразу» тоже', async () => {
    await setting({ k: 'fast', v: true });
    const token = await tokenOf(admin);
    const news = await call(token, 'admin_propose_news', {
      title: 'Сроки в праздники',
      short: 'Срок переносится на рабочий день',
      text: '## Что нового\n- Новые даты уже стоят',
    });
    expect(news.text).toContain('записано строк: 1');
    const [n] = await f.t.admin.db
      .select()
      .from(schema.news)
      .where(eq(schema.news.title, 'Сроки в праздники'));
    expect(n!.status).toBe('draft');
    await call(token, 'admin_propose_article', {
      title: 'Проверочная статья',
      section: 'Отчёты',
      html: '<h4>Раздел</h4><p>Текст</p>',
    });
    const arts = (await (
      await apiRequest(f.app, 'GET', '/api/admin/kb/list/arts?q=Проверочная', admin)
    ).json()) as { items: { active: boolean }[] };
    expect(arts.items).toMatchObject([{ active: false }]);
  });

  it('справочник: и в режиме «Делать сразу» ждёт «Принять», в истории — «через ИИ»', async () => {
    await setting({ k: 'fast', v: true });
    const token = await tokenOf(admin);
    const before = await rate();
    const text = await f.t.admin.db
      .select()
      .from(schema.uiTexts)
      .where(eq(schema.uiTexts.key, 'nav.ai'));
    const { p, text: answer } = await offer(token, 'admin_propose_dictionary', {
      rows: [
        { dict: 'en_rates', code: 'ЕНС-01', field: 'explanation', value: 'Новое пояснение' },
        { dict: 'texts', code: 'nav.ai', value: 'ИИ платформы' },
        { dict: 'en_rates', code: 'НЕТ-99', field: 'rate', value: '1 %' },
        { dict: 'types', code: 'НЕТ', field: 'active', value: 'Нет' },
      ],
    });
    expect(answer).toContain('НЕТ-99: такой записи');
    expect(answer).toContain('поля «active» нет');
    expect(answer).toContain('Сверьте её с законом');
    expect(p.lines.map((l) => l.cells.slice(2))).toEqual([
      [before.explanation || '—', 'Новое пояснение'],
      [text[0]!.text, 'ИИ платформы'],
    ]);
    // Ни проба, ни режим «Делать сразу» справочник не изменили.
    expect(await rate()).toEqual(before);

    expect(await (await accept(p)).json()).toMatchObject({ written: 2 });
    expect((await rate()).explanation).toBe('Новое пояснение');
    const history = await apiRequest(f.app, 'GET', '/api/admin/tax-ref/history', admin);
    expect(history.status).toBe(200);
    const taxes = await history.text();
    expect(taxes).toContain('через ИИ');
  });

  it('справочник: запись изменили после предложения — «изменилось: сейчас …»', async () => {
    const token = await tokenOf(admin);
    const { p } = await offer(token, 'admin_propose_dictionary', {
      rows: [{ dict: 'cats', code: 'КАТ-001', field: 'name', value: 'От ИИ' }],
    });
    await f.t.admin.db
      .update(schema.taskCategories)
      .set({ name: 'Поправил человек' })
      .where(eq(schema.taskCategories.code, 'КАТ-001'));
    expect((await window(p.id)).lines[0]!.why).toContain('Поправил человек');
    expect(await (await accept(p)).json()).toMatchObject({ written: 0 });
    const [cat] = await f.t.admin.db
      .select()
      .from(schema.taskCategories)
      .where(eq(schema.taskCategories.code, 'КАТ-001'));
    expect(cat!.name).toBe('Поправил человек');
  });

  it('«Предлагать изменения» закрыто: ни нового предложения, ни «Принять» по старому', async () => {
    const token = await tokenOf(admin);
    const { p } = await offer(token, 'admin_propose_request_note', {
      id: requestId,
      text: 'Поздно',
    });
    const had = (await proposals()).length;
    await setting({ k: 'access', section: 'reqs', what: 'w', v: false });
    expect(
      await call(token, 'admin_propose_request_note', { id: requestId, text: 'Ещё' }),
    ).toMatchObject({ failed: true });
    expect((await accept(p)).status).toBe(403);
    expect((await window(p.id)).stop).toContain('Запросы пользователей');
    // Отказ нового предложения не оставил.
    expect(await proposals()).toHaveLength(had);
  });

  it('помощь: путь, ссылка, статья; закрытый экран — какого права нет', async () => {
    const token = await tokenOf(acc);
    const page = await call(token, 'platform_help', { question: 'где поменять пароль' });
    expect(page.text).toContain('Мой профиль');
    expect(page.text).toContain(`${SITE}/app/home/today?profile=1`);
    const roles = await call(token, 'platform_help', { question: 'где роли и права сотрудников' });
    expect(roles.text).toContain('не хватает права');
    expect(roles.failed).toBe(false);
    // Вопрос приёмки ТЗ: с правом — ссылка на «Должников», без права — чего не хватает.
    const debt = { question: 'Кто мне должен за обслуживание?' };
    const [org] = await f.t.admin.db
      .select()
      .from(schema.orgSettings)
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    const features = (set: Record<string, boolean>) =>
      f.t.admin.db
        .update(schema.orgSettings)
        .set({ features: set })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
    await features({ ...org!.features, fee: true });
    const byOwner = await call(await tokenOf(owner), 'platform_help', debt);
    const byStaff = await call(token, 'platform_help', debt);
    await features(org!.features);
    expect(byOwner.text).toContain(`${SITE}/app/cps/debtors`);
    expect(byStaff.text).toMatch(/Должники\. Экран закрыт: не хватает права «[^»]+»/);
    expect(byStaff.text).not.toContain('/app/cps/debtors');
    const article = /\| (a[\w]+) \|/.exec(
      (await call(token, 'platform_help', { question: 'как отметить отчёт сданным' })).text,
    )?.[1];
    expect(article).toBeDefined();
    expect((await call(token, 'platform_article', { code: article })).text.length).toBeGreaterThan(
      200,
    );
    expect(await call(token, 'platform_article', { code: 'нет-такой' })).toMatchObject({
      failed: true,
    });
  });

  it('помощь: ответа нет — ссылка на форму с тем же вопросом', async () => {
    const token = await tokenOf(acc);
    const question = 'квантовый телепортатор & ко?';
    const r = await call(token, 'platform_help', { question });
    expect(r.text).toContain('ответа на этот вопрос нет');
    const url = new URL(/(http\S+ask=\S+)/.exec(r.text)![1]!);
    expect(url.searchParams.get('ask')).toBe(question);
    expect(await lastLog()).toMatchObject({ section: 'help', args: question, result: 'answer' });
  });
});
