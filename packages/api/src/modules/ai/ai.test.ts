import { createHash, randomBytes } from 'node:crypto';
import { cleanupAi, schema, withOrgContext, type Tx } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { AI_ACTIONS, AI_SECTIONS, type HistoryChange } from '@buhuchet/domain';
import {
  AiConnections,
  AiConsent,
  AiConsentAnswer,
  AiMine,
  KbState,
  OrgPolicy,
} from '@buhuchet/shared';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const SITE = 'http://localhost:3000';
const MCP = `${SITE}/api/mcp`;

// Сегодня — воскресенье 18.10.2026 (`createTestDeps`): неделя «Моих сроков» — по 25.10.
describe.skipIf(!databaseAvailable())('Подключение ИИ: вход, запросы и журнал', () => {
  let f: Fixture;
  let owner: string;
  let acc: string;
  let clientId: string;
  let cpA: string;
  let reportId: string;

  const lastLog = async (login = 'acc-a') =>
    (
      await f.t.admin.db
        .select()
        .from(schema.aiLog)
        .where(eq(schema.aiLog.userId, f.people[login]!.userId))
        .orderBy(desc(schema.aiLog.id))
        .limit(1)
    )[0]!;

  const form = (path: string, body: Record<string, string>) =>
    f.app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body).toString(),
    });

  function pkce() {
    const verifier = randomBytes(32).toString('base64url');
    return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
  }

  const authorize = (q: Record<string, string>) =>
    f.app.request(
      `/api/oauth/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: CLAUDE,
        code_challenge_method: 'S256',
        state: 'st-1',
        resource: MCP,
        ...q,
      }).toString()}`,
    );

  async function requestParam(challenge: string, q: Record<string, string> = {}) {
    const res = await authorize({ code_challenge: challenge, ...q });
    expect(res.status).toBe(302);
    const to = new URL(res.headers.get('location')!);
    expect(to.origin + to.pathname).toBe(`${SITE}/ai-connect`);
    return to.searchParams.get('req')!;
  }

  /** Нажать «Разрешить» и получить код. */
  async function codeFor(cookie: string, challenge: string, q: Record<string, string> = {}) {
    const req = await requestParam(challenge, q);
    const res = await apiRequest(f.app, 'POST', '/api/ai/consent', cookie, { req, allow: true });
    expect(res.status, await res.clone().text()).toBe(200);
    const url = new URL(AiConsentAnswer.parse(await res.json()).redirect);
    expect(url.searchParams.get('state')).toBe('st-1');
    expect(url.searchParams.get('iss')).toBe(SITE);
    return url.searchParams.get('code')!;
  }

  const exchange = (code: string, verifier: string, more: Record<string, string> = {}) =>
    form('/api/oauth/token', {
      grant_type: 'authorization_code',
      client_id: clientId,
      redirect_uri: CLAUDE,
      resource: MCP,
      code,
      code_verifier: verifier,
      ...more,
    });

  async function connect(cookie: string) {
    const { verifier, challenge } = pkce();
    const res = await exchange(await codeFor(cookie, challenge), verifier);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    return (await res.json()) as { access_token: string; refresh_token: string };
  }

  const mcp = (token: string | null, method: string, params: object = {}, headers = {}) =>
    f.app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });

  /** Прежняя версия протокола отвечает потоком событий, новая — JSON: Claude принимает оба. */
  async function rpc(res: Response): Promise<unknown> {
    const text = await res.text();
    const data = /^data: (.+)$/m.exec(text)?.[1];
    return JSON.parse(data ?? text);
  }

  async function call(token: string, name = 'my_deadlines', args: object = {}) {
    const res = await mcp(token, 'tools/call', { name, arguments: args });
    expect(res.status, await res.clone().text()).toBe(200);
    const { result } = (await rpc(res)) as {
      result: { content: { text: string }[]; isError?: boolean };
    };
    return { text: result.content[0]!.text, failed: result.isError === true };
  }

  async function policy(patch: object, cookie = owner) {
    const now = OrgPolicy.parse(
      await (await apiRequest(f.app, 'GET', '/api/org/policy', cookie)).json(),
    );
    return apiRequest(f.app, 'PATCH', '/api/org/policy', cookie, {
      version: now.version,
      ...patch,
    });
  }

  const clearLimits = () => f.t.admin.db.delete(schema.rateLimits);

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    [owner, acc] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
    ]);
    await f.t.admin.db
      .insert(schema.rolePermissions)
      .values({ orgId: f.a.orgId, roleId: f.templateRole(f.a, 'acc'), permissionId: 'aiOwn' });
    const on = await apiRequest(f.app, 'POST', '/api/org-report-types/connect', owner, {
      connect: ['nds'],
      disconnect: [],
    });
    expect(on.status).toBe(200);
    const cp = async (orgId: string, name: string, inn: string, login: string) => {
      const [row] = await f.t.admin.db
        .insert(schema.contractors)
        .values({
          orgId,
          name,
          inn,
          phone: '+996505890076',
          formCode: 'ФС-01',
          regimeCode: 'РЕЖ-01',
          startDate: '2026-01-15',
          responsibleEmployeeId: f.people[login]!.employeeId,
        })
        .returning({ id: schema.contractors.id });
      return row!.id;
    };
    const report = async (
      orgId: string,
      contractorId: string,
      login: string,
      periodStart: string,
      due: string,
    ) => {
      const [row] = await f.t.admin.db
        .insert(schema.reports)
        .values({
          orgId,
          contractorId,
          responsibleEmployeeId: f.people[login]!.employeeId,
          reportTypeCode: 'nds',
          period: 'M',
          periodStart,
          act: 'both',
          dueBase: due,
          dueDate: due,
          payDue: due,
        })
        .returning({ id: schema.reports.id });
      return row!.id;
    };
    cpA = await cp(f.a.orgId, 'ОсОО «Ала-Тоо | Трейд»', '03744097401851', 'acc-a');
    const cpChief = await cp(f.a.orgId, 'ИП Садыков', '20101199000123', 'chief-a');
    const cpB = await cp(f.b.orgId, 'ОсОО «Бишкек»', '03744097401852', 'acc-b');
    reportId = await report(f.a.orgId, cpA, 'acc-a', '2026-09-01', '2026-10-20');
    await report(f.a.orgId, cpA, 'acc-a', '2026-08-01', '2026-09-25');
    await report(f.a.orgId, cpA, 'acc-a', '2026-10-01', '2026-11-25');
    await report(f.a.orgId, cpChief, 'chief-a', '2026-09-01', '2026-10-20');
    await report(f.b.orgId, cpB, 'acc-b', '2026-09-01', '2026-10-20');
    const reg = await f.app.request('/api/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [CLAUDE], client_name: 'Claude\n<b>' }),
    });
    expect(reg.status).toBe(201);
    const client = (await reg.json()) as { client_id: string; client_name: string };
    expect(client.client_name).toBe('Claude <b>');
    clientId = client.client_id;
  }, 120_000);

  beforeEach(async () => {
    await clearLimits();
    await f.t.admin.db.update(schema.aiPlatform).set({ enabled: true });
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ aiEnabled: true, aiAccess: {}, aiFast: false })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    await f.t.admin.db.delete(schema.aiConnections);
  });

  afterAll(() => f?.t.drop());

  it('описание входа: адрес и сервер — свои, как у сайта', async () => {
    const res = await f.app.request('/api/oauth/resource');
    expect(await res.json()).toMatchObject({ resource: MCP, authorization_servers: [SITE] });
    // Хранит только сеть доставки: описание отвечает сразу и после простоя; остальной вход не хранится.
    expect(res.headers.get('cdn-cache-control')).toMatch(/^max-age=\d+, stale-while-revalidate=/);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('set-cookie')).toBeNull();
    const server = await f.app.request('/api/oauth/server');
    expect(server.headers.get('cdn-cache-control')).toBe(res.headers.get('cdn-cache-control'));
    const token = await f.app.request('/api/oauth/token', { method: 'POST' });
    expect(token.headers.get('cdn-cache-control')).toBeNull();
    expect(await server.json()).toMatchObject({
      issuer: SITE,
      token_endpoint: `${SITE}/api/oauth/token`,
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      scopes_supported: ['offline_access'],
    });
  });

  it('без токена — 401 с адресом описания; чужой Origin — 403', async () => {
    const res = await mcp(null, 'tools/list');
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${SITE}/.well-known/oauth-protected-resource/api/mcp"`,
    );
    const bad = await mcp('A'.repeat(43), 'tools/list');
    expect(bad.status).toBe(401);
    expect(bad.headers.get('www-authenticate')).toContain('invalid_token');
    const { access_token } = await connect(acc);
    expect((await mcp(access_token, 'tools/list', {}, { origin: 'https://evil.kg' })).status).toBe(
      403,
    );
    expect(
      (await mcp(access_token, 'tools/list', {}, { origin: 'https://claude.ai' })).status,
    ).toBe(200);
    // Cookie сайта на этом адресе ничего не открывает, как и токен ИИ — на методах экрана.
    expect((await mcp(null, 'tools/list', {}, { cookie: acc })).status).toBe(401);
    const api = await f.app.request('/api/reports', {
      headers: { authorization: `Bearer ${access_token}` },
    });
    expect(api.status).toBe(401);
  });

  it('тестовый стенд назван в описании входа, в самой программе и на экранах; рабочий сайт — нет', async () => {
    const config = f.deps.config as { APP_ENV: string };
    const env = config.APP_ENV;
    const seen = async () => {
      // Имя cookie сеанса зависит от среды: вход — в своей.
      const cookie = await signIn(f.app, 'acc-a', TEST_PASSWORD);
      const { access_token } = await connect(cookie);
      const hello = (await rpc(
        await mcp(access_token, 'initialize', {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'Claude', version: '1' },
        }),
      )) as { result: { serverInfo: { title: string }; instructions: string } };
      const get = async (path: string) => (await apiRequest(f.app, 'GET', path, cookie)).json();
      const req = await requestParam(pkce().challenge);
      return {
        names: [
          ((await (await f.app.request('/api/oauth/resource')).json()) as { resource_name: string })
            .resource_name,
          hello.result.serverInfo.title,
        ],
        tests: [
          AiConsent.parse(await get(`/api/ai/consent?req=${req}`)).test,
          AiMine.parse(await get('/api/ai/mine')).test,
          AiConnections.parse(await get('/api/ai/connections')).test,
        ],
        about: hello.result.instructions,
      };
    };
    try {
      config.APP_ENV = 'staging';
      const stand = await seen();
      expect(stand.names).toEqual(['Buhuchet.kg ТЕСТ', 'Buhuchet.kg ТЕСТ']);
      expect(stand.tests).toEqual([true, true, true]);
      expect(stand.about).toMatch(/^[^.]*тестовый стенд/i);
      config.APP_ENV = env;
      const site = await seen();
      expect(site.names).toEqual(['Buhuchet.kg', 'Buhuchet.kg']);
      expect(site.tests).toEqual([false, false, false]);
      expect(site.about).not.toMatch(/тестовый/i);
    } finally {
      config.APP_ENV = env;
    }
  });

  it('потока ожидания нет: подписку на изменения не обещаем и сразу отклоняем', async () => {
    const { access_token } = await connect(acc);
    const hello = (await rpc(
      await mcp(access_token, 'initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'Claude', version: '1' },
      }),
    )) as { result: { capabilities: object } };
    expect(hello.result.capabilities).toMatchObject({
      tools: { listChanged: false },
      prompts: { listChanged: false },
    });
    // Прежний вид запроса и новый (2026-07-28): на новый библиотека открывала поток без конца.
    const notifications = { toolsListChanged: true };
    const modern = {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientInfo': { name: 'Claude', version: '1' },
      'io.modelcontextprotocol/clientCapabilities': {},
    };
    for (const listen of [
      await mcp(access_token, 'subscriptions/listen', { notifications }),
      await mcp(
        access_token,
        'subscriptions/listen',
        { notifications, _meta: modern },
        { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'subscriptions/listen' },
      ),
    ]) {
      expect(listen.headers.get('content-type')).toContain('application/json');
      expect(await listen.json()).toEqual({
        jsonrpc: '2.0',
        id: 1,
        error: { code: -32601, message: 'Method not found' },
      });
    }
    expect((await mcp(null, 'subscriptions/listen')).status).toBe(401);
  });

  it('чужое приложение и чужой адрес возврата доступа не просят', async () => {
    const { challenge } = pkce();
    const reg = await f.app.request('/api/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: ['https://evil.kg/cb'], client_name: 'Claude' }),
    });
    expect(reg.status).toBe(400);
    expect(await reg.json()).toMatchObject({ error: 'invalid_redirect_uri' });
    const foreign: Record<string, string>[] = [
      { redirect_uri: 'https://evil.kg/cb' },
      { redirect_uri: 'http://localhost:1/callback' },
      { client_id: 'неизвестное-приложение' },
      { client_id: 'https://evil.kg/client.json' },
    ];
    for (const q of foreign) {
      const res = await authorize({ code_challenge: challenge, ...q });
      expect(res.headers.get('location')).toBe(`${SITE}/ai-connect?error=client`);
    }
    const plain = await authorize({ code_challenge: challenge, code_challenge_method: 'plain' });
    const to = new URL(plain.headers.get('location')!);
    expect(to.origin).toBe('https://claude.ai');
    expect(to.searchParams.get('error')).toBe('invalid_request');
    expect(to.searchParams.get('iss')).toBe(SITE);
    const other = await authorize({
      code_challenge: challenge,
      resource: 'https://buhuchet.kg/api/mcp',
    });
    expect(new URL(other.headers.get('location')!).searchParams.get('error')).toBe(
      'invalid_target',
    );
    // Подделанная просьба, минуя `authorize`.
    const forged = Buffer.from(
      JSON.stringify({ c: clientId, r: 'https://evil.kg/cb', h: challenge }),
    ).toString('base64url');
    const res = await apiRequest(f.app, 'POST', '/api/ai/consent', acc, {
      req: forged,
      allow: true,
    });
    expect(res.status).toBe(400);
  });

  it('окно: кто, организация и куда вернётся; Claude по адресу описания и Claude Code', async () => {
    const { challenge } = pkce();
    const window = async (q: Record<string, string>) => {
      const req = await requestParam(challenge, q);
      const res = await apiRequest(f.app, 'GET', `/api/ai/consent?req=${req}`, acc);
      expect(res.status, await res.clone().text()).toBe(200);
      return AiConsent.parse(await res.json());
    };
    expect(await window({})).toEqual({
      person: 'Сотрудник acc-a',
      orgName: 'Организация А',
      vendor: 'Claude',
      host: 'claude.ai',
      local: false,
      stop: null,
      acts: [],
      test: false,
    });
    const code = await window({
      client_id: 'https://claude.ai/oauth/claude-code-client-metadata',
      redirect_uri: 'http://localhost:51234/callback',
    });
    expect(code).toMatchObject({ host: 'localhost:51234', local: true, stop: null });
    const req = await requestParam(challenge);
    expect((await f.app.request(`/api/ai/consent?req=${req}`)).status).toBe(401);
  });

  it('ChatGPT (П9): окно называет его, подключение рядом с Claude, имя — в журнале; вход и продление', async () => {
    const back = 'https://chatgpt.com/connector_platform_oauth_redirect';
    const own = 'https://chatgpt.com/connector/oauth/Conn_1';
    const reg = await f.app.request('/api/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // Назвалось чужим именем: чей ИИ, решает адрес возврата.
      body: JSON.stringify({ redirect_uris: [own], client_name: 'Claude' }),
    });
    expect(reg.status).toBe(201);
    const dcr = ((await reg.json()) as { client_id: string }).client_id;
    await connect(acc); // Claude остаётся: новое подключение прежнее не закрывает.
    const names: string[] = [];
    for (const app of [
      { client_id: 'https://chatgpt.com/oauth/client.json', redirect_uri: back },
      { client_id: dcr, redirect_uri: own },
    ]) {
      const { verifier, challenge } = pkce();
      const req = await requestParam(challenge, { ...app, scope: 'offline_access' });
      const seen = await apiRequest(f.app, 'GET', `/api/ai/consent?req=${req}`, acc);
      expect(AiConsent.parse(await seen.json())).toMatchObject({
        vendor: 'ChatGPT',
        host: 'chatgpt.com',
        local: false,
      });
      const res = await apiRequest(f.app, 'POST', '/api/ai/consent', acc, { req, allow: true });
      const to = new URL(AiConsentAnswer.parse(await res.json()).redirect);
      expect(to.origin + to.pathname).toBe(app.redirect_uri);
      expect(to.searchParams.get('iss')).toBe(SITE);
      const given = await exchange(to.searchParams.get('code')!, verifier, app);
      expect(given.status, await given.clone().text()).toBe(200);
      const first = (await given.json()) as { access_token: string; refresh_token: string };
      const more = await form('/api/oauth/token', {
        grant_type: 'refresh_token',
        client_id: app.client_id,
        refresh_token: first.refresh_token,
      });
      expect(more.status).toBe(200);
      const { access_token } = (await more.json()) as { access_token: string };
      const answer = await mcp(
        access_token,
        'tools/call',
        { name: 'my_deadlines', arguments: {} },
        { origin: 'https://chatgpt.com' },
      );
      expect(answer.status).toBe(200);
      // Ответ идёт потоком: строка журнала есть только к его концу.
      await rpc(answer);
      names.push((await lastLog())!.aiName);
    }
    expect(names).toEqual(['ChatGPT', 'ChatGPT, второй']);
    const live = await f.t.admin.db
      .select({ name: schema.aiConnections.name })
      .from(schema.aiConnections)
      .where(isNull(schema.aiConnections.closedAt));
    expect(live.map((x) => x.name).sort()).toEqual(['ChatGPT', 'ChatGPT, второй', 'Claude']);
  });

  it('ChatGPT: чужая страница chatgpt.com и чужой номер подключения — отказ без возврата', async () => {
    const { challenge } = pkce();
    for (const q of [
      {
        client_id: 'https://chatgpt.com/oauth/client.json',
        redirect_uri: 'https://chatgpt.com/share/1',
      },
      {
        client_id: 'https://chatgpt.com/oauth/one/client.json',
        redirect_uri: 'https://chatgpt.com/connector/oauth/two',
      },
      { client_id: 'https://chatgpt.com/oauth/client.json', redirect_uri: CLAUDE },
    ]) {
      const res = await authorize({ code_challenge: challenge, ...q });
      expect(res.headers.get('location')).toBe(`${SITE}/ai-connect?error=client`);
    }
  });

  it('«Отказать»: доступа нет, строка в журнале', async () => {
    const req = await requestParam(pkce().challenge);
    const res = await apiRequest(f.app, 'POST', '/api/ai/consent', acc, { req, allow: false });
    const url = new URL(AiConsentAnswer.parse(await res.json()).redirect);
    expect(url.searchParams.get('error')).toBe('access_denied');
    expect(url.searchParams.get('code')).toBeNull();
    expect(await lastLog()).toMatchObject({ result: 'refused', args: 'Нажато «Отказать»' });
  });

  it('код — один раз, со своим PKCE; повтор закрывает подключение', async () => {
    const a = pkce();
    const wrong = await exchange(await codeFor(acc, a.challenge), pkce().verifier);
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toMatchObject({ error: 'invalid_grant' });
    const code = await codeFor(acc, a.challenge);
    const res = await exchange(code, a.verifier);
    expect(res.status).toBe(200);
    const { access_token } = (await res.json()) as { access_token: string };
    expect((await call(access_token)).failed).toBe(false);
    expect((await exchange(code, a.verifier)).status).toBe(400);
    expect((await mcp(access_token, 'tools/list')).status).toBe(401);
    expect(await lastLog()).toMatchObject({ result: 'disconnected' });
  });

  it('продление: новая пара, чужой ключ — отказ', async () => {
    const first = await connect(acc);
    const refresh = (refresh_token: string) =>
      form('/api/oauth/token', {
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token,
      });
    const res = await refresh(first.refresh_token);
    expect(res.status).toBe(200);
    const next = (await res.json()) as typeof first;
    expect(next.refresh_token).not.toBe(first.refresh_token);
    expect((await call(next.access_token)).failed).toBe(false);
    // Прежний ключ предъявлен позже минуты — это уже не потерянный ответ.
    await f.t.admin.db
      .update(schema.aiTokens)
      .set({ usedAt: new Date(Date.now() - 120_000) })
      .where(eq(schema.aiTokens.kind, 'refresh'));
    expect(await (await refresh(first.refresh_token)).json()).toMatchObject({
      error: 'invalid_grant',
    });
    expect((await mcp(next.access_token, 'tools/list')).status).toBe(401);
    // Токен доступа ключом продления не бывает.
    const again = await connect(acc);
    expect((await refresh(again.access_token)).status).toBe(400);
    expect((await mcp(again.refresh_token, 'tools/list')).status).toBe(401);
  });

  it('«Мои сроки»: свои отчёты по конец недели, просроченный помечен, чужих нет; ответ — в журнале', async () => {
    const { access_token } = await connect(acc);
    const list = (await rpc(await mcp(access_token, 'tools/list'))) as {
      result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] };
    };
    expect(list.result.tools.map((x) => x.name)).toContain('my_deadlines');
    const { text } = await call(access_token);
    expect(text).toContain('До 25.10.2026 нужно сдать ваших отчётов: 2. Из них просрочено: 1.');
    expect(text).toContain('25.09.2026 (просрочен)');
    expect(text).toContain('Ала-Тоо \\| Трейд');
    expect(text).toContain(`${SITE}/app/reports/all?report=${reportId}`);
    expect(text).not.toContain('Садыков');
    expect(text).not.toContain('Бишкек');
    const row = await lastLog();
    expect(row).toMatchObject({
      orgId: f.a.orgId,
      userName: 'acc-a',
      aiName: 'Claude',
      section: 'rep',
      tool: 'my_deadlines',
      title: 'Мои сроки на неделю',
      result: 'answer',
      rows: 2,
    });
    expect(row.answer?.rows).toHaveLength(2);
    expect((await call(access_token, 'my_deadlines', { until: '2026-09-01' })).text).toContain(
      'До 01.09.2026 сдавать нечего',
    );
  });

  it('у кого своих нет — все доступные; область прав та же, что на экране', async () => {
    const { access_token } = await connect(owner);
    const { text } = await call(access_token);
    expect(text).toContain('Своих отчётов до 25.10.2026 у вас нет');
    expect(text).toContain('Садыков');
    expect(text).not.toContain('Бишкек');
  });

  it('выключатели, право и раздел действуют на следующий же запрос', async () => {
    const { access_token } = await connect(acc);
    const refused = async (part: string) => {
      const { text, failed } = await call(access_token);
      expect(failed).toBe(true);
      expect(text).toContain(part);
      expect(await lastLog()).toMatchObject({ result: 'refused', tool: 'my_deadlines' });
    };
    expect((await policy({ aiAccess: { all: { rep: { r: false } } } })).status).toBe(200);
    await refused('Раздел закрыт владельцем организации: «Отчёты»');
    const role = f.templateRole(f.a, 'acc');
    expect((await policy({ aiAccess: { all: { rep: { r: false } }, [role]: {} } })).status).toBe(
      200,
    );
    expect((await call(access_token)).failed).toBe(false);
    expect((await policy({ aiEnabled: false })).status).toBe(200);
    await refused('Подключение ИИ выключено владельцем организации');
    expect((await policy({ aiEnabled: true })).status).toBe(200);
    await f.t.admin.db.update(schema.aiPlatform).set({ enabled: false });
    await refused('Вход для ИИ выключен администратором платформы');
    await f.t.admin.db.update(schema.aiPlatform).set({ enabled: true });
    const right = and(
      eq(schema.rolePermissions.roleId, role),
      eq(schema.rolePermissions.permissionId, 'aiOwn'),
    );
    await f.t.admin.db.delete(schema.rolePermissions).where(right);
    await refused('Нет права «Подключать свой ИИ»');
    await f.t.admin.db
      .insert(schema.rolePermissions)
      .values({ orgId: f.a.orgId, roleId: role, permissionId: 'aiOwn' });
    expect((await call(access_token)).failed).toBe(false);
  });

  it('«Мой ИИ»: что доступно и почему нет, мои подключения вместе с закрытыми', async () => {
    const mine = async (cookie = acc) => {
      const res = await apiRequest(f.app, 'GET', '/api/ai/mine', cookie);
      expect(res.status, await res.clone().text()).toBe(200);
      return AiMine.parse(await res.json());
    };
    await connect(acc);
    const role = f.templateRole(f.a, 'acc');
    await policy({
      aiAccess: { [role]: { cps: { r: false } } },
      aiActs: { rep_sum: [role], cp_new: [role], rep_due: [role] },
    });
    const seen = await mine();
    expect(seen).toMatchObject({ url: MCP, stop: null, fast: false, fastAllowed: false });
    const section = (id: string) => seen.sections.find((s) => s.id === id)!;
    expect(seen.sections.map((s) => s.id)).toEqual([...AI_SECTIONS]);
    expect(section('cps').read).toBe('Раздел закрыт владельцем организации: «Контрагенты»');
    expect(section('rep').read).toBeNull();
    // «Что может менять»: открыто роли и есть право; закрытый раздел закрывает и свои действия (П13).
    const act = (id: string) => seen.acts.find((a) => a.id === id)!.why;
    expect(seen.acts.map((a) => a.id)).toEqual([...AI_ACTIONS]);
    expect(act('rep_sum')).toBeNull();
    expect(act('cp_new')).toBe('Раздел закрыт владельцем организации: «Контрагенты»');
    expect(act('rep_due')).toContain('Нет права');
    expect(act('rep_done')).toBe(
      'Действие не включено: «Отметить «Сдан»». Его включает владелец организации',
    );
    expect(seen.acts.find((a) => a.id === 'rep_done')).toMatchObject({ closed: true });
    expect(seen.today).toEqual({ written: 0, max: 200 });
    expect(seen.connections).toHaveLength(1);
    // Чужих подключений нет даже у владельца: это его собственное окно.
    const owner = await mine(await signIn(f.app, 'owner-a', TEST_PASSWORD));
    expect(owner.connections).toEqual([]);
    // Своя настройка роли владельцу не мешает.
    expect(owner.sections.find((s) => s.id === 'cps')!.read).toBeNull();
    // А действия закрыты и владельцу, пока он не открыл их своей роли.
    // Плата за обслуживание, «Показатели» и «Сообщения» у этой организации выключены в учётной политике целиком.
    expect(owner.acts.filter((a) => !a.closed).map((a) => a.id)).toEqual([
      'cp_fee',
      'kpi',
      'message',
      // «Управленческий учёт» организация ещё не включила.
      'ma_exp',
      'ma_pay',
      'ma_move',
      'ma_calc',
      'ma_prem',
      'ma_ok',
      'ma_out',
    ]);
    const id = seen.connections[0]!.id;
    await apiRequest(f.app, 'POST', `/api/ai/connections/${id}/close`, acc);
    expect((await mine()).connections).toMatchObject([{ id, closedReason: 'self' }]);
    await policy({ aiEnabled: false });
    expect((await mine()).stop).toBe('Подключение ИИ выключено владельцем организации');
  });

  it('«Что ИИ может менять»: меняет только владелец; история именами ролей; колокольчик — у кого подключён ИИ', async () => {
    const role = f.templateRole(f.a, 'acc');
    const gone = '00000000-0000-4000-8000-000000000001';
    const senior = await signIn(f.app, 'senior-a', TEST_PASSWORD);
    const version = async (cookie: string) =>
      OrgPolicy.parse(await (await apiRequest(f.app, 'GET', '/api/org/policy', cookie)).json())
        .version;
    for (const cookie of [acc, senior]) {
      const res = await apiRequest(f.app, 'PATCH', '/api/org/policy', cookie, {
        version: await version(cookie),
        aiActs: { rep_sum: [role] },
      });
      expect(res.status).toBe(403);
    }
    await connect(acc);
    await policy({ aiActs: {} });
    await f.t.admin.db.delete(schema.bellNotifications);
    // Роль, которой нет, не хранится; неизвестного действия и нулевого предела не бывает.
    const saved = await policy({ aiActs: { rep_sum: [role, gone], kpi: [gone] }, aiDayLimit: 50 });
    expect(OrgPolicy.parse(await saved.json())).toMatchObject({
      aiActs: { rep_sum: [role] },
      aiDayLimit: 50,
    });
    expect((await policy({ aiActs: { cp_delete: [role] } })).status).toBe(400);
    expect((await policy({ aiDayLimit: 0 })).status).toBe(400);
    const [hist] = await f.t.admin.db
      .select({ changes: schema.auditLog.changes })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entity, 'org_settings'))
      .orderBy(desc(schema.auditLog.at))
      .limit(1);
    const [{ name }] = (await f.t.admin.db
      .select({ name: schema.roles.name })
      .from(schema.roles)
      .where(eq(schema.roles.id, role))) as [{ name: string }];
    expect(hist!.changes).toEqual(
      expect.arrayContaining([
        { field: 'aiActLines', to: [{ act: 'rep_sum', from: [], to: [name] }] },
        { field: 'aiDayLimit', from: 200, to: 50 },
      ]),
    );
    const bells = await f.t.admin.db.select().from(schema.bellNotifications);
    expect(bells).toMatchObject([
      {
        userId: f.people['acc-a']!.userId,
        event: 'ai_act',
        text: 'Ваш ИИ теперь может: изменить сумму к уплате',
      },
    ]);
    // Закрыли — сообщения нет.
    await policy({ aiActs: {}, aiDayLimit: 200 });
    expect(await f.t.admin.db.select().from(schema.bellNotifications)).toHaveLength(1);
  });

  it('«Делать сразу» сотрудник включает себе только с разрешения владельца; запрет снимает режим у всех', async () => {
    const mode = (fast: boolean, cookie = acc) =>
      apiRequest(f.app, 'PUT', '/api/ai/mine/mode', cookie, { fast });
    const fastNow = async () =>
      AiMine.parse(await (await apiRequest(f.app, 'GET', '/api/ai/mine', acc)).json()).fast;
    expect((await mode(true)).status).toBe(403);
    expect((await policy({ aiFast: true })).status).toBe(200);
    expect((await mode(true)).status).toBe(200);
    expect(await fastNow()).toBe(true);
    const written = await f.t.admin.db
      .select({ changes: schema.auditLog.changes })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, f.people['acc-a']!.employeeId))
      .orderBy(desc(schema.auditLog.at))
      .limit(1);
    expect(written[0]!.changes).toEqual([{ field: 'aiFast', from: false, to: true }]);
    // Без права режим не включить.
    const senior = await signIn(f.app, 'senior-a', TEST_PASSWORD);
    expect((await mode(true, senior)).status).toBe(403);
    // Запретили и разрешили снова — каждый включает сам.
    await policy({ aiFast: false });
    expect(await fastNow()).toBe(false);
    await policy({ aiFast: true });
    expect(await fastNow()).toBe(false);
    // Вернуть «Просить подтверждение» можно и при выключенном ИИ.
    expect((await mode(true)).status).toBe(200);
    await policy({ aiEnabled: false });
    expect((await mode(true)).status).toBe(403);
    expect((await mode(false)).status).toBe(200);
    expect(await fastNow()).toBe(false);
  });

  it('«Мой ИИ» — только сотруднику: без входа 401, администратору платформы 403, неверное тело 400', async () => {
    const admin = await signIn(f.app, 'platform-admin', TEST_PASSWORD);
    for (const [cookie, status] of [
      [undefined, 401],
      [admin, 403],
    ] as const) {
      expect((await apiRequest(f.app, 'GET', '/api/ai/mine', cookie)).status).toBe(status);
      const put = await apiRequest(f.app, 'PUT', '/api/ai/mine/mode', cookie, { fast: false });
      expect(put.status).toBe(status);
    }
    expect((await apiRequest(f.app, 'PUT', '/api/ai/mine/mode', acc, { fast: 'да' })).status).toBe(
      400,
    );
  });

  it('уроки: «Подключить свой Claude» — пока ИИ включён, засчитан после «Разрешить»; «Включить ИИ» — владельцу', async () => {
    const step = async (cookie: string, id: string) => {
      const res = await apiRequest(f.app, 'GET', '/api/kb/me', cookie);
      expect(res.status, await res.clone().text()).toBe(200);
      return KbState.parse(await res.json())
        .lessons.flatMap((l) => l.steps)
        .find((x) => x.id === id);
    };
    await policy({ aiEnabled: false });
    expect(await step(acc, 'ai')).toBeUndefined();
    await policy({ aiEnabled: true });
    expect(await step(acc, 'aion')).toBeUndefined();
    await connect(acc);
    for (const [cookie, id] of [
      [acc, 'ai'],
      [owner, 'aion'],
    ] as const) {
      const sync = await apiRequest(f.app, 'POST', '/api/kb/sync', cookie, { reason: 'saved' });
      expect(sync.status, await sync.clone().text()).toBe(200);
      expect((await step(cookie, id))?.done, id).toBeTruthy();
    }
    await f.t.admin.db.update(schema.aiPlatform).set({ enabled: false });
    expect(await step(acc, 'ai')).toBeUndefined();
  });

  it('история политики: какая роль, какой раздел и что с ним сделали', async () => {
    const role = f.templateRole(f.a, 'acc');
    await policy({ aiAccess: { all: { rep: { r: false } } } });
    await policy({ aiAccess: { all: { rep: { r: false } }, [role]: {} } });
    await policy({ aiAccess: { all: { rep: { r: false } } } });
    const written = await f.t.admin.db
      .select({ changes: schema.auditLog.changes })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entity, 'org_settings'))
      .orderBy(desc(schema.auditLog.at))
      .limit(3);
    const lines = written.map(
      (i) => (i.changes as HistoryChange[]).find((c) => c.field === 'aiAccessLines')?.to,
    );
    expect(lines).toEqual([
      [{ role: 'Бухгалтер', reset: true }],
      [{ role: 'Бухгалтер', section: 'rep', what: 'r', on: true }],
      [{ role: null, section: 'rep', what: 'r', on: false }],
    ]);
  });

  it('одобрение в чате включено сразу; владелец выключает его, это видно в истории', async () => {
    expect(OrgPolicy.parse(await (await policy({ aiFast: false })).json()).aiChat).toBe(true);
    const off = await policy({ aiChat: false });
    expect(OrgPolicy.parse(await off.json()).aiChat).toBe(false);
    const [written] = await f.t.admin.db
      .select({ changes: schema.auditLog.changes })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entity, 'org_settings'))
      .orderBy(desc(schema.auditLog.at))
      .limit(1);
    expect(written!.changes).toEqual([{ field: 'aiChat', from: true, to: false }]);
    expect((await policy({ aiChat: true })).status).toBe(200);
  });

  it('настройку меняет только владелец; роли чужой организации не хранятся', async () => {
    const chief = await signIn(f.app, 'chief-a', TEST_PASSWORD);
    expect((await policy({ aiEnabled: false }, chief)).status).toBe(403);
    expect((await policy({ aiChat: false }, chief)).status).toBe(403);
    const foreign = f.templateRole(f.b, 'acc');
    const res = await policy({ aiAccess: { [foreign]: {}, all: { fin: { r: false } } } });
    expect(OrgPolicy.parse(await res.json()).aiAccess).toEqual({
      all: { fin: { r: false } },
    });
  });

  it('без права и при выключенном подключении «Разрешить» не выдаёт доступ', async () => {
    const senior = await signIn(f.app, 'senior-a', TEST_PASSWORD);
    const admin = await signIn(f.app, 'platform-admin', TEST_PASSWORD);
    for (const [cookie, part, enabled] of [
      [senior, 'Подключать свой ИИ', true],
      [admin, 'выключен администратором платформы', false],
    ] as const) {
      await f.t.admin.db.update(schema.aiPlatform).set({ enabled });
      const req = await requestParam(pkce().challenge);
      const seen = await apiRequest(f.app, 'GET', `/api/ai/consent?req=${req}`, cookie);
      expect(AiConsent.parse(await seen.json()).stop).toContain(part);
      const res = await apiRequest(f.app, 'POST', '/api/ai/consent', cookie, { req, allow: true });
      expect(res.status).toBe(403);
    }
  });

  it('сменили пароль или заблокировали — подключение закрыто', async () => {
    const { access_token } = await connect(acc);
    const id = f.people['acc-a']!.userId;
    const [user] = await f.t.admin.db.select().from(schema.users).where(eq(schema.users.id, id));
    await f.t.admin.db
      .update(schema.users)
      .set({ passwordHash: `${user!.passwordHash} ` })
      .where(eq(schema.users.id, id));
    expect((await mcp(access_token, 'tools/list')).status).toBe(401);
    expect(await lastLog()).toMatchObject({ result: 'disconnected', args: 'Сменён пароль' });
    await f.t.admin.db
      .update(schema.users)
      .set({ passwordHash: user!.passwordHash })
      .where(eq(schema.users.id, id));
    const again = await connect(acc);
    const employee = eq(schema.employees.userId, id);
    await f.t.admin.db.update(schema.employees).set({ active: false }).where(employee);
    expect((await mcp(again.access_token, 'tools/list')).status).toBe(401);
    await f.t.admin.db.update(schema.employees).set({ active: true }).where(employee);
    expect((await mcp(again.access_token, 'tools/list')).status).toBe(401);
  });

  it('подключения: сотрудник видит свои, владелец — все и отключает; чужая организация — ничего', async () => {
    const { access_token } = await connect(acc);
    await connect(acc);
    await connect(owner);
    const list = async (cookie: string, q = '') => {
      const res = await apiRequest(f.app, 'GET', `/api/ai/connections${q}`, cookie);
      return AiConnections.parse(await res.json());
    };
    const mine = await list(acc);
    expect(mine.url).toBe(MCP);
    expect(mine.items.map((x) => x.name).sort()).toEqual(['Claude', 'Claude, второй']);
    const all = await list(owner);
    expect(all.items).toHaveLength(3);
    expect((await list(owner, '?mine=1')).items).toHaveLength(1);
    const ownerB = await signIn(f.app, 'owner-b', TEST_PASSWORD);
    expect((await list(ownerB)).items).toHaveLength(0);
    const close = (id: string, cookie: string) =>
      apiRequest(f.app, 'POST', `/api/ai/connections/${id}/close`, cookie);
    const first = all.items.find((x) => !x.mine && x.name === 'Claude')!;
    const chiefs = await signIn(f.app, 'chief-a', TEST_PASSWORD);
    expect((await close(first.id, ownerB)).status).toBe(404);
    expect((await close(first.id, chiefs)).status).toBe(404);
    expect((await close(first.id, owner)).status).toBe(204);
    expect((await close(first.id, owner)).status).toBe(404);
    expect((await mcp(access_token, 'tools/list')).status).toBe(401);
    expect(await lastLog()).toMatchObject({ args: 'Отключил владелец организации' });
  });

  it('больше пяти подключений и больше 30 запросов в минуту — отказ', async () => {
    let token = '';
    for (let i = 0; i < 5; i += 1) token = (await connect(acc)).access_token;
    const req = await requestParam(pkce().challenge);
    const res = await apiRequest(f.app, 'POST', '/api/ai/consent', acc, { req, allow: true });
    expect(res.status).toBe(409);
    for (let i = 0; i < 30; i += 1) expect((await call(token)).failed).toBe(false);
    const over = await call(token);
    expect(over.failed).toBe(true);
    expect(over.text).toContain('Больше 30 запросов в минуту');
  }, 60_000);

  it('неверные условия — понятная ошибка и строка журнала; пачка запросов не принимается', async () => {
    const { access_token } = await connect(acc);
    const { text, failed } = await call(access_token, 'my_deadlines', { until: 'завтра' });
    expect(failed).toBe(true);
    expect(text).toContain('Запрос не подошёл: проверьте условия и повторите');
    expect(await lastLog()).toMatchObject({
      result: 'error',
      tool: 'my_deadlines',
      args: 'Неверные условия: until',
    });
    const batch = await f.app.request('/api/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${access_token}` },
      body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'tools/list' }]),
    });
    expect(batch.status).toBe(400);
  });

  it('читает методы экрана, а записать ими не может ничего', async () => {
    const ai = {
      session: {
        sessionId: '',
        userId: f.a.ownerUserId,
        orgId: f.a.orgId,
        login: 'owner-a',
        isPlatformAdmin: false,
        mustChangePassword: false,
        userBlocked: false,
        employeeId: null,
        employeeActive: true,
        orgStatus: 'active' as const,
        orgName: '',
        touched: false,
        tokenHash: '',
        via: 'ai' as const,
      },
      access: null,
    };
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await f.app.fetch(
        new Request(`${SITE}/api/contractors/${cpA}`, { method, headers: { origin: SITE } }),
        { ai },
      );
      expect(res.status, method).toBe(403);
      expect(await res.json()).toMatchObject({ error: { code: 'ai_read_only' } });
    }
  });

  it('пределы без входа и у человека: обмен одним кодом, «Отказать»', async () => {
    const { verifier } = pkce();
    const code = randomBytes(32).toString('base64url');
    const codes: number[] = [];
    for (let i = 0; i < 11; i += 1) codes.push((await exchange(code, verifier)).status);
    expect(codes.slice(0, 10).every((x) => x === 400)).toBe(true);
    expect(codes[10]).toBe(429);
    const req = await requestParam(pkce().challenge);
    const deny = () => apiRequest(f.app, 'POST', '/api/ai/consent', acc, { req, allow: false });
    for (let i = 0; i < 10; i += 1) expect((await deny()).status).toBe(200);
    expect((await deny()).status).toBe(429);
  });

  it('выдача кода и смена пароля одновременно: погашен и только что выданный код', async () => {
    const id = f.people['acc-a']!.userId;
    const { verifier, challenge } = pkce();
    const code = randomBytes(32).toString('base64url');
    const req = await requestParam(pkce().challenge);
    await apiRequest(f.app, 'POST', '/api/ai/consent', acc, { req, allow: true });
    const [known] = await f.t.admin.db.select().from(schema.aiCodes).limit(1);
    const mine = eq(schema.sessions.userId, id);
    const [session] = await f.t.admin.db.select().from(schema.sessions).where(mine).limit(1);
    const [user] = await f.t.admin.db.select().from(schema.users).where(eq(schema.users.id, id));
    const setHash = (passwordHash: string) =>
      f.t.admin.db.update(schema.users).set({ passwordHash }).where(eq(schema.users.id, id));
    let change: Promise<unknown> | undefined;
    const issue = async (tx: Tx, sessionHash: string) => {
      const [row] = await tx.execute<{ r: string }>(sql`
        SELECT app.ai_code_issue(${createHash('sha256').update(code).digest('hex')}, ${known!.clientId},
          'Claude', ${known!.redirectUri}, 'claude.ai', ${challenge}, ${known!.resource}, 5, 5, ${sessionHash}) AS r`);
      return row!.r;
    };
    const context = { orgId: f.a.orgId, userId: id };
    // Сеанс завершён, пока «Разрешить» ждало: код не выдаётся.
    expect(await withOrgContext(f.t.app.db, context, (tx) => issue(tx, 'нет такого'))).toBe(
      'forbidden',
    );
    await withOrgContext(f.t.app.db, context, async (tx) => {
      expect(await issue(tx, session!.tokenHash)).toBe('ok');
      let done = false;
      change = setHash(`${user!.passwordHash} `).then(() => (done = true));
      await f.t.admin.db.execute(sql`SELECT pg_sleep(0.3)`);
      expect(done).toBe(false);
    });
    await change;
    expect((await exchange(code, verifier)).status).toBe(400);
    await setHash(user!.passwordHash!);
  });

  it('предел обращений человека и размер запроса', async () => {
    const { access_token } = await connect(acc);
    const big = await mcp(access_token, 'tools/list', { x: 'x'.repeat(600_000) });
    expect(big.status).toBe(413);
    await f.t.admin.db.insert(schema.rateLimits).values(
      Array.from({ length: 120 }, () => ({
        kind: 'ai_http',
        subject: f.people['acc-a']!.userId,
      })),
    );
    expect((await mcp(access_token, 'tools/list')).status).toBe(429);
  });

  it('общий предел регистраций занят — отказ и одно оповещение администратору', async () => {
    const [admin] = await f.t.admin.db
      .insert(schema.users)
      .values({ login: 'ai-alert-root', passwordHash: '!', isPlatformAdmin: true })
      .returning({ id: schema.users.id });
    await f.t.admin.db
      .insert(schema.telegramLinks)
      .values({ userId: admin!.id, orgId: null, chatId: 5001 });
    await f.t.admin.db
      .insert(schema.rateLimits)
      .values(Array.from({ length: 300 }, () => ({ kind: 'ai_oauth_reg', subject: 'all' })));
    const register = () =>
      f.app.request('/api/oauth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ redirect_uris: [CLAUDE], client_name: 'Claude' }),
      });
    expect((await register()).status).toBe(429);
    expect((await register()).status).toBe(429);
    const alerts = await f.t.admin.db
      .select()
      .from(schema.telegramOutbox)
      .where(eq(schema.telegramOutbox.kind, 'alert'));
    expect(alerts).toHaveLength(1);
  });

  it('Claude с адресом описания заводится, только когда человек нажал «Разрешить»', async () => {
    const id = 'https://claude.ai/oauth/test-client-metadata';
    const rows = () =>
      f.t.admin.db.select().from(schema.aiClients).where(eq(schema.aiClients.id, id));
    const req = await requestParam(pkce().challenge, { client_id: id });
    await apiRequest(f.app, 'POST', '/api/ai/consent', acc, { req, allow: false });
    expect(await rows()).toHaveLength(0);
    await apiRequest(f.app, 'POST', '/api/ai/consent', acc, { req, allow: true });
    expect(await rows()).toHaveLength(1);
  });

  it('обмен и продление — только своему приложению, адресу возврата и адресу сервера', async () => {
    const foreign: Record<string, string>[] = [
      { client_id: 'другое-приложение' },
      { redirect_uri: 'https://claude.com/api/mcp/auth_callback' },
      { resource: 'https://buhuchet.kg/api/mcp' },
    ];
    for (const more of foreign) {
      const { verifier, challenge } = pkce();
      const res = await exchange(await codeFor(acc, challenge), verifier, more);
      expect(res.status, JSON.stringify(more)).toBe(400);
    }
    const { access_token, refresh_token } = await connect(acc);
    for (const more of foreign.filter((x) => !x.redirect_uri)) {
      const res = await form('/api/oauth/token', {
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token,
        ...more,
      });
      expect(res.status, JSON.stringify(more)).toBe(400);
    }
    expect((await call(access_token)).failed).toBe(false);
    // Токен, выданный для другого сайта (стенд ↔ рабочий), здесь не действует.
    await f.t.admin.db.update(schema.aiTokens).set({ resource: 'https://buhuchet.kg/api/mcp' });
    expect((await mcp(access_token, 'tools/list')).status).toBe(401);
  });

  it('один код двумя запросами сразу: действует не больше одного подключения', async () => {
    const { verifier, challenge } = pkce();
    const code = await codeFor(acc, challenge);
    const both = await Promise.all([exchange(code, verifier), exchange(code, verifier)]);
    expect(both.filter((r) => r.status === 200)).toHaveLength(1);
    // Второй предъявил использованный код — подключение закрыто.
    const live = await f.t.admin.db
      .select()
      .from(schema.aiConnections)
      .where(isNull(schema.aiConnections.closedAt));
    expect(live).toHaveLength(0);
  });

  it('подписка закончилась — «Доступ остановлен»', async () => {
    const { access_token } = await connect(acc);
    const before = await f.t.admin.db
      .select()
      .from(schema.orgSubscriptions)
      .where(eq(schema.orgSubscriptions.orgId, f.a.orgId));
    await f.t.admin.db
      .delete(schema.orgSubscriptions)
      .where(eq(schema.orgSubscriptions.orgId, f.a.orgId));
    try {
      const { text, failed } = await call(access_token);
      expect(failed).toBe(true);
      expect(text).toContain('Доступ остановлен: закончилась подписка');
      expect(await lastLog()).toMatchObject({ result: 'refused' });
    } finally {
      await f.t.admin.db.insert(schema.orgSubscriptions).values(before);
    }
  });

  const dayAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

  it('90 дней без запросов — подключение закрыто следующим же запросом и очисткой', async () => {
    const one = await connect(acc);
    await f.t.admin.db.update(schema.aiConnections).set({ lastAt: dayAgo(91) });
    expect((await mcp(one.access_token, 'tools/list')).status).toBe(401);
    expect(await lastLog()).toMatchObject({ args: 'Долго не было запросов' });
    await connect(acc);
    const two = await connect(owner);
    await f.t.admin.db
      .update(schema.aiConnections)
      .set({ lastAt: dayAgo(91) })
      .where(eq(schema.aiConnections.userId, f.people['acc-a']!.userId));
    await cleanupAi(f.t.app.db);
    const live = await f.t.admin.db
      .select()
      .from(schema.aiConnections)
      .where(isNull(schema.aiConnections.closedAt));
    expect(live.map((c) => c.userId)).toEqual([f.a.ownerUserId]);
    expect((await call(two.access_token)).failed).toBe(false);
  });

  it('«Очистка журналов»: старше года убрано, моложе — на месте; повтор ничего не меняет', async () => {
    const row = (title: string, at: Date) => ({
      orgId: f.a.orgId,
      userId: f.people['acc-a']!.userId,
      userName: 'acc-a',
      aiName: 'Claude',
      title,
      result: 'answer' as const,
      at,
    });
    await f.t.admin.db
      .insert(schema.aiLog)
      .values([row('старая', dayAgo(367)), row('почти год', dayAgo(364))]);
    expect(await cleanupAi(f.t.app.db)).toBe(1);
    expect(await cleanupAi(f.t.app.db)).toBe(0);
    const left = await f.t.admin.db
      .select({ title: schema.aiLog.title })
      .from(schema.aiLog)
      .where(inArray(schema.aiLog.title, ['старая', 'почти год']));
    expect(left).toEqual([{ title: 'почти год' }]);
  });

  it('база: чужая организация не видит и не создаёт записи ИИ, коллега — чужих предложений, журнал не правится', async () => {
    const { access_token } = await connect(acc);
    await call(access_token);
    const asUser = <T>(login: 'acc-a' | 'owner-a' | 'owner-b', fn: (tx: Tx) => Promise<T>) =>
      withOrgContext(
        f.t.app.db,
        {
          orgId: login.endsWith('-b') ? f.b.orgId : f.a.orgId,
          userId: {
            'acc-a': f.people['acc-a']!.userId,
            'owner-a': f.a.ownerUserId,
            'owner-b': f.b.ownerUserId,
          }[login],
        },
        fn,
      );
    const proposal = {
      kind: 'sums',
      title: 'Суммы',
      expiresAt: new Date(Date.now() + 86_400_000),
    };
    const id = await asUser('acc-a', async (tx) => {
      const [p] = await tx.insert(schema.aiProposals).values(proposal).returning();
      await tx.insert(schema.aiProposalLines).values({
        proposalId: p!.id,
        ord: 1,
        entity: 'report',
        entityId: reportId,
        title: 'НДС',
        after: {},
      });
      return p!.id;
    });
    const seen = (login: 'acc-a' | 'owner-a' | 'owner-b') =>
      asUser(login, async (tx) => ({
        connections: await tx.$count(schema.aiConnections),
        log: await tx.$count(schema.aiLog),
        proposals: await tx.$count(schema.aiProposals),
        lines: await tx.$count(schema.aiProposalLines),
      }));
    expect(await seen('acc-a')).toMatchObject({ connections: 1, proposals: 1, lines: 1 });
    expect(await seen('owner-a')).toMatchObject({ proposals: 0, lines: 0 });
    expect(await seen('owner-b')).toEqual({ connections: 0, log: 0, proposals: 0, lines: 0 });
    // Без контекста не видно ничего.
    expect(await f.t.app.db.$count(schema.aiLog)).toBe(0);
    const changed = await asUser('owner-b', (tx) =>
      tx
        .update(schema.aiProposals)
        .set({ state: 'done' })
        .where(eq(schema.aiProposals.id, id))
        .returning(),
    );
    expect(changed).toHaveLength(0);
    await expect(
      asUser('owner-b', (tx) =>
        tx.insert(schema.aiProposals).values({ ...proposal, orgId: f.a.orgId }),
      ),
    ).rejects.toThrow();
    await expect(
      asUser('owner-b', (tx) =>
        tx.insert(schema.aiLog).values({
          orgId: f.a.orgId,
          userName: 'x',
          aiName: 'Claude',
          title: 'x',
          result: 'answer',
        }),
      ),
    ).rejects.toThrow();
    for (const change of [
      (tx: Tx) => tx.update(schema.aiLog).set({ title: 'другое' }),
      (tx: Tx) => tx.delete(schema.aiLog),
    ]) {
      await expect(asUser('owner-a', change)).rejects.toThrow();
    }
    await f.t.admin.db.delete(schema.aiProposals);
  });

  it('запись с отметкой «через ИИ» помечена в истории, следующая без неё — нет', async () => {
    const write = (via?: 'ai') =>
      withOrgContext(
        f.t.app.db,
        { orgId: f.a.orgId, userId: f.a.ownerUserId, ...(via ? { via } : {}) },
        async (tx) => {
          const [row] = await tx
            .insert(schema.auditLog)
            .values({ entity: 'contractor', entityId: cpA, action: 'update' })
            .returning({ via: schema.auditLog.via });
          return row!.via;
        },
      );
    expect(await write('ai')).toBe('ai');
    expect(await write()).toBeNull();
  });

  it('владелец запретил «Делать сразу» — режим снят у всех сотрудников', async () => {
    const mine = eq(schema.employees.id, f.people['acc-a']!.employeeId);
    expect((await policy({ aiFast: true })).status).toBe(200);
    await f.t.admin.db.update(schema.employees).set({ aiFast: true }).where(mine);
    expect((await policy({ aiFast: false })).status).toBe(200);
    const [row] = await f.t.admin.db.select().from(schema.employees).where(mine);
    expect(row!.aiFast).toBe(false);
  });
});
