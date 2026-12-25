import { createHash, randomBytes } from 'node:crypto';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  AiAdminConnectionList,
  AiAdminSummary,
  AiConsent,
  AiConsentAnswer,
  BellPage,
} from '@buhuchet/shared';
import { desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD, unzipTexts } from '../../testing';
import { AI_TOOLS } from './tools';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const SITE = 'http://localhost:3000';
const MCP = `${SITE}/api/mcp`;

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
    await seedAllPlatformDictionaries(f.t.admin.db);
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
        consentAt: new Date(),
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

  it('у администратора и сотрудника — разные функции и готовые просьбы', async () => {
    const [a, s] = [await tokenOf(admin), await tokenOf(acc)];
    const names = async (token: string) =>
      (await rpc<{ tools: { name: string }[] }>(token, 'tools/list')).tools.map((x) => x.name);
    const [adm, staff] = [await names(a), await names(s)];
    expect(adm).toEqual(AI_TOOLS.filter((x) => x.who === 'admin').map((x) => x.name));
    expect(staff).toContain('platform_help');
    expect(staff.filter((n) => n.startsWith('admin_'))).toEqual([]);
    // Чужая функция сотруднику не выполняется, даже если назвать её самому.
    const foreign = await rpc<{ isError?: boolean } | undefined>(s, 'tools/call', {
      name: 'admin_organizations',
      arguments: {},
    }).catch(() => undefined);
    expect(foreign?.isError ?? true).toBe(true);
    const prompts = async (token: string) =>
      (await rpc<{ prompts: { name: string }[] }>(token, 'prompts/list')).prompts.map(
        (x) => x.name,
      );
    expect(await prompts(a)).toEqual(['fail', 'reqs', 'reply', 'leads']);
    expect(await prompts(s)).toEqual(['due', 'nosum', 'msg', 'sum']);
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
      ['admin_dictionary', { dict: 'texts', q: 'ai.adm.gate_on' }, 'Платформа отвечает ИИ'],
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
      (l: string[]) => l.every((s) => ['leads', 'reqs', 'dicts', 'kb'].includes(s)),
    );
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
    const [row] = await f.t.admin.db
      .select()
      .from(schema.platformAuditLog)
      .where(eq(schema.platformAuditLog.entity, 'ai_platform'))
      .orderBy(desc(schema.platformAuditLog.id))
      .limit(1);
    expect(row!.changes).toEqual([{ field: 'fast', from: false, to: true }]);
    expect((await summary()).fast).toBe(true);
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
      await (await apiRequest(f.app, 'GET', '/api/admin/ai/connections', admin)).json(),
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
      '/api/admin/ai/connections/export?cols=org,who,st',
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

  it('помощь: путь, ссылка, статья; закрытый экран — какого права нет', async () => {
    const token = await tokenOf(acc);
    const page = await call(token, 'platform_help', { question: 'где поменять пароль' });
    expect(page.text).toContain('Мой профиль');
    expect(page.text).toContain(`${SITE}/app/home/today?profile=1`);
    const roles = await call(token, 'platform_help', { question: 'где роли и права сотрудников' });
    expect(roles.text).toContain('не хватает права');
    expect(roles.failed).toBe(false);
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
