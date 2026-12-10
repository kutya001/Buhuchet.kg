import { FEE_MARK_REASON_MAX, MONEY_AMOUNT_MAX } from '@buhuchet/domain';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrgContext, type OrgContext } from '../context';
import { createContractor, type ContractorFields } from '../contractors/contractors';
import { contractorFeeView, feeDebtorList, feeLedgers } from './fees';
import { createOrganization, type CreatedOrganization } from '../organizations';
import { contractorFeeLate, contractorFeeMonths, contractors } from '../schema';
import { readSpecJson } from '../spec-data';
import { seedPermissions, seedRoleTemplates } from '../seed';
import {
  createTestDatabase,
  databaseAvailable,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from '../testing';

/**
 * Доработки 10.12.2026 (параметры оплаты), этап 0: миграция 0196 — галочка «Начислить и за месяцы до
 * заведения в программе», отметки месяца «Без обслуживания» и «Своя сумма», досчитанная задним числом
 * часть начисления со сроком. Изоляция организаций, проверки столбцов и расчёт по ним во вкладке
 * «Обслуживание» (`feeSubjects`).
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

const TARIFF = { amount: som(5_000), period: 'M' as const, validFrom: '2026-09-01', note: '' };

/** Отказ базы с кодом ошибки (42501 — права и политика, 23503 — ключ, 23505 — уникальность, 23514 — CHECK). */
const pgError = (code: string, constraint?: string) =>
  expect.objectContaining({
    cause: expect.objectContaining(constraint ? { code, constraint_name: constraint } : { code }),
  });

describe.skipIf(!databaseAvailable())(
  'Плата за обслуживание: отметки месяца и досчитанные части (0196)',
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
    const view = (id: string) =>
      inA((tx) => contractorFeeView(tx, id, { today: TODAY, scope: undefined }));
    const mark = (patch: Partial<typeof contractorFeeMonths.$inferInsert> = {}) => ({
      orgId: a.orgId,
      contractorId: cpA,
      month: '2026-10-01',
      kind: 'off' as const,
      reason: 'Каникулы',
      createdBy: a.ownerUserId,
      ...patch,
    });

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
        slug: 'fee-months-a',
        owner: owner('fee-months-owner-a'),
      });
      b = await createOrganization(db.app.db, {
        name: 'Организация Б',
        inn: '02811201810467',
        slug: 'fee-months-b',
        owner: owner('fee-months-owner-b'),
      });
      cpA = await inA((tx) => createContractor(tx, a.orgId, fields(), TARIFF));
      cpB = await inB((tx) => createContractor(tx, b.orgId, fields(), TARIFF));
      // Завели в ноябре, обслуживание — с сентября: без галочки начисления идут с ноября.
      await db.admin.db
        .update(contractors)
        .set({ createdAt: new Date('2026-11-12T10:00:00+06:00') })
        .where(sql`true`);
    }, 120_000);

    afterAll(async () => {
      await db?.drop();
    });

    it('новый контрагент — без галочки, отметок и досчитанных частей; начисления с месяца заведения', async () => {
      const [row] = await db.admin.db.select().from(contractors).where(eq(contractors.id, cpA));
      expect(row?.feeFromStart).toBe(false);
      const v = (await view(cpA))!;
      expect(v.fees.months.map((m) => [m.month, m.charge, m.mark])).toEqual([
        ['2026-11', som(5_000), null],
        ['2026-12', som(5_000), null],
      ]);
      expect(v.fees).toMatchObject({ debt: som(10_000), soon: 0 });
    });

    it('галочка, отметки и досчитанная часть читаются в расчёт вкладки «Обслуживание»', async () => {
      await db.admin.db
        .update(contractors)
        .set({ feeFromStart: true })
        .where(eq(contractors.id, cpA));
      await inA((tx) =>
        tx
          .insert(contractorFeeMonths)
          .values([
            mark({ month: '2026-10-01', kind: 'off' }),
            mark({ month: '2026-11-01', kind: 'own', amount: som(2_500), rateAmount: som(5_000) }),
          ]),
      );
      // Сентябрь досчитан задним числом, срок — 05.01.2027: в долге, но не просрочен.
      await inA((tx) =>
        tx.insert(contractorFeeLate).values({
          orgId: a.orgId,
          contractorId: cpA,
          month: '2026-09-01',
          amount: som(5_000),
          dueDate: '2027-01-05',
        }),
      );
      const v = (await view(cpA))!;
      expect(v.fees.months.map((m) => [m.month, m.charge, m.mark, m.over, m.soon])).toEqual([
        ['2026-09', som(5_000), null, 0, som(5_000)],
        ['2026-10', 0, 'off', 0, 0],
        ['2026-11', som(2_500), 'own', som(2_500), 0],
        ['2026-12', som(5_000), null, som(5_000), 0],
      ]);
      expect(v.fees).toMatchObject({ debt: som(7_500), soon: som(5_000) });
      expect(v.fees.months[0]).toMatchObject({ overdue: false, soonDue: '2027-01-05' });
      // Все контрагенты сразу (аналитика, «Должники», столбец списка): те же отметки и досчитанное.
      const all = await inA((tx) => feeLedgers(tx, { scope: undefined, today: TODAY }));
      expect(all.get(cpA)).toEqual(v.fees);
      const debtors = await inA((tx) => feeDebtorList(tx, { scope: undefined, today: TODAY }));
      expect(debtors.find((d) => d.id === cpA)?.fees).toMatchObject({
        debt: som(7_500),
        soon: som(5_000),
      });
      // У организации Б отметок организации А нет.
      const allB = await inB((tx) => feeLedgers(tx, { scope: undefined, today: TODAY }));
      expect([...allB.keys()]).toEqual([cpB]);
      expect(allB.get(cpB)!.months.every((m) => m.mark === null && m.soon === 0)).toBe(true);
    });

    it('чужая организация отметок и досчитанных частей не видит, не меняет и не удаляет', async () => {
      expect(await inB((tx) => tx.select().from(contractorFeeMonths))).toEqual([]);
      expect(await inB((tx) => tx.select().from(contractorFeeLate))).toEqual([]);
      expect(
        await inB((tx) => tx.update(contractorFeeMonths).set({ reason: 'Взлом' }).returning()),
      ).toEqual([]);
      expect(await inB((tx) => tx.delete(contractorFeeLate).returning())).toEqual([]);
      const marks = await db.admin.db.select().from(contractorFeeMonths);
      expect(marks.map((m) => m.reason)).toEqual(['Каникулы', 'Каникулы']);
      expect(await db.admin.db.select().from(contractorFeeLate)).toHaveLength(1);
      // Досчитанное роль приложения не правит вовсе (только удалить и вставить набором).
      await expect(
        inB((tx) => tx.update(contractorFeeLate).set({ amount: 1 }).returning()),
      ).rejects.toEqual(pgError('42501'));
      expect(await inB((tx) => tx.delete(contractorFeeMonths).returning())).toEqual([]);
      expect(await db.admin.db.select().from(contractorFeeMonths)).toHaveLength(2);
      // Строку с чужим org_id не вставить (политика), со своим — на чужого контрагента (составной ключ).
      await expect(
        inB((tx) => tx.insert(contractorFeeMonths).values(mark({ month: '2026-12-01' }))),
      ).rejects.toEqual(pgError('42501'));
      await expect(
        inB((tx) =>
          tx
            .insert(contractorFeeMonths)
            .values(mark({ orgId: b.orgId, month: '2026-12-01', createdBy: b.ownerUserId })),
        ),
      ).rejects.toEqual(pgError('23503', 'contractor_fee_months_contractor_fk'));
      await expect(
        inB((tx) =>
          tx.insert(contractorFeeLate).values({
            orgId: b.orgId,
            contractorId: cpA,
            month: '2026-12-01',
            amount: 1,
            dueDate: TODAY,
          }),
        ),
      ).rejects.toEqual(pgError('23503', 'contractor_fee_late_contractor_fk'));
      // Расчёт чужого контрагента своих отметок не получает.
      const vB = (await inB((tx) =>
        contractorFeeView(tx, cpB, { today: TODAY, scope: undefined }),
      ))!;
      expect(vB.fees.months.every((m) => m.mark === null && m.soon === 0)).toBe(true);
    });

    it('без контекста организации не видно ничего', async () => {
      expect(await db.app.db.select().from(contractorFeeMonths)).toEqual([]);
      expect(await db.app.db.select().from(contractorFeeLate)).toEqual([]);
    });

    it('проверки столбцов: одна отметка на месяц, сумма только у своей, причина, первый день месяца', async () => {
      const bad: [ReturnType<typeof mark>, string, string][] = [
        // Вторая отметка того же месяца.
        [
          mark({ month: '2026-10-01', kind: 'own', amount: 0 }),
          '23505',
          'contractor_fee_months_month_key',
        ],
        // «Без обслуживания» с суммой, «Своя сумма» без суммы, с отрицательной и сверх предела.
        [
          mark({ month: '2027-01-01', amount: som(1) }),
          '23514',
          'contractor_fee_months_amount_check',
        ],
        [mark({ month: '2027-01-01', kind: 'own' }), '23514', 'contractor_fee_months_amount_check'],
        [
          mark({ month: '2027-01-01', kind: 'own', amount: -1 }),
          '23514',
          'contractor_fee_months_amount_check',
        ],
        [
          mark({ month: '2027-01-01', kind: 'own', amount: 0, rateAmount: -1 }),
          '23514',
          'contractor_fee_months_amount_check',
        ],
        [
          mark({ month: '2027-01-01', kind: 'own', amount: MONEY_AMOUNT_MAX + 1 }),
          '23514',
          'contractor_fee_months_amount_check',
        ],
        // Причина пустая и длиннее предела, месяц не с первого числа, неизвестная отметка (её первой
        // отсекает проверка суммы: CHECK идут по имени).
        [
          mark({ month: '2027-01-01', reason: '   ' }),
          '23514',
          'contractor_fee_months_reason_check',
        ],
        [
          mark({ month: '2027-01-01', reason: 'я'.repeat(FEE_MARK_REASON_MAX + 1) }),
          '23514',
          'contractor_fee_months_reason_check',
        ],
        [mark({ month: '2027-01-15' }), '23514', 'contractor_fee_months_month_check'],
        [
          mark({ month: '2027-01-01', kind: 'pause' as 'off' }),
          '23514',
          'contractor_fee_months_amount_check',
        ],
      ];
      for (const [row, code, constraint] of bad)
        await expect(inA((tx) => tx.insert(contractorFeeMonths).values(row))).rejects.toEqual(
          pgError(code, constraint),
        );
      // Своя сумма 0 — можно: за месяц не платит, а отчёты сдаём; причина ровно в предел — можно.
      await inA((tx) =>
        tx.insert(contractorFeeMonths).values(
          mark({
            month: '2027-01-01',
            kind: 'own',
            amount: 0,
            reason: 'я'.repeat(FEE_MARK_REASON_MAX),
          }),
        ),
      );
      const late = (patch: Partial<typeof contractorFeeLate.$inferInsert>) => ({
        orgId: a.orgId,
        contractorId: cpA,
        month: '2027-02-01',
        amount: 1,
        dueDate: '2027-03-05',
        ...patch,
      });
      for (const [row, code, constraint] of [
        [late({ amount: 0 }), '23514', 'contractor_fee_late_amount_check'],
        [late({ month: '2027-02-02' }), '23514', 'contractor_fee_late_month_check'],
        [late({ month: '2026-09-01' }), '23505', 'contractor_fee_late_month_key'],
      ] as const)
        await expect(inA((tx) => tx.insert(contractorFeeLate).values(row))).rejects.toEqual(
          pgError(code, constraint),
        );
    });

    it('отметку ставят и правят только от своего имени; контрагента, автора и досчитанное не переписать', async () => {
      // Автор — не вошедший: политика вставки.
      await expect(
        inA((tx) =>
          tx.insert(contractorFeeMonths).values(mark({ month: '2027-03-01', createdBy: null })),
        ),
      ).rejects.toEqual(pgError('42501'));
      const [row] = await inA((tx) =>
        tx
          .insert(contractorFeeMonths)
          .values(mark({ month: '2027-03-01' }))
          .returning(),
      );
      // Правка без отметки «кто правил» — политика правки; с ней — можно.
      await expect(
        inA((tx) =>
          tx
            .update(contractorFeeMonths)
            .set({ reason: 'Другая' })
            .where(eq(contractorFeeMonths.id, row!.id)),
        ),
      ).rejects.toEqual(pgError('42501'));
      await inA((tx) =>
        tx
          .update(contractorFeeMonths)
          .set({ reason: 'Другая', updatedBy: a.ownerUserId, version: 2 })
          .where(eq(contractorFeeMonths.id, row!.id)),
      );
      // Контрагента, месяц и автора отметки роль приложения не меняет; досчитанное — только удалить и вставить.
      for (const patch of [
        { contractorId: cpA },
        { month: '2027-04-01' },
        { createdBy: a.ownerUserId },
      ])
        await expect(
          inA((tx) =>
            tx
              .update(contractorFeeMonths)
              .set({ ...patch, updatedBy: a.ownerUserId })
              .where(eq(contractorFeeMonths.id, row!.id)),
          ),
        ).rejects.toEqual(pgError('42501'));
      await expect(
        inA((tx) => tx.update(contractorFeeLate).set({ amount: som(1) })),
      ).rejects.toEqual(pgError('42501'));
      await inA((tx) => tx.delete(contractorFeeMonths).where(eq(contractorFeeMonths.id, row!.id)));
    });

    it('удаление контрагента удаляет его отметки и досчитанные части', async () => {
      const cp = await inA((tx) =>
        createContractor(
          tx,
          a.orgId,
          fields({ name: 'ИП Временный', inn: '21503198700015' }),
          TARIFF,
        ),
      );
      await inA((tx) => tx.insert(contractorFeeMonths).values(mark({ contractorId: cp })));
      await inA((tx) =>
        tx.insert(contractorFeeLate).values({
          orgId: a.orgId,
          contractorId: cp,
          month: '2026-11-01',
          amount: 1,
          dueDate: TODAY,
        }),
      );
      await db.admin.db.delete(contractors).where(eq(contractors.id, cp));
      expect(
        await db.admin.db
          .select()
          .from(contractorFeeMonths)
          .where(eq(contractorFeeMonths.contractorId, cp)),
      ).toEqual([]);
      expect(
        await db.admin.db
          .select()
          .from(contractorFeeLate)
          .where(eq(contractorFeeLate.contractorId, cp)),
      ).toEqual([]);
    });
  },
);
