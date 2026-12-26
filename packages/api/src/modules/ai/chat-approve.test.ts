import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FixedClock } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { and, desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

/* Окно одобрения в чате (версия 224, П1, этап 0): протокол 2026-07-28, ответ человека — повтором запроса. */

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const MCP = 'http://localhost:3000/api/mcp';
const FORM = { elicitation: { form: {} } };

interface Asked {
  resultType?: string;
  requestState?: string;
  inputRequests?: Record<
    string,
    {
      method: string;
      params: {
        message: string;
        requestedSchema: {
          properties: {
            lines: { items: { anyOf: { const: string; title: string }[] }; default: string[] };
          };
        };
      };
    }
  >;
  content?: { text: string }[];
  isError?: boolean;
}

describe.skipIf(!databaseAvailable())('Одобрение ИИ в чате', () => {
  let f: Fixture;
  let clientId: string;
  let token: string;
  let other: string;
  let second: string;
  let roleId: string;
  const admin = () => f.t.admin.db;

  async function connect(login: string): Promise<string> {
    const cookie = await signIn(f.app, login, TEST_PASSWORD);
    const verifier = randomBytes(32).toString('base64url');
    const auth = await f.app.request(
      `/api/oauth/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: CLAUDE,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        state: 's',
        resource: MCP,
      }).toString()}`,
    );
    const req = new URL(auth.headers.get('location')!).searchParams.get('req')!;
    const yes = await apiRequest(f.app, 'POST', '/api/ai/consent', cookie, { req, allow: true });
    const { redirect } = (await yes.json()) as { redirect: string };
    const res = await f.app.request('/api/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        redirect_uri: CLAUDE,
        resource: MCP,
        code: new URL(redirect).searchParams.get('code')!,
        code_verifier: verifier,
      }).toString(),
    });
    return ((await res.json()) as { access_token: string }).access_token;
  }

  const args = (n: number) => ({
    tasks: Array.from({ length: n }, (_, i) => ({ title: `Дело ${i + 1}`, due: '2026-10-23' })),
  });

  async function call(
    params: Record<string, unknown>,
    { as = token, caps = FORM as object, tasks = 2, name = 'Claude' } = {},
  ) {
    const res = await f.app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${as}`,
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': 'propose_tasks',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'propose_tasks',
          arguments: args(tasks),
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientInfo': { name, version: '1' },
            'io.modelcontextprotocol/clientCapabilities': caps,
          },
          ...params,
        },
      }),
    });
    return (await res.json()) as { result?: Asked; error?: { code: number } };
  }

  async function shown(tasks = 2) {
    const { result, error } = await call({}, { tasks });
    expect(error).toBeUndefined();
    expect(result!.resultType).toBe('input_required');
    const { params } = result!.inputRequests!.approve!;
    const { lines } = params.requestedSchema.properties;
    return { state: result!.requestState!, message: params.message, lines };
  }

  const answer = (state: string, response: object, options: { as?: string; caps?: object } = {}) =>
    call({ requestState: state, inputResponses: { approve: response } }, options);
  const yes = (lines: unknown) => ({ action: 'accept', content: { lines } });
  const text = (r: { result?: Asked }) => r.result!.content![0]!.text;
  const titles = async () =>
    (await admin().select({ title: schema.tasks.title }).from(schema.tasks)).map((x) => x.title);
  const proposals = () => admin().select().from(schema.aiProposals);
  const lastLog = async () =>
    (await admin().select().from(schema.aiLog).orderBy(desc(schema.aiLog.id)).limit(1))[0]!;

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(admin());
    roleId = f.templateRole(f.a, 'acc');
    await admin()
      .insert(schema.rolePermissions)
      .values(
        ['aiOwn', 'tasksCreate'].map((permissionId) => ({
          orgId: f.a.orgId,
          roleId,
          permissionId,
        })),
      )
      .onConflictDoNothing();
    await admin().update(schema.aiPlatform).set({ enabled: true });
    await admin()
      .update(schema.orgSettings)
      .set({ aiEnabled: true, aiActs: { tasks: [roleId] } })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    const reg = await f.app.request('/api/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [CLAUDE], client_name: 'Claude' }),
    });
    clientId = ((await reg.json()) as { client_id: string }).client_id;
    token = await connect('acc-a');
    second = await connect('acc-a');
    other = await connect('owner-a');
  }, 120_000);

  beforeEach(async () => {
    (f.deps.clock as FixedClock).set('2026-10-18T04:00:00Z');
    await admin().delete(schema.rateLimits);
    await admin().delete(schema.aiProposalLines);
    await admin().delete(schema.aiProposals);
    await admin().delete(schema.tasks);
  });

  afterAll(() => f?.t.drop());

  it('окно показывает строки; записаны только отмеченные, в журнале «Одобрено в чате»', async () => {
    const { state, message, lines } = await shown();
    expect(message).toContain('Новые задачи: 2');
    const options = lines.items.anyOf;
    expect(options.map((o) => o.title)).toEqual([
      expect.stringMatching(/^Дело 1 · .+: .+: 23\.10\.2026$/),
      expect.stringMatching(/^Дело 2 · .+: .+: 23\.10\.2026$/),
    ]);
    expect(lines.default).toEqual(options.map((o) => o.const));
    expect(await titles()).toEqual([]);

    const done = await answer(state, yes([options[1]!.const]));
    expect(text(done)).toContain('записано строк: 1 из 2');
    expect(await titles()).toEqual(['Дело 2']);
    expect(await lastLog()).toMatchObject({ args: 'Одобрено в чате', result: 'accepted', rows: 1 });

    // Тот же ответ ещё раз второй задачи не создаёт.
    const again = await answer(state, yes(lines.default));
    expect(again.result!.isError).toBe(true);
    expect(await titles()).toEqual(['Дело 2']);
    expect(await proposals()).toHaveLength(1);
  });

  it('отказ отклоняет предложение; без ответа оно ждёт на сайте', async () => {
    const no = await shown();
    expect(text(await answer(no.state, { action: 'decline' }))).toContain('ничего не записано');
    expect((await proposals())[0]!.state).toBe('rejected');
    expect(await lastLog()).toMatchObject({ args: 'Отклонено в чате', result: 'rejected' });

    const late = await shown();
    expect(text(await answer(late.state, { action: 'cancel' }))).toContain('/app?ai=');
    expect(text(await answer(late.state, yes([])))).toContain('/app?ai=');
    expect(text(await answer(late.state, yes('всё')))).toContain('/app?ai=');
    expect((await proposals()).filter((p) => p.state === 'wait')).toHaveLength(1);
    expect(await titles()).toEqual([]);
  });

  it('ответ другого человека, другого подключения, испорченный и просроченный ничего не пишет', async () => {
    const { state, lines } = await shown();
    const all = yes(lines.default);
    expect((await answer(state, all, { as: other })).error?.code).toBe(-32602);
    expect((await answer(state, all, { as: second })).error?.code).toBe(-32602);
    const dot = state.lastIndexOf('.') + 1;
    const forged = `${state.slice(0, dot)}${state[dot] === 'A' ? 'B' : 'A'}${state.slice(dot + 1)}`;
    expect((await answer(forged, all)).error?.code).toBe(-32602);
    // Срок окна библиотека считает по настоящим часам.
    const late = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000);
    try {
      expect((await answer(state, all)).error?.code).toBe(-32602);
    } finally {
      late.mockRestore();
    }
    // Номер не из окна не принимается.
    expect(text(await answer(state, yes([randomUUID()])))).toContain('/app?ai=');
    // Ответ без состояния окна — обычный вызов: новое окно, а не запись.
    const bare = await call({ inputResponses: { approve: all } });
    expect(bare.result!.resultType).toBe('input_required');
    expect(await titles()).toEqual([]);
  });

  it('доступ закрыли, пока окно открыто, — не записано, причина названа', async () => {
    const { state, lines } = await shown();
    const where = eq(schema.orgSettings.orgId, f.a.orgId);
    const [was] = await admin().select().from(schema.orgSettings).where(where);
    await admin().update(schema.orgSettings).set({ aiEnabled: false }).where(where);
    try {
      const res = await answer(state, yes(lines.default));
      expect(res.result!.isError).toBe(true);
      expect(text(res)).toMatch(/выключ|не включ/);
      expect(await lastLog()).toMatchObject({ args: 'Ответ в окне чата', result: 'refused' });
    } finally {
      await admin().update(schema.orgSettings).set({ aiEnabled: was!.aiEnabled }).where(where);
    }
    expect(await titles()).toEqual([]);
  });

  it('право сняли, пока окно открыто, — не записано, причина названа', async () => {
    const { state, lines } = await shown();
    const right = { orgId: f.a.orgId, roleId, permissionId: 'tasksCreate' };
    await admin()
      .delete(schema.rolePermissions)
      .where(
        and(
          eq(schema.rolePermissions.roleId, roleId),
          eq(schema.rolePermissions.permissionId, right.permissionId),
        ),
      );
    try {
      const res = await answer(state, yes(lines.default));
      expect(res.result!.isError).toBe(true);
      expect(text(res)).toContain('прав');
    } finally {
      await admin().insert(schema.rolePermissions).values(right);
    }
    expect(await titles()).toEqual([]);
  });

  it('решённое раньше: отказ и закрытое окно не говорят «ничего не записано» и «ждёт»', async () => {
    const { state, lines } = await shown();
    await answer(state, yes(lines.default));
    for (const action of ['decline', 'cancel']) {
      expect(text(await answer(state, { action }))).toBe('Предложение уже закрыто');
    }
    expect(await titles()).toHaveLength(2);
  });

  it('не вошедшее названо в окне и после одобрения; текст строки её не подделывает', async () => {
    const tasks = [
      { title: 'Дело · ООО\u202e А', due: '2026-10-23' },
      { title: 'Чужое', due: '2026-10-23', executor: 'Никто Н.' },
    ];
    const { result } = await call({ arguments: { tasks } });
    const { params } = result!.inputRequests!.approve!;
    expect(params.message).toContain('Никто Н.');
    const { anyOf } = params.requestedSchema.properties.lines.items;
    expect(anyOf[0]!.title).toMatch(/^Дело , ООО А · /);
    const done = await answer(result!.requestState!, yes([anyOf[0]!.const]));
    expect(text(done)).toContain('Никто Н.');
  });

  it('контрагента передали, пока окно открыто: его строка названа с причиной, другая записана', async () => {
    const inn = '01503199610112';
    const [cp] = await admin()
      .insert(schema.contractors)
      .values({
        orgId: f.a.orgId,
        name: 'ОсОО «Передали»',
        inn,
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-01-15',
        responsibleEmployeeId: f.people['acc-a']!.employeeId,
      })
      .returning({ id: schema.contractors.id });
    const tasks = [
      { title: 'По контрагенту', due: '2026-10-23', inn },
      { title: 'Общее', due: '2026-10-23' },
    ];
    const { result } = await call({ arguments: { tasks } });
    const { default: all } =
      result!.inputRequests!.approve!.params.requestedSchema.properties.lines;
    await admin()
      .update(schema.contractors)
      .set({ responsibleEmployeeId: f.people['chief-a']!.employeeId })
      .where(eq(schema.contractors.id, cp!.id));
    const done = text(await answer(result!.requestState!, yes(all)));
    expect(done).toContain('записано строк: 1 из 2');
    expect(done).toContain('По контрагенту — Контрагент вам больше не доступен');
    expect(await titles()).toEqual(['Общее']);
  });

  it('сверх предела дня окна нет; предел уменьшили при открытом окне — причина названа', async () => {
    const limit = (aiDayLimit: number) =>
      admin()
        .update(schema.orgSettings)
        .set({ aiDayLimit })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
    const { state, lines } = await shown();
    await limit(1);
    try {
      expect((await call({})).result!.resultType).not.toBe('input_required');
      const done = text(await answer(state, yes(lines.default)));
      expect(done).toContain('записано строк: 1 из 2');
      expect(done).toMatch(/[Пп]редел/);
    } finally {
      await limit(200);
    }
    expect(await titles()).toHaveLength(1);
  });

  it('сбой базы не уходит в чат текстом ошибки', async () => {
    const { state, lines } = await shown();
    await admin().execute(
      sql`alter table tasks add constraint probe_fail check (title = '') not valid`,
    );
    try {
      const res = await answer(state, yes(lines.default));
      expect(res.result!.isError).toBe(true);
      expect(text(res)).not.toMatch(/insert|Failed query|probe_fail/i);
    } finally {
      await admin().execute(sql`alter table tasks drop constraint probe_fail`);
    }
    expect(await titles()).toEqual([]);
  });

  it('окна нет — ссылка на сайт: программа без формы, свой компьютер, 21 строка, рабочий сайт', async () => {
    const site = async (options: { caps?: object; tasks?: number; name?: string } = {}) => {
      const { result } = await call({}, options);
      expect(result!.resultType).not.toBe('input_required');
      expect(text({ result: result! })).toContain('/app?ai=');
    };
    await site({ caps: {} });
    await site({ caps: { elicitation: { url: {} } } });
    await site({ tasks: 21 });
    await site({ name: 'claude-code' });
    const hosts = (host: string) => admin().update(schema.aiConnections).set({ host });
    await hosts('localhost');
    try {
      await site();
    } finally {
      await hosts('claude.ai');
    }
    const config = f.deps.config as { APP_ENV: string };
    const env = config.APP_ENV;
    config.APP_ENV = 'production';
    try {
      await site();
    } finally {
      config.APP_ENV = env;
    }
    await shown(20);
  });
});
