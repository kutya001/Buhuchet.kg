import { createHash, randomBytes } from 'node:crypto';
import type { FixedClock } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { formatSomWithUnit, type AiActs } from '@buhuchet/domain';
import {
  AiLogRecord,
  AiProposal,
  AiProposalAccepted,
  AiUndone,
  PayPersonView,
} from '@buhuchet/shared';
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../../../testing';

/*
 * «Учёт» через ИИ (доработки 01.01.2027, П14): закрыто, пока владелец не открыл; числа — с платформы; деньги и
 * зарплата ждут кнопку и в режиме «Делать сразу»; одобрение действует на показанную ведомость. Сегодня — 18.10.2026.
 */

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const MCP = 'http://localhost:3000/api/mcp';
const som = (n: number) => n * 100;
const money = (n: number) => formatSomWithUnit(som(n)).replaceAll('\u00a0', ' ');
const SEP = '2026-09';

interface Asked {
  resultType?: string;
  requestState?: string;
  inputRequests?: { approve: { params: { message: string } } };
  content?: { text: string }[];
  isError?: boolean;
}

describe.skipIf(!databaseAvailable())('«Учёт» через ИИ', () => {
  let f: Fixture;
  let owner: string;
  let staff: string;
  let clientId: string;
  let token: string;
  let staffToken: string;
  let roleId: string;
  let accId: string;
  const accName = 'Сотрудник acc-a';
  const admin = () => f.t.admin.db;

  async function connect(cookie: string): Promise<string> {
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

  /** Вызов инструмента; `chat` — программа умеет окно одобрения. */
  async function call(
    name: string,
    input: object,
    { as = token, chat = false, more = {} }: { as?: string; chat?: boolean; more?: object } = {},
  ): Promise<Asked> {
    const res = await f.app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${as}`,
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
            'io.modelcontextprotocol/clientInfo': { name: 'Claude', version: '1' },
            'io.modelcontextprotocol/clientCapabilities': chat ? { elicitation: { form: {} } } : {},
          },
          ...more,
        },
      }),
    });
    const body = (await res.json()) as { result?: Asked; error?: unknown };
    expect(body.error).toBeUndefined();
    return body.result!;
  }
  async function ask(name: string, input: object = {}, as = token) {
    const r = await call(name, input, { as });
    const text = r.content![0]!.text.replaceAll('\u00a0', ' ');
    return {
      text,
      failed: r.isError === true,
      id: /[?&]ai=([0-9a-f-]{36})/.exec(text)?.[1] ?? '',
    };
  }
  async function ok<T>(schemaOf: { parse(v: unknown): T }, res: Response): Promise<T> {
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    return schemaOf.parse(await res.json());
  }
  const get = async (id: string, cookie = owner) =>
    ok(AiProposal, await apiRequest(f.app, 'GET', `/api/ai/proposals/${id}`, cookie));
  const accept = async (id: string, cookie = owner) => {
    const p = await get(id, cookie);
    return ok(
      AiProposalAccepted,
      await apiRequest(f.app, 'POST', `/api/ai/proposals/${id}/accept`, cookie, {
        lines: p.lines.map((l) => l.id),
      }),
    );
  };
  /** «Отменить изменение» из журнала — последнее записанное. */
  const undo = async () => {
    const [row] = await admin()
      .select({ id: schema.aiLog.id })
      .from(schema.aiLog)
      .where(eq(schema.aiLog.result, 'accepted'))
      .orderBy(desc(schema.aiLog.id))
      .limit(1);
    const res = await apiRequest(f.app, 'POST', `/api/ai/log/${row!.id}/undo`, owner, {
      reason: '',
    });
    return (await ok(AiUndone, res)).undone;
  };
  const api = async (method: 'POST' | 'PUT', path: string, body: unknown, status = 200) => {
    const res = await apiRequest(f.app, method, `/api/mgmt${path}`, owner, body);
    expect(res.status, await res.clone().text()).toBe(status);
    return (await res.json()) as { id: string };
  };
  const settings = (patch: Partial<typeof schema.orgSettings.$inferInsert>) =>
    admin().update(schema.orgSettings).set(patch).where(eq(schema.orgSettings.orgId, f.a.orgId));
  const READ = { all: { ma_m: { r: true }, ma_p: { r: true }, ma_r: { r: true } } };
  /** Действия открыты и владельцу, и роли бухгалтера: у владельца они сначала тоже закрыты. */
  const ACTS = (): AiActs =>
    Object.fromEntries(
      (['ma_exp', 'ma_pay', 'ma_move', 'ma_calc', 'ma_prem', 'ma_ok', 'ma_out'] as const).map(
        (act) => [act, [roleId, f.a.roles.find((r) => r.isOwner)!.id]],
      ),
    );
  const salary = (v: number, seen: string | null = null) =>
    api('PUT', `/pay/people/${accId}/terms`, {
      kind: 'td',
      post: 'Бухгалтер',
      hired: '2026-01-10',
      from: null,
      rate: 1,
      extraDeduction: 0,
      noAvg: false,
      methods: { salary: { v: som(v) } },
      trialUntil: null,
      contractNumber: '',
      contractDate: null,
      hire: false,
      seen,
    });
  const sheets = () =>
    admin().select().from(schema.paySheets).where(eq(schema.paySheets.orgId, f.a.orgId));
  const expenses = () =>
    admin().select().from(schema.firmExpenses).where(eq(schema.firmExpenses.orgId, f.a.orgId));
  const closeMonth = (month: string) =>
    admin()
      .insert(schema.monthClosings)
      .values({
        orgId: f.a.orgId,
        month: `${month}-01`,
        status: 'closed',
        closedAt: new Date('2026-10-05T04:00:00Z'),
        closedBy: f.a.ownerUserId,
        totals: {} as never,
      });

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(admin());
    roleId = f.templateRole(f.a, 'acc');
    await admin()
      .insert(schema.rolePermissions)
      .values(
        ['aiOwn', 'maView', 'maEdit', 'payView'].map((permissionId) => ({
          orgId: f.a.orgId,
          roleId,
          permissionId,
        })),
      )
      .onConflictDoNothing();
    await admin().update(schema.aiPlatform).set({ enabled: true });
    await settings({
      aiEnabled: true,
      features: { files: true, taxpay: true, accounts: true, finops: true, fee: true, mgmt: true },
    });
    [owner, staff] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
    ]);
    // Первый заход в «Учёт» заводит настройку и статьи; учёт ведут с августа.
    await apiRequest(f.app, 'GET', '/api/mgmt/money/main', owner);
    await admin()
      .update(schema.firmSettings)
      .set({ since: '2026-08-01' })
      .where(eq(schema.firmSettings.orgId, f.a.orgId));
    const reg = await f.app.request('/api/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [CLAUDE], client_name: 'Claude' }),
    });
    clientId = ((await reg.json()) as { client_id: string }).client_id;
    token = await connect(owner);
    staffToken = await connect(staff);
    accId = f.people['acc-a']!.employeeId;
    await salary(60_000);
  }, 120_000);
  beforeEach(async () => {
    (f.deps.clock as FixedClock).set('2026-10-18T04:00:00Z');
    await admin().delete(schema.rateLimits);
    await settings({ aiAccess: READ, aiActs: ACTS(), aiFast: false });
    await admin().delete(schema.monthClosings);
  });
  afterAll(() => f?.t.drop());

  it('закрыто, пока владелец не открыл раздел и действие; права — как у сотрудника', async () => {
    await settings({ aiAccess: {}, aiActs: {} });
    expect((await ask('firm_money')).failed).toBe(true);
    await settings({ aiAccess: READ, aiActs: {} });
    expect((await ask('firm_money')).failed).toBe(false);
    expect((await ask('calculate_payroll')).failed).toBe(true);
    await settings({ aiActs: ACTS() });
    // «Видеть зарплату» есть, «Зарплаты» нет: считать и платить нельзя.
    for (const tool of ['calculate_payroll', 'propose_payout']) {
      expect((await ask(tool, {}, staffToken)).failed, tool).toBe(true);
    }
    expect((await ask('firm_staff_cost', { month: SEP }, staffToken)).text).toContain(accName);
    const off = { files: true, mgmt: false };
    await settings({ features: off });
    expect((await ask('firm_money')).failed).toBe(true);
    await settings({
      features: { files: true, taxpay: true, accounts: true, finops: true, fee: true, mgmt: true },
    });
    expect(await sheets()).toEqual([]);
  });

  it('расход: ждёт «Принять» и с «Делать сразу», записывается один раз, отменяется', async () => {
    await settings({ aiFast: true });
    const wrong = await ask('propose_firm_expense', { amount: 100, category: 'Яхта' });
    expect(wrong).toMatchObject({ failed: true });
    expect(wrong.text).toContain('Аренда');
    const late = await ask('propose_firm_expense', {
      amount: 100,
      category: 'аренда',
      paid_on: '2026-07-05',
    });
    expect(late.failed, late.text).toBe(true);

    const p = await ask('propose_firm_expense', {
      amount: 1200.5,
      category: 'аренда',
      supplier: 'ОсОО «Дом»',
      note: 'за октябрь',
    });
    expect(p.failed, p.text).toBe(false);
    expect(await expenses()).toEqual([]);
    await accept(p.id);
    const [row] = await expenses();
    expect(row).toMatchObject({ amount: 120_050, note: 'за октябрь' });
    const again = await apiRequest(f.app, 'POST', `/api/ai/proposals/${p.id}/accept`, owner, {
      lines: (await get(p.id)).lines.map((l) => l.id),
    });
    expect(again.status).toBe(200);
    expect(await expenses()).toHaveLength(1);

    expect(await undo()).toBe(1);
    expect((await expenses())[0]!.deletedAt).not.toBeNull();
  });

  it('счёт поставщика: без срока оплаты нет поставщика — отказ; оплата частью, изменившийся остаток не пишется', async () => {
    const bill = await ask('propose_firm_expense', {
      amount: 9000,
      category: 'аренда',
      supplier: 'Связь Плюс',
      due: '2026-10-25',
    });
    await accept(bill.id);
    const [first, second] = [
      await ask('propose_firm_payment', { supplier: 'Связь Плюс', amount: 4000 }),
      await ask('propose_firm_payment', { supplier: 'связь плюс', amount: 1000 }),
    ];
    expect(first.text).toContain(money(5000));
    await accept(first.id);
    const stale = await get(second.id);
    expect(stale.lines[0]!.why?.replaceAll('\u00a0', ' ')).toContain(money(5000));
    expect((await ask('firm_debts')).text).toContain('Связь Плюс');
    const over = await ask('propose_firm_payment', { supplier: 'Связь Плюс', amount: 6000 });
    expect(over.failed).toBe(true);
  });

  it('перевод и прочий доход; дата в закрытом месяце — отказ, закрыли после предложения — тоже', async () => {
    const income = await ask('propose_firm_move', { kind: 'income', amount: 500, note: 'Кэшбэк' });
    await accept(income.id);
    expect((await ask('firm_money')).text).toMatch(/Деньги фирмы/);
    const old = await ask('propose_firm_move', {
      kind: 'income',
      amount: 70,
      date: '2026-09-10',
    });
    expect(old.failed, old.text).toBe(false);
    await closeMonth(SEP);
    expect((await get(old.id)).lines[0]!.why).toMatch(/закрыт/i);
    const shut = await ask('propose_firm_move', { kind: 'income', amount: 70, date: '2026-09-10' });
    expect(shut).toMatchObject({ failed: true });
    expect(shut.text).toMatch(/закрыт/i);
  });

  it('ведомость: «Рассчитай» показывает её до кнопки; изменилась — записи нет, в чате показана заново', async () => {
    const calc = await call('calculate_payroll', { month: SEP }, { chat: true });
    expect(calc.resultType, JSON.stringify(calc)).toBe('input_required');
    const shown = calc.inputRequests!.approve.params.message.replaceAll('\u00a0', ' ');
    expect(shown).toContain(accName);
    expect(shown).toContain(money(60_000));
    expect((await sheets())[0]).toMatchObject({ status: 'draft' });

    // Пока человек смотрел, оклад сменили: одобрение прежней ведомости её не утверждает.
    const person = await apiRequest(f.app, 'GET', `/api/mgmt/pay/people/${accId}`, owner);
    await salary(70_000, PayPersonView.parse(await person.json()).stamp);
    const lines = (
      await admin()
        .select({ id: schema.aiProposalLines.id })
        .from(schema.aiProposalLines)
        .innerJoin(schema.aiProposals, eq(schema.aiProposals.id, schema.aiProposalLines.proposalId))
        .where(and(eq(schema.aiProposals.state, 'wait'), eq(schema.aiProposals.kind, 'ma_ok')))
    ).map((l) => l.id);
    const answer = (r: Asked) =>
      call(
        'calculate_payroll',
        { month: SEP },
        {
          chat: true,
          more: {
            requestState: r.requestState,
            inputResponses: { approve: { action: 'accept', content: { lines } } },
          },
        },
      );
    const redo = await answer(calc);
    expect((await sheets())[0]).toMatchObject({ status: 'draft' });
    expect(redo.resultType, JSON.stringify(redo)).toBe('input_required');
    expect(redo.inputRequests!.approve.params.message.replaceAll('\u00a0', ' ')).toContain(
      money(70_000),
    );
    const done = await answer(redo);
    expect(done.isError, JSON.stringify(done)).toBeFalsy();
    expect((await sheets())[0]).toMatchObject({ status: 'ok' });
  });

  it('выплата: список на сайте с итогом, после «Принять» записана один раз', async () => {
    await settings({ aiFast: true });
    const p = await ask('propose_payout', { month: SEP, paid_on: '2026-10-05' });
    expect(p.failed, p.text).toBe(false);
    expect(p.text).toContain(accName);
    const seen = await get(p.id);
    expect(seen.table!.rows.at(-1)![0]).toBe('Итого');
    const lists = () =>
      admin().select().from(schema.payLists).where(eq(schema.payLists.orgId, f.a.orgId));
    expect(await lists()).toEqual([]);
    await accept(p.id);
    expect(await lists()).toHaveLength(1);
    expect((await ask('propose_payout', { month: SEP })).failed).toBe(true);
  });

  it('премия и отпуск: записаны после «Принять», в утверждённый месяц — отказ', async () => {
    const named = { person: accName, amount: 3000, reason: 'За отчёт' };
    expect((await ask('propose_premium', { ...named, month: SEP })).failed).toBe(true);
    const p = await ask('propose_premium', { ...named, month: '2026-10' });
    expect(p.failed, p.text).toBe(false);
    await accept(p.id);
    const abs = await ask('propose_absence', {
      person: accName,
      kind: 'sick',
      from: '2026-10-12',
      to: '2026-10-13',
      sick_amount: 0,
    });
    expect(abs.failed, abs.text).toBe(false);
    await accept(abs.id);
    const again = await ask('propose_absence', {
      person: accName,
      kind: 'unpaid',
      from: '2026-10-13',
      to: '2026-10-14',
    });
    expect(again.failed).toBe(true);
    // Отсутствие записано последним: отмена убирает только его.
    expect(await undo()).toBe(1);
    expect((await admin().select().from(schema.payAbsences))[0]!.deletedAt).not.toBeNull();
    expect((await admin().select().from(schema.payPremiums))[0]!.deletedAt).toBeNull();
  });

  it('вопросы: прибыль, расходы, контрагенты; месяц вне учёта — отказ', async () => {
    for (const tool of ['firm_profit', 'firm_expenses', 'firm_contractors']) {
      const r = await ask(tool, { month: '2026-10' });
      expect(r.failed, `${tool}: ${r.text}`).toBe(false);
      expect((await ask(tool, { month: '2026-01' })).failed, tool).toBe(true);
    }
    await settings({ aiAccess: { all: { ...READ.all, ma_p: { r: false } } } });
    expect((await ask('firm_contractors', { month: '2026-10' })).text).toMatch(/зарплата/i);
    expect((await ask('firm_debts')).text).not.toContain(accName);
  });

  it('администратор платформы в журнале ИИ содержания «Учёта» не видит', async () => {
    const boss = await signIn(f.app, 'platform-admin', TEST_PASSWORD);
    const [row] = await admin()
      .select()
      .from(schema.aiLog)
      .where(and(eq(schema.aiLog.orgId, f.a.orgId), eq(schema.aiLog.section, 'ma_p')))
      .orderBy(desc(schema.aiLog.id))
      .limit(1);
    const res = await apiRequest(f.app, 'GET', `/api/admin/ai/log/${row!.id}`, boss);
    const seen = await ok(AiLogRecord, res);
    expect(JSON.stringify(seen)).toContain('скрыто');
    expect(JSON.stringify(seen)).not.toContain(accName);
  });

  it('«Показать предложение»: содержание «Учёта» в журнале администратора тоже скрыто — карточка, список, поиск, Excel', async () => {
    const p = await ask('propose_premium', {
      person: accName,
      amount: 3000,
      reason: 'За отчёт',
      month: '2026-10',
    });
    expect(p.failed, p.text).toBe(false);
    const shown = await ask('show_proposal');
    expect(shown.text).toContain(accName);
    const boss = await signIn(f.app, 'platform-admin', TEST_PASSWORD);
    const [row] = await admin()
      .select()
      .from(schema.aiLog)
      .where(and(eq(schema.aiLog.orgId, f.a.orgId), eq(schema.aiLog.tool, 'show_proposal')))
      .orderBy(desc(schema.aiLog.id))
      .limit(1);
    const text = async (path: string, cookie = boss) => {
      const res = await apiRequest(f.app, 'GET', `/api${path}`, cookie);
      expect(res.status).toBe(200);
      return res.text();
    };
    expect(await text(`/ai/log/${row!.id}`, owner)).toContain(accName);
    const card = await text(`/admin/ai/log/${row!.id}`);
    expect(card).toContain('скрыто');
    expect(card).not.toContain(accName);
    expect(await text('/admin/ai/log')).not.toContain(accName);
    const found = JSON.parse(await text(`/admin/ai/log?q=${encodeURIComponent('За отчёт')}`)) as {
      items: unknown[];
    };
    expect(found.items).toEqual([]);
  });

  it('задача через ИИ: срок попал в закрытый месяц — «Принять» не записывает и называет причину', async () => {
    const ownerRole = f.a.roles.find((r) => r.isOwner)!.id;
    await settings({
      aiActs: { ...ACTS(), tasks: [ownerRole] },
      features: {
        files: true,
        taxpay: true,
        accounts: true,
        finops: true,
        fee: true,
        mgmt: true,
        tasks: true,
      },
    });
    const p = await ask('propose_tasks', { tasks: [{ title: 'Сверка', due: '2026-10-23' }] });
    expect(p.failed, p.text).toBe(false);
    await closeMonth('2026-10');
    const body = { lines: (await get(p.id)).lines.map((l) => l.id) };
    const res = await apiRequest(f.app, 'POST', `/api/ai/proposals/${p.id}/accept`, owner, body);
    expect(await res.text()).toMatch(/закрыт/i);
    expect(await admin().select().from(schema.tasks)).toEqual([]);
  });
});
