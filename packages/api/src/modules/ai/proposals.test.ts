import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FakeTelegram, FixedClock } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  AI_ACTIONS,
  botPressData,
  CP_TG_ASK_ACTION,
  formatSomWithUnit,
  type AiActs,
} from '@buhuchet/domain';
import {
  AiLogRecord,
  AiMessageSent,
  AiProposal,
  AiProposalAccepted,
  AiUndone,
  HomeWaiting,
} from '@buhuchet/shared';
import { and, desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apiRequest,
  createStaffFixture,
  sendToBot,
  signIn,
  telegramPress,
  TEST_PASSWORD,
} from '../../testing';

/*
 * Предложения изменений (П6) и «Сообщение клиенту» (П11) доработок 25.12.2026; прототип v221
 * `modules/ai-dlg.js`. Сегодня в тестах — воскресенье 18.10.2026 (`createTestDeps`).
 */

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const MCP = 'http://localhost:3000/api/mcp';
const TODAY = '2026-10-18T04:00:00Z';
const NAME_A = 'ОсОО «Ала-Тоо Трейд»';
const INN_A = '03744097401851';
const INN_2 = '20101199000123';
const INN_CHIEF = '21503199000123';
const INN_B = '03744097401852';
const CHANGED = `изменилось: сейчас ${formatSomWithUnit(950_000)}`;
const TG_OFF = /Telegram/;
const plain = (s: string) => s.replaceAll('\u00a0', ' ');
const [CLIENT_1, CLIENT_2] = [9101, 9102];

describe.skipIf(!databaseAvailable())('Предложения ИИ и «Сообщение клиенту»', () => {
  let f: Fixture;
  let tg: FakeTelegram;
  let clock: FixedClock;
  let owner: string;
  let acc: string;
  let accB: string;
  let clientId: string;
  let token: string;
  let cpA: string;
  let cp2: string;
  let revenue: string;
  let staffCount: string;
  const admin = () => f.t.admin.db;

  /** Вход Claude сотрудника — тем же путём, что в жизни (подробно — `ai.test.ts`). */
  async function connect(cookie: string): Promise<string> {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const auth = await f.app.request(
      `/api/oauth/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: CLAUDE,
        code_challenge: challenge,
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
    expect(res.status, await res.clone().text()).toBe(200);
    return ((await res.json()) as { access_token: string }).access_token;
  }

  async function ask(name: string, args: object, as = token) {
    const res = await f.app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${as}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
    const body = await res.text();
    const { result } = JSON.parse(/^data: (.+)$/m.exec(body)?.[1] ?? body) as {
      result: { content: { text: string }[]; isError?: boolean };
    };
    const text = result.content[0]!.text;
    return {
      text,
      failed: result.isError === true,
      id: /[?&]ai=([0-9a-f-]{36})/.exec(text)?.[1] ?? '',
    };
  }

  const post = (id: string, step: string, body?: unknown, cookie = acc) =>
    apiRequest(f.app, 'POST', `/api/ai/proposals/${id}/${step}`, cookie, body);
  async function ok<T>(schemaOf: { parse(v: unknown): T }, res: Response): Promise<T> {
    expect(res.status, await res.clone().text()).toBe(200);
    return schemaOf.parse(await res.json());
  }
  const get = async (id: string, cookie = acc) =>
    ok(AiProposal, await apiRequest(f.app, 'GET', `/api/ai/proposals/${id}`, cookie));
  const accept = async (id: string, lines: string[], cookie = acc) =>
    ok(AiProposalAccepted, await post(id, 'accept', { lines }, cookie));
  const code = async (res: Response) =>
    ((await res.json()) as { error: { code: string } }).error.code;
  const waiting = async (cookie = acc) =>
    (
      await ok(HomeWaiting, await apiRequest(f.app, 'GET', '/api/home/waiting', cookie))
    ).items.filter((x) => x.kind === 'ai_prop' || x.kind === 'ai_send');
  const log = async () =>
    (
      await admin()
        .select()
        .from(schema.aiLog)
        .where(eq(schema.aiLog.userId, f.people['acc-a']!.userId))
        .orderBy(desc(schema.aiLog.id))
        .limit(1)
    )[0]!;
  const audit = (contractorId: string, entity: string) =>
    admin()
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.contractorId, contractorId), eq(schema.auditLog.entity, entity)),
      )
      .orderBy(desc(schema.auditLog.id));

  async function contractor(orgId: string, name: string, inn: string, login: string) {
    const [row] = await admin()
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
  }
  async function report(contractorId: string, periodStart: string, amount: number | null = null) {
    const [row] = await admin()
      .insert(schema.reports)
      .values({
        orgId: f.a.orgId,
        contractorId,
        responsibleEmployeeId: f.people['acc-a']!.employeeId,
        reportTypeCode: 'nds',
        period: 'M',
        periodStart,
        act: 'both',
        dueBase: '2026-10-20',
        dueDate: '2026-10-20',
        payDue: '2026-10-20',
        amount,
      })
      .returning({ id: schema.reports.id });
    return row!.id;
  }
  const reportRow = async (id: string) =>
    (await admin().select().from(schema.reports).where(eq(schema.reports.id, id)))[0]!;
  const settings = (patch: Partial<typeof schema.orgSettings.$inferInsert>) =>
    admin().update(schema.orgSettings).set(patch).where(eq(schema.orgSettings.orgId, f.a.orgId));
  /** «Делать сразу» включил у себя сам сотрудник; действует, только если разрешил владелец. */
  const ownFast = (aiFast: boolean) =>
    admin()
      .update(schema.employees)
      .set({ aiFast })
      .where(eq(schema.employees.id, f.people['acc-a']!.employeeId));
  /** Владелец открыл роли бухгалтера всё, что бывает. */
  const ACTS = (): AiActs =>
    Object.fromEntries(AI_ACTIONS.map((a) => [a, [f.templateRole(f.a, 'acc')]]));
  const linkClient = (contractorId: string, chatId: number, name: string) =>
    admin()
      .insert(schema.contractorTelegramLinks)
      .values({ orgId: f.a.orgId, contractorId, chatId, name, status: 'on' });

  beforeAll(async () => {
    f = await createStaffFixture();
    tg = f.deps.telegram as FakeTelegram;
    clock = f.deps.clock as FixedClock;
    await seedAllPlatformDictionaries(admin());
    [owner, acc, accB] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
      signIn(f.app, 'acc-b', TEST_PASSWORD),
    ]);
    const role = f.templateRole(f.a, 'acc');
    await admin()
      .insert(schema.rolePermissions)
      .values(
        ['aiOwn', 'cpPage', 'changeSum', 'kpiEdit', 'tasksCreate'].map((permissionId) => ({
          orgId: f.a.orgId,
          roleId: role,
          permissionId,
        })),
      )
      .onConflictDoNothing();
    await apiRequest(f.app, 'POST', '/api/org-report-types/connect', owner, {
      connect: ['nds'],
      disconnect: [],
    });
    cpA = await contractor(f.a.orgId, NAME_A, INN_A, 'acc-a');
    cp2 = await contractor(f.a.orgId, 'ИП Садыков', INN_2, 'acc-a');
    await contractor(f.a.orgId, 'ИП Чужой', INN_CHIEF, 'chief-a');
    await contractor(f.b.orgId, 'ОсОО «Бишкек»', INN_B, 'acc-b');
    for (const id of [cpA, cp2]) {
      await admin()
        .insert(schema.contractorPages)
        .values({ orgId: f.a.orgId, contractorId: id, code: '123456' });
    }
    await admin().update(schema.indicators).set({ startMonth: '2026-01' });
    const list = await admin()
      .select()
      .from(schema.indicators)
      .where(eq(schema.indicators.orgId, f.a.orgId));
    revenue = list.find((i) => i.name === 'Выручка')!.id;
    staffCount = list.find((i) => i.name === 'Количество сотрудников')!.id;
    const reg = await f.app.request('/api/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [CLAUDE], client_name: 'Claude' }),
    });
    clientId = ((await reg.json()) as { client_id: string }).client_id;
    await admin().update(schema.aiPlatform).set({ enabled: true });
    await settings({ aiEnabled: true });
    await ownFast(true);
    token = await connect(acc);
  }, 120_000);

  beforeEach(async () => {
    clock.set(TODAY);
    await admin().delete(schema.rateLimits);
    await admin().delete(schema.contractorTelegramMessages);
    await admin().delete(schema.contractorTelegramLinks);
    await admin().delete(schema.aiProposalLines);
    await admin().delete(schema.aiProposals);
    await admin().delete(schema.reports);
    await settings({
      aiEnabled: true,
      aiAccess: {},
      aiFast: false,
      aiActs: ACTS(),
      aiDayLimit: 200,
      features: { indicators: true, tasks: true, telegram: true, cppage: true },
    });
    tg.sent.length = 0;
  });

  afterAll(() => f?.t.drop());

  /** Пока у роли бухгалтера нет права. */
  async function withoutRight(permissionId: string, run: () => Promise<void>) {
    const roleId = f.templateRole(f.a, 'acc');
    await admin()
      .delete(schema.rolePermissions)
      .where(
        and(
          eq(schema.rolePermissions.roleId, roleId),
          eq(schema.rolePermissions.permissionId, permissionId),
        ),
      );
    try {
      await run();
    } finally {
      await admin()
        .insert(schema.rolePermissions)
        .values({ orgId: f.a.orgId, roleId, permissionId });
    }
  }

  /** Предложение сумм двум клиентам: 12 000 и 4 000 сом. */
  async function sums() {
    const [r1, r2] = [await report(cpA, '2026-09-01', 900_000), await report(cp2, '2026-09-01')];
    const made = await ask('propose_report_sums', {
      rows: [
        { inn: INN_A, amount: 12_000 },
        { inn: INN_2, amount: 4_000 },
      ],
    });
    expect(made.failed, made.text).toBe(false);
    return { ...made, r1, r2 };
  }

  describe('суммы к уплате', () => {
    it('предложение ничего не пишет: «Было / Станет», «Ждут моих действий» и колокольчик', async () => {
      const { id, r1 } = await sums();
      expect((await reportRow(r1)).amount).toBe(900_000);
      const p = await get(id);
      expect(p).toMatchObject({ kind: 'sums', state: 'wait', till: '2026-10-25', stop: null });
      expect(p.head).toEqual(['Контрагент', 'Отчёт', 'Было', 'Станет']);
      expect(p.lines.map((l) => l.cells.slice(2).map(plain))).toEqual([
        ['9 000 сом', '12 000 сом'],
        ['не указана', '4 000 сом'],
      ]);
      expect(await waiting()).toEqual([
        expect.objectContaining({ kind: 'ai_prop', id, ai: { kind: 'sums', till: '2026-10-25' } }),
      ]);
      const bells = (
        await admin()
          .select()
          .from(schema.bellNotifications)
          .where(eq(schema.bellNotifications.event, 'ai_prop'))
      ).filter((x) => JSON.stringify(x).includes(id));
      expect(bells).toEqual([expect.objectContaining({ userId: f.people['acc-a']!.userId })]);
      expect((await log()).result).toBe('proposal');
    });

    it('принята одна из двух: записана она одна, история «через ИИ», второе «Принять» ничего не меняет', async () => {
      const { id, r1, r2 } = await sums();
      const p = await get(id);
      const first = [p.lines[0]!.id];
      const done = await accept(id, first);
      expect(done).toMatchObject({ written: 1, why: null, proposal: { state: 'done' } });
      expect(done.proposal.lines.map((l) => l.state)).toEqual(['accepted', 'rejected']);
      const saved = await reportRow(r1);
      expect(saved).toMatchObject({ amount: 1_200_000 });
      expect((await reportRow(r2)).amount).toBeNull();
      expect((await audit(cpA, 'report'))[0]).toMatchObject({ via: 'ai' });
      expect(await log()).toMatchObject({ result: 'accepted', rows: 1 });
      const again = await accept(
        id,
        p.lines.map((l) => l.id),
      );
      expect(again.written).toBe(0);
      expect((await reportRow(r1)).version).toBe(saved.version);
      expect((await reportRow(r2)).amount).toBeNull();
      expect(await waiting()).toEqual([]);
    });

    it('два «Принять» одновременно записывают один раз', async () => {
      const { id, r1 } = await sums();
      const before = (await reportRow(r1)).version;
      const lines = (await get(id)).lines.map((l) => l.id);
      const both = await Promise.all([accept(id, lines), accept(id, lines)]);
      expect(both.map((x) => x.written).sort()).toEqual([0, 2]);
      expect((await reportRow(r1)).version).toBe(before + 1);
    });

    it('сумму изменили после предложения — «изменилось», строка не пишется', async () => {
      const { id, r1, r2 } = await sums();
      await admin()
        .update(schema.reports)
        .set({ amount: 950_000, version: sql`${schema.reports.version} + 1` })
        .where(eq(schema.reports.id, r1));
      const p = await get(id);
      expect(p.lines[0]!.why).toBe(CHANGED);
      expect(await accept(id, [p.lines[0]!.id])).toMatchObject({
        written: 0,
        why: CHANGED,
        proposal: { state: 'wait' },
      });
      const done = await accept(
        id,
        p.lines.map((l) => l.id),
      );
      expect(done.written).toBe(1);
      expect(done.proposal.lines.map((l) => l.state)).toEqual(['changed', 'accepted']);
      expect((await reportRow(r1)).amount).toBe(950_000);
      expect((await reportRow(r2)).amount).toBe(400_000);
    });

    it('сумма та же, но отчёт с тех пор правили — тоже «изменилось»', async () => {
      const { id, r1 } = await sums();
      await admin()
        .update(schema.reports)
        .set({ version: sql`${schema.reports.version} + 1` })
        .where(eq(schema.reports.id, r1));
      const [line] = (await get(id)).lines;
      expect(line!.why).toBe('изменилось: запись с тех пор правили');
      expect((await accept(id, [line!.id])).written).toBe(0);
      expect((await reportRow(r1)).amount).toBe(900_000);
    });

    it('отчёт передали другому или сняли право «Изменить сумму» — строка не пишется', async () => {
      const { id, r1 } = await sums();
      const [line] = (await get(id)).lines;
      const chief = f.people['chief-a']!.employeeId;
      const give = async (responsibleEmployeeId: string) => {
        await admin()
          .update(schema.contractors)
          .set({ responsibleEmployeeId })
          .where(eq(schema.contractors.id, cpA));
        await admin()
          .update(schema.reports)
          .set({ responsibleEmployeeId })
          .where(eq(schema.reports.id, r1));
      };
      await give(chief);
      try {
        expect((await get(id)).lines[0]!.why).toBe('Отчёт вам больше не доступен');
        expect((await accept(id, [line!.id])).written).toBe(0);
      } finally {
        await give(f.people['acc-a']!.employeeId);
      }
      await withoutRight('changeSum', async () => {
        const res = await post(id, 'accept', { lines: [line!.id] });
        expect(res.status).toBe(403);
        expect(await code(res)).toBe('ai_proposal_stop');
      });
      expect((await reportRow(r1)).amount).toBe(900_000);
    });

    it('подключение отключили — присланное предложение остаётся и принимается', async () => {
      const mine = await connect(acc);
      const r1 = await report(cpA, '2026-09-01');
      const { id } = await ask('propose_report_sums', { rows: [{ inn: INN_A, amount: 5 }] }, mine);
      const [last] = await admin()
        .select()
        .from(schema.aiConnections)
        .orderBy(desc(schema.aiConnections.createdAt), desc(schema.aiConnections.id));
      await admin()
        .update(schema.aiConnections)
        .set({ closedAt: sql`now()`, closedReason: 'self' })
        .where(eq(schema.aiConnections.id, last!.id));
      expect((await accept(id, [(await get(id)).lines[0]!.id])).written).toBe(1);
      expect((await reportRow(r1)).amount).toBe(500);
    });

    it('один отчёт дважды — не входит ни одна строка; та же сумма — «уже такая»', async () => {
      await report(cpA, '2026-09-01', 900_000);
      await report(cp2, '2026-09-01', 400_000);
      const made = await ask('propose_report_sums', {
        rows: [
          { inn: INN_A, amount: 1 },
          { inn: INN_2, amount: 4_000 },
          { inn: INN_A, amount: 2 },
          { inn: INN_A, amount: 3 },
        ],
      });
      expect(made.id).toBe('');
      expect(made.text.match(/указан дважды/g)).toHaveLength(1);
      expect(made.text).toContain('сумма уже такая');
    });

    it('неверный запрос и чужая строка — отказ, а не запись', async () => {
      const { id, r1 } = await sums();
      expect((await post(id, 'accept', { lines: [] })).status).toBe(400);
      expect((await post(id, 'send')).status).toBe(409);
      expect((await post(id, 'copied', { line: randomUUID() })).status).toBe(409);
      expect(await accept(id, [randomUUID()])).toMatchObject({
        written: 0,
        proposal: { state: 'wait' },
      });
      expect((await reportRow(r1)).amount).toBe(900_000);
    });

    it('сданный отчёт суммой из предложения не меняется', async () => {
      const { id, r1 } = await sums();
      await admin()
        .update(schema.reports)
        .set({ status: 'submitted' })
        .where(eq(schema.reports.id, r1));
      const [line] = (await get(id)).lines;
      expect(line!.why).toMatch(/^Отчёт уже в статусе/);
      expect((await accept(id, [line!.id])).written).toBe(0);
      expect((await reportRow(r1)).amount).toBe(900_000);
    });

    it('«Отклонить» и срок 7 дней: ничего не записано', async () => {
      const { id, r1 } = await sums();
      const no = await ok(AiProposal, await post(id, 'reject'));
      expect(no.state).toBe('rejected');
      expect((await log()).result).toBe('rejected');
      expect(
        (
          await accept(
            id,
            no.lines.map((l) => l.id),
          )
        ).written,
      ).toBe(0);
      const late = await ask('propose_report_sums', { rows: [{ inn: INN_A, amount: 5 }] });
      const lines = (await get(late.id)).lines.map((l) => l.id);
      clock.set('2026-10-24T17:59:00Z');
      expect((await get(late.id)).state).toBe('wait');
      clock.set('2026-10-24T18:00:00Z');
      expect((await get(late.id)).state).toBe('expired');
      expect((await accept(late.id, lines)).written).toBe(0);
      expect(await waiting()).toEqual([]);
      expect((await reportRow(r1)).amount).toBe(900_000);
    });

    it('видит и решает только автор: не владелец и не другая организация', async () => {
      const { id, r1 } = await sums();
      const line = (await get(id)).lines[0]!.id;
      for (const cookie of [owner, accB]) {
        const res = await apiRequest(f.app, 'GET', `/api/ai/proposals/${id}`, cookie);
        expect(res.status).toBe(404);
        expect(await code(res)).toBe('ai_proposal_not_found');
        for (const [step, body] of [
          ['accept', { lines: [line] }],
          ['reject', undefined],
          ['text', { lines: [{ id: line, text: 'x' }] }],
          ['send', undefined],
          ['copied', { line }],
        ] as const)
          expect((await post(id, step, body, cookie)).status, step).toBe(404);
        expect(await waiting(cookie)).toEqual([]);
      }
      expect((await apiRequest(f.app, 'GET', `/api/ai/proposals/${id}`)).status).toBe(401);
      expect((await reportRow(r1)).amount).toBe(900_000);
    });

    it('владелец выключил ИИ, закрыл раздел или действие после предложения — не принимается', async () => {
      const { id, r1 } = await sums();
      const lines = (await get(id)).lines.map((l) => l.id);
      await settings({ aiEnabled: false });
      expect((await get(id)).stop).toBe('Подключение ИИ выключено владельцем организации');
      const off = await post(id, 'accept', { lines });
      expect(off.status).toBe(403);
      expect(await code(off)).toBe('ai_proposal_stop');
      await settings({ aiEnabled: true, aiAccess: { all: { rep: { r: false } } } });
      expect((await post(id, 'accept', { lines })).status).toBe(403);
      await settings({ aiAccess: {}, aiActs: { ...ACTS(), rep_sum: [] } });
      expect((await get(id)).stop).toContain('Действие не включено: «Изменить сумму к уплате»');
      expect((await post(id, 'accept', { lines })).status).toBe(403);
      expect((await reportRow(r1)).amount).toBe(900_000);
      const closed = await ask('propose_report_sums', { rows: [{ inn: INN_A, amount: 1 }] });
      expect(closed.failed).toBe(true);
      expect(closed.text).toContain('Его включает владелец организации');
      expect(await log()).toMatchObject({ result: 'refused' });
    });

    it('предел в день: записано сколько можно, остальное ждёт следующего дня', async () => {
      await settings({ aiDayLimit: 1 });
      const { id, r1, r2 } = await sums();
      const p = await get(id);
      const done = await accept(
        id,
        p.lines.map((l) => l.id),
      );
      expect(done.written).toBe(1);
      expect(done.why).toBe(
        'Предел изменений на сегодня исчерпан: строк в день на сотрудника — 1. Ждут завтра: 1',
      );
      expect(done.proposal).toMatchObject({
        state: 'wait',
        stop: null,
        limit: { left: 0, max: 1 },
      });
      expect(done.proposal.lines.map((l) => l.state)).toEqual(['accepted', 'wait']);
      const rest = p.lines[1]!.id;
      expect((await accept(id, [rest])).written).toBe(0);
      expect((await reportRow(r2)).amount).toBeNull();
      // Новые сутки по Бишкеку — принимается остаток; уже записанное второй раз не пишется.
      const was = (await reportRow(r1)).version;
      clock.set('2026-10-18T18:01:00Z');
      const next = await accept(
        id,
        p.lines.map((l) => l.id),
      );
      expect(next).toMatchObject({ written: 1, why: null, proposal: { state: 'done' } });
      expect((await reportRow(r2)).amount).toBe(400_000);
      expect((await reportRow(r1)).version).toBe(was);
    });

    it('предел не обойти двумя «Принять» сразу; отклонённый остаток записанное не трогает', async () => {
      await settings({ aiDayLimit: 1 });
      const { id, r1 } = await sums();
      const second = await ask('propose_report_sums', { rows: [{ inn: INN_2, amount: 7 }] });
      const [a, b] = [await get(id), await get(second.id)];
      const both = await Promise.all([
        accept(id, [a.lines[0]!.id]),
        accept(b.id, [b.lines[0]!.id]),
      ]);
      expect(both.map((x) => x.written).sort()).toEqual([0, 1]);
      await admin().delete(schema.aiProposalLines);
      await admin().delete(schema.aiProposals);
      await admin().update(schema.reports).set({ amount: null }).where(eq(schema.reports.id, r1));
      const third = await ask('propose_report_sums', {
        rows: [
          { inn: INN_A, amount: 9 },
          { inn: INN_2, amount: 8 },
        ],
      });
      const c = await get(third.id);
      await accept(
        c.id,
        c.lines.map((l) => l.id),
      );
      expect((await post(c.id, 'reject')).status).toBe(200);
      const over = await get(c.id);
      expect(over.state).toBe('done');
      expect(over.lines.map((l) => l.state)).toEqual(['accepted', 'rejected']);
    });

    it('чужой контрагент, чужая организация и неясный отчёт — в «Не вошло», а не в предложении', async () => {
      await report(cpA, '2026-09-01');
      await report(cpA, '2026-08-01');
      const made = await ask('propose_report_sums', {
        rows: [
          { inn: INN_CHIEF, amount: 1 },
          { inn: INN_B, amount: 1 },
          { inn: INN_A, amount: 1 },
          { inn: INN_2, amount: 1 },
        ],
      });
      expect(made.id).toBe('');
      expect(made.text).toContain(`контрагента с ИНН ${INN_CHIEF} среди ваших нет`);
      expect(made.text).toContain(`контрагента с ИНН ${INN_B} среди ваших нет`);
      expect(made.text).toContain('подходит несколько отчётов');
      expect(made.text).toContain('нет такого отчёта к сдаче');
      expect(await admin().select().from(schema.aiProposals)).toEqual([]);
    });
  });

  it('«Делать сразу»: сумма записана без «Принять», в журнале «Сделано сразу»', async () => {
    await settings({ aiFast: true });
    const { id, r1 } = await sums();
    expect((await reportRow(r1)).amount).toBe(1_200_000);
    expect((await audit(cpA, 'report'))[0]).toMatchObject({ via: 'ai' });
    expect(await get(id)).toMatchObject({ state: 'done', direct: true });
    expect(await log()).toMatchObject({ result: 'direct', rows: 2 });
    expect(await waiting()).toEqual([]);
    // Владелец разрешил, а сотрудник у себя не включил — обычное предложение.
    await ownFast(false);
    try {
      const next = await ask('propose_report_sums', { rows: [{ inn: INN_A, amount: 5 }] });
      expect((await get(next.id)).state).toBe('wait');
      expect((await reportRow(r1)).amount).toBe(1_200_000);
    } finally {
      await ownFast(true);
    }
  });

  it('«Делать сразу» сверх предела: остаток ждёт «Принять», Claude называет причину', async () => {
    await settings({ aiFast: true, aiDayLimit: 1 });
    const { id, text, r1, r2 } = await sums();
    expect(text).toContain('Ждут завтра: 1');
    expect(await get(id)).toMatchObject({ state: 'wait', direct: false });
    expect((await reportRow(r1)).amount).toBe(1_200_000);
    expect((await reportRow(r2)).amount).toBeNull();
    expect((await waiting()).map((x) => x.kind)).toEqual(['ai_prop']);
    const none = await ask('propose_report_sums', { rows: [{ inn: INN_2, amount: 3 }] });
    expect(none.failed).toBe(false);
    expect(none.text).toContain('Предел изменений на сегодня исчерпан');
    expect(await get(none.id)).toMatchObject({ state: 'wait', direct: false });
  });

  it('показатели: предложение и запись; занятый другим значением не затирается', async () => {
    const rows = [
      { inn: INN_A, indicator: 'выручка', month: '2026-09', value: 1500.5 },
      { inn: INN_A, indicator: 'Количество сотрудников', month: '2026-09', value: 7 },
      { inn: INN_A, indicator: 'Количество сотрудников', month: '2026-08', value: 7.5 },
      { inn: INN_A, indicator: 'Погода', month: '2026-09', value: 1 },
      { inn: INN_CHIEF, indicator: 'Выручка', month: '2026-09', value: 1 },
      { inn: INN_A, indicator: 'Выручка', month: '2026-08', value: 1 },
      { inn: INN_A, indicator: 'Выручка', month: '2026-08', value: 2 },
    ];
    const made = await ask('propose_indicators', { rows });
    expect(made.text).toContain('нужно целое число');
    expect(made.text).toContain('такого показателя нет');
    expect(made.text).toContain('указано дважды');
    const p = await get(made.id);
    expect(p.lines.map((l) => l.cells[2])).toEqual(['пусто', 'пусто']);
    // Другой сотрудник тем временем внёс число сотрудников.
    await admin().insert(schema.indicatorValues).values({
      orgId: f.a.orgId,
      contractorId: cpA,
      indicatorId: staffCount,
      month: '2026-09',
      value: 900,
    });
    const done = await accept(
      made.id,
      p.lines.map((l) => l.id),
    );
    expect(done.proposal.lines.map((l) => l.state)).toEqual(['accepted', 'changed']);
    const values = await admin()
      .select({ i: schema.indicatorValues.indicatorId, v: schema.indicatorValues.value })
      .from(schema.indicatorValues)
      .where(eq(schema.indicatorValues.contractorId, cpA));
    expect(new Map(values.map((x) => [x.i, x.v]))).toEqual(
      new Map([
        [revenue, 150_050],
        [staffCount, 900],
      ]),
    );
    expect((await audit(cpA, 'indicator_value'))[0]).toMatchObject({ via: 'ai' });
    // «История значений» во «Вводе за месяц» — с пометкой «через ИИ».
    const entry = await apiRequest(
      f.app,
      'GET',
      `/api/kpi/entry?${new URLSearchParams({ contractorId: cpA, month: '2026-09' }).toString()}`,
      acc,
    );
    expect(entry.status, await entry.clone().text()).toBe(200);
    expect(((await entry.json()) as { history: unknown[] }).history).toEqual([
      expect.objectContaining({ indicatorId: revenue, via: 'ai' }),
    ]);
  });

  describe('«Отменить изменение» из журнала (П16)', () => {
    const record = async (id: number, cookie = acc) =>
      ok(AiLogRecord, await apiRequest(f.app, 'GET', `/api/ai/log/${id}`, cookie));
    const undoRaw = (id: number, cookie = acc, reason = '') =>
      apiRequest(f.app, 'POST', `/api/ai/log/${id}/undo`, cookie, { reason });
    const undo = async (id: number, cookie = acc) =>
      (await ok(AiUndone, await undoRaw(id, cookie))).undone;

    /** Приняты обе суммы: 9 000 → 12 000 и «не указана» → 4 000. */
    async function accepted() {
      const made = await sums();
      const p = await get(made.id);
      const done = await accept(
        made.id,
        p.lines.map((l) => l.id),
      );
      expect(done.written).toBe(2);
      return { ...made, entry: (await log()).id };
    }

    it('возвращает прежние суммы, и пустую; второе нажатие ничего не меняет', async () => {
      const { r1, r2, entry } = await accepted();
      const seen = (await record(entry)).undo!;
      expect(seen).toMatchObject({ why: null, reason: false, head: ['Контрагент', 'Отчёт'] });
      expect(seen.lines.map((l) => [l.now, l.back].map(plain))).toEqual([
        ['12 000 сом', '9 000 сом'],
        ['4 000 сом', 'не указана'],
      ]);
      expect((await Promise.all([undo(entry), undo(entry)])).sort()).toEqual([0, 2]);
      expect((await reportRow(r1)).amount).toBe(900_000);
      expect((await reportRow(r2)).amount).toBeNull();
      const [hist] = await audit(cpA, 'report');
      expect(hist).toMatchObject({ via: 'ai_undo' });
      const row = await log();
      expect(row).toMatchObject({
        result: 'undone',
        rows: 2,
        section: 'rep',
        args: 'Нажато «Отменить изменение»',
      });
      expect(row.title).toMatch(/^Отмена: /);
      expect((await record(entry)).undo!.why).toMatch(
        /^Уже отменено \d\d\.\d\d\.\d{4} \d\d:\d\d, [^{]+$/,
      );
      // Саму отмену отменять нечем, запрос без записи — тоже.
      expect((await record(row.id)).undo).toBeNull();
      expect((await undoRaw(row.id)).status).toBe(404);
    });

    it('сумму с тех пор изменили или отчёт сдали — нельзя, остальные строки возвращаются', async () => {
      const { r1, r2, entry } = await accepted();
      await admin()
        .update(schema.reports)
        .set({ amount: 777, version: sql`version + 1` })
        .where(eq(schema.reports.id, r1));
      const seen = (await record(entry)).undo!;
      expect(seen.why).toBeNull();
      expect(seen.lines.map((l) => l.why)).toEqual(['Запись с тех пор изменили', null]);
      expect(await undo(entry)).toBe(1);
      expect((await reportRow(r1)).amount).toBe(777);
      expect((await reportRow(r2)).amount).toBeNull();

      await admin().delete(schema.reports);
      const next = await accepted();
      await admin()
        .update(schema.reports)
        .set({ status: 'submitted', submittedOn: '2026-10-18' })
        .where(eq(schema.reports.contractorId, cpA));
      expect((await record(next.entry)).undo!.lines[0]!.why).toBe('Запись с тех пор изменили');
      expect(await undo(next.entry)).toBe(1);
      expect((await reportRow(next.r1)).amount).toBe(1_200_000);
    });

    it('владелец отменяет чужое, другой сотрудник и другая организация — нет', async () => {
      const { r1, entry } = await accepted();
      for (const [login, cookie] of [
        ['chief-a', await signIn(f.app, 'chief-a', TEST_PASSWORD)],
        ['acc-b', accB],
        ['owner-b', await signIn(f.app, 'owner-b', TEST_PASSWORD)],
      ] as const) {
        expect((await undoRaw(entry, cookie)).status, login).toBe(404);
      }
      expect((await reportRow(r1)).amount).toBe(1_200_000);
      // Действие закрыто и ИИ выключен: отменяет человек, а не ИИ.
      await settings({ aiEnabled: false, aiActs: {} });
      expect(await undo(entry, owner)).toBe(2);
      expect((await reportRow(r1)).amount).toBe(900_000);
      const [row] = await admin()
        .select()
        .from(schema.aiLog)
        .where(eq(schema.aiLog.userId, f.a.ownerUserId))
        .orderBy(desc(schema.aiLog.id))
        .limit(1);
      expect(row).toMatchObject({ result: 'undone', rows: 2 });
      expect(row!.args).toContain('изменение ИИ сотрудника');
    });

    it('право сняли или отчёт передали другому — причина вместо отмены', async () => {
      const { r1, r2, entry } = await accepted();
      await withoutRight('changeSum', async () => {
        expect((await record(entry)).undo!.why).toMatch(/^Нет права «.+»: его выдаёт владелец/);
        expect(await undo(entry)).toBe(0);
      });
      const chief = f.people['chief-a']!.employeeId;
      await admin().update(schema.reports).set({ responsibleEmployeeId: chief });
      await admin()
        .update(schema.contractors)
        .set({ responsibleEmployeeId: chief })
        .where(eq(schema.contractors.id, cp2));
      try {
        const lines = (await record(entry)).undo!.lines.map((l) => l.why);
        expect(lines[1]).toBe('Запись удалена или вам не доступна');
        await undo(entry);
        expect((await reportRow(r2)).amount).toBe(400_000);
      } finally {
        await admin()
          .update(schema.contractors)
          .set({ responsibleEmployeeId: f.people['acc-a']!.employeeId })
          .where(eq(schema.contractors.id, cp2));
      }
      expect((await reportRow(r1)).id).toBe(r1);
    });

    it('показатель возвращается; созданную задачу не отменяют', async () => {
      await settings({ aiFast: true });
      const month = '2026-07';
      await ask('propose_indicators', {
        rows: [{ inn: INN_A, indicator: 'Выручка', month, value: 10 }],
      });
      const value = async () =>
        (
          await admin()
            .select()
            .from(schema.indicatorValues)
            .where(
              and(
                eq(schema.indicatorValues.contractorId, cpA),
                eq(schema.indicatorValues.month, month),
              ),
            )
        )[0]?.value ?? null;
      expect(await value()).toBe(1000);
      expect(await undo((await log()).id)).toBe(1);
      expect(await value()).toBeNull();
      await ask('propose_tasks', { tasks: [{ title: 'Отмена задачи', due: '2026-10-25' }] });
      const entry = (await log()).id;
      expect((await record(entry)).undo!.why).toBe(
        'Созданное убирают обычными действиями на его экране',
      );
      expect(await undo(entry)).toBe(0);
    });
  });

  it('задача и комментарий: «Делать сразу» ставит задачу, комментарий — «через ИИ»', async () => {
    await settings({ aiFast: true });
    const made = await ask('propose_tasks', {
      tasks: [
        {
          title: 'Запросить акт сверки',
          description: 'За третий квартал',
          due: '2026-10-25',
          inn: INN_A,
        },
        { title: 'Проверить счёт', due: '2026-10-25', executor: 'chief-a' },
        { title: 'Чужому', due: '2026-10-25', executor: 'Нет Такого' },
      ],
    });
    expect(made.failed, made.text).toBe(false);
    expect(made.text).toContain('«Нет Такого» нет среди исполнителей');
    const [task] = await admin()
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.title, 'Запросить акт сверки'));
    expect(task).toMatchObject({
      contractorId: cpA,
      dueDate: '2026-10-25',
      status: 'todo',
      executorEmployeeId: f.people['acc-a']!.employeeId,
    });
    // Описание видно в предложении; другому исполнителю пришло обычное уведомление.
    expect((await get(made.id)).lines[0]!.cells[0]).toBe('Запросить акт сверки\nЗа третий квартал');
    const toChief = await admin()
      .select()
      .from(schema.bellNotifications)
      .where(eq(schema.bellNotifications.userId, f.people['chief-a']!.userId));
    expect(JSON.stringify(toChief)).toContain('Проверить счёт');
    await settings({ aiFast: false });
    const note = await ask('propose_task_comments', {
      comments: [
        { task: 'запросить акт сверки', text: 'Акт получен' },
        { task: 'Нет такой', text: 'x' },
      ],
    });
    expect(note.text).toContain('задачи «Нет такой» среди ваших нет');
    const comments = () =>
      admin().select().from(schema.taskComments).where(eq(schema.taskComments.taskId, task!.id));
    expect(await comments()).toEqual([]);
    const p = await get(note.id);
    expect((await accept(note.id, [p.lines[0]!.id])).written).toBe(1);
    expect(await comments()).toEqual([expect.objectContaining({ text: 'Акт получен', via: 'ai' })]);
  });

  describe('сообщение клиенту', () => {
    const TEXT = 'Добрый день! Пришлите, пожалуйста, выписку за сентябрь.';
    const write = async (
      messages: { inn: string; text: string }[] = [{ inn: INN_A, text: TEXT }],
    ) => {
      const made = await ask('propose_client_message', { messages });
      expect(made.id, made.text).not.toBe('');
      return get(made.id);
    };
    const take = (p: AiProposal, only = p.lines) =>
      post(p.id, 'text', { lines: only.map((l) => ({ id: l.id, text: l.message!.text })) });
    const send = async (id: string) => ok(AiMessageSent, await post(id, 'send'));

    it('два шага даже в «Делать сразу»: второе «Отправить» не отправляет', async () => {
      await settings({ aiFast: true });
      await linkClient(cpA, CLIENT_1, 'client_one');
      const p = await write();
      expect(p).toMatchObject({ kind: 'message', steps: true, state: 'wait' });
      expect(p.lines[0]!.message).toMatchObject({ name: NAME_A, inn: INN_A, text: TEXT });
      expect(p.lines[0]!.message!.recipients).toHaveLength(1);
      // Без «Принять текст» отправлять нечего; обычным «Принять» сообщение не уходит.
      expect((await send(p.id)).sent).toEqual([]);
      expect((await post(p.id, 'accept', { lines: [p.lines[0]!.id] })).status).toBe(409);
      expect(tg.sent).toEqual([]);

      const text = await ok(
        AiProposal,
        await post(p.id, 'text', { lines: [{ id: p.lines[0]!.id, text: `${TEXT} Спасибо.` }] }),
      );
      expect(text.state).toBe('text');
      expect(tg.sent).toEqual([]);
      expect(await log()).toMatchObject({ result: 'accepted' });
      expect((await waiting()).map((x) => x.kind)).toEqual(['ai_send']);

      const both = await Promise.all([send(p.id), send(p.id)]);
      expect(both.flatMap((x) => x.sent)).toEqual([{ contractorId: cpA, name: NAME_A }]);
      expect(tg.sent).toHaveLength(1);
      expect(tg.sent[0]).toMatchObject({ chatId: CLIENT_1 });
      expect(tg.sent[0]!.text).toContain(`${TEXT} Спасибо.`);
      expect(JSON.stringify(tg.sent[0]!.options.keyboard)).toContain('Вопрос бухгалтеру');
      expect(await log()).toMatchObject({ result: 'sent', rows: 1 });
      const [hist] = await audit(cpA, 'contractor_page');
      expect(hist).toMatchObject({ action: 'page_tg_pay', via: 'ai' });
      expect(hist!.changes).toEqual([
        { field: 'tgText', to: { recipients: 1, text: `${TEXT} Спасибо.` } },
      ]);
      expect((await get(p.id)).state).toBe('done');
      expect(await waiting()).toEqual([]);

      // «Вопрос бухгалтеру» под сообщением — действующая кнопка.
      tg.answers.length = 0;
      const press = await sendToBot(
        f.app,
        telegramPress(botPressData(CP_TG_ASK_ACTION, 'ai'), CLIENT_1!, tg.messageIds.at(-1)!),
      );
      expect(press.status).toBe(200);
      expect(tg.sent.at(-1)!.text).toContain('вопрос');
    });

    it('Telegram не принял — текст ждёт, повтор шлёт ту же запись; одному ушло — не повторяется', async () => {
      await linkClient(cpA, CLIENT_1, 'client_one');
      const p = await write();
      await take(p);
      tg.failNext({ ok: false, error: 'временно', retryable: true } as never);
      const bad = await send(p.id);
      expect(bad).toMatchObject({ sent: [], proposal: { state: 'text' } });
      expect(bad.why).toBeTruthy();
      expect((await send(p.id)).sent).toHaveLength(1);
      expect(await admin().select().from(schema.contractorTelegramMessages)).toHaveLength(1);
    });

    it('клиент без Telegram: «Отправить» не отправляет, «Скопировать текст» закрывает', async () => {
      const p = await write();
      expect(p.lines[0]!.why).toBe('У клиента не подключён Telegram');
      await take(p);
      expect(await send(p.id)).toMatchObject({ sent: [], why: 'У клиента не подключён Telegram' });
      const done = await ok(AiProposal, await post(p.id, 'copied', { line: p.lines[0]!.id }));
      expect(done).toMatchObject({ state: 'done', lines: [{ state: 'copied' }] });
      expect(tg.sent).toEqual([]);
    });

    it('двум клиентам — каждому своё; снятому не пишем', async () => {
      await linkClient(cpA, CLIENT_1, 'client_one');
      await linkClient(cp2, CLIENT_2, 'client_two');
      const p = await write([
        { inn: INN_A, text: 'Первому' },
        { inn: INN_2, text: 'Второму' },
      ]);
      await take(p, [p.lines[1]!]);
      const res = await send(p.id);
      expect(res.sent.map((x) => x.contractorId)).toEqual([cp2]);
      expect(res.proposal.lines.map((l) => l.state)).toEqual(['rejected', 'sent']);
      expect(tg.sent.map((m) => m.chatId)).toEqual([CLIENT_2]);
    });

    it('не больше 5 сообщений клиенту в час', async () => {
      await linkClient(cpA, CLIENT_1, 'client_one');
      for (let i = 0; i < 5; i++) {
        const p = await write([{ inn: INN_A, text: `Письмо ${i}` }]);
        await take(p);
        expect((await send(p.id)).sent).toHaveLength(1);
      }
      const p = await write();
      await take(p);
      expect(await send(p.id)).toMatchObject({
        sent: [],
        why: 'Одному клиенту — не больше 5 сообщений в час',
      });
      expect(tg.sent).toHaveLength(5);
      await admin()
        .update(schema.contractorTelegramMessages)
        .set({ createdAt: sql`now() - interval '61 minutes'` });
      expect((await send(p.id)).sent).toHaveLength(1);
    });

    it('без права «Страница контрагента» и с выключенным Telegram — отказ', async () => {
      await linkClient(cpA, CLIENT_1, 'client_one');
      const p = await write();
      await take(p);
      await settings({ features: { telegram: false, cppage: true, tasks: true } });
      const off = await post(p.id, 'send');
      expect(off.status).toBe(200);
      expect(await off.json()).toMatchObject({
        sent: [],
        why: expect.stringMatching(TG_OFF) as unknown,
      });
      expect(tg.sent).toEqual([]);
      await settings({ features: { telegram: true, cppage: true } });
      await withoutRight('cpPage', async () => {
        expect((await post(p.id, 'send')).status).toBe(403);
        // Чей Telegram подключён у клиента, без права не видно и в прежнем предложении.
        expect((await get(p.id)).lines[0]!.message).toMatchObject({ text: TEXT, recipients: [] });
      });
      expect(tg.sent).toEqual([]);
    });

    it('клиента передали другому после «Принять текст» — не отправляем', async () => {
      await linkClient(cpA, CLIENT_1, 'client_one');
      const p = await write();
      await take(p);
      const give = (login: string) =>
        admin()
          .update(schema.contractors)
          .set({ responsibleEmployeeId: f.people[login]!.employeeId })
          .where(eq(schema.contractors.id, cpA));
      await give('chief-a');
      try {
        expect(await send(p.id)).toMatchObject({
          sent: [],
          why: 'Контрагент вам больше не доступен',
        });
      } finally {
        await give('acc-a');
      }
      expect(tg.sent).toEqual([]);
    });

    it('два Telegram клиента, один не принял: клиент извещён, повтор не дублирует', async () => {
      await linkClient(cpA, CLIENT_1, 'client_one');
      await linkClient(cpA, CLIENT_2, 'client_two');
      const p = await write();
      await take(p);
      tg.failNext({ ok: false, error: 'временно', retryable: true } as never);
      expect((await send(p.id)).sent).toHaveLength(1);
      expect((await send(p.id)).sent).toEqual([]);
      expect(tg.sent).toHaveLength(1);
      expect((await get(p.id)).state).toBe('done');
      // В журнале — только тот, кому ушло.
      const entry = await log();
      expect(JSON.stringify(entry.answer)).toContain('client_two');
      expect(JSON.stringify(entry.answer)).not.toContain('client_one');
    });

    it('ИИ выключили посреди рассылки — остальным клиентам не уходит', async () => {
      await linkClient(cpA, CLIENT_1, 'client_one');
      await linkClient(cp2, CLIENT_2, 'client_two');
      const p = await write([
        { inn: INN_A, text: 'Первому' },
        { inn: INN_2, text: 'Второму' },
      ]);
      await take(p);
      const original = tg.sendMessage.bind(tg);
      const spy = vi.spyOn(tg, 'sendMessage').mockImplementationOnce(async (...args) => {
        const res = await original(...args);
        await settings({ aiEnabled: false });
        return res;
      });
      try {
        const res = await post(p.id, 'send');
        expect(res.status, await res.clone().text()).toBe(200);
        const done = AiMessageSent.parse(await res.json());
        expect(done.sent).toHaveLength(1);
        expect(done.why).toBe('Подключение ИИ выключено владельцем организации');
        expect(tg.sent).toHaveLength(1);
        expect(done.proposal.state).toBe('text');
      } finally {
        spy.mockRestore();
      }
    });

    it('«Скопировать текст» во время сорвавшейся отправки — неушедшая строка снова ждёт', async () => {
      await linkClient(cpA, CLIENT_1, 'client_one');
      const p = await write([
        { inn: INN_A, text: 'Первому' },
        { inn: INN_2, text: 'Второму' },
      ]);
      await take(p);
      const spy = vi.spyOn(tg, 'sendMessage').mockImplementationOnce(async () => {
        const other = p.lines.find((l) => l.message!.inn === INN_2)!;
        expect((await post(p.id, 'copied', { line: other.id })).status).toBe(200);
        expect((await get(p.id)).state).toBe('done');
        throw new Error('связь оборвалась');
      });
      try {
        expect(await send(p.id)).toMatchObject({ sent: [], proposal: { state: 'text' } });
      } finally {
        spy.mockRestore();
      }
      expect((await send(p.id)).sent).toHaveLength(1);
      expect((await get(p.id)).state).toBe('done');
    });

    it('один клиент не принял — остальным ушло, повтор после «Изменить текст» шлёт новый текст', async () => {
      await linkClient(cpA, CLIENT_1, 'client_one');
      await linkClient(cp2, CLIENT_2, 'client_two');
      const p = await write([
        { inn: INN_A, text: 'Первому' },
        { inn: INN_2, text: 'Второму' },
      ]);
      await take(p);
      tg.failNext({ ok: false, error: 'временно', retryable: true } as never);
      const part = await send(p.id);
      expect(part.sent).toHaveLength(1);
      expect(part.proposal.state).toBe('text');
      const left = part.proposal.lines.find((l) => l.state === 'text')!;
      await ok(
        AiProposal,
        await post(p.id, 'text', { lines: [{ id: left.id, text: 'Поправлено' }] }),
      );
      expect((await send(p.id)).proposal.state).toBe('done');
      expect(tg.sent).toHaveLength(2);
      expect(tg.sent[1]!.text).toContain('Поправлено');
    });

    it('пустой и длинный текст — 400; закрытое предложение текстом не открыть', async () => {
      const p = await write();
      const line = p.lines[0]!.id;
      for (const text of [' ', 'я'.repeat(1001)])
        expect((await post(p.id, 'text', { lines: [{ id: line, text }] })).status).toBe(400);
      expect((await post(p.id, 'reject')).status).toBe(200);
      const res = await post(p.id, 'text', { lines: [{ id: line, text: 'x' }] });
      expect(res.status).toBe(409);
      expect(await code(res)).toBe('ai_proposal_over');
    });

    it('клиент указан дважды — ему не пишем ничего', async () => {
      const made = await ask('propose_client_message', {
        messages: [
          { inn: INN_A, text: 'Раз' },
          { inn: INN_A, text: 'Два' },
        ],
      });
      expect(made.id).toBe('');
      expect(made.text).toContain('клиент указан дважды');
    });

    // Последним: блокировка закрывает и само подключение ИИ.
    it('сотрудника заблокировали посреди рассылки — остальным клиентам не уходит', async () => {
      await linkClient(cpA, CLIENT_1, 'client_one');
      await linkClient(cp2, CLIENT_2, 'client_two');
      const p = await write([
        { inn: INN_A, text: 'Первому' },
        { inn: INN_2, text: 'Второму' },
      ]);
      await take(p);
      const me = eq(schema.employees.id, f.people['acc-a']!.employeeId);
      const active = (value: boolean) =>
        f.t.admin.db.update(schema.employees).set({ active: value }).where(me);
      const original = tg.sendMessage.bind(tg);
      const spy = vi.spyOn(tg, 'sendMessage').mockImplementationOnce(async (...args) => {
        const res = await original(...args);
        await active(false);
        return res;
      });
      try {
        await post(p.id, 'send');
        expect(tg.sent).toHaveLength(1);
      } finally {
        spy.mockRestore();
        await active(true);
      }
    });
  });

  it('что ИИ меняет: у каждого инструмента своё действие, оплаты, архива, прав и удаления нет', async () => {
    const { AI_TOOLS } = await import('./tools');
    const staff = AI_TOOLS.filter((x) => x.who === 'staff');
    // Без действия инструмент сотрудника ничего не меняет: включить его владельцу негде.
    expect(staff.filter((x) => x.write)).toEqual([]);
    expect(Object.fromEntries(staff.flatMap((x) => (x.act ? [[x.name, x.act]] : [])))).toEqual({
      propose_report_sums: 'rep_sum',
      propose_indicators: 'kpi',
      propose_tasks: 'tasks',
      propose_task_comments: 'comments',
      propose_client_message: 'message',
      propose_report_status: 'rep_work',
      propose_report_submitted: 'rep_done',
      propose_report_not_required: 'rep_none',
      propose_report_due: 'rep_due',
      propose_report_responsible: 'rep_resp',
      propose_new_reports: 'rep_make',
      propose_new_contractors: 'cp_new',
      propose_contractor_edit: 'cp_edit',
      propose_contractor_tax: 'cp_tax',
      propose_contractor_responsible: 'cp_resp',
      propose_contractor_reports: 'cp_types',
      propose_contractor_service: 'cp_pause',
      propose_service_fee: 'cp_fee',
      propose_firm_expense: 'ma_exp',
      propose_firm_payment: 'ma_pay',
      propose_firm_move: 'ma_move',
      calculate_payroll: 'ma_calc',
      propose_premium: 'ma_prem',
      propose_absence: 'ma_prem',
      propose_payout: 'ma_out',
    });
    const named = staff.filter((x) => x.name.startsWith('propose_') && !x.act);
    expect(named).toEqual([]);
  });
});
