import { fixedClock } from '@buhuchet/adapters';
import { dmLinkCodeHash, dmLinkSlugHash, newDmLinkSlug } from '@buhuchet/adapters/secret-box';
import { schema } from '@buhuchet/db';
import { seedAll } from '@buhuchet/db/seed';
import { databaseAvailable } from '@buhuchet/db/testing';
import type { Dash } from '@buhuchet/domain';
import {
  ApiError,
  DmCatalog,
  DmDashData,
  DmLinkForm,
  DmRunResult,
  DmTokenForm,
  DmTokenIssued,
  FirmMain,
  MgmtCalendar,
  MgmtCashReport,
  MgmtContractorList,
  MgmtDebtSummary,
  MgmtMainPlan,
  MgmtPlanReport,
  MgmtProfitReport,
  MgmtStateReport,
  PayCreated,
  PaySheetView,
  PaySummaryReport,
} from '@buhuchet/shared';
import { and, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import {
  apiRequest,
  createStaffFixture,
  signIn,
  TEST_ORIGIN,
  TEST_PASSWORD,
  unzipTexts,
} from '../../testing';

/*
 * Одиннадцать шаблонов «Учёта» в «Витрине» (план «Учёта», п. 2.16): суммы те же, что в самом модуле; кому
 * виден шаблон и зарплата людей; чужая организация; Админка, токен и ссылка — ни одной строки.
 * Сегодня в тестах — 18.10.2026, учёт фирмы ведётся с сентября.
 */

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
type Row = Record<string, string | number | null>;
const som = (n: number) => n * 100;
const CODES = [
  'ma-budget',
  'ma-cash',
  'ma-contractors',
  'ma-debts',
  'ma-main',
  'ma-operations',
  'ma-payments',
  'ma-payroll',
  'ma-payroll-people',
  'ma-profit',
  'ma-state',
];
/** Краткие имена двоих, кому начислена зарплата (есть и внутри полных). */
const PEOPLE = ['acc-a', 'senior-a'];

describe.skipIf(!databaseAvailable())('«Витрина»: шаблоны «Учёта»', () => {
  let f: Fixture;
  /** Владелец видит всё; viewer — деньги фирмы без зарплаты людей; payer — только зарплату; none — ничего. */
  let owner = '';
  let viewer = '';
  let payer = '';
  let none = '';
  let ownerB = '';
  let contractorId = '';
  const ids = new Map<string, string>();

  const ok = async <T>(res: Response, s: { parse: (x: unknown) => T }, status = 200) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return s.parse(await res.json());
  };
  const refused = async (res: Response) =>
    `${res.status} ${ApiError.parse(await res.json()).error.code}`;
  const ma = async <T>(path: string, s: { parse: (x: unknown) => T }, cookie = owner) =>
    ok(await apiRequest(f.app, 'GET', `/api/mgmt${path}`, cookie), s);
  const run = (code: string, cookie: string, params: Record<string, string | null> = {}) =>
    apiRequest(f.app, 'POST', '/api/dm/output/run', cookie, { code, params });
  const rows = async (
    code: string,
    params: Record<string, string | null> = {},
    cookie = owner,
  ): Promise<Row[]> => {
    const r = await ok(await run(code, cookie, params), DmRunResult);
    return r.rows.map((v) => Object.fromEntries(r.columns.map((c, i) => [c.code, v[i]])) as Row);
  };
  const total = (list: readonly Row[], k: string) =>
    list.reduce((a, r) => a + Number(r[k] ?? 0), 0);
  const plus = (list: readonly number[]) => list.reduce((a, x) => a + x, 0);
  const dash = (code: string, cookie: string, params: Record<string, string | null> = {}) =>
    apiRequest(f.app, 'POST', '/api/dm/dash/data', cookie, { code, params });
  const codesFor = async (cookie: string) =>
    (await ok(await apiRequest(f.app, 'GET', '/api/dm/output', cookie), DmCatalog)).items
      .filter((x) => x.module === 'ma')
      .map((x) => x.code)
      .sort();
  const feature = (mgmt: boolean) =>
    f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: { mgmt, fee: true, tasks: true, projects: true } })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));

  beforeAll(async () => {
    f = await createStaffFixture();
    const db = f.t.admin.db;
    await seedAll(db, { update: false, demo: false });
    const orgId = f.a.orgId;
    await feature(true);
    await db
      .update(schema.orgSettings)
      .set({ features: { mgmt: true, fee: true } })
      .where(eq(schema.orgSettings.orgId, f.b.orgId));
    await db
      .update(schema.orgSettings)
      .set({ extApi: true, dashLinks: true })
      .where(eq(schema.orgSettings.orgId, orgId));
    await db.insert(schema.firmSettings).values([
      { orgId, since: '2026-09-01' },
      { orgId: f.b.orgId, since: '2026-09-01' },
    ]);
    const grant = (roleId: string, list: string[]) =>
      db
        .insert(schema.rolePermissions)
        .values(list.map((permissionId) => ({ orgId, roleId, permissionId })))
        .onConflictDoNothing();
    await grant(f.roleIds.senior, ['dmView', 'maView', 'export']);
    await grant(f.roleIds.hr, ['dmView', 'payView']);
    await grant(f.templateRole(f.a, 'acc'), ['dmView']);
    [owner, viewer, payer, none, ownerB] = (await Promise.all(
      ['owner-a', 'senior-a', 'hr-a', 'acc-a', 'owner-b'].map((l) =>
        signIn(f.app, l, TEST_PASSWORD),
      ),
    )) as [string, string, string, string, string];
    for (const t of await db
      .select({ id: schema.dmTemplates.id, code: schema.dmTemplates.code })
      .from(schema.dmTemplates))
      ids.set(t.code, t.id);

    const category = async (name: string, code?: string) =>
      (
        await db
          .insert(schema.firmCategories)
          .values({ orgId, name, ...(code ? { code: code as 'pay' } : {}) })
          .returning({ id: schema.firmCategories.id })
      )[0]!.id;
    const rent = await category('Аренда');
    for (const [n, c] of [
      ['Зарплата', 'pay'],
      ['Стажёрские', 'intern'],
      ['Взносы и налог', 'paytax'],
      ['Бонусы', 'bonus'],
    ] as const)
      await category(n, c);
    const [supplier] = await db
      .insert(schema.firmSuppliers)
      .values({ orgId, name: 'ОсОО «Бизнес-центр»' })
      .returning({ id: schema.firmSuppliers.id });
    const [cp] = await db
      .insert(schema.contractors)
      .values({
        orgId,
        name: 'ОсОО «Ромашка»',
        inn: '01234567890123',
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-07-01',
        feeDay: 15,
        responsibleEmployeeId: f.people['acc-a']!.employeeId,
        paysTo: 'emp',
      })
      .returning({ id: schema.contractors.id });
    contractorId = cp!.id;
    await db.insert(schema.oneOffServices).values({
      orgId,
      contractorId: cp!.id,
      name: 'Восстановление учёта',
      serviceDate: '2026-09-10',
      amount: som(12_000),
    });
    const [bill] = await db
      .insert(schema.firmExpenses)
      .values({
        orgId,
        expenseDate: '2026-09-05',
        categoryId: rent,
        supplierId: supplier!.id,
        month: '2026-09-01',
        amount: som(30_000),
        dueDate: '2026-09-20',
      })
      .returning({ id: schema.firmExpenses.id });
    await db.insert(schema.firmExpensePayments).values([
      {
        orgId,
        expenseId: bill!.id,
        paidOn: '2026-09-15',
        amount: som(10_000),
        accountKind: 'cash' as const,
      },
      {
        orgId,
        expenseId: bill!.id,
        paidOn: '2026-10-06',
        amount: som(5000),
        accountKind: 'cash' as const,
      },
    ]);
    await db
      .insert(schema.firmAccountOpenings)
      .values({ orgId, accountKind: 'cash', balance: som(500_000) });
    await db
      .insert(schema.firmPlan)
      .values({ orgId, categoryId: rent, month: '2026-09-01', amount: som(25_000) });

    // Зарплата: оклады двоих, утверждённый документ сентября и выплата одному.
    const pay = (method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown) =>
      apiRequest(f.app, method, `/api/mgmt/pay${path}`, owner, body);
    for (const [login, salary] of [
      ['acc-a', 60_000],
      ['senior-a', 90_000],
    ] as const)
      expect(
        (
          await pay('PUT', `/people/${f.people[login]!.employeeId}/terms`, {
            kind: 'td',
            post: 'Бухгалтер',
            hired: '2026-01-10',
            from: null,
            rate: 1,
            extraDeduction: 0,
            noAvg: false,
            methods: { salary: { v: som(salary) } },
            trialUntil: null,
            contractNumber: '',
            contractDate: null,
            hire: false,
            seen: null,
          })
        ).status,
      ).toBe(200);
    const made = await ok(await pay('POST', '/sheets', {}), PayCreated, 201);
    const sheet = await ok(await pay('GET', `/sheets/${made.id}`), PaySheetView);
    expect(sheet.month).toBe('2026-09');
    expect(
      (
        await pay('POST', `/sheets/${sheet.id}/approve`, {
          version: sheet.version,
          print: sheet.print,
        })
      ).status,
    ).toBe(200);
    await db.insert(schema.payOuts).values({
      orgId,
      employeeId: f.people['acc-a']!.employeeId,
      kind: 'adv',
      month: '2026-09-01',
      paidOn: '2026-10-05',
      amount: som(20_000),
      accountKind: 'cash',
    });
  });
  afterAll(async () => {
    await f?.t.drop();
  });

  it('«Главное», «Операции» и «Движение денег» — те же суммы, что в модуле', async () => {
    const main = await ma('/money/main?months=6', FirmMain);
    const plan = await ma('/main-plan', MgmtMainPlan);
    const got = await rows('ma-main', { year: '2026' });
    expect(got[0]).toMatchObject({
      money: main.money,
      wait: plan.wait,
      must: plan.must,
      clients: main.clients.org + main.clients.staff,
    });
    expect(got.filter((r) => r.month).map((r) => [r.month, r.in, r.out])).toEqual(
      main.months.map((m) => [m.month, m.income, m.expense]),
    );
    expect(total(got, 'balance')).toBe(main.money);
    expect(plan.must).toBeGreaterThan(0);
    expect(main.money).toBe(som(465_000));

    const ops = await rows('ma-operations', { year: '2026', month: null });
    expect([total(ops, 'in'), total(ops, 'out'), total(ops, 'net')]).toEqual([
      0,
      som(35_000),
      -som(35_000),
    ]);
    expect(await rows('ma-operations', { year: '2026', month: '09' })).toHaveLength(1);

    const cash = await ma('/reports/cash?year=2026', MgmtCashReport);
    const moved = await rows('ma-cash', { year: '2026', month: null });
    const sum = (l: typeof cash.income) => plus(l.flatMap((x) => x.values));
    expect(['start', 'in', 'out', 'end'].map((k) => total(moved, k))).toEqual([
      cash.start[0],
      sum(cash.income),
      sum(cash.expenses),
      cash.end.at(-1),
    ]);
    const october = await rows('ma-cash', { year: '2026', month: '10' });
    expect([total(october, 'start'), total(october, 'end')]).toEqual([cash.start[1], cash.end[1]]);
    expect(october.filter((r) => r.month).map((r) => r.balance)).toContain(som(465_000));
  });

  it('«Прибыль», «Что есть и что должны», «Долги», «План расходов» — те же суммы', async () => {
    const rep = await ma('/reports/profit?year=2026', MgmtProfitReport);
    const got = await rows('ma-profit', { year: '2026', month: null });
    expect(['in', 'out', 'net'].map((k) => total(got, k))).toEqual(
      [rep.inc, rep.exp, rep.net].map(plus),
    );
    const september = await rows('ma-profit', { year: '2026', month: '09' });
    expect(total(september, 'net')).toBe(rep.net[0]);
    expect(rep.exp[0]).toBeGreaterThan(som(180_000));

    const state = await ma('/reports/state', MgmtStateReport);
    const has = await rows('ma-state');
    expect(['has', 'owe', 'net'].map((k) => total(has, k))).toEqual([
      state.hasTotal,
      state.oweTotal,
      state.net,
    ]);

    const debts = await ma('/debts/summary', MgmtDebtSummary);
    const list = await rows('ma-debts');
    expect(['in', 'in_late', 'out', 'out_late'].map((k) => total(list, k))).toEqual([
      debts.in.sum,
      debts.in.overdue,
      debts.out.sum,
      debts.out.overdue,
    ]);
    expect(list.map((r) => r.who)).toEqual(
      expect.arrayContaining(['ОсОО «Ромашка»', 'Сотрудник acc-a']),
    );

    const plan = await ma('/reports/plan?year=2026&month=09', MgmtPlanReport);
    const budget = await rows('ma-budget', { year: '2026', month: '09' });
    expect(budget).toHaveLength(plan.rows.filter((x) => x.plan || x.fact).length);
    expect(budget.find((r) => r.item === 'Аренда')).toEqual({
      item: 'Аренда',
      plan: som(25_000),
      fact: som(30_000),
      left: 0,
      over: som(5000),
    });
  });

  it('«Платежи по датам»: суммы месяца и остаток последнего дня — как в «Платёжном календаре»', async () => {
    const cal = await ma('/calendar?month=2026-10', MgmtCalendar);
    const october = cal.year.months[9]!;
    const got = await rows('ma-payments', { year: '2026', month: '10' });
    expect([total(got, 'in'), total(got, 'out')]).toEqual([october.in, october.out]);
    const days = got.filter((r) => r.balance !== null);
    expect(days).toHaveLength(31);
    expect(days.at(-1)).toMatchObject({ date: '2026-10-31', balance: october.end });
    expect(days[3]).toMatchObject({ date: '2026-10-04', balance: som(490_000) });
    expect(days[4]).toMatchObject({ date: '2026-10-05', balance: som(470_000) });
    const september = await rows('ma-payments', { year: '2026', month: '09' });
    expect(total(september, 'out_late')).toBe(som(15_000));
    // Без параметров — текущий месяц.
    expect(await rows('ma-payments')).toEqual(got);
  });

  it('зарплата: итоги и по сотрудникам — как «Свод» вкладки «Зарплата»', async () => {
    const all = await ma('/pay/reports/summary?from=2026-09&to=2026-10', PaySummaryReport);
    const got = await rows('ma-payroll', { year: '2026', month: null });
    expect(got.map((r) => r.month)).toEqual(['2026-09', '2026-10']);
    expect(['gross', 'held', 'paid', 'cost'].map((k) => total(got, k))).toEqual([
      all.total.gross,
      all.total.held,
      all.total.paid,
      all.total.cost,
    ]);
    expect(all.total.gross).toBe(som(150_000));
    expect(total(got, 'firm')).toBe(all.total.cost - all.total.gross);

    const people = await rows('ma-payroll-people', { year: '2026', month: null });
    expect(people.map((r) => [r.name, r.before, r.gross, r.held, r.after]).sort()).toEqual(
      all.rows.map((r) => [r.name, r.before, r.gross, r.held, r.after]).sort(),
    );
    expect(people.map((r) => [r.advance, r.salary]).sort()).toEqual(
      [
        [0, 0],
        [som(20_000), 0],
      ].sort(),
    );
  });

  it('«Прибыль по контрагентам»: стоимость работы и прибыль — только с «Видеть зарплату всех»', async () => {
    const list = await ma('/reports/contractors?year=2026&month=09', MgmtContractorList);
    const got = await rows('ma-contractors', { year: '2026', month: '09' });
    expect(got).toEqual(
      list.items.map(({ name, responsible, income, work, net, percent }) => ({
        name,
        responsible: responsible || null,
        income,
        work,
        net,
        percent,
      })),
    );
    expect(got[0]!.work).toBeGreaterThan(0);
    const mine = await rows('ma-contractors', { year: '2026', month: '09' }, viewer);
    expect(mine).toEqual(
      got.map(({ name, responsible, income }) => ({ name, responsible, income })),
    );
  });

  it('ответственный — на конец месяца: до первой записи журнала прежний или нынешний, дальше по журналу', async () => {
    const log = schema.contractorResponsibleLog;
    const db = f.t.admin.db;
    const who = async (month: string) =>
      (await rows('ma-contractors', { year: '2026', month }))[0]!.responsible;
    const was = await db.select().from(log).where(eq(log.contractorId, contractorId));
    const [a, b] = ['acc-a', 'senior-a'].map((l) => f.people[l]!.employeeId) as [string, string];
    const put = async (list: [string, string, string | null][]) => {
      await db.delete(log).where(eq(log.contractorId, contractorId));
      await db.insert(log).values(
        list.map(([fromDate, employeeId, previousEmployeeId]) => ({
          orgId: f.a.orgId,
          contractorId,
          fromDate,
          employeeId,
          previousEmployeeId,
        })),
      );
    };
    try {
      // Карточка создана позже месяца, прежнего нет — нынешний ответственный.
      expect(await who('09')).toBe('acc-a');
      await put([['2026-10-01', b, a]]);
      expect(await who('09')).toBe('acc-a');
      await put([
        ['2026-08-01', a, null],
        ['2026-09-30', b, a],
      ]);
      expect(await who('09')).toBe('senior-a');
      await put([
        ['2026-08-01', b, null],
        ['2026-10-01', a, b],
      ]);
      expect(await who('09')).toBe('senior-a');
    } finally {
      await db.delete(log).where(eq(log.contractorId, contractorId));
      await db.insert(log).values(was);
    }
  });

  it('январь следующего года: прошлый год — как в модуле, будущий месяц — как в календаре, дальше предела плана строк нет', async () => {
    const app = createApp({ ...f.deps, clock: fixedClock('2027-01-02T03:00:00Z') });
    const cookie = await signIn(app, 'owner-a', TEST_PASSWORD);
    const get = async <T>(path: string, s: { parse: (x: unknown) => T }) =>
      ok(await apiRequest(app, 'GET', `/api/mgmt${path}`, cookie), s);
    const list = async (code: string, params: Record<string, string | null>) => {
      const r = await ok(
        await apiRequest(app, 'POST', '/api/dm/output/run', cookie, { code, params }),
        DmRunResult,
      );
      return r.rows.map((v) => Object.fromEntries(r.columns.map((c, i) => [c.code, v[i]])) as Row);
    };
    const main = await get('/money/main?months=12', FirmMain);
    for (const year of ['2026', '2027']) {
      const got = await list('ma-main', { year });
      expect(got.filter((r) => r.month).map((r) => [r.month, r.in, r.out])).toEqual(
        main.months
          .filter((m) => m.month.startsWith(year))
          .map((m) => [m.month, m.income, m.expense]),
      );
      const rep = await get(`/reports/profit?year=${year}`, MgmtProfitReport);
      expect(total(await list('ma-profit', { year, month: null }), 'net')).toBe(plus(rep.net));
      const cash = await get(`/reports/cash?year=${year}`, MgmtCashReport);
      expect(total(await list('ma-cash', { year, month: null }), 'end')).toBe(cash.end.at(-1));
    }
    const cal = await get('/calendar?month=2027-02', MgmtCalendar);
    const february = await list('ma-payments', { year: '2027', month: '02' });
    expect([total(february, 'in'), total(february, 'out')]).toEqual([
      cal.year.months[1]!.in,
      cal.year.months[1]!.out,
    ]);
    expect(february.at(-1)).toMatchObject({
      date: '2027-02-28',
      balance: cal.year.months[1]!.end,
    });
    expect((await list('ma-payments', { year: '2029', month: '12' })).length).toBeGreaterThan(0);
    for (const year of ['2030', '2100'])
      expect(await list('ma-payments', { year, month: null })).toEqual([]);
  });

  it('кому какие шаблоны видны; закрытый не открывается и по адресу', async () => {
    const PAY = 'ma-payroll-people';
    expect(await codesFor(owner)).toEqual(CODES);
    expect(await codesFor(viewer)).toEqual(CODES.filter((c) => c !== PAY));
    expect(await codesFor(payer)).toEqual([PAY]);
    expect(await codesFor(none)).toEqual([]);
    for (const [cookie, code] of [
      [viewer, PAY],
      [payer, 'ma-payroll'],
      ...CODES.map((c) => [none, c]),
    ] as [string, string][]) {
      expect(await refused(await run(code, cookie))).toBe('404 dm_template_not_found');
      expect(await refused(await dash(code, cookie))).toBe('404 dm_template_not_found');
    }
    expect((await rows(PAY, {}, payer)).length).toBe(2);
  });

  it('право у шаблона сняли в Админке — деньги фирмы и зарплата всё равно закрыты', async () => {
    const t = schema.dmTemplates;
    const right = (value: string | null) =>
      f.t.admin.db.update(t).set({ needPermission: value }).where(eq(t.code, 'ma-payroll-people'));
    try {
      await right(null);
      expect(await codesFor(none)).toEqual([]);
      // Деньги фирмы видит — шаблон в списке есть, но строк без «Видеть зарплату всех» нет.
      expect(await rows('ma-payroll-people', {}, viewer)).toEqual([]);
      await right('cpView');
      expect(await codesFor(none)).toEqual([]);
    } finally {
      await right('payView');
    }
  });

  it('без «Видеть зарплату всех» фамилий и выплат по людям нет ни в одном шаблоне', async () => {
    for (const code of CODES.filter((c) => c !== 'ma-payroll-people')) {
      // Ответственный за контрагента — не зарплата: его имя видно и в самом модуле.
      const list = (await rows(code, {}, viewer)).map(({ responsible: _, ...r }) => r);
      for (const name of PEOPLE) expect(JSON.stringify(list), code).not.toContain(name);
    }
    expect(JSON.stringify(await rows('ma-operations', { year: '2026' }))).toContain(PEOPLE[0]);
    // Зарплата в «Платежах» у обоих есть и суммы одинаковые: без права — без имени.
    const all = await rows('ma-payments', { year: '2026' });
    const mine = await rows('ma-payments', { year: '2026' }, viewer);
    expect(total(mine, 'out')).toBe(total(all, 'out'));
    expect(all.filter((r) => r.kind === 'Зарплата').length).toBeGreaterThan(0);
    expect(mine.filter((r) => r.kind === 'Зарплата').length).toBeGreaterThan(0);
  });

  it('дашборд: есть у всех 11, общая память не смешивает ответы с зарплатой и без неё', async () => {
    const year = { year: '2026' };
    for (const code of CODES) {
      const d = await ok(await dash(code, owner, {}), DmDashData);
      expect((d.dash!.body as Dash).pages[0]!.items.length, code).toBeGreaterThanOrEqual(6);
    }
    const full = await ok(await dash('ma-contractors', owner, year), DmDashData);
    const short = await ok(await dash('ma-contractors', viewer, year), DmDashData);
    expect(full.columns.map((c) => c.code)).toContain('work');
    expect(short.columns.map((c) => c.code)).toEqual(['name', 'responsible', 'income']);
    const items = (short.dash!.body as Dash).pages[0]!.items;
    expect(JSON.stringify(short.dash)).not.toMatch(/"(work|net|percent)"/);
    expect(items.map((x) => [x.ttl, x.w])).toEqual([
      ['Доход', 12],
      ['Больше всего дохода', 12],
      ['По контрагентам', 12],
    ]);
    // «Операции»: столбцы одинаковые, а имя в строке — только с правом.
    const named = await ok(await dash('ma-operations', owner, year), DmDashData);
    const plain = await ok(await dash('ma-operations', viewer, year), DmDashData);
    expect(JSON.stringify(named.rows)).toContain(PEOPLE[0]);
    expect(plain.cached).toBe(false);
    expect(JSON.stringify(plain.rows)).not.toContain(PEOPLE[0]);
  });

  it('своё представление без «Видеть зарплату всех»: вид по умолчанию не сохраняется, закрытое поле — отказ', async () => {
    const view = (cookie: string, body: unknown, number: number) =>
      apiRequest(f.app, 'PUT', '/api/dm/dash/view', cookie, {
        code: 'ma-contractors',
        body,
        number,
      });
    const full = await ok(await dash('ma-contractors', owner), DmDashData);
    const short = await ok(await dash('ma-contractors', viewer), DmDashData);
    const n = short.dash!.number;
    const saved = () =>
      f.t.admin.db
        .select()
        .from(schema.dmDashViews)
        .where(eq(schema.dmDashViews.templateId, ids.get('ma-contractors')!));
    expect((await view(viewer, short.dash!.body, n)).status).toBe(200);
    expect((await saved()).filter((x) => x.body)).toEqual([]);
    expect(await refused(await view(viewer, full.dash!.body, n))).toBe('400 dm_dash_bad');

    // Вид сохранён с правом, потом право сняли: полей зарплаты в нём больше нет.
    const pay = { orgId: f.a.orgId, roleId: f.roleIds.senior, permissionId: 'payView' };
    const own = structuredClone(full.dash!.body as Dash);
    own.pages[0]!.n = 'Мой вид';
    await f.t.admin.db.insert(schema.rolePermissions).values(pay);
    try {
      expect((await view(viewer, own, n)).status).toBe(200);
    } finally {
      await f.t.admin.db
        .delete(schema.rolePermissions)
        .where(
          and(
            eq(schema.rolePermissions.roleId, pay.roleId),
            eq(schema.rolePermissions.permissionId, 'payView'),
          ),
        );
    }
    const after = await ok(await dash('ma-contractors', viewer), DmDashData);
    expect(JSON.stringify(after)).toContain('Мой вид');
    expect(JSON.stringify(after)).not.toMatch(/"(work|net|percent)"/);
    await f.t.admin.db
      .delete(schema.dmDashViews)
      .where(eq(schema.dmDashViews.templateId, ids.get('ma-contractors')!));
  });

  it('чужая организация не видна', async () => {
    for (const code of CODES) {
      const text = JSON.stringify(await rows(code, {}, ownerB));
      expect(text, code).not.toMatch(/Ромашка|Бизнес-центр|Сотрудник/);
      expect(total(await rows(code, {}, ownerB), 'money'), code).toBe(0);
    }
  });

  it('«Управленческий учёт» выключен — шаблонов нет', async () => {
    await feature(false);
    try {
      expect(await codesFor(owner)).toEqual([]);
      expect(await refused(await run('ma-main', owner))).toBe('404 dm_template_not_found');
    } finally {
      await feature(true);
    }
  });

  it('Админка «глазами организации»: шаблон работает, но сумм фирмы нет', async () => {
    const admin = await signIn(f.app, 'platform-admin', TEST_PASSWORD);
    for (const code of CODES) {
      const r = await ok(
        await apiRequest(f.app, 'POST', '/api/admin/dm/output/run', admin, {
          code,
          params: {},
          orgId: f.a.orgId,
        }),
        DmRunResult,
      );
      expect(r.rows, code).toEqual([]);
      expect(r.columns.length, code).toBeGreaterThan(3);
    }
  });

  it('внешний доступ: токена к «Учёту» не выпустить, а выданный раньше к нему не подходит', async () => {
    const form = await ok(
      await apiRequest(f.app, 'GET', '/api/dm/tokens/form', owner),
      DmTokenForm,
    );
    expect(form.templates.filter((t) => t.code.startsWith('ma-'))).toEqual([]);
    const issue = (code: string) =>
      apiRequest(f.app, 'POST', '/api/dm/tokens', owner, {
        templateId: ids.get(code),
        name: `Токен ${code}`,
        term: 30,
      });
    expect(await refused(await issue('ma-main'))).toBe('400 dm_token_template');
    const old = await ok(await issue('contractors'), DmTokenIssued, 201);
    await f.t.admin.db
      .update(schema.dmTokens)
      .set({ templateId: ids.get('ma-main')! })
      .where(eq(schema.dmTokens.id, old.item.id));
    const res = await f.app.request('/api/ext/v1/ma-main', {
      headers: { authorization: `Bearer ${old.token}`, 'x-forwarded-for': '198.51.100.7' },
    });
    expect(await refused(res)).toBe('403 dm_ext_stopped');
  });

  it('ссылка с кодом: к «Учёту» не создаётся, а созданная в обход показывает «временно не работает»', async () => {
    const form = await ok(await apiRequest(f.app, 'GET', '/api/dm/links/form', owner), DmLinkForm);
    expect(form.templates.length).toBeGreaterThan(0);
    expect(form.templates.filter((t) => t.code.startsWith('ma-'))).toEqual([]);
    const made = await apiRequest(f.app, 'POST', '/api/dm/links', owner, {
      templateId: ids.get('ma-main'),
      name: 'Для банка',
      term: 30,
      contractorId: null,
      params: null,
      code: '34df',
      notify: false,
    });
    expect(await refused(made)).toBe('400 dm_link_template');
    const slug = newDmLinkSlug();
    await f.t.admin.db.insert(schema.dmLinks).values({
      orgId: f.a.orgId,
      templateId: ids.get('ma-main')!,
      name: 'Для банка',
      term: 30,
      till: '2099-01-10',
      slugHash: dmLinkSlugHash(slug),
      slugEnc: 'v1.x',
      codeHash: dmLinkCodeHash(slug, '34df'),
      codeEnc: 'v1.y',
      createdBy: f.a.ownerUserId,
    });
    const call = (path: string, body: unknown, cookie = '') =>
      f.app.request(`/api/d/${slug}${path}`, {
        method: 'POST',
        headers: {
          origin: TEST_ORIGIN,
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.9, 10.0.0.1',
          cookie,
        },
        body: JSON.stringify(body),
      });
    const entered = await call('/code', { code: '34df', name: 'Айбек' });
    expect(entered.status, await entered.clone().text()).toBe(200);
    const cookie = (entered.headers.get('set-cookie') ?? '').split(';')[0]!;
    expect(await refused(await call('/data', {}, cookie))).toBe('409 dm_link_paused');
  });

  it('«В Excel»: те же права; выгрузка — в «Истории»', async () => {
    const file = (code: string, cookie: string, cols: string) =>
      apiRequest(f.app, 'POST', '/api/dm/output/export', cookie, {
        code,
        params: {},
        list: { cols },
      });
    const res = await file('ma-contractors', viewer, 'name,income');
    expect(res.status, await res.clone().text()).toBe(200);
    const text = Object.values(unzipTexts(new Uint8Array(await res.arrayBuffer()))).join('');
    expect(text).toContain('Ромашка');
    expect(text).not.toContain('Стоимость работы');
    expect((await file('ma-contractors', viewer, 'name,work')).status).toBe(400);
    expect(await refused(await file('ma-payroll-people', viewer, 'name'))).toBe(
      '404 dm_template_not_found',
    );
    expect((await file('contractors', viewer, 'cp')).status).toBe(200);
    const log = await f.t.admin.db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.orgId, f.a.orgId),
          like(schema.auditLog.reason, 'Шаблон витрины данных%выгружен%'),
        ),
      );
    // Одна строка: отказ из-за закрытого столбца и обычный шаблон в «Историю» не пишутся.
    expect(log.map((x) => x.reason)).toEqual([
      'Шаблон витрины данных «Прибыль по контрагентам» выгружен в Excel',
    ]);
  });
});
