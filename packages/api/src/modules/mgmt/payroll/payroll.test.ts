import { payReaders, schema, withOrgContext } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  ListValues,
  PayCreated,
  PayGridPage,
  PayHistoryItems,
  PayHow,
  PayListView,
  PayOptions,
  PayOverview,
  PayPersonReport,
  PayPersonView,
  PaySheetView,
  PaySlips,
  PaySoloView,
  PaySummaryReport,
  PayTaxes,
  PayTimesheetView,
  PayWithholdView,
} from '@buhuchet/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiRequest,
  createStaffFixture,
  signIn,
  TEST_PASSWORD,
  unzipTexts,
} from '../../../testing';
import { internshipEndJob } from './notices';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
const som = (n: number) => n * 100;
const MISSING = '00000000-0000-4000-8000-0000000000ff';
const key = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`;
const SEP = '2026-09';

// ТЗ «Доработки 01.01.2027», П5–П11, К3–К7. Сегодня в тестах — 18.10.2026; сам расчёт проверяют тесты домена и базы.
describe.skipIf(!databaseAvailable())('«Учёт» — зарплата фирмы: методы API', () => {
  let f: Fixture;
  /** Владелец; старший только видит; кадровик без зарплаты; бухгалтер — сам сотрудник; владелец другой фирмы. */
  let owner: string;
  let viewer: string;
  let none: string;
  let own: string;
  let ownerB: string;
  let accId: string;
  let accUserId: string;
  let seniorId: string;
  let workerId: string;

  const call = (method: 'GET' | 'POST' | 'PUT', path: string, cookie?: string, body?: unknown) =>
    apiRequest(f.app, method, `/api/mgmt/pay${path}`, cookie as string, body);
  const ok = async <T>(res: Response, schemaOf: { parse: (x: unknown) => T }, status = 200) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return schemaOf.parse(await res.json());
  };
  const get = async <T>(path: string, schemaOf: { parse: (x: unknown) => T }, cookie = owner) =>
    ok(await call('GET', path, cookie), schemaOf);
  const done = async (method: 'POST' | 'PUT', path: string, body?: unknown) => {
    const res = await call(method, path, owner, body);
    expect(res.status, await res.clone().text()).toBe(200);
  };
  const refusal = async (res: Response) => {
    const e = ApiError.parse(await res.json()).error;
    return [res.status, e.code];
  };
  const features = (orgId: string, mgmt: boolean) =>
    f.t.admin.db
      .update(schema.orgSettings)
      .set({
        features: {
          files: true,
          taxpay: true,
          accounts: true,
          finops: true,
          fee: true,
          telegram: true,
          mgmt,
        },
      })
      .where(eq(schema.orgSettings.orgId, orgId));
  const termsBody = (o: Record<string, unknown> = {}) => ({
    kind: 'td',
    post: 'Бухгалтер',
    hired: '2026-01-10',
    from: null,
    rate: 1,
    extraDeduction: 0,
    noAvg: false,
    methods: { salary: { v: som(60_000) } },
    trialUntil: null,
    contractNumber: '',
    contractDate: null,
    hire: false,
    seen: null,
    ...o,
  });
  const sheetOf = async (month: string) => {
    const page = await get(`/grids/docs?limit=50`, PayGridPage);
    const row = page.items.find((r) => r.meta.month === month)!;
    return get(`/sheets/${row.id}`, PaySheetView);
  };
  const approve = async (month: string) => {
    const s = await sheetOf(month);
    await done('POST', `/sheets/${s.id}/approve`, { version: s.version, print: s.print });
    return s.id;
  };
  const payAll = async (month: string, k: number) => {
    const { id } = await ok(
      await call('POST', '/lists', owner, { kind: 'pay', month }),
      PayCreated,
      201,
    );
    const l = await get(`/lists/${id}`, PayListView);
    await done('POST', `/lists/${id}/pay`, {
      version: l.version,
      account: 'cash',
      paidOn: '2026-10-05',
      rows: l.rows.map((r) => ({ personId: r.personId, amount: r.amount })),
      requestKey: key(k),
    });
    return id;
  };
  const sheetText = async (res: Response) =>
    Object.values(unzipTexts(new Uint8Array(await res.arrayBuffer()))).join('');
  /** Сообщения «листок готов» в очереди Telegram. */
  const slipsSent = () =>
    f.t.admin.db
      .select()
      .from(schema.telegramOutbox)
      .where(eq(schema.telegramOutbox.kind, 'ma_slip'));
  const bells = (event: string) =>
    f.t.admin.db
      .select()
      .from(schema.bellNotifications)
      .where(eq(schema.bellNotifications.event, event));

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    await features(f.a.orgId, true);
    await features(f.b.orgId, true);
    await f.t.admin.db.insert(schema.rolePermissions).values([
      { orgId: f.a.orgId, roleId: f.roleIds.senior, permissionId: 'maView' },
      { orgId: f.a.orgId, roleId: f.roleIds.senior, permissionId: 'payView' },
      { orgId: f.a.orgId, roleId: f.roleIds.hr, permissionId: 'maView' },
    ]);
    await f.t.admin.db.insert(schema.firmSettings).values([
      { orgId: f.a.orgId, since: '2026-08-01' },
      { orgId: f.b.orgId, since: '2026-08-01' },
    ]);
    [owner, viewer, none, own, ownerB] = (await Promise.all(
      ['owner-a', 'senior-a', 'hr-a', 'acc-a', 'owner-b'].map((login) =>
        signIn(f.app, login, TEST_PASSWORD),
      ),
    )) as [string, string, string, string, string];
    const employee = async (login: string) =>
      (
        await f.t.admin.db
          .select({ id: schema.employees.id })
          .from(schema.employees)
          .innerJoin(schema.users, eq(schema.users.id, schema.employees.userId))
          .where(and(eq(schema.users.login, login), eq(schema.employees.orgId, f.a.orgId)))
      )[0]!.id;
    accId = await employee('acc-a');
    seniorId = await employee('senior-a');
    const [accUser] = await f.t.admin.db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.login, 'acc-a'));
    accUserId = accUser!.id;
    await f.t.admin.db
      .insert(schema.telegramLinks)
      .values({ userId: accUserId, orgId: f.a.orgId, chatId: 7001 });
    await ok(await call('PUT', `/people/${accId}/terms`, owner, termsBody()), PayTermsOk);
    await ok(
      await call(
        'PUT',
        `/people/${seniorId}/terms`,
        owner,
        termsBody({ methods: { salary: { v: som(90_000) } } }),
      ),
      PayTermsOk,
    );
    workerId = (
      await ok(
        await call('POST', '/workers', owner, { name: 'Курьер Адилет', requisites: 'карта 4169' }),
        PayCreated,
        201,
      )
    ).id;
  });
  afterAll(async () => {
    await f?.t.drop();
  });

  const PayTermsOk = { parse: (x: unknown) => x as { id: string } };

  it('вход, права, выключенная функция: чтение — payView, запись — payRun, Excel — ещё и «Выгружать»', async () => {
    const q = `personId=${accId}&month=${SEP}`;
    const read = [
      '/options',
      `/overview?month=${SEP}`,
      `/how?${q}`,
      `/gross?${q}`,
      '/taxes',
      `/people/${accId}`,
      `/timesheets/${SEP}`,
      `/withholdings?${q}`,
      `/reports/summary?from=${SEP}&to=${SEP}`,
      `/reports/person?personId=${accId}&from=${SEP}&to=${SEP}`,
      ...['docs', 'pls', 'outs', 'time', 'ppl'].map((g) => `/grids/${g}`),
      '/grids/ppl/values?col=name',
    ];
    const write: ['POST' | 'PUT', string, unknown][] = [
      ['POST', '/sheets', {}],
      ['PUT', `/sheets/${MISSING}`, { version: 1 }],
      ['POST', `/sheets/${MISSING}/recalculate`, undefined],
      ['POST', `/sheets/${MISSING}/approve`, { version: 1, print: 'x' }],
      ['POST', `/sheets/${MISSING}/fix`, { version: 1, reason: 'x' }],
      ['POST', `/sheets/${MISSING}/fix/cancel`, { version: 1 }],
      ['POST', `/sheets/${MISSING}/delete`, { version: 1 }],
      ['POST', '/lists', {}],
      ['PUT', `/lists/${MISSING}`, { version: 1 }],
      [
        'POST',
        `/lists/${MISSING}/pay`,
        {
          version: 1,
          account: 'cash',
          paidOn: '2026-10-05',
          rows: [{ personId: accId, amount: 1 }],
          requestKey: key(90),
        },
      ],
      ['POST', `/lists/${MISSING}/delete`, { version: 1 }],
      ['POST', `/outs/${MISSING}/cancel`, { reason: 'x' }],
      [
        'POST',
        '/taxes',
        {
          month: SEP,
          kind: 'tax',
          amount: 1,
          paidOn: '2026-10-05',
          account: 'cash',
          requestKey: key(91),
        },
      ],
      ['POST', `/taxes/${MISSING}/cancel`, { reason: 'x' }],
      [
        'POST',
        '/withholdings',
        {
          personId: accId,
          overpaidMonth: SEP,
          month: SEP,
          reason: 'calc',
          amount: 1,
          paidOn: null,
          agreed: true,
          requestKey: key(92),
        },
      ],
      ['POST', `/withholdings/${MISSING}/cancel`, undefined],
      ['POST', '/workers', { name: 'Чужая рука', requisites: '' }],
      ['PUT', `/workers/${MISSING}`, { name: 'Чужая рука', requisites: '', version: 1 }],
      ['PUT', `/people/${accId}/terms`, termsBody()],
      ['POST', `/people/${accId}/internship`, { until: '2026-12-01', seen: null }],
      ['POST', `/people/${accId}/dismissal`, { date: '2026-10-10', days: 0, seen: null }],
      ['PUT', `/people/${accId}/opening`, { version: null, vacationLeft: 1, averageEarnings: 1 }],
      [
        'POST',
        '/premiums',
        {
          kind: 'premium',
          personId: accId,
          month: SEP,
          way: '+',
          amount: 1,
          reason: 'x',
          requestKey: key(93),
        },
      ],
      ['POST', `/premiums/${MISSING}/delete`, { reason: 'x' }],
      [
        'POST',
        '/absences',
        {
          personId: accId,
          kind: 'free',
          from: '2026-10-01',
          to: '2026-10-01',
          sickAmount: null,
        },
      ],
      ['POST', `/absences/${MISSING}/delete`, { reason: 'x' }],
      ['PUT', '/sick-amounts', { items: [{ id: MISSING, amount: 1, version: 1 }] }],
      ['PUT', '/timesheets/2026-10', { marks: [{ personId: accId, day: '2026-10-01', mark: 4 }] }],
      ['PUT', '/pay-day', { payDay: 7 }],
    ];
    const statuses = (cookie?: string) =>
      Promise.all(read.map(async (p) => [p, (await call('GET', p, cookie)).status]));
    expect(await statuses()).toEqual(read.map((p) => [p, 401]));
    expect(await statuses(none)).toEqual(read.map((p) => [p, 403]));
    const seen = await statuses(viewer);
    // «Как посчитано» до первого документа — 404, остальное открыто.
    expect(seen.filter(([, s]) => s !== 200)).toEqual([]);
    for (const [method, path, body] of write) {
      expect((await call(method, path, undefined, body)).status, path).toBe(401);
      expect((await call(method, path, viewer, body)).status, path).toBe(403);
    }
    // Один payRun без «Видеть зарплату всех» ничего не открывает: ни чтения, ни записи.
    const onlyRun = { orgId: f.a.orgId, roleId: f.roleIds.hr, permissionId: 'payRun' as const };
    await f.t.admin.db.insert(schema.rolePermissions).values(onlyRun);
    try {
      for (const [method, path, body] of write)
        expect((await call(method, path, none, body)).status, path).toBe(403);
      expect((await call('GET', '/options', none)).status).toBe(403);
    } finally {
      await f.t.admin.db
        .delete(schema.rolePermissions)
        .where(
          and(
            eq(schema.rolePermissions.roleId, onlyRun.roleId),
            eq(schema.rolePermissions.permissionId, 'payRun'),
          ),
        );
    }
    expect((await call('GET', '/grids/ppl/export?cols=name', viewer)).status).toBe(403);
    expect((await get('/options', PayOptions, viewer)).can).toEqual({
      run: false,
      export: false,
      staff: false,
    });

    await features(f.a.orgId, false);
    try {
      expect(await refusal(await call('GET', '/options', owner))).toEqual([403, 'mgmt_off']);
      expect(await refusal(await call('POST', '/sheets', owner, {}))).toEqual([403, 'mgmt_off']);
      expect(await refusal(await call('GET', '/my/slips', own))).toEqual([403, 'mgmt_off']);
    } finally {
      await features(f.a.orgId, true);
    }
  });

  it('документ: создать, утвердить показанное, устаревшая версия — 409, «Обзор», «Как посчитано», листок', async () => {
    const made = await ok(await call('POST', '/sheets', owner, {}), PayCreated, 201);
    const s = await get(`/sheets/${made.id}`, PaySheetView);
    expect([s.month, s.stage, s.open]).toEqual(['2026-08', 'draft', true]);
    expect(s.rows.find((r) => r.personId === accId)?.gross).toBe(som(60_000));
    // Черновик в листке сотрудника не виден.
    expect((await get('/my/slips', PaySlips, own)).items).toEqual([]);
    expect((await call('GET', '/my/slips/2026-08', own)).status).toBe(404);

    expect(
      await refusal(
        await call('POST', `/sheets/${s.id}/approve`, owner, {
          version: s.version,
          print: 'не то, что показано',
        }),
      ),
    ).toEqual([409, 'pay_sheet_stale']);
    expect(
      await refusal(
        await call('POST', `/sheets/${s.id}/approve`, owner, {
          version: s.version + 5,
          print: s.print,
        }),
      ),
    ).toEqual([409, 'record_changed']);
    await approve('2026-08');
    const after = await get(`/sheets/${s.id}`, PaySheetView);
    expect([after.stage, !!after.approvedOn]).toEqual(['approved', true]);

    const o = await get('/overview?month=2026-08', PayOverview);
    expect([o.stage, o.sheetId, o.refusal]).toEqual(['approved', s.id, null]);
    expect((await get('/overview?month=2027-05', PayOverview)).month).toBe('2026-10');

    const how = await get(`/how?personId=${accId}&month=2026-08`, PayHow);
    expect(how.firm).not.toBeNull();
    const slip = await get('/my/slips/2026-08', PayHow, own);
    expect(slip).toMatchObject({ personId: accId, gross: how.gross, net: how.net, firm: null });
    // Сырой ответ, мимо схемы теста: база отдаёт сотруднику и расходы фирмы, наружу они не уходят.
    const raw = await (await call('GET', '/my/slips/2026-08', own)).text();
    expect(raw).not.toMatch(/"(cost|firmSocial|taxTopUp|rates|config|fixReason|print)"/);
    expect((await get('/my/slips', PaySlips, own)).items).toEqual([
      { month: '2026-08', net: how.net, left: how.net },
    ]);
    // Сотрудник без условий оплаты видит пустой список, а не чужие листки.
    expect((await get('/my/slips', PaySlips, none)).items).toEqual([]);
    expect((await call('GET', '/my/slips/2026-08', none)).status).toBe(404);
    expect((await call('GET', '/my/slips')).status).toBe(401);
    expect((await call('GET', `/how?personId=${accId}&month=2026-08`, own)).status).toBe(403);

    // «Листок готов» — колокольчиком, без суммы.
    const notices = await bells('ma_slip');
    expect(notices.length).toBe(2);
    for (const n of notices) expect(n.text).not.toMatch(/\d{2}[\s\u00a0]?\d{3}|сом/);
    // В Telegram — только тому, у кого он подключён, и тоже без суммы.
    const sent = await slipsSent();
    expect(sent.map((m) => [m.userId, m.chatId])).toEqual([[accUserId, 7001]]);
    expect(sent[0]!.text).toContain('август 2026');
    expect(sent[0]!.text).not.toMatch(/\d{2}[\s\u00a0]?\d{3}|сом/);
  });

  it('ведомость: выплата, повтор запроса платит один раз, «Excel для банка», отмена', async () => {
    const listId = await payAll('2026-08', 1);
    const l = await get(`/lists/${listId}`, PayListView);
    expect(l.status).toBe('paid');
    const row = l.rows.find((r) => r.personId === accId)!;
    await done('POST', `/lists/${listId}/pay`, {
      version: l.version,
      account: 'cash',
      paidOn: '2026-10-05',
      rows: l.rows.map((r) => ({ personId: r.personId, amount: r.out!.sum })),
      requestKey: key(1),
    });
    const outs = await get('/grids/outs?limit=50', PayGridPage);
    expect(outs.total).toBe(2);
    const bank = await call('GET', `/lists/${listId}/export`, owner);
    expect(bank.status).toBe(200);
    const texts = await sheetText(bank);
    expect(texts).toContain('Получатель');
    expect(texts).toContain('Заработная плата за август 2026');
    await done('POST', `/outs/${row.out!.id}/cancel`, { reason: 'Ошибка' });
    expect((await get('/my/slips', PaySlips, own)).items[0]!.left).toBe(row.out!.sum);
  });

  it('налог, отчёты, табель, день выплаты, карточка: ответы по схеме, отказы — с кодом', async () => {
    const taxes = await get('/taxes', PayTaxes);
    expect(taxes.items.map((x) => [x.kind, x.month])).toContainEqual(['soc', '2026-08']);
    const soc = taxes.items.find((x) => x.kind === 'soc')!;
    const pay = { month: soc.month, kind: 'soc', paidOn: '2026-10-06', account: 'cash' };
    expect(
      await refusal(
        await call('POST', '/taxes', owner, { ...pay, amount: soc.left + 1, requestKey: key(20) }),
      ),
    ).toEqual([400, 'pay_tax_over']);
    const { id } = await ok(
      await call('POST', '/taxes', owner, { ...pay, amount: soc.left, requestKey: key(21) }),
      PayCreated,
      201,
    );
    await done('POST', `/taxes/${id}/cancel`, { reason: 'Не тот счёт' });

    const sum = await get('/reports/summary?from=2026-08&to=2026-09', PaySummaryReport);
    expect(sum.total.gross).toBe(som(150_000));
    const person = await get(
      `/reports/person?personId=${accId}&from=2026-08&to=2026-09`,
      PayPersonReport,
    );
    expect(person.months.map((m) => m.month)).toEqual(['2026-08', '2026-09']);

    await done('PUT', '/timesheets/2026-09', {
      marks: [{ personId: accId, day: '2026-09-01', mark: 4 }],
    });
    const sheet = await get('/timesheets/2026-09', PayTimesheetView);
    expect(sheet.rows.find((r) => r.personId === accId)?.cells[0]).toMatchObject({
      kind: 'edited',
      hours: 4,
    });
    expect(
      await refusal(
        await call('PUT', '/timesheets/2026-08', owner, {
          marks: [{ personId: accId, day: '2026-08-03', mark: 4 }],
        }),
      ),
    ).toEqual([409, 'pay_sheet_locked']);

    await done('PUT', '/pay-day', { payDay: 7 });
    expect((await get('/options', PayOptions)).payDay).toBe(7);
    expect(await refusal(await call('PUT', '/pay-day', owner, { payDay: 32 }))).toEqual([
      400,
      'pay_day_invalid',
    ]);
    const history = await f.t.admin.db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.entity, 'firm_settings'), eq(schema.auditLog.orgId, f.a.orgId)),
      );
    expect(history.length).toBe(1);

    const card = await get(`/people/${accId}`, PayPersonView);
    expect(card.term?.methods.salary?.v).toBe(som(60_000));
    expect(
      await refusal(
        await call('PUT', `/people/${accId}/terms`, owner, termsBody({ seen: 'старое' })),
      ),
    ).toEqual([409, 'record_changed']);
    expect((await call('GET', `/people/${MISSING}`, owner)).status).toBe(404);
    expect((await call('GET', `/timesheets/2026-13`, owner)).status).toBe(400);
    expect((await get(`/withholdings?personId=${accId}&month=2026-08`, PayWithholdView)).over).toBe(
      0,
    );
  });

  it('исправление утверждённого: сотруднику — «исправлен», один раз на версию', async () => {
    const id = (await sheetOf('2026-08')).id;
    const s = await get(`/sheets/${id}`, PaySheetView);
    await done('POST', `/sheets/${id}/fix`, { version: s.version, reason: 'Забыли премию' });
    // Пока исправление не записано, сотрудник видит прежний листок.
    const before = await get('/my/slips/2026-08', PayHow, own);
    await ok(
      await call('POST', '/premiums', owner, {
        kind: 'premium',
        personId: accId,
        month: '2026-08',
        way: '+',
        amount: som(5_000),
        reason: 'За квартал',
        requestKey: key(30),
      }),
      PayCreated,
      201,
    );
    expect((await get('/my/slips/2026-08', PayHow, own)).gross).toBe(before.gross);
    await approve('2026-08');
    expect((await get('/my/slips/2026-08', PayHow, own)).gross).toBe(before.gross + som(5_000));
    const fixed = (await bells('ma_slip')).filter((n) => n.text.includes('исправлен'));
    expect(fixed.map((n) => n.text)).toEqual(['Расчётный листок за август 2026 исправлен']);
    expect(await slipsSent()).toHaveLength(1);
  });

  it('таблицы: фильтр, «Найти», значения, Excel с дополнительной колонкой; неизвестная колонка — 400', async () => {
    const people = await get('/grids/ppl?limit=50', PayGridPage);
    expect(people.items.map((r) => r.id)).toContain(workerId);
    expect(people.total).toBe(people.items.length);
    const values = await get('/grids/ppl/values?col=work', ListValues);
    expect(values).toBeTruthy();
    const xls = await call('GET', '/grids/ppl/export?cols=name,sal', owner);
    expect(xls.status).toBe(200);
    const texts = await sheetText(xls);
    expect(texts).toContain('Оклад');
    expect(texts).toContain('Курьер Адилет');
    for (const g of ['docs', 'pls', 'outs', 'time'])
      expect((await call('GET', `/grids/${g}/export?cols=month`, owner)).status, g).toBe(200);
    for (const p of [
      '/timesheets/2026-09/export',
      `/sheets/${(await sheetOf('2026-08')).id}/export`,
      '/reports/summary/export?from=2026-08&to=2026-09',
      `/reports/person/export?personId=${accId}&from=2026-08&to=2026-09`,
      `/reports/slip/export?personId=${accId}&from=2026-08&to=2026-08`,
    ])
      expect((await call('GET', p, owner)).status, p).toBe(200);
    expect((await call('GET', '/grids/ppl/values?col=net_secret', owner)).status).toBe(400);
  });

  it('«По сотрудникам»: строка на человека и месяц, суммы — как в документе; дни и часы табеля', async () => {
    const sheet = await sheetOf('2026-08');
    const people = await get('/grids/docp?limit=50', PayGridPage);
    expect(people.total).toBeGreaterThan(0);
    expect(new Set(people.items.map((r) => r.id)).size).toBe(people.items.length);
    const xls = await sheetText(await call('GET', '/grids/docp/export?cols=month,who', owner));
    expect(xls).toContain(sheet.rows[0]!.name);
    for (const r of sheet.rows) {
      const mine = people.items.find((x) => x.id === `${sheet.id}:${r.personId}`)!;
      expect(mine.cells, r.name).toMatchObject({ gross: r.gross, held: r.soc + r.tax, net: r.net });
    }
    const days = await get('/grids/timep?limit=50', PayGridPage);
    expect(days.total).toBeGreaterThan(0);
    for (const g of ['docp', 'timep']) {
      expect((await call('GET', `/grids/${g}?limit=50`, none)).status, g).toBe(403);
      expect((await get(`/grids/${g}?limit=50`, PayGridPage, ownerB)).total, g).toBe(0);
    }
  });

  it('чужая организация: ни людей, ни документов, ни ведомостей', async () => {
    const sheet = (await sheetOf('2026-08')).id;
    const first = async (g: string) =>
      (await get(`/grids/${g}?limit=50`, PayGridPage)).items[0]!.id;
    const [list, out] = [await first('pls'), await first('outs')];
    for (const p of [`/sheets/${sheet}`, `/lists/${list}`, `/outs/${out}`]) {
      expect((await call('GET', p)).status, p).toBe(401);
      expect((await call('GET', p, none)).status, p).toBe(403);
      expect((await call('GET', p, viewer)).status, p).toBe(200);
      expect((await call('GET', p, ownerB)).status, p).toBe(404);
    }
    // История зарплаты: своя — видящему зарплату, чужая организация получает пустой список.
    for (const p of [
      `/history/pay_sheet/${sheet}`,
      `/history/pay_list/${list}`,
      `/history/pay_terms/${accId}`,
    ]) {
      expect((await call('GET', p)).status, p).toBe(401);
      expect((await call('GET', p, none)).status, p).toBe(403);
      expect((await get(p, PayHistoryItems, viewer)).items.length, p).toBeGreaterThan(0);
      expect((await get(p, PayHistoryItems, ownerB)).items, p).toEqual([]);
    }
    for (const p of [
      `/sheets/${sheet}`,
      `/people/${accId}`,
      `/how?personId=${accId}&month=2026-08`,
    ])
      expect((await call('GET', p, ownerB)).status, p).toBe(404);
    for (const g of ['docs', 'pls', 'outs'])
      expect((await get(`/grids/${g}`, PayGridPage, ownerB)).total, g).toBe(0);
    expect((await call('PUT', `/people/${accId}/terms`, ownerB, termsBody())).status).toBe(404);
    expect(
      (await call('POST', `/sheets/${sheet}/fix`, ownerB, { version: 1, reason: 'x' })).status,
    ).toBe(404);
  });

  it('конец стажировки: колокольчик видящим зарплату, один раз; приняли на работу — не напоминает', async () => {
    await ok(
      await call(
        'PUT',
        `/people/${workerId}/terms`,
        owner,
        termsBody({
          kind: 'st',
          hired: '2026-10-01',
          trialUntil: '2026-10-22',
          methods: { salary: { v: som(10_000) } },
        }),
      ),
      PayTermsOk,
    );
    const readers = await withOrgContext(f.t.app.db, { orgId: f.a.orgId, kind: 'job' }, payReaders);
    expect(readers.length).toBe(2);
    await internshipEndJob.run(f.deps, f.deps.clock.now());
    await internshipEndJob.run(f.deps, f.deps.clock.now());
    const list = await bells('ma_intern');
    expect(list.length).toBe(2);
    expect(list[0]!.text).toContain('Стажировка заканчивается 22.10.2026');
  });

  it('один получатель: только тому, кто выдаёт право на деньги фирмы; имя — с «Видеть зарплату всех» (О-256)', async () => {
    // В штате двое, стажёр один.
    const { stamp } = await get(`/people/${workerId}`, PayPersonView);
    await ok(
      await call(
        'PUT',
        `/people/${workerId}/terms`,
        owner,
        termsBody({
          kind: 'st',
          seen: stamp,
          hired: '2026-10-01',
          trialUntil: '2026-10-22',
          methods: { salary: { v: som(10_000) } },
        }),
      ),
      PayTermsOk,
    );
    const solo = { kind: 'st', name: 'Курьер Адилет' };
    expect((await get('/solo', PaySoloView)).items).toEqual([solo]);
    // Кадровик выдаёт права, но зарплату не видит: предупреждаем без имени.
    expect((await get('/solo', PaySoloView, none)).items).toEqual([{ kind: 'st', name: null }]);
    expect((await call('GET', '/solo')).status).toBe(401);
    // Выдаёт права, но «Видеть деньги и отчёты фирмы» у самого нет — выдать его не может, ответа нет.
    const maView = { orgId: f.a.orgId, roleId: f.roleIds.hr, permissionId: 'maView' };
    await f.t.admin.db
      .delete(schema.rolePermissions)
      .where(
        and(
          eq(schema.rolePermissions.roleId, maView.roleId),
          eq(schema.rolePermissions.permissionId, 'maView'),
        ),
      );
    expect((await call('GET', '/solo', none)).status).toBe(403);
    await f.t.admin.db.insert(schema.rolePermissions).values(maView);
    // Видит зарплату, но права не выдаёт; обычный сотрудник; чужая организация.
    expect((await call('GET', '/solo', viewer)).status).toBe(403);
    expect((await call('GET', '/solo', own)).status).toBe(403);
    expect((await get('/solo', PaySoloView, ownerB)).items).toEqual([]);
  });
});
