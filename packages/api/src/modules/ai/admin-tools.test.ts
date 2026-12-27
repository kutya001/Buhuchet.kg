import { createHash, randomBytes } from 'node:crypto';
import type { FixedClock } from '@buhuchet/adapters';
import {
  aiReportMonths,
  listAiUsers,
  kbArticles,
  schema,
  withOrgContext,
  withUserContext,
} from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { AI_CAST_DAY } from '@buhuchet/domain';
import { AiProposal } from '@buhuchet/shared';
import { desc, eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

/*
 * ИИ администратора платформы (версия 224, П6): учётные записи, организации, отчёты, шаблоны Витрины, правка
 * статьи, журнал Telegram и рассылка кнопкой в чате. Приёмка — пункты 11–15.
 */

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const MCP = 'http://localhost:3000/api/mcp';
const PHONE = '+996505890076';

interface Result {
  resultType?: string;
  requestState?: string;
  inputRequests?: {
    approve: {
      params: {
        message: string;
        requestedSchema: { properties: { lines: { default: string[] } } };
      };
    };
  };
  content?: { text: string }[];
  isError?: boolean;
}

describe.skipIf(!databaseAvailable())('ИИ администратора: функции версии 224', () => {
  let f: Fixture;
  let admin: string;
  let token: string;
  let second: string;
  let reportId: string;
  const db = () => f.t.admin.db;

  async function connect(clientId: string): Promise<string> {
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
    const yes = await apiRequest(f.app, 'POST', '/api/ai/consent', admin, { req, allow: true });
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

  /** Вызов функции; `form` — программа умеет окно, `reply` — ответ человека в этом окне. */
  async function call(
    name: string,
    input: object = {},
    o: {
      form?: boolean;
      /** Окна нет, но программа рисует карточки (MCP Apps). */
      card?: boolean;
      name?: string;
      reply?: { state: string; response: object };
      as?: string;
    } = {},
  ): Promise<Result> {
    await db().delete(schema.rateLimits);
    const res = await f.app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${o.as ?? token}`,
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': name,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name,
          arguments: input,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientInfo': { name: o.name ?? 'Claude', version: '1' },
            'io.modelcontextprotocol/clientCapabilities': {
              ...(o.form && { elicitation: { form: {} } }),
              ...(o.card && { extensions: { 'io.modelcontextprotocol/ui': {} } }),
            },
          },
          ...(o.reply && {
            requestState: o.reply.state,
            inputResponses: { approve: o.reply.response },
          }),
        },
      }),
    });
    const body = (await res.json()) as { result?: Result; error?: unknown };
    expect(body.error).toBeUndefined();
    return body.result!;
  }
  const textOf = (r: Result) => r.content![0]!.text;
  async function said(name: string, input: object = {}): Promise<string> {
    const r = await call(name, input);
    expect(r.isError, `${name}: ${textOf(r)}`).not.toBe(true);
    // Ключ словаря вместо текста — забытый перевод.
    expect(textOf(r), name).not.toMatch(/\b(ai|org|orgs|accounts|tgadm|dm)\.[a-z_]+\.[a-z_.]+\b/);
    expect(textOf(r), name).not.toMatch(/\{[а-яёa-z]+\}/i);
    return textOf(r);
  }
  async function refused(name: string, input: object, why: string) {
    const r = await call(name, input);
    expect(r.isError, textOf(r)).toBe(true);
    expect(textOf(r)).toContain(why);
    return textOf(r);
  }
  async function shown(name: string, input: object) {
    const r = await call(name, input, { form: true });
    expect(r.resultType, JSON.stringify(r)).toBe('input_required');
    const { message, requestedSchema } = r.inputRequests!.approve.params;
    return {
      state: r.requestState!,
      message,
      yes: { action: 'accept', content: { lines: requestedSchema.properties.lines.default } },
    };
  }
  const open = (access: Record<string, { r: boolean; w: boolean }>) =>
    db().update(schema.aiPlatform).set({ access, enabled: true, chat: true, fast: false });
  const lastLog = async () =>
    (await db().select().from(schema.aiLog).orderBy(desc(schema.aiLog.id)).limit(1))[0]!;
  const proposal = async () =>
    (await db().select().from(schema.aiProposals).orderBy(desc(schema.aiProposals.no)))[0]!;
  const card = async (id: string) =>
    AiProposal.parse(
      await (await apiRequest(f.app, 'GET', `/api/ai/proposals/${id}`, admin)).json(),
    );
  const accept = async (id: string) => {
    const lines = await db()
      .select({ id: schema.aiProposalLines.id })
      .from(schema.aiProposalLines)
      .where(eq(schema.aiProposalLines.proposalId, id));
    return apiRequest(f.app, 'POST', `/api/ai/proposals/${id}/accept`, admin, {
      lines: lines.map((l) => l.id),
    });
  };
  const outbox = () => db().select().from(schema.telegramOutbox);

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(db());
    admin = await signIn(f.app, 'platform-admin', TEST_PASSWORD);
    await db()
      .update(schema.organizations)
      .set({ isDemo: true })
      .where(eq(schema.organizations.id, f.b.orgId));
    const [cp] = await db()
      .insert(schema.contractors)
      .values({
        orgId: f.a.orgId,
        name: 'ОсОО «Свод»',
        inn: '01503199610111',
        phone: PHONE,
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-01-15',
        responsibleEmployeeId: f.people['acc-a']!.employeeId,
      })
      .returning({ id: schema.contractors.id });
    const [type] = await db().select().from(schema.reportTypes).limit(1);
    const report = (dueDate: string, period: string, status: 'todo' | 'submitted') => ({
      orgId: f.a.orgId,
      contractorId: cp!.id,
      reportTypeCode: type!.code,
      period: 'M',
      periodStart: `${period}-01`,
      dueBase: dueDate,
      dueDate,
      status,
      submittedOn: status === 'submitted' ? dueDate : null,
      act: 'both' as const,
    });
    const reports = await db()
      .insert(schema.reports)
      .values([
        report('2026-09-20', '2026-08', 'todo'),
        report('2026-09-21', '2026-07', 'submitted'),
        report('2026-10-25', '2026-09', 'todo'),
      ] as (typeof schema.reports.$inferInsert)[])
      .returning({ id: schema.reports.id });
    reportId = reports[0]!.id;
    await db()
      .insert(schema.telegramLinks)
      .values([
        { userId: f.a.ownerUserId, orgId: f.a.orgId, chatId: 7001, username: 'secret_nick' },
        { userId: f.people['acc-b']!.userId, orgId: f.b.orgId, chatId: 7002 },
      ]);
    const reg = await f.app.request('/api/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [CLAUDE], client_name: 'Claude' }),
    });
    const { client_id: clientId } = (await reg.json()) as { client_id: string };
    await db().update(schema.aiPlatform).set({ enabled: true });
    token = await connect(clientId);
    second = await connect(clientId);
  }, 120_000);

  beforeEach(async () => {
    (f.deps.clock as FixedClock).set('2026-10-18T04:00:00Z');
    await db().delete(schema.aiProposalLines);
    await db().delete(schema.aiProposals);
    await db().delete(schema.telegramOutbox);
    await db().delete(schema.aiLog);
    await open({});
  });

  afterAll(() => f?.t.drop());

  it('функции базы отвечают только администратору платформы', async () => {
    const range = { orgId: null, from: '2026-01-01', to: '2026-12-31', today: '2026-10-18' };
    const adminId = (await db().select().from(schema.users)).find((u) => u.isPlatformAdmin)!.id;
    const users = { filter: 'all' as const, limit: 50, offset: 0 };
    const seen = await withUserContext(f.deps.db, adminId, async (tx) => ({
      months: await aiReportMonths(tx, range),
      linked: (await listAiUsers(tx, users)).items.filter((x) => x.telegram).length,
    }));
    expect(seen.months).toMatchObject([
      { total: 1, done: 0, overdue: 0, noSum: 1 },
      { total: 2, done: 1, overdue: 1, noSum: 1 },
    ]);
    expect(seen.linked).toBe(2);

    const ctx = { orgId: f.a.orgId, userId: f.a.ownerUserId };
    const own = await withOrgContext(f.deps.db, ctx, async (tx) => ({
      months: await aiReportMonths(tx, range),
      telegram: [...(await tx.execute(sql`select * from app.admin_users_telegram()`))],
    }));
    expect(own).toEqual({ months: [], telegram: [] });
  });

  const NO_CONTACTS = { pii: { r: false, w: false } };
  /** Телефоны и имена в Telegram есть в ответе, но не в «Журнале ИИ». */
  const notLogged = async () =>
    expect(JSON.stringify(await lastLog())).not.toMatch(/505890076|505 89|secret_nick/);

  it('учётные записи: телефон и имя в Telegram видны, в журнале скрыты; выключатель скрывает и в ответе', async () => {
    const all = await said('admin_users');
    expect(all).toContain('acc-a');
    expect(all).not.toContain('platform-admin');
    const none = await said('admin_users', { filter: 'no_telegram', org: f.a.orgId });
    expect(none).toContain('acc-a');
    expect(none).not.toContain('owner-a');
    expect(none).not.toContain('acc-b');
    expect(await said('admin_users', { filter: 'blocked', q: 'acc-a' })).toContain(
      'Учётных записей не нашлось',
    );

    await db()
      .update(schema.employees)
      .set({ phone: PHONE })
      .where(eq(schema.employees.id, f.people['acc-a']!.employeeId));
    const people = [f.people['acc-a']!.userId, f.a.ownerUserId];
    const digits = (s: string) => s.replace(/[^\d|]/g, '');
    const list = await said('admin_users', { org: f.a.orgId });
    expect(digits(list)).toContain('505890076');
    expect(list).toContain('@secret_nick');
    await notLogged();
    // Телефон в самом условии в журнал тоже не попадает.
    await said('admin_users', { q: PHONE });
    await notLogged();
    const cards = [];
    for (const id of people) {
      cards.push(await said('admin_user', { id }));
      await notLogged();
    }
    expect(cards.every((c) => c.includes('Входы'))).toBe(true);
    expect(digits(cards[0]!)).toContain('505890076');
    expect(cards[1]).toContain('@secret_nick');
    expect(await lastLog()).toMatchObject({ section: 'users', result: 'answer' });

    await open(NO_CONTACTS);
    const hidden = [await said('admin_users', { org: f.a.orgId })];
    for (const id of people) hidden.push(await said('admin_user', { id }));
    for (const h of hidden) {
      expect(h).toContain('скрыто');
      expect(h).not.toContain('secret_nick');
      expect(digits(h)).not.toContain('505890076');
    }
  });

  it('карточка учётной записи: строки каждого списка', async () => {
    const id = f.people['acc-a']!.userId;
    const cps = await said('admin_user', { id, list: 'contractors' });
    expect(cps).toContain('ОсОО «Свод»');
    await db()
      .update(schema.reports)
      .set({ responsibleEmployeeId: f.people['acc-a']!.employeeId })
      .where(eq(schema.reports.id, reportId));
    const lists: Record<string, string> = {};
    for (const list of ['due', 'inWork', 'overdue', 'done']) {
      lists[list] = await said('admin_user', { id, list });
    }
    expect(lists.due).toContain('08.2026 | 20.09.2026');
    expect(lists.overdue).toContain('08.2026 | 20.09.2026');
    expect(lists.inWork).toContain(': 0.');
    expect(lists.done).toContain(': 0.');
    for (const list of ['kpi', 'articles', 'videos']) {
      expect(await said('admin_user', { id, list }), list).toContain(': 0.');
    }

    const [category] = await db().select().from(schema.taskCategories).limit(1);
    await db().insert(schema.tasks).values({
      orgId: f.a.orgId,
      title: 'Сверка с банком',
      categoryCode: category!.code,
      executorEmployeeId: f.people['acc-a']!.employeeId,
      authorEmployeeId: f.people['acc-a']!.employeeId,
      dueDate: '2026-09-30',
      confirm: false,
    });
    await db()
      .insert(schema.telegramOutbox)
      .values({
        orgId: f.a.orgId,
        userId: id,
        chatId: 7003,
        kind: 'reminders',
        text: 'Проверка',
        status: 'error',
        lastError: `chat ${PHONE} not found`,
        createdAt: f.deps.clock.now(),
      });
    expect(await said('admin_user', { id, list: 'tasks' })).toContain('| Сверка с банком |');
    const sent = await said('admin_user', { id, list: 'messages' });
    expect(sent).toContain(`chat ${PHONE} not found`);
    expect(await said('admin_failures', { days: 30 })).toContain(PHONE);
    await open(NO_CONTACTS);
    expect(await said('admin_failures', { days: 30 })).not.toContain('505890076');
    expect(await said('admin_user', { id, list: 'messages' })).toContain('chat скрыто not found');
    await db().delete(schema.telegramOutbox);
  });

  it('организация: каждая вкладка карточки отвечает; подписка закрыта — закрыта и вкладка', async () => {
    const parts: [string, string][] = [
      ['card', 'Владелец'],
      ['contractors', 'ОсОО «Свод»'],
      ['reports', reportId],
      ['staff', 'acc-a'],
      ['money', 'Плата за год'],
      ['settings', 'Роль'],
      ['files', 'Память'],
      ['subscription', 'Состояние'],
    ];
    for (const [part, expected] of parts) {
      const got = await said('admin_organization', { id: f.a.orgId, part });
      expect(got.toLowerCase(), part).toContain(expected.toLowerCase());
    }
    const actor = { actorName: 'Проверяющий', orgId: f.a.orgId };
    await db()
      .insert(schema.auditLog)
      .values([
        {
          ...actor,
          entity: 'organization',
          entityId: f.a.orgId,
          action: 'update',
          changes: [
            { field: 'phone', from: PHONE, to: '+996700111222' },
            { field: 'name', from: 'Старая', to: 'Новая' },
          ],
        },
      ] as (typeof schema.auditLog.$inferInsert)[]);
    await db()
      .update(schema.organizations)
      .set({ phone: PHONE, email: 'firm@example.kg', address: 'г. Бишкек' })
      .where(eq(schema.organizations.id, f.a.orgId));
    const main = await said('admin_organization', { id: f.a.orgId });
    expect(main.replace(/\D/g, '')).toContain('505890076');
    expect(main).toContain('firm@example.kg');
    expect(main).toContain('г. Бишкек');
    expect(JSON.stringify(await lastLog())).not.toContain('firm@example.kg');
    await notLogged();
    expect(await said('admin_organization', { id: f.a.orgId, part: 'staff' })).toContain(
      '@secret_nick',
    );
    await notLogged();
    await open(NO_CONTACTS);
    expect(await said('admin_organization', { id: f.a.orgId })).not.toContain('firm@example.kg');
    expect(await said('admin_organization', { id: f.a.orgId, part: 'staff' })).not.toContain(
      'secret_nick',
    );
    await open({});
    const history = await said('admin_organization', { id: f.a.orgId, part: 'history' });
    expect(history).toContain('Старая → Новая');
    expect(history).not.toMatch(/505890076|700111222/);
    await open({ subs: { r: false, w: false } });
    await refused('admin_organization', { id: f.a.orgId, part: 'subscription' }, 'Подписки');
  });

  it('отчёты: свод по месяцам и один отчёт целиком; чужая пара кодов — отказ', async () => {
    const months = await said('admin_report_months', { org: f.a.orgId });
    expect(months).toContain('| сентябрь 2026 | 2 | 1 | 1 | 1 |');
    expect(await said('admin_report_months', { org: f.b.orgId })).toContain('отчётов');
    await refused('admin_report_months', { from: '2026-05', to: '2026-01' }, 'Месяцы');
    const one = await said('admin_report', { org: f.a.orgId, id: reportId });
    expect(one).toContain('ОсОО «Свод»');
    expect(one).toContain('20.09.2026');
    expect((await call('admin_report', { org: f.b.orgId, id: reportId })).isError).toBe(true);
  });

  it('разделы с изменениями сначала закрыты: шаблоны, статьи и рассылка — отказ с причиной', async () => {
    const [art] = await kbArticles(db());
    await refused('admin_propose_mailing', { to: 'all', text: 'Текст' }, 'закрыты изменения');
    await refused(
      'admin_propose_article_edit',
      { id: art!.id, edits: [{ was: 'а', to: 'б' }] },
      'закрыты изменения',
    );
    await refused('admin_propose_template', TEMPLATE, 'закрыты изменения');
    // «Правка статей» и «Рассылка» — свои строки: «Материалы» и «Telegram» их не открывают.
    await open({ kb: { r: true, w: true }, tg: { r: true, w: true } });
    await refused('admin_propose_mailing', { to: 'all', text: 'Текст' }, 'закрыты изменения');
    // «Читать» выключено — закрыто и чтение.
    await open({ tg: { r: false, w: false }, users: { r: false, w: false } });
    await refused('admin_telegram_log', {}, 'Telegram');
    await refused('admin_users', {}, 'Учётные записи');
    expect(await db().select().from(schema.aiProposals)).toEqual([]);
  });

  const TEMPLATE = {
    name: 'Контрагенты по названию',
    code: 'ai-cps',
    description: 'Все контрагенты организации',
    module: 'cps',
    query: 'select c.id as contractor_id, c.name as cp from contractors c order by c.name',
    columns: [
      { code: 'contractor_id', name: 'Код', type: 'cp' },
      { code: 'cp', name: 'Контрагент', type: 'text' },
    ],
  };
  const templates = () =>
    db().select().from(schema.dmTemplates).where(eq(schema.dmTemplates.code, TEMPLATE.code));

  it('шаблон Витрины: проверен на демо, в окне весь запрос, записан черновиком; правка черновика не затирает чужую', async () => {
    await open({ dm: { r: true, w: true } });
    await refused(
      'admin_propose_template',
      { ...TEMPLATE, query: 'delete from contractors' },
      'Запрос не прошёл проверку',
    );
    const win = await shown('admin_propose_template', TEMPLATE);
    expect(win.message).toContain(TEMPLATE.query);
    expect(win.message).toContain('Контрагенты по названию');
    expect(await templates()).toEqual([]);
    const done = await call('admin_propose_template', TEMPLATE, {
      form: true,
      reply: { state: win.state, response: win.yes },
    });
    expect(done.isError, textOf(done)).not.toBe(true);
    const [tpl] = await templates();
    expect(tpl).toMatchObject({ audience: 'org', state: 'draft' });
    expect(await said('admin_templates', { q: TEMPLATE.code })).toContain('Черновик');
    expect(await said('admin_template', { id: tpl!.id })).toContain(TEMPLATE.query);
    // Код занят — второй такой же не создать.
    await refused('admin_propose_template', TEMPLATE, 'код');

    const edit = { ...TEMPLATE, id: tpl!.id, name: 'Новое название' };
    const again = await shown('admin_propose_template', edit);
    await db()
      .update(schema.dmTemplates)
      .set({ version: tpl!.version + 1 })
      .where(eq(schema.dmTemplates.id, tpl!.id));
    expect(again.message).toContain('Новое название');
    // Черновик успели поправить на сайте — правка ИИ его не затирает.
    await call('admin_propose_template', edit, {
      form: true,
      reply: { state: again.state, response: again.yes },
    });
    expect((await templates())[0]!.name).toBe(TEMPLATE.name);

    // Организации черновика не видят.
    const owner = await signIn(f.app, 'owner-a', TEST_PASSWORD);
    const seen = await apiRequest(f.app, 'GET', '/api/dm/output', owner);
    expect(seen.status, await seen.clone().text()).toBe(200);
    expect(await seen.text()).not.toContain(TEMPLATE.code);
  });

  /** Нажать «Одобрить» в окне чата. */
  async function approve(name: string, input: object) {
    const win = await shown(name, input);
    const done = await call(name, input, {
      form: true,
      reply: { state: win.state, response: win.yes },
    });
    expect(done.isError, textOf(done)).not.toBe(true);
    return win.message;
  }
  const template = async (id: string) =>
    (await db().select().from(schema.dmTemplates).where(eq(schema.dmTemplates.id, id)))[0]!;
  const querySaved = async (id: string) =>
    (
      await db().select().from(schema.dmTemplateSql).where(eq(schema.dmTemplateSql.templateId, id))
    )[0]!.query;
  /** Свой шаблон, записанный мимо ИИ. */
  async function ownTemplate(code: string, over: Partial<typeof schema.dmTemplates.$inferInsert>) {
    const [tpl] = await db()
      .insert(schema.dmTemplates)
      .values({
        code,
        name: `Свой ${code}`,
        audience: 'org',
        module: 'cps',
        state: 'published',
        columns: [
          { code: 'contractor_id', name: 'Код', type: 'cp', total: false, contractor: true },
          { code: 'cp', name: 'Контрагент', type: 'text', total: false, contractor: false },
          { code: 'n', name: 'Сколько', type: 'num', total: true, contractor: false },
        ],
        ...over,
      } as typeof schema.dmTemplates.$inferInsert)
      .returning();
    await db().insert(schema.dmTemplateSql).values({
      templateId: tpl!.id,
      query: 'select c.id as contractor_id, c.name as cp, 1 as n from contractors c',
      checkedAt: new Date(),
    });
    return tpl!;
  }
  const restore = (id: string) =>
    apiRequest(f.app, 'POST', `/api/ai/proposals/${id}/restore`, admin);

  it('опубликованный шаблон: «Делать сразу» не действует, действует сразу после «Одобрить», прежний возвращается', async () => {
    await open({ dm: { r: true, w: true } });
    await db().update(schema.aiPlatform).set({ fast: true });
    const tpl = await ownTemplate('live-a', { needPermission: 'fee' });
    const query =
      "select c.id as contractor_id, c.name as cp from contractors c where :m::text <> ''";
    const input = {
      id: tpl.id,
      query,
      params: [{ code: 'm', name: 'Месяц', type: 'month', required: true }],
    };
    const told = await said('admin_propose_template', input);
    // Кого заденет: пользуются, пропал столбец, появился обязательный параметр.
    expect(told).toContain('Организаций пользуется: 0');
    expect(told).toContain('пропадёт столбец «Сколько»');
    expect(told).toContain('новый обязательный параметр: «Месяц»');
    expect(told).toContain('важное действие');
    expect((await template(tpl.id)).version).toBe(tpl.version);
    const { id } = await proposal();
    expect((await card(id)).lines[0]!.cells[2]).toContain('Сколько');

    expect((await accept(id)).status).toBe(200);
    // О чём ИИ не сказал, осталось: право, название, доступ, состояние.
    expect(await template(tpl.id)).toMatchObject({
      state: 'published',
      name: tpl.name,
      needPermission: 'fee',
      access: 'all',
    });
    expect(await querySaved(tpl.id)).toBe(query);
    const done = await card(id);
    expect(done.restore).toBe(true);
    expect(done.lines[0]!.open).toEqual({ k: 'nav', id: `dm/tpl?tpl=${tpl.id}` });

    const back = await restore(id);
    expect(back.status, await back.clone().text()).toBe(200);
    expect(await querySaved(tpl.id)).toContain('1 as n');
    expect((await template(tpl.id)).columns).toEqual(tpl.columns);
    expect((await restore(id)).status).toBe(409);
    expect((await card(id)).restore).toBe(false);
  });

  it('правка опубликованного: о чём ИИ не сказал — прежнее; без перемен предложения нет', async () => {
    await open({ dm: { r: true, w: true } });
    const params = [{ code: 'm', name: 'Месяц', type: 'month', required: true, default: 'month' }];
    const tpl = await ownTemplate('live-d', {
      params: params as never,
      access: 'selected',
    });
    await db().insert(schema.dmTemplateOrgs).values({ templateId: tpl.id, orgId: f.a.orgId });
    const query =
      "select c.id as contractor_id, c.name as cp, 1 as n from contractors c where :m::text <> ''";
    await db()
      .update(schema.dmTemplateSql)
      .set({ query })
      .where(eq(schema.dmTemplateSql.templateId, tpl.id));
    expect(await said('admin_propose_template', { id: tpl.id })).toContain('Предлагать нечего');
    const seen = await said('admin_template', { id: tpl.id });
    expect(seen).toContain('n (Сколько, num, итог)');
    expect(seen).toContain('обязательный, по умолчанию month');

    const text = await approve('admin_propose_template', {
      id: tpl.id,
      columns: [{ code: 'n', name: 'Число', type: 'num' }],
      params: [{ code: 'm', name: 'За месяц', type: 'month' }],
    });
    expect(text).toContain('Число (Число, итог)');
    const orgs = () =>
      db()
        .select({ id: schema.dmTemplateOrgs.orgId })
        .from(schema.dmTemplateOrgs)
        .where(eq(schema.dmTemplateOrgs.templateId, tpl.id));
    const now = await template(tpl.id);
    expect(now.params).toEqual([{ ...params[0], name: 'За месяц' }]);
    expect(now.columns).toContainEqual(
      expect.objectContaining({ code: 'n', name: 'Число', total: true }),
    );
    expect(now.access).toBe('selected');
    expect(await orgs()).toEqual([{ id: f.a.orgId }]);
    expect((await restore((await proposal()).id)).status).toBe(200);
    expect(await template(tpl.id)).toMatchObject({ params, access: 'selected' });
    expect(await orgs()).toEqual([{ id: f.a.orgId }]);

    // Умолчание убрали — прежние подключения без параметра не сработают.
    expect(
      await said('admin_propose_template', {
        id: tpl.id,
        params: [{ code: 'm', name: 'Месяц', type: 'month', default: null }],
      }),
    ).toContain('новый обязательный параметр: «Месяц»');
  });

  it('правка опубликованного: предупреждает о круге видящих, подключениях, параметре и дашборде', async () => {
    await open({ dm: { r: true, w: true }, dash: { r: true, w: true } });
    const tpl = await ownTemplate('live-e', { needPermission: 'fee' });
    await db()
      .update(schema.orgSettings)
      .set({ extApi: true })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    await db()
      .insert(schema.dmTokens)
      .values({
        orgId: f.a.orgId,
        templateId: tpl.id,
        name: 'Excel',
        tokenHash: 'a'.repeat(64),
        prefix: 'bk_test1',
        createdBy: (await db().select().from(schema.users).limit(1))[0]!.id,
        expiresAt: new Date(Date.now() + 5e9),
      } as never);
    await approve('admin_propose_dashboard', {
      id: tpl.id,
      add: [{ kind: 'card', title: 'Всего' }],
    });
    await approve('admin_propose_dashboard_publish', { id: tpl.id });
    const pub = (await proposal()).id;
    await approve('admin_propose_dashboard', { id: tpl.id, add: [{ kind: 'card' }] });
    await approve('admin_propose_dashboard_publish', { id: tpl.id });
    const second = (await proposal()).id;
    // Дашборд опубликовали ещё раз — прежнюю публикацию уже не возвращают.
    expect((await restore(pub)).status).toBe(409);
    await approve('admin_propose_dashboard', {
      id: tpl.id,
      pages: [{ was: 'Страница 1', to: 'Сводка' }],
    });

    const text = await approve('admin_propose_template', {
      id: tpl.id,
      module: 'staff',
      fee: false,
      query: 'select c.name as cp from contractors c',
    });
    expect(text).toContain('Организаций пользуется: 1, подключений Excel и других программ: 1');
    expect(text).toContain('пропадёт столбец «Сколько»');
    expect(text).not.toContain('столбец «Код»');
    expect(text).toContain('открыты все контрагенты');
    expect(text).toContain('у кого нет права «Видеть плату');
    expect(text).toContain('с «Контрагенты» на «Сотрудники»');
    expect(text).toContain('Элементы дашборда без этого столбца: «Всего»');

    // Столбца больше нет: черновик не публикуется, пока элемент не убрали, прежний вид не возвращается.
    await refused('admin_propose_dashboard_publish', { id: tpl.id }, 'Дашборд не');
    await refused(
      'admin_propose_dashboard',
      { id: tpl.id, pages: [{ was: 'Сводка', to: 'Итоги' }] },
      'которых в шаблоне уже нет',
    );
    expect((await restore(second)).status).toBe(409);
  });

  it('отключённый шаблон остаётся отключённым; пропавший параметр назван', async () => {
    await open({ dm: { r: true, w: true } });
    const tpl = await ownTemplate('off-a', {
      state: 'off',
      params: [
        { code: 'm', name: 'Месяц', type: 'month', required: false, default: null },
      ] as never,
    });
    const text = await approve('admin_propose_template', { id: tpl.id, name: 'Другое имя' });
    expect(text).toContain('останется отключённым');
    expect(text).toContain('параметр «Месяц»');
    expect(text).not.toContain('увидят сразу');
    expect(await template(tpl.id)).toMatchObject({ state: 'off', name: 'Другое имя' });
    expect((await card((await proposal()).id)).restore).toBe(true);
  });

  it('вид черновика с выбранными организациями не меняется; «Кто увидит» называет их число', async () => {
    await open({ dm: { r: true, w: true } });
    const tpl = await ownTemplate('pub-c', { state: 'draft', access: 'selected' });
    await db().insert(schema.dmTemplateOrgs).values({ templateId: tpl.id, orgId: f.a.orgId });
    await refused(
      'admin_propose_template',
      { id: tpl.id, audience: 'admin' },
      'открыт выбранным организациям',
    );
    expect(await approve('admin_propose_template_publish', { id: tpl.id })).toContain(
      'Кто увидит: выбранные организации: 1',
    );
  });

  it('программа с именем Claude Code: публикация и правка опубликованного — только на сайте, черновик — окном', async () => {
    await open({ dm: { r: true, w: true } });
    const live = await ownTemplate('code-a', {});
    const draft = await ownTemplate('code-b', { state: 'draft' });
    const code = { form: true, name: 'claude-code' };
    for (const [tool, input] of [
      ['admin_propose_template', { id: live.id, name: 'Другое' }],
      ['admin_propose_template_publish', { id: draft.id }],
    ] as const) {
      const res = await call(tool, input, code);
      expect(res).not.toHaveProperty('inputRequests');
      expect(textOf(res)).toContain('одобряют на сайте');
    }
    const res = await call('admin_propose_template', { id: draft.id, name: 'Другое' }, code);
    expect(res).toHaveProperty('inputRequests');
  });

  it('опубликованный шаблон: код и вид не меняются, поправленный на сайте не затирается и не возвращается', async () => {
    await open({ dm: { r: true, w: true } });
    const tpl = await ownTemplate('live-b', {});
    await refused('admin_propose_template', { id: tpl.id, code: 'live-c' }, 'код не меняется');
    await refused('admin_propose_template', { id: tpl.id, audience: 'admin' }, 'вид не меняется');
    await refused('admin_propose_template', { name: 'Без остального' }, 'code, query, module');
    await said('admin_propose_template', { id: tpl.id, name: 'Первое' });
    const late = (await proposal()).id;
    await approve('admin_propose_template', { id: tpl.id, name: 'Второе' });
    const done = (await proposal()).id;
    expect(await (await accept(late)).text()).toContain('изменилось');
    expect((await template(tpl.id)).name).toBe('Второе');
    await db()
      .update(schema.dmTemplates)
      .set({ name: 'С сайта' })
      .where(eq(schema.dmTemplates.id, tpl.id));
    expect((await card(done)).restore).toBe(false);
    expect((await restore(done)).status).toBe(409);
    expect((await template(tpl.id)).name).toBe('С сайта');
  });

  it('неработающий шаблон после проверенной правки снова открыт; возвращать не к чему', async () => {
    await open({ dm: { r: true, w: true } });
    const tpl = await ownTemplate('broken-a', { state: 'broken' });
    const text = await approve('admin_propose_template', { id: tpl.id, name: 'Починен' });
    expect(text).toContain('не работает');
    expect((await template(tpl.id)).state).toBe('published');
    expect((await card((await proposal()).id)).restore).toBe(false);
  });

  it('готовый шаблон остаётся прежним: правка ложится в копию со своим кодом', async () => {
    await open({ dm: { r: true, w: true } });
    const src = await ownTemplate('ready-a', { builtin: true });
    const text = await approve('admin_propose_template', { id: src.id, description: 'Моя копия' });
    expect(text).toContain('не меняется');
    expect(await template(src.id)).toMatchObject({ version: src.version, description: null });
    const [copy] = await db()
      .select()
      .from(schema.dmTemplates)
      .where(eq(schema.dmTemplates.copiedFrom, src.id));
    expect(copy).toMatchObject({ state: 'draft', builtin: false, description: 'Моя копия' });
    expect(copy!.code).not.toBe(src.code);
    expect(copy!.name).toContain('(копия)');
  });

  it('шаблон для администратора: по всем организациям, без модуля; строк ИИ не получает', async () => {
    await open({ dm: { r: true, w: true } });
    const text = await approve('admin_propose_template', {
      name: 'Все фирмы',
      code: 'all-orgs',
      audience: 'admin',
      query: 'select name as org from organizations',
    });
    expect(text).toContain('Для администратора');
    for (const x of ['Организация А', 'Организация Б', 'строк ']) expect(text).not.toContain(x);
    // Ошибка из-за значения в строке цитирует его: ИИ получает только код, ошибка текста — словами.
    const leak = { name: 'Имена', code: 'leak', audience: 'admin' };
    const query = "select cast(string_agg(name, ';') as int) as n from organizations";
    const told = await refused('admin_propose_template', { ...leak, query }, 'ошибка базы 22P02');
    expect(told).not.toContain('Организация');
    expect(JSON.stringify(await lastLog())).not.toContain('Организация А');
    const cast = { ...leak, query: 'select name::regclass::text as n from organizations' };
    expect(await refused('admin_propose_template', cast, 'ошибка базы 42')).not.toContain('Органи');
    await refused(
      'admin_propose_template',
      { ...leak, query: 'select нет from organizations' },
      'нет',
    );
    const [tpl] = await db()
      .select()
      .from(schema.dmTemplates)
      .where(eq(schema.dmTemplates.code, 'all-orgs'));
    expect(tpl).toMatchObject({ audience: 'admin', module: null, state: 'draft' });
  });

  it('публикация шаблона: всегда ждёт кнопки, называет, кто увидит, и запрос; второй раз не публикуется', async () => {
    await open({ dm: { r: true, w: true } });
    await db().update(schema.aiPlatform).set({ fast: true });
    const tpl = await ownTemplate('pub-a', { state: 'draft' });
    await said('admin_propose_template_publish', { id: tpl.id });
    expect((await template(tpl.id)).state).toBe('draft');
    const late = (await proposal()).id;
    const text = await approve('admin_propose_template_publish', { id: tpl.id });
    expect(text).toContain('Кто увидит: все организации');
    expect(text).toContain('1 as n');
    expect((await template(tpl.id)).state).toBe('published');
    await refused('admin_propose_template_publish', { id: tpl.id }, 'Опубликован');
    expect(await (await accept(late)).text()).toContain('Опубликован');
    // Черновик с неверным запросом не публикуется.
    const bad = await ownTemplate('pub-b', { state: 'draft' });
    await db()
      .update(schema.dmTemplateSql)
      .set({ query: 'select нет from contractors' })
      .where(eq(schema.dmTemplateSql.templateId, bad.id));
    await refused('admin_propose_template_publish', { id: bad.id }, 'не прошёл проверку');
  });

  const dashOf = async (id: string) => {
    const by = <T extends typeof schema.dmDashboards | typeof schema.dmDashboardDrafts>(x: T) =>
      eq(x.templateId, id);
    const [pub] = await db().select().from(schema.dmDashboards).where(by(schema.dmDashboards));
    const [draft] = await db()
      .select()
      .from(schema.dmDashboardDrafts)
      .where(by(schema.dmDashboardDrafts));
    type Body = { pages: { n: string; items: { id: string; k: string; ttl?: string }[] }[] };
    return {
      number: pub?.number ?? 0,
      body: pub?.body as Body | undefined,
      draft: draft?.body as Body | undefined,
    };
  };

  it('дашборд: собран черновиком, опубликован отдельной кнопкой, правка по номерам, прежний возвращается', async () => {
    await open({ dash: { r: true, w: true } });
    const tpl = await ownTemplate('dash-a', {});
    const { id } = tpl;
    expect(await said('admin_dashboard', { id })).toContain('n (Сколько, num)');
    await refused('admin_propose_dashboard_publish', { id }, 'Черновика дашборда нет');
    const made = await approve('admin_propose_dashboard', {
      id,
      add: [
        { kind: 'card', title: 'Всего' },
        { kind: 'bar', axis: 'cp' },
      ],
    });
    expect(made).toContain('Добавлено. Страница 1: Карточка «Всего»: сумма: Сколько');
    const first = await dashOf(id);
    expect(first).toMatchObject({ number: 0, body: undefined });
    const [one, two] = first.draft!.pages[0]!.items;
    expect(await said('admin_dashboard', { id })).toContain(one!.id);

    expect(await approve('admin_propose_dashboard_publish', { id })).toContain('Версия: 1');
    expect(await dashOf(id)).toMatchObject({ number: 1, draft: undefined });
    expect((await card((await proposal()).id)).restore).toBe(false);

    const edit = {
      id,
      change: [{ id: one!.id, title: 'Итого' }],
      remove: [two!.id],
    };
    const changed = await approve('admin_propose_dashboard', edit);
    expect(changed).toContain('Изменено. Страница 1: Карточка «Итого»');
    expect(changed).toContain('Убрано.');
    // До публикации все видят прежний.
    expect((await dashOf(id)).body!.pages[0]!.items).toHaveLength(2);
    await approve('admin_propose_dashboard_publish', { id });
    const pub = (await proposal()).id;
    expect((await dashOf(id)).body!.pages[0]!.items).toMatchObject([{ ttl: 'Итого' }]);

    // Начатый после публикации черновик «Вернуть» не стирает.
    await approve('admin_propose_dashboard', { id, add: [{ kind: 'table' }] });
    expect((await card(pub)).restore).toBe(true);
    const back = await restore(pub);
    expect(back.status, await back.clone().text()).toBe(200);
    const last = await dashOf(id);
    expect(last.number).toBe(3);
    expect(last.body!.pages[0]!.items.map((i) => i.id)).toEqual([one!.id, two!.id]);
    expect(last.draft!.pages[0]!.items.map((i) => i.k)).toEqual(['card', 'table']);
    expect((await restore(pub)).status).toBe(409);
  });

  it('дашборд: чужая правка не затирается, готовый шаблон и закрытый доступ — отказ, поля проверяются', async () => {
    const { id } = await ownTemplate('dash-b', {});
    const add = { id, add: [{ kind: 'card' }] };
    await refused('admin_propose_dashboard', add, 'закрыты изменения');
    await open({ dash: { r: false, w: true } });
    await refused('admin_dashboard', { id }, 'Дашборды');
    await open({ dash: { r: true, w: true } });
    await refused(
      'admin_propose_dashboard',
      { id, add: [{ kind: 'card', values: [{ field: 'cp', how: 'sum' }] }] },
      '«Контрагент» — не число',
    );
    await refused('admin_propose_dashboard', { id, remove: ['нет'] }, 'Элемента «нет»');
    const ready = await ownTemplate('dash-c', { builtin: true });
    await refused('admin_propose_dashboard', { ...add, id: ready.id }, 'сделайте его копию');

    await said('admin_propose_dashboard', add);
    const late = (await proposal()).id;
    await approve('admin_propose_dashboard', { id, add: [{ kind: 'table' }] });
    expect(await (await accept(late)).text()).toContain('изменилось');
    expect((await dashOf(id)).draft!.pages[0]!.items.map((i) => i.k)).toEqual(['table']);

    // Черновик отменили и начали заново: номер правки снова первый, но это уже другой черновик.
    await said('admin_propose_dashboard_publish', { id });
    const stale = (await proposal()).id;
    await db().delete(schema.dmDashboardDrafts).where(eq(schema.dmDashboardDrafts.templateId, id));
    await approve('admin_propose_dashboard', { id, add: [{ kind: 'pie' }] });
    expect(await (await accept(stale)).text()).toContain('изменилось');
    expect((await dashOf(id)).number).toBe(0);
    // «Делать сразу»: черновик пишется, публикация всё равно ждёт.
    await db().update(schema.aiPlatform).set({ fast: true });
    await said('admin_propose_dashboard', { id, add: [{ kind: 'card' }] });
    expect((await dashOf(id)).draft!.pages[0]!.items).toHaveLength(2);
    await said('admin_propose_dashboard_publish', { id });
    expect((await dashOf(id)).number).toBe(0);
  });

  it('статья: до «Принять» текст прежний, есть готовый вид; потом прежний текст можно вернуть', async () => {
    await open({ kb: { r: true, w: true }, arts: { r: false, w: true } });
    const art = (await kbArticles(db())).find((a) => /<p>[^<]{20,}<\/p>/.test(a.html))!;
    const html = async () => (await kbArticles(db())).find((a) => a.id === art.id)!.html;
    const was = /<p>[^<]{20,}<\/p>/.exec(art.html)![0];
    expect(await said('admin_article', { id: art.id })).toContain(was);
    const input = { id: art.id, edits: [{ was, to: '<p>Новый абзац от ИИ</p>' }] };
    // Программа умеет окно, но статью одобряют на сайте.
    const asked = await call('admin_propose_article_edit', input, { form: true });
    expect(asked.resultType).not.toBe('input_required');
    expect(textOf(asked)).toContain('/app?ai=');
    expect(await html()).toBe(art.html);

    const { id } = await proposal();
    const before = await card(id);
    expect(before.restore).toBe(false);
    expect(JSON.stringify(before.preview)).toContain('Новый абзац от ИИ');
    const back = () => apiRequest(f.app, 'POST', `/api/ai/proposals/${id}/restore`, admin);
    expect((await back()).status).toBe(409);
    expect((await accept(id)).status).toBe(200);
    expect(await html()).toBe(art.html.replace(was, '<p>Новый абзац от ИИ</p>'));
    expect((await card(id)).restore).toBe(true);
    // Чужой человек вернуть не может.
    const owner = await signIn(f.app, 'owner-a', TEST_PASSWORD);
    expect((await apiRequest(f.app, 'POST', `/api/ai/proposals/${id}/restore`, owner)).status).toBe(
      404,
    );
    const res = await back();
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await html()).toBe(art.html);
    expect((await card(id)).restore).toBe(false);
    expect((await back()).status).toBe(409);
  });

  it('статья: из двух кусков приняли оба — «Вернуть» возвращает исходный текст; приняли один — второй прежний', async () => {
    await open({ arts: { r: false, w: true } });
    const all = await kbArticles(db());
    const parts = (html: string) => html.match(/<(p|li)>[^<]{20,}<\/\1>/g) ?? [];
    const art = all.find((a) => new Set(parts(a.html)).size >= 2)!;
    const [one, two] = [...new Set(parts(art.html))] as [string, string];
    const html = async () => (await kbArticles(db())).find((a) => a.id === art.id)!.html;
    const propose = async () => {
      await said('admin_propose_article_edit', {
        id: art.id,
        edits: [
          { was: one, to: '<p>Первый новый</p>' },
          { was: two, to: '<p>Второй новый</p>' },
        ],
      });
      return (await proposal()).id;
    };
    const both = await propose();
    expect((await accept(both)).status).toBe(200);
    expect(await html()).toContain('Первый новый');
    expect(await html()).toContain('Второй новый');
    const back = await apiRequest(f.app, 'POST', `/api/ai/proposals/${both}/restore`, admin);
    expect(back.status, await back.clone().text()).toBe(200);
    expect(await html()).toBe(art.html);

    const part = await propose();
    const line = (await card(part)).lines[1]!.id;
    const res = await apiRequest(f.app, 'POST', `/api/ai/proposals/${part}/accept`, admin, {
      lines: [line],
    });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await html()).toBe(art.html.replace(two, '<p>Второй новый</p>'));
  });

  it('статья: нет куска, кусок не один, статью поправили после предложения', async () => {
    await open({ arts: { r: false, w: true } });
    const art = (await kbArticles(db())).find((a) => /<p>[^<]{20,}<\/p>/.test(a.html))!;
    const was = /<p>[^<]{20,}<\/p>/.exec(art.html)![0];
    const none = await call('admin_propose_article_edit', {
      id: art.id,
      edits: [
        { was: '<p>Такого нет</p>', to: 'х' },
        { was: 'а', to: 'х' },
      ],
    });
    expect(textOf(none)).toContain('такого куска в статье нет');
    expect(textOf(none)).toContain('встречается несколько раз');
    expect(await db().select().from(schema.aiProposals)).toEqual([]);

    await said('admin_propose_article_edit', { id: art.id, edits: [{ was, to: '<p>Другое</p>' }] });
    const late = (await proposal()).id;
    await said('admin_propose_article_edit', { id: art.id, edits: [{ was, to: '<p>Первое</p>' }] });
    expect((await accept((await proposal()).id)).status).toBe(200);
    // Статью поправили после предложения: оно её не затирает.
    const over = await accept(late);
    expect(await over.text()).toContain('изменилось');
    const now = (await kbArticles(db())).find((a) => a.id === art.id)!.html;
    expect(now).toBe(art.html.replace(was, '<p>Первое</p>'));
  });

  it('прежняя заметка к заявке: телефон в ней виден только с доступом «Телефоны и почта»', async () => {
    const [lead] = await db()
      .insert(schema.platformLeads)
      .values({
        name: 'Айбек',
        phone: '+996555000111',
        firm: 'Тест',
        size: '1',
        adminNote: `Перезвонить ${PHONE}`,
      })
      .returning();
    const input = { id: lead!.id, note: 'Перезвонили' };
    expect(await said('admin_propose_lead_note', input)).toContain(PHONE);
    await open({ pii: { r: false, w: false } });
    const hidden = await said('admin_propose_lead_note', input);
    expect(hidden).toContain('Перезвонить');
    expect(hidden).not.toContain(PHONE);
  });

  it('журнал Telegram: текст виден, код входа скрыт, в журнал ИИ переписка не попадает', async () => {
    const at = new Date('2026-10-18T03:00:00Z');
    const row = (kind: string, text: string | null, over = {}) => ({
      kind,
      text,
      chatId: 7001,
      userId: f.a.ownerUserId,
      orgId: f.a.orgId,
      createdAt: at,
      sentAt: at,
      status: 'sent',
      ...over,
    });
    await db()
      .insert(schema.telegramOutbox)
      .values([
        row('broadcast', `Сдайте отчёт, вопросы по ${PHONE}`),
        row('broadcast', 'Ваш пароль: 771199'),
        row('code', null),
      ] as (typeof schema.telegramOutbox.$inferInsert)[]);
    const log = await said('admin_telegram_log', { days: '30' });
    expect(log).toContain(`Сдайте отчёт, вопросы по ${PHONE}`);
    expect(log).toContain('Текст скрыт: похоже на код или пароль');
    expect(log).toContain('Текст скрыт: в сообщении код');
    expect(log).not.toContain('771199');
    const logged = await lastLog();
    expect(logged.section).toBe('tg');
    expect(JSON.stringify(logged)).not.toContain('Сдайте отчёт');
    await open(NO_CONTACTS);
    expect(await said('admin_telegram_log', { days: '30' })).toContain(
      'Сдайте отчёт, вопросы по скрыто',
    );
    await open({});
    expect(await said('admin_telegram_bot')).toContain('В очереди');
  });

  it('запрос пользователя: автор с телефоном и Telegram, файлы списком; в журнале контакты скрыты', async () => {
    await db()
      .update(schema.employees)
      .set({ phone: PHONE })
      .where(eq(schema.employees.userId, f.a.ownerUserId));
    const [q] = await db()
      .insert(schema.dictChangeRequests)
      .values({
        orgId: f.a.orgId,
        no: 900,
        kind: 'q',
        topic: 'Не вижу отчёт',
        form: { Вопрос: `Перезвоните: ${PHONE}` },
        createdBy: f.a.ownerUserId,
      })
      .returning({ id: schema.dictChangeRequests.id });
    await db()
      .insert(schema.requestShots)
      .values({
        orgId: f.a.orgId,
        requestId: q!.id,
        storageKey: 'ai-admin-shot',
        name: `${PHONE}.png`,
        size: 2 * 1024 * 1024,
        mime: 'image/png',
        createdBy: f.a.ownerUserId,
      });
    const got = await said('admin_request', { id: q!.id });
    expect(got).toContain(`Файл: ${PHONE}.png, 2 МБ`);
    expect(got).toContain('@secret_nick');
    expect(got).toContain(PHONE);
    await notLogged();
    await open(NO_CONTACTS);
    const hidden = await said('admin_request', { id: q!.id });
    expect(hidden).toContain('Перезвоните: скрыто');
    expect(hidden).not.toMatch(/505890076|secret_nick/);
  });

  describe('запуск отчёта Витрины', () => {
    const orgTpl = 'ai-run-cps';
    beforeAll(async () => {
      const add = async (tpl: object, query: string) => {
        const [t] = await db()
          .insert(schema.dmTemplates)
          .values({
            state: 'published',
            access: 'all',
            ...tpl,
          } as typeof schema.dmTemplates.$inferInsert)
          .returning({ id: schema.dmTemplates.id });
        await db().insert(schema.dmTemplateSql).values({ templateId: t!.id, query });
      };
      await add(
        {
          code: orgTpl,
          name: 'Отчёты клиента',
          audience: 'org',
          module: 'cps',
          params: [
            { code: 'month', name: 'Месяц', type: 'month', required: true, default: null },
            { code: 'cp', name: 'Клиент', type: 'list:cp', required: false, default: null },
          ],
          columns: [
            { code: 'cp_name', name: 'Контрагент', type: 'text', total: false },
            { code: 'phone', name: 'Телефон', type: 'text', total: false },
            { code: 'n', name: 'Отчётов', type: 'num', total: true },
          ],
        },
        `select c.name as cp_name, '${PHONE}' as phone, g as n from contractors c cross join generate_series(1, 60) g where :month::text is not null and (:cp::uuid is null or c.id = :cp::uuid) order by g`,
      );
      await add(
        {
          code: 'ai-run-adm',
          name: 'Число организаций',
          audience: 'admin',
          module: null,
          params: [],
          columns: [{ code: 'n', name: 'Организаций', type: 'num', total: false }],
        },
        'select count(*) as n from organizations',
      );
    });
    afterAll(() =>
      db().delete(schema.dmTemplates).where(like(schema.dmTemplates.code, 'ai-run-%')),
    );
    const views = () =>
      db()
        .select()
        .from(schema.auditLog)
        .where(
          sql`${schema.auditLog.action} = 'card_view' and ${schema.auditLog.reason} like '%Отчёты клиента%'`,
        );

    it('список; чего не хватает — спрашивает, ничего не запуская', async () => {
      const list = await said('admin_datamart_reports');
      expect(list).toContain(orgTpl);
      expect(list).toContain('month: Месяц (месяц, обязательно)');
      expect(await said('admin_run_datamart_report', { code: orgTpl })).toContain(
        'По какой организации показать «Отчёты клиента»?',
      );
      const miss = await said('admin_run_datamart_report', { code: orgTpl, org: f.a.orgId });
      expect(miss).toContain('Не хватает: Месяц');
      expect(await views()).toEqual([]);
      const run = (over: object, why: string) =>
        refused('admin_run_datamart_report', { code: orgTpl, org: f.a.orgId, ...over }, why);
      await run({ code: 'net-takogo' }, 'Такого отчёта нет');
      await run({ params: { month: 'ноябрь' } }, 'Месяц: Неверное значение');
      await run({ params: { mesyac: '2026-09' } }, 'Такого параметра у отчёта нет');
      await run({ params: { month: '2026-09', cp: 'Нет такого' } }, 'не нашлось');
      await run({ org: f.people['acc-a']!.userId }, 'Организаций не нашлось');
    });

    it('строки по 50, итог по всему отчёту, история организации; строк в журнале ИИ нет', async () => {
      const ask = { code: orgTpl, org: f.a.orgId, params: { month: '2026-09', cp: 'Свод' } };
      await db().delete(schema.auditLog).where(eq(schema.auditLog.action, 'card_view'));
      const got = await said('admin_run_datamart_report', ask);
      expect(got).toContain('Клиент: ОсОО «Свод»');
      expect(got).toContain('Строк: 60.');
      expect(got).toContain('Отчётов: 1\u00a0830');
      expect(got.match(/\| ОсОО «Свод» \|/g)).toHaveLength(50);
      expect(got).toContain(PHONE);
      expect(got).toContain(`/app/dm/out?tpl=${orgTpl}&org=${f.a.orgId}&p.month=2026-09`);
      const log = await lastLog();
      expect(log).toMatchObject({ section: 'run', result: 'answer', rows: 50 });
      expect(log.answer!.rows).toBeUndefined();
      expect(log.answer!.t).toContain('Показано строк: 60');
      expect(await views()).toMatchObject([{ orgId: f.a.orgId, via: 'ai' }]);

      const next = await said('admin_run_datamart_report', { ...ask, page: 2 });
      expect(next.match(/\| ОсОО «Свод» \|/g)).toHaveLength(10);
      await open(NO_CONTACTS);
      expect(await said('admin_run_datamart_report', ask)).not.toContain('505890076');
      // Чужая организация: её клиентов по имени не находит.
      await refused('admin_run_datamart_report', { ...ask, org: f.b.orgId }, 'не нашлось');
    });

    it('сотрудник по имени; подходят несколько — спрашивает; сломанный запрос — без телефона', async () => {
      const ask = { code: orgTpl, org: f.a.orgId, params: { month: '2026-09' } };
      await db().insert(schema.contractors).values({
        orgId: f.a.orgId,
        name: 'ОсОО «Свод плюс»',
        phone: '',
        inn: '01503199610222',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-01-15',
        responsibleEmployeeId: f.people['acc-a']!.employeeId,
      });
      const by = (cp: string) => ({ ...ask, params: { ...ask.params, cp } });
      await refused('admin_run_datamart_report', by('свод'), 'подходят несколько');
      // Точное название важнее совпавших частью.
      expect(await said('admin_run_datamart_report', by('осоо «свод»'))).toContain('Строк: 60.');

      const tpl = eq(schema.dmTemplates.code, orgTpl);
      await db()
        .update(schema.dmTemplates)
        .set({
          params: [{ code: 'emp', name: 'Кто', type: 'list:emp', required: true, default: null }],
        })
        .where(tpl);
      const [row] = await db().select().from(schema.dmTemplates).where(tpl);
      const query = (text: string) =>
        db()
          .update(schema.dmTemplateSql)
          .set({ query: text })
          .where(eq(schema.dmTemplateSql.templateId, row!.id));
      await query(
        'select e.full_name as cp_name, null::text as phone, 1 as n from employees e where e.id = :emp::uuid',
      );
      const emp = { ...ask, params: { emp: 'acc-a' } };
      expect(await said('admin_run_datamart_report', emp)).toContain('acc-a |');

      await query(
        `select 'x' as cp_name, 'x' as phone, 'тел ${PHONE} нет'::numeric as n from employees where :emp::uuid is not null`,
      );
      await open(NO_CONTACTS);
      const broken = await call('admin_run_datamart_report', emp);
      expect(broken.isError).toBe(true);
      expect(textOf(broken)).not.toContain('505890076');
      await open({});
    });

    it('отчёт для администратора — без организации; раздел закрыт — отказ', async () => {
      const got = await said('admin_run_datamart_report', { code: 'ai-run-adm' });
      expect(got).toContain('| Организаций |');
      expect(got).toContain('Число организаций. Строк: 1.');
      await open({ run: { r: false, w: false } });
      await refused('admin_run_datamart_report', { code: 'ai-run-adm' }, 'Запуск отчётов');
      await refused('admin_datamart_reports', {}, 'Запуск отчётов');
    });
  });

  const MAIL = { title: 'Важно', text: 'Сдайте отчёты до пятницы' };

  it('рассылка: окно с текстом и числом, нажал — ушло один раз; повтор и чужое подключение — ничего', async () => {
    await open({ cast: { r: false, w: true } });
    const input = { to: f.a.orgId, ...MAIL };
    const win = await shown('admin_propose_mailing', input);
    expect(win.message).toContain('Получателей: 1');
    expect(win.message).toContain(MAIL.title);
    expect(win.message).toContain(MAIL.text);
    expect(await outbox()).toEqual([]);
    const press = (as?: string) =>
      call('admin_propose_mailing', input, {
        form: true,
        as: as ?? token,
        reply: { state: win.state, response: win.yes },
      });
    // Состояние окна привязано к подключению: чужому — отказ протокола.
    await expect(press(second)).rejects.toThrow('-32602');
    expect(await outbox()).toEqual([]);
    const done = await press();
    expect(done.isError, textOf(done)).not.toBe(true);
    expect((await outbox()).map((x) => x.chatId)).toEqual([7001]);
    expect(await lastLog()).toMatchObject({ section: 'cast', result: 'accepted_chat' });
    expect(JSON.stringify(await lastLog())).toContain(MAIL.text);
    await press();
    expect(await outbox()).toHaveLength(1);
  });

  it('рассылка: кнопки — только на открытое всем, видео новости добавляется само; невидимых знаков в тексте нет', async () => {
    await open({ cast: { r: false, w: true }, kb: { r: true, w: true } });
    const published = new Date('2026-10-01T03:00:00Z');
    await db().insert(schema.videos).values({
      id: 'v-cast',
      title: 'Ролик рассылки',
      kind: 'pres',
      source: 'yt',
      ytId: 'aaaaaaaaaaa',
      status: 'published',
      publishedAt: published,
    });
    const news = (id: string, v: Partial<typeof schema.news.$inferInsert>) => ({
      id,
      title: `Новость ${id}`,
      type: 'announce',
      publishDate: '2026-10-01',
      short: 'Коротко',
      md: 'Текст',
      status: 'published',
      publishedAt: published,
      ...v,
    });
    await db()
      .insert(schema.news)
      .values([
        news('nopen', { linkKind: 'video', linkId: 'v-cast' }),
        news('nadm', { audience: 'adm' }),
      ]);
    expect(await said('admin_materials', { list: 'videos' })).toContain('v-cast');
    const input = {
      to: f.a.orgId,
      title: '',
      text: 'Смотрите\u202E новое',
      more: { kind: 'news', id: 'nopen' },
    };
    const { message } = await shown('admin_propose_mailing', input);
    expect(message).toContain('Кнопка «Подробнее»: новость «Новость nopen»');
    expect(message).toContain('Кнопка «Смотреть видео»: «Ролик рассылки»');
    expect((await card((await proposal()).id)).cast).toMatchObject({
      text: 'Смотрите новое',
      video: 'v-cast',
    });
    for (const bad of [
      { more: { kind: 'news', id: 'nadm' } },
      { more: { kind: 'article', id: 'нет' } },
      { video: 'нет' },
    ]) {
      expect((await call('admin_propose_mailing', { ...input, ...bad })).isError).toBe(true);
    }
  });

  it('рассылка: без окна и в режиме «Делать сразу» сама не уходит', async () => {
    await open({ cast: { r: false, w: true } });
    await db().update(schema.aiPlatform).set({ fast: true });
    expect(await said('admin_propose_mailing', { to: 'all', ...MAIL })).toContain('/app?ai=');
    await said('admin_show_proposal');
    expect(await outbox()).toEqual([]);
    expect((await proposal()).state).toBe('wait');
  });

  it('рассылка окном из программы с именем Claude Code не уходит: без карточек — только на сайте', async () => {
    await open({ cast: { r: false, w: true } });
    const input = { to: f.a.orgId, ...MAIL };
    const code = { form: true, name: 'claude-code' };
    const why = 'Из этой программы рассылку отправляют на сайте';
    for (const res of [
      await call('admin_propose_mailing', input, code),
      await call('admin_show_proposal', {}, code),
    ]) {
      expect(res).not.toHaveProperty('inputRequests');
      expect(textOf(res)).toContain(why);
      expect(textOf(res)).toContain('/app?ai=');
    }
    // Окно показано под другим именем — нажатие под этим всё равно ничего не отправляет.
    const win = await shown('admin_propose_mailing', input);
    const pressed = await call('admin_propose_mailing', input, {
      ...code,
      reply: { state: win.state, response: win.yes },
    });
    expect(textOf(pressed)).toContain(why);
    expect((await proposal()).state).toBe('wait');
    expect(await outbox()).toEqual([]);
  });

  const askCard = async (name: string, input: object, o: Parameters<typeof call>[2] = {}) => {
    const r = await call(name, input, { card: true, ...o });
    expect(r, textOf(r)).toHaveProperty(['_meta', 'buhuchet/card', 'kind'], 'ask');
    return (
      r as unknown as {
        _meta: Record<string, { key: string; rows: { id: string; text: string }[] }>;
      }
    )._meta['buhuchet/card']!;
  };
  const pressCard = (card: { key: string; rows: { id: string }[] }, action = 'accept') =>
    call(
      'approve_card',
      { key: card.key, action, lines: card.rows.map((r) => r.id) },
      { card: true },
    );

  it('рассылка карточкой: текст и число до нажатия; сменилось число — карточка заново; уходит один раз', async () => {
    await open({ cast: { r: false, w: true } });
    const input = { to: f.a.orgId, ...MAIL };
    // Программа умеет и окно, но называет себя Claude Code: показывается карточка, а не окно.
    const first = await askCard('admin_propose_mailing', input, {
      form: true,
      name: 'claude-code',
    });
    expect(first.rows).toHaveLength(1);
    for (const x of ['Получателей: 1', MAIL.title, MAIL.text]) {
      expect(first.rows[0]!.text).toContain(x);
    }
    expect(await outbox()).toEqual([]);
    const userId = f.people['acc-a']!.userId;
    await db().insert(schema.telegramLinks).values({ userId, orgId: f.a.orgId, chatId: 7003 });
    try {
      const again = await pressCard(first);
      expect(again).toHaveProperty(['_meta', 'buhuchet/card', 'kind'], 'ask');
      expect(JSON.stringify(again)).toContain('Получателей: 2');
      expect(await outbox()).toEqual([]);
      const next = await askCard('admin_show_proposal', {});
      expect(textOf(await pressCard(next))).toContain('записано строк: 1');
      expect(await outbox()).toHaveLength(2);
      expect(await lastLog()).toMatchObject({ section: 'cast', result: 'accepted_chat' });
      await pressCard(next);
      expect(await outbox()).toHaveLength(2);
    } finally {
      await db().delete(schema.telegramLinks).where(eq(schema.telegramLinks.userId, userId));
    }
  });

  it('рассылка карточкой: отклонили, закрыли доступ, исчерпали предел — ничего не уходит', async () => {
    await open({ cast: { r: false, w: true } });
    const input = { to: f.a.orgId, ...MAIL };
    await pressCard(await askCard('admin_propose_mailing', input), 'reject');
    expect((await proposal()).state).toBe('rejected');
    const closed = await askCard('admin_propose_mailing', input);
    await open({});
    const denied = await pressCard(closed);
    expect(denied.isError).toBe(true);
    expect(textOf(denied)).toContain('закрыты изменения: «Рассылка»');
    await open({ cast: { r: false, w: true } });
    await db().update(schema.aiPlatform).set({ chat: false });
    expect(textOf(await pressCard(closed))).toContain('Одобрение в чате выключено');
    await open({ cast: { r: false, w: true } });
    expect(await outbox()).toEqual([]);
    for (let i = 0; i < AI_CAST_DAY; i += 1) {
      await said('admin_propose_mailing', { to: f.a.orgId, title: '', text: `Объявление ${i}` });
      expect((await accept((await proposal()).id)).status).toBe(200);
    }
    const over = await pressCard(closed);
    expect(textOf(over)).toContain('не больше 3 рассылок');
    expect(await outbox()).toHaveLength(AI_CAST_DAY);
  });

  it('длинный шаблон Витрины, новость и статья: карточка показывает текст целиком, запись — черновиком', async () => {
    await open({ dm: { r: true, w: true }, kb: { r: true, w: true } });
    const columns = Array.from({ length: 60 }, (_, i) => `c.name as name_of_contractor_${i}`);
    const query = `select c.id as contractor_id, c.name as cp, ${columns.join(', ')} from contractors c order by c.name`;
    expect(query.length).toBeGreaterThan(1500);
    const input = { ...TEMPLATE, code: 'ai-long', query };
    const only = await call('admin_propose_template', input, { form: true });
    expect(textOf(only)).toContain('не помещается');
    // Окно программы мало, а карточку она умеет: запрос виден целиком.
    const card = await askCard('admin_show_proposal', {}, { form: true });
    expect(card.rows[0]!.text).toContain(query);
    for (const x of ['Модуль: Контрагенты', 'Код (Контрагент (для области))']) {
      expect(card.rows[0]!.text).toContain(x);
    }
    expect((await pressCard(card)).isError).toBe(false);
    const [tpl] = await db()
      .select()
      .from(schema.dmTemplates)
      .where(eq(schema.dmTemplates.code, 'ai-long'));
    expect(tpl).toMatchObject({ state: 'draft', audience: 'org' });

    const long = 'Подробности о новом. '.repeat(200).trim();
    const news = await askCard('admin_propose_news', {
      title: 'Новое',
      short: 'Кратко',
      text: long,
    });
    expect(news.rows[0]!.text).toContain(long);

    const art = await askCard('admin_propose_article', {
      title: 'Черновик из чата',
      section: 'Разное',
      html: '<h4>Шаги</h4><ul><li>Первый</li><li>Второй &amp; третий</li></ul><kb-video data-id="vd-claude"></kb-video><img src="/api/news/images/00000000-0000-4000-8000-000000000001" alt="Схема">',
    });
    expect(art.rows[0]!.text).toContain(
      'Шаги\n• Первый\n• Второй & третий\n[видео: vd-claude]\n[картинка: Схема]',
    );
    expect((await pressCard(art)).isError).toBe(false);
    expect((await kbArticles(db())).find((a) => a.t === 'Черновик из чата')).toMatchObject({
      active: false,
    });

    const huge = await call(
      'admin_propose_news',
      { title: 'Новое', short: 'Кратко', text: 'я'.repeat(31_000) },
      { card: true },
    );
    expect(textOf(huge)).toContain('не помещается');
    expect(huge).toHaveProperty(['_meta', 'buhuchet/card', 'kind'], 'info');
  });

  it('рассылка: число получателей сменилось — окно ещё раз с новым числом, уходит после второго нажатия', async () => {
    await open({ cast: { r: false, w: true } });
    const input = { to: f.a.orgId, ...MAIL };
    const win = await shown('admin_propose_mailing', input);
    const userId = f.people['acc-a']!.userId;
    await db().insert(schema.telegramLinks).values({ userId, orgId: f.a.orgId, chatId: 7003 });
    try {
      const again = await call('admin_propose_mailing', input, {
        form: true,
        reply: { state: win.state, response: win.yes },
      });
      expect(again.resultType, JSON.stringify(again)).toBe('input_required');
      const { message } = again.inputRequests!.approve.params;
      expect(message).toContain('данные изменились');
      expect(message).toContain('Получателей: 2');
      expect(await outbox()).toEqual([]);
      await call('admin_propose_mailing', input, {
        form: true,
        reply: { state: again.requestState!, response: win.yes },
      });
      expect(await outbox()).toHaveLength(2);
    } finally {
      await db().delete(schema.telegramLinks).where(eq(schema.telegramLinks.userId, userId));
    }
  });

  it('рассылка: не больше трёх в сутки, лишнюю останавливает и нажатие; вчерашние не считаются', async () => {
    await open({ cast: { r: false, w: true } });
    await said('admin_propose_mailing', { to: f.a.orgId, title: '', text: 'Четвёртая' });
    const late = (await proposal()).id;
    for (let i = 0; i < AI_CAST_DAY; i += 1) {
      await said('admin_propose_mailing', { to: f.a.orgId, title: '', text: `Объявление ${i}` });
      expect((await accept((await proposal()).id)).status).toBe(200);
    }
    expect(await outbox()).toHaveLength(AI_CAST_DAY);
    await refused('admin_propose_mailing', { to: f.a.orgId, ...MAIL }, 'не больше 3 рассылок');
    const over = await accept(late);
    expect(await over.text()).toContain('не больше 3 рассылок');
    expect(await outbox()).toHaveLength(AI_CAST_DAY);
    // Полночь по Бишкеку — 18:00 UTC: отправленное до неё в новые сутки не идёт.
    await db()
      .update(schema.aiLog)
      .set({ at: new Date('2026-10-17T17:59:00Z') });
    expect((await accept(late)).status).toBe(200);
    expect(await outbox()).toHaveLength(AI_CAST_DAY + 1);
  });

  it('рассылка с сайта с правкой закрывает предложение: второй раз — отказ, доступ закрыт — отказ', async () => {
    await open({ cast: { r: false, w: true } });
    await said('admin_propose_mailing', { to: f.a.orgId, ...MAIL });
    const { id } = await proposal();
    expect((await card(id)).cast).toEqual({
      org: f.a.orgId,
      ...MAIL,
      more: null,
      video: null,
    });
    const send = (text: string, proposal = id) =>
      apiRequest(f.app, 'POST', '/api/admin/telegram/broadcast', admin, {
        org: f.a.orgId,
        title: MAIL.title,
        text,
        image: null,
        more: null,
        video: null,
        proposal,
      });
    await open({});
    expect((await send('Рано')).status).toBe(403);
    await open({ cast: { r: false, w: true } });
    // Предложение другого вида рассылкой не закрыть.
    await said('admin_propose_news', { title: 'Чужой вид', short: 'Коротко', text: 'Текст' });
    const other = (await proposal()).id;
    expect((await send('Не то', other)).status).toBeGreaterThanOrEqual(400);
    expect(await outbox()).toEqual([]);
    const ok = await send('Поправил человек');
    expect(ok.status, await ok.clone().text()).toBe(200);
    expect(await outbox()).toHaveLength(1);
    expect((await card(id)).state).toBe('done');
    expect(JSON.stringify(await lastLog())).toContain('Поправил человек');
    expect(JSON.stringify(await lastLog())).toContain('Организация А');
    const twice = await send('Ещё раз');
    expect(twice.status).toBe(409);
    expect(((await twice.json()) as { error: { code: string } }).error.code).toBe(
      'ai_proposal_over',
    );
    expect(await outbox()).toHaveLength(1);
  });
});
