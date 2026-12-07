import { RecordNotFoundError } from '@buhuchet/domain';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrgContext } from '../context';
import { applyBulkParams, bulkParamContractors } from './contractor-bulk-params';
import type { ServiceTexts } from './contractor-service';
import { createContractor, type ContractorFields } from './contractors';
import { createOrganization, type CreatedOrganization } from '../organizations';
import { auditLog, contractorPages, contractors } from '../schema';
import {
  createTestDatabase,
  databaseAvailable,
  seedAccessReference,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from '../testing';

/*
 * «Изменить параметры» у выбранных контрагентов (доработки 03.12.2026, часть Б, П2): все изменения
 * запроса — одной транзакцией (сбой на любом контрагенте отменяет уже записанное у остальных), чужая
 * организация не видна.
 */

const contractor = (inn: string): ContractorFields => ({
  name: `ОсОО «Параметры ${inn.slice(-3)}»`,
  inn,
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
  startDate: '2026-01-01',
  firstMonthMode: 'full',
  feeDay: 10,
  paysTo: 'emp',
  gkedConfirmation: null,
});

describe.skipIf(!databaseAvailable())('«Изменить параметры» у выбранных: запись', () => {
  let db: TestDatabase;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  let ids: string[] = [];
  const inA = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
    withOrgContext(db.app.db, { orgId: a.orgId, userId: a.ownerUserId }, fn);
  const inB = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
    withOrgContext(db.app.db, { orgId: b.orgId, userId: b.ownerUserId }, fn);

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedAccessReference(db.admin.db);
    await seedAllPlatformDictionaries(db.admin.db);
    const owner = (login: string) => ({ fullName: 'Владелец', login, passwordHash: 'x' });
    a = await createOrganization(db.app.db, {
      name: 'Организация А',
      inn: '01811201810456',
      slug: 'bulk-a',
      owner: owner('bulk-owner-a'),
    });
    b = await createOrganization(db.app.db, {
      name: 'Организация Б',
      inn: '02811201810457',
      slug: 'bulk-b',
      owner: owner('bulk-owner-b'),
    });
    ids = [
      await inA((tx) => createContractor(tx, a.orgId, contractor('03807819461911'), null)),
      await inA((tx) => createContractor(tx, a.orgId, contractor('03807819461922'), null)),
    ];
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('одна транзакция: сбой у второго контрагента отменяет записанное у первого', async () => {
    let codes = 0;
    await expect(
      inA(async (tx) => {
        const cs = await bulkParamContractors(tx, ids, undefined, true);
        await applyBulkParams(tx, {
          contractors: cs,
          change: new Map(ids.map((id) => [id, ['pays', 'page'] as const])),
          values: { pays: 'org', page: 'on' },
          pauseFrom: '2026-11',
          today: '2026-10-18',
          scope: undefined,
          serviceTexts: {} as ServiceTexts,
          // Код страницы второго контрагента не получился: к этому моменту у обоих уже записаны
          // «Деньги на налоги», у первого — и страница.
          newCode: () => {
            codes++;
            if (codes > 1) throw new Error('сбой');
            return '482915';
          },
        });
      }),
    ).rejects.toThrow('сбой');
    expect(codes).toBe(2);
    const rows = await db.admin.db
      .select({ paysTo: contractors.paysTo, version: contractors.version })
      .from(contractors)
      .where(inArray(contractors.id, ids));
    expect(rows).toEqual([
      { paysTo: 'emp', version: 1 },
      { paysTo: 'emp', version: 1 },
    ]);
    expect(
      await db.admin.db
        .select()
        .from(contractorPages)
        .where(inArray(contractorPages.contractorId, ids)),
    ).toEqual([]);
    const [marked] = await db.admin.db
      .select({ n: sql<number>`count(*)::int` })
      .from(auditLog)
      .where(
        and(
          inArray(auditLog.contractorId, ids),
          sql`${auditLog.changes} @> '[{"field":"bulk"}]'::jsonb`,
        ),
      );
    expect(marked?.n).toBe(0);
  });

  it('чужая организация: контрагенты А в контексте Б — «не найден», данные не меняются', async () => {
    await expect(
      inB((tx) => bulkParamContractors(tx, ids, undefined, true)),
    ).rejects.toBeInstanceOf(RecordNotFoundError);
    await expect(
      inB((tx) => bulkParamContractors(tx, [ids[0]!], undefined, false)),
    ).rejects.toBeInstanceOf(RecordNotFoundError);
    // Свои — найдены, у каждого номер, название и версия.
    const own = await inA((tx) => bulkParamContractors(tx, ids, undefined, false));
    expect(own.map((c) => c.id).sort()).toEqual([...ids].sort());
    expect(own.every((c) => c.version === 1 && !c.archived && !c.pageOn)).toBe(true);
    expect(
      (
        await db.admin.db
          .select({ paysTo: contractors.paysTo })
          .from(contractors)
          .where(eq(contractors.id, ids[0]!))
      )[0],
    ).toEqual({ paysTo: 'emp' });
  });
});
