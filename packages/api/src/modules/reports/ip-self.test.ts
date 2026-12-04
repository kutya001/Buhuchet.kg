import { schema } from '@buhuchet/db';
import {
  databaseAvailable,
  seedAllPlatformDictionaries,
  seedIpSelfDictionary,
} from '@buhuchet/db/testing';
import { ReportIpSelf, ReportList } from '@buhuchet/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

// Строка «Взнос ИП за себя» окон «Сумма к уплате» и «Сдан» (доработки 04.12.2026, П1–П4; прототип v192
// ipsOn, ipsCalc). Сегодня в тестах — 18.10.2026: отчёты за июль — сентябрь 2026 уже созданы. Среднемесячная
// зарплата г. Бишкек на 2026 год — 28 829 сом, ставка — 6 %: за месяц 1 729,74 → 1 730 сом.
describe.skipIf(!databaseAvailable())('«Взнос ИП за себя» отчёта (прототип v192)', () => {
  let f: Fixture;
  let owner: string;
  let acc: string;
  let senior: string;
  let ownerB: string;
  const cp: Record<'ip' | 'org' | 'noOffice' | 'resident' | 'polis' | 'osh' | 'chief', string> = {
    ip: '',
    org: '',
    noOffice: '',
    resident: '',
    polis: '',
    osh: '',
    chief: '',
  };

  const employee = (login: string) => f.people[login]!.employeeId;
  const call = (method: 'GET' | 'POST', path: string, cookie: string, body?: unknown) =>
    apiRequest(f.app, method, path, cookie, body);
  let reports: ReportList['items'] = [];
  const reportOf = (contractor: string, type: string, periodStart = '2026-07-01') => {
    const r = reports.find(
      (x) =>
        x.contractor.id === contractor && x.type.code === type && x.periodStart === periodStart,
    );
    expect(r, `${type} ${periodStart}`).toBeDefined();
    return r!.id;
  };
  const ips = async (reportId: string, cookie = owner) => {
    const res = await call('GET', `/api/reports/${reportId}/ip-self`, cookie);
    expect(res.status, await res.clone().text()).toBe(200);
    return ReportIpSelf.parse(await res.json()).ips;
  };

  async function contractor(
    name: string,
    inn: string,
    over: Partial<typeof schema.contractors.$inferInsert> = {},
  ) {
    const [row] = await f.t.admin.db
      .insert(schema.contractors)
      .values({
        orgId: f.a.orgId,
        name,
        inn,
        phone: '+996505890076',
        formCode: 'ФС-02',
        regimeCode: 'РЕЖ-01',
        taxOfficeCode: 'ugns-bishkek-lenin',
        startDate: '2026-01-15',
        responsibleEmployeeId: employee('acc-a'),
        ...over,
      })
      .returning({ id: schema.contractors.id });
    return row!.id;
  }

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    await seedIpSelfDictionary(f.t.admin.db);
    [owner, acc, senior, ownerB] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
      signIn(f.app, 'senior-a', TEST_PASSWORD),
      signIn(f.app, 'owner-b', TEST_PASSWORD),
    ]);
    const connect = await call('POST', '/api/org-report-types/connect', owner, {
      connect: ['soc', 'socip', 'nds'],
      disconnect: [],
    });
    expect(connect.status, await connect.clone().text()).toBe(200);
    cp.ip = await contractor('ИП Асанов', '20101199000201');
    cp.org = await contractor('ОсОО «Бишкек Сервис»', '03744097400202', { formCode: 'ФС-01' });
    cp.noOffice = await contractor('ИП Без УГНС', '20101199000203', { taxOfficeCode: null });
    cp.resident = await contractor('ИП Резидент ПВТ', '20101199000204');
    cp.polis = await contractor('ИП На патенте', '20101199000205', { regime2Code: 'РЕЖ-02' });
    cp.osh = await contractor('ИП Ошский', '20101199000206', { taxOfficeCode: 'ugns-osh' });
    cp.chief = await contractor('ИП Чужой', '20101199000207', {
      responsibleEmployeeId: employee('chief-a'),
    });
    await f.t.admin.db
      .insert(schema.contractorBenefits)
      .values({ orgId: f.a.orgId, contractorId: cp.resident, benefitCode: 'ЛЬГ-01' });
    await f.t.admin.db
      .insert(schema.contractorBases)
      .values({ orgId: f.a.orgId, contractorId: cp.polis, baseCode: 'employees' });
    const assign: [string, string, string | null][] = [
      [cp.ip, 'soc', '10 %'],
      [cp.ip, 'nds', '12 %'],
      [cp.org, 'soc', '10 %'],
      [cp.noOffice, 'soc', '10 %'],
      [cp.resident, 'soc', '10 %'],
      [cp.polis, 'soc', '10 %'],
      [cp.polis, 'socip', null],
      [cp.osh, 'socip', null],
      [cp.chief, 'soc', '10 %'],
    ];
    for (const [contractorId, reportTypeCode, rate] of assign) {
      const res = await call('POST', '/api/assignments', owner, {
        contractorId,
        reportTypeCode,
        rate,
        fromMonth: '2026-07-01',
        markPast: false,
      });
      expect(res.status, await res.clone().text()).toBe(201);
    }
    const list = await call('GET', '/api/reports?tab=all&size=all', owner);
    expect(list.status, await list.clone().text()).toBe(200);
    reports = ReportList.parse(await list.json()).items;
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('ИП с УГНС: 6 % от среднемесячной зарплаты района за месяц отчёта, галочка отмечена, строки платежей «Соцфонда»', async () => {
    const x = await ips(reportOf(cp.ip, 'soc'));
    expect(x).toMatchObject({
      typeCode: 'soc',
      checked: true,
      polis: false,
      patent: false,
      employees: false,
      result: {
        kind: 'ok',
        amount: 173_000,
        months: 1,
        verify: false,
        old: null,
        groups: [{ rate: 6, wage: 2_882_900, place: 'г. Бишкек', from: '2026-01-01', months: 1 }],
      },
    });
    // «Подставить в сумму» у «Соцфонда» — в «Подоходный налог» 0 и в «Страховые взносы» взнос.
    expect(x!.incomeKey).not.toBeNull();
    expect(x!.contributionsKey).not.toBeNull();
    expect(x!.incomeKey).not.toBe(x!.contributionsKey);
  });

  it('строки нет: не ИП, другой вид отчёта, «Не требуется»', async () => {
    expect(await ips(reportOf(cp.org, 'soc'))).toBeNull();
    expect(await ips(reportOf(cp.ip, 'nds'))).toBeNull();
    const id = reportOf(cp.ip, 'soc', '2026-08-01');
    await f.t.admin.db
      .update(schema.reports)
      .set({ status: 'not_required' })
      .where(eq(schema.reports.id, id));
    expect(await ips(id)).toBeNull();
  });

  it('без УГНС, резидент ПВТ — причина вместо суммы', async () => {
    expect((await ips(reportOf(cp.noOffice, 'soc')))!.result).toEqual({ kind: 'no_office' });
    expect((await ips(reportOf(cp.resident, 'soc')))!.result).toEqual({ kind: 'resident' });
  });

  it('полис назначен: у «Соцфонда» галочка снята, у полиса — всегда; патент и «Есть наёмные сотрудники»', async () => {
    const soc = await ips(reportOf(cp.polis, 'soc'));
    expect(soc).toMatchObject({ typeCode: 'soc', checked: false, polis: true, patent: true });
    expect(soc!.employees).toBe(true);
    const polis = await ips(reportOf(cp.polis, 'socip'));
    expect(polis).toMatchObject({
      typeCode: 'socip',
      checked: true,
      incomeKey: null,
      contributionsKey: null,
      result: { kind: 'ok', amount: 173_000 },
    });
  });

  it('нет суммы у записи района и нет ставки на месяц — «впишите сами»', async () => {
    const id = reportOf(cp.osh, 'socip');
    const [osh] = await f.t.admin.db
      .select()
      .from(schema.avgWages)
      .where(eq(schema.avgWages.key, 'smz-osh'));
    expect(osh).toBeDefined();
    await f.t.admin.db
      .update(schema.avgWages)
      .set({ amount: null })
      .where(eq(schema.avgWages.key, 'smz-osh'));
    expect((await ips(id))!.result).toEqual({
      kind: 'no_wage',
      place: osh!.place,
      month: '2026-07',
    });
    await f.t.admin.db
      .update(schema.avgWages)
      .set({ amount: osh!.amount })
      .where(eq(schema.avgWages.key, 'smz-osh'));
    await f.t.admin.db.update(schema.ipSelfRates).set({ validFrom: '2026-08-01' });
    expect((await ips(id))!.result).toEqual({ kind: 'no_rate', month: '2026-07' });
    await f.t.admin.db.update(schema.ipSelfRates).set({ validFrom: '2026-01-01' });
    expect((await ips(id))!.result).toMatchObject({ kind: 'ok' });
  });

  it('права и область: без «Просматривать отчёты» — 403, чужой контрагент при «Свои» и чужая организация — 404, неверный номер — 400', async () => {
    const own = reportOf(cp.ip, 'soc');
    const foreign = reportOf(cp.chief, 'soc');
    expect((await ips(own, acc))!.result.kind).toBe('ok');
    expect((await call('GET', `/api/reports/${foreign}/ip-self`, acc)).status).toBe(404);
    expect((await call('GET', `/api/reports/${own}/ip-self`, senior)).status).toBe(403);
    expect((await call('GET', `/api/reports/${own}/ip-self`, ownerB)).status).toBe(404);
    expect((await f.app.request(`/api/reports/${own}/ip-self`)).status).toBe(401);
    // Неверный номер отчёта — 400, не 500.
    expect((await call('GET', '/api/reports/not-a-uuid/ip-self', acc)).status).toBe(400);
  });
});
