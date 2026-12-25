import { createHash, randomBytes } from 'node:crypto';
import type { FixedClock } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { AI_ACTIONS, type AiActs } from '@buhuchet/domain';
import {
  AiContractorForm,
  AiLogRecord,
  AiProposal,
  AiProposalAccepted,
  AiUndone,
  ContractorCreated,
} from '@buhuchet/shared';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

/*
 * Контрагенты через ИИ и «Проверь мою базу» (доработки 25.12.2026, П14–П16; прототип v222 `modules/ai-acts.js`).
 * Сегодня в тестах — воскресенье 18.10.2026. Бухгалтер acc-a видит только своих контрагентов.
 */

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const MCP = 'http://localhost:3000/api/mcp';
const TODAY = '2026-10-18T04:00:00Z';
const PHONE = '+996505890076';

describe.skipIf(!databaseAvailable())('Контрагенты через ИИ', () => {
  let f: Fixture;
  let owner: string;
  let acc: string;
  let token: string;
  let chiefName: string;
  let innSeq = 1;
  const admin = () => f.t.admin.db;
  const nextInn = () => `0285509740${String(innSeq++).padStart(4, '0')}`;
  const employee = (login: string) => f.people[login]!.employeeId;

  /** Вход Claude сотрудника — тем же путём, что в жизни (подробно — `ai.test.ts`). */
  async function connect(cookie: string): Promise<string> {
    const reg = await apiRequest(f.app, 'POST', '/api/oauth/register', undefined, {
      redirect_uris: [CLAUDE],
      client_name: 'Claude',
    });
    const { client_id } = (await reg.json()) as { client_id: string };
    const verifier = randomBytes(32).toString('base64url');
    const auth = await f.app.request(
      `/api/oauth/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id,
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
        client_id,
        redirect_uri: CLAUDE,
        resource: MCP,
        code: new URL(redirect).searchParams.get('code')!,
        code_verifier: verifier,
      }).toString(),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    return ((await res.json()) as { access_token: string }).access_token;
  }

  async function ask(name: string, args: object) {
    const res = await f.app.request('/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`,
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
  /** Предложение сделано: его номер и окно. */
  async function propose(name: string, args: object) {
    const made = await ask(name, args);
    expect(made.failed, made.text).toBe(false);
    expect(made.id, made.text).not.toBe('');
    return { ...made, p: await get(made.id) };
  }

  async function ok<T>(schemaOf: { parse(v: unknown): T }, res: Response, status = 200) {
    expect(res.status, await res.clone().text()).toBe(status);
    return schemaOf.parse(await res.json());
  }
  const get = async (id: string, cookie = acc) =>
    ok(AiProposal, await apiRequest(f.app, 'GET', `/api/ai/proposals/${id}`, cookie));
  const accept = async (p: AiProposal, lines = p.lines.map((l) => l.id)) =>
    ok(
      AiProposalAccepted,
      await apiRequest(f.app, 'POST', `/api/ai/proposals/${p.id}/accept`, acc, { lines }),
    );
  const code = async (res: Response) =>
    ((await res.json()) as { error: { code: string } }).error.code;
  const lastLog = async () =>
    (await admin().select().from(schema.aiLog).orderBy(desc(schema.aiLog.id)).limit(1))[0]!;
  const undoSeen = async (id: number) =>
    (await ok(AiLogRecord, await apiRequest(f.app, 'GET', `/api/ai/log/${id}`, acc))).undo!;
  const undo = async (id: number, reason = '') =>
    (await ok(AiUndone, await apiRequest(f.app, 'POST', `/api/ai/log/${id}/undo`, acc, { reason })))
      .undone;
  const cpRow = async (id: string) =>
    (await admin().select().from(schema.contractors).where(eq(schema.contractors.id, id)))[0]!;
  const byInn = (inn: string) =>
    admin().select().from(schema.contractors).where(eq(schema.contractors.inn, inn));
  const lastAudit = async (contractorId: string) =>
    (
      await admin()
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.contractorId, contractorId))
        .orderBy(desc(schema.auditLog.id))
        .limit(1)
    )[0]!;
  const assigned = async (contractorId: string) =>
    (
      await admin()
        .select({ code: schema.assignments.reportTypeCode })
        .from(schema.assignments)
        .where(
          and(
            eq(schema.assignments.contractorId, contractorId),
            isNull(schema.assignments.endedOn),
          ),
        )
    )
      .map((a) => a.code)
      .sort();
  const settings = (patch: Partial<typeof schema.orgSettings.$inferInsert>) =>
    admin().update(schema.orgSettings).set(patch).where(eq(schema.orgSettings.orgId, f.a.orgId));
  const ACTS = (): AiActs =>
    Object.fromEntries(AI_ACTIONS.map((a) => [a, [f.templateRole(f.a, 'acc')]]));

  /** Контрагент формой «Новый контрагент» от владельца. */
  async function contractor(patch: Record<string, unknown> = {}) {
    const inn = nextInn();
    const res = await apiRequest(f.app, 'POST', '/api/contractors', owner, {
      name: `ОсОО «Проба ${inn.slice(-4)}»`,
      inn,
      phone: PHONE,
      kind: 'regular',
      formCode: 'ФС-01',
      regimeCode: 'РЕЖ-01',
      gked: '47.11.0',
      startDate: '2026-01-15',
      responsibleEmployeeId: employee('acc-a'),
      reports: [{ code: 'nds' }],
      ...patch,
    });
    return ok(ContractorCreated, res, 201);
  }

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(admin());
    owner = await signIn(f.app, 'owner-a', TEST_PASSWORD);
    acc = await signIn(f.app, 'acc-a', TEST_PASSWORD);
    await admin()
      .insert(schema.rolePermissions)
      .values(
        ['aiOwn', 'createCp', 'assign', 'cpPause', 'rollback'].map((permissionId) => ({
          orgId: f.a.orgId,
          roleId: f.templateRole(f.a, 'acc'),
          permissionId,
        })),
      )
      .onConflictDoNothing();
    const on = await apiRequest(f.app, 'POST', '/api/org-report-types/connect', owner, {
      connect: ['nds', 'nspm', 'npa', 'enq', 'endo', 'soc'],
      disconnect: [],
    });
    expect(on.status, await on.clone().text()).toBe(200);
    chiefName = (
      await admin()
        .select({ name: schema.employees.shortName })
        .from(schema.employees)
        .where(eq(schema.employees.id, employee('chief-a')))
    )[0]!.name;
    await admin().update(schema.aiPlatform).set({ enabled: true });
    await settings({ aiEnabled: true, aiActs: ACTS() });
    await admin()
      .update(schema.employees)
      .set({ aiFast: true })
      .where(eq(schema.employees.id, employee('acc-a')));
    token = await connect(acc);
  }, 120_000);

  beforeEach(async () => {
    (f.deps.clock as FixedClock).set(TODAY);
    await admin().delete(schema.rateLimits);
    await admin().delete(schema.aiProposalLines);
    await admin().delete(schema.aiProposals);
    await settings({ aiEnabled: true, aiFast: false, aiActs: ACTS(), aiDayLimit: 200 });
  });

  afterAll(() => f?.t.drop());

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

  /** По одному запросу на действие — для общих проверок доступа. */
  const CALLS: [act: keyof AiActs, tool: string, args: (inn: string) => object][] = [
    ['cp_new', 'propose_new_contractors', () => ({ rows: [{ inn: nextInn(), name: 'ОсОО «Н»' }] })],
    ['cp_edit', 'propose_contractor_edit', (inn) => ({ rows: [{ inn, contact: 'Айжан' }] })],
    ['cp_tax', 'propose_contractor_tax', (inn) => ({ rows: [{ inn, regime: 'Единый налог' }] })],
    [
      'cp_resp',
      'propose_contractor_responsible',
      (inn) => ({ rows: [{ inn, employee: chiefName }] }),
    ],
    ['cp_types', 'propose_contractor_reports', (inn) => ({ rows: [{ inn, remove: ['nds'] }] })],
    [
      'cp_pause',
      'propose_contractor_service',
      (inn) => ({ rows: [{ inn, action: 'pause', month: '2026-11' }] }),
    ],
  ];
  const RIGHT: Partial<Record<keyof AiActs, string>> = {
    cp_new: 'createCp',
    cp_edit: 'createCp',
    cp_tax: 'createCp',
    cp_resp: 'assign',
    cp_types: 'assign',
    cp_pause: 'cpPause',
  };

  describe.each(CALLS)('доступ: %s', (act, tool, args) => {
    it('действие закрыто или нет права — отказ; закрыли, пока ждёт, — принять нельзя', async () => {
      const cp = await contractor();
      await settings({ aiActs: {} });
      const closed = await ask(tool, args(cp.inn));
      expect(closed.failed).toBe(true);
      expect(closed.text).toMatch(/владелец|закрыт/i);

      await settings({ aiActs: ACTS() });
      await withoutRight(RIGHT[act]!, async () => {
        const no = await ask(tool, args(cp.inn));
        expect(no.failed).toBe(true);
        expect(no.text).toMatch(/прав/);
      });

      const { p } = await propose(tool, args(cp.inn));
      expect(p.kind).toBe(act);
      await settings({ aiActs: {} });
      expect((await get(p.id)).stop).toMatch(/владелец|закрыт/i);
      const res = await apiRequest(f.app, 'POST', `/api/ai/proposals/${p.id}/accept`, acc, {
        lines: [p.lines[0]!.id],
      });
      expect(res.status).toBe(403);
    });

    it('чужой контрагент и контрагент другой организации — как несуществующий ИНН', async () => {
      if (act === 'cp_new') return;
      const chief = await contractor({ responsibleEmployeeId: employee('chief-a') });
      const inB = nextInn();
      await admin()
        .insert(schema.contractors)
        .values({
          orgId: f.b.orgId,
          name: 'ОсОО «Соседи»',
          inn: inB,
          phone: PHONE,
          formCode: 'ФС-01',
          startDate: '2026-01-15',
          responsibleEmployeeId: employee('acc-b'),
        });
      for (const [inn, name] of [
        [chief.inn, chief.name],
        [inB, 'Соседи'],
      ] as const) {
        const { text, id } = await ask(tool, args(inn));
        expect(id).toBe('');
        expect(text).toContain(inn);
        expect(text).not.toContain(name);
      }
    });
  });

  describe('данные контрагента', () => {
    it('записывает, прячет телефон и почту от ИИ, пишет «через ИИ» и отменяется', async () => {
      const cp = await contractor();
      const { p, text } = await propose('propose_contractor_edit', {
        rows: [{ inn: cp.inn, phone: '0555120304', contact: 'Айжан', email: 'a@b.kg' }],
      });
      expect(text).not.toMatch(/505890076|505 890|555120304|555 120|a@b\.kg/);
      // Само окно прежние и новые значения показывает.
      const phone = p.lines.find((l) => l.cells[1] === 'Телефон')!;
      expect(phone.cells[2]!.replace(/\D/g, '')).toBe('996505890076');
      expect(phone.cells[3]!.replace(/\D/g, '')).toBe('996555120304');
      expect((await cpRow(cp.id)).phone).toBe(PHONE);

      const both = await Promise.all([accept(p), accept(p)]);
      expect(both.map((r) => r.written).sort()).toEqual([0, 3]);
      const saved = await cpRow(cp.id);
      expect(saved).toMatchObject({ phone: '+996555120304', contact: 'Айжан' });
      expect(saved.registration.email).toBe('a@b.kg');
      expect((await lastAudit(cp.id)).via).toBe('ai');
      const entry = await lastLog();
      expect(JSON.stringify(entry)).not.toMatch(/555120304|a@b\.kg/);

      expect((await undoSeen(entry.id)).lines.every((l) => l.why === null)).toBe(true);
      expect(await undo(entry.id)).toBe(3);
      const back = await cpRow(cp.id);
      expect(back).toMatchObject({ phone: PHONE, contact: '' });
      expect(back.registration.email ?? '').toBe('');
      expect((await lastAudit(cp.id)).via).toBe('ai_undo');
    });

    it('поле уже поправили — «изменилось», соседнее поле записывается', async () => {
      const cp = await contractor();
      const { p } = await propose('propose_contractor_edit', {
        rows: [{ inn: cp.inn, contact: 'Айжан', head: 'Асанов' }],
      });
      await admin()
        .update(schema.contractors)
        .set({ contact: 'Другой' })
        .where(eq(schema.contractors.id, cp.id));
      const seen = await get(p.id);
      expect(seen.lines.find((l) => l.cells[1] === 'Контактное лицо')!.why).toMatch(/изменилось/);
      expect((await accept(p)).written).toBe(1);
      expect(await cpRow(cp.id)).toMatchObject({ contact: 'Другой', head: 'Асанов' });
    });

    it('неверный телефон, то же значение и контрагент дважды — в «Не вошло»', async () => {
      const cp = await contractor();
      const { text, id } = await ask('propose_contractor_edit', {
        rows: [
          { inn: cp.inn, phone: '123', name: cp.name },
          { inn: cp.inn, contact: 'Айжан' },
        ],
      });
      expect(id).toBe('');
      expect(text).toContain('Не вошло');
      expect(text).toContain('значение уже такое');
      expect(text).toContain('указан дважды');
    });

    it('«Делать сразу» пишет сразу; предел в сутки оставляет лишнее ждать', async () => {
      const cp = await contractor();
      await settings({ aiFast: true, aiDayLimit: 1 });
      await admin().delete(schema.aiLog);
      const made = await ask('propose_contractor_edit', {
        rows: [{ inn: cp.inn, contact: 'Айжан', head: 'Асанов' }],
      });
      expect(made.text).toContain('записано строк: 1');
      const p = await get(made.id);
      expect(p.state).toBe('wait');
      expect(p.lines.map((l) => l.state).sort()).toEqual(['accepted', 'wait']);
    });
  });

  describe('режим, статусы и ГКЭД', () => {
    it('ждёт «Принять» и в «Делать сразу», подсказывает отчёты, отменяется', async () => {
      const cp = await contractor();
      await settings({ aiFast: true });
      const { p, text } = await propose('propose_contractor_tax', {
        rows: [{ inn: cp.inn, regime: 'единый налог' }],
      });
      expect(text).toContain('Пока ничего не записано');
      expect((await cpRow(cp.id)).regimeCode).toBe('РЕЖ-01');
      expect(p.lines[0]!.cells.slice(1)).toEqual([
        'Режим налогообложения',
        'ОНР',
        'Единый налог',
      ]);
      expect(p.hints.join()).toMatch(/обязательны, но не назначены: .+не подходят: НДС/s);
      expect((await accept(p)).written).toBe(1);
      expect((await cpRow(cp.id)).regimeCode).toBe('РЕЖ-03');
      expect(await assigned(cp.id)).toEqual(['nds']);
      const entry = await lastLog();
      expect(await undo(entry.id)).toBe(1);
      expect((await cpRow(cp.id)).regimeCode).toBe('РЕЖ-01');
    });

    it('чего нет в справочнике — в «Не вошло»; режим сменили раньше — «изменилось»', async () => {
      const cp = await contractor();
      const bad = await ask('propose_contractor_tax', {
        rows: [{ inn: cp.inn, regime: 'Волшебный режим' }],
      });
      expect(bad.id).toBe('');
      expect(bad.text).toContain('«Волшебный режим» нет в справочнике');
      const { p } = await propose('propose_contractor_tax', {
        rows: [{ inn: cp.inn, regime: 'Единый налог' }],
      });
      await admin()
        .update(schema.contractors)
        .set({ regimeCode: null })
        .where(eq(schema.contractors.id, cp.id));
      expect((await get(p.id)).lines[0]!.why).toMatch(/изменилось/);
      expect((await accept(p)).written).toBe(0);
    });
  });

  it('ответственный: «Делать сразу» меняет сразу, отмена возвращает и уже не видимого контрагента', async () => {
    const cp = await contractor();
    await settings({ aiFast: true });
    const made = await ask('propose_contractor_responsible', {
      rows: [{ inn: cp.inn, employee: chiefName }],
    });
    expect(made.failed, made.text).toBe(false);
    expect((await cpRow(cp.id)).responsibleEmployeeId).toBe(employee('chief-a'));
    expect((await lastAudit(cp.id)).via).toBe('ai');
    expect(await undo((await lastLog()).id)).toBe(1);
    expect((await cpRow(cp.id)).responsibleEmployeeId).toBe(employee('acc-a'));
  });

  describe('виды отчётов', () => {
    it('назначает и снимает, отмена возвращает то и другое', async () => {
      const cp = await contractor();
      const { p } = await propose('propose_contractor_reports', {
        rows: [{ inn: cp.inn, assign: ['soc'], remove: ['nds'] }],
      });
      expect(p.lines.map((l) => l.cells.slice(2))).toEqual([
        ['не назначен', 'назначен'],
        ['назначен', 'снят'],
      ]);
      expect((await accept(p)).written).toBe(2);
      expect(await assigned(cp.id)).toEqual(['soc']);
      expect(await undo((await lastLog()).id)).toBe(2);
      expect(await assigned(cp.id)).toEqual(['nds']);
    });

    it('auto: недостающие обязательные платформа подбирает сама', async () => {
      const cp = await contractor();
      const { p } = await propose('propose_contractor_reports', {
        auto: true,
        rows: [{ inn: cp.inn }],
      });
      expect(p.lines.length).toBeGreaterThan(0);
      expect((await accept(p)).written).toBe(p.lines.length);
      expect((await assigned(cp.id)).length).toBe(1 + p.lines.length);
      // Больше не хватать нечему.
      expect(
        (await ask('propose_contractor_reports', { auto: true, rows: [{ inn: cp.inn }] })).id,
      ).toBe('');
    });
  });

  describe('обслуживание', () => {
    it('приостановка и её отмена с причиной', async () => {
      const cp = await contractor();
      const { p } = await propose('propose_contractor_service', {
        rows: [{ inn: cp.inn, action: 'pause', month: '2026-11', reason: 'Нет деятельности' }],
      });
      expect(p.lines[0]!.cells.slice(2)).toEqual([
        'обслуживается',
        'приостановлено с ноября 2026',
        'Нет деятельности',
      ]);
      expect((await accept(p)).written).toBe(1);
      const periods = () =>
        admin()
          .select()
          .from(schema.contractorServicePeriods)
          .where(eq(schema.contractorServicePeriods.contractorId, cp.id));
      expect((await periods())[0]!.toMonth).toBe('2026-10-01');
      const entry = await lastLog();
      expect((await undoSeen(entry.id)).reason).toBe(true);
      expect(await undo(entry.id, 'Ошиблись')).toBe(1);
      expect((await periods())[0]!.toMonth).toBeNull();
    });

    it('прошлый месяц, уже обслуживается — в «Не вошло»', async () => {
      const cp = await contractor();
      const past = await ask('propose_contractor_service', {
        rows: [{ inn: cp.inn, action: 'pause', month: '2026-09' }],
      });
      expect(past.text).toContain('Прошлые месяцы не меняются');
      const on = await ask('propose_contractor_service', {
        rows: [{ inn: cp.inn, action: 'resume', month: '2026-10' }],
      });
      expect(on.text).toContain('контрагент обслуживается');
      expect([past.id, on.id]).toEqual(['', '']);
    });
  });

  describe('новый контрагент', () => {
    const DOC = () => ({
      name: 'ОсОО «Жаңы Мурас»',
      inn: nextInn(),
      form: 'ОсОО',
      regime: 'Единый налог',
      gked: '47.11.0',
      head: 'Асанова Г. Б.',
      address: 'г. Бишкек, ул. Примерная, 12',
    });
    const createBody = (form: AiContractorForm, patch: object = {}) => ({
      ...form.draft,
      kind: 'regular',
      gked: form.draft.gked?.code ?? null,
      gkedExtra: form.draft.gkedExtra.map((g) => g.code),
      phone: PHONE,
      reports: [{ code: 'soc' }],
      ...patch,
    });

    it('один: форма заполнена, создаёт «Сохранить», «Принять» его не пишет; второй раз нельзя', async () => {
      const doc = DOC();
      const { p, text } = await propose('propose_new_contractors', { rows: [doc] });
      expect(await byInn(doc.inn)).toEqual([]);
      expect(p.lines[0]!.cells).toEqual([doc.name, doc.inn, 'Единый налог', 'телефон']);
      expect(text).toContain('телефон');
      const need = p.lines[0]!.need!;
      const form = AiContractorForm.parse(need.form);
      expect(form).toMatchObject({
        many: false,
        draft: {
          formCode: 'ФС-01',
          regimeCode: 'РЕЖ-03',
          gked: { code: '47.11.0' },
          responsibleEmployeeId: employee('acc-a'),
          startDate: '2026-10-18',
          registration: { address: doc.address },
        },
      });
      expect((await accept(p)).written).toBe(0);
      expect(await byInn(doc.inn)).toEqual([]);

      const aiLine = { proposalId: p.id, lineId: p.lines[0]!.id };
      const body = createBody(form, { aiLine });
      // Чужое предложение закрыть нельзя, и контрагент без него не создаётся.
      expect((await apiRequest(f.app, 'POST', '/api/contractors', owner, body)).status).toBe(404);
      expect(await byInn(doc.inn)).toEqual([]);

      const created = await ok(
        ContractorCreated,
        await apiRequest(f.app, 'POST', '/api/contractors', acc, body),
        201,
      );
      expect((await lastAudit(created.id)).via).toBe('ai');
      const done = await get(p.id);
      expect(done).toMatchObject({ state: 'done' });
      expect(done.lines[0]).toMatchObject({
        state: 'accepted',
        cells: [doc.name, doc.inn, 'Единый налог', '—'],
        open: { k: 'cp', id: created.id },
      });
      const entry = await lastLog();
      expect(entry).toMatchObject({ result: 'accepted', rows: 1 });
      expect(JSON.stringify(entry)).not.toContain('505890076');

      const again = await apiRequest(f.app, 'POST', '/api/contractors', acc, {
        ...body,
        inn: nextInn(),
      });
      expect(again.status).toBe(409);
      expect(await code(again)).toBe('ai_proposal_over');
    });

    it('форма не прошла проверки — строка остаётся ждать', async () => {
      const { p } = await propose('propose_new_contractors', { rows: [DOC()] });
      const form = AiContractorForm.parse(p.lines[0]!.need!.form);
      const res = await apiRequest(
        f.app,
        'POST',
        '/api/contractors',
        acc,
        createBody(form, { gked: null, aiLine: { proposalId: p.id, lineId: p.lines[0]!.id } }),
      );
      expect(res.status).toBe(400);
      expect((await get(p.id)).lines[0]!.state).toBe('wait');
    });

    it('несколько: полная строка создаётся сама, неполную дополняют в форме', async () => {
      const [full, half] = [{ ...DOC(), phone: '0555120304' }, DOC()];
      const { p, text } = await propose('propose_new_contractors', { rows: [full, half] });
      expect(text).not.toMatch(/555120304|555 120/);
      expect(p.title).toBe('Новые контрагенты: 2');
      expect(p.lines.map((l) => l.need?.text ?? null)).toEqual([null, 'телефон']);

      const url = `/api/ai/proposals/${p.id}/lines/${p.lines[1]!.id}/contractor`;
      const form = AiContractorForm.parse(p.lines[1]!.need!.form);
      const body = createBody(form, { name: 'ОсОО «Дополнено»' });
      const bad = await apiRequest(f.app, 'PUT', url, acc, { ...body, gked: null });
      expect(bad.status).toBe(400);
      expect((await apiRequest(f.app, 'PUT', url, owner, body)).status).toBe(404);
      expect((await apiRequest(f.app, 'PUT', url, undefined, body)).status).toBe(401);
      await withoutRight('createCp', async () => {
        expect((await apiRequest(f.app, 'PUT', url, acc, body)).status).toBe(403);
      });
      const kept = await ok(AiProposal, await apiRequest(f.app, 'PUT', url, acc, body));
      expect(kept.lines[1]).toMatchObject({
        need: null,
        why: null,
        cells: ['ОсОО «Дополнено»', half.inn, 'Единый налог', 'всё заполнено'],
      });
      // Проверка создания ничего не оставила.
      expect(await byInn(half.inn)).toEqual([]);
      const twice = await apiRequest(f.app, 'PUT', url, acc, body);
      expect(await code(twice)).toBe('ai_line_ready');

      expect((await accept(p)).written).toBe(2);
      const [a] = await byInn(full.inn);
      const [b] = await byInn(half.inn);
      expect(a).toMatchObject({ phone: '+996555120304', responsibleEmployeeId: employee('acc-a') });
      expect(b).toMatchObject({ name: 'ОсОО «Дополнено»' });
      expect((await assigned(a!.id)).length).toBeGreaterThan(0);
      expect((await lastAudit(a!.id)).via).toBe('ai');
      expect((await get(p.id)).state).toBe('done');
    });

    it('стоимость ИИ не ставит: с платой за обслуживание её всегда дополняет человек', async () => {
      const roleId = f.templateRole(f.a, 'acc');
      const [was] = await admin()
        .select({ features: schema.orgSettings.features })
        .from(schema.orgSettings)
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
      await settings({ features: { ...was!.features, fee: true } });
      const fee = { orgId: f.a.orgId, roleId, permissionId: 'fee' };
      await admin().insert(schema.rolePermissions).values(fee).onConflictDoNothing();
      try {
        const row = () => ({ ...DOC(), phone: '0555120304' });
        const { p } = await propose('propose_new_contractors', { rows: [row(), row()] });
        expect(p.lines.map((l) => l.need?.text)).toEqual(['стоимость', 'стоимость']);
      } finally {
        await settings({ features: was!.features });
        await admin()
          .delete(schema.rolePermissions)
          .where(
            and(
              eq(schema.rolePermissions.roleId, roleId),
              eq(schema.rolePermissions.permissionId, 'fee'),
            ),
          );
      }
    });

    it('ИНН уже есть: второго нет, свой — со ссылкой, чужой — без названия, архивный — «верните»', async () => {
      const mine = await contractor();
      const seen = await ask('propose_new_contractors', { rows: [{ ...DOC(), inn: mine.inn }] });
      expect(seen.id).toBe('');
      expect(seen.text).toContain(mine.name);
      expect(seen.text).toContain(`contractor=${mine.id}`);
      const chief = await contractor({ responsibleEmployeeId: employee('chief-a') });
      const hidden = await ask('propose_new_contractors', { rows: [{ ...DOC(), inn: chief.inn }] });
      expect(hidden.text).toContain('вам не доступен');
      expect(hidden.text).not.toContain(chief.name);
      expect(hidden.text).not.toContain(chief.id);
      await admin()
        .update(schema.contractors)
        .set({ serviceStatus: 'archived' })
        .where(eq(schema.contractors.id, mine.id));
      const old = await ask('propose_new_contractors', { rows: [{ ...DOC(), inn: mine.inn }] });
      expect(old.text).toContain('Верните его из архива');

      // Завели, пока предложение ждало.
      const doc = DOC();
      const { p } = await propose('propose_new_contractors', { rows: [doc, DOC()] });
      await contractor({ inn: doc.inn, responsibleEmployeeId: employee('chief-a') });
      expect((await get(p.id)).lines[0]!.why).toBe(
        'Такой ИНН уже есть: контрагент вам не доступен',
      );
    });

    it('в пакете нет мест — говорит сразу', async () => {
      const [sub] = await admin()
        .select()
        .from(schema.orgSubscriptions)
        .where(eq(schema.orgSubscriptions.orgId, f.a.orgId));
      const sets = (seats: number) =>
        admin()
          .update(schema.orgSubscriptions)
          .set({ seats })
          .where(eq(schema.orgSubscriptions.orgId, f.a.orgId));
      const { p } = await propose('propose_new_contractors', { rows: [DOC()] });
      await sets(1);
      try {
        const no = await ask('propose_new_contractors', { rows: [DOC()] });
        expect(no.failed).toBe(true);
        expect(no.text).toMatch(/нет свободных мест: занято \d+ из 1/);
        expect((await get(p.id)).lines[0]!.why).toMatch(/нет свободных мест/);
      } finally {
        await sets(sub!.seats);
      }
    });

    it('незнакомое значение не выдумывается, а называется', async () => {
      const { text, p } = await propose('propose_new_contractors', {
        rows: [{ ...DOC(), regime: 'Волшебный', gked: '99.99.9' }],
      });
      expect(text).toContain('нет в справочнике: «Волшебный», «99.99.9»');
      expect(p.lines[0]!.need!.text).toContain('ГКЭД');
    });
  });

  it('«Проверь мою базу»: чего не хватает, свои — только видимые, телефонов нет', async () => {
    const good = await contractor();
    const auto = await propose('propose_contractor_reports', {
      auto: true,
      rows: [{ inn: good.inn }],
    });
    await accept(auto.p);
    const bad = await contractor();
    await admin()
      .update(schema.contractors)
      .set({ gked: null })
      .where(eq(schema.contractors.id, bad.id));
    const chief = await contractor({ responsibleEmployeeId: employee('chief-a') });
    const { text, failed } = await ask('check_my_contractors', {});
    expect(failed, text).toBe(false);
    expect(text).toContain('Нужно дополнить контрагентов');
    const line = text.split('\n').find((l) => l.includes(bad.name))!;
    expect(line).toMatch(/нет ГКЭД; не назначены: /);
    expect(line).toContain(`contractor=${bad.id}`);
    expect(text).not.toContain(good.name);
    expect(text).not.toContain(chief.name);
    expect(text).not.toMatch(/505890076|505 890/);
    expect(text).toContain('Назначь недостающие отчёты');
    await settings({ aiActs: {} });
    expect((await ask('check_my_contractors', {})).text).not.toContain('Назначь недостающие');
  });
});
