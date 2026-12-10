import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrgContext, type OrgContext } from '../context';
import { createContractor, type ContractorFields } from '../contractors/contractors';
import { readHistory } from '../history';
import { addTariff, contractorFeeView, editTariff, feeImpactOf } from './fees';
import { createOrganization, type CreatedOrganization } from '../organizations';
import { contractorTariffs, contractors } from '../schema';
import { readSpecJson } from '../spec-data';
import { seedPermissions, seedRoleTemplates } from '../seed';
import {
  createTestDatabase,
  databaseAvailable,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from '../testing';

/**
 * Доработки 10.12.2026 (параметры оплаты), этап 1, блок 2: ставка с прошлых месяцев и галочка «Начислить и за
 * месяцы до заведения в программе» — запись `addTariff` и `editTariff`, срок досчитанного задним числом,
 * «Что изменится» `feeImpactOf` в области и организации.
 */
const TODAY = '2026-12-10';
const som = (v: number) => v * 100;

const fields = (patch: Partial<ContractorFields> = {}): ContractorFields => ({
  name: 'ОсОО «Ак-Суу»',
  inn: '03744097401851',
  phone: '+996505890076',
  kind: 'regular',
  formCode: 'ФС-01',
  regimeCode: 'РЕЖ-01',
  regime2Code: null,
  gked: '46.34.0',
  gkedExtra: [],
  taxOfficeCode: null,
  bizSize: 'small',
  benefits: [],
  bases: [],
  responsibleEmployeeId: null,
  head: '',
  contact: '',
  contractNo: '',
  contractDate: null,
  note: '',
  registration: {},
  startDate: '2026-09-01',
  firstMonthMode: 'full',
  feeDay: 5,
  paysTo: 'org',
  gkedConfirmation: null,
  socfundFlags: {},
  socfundTariff: null,
  ...patch,
});

const refused = (code: string, status = 400) =>
  expect.objectContaining({ name: 'FeeRefusedError', code, status });

describe.skipIf(!databaseAvailable())(
  'Плата за обслуживание: ставка с прошлых месяцев и галочка',
  () => {
    let db: TestDatabase;
    let a: CreatedOrganization;
    let b: CreatedOrganization;
    let cpA = '';
    let cpB = '';
    const inA = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
      withOrgContext(db.app.db, { orgId: a.orgId, userId: a.ownerUserId }, fn);
    const inB = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
      withOrgContext(db.app.db, { orgId: b.orgId, userId: b.ownerUserId } as OrgContext, fn);
    const ctx = { today: TODAY, scope: undefined };
    const view = (id: string) => inA((tx) => contractorFeeView(tx, id, ctx));
    const add = (
      from: string,
      patch: { reason?: string; fromStart?: boolean; amount?: number } = {},
    ) =>
      inA((tx) =>
        addTariff(
          tx,
          cpA,
          {
            amount: patch.amount ?? som(5_000),
            period: 'M',
            from,
            reason: patch.reason ?? '',
            note: patch.reason ?? '',
            fromStart: patch.fromStart ?? false,
          },
          ctx,
        ),
      );
    const tariffs = () =>
      inA((tx) =>
        tx
          .select({
            id: contractorTariffs.id,
            from: contractorTariffs.validFrom,
            version: contractorTariffs.version,
          })
          .from(contractorTariffs)
          .where(eq(contractorTariffs.contractorId, cpA))
          .orderBy(contractorTariffs.validFrom),
      );

    beforeAll(async () => {
      db = await createTestDatabase();
      const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
      await seedPermissions(db.admin.db, refDB.permissions, { update: false });
      await seedRoleTemplates(db.admin.db, refDB.roleTemplates, { update: false });
      await seedAllPlatformDictionaries(db.admin.db);
      const owner = (login: string) => ({ fullName: 'Владелец', login, passwordHash: 'x' });
      a = await createOrganization(db.app.db, {
        name: 'Организация А',
        inn: '01811201810466',
        slug: 'fee-rate-a',
        owner: owner('fee-rate-owner-a'),
      });
      b = await createOrganization(db.app.db, {
        name: 'Организация Б',
        inn: '02811201810467',
        slug: 'fee-rate-b',
        owner: owner('fee-rate-owner-b'),
      });
      // Без ставки; начало обслуживания 01.09.2026, завели 12.11.2026, день оплаты — 1-е.
      cpA = await inA((tx) => createContractor(tx, a.orgId, fields({ feeDay: 1 }), null));
      cpB = await inB((tx) => createContractor(tx, b.orgId, fields({ feeDay: 1 }), null));
      await db.admin.db
        .update(contractors)
        .set({ createdAt: new Date('2026-11-12T10:00:00+06:00') })
        .where(sql`true`);
    }, 120_000);

    afterAll(async () => {
      await db?.drop();
    });

    it('без галочки — не раньше месяца заведения; ставка с ноября: досчитано со сроком 01.01.2027', async () => {
      await expect(add('2026-09', { reason: 'x' })).rejects.toEqual(
        refused('tariff_month_early_pre', 400),
      );
      await expect(add('2026-11')).rejects.toEqual(refused('tariff_reason_required', 400));
      // «Что изменится» до записи (пример ТЗ, блок 2, пункт 10): ноябрь и декабрь 0 → 5 000, их сроки (01.12.2026)
      // прошли — досчитано со сроком ближайшего дня оплаты 01.01.2027.
      const impact = await inA((tx) =>
        feeImpactOf(
          tx,
          cpA,
          [{ type: 'tariff', amount: som(5_000), period: 'M', from: '2026-11' }],
          ctx,
        ),
      );
      expect(impact).toMatchObject({
        rows: [
          { month: '2026-11', before: 0, after: som(5_000), late: true },
          { month: '2026-12', before: 0, after: som(5_000), late: true },
        ],
        debtBefore: 0,
        debtAfter: som(10_000),
        lateDue: '2027-01-01',
        span: { from: '2026-11', to: null, next: null },
        kept: [],
      });
      expect(await add('2026-11', { reason: 'не внесли при заведении' })).toMatchObject({
        edited: false,
        changed: true,
        debtDelta: som(10_000),
      });
      const v = (await view(cpA))!;
      expect([v.fees.debt, v.fees.soon]).toEqual([0, som(10_000)]);
      expect(v.subject.late).toEqual([
        { month: '2026-11', amount: som(5_000), due: '2027-01-01' },
        { month: '2026-12', amount: som(5_000), due: '2027-01-01' },
      ]);
    });

    it('галочка «Начислить и за месяцы до заведения»: с сентября, запоминается; снимают у первой ставки', async () => {
      const before = (
        await inA((tx) => tx.select().from(contractors).where(eq(contractors.id, cpA)))
      )[0]!;
      expect(
        await add('2026-09', { reason: 'обслуживали с сентября', fromStart: true }),
      ).toMatchObject({
        changed: true,
        debtDelta: som(10_000),
      });
      const after = (
        await inA((tx) => tx.select().from(contractors).where(eq(contractors.id, cpA)))
      )[0]!;
      expect(after.feeFromStart).toBe(true);
      expect(after.version).toBe(before.version + 1);
      let v = (await view(cpA))!;
      expect(v.fees.months.map((m) => [m.month, m.charge])).toEqual([
        ['2026-09', som(5_000)],
        ['2026-10', som(5_000)],
        ['2026-11', som(5_000)],
        ['2026-12', som(5_000)],
      ]);
      expect(v.subject.late!.map((l) => l.month)).toEqual([
        '2026-09',
        '2026-10',
        '2026-11',
        '2026-12',
      ]);
      const hist = (await inA((tx) => readHistory(tx, 'contractor', cpA))).at(-1)!;
      expect(hist.changes).toContainEqual({ field: 'feeFromStart', from: false, to: '2026-09-01' });
      expect(hist.changes).toContainEqual({ field: 'feeDebt', from: som(10_000), to: som(20_000) });

      const [first, second] = await tariffs();
      // Снять галочку можно только у первой ставки.
      await expect(
        inA((tx) =>
          editTariff(
            tx,
            cpA,
            second!.id,
            {
              amount: som(5_000),
              period: 'M',
              from: '2026-11',
              fromStart: false,
              reason: 'x',
              version: second!.version,
            },
            ctx,
          ),
        ),
      ).rejects.toEqual(refused('tariff_from_start_first', 400));
      expect(
        await inA((tx) =>
          editTariff(
            tx,
            cpA,
            first!.id,
            {
              amount: som(5_000),
              period: 'M',
              from: '2026-09',
              fromStart: false,
              reason: 'ошиблись',
              version: first!.version,
            },
            ctx,
          ),
        ),
      ).toEqual({ changed: true, debtDelta: -som(10_000) });
      v = (await view(cpA))!;
      expect(v.subject.fromStart).toBe(false);
      expect(v.fees.months.map((m) => m.month)).toEqual(['2026-11', '2026-12']);
      // Досчитанное за сентябрь и октябрь ушло вместе с начислениями.
      expect(v.subject.late!.map((l) => l.month)).toEqual(['2026-11', '2026-12']);
      const last = (await inA((tx) => readHistory(tx, 'contractor', cpA))).at(-1)!;
      expect(last.reason).toBe('ошиблись');
      expect(last.changes).toContainEqual({ field: 'feeFromStart', from: '2026-09-01', to: false });
    });

    it('«Что изменится» — только в своей организации и области', async () => {
      const change = [
        { type: 'tariff' as const, amount: som(1), period: 'M' as const, from: '2027-01' },
      ];
      expect(await inA((tx) => feeImpactOf(tx, cpB, change, ctx))).toBeNull();
      expect(await inB((tx) => feeImpactOf(tx, cpA, change, ctx))).toBeNull();
      expect(
        await inA((tx) => feeImpactOf(tx, cpA, change, { ...ctx, scope: sql`false` })),
      ).toBeNull();
      expect(await inA((tx) => feeImpactOf(tx, cpA, change, ctx))).not.toBeNull();
    });
  },
);
