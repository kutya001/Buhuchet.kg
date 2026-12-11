import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrgContext } from '../context';
import { createContractor, type ContractorFields } from './contractors';
import { createOrganization, type CreatedOrganization } from '../organizations';
import { createDueReports } from '../reports/reports';
import {
  assignments,
  contractorFeeMonths,
  contractorPlaces,
  reports,
  reportTypes,
} from '../schema';
import { readSpecJson } from '../spec-data';
import { seedPermissions, seedRoleTemplates } from '../seed';
import {
  createTestDatabase,
  databaseAvailable,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from '../testing';

/**
 * Доработки 11.12.2026, этап 0 пакета мест учёта: миграция мест учёта — изоляция организаций, правило
 * «контрагент + вид + период + версия + место = один отчёт», создание отчётов по местам задачей по расписанию
 * (повтор без дублей), признак видов «Сдаётся по месту учёта» и отметка месяца «отчёты создаются».
 */
const TODAY = '2026-12-11';

const fields = (patch: Partial<ContractorFields> = {}): ContractorFields => ({
  name: 'ОсОО «Бишкек Стройсервис»',
  inn: '01204201610150',
  phone: '+996555123456',
  kind: 'regular',
  formCode: 'ФС-01',
  regimeCode: 'РЕЖ-01',
  regime2Code: null,
  gked: '46.34.0',
  gkedExtra: [],
  taxOfficeCode: 'ugns-bishkek-lenin',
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

const TARIFF = { amount: 500_000, period: 'M' as const, validFrom: '2026-09-01', note: '' };

/** Отказ базы с кодом ошибки (42501 — права и политика, 23505 — уникальность, 23514 — CHECK). */
const pgError = (code: string, constraint?: string) =>
  expect.objectContaining({
    cause: expect.objectContaining(constraint ? { code, constraint_name: constraint } : { code }),
  });

describe.skipIf(!databaseAvailable())(
  'Места учёта контрагента (этап 0, доработки 11.12.2026)',
  () => {
    let db: TestDatabase;
    let a: CreatedOrganization;
    let b: CreatedOrganization;
    let cpA = '';
    let cpB = '';
    let placeA = '';
    const inA = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
      withOrgContext(db.app.db, { orgId: a.orgId, userId: a.ownerUserId }, fn);
    const inB = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
      withOrgContext(db.app.db, { orgId: b.orgId, userId: b.ownerUserId }, fn);
    const reportsOf = (cp: string, type: string) =>
      inA((tx) =>
        tx
          .select({ start: reports.periodStart, place: reports.placeId, status: reports.status })
          .from(reports)
          .where(and(eq(reports.contractorId, cp), eq(reports.reportTypeCode, type)))
          .orderBy(asc(reports.periodStart), sql`${reports.placeId} nulls first`),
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
        slug: 'places-a',
        owner: owner('places-owner-a'),
      });
      b = await createOrganization(db.app.db, {
        name: 'Организация Б',
        inn: '02811201810467',
        slug: 'places-b',
        owner: owner('places-owner-b'),
      });
      cpA = await inA((tx) => createContractor(tx, a.orgId, fields(), TARIFF));
      cpB = await inB((tx) => createContractor(tx, b.orgId, fields(), TARIFF));
      placeA = await inA(async (tx) => {
        const [row] = await tx
          .insert(contractorPlaces)
          .values({
            orgId: a.orgId,
            contractorId: cpA,
            taxOfficeCode: 'ugns-bishkek-perv',
            name: 'Склад',
            fromMonth: '2026-11-01',
            reportTypes: ['soc'],
          })
          .returning({ id: contractorPlaces.id });
        return row!.id;
      });
      await inB((tx) =>
        tx.insert(contractorPlaces).values({
          orgId: b.orgId,
          contractorId: cpB,
          taxOfficeCode: 'ugns-bishkek-sverd',
          fromMonth: '2026-11-01',
          reportTypes: ['soc'],
        }),
      );
    }, 120_000);

    afterAll(async () => {
      await db?.drop();
    });

    it('признак «Сдаётся по месту учёта» у видов — по рекомендации плана (вопрос 1)', async () => {
      const rows = await db.admin.db
        .select({ code: reportTypes.code, byPlace: reportTypes.byPlace })
        .from(reportTypes)
        .where(sql`${reportTypes.byPlace} <> ''`)
        .orderBy(asc(reportTypes.code));
      expect(Object.fromEntries(rows.map((r) => [r.code, r.byPlace]))).toEqual({
        enm: 'yes',
        enq: 'yes',
        imh: 'opt',
        imn: 'opt',
        nspm: 'yes',
        nspq: 'yes',
        roy: 'yes',
        royq: 'yes',
        soc: 'yes',
        zem: 'opt',
      });
      await expect(
        db.admin.db.update(reportTypes).set({ byPlace: 'all' }).where(eq(reportTypes.code, 'nds')),
      ).rejects.toThrow(pgError('23514', 'report_types_by_place_check'));
    });

    it('чужая организация не видит места и не может записать место своему контрагенту в чужую организацию', async () => {
      expect(await inA((tx) => tx.select().from(contractorPlaces))).toHaveLength(1);
      expect(await inB((tx) => tx.select().from(contractorPlaces))).toHaveLength(1);
      expect(
        await inB((tx) =>
          tx.select().from(contractorPlaces).where(eq(contractorPlaces.id, placeA)),
        ),
      ).toEqual([]);
      await expect(
        inB((tx) =>
          tx.insert(contractorPlaces).values({
            orgId: a.orgId,
            contractorId: cpA,
            taxOfficeCode: 'ugns-osh',
            fromMonth: '2026-11-01',
          }),
        ),
      ).rejects.toThrow(pgError('42501'));
      // Отчёт организации Б с местом организации А не пройдёт: ключ места — вместе с организацией.
      await expect(
        inB((tx) =>
          tx.update(reports).set({ placeId: placeA }).where(eq(reports.contractorId, cpB)),
        ),
      ).resolves.toBeDefined();
      expect(await db.admin.db.select().from(reports).where(eq(reports.placeId, placeA))).toEqual(
        [],
      );
      expect(await db.app.db.select({ id: contractorPlaces.id }).from(contractorPlaces)).toEqual(
        [],
      );
    });

    it('месяцы места: «по» не раньше «с», первое число; название до 80 знаков', async () => {
      const bad = (patch: Partial<typeof contractorPlaces.$inferInsert>) =>
        inA((tx) =>
          tx.insert(contractorPlaces).values({
            orgId: a.orgId,
            contractorId: cpA,
            taxOfficeCode: 'ugns-osh',
            fromMonth: '2026-11-01',
            ...patch,
          }),
        );
      await expect(bad({ toMonth: '2026-10-01' })).rejects.toThrow(
        pgError('23514', 'contractor_places_to_check'),
      );
      await expect(bad({ fromMonth: '2026-11-05' })).rejects.toThrow(
        pgError('23514', 'contractor_places_from_check'),
      );
      await expect(bad({ name: 'x'.repeat(81) })).rejects.toThrow(
        pgError('23514', 'contractor_places_name_check'),
      );
    });

    it('задача создаёт отчёт основного места и отчёт места учёта; повтор — без дублей; вид без места — один', async () => {
      await inA((tx) =>
        tx.insert(assignments).values([
          { contractorId: cpA, reportTypeCode: 'soc', fromMonth: '2026-09-01' },
          { contractorId: cpA, reportTypeCode: 'nds', fromMonth: '2026-09-01' },
        ]),
      );
      const first = await inA((tx) => createDueReports(tx, { today: TODAY, contractorIds: [cpA] }));
      expect(first).toBeGreaterThan(0);
      const soc = await reportsOf(cpA, 'soc');
      // Текущий и следующий период: по основному месту и по месту учёта (действует с ноября).
      expect(soc.map((r) => [r.start, r.place])).toEqual([
        ['2026-12-01', null],
        ['2026-12-01', placeA],
        ['2027-01-01', null],
        ['2027-01-01', placeA],
      ]);
      expect((await reportsOf(cpA, 'nds')).every((r) => r.place === null)).toBe(true);
      expect(await inA((tx) => createDueReports(tx, { today: TODAY, contractorIds: [cpA] }))).toBe(
        0,
      );
      expect(await reportsOf(cpA, 'soc')).toHaveLength(4);
    });

    it('ключ отчёта: второй отчёт того же места за период не создаётся, основного — тоже', async () => {
      const [r] = await inA((tx) =>
        tx
          .select()
          .from(reports)
          .where(
            and(
              eq(reports.contractorId, cpA),
              eq(reports.reportTypeCode, 'soc'),
              eq(reports.periodStart, '2026-12-01'),
              isNull(reports.placeId),
            ),
          ),
      );
      const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = r!;
      await expect(inA((tx) => tx.insert(reports).values(copy))).rejects.toThrow(
        pgError('23505', 'reports_period_key'),
      );
      await expect(
        inA((tx) => tx.insert(reports).values({ ...copy, placeId: placeA })),
      ).rejects.toThrow(pgError('23505', 'reports_period_key'));
    });

    it('закрытое место: отчёты за периоды после «по» не создаются', async () => {
      await inA((tx) =>
        tx
          .update(contractorPlaces)
          .set({ toMonth: '2026-12-01', updatedBy: a.ownerUserId })
          .where(eq(contractorPlaces.id, placeA)),
      );
      await inA((tx) => tx.delete(reports).where(eq(reports.contractorId, cpA)));
      await inA((tx) => createDueReports(tx, { today: TODAY, contractorIds: [cpA] }));
      expect((await reportsOf(cpA, 'soc')).map((r) => [r.start, r.place])).toEqual([
        ['2026-12-01', null],
        ['2026-12-01', placeA],
        ['2027-01-01', null],
      ]);
    });

    it('месяц «Без обслуживания» с отчётами: отчёты месяца создаются; «Своя сумма» с отчётами — отказ базы', async () => {
      await inA((tx) => tx.delete(reports).where(eq(reports.contractorId, cpA)));
      await inA((tx) =>
        tx.insert(contractorFeeMonths).values({
          orgId: a.orgId,
          contractorId: cpA,
          month: '2026-12-01',
          kind: 'off',
          reason: 'Каникулы',
          withReports: true,
          createdBy: a.ownerUserId,
        }),
      );
      await inA((tx) => createDueReports(tx, { today: TODAY, contractorIds: [cpA] }));
      expect((await reportsOf(cpA, 'nds')).map((r) => r.start)).toContain('2026-12-01');
      await inA((tx) =>
        tx.delete(contractorFeeMonths).where(eq(contractorFeeMonths.contractorId, cpA)),
      );
      await inA((tx) =>
        tx.insert(contractorFeeMonths).values({
          orgId: a.orgId,
          contractorId: cpA,
          month: '2026-12-01',
          kind: 'off',
          reason: 'Каникулы',
          createdBy: a.ownerUserId,
        }),
      );
      await inA((tx) => tx.delete(reports).where(eq(reports.contractorId, cpA)));
      await inA((tx) => createDueReports(tx, { today: TODAY, contractorIds: [cpA] }));
      expect((await reportsOf(cpA, 'nds')).map((r) => r.start)).not.toContain('2026-12-01');
      await expect(
        inA((tx) =>
          tx.insert(contractorFeeMonths).values({
            orgId: a.orgId,
            contractorId: cpA,
            month: '2026-10-01',
            kind: 'own',
            amount: 0,
            reason: 'x',
            withReports: true,
            createdBy: a.ownerUserId,
          }),
        ),
      ).rejects.toThrow(pgError('23514', 'contractor_fee_months_with_reports_check'));
    });
  },
);
