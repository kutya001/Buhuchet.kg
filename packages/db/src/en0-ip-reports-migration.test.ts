import { and, asc, eq, sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrgContext } from './context';
import { createContractor, type ContractorFields } from './contractors/contractors';
import { createOrganization, type CreatedOrganization } from './organizations';
import {
  createAssignment,
  updateAssignment,
  type AssignmentInput,
  type AssignmentTexts,
} from './reports/reports';
import { assignments, auditLog, reports, statusHistory } from './schema';
import { seedPermissions, seedRoleTemplates } from './seed';
import { readSpecJson } from './spec-data';
import {
  createTestDatabase,
  databaseAvailable,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from './testing';

/*
 * Миграция 0222 (docs/decisions.md п. О-125): отчёты «К сдаче» у ИП на ставке ЕН 0 %, созданные до версий
 * 227 и 228, — «Не требуется»; отчёты, с которыми работали, созданные при другой ставке и чужие правилу
 * не меняются.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION = readFileSync(path.join(here, '../migrations/0222_en0_ip_reports.sql'), 'utf8');
const TODAY = '2026-12-19';
const WHY = 'ЕН 0 %: отчёт не сдаётся (ст. 426 ч. 5 НК)';
const TEXTS: AssignmentTexts = {
  ended: '1',
  restored: '2',
  until: '3',
  past: '4',
  pastMarked: '5',
  pastConfirmed: '6',
  pastConfirmNote: '7',
  ownRuleChanged: '8',
};
const ctx = { today: TODAY, scope: undefined, markPast: false, confirm: false, texts: TEXTS };

const input = (code: string): AssignmentInput => ({
  fromMonth: '2022-01-01',
  untilMonth: null,
  responsibleEmployeeId: null,
  rate: null,
  enRates: [{ code, variant: null }],
  rateAdditions: [],
  dueDay: null,
  ownPeriod: null,
  ownDay: null,
  ownMonth: null,
  fixedAmount: null,
  note: '',
});

const fields = (patch: Partial<ContractorFields>): ContractorFields => ({
  name: '',
  inn: '',
  phone: '+996505890076',
  kind: 'regular',
  formCode: 'ФС-02',
  regimeCode: 'РЕЖ-03',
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
  startDate: '2022-01-01',
  firstMonthMode: 'full',
  feeDay: 15,
  paysTo: 'emp',
  gkedConfirmation: null,
  socfundFlags: {},
  socfundTariff: null,
  ...patch,
});

describe.skipIf(!databaseAvailable())('Миграция 0222: лишние отчёты ИП на ставке ЕН 0 %', () => {
  let db: TestDatabase;
  let org: CreatedOrganization;
  let zero = '';
  let n = 0;
  const inOrg = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
    withOrgContext(db.app.db, { orgId: org.orgId, userId: org.ownerUserId }, fn);
  const exec = (q: ReturnType<typeof sql>) => db.admin.db.execute(q);
  const add = (code: string, patch: Partial<ContractorFields> = {}) =>
    inOrg(async (tx) => {
      const id = await createContractor(
        tx,
        org.orgId,
        fields({ name: `Контрагент ${++n}`, inn: `2030419900020${n}`, ...patch }),
        null,
      );
      await createAssignment(tx, { ...input(code), contractorId: id, reportTypeCode: 'enq' }, ctx);
      return id;
    });
  const linesOf = (contractorId: string) =>
    db.admin.db
      .select()
      .from(reports)
      .where(and(eq(reports.contractorId, contractorId), eq(reports.reportTypeCode, 'enq')))
      .orderBy(asc(reports.periodStart), asc(reports.revision));
  /** Как было до версии 227: отчёты созданы «К сдаче». */
  const asBefore = async (contractorId: string) => {
    await exec(sql`update status_history set to_status = 'todo' where entity_id in
      (select id from reports where contractor_id = ${contractorId})`);
    await exec(sql`update reports set status = 'todo' where contractor_id = ${contractorId}`);
  };
  const run = () => db.admin.sql.begin((tx) => tx.unsafe(MIGRATION));

  beforeAll(async () => {
    db = await createTestDatabase();
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    await seedPermissions(db.admin.db, refDB.permissions, { update: false });
    await seedRoleTemplates(db.admin.db, refDB.roleTemplates, { update: false });
    await seedAllPlatformDictionaries(db.admin.db);
    org = await createOrganization(db.app.db, {
      name: 'Организация',
      inn: '01811201810499',
      slug: 'en0',
      owner: { fullName: 'Владелец', login: 'en0-owner', passwordHash: 'x' },
    });
    zero = await add('ЕНС-15');
    await asBefore(zero);
  });
  afterAll(() => db?.drop());

  it('нетронутые — «Не требуется» с историей, тронутые остаются; повтор и возврат человеком ничего не меняют', async () => {
    const lines = await linesOf(zero);
    expect(lines.length).toBeGreaterThan(10);
    const id = (i: number) => lines[i]!.id;
    const owner = org.ownerUserId;
    // Тронутые: по одному признаку на отчёт.
    await exec(sql`update reports set amount = 100 where id = ${id(0)}`);
    await exec(sql`update reports set paid = 100 where id = ${id(1)}`);
    await exec(sql`insert into status_history (org_id, scale, entity_id, from_status, to_status, actor_user_id)
      values (${org.orgId}, 'report', ${id(2)}, 'in_progress', 'todo', ${owner})`);
    await exec(sql`insert into report_due_changes (org_id, report_id, from_due, to_due, reason_code)
      values (${org.orgId}, ${id(3)}, '2024-11-20', '2024-11-25', 'ПРЧ-001')`);
    await exec(sql`insert into report_tax_lines (org_id, report_id, kind, line_key, label, tax)
      values (${org.orgId}, ${id(4)}, 'rate', 'ЕНС-15', 'ЕНС-15', 0)`);
    await exec(sql`update reports set status = 'in_progress' where id = ${id(5)}`);
    await exec(sql`insert into money_operations (org_id, contractor_id, kind, amount, op_date, holder_kind, report_id)
      values (${org.orgId}, ${zero}, 'pay', 100, '2026-12-01', 'org', ${id(6)})`);
    // Файл отчёта и файл контрагента, прикреплённый к отчёту ссылкой.
    const file = (n: number, kind: string, source: string) =>
      exec(sql`insert into files (id, org_id, contractor_id, source_kind, source_id, name, content_type, size_bytes, storage_key, state, created_by)
        values (${`00000000-0000-4000-8000-00000000022${n}`}, ${org.orgId}, ${zero}, ${kind}, ${source}, 'a.pdf', 'application/pdf', 1,
          ${`org/${org.orgId}/files/00000000-0000-4000-8000-00000000022${n}`}, 'ready', ${owner})`);
    await file(1, 'report', id(7));
    await file(2, 'contractor', zero);
    await exec(sql`insert into file_links (org_id, file_id, source_kind, source_id, created_by)
      values (${org.orgId}, '00000000-0000-4000-8000-000000000222', 'report', ${id(8)}, ${owner})`);
    await exec(sql`with o as (
        insert into money_operations (org_id, contractor_id, kind, amount, total, op_date, holder_kind)
        values (${org.orgId}, ${zero}, 'in', 100, 100, '2026-12-01', 'org') returning id, org_id)
      insert into money_allocations (org_id, operation_id, report_id, amount)
      select org_id, id, ${id(9)}, 100 from o`);
    await exec(sql`update reports set revision = 1 where id = ${id(10)}`);
    await exec(sql`update reports set superseded = true where id = ${id(11)}`);
    const touched = 12;
    expect(lines.length).toBeGreaterThan(touched + 2);
    // «Разовый отчёт»: назначения нет, правило то же. Пауза и возобновление (cause) и сумма, подставленная
    // из назначения, — не работа с отчётом.
    await exec(sql`update reports set assignment_id = null where id = ${id(12)}`);
    await exec(sql`update reports set amount = 100, amount_auto = true where id = ${id(14)}`);
    await exec(sql`insert into status_history (org_id, scale, entity_id, from_status, to_status, cause)
      values (${org.orgId}, 'report', ${id(13)}, 'not_required', 'todo', 'service')`);

    await run();
    const after = await linesOf(zero);
    expect(after.slice(0, touched).map((l) => l.status)).toEqual([
      ...Array<string>(5).fill('todo'),
      'in_progress',
      ...Array<string>(6).fill('todo'),
    ]);
    expect(after.slice(0, touched).map((l) => l.version)).toEqual(Array(touched).fill(1));
    const fixed = after.slice(touched);
    expect(fixed.every((l) => l.status === 'not_required' && l.version === 2)).toBe(true);
    const steps = await db.admin.db
      .select()
      .from(statusHistory)
      .where(eq(statusHistory.reason, WHY));
    expect(steps.map((s) => s.entityId).sort()).toEqual(fixed.map((l) => l.id).sort());
    expect(steps[0]).toMatchObject({
      orgId: org.orgId,
      fromStatus: 'todo',
      toStatus: 'not_required',
      actorUserId: null,
    });
    const [audit] = await db.admin.db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entity, 'report'),
          eq(auditLog.entityId, fixed[0]!.id),
          eq(auditLog.reason, WHY),
        ),
      );
    expect(audit).toMatchObject({
      orgId: org.orgId,
      contractorId: zero,
      changes: [{ field: 'status', from: 'todo', to: 'not_required' }],
      actorUserId: null,
    });

    // Человек вернул отчёт в «К сдаче»: повторный запуск его не трогает.
    const back = fixed[0]!.id;
    await exec(sql`update reports set status = 'todo' where id = ${back}`);
    await exec(sql`insert into status_history (org_id, scale, entity_id, from_status, to_status, is_rollback, reason, actor_user_id)
      values (${org.orgId}, 'report', ${back}, 'not_required', 'todo', true, 'Нужно сдать', ${owner})`);
    const before = await linesOf(zero);
    await run();
    expect(await linesOf(zero)).toEqual(before);
  });

  it('созданные при другой ставке, другая ставка и не ИП — не меняются; созданные после смены на 0 % — меняются', async () => {
    const four = await add('ЕНС-04');
    const firm = await add('ЕНС-15', { formCode: 'ФС-01' });
    const switched = await add('ЕНС-04');
    const archived = await add('ЕНС-15');
    const reformed = await add('ЕНС-15', { formCode: 'ФС-01' });
    const mixed = await add('ЕНС-15');
    const ended = await add('ЕНС-15');
    for (const cp of [archived, mixed, ended]) await asBefore(cp);
    await exec(sql`update contractors set service_status = 'archived' where id = ${archived}`);
    // Форму сменили на ИП после создания отчётов — запись, как у «Изменить» контрагента.
    await exec(sql`update contractors set form_code = 'ФС-02' where id = ${reformed}`);
    await exec(sql`insert into audit_log (org_id, entity, entity_id, contractor_id, action, changes, at)
      values (${org.orgId}, 'contractor', ${reformed}, ${reformed}, 'update',
        '[{"field": "formCode", "from": "ФС-01", "to": "ФС-02"}]'::jsonb, now() + interval '1 second')`);
    // Две ставки: 0 % только одна из них. Разовый отчёт при снятом назначении — ставки уже нет.
    await exec(sql`update assignments set en_rates = en_rates || '[{"code": "ЕНС-04", "variant": null}]'::jsonb
      where contractor_id = ${mixed}`);
    await exec(sql`update assignments set ended_on = '2026-12-01' where contractor_id = ${ended}`);
    await exec(sql`update reports set assignment_id = null where contractor_id = ${ended}`);
    // Ставку сменили на 0 % позже: прежние отчёты сдаются по-настоящему.
    const [asg] = await db.admin.db
      .select()
      .from(assignments)
      .where(eq(assignments.contractorId, switched));
    await inOrg((tx) =>
      updateAssignment(tx, asg!.id, input('ЕНС-15'), { ...ctx, version: asg!.version }),
    );
    // Один отчёт создан уже после смены ставки (как создавала ошибка).
    const late = (await linesOf(switched))[0]!.id;
    await exec(sql`update reports set created_at = now() + interval '1 minute' where id = ${late}`);

    await run();
    for (const cp of [four, firm, archived, reformed, mixed, ended]) {
      const own = await linesOf(cp);
      expect(own.length).toBeGreaterThan(1);
      expect([...new Set(own.map((l) => l.status))]).toEqual(['todo']);
    }
    const lines = await linesOf(switched);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.filter((l) => l.status === 'not_required').map((l) => l.id)).toEqual([late]);
  });
});
