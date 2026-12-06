import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { ContractorList } from '@buhuchet/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiRequest,
  createStaffFixture,
  signIn,
  TEST_PASSWORD,
  withRoleScopes,
} from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/**
 * «Свободный остаток» в списке контрагентов (аудит 06.12, Н-98; прототип cpCols `free`): столбец — при
 * «Учёте оплаты налогов» и праве «Деньги контрагентов», значения — только в области «Финансовых
 * операций», чужая организация не видна.
 */
describe.skipIf(!databaseAvailable())('Контрагенты: «Свободный остаток» (Н-98)', () => {
  let f: Fixture;
  let owner: string;
  let acc: string;
  let senior: string;
  let cpOwn = '';
  let cpOther = '';
  let cpForeign = '';

  const list = async (cookie: string, query = '') => {
    const res = await apiRequest(f.app, 'GET', `/api/contractors?size=all${query}`, cookie);
    expect(res.status, await res.clone().text()).toBe(200);
    return ContractorList.parse(await res.json()).items;
  };
  const freeOf = (items: Awaited<ReturnType<typeof list>>, id: string) =>
    items.find((r) => r.id === id)?.free;

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    [owner, acc, senior] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
      signIn(f.app, 'senior-a', TEST_PASSWORD),
    ]);
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: { taxpay: true } })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    const contractor = async (inn: string, responsible: string, orgId = f.a.orgId) => {
      const [row] = await f.t.admin.db
        .insert(schema.contractors)
        .values({
          orgId,
          name: `ОсОО «Остаток ${inn}»`,
          inn,
          phone: '+996505890076',
          formCode: 'ФС-01',
          regimeCode: 'РЕЖ-01',
          startDate: '2026-01-15',
          responsibleEmployeeId: responsible,
        })
        .returning({ id: schema.contractors.id });
      return row!.id;
    };
    cpOwn = await contractor('03744097409001', f.people['acc-a']!.employeeId);
    cpOther = await contractor('03744097409002', f.people['chief-a']!.employeeId);
    // Чужая организация: свой контрагент Б с деньгами — в список и в суммы А не попадает.
    cpForeign = await contractor('03744097409003', f.people['acc-b']!.employeeId, f.b.orgId);
    const money = (contractorId: string, amount: number, holder: string, orgId = f.a.orgId) => ({
      orgId,
      contractorId,
      kind: 'in' as const,
      amount,
      total: amount,
      opDate: '2026-10-01',
      holderKind: 'employee' as const,
      holderEmployeeId: holder,
    });
    await f.t.admin.db
      .insert(schema.moneyOperations)
      .values([
        money(cpOwn, 500_000, f.people['acc-a']!.employeeId),
        money(cpOther, 100_000, f.people['chief-a']!.employeeId),
        money(cpForeign, 900_000, f.people['acc-b']!.employeeId, f.b.orgId),
      ]);
    // Неоплаченный налог 2 000 сом у своего: свободно 3 000 из 5 000.
    await f.t.admin.db.insert(schema.reports).values({
      orgId: f.a.orgId,
      contractorId: cpOwn,
      responsibleEmployeeId: f.people['acc-a']!.employeeId,
      reportTypeCode: 'nds',
      period: 'M',
      act: 'both',
      periodStart: '2026-09-01',
      dueBase: '2026-10-20',
      dueDate: '2026-10-20',
      amount: 200_000,
    });
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('владелец видит свободный остаток каждого контрагента; сортирует и фильтрует сервер', async () => {
    const items = await list(owner);
    expect(freeOf(items, cpOwn)).toBe(300_000);
    expect(freeOf(items, cpOther)).toBe(100_000);
    expect(items.some((r) => r.id === cpForeign)).toBe(false);
    const sorted = await list(owner, '&sort=free.desc');
    expect(sorted.map((r) => r.id).slice(0, 2)).toEqual([cpOwn, cpOther]);
    const filters = encodeURIComponent(JSON.stringify({ free: { type: 'num', from: 200_000 } }));
    expect((await list(owner, `&filters=${filters}`)).map((r) => r.id)).toEqual([cpOwn]);
  });

  it('область «Свои» денег: у чужих контрагентов значения нет, хотя контрагентов видно всех', async () => {
    await withRoleScopes(
      f.t.admin.db,
      f.people['acc-a']!.employeeId,
      { cps: 'all', fin: 'own' },
      async () => {
        const items = await list(acc);
        expect(freeOf(items, cpOwn)).toBe(300_000);
        expect(items.some((r) => r.id === cpOther)).toBe(true);
        expect(freeOf(items, cpOther)).toBeNull();
        // Сортировка и фильтр — по тому же значению: скрытое не поднимает чужого и не проходит отбор.
        const sorted = await list(acc, '&sort=free.desc');
        expect(sorted[0]?.id).toBe(cpOwn);
        const filters = encodeURIComponent(JSON.stringify({ free: { type: 'num', from: 1 } }));
        expect((await list(acc, `&filters=${filters}`)).map((r) => r.id)).toEqual([cpOwn]);
      },
    );
  });

  it('без права «Деньги контрагентов» значений нет: фильтр по столбцу — 400', async () => {
    await withRoleScopes(
      f.t.admin.db,
      f.people['senior-a']!.employeeId,
      { cps: 'all' },
      async () => {
        const items = await list(senior);
        expect(items.some((r) => r.id === cpOwn)).toBe(true);
        expect(items.every((r) => r.free == null)).toBe(true);
        const filters = encodeURIComponent(JSON.stringify({ free: { type: 'num', from: 1 } }));
        const res = await apiRequest(
          f.app,
          'GET',
          `/api/contractors?size=all&filters=${filters}`,
          senior,
        );
        expect(res.status).toBe(400);
      },
    );
  });

  it('без «Учёта оплаты налогов» столбца нет: фильтр по нему — 400', async () => {
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: { taxpay: false } })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    try {
      const items = await list(owner);
      expect(freeOf(items, cpOwn)).toBeNull();
      const filters = encodeURIComponent(JSON.stringify({ free: { type: 'num', from: 1 } }));
      const res = await apiRequest(
        f.app,
        'GET',
        `/api/contractors?size=all&filters=${filters}`,
        owner,
      );
      expect(res.status).toBe(400);
    } finally {
      await f.t.admin.db
        .update(schema.orgSettings)
        .set({ features: { taxpay: true } })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
    }
  });
});
