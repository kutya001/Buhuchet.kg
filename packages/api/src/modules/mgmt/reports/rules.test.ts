import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  MgmtBalanceRecords,
  MgmtBalanceReport,
  MgmtCalendar,
  MgmtDebtList,
  MgmtEntries,
  MgmtLateCount,
  MgmtProfitReport,
  MgmtRecurringForm,
  MgmtRecurringList,
  MgmtRecurringSaved,
  MgmtStateList,
  MgmtStateReport,
} from '@buhuchet/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiRequest,
  createStaffFixture,
  signIn,
  TEST_PASSWORD,
  unzipTexts,
} from '../../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
const som = (n: number) => n * 100;
const MISSING = '00000000-0000-4000-8000-0000000000ff';

// Сегодня — 18.10.2026 (`createTestDeps`), учёт ведётся с сентября, зарплата за сентябрь утверждена.
describe.skipIf(!databaseAvailable())('«Учёт»: плановые платежи и тайна зарплаты', () => {
  let f: Fixture;
  /** Без «Видеть зарплату всех» — `viewer`; без «Выгружать в Excel» — `reader`. */
  let owner = '';
  let viewer = '';
  let reader = '';
  let none = '';
  let ownerB = '';
  let cat = '';
  let catB = '';
  let supplierB = '';
  const people: string[] = [];
  /** По чему можно узнать сотрудника: полное и краткое имя, номер. */
  const traces: string[] = [];

  const call = (method: 'GET' | 'POST' | 'PUT', path: string, cookie: string, body?: unknown) =>
    apiRequest(f.app, method, `/api/mgmt${path}`, cookie, body);
  const ok = async <T>(res: Response, s: { parse: (x: unknown) => T }, status = 200) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return s.parse(await res.json());
  };
  const get = async <T>(path: string, s: { parse: (x: unknown) => T }, cookie = owner) =>
    ok(await call('GET', path, cookie), s);
  const refused = async (res: Response, status: number) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return ApiError.parse(await res.json()).error.code;
  };
  const plan = (over: Record<string, unknown> = {}) => ({
    dir: 'out',
    amount: som(5_000),
    categoryId: cat,
    freq: 'm',
    fromMonth: '2026-10',
    day: 25,
    name: 'Связь',
    ...over,
  });
  const add = async (over: Record<string, unknown> = {}) =>
    (await ok(await call('POST', '/recurring', owner, plan(over)), MgmtRecurringSaved, 201)).id;
  const cardOf = async (id: string) =>
    (await get(`/recurring/form?id=${id}`, MgmtRecurringForm)).card!;
  const edit = async (id: string, over: Record<string, unknown>) =>
    call('PUT', `/recurring/${id}`, owner, {
      ...plan(over),
      active: true,
      version: (await cardOf(id)).version,
    });
  const expense = async (over: Record<string, unknown> = {}) =>
    (
      await ok(
        await call('POST', '/money/expenses', owner, {
          amount: som(5_000),
          categoryId: cat,
          supplierId: null,
          month: '2026-10',
          note: '',
          pay: { account: 'cash', date: '2026-10-05' },
          repeatOk: true,
          ...over,
        }),
        MgmtRecurringSaved,
        201,
      )
    ).id;
  const expenseRow = async (id: string) =>
    (
      await f.t.admin.db.select().from(schema.firmExpenses).where(eq(schema.firmExpenses.id, id))
    )[0]!;
  const month = async (m: string) => (await get(`/calendar?month=${m}`, MgmtCalendar)).rows;

  beforeAll(async () => {
    f = await createStaffFixture();
    const db = f.t.admin.db;
    await seedAllPlatformDictionaries(db);
    for (const o of [f.a, f.b]) {
      await db
        .update(schema.orgSettings)
        .set({ features: { mgmt: true, fee: true, accounts: true, finops: true, projects: true } })
        .where(eq(schema.orgSettings.orgId, o.orgId));
      await db.insert(schema.firmSettings).values({ orgId: o.orgId, since: '2026-09-01' });
    }
    await db
      .insert(schema.rolePermissions)
      .values([
        { orgId: f.a.orgId, roleId: f.roleIds.senior, permissionId: 'maView' },
        { orgId: f.a.orgId, roleId: f.roleIds.senior, permissionId: 'export' },
        { orgId: f.a.orgId, roleId: f.roleIds.hr, permissionId: 'maView' },
      ])
      .onConflictDoNothing();
    await db
      .delete(schema.rolePermissions)
      .where(
        and(
          eq(schema.rolePermissions.roleId, f.roleIds.hr),
          eq(schema.rolePermissions.permissionId, 'export'),
        ),
      );
    await db
      .delete(schema.rolePermissions)
      .where(
        and(
          inArray(schema.rolePermissions.roleId, [f.roleIds.hr, f.roleIds.senior]),
          eq(schema.rolePermissions.permissionId, 'payView'),
        ),
      );
    [owner, viewer, reader, none, ownerB] = (await Promise.all(
      ['owner-a', 'senior-a', 'hr-a', 'acc-a', 'owner-b'].map((l) =>
        signIn(f.app, l, TEST_PASSWORD),
      ),
    )) as [string, string, string, string, string];

    const category = async (orgId: string) =>
      (
        await db
          .insert(schema.firmCategories)
          .values({ orgId, name: 'Связь и интернет' })
          .returning({ id: schema.firmCategories.id })
      )[0]!.id;
    [cat, catB] = [await category(f.a.orgId), await category(f.b.orgId)];
    await db.insert(schema.firmCategories).values(
      (['pay', 'intern', 'paytax', 'bonus'] as const).map((code) => ({
        orgId: f.a.orgId,
        name: { pay: 'Зарплата', intern: 'Стажёрские', paytax: 'Взносы', bonus: 'Бонусы' }[code],
        code,
      })),
    );
    supplierB = (
      await db
        .insert(schema.firmSuppliers)
        .values({ orgId: f.b.orgId, name: 'Чужой поставщик' })
        .returning({ id: schema.firmSuppliers.id })
    )[0]!.id;
    await db
      .insert(schema.firmAccountOpenings)
      .values({ orgId: f.a.orgId, accountKind: 'cash', balance: som(500_000) });

    // Зарплата за сентябрь двоим, выплаты бонусов двоим в один день.
    for (const [login, pay] of [
      ['acc-a', 60_000],
      ['senior-a', 90_000],
    ] as const) {
      const p = f.people[login]!;
      // Краткое имя — кириллицей: логин «acc-a» случайно встречается в номерах записей.
      await db
        .update(schema.employees)
        .set({ shortName: `Тайный ${login.length}` })
        .where(eq(schema.employees.id, p.employeeId));
      const [e] = await db
        .select({ name: schema.employees.fullName, short: schema.employees.shortName })
        .from(schema.employees)
        .where(eq(schema.employees.id, p.employeeId));
      // Журнал подставляет краткое имя (в наборе — логин), ссылки — номер сотрудника.
      people.push(e!.name);
      traces.push(e!.name, e!.short, p.employeeId);
      await ok(
        await call('PUT', `/pay/people/${p.employeeId}/terms`, owner, {
          kind: 'td',
          post: 'Бухгалтер',
          hired: '2026-01-10',
          from: null,
          rate: 1,
          extraDeduction: 0,
          noAvg: false,
          methods: { salary: { v: som(pay) } },
          trialUntil: null,
          contractNumber: '',
          contractDate: null,
          hire: false,
          seen: null,
        }),
        { parse: (x) => x },
      );
      await db.insert(schema.bonusWriteoffs).values({
        orgId: f.a.orgId,
        employeeId: p.employeeId,
        amount: som(pay / 100),
        paidOn: '2026-10-10',
        note: 'Бонус',
        accountKind: 'cash',
      });
    }
    const any = { parse: (x: unknown) => x as { id: string; version: number; print: string } };
    const sheet = await ok(await call('POST', '/pay/sheets', owner, {}), any, 201);
    const s = await get(`/pay/sheets/${sheet.id}`, any);
    await ok(
      await call('POST', `/pay/sheets/${s.id}/approve`, owner, {
        version: s.version,
        print: s.print,
      }),
      { parse: (x) => x },
    );
    // Половина зарплаты уже выплачена: выплаты есть и в движении денег.
    const list = await ok(
      await call('POST', '/pay/lists', owner, { kind: 'pay', month: '2026-09' }),
      any,
      201,
    );
    const l = await get(`/pay/lists/${list.id}`, {
      parse: (x: unknown) => x as { version: number; rows: { personId: string; amount: number }[] },
    });
    await ok(
      await call('POST', `/pay/lists/${list.id}/pay`, owner, {
        version: l.version,
        account: 'cash',
        paidOn: '2026-10-05',
        rows: l.rows.map((r) => ({ personId: r.personId, amount: Math.round(r.amount / 2) })),
        requestKey: '22222222-2222-4222-8222-222222222222',
      }),
      { parse: (x) => x },
    );
  });
  afterAll(async () => {
    await f?.t.drop();
  });

  const Ops = { parse: (x: unknown) => x as { items: { group: string; sum: number }[] } };
  const Lines = { parse: (x: unknown) => x as { expenses: { key: string }[] } };
  const READ = [
    '/calendar?month=2026-10',
    '/calendar?month=2026-09',
    '/calendar/late',
    '/main-plan',
    '/recurring',
    '/plan-fact?month=2026-10',
    '/plan-fact/rows?month=2026-10',
    '/plan-fact/values?month=2026-10&col=title',
    '/debts/summary',
    '/debts/loans',
    '/debts?side=all',
    '/debts/values?side=all&col=who',
    '/reports/info',
    '/reports/profit?year=2026',
    '/reports/cash?year=2026',
    '/reports/state',
    '/reports/state/records?size=100',
    '/reports/state/records/values?col=sub',
    '/reports/cash/days?month=2026-10',
    '/reports/balance?year=2026',
    ...['pay', 'bonus', 'bon', 'paytax', 'pay_over', 'stadv', 'money', 'cap0', 'own+'].map(
      (key) => `/reports/balance/records?month=2026-10&key=${encodeURIComponent(key)}`,
    ),
    '/reports/entries?report=cash&year=2026&month=10',
    '/reports/entries?report=cash&year=2026&month=10&date=2026-10-05',
    '/reports/entries?report=cash&year=2026&month=10&weekday=5',
    '/money/ops?limit=50',
    '/reports/contractors?year=2026',
    '/reports/contractors/summary?year=2026',
    '/reports/contractors/values?year=2026&col=name',
    '/reports/plan?year=2026&month=10',
  ];
  const EXPORT = [
    '/debts/export?side=all&cols=who,kind,sum',
    '/plan-fact/export?month=2026-10&cols=date,title,sum',
    '/reports/contractors/export?year=2026&cols=name',
    '/reports/export?report=profit&year=2026',
    '/reports/export?report=cash_days&year=2026&month=10',
    '/reports/export?report=state&year=2026',
    '/reports/state/records/export?cols=side,k,sub,t,sum',
    '/reports/export?report=balance&year=2026',
  ];

  it('каждый метод: без входа — 401, без «Видеть деньги фирмы» — 403, Excel без права — 403', async () => {
    for (const path of [...READ, ...EXPORT]) {
      expect((await f.app.request(`/api/mgmt${path}`)).status, path).toBe(401);
      expect(await refused(await call('GET', path, none), 403), path).toBe('forbidden');
    }
    for (const path of EXPORT)
      expect(await refused(await call('GET', path, reader), 403), path).toBe('forbidden');
    for (const path of READ) expect((await call('GET', path, reader)).status, path).toBe(200);
  });

  it('без «Видеть зарплату всех» имён сотрудников нет ни в одном ответе и ни в одном файле', async () => {
    const mine = await get('/debts?side=out&size=100', MgmtDebtList);
    expect(mine.items.map((x) => x.who)).toEqual(expect.arrayContaining(people));
    const seen = await get('/debts?side=out&size=100', MgmtDebtList, viewer);
    // Долг по зарплате — одной строкой на ту же сумму.
    const pay = (list: MgmtDebtList) =>
      list.items.filter((x) => x.kind === 'Зарплата').map((x) => x.sum);
    expect(pay(seen)).toEqual([pay(mine).reduce((a, b) => a + b, 0)]);
    expect(pay(mine)).toHaveLength(2);

    // Записи каждой строки «Движения денег» и «Прибыли»: зарплата, бонусы, взносы.
    const entries: string[] = [];
    for (const report of ['cash', 'profit']) {
      const { expenses } = await get(`/reports/${report}?year=2026`, Lines, viewer);
      for (const { key } of expenses)
        entries.push(
          `/reports/entries?report=${report}&side=out&key=${encodeURIComponent(key)}&year=2026`,
        );
    }
    const paid = await Promise.all(entries.map((path) => get(path, MgmtEntries)));
    const own = JSON.stringify(paid);
    for (const name of ['Тайный 5', 'Тайный 8']) expect(own).toContain(name);
    for (const path of [...READ, ...entries]) {
      const text = await (await call('GET', path, viewer)).text();
      for (const trace of traces) expect(text, path).not.toContain(trace);
    }
    // Поиск по имени сотрудника тоже ничего не находит: записи обезличены до отбора.
    const byName = (cookie?: string) =>
      get(`/reports/state/records?q=${encodeURIComponent(people[0]!)}`, MgmtStateList, cookie);
    expect((await byName()).total).toBeGreaterThan(0);
    expect((await byName(viewer)).total).toBe(0);
    for (const path of EXPORT) {
      const res = await call('GET', path, viewer);
      expect(res.status, path).toBe(200);
      const text = Object.values(unzipTexts(new Uint8Array(await res.arrayBuffer()))).join('');
      for (const trace of traces) expect(text, path).not.toContain(trace);
    }
  });

  it('«Баланс» и «Что есть и что должны»: зарплата — по людям только с правом, суммы и равенство одни', async () => {
    const at = async (cookie: string) => ({
      state: await get('/reports/state', MgmtStateReport, cookie),
      balance: await get('/reports/balance?year=2026', MgmtBalanceReport, cookie),
      pay: (await get('/reports/balance/records?month=2026-10&key=pay', MgmtBalanceRecords, cookie))
        .items,
    });
    const mine = await at(owner);
    const seen = await at(viewer);
    expect(mine.pay.map((x) => x.title)).toEqual(expect.arrayContaining(people));
    expect(mine.pay.every((x) => x.target?.kind === 'sheet')).toBe(true);
    expect(seen.pay).toHaveLength(1);
    expect(seen.pay[0]).toMatchObject({
      sum: mine.pay.reduce((a, x) => a + x.sum, 0),
      target: null,
    });
    expect(seen.balance).toEqual(mine.balance);
    expect(seen.state.net).toBe(mine.state.net);
    expect(mine.balance.diff).toEqual(mine.balance.months.map(() => 0));
    // «Баланс» на сегодня и «Что есть и что должны» — одни и те же цифры, строка к строке.
    const now = mine.balance.months.indexOf('2026-10');
    for (const side of ['has', 'owe'] as const)
      expect(mine.balance[side].map((x) => [x.key, x.values[now]])).toEqual(
        mine.state[side].map((x) => [x.key, x.sum]),
      );
    expect(mine.balance.hasTotal[now]).toBe(mine.state.hasTotal);
    // Налог виден весь сразу после утверждения, хотя зарплата выдана наполовину.
    expect(mine.state.owe.find((x) => x.key === 'paytax')!.sum).toBeGreaterThan(0);
  });

  it('выплаты бонусов: с правом — по людям, без него — одной суммой за день и без ссылки', async () => {
    const profit = await get('/reports/profit?year=2026', MgmtProfitReport);
    const key = profit.expenses.find((x) => x.name === 'Бонусы')!.key;
    const read = (cookie: string) =>
      get(`/reports/entries?report=profit&side=out&key=${key}&year=2026`, MgmtEntries, cookie);
    expect((await read(owner)).items.map((x) => x.sum).sort()).toEqual([som(600), som(900)]);
    const [one, ...rest] = (await read(viewer)).items;
    expect([one!.sum, one!.target, rest.length]).toEqual([som(1_500), null, 0]);
    const free = (await get('/calendar?month=2026-10', MgmtCalendar, viewer)).unplanned;
    expect(free.map((x) => x.sum)).toEqual([-som(1_500)]);
    // «Операции» — та же одна сумма: соседняя вкладка не раскрывает отдельные выплаты.
    const ops = (cookie: string) => get('/money/ops?limit=50', Ops, cookie);
    const bonus = (page: { items: { group: string; sum: number }[] }) =>
      page.items.filter((x) => x.group === 'Бонусы').map((x) => x.sum);
    expect(bonus(await ops(viewer))).toEqual([-som(1_500)]);
    expect(bonus(await ops(owner))).toHaveLength(2);
    const named = (await get('/calendar?month=2026-10', MgmtCalendar)).unplanned;
    expect(named.map((x) => x.target?.kind)).toEqual(['bonus', 'bonus']);
  });

  it('год 9999, чужие записи и неверный месяц — отказ сразу', async () => {
    const post = (over: Record<string, unknown>) => call('POST', '/recurring', owner, plan(over));
    expect(await refused(await post({ fromMonth: '9999-12' }), 400)).toBe('mgmt_plan_too_far');
    const day = { freq: 'd', fromMonth: null, day: null };
    expect(await refused(await post({ ...day, startDate: '9999-12-31' }), 400)).toBe(
      'mgmt_plan_too_far',
    );
    expect(await refused(await post({ until: '9999-12-31' }), 400)).toBe('mgmt_plan_too_far');
    const id = await add({ ...day, startDate: '2026-10-20', name: 'Каждый день' });
    const { version } = await cardOf(id);
    expect(await refused(await edit(id, { ...day, startDate: '9999-12-31' }), 400)).toBe(
      'mgmt_plan_too_far',
    );
    expect(
      await refused(
        await call('POST', `/recurring/${id}/skip`, owner, { key: '9999-12-31', version }),
        400,
      ),
    ).toBe('mgmt_plan_time');
    expect(await refused(await post({ categoryId: catB }), 400)).toBe('mgmt_plan_category');
    expect(await refused(await post({ supplierId: supplierB }), 400)).toBe('mgmt_plan_supplier');
    // Чужая организация не видит и не меняет.
    const body = { ...plan({ categoryId: catB }), active: true, version };
    expect(await refused(await call('PUT', `/recurring/${id}`, ownerB, body), 404)).toBe(
      'not_found',
    );
    expect(
      await refused(
        await call('POST', `/recurring/${id}/skip`, ownerB, { key: '2026-10-20', version }),
        404,
      ),
    ).toBe('not_found');
    expect((await get(`/recurring/form?id=${id}`, MgmtRecurringForm, ownerB)).card).toBe(null);
    // Один просмотр ничего не меняет.
    for (const [method, path, json] of [
      ['PUT', `/recurring/${id}`, { ...plan(), active: true, version }],
      ['POST', `/recurring/${id}/skip`, { key: '2026-10-20', version }],
      ['POST', `/recurring/${id}/delete`, { version, reason: 'x' }],
    ] as const)
      expect(await refused(await call(method, path, viewer, json), 403), path).toBe('forbidden');
    await ok(
      await call('POST', `/recurring/${id}/delete`, owner, { version, reason: 'Ошибка' }),
      MgmtRecurringSaved,
    );
    expect(
      await refused(
        await call('POST', `/recurring/${id}/delete`, owner, { version, reason: 'x' }),
        404,
      ),
    ).toBe('not_found');
  });

  it('«Повторять в календаре»: операция — первый раз; второй раз её привязать нельзя', async () => {
    const e = await expense({ note: 'Домен' });
    const link = { kind: 'expense', id: e };
    const id = await add({ name: 'Домен', day: 5, link });
    expect(await expenseRow(e)).toMatchObject({ recurringId: id, recurringKey: '2026-10' });
    const first = (await month('2026-10')).find((r) => r.recurring?.id === id)!;
    expect([first.status, first.fact, first.target]).toEqual([
      'paid',
      som(5_000),
      { kind: 'expense', id: e },
    ]);
    expect(await refused(await call('POST', '/recurring', owner, plan({ link })), 409)).toBe(
      'mgmt_plan_link',
    );
    // Отказ не оставил за собой лишнего платежа.
    expect((await get('/recurring', MgmtRecurringList)).items.map((r) => r.id)).toEqual([id]);
    const { version } = await cardOf(id);
    expect(
      await refused(
        await call('POST', `/recurring/${id}/skip`, owner, { key: '2026-10', version }),
        409,
      ),
    ).toBe('mgmt_plan_paid');
    expect(
      await refused(
        await call('POST', '/recurring', owner, plan({ link: { kind: 'expense', id: MISSING } })),
        409,
      ),
    ).toBe('mgmt_plan_link');
  });

  it('правка с выбранного месяца: пропуски и оплаты после него переходят к новому платежу', async () => {
    const id = await add({ name: 'Хостинг', fromMonth: '2026-09', day: 7 });
    const sep = await expense({ recurring: { id, key: '2026-09' }, month: '2026-09' });
    const oct = await expense({ recurring: { id, key: '2026-10' } });
    for (const key of ['2026-11', '2026-12'])
      await ok(
        await call('POST', `/recurring/${id}/skip`, owner, {
          key,
          version: (await cardOf(id)).version,
        }),
        MgmtRecurringSaved,
      );
    const before = await expenseRow(oct);
    const next = (
      await ok(
        await edit(id, { name: 'Хостинг', fromMonth: '2026-10', day: 7, amount: som(6_000) }),
        MgmtRecurringSaved,
      )
    ).id;
    expect(next).not.toBe(id);
    expect((await expenseRow(sep)).recurringId).toBe(id);
    const after = await expenseRow(oct);
    expect([after.recurringId, after.version]).toEqual([next, before.version + 1]);
    const log = await f.t.admin.db
      .select({ changes: schema.auditLog.changes })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entity, 'firm_expense'), eq(schema.auditLog.entityId, oct)));
    expect(JSON.stringify(log)).toContain('recurringId');
    const nov = (await month('2026-11')).filter((r) => r.title === 'Хостинг');
    expect(nov.map((r) => [r.recurring!.id, r.status])).toEqual([[next, 'skipped']]);
    const octRow = (await month('2026-10')).filter((r) => r.title === 'Хостинг');
    // План — тот, что был при оплате: правка прошлую сумму не меняет.
    expect(octRow.map((r) => [r.sum, r.fact])).toEqual([[som(5_000), som(5_000)]]);
  });

  it('устаревшая версия, удаление без причины и движение первым разом', async () => {
    const id = await add({ name: 'Реклама' });
    const stale = (await cardOf(id)).version;
    await ok(await edit(id, { name: 'Реклама в сети' }), MgmtRecurringSaved);
    const put = { ...plan(), active: true, version: stale };
    expect(await refused(await call('PUT', `/recurring/${id}`, owner, put), 409)).toBe(
      'record_changed',
    );
    const remove = (body: unknown) => call('POST', `/recurring/${id}/delete`, owner, body);
    expect(await refused(await remove({ version: stale, reason: 'x' }), 409)).toBe(
      'record_changed',
    );
    const { version } = await cardOf(id);
    expect((await remove({ version, reason: ' ' })).status).toBe(400);

    const move = await ok(
      await call('POST', '/money/moves', owner, {
        kind: 'own-',
        account: 'cash',
        amount: som(1_000),
        date: '2026-10-06',
        note: 'Владелец',
      }),
      MgmtRecurringSaved,
      201,
    );
    const link = { kind: 'move', id: move.id };
    const own = { categoryId: null, name: 'Владельцу', day: 6, link };
    expect(
      await refused(await call('POST', '/recurring', owner, plan({ ...own, move: 'loan-' })), 409),
    ).toBe('mgmt_plan_link');
    const linked = await add({ ...own, move: 'own-' });
    expect((await month('2026-10')).find((r) => r.recurring?.id === linked)).toMatchObject({
      status: 'paid',
      target: { kind: 'move', id: move.id },
    });
  });

  it('«План расходов»: чужая статья, повтор статьи и месяц вне учёта — отказ', async () => {
    const save = (m: string, rows: { categoryId: string; amount: number }[]) =>
      call('PUT', '/reports/plan', owner, { month: m, stamp: '0.0', rows });
    const one = { categoryId: cat, amount: 100 };
    expect(await refused(await save('2026-08', [one]), 400)).toBe('mgmt_plan_past');
    expect(await refused(await save('2026-11', [one]), 400)).toBe('mgmt_plan_past');
    expect((await save('2026-10', [{ ...one, categoryId: catB }])).status).toBe(400);
    expect((await save('2026-10', [one, one])).status).toBe(400);
  });

  // docs/deviations.md п. У4-1
  it('разовый платёж перенесли после оплаты: оплата осталась при нём', async () => {
    const once = { freq: 'once', fromMonth: null, day: null, name: 'Вывеска' };
    const id = await add({ ...once, startDate: '2026-10-12' });
    const e = await expense({ recurring: { id, key: '2026-10-12' } });
    await ok(await edit(id, { ...once, startDate: '2026-10-28' }), MgmtRecurringSaved);
    expect((await expenseRow(e)).recurringKey).toBe('2026-10-28');
    const rows = (await month('2026-10')).filter((r) => r.title === 'Вывеска');
    expect(rows.map((r) => [r.date, r.status])).toEqual([['2026-10-28', 'paid']]);
  });

  it('просроченное считается у вкладки: неоплаченный счёт со сроком вчера', async () => {
    const late = async () => (await get('/calendar/late', MgmtLateCount, viewer)).late;
    const before = await late();
    await expense({
      pay: undefined,
      dueOn: '2026-10-17',
      note: 'Просрочен',
      supplierId: undefined,
      supplierName: 'Провайдер',
    });
    expect(await late()).toBe(before + 1);
  });

  it('займы: получено минус возвращено, список сходится с долгом', async () => {
    for (const [kind, amount] of [
      ['loan+', 50_000],
      ['loan-', 20_000],
    ] as const)
      await ok(
        await call('POST', '/money/moves', owner, {
          kind,
          account: 'cash',
          amount: som(amount),
          date: '2026-10-11',
          note: 'Займ',
        }),
        MgmtRecurringSaved,
        201,
      );
    const list = (await get('/debts/loans', MgmtEntries)).items;
    expect(list.map((x) => x.sum).sort((a, b) => a - b)).toEqual([-som(20_000), som(50_000)]);
    const debts = await get('/debts?side=out&size=100', MgmtDebtList);
    expect(debts.items.find((x) => x.kind === 'Займы')).toMatchObject({ sum: som(30_000) });
  });

  it('ежедневных и еженедельных — не больше 50, месячные при этом добавляются', async () => {
    await f.t.admin.db.insert(schema.firmRecurring).values(
      Array.from({ length: 50 }, (_, i) => ({
        orgId: f.a.orgId,
        direction: 'out' as const,
        amount: 100,
        categoryId: cat,
        frequency: 'w' as const,
        startDate: '2026-10-20',
        until: '2026-10-21',
        name: `Мелочь ${i}`,
      })),
    );
    const week = plan({ freq: 'w', fromMonth: null, day: null, startDate: '2026-10-20' });
    expect(await refused(await call('POST', '/recurring', owner, week), 409)).toBe(
      'mgmt_plan_often',
    );
    const id = await add({ name: 'Раз в месяц' });
    // Сделать месячный еженедельным — тот же предел.
    const often = { freq: 'w', fromMonth: null, day: null, startDate: '2026-10-20' };
    expect(await refused(await edit(id, often), 409)).toBe('mgmt_plan_often');
  });
});
