import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FixedClock } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { AI_ACTIONS, type AiAction, type AiActs } from '@buhuchet/domain';
import { AiProposal, AiProposalAccepted, AiUndone } from '@buhuchet/shared';
import { and, desc, eq, isNotNull, ne, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

/*
 * Отчёты через ИИ и «Мой план на день» (доработки 25.12.2026, П14–П16; прототип v221 `AI_ROW.rep_*`,
 * `my_day_plan`). Сегодня в тестах — воскресенье 18.10.2026 (`createTestDeps`).
 */

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const MCP = 'http://localhost:3000/api/mcp';
const TODAY = '2026-10-18T04:00:00Z';
const INN_A = '03744097401851';
const INN_CHIEF = '21503199000123';
const INN_B = '03744097401852';
const plain = (s: string) => s.replaceAll('\u00a0', ' ');

const ACTIONS = ['rep_work', 'rep_done', 'rep_none', 'rep_due', 'rep_resp', 'rep_make'] as const;
type ReportAct = (typeof ACTIONS)[number];
const SEPTEMBER = { inn: INN_A, report: 'НДС', month: '2026-09' };
/** Вместо имени сотрудника — `CHIEF`: оно известно только после наполнения базы. */
const CHIEF = '<начальник>';
/** Обычная просьба каждого действия об отчёте НДС за сентябрь; разовый — за август, которого нет. */
const ASKS: Record<ReportAct, [tool: string, args: object]> = {
  rep_work: ['propose_report_status', { rows: [{ ...SEPTEMBER, status: 'in_progress' }] }],
  rep_done: ['propose_report_submitted', { rows: [SEPTEMBER] }],
  rep_none: ['propose_report_not_required', { rows: [SEPTEMBER] }],
  rep_due: [
    'propose_report_due',
    { rows: [{ ...SEPTEMBER, due: '2026-10-30', reason: 'Письмо налогового органа' }] },
  ],
  rep_resp: ['propose_report_responsible', { rows: [{ ...SEPTEMBER, person: CHIEF }] }],
  rep_make: [
    'propose_new_reports',
    { rows: [{ ...SEPTEMBER, month: '2026-08', kind: 'extra', due: '2026-10-27' }] },
  ],
};

describe.skipIf(!databaseAvailable())('Отчёты через ИИ и «Мой план на день»', () => {
  let f: Fixture;
  let clock: FixedClock;
  let owner: string;
  let acc: string;
  let clientId: string;
  let token: string;
  let cpA: string;
  let cpChief: string;
  let chief: { id: string; shortName: string };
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

  /** Соединения тестовой базы, которые ждут чужую блокировку. */
  const blocked = () =>
    admin().execute(
      sql`select pid from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
    );
  const fill = (args: object) =>
    JSON.parse(JSON.stringify(args).replaceAll(CHIEF, chief.shortName)) as object;
  /** Предложение действия; без строк тест дальше не идёт. */
  async function propose(act: ReportAct, args: object = ASKS[act][1]) {
    const res = await ask(ASKS[act][0], fill(args));
    expect(res.failed, res.text).toBe(false);
    expect(res.id, res.text).not.toBe('');
    return res;
  }
  const post = (id: string, step: string, body?: unknown, cookie = acc) =>
    apiRequest(f.app, 'POST', `/api/ai/proposals/${id}/${step}`, cookie, body);
  async function ok<T>(schemaOf: { parse(v: unknown): T }, res: Response): Promise<T> {
    expect(res.status, await res.clone().text()).toBe(200);
    return schemaOf.parse(await res.json());
  }
  const code = async (res: Response) =>
    ((await res.json()) as { error: { code: string } }).error.code;
  const get = async (id: string) =>
    ok(AiProposal, await apiRequest(f.app, 'GET', `/api/ai/proposals/${id}`, acc));
  /** «Принять»: названные строки или все. */
  const accept = async (id: string, lines?: string[]) =>
    ok(
      AiProposalAccepted,
      await post(id, 'accept', { lines: lines ?? (await get(id)).lines.map((l) => l.id) }),
    );
  const mine = () => eq(schema.aiLog.userId, f.people['acc-a']!.userId);
  const lastLog = async () =>
    (
      await admin()
        .select()
        .from(schema.aiLog)
        .where(mine())
        .orderBy(desc(schema.aiLog.id))
        .limit(1)
    )[0]!;
  /** «Отменить изменение» последней принятой записи журнала. */
  async function undo(reason = '') {
    const { aiLog } = schema;
    const [entry] = await admin()
      .select({ id: aiLog.id })
      .from(aiLog)
      .where(and(mine(), isNotNull(aiLog.lineIds), ne(aiLog.result, 'undone')))
      .orderBy(desc(aiLog.id))
      .limit(1);
    return apiRequest(f.app, 'POST', `/api/ai/log/${entry!.id}/undo`, acc, { reason });
  }
  const audit = (entityId: string) =>
    admin()
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, entityId))
      .orderBy(desc(schema.auditLog.id));
  const statuses = (entityId: string) =>
    admin()
      .select()
      .from(schema.statusHistory)
      .where(eq(schema.statusHistory.entityId, entityId))
      .orderBy(desc(schema.statusHistory.id));

  async function contractor(orgId: string, name: string, inn: string, login: string) {
    const [added] = await admin()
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
    return added!.id;
  }
  type ReportValues = typeof schema.reports.$inferInsert;
  /** Отчёт НДС за сентябрь: сдать и оплатить до 20.10, сумма — ноль. */
  async function report(patch: Partial<ReportValues> = {}) {
    const dueDate = patch.dueDate ?? '2026-10-20';
    const [added] = await admin()
      .insert(schema.reports)
      .values({
        orgId: f.a.orgId,
        contractorId: cpA,
        responsibleEmployeeId: f.people['acc-a']!.employeeId,
        reportTypeCode: 'nds',
        period: 'M',
        periodStart: '2026-09-01',
        act: 'both',
        dueBase: dueDate,
        dueDate,
        payDue: dueDate,
        amount: 0,
        ...patch,
      })
      .returning({ id: schema.reports.id });
    return added!.id;
  }
  const row = async (id: string) =>
    (await admin().select().from(schema.reports).where(eq(schema.reports.id, id)))[0]!;
  const set = (id: string, patch: Partial<ReportValues>) =>
    admin().update(schema.reports).set(patch).where(eq(schema.reports.id, id));
  const settings = (patch: Partial<typeof schema.orgSettings.$inferInsert>) =>
    admin().update(schema.orgSettings).set(patch).where(eq(schema.orgSettings.orgId, f.a.orgId));
  const types = (patch: Partial<typeof schema.orgReportTypes.$inferInsert>) =>
    admin()
      .update(schema.orgReportTypes)
      .set(patch)
      .where(eq(schema.orgReportTypes.orgId, f.a.orgId));
  /** Владелец открыл роли бухгалтера всё, что бывает, кроме названного. */
  const ACTS = (closed?: AiAction): AiActs =>
    Object.fromEntries(
      AI_ACTIONS.filter((a) => a !== closed).map((a) => [a, [f.templateRole(f.a, 'acc')]]),
    );

  beforeAll(async () => {
    f = await createStaffFixture();
    clock = f.deps.clock as FixedClock;
    await seedAllPlatformDictionaries(admin());
    [owner, acc] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
    ]);
    await admin()
      .insert(schema.rolePermissions)
      .values(
        ['aiOwn', 'changeStatus', 'repDue', 'assign', 'rollback', 'fee'].map((permissionId) => ({
          orgId: f.a.orgId,
          roleId: f.templateRole(f.a, 'acc'),
          permissionId,
        })),
      )
      .onConflictDoNothing();
    await apiRequest(f.app, 'POST', '/api/org-report-types/connect', owner, {
      connect: ['nds'],
      disconnect: [],
    });
    cpA = await contractor(f.a.orgId, 'ОсОО «Ала-Тоо Трейд»', INN_A, 'acc-a');
    cpChief = await contractor(f.a.orgId, 'ИП Чужой', INN_CHIEF, 'chief-a');
    await contractor(f.b.orgId, 'ОсОО «Бишкек»', INN_B, 'acc-b');
    const [person] = await admin()
      .select({ id: schema.employees.id, shortName: schema.employees.shortName })
      .from(schema.employees)
      .where(eq(schema.employees.id, f.people['chief-a']!.employeeId));
    chief = person!;
    const reg = await f.app.request('/api/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [CLAUDE], client_name: 'Claude' }),
    });
    clientId = ((await reg.json()) as { client_id: string }).client_id;
    await admin().update(schema.aiPlatform).set({ enabled: true });
    await settings({ aiEnabled: true });
    token = await connect(acc);
  }, 120_000);

  beforeEach(async () => {
    clock.set(TODAY);
    await admin().delete(schema.rateLimits);
    await admin().delete(schema.aiProposalLines);
    await admin().delete(schema.aiProposals);
    await admin().update(schema.statusHistory).set({ fileId: null });
    await admin().delete(schema.files);
    await admin().delete(schema.moneyOperations);
    await admin().delete(schema.reports);
    await admin().delete(schema.tasks);
    await settings({
      aiEnabled: true,
      aiAccess: {},
      aiFast: false,
      aiActs: ACTS(),
      aiDayLimit: 200,
      reportConfirm: true,
      inWorkStatus: true,
      payBeforeSubmit: true,
      features: { taxpay: true, files: true, tasks: true },
    });
    await types({ needFile: false });
  });

  afterAll(() => f?.t.drop());

  async function withoutRight(permissionId: string, run: () => Promise<void>) {
    const roleId = f.templateRole(f.a, 'acc');
    const { rolePermissions: p } = schema;
    await admin()
      .delete(p)
      .where(and(eq(p.roleId, roleId), eq(p.permissionId, permissionId)));
    try {
      await run();
    } finally {
      await admin().insert(p).values({ orgId: f.a.orgId, roleId, permissionId });
    }
  }

  describe('защита — у каждого действия', () => {
    it.each(ACTIONS)('%s: закрыто, нет права, закрыли, пока ждёт', async (act) => {
      const id = await report();
      const [tool, args] = ASKS[act];
      await settings({ aiActs: ACTS(act) });
      const closed = await ask(tool, fill(args));
      expect(closed.failed, closed.text).toBe(true);
      expect(closed.text).toMatch(/владел/);

      await settings({ aiActs: ACTS() });
      const right = { rep_due: 'repDue', rep_resp: 'assign' }[act as string] ?? 'changeStatus';
      await withoutRight(right, async () => {
        const refused = await ask(tool, fill(args));
        expect(refused.failed, refused.text).toBe(true);
        expect(refused.text).toMatch(/^Нет права «/);
      });
      expect(await admin().select().from(schema.aiProposals)).toHaveLength(0);

      const made = await propose(act);
      const { lines } = await get(made.id);
      await settings({ aiActs: ACTS(act) });
      expect((await get(made.id)).stop).toBeTruthy();
      const stopped = await post(made.id, 'accept', { lines: [lines[0]!.id] });
      expect(stopped.status).toBe(403);
      expect(await code(stopped)).toBe('ai_proposal_stop');
      expect((await row(id)).version).toBe(1);
      expect(await admin().select().from(schema.reports)).toHaveLength(1);
    });

    it.each(ACTIONS)('%s: чужой контрагент и чужая организация — «Не вошло»', async (act) => {
      const others = { contractorId: cpChief, responsibleEmployeeId: chief.id };
      await report(others);
      for (const inn of [INN_CHIEF, INN_B]) {
        const args = JSON.parse(JSON.stringify(ASKS[act][1]).replaceAll(INN_A, inn)) as object;
        const res = await ask(ASKS[act][0], fill(args));
        expect(res.text).toContain(`контрагента с ИНН ${inn} среди ваших нет`);
        expect(res.text).not.toContain('Чужой');
        expect(res.id).toBe('');
      }
    });

    it.each(ACTIONS)('%s: второе «Принять» ничего не меняет, в истории «через ИИ»', async (act) => {
      await report();
      const { id } = await propose(act);
      const lines = (await get(id)).lines.map((l) => l.id);
      expect((await accept(id, lines)).written, act).toBe(1);
      const after = await admin().select().from(schema.reports);
      expect((await accept(id, lines)).written).toBe(0);
      expect(await admin().select().from(schema.reports)).toEqual(after);

      const changed = after.find((r) => r.periodStart === '2026-08-01') ?? after[0]!;
      const marks = [...(await audit(changed.id)), ...(await statuses(changed.id))].map(
        (x) => x.via,
      );
      expect(marks.length).toBeGreaterThan(0);
      expect(new Set(marks)).toEqual(new Set(['ai']));
    });

    it.each(ACTIONS)('%s: контрагента передали другому — принять нельзя', async (act) => {
      const id = await report();
      const made = await propose(act);
      const own = (employeeId: string) =>
        admin()
          .update(schema.contractors)
          .set({ responsibleEmployeeId: employeeId })
          .where(eq(schema.contractors.id, cpA));
      await own(chief.id);
      await set(id, { responsibleEmployeeId: chief.id });
      try {
        expect((await get(made.id)).lines[0]!.why).toMatch(/вам больше не доступен$/);
        expect((await accept(made.id)).written).toBe(0);
        expect((await row(id)).version).toBe(1);
      } finally {
        await own(f.people['acc-a']!.employeeId);
      }
    });

    it('«Делать сразу»: статус и ответственный — сразу, важные ждут «Принять»', async () => {
      await settings({ aiFast: true });
      await admin()
        .update(schema.employees)
        .set({ aiFast: true })
        .where(eq(schema.employees.id, f.people['acc-a']!.employeeId));
      const id = await report();
      for (const act of ['rep_done', 'rep_none', 'rep_due', 'rep_make'] as const) {
        const made = await propose(act);
        expect((await get(made.id)).state, act).toBe('wait');
        expect((await row(id)).version, act).toBe(1);
      }
      await propose('rep_resp');
      expect((await row(id)).responsibleEmployeeId).toBe(chief.id);
      await set(id, { responsibleEmployeeId: f.people['acc-a']!.employeeId });
      await propose('rep_work');
      expect((await row(id)).status).toBe('in_progress');
    });

    it('предел в день: лишняя строка ждёт завтра', async () => {
      const ids = [await report(), await report({ periodStart: '2026-08-01' })];
      await settings({ aiDayLimit: 1 });
      const { id } = await propose('rep_none', {
        rows: [SEPTEMBER, { ...SEPTEMBER, month: '2026-08' }],
      });
      const res = await accept(id);
      expect(res).toMatchObject({ written: 1 });
      expect(res.why).toContain('Предел изменений на сегодня исчерпан');
      const now = await Promise.all(ids.map(row));
      expect(now.map((r) => r.status).sort()).toEqual(['not_required', 'todo']);
      expect(res.proposal.state).toBe('wait');
    });
  });

  describe('какой отчёт', () => {
    it('несколько подходят, дважды, нет такого — причины; ссылка на отчёт решает спор', async () => {
      const [, second] = [await report(), await report({ periodStart: '2026-08-01' })];
      const none = async (rows: object[]) => (await ask(ASKS.rep_none[0], { rows })).text;
      expect(await none([{ inn: INN_A }])).toMatch(/подходит несколько отчётов — НДС, .+, НДС, /);
      expect(await none([SEPTEMBER, SEPTEMBER])).toContain('указан дважды');
      expect(await none([{ ...SEPTEMBER, month: '2026-01' }])).toContain('подходящего отчёта нет');
      const { id } = await propose('rep_none', { rows: [{ inn: INN_A, report_id: second }] });
      await accept(id);
      expect((await row(second)).status).toBe('not_required');
    });

    it('архивный контрагент не меняется', async () => {
      await report();
      const { id } = await propose('rep_none');
      const service = (serviceStatus: 'archived' | 'active') =>
        admin()
          .update(schema.contractors)
          .set({ serviceStatus })
          .where(eq(schema.contractors.id, cpA));
      await service('archived');
      try {
        expect((await get(id)).lines[0]!.why).toBe('Контрагент в архиве');
        expect((await ask(ASKS.rep_none[0], ASKS.rep_none[1])).text).toContain('в архиве');
      } finally {
        await service('active');
      }
    });
  });

  describe('«В работе» и «Требует исправления»', () => {
    it('таблица, запись и отмена с причиной', async () => {
      const id = await report();
      const { id: prop, text } = await propose('rep_work');
      expect(text).not.toMatch(/\+996|505890076/);
      const p = await get(prop);
      expect(p).toMatchObject({ kind: 'rep_work', title: 'В работе: НДС, ОсОО «Ала-Тоо Трейд»' });
      expect(p.lines[0]!.cells.slice(2)).toEqual(['К сдаче', 'В работе']);
      await accept(prop);
      expect((await row(id)).status).toBe('in_progress');

      expect(await code(await undo())).toBe('ai_undo_reason');
      expect(await ok(AiUndone, await undo('Отметили по ошибке'))).toEqual({ undone: 1 });
      expect((await row(id)).status).toBe('todo');
      expect((await statuses(id))[0]).toMatchObject({
        fromStatus: 'in_progress',
        toStatus: 'todo',
        isRollback: true,
        reason: 'Отметили по ошибке',
        via: 'ai_undo',
      });
    });

    it('статус изменили, «В работе» выключили, исправление — только сданному', async () => {
      const id = await report();
      const { id: prop } = await propose('rep_work');
      await set(id, { status: 'in_progress' });
      expect((await get(prop)).lines[0]!.why).toBe('изменилось: сейчас «В работе»');
      await set(id, { status: 'todo' });
      await settings({ inWorkStatus: false });
      expect((await get(prop)).lines[0]!.why).toBe('Статус «В работе» выключен в учётной политике');
      expect((await accept(prop)).written).toBe(0);
      expect((await ask(ASKS.rep_work[0], ASKS.rep_work[1])).text).toContain('выключен');

      const fix = { rows: [{ ...SEPTEMBER, status: 'needs_fix' }] };
      expect((await ask(ASKS.rep_work[0], fix)).text).toContain('подходящего отчёта нет');
      await set(id, {
        status: 'submitted',
        submittedOn: '2026-10-10',
        confirmedAt: new Date(TODAY),
      });
      await accept((await propose('rep_work', fix)).id);
      expect(await row(id)).toMatchObject({ status: 'needs_fix', confirmedAt: null });
      // Отмена возвращает и подтверждение сдачи.
      expect(await ok(AiUndone, await undo('Орган принял'))).toEqual({ undone: 1 });
      expect(await row(id)).toMatchObject({
        status: 'submitted',
        submittedOn: '2026-10-10',
        confirmedAt: new Date(TODAY),
      });
    });
  });

  describe('«Сдан»', () => {
    const file = (reportId: string, name = 'Отчёт.pdf') =>
      admin()
        .insert(schema.files)
        .values({
          id: randomUUID(),
          orgId: f.a.orgId,
          sourceKind: 'report',
          sourceId: reportId,
          contractorId: cpA,
          name,
          contentType: 'application/pdf',
          sizeBytes: 10,
          storageKey: `org/${f.a.orgId}/files/${randomUUID()}`,
          state: 'ready',
          createdBy: f.people['acc-a']!.userId,
        });
    const submit = (reportId: string, body: object, cookie = acc) =>
      apiRequest(f.app, 'POST', `/api/reports/${reportId}/submit`, cookie, {
        version: 1,
        date: '2026-10-18',
        amount: null,
        lines: null,
        ...body,
      });

    it('дата и сумма в таблице, подсказки, запись и отмена', async () => {
      const id = await report();
      const { id: prop } = await propose('rep_done', {
        rows: [{ ...SEPTEMBER, date: '2026-10-15' }],
      });
      const p = await get(prop);
      expect(p.title).toBe('Отметить «Сдан»: 1 отчёт');
      expect(p.head).toEqual(['Контрагент', 'Отчёт', 'Дата сдачи', 'Сумма к уплате']);
      expect(p.lines[0]!.cells.slice(2).map(plain)).toEqual(['15.10.2026', '0 сом']);
      expect(p.hints).toEqual([
        '«Сдан» — отметка в платформе: в налоговую ИИ ничего не отправляет.',
        'После «Принять» отчёт ждёт подтверждения сдачи.',
      ]);
      await accept(prop);
      expect(await row(id)).toMatchObject({
        status: 'submitted',
        submittedOn: '2026-10-15',
        submittedBy: f.people['acc-a']!.userId,
        confirmedAt: null,
      });
      await withoutRight('rollback', async () => {
        expect(await ok(AiUndone, await undo('Ошибка'))).toEqual({ undone: 0 });
      });
      expect(await ok(AiUndone, await undo('Ошибка'))).toEqual({ undone: 1 });
      expect(await row(id)).toMatchObject({ status: 'todo', submittedOn: null, submittedBy: null });
    });

    it('сдачу подтвердили — отменить нельзя', async () => {
      const id = await report();
      await accept((await propose('rep_done')).id);
      await set(id, { confirmedAt: new Date(TODAY) });
      expect(await ok(AiUndone, await undo('Ошибка'))).toEqual({ undone: 0 });
      expect((await row(id)).status).toBe('submitted');
    });

    it('без оплаты, завтрашняя дата, уже сдан, другая сумма — с причиной', async () => {
      const id = await report({ amount: 500_000 });
      const text = async (args: object = ASKS.rep_done[1]) =>
        plain((await ask(ASKS.rep_done[0], args)).text);
      expect(await text()).toContain('Сначала оплатите налог: к уплате 5 000 сом, оплачено 0 сом');
      await set(id, { amount: 0 });
      expect(await text({ rows: [{ ...SEPTEMBER, date: '2026-10-19' }] })).toContain(
        'Дата сдачи позже сегодняшней',
      );
      expect(await text({ rows: [{ ...SEPTEMBER, amount: 100 }] })).toContain('другая сумма');
      const { id: prop } = await propose('rep_done');
      await set(id, { amount: 700 });
      expect((await get(prop)).lines[0]!.why).toMatch(/^Сначала оплатите налог/);
      await settings({ payBeforeSubmit: false });
      // Сумму, которой человек не видел, «Принять» не берёт: сдают окном.
      const [line] = (await get(prop)).lines;
      expect(line!.why).toBeNull();
      expect(plain(line!.need!.text)).toBe('сумма изменилась: сейчас 7 сом');
      expect((await accept(prop, [line!.id])).written).toBe(0);
      await set(id, { status: 'submitted', submittedOn: '2026-10-18' });
      expect((await get(prop)).lines[0]!.why).toBe('Отчёт уже в статусе «Сдан»');
    });

    it('нет суммы: «Открыть отчёт», «Принять» не берёт, окно сдачи закрывает строку', async () => {
      const id = await report({ amount: null });
      const { id: prop } = await propose('rep_done', { rows: [{ ...SEPTEMBER, amount: 0 }] });
      const [line] = (await get(prop)).lines;
      expect(line).toMatchObject({
        why: null,
        need: {
          button: 'Открыть отчёт',
          text: 'нужна сумма к уплате',
          form: { reportId: id, date: '2026-10-18', amount: 0 },
        },
      });
      expect((await accept(prop, [line!.id])).written).toBe(0);
      const aiLine = { proposalId: prop, lineId: line!.id };
      const res = await submit(id, { amount: 0, aiLine });
      expect(res.status, await res.clone().text()).toBe(200);
      expect(await row(id)).toMatchObject({ status: 'submitted', amount: 0 });
      expect(await get(prop)).toMatchObject({ state: 'done', lines: [{ state: 'accepted' }] });
      expect((await statuses(id))[0]!.via).toBe('ai');
      // Строка закрыта: второе сохранение с ней не проходит.
      expect(await code(await submit(id, { version: 2, amount: 0, aiLine }))).toBe(
        'ai_proposal_over',
      );
      expect(await ok(AiUndone, await undo('Ошибка'))).toEqual({ undone: 1 });
      expect(await row(id)).toMatchObject({ status: 'todo', amount: 0 });
    });

    it('обязательный файл: без него «Открыть отчёт», с ним — «Принять»', async () => {
      await types({ needFile: true });
      const id = await report();
      const { id: prop } = await propose('rep_done');
      expect((await get(prop)).lines[0]!.need?.text).toBe('нужен файл или квитанция');
      await file(id);
      expect((await get(prop)).lines[0]!.need).toBeNull();
      expect((await accept(prop)).written).toBe(1);
    });

    it('файл приложили в окне сдачи: отчёт сдан, строка закрыта', async () => {
      await types({ needFile: true });
      const id = await report();
      const { id: prop } = await propose('rep_done');
      const aiLine = { proposalId: prop, lineId: (await get(prop)).lines[0]!.id };
      expect(await code(await submit(id, { aiLine }))).toBe('report_file_required');
      expect((await get(prop)).state).toBe('wait');
      const [added] = await file(id).returning({ id: schema.files.id });
      expect((await submit(id, { aiLine, fileIds: [added!.id] })).status).toBe(200);
      expect((await row(id)).status).toBe('submitted');
      expect((await get(prop)).state).toBe('done');
      // Отмена файл не удаляет.
      expect(await ok(AiUndone, await undo('Ошибка'))).toEqual({ undone: 1 });
      expect(await admin().select().from(schema.files)).toHaveLength(1);
    });

    it('сумму поменяли, пока нажимали «Принять», — с новой не сдаётся', async () => {
      const id = await report();
      const { id: prop } = await propose('rep_done');
      const lines = (await get(prop)).lines.map((l) => l.id);
      let answer: Promise<unknown> | undefined;
      await admin().transaction(async (tx) => {
        await tx
          .update(schema.reports)
          .set({ paid: 900, amount: 900 })
          .where(eq(schema.reports.id, id));
        answer = accept(prop, lines);
        // «Принять» дошло до блокировки этого отчёта.
        await expect
          .poll(async () => (await blocked()).length, { timeout: 5000 })
          .toBeGreaterThan(0);
      });
      expect(await answer).toMatchObject({ written: 0 });
      expect((await row(id)).status).toBe('todo');
    });

    it('переплата уточнённого — через окно; возвращённые деньги отмена не трогает', async () => {
      const id = await report({ revision: 1, paid: 1000, amount: 200 });
      const { id: prop } = await propose('rep_done');
      const [line] = (await get(prop)).lines;
      expect(line!.need?.text).toBe('возврат переплаты проверяете вы');
      const aiLine = { proposalId: prop, lineId: line!.id };
      expect((await submit(id, { aiLine })).status).toBe(200);
      expect(await row(id)).toMatchObject({ status: 'submitted', paid: 200 });
      expect((await undo('Ошибка')).status).toBe(200);
      expect((await row(id)).status).toBe('submitted');
    });

    it('чужая строка, строка другого отчёта и закрытое действие не сохраняются', async () => {
      const id = await report({ amount: null });
      const other = await report({ periodStart: '2026-08-01', amount: null });
      const { id: prop } = await propose('rep_done');
      const aiLine = { proposalId: prop, lineId: (await get(prop)).lines[0]!.id };
      const body = { amount: 0, aiLine };
      expect(await code(await submit(other, body))).toBe('ai_line_report');
      expect(await code(await submit(id, body, owner))).toBe('ai_proposal_not_found');
      await settings({ aiActs: ACTS('rep_done') });
      expect(await code(await submit(id, body))).toBe('ai_proposal_stop');
      await settings({ aiActs: ACTS(), aiDayLimit: 1 });
      const limited = await propose('rep_none', { rows: [{ ...SEPTEMBER, month: '2026-08' }] });
      await accept(limited.id);
      expect(await code(await submit(id, body))).toBe('ai_day_limit');
      expect((await row(id)).status).toBe('todo');
    });

    it('сдача ждёт оплаты: сумма сохранена, строка предложения ждёт', async () => {
      const id = await report({ amount: null });
      const { id: prop } = await propose('rep_done');
      const aiLine = { proposalId: prop, lineId: (await get(prop)).lines[0]!.id };
      expect((await submit(id, { amount: 5000, aiLine })).status).toBe(200);
      expect(await row(id)).toMatchObject({ status: 'todo', amount: 5000 });
      expect(await get(prop)).toMatchObject({ state: 'wait', lines: [{ state: 'wait' }] });
      // Оплатили: та же строка сдаётся окном, сумма в нём уже новая.
      await set(id, { paid: 5000 });
      expect((await get(prop)).lines[0]).toMatchObject({
        why: null,
        need: { form: { reportId: id, amount: 5000 } },
      });
      const { version } = await row(id);
      expect((await submit(id, { version, amount: 5000, aiLine })).status).toBe(200);
      expect((await row(id)).status).toBe('submitted');
      expect((await get(prop)).state).toBe('done');
    });
  });

  describe('«Не требуется»', () => {
    it('запись и отмена; с оплатой и подтверждённый — нельзя', async () => {
      const id = await report();
      const { id: prop } = await propose('rep_none');
      await set(id, { paid: 100 });
      expect((await get(prop)).lines[0]!.why).toBe('По отчёту есть оплата: отметьте в карточке');
      expect((await ask(ASKS.rep_none[0], ASKS.rep_none[1])).text).toContain('есть оплата');
      await set(id, { paid: 0 });
      await accept(prop);
      expect((await row(id)).status).toBe('not_required');
      expect(await ok(AiUndone, await undo('Нужен'))).toEqual({ undone: 1 });
      expect((await row(id)).status).toBe('todo');

      await set(id, {
        status: 'submitted',
        submittedOn: '2026-10-10',
        confirmedAt: new Date(TODAY),
      });
      expect((await ask(ASKS.rep_none[0], ASKS.rep_none[1])).text).toContain('Отчёт сдан');
    });
  });

  describe('срок', () => {
    it('причина своими словами — «Другое» с комментарием; отмена возвращает и срок оплаты', async () => {
      // У отчёта по событию срок оплаты идёт за сроком сдачи.
      const id = await report({ eventDate: '2026-09-10' });
      const { id: prop } = await propose('rep_due');
      const p = await get(prop);
      expect(p.head.at(-1)).toBe('Причина');
      expect(p.lines[0]!.cells.slice(2)).toEqual([
        '20.10.2026',
        '30.10.2026',
        'Письмо налогового органа',
      ]);
      await accept(prop);
      expect(await row(id)).toMatchObject({
        dueDate: '2026-10-30',
        payDue: '2026-10-30',
        dueManual: true,
      });
      expect((await audit(id))[0]!.reason).toBe('Другое, Письмо налогового органа');
      expect(await ok(AiUndone, await undo())).toEqual({ undone: 1 });
      expect(await row(id)).toMatchObject({
        dueDate: '2026-10-20',
        payDue: '2026-10-20',
        dueManual: false,
      });
      expect((await audit(id))[0]!.via).toBe('ai_undo');
    });

    it('без причины не принимается; причина из справочника; тот же срок и сданный — нет', async () => {
      const id = await report();
      const of = (more: object) => ({ rows: [{ ...SEPTEMBER, due: '2026-10-30', ...more }] });
      expect((await ask(ASKS.rep_due[0], of({}))).failed).toBe(true);
      const { id: prop } = await propose('rep_due', of({ reason: 'продление от госоргана' }));
      const same = of({ due: '2026-10-20', reason: 'Другое' });
      expect((await ask(ASKS.rep_due[0], same)).text).toContain('срок уже такой');
      await set(id, { dueDate: '2026-10-25' });
      expect((await get(prop)).lines[0]!.why).toBe('изменилось: сейчас 25.10.2026');
      await set(id, { dueDate: '2026-10-20' });
      await accept(prop);
      expect((await audit(id))[0]!.reason).toBe('Продление от госоргана');
      // Отчёт сдали — прежний срок уже не вернуть.
      await set(id, { status: 'submitted', submittedOn: '2026-10-18' });
      expect(await ok(AiUndone, await undo())).toEqual({ undone: 0 });
      expect((await row(id)).dueDate).toBe('2026-10-30');
    });
  });

  describe('ответственный', () => {
    it('запись и отмена; незнакомый сотрудник и уволенный — с причиной', async () => {
      const id = await report();
      const person = (name: string) => ({ rows: [{ ...SEPTEMBER, person: name }] });
      expect((await ask(ASKS.rep_resp[0], person('Никто Н.'))).text).toContain(
        'сотрудника «Никто Н.» нет среди действующих',
      );
      const { id: prop } = await propose('rep_resp');
      const active = (on: boolean) =>
        admin()
          .update(schema.employees)
          .set({ active: on })
          .where(eq(schema.employees.id, chief.id));
      await active(false);
      try {
        expect((await get(prop)).lines[0]!.why).toBe('Сотрудник не работает');
      } finally {
        await active(true);
      }
      await accept(prop);
      expect((await row(id)).responsibleEmployeeId).toBe(chief.id);
      expect(await ok(AiUndone, await undo())).toEqual({ undone: 1 });
      expect((await row(id)).responsibleEmployeeId).toBe(f.people['acc-a']!.employeeId);
    });
  });

  it('ответственный: сданный отчёт — только с месяцем; уволенному отмена отчёт не возвращает', async () => {
    const gone = f.people['hr-a']!.employeeId;
    const id = await report({
      status: 'submitted',
      submittedOn: '2026-10-10',
      responsibleEmployeeId: gone,
    });
    const { month: _month, ...noMonth } = SEPTEMBER;
    const text = (
      await ask('propose_report_responsible', fill({ rows: [{ ...noMonth, person: CHIEF }] }))
    ).text;
    expect(text).toContain('подходящего отчёта нет');
    await accept((await propose('rep_resp')).id);
    expect((await row(id)).responsibleEmployeeId).toBe(chief.id);
    const active = (on: boolean) =>
      admin().update(schema.employees).set({ active: on }).where(eq(schema.employees.id, gone));
    await active(false);
    try {
      expect(await ok(AiUndone, await undo())).toEqual({ undone: 0 });
      expect((await row(id)).responsibleEmployeeId).toBe(chief.id);
    } finally {
      await active(true);
    }
  });

  describe('новый отчёт', () => {
    it('уточнённый: прежняя версия остаётся, отмены нет', async () => {
      const id = await report({ status: 'submitted', submittedOn: '2026-10-10' });
      const args = { rows: [{ ...SEPTEMBER, kind: 'revision' }] };
      const { id: prop } = await propose('rep_make', args);
      const p = await get(prop);
      expect(p.note).toBe('Прежняя версия останется в истории.');
      expect(p.lines[0]!.cells.slice(2)).toEqual(['уточнённый, версия 1', '28.10.2026']);
      await accept(prop);
      expect((await row(id)).superseded).toBe(true);
      const made = (await admin().select().from(schema.reports)).find((r) => r.id !== id)!;
      expect(made).toMatchObject({ revision: 1, status: 'todo', dueDate: '2026-10-28' });
      expect(await ok(AiUndone, await undo())).toEqual({ undone: 0 });
      expect((await ask(ASKS.rep_make[0], args)).text).toContain(
        'Уточнённый создаётся к сданному отчёту',
      );
    });

    it('разовый: создан один раз; есть такой, не подключён, без срока — с причиной', async () => {
      const text = async (more: object) =>
        (
          await ask(ASKS.rep_make[0], {
            rows: [{ ...SEPTEMBER, kind: 'extra', due: '2026-10-27', ...more }],
          })
        ).text;
      const { id: prop } = await propose('rep_make');
      expect((await get(prop)).lines[0]!.cells.slice(2)).toEqual(['разовый', '27.10.2026']);
      await accept(prop);
      const [made] = await admin().select().from(schema.reports);
      expect(made).toMatchObject({
        contractorId: cpA,
        periodStart: '2026-08-01',
        dueDate: '2026-10-27',
        status: 'todo',
      });
      expect(await text({ month: '2026-08' })).toContain('Такой отчёт уже есть');
      expect(await text({ report: 'Нет такого' })).toContain('не подключён в справочнике');
      expect(await text({ due: undefined })).toContain('укажите срок');

      const wait = await propose('rep_make', {
        rows: [{ ...SEPTEMBER, kind: 'extra', due: '2026-10-27' }],
      });
      await report();
      expect((await get(wait.id)).lines[0]!.why).toBe('Такой отчёт уже есть');
      expect((await accept(wait.id)).written).toBe(0);
    });
  });

  it('сдача из предложения — только сеансом человека', async () => {
    const id = await report({ amount: null });
    const { id: prop } = await propose('rep_done');
    const aiLine = { proposalId: prop, lineId: (await get(prop)).lines[0]!.id };
    const res = await f.app.request(`/api/reports/${id}/submit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ version: 1, date: '2026-10-18', amount: 0, lines: null, aiLine }),
    });
    expect([401, 403]).toContain(res.status);
    expect((await row(id)).status).toBe('todo');
  });

  describe('«Мой план на день»', () => {
    const plan = async (as = token) => {
      const res = await ask('my_day_plan', {}, as);
      expect(res.failed, res.text).toBe(false);
      return plain(res.text);
    };

    it('сроки, отчёт без суммы, своя задача — со ссылками; чужого и телефонов нет', async () => {
      const late = await report({ periodStart: '2026-08-01', dueDate: '2026-10-15' });
      await report({ amount: null });
      await report({ periodStart: '2026-07-01', dueDate: '2026-10-26' });
      await report({ contractorId: cpChief, responsibleEmployeeId: chief.id });
      const [category] = await admin().select().from(schema.taskCategories).limit(1);
      const task = (title: string, employeeId: string) => ({
        orgId: f.a.orgId,
        title,
        categoryCode: category!.code,
        confirm: false,
        executorEmployeeId: employeeId,
        authorEmployeeId: chief.id,
        dueDate: '2026-10-19',
      });
      await admin()
        .insert(schema.tasks)
        .values([
          task('Позвонить в УГНС', f.people['acc-a']!.employeeId),
          task('Чужая задача', chief.id),
        ]);
      const text = await plan();
      expect(text).toContain('План на 18.10.2026: дел — 3.');
      expect(text).toMatch(/Просрочен \| НДС, ОсОО «Ала-Тоо Трейд» \| 15\.10\.2026/);
      expect(text).toContain(`/app/reports/all?report=${late}`);
      expect(text).toMatch(/Нет суммы \| НДС/);
      expect(text).toMatch(/Задача \| Позвонить в УГНС \| 19\.10\.2026/);
      expect(text).not.toMatch(/Чужой|Чужая|26\.10\.2026|505890076/);
      expect(await lastLog()).toMatchObject({ section: 'day', result: 'answer', rows: 3 });
    });

    it('долг клиента — суммой и ссылкой; закрыли раздел — назван среди скрытых', async () => {
      const at = eq(schema.contractors.id, cpA);
      await admin()
        .update(schema.contractors)
        .set({ feeDay: 15, createdAt: new Date('2026-01-15T04:00:00Z') })
        .where(at);
      await admin().insert(schema.contractorTariffs).values({
        orgId: f.a.orgId,
        contractorId: cpA,
        amount: 500_000,
        period: 'M',
        validFrom: '2026-01-01',
      });
      await settings({ features: { taxpay: true, tasks: true, fee: true } });
      try {
        const text = await plan();
        expect(text).toMatch(/Долг \| ОсОО «Ала-Тоо Трейд» \| [\d ]+ сом/);
        expect(text).toContain(`/app/cps/all?contractor=${cpA}`);
        await settings({ aiAccess: { all: { fee: { r: false } } } });
        const closed = await plan();
        expect(closed).toMatch(/Не показываю: Долги[^:]*: /);
        expect(closed).not.toContain('Долг |');
      } finally {
        await admin()
          .delete(schema.contractorTariffs)
          .where(eq(schema.contractorTariffs.contractorId, cpA));
      }
    });

    it('область «Все»: сначала свои отчёты, своих нет — все доступные', async () => {
      await settings({ aiActs: {} });
      const ownerToken = await connect(owner);
      const [me] = await admin()
        .select({ id: schema.employees.id })
        .from(schema.employees)
        .innerJoin(schema.users, eq(schema.users.id, schema.employees.userId))
        .where(eq(schema.users.login, 'owner-a'));
      const other = await report();
      expect(await plan(ownerToken)).toContain(`report=${other}`);
      const mine = await report({
        periodStart: '2026-08-01',
        responsibleEmployeeId: me!.id,
      });
      const text = await plan(ownerToken);
      expect(text).toContain(`report=${mine}`);
      expect(text).not.toContain(`report=${other}`);
    });

    it('закрытый раздел назван, остальные части на месте; дел нет — так и сказано', async () => {
      expect(await plan()).toContain('На сегодня дел нет.');
      await report();
      await settings({ aiAccess: { all: { tasks: { r: false } } } });
      const text = await plan();
      expect(text).toContain('Сдать | НДС');
      expect(text).toMatch(/Не показываю: Задачи: /);
    });
  });
});
