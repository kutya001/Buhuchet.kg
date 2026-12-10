import { gkedCheck, gkedCheckTexts, UI_TEXTS, formatText, type ListQuery } from '@buhuchet/domain';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrgContext } from '../context';
import { contractorGkedDicts, getContractor, listContractorsPage } from './contractors';
import { readHistory } from '../history';
import { contractorBenefits, contractors, contractorTariffs } from '../schema';
import { DEMO_ORG_ID, demoId, seedAll } from '../seed';
import { createTestDatabase, databaseAvailable, type TestDatabase } from '../testing';

const t = (key: string, params?: Record<string, string | number>) =>
  formatText((UI_TEXTS as Record<string, { ru: string }>)[key]?.ru ?? key, params);

describe.skipIf(!databaseAvailable())('Контрагенты демо-организации из demoDB.json', () => {
  let db: TestDatabase;
  const inDemo = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
    withOrgContext(db.app.db, { orgId: DEMO_ORG_ID, userId: demoId('user', 'e1') }, fn);

  const confirmations = () =>
    inDemo((tx) => readHistory(tx, 'contractor', demoId('contractor', '26')));

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedAll(db.admin.db, { update: false, demo: true });
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('все контрагенты с кодами справочников, ставками и ответственными', async () => {
    const all = await db.admin.db
      .select()
      .from(contractors)
      .where(eq(contractors.orgId, DEMO_ORG_ID));
    expect(all).toHaveLength(33);

    const first = await inDemo((tx) =>
      getContractor(tx, demoId('contractor', '1'), { scope: undefined, today: '2026-10-27' }),
    );
    expect(first).toMatchObject({
      name: 'ОсОО «Ала-Тоо Трейд»',
      inn: '03744097401851',
      phone: '+996505890076',
      kind: 'regular',
      form: { code: 'ФС-01', name: 'ОсОО' },
      regime: { name: 'ОНР' },
      regime2: null,
      gked: { code: '46.34.0' },
      gkedExtra: [{ code: '47.19.0' }],
      taxOffice: { code: expect.any(String) },
      bizSize: 'medium',
      benefits: [{ name: 'Тариф Соцфонда 12,25 % (СПиНО)', validFrom: null, validTo: null }],
      bases: [{ code: 'employees' }, { code: 'statSample' }],
      responsible: { id: demoId('employee', 'e3') },
      contractNo: '160/24',
      contractDate: '2024-07-16',
      startDate: '2024-07-16',
      firstMonthMode: 'prorate',
      feeDay: 15,
      paysTo: 'emp',
      serviceStatus: 'active',
      tariff: { amount: 2_800_000, period: 'M', validFrom: '2026-01-01' },
    });
    expect(first!.audit.createdAt.toISOString()).toBe('2024-07-16T10:16:00.000Z');

    const noResponsible = all.find((c) => c.id === demoId('contractor', '22'));
    expect(noResponsible?.responsibleEmployeeId).toBeNull();
    expect(all.find((c) => c.id === demoId('contractor', '29'))?.gked).toBeNull();
    expect(all.find((c) => c.id === demoId('contractor', '30'))?.kind).toBe('oneoff');

    // Прототип v202 (доработки 10.12.2026, параметры оплаты, блок 4, п. 1): 31–33 — без ставки (для «Указать»
    // и плашки «Без стоимости обслуживания»), у 32 обслуживание начато раньше заведения в программе (галочка
    // «Начислить и за месяцы до заведения в программе»).
    for (const no of ['31', '32', '33']) {
      const c = await inDemo((tx) =>
        getContractor(tx, demoId('contractor', no), { scope: undefined, today: '2026-12-10' }),
      );
      expect([no, c!.tariff]).toEqual([no, null]);
    }
    const early = await inDemo((tx) =>
      getContractor(tx, demoId('contractor', '32'), { scope: undefined, today: '2026-12-10' }),
    );
    expect(early!.startDate).toBe('2026-09-01');
    expect(early!.audit.createdAt.toISOString().slice(0, 10)).toBe('2026-11-12');

    // Архивный — только с фильтром «Статус обслуживания».
    const page = await inDemo((tx) =>
      listContractorsPage(tx, { page: 1, size: 'all', filters: {} } as unknown as ListQuery, {
        t,
        today: '2026-10-27',
        fee: true,
        scope: undefined,
        tab: 'all',
        employeeId: demoId('employee', 'e1'),
      }),
    );
    expect(page.total).toBe(32);
  });

  it('подтверждение права на режим у демо-ИП на патенте — как в прототипе (п. 58)', async () => {
    const cp = await inDemo((tx) =>
      getContractor(tx, demoId('contractor', '26'), { scope: undefined, today: '2026-10-27' }),
    );
    expect(cp).toMatchObject({
      serviceStatus: 'archived',
      gkedConfirmation: { employeeId: demoId('employee', 'e4'), at: '2026-10-23', ask: '' },
    });
    const dicts = await inDemo((tx) => contractorGkedDicts(tx, ['96.02.0']));
    const check = gkedCheck(
      {
        gked: '96.02.0',
        gkedExtra: [],
        form: { code: cp!.form.code, declarationFor: cp!.form.declarationFor },
        regimes: [cp!.regime!.code],
        benefits: [],
      },
      dicts,
      {
        sig: cp!.gkedConfirmation!.sig,
        by: cp!.gkedConfirmation!.by,
        at: cp!.gkedConfirmation!.at,
        ask: cp!.gkedConfirmation!.ask,
      },
    );
    expect(gkedCheckTexts(check, t).regime).toEqual([
      'Режим «Патент»: ни один вид деятельности контрагента не входит в перечень для ИП — подтвердил Айгерим С. 23.10.2026',
    ]);
    // В истории контрагента — кто и когда подтвердил (п. 58).
    expect(await confirmations()).toEqual([
      expect.objectContaining({
        action: 'update',
        actorUserId: demoId('user', 'e4'),
        at: new Date('2026-10-23T04:00:00.000Z'),
        changes: [
          expect.objectContaining({
            field: 'gkedConfirmation',
            from: null,
            to: expect.objectContaining({ employeeId: demoId('employee', 'e4'), ask: '' }),
          }),
        ],
      }),
    ]);
  });

  it('тариф Соцфонда — как в прототипе: статус СПиНО ровно у тарифа СПиНО, «под вопросом» — двое', async () => {
    const all = await db.admin.db
      .select()
      .from(contractors)
      .where(eq(contractors.orgId, DEMO_ORG_ID));
    const spinoStatus = new Set(
      (
        await db.admin.db
          .select({ id: contractorBenefits.contractorId })
          .from(contractorBenefits)
          .where(eq(contractorBenefits.benefitCode, 'ЛЬГ-29'))
      ).map((r) => r.id),
    );
    for (const c of all) {
      expect([c.name, spinoStatus.has(c.id)]).toEqual([c.name, c.socfundTariff?.id === 'spino']);
    }
    const byNo = (no: string) => all.find((c) => c.id === demoId('contractor', no))!;
    expect(byNo('1')).toMatchObject({
      socfundFlags: { pay: 'card', registry: true, confirmed: true, gov: false },
      socfundTariff: { id: 'spino', manual: false, reason: null },
    });
    // Прототип v82: у №10 зарплата «Безналично и наличными», тариф СПиНО выбран не вручную.
    expect(byNo('10')).toMatchObject({
      socfundFlags: { pay: 'mixed', registry: true, confirmed: true, gov: false },
      socfundTariff: { id: 'spino', manual: false, reason: null },
    });
    expect(byNo('11').socfundTariff).toMatchObject({ id: 'pvtpki' });
    expect(byNo('30').socfundTariff).toBeNull();

    const page = await inDemo((tx) =>
      listContractorsPage(tx, { page: 1, size: 'all', filters: {} } as unknown as ListQuery, {
        t,
        today: '2026-10-27',
        fee: false,
        scope: undefined,
        tab: 'all',
        employeeId: demoId('employee', 'e1'),
      }),
    );
    expect(page.rows.filter((r) => r.socfund?.ask).map((r) => r.name)).toEqual([
      'ОсОО «Нарын Жүн»',
      'ОсОО «Укс»',
    ]);
  });

  it('повторное наполнение не задваивает контрагентов и ставки', async () => {
    const tariffs = async () =>
      (
        await db.admin.db
          .select()
          .from(contractorTariffs)
          .where(eq(contractorTariffs.orgId, DEMO_ORG_ID))
      ).length;
    const before = await tariffs();
    expect(before).toBe(54);
    await seedAll(db.admin.db, { update: true, demo: true });
    expect(await tariffs()).toBe(before);
    expect(
      (await db.admin.db.select().from(contractors).where(eq(contractors.orgId, DEMO_ORG_ID)))
        .length,
    ).toBe(33);
    expect(await confirmations()).toHaveLength(1);
  });

  it('стенд со ставками до v197: ставка 2025 года досоздаётся, ставка 2026 года не задваивается, и перенесённая тоже', async () => {
    // До v197 ставка 2026 года стояла в списке первой и получила номер «1:0» — его теперь
    // занимает ставка 2025 года.
    const first = demoId('contractor', '1');
    const startsOf = async () =>
      (
        await db.admin.db
          .select({ validFrom: contractorTariffs.validFrom })
          .from(contractorTariffs)
          .where(eq(contractorTariffs.contractorId, first))
      )
        .map((r) => r.validFrom)
        .sort();
    await db.admin.db.delete(contractorTariffs).where(eq(contractorTariffs.contractorId, first));
    await db.admin.db.insert(contractorTariffs).values({
      id: demoId('tariff', '1:0'),
      orgId: DEMO_ORG_ID,
      contractorId: first,
      amount: 2_800_000,
      period: 'M',
      validFrom: '2026-01-01',
      note: 'Ставка на 2026 год',
      createdBy: demoId('user', 'e1'),
      createdAt: new Date('2025-12-20T00:00:00+06:00'),
    });
    await seedAll(db.admin.db, { update: true, demo: true });
    expect(await startsOf()).toEqual(['2025-01-01', '2026-01-01']);
    await seedAll(db.admin.db, { update: true, demo: true });
    expect(await startsOf()).toEqual(['2025-01-01', '2026-01-01']);

    // Пользователь стенда перенёс ставку 2026 года на март: наполнение не ставит рядом ставку января.
    await db.admin.db.delete(contractorTariffs).where(eq(contractorTariffs.contractorId, first));
    await db.admin.db.insert(contractorTariffs).values({
      id: demoId('tariff', '1:0'),
      orgId: DEMO_ORG_ID,
      contractorId: first,
      amount: 2_800_000,
      period: 'M',
      validFrom: '2026-03-01',
      note: 'Ставка на 2026 год',
      createdBy: demoId('user', 'e1'),
      createdAt: new Date('2025-12-20T00:00:00+06:00'),
    });
    await seedAll(db.admin.db, { update: true, demo: true });
    expect(await startsOf()).toEqual(['2025-01-01', '2026-03-01']);
  });
});
