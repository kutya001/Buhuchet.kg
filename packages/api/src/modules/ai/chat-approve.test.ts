import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FixedClock } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { AI_RATE_PER_MINUTE, UI_TEXTS } from '@buhuchet/domain';
import { and, desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';
import { CARD_META, CARD_MIME, CARD_TOOL, CARD_URI, type CardData } from './approve-card';
import { KINDS } from './proposal-kinds';

/* Окно одобрения в чате (версия 224, П1): протокол 2026-07-28, ответ человека — повтором запроса. */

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
  _meta?: { [CARD_META]?: CardData };
}

describe.skipIf(!databaseAvailable())('Одобрение ИИ в чате', () => {
  let f: Fixture;
  let clientId: string;
  let token: string;
  let other: string;
  let second: string;
  let roleId: string;
  let boss: string;
  let requestId: string;
  let cp: { id: string; inn: string };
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
    {
      as = token,
      caps = FORM as object,
      tasks = 2,
      name = 'Claude',
      tool = 'propose_tasks',
      input = args(tasks) as object,
    } = {},
  ) {
    const res = await f.app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${as}`,
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': tool,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: tool,
          arguments: input,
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

  async function shown(tasks = 2, options: Parameters<typeof call>[1] = {}) {
    const { result, error } = await call({}, { tasks, ...options });
    expect(error).toBeUndefined();
    expect(result!.resultType, JSON.stringify(result)).toBe('input_required');
    const { params } = result!.inputRequests!.approve!;
    const { lines } = params.requestedSchema.properties;
    return { state: result!.requestState!, message: params.message, lines };
  }

  const answer = (state: string, response: object, options: Parameters<typeof call>[1] = {}) =>
    call({ requestState: state, inputResponses: { approve: response } }, options);
  const yes = (lines: unknown) => ({ action: 'accept', content: { lines } });
  const text = (r: { result?: Asked }) => r.result!.content![0]!.text;
  const titles = async () =>
    (await admin().select({ title: schema.tasks.title }).from(schema.tasks)).map((x) => x.title);
  const proposals = () => admin().select().from(schema.aiProposals);
  /** Прежний протокол (2025-11-25): о себе программа не говорит ничего — так пришла проба заказчика. */
  async function old<T = Asked>(method: string, params: object = {}, as = token): Promise<T> {
    const res = await f.app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${as}`,
        'mcp-protocol-version': '2025-11-25',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const raw = await res.text();
    const line = raw.split('\n').find((l) => l.startsWith('data:'));
    return (JSON.parse(line ? line.slice(5) : raw) as { result: T }).result;
  }
  const cardOf = (r: Asked) => r._meta?.[CARD_META];
  async function carded(tool = 'propose_tasks', input: object = args(2), as = token) {
    const result = await old('tools/call', { name: tool, arguments: input }, as);
    const card = cardOf(result);
    if (card?.kind !== 'ask') throw new Error(JSON.stringify(result));
    return { result, card, ids: card.rows.map((r) => r.id) };
  }
  const press = (key: string, action: string, lines: string[] = [], as = token) =>
    old('tools/call', { name: CARD_TOOL, arguments: { key, action, lines } }, as);
  /** Окна нет: ответ со ссылкой на сайт и причиной. */
  async function onSite(why: string, options: Parameters<typeof call>[1] = {}) {
    const { result } = await call({}, options);
    expect(result!.resultType).not.toBe('input_required');
    expect(text({ result: result! })).toContain('/app?ai=');
    expect(text({ result: result! })).toContain(why);
  }
  const orgSet = (patch: Partial<typeof schema.orgSettings.$inferInsert>) =>
    admin().update(schema.orgSettings).set(patch).where(eq(schema.orgSettings.orgId, f.a.orgId));
  const lastLog = async () =>
    (await admin().select().from(schema.aiLog).orderBy(desc(schema.aiLog.id)).limit(1))[0]!;

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(admin());
    roleId = f.templateRole(f.a, 'acc');
    await admin()
      .insert(schema.rolePermissions)
      .values(
        ['aiOwn', 'tasksCreate', 'createCp'].map((permissionId) => ({
          orgId: f.a.orgId,
          roleId,
          permissionId,
        })),
      )
      .onConflictDoNothing();
    await admin().update(schema.aiPlatform).set({ enabled: true });
    await admin()
      .update(schema.orgSettings)
      .set({ aiEnabled: true, aiActs: { tasks: [roleId], cp_edit: [roleId] } })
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
    boss = await connect('platform-admin');
    const sent = await apiRequest(
      f.app,
      'POST',
      '/api/requests',
      await signIn(f.app, 'acc-a', TEST_PASSWORD),
      {
        kind: 'q',
        formId: null,
        form: { topic: 'Как включить страницу', text: 'Не нахожу кнопку' },
        where: null,
      },
    );
    expect(sent.status, await sent.clone().text()).toBeLessThan(300);
    requestId = (await admin().select().from(schema.dictChangeRequests))[0]!.id;
    const inn = '01503199610111';
    const [row] = await admin()
      .insert(schema.contractors)
      .values({
        orgId: f.a.orgId,
        name: 'ОсОО «Чат»',
        inn,
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        gked: '69.20.0',
        startDate: '2026-01-15',
        responsibleEmployeeId: f.people['acc-a']!.employeeId,
      })
      .returning({ id: schema.contractors.id });
    cp = { id: row!.id, inn };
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
    expect(message).toMatch(/^Buhuchet\.kg: создать задачи\nНовые задачи: 2\. Строк: 2\./);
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
    expect(await lastLog()).toMatchObject({
      args: 'Кнопка в чате',
      result: 'accepted_chat',
      rows: 1,
    });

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
    expect(await lastLog()).toMatchObject({ args: 'Отказ в чате', result: 'rejected' });

    const late = await shown();
    expect(text(await answer(late.state, { action: 'cancel' }))).toContain('/app?ai=');
    expect(text(await answer(late.state, yes('всё')))).toContain('/app?ai=');
    expect((await proposals()).filter((p) => p.state === 'wait')).toHaveLength(1);
    // «Одобрить» со всеми снятыми галочками — отказ, как в прототипе.
    expect(text(await answer(late.state, yes([])))).toContain('отклонено');
    expect((await proposals()).every((p) => p.state === 'rejected')).toBe(true);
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
      expect(await lastLog()).toMatchObject({ args: 'Ответ в чате', result: 'refused' });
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

  it('предел дня: остаток сказан в окне, лишнее ждёт завтра; исчерпан — окна нет', async () => {
    const { state, lines } = await shown();
    await orgSet({ aiDayLimit: 1 });
    try {
      expect((await shown()).message).toContain('Сегодня можно записать ещё строк: 1 из 1');
      const done = text(await answer(state, yes(lines.default)));
      expect(done).toContain('записано строк: 1 из 2');
      expect(done).toMatch(/[Пп]редел/);
      await onSite('Предел изменений на сегодня исчерпан');
    } finally {
      await orgSet({ aiDayLimit: 200 });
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

  it('обычный чат называет себя claude-code: окно есть, нажатие записывает', async () => {
    const options = { name: 'claude-code' };
    const { state, lines } = await shown(2, options);
    const res = await answer(state, yes(lines.default), options);
    expect(res.result!.isError, text(res)).not.toBe(true);
    expect(await titles()).toHaveLength(2);
    expect((await lastLog()).result).toBe('accepted_chat');
  });

  it('окна нет — в журнале сервера, что прислала программа; прежний протокол о себе не говорит', async () => {
    const info = vi.spyOn(f.deps.logger, 'info');
    const seen = () =>
      info.mock.calls.filter((c) => String(c[1]).includes('программа не умеет')).map((c) => c[0]);
    try {
      await onSite('не умеет показывать кнопки', { caps: {}, name: 'claude-code' });
      expect(seen()).toEqual([
        {
          tool: 'propose_tasks',
          host: 'claude.ai',
          program: { modern: true, name: 'claude-code', version: '1', form: false, card: false },
        },
      ]);
      expect((await carded()).card.rows).toHaveLength(2);
      expect(info.mock.calls.find((c) => String(c[1]).endsWith('карточка'))![0]).toMatchObject({
        program: { modern: false, name: null, form: false, card: true },
      });
      expect(seen()).toHaveLength(1);
    } finally {
      info.mockRestore();
    }
  });

  it('карточка: ключ модели не виден, записаны только отмеченные, второе нажатие ничего не пишет', async () => {
    const { result, card, ids } = await carded();
    expect(card.notes[0]).toBe('Buhuchet.kg: создать задачи');
    expect(card.rows.map((r) => r.text)).toEqual([
      expect.stringMatching(/^Дело 1 · /),
      expect.stringMatching(/^Дело 2 · /),
    ]);
    const said = JSON.stringify({ ...result, _meta: null });
    expect(said).not.toContain(card.key);
    expect(said).toContain('/app?ai=');
    expect(said).toContain('Ничего не записано, пока он не нажал');
    expect(await titles()).toEqual([]);

    expect(cardOf(await press(card.key, 'look'))).toBeUndefined();
    expect(text({ result: await press(card.key, 'accept', [ids[1]!]) })).toContain(
      'записано строк: 1 из 2',
    );
    expect(await titles()).toEqual(['Дело 2']);
    expect((await lastLog()).result).toBe('accepted_chat');

    expect((await press(card.key, 'accept', ids)).isError).toBe(true);
    expect(await titles()).toEqual(['Дело 2']);
    // Чат открыли заново: вместо кнопок — «уже закрыто».
    expect(cardOf(await press(card.key, 'look'))).toMatchObject({
      kind: 'info',
      text: 'Предложение уже закрыто',
    });
  });

  it('карточка: отказ отклоняет, чужой, испорченный, просроченный ключ и ключ окна ничего не пишут', async () => {
    const { card, ids } = await carded();
    for (const as of [other, second]) {
      const res = await press(card.key, 'accept', ids, as);
      expect(text({ result: res })).toContain('Карточка устарела');
    }
    const window = await shown();
    const wrong = [`${card.key.slice(0, -4)}AAAA`, 'ключ', '', window.state];
    for (const key of wrong) {
      const res = await press(key, 'accept', ids);
      expect(res.isError).toBe(true);
      expect(text({ result: res })).toContain('Карточка устарела');
    }
    // Ключ карточки состоянием окна не станет.
    expect((await answer(card.key, yes(ids))).error?.code).toBe(-32602);
    const late = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61 * 60_000);
    try {
      const res = await press(card.key, 'accept', ids);
      expect(text({ result: res })).toContain('Карточка устарела');
    } finally {
      late.mockRestore();
    }
    // Чужая строка вместо своей — не одобрение.
    expect(text({ result: await press(card.key, 'accept', [randomUUID()]) })).toContain('/app?ai=');
    expect(await titles()).toEqual([]);
    expect(text({ result: await press(card.key, 'reject') })).toContain('отклонено');
    expect((await lastLog()).result).toBe('rejected');
    expect(await titles()).toEqual([]);
  });

  it('карточка: доступ роли, выключатель владельца и предел дня проверяются при нажатии', async () => {
    const { card, ids } = await carded();
    await orgSet({ aiChat: false });
    try {
      expect(text({ result: await press(card.key, 'accept', ids) })).toContain(
        'Владелец организации выключил одобрение в чате',
      );
      const site = await old('tools/call', { name: 'propose_tasks', arguments: args(1) });
      expect(cardOf(site)).toMatchObject({
        kind: 'info',
        text: expect.stringContaining('Владелец организации выключил') as string,
      });
    } finally {
      await orgSet({ aiChat: true });
    }
    await orgSet({ aiActs: { cp_edit: [roleId] } });
    try {
      expect((await press(card.key, 'accept', ids)).isError).toBe(true);
    } finally {
      await orgSet({ aiActs: { tasks: [roleId], cp_edit: [roleId] } });
    }
    expect(await titles()).toEqual([]);
    await orgSet({ aiDayLimit: 1 });
    try {
      expect(text({ result: await press(card.key, 'accept', ids) })).toContain('1 из 2');
    } finally {
      await orgSet({ aiDayLimit: 200 });
    }
    expect(await titles()).toHaveLength(1);
  });

  it('карточка: новый протокол получает её, если назвал карточки; временный отказ оставляет кнопки', async () => {
    const ui = { extensions: { 'io.modelcontextprotocol/ui': {} } };
    const { result } = await call({}, { caps: ui });
    const card = cardOf(result!);
    if (card?.kind !== 'ask') throw new Error(JSON.stringify(result));
    expect(cardOf((await call({}, { caps: {} })).result!)).toMatchObject({ kind: 'info' });
    const ids = card.rows.map((r) => r.id);
    await admin().delete(schema.rateLimits);
    for (let i = 0; i < AI_RATE_PER_MINUTE; i += 1) await press(card.key, 'look');
    expect(cardOf(await press(card.key, 'accept', ids))).toMatchObject({ kind: 'retry' });
    expect(await titles()).toEqual([]);
    await admin().delete(schema.rateLimits);
    expect((await press(card.key, 'accept', ids)).isError).toBe(false);
    expect(await titles()).toHaveLength(2);
  });

  it('карточка: свой компьютер её не получает; длинный ответ на запрос — текстом без галочки', async () => {
    const hosts = (host: string) => admin().update(schema.aiConnections).set({ host });
    await hosts('localhost');
    try {
      const res = await old('tools/call', { name: 'propose_tasks', arguments: args(1) });
      expect(cardOf(res)).toMatchObject({ kind: 'info' });
      expect(text({ result: res })).toContain('не умеет показывать кнопки');
    } finally {
      await hosts('claude.ai');
    }
    const long = 'Подробный ответ. '.repeat(25).trim();
    const { card } = await carded('admin_propose_reply', { id: requestId, text: long }, boss);
    expect(card.notes.join()).not.toContain('Снимите лишнее');
    expect(card).toMatchObject({ whole: true, rows: [{ text: expect.stringContaining(long) }] });
  });

  it('программе названы страница карточки и инструмент, которого модель не видит', async () => {
    const { tools } = await old<{
      tools: { name: string; _meta?: { ui?: { resourceUri?: string; visibility?: string[] } } }[];
    }>('tools/list');
    const ui = (name: string) => tools.find((x) => x.name === name)!._meta?.ui;
    expect(ui('propose_tasks')).toEqual({ resourceUri: CARD_URI });
    expect(ui('show_proposal')).toEqual({ resourceUri: CARD_URI });
    expect(ui('my_deadlines')).toBeUndefined();
    expect(ui(CARD_TOOL)).toEqual({ visibility: ['app'] });
    const { contents } = await old<{ contents: { mimeType: string; text: string }[] }>(
      'resources/read',
      { uri: CARD_URI },
    );
    expect(contents[0]!.mimeType).toBe(CARD_MIME);
    expect(contents[0]!.text).toContain('>Одобрить</button>');
    // Рамка чата закрыта от сети: страница ничего снаружи не грузит.
    expect(contents[0]!.text).not.toMatch(/https?:|src=|fetch\(/);
  });

  it('окна нет — ссылка на сайт с причиной: программа без формы, свой компьютер, много строк', async () => {
    const program = 'не умеет показывать кнопки';
    await onSite(program, { caps: {} });
    await onSite(program, { caps: { elicitation: { url: {} } } });
    await onSite('Больше 20 строк', { tasks: 21 });
    const hosts = (host: string) => admin().update(schema.aiConnections).set({ host });
    await hosts('localhost');
    try {
      await onSite(program);
      await onSite(program, { name: 'claude-code' });
    } finally {
      await hosts('claude.ai');
    }
    const long = 'Очень подробное описание. '.repeat(20);
    const many = (n: number) => ({
      tasks: Array.from({ length: n }, () => ({
        title: 'Дело',
        due: '2026-10-23',
        description: long,
      })),
    });
    await onSite('не помещается', { input: many(2) });
    // Карточка прокручивается: длинные строки в ней с галочками, записана только отмеченная.
    const { card, ids } = await carded('propose_tasks', many(2));
    expect(card.whole).toBe(false);
    for (const r of card.rows) expect(r.text).toContain(long.trim());
    expect(text({ result: await press(card.key, 'accept', [ids[0]!]) })).toContain('строк: 1 из 2');
    // Одну длинную строку показывает сам текст окна целиком.
    expect((await shown(1, { input: many(1) })).message).toContain(long.trim());
    // Двадцать коротких строк проходят, если вместе не длиннее 1 500 знаков.
    await onSite('не помещается', { tasks: 20 });
    await shown(15);
  });

  it('на рабочем сайте окно без слова «ТЕСТ», на стенде — с ним и с названием сервера', async () => {
    const config = f.deps.config as { APP_ENV: string };
    const env = config.APP_ENV;
    try {
      config.APP_ENV = 'production';
      expect((await shown()).message).toMatch(/^Buhuchet\.kg: создать/);
      config.APP_ENV = 'staging';
      expect((await shown()).message).toMatch(/^ТЕСТ\. Buhuchet\.kg ТЕСТ: создать/);
    } finally {
      config.APP_ENV = env;
    }
  });

  it('владелец выключил одобрение в чате: окна нет, а открытое раньше ничего не пишет', async () => {
    const { state, lines } = await shown();
    await orgSet({ aiChat: false });
    try {
      await onSite('Владелец организации выключил одобрение в чате');
      const res = await answer(state, yes(lines.default));
      expect(res.result!.isError).toBe(true);
      expect(text(res)).toContain('Владелец организации выключил одобрение в чате');
    } finally {
      await orgSet({ aiChat: true });
    }
    expect(await titles()).toEqual([]);
  });

  it('данные контрагента: прежний телефон в чат не уходит, новый показан и записан', async () => {
    const edit = {
      tool: 'propose_contractor_edit',
      input: { rows: [{ inn: cp.inn, phone: '0555120304', contact: 'Айжан → Бег' }] },
    };
    const { state, message, lines } = await shown(0, edit);
    const said = [message, ...lines.items.anyOf.map((o) => o.title)].join('\n');
    expect(said.replace(/[ -]/g, '')).not.toContain('505890076');
    expect(said).toMatch(/ОсОО «Чат», Телефон: прежнее значение скрыто → \+996 ?555/);
    // Стрелку в данных за нашу не принять.
    expect(said).toMatch(/Контактное лицо: .+ → Айжан - Бег/);
    // Пока окно открыто, поле поправили: эта строка не записана с причиной, другая записана.
    const where = eq(schema.contractors.id, cp.id);
    await admin().update(schema.contractors).set({ contact: 'Другой' }).where(where);
    const done = text(await answer(state, yes(lines.default), edit));
    expect(done).toContain('записано строк: 1 из 2');
    expect(done).toContain('изменилось');
    const [row] = await admin().select().from(schema.contractors).where(where);
    expect(row).toMatchObject({ phone: '+996555120304', contact: 'Другой' });
  });

  it('«окей» показывает окно снова: последнее, по номеру, чужое и решённое — нет', async () => {
    const show = (no?: number, as = token) =>
      ({ tool: 'show_proposal', input: no ? { no } : {}, as }) as const;
    expect(text(await call({}, show()))).toContain('Ждущих предложений нет');
    await call({});
    const first = (await proposals())[0]!;
    (f.deps.clock as FixedClock).set('2026-10-18T04:05:00Z');
    await call({}, { input: { tasks: [{ title: 'Второе', due: '2026-10-23' }] } });
    expect((await shown(0, show())).lines.items.anyOf[0]!.title).toContain('Второе');

    const again = await shown(0, show(first.no));
    expect(again.lines.items.anyOf).toHaveLength(2);
    // Состояние окна действует только у своего инструмента.
    expect(text(await answer(again.state, yes(again.lines.default)))).toContain('/app?ai=');
    expect(await titles()).toEqual([]);
    const done = await answer(again.state, yes(again.lines.default), show(first.no));
    expect(text(done)).toContain('записано строк: 2 из 2');
    expect(await lastLog()).toMatchObject({ result: 'accepted_chat', section: 'tasks' });

    const over = `Предложения № ${first.no} среди ждущих нет`;
    expect(text(await call({}, show(first.no)))).toContain(over);
    const second = (await proposals()).find((p) => p.id !== first.id)!;
    expect(text(await call({}, show(second.no, other)))).toContain('среди ждущих нет');
    // Доступ к разделу закрыли после предложения — его строк ИИ больше не получает.
    await orgSet({ aiAccess: { all: { tasks: { r: false } } } });
    try {
      const closed = text(await call({}, show(second.no)));
      expect(closed).toContain('/app?ai=');
      expect(closed).not.toContain('Второе');
    } finally {
      await orgSet({ aiAccess: {} });
    }
    // Без окна — строки и ссылка на сайт.
    const site = text(await call({}, { ...show(second.no), caps: {} }));
    expect(site).toContain('Второе');
    expect(site).toContain('/app?ai=');
    expect(await lastLog()).toMatchObject({ tool: 'show_proposal', section: '', rows: 1 });
  });

  it.each([
    ['одобрили', 'accepted', ['Общее']],
    ['отказались', 'rejected', []],
  ] as const)('не показанная в окне строка ждёт: %s', async (_, state, written) => {
    const other = { inn: cp.inn, title: 'По контрагенту', due: '2026-10-23' };
    const tasks = { input: { tasks: [other, { title: 'Общее', due: '2026-10-23' }] } };
    await call({}, tasks);
    const owner = (login: string) =>
      admin()
        .update(schema.contractors)
        .set({ responsibleEmployeeId: f.people[login]!.employeeId })
        .where(eq(schema.contractors.id, cp.id));
    await owner('chief-a');
    const show = { tool: 'show_proposal', input: {} };
    let seen: Awaited<ReturnType<typeof shown>>;
    try {
      seen = await shown(0, show);
    } finally {
      await owner('acc-a');
    }
    expect(seen.lines.items.anyOf).toHaveLength(1);
    expect(seen.message).toContain('По контрагенту');
    const given = state === 'accepted' ? yes(seen.lines.default) : { action: 'decline' };
    const done = text(await answer(seen.state, given, show));
    if (state === 'rejected') expect(done).toContain('решают на сайте: 1');
    expect(await titles()).toEqual(written);
    expect((await proposals())[0]!.state).toBe('wait');
    const lines = await admin().select().from(schema.aiProposalLines);
    expect(lines.map((l) => l.state).sort()).toEqual([state, 'wait']);
  });

  it('администратор платформы: ответ на запрос — окном, справочник и статья — на сайте, есть свой выключатель', async () => {
    const reply = {
      as: boss,
      tool: 'admin_propose_reply',
      input: { id: requestId, text: 'Кнопка в карточке контрагента' },
    };
    const { state, message, lines } = await shown(0, reply);
    expect(message).toContain('ответить на запрос');
    expect(lines.items.anyOf[0]!.title).toContain('Кнопка в карточке контрагента');
    await admin().update(schema.aiPlatform).set({ chat: false });
    try {
      await onSite('Одобрение в чате выключено в «ИИ» → «Доступы»', reply);
      expect((await answer(state, yes(lines.default), reply)).result!.isError).toBe(true);
    } finally {
      await admin().update(schema.aiPlatform).set({ chat: true });
    }
    const done = await answer(state, yes(lines.default), reply);
    expect(text(done)).toContain('записано строк: 1 из 1');
    expect(await lastLog()).toMatchObject({ result: 'accepted_chat', section: 'reqs' });
    await onSite('Правку справочника одобряют только на сайте', {
      as: boss,
      tool: 'admin_propose_dictionary',
      input: {
        rows: [
          { dict: 'en_rates', code: 'ЕНС-01', field: 'explanation', value: 'Новое пояснение' },
        ],
      },
    });
    // Последнее ждущее — правка справочника: «окей» возвращает строки и ссылку, а не окно.
    await onSite('Правку справочника одобряют только на сайте', {
      as: boss,
      tool: 'admin_show_proposal',
      input: {},
    });
  });
});

it('у каждого вида предложения есть название и заголовок окна или причина решать на сайте', () => {
  const keys = new Set(Object.keys(UI_TEXTS));
  for (const kind of KINDS) {
    expect(keys, kind.code).toContain(kind.site ?? `ai.chat.do.${kind.code}`);
    expect(keys, kind.code).toContain(`ai.prop.kind.${kind.code}`);
    if (kind.cardFromCode) expect(keys, kind.code).toContain(kind.cardFromCode);
  }
});
