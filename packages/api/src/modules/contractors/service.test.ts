import { fixedClock } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { formatText, UI_TEXTS, type PermissionId, type UiTextKey } from '@buhuchet/domain';
import {
  ApiError,
  ArchiveContractorsResult,
  Contractor,
  ContractorFees,
  ContractorService,
  ContractorServiceSaved,
  ContractorUnarchived,
  ReportList,
  ReportTabCounts,
  ServiceImpactResult,
  ToOneoffImpact,
} from '@buhuchet/shared';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';
import { syncServiceStatusesJob } from './job';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

// Сегодня в тестах — 18.10.2026 (`createTestDeps`): идущий месяц — октябрь 2026. Соцфонд — ежемесячный,
// срок — 20-е следующего месяца: за июль и август просрочен, за сентябрь — на этой неделе.
describe.skipIf(!databaseAvailable())('Контрагенты: обслуживание — методы API', () => {
  let f: Fixture;
  let owner: string;
  let chief: string;
  let acc: string;
  let senior: string;
  let ownerB: string;
  let innSeq = 500;

  const employee = (login: string) => f.people[login]!.employeeId;
  const nextInn = () => `0374409740${String(innSeq++).padStart(4, '0')}`;
  const failure = async (res: Response) => ApiError.parse(await res.json()).error;
  /** Что покажет экран: текст словаря по коду ошибки. */
  const screen = ({ code, details }: { code: string; details?: unknown }) => {
    const { variant, ...params } = (details ?? {}) as Record<string, string | number>;
    const key = (variant ? `err.${code}.${variant}` : `err.${code}`) as UiTextKey;
    return formatText(UI_TEXTS[key].ru, params);
  };
  const call = (cookie: string, path: string, body?: unknown) =>
    apiRequest(f.app, body === undefined ? 'GET' : 'POST', `/api/contractors${path}`, cookie, body);
  const service = async (cookie: string, id: string) => {
    const res = await call(cookie, `/${id}/service`);
    expect(res.status, await res.clone().text()).toBe(200);
    return ContractorService.parse(await res.json());
  };
  const saved = async (res: Response) => {
    expect(res.status, await res.clone().text()).toBe(200);
    return ContractorServiceSaved.parse(await res.json());
  };
  /** Отчёты Соцфонда контрагента: период и статус по порядку. */
  const socOf = async (id: string) =>
    (
      await f.t.admin.db
        .select({ period: schema.reports.periodStart, status: schema.reports.status })
        .from(schema.reports)
        .where(and(eq(schema.reports.contractorId, id), eq(schema.reports.superseded, false)))
        .orderBy(asc(schema.reports.periodStart))
    ).map((r) => `${r.period.slice(0, 7)} ${r.status}`);
  const reportsList = async (cookie: string, query: string) => {
    const res = await apiRequest(f.app, 'GET', `/api/reports?size=all${query}`, cookie);
    expect(res.status, await res.clone().text()).toBe(200);
    return ReportList.parse(await res.json());
  };

  /** Постоянный контрагент А (обслуживается с января 2026) с Соцфондом с июля. */
  async function contractor(
    responsible = employee('acc-a'),
    patch: Partial<typeof schema.contractors.$inferInsert> = {},
  ) {
    const [row] = await f.t.admin.db
      .insert(schema.contractors)
      .values({
        orgId: f.a.orgId,
        name: `ОсОО «Тест ${innSeq}»`,
        inn: nextInn(),
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        gked: '46.34.0',
        startDate: '2026-01-15',
        responsibleEmployeeId: responsible,
        ...patch,
      })
      .returning({ id: schema.contractors.id });
    const id = row!.id;
    if ((patch.kind ?? 'regular') === 'regular') {
      const res = await apiRequest(f.app, 'POST', '/api/assignments', owner, {
        contractorId: id,
        reportTypeCode: 'soc',
        fromMonth: '2026-07-01',
        markPast: false,
      });
      expect(res.status, await res.clone().text()).toBe(201);
    }
    return id;
  }

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    // Плата за обслуживание включена у организации А: её видят владелец и главный бухгалтер.
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: { fee: true } })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    [owner, chief, acc, senior, ownerB] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'chief-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
      signIn(f.app, 'senior-a', TEST_PASSWORD),
      signIn(f.app, 'owner-b', TEST_PASSWORD),
    ]);
    const res = await apiRequest(f.app, 'POST', '/api/org-report-types/connect', owner, {
      connect: ['soc'],
      disconnect: [],
    });
    expect(res.status, await res.clone().text()).toBe(200);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('обслуживание для карточки: статус, периоды словами, месяц, история; область и вход', async () => {
    const cp = await contractor();
    expect(await service(owner, cp)).toEqual({
      id: cp,
      kind: 'regular',
      status: 'active',
      periods: [{ from: '2026-01', to: null }],
      periodsText: '01.2026–…',
      offMonths: [],
      month: '2026-10',
      plannedPause: null,
      plannedResume: null,
      skipped: [],
      statusHistory: [],
      version: 1,
    });
    // Бухгалтер видит своего; контрагент главного бухгалтера для него — «не найден».
    expect((await service(acc, cp)).status).toBe('active');
    const chiefs = await contractor(employee('chief-a'));
    expect((await call(acc, `/${chiefs}/service`)).status).toBe(404);
    expect((await call(ownerB, `/${cp}/service`)).status).toBe(404);
    expect((await apiRequest(f.app, 'GET', `/api/contractors/${cp}/service`, '')).status).toBe(401);
    expect((await call(owner, '/not-a-uuid/service')).status).toBe(400);
  });

  it('приостановка: права, проверки окна, запланированная — статус меняет задача, отмена — с правом отката', async () => {
    const cp = await contractor(employee('chief-a'));
    const pause = {
      from: '2026-12',
      resume: '2027-05',
      reason: 'Сезонная деятельность',
      version: 1,
    };
    // «Приостанавливать контрагентов» есть у главного бухгалтера, но не у бухгалтера и «Старшего».
    expect((await call(acc, `/${cp}/pause`, pause)).status).toBe(403);
    expect((await call(senior, `/${cp}/pause`, pause)).status).toBe(403);

    // Прошлый месяц можно (версия 223, П2), но только с причиной.
    const past = await call(chief, `/${cp}/pause`, { ...pause, from: '2026-09', reason: '' });
    const pastError = await failure(past);
    expect([past.status, pastError.code, pastError.details]).toEqual([
      400,
      'service_past_reason',
      { field: 'reason' },
    ]);
    expect(screen(pastError)).toBe(pastError.message);
    const early = await failure(await call(chief, `/${cp}/pause`, { ...pause, resume: '2026-12' }));
    expect([early.code, early.details]).toEqual([
      'service_resume_before_pause',
      { field: 'resume' },
    ]);
    expect(screen(early)).toBe(early.message);
    expect((await call(chief, `/${cp}/pause`, { ...pause, extra: 1 })).status).toBe(400);
    expect((await call(chief, `/${cp}/pause`, { ...pause, from: '2026-13' })).status).toBe(400);
    expect((await call(chief, `/${cp}/pause`, { ...pause, reason: 'x'.repeat(501) })).status).toBe(
      400,
    );
    const stale = await call(chief, `/${cp}/pause`, { ...pause, version: 7 });
    expect([stale.status, (await failure(stale)).code]).toEqual([409, 'record_changed']);

    const planned = await saved(await call(chief, `/${cp}/pause`, pause));
    expect(planned.service).toMatchObject({
      status: 'active',
      periods: [
        { from: '2026-01', to: '2026-11' },
        { from: '2027-05', to: null },
      ],
      periodsText: '01.2026–11.2026, 05.2027–…',
      plannedPause: { from: '2026-12', resume: '2027-05' },
      plannedResume: null,
      version: 2,
    });
    expect(planned.effect).toEqual({ notRequired: 0, restored: 0, created: 0, open: 5 });
    // «Изменить возобновление» — только позже начала паузы: отменить её так без права отката нельзя.
    const early2 = await failure(
      await call(chief, `/${cp}/resume`, { from: '2026-12', version: 2 }),
    );
    expect([early2.code, early2.details]).toEqual([
      'service_resume_before_pause',
      { field: 'from' },
    ]);
    const again = await call(chief, `/${cp}/pause`, { ...pause, version: 2 });
    expect([again.status, (await failure(again)).code]).toEqual([409, 'service_already_paused']);

    // Наступил декабрь: задача по расписанию ставит «Приостановлен» с причиной в истории статусов.
    const december = { ...f.deps, clock: fixedClock('2026-12-01T00:30:00Z') };
    await syncServiceStatusesJob.run(december, new Date('2026-11-30T18:02:00Z'));
    const [row] = await f.t.admin.db
      .select({ status: schema.contractors.serviceStatus })
      .from(schema.contractors)
      .where(eq(schema.contractors.id, cp));
    expect(row!.status).toBe('paused');
    const synced = await service(owner, cp);
    // Изменение системой — тоже новая версия: окно, открытое раньше, получит «изменена другим».
    expect(synced.version).toBe(3);
    expect(synced.statusHistory).toEqual([
      expect.objectContaining({
        from: 'active',
        to: 'paused',
        actor: null,
        reason: 'С декабря 2026, возобновление с мая 2027. Причина: Сезонная деятельность',
      }),
    ]);
    // Дальше — снова октябрь.
    await f.t.admin.db
      .update(schema.contractors)
      .set({ serviceStatus: 'active' })
      .where(eq(schema.contractors.id, cp));

    // «Отменить приостановку» — и «Приостанавливать», и «Откат статусов»: у главного бухгалтера отката нет.
    expect((await call(chief, `/${cp}/pause/cancel`, { version: 3 })).status).toBe(403);
    const cancelled = await saved(await call(owner, `/${cp}/pause/cancel`, { version: 3 }));
    expect(cancelled.service).toMatchObject({
      periods: [{ from: '2026-01', to: null }],
      plannedPause: null,
      version: 4,
    });
    const none = await call(owner, `/${cp}/pause/cancel`, { version: 4 });
    const noneError = await failure(none);
    expect([none.status, noneError.code]).toEqual([409, 'service_no_planned_pause']);
    expect(screen(noneError)).toBe(noneError.message);
  });

  it('(приёмка) приостановленный с идущего месяца не попадает в «Просрочено»; возобновление и откат', async () => {
    const cp = await contractor();
    const overdueOf = async () =>
      (await reportsList(owner, '&tab=overdue')).items
        .filter((r) => r.contractor.id === cp)
        .map((r) => r.periodStart);
    expect(await overdueOf()).toEqual(['2026-07-01', '2026-08-01']);
    const before = ReportTabCounts.parse(
      await (await apiRequest(f.app, 'GET', '/api/reports/tab-counts', owner)).json(),
    );

    const paused = await saved(
      await call(owner, `/${cp}/pause`, {
        from: '2026-10',
        reason: 'Нет деятельности',
        version: 1,
      }),
    );
    expect(paused.service).toMatchObject({
      status: 'paused',
      periods: [{ from: '2026-01', to: '2026-09' }],
      // Приостановка с идущего месяца: пропущенных месяцев нет, идущий после отката обслуживается.
      skipped: [],
    });
    expect(paused.service.statusHistory).toEqual([
      expect.objectContaining({
        from: 'active',
        to: 'paused',
        reason: 'С октября 2026. Причина: Нет деятельности',
        rollback: false,
      }),
    ]);
    // За октябрь и ноябрь — «Не требуется»; за обслуженные месяцы остаются к сдаче.
    expect(paused.effect).toEqual({ notRequired: 2, restored: 0, created: 0, open: 3 });
    expect(await socOf(cp)).toEqual([
      '2026-07 todo',
      '2026-08 todo',
      '2026-09 todo',
      '2026-10 not_required',
      '2026-11 not_required',
    ]);
    expect(await overdueOf()).toEqual([]);
    const after = ReportTabCounts.parse(
      await (await apiRequest(f.app, 'GET', '/api/reports/tab-counts', owner)).json(),
    );
    expect(after.overdue).toBe(before.overdue - 2);

    // «Возобновить» с ноября: октябрь остаётся «Не требуется», ноябрь — снова к сдаче.
    const resumed = await saved(
      await call(chief, `/${cp}/resume`, { from: '2026-11', version: 2 }),
    );
    expect(resumed.service).toMatchObject({
      status: 'paused',
      periods: [
        { from: '2026-01', to: '2026-09' },
        { from: '2026-11', to: null },
      ],
      plannedResume: '2026-11',
    });
    expect(resumed.effect).toMatchObject({ restored: 1 });
    expect(await socOf(cp)).toContain('2026-11 todo');
    expect((await call(acc, `/${cp}/resume`, { from: '2026-12', version: 3 })).status).toBe(403);

    // Откат действующей приостановки — право «Откат статусов», причина обязательна.
    expect(
      (await call(chief, `/${cp}/pause/rollback`, { reason: 'Ошибка', fill: [], version: 3 }))
        .status,
    ).toBe(403);
    expect(
      (await call(owner, `/${cp}/pause/rollback`, { reason: '', fill: [], version: 3 })).status,
    ).toBe(400);
    const notSkipped = await call(owner, `/${cp}/pause/rollback`, {
      reason: 'Ошибка',
      fill: ['2026-09'],
      version: 3,
    });
    expect([notSkipped.status, (await failure(notSkipped)).details]).toEqual([
      400,
      { field: 'fill' },
    ]);
    const rolled = await saved(
      await call(owner, `/${cp}/pause/rollback`, {
        reason: 'Статус поставили по ошибке',
        fill: [],
        version: 3,
      }),
    );
    expect(rolled.service).toMatchObject({
      status: 'active',
      periods: [{ from: '2026-01', to: null }],
      skipped: [],
    });
    expect(rolled.service.statusHistory.at(-1)).toMatchObject({
      from: 'paused',
      to: 'active',
      reason: 'Статус поставили по ошибке',
      rollback: true,
    });
    expect(await socOf(cp)).toEqual([
      '2026-07 todo',
      '2026-08 todo',
      '2026-09 todo',
      '2026-10 todo',
      '2026-11 todo',
    ]);
    const notPaused = await call(owner, `/${cp}/pause/rollback`, {
      reason: 'Ещё раз',
      version: 4,
    });
    expect([notPaused.status, (await failure(notPaused)).code]).toEqual([
      409,
      'service_not_paused',
    ]);
  });

  it('откат приостановки с прошлых месяцев: досоздаются отчёты только за отмеченные', async () => {
    const cp = await contractor();
    // Приостановлен с августа (до задачи: периоды и статус — напрямую).
    await f.t.admin.db
      .update(schema.contractorServicePeriods)
      .set({ toMonth: '2026-07-01' })
      .where(eq(schema.contractorServicePeriods.contractorId, cp));
    await f.t.admin.db
      .update(schema.contractors)
      .set({ serviceStatus: 'paused' })
      .where(eq(schema.contractors.id, cp));
    await f.t.admin.db
      .delete(schema.reports)
      .where(
        and(eq(schema.reports.contractorId, cp), eq(schema.reports.periodStart, '2026-08-01')),
      );
    expect((await service(owner, cp)).skipped).toEqual(['2026-08', '2026-09']);
    const rolled = await saved(
      await call(owner, `/${cp}/pause/rollback`, {
        reason: 'Обслуживали без перерыва',
        fill: ['2026-08'],
        version: 1,
      }),
    );
    expect(rolled.effect.created).toBe(1);
    // Август отмечен — создан и обслуживается; сентябрь не отмечен — перерыв, его отчёт «Не требуется».
    expect(rolled.service.periods).toEqual([
      { from: '2026-01', to: '2026-08' },
      { from: '2026-10', to: null },
    ]);
    expect(await socOf(cp)).toEqual([
      '2026-07 todo',
      '2026-08 todo',
      '2026-09 not_required',
      '2026-10 todo',
      '2026-11 todo',
    ]);
  });

  it('архив и возврат: права, все или никто, уже архивные пропускаются; (приёмка) отчёты — с текущего периода', async () => {
    const cp = await contractor();
    const other = await contractor();
    expect((await call(chief, '/archive', { ids: [cp] })).status).toBe(403);
    expect((await call(owner, '/archive', { ids: [] })).status).toBe(400);
    const missing = await call(owner, '/archive', {
      ids: [cp, '00000000-0000-4000-8000-000000000000'],
    });
    expect(missing.status).toBe(404);
    expect((await service(owner, cp)).status).toBe('active');
    expect((await call(ownerB, '/archive', { ids: [cp] })).status).toBe(404);

    const res = await call(owner, '/archive', { ids: [cp, other, cp] });
    expect(res.status, await res.clone().text()).toBe(200);
    // Обслуживание заканчивается октябрём: «Не требуется» — за ноябрь.
    expect(ArchiveContractorsResult.parse(await res.json())).toEqual({
      archived: 2,
      skipped: 0,
      notRequired: 2,
      rest: null,
      debt: 0,
    });
    expect(await socOf(cp)).toEqual([
      '2026-07 todo',
      '2026-08 todo',
      '2026-09 todo',
      '2026-10 todo',
      '2026-11 not_required',
    ]);
    const twice = ArchiveContractorsResult.parse(
      await (await call(owner, '/archive', { ids: [cp] })).json(),
    );
    expect(twice).toEqual({ archived: 0, skipped: 1, notRequired: 0, rest: null, debt: 0 });

    // Архивного не приостанавливают и не правят — тот же ответ, что у «Изменить».
    const archived = await service(owner, cp);
    expect(archived).toMatchObject({
      status: 'archived',
      periods: [{ from: '2026-01', to: '2026-10' }],
    });
    const pause = await call(owner, `/${cp}/pause`, { from: '2026-11', version: archived.version });
    const pauseError = await failure(pause);
    expect([pause.status, pauseError.code]).toEqual([409, 'contractor_archived']);
    expect(screen(pauseError)).toBe(pauseError.message);

    // Вернуть: только с правом архива; ответ — карточка (форма 2.09 открывает «Изменить»).
    expect((await call(chief, `/${cp}/unarchive`, {})).status).toBe(403);
    expect((await call(owner, `/${cp}/unarchive`, { extra: 1 })).status).toBe(400);
    const stale = await call(owner, `/${cp}/unarchive`, { version: 1 });
    expect([stale.status, (await failure(stale)).code]).toEqual([409, 'record_changed']);
    const back = await call(owner, `/${cp}/unarchive`, {});
    expect(back.status, await back.clone().text()).toBe(200);
    const card = ContractorUnarchived.parse(await back.json());
    expect(card).toMatchObject({
      id: cp,
      serviceStatus: 'active',
      notices: [],
      service: { status: 'active', periods: [{ from: '2026-01', to: null }] },
      effect: { restored: 1, open: 5 },
    });
    expect(await socOf(cp)).toEqual([
      '2026-07 todo',
      '2026-08 todo',
      '2026-09 todo',
      '2026-10 todo',
      '2026-11 todo',
    ]);
    const notArchived = await call(owner, `/${cp}/unarchive`, {});
    const notArchivedError = await failure(notArchived);
    expect([notArchived.status, notArchivedError.code]).toEqual([409, 'contractor_not_archived']);
    expect(screen(notArchivedError)).toBe(notArchivedError.message);
  });

  it('(приёмка) возврат из архива через месяцы: отчёты создаются с текущего периода, пропущенные — нет', async () => {
    const cp = await contractor();
    // В архиве с июля: обслуживание закончилось июлем, отчётов после него нет.
    await f.t.admin.db
      .update(schema.contractorServicePeriods)
      .set({ toMonth: '2026-07-01' })
      .where(eq(schema.contractorServicePeriods.contractorId, cp));
    await f.t.admin.db
      .update(schema.contractors)
      .set({ serviceStatus: 'archived' })
      .where(eq(schema.contractors.id, cp));
    await f.t.admin.db
      .delete(schema.reports)
      .where(
        and(eq(schema.reports.contractorId, cp), eq(schema.reports.periodStart, '2026-08-01')),
      );
    await f.t.admin.db
      .delete(schema.reports)
      .where(
        and(eq(schema.reports.contractorId, cp), eq(schema.reports.periodStart, '2026-10-01')),
      );

    const card = ContractorUnarchived.parse(
      await (await call(owner, `/${cp}/unarchive`, {})).json(),
    );
    expect(card.service.periods).toEqual([
      { from: '2026-01', to: '2026-07' },
      { from: '2026-10', to: null },
    ]);
    expect(card.service.periodsText).toBe('01.2026–07.2026, 10.2026–…');
    expect(card.effect).toMatchObject({ created: 1 });
    // Август не досоздан, сентябрь (месяц вне обслуживания) — «Не требуется», октябрь создан заново.
    expect(await socOf(cp)).toEqual([
      '2026-07 todo',
      '2026-09 not_required',
      '2026-10 todo',
      '2026-11 todo',
    ]);
  });

  it('разовый → постоянный: право «Создавать», ставка — тому, кто видит плату, режим проверяется', async () => {
    const cp = await contractor(employee('acc-a'), { kind: 'oneoff' });
    const oneOff = await service(owner, cp);
    expect(oneOff).toMatchObject({
      kind: 'oneoff',
      status: 'active',
      periods: [],
      periodsText: '',
    });

    // У разового нет приостановки.
    const pause = await call(owner, `/${cp}/pause`, { from: '2026-11', version: 1 });
    const pauseError = await failure(pause);
    expect([pause.status, pauseError.code]).toEqual([409, 'service_oneoff']);
    expect(screen(pauseError)).toBe(pauseError.message);

    const body = { from: '2026-11', version: 1 };
    expect((await call(senior, `/${cp}/to-regular`, body)).status).toBe(403);
    // Бухгалтер не видит плату: ставку задать не может, без неё — переводит.
    const accTariff = await call(acc, `/${cp}/to-regular`, {
      ...body,
      tariff: { amount: 1_500_000, period: 'M' },
    });
    expect([accTariff.status, (await failure(accTariff)).code]).toEqual([403, 'forbidden']);
    // Владелец видит плату: без ставки — отказ с полем.
    const noTariff = await call(owner, `/${cp}/to-regular`, body);
    const noTariffError = await failure(noTariff);
    expect([noTariff.status, noTariffError.code, noTariffError.details]).toEqual([
      400,
      'tariff_required',
      { field: 'tariff' },
    ]);
    expect(screen(noTariffError)).toBe(noTariffError.message);
    expect((await call(owner, `/${cp}/to-regular`, { ...body, from: '2026-09' })).status).toBe(400);
    const negative = await call(owner, `/${cp}/to-regular`, {
      ...body,
      tariff: { amount: -100, period: 'M' },
    });
    expect(negative.status).toBe(400);
    expect(
      (await call(owner, `/${cp}/to-regular`, { ...body, regimeCode: 'НЕТ-ТАКОГО' })).status,
    ).toBe(400);

    const regular = await saved(
      await call(owner, `/${cp}/to-regular`, {
        ...body,
        regimeCode: 'РЕЖ-01',
        tariff: { amount: 1_500_000, period: 'M' },
      }),
    );
    expect(regular.service).toMatchObject({
      kind: 'regular',
      status: 'paused',
      periods: [{ from: '2026-11', to: null }],
      plannedResume: '2026-11',
    });
    const [tariff] = await f.t.admin.db
      .select()
      .from(schema.contractorTariffs)
      .where(eq(schema.contractorTariffs.contractorId, cp));
    expect(tariff).toMatchObject({
      amount: 1_500_000,
      period: 'M',
      validFrom: '2026-11-01',
      note: 'Переход на постоянное обслуживание',
    });
    const again = await call(owner, `/${cp}/to-regular`, { ...body, version: 2 });
    const againError = await failure(again);
    expect([again.status, againError.code]).toEqual([409, 'contractor_regular']);
    expect(screen(againError)).toBe(againError.message);

    // Бухгалтер переводит своего разового без ставки.
    const mine = await contractor(employee('acc-a'), { kind: 'oneoff' });
    expect(
      (await saved(await call(acc, `/${mine}/to-regular`, { from: '2026-10', version: 1 })))
        .service,
    ).toMatchObject({ kind: 'regular', status: 'active' });
  });

  it('(приёмка) постоянный → разовый и обратно: оба права, «Что изменится», карточка и вкладка «Обслуживание»', async () => {
    const cp = await contractor(employee('acc-a'), { createdAt: new Date('2026-01-15T06:00:00Z') });
    await f.t.admin.db.insert(schema.contractorTariffs).values({
      orgId: f.a.orgId,
      contractorId: cp,
      amount: 800_000,
      period: 'M',
      validFrom: '2026-01-01',
    });
    const body = { from: '2026-11', reason: 'Разовые консультации', version: 1 };
    // Нужны оба права: «Создавать и изменять» и «Приостанавливать».
    for (const cookie of [acc, senior]) {
      expect((await call(cookie, `/${cp}/to-oneoff`)).status).toBe(403);
      expect((await call(cookie, `/${cp}/to-oneoff`, body)).status).toBe(403);
    }
    const before = ToOneoffImpact.parse(await (await call(owner, `/${cp}/to-oneoff`)).json());
    expect(before.options.map((x) => [x.from, x.blocked])).toEqual([
      ['2026-11', false],
      ['2026-10', false],
    ]);
    const late = await call(owner, `/${cp}/to-oneoff`, { ...body, from: '2026-12' });
    const lateError = await failure(late);
    expect([late.status, lateError.code, lateError.details]).toEqual([
      400,
      'service_oneoff_too_late',
      { field: 'from' },
    ]);
    expect(screen(lateError)).toBe(lateError.message);

    const done = await saved(await call(chief, `/${cp}/to-oneoff`, body));
    expect(done.service).toMatchObject({
      kind: 'oneoff',
      status: 'active',
      periods: [{ from: '2026-01', to: '2026-10' }],
    });
    expect([done.effect.open, done.effect.notRequired]).toEqual([
      before.options[0]!.left,
      before.options[0]!.notRequired,
    ]);
    const card = Contractor.parse(await (await call(owner, `/${cp}`)).json());
    expect(card).toMatchObject({ kind: 'oneoff', oneOffSince: '2026-11' });
    const fees = ContractorFees.parse(await (await call(owner, `/${cp}/fees`)).json());
    expect(fees).toMatchObject({
      contractor: { oneOff: true, oneOffSince: '2026-11' },
      canTariff: false,
      canOwn: false,
      canOff: false,
    });
    expect(fees.months.length).toBeGreaterThan(0);

    const twice = await call(owner, `/${cp}/to-oneoff`, { ...body, version: done.service.version });
    const twiceError = await failure(twice);
    expect([twice.status, twiceError.code]).toEqual([409, 'service_already_oneoff']);
    expect(screen(twiceError)).toBe(twiceError.message);
    expect((await call(owner, `/${cp}/to-oneoff`)).status).toBe(404);

    const back = await saved(
      await call(owner, `/${cp}/to-regular`, {
        from: '2026-10',
        tariff: { amount: 800_000, period: 'M' },
        version: done.service.version,
      }),
    );
    expect(back.service).toMatchObject({
      kind: 'regular',
      status: 'active',
      periods: [{ from: '2026-01', to: null }],
    });
    // «Не требуется» от перевода в разовые снова «К сдаче».
    expect(back.effect.restored).toBe(done.effect.notRequired);
  });

  it('бывший постоянный: прежнюю ставку меняет только «Менять журнал тарифов», об оплате узнаёт только тот, кто видит плату', async () => {
    const cp = await contractor(employee('chief-a'));
    await f.t.admin.db.insert(schema.contractorTariffs).values({
      orgId: f.a.orgId,
      contractorId: cp,
      amount: 500_000,
      period: 'M',
      validFrom: '2026-01-01',
    });
    const roleId = f.templateRole(f.a, 'chief');
    const without = async (permission: PermissionId) => {
      const row = and(
        eq(schema.rolePermissions.roleId, roleId),
        eq(schema.rolePermissions.permissionId, permission),
      );
      const gone = await f.t.admin.db.delete(schema.rolePermissions).where(row).returning();
      expect(gone).toHaveLength(1);
      return () => f.t.admin.db.insert(schema.rolePermissions).values(gone);
    };
    const tariffs = async () =>
      ContractorFees.parse(await (await call(owner, `/${cp}/fees`)).json()).tariffs.map((x) => [
        x.from,
        x.amount,
      ]);
    const out = await saved(
      await call(owner, `/${cp}/to-oneoff`, { from: '2026-11', reason: '', version: 1 }),
    );
    const back = { from: '2026-11', version: out.service.version };
    const giveTariff = await without('tariff');
    try {
      const other = { ...back, tariff: { amount: 100, period: 'M' } };
      expect((await call(chief, `/${cp}/to-regular`, other)).status).toBe(403);
      await saved(await call(chief, `/${cp}/to-regular`, back));
      expect(await tariffs()).toEqual([['2026-01', 500_000]]);
    } finally {
      await giveTariff();
    }

    // Единственный месяц обслуживания оплачен: перевести с него нельзя.
    const paid = await contractor(employee('chief-a'), { startDate: '2026-10-01' });
    await f.t.admin.db.insert(schema.contractorTariffs).values({
      orgId: f.a.orgId,
      contractorId: paid,
      amount: 500_000,
      period: 'M',
      validFrom: '2026-10-01',
    });
    await f.t.admin.db
      .update(schema.contractors)
      .set({ createdAt: new Date('2026-10-01T06:00:00Z') })
      .where(eq(schema.contractors.id, paid));
    const pay = await apiRequest(f.app, 'POST', `/api/contractors/${paid}/fee-payments`, owner, {
      amount: 500_000,
      date: '2026-10-18',
      to: 'org',
    });
    expect(pay.status, await pay.clone().text()).toBe(201);
    const { version } = await service(owner, paid);
    const refuse = async () => {
      const res = await call(chief, `/${paid}/to-oneoff`, { from: '2026-10', reason: '', version });
      const e = await failure(res);
      expect([res.status, screen(e)]).toEqual([400, e.message]);
      return e.code;
    };
    expect(await refuse()).toBe('service_month_paid');
    const giveFee = await without('fee');
    try {
      expect(await refuse()).toBe('service_next_only');
    } finally {
      await giveFee();
    }
  });

  it('чужая организация не видна: обслуживание и все действия — «не найден»', async () => {
    const cp = await contractor();
    for (const [path, body] of [
      [`/${cp}/service`, undefined],
      [`/${cp}/pause`, { from: '2026-11', version: 1 }],
      [`/${cp}/resume`, { from: '2026-11', version: 1 }],
      [`/${cp}/pause/cancel`, { version: 1 }],
      [`/${cp}/pause/rollback`, { reason: 'x', version: 1 }],
      [`/${cp}/to-regular`, { from: '2026-11', version: 1 }],
      [`/${cp}/to-oneoff`, { from: '2026-11', version: 1 }],
      [`/${cp}/to-oneoff`, undefined],
      [`/${cp}/unarchive`, {}],
      ['/archive', { ids: [cp] }],
    ] as const) {
      expect((await call(ownerB, path, body)).status, path).toBe(404);
    }
    expect(await service(owner, cp)).toMatchObject({ status: 'active', version: 1 });
  });

  describe('прошлый месяц (версия 223, П2)', () => {
    /** Ставка 1 000 сом с января, оплачены январь–сентябрь: идущий октябрь ещё не оплачен. */
    async function paidContractor() {
      const cp = await contractor(employee('chief-a'));
      await f.t.admin.db.insert(schema.contractorTariffs).values({
        orgId: f.a.orgId,
        contractorId: cp,
        amount: 100_000,
        period: 'M',
        validFrom: '2026-01-01',
      });
      await f.t.admin.db
        .update(schema.contractors)
        .set({ feeFromStart: true })
        .where(eq(schema.contractors.id, cp));
      const [pay] = await f.t.admin.db
        .insert(schema.feePayments)
        .values({
          orgId: f.a.orgId,
          contractorId: cp,
          amount: 900_000,
          paidOn: '2026-09-20',
          toKind: 'org',
        })
        .returning({ id: schema.feePayments.id });
      await f.t.admin.db.insert(schema.feeAllocations).values(
        Array.from({ length: 9 }, (_, i) => ({
          orgId: f.a.orgId,
          paymentId: pay!.id,
          month: `2026-0${i + 1}-01`,
          amount: 100_000,
        })),
      );
      return cp;
    }
    const fees = async (id: string) =>
      ContractorFees.parse(await (await call(owner, `/${id}/fees`)).json());
    const impact = async (cookie: string, body: object) => {
      const res = await call(cookie, '/service-impact', body);
      expect(res.status, await res.clone().text()).toBe(200);
      return ServiceImpactResult.parse(await res.json()).items;
    };

    it('(приёмка) пауза с августа: «Что изменится» равно сохранённому, оплата становится авансом, сданный остаётся', async () => {
      const cp = await paidContractor();
      await f.t.admin.db
        .update(schema.reports)
        .set({ status: 'submitted', submittedOn: '2026-09-18' })
        .where(
          and(eq(schema.reports.contractorId, cp), eq(schema.reports.periodStart, '2026-08-01')),
        );
      const before = await fees(cp);
      const { version } = await service(owner, cp);
      const [will] = await impact(owner, { kind: 'pause', ids: [cp], from: '2026-08' });
      expect(will).toMatchObject({ refusal: null, notRequired: 3, restored: 0, overdue: 0 });
      expect(will!.submitted.map((r) => r.periodStart)).toEqual(['2026-08-01']);
      expect(will!.fee!.rows.map((r) => [r.month, r.before, r.after, r.paid])).toEqual([
        ['2026-08', 100_000, 0, 100_000],
        ['2026-09', 100_000, 0, 100_000],
        ['2026-10', 100_000, 0, 0],
      ]);
      // Названия сданных отчётов — только тем, кто видит отчёты.
      const [role] = await f.t.admin.db
        .select({ id: schema.employees.roleId })
        .from(schema.employees)
        .where(eq(schema.employees.id, employee('chief-a')));
      const gone = await f.t.admin.db
        .delete(schema.rolePermissions)
        .where(
          and(
            eq(schema.rolePermissions.roleId, role!.id!),
            eq(schema.rolePermissions.permissionId, 'repView'),
          ),
        )
        .returning();
      expect(gone).toHaveLength(1);
      try {
        const [less] = await impact(chief, { kind: 'pause', ids: [cp], from: '2026-08' });
        expect(less).toMatchObject({ notRequired: 3, submitted: [] });
      } finally {
        await f.t.admin.db.insert(schema.rolePermissions).values(gone);
      }
      // Проба ничего не записала.
      expect(await service(owner, cp)).toMatchObject({ version, status: 'active' });
      expect(await fees(cp)).toEqual(before);

      const done = await saved(
        await call(owner, `/${cp}/pause`, { from: '2026-08', reason: 'Простой', version }),
      );
      expect(done.service).toMatchObject({
        status: 'paused',
        periods: [{ from: '2026-01', to: '2026-07' }],
      });
      expect(done.effect.notRequired).toBe(will!.notRequired);
      expect(await socOf(cp)).toEqual([
        '2026-07 todo',
        '2026-08 submitted',
        '2026-09 not_required',
        '2026-10 not_required',
        '2026-11 not_required',
      ]);
      const after = await fees(cp);
      expect(after.advance).toBe(will!.fee!.advanceAfter);
      expect(after.advance).toBe(200_000);
      const history = await f.t.admin.db
        .select({ reason: schema.auditLog.reason })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.entityId, cp));
      expect(history.map((h) => h.reason)).toContain('Простой');

      // «Возобновить» с сентября: отчёт сентября возвращается, хотя мог быть просрочен; октябрь и ноябрь — тоже.
      const early = await call(owner, `/${cp}/resume`, {
        from: '2026-08',
        reason: 'Ошибка',
        version: done.service.version,
      });
      expect([early.status, (await failure(early)).code]).toEqual([
        400,
        'service_resume_before_pause',
      ]);
      const back = await saved(
        await call(owner, `/${cp}/resume`, {
          from: '2026-09',
          reason: 'Работал',
          version: done.service.version,
        }),
      );
      expect(back.service.periods).toEqual([
        { from: '2026-01', to: '2026-07' },
        { from: '2026-09', to: null },
      ]);
      expect((await socOf(cp)).slice(2)).toEqual(['2026-09 todo', '2026-10 todo', '2026-11 todo']);
    });

    it('пауза с месяца прежнего периода: прежний перерыв и нынешний период убираются вместе', async () => {
      const cp = await paidContractor();
      const { version } = await service(owner, cp);
      const first = await saved(
        await call(owner, `/${cp}/pause`, {
          from: '2026-06',
          resume: '2026-09',
          reason: 'Простой',
          version,
        }),
      );
      const [will] = await impact(owner, { kind: 'pause', ids: [cp], from: '2026-04' });
      expect(will!.refusal).toBeNull();
      const done = await saved(
        await call(owner, `/${cp}/pause`, {
          from: '2026-04',
          reason: 'Ушёл раньше',
          version: first.service.version,
        }),
      );
      expect(done.service).toMatchObject({
        status: 'paused',
        periods: [{ from: '2026-01', to: '2026-03' }],
      });
      expect((await fees(cp)).advance).toBe(600_000);
    });

    it('право «Менять журнал тарифов» и причина обязательны и прямым запросом', async () => {
      const cp = await contractor(employee('chief-a'));
      const { version } = await service(owner, cp);
      const noReason = await call(owner, `/${cp}/pause`, { from: '2026-09', version });
      const noReasonError = await failure(noReason);
      expect([noReason.status, noReasonError.code]).toEqual([400, 'service_past_reason']);
      expect(screen(noReasonError)).toBe(noReasonError.message);
      const start = await call(owner, `/${cp}/pause`, {
        from: '2025-12',
        reason: 'Раньше начала',
        version,
      });
      expect([start.status, (await failure(start)).code]).toEqual([400, 'service_before_start']);

      const [chiefRole] = await f.t.admin.db
        .select({ roleId: schema.employees.roleId })
        .from(schema.employees)
        .where(eq(schema.employees.id, employee('chief-a')));
      const row = and(
        eq(schema.rolePermissions.roleId, chiefRole!.roleId!),
        eq(schema.rolePermissions.permissionId, 'tariff'),
      );
      const gone = await f.t.admin.db.delete(schema.rolePermissions).where(row).returning();
      expect(gone).toHaveLength(1);
      try {
        for (const [path, body] of [
          [`/${cp}/pause`, { from: '2026-09', reason: 'Простой', version }],
          ['/service-impact', { kind: 'pause', ids: [cp], from: '2026-09' }],
        ] as const) {
          const res = await call(chief, path, body);
          expect([res.status, (await failure(res)).code]).toEqual([403, 'service_past_right']);
        }
        // Идущий месяц — как раньше, без этого права.
        expect(
          (await impact(chief, { kind: 'pause', ids: [cp], from: '2026-10' }))[0]!.refusal,
        ).toBeNull();
      } finally {
        await f.t.admin.db.insert(schema.rolePermissions).values(gone);
      }
      // Архив — своё право; чужой контрагент — «не найден».
      const archive = { kind: 'archive', ids: [cp], end: '2026-09' };
      expect((await call(chief, '/service-impact', archive)).status).toBe(403);
      expect((await call(ownerB, '/service-impact', archive)).status).toBe(404);
      expect((await call('', '/service-impact', archive)).status).toBe(401);
      expect((await service(owner, cp)).version).toBe(version);
    });

    it('(приёмка) «В архив» прошлым месяцем нескольким и возврат: просроченные отчёты создаются снова', async () => {
      const [one, two] = [await contractor(), await contractor()];
      const late = await contractor(employee('acc-a'), { startDate: '2026-10-01' });
      const ids = [one, two];
      const will = await impact(owner, { kind: 'archive', ids: [...ids, late], end: '2026-08' });
      expect(will.find((x) => x.id === late)!.refusal).toBe('service_before_start');
      for (const id of ids)
        expect(will.find((x) => x.id === id)).toMatchObject({ refusal: null, notRequired: 3 });
      const future = await call(owner, '/archive', { ids, end: '2026-11' });
      expect([future.status, (await failure(future)).code]).toEqual([
        400,
        'service_month_in_future',
      ]);
      // Кому-то месяц не подходит — не меняется никто.
      const all = await call(owner, '/archive', {
        ids: [...ids, late],
        end: '2026-08',
        reason: 'Ушли',
      });
      expect([all.status, (await failure(all)).code]).toEqual([400, 'service_before_start']);
      expect((await service(owner, one)).status).toBe('active');

      const done = await call(owner, '/archive', { ids, end: '2026-08', reason: 'Ушли' });
      expect(done.status, await done.clone().text()).toBe(200);
      expect(ArchiveContractorsResult.parse(await done.json())).toMatchObject({
        archived: 2,
        notRequired: 6,
      });
      expect(await service(owner, one)).toMatchObject({
        status: 'archived',
        periods: [{ from: '2026-01', to: '2026-08' }],
      });
      expect(await socOf(one)).toEqual([
        '2026-07 todo',
        '2026-08 todo',
        '2026-09 not_required',
        '2026-10 not_required',
        '2026-11 not_required',
      ]);

      // Сентябрьского отчёта нет вовсе: возврат с сентября создаёт его.
      await f.t.admin.db
        .delete(schema.reports)
        .where(
          and(eq(schema.reports.contractorId, one), eq(schema.reports.periodStart, '2026-09-01')),
        );
      const served = await call(owner, `/${one}/unarchive`, {
        from: '2026-08',
        reason: 'Вернулся',
      });
      expect([served.status, (await failure(served)).code]).toEqual([400, 'service_still_served']);
      const [back] = await impact(owner, { kind: 'unarchive', ids: [one], from: '2026-09' });
      expect(back).toMatchObject({ notRequired: 0, restored: 3, overdue: 0 });
      const res = await call(owner, `/${one}/unarchive`, { from: '2026-09', reason: 'Вернулся' });
      expect(res.status, await res.clone().text()).toBe(200);
      const card = ContractorUnarchived.parse(await res.json());
      expect(card.service.periods).toEqual([{ from: '2026-01', to: null }]);
      expect(card.effect).toMatchObject({ restored: 2, created: 1 });
      expect(await socOf(one)).toEqual([
        '2026-07 todo',
        '2026-08 todo',
        '2026-09 todo',
        '2026-10 todo',
        '2026-11 todo',
      ]);
    });
  });
});
