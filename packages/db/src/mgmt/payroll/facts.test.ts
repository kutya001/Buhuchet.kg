import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrgContext } from '../../context';
import { createContractor, type ContractorFields } from '../../contractors/contractors';
import { createOrganization, type CreatedOrganization } from '../../organizations';
import {
  contractorResponsibleLog,
  contractors,
  employees,
  feePayments,
  orgSettings,
  reports,
} from '../../schema';
import { seedPermissions, seedRoleTemplates } from '../../seed';
import { readSpecJson } from '../../spec-data';
import { createEmployee } from '../../staff/staff';
import {
  createTestDatabase,
  databaseAvailable,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from '../../testing';
import { loadPayBook, payMonthRows } from './book';
import { payTermsStamp, savePayTerms } from './people';

// Сдельная оплата берётся из базы: оплаты с возвратами, журнал ответственных, кто сдал отчёт (П6, приёмка 4 и 5).
const TODAY = '2026-12-20';
const METHODS = {
  salary: { on: true, v: 0 },
  fee: { on: true, v: 10 },
  cp: { on: true, v: 1_000_00 },
  rep: { on: true, v: 100_00, by: {} },
  prem: { on: true },
};

const contractor = (patch: Partial<ContractorFields> = {}): ContractorFields => ({
  name: 'ОсОО «Ала-Тоо Трейд»',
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
  startDate: '2024-07-16',
  firstMonthMode: 'full',
  feeDay: 10,
  paysTo: 'emp',
  gkedConfirmation: null,
  ...patch,
});

/** Момент по Бишкеку: «2026-11-10 09:05» → Date. */
const at = (text: string) => new Date(`${text.replace(' ', 'T')}:00+06:00`);

describe.skipIf(!databaseAvailable())('Зарплата: процент, контрагенты и отчёты из базы', () => {
  let db: TestDatabase;
  let a: CreatedOrganization;
  type Who = { id: string; userId: string };
  let acc: Who;
  let chief: Who;
  let cp: string;
  const inA = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
    withOrgContext(db.app.db, { orgId: a.orgId, userId: a.ownerUserId }, fn);
  const line = async (who: Who, k: 'fee' | 'cp' | 'rep') => {
    const rows = await inA(async (tx) => payMonthRows(tx, await loadPayBook(tx, TODAY), '2026-11'));
    return rows.find((r) => r.personId === who.id)!.lines.find((l) => l.k === k)?.sum;
  };

  beforeAll(async () => {
    db = await createTestDatabase();
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    await seedPermissions(db.admin.db, refDB.permissions, { update: false });
    await seedRoleTemplates(db.admin.db, refDB.roleTemplates, { update: false });
    await seedAllPlatformDictionaries(db.admin.db);
    a = await createOrganization(db.app.db, {
      name: 'Организация А',
      inn: '01811201810468',
      slug: 'pay-facts',
      owner: { fullName: 'Владелец', login: 'pay-facts-owner', passwordHash: 'x' },
    });
    await db.admin.db
      .update(orgSettings)
      .set({ features: { mgmt: true } as never, reportConfirm: false })
      .where(eq(orgSettings.orgId, a.orgId));
    await db.admin.db.execute(
      sql`insert into firm_settings (org_id, since, methods) values (${a.orgId}::uuid, '2026-10-01', ${JSON.stringify(METHODS)}::text::jsonb)`,
    );
    const add = (login: string, fullName: string) =>
      inA(async (tx): Promise<Who> => {
        const id = await createEmployee(tx, {
          fullName,
          shortName: fullName,
          login,
          passwordHash: 'x',
          phone: null,
          role: a.roles.find((r) => r.templateCode === 'acc')!,
        });
        const [row] = await tx
          .select({ userId: employees.userId })
          .from(employees)
          .where(eq(employees.id, id));
        return { id, userId: row!.userId };
      });
    acc = await add('facts-acc', 'Токтогулов Алишер');
    chief = await add('facts-chief', 'Кадырова Мээрим');
    cp = await inA((tx) =>
      createContractor(tx, a.orgId, contractor({ responsibleEmployeeId: chief.id }), null),
    );
    // До 15.11 контрагента вёл Алишер, с 16.11 — Мээрим.
    await db.admin.db.delete(contractorResponsibleLog);
    await db.admin.db.insert(contractorResponsibleLog).values({
      orgId: a.orgId,
      contractorId: cp,
      fromDate: '2026-11-16',
      employeeId: chief.id,
      previousEmployeeId: acc.id,
    });
    for (const who of [acc, chief])
      await inA(async (tx) => {
        const p = (await loadPayBook(tx, TODAY)).person(who.id)!;
        await savePayTerms(tx, { today: TODAY }, who.id, {
          kind: 'td',
          post: 'Бухгалтер',
          hired: '2026-01-10',
          from: null,
          rate: 1,
          extraDeduction: 0,
          noAvg: false,
          methods: { fee: { v: 10 }, cp: { v: 1_000_00 }, rep: { v: 100_00 } },
          trialUntil: null,
          contractNumber: '',
          contractDate: null,
          hire: false,
          seen: payTermsStamp(p),
        });
      });
  });
  afterAll(() => db?.drop());

  it('процент — с оплат в дни, когда человек вёл контрагента; возврат вычитается, чужой месяц не входит', async () => {
    const paid = (paidOn: string, amount: number, back = false) => ({
      orgId: a.orgId,
      contractorId: cp,
      amount,
      paidOn,
      back,
      toKind: 'owner' as const,
      createdBy: a.ownerUserId,
    });
    await db.admin.db
      .insert(feePayments)
      .values([
        paid('2026-10-31', 90_000_00),
        paid('2026-11-10', 10_000_00),
        paid('2026-11-12', 1_000_00, true),
        paid('2026-11-20', 4_000_00),
      ]);
    expect([await line(acc, 'fee'), await line(chief, 'fee')]).toEqual([900_00, 400_00]);
  });

  it('за контрагента — по дням: половину месяца вёл один, половину другой', async () => {
    expect([await line(acc, 'cp'), await line(chief, 'cp')]).toEqual([500_00, 500_00]);
  });

  it('за отчёт — тому, кто сдал, даже если отвечает другой; день считается по Бишкеку', async () => {
    let n = 0;
    const report = (by: Who, responsible: Who, when: string) =>
      db.admin.db.insert(reports).values({
        orgId: a.orgId,
        contractorId: cp,
        reportTypeCode: 'nds',
        act: 'both',
        period: 'M',
        periodStart: `2020-${String(++n).padStart(2, '0')}-01`,
        eventDate: null,
        dueBase: '2026-11-25',
        dueDate: '2026-11-25',
        responsibleEmployeeId: responsible.id,
        status: 'submitted',
        submittedAt: at(when),
        submittedBy: by.userId,
      });
    await report(chief, acc, '2026-11-10 10:00');
    await report(acc, acc, '2026-11-30 23:30');
    await report(acc, acc, '2026-12-01 00:30');
    await report(acc, acc, '2026-10-31 23:59');
    expect([await line(acc, 'rep'), await line(chief, 'rep')]).toEqual([100_00, 100_00]);
  });
});
