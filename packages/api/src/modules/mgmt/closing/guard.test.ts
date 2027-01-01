import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { ApiError } from '@buhuchet/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../../testing';

/*
 * Запрет правок закрытого месяца методами соседних модулей (правила v229 Н4–Н7а): отчёты, показатели, зарплата,
 * контрагенты. Деньги, задачи, услуги и обслуживание — в тестах `@buhuchet/db` (`closing.test.ts`). Закрыт сентябрь
 * 2026, сегодня — 18.10.2026. Полный список методов — docs/mgmt-closed-month.md.
 */
describe.skipIf(!databaseAvailable())('Закрытый месяц: отказ в методах соседних модулей', () => {
  let f: Awaited<ReturnType<typeof createStaffFixture>>;
  let owner = '';
  let cp = '';
  let report = '';
  let indicator = '';
  let empty = '';
  const admin = () => f.t.admin.db;
  const call = (method: 'POST' | 'PUT' | 'PATCH', path: string, body: unknown) =>
    apiRequest(f.app, method, `/api${path}`, owner, body);
  const answer = async (res: Response) => {
    const text = await res.text();
    return res.ok ? res.status : `${res.status} ${ApiError.parse(JSON.parse(text)).error.code}`;
  };
  const SHUT = '409 mgmt_month_closed';
  const open = (access: Record<string, unknown>) =>
    admin()
      .update(schema.monthClosings)
      .set({ access: access as never });
  const version = async () =>
    (await admin().select().from(schema.reports).where(eq(schema.reports.id, report)))[0]!.version;

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(admin());
    await admin()
      .update(schema.orgSettings)
      .set({
        features: { taxpay: true, indicators: true, fee: true, mgmt: true } as never,
        reportConfirm: false,
      })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    owner = await signIn(f.app, 'owner-a', TEST_PASSWORD);
    await apiRequest(f.app, 'POST', '/api/org-report-types/connect', owner, {
      connect: ['nds', 't1m'],
      disconnect: [],
    });
    const orgId = f.a.orgId;
    const responsibleEmployeeId = f.people['acc-a']!.employeeId;
    const [c] = await admin()
      .insert(schema.contractors)
      .values({
        orgId,
        name: 'ОсОО «Ала-Тоо»',
        inn: '03744097401851',
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-01-15',
        responsibleEmployeeId,
      })
      .returning({ id: schema.contractors.id });
    cp = c!.id;
    const [r] = await admin()
      .insert(schema.reports)
      .values({
        orgId,
        contractorId: cp,
        responsibleEmployeeId,
        reportTypeCode: 't1m',
        period: 'M',
        periodStart: '2026-08-01',
        act: 'both',
        dueBase: '2026-09-22',
        dueDate: '2026-09-22',
        payDue: '2026-09-22',
      })
      .returning({ id: schema.reports.id });
    report = r!.id;
    const rows = await admin()
      .insert(schema.indicators)
      .values(
        ['Замок один', 'Замок два'].map((name, sortOrder) => ({
          orgId,
          name,
          unit: 'ед',
          type: 'int' as never,
          startMonth: '2026-01',
          sortOrder,
        })),
      )
      .returning({ id: schema.indicators.id });
    [indicator, empty] = rows.map((x) => x.id) as [string, string];
    const before = new Date('2026-10-02T04:00:00Z');
    await admin().insert(schema.indicatorValues).values({
      orgId,
      contractorId: cp,
      indicatorId: indicator,
      month: '2026-09',
      value: 1000,
      createdAt: before,
      updatedAt: before,
    });
    await admin().insert(schema.firmSettings).values({ orgId, since: '2026-08-01' });
    await admin()
      .insert(schema.monthClosings)
      .values({
        orgId,
        month: '2026-09-01',
        status: 'closed',
        closedAt: new Date('2026-10-05T04:00:00Z'),
        closedBy: f.a.ownerUserId,
        totals: {} as never,
      });
  }, 60_000);
  afterAll(() => f?.t.drop());

  it('отчёты: срок, сдача и «Разовый отчёт» — отказ; новый срок в закрытом месяце — тоже', async () => {
    const due = async (date: string) =>
      answer(
        await call('POST', `/reports/${report}/due`, {
          due: date,
          reasonCode: 'ПРЧ-001',
          comment: 'письмо ГНС',
          version: await version(),
        }),
      );
    expect(await due('2026-10-28')).toBe(SHUT);
    expect(
      await answer(
        await call('POST', '/reports', {
          contractorId: cp,
          reportTypeCode: 't1m',
          month: '2026-07-01',
          due: '2026-09-25',
          reasonCode: 'ПРЧ-001',
        }),
      ),
    ).toBe(SHUT);
    await open({ rep: { by: null, at: '2026-10-06T04:00:00Z', reason: 'Продлили срок' } });
    expect(await due('2026-10-28')).toBe(200);
    await open({});
    // Отчёт теперь в октябре — он открыт, но вернуть его в закрытый сентябрь нельзя.
    expect(await due('2026-09-29')).toBe(SHUT);
  });

  it('показатели: внесённое до закрытия не меняется, пустое внести можно', async () => {
    const put = async (indicatorId: string, value: number, month = '2026-09') =>
      answer(
        await call('PUT', '/kpi/values', {
          values: [{ contractorId: cp, indicatorId, month, value }],
        }),
      );
    expect(await put(indicator, 2000)).toBe(SHUT);
    expect(await put(empty, 500)).toBe(200);
    expect(await put(indicator, 2000, '2026-10')).toBe(200);
  });

  it('контрагенты: приостановка с закрытого месяца — отказ, с открытого — можно', async () => {
    const pause = async (from: string) =>
      answer(
        await call('POST', `/contractors/${cp}/pause`, {
          from,
          resume: null,
          reason: 'Нет деятельности',
          version: (
            await admin().select().from(schema.contractors).where(eq(schema.contractors.id, cp))
          )[0]!.version,
        }),
      );
    expect(await pause('2026-09')).toBe(SHUT);
    expect(await pause('2026-11')).toBe(200);
  });

  it('зарплата: документ закрытого месяца — отказ, открытого — создаётся', async () => {
    const person = f.people['acc-a']!.employeeId;
    const terms = await call('PUT', `/mgmt/pay/people/${person}/terms`, {
      kind: 'td',
      post: 'Бухгалтер',
      hired: '2026-01-10',
      from: null,
      rate: 1,
      extraDeduction: 0,
      noAvg: false,
      methods: { salary: { v: 6_000_000 } },
      trialUntil: null,
      contractNumber: '',
      contractDate: null,
      hire: false,
      seen: null,
    });
    expect(await answer(terms)).toBe(200);
    expect(await answer(await call('POST', '/mgmt/pay/sheets', { month: '2026-09' }))).toBe(SHUT);
    expect(await answer(await call('POST', '/mgmt/pay/sheets', { month: '2026-10' }))).toBe(201);
  });
});
