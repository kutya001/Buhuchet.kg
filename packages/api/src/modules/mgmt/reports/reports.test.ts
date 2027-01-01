import { MONTH_TOTAL_KEYS, type MonthTotals } from '@buhuchet/domain';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  ListValues,
  MgmtCalendar,
  MgmtCashReport,
  MgmtContractorList,
  MgmtContractorSummary,
  MgmtDebtList,
  MgmtDebtSummary,
  MgmtEntries,
  MgmtMainPlan,
  MgmtPlanFact,
  MgmtPlanFactList,
  MgmtPlanReport,
  MgmtProfitReport,
  MgmtRecurringForm,
  MgmtRecurringList,
  MgmtRecurringSaved,
  MgmtReportInfo,
  MgmtStateReport,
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

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
const som = (n: number) => n * 100;
const MISSING = '00000000-0000-4000-8000-0000000000ff';

// Сегодня в тестах — 18.10.2026 (`createTestDeps`), учёт фирмы ведётся с сентября.
describe.skipIf(!databaseAvailable())('«Учёт»: календарь, долги, отчёты — методы API', () => {
  let f: Fixture;
  let owner = '';
  /** Видит деньги фирмы, но не зарплату по именам и ничего не меняет. */
  let viewer = '';
  /** Без прав «Учёта». */
  let acc = '';
  let ownerB = '';
  let cat = '';
  let supplier = '';
  let contractor = '';

  const call = (method: 'GET' | 'POST' | 'PUT', path: string, cookie: string, body?: unknown) =>
    apiRequest(f.app, method, `/api/mgmt${path}`, cookie, body);
  const ok = async <T>(res: Response, parse: (x: unknown) => T, status = 200) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return parse(await res.json());
  };
  const get = async <T>(cookie: string, path: string, s: { parse: (x: unknown) => T }) =>
    ok(await call('GET', path, cookie), (x) => s.parse(x));
  const refused = async (res: Response, status: number) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return ApiError.parse(await res.json()).error.code;
  };
  const rent = (over: Record<string, unknown> = {}) => ({
    dir: 'out',
    amount: som(40_000),
    categoryId: cat,
    supplierId: supplier,
    freq: 'm',
    fromMonth: '2026-10',
    day: 25,
    name: 'Аренда офиса',
    ...over,
  });
  const add = async (over: Record<string, unknown> = {}) =>
    (
      await ok(
        await call('POST', '/recurring', owner, rent(over)),
        (x) => MgmtRecurringSaved.parse(x),
        201,
      )
    ).id;
  const versionOf = async (id: string) =>
    (await get(owner, `/recurring/form?id=${id}`, MgmtRecurringForm)).card!.version;

  beforeAll(async () => {
    f = await createStaffFixture();
    const db = f.t.admin.db;
    await seedAllPlatformDictionaries(db);
    const on = { mgmt: true, fee: true, tasks: true, projects: true };
    for (const o of [f.a, f.b]) {
      await db
        .update(schema.orgSettings)
        .set({ features: on })
        .where(eq(schema.orgSettings.orgId, o.orgId));
      await db.insert(schema.firmSettings).values({ orgId: o.orgId, since: '2026-09-01' });
    }
    await db
      .insert(schema.rolePermissions)
      .values(
        ['maView', 'export'].map((permissionId) => ({
          orgId: f.a.orgId,
          roleId: f.roleIds.senior,
          permissionId,
        })),
      )
      .onConflictDoNothing();
    [owner, viewer, acc, ownerB] = (await Promise.all(
      ['owner-a', 'senior-a', 'acc-a', 'owner-b'].map((l) => signIn(f.app, l, TEST_PASSWORD)),
    )) as [string, string, string, string];

    const orgId = f.a.orgId;
    const [c] = await db
      .insert(schema.firmCategories)
      .values({ orgId, name: 'Аренда' })
      .returning({ id: schema.firmCategories.id });
    cat = c!.id;
    await db.insert(schema.firmCategories).values([
      { orgId, name: 'Зарплата', code: 'pay' },
      { orgId, name: 'Стажёрские', code: 'intern' },
      { orgId, name: 'Взносы и налог', code: 'paytax' },
      { orgId, name: 'Бонусы', code: 'bonus' },
    ]);
    const [s] = await db
      .insert(schema.firmSuppliers)
      .values({ orgId, name: 'ОсОО «Бизнес-центр»', phone: '+996555112233' })
      .returning({ id: schema.firmSuppliers.id });
    supplier = s!.id;
    const [k] = await db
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
    contractor = k!.id;
    await db.insert(schema.oneOffServices).values({
      orgId,
      contractorId: contractor,
      name: 'Восстановление учёта',
      serviceDate: '2026-09-10',
      amount: som(12_000),
    });
    // Счёт поставщика: сентябрь, срок прошёл, оплачена половина наличными.
    const [e] = await db
      .insert(schema.firmExpenses)
      .values({
        orgId,
        expenseDate: '2026-09-05',
        categoryId: cat,
        supplierId: supplier,
        month: '2026-09-01',
        amount: som(30_000),
        dueDate: '2026-09-20',
      })
      .returning({ id: schema.firmExpenses.id });
    await db.insert(schema.firmExpensePayments).values({
      orgId,
      expenseId: e!.id,
      paidOn: '2026-09-15',
      amount: som(10_000),
      accountKind: 'cash',
    });
    await db.insert(schema.firmAccountOpenings).values({
      orgId,
      accountKind: 'cash',
      balance: som(50_000),
    });
  });
  afterAll(async () => {
    await f?.t.drop();
  });

  it('без «Видеть деньги и отчёты фирмы» — 403, без входа — 401', async () => {
    for (const path of ['/calendar', '/debts/summary', '/reports/info', '/recurring', '/main-plan'])
      expect(await refused(await call('GET', path, acc), 403), path).toBe('forbidden');
    expect((await f.app.request('/api/mgmt/calendar')).status).toBe(401);
  });

  it('с одним просмотром менять нельзя', async () => {
    expect(await refused(await call('POST', '/recurring', viewer, rent()), 403)).toBe('forbidden');
    expect(
      await refused(
        await call('PUT', '/reports/plan', viewer, { month: '2026-10', stamp: '0.0', rows: [] }),
        403,
      ),
    ).toBe('forbidden');
  });

  it('функция «Управленческий учёт» выключена — 403', async () => {
    const set = (mgmt: boolean) =>
      f.t.admin.db
        .update(schema.orgSettings)
        .set({ features: { mgmt, fee: true, tasks: true, projects: true } })
        .where(eq(schema.orgSettings.orgId, f.b.orgId));
    await set(false);
    expect(await refused(await call('GET', '/calendar', ownerB), 403)).toBe('mgmt_off');
    await set(true);
  });

  it('«Отчёты»: месяцы учёта, прибыль и движение денег сходятся', async () => {
    const info = await get(owner, '/reports/info', MgmtReportInfo);
    expect([...info.months].sort()).toEqual(['2026-09', '2026-10']);
    const p = await get(viewer, '/reports/profit?year=2026', MgmtProfitReport);
    const sep = p.months.indexOf('2026-09');
    expect(p.inc[sep]).toBe(som(12_000));
    expect(p.exp[sep]).toBe(som(30_000));
    expect(p.net[sep]).toBe(-som(18_000));
    // «Почему прибыль не равна деньгам»: прибыль и причины дают движение денег.
    for (const n of p.months.keys())
      expect(p.net[n]! + p.gap.reduce((a, g) => a + g.values[n]!, 0)).toBe(p.cash[n]);
    const c = await get(viewer, '/reports/cash?year=2026', MgmtCashReport);
    const i = c.months.indexOf('2026-09');
    expect([c.start[i], c.end[i]]).toEqual([som(50_000), som(40_000)]);
    const line = p.expenses.find((x) => x.name === 'Аренда')!;
    const entries = await get(
      viewer,
      `/reports/entries?report=profit&side=out&key=${line.key}&year=2026&month=09`,
      MgmtEntries,
    );
    expect(entries.items.map((x) => x.sum)).toEqual([som(30_000)]);
    const cash = c.expenses.find((x) => x.values[i] === som(10_000))!;
    const moved = await get(
      viewer,
      `/reports/entries?report=cash&side=out&key=${encodeURIComponent(cash.key)}&year=2026`,
      MgmtEntries,
    );
    expect(moved.items).toMatchObject([{ sum: -som(10_000), date: '2026-09-15' }]);
  });

  it('«Что есть и что должны» и «Долги» берут одни и те же суммы', async () => {
    const state = await get(viewer, '/reports/state', MgmtStateReport);
    const debts = await get(viewer, '/debts/summary', MgmtDebtSummary);
    expect(state.accounts.find((a) => a.key === 'cash')?.sum).toBe(som(40_000));
    expect(debts.in.sum).toBe(som(12_000));
    expect(debts.out).toMatchObject({ sum: som(20_000), overdue: som(20_000), people: 1 });
    expect(state.net).toBe(som(40_000) + debts.in.sum - debts.out.sum);
    const list = await get(viewer, '/debts?side=out&sort=sum.desc&size=25', MgmtDebtList);
    expect(list.total).toBe(1);
    expect(list.items[0]).toMatchObject({
      who: 'ОсОО «Бизнес-центр»',
      sum: som(20_000),
      extra: { s_ph: '+996555112233' },
    });
    // Реквизиты контрагента — только тому, кто видит его карточку; имя и долг видят все с «Учётом».
    const romashka = async (cookie: string) =>
      (await get(cookie, '/debts?side=in&size=25', MgmtDebtList)).items.find((x) =>
        x.who.includes('Ромашка'),
      )!.extra;
    expect((await romashka(owner)).c_inn).toBe('01234567890123');
    const role = and(
      eq(schema.rolePermissions.roleId, f.roleIds.senior),
      eq(schema.rolePermissions.permissionId, 'cpView'),
    );
    const had = await f.t.admin.db.delete(schema.rolePermissions).where(role).returning();
    expect((await romashka(viewer)).c_inn).toBeFalsy();
    if (had.length) await f.t.admin.db.insert(schema.rolePermissions).values(had);

    const kinds = await get(viewer, '/debts/values?side=in&col=kind', ListValues);
    expect(JSON.stringify(kinds)).toContain('Разовые услуги');
    expect(await refused(await call('GET', '/debts?sort=secret.asc', viewer), 400)).toBeTruthy();
  });

  it('«По контрагентам»: стоимость работы — только с «Видеть зарплату всех»', async () => {
    const q = 'year=2026&month=09';
    const own = await get(owner, `/reports/contractors?${q}`, MgmtContractorList);
    expect(own.items[0]).toMatchObject({ name: 'ОсОО «Ромашка»', income: som(12_000), work: 0 });
    const seen = await get(viewer, `/reports/contractors?${q}`, MgmtContractorList);
    expect(seen.items[0]).toMatchObject({ income: som(12_000), work: null, net: null });
    expect(
      (await get(viewer, `/reports/contractors/summary?${q}`, MgmtContractorSummary)).work,
    ).toBe(null);
    // Столбца нет совсем: по нему нельзя ни сортировать, ни выгрузить.
    expect(
      await refused(await call('GET', `/reports/contractors?${q}&sort=work.asc`, viewer), 400),
    ).toBeTruthy();
    expect(
      await refused(
        await call('GET', `/reports/contractors/export?${q}&cols=name,work`, viewer),
        400,
      ),
    ).toBeTruthy();
  });

  it('плановый платёж: добавить, увидеть в календаре, пропустить, вернуть, изменить, удалить', async () => {
    const id = await add();
    const cal = () => get(owner, '/calendar?month=2026-10', MgmtCalendar);
    const mine = async () => (await cal()).rows.find((r) => r.recurring?.id === id)!;
    expect(await mine()).toMatchObject({
      date: '2026-10-25',
      dir: 'out',
      title: 'Аренда офиса',
      sum: som(40_000),
      status: 'to_pay',
      open: true,
      pay: { kind: 'recurring', categoryId: cat, supplierId: supplier },
    });
    const main = await get(viewer, '/main-plan', MgmtMainPlan);
    expect(main.rows.some((r) => r.recurring?.id === id)).toBe(true);
    expect(main.canEdit).toBe(false);

    const { key, version } = (await mine()).recurring!;
    const skip = (body: Record<string, unknown>) =>
      call('POST', `/recurring/${id}/skip`, owner, body);
    await ok(await skip({ key, version }), (x) => MgmtRecurringSaved.parse(x));
    expect((await mine()).status).toBe('skipped');
    // Чужая вкладка держит прежнюю версию — отказ, а не тихая запись.
    expect(await refused(await skip({ key, version, back: true }), 409)).toBe('record_changed');
    await ok(await skip({ key, version: await versionOf(id), back: true }), (x) =>
      MgmtRecurringSaved.parse(x),
    );
    expect((await mine()).status).toBe('to_pay');
    expect(await refused(await skip({ key: '2026-09', version: await versionOf(id) }), 400)).toBe(
      'mgmt_plan_time',
    );

    const edit = await ok(
      await call('PUT', `/recurring/${id}`, owner, {
        ...rent({ amount: som(45_000), fromMonth: '2026-11' }),
        active: true,
        version: await versionOf(id),
      }),
      (x) => MgmtRecurringSaved.parse(x),
    );
    expect((await mine()).sum).toBe(som(40_000));
    const nov = await get(owner, '/calendar?month=2026-11', MgmtCalendar);
    expect(nov.rows.find((r) => r.recurring?.id === edit.id)?.sum).toBe(som(45_000));

    const list = await get(owner, '/recurring', MgmtRecurringList);
    for (const x of list.items.filter((r) => r.name === 'Аренда офиса'))
      await ok(
        await call('POST', `/recurring/${x.id}/delete`, owner, {
          version: await versionOf(x.id),
          reason: 'Съехали',
        }),
        (y) => MgmtRecurringSaved.parse(y),
      );
    expect((await get(owner, '/recurring', MgmtRecurringList)).items).toEqual([]);
    const history = await f.t.admin.db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entity, 'firm_recurring'), eq(schema.auditLog.entityId, id)));
    expect(history.map((h) => h.action)).toEqual(
      expect.arrayContaining(['create', 'update', 'delete']),
    );
  });

  it('повтор запроса с тем же ключом не добавляет второй платёж', async () => {
    const requestKey = '11111111-1111-4111-8111-111111111111';
    const a = await add({ name: 'Связь', requestKey });
    expect(await add({ name: 'Связь', requestKey })).toBe(a);
    expect(
      await refused(
        await call('POST', '/recurring', owner, rent({ name: 'Связь', amount: 1, requestKey })),
        409,
      ),
    ).toBeTruthy();
  });

  it('неверные поля и чужие записи — отказ', async () => {
    const post = (over: Record<string, unknown>) => call('POST', '/recurring', owner, rent(over));
    expect(await refused(await post({ amount: 0 }), 400)).toBe('mgmt_plan_amount_required');
    expect(await refused(await post({ day: 32 }), 400)).toBe('mgmt_plan_day_range');
    expect(await refused(await post({ categoryId: MISSING }), 400)).toBe('mgmt_plan_category');
    expect(await refused(await post({ supplierId: MISSING }), 400)).toBe('mgmt_plan_supplier');
    expect(await refused(await post({ account: MISSING }), 400)).toBe('firm_account_invalid');
    // Чужая организация записи не видит и не меняет.
    const id = await add({ name: 'Интернет' });
    expect((await get(ownerB, '/recurring', MgmtRecurringList)).items).toEqual([]);
    expect(
      await refused(
        await call('POST', `/recurring/${id}/delete`, ownerB, { version: 1, reason: 'x' }),
        404,
      ),
    ).toBe('not_found');
    expect((await get(ownerB, '/debts/summary', MgmtDebtSummary)).out.sum).toBe(0);
  });

  it('«План и факт»: итоги, таблица, фильтр и Excel', async () => {
    const pf = await get(viewer, '/plan-fact?month=2026-09', MgmtPlanFact);
    expect(pf.out).toMatchObject({ plan: som(30_000), fact: som(10_000), left: som(20_000) });
    const rows = await get(viewer, '/plan-fact/rows?month=2026-09', MgmtPlanFactList);
    expect(rows.items.map((r) => r.status)).toContain('overdue');
    const values = await get(viewer, '/plan-fact/values?month=2026-09&col=dir', ListValues);
    expect(JSON.stringify(values)).toContain('Расход');
    const file = await call('GET', '/plan-fact/export?month=2026-09&cols=date,title,sum', viewer);
    expect(file.status, await file.clone().text()).toBe(200);
    const texts = Object.values(unzipTexts(new Uint8Array(await file.arrayBuffer()))).join('');
    expect(texts).toContain('Бизнес-центр');
  });

  it('«План расходов»: записать, увидеть, отказ на устаревшую отметку', async () => {
    const read = () => get(owner, '/reports/plan?year=2026&month=10', MgmtPlanReport);
    const before = await read();
    const save = (stamp: string, amount: number) =>
      call('PUT', '/reports/plan', owner, {
        month: '2026-10',
        stamp,
        rows: [{ categoryId: cat, amount }],
      });
    await ok(await save(before.edit!.stamp, som(35_000)), (x) => MgmtPlanReport.parse(x));
    expect((await read()).rows.find((r) => r.categoryId === cat)?.plan).toBe(som(35_000));
    expect(await refused(await save(before.edit!.stamp, som(1)), 409)).toBe('record_changed');
    // Без права вносить деньги кнопки правки нет.
    expect((await get(viewer, '/reports/plan?year=2026&month=10', MgmtPlanReport)).edit).toBe(null);
  });

  it('отчёты в Excel — с правом «Выгружать в Excel»', async () => {
    for (const report of ['profit', 'cash', 'state', 'plan']) {
      const res = await call('GET', `/reports/export?report=${report}&year=2026`, viewer);
      expect(res.status, `${report}: ${await res.clone().text()}`).toBe(200);
    }
  });

  it('закрытый месяц не меняется', async () => {
    const id = await add({ name: 'Охрана', fromMonth: '2026-09' });
    const version = await versionOf(id);
    await f.t.admin.db.insert(schema.monthClosings).values({
      orgId: f.a.orgId,
      month: '2026-09-01',
      status: 'closed',
      closedAt: new Date('2026-10-05T04:00:00Z'),
      totals: Object.fromEntries(MONTH_TOTAL_KEYS.map((k) => [k, 0])) as MonthTotals,
      closedBy: f.people['acc-a']!.userId,
    });
    expect(
      await refused(
        await call('POST', `/recurring/${id}/skip`, owner, { key: '2026-09', version }),
        409,
      ),
    ).toBe('mgmt_month_closed');
    const plan = await get(owner, '/reports/plan?year=2026&month=09', MgmtPlanReport);
    expect(plan.edit).toBe(null);
    expect(
      await refused(
        await call('PUT', '/reports/plan', owner, {
          month: '2026-09',
          stamp: '0.0',
          rows: [{ categoryId: cat, amount: 100 }],
        }),
        409,
      ),
    ).toBe('mgmt_month_closed');
  });
});
