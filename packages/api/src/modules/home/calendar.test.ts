import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  CalendarData,
  HomeWaiting,
  ListValues,
  ReportList,
  Task,
  TaskList,
} from '@buhuchet/shared';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

/*
 * Календарь событий и «Ждут моих действий» (доработки 29.11.2026, план переноса 29.11, этап 3,
 * П12–П13): права и область «Свои», выключенные функции, чужая организация, неверный период, прогноз
 * без уже созданных отчётов, порядок «Ждут моих действий»; этап 4 (П16–П17) — таблица среза «Отчетов для
 * сдачи» и «Задач»: строки тех же событий, что в клетках, по периоду и «Фильтрам» календаря.
 */

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
type Report = typeof schema.reports.$inferInsert;

const som = (n: number) => n * 100;
/** С понедельника 19.10 по воскресенье 29.11 — 42 дня, как сетка месяца. */
const RANGE = 'from=2026-10-19&to=2026-11-29';
/** С 12.10 по 22.11 — 42 дня, сегодня (18.10) внутри: срез показывает и просроченное до начала. */
const TODAY_RANGE = 'from=2026-10-12&to=2026-11-22';
const WEEKLY = { every: 1, unit: 'week', weekDays: [0, 2], end: { kind: 'never' } } as const;

// Сегодня в тестах — 18.10.2026 (воскресенье, `createTestDeps`).
describe.skipIf(!databaseAvailable())('Календарь событий и «Ждут моих действий» (этап 3)', () => {
  let f: Fixture;
  const cookies: Record<string, string> = {};
  type Key =
    | 'ovr'
    | 'fix'
    | 'wait'
    | 'far'
    | 'other'
    | 'task'
    | 'chiefTask'
    | 'confirmTask'
    | 'reworkTask'
    | 'series'
    | 'stopped';
  const ids = {} as Record<Key, string>;
  let cpA = '';
  let cpChief = '';
  let cpOne = '';
  let cpB = '';

  const employee = (login: string) => f.people[login]!.employeeId;
  const user = (login: string) => f.people[login]!.userId;
  const call = (login: string | null, method: 'GET' | 'POST', path: string, body?: unknown) =>
    apiRequest(f.app, method, path, login ? cookies[login] : undefined, body);
  const expectStatus = async (res: Response, status: number) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return res;
  };
  const failure = async (res: Response) => ApiError.parse(await res.json()).error;
  const calendar = async (login: string, query = `place=home&${RANGE}`) =>
    CalendarData.parse(
      await (await expectStatus(await call(login, 'GET', `/api/calendar?${query}`), 200)).json(),
    );
  const waiting = async (login: string) =>
    HomeWaiting.parse(
      await (await expectStatus(await call(login, 'GET', '/api/home/waiting'), 200)).json(),
    ).items;
  const ids_ = async (login: string, path: string) => {
    const res = await expectStatus(await call(login, 'GET', path), 200);
    const body = (await res.json()) as unknown;
    const items = path.startsWith('/api/reports')
      ? ReportList.parse(body).items
      : TaskList.parse(body).items;
    return items.map((r) => r.id).sort();
  };
  const repSlice = (login: string, q: string) =>
    ids_(login, `/api/reports?size=all&tab=calendar&${q}`);
  const taskSlice = (login: string, q: string) => ids_(login, `/api/tasks?size=all&tab=cal&${q}`);
  const settings = (orgId: string, features: Record<string, boolean>, reportConfirm = true) =>
    f.t.admin.db
      .update(schema.orgSettings)
      .set({ features, reportConfirm })
      .where(eq(schema.orgSettings.orgId, orgId));
  const ON = { taxpay: true, tasks: true, calendar: true };

  async function contractor(
    orgId: string,
    name: string,
    inn: string,
    patch: Partial<typeof schema.contractors.$inferInsert> = {},
  ) {
    const [row] = await f.t.admin.db
      .insert(schema.contractors)
      .values({
        orgId,
        name,
        inn,
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-07-01',
        ...patch,
      })
      .returning({ id: schema.contractors.id });
    return row!.id;
  }

  async function report(key: Key, values: Omit<Report, 'orgId'>, orgId = f.a.orgId) {
    const [row] = await f.t.admin.db
      .insert(schema.reports)
      .values({ orgId, ...values })
      .returning({ id: schema.reports.id });
    ids[key] = row!.id;
  }

  async function task(login: string, patch: Record<string, unknown>) {
    const res = await expectStatus(
      await call(login, 'POST', '/api/tasks', {
        title: 'Выписка банка',
        description: '',
        categoryCode: 'КАТ-001',
        contractorId: null,
        executorEmployeeId: employee('acc-a'),
        term: 'day',
        dueDate: '2026-10-20',
        needFile: false,
        confirm: false,
        repeat: null,
        ...patch,
      }),
      201,
    );
    return Task.parse(await res.json());
  }

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    await settings(f.a.orgId, ON);
    await settings(f.b.orgId, ON);
    for (const login of ['owner-a', 'chief-a', 'acc-a', 'senior-a', 'owner-b']) {
      cookies[login] = await signIn(f.app, login, TEST_PASSWORD);
    }
    for (const login of ['owner-a', 'owner-b']) {
      await expectStatus(
        await call(login, 'POST', '/api/org-report-types/connect', {
          connect: ['nds', 't1m'],
          disconnect: [],
        }),
        200,
      );
    }
    cpA = await contractor(f.a.orgId, 'ОсОО «Ала-Тоо Трейд»', '03744097401851', {
      responsibleEmployeeId: employee('acc-a'),
    });
    cpChief = await contractor(f.a.orgId, 'ИП Садыков', '20101199000123', {
      responsibleEmployeeId: employee('chief-a'),
    });
    cpOne = await contractor(f.a.orgId, 'ИП Разовый', '21503198700023', {
      kind: 'oneoff',
      responsibleEmployeeId: employee('acc-a'),
    });
    cpB = await contractor(f.b.orgId, 'ОсОО «Чужая»', '03744097409999');
    await f.t.admin.db.insert(schema.assignments).values([
      { orgId: f.a.orgId, contractorId: cpA, reportTypeCode: 't1m', fromMonth: '2026-07-01' },
      { orgId: f.a.orgId, contractorId: cpChief, reportTypeCode: 'nds', fromMonth: '2026-07-01' },
      { orgId: f.a.orgId, contractorId: cpOne, reportTypeCode: 'nds', fromMonth: '2026-07-01' },
      { orgId: f.b.orgId, contractorId: cpB, reportTypeCode: 'nds', fromMonth: '2026-07-01' },
    ]);

    const mine = { contractorId: cpA, responsibleEmployeeId: employee('acc-a') };
    // 1-Т за сентябрь: срок 15.10 прошёл — просрочен.
    await report('ovr', {
      ...mine,
      reportTypeCode: 't1m',
      period: 'M',
      periodStart: '2026-09-01',
      act: 'sub',
      dueBase: '2026-10-15',
      dueDate: '2026-10-15',
    });
    // 1-Т за октябрь: вернули на исправление.
    await report('fix', {
      ...mine,
      reportTypeCode: 't1m',
      period: 'M',
      periodStart: '2026-10-01',
      act: 'sub',
      dueBase: '2026-11-16',
      dueDate: '2026-11-16',
      status: 'needs_fix',
    });
    const chief = { contractorId: cpChief, responsibleEmployeeId: employee('chief-a') };
    // НДС за сентябрь главного бухгалтера: сдан бухгалтером, ждёт подтверждения; оплатить 3 000.
    await report('wait', {
      ...chief,
      reportTypeCode: 'nds',
      period: 'M',
      periodStart: '2026-09-01',
      act: 'both',
      dueBase: '2026-10-20',
      dueDate: '2026-10-20',
      payDue: '2026-10-20',
      amount: som(3_000),
      status: 'submitted',
      submittedOn: '2026-10-16',
      submittedAt: new Date('2026-10-16T05:00:00Z'),
      submittedBy: user('acc-a'),
    });
    // НДС за ноябрь: срок 21.12 — за периодом, не просрочен.
    await report('far', {
      ...chief,
      reportTypeCode: 'nds',
      period: 'M',
      periodStart: '2026-11-01',
      act: 'both',
      dueBase: '2026-12-21',
      dueDate: '2026-12-21',
      payDue: '2026-12-21',
      amount: som(1_000),
    });
    // Чужая организация: НДС за сентябрь со сроком в периоде.
    await report(
      'other',
      {
        contractorId: cpB,
        reportTypeCode: 'nds',
        period: 'M',
        periodStart: '2026-09-01',
        act: 'both',
        dueBase: '2026-10-20',
        dueDate: '2026-10-20',
        payDue: '2026-10-20',
        amount: som(7_000),
      },
      f.b.orgId,
    );

    // Задачи: бухгалтеру от владельца; с подтверждением — выполнена и ждёт; вторая — на доработке.
    ids.task = (await task('owner-a', {})).id;
    ids.chiefTask = (
      await task('owner-a', { executorEmployeeId: employee('chief-a'), title: 'Сверка' })
    ).id;
    for (const key of ['confirmTask', 'reworkTask'] as const) {
      ids[key] = (await task('owner-a', { confirm: true, title: key })).id;
      await expectStatus(await call('acc-a', 'POST', `/api/tasks/${ids[key]}/start`), 200);
      await expectStatus(
        await call('acc-a', 'POST', `/api/tasks/${ids[key]}/done`, { fileId: null }),
        200,
      );
    }
    await expectStatus(
      await call('owner-a', 'POST', `/api/tasks/${ids.reworkTask}/rework`, {
        reason: 'Нет выписки за сентябрь',
      }),
      200,
    );
    // Повторы: действующий бухгалтеру и остановленный владельцем.
    ids.series = (
      await task('owner-a', { title: 'Еженедельный отчёт', repeat: WEEKLY })
    ).series!.id;
    ids.stopped = (await task('owner-a', { title: 'Остановленный', repeat: WEEKLY })).series!.id;
    const [s] = await f.t.admin.db
      .select({ version: schema.taskSeries.version })
      .from(schema.taskSeries)
      .where(eq(schema.taskSeries.id, ids.stopped));
    await expectStatus(
      await call('owner-a', 'POST', `/api/task-series/${ids.stopped}/stop`, {
        version: s!.version,
      }),
      200,
    );
  }, 120_000);

  afterAll(async () => {
    await f?.t.drop();
  });

  it('без входа — 401; неверный период — 400 calendar_range', async () => {
    expect((await call(null, 'GET', `/api/calendar?${RANGE}`)).status).toBe(401);
    expect((await call(null, 'GET', '/api/home/waiting')).status).toBe(401);
    for (const q of [
      'from=2026-10-20&to=2026-10-19',
      'from=2026-10-01&to=2026-11-12',
      'from=2026-10-01',
      'from=2026-13-01&to=2026-13-02',
      `place=nope&${RANGE}`,
    ]) {
      const res = await call('owner-a', 'GET', `/api/calendar?${q}`);
      expect(res.status, q).toBe(400);
    }
    // 42 дня — ещё можно.
    expect((await calendar('owner-a', 'from=2026-10-01&to=2026-11-11&place=home')).from).toBe(
      '2026-10-01',
    );
  });

  it('владелец видит отчёты, оплаты и задачи организации; чужая организация не видна', async () => {
    const data = await calendar('owner-a');
    expect(data).toMatchObject({
      place: 'home',
      today: '2026-10-18',
      taxpay: true,
      tasksOn: true,
      seeOthers: true,
      seeReportsAll: true,
      seeTasksAll: true,
      taskCreate: true,
    });
    const reports = new Map(data.reports.map((r) => [r.id, r]));
    // В периоде — по сроку сдачи или оплаты, и просроченное; за периодом — нет; чужого — нет.
    expect([...reports.keys()].sort()).toEqual([ids.ovr, ids.fix, ids.wait].sort());
    expect(reports.get(ids.ovr)).toMatchObject({
      overdue: true,
      stat: 'todo',
      typeCode: 't1m',
      contractorName: 'ОсОО «Ала-Тоо Трейд»',
      responsibleId: employee('acc-a'),
      responsibleName: 'acc-a',
    });
    expect(reports.get(ids.ovr)!.periodLabel).toMatch(/2026/);
    // «Сдан» до подтверждения — «Ждёт подтверждения» «Статистики».
    expect(reports.get(ids.wait)).toMatchObject({
      stat: 'waiting',
      amount: som(3_000),
      paid: 0,
      payDue: '2026-10-20',
    });
    expect(data.reports.some((r) => r.contractorId === cpB)).toBe(false);
    expect(data.forecast.some((x) => x.contractorId === cpB)).toBe(false);
    expect(data.options.contractors.map((c) => c.id)).not.toContain(cpB);
    // Задачи — все организации владельца, повторы — действующие.
    expect(data.tasks.map((t) => t.id)).toEqual(
      expect.arrayContaining([ids.task, ids.chiefTask, ids.confirmTask, ids.reworkTask]),
    );
    expect(data.series.map((s) => s.id)).toEqual([ids.series]);
    expect(data.series[0]).toMatchObject({ state: 'active', rule: WEEKLY, made: 1 });
    expect(data.tasks.find((t) => t.title === 'Еженедельный отчёт')?.series).toBe(true);
    expect(data.tasks.find((t) => t.id === ids.task)?.series).toBe(false);
    expect(data.options.reportTypes.map((t) => t.id).sort()).toEqual(['nds', 't1m']);
    expect(data.options.employees.map((e) => e.name)).toEqual(
      expect.arrayContaining(['chief-a', 'acc-a']),
    );

    // Другая организация видит только своё.
    const b = await calendar('owner-b');
    expect(b.reports.map((r) => r.id)).toEqual([ids.other]);
    expect(b.tasks).toEqual([]);
    expect(b.series).toEqual([]);
    expect(b.options.contractors.map((c) => c.id)).toEqual([cpB]);
  });

  it('прогноз ≈: по назначениям, без созданных отчётов, без разовых контрагентов', async () => {
    const data = await calendar('owner-a');
    const keys = data.forecast.map((x) => `${x.contractorId}|${x.typeCode}|${x.periodStart}`);
    expect(new Set(keys).size).toBe(keys.length);
    // Отчёты за сентябрь и октябрь уже созданы — их в прогнозе нет.
    expect(keys).not.toContain(`${cpA}|t1m|2026-09-01`);
    expect(keys).not.toContain(`${cpA}|t1m|2026-10-01`);
    expect(keys).not.toContain(`${cpChief}|nds|2026-09-01`);
    expect(data.forecast.some((x) => x.contractorId === cpOne)).toBe(false);
    for (const x of data.forecast) {
      expect(x.due >= '2026-10-19' && x.due <= '2026-11-29', JSON.stringify(x)).toBe(true);
    }
    // НДС за октябрь (срок 25.11) у главного бухгалтера ещё не создан — он в прогнозе.
    expect(data.forecast.find((x) => x.contractorId === cpChief)).toMatchObject({
      typeCode: 'nds',
      periodStart: '2026-10-01',
      responsibleId: employee('chief-a'),
      responsibleName: 'chief-a',
    });
  });

  it('область «Свои»: бухгалтер видит свои отчёты, прогноз, задачи и повторы', async () => {
    const data = await calendar('acc-a');
    expect(data.seeReportsAll).toBe(false);
    expect(data.seeTasksAll).toBe(false);
    expect(data.seeOthers).toBe(false);
    expect(data.reports.map((r) => r.id).sort()).toEqual([ids.ovr, ids.fix].sort());
    expect(data.forecast.some((x) => x.contractorId === cpChief)).toBe(false);
    expect(data.tasks.map((t) => t.id)).not.toContain(ids.chiefTask);
    expect(data.tasks.map((t) => t.id)).toContain(ids.task);
    // Повтор, где бухгалтер — исполнитель, виден.
    expect(data.series.map((s) => s.id)).toEqual([ids.series]);
    expect(data.options.contractors.map((c) => c.id)).not.toContain(cpChief);
    // Кто не видит чужого, в «Фильтрах» получает только себя.
    expect(data.options.employees.map((e) => e.id)).toEqual([employee('acc-a')]);
  });

  it('«Отчеты для сдачи» и «Задачи»: своё место, права и выключенные функции', async () => {
    const rep = await calendar('owner-a', `place=rep&${RANGE}`);
    expect(rep.tasks).toEqual([]);
    expect(rep.series).toEqual([]);
    expect(rep.reports.length).toBe(3);
    const tasks = await calendar('owner-a', `place=task&${RANGE}`);
    expect(tasks.reports).toEqual([]);
    expect(tasks.forecast).toEqual([]);
    expect(tasks.tasks.length).toBeGreaterThan(0);

    // «Старший» без «Просматривать отчёты»: в «Отчетах» — 403, на «Главной» — без отчётов.
    let res = await call('senior-a', 'GET', `/api/calendar?place=rep&${RANGE}`);
    expect(res.status).toBe(403);
    expect((await failure(res)).code).toBe('forbidden');
    const senior = await calendar('senior-a');
    expect(senior.reports).toEqual([]);
    expect(senior.forecast).toEqual([]);
    expect(senior.seeReportsAll).toBe(false);
    // Контрагенты «Фильтров» без отчётов — только те, что он видит в «Контрагентах» (или никаких).
    const cps = await call('senior-a', 'GET', '/api/contractors?size=all');
    expect([200, 403]).toContain(cps.status);
    const seen =
      cps.status === 200
        ? ((await cps.json()) as { items: { id: string }[] }).items.map((x) => x.id).sort()
        : [];
    expect(senior.options.contractors.map((c) => c.id).sort()).toEqual(seen);

    // Выключены «Календарь отчётов» и «Задачи»: 403 в своих местах, на «Главной» — без задач.
    await settings(f.a.orgId, { taxpay: false, tasks: false, calendar: false });
    try {
      res = await call('owner-a', 'GET', `/api/calendar?place=rep&${RANGE}`);
      expect(res.status).toBe(403);
      expect((await failure(res)).code).toBe('calendar_off');
      res = await call('owner-a', 'GET', `/api/calendar?place=task&${RANGE}`);
      expect(res.status).toBe(403);
      expect((await failure(res)).code).toBe('tasks_off');
      const home = await calendar('owner-a');
      expect(home).toMatchObject({ taxpay: false, tasksOn: false, taskCreate: false });
      expect(home.tasks).toEqual([]);
      expect(home.series).toEqual([]);
      expect(home.reports.length).toBe(3);
      expect(
        (await waiting('acc-a')).every(
          (x) => x.kind === 'report_fix' || x.kind === 'report_confirm',
        ),
      ).toBe(true);
    } finally {
      await settings(f.a.orgId, ON);
    }
  });

  it('отчёт к уплате без срока оплаты — не просрочен по оплате, календарь отвечает', async () => {
    const [row] = await f.t.admin.db
      .insert(schema.reports)
      .values({
        orgId: f.a.orgId,
        contractorId: cpChief,
        responsibleEmployeeId: employee('chief-a'),
        reportTypeCode: 'nds',
        period: 'M',
        periodStart: '2026-10-01',
        act: 'both',
        dueBase: '2026-11-20',
        dueDate: '2026-11-20',
        payDue: null,
        amount: som(500),
      })
      .returning({ id: schema.reports.id });
    // И без суммы: срок оплаты прошёл, а сколько платить — не указано.
    const [noSum] = await f.t.admin.db
      .insert(schema.reports)
      .values({
        orgId: f.a.orgId,
        contractorId: cpChief,
        responsibleEmployeeId: employee('chief-a'),
        reportTypeCode: 'nds',
        period: 'M',
        periodStart: '2026-08-01',
        act: 'both',
        dueBase: '2026-10-14',
        dueDate: '2026-10-14',
        payDue: '2026-10-14',
        amount: null,
      })
      .returning({ id: schema.reports.id });
    const both = [row!.id, noSum!.id];
    try {
      for (const place of ['home', 'rep']) {
        const data = await calendar('owner-a', `place=${place}&${TODAY_RANGE}`);
        for (const id of both) {
          expect(data.reports.find((r) => r.id === id)).toMatchObject({ payOverdue: false });
        }
      }
      // Общие списки отчётов разбираются той же схемой ответа (`ReportList.parse` в `ids_`).
      for (const q of ['tab=all', 'tab=overdue', `tab=calendar&${TODAY_RANGE}`]) {
        expect(await ids_('owner-a', `/api/reports?size=all&${q}`), q).toEqual(expect.any(Array));
      }
    } finally {
      for (const id of both)
        await f.t.admin.db.delete(schema.reports).where(eq(schema.reports.id, id));
    }
  });

  it('таблица среза «Отчетов для сдачи»: события периода по «Фильтрам» календаря', async () => {
    const sorted = (...keys: Key[]) => keys.map((k) => ids[k]).sort();
    // Сегодня в периоде: срок в периоде и просроченное до начала; за периодом и чужого — нет.
    expect(await repSlice('owner-a', TODAY_RANGE)).toEqual(sorted('ovr', 'fix', 'wait'));
    // Сегодня вне периода: просроченное до начала — у среза с сегодня, здесь его нет.
    expect(await repSlice('owner-a', RANGE)).toEqual(sorted('fix', 'wait'));
    // «Фильтры»: только просроченные, контрагент, вид отчёта, виды событий, «Мои».
    expect(await repSlice('owner-a', `${TODAY_RANGE}&cover=1`)).toEqual(sorted('ovr'));
    expect(await repSlice('owner-a', `${TODAY_RANGE}&ccp=${cpChief}`)).toEqual(sorted('wait'));
    expect(await repSlice('owner-a', `${TODAY_RANGE}&crt=t1m`)).toEqual(sorted('ovr', 'fix'));
    expect(await repSlice('owner-a', `${TODAY_RANGE}&ck=pay`)).toEqual(sorted('wait'));
    expect(await repSlice('owner-a', `${TODAY_RANGE}&ck=task`)).toEqual([]);
    expect(await repSlice('owner-a', `${TODAY_RANGE}&cwho=mine`)).toEqual([]);
    expect(await repSlice('owner-a', `${TODAY_RANGE}&cemp=${employee('chief-a')}`)).toEqual(
      sorted('wait'),
    );
    // Прежний `day` — по-прежнему день календаря.
    expect(await repSlice('owner-a', 'day=2026-11-16')).toEqual(sorted('fix'));
    // Область «Свои» и чужая организация.
    expect(await repSlice('acc-a', TODAY_RANGE)).toEqual(sorted('ovr', 'fix'));
    expect(await repSlice('owner-b', TODAY_RANGE)).toEqual(sorted('other'));
    // «Фильтры» только сужают: чужой сотрудник или контрагент вне области «Свои», контрагент и
    // сотрудник другой организации — пусто.
    expect(await repSlice('acc-a', `${TODAY_RANGE}&cemp=${employee('chief-a')}`)).toEqual([]);
    expect(await repSlice('acc-a', `${TODAY_RANGE}&ccp=${cpChief}`)).toEqual([]);
    expect(await repSlice('owner-b', `${TODAY_RANGE}&ccp=${cpA}`)).toEqual([]);
    expect(await repSlice('owner-b', `${TODAY_RANGE}&cemp=${employee('acc-a')}`)).toEqual([]);
    // Значения фильтра и Excel — с теми же условиями.
    const values = async (login: string) => {
      const res = await call(
        login,
        'GET',
        `/api/reports/values?col=cp&tab=calendar&${TODAY_RANGE}`,
      );
      return ListValues.parse(await (await expectStatus(res, 200)).json()).items.map(
        (v) => v.label,
      );
    };
    expect(await values('owner-a')).toEqual(
      expect.arrayContaining(['ОсОО «Ала-Тоо Трейд»', 'ИП Садыков']),
    );
    expect(await values('acc-a')).toEqual(['ОсОО «Ала-Тоо Трейд»']);
    const xlsx = await call(
      'owner-a',
      'GET',
      `/api/reports/export?tab=calendar&${TODAY_RANGE}&cols=cp`,
    );
    expect(xlsx.status, await xlsx.clone().text()).toBe(200);
    expect(xlsx.headers.get('content-type')).toContain('spreadsheetml');
    expect(
      (
        await call(
          'owner-a',
          'GET',
          `/api/reports/export?tab=calendar&from=2026-10-01&to=2026-11-12&cols=cp`,
        )
      ).status,
    ).toBe(400);
    // Прежний `day` вместе с периодом — 400.
    expect(
      (await call('owner-a', 'GET', `/api/reports?tab=calendar&day=2026-11-16&${TODAY_RANGE}`))
        .status,
    ).toBe(400);
    // Без периода, длиннее 6 недель, без права — отказ.
    for (const q of ['', 'from=2026-10-01&to=2026-11-12', 'from=2026-10-20&to=2026-10-19']) {
      const res = await call('owner-a', 'GET', `/api/reports?tab=calendar&${q}`);
      expect(res.status, q).toBe(400);
    }
    const long = await call(
      'owner-a',
      'GET',
      '/api/reports?tab=calendar&from=2026-10-01&to=2026-11-12',
    );
    expect((await failure(long)).code).toBe('calendar_range');
    expect((await call('senior-a', 'GET', `/api/reports?tab=calendar&${TODAY_RANGE}`)).status).toBe(
      403,
    );
    expect((await call(null, 'GET', `/api/reports?tab=calendar&${TODAY_RANGE}`)).status).toBe(401);
  });

  it('таблица среза «Задач»: те же задачи, что в клетках, по «Фильтрам» календаря', async () => {
    const cal = await calendar('owner-a', `place=task&${TODAY_RANGE}`);
    const all = cal.tasks.map((t) => t.id).sort();
    expect(all).toEqual(
      expect.arrayContaining([ids.task, ids.chiefTask, ids.confirmTask, ids.reworkTask]),
    );
    expect(await taskSlice('owner-a', TODAY_RANGE)).toEqual(all);
    expect(await taskSlice('owner-a', `${TODAY_RANGE}&ck=task,tdone`)).toEqual(all);
    // Выполненных нет; «Поставленные мной», «Мои», исполнитель, «Общие задачи», контрагент, категория.
    expect(await taskSlice('owner-a', `${TODAY_RANGE}&ck=tdone`)).toEqual([]);
    expect(await taskSlice('owner-a', `${TODAY_RANGE}&cwho=byme`)).toEqual(all);
    expect(await taskSlice('owner-a', `${TODAY_RANGE}&cwho=mine`)).toEqual([]);
    expect(await taskSlice('owner-a', `${TODAY_RANGE}&cemp=${employee('chief-a')}`)).toEqual([
      ids.chiefTask,
    ]);
    expect(await taskSlice('owner-a', `${TODAY_RANGE}&ccp=gen`)).toEqual(all);
    expect(await taskSlice('owner-a', `${TODAY_RANGE}&ccp=${cpA}`)).toEqual([]);
    expect(await taskSlice('owner-a', `${TODAY_RANGE}&ccat=КАТ-001`)).toEqual(all);
    // Просроченных пока нет: сроки задач — с 20.10, сегодня 18.10.
    expect(await taskSlice('owner-a', `${TODAY_RANGE}&cover=1`)).toEqual([]);
    // Бухгалтер видит свои задачи, как в клетках; чужая организация — пусто.
    const acc = await calendar('acc-a', `place=task&${TODAY_RANGE}`);
    const mine = await taskSlice('acc-a', TODAY_RANGE);
    expect(mine).toEqual(acc.tasks.map((t) => t.id).sort());
    expect(mine).not.toContain(ids.chiefTask);
    expect(await taskSlice('acc-a', `${TODAY_RANGE}&cwho=byme`)).toEqual([]);
    expect(await taskSlice('owner-b', TODAY_RANGE)).toEqual([]);
    // «Фильтры» только сужают: чужой исполнитель у бухгалтера, сотрудник и контрагент другой
    // организации — пусто.
    expect(await taskSlice('acc-a', `${TODAY_RANGE}&cemp=${employee('chief-a')}`)).toEqual([]);
    expect(await taskSlice('owner-b', `${TODAY_RANGE}&cemp=${employee('acc-a')}`)).toEqual([]);
    expect(await taskSlice('owner-b', `${TODAY_RANGE}&ccp=${cpA}`)).toEqual([]);
    const execs = async (login: string) => {
      const res = await call(login, 'GET', `/api/tasks/values?col=exec&tab=cal&${TODAY_RANGE}`);
      return ListValues.parse(await (await expectStatus(res, 200)).json()).items.map(
        (v) => v.value,
      );
    };
    expect(await execs('owner-a')).toEqual(
      expect.arrayContaining([employee('acc-a'), employee('chief-a')]),
    );
    expect(await execs('acc-a')).not.toContain(employee('chief-a'));
    const xlsx = await call(
      'owner-a',
      'GET',
      `/api/tasks/export?tab=cal&${TODAY_RANGE}&cols=title`,
    );
    expect(xlsx.status, await xlsx.clone().text()).toBe(200);
    // Без периода, перепутанный период, неверные «Фильтры» и длиннее 6 недель — 400; задачи выключены — 403.
    expect((await call('owner-a', 'GET', '/api/tasks?tab=cal')).status).toBe(400);
    for (const q of [
      'from=2026-10-20&to=2026-10-19',
      `${TODAY_RANGE}&cemp=nope`,
      `${TODAY_RANGE}&ccp=nope`,
      `${TODAY_RANGE}&cwho=all-of-them`,
    ]) {
      expect((await call('owner-a', 'GET', `/api/tasks?tab=cal&${q}`)).status, q).toBe(400);
    }
    const long = await call('owner-a', 'GET', '/api/tasks?tab=cal&from=2026-10-01&to=2026-11-12');
    expect([long.status, (await failure(long)).code]).toEqual([400, 'calendar_range']);
    await settings(f.a.orgId, { ...ON, tasks: false });
    try {
      const off = await call('owner-a', 'GET', `/api/tasks?tab=cal&${TODAY_RANGE}`);
      expect([off.status, (await failure(off)).code]).toEqual([403, 'tasks_off']);
    } finally {
      await settings(f.a.orgId, ON);
    }
  });

  it('«Ждут моих действий»: виды, порядок и чужое', async () => {
    // Бухгалтер: отчёт на исправление, задача на доработке, остановленный повтор его задачи.
    const acc = await waiting('acc-a');
    expect(acc.map((x) => [x.kind, x.id])).toEqual([
      ['report_fix', ids.fix],
      ['task_rework', ids.reworkTask],
      ['series_stopped', ids.stopped],
    ]);
    expect(acc[0]!.title).toContain('ОсОО «Ала-Тоо Трейд»');
    expect(acc[1]).toMatchObject({ reason: 'Нет выписки за сентябрь', who: 'acc-a' });
    expect(acc[2]).toMatchObject({ title: 'Остановленный', reason: '', contractorName: null });

    // Владелец: задача ждёт подтверждения, его остановленный повтор, сдача на подтверждение.
    const owner = await waiting('owner-a');
    expect(owner.map((x) => [x.kind, x.id])).toEqual([
      ['task_confirm', ids.confirmTask],
      ['series_stopped', ids.stopped],
      ['report_confirm', ids.wait],
    ]);
    expect(owner[0]).toMatchObject({ who: 'acc-a' });

    // Главный бухгалтер («Подтверждать выполнение задач») подтверждает и задачу, и сдачу чужого отчёта.
    expect((await waiting('chief-a')).map((x) => [x.kind, x.id])).toEqual([
      ['task_confirm', ids.confirmTask],
      ['report_confirm', ids.wait],
    ]);

    // Подтверждение сдачи выключено — сдач на подтверждение нет.
    await settings(f.a.orgId, ON, false);
    try {
      expect((await waiting('chief-a')).map((x) => x.kind)).toEqual(['task_confirm']);
    } finally {
      await settings(f.a.orgId, ON);
    }

    // Чужая организация: пусто.
    expect(await waiting('owner-b')).toEqual([]);
  });
  it('таблица среза: сданные, «Не требуется», приостановленный, задачи «На месяц», выполненные и просроченные', async () => {
    const sorted = (...keys: Key[]) => keys.map((k) => ids[k]).sort();
    const insert = async (values: Omit<Report, 'orgId'>) => {
      const [row] = await f.t.admin.db
        .insert(schema.reports)
        .values({ orgId: f.a.orgId, ...values })
        .returning({ id: schema.reports.id });
      return row!.id;
    };
    const mine = { contractorId: cpA, responsibleEmployeeId: employee('acc-a') };
    // Сдан 14.10, срок 15.10 — событие «Сдано»; «Не требуется» и отчёт приостановленного — не события.
    const done = await insert({
      ...mine,
      reportTypeCode: 't1m',
      period: 'M',
      periodStart: '2026-08-01',
      act: 'sub',
      dueBase: '2026-10-15',
      dueDate: '2026-10-15',
      status: 'submitted',
      submittedOn: '2026-10-14',
      submittedAt: new Date('2026-10-14T05:00:00Z'),
      submittedBy: user('acc-a'),
    });
    const skipped = await insert({
      ...mine,
      reportTypeCode: 't1m',
      period: 'M',
      periodStart: '2026-07-01',
      act: 'sub',
      dueBase: '2026-10-21',
      dueDate: '2026-10-21',
      status: 'not_required',
    });
    const cpPaused = await contractor(f.a.orgId, 'ИП Приостановленный', '21503198700099', {
      responsibleEmployeeId: employee('acc-a'),
      serviceStatus: 'paused',
    });
    const paused = await insert({
      contractorId: cpPaused,
      responsibleEmployeeId: employee('acc-a'),
      reportTypeCode: 't1m',
      period: 'M',
      periodStart: '2026-09-01',
      act: 'sub',
      dueBase: '2026-10-21',
      dueDate: '2026-10-21',
    });
    // Задачи: «На месяц» (ноябрь), выполненная 25.10 и просроченная до начала периода (05.10).
    const monthTask = (
      await task('owner-a', { title: 'За ноябрь', term: 'month', dueDate: '2026-11-30' })
    ).id;
    const doneTask = (await task('owner-a', { title: 'Выполнена', dueDate: '2026-10-25' })).id;
    await expectStatus(await call('acc-a', 'POST', `/api/tasks/${doneTask}/start`), 200);
    await expectStatus(
      await call('acc-a', 'POST', `/api/tasks/${doneTask}/done`, { fileId: null }),
      200,
    );
    const lateTask = (await task('owner-a', { title: 'Просрочена' })).id;
    await f.t.admin.db
      .update(schema.tasks)
      .set({ dueDate: '2026-10-05' })
      .where(eq(schema.tasks.id, lateTask));
    try {
      // Отчёты: «Сдано» — в срезе и только по виду «Сдано»; «Не требуется» и приостановленный — нет.
      const reps = await repSlice('owner-a', TODAY_RANGE);
      expect(reps).toEqual([...sorted('ovr', 'fix', 'wait'), done].sort());
      expect(reps).not.toContain(skipped);
      expect(reps).not.toContain(paused);
      expect(await repSlice('owner-a', `${TODAY_RANGE}&ck=done`)).toEqual([ids.wait!, done].sort());
      expect(await repSlice('owner-a', `${TODAY_RANGE}&ck=due`)).not.toContain(done);

      // Задачи: те же, что у календаря того же периода, и каждая — по своему правилу.
      const cal = (await calendar('owner-a', `place=task&${TODAY_RANGE}`)).tasks.map((t) => t.id);
      // Выполненные по умолчанию скрыты (вид «Выполнено» в «Фильтрах» выключен), с ним — все.
      const all = await taskSlice('owner-a', `${TODAY_RANGE}&ck=task,tdone`);
      expect(all).toEqual([...cal].sort());
      expect(all).toEqual(expect.arrayContaining([monthTask, doneTask, lateTask]));
      expect(await taskSlice('owner-a', TODAY_RANGE)).not.toContain(doneTask);
      expect(await taskSlice('owner-a', `${TODAY_RANGE}&ck=tdone`)).toEqual([doneTask]);
      expect(await taskSlice('owner-a', `${TODAY_RANGE}&cover=1`)).toEqual([lateTask]);
      // Сегодня вне периода: просроченной до начала нет; «На месяц» — по месяцу, а не по дню срока.
      const later = await taskSlice('owner-a', 'from=2026-11-02&to=2026-11-08');
      expect(later).toContain(monthTask);
      expect(later).not.toContain(lateTask);
      expect(await taskSlice('owner-a', 'from=2026-12-01&to=2026-12-06')).not.toContain(monthTask);
    } finally {
      await f.t.admin.db
        .update(schema.tasks)
        .set({ status: 'cancelled' })
        .where(inArray(schema.tasks.id, [monthTask, doneTask, lateTask]));
      await f.t.admin.db
        .delete(schema.reports)
        .where(inArray(schema.reports.id, [done, skipped, paused]));
    }
  });
});
