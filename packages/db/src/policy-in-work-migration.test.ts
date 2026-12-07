import { hashPassword } from '@buhuchet/adapters/password';
import { sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrgContext } from './context';
import { createContractor, type ContractorFields } from './contractors/contractors';
import { getOrgPolicy } from './org/org';
import { createOrganization, type CreatedOrganization } from './organizations';
import { seedPermissions, seedRoleTemplates } from './seed';
import { readSpecJson } from './spec-data';
import {
  createTestDatabase,
  databaseAvailable,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from './testing';

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION = readFileSync(
  path.join(here, '../migrations/0187_policy_in_work_partial_pay.sql'),
  'utf8',
);

const fields = (patch: Partial<ContractorFields>): ContractorFields => ({
  name: '',
  inn: '',
  phone: '+996505890076',
  kind: 'regular',
  formCode: 'ФС-01',
  regimeCode: 'РЕЖ-01',
  regime2Code: null,
  gked: '47.11.0',
  gkedExtra: [],
  taxOfficeCode: null,
  bizSize: 'small',
  benefits: [],
  bases: ['employees'],
  responsibleEmployeeId: null,
  head: '',
  contact: '',
  contractNo: '',
  contractDate: null,
  note: '',
  registration: {},
  startDate: '2026-01-15',
  firstMonthMode: 'prorate',
  feeDay: 15,
  paysTo: 'emp',
  gkedConfirmation: null,
  socfundFlags: {},
  socfundTariff: null,
  ...patch,
});

/**
 * Миграция 0187 (доработки 05.12.2026, П3; прототип v195; docs/deviations.md п. О-148): «Статус «В
 * работе» у отчётов» и «Частичная оплата налога» по умолчанию выключены; организации, у которой на день
 * выпуска есть отчёты «В работе» (не прежние версии), переключатель достаётся включённым — статусы
 * отчётов не меняются.
 */
describe.skipIf(!databaseAvailable())('Учётная политика: «Статус «В работе»» при выпуске', () => {
  let db: TestDatabase;
  const orgs: Record<'work' | 'old' | 'none', CreatedOrganization> = {} as never;

  const policyOf = (o: CreatedOrganization) =>
    withOrgContext(db.app.db, { orgId: o.orgId, userId: o.ownerUserId }, (tx) =>
      getOrgPolicy(tx, o.orgId),
    );

  beforeAll(async () => {
    db = await createTestDatabase();
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    await seedPermissions(db.admin.db, refDB.permissions, { update: false });
    await seedRoleTemplates(db.admin.db, refDB.roleTemplates, { update: false });
    await seedAllPlatformDictionaries(db.admin.db);
    let n = 0;
    for (const key of ['work', 'old', 'none'] as const) {
      const i = n++;
      orgs[key] = await createOrganization(db.app.db, {
        name: `Организация ${key}`,
        inn: `0181120181045${i}`,
        slug: `inwork-${key}`,
        owner: {
          fullName: 'Владелец Организации',
          login: `inwork-${key}-owner`,
          passwordHash: await hashPassword('Bh-4821-temp'),
        },
      });
      const o = orgs[key];
      const cp = await withOrgContext(db.app.db, { orgId: o.orgId, userId: o.ownerUserId }, (tx) =>
        createContractor(
          tx,
          o.orgId,
          fields({ name: `ОсОО «${key}»`, inn: `0374409740000${i}` }),
          null,
        ),
      );
      // «В работе» — у первой; у второй — только у прежней версии (уточнённый сдаётся вместо неё).
      const rows: [status: string, revision: number, superseded: boolean][] =
        key === 'work'
          ? [
              ['in_progress', 0, false],
              ['todo', 1, false],
            ]
          : key === 'old'
            ? [
                ['in_progress', 0, true],
                ['todo', 1, false],
              ]
            : [['todo', 0, false]];
      for (const [status, revision, superseded] of rows) {
        await db.admin.db.execute(sql`
          insert into reports (org_id, contractor_id, report_type_code, period, period_start, act,
            revision, superseded, due_base, due_date, status)
          values (${o.orgId}, ${cp}, 'nds', 'M', '2026-10-01', 'both', ${revision}, ${superseded},
            '2026-11-20', '2026-11-20', ${status})
        `);
      }
    }
    // Как до выпуска: столбцов переключателей нет.
    await db.admin.sql.unsafe(`
      ALTER TABLE org_settings DROP COLUMN in_work_status;
      ALTER TABLE org_settings DROP COLUMN partial_pay;
    `);
    await db.admin.sql.begin((tx) => tx.unsafe(MIGRATION));
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('есть отчёты «В работе» — включён; только у прежней версии или нет — выключен; частичная оплата выключена у всех', async () => {
    expect(await policyOf(orgs.work)).toMatchObject({ inWorkStatus: true, partialPay: false });
    expect(await policyOf(orgs.old)).toMatchObject({ inWorkStatus: false, partialPay: false });
    expect(await policyOf(orgs.none)).toMatchObject({ inWorkStatus: false, partialPay: false });
    // Статусы отчётов миграция не меняет.
    const [row] = (await db.admin.db.execute(
      sql`select count(*)::int as n from reports where status = 'in_progress'`,
    )) as unknown as { n: number }[];
    expect(row?.n).toBe(2);
  });

  it('новая организация — оба переключателя выключены', async () => {
    const fresh = await createOrganization(db.app.db, {
      name: 'Новая организация',
      inn: '01811201810459',
      slug: 'inwork-fresh',
      owner: {
        fullName: 'Владелец Новой',
        login: 'inwork-fresh-owner',
        passwordHash: await hashPassword('Bh-4821-temp'),
      },
    });
    expect(await policyOf(fresh)).toMatchObject({ inWorkStatus: false, partialPay: false });
  });

  it('«Витрина данных» читает новые столбцы, как остальные столбцы учётной политики', async () => {
    const [row] = (await db.admin.db.execute(sql`
      select bool_and(has_column_privilege(r, 'public.org_settings', c, 'SELECT')) as ok
      from unnest(array['buhuchet_dm_admin', 'buhuchet_dm_org']) as r,
           unnest(array['in_work_status', 'partial_pay']) as c
    `)) as unknown as { ok: boolean }[];
    expect(row?.ok).toBe(true);
  });
});
