import { formatText, placeWorstReport, UI_TEXTS, type Translate } from '@buhuchet/domain';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrgContext } from '../context';
import { createContractor, type ContractorFields } from './contractors';
import { createOrganization, type CreatedOrganization } from '../organizations';
import { matrixPlaces } from '../reports/matrix-places';
import { createDueReports, createMonthReports, placePastReports } from '../reports/reports';
import {
  assignments,
  contractorFeeMonths,
  contractors,
  contractorPlaces,
  reports,
  reportTypes,
  statusHistory,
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
const t: Translate = (key, params) => formatText(UI_TEXTS[key].ru, params);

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
            createdBy: a.ownerUserId,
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
          createdBy: b.ownerUserId,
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
        infr: 'yes',
        nspm: 'yes',
        nspq: 'yes',
        roy: 'yes',
        roym: 'yes',
        royq: 'yes',
        roys: 'yes',
        soc: 'yes',
        zem: 'opt',
      });
      await expect(
        db.admin.db.update(reportTypes).set({ byPlace: 'all' }).where(eq(reportTypes.code, 'nds')),
      ).rejects.toThrow(pgError('23514', 'report_types_by_place_check'));
    });

    it('чужая организация не видит, не меняет и не удаляет места; отчёт — только с местом своего контрагента', async () => {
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
            createdBy: b.ownerUserId,
          }),
        ),
      ).rejects.toThrow(pgError('42501'));
      // Место своей организации, но контрагента чужой — составной ключ на контрагента.
      await expect(
        inB((tx) =>
          tx.insert(contractorPlaces).values({
            orgId: b.orgId,
            contractorId: cpA,
            taxOfficeCode: 'ugns-osh',
            fromMonth: '2026-11-01',
            createdBy: b.ownerUserId,
          }),
        ),
      ).rejects.toThrow(pgError('23503', 'contractor_places_contractor_fk'));
      expect(
        await inB((tx) =>
          tx
            .update(contractorPlaces)
            .set({ name: 'Чужое', updatedBy: b.ownerUserId })
            .where(eq(contractorPlaces.id, placeA))
            .returning({ id: contractorPlaces.id }),
        ),
      ).toEqual([]);
      const [kept] = await db.admin.db
        .select({ name: contractorPlaces.name })
        .from(contractorPlaces)
        .where(eq(contractorPlaces.id, placeA));
      expect(kept?.name).toBe('Склад');
      // Удалять места нельзя никому (закрывают месяцем «по»).
      await expect(
        inA((tx) => tx.delete(contractorPlaces).where(eq(contractorPlaces.id, placeA))),
      ).rejects.toThrow(pgError('42501'));
      // Автор места — только тот, кто вошёл.
      await expect(
        inA((tx) =>
          tx.insert(contractorPlaces).values({
            orgId: a.orgId,
            contractorId: cpA,
            taxOfficeCode: 'ugns-osh',
            fromMonth: '2026-11-01',
            createdBy: b.ownerUserId,
          }),
        ),
      ).rejects.toThrow(pgError('42501'));
      // Отчёт организации Б не получит место организации А, а отчёт другого контрагента А — место cpA.
      await inB((tx) =>
        tx
          .insert(assignments)
          .values({ contractorId: cpB, reportTypeCode: 'soc', fromMonth: '2026-09-01' }),
      );
      expect(
        await inB((tx) => createDueReports(tx, { today: TODAY, contractorIds: [cpB] })),
      ).toBeGreaterThan(0);
      const oneMain = (cp: string) =>
        sql`${reports.id} = (select r0.id from reports r0 where r0.contractor_id = ${cp} and r0.place_id is null order by r0.period_start limit 1)`;
      await expect(
        inB((tx) => tx.update(reports).set({ placeId: placeA }).where(oneMain(cpB))),
      ).rejects.toThrow(pgError('23503', 'reports_place_fk'));
      const cpA2 = await inA((tx) =>
        createContractor(tx, a.orgId, fields({ inn: '01204201610151' }), TARIFF),
      );
      await inA((tx) =>
        tx
          .insert(assignments)
          .values({ contractorId: cpA2, reportTypeCode: 'soc', fromMonth: '2026-09-01' }),
      );
      await inA((tx) => createDueReports(tx, { today: TODAY, contractorIds: [cpA2] }));
      await expect(
        inA((tx) => tx.update(reports).set({ placeId: placeA }).where(oneMain(cpA2))),
      ).rejects.toThrow(pgError('23503', 'reports_place_fk'));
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
            createdBy: a.ownerUserId,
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

    it('отчёты за месяцы (возврат обслуживания): основного места и места учёта, повтор без дублей', async () => {
      await inA((tx) => tx.delete(reports).where(eq(reports.contractorId, cpA)));
      const months = ['2026-11'] as const;
      const made = await inA((tx) =>
        createMonthReports(tx, { contractorId: cpA, months, today: TODAY }),
      );
      expect(made).toBeGreaterThan(0);
      expect((await reportsOf(cpA, 'soc')).map((r) => [r.start, r.place])).toEqual([
        ['2026-11-01', null],
        ['2026-11-01', placeA],
      ]);
      expect(
        await inA((tx) => createMonthReports(tx, { contractorId: cpA, months, today: TODAY })),
      ).toBe(0);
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

    it('«Прошлые периоды» места (П3, прототип v210 `plPast`): периоды до текущего, где место действует; создаёт с причиной, повтор — пусто', async () => {
      const cp = await inA((tx) =>
        createContractor(
          tx,
          a.orgId,
          fields({
            inn: '01204201610978',
            name: 'ОсОО «Прошлые периоды»',
            startDate: '2026-06-01',
          }),
          { ...TARIFF, validFrom: '2026-06-01' },
        ),
      );
      await inA((tx) =>
        tx
          .insert(assignments)
          .values({ contractorId: cp, reportTypeCode: 'soc', fromMonth: '2026-06-01' }),
      );
      await inA((tx) => createDueReports(tx, { today: TODAY, contractorIds: [cp] }));
      const place = { from: '2026-08' as const, to: null, types: ['soc'] };
      const starts = (list: { start: string }[]) => list.map((x) => x.start);
      // Новое место с августа: август–ноябрь; декабрь и январь создаёт задача, июнь–июль — до места.
      const preview = await inA((tx) =>
        placePastReports(tx, { contractorId: cp, placeId: null, place, today: TODAY }),
      );
      expect(starts(preview)).toEqual(['2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01']);
      expect(preview[0]).toMatchObject({ typeCode: 'soc', period: 'M' });
      // «По месяц» сентябрь — только август и сентябрь.
      expect(
        starts(
          await inA((tx) =>
            placePastReports(tx, {
              contractorId: cp,
              placeId: null,
              place: { ...place, to: '2026-09' },
              today: TODAY,
            }),
          ),
        ),
      ).toEqual(['2026-08-01', '2026-09-01']);
      const pl = await inA(async (tx) => {
        const [row] = await tx
          .insert(contractorPlaces)
          .values({
            orgId: a.orgId,
            contractorId: cp,
            taxOfficeCode: 'ugns-bishkek-perv',
            fromMonth: '2026-08-01',
            reportTypes: ['soc'],
            createdBy: a.ownerUserId,
          })
          .returning({ id: contractorPlaces.id });
        return row!.id;
      });
      await inA((tx) =>
        placePastReports(tx, {
          contractorId: cp,
          placeId: pl,
          place,
          today: TODAY,
          create: {
            placeId: pl,
            reason: 'Создан за прошлый период по месту учёта Первомайский р-н',
          },
        }),
      );
      const made = await inA((tx) =>
        tx
          .select({ id: reports.id, start: reports.periodStart, status: reports.status })
          .from(reports)
          .where(and(eq(reports.contractorId, cp), eq(reports.placeId, pl)))
          .orderBy(asc(reports.periodStart)),
      );
      expect(made.map((r) => [r.start, r.status])).toEqual([
        ['2026-08-01', 'todo'],
        ['2026-09-01', 'todo'],
        ['2026-10-01', 'todo'],
        ['2026-11-01', 'todo'],
      ]);
      const reasons = await inA((tx) =>
        tx
          .select({ reason: statusHistory.reason })
          .from(statusHistory)
          .where(eq(statusHistory.entityId, made[0]!.id)),
      );
      expect(reasons.map((r) => r.reason)).toEqual([
        'Создан за прошлый период по месту учёта Первомайский р-н',
      ]);
      // Основное место прошлые не получило; повтор для места — пусто.
      expect(
        (await reportsOf(cp, 'soc')).filter((r) => r.place === null && r.start < '2026-12-01'),
      ).toEqual([]);
      expect(
        await inA((tx) =>
          placePastReports(tx, { contractorId: cp, placeId: pl, place, today: TODAY }),
        ),
      ).toEqual([]);
      // Чужая организация не видит контрагента: в её контексте прошлых периодов нет.
      expect(
        await inB((tx) =>
          placePastReports(tx, { contractorId: cp, placeId: null, place, today: TODAY }),
        ),
      ).toEqual([]);
    });

    it('«Прошлые периоды» места: окно назад — 12 месяцев и 4 квартала; месяц «Без обслуживания» не предлагается', async () => {
      const cp = await inA((tx) =>
        createContractor(
          tx,
          a.orgId,
          fields({ inn: '01204201610994', name: 'ОсОО «Окно назад»', startDate: '2025-01-01' }),
          { ...TARIFF, validFrom: '2025-01-01' },
        ),
      );
      await inA((tx) =>
        tx.insert(assignments).values([
          { contractorId: cp, reportTypeCode: 'soc', fromMonth: '2025-01-01' },
          { contractorId: cp, reportTypeCode: 'nspq', fromMonth: '2025-01-01' },
        ]),
      );
      await inA((tx) =>
        tx.insert(contractorFeeMonths).values({
          orgId: a.orgId,
          contractorId: cp,
          month: '2026-03-01',
          kind: 'off',
          reason: 'Каникулы',
          createdBy: a.ownerUserId,
        }),
      );
      const items = await inA((tx) =>
        placePastReports(tx, {
          contractorId: cp,
          placeId: null,
          place: { from: '2025-01', to: null, types: ['soc', 'nspq'] },
          today: TODAY,
        }),
      );
      const soc = items.filter((x) => x.typeCode === 'soc').map((x) => x.start);
      // 12 месяцев до декабря 2026: с декабря 2025 по ноябрь 2026, без марта «Без обслуживания».
      expect([...soc].sort()).toEqual([
        '2025-12-01',
        '2026-01-01',
        '2026-02-01',
        '2026-04-01',
        '2026-05-01',
        '2026-06-01',
        '2026-07-01',
        '2026-08-01',
        '2026-09-01',
        '2026-10-01',
        '2026-11-01',
      ]);
      // Кварталы: четыре до текущего (IV квартал 2026), старше — нет.
      const quarters = items.filter((x) => x.typeCode === 'nspq').map((x) => x.start);
      expect([...quarters].sort()).toEqual([
        '2025-10-01',
        '2026-01-01',
        '2026-04-01',
        '2026-07-01',
      ]);
    });

    it('«Кто что сдаёт» по районам (П4, прототип v210 `mxPlRows`): основное и действующее место, ближайший несданный отчёт, худший статус', async () => {
      const cp = await inA((tx) =>
        createContractor(
          tx,
          a.orgId,
          fields({ inn: '01204201610986', name: 'ОсОО «Сетка»' }),
          TARIFF,
        ),
      );
      await inA((tx) =>
        tx.insert(assignments).values([
          { contractorId: cp, reportTypeCode: 'soc', fromMonth: '2026-09-01' },
          { contractorId: cp, reportTypeCode: 'nds', fromMonth: '2026-09-01' },
        ]),
      );
      const pl = await inA(async (tx) => {
        const [row] = await tx
          .insert(contractorPlaces)
          .values({
            orgId: a.orgId,
            contractorId: cp,
            taxOfficeCode: 'ugns-bishkek-perv',
            name: 'Магазин',
            fromMonth: '2026-09-01',
            reportTypes: ['soc'],
            createdBy: a.ownerUserId,
          })
          .returning({ id: contractorPlaces.id });
        return row!.id;
      });
      await inA((tx) =>
        createMonthReports(tx, { contractorId: cp, months: ['2026-10'], today: TODAY }),
      );
      await inA((tx) => createDueReports(tx, { today: TODAY, contractorIds: [cp] }));
      const cells = await inA((tx) =>
        matrixPlaces(tx, { contractorIds: [cp], typeCodes: ['soc', 'nds'], today: TODAY, t }),
      );
      // НДС по месту не сдаётся — клетки нет.
      expect([...cells.keys()]).toEqual([`${cp}|soc`]);
      const rows = cells.get(`${cp}|soc`)!;
      expect(rows.map((x) => [x.placeId, x.name])).toEqual([
        [null, ''],
        [pl, 'Магазин'],
      ]);
      expect(rows[1]!.area).toBe('Первомайский р-н');
      // Ближайший несданный — октябрь (срок прошёл): просрочен, он и худший.
      expect(rows.map((x) => x.report?.due.slice(0, 7))).toEqual(['2026-11', '2026-11']);
      expect(rows.every((x) => x.report?.overdue === true)).toBe(true);
      expect(placeWorstReport(rows)?.overdue).toBe(true);
      // Все несданные основного места сданы — в строке последний сданный; «Не требуется» не в счёт.
      await inA((tx) =>
        tx
          .update(reports)
          .set({ status: 'submitted' })
          .where(
            and(
              eq(reports.contractorId, cp),
              eq(reports.reportTypeCode, 'soc'),
              isNull(reports.placeId),
            ),
          ),
      );
      await inA((tx) =>
        tx
          .update(reports)
          .set({ status: 'not_required' })
          .where(
            and(
              eq(reports.contractorId, cp),
              eq(reports.reportTypeCode, 'soc'),
              isNull(reports.placeId),
              sql`${reports.periodStart} = (select max(r.period_start) from reports r where r.contractor_id = ${cp} and r.report_type_code = 'soc' and r.place_id is null)`,
            ),
          ),
      );
      const mainRows = await inA((tx) =>
        tx
          .select({ id: reports.id, start: reports.periodStart, status: reports.status })
          .from(reports)
          .where(
            and(
              eq(reports.contractorId, cp),
              eq(reports.reportTypeCode, 'soc'),
              isNull(reports.placeId),
            ),
          )
          .orderBy(asc(reports.periodStart)),
      );
      const lastSubmitted = mainRows.filter((r) => r.status === 'submitted').at(-1)!;
      const afterSubmit = (
        await inA((tx) =>
          matrixPlaces(tx, { contractorIds: [cp], typeCodes: ['soc'], today: TODAY, t }),
        )
      ).get(`${cp}|soc`)!;
      expect(afterSubmit[0]!.report).toMatchObject({ status: 'submitted', overdue: false });
      expect(mainRows.at(-1)!.status).toBe('not_required');
      expect(afterSubmit[0]!.report!.id).toBe(lastSubmitted.id);
      // Худший — у места (просрочен), а не у основного (сдан).
      expect(placeWorstReport(afterSubmit)).toBe(afterSubmit[1]!.report);
      // Приостановленный контрагент: срок прошёл, но «просрочен» нет.
      await inA((tx) =>
        tx.update(contractors).set({ serviceStatus: 'paused' }).where(eq(contractors.id, cp)),
      );
      const paused = (
        await inA((tx) =>
          matrixPlaces(tx, { contractorIds: [cp], typeCodes: ['soc'], today: TODAY, t }),
        )
      ).get(`${cp}|soc`)!;
      expect(paused[1]!.report?.overdue).toBe(false);
      await inA((tx) =>
        tx.update(contractors).set({ serviceStatus: 'active' }).where(eq(contractors.id, cp)),
      );
      // Закрытое в прошлом месяце место клетку не даёт.
      await inA((tx) =>
        tx
          .update(contractorPlaces)
          .set({ toMonth: '2026-11-01', updatedBy: a.ownerUserId })
          .where(eq(contractorPlaces.id, pl)),
      );
      expect(
        (
          await inA((tx) =>
            matrixPlaces(tx, { contractorIds: [cp], typeCodes: ['soc'], today: TODAY, t }),
          )
        ).size,
      ).toBe(0);
    });
  },
);
