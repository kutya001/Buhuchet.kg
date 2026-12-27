import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  AssignmentList,
  ContractorInfoOut,
  ContractorSaved,
  CpBulkParamsResult,
  ReportCard,
  ReportList,
  SincePreview,
} from '@buhuchet/shared';
import { fixedClock } from '@buhuchet/adapters';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';
import { plannedChangesJob } from './info-changes';
import { contractorNoticesJob } from './notices-job';

/**
 * «Действует с» (доработки 26.12.2026, П5; прототип modules/cp-plan.js): будущий месяц — перемена, которую
 * применяет задача по расписанию, прошлый — сведения сразу без правки созданных отчётов. Сегодня — 18.10.2026.
 */
describe.skipIf(!databaseAvailable())('Контрагент: «Действует с»', () => {
  let f: Awaited<ReturnType<typeof createStaffFixture>>;
  let owner: string;
  let acc: string;
  let senior: string;
  let ownerB: string;
  let seq = 300;

  const call = (
    method: 'POST' | 'PUT' | 'GET' | 'PATCH',
    path: string,
    cookie: string,
    body?: unknown,
  ) => apiRequest(f.app, method, `/api/${path}`, cookie, body);
  const refused = async (res: Response) => ({
    status: res.status,
    code: ApiError.parse(await res.json()).error.code,
  });
  const okAs = async <T>(res: Response, schemaOf: { parse: (x: unknown) => T }, status = 200) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return schemaOf.parse(await res.json());
  };
  const created = async (patch: Record<string, unknown> = {}) =>
    okAs(
      await call('POST', 'contractors', owner, {
        name: `ОсОО «Перемена ${seq}»`,
        inn: `0374409743${String(seq++).padStart(4, '0')}`,
        phone: '+996505890076',
        kind: 'regular',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        gked: '47.11.0',
        startDate: '2026-01-15',
        responsibleEmployeeId: f.people['acc-a']!.employeeId,
        ...patch,
      }),
      ContractorSaved,
      201,
    );
  const save = (id: string, body: Record<string, unknown>, cookie = owner) =>
    call('PATCH', `contractors/${id}`, cookie, { gkedConfirm: true, ...body });
  const saved = async (id: string, body: Record<string, unknown>) =>
    okAs(await save(id, body), ContractorSaved);
  const info = async (id: string, cookie = owner) =>
    okAs(await call('GET', `contractors/${id}/info`, cookie), ContractorInfoOut);
  const pick = async (id: string, codes: string[], assigned: string[] = []) =>
    expect(
      (
        await call('PUT', `contractors/${id}/report-pick`, owner, {
          assigned,
          codes,
          forced: assigned,
          drop: { cur: true, past: false },
        })
      ).status,
    ).toBe(200);
  const assigned = async (id: string) =>
    (
      await okAs(await call('GET', `contractors/${id}/assignments`, owner), AssignmentList)
    ).items.map((a) => [a.reportTypeCode, a.fromMonth, a.endedOn] as const);
  const reportsOf = async (id: string) =>
    (await okAs(await call('GET', 'reports?size=all', owner), ReportList)).items.filter(
      (r) => r.contractor.id === id,
    );
  const notes = async (id: string) =>
    (
      await f.t.admin.db
        .select({ changes: schema.auditLog.changes })
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.entity, 'contractor'), eq(schema.auditLog.entityId, id)))
        .orderBy(asc(schema.auditLog.id))
    ).flatMap((x) =>
      (x.changes as { field: string; to?: { text?: string } }[])
        .filter((c) => c.field === 'infoNote')
        .map((c) => c.to!.text!),
    );
  const job = (at: string, run: typeof plannedChangesJob) => {
    const clock = fixedClock(at);
    return run.run({ ...f.deps, clock }, clock.now());
  };
  const bells = async (id: string) =>
    (
      await f.t.admin.db
        .select()
        .from(schema.bellNotifications)
        .where(
          and(
            eq(schema.bellNotifications.event, 'info_change'),
            eq(schema.bellNotifications.contractorId, id),
          ),
        )
    ).map((b) => b.text);

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    [owner, acc, senior, ownerB] = (await Promise.all(
      ['owner-a', 'acc-a', 'senior-a', 'owner-b'].map((x) => signIn(f.app, x, TEST_PASSWORD)),
    )) as [string, string, string, string];
    await okAs(
      await call('POST', 'org-report-types/connect', owner, {
        connect: ['nds', 'nspm', 'enq', 'endo', 'soc', 'fin'],
        disconnect: [],
      }),
      { parse: (x) => x },
    );
  });
  afterAll(async () => {
    await f?.t.drop();
  });

  it('п. 9: новый режим с января — до января старый, 1 января новый с выбранными отчётами и сообщением; повтор ничего не добавил', async () => {
    const cp = await created();
    await pick(cp.id, ['nds']);
    const before = await reportsOf(cp.id);
    expect(before.length).toBeGreaterThan(0);

    const preview = await okAs(
      await call('POST', `contractors/${cp.id}/since`, owner, {
        month: '2027-01',
        fields: { regimeCode: 'РЕЖ-03' },
      }),
      SincePreview,
    );
    expect(preview).toMatchObject({
      mode: 'plan',
      rows: [
        { kind: 'regime', now: 'Единый налог (упрощённая система)', replaces: null, keeps: null },
      ],
      made: 0,
    });

    // Телефон меняется сразу, режим — с января.
    const s = await saved(cp.id, {
      version: cp.version,
      phone: '+996555111222',
      regimeCode: 'РЕЖ-03',
      since: '2027-01',
    });
    expect(s.regime?.code).toBe('РЕЖ-01');
    expect(s.phone).toBe('+996555111222');
    expect(s.since).toMatchObject({ mode: 'plan', month: '2027-01' });
    const planId = s.since!.planId!;
    const card = await info(cp.id);
    expect(card.plans).toEqual([
      expect.objectContaining({
        id: planId,
        month: '2027-01',
        what: 'Единый налог (упрощённая система)',
        reports: null,
      }),
    ]);
    expect(card.waitFrom).toBeNull();
    expect(await reportsOf(cp.id)).toHaveLength(before.length);

    // Отчёты: чужие назначения и неподходящий вид — отказ, подходящий — сохраняется.
    const choose = (codes: string[], was = ['nds']) =>
      call('PUT', `contractors/${cp.id}/planned-changes/${planId}/reports`, owner, {
        assigned: was,
        codes,
        version: card.plans[0]!.version,
      });
    expect(await refused(await choose(['enq'], []))).toEqual({
      status: 409,
      code: 'report_pick_changed',
    });
    const chosen = await okAs(await choose(['enq']), ContractorInfoOut);
    expect(chosen.plans[0]!.reports).toEqual({ add: ['enq'], remove: ['nds'] });

    // До января ничего не меняется; за три рабочих дня — напоминание, один раз.
    expect(await job('2026-12-30T18:03:00Z', plannedChangesJob)).toBe(0);
    expect(await job('2026-12-20T03:00:00Z', contractorNoticesJob)).toBe(0);
    expect(await job('2026-12-31T03:00:00Z', contractorNoticesJob)).toBe(1);
    expect(await job('2026-12-31T03:00:00Z', contractorNoticesJob)).toBe(0);
    expect((await bells(cp.id))[0]).toContain('январь 2027');

    // 1 января по Бишкеку.
    // Два запуска сразу и повтор: применяет один.
    const runs = await Promise.all(
      [1, 2].map(() => job('2026-12-31T18:03:00Z', plannedChangesJob)),
    );
    expect(runs.sort()).toEqual([0, 1]);
    expect(await job('2026-12-31T18:03:00Z', plannedChangesJob)).toBe(0);
    const [row] = await f.t.admin.db
      .select({ regime: schema.contractors.regimeCode })
      .from(schema.contractors)
      .where(eq(schema.contractors.id, cp.id));
    expect(row!.regime).toBe('РЕЖ-03');
    expect(await assigned(cp.id)).toEqual(
      expect.arrayContaining([
        ['nds', expect.anything(), '2026-12-31'],
        ['enq', '2027-01-01', null],
      ]),
    );
    const after = await info(cp.id);
    expect(after.plans).toEqual([]);
    expect(after.waitFrom).toBeNull();
    expect(after.journal).toEqual([
      expect.objectContaining({
        month: '2027-01',
        kind: 'regime',
        now: 'Единый налог (упрощённая система)',
        by: null,
      }),
    ]);
    const now = await reportsOf(cp.id);
    expect(
      now
        .filter((r) => r.type.code === 'nds')
        .map((r) => [r.id, r.dueDate])
        .sort(),
    ).toEqual(before.map((r) => [r.id, r.dueDate]).sort());
    // Новый вид — только с периода, начавшегося в январе.
    expect(
      now.filter((r) => r.type.code !== 'nds').map((r) => [r.type.code, r.periodStart]),
    ).toEqual([['enq', '2027-01-01']]);
    expect((await notes(cp.id)).at(-1)).toMatch(
      /^Наступил январь 2027, изменения применены: Режим/,
    );
    expect(await job('2027-01-01T03:00:00Z', contractorNoticesJob)).toBe(1);
    expect(await job('2027-01-02T03:00:00Z', contractorNoticesJob)).toBe(0);
  });

  it('п. 9: отменённая перемена не применилась; изменённая заменяет прежнюю; без отчётов — «Отчёты не выбраны»', async () => {
    const cp = await created();
    await pick(cp.id, ['nds']);
    const one = await saved(cp.id, { version: cp.version, bizSize: 'medium', since: '2027-01' });
    const cancel = (planId: string, cookie = owner) =>
      call('POST', `contractors/${cp.id}/planned-changes/${planId}/cancel`, cookie);
    const planId = one.since!.planId!;
    expect(await refused(await cancel(planId, senior))).toMatchObject({ status: 403 });
    expect(await refused(await cancel(planId, ownerB))).toMatchObject({ status: 404 });
    expect((await okAs(await cancel(planId), ContractorInfoOut)).plans).toEqual([]);
    expect(await refused(await cancel(planId))).toEqual({
      status: 409,
      code: 'planned_change_done',
    });
    expect(await job('2027-01-01T00:03:00Z', plannedChangesJob)).toBe(0);

    // Та же строка сведений на другой месяц — прежняя перемена заменена.
    const two = await saved(cp.id, { version: one.version, bizSize: 'medium', since: '2027-01' });
    const three = await saved(cp.id, { version: two.version, bizSize: 'large', since: '2026-12' });
    const { plans } = await info(cp.id);
    expect(plans.map((p) => [p.month, p.fields.bizSize])).toEqual([['2026-12', 'large']]);
    // «Изменить» перемену: другой месяц.
    const four = await saved(cp.id, {
      version: three.version,
      bizSize: 'large',
      since: '2026-11',
      planId: plans[0]!.id,
    });
    expect((await info(cp.id)).plans.map((p) => p.month)).toEqual(['2026-11']);
    expect(four.bizSize).toBe('small');

    expect(await job('2026-11-01T00:03:00Z', plannedChangesJob)).toBe(1);
    expect(await info(cp.id)).toMatchObject({ plans: [], waitFrom: '2026-11' });
    const kept = await call('POST', `contractors/${cp.id}/planned-changes/keep`, owner);
    expect((await okAs(kept, ContractorInfoOut)).waitFrom).toBeNull();
    expect((await assigned(cp.id)).filter(([, , end]) => !end).map(([c]) => c)).toEqual(['nds']);
    expect((await notes(cp.id)).at(-1)).toBe('После смены сведений отчёты оставлены прежними');
  });

  it('прошлый месяц: сведения сразу, созданные отчёты не меняются, список «Проверьте»; журнал хранит месяц', async () => {
    const cp = await created();
    await pick(cp.id, ['nds']);
    const before = await reportsOf(cp.id);
    const s = await saved(cp.id, {
      version: cp.version,
      benefits: [{ code: 'ЛЬГ-09', validFrom: null, validTo: null }],
      since: '2026-08',
    });
    expect(s.benefits.map((b) => b.code)).toEqual(['ЛЬГ-09']);
    expect(s.since).toMatchObject({ mode: 'past', month: '2026-08', planId: null, hidden: 0 });
    expect(s.since!.made.length).toBe(before.filter((r) => r.periodStart >= '2026-08-01').length);
    expect((await reportsOf(cp.id)).map((r) => [r.id, r.dueDate]).sort()).toEqual(
      before.map((r) => [r.id, r.dueDate]).sort(),
    );
    expect((await info(cp.id)).journal).toEqual([
      expect.objectContaining({ month: '2026-08', kind: 'benefits', was: 'нет' }),
    ]);
    expect((await notes(cp.id)).at(-1)).toMatch(
      /^Действует с августа 2026: Льготы и статусы: нет →/,
    );
    // Карточка отчёта, начатого раньше перемены, называет сведения своего периода (месяц «сейчас» — по часам базы).
    const noteOf = async (id: string) =>
      (await okAs(await call('GET', `reports/${id}`, owner), ReportCard)).infoNote;
    expect(await noteOf(before[0]!.id)).toBe('');
    await saved(cp.id, { version: s.version, bizSize: 'medium' });
    expect(await noteOf(before[0]!.id)).toMatch(
      /^Сведения контрагента за .+: размер бизнеса — Малый, сейчас Средний$/,
    );
  });

  it('месяц раньше начала и дальше двух лет — отказ; чужая организация и сотрудник без области — «не найдено»', async () => {
    const cp = await created();
    const body = { version: cp.version, bizSize: 'medium' };
    expect(await refused(await save(cp.id, { ...body, since: '2025-12' }))).toEqual({
      status: 400,
      code: 'since_before_start',
    });
    expect(await refused(await save(cp.id, { ...body, since: '2028-11' }))).toEqual({
      status: 400,
      code: 'since_too_far',
    });
    for (const [cookie, status] of [
      [ownerB, 404],
      [senior, 403],
    ] as const) {
      expect((await call('GET', `contractors/${cp.id}/info`, cookie)).status).toBe(404);
      expect((await save(cp.id, { ...body, since: '2027-01' }, cookie)).status).toBe(status);
    }
    expect((await call('GET', `contractors/${cp.id}/info`, acc)).status).toBe(200);
    const plan = (await saved(cp.id, { ...body, since: '2027-01' })).since!.planId!;
    const { plans } = await info(cp.id);
    const reports = { assigned: [], codes: ['nds'], version: plans[0]!.version };
    for (const cookie of [ownerB, senior]) {
      const status = cookie === ownerB ? 404 : 403;
      const calls = [
        call('POST', `contractors/${cp.id}/since`, cookie, {
          month: '2027-01',
          fields: { bizSize: 'medium' },
        }),
        call('PUT', `contractors/${cp.id}/planned-changes/${plan}/reports`, cookie, reports),
      ];
      expect((await Promise.all(calls)).map((r) => r.status)).toEqual([status, status]);
    }
    expect((await info(cp.id)).plans[0]).toMatchObject({ id: plan, reports: null });
    await f.t.admin.db.delete(schema.contractorPlannedChanges);
  });

  it('значение выключили в справочнике — не применилось с причиной и сообщением один раз; включили — применилось', async () => {
    const cp = await created();
    await saved(cp.id, { version: cp.version, regimeCode: 'РЕЖ-08', since: '2027-01' });
    const turn = (active: boolean) =>
      f.t.admin.db
        .update(schema.taxRegimes)
        .set({ active })
        .where(inArray(schema.taxRegimes.code, ['РЕЖ-08']));
    await turn(false);
    try {
      expect(await job('2027-01-01T00:03:00Z', plannedChangesJob)).toBe(0);
      expect(await job('2027-01-01T06:03:00Z', plannedChangesJob)).toBe(0);
      const { plans } = await info(cp.id);
      expect(plans[0]!.problem).toMatch(/^Режим «.+» выключен в справочнике$/);
      expect((await notes(cp.id)).filter((x) => x.startsWith('Не применилось'))).toHaveLength(1);
      expect(await job('2027-01-01T03:00:00Z', contractorNoticesJob)).toBe(1);
      expect(await job('2027-01-02T03:00:00Z', contractorNoticesJob)).toBe(0);
    } finally {
      await turn(true);
    }
    expect(await job('2027-01-02T00:03:00Z', plannedChangesJob)).toBe(1);
    expect(await info(cp.id)).toMatchObject({ plans: [], waitFrom: '2027-01' });
  });

  it('архив отменяет запланированное', async () => {
    const cp = await created();
    const s = await saved(cp.id, { version: cp.version, bizSize: 'medium', since: '2027-01' });
    expect((await call('POST', 'contractors/archive', owner, { ids: [s.id] })).status).toBe(200);
    expect((await info(cp.id)).plans).toEqual([]);
    expect((await notes(cp.id)).at(-1)).toMatch(
      /Отменено запланированное с января 2027: .+в архиве$/,
    );
  });

  it('«Изменить параметры»: сведения с месяца — план или сразу, пропуски по местам, «Отчёты не выбраны»', async () => {
    const [a, late] = [await created(), await created({ startDate: '2026-09-01' })];
    await pick(a.id, ['nds']);
    const bulk = async (body: Record<string, unknown>) =>
      okAs(
        await call('POST', 'contractors/bulk-params', owner, { ids: [a.id, late.id], ...body }),
        CpBulkParamsResult,
      );
    const past = { values: { size: 'medium', benOn: 'ЛЬГ-09' }, since: '2026-08' };
    const seen = await bulk({ ...past, apply: false });
    expect(seen.skipped.map((x) => [x.id, x.param, x.reason, x.month])).toEqual([
      [late.id, 'size', 'since_start', '2026-09'],
      [late.id, 'benOn', 'since_start', '2026-09'],
    ]);
    expect(seen.rows).toEqual([
      expect.objectContaining({
        id: a.id,
        info: [
          { param: 'size', was: 'Малый', now: 'Средний' },
          expect.objectContaining({ param: 'benOn', was: 'нет' }),
        ],
      }),
    ]);
    const before = (await reportsOf(a.id)).map((r) => [r.id, r.dueDate]).sort();
    expect((await bulk({ ...past, apply: true, check: seen.check })).applied).toBe(true);
    const after = await reportsOf(a.id);
    expect(after.map((r) => [r.id, r.dueDate]).sort()).toEqual(before);
    const card = await info(a.id);
    expect(card.waitFrom).toBe('2026-08');
    expect(card.journal.map((x) => [x.month, x.kind]).sort()).toEqual([
      ['2026-08', 'benefits'],
      ['2026-08', 'size'],
    ]);
    // «Подбор отчётов» закрывает плашку.
    await pick(a.id, ['nds'], ['nds']);
    expect((await info(a.id)).waitFrom).toBeNull();

    // Будущий месяц — план у каждого; то же значение — пропуск.
    const next = { values: { regime: '-', benOff: 'ЛЬГ-09' }, since: '2027-01' };
    const plan = await bulk({ ...next, apply: true });
    expect(plan.skipped.map((x) => [x.id, x.param, x.reason])).toEqual([
      [late.id, 'benOff', 'same'],
    ]);
    expect((await info(a.id)).plans[0]!.fields).toEqual({
      regimeCode: null,
      regime2Code: null,
      benefits: [],
    });
    expect((await info(late.id)).plans[0]!.what).toBe('не указан');
    expect((await notes(late.id)).at(-1)).toMatch(
      /^Запланировано с января 2027: .+ · массовое изменение$/,
    );
    // Сейчас: ждущая перемена остаётся, отчёты не выбраны.
    await bulk({ values: { size: 'large' }, apply: true });
    expect(await info(a.id)).toMatchObject({
      plans: [{ month: '2027-01' }],
      waitFrom: '2026-10',
    });

    const bad = async (body: Record<string, unknown>) =>
      refused(
        await call('POST', 'contractors/bulk-params', owner, {
          ids: [a.id],
          apply: false,
          ...body,
        }),
      );
    expect(await bad({ values: { size: 'small' }, since: '2029-01' })).toEqual({
      status: 400,
      code: 'since_too_far',
    });
    expect(await bad({ values: { form: 'ФС-99' } })).toEqual({
      status: 400,
      code: 'validation_failed',
    });
    // Режим запрещён для вида деятельности — пропуск с причиной.
    const bank = await created({ gked: '64.19.1', gkedExtra: [], regimeCode: 'РЕЖ-01' });
    const [blocked] = (
      await okAs(
        await call('POST', 'contractors/bulk-params', owner, {
          ids: [bank.id],
          values: { regime: 'РЕЖ-03' },
          apply: false,
        }),
        CpBulkParamsResult,
      )
    ).skipped;
    expect(blocked).toMatchObject({ param: 'regime', reason: 'blocked' });
    expect(blocked!.text).not.toBe('');
  });

  it('право на режим: подтвердили при планировании — переносится в карточку; массовая перемена и смена ГКЭД — без подтверждения', async () => {
    const stored = async (id: string) =>
      (
        await f.t.admin.db
          .select({ x: schema.contractors.gkedConfirmation })
          .from(schema.contractors)
          .where(eq(schema.contractors.id, id))
      )[0]!.x;
    const plan = { regimeCode: 'РЕЖ-02', since: '2027-01' };
    const asked = await created({ gked: '46.34.0' });
    const bare = await save(asked.id, { version: asked.version, gkedConfirm: false, ...plan });
    expect(await refused(bare)).toEqual({ status: 400, code: 'gked_confirm_required' });
    await saved(asked.id, { version: asked.version, ...plan });
    const moved = await created({ gked: '46.34.0' });
    const m = await saved(moved.id, { version: moved.version, ...plan });
    await saved(moved.id, { version: m.version, gked: '47.11.0' });
    // Вторая перемена на тот же месяц режима не касается: подтверждение остаётся.
    const twice = await created({ gked: '46.34.0' });
    const t = await saved(twice.id, { version: twice.version, ...plan });
    await saved(twice.id, { version: t.version, bizSize: 'medium', since: '2027-01' });
    const mass = await created({ gked: '46.34.0' });
    const res = await call('POST', 'contractors/bulk-params', owner, {
      ids: [mass.id],
      values: { regime: 'РЕЖ-02' },
      since: '2027-01',
      apply: true,
    });
    expect(res.status, await res.clone().text()).toBe(200);
    await job('2027-01-01T00:03:00Z', plannedChangesJob);
    expect(await stored(asked.id)).toMatchObject({ employeeId: f.a.ownerEmployeeId });
    expect(await stored(twice.id)).toMatchObject({ employeeId: f.a.ownerEmployeeId });
    expect(await stored(moved.id)).toBeNull();
    expect(await stored(mass.id)).toBeNull();
  });
});
