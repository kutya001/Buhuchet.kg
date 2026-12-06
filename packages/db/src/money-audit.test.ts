import { formatText, UI_TEXTS, type Translate } from '@buhuchet/domain';
import { and, eq, sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bonusBalances } from './bonuses';
import { withOrgContext } from './context';
import { createContractor, type ContractorFields } from './contractors';
import { contractorFunds, employeeAccountOf, transferToEmployee, writeOff } from './finance';
import { writeHistory } from './history';
import {
  createReceipt,
  lockMoneyContractor,
  payReport,
  syncMoneyHolders,
  type ReceiptInput,
} from './money-tax';
import { createOrganization, type CreatedOrganization } from './organizations';
import { submitReport } from './report-submit';
import {
  createAssignment,
  createRevision,
  type AssignmentInput,
  type AssignmentTexts,
} from './reports';
import { contractors, moneyOperations, reports } from './schema';
import { seedPermissions, seedRoleTemplates } from './seed';
import { readSpecJson } from './spec-data';
import { createEmployee } from './staff';
import {
  createTestDatabase,
  databaseAvailable,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from './testing';

/*
 * Ошибки денег из аудита 06.12.2026 (ТЗ «Доработки 06.12.2026: исправления по аудиту», блок 1, П1, П7,
 * П8), воспроизведённые на функциях базы до исправления. `it.fails` — тест описывает правильное
 * поведение и сейчас падает; исправление потока Ф снимает `.fails` в той же правке.
 */

const TODAY = '2026-10-28';
const t: Translate = (key, params) => formatText(UI_TEXTS[key].ru, params);
const som = (v: number) => v * 100;

const TEXTS: AssignmentTexts = {
  ended: 'Назначение снято',
  restored: 'Назначено снова',
  until: 'Позже «до какого периода»',
  past: 'Создан за прошлый период при назначении',
  pastMarked: 'Создан за прошлый период и отмечен сданным при назначении',
  pastConfirmed: 'Создан за прошлый период и отмечен сданным и подтверждённым при назначении',
  pastConfirmNote: 'Прошлый период отмечен при назначении',
  ownRuleChanged: 'В назначении изменены периодичность или срок — отчёт создан заново',
};

const assignment: AssignmentInput = {
  fromMonth: '2026-08-01',
  untilMonth: null,
  responsibleEmployeeId: null,
  rate: '12 %',
  enRates: [],
  rateAdditions: [],
  dueDay: null,
  ownPeriod: null,
  ownDay: null,
  ownMonth: null,
  fixedAmount: null,
  note: '',
};

const fields = (patch: Partial<ContractorFields>): ContractorFields => ({
  name: 'ОсОО «Аудит»',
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
  feeDay: 15,
  paysTo: 'emp',
  gkedConfirmation: null,
  socfundFlags: {},
  socfundTariff: null,
  ...patch,
});

describe.skipIf(!databaseAvailable())('Аудит 06.12: деньги на налоги (Н-1, Н-80, Н-81)', () => {
  let db: TestDatabase;
  let a: CreatedOrganization;
  let accUser = '';
  /** Алишер Т. — первый ответственный. */
  let emp1 = '';
  /** Айгуль К. — новый ответственный. */
  let emp2 = '';
  let inn = 1;
  const inA = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
    withOrgContext(db.app.db, { orgId: a.orgId, userId: accUser }, fn);

  const newContractor = async (patch: Partial<ContractorFields>) => {
    inn += 1;
    const id = await inA((tx) =>
      createContractor(
        tx,
        a.orgId,
        fields({
          name: `ОсОО «Аудит ${inn}»`,
          inn: `0150319870${String(inn).padStart(4, '0')}`,
          ...patch,
        }),
        null,
      ),
    );
    await inA((tx) =>
      createAssignment(
        tx,
        { ...assignment, contractorId: id, reportTypeCode: 'nds' },
        { today: TODAY, scope: undefined, markPast: false, confirm: false, texts: TEXTS },
      ),
    );
    return id;
  };
  const reportOf = async (contractorId: string, periodStart: string) => {
    const [r] = await inA((tx) =>
      tx
        .select()
        .from(reports)
        .where(
          and(
            eq(reports.contractorId, contractorId),
            eq(reports.reportTypeCode, 'nds'),
            eq(reports.periodStart, periodStart),
            eq(reports.superseded, false),
          ),
        ),
    );
    return r!;
  };
  const setAmount = (id: string, amount: number | null) =>
    inA((tx) => tx.update(reports).set({ amount }).where(eq(reports.id, id)));
  const receipt = (contractorId: string, patch: Partial<ReceiptInput>) =>
    inA((tx) =>
      createReceipt(
        tx,
        contractorId,
        { total: 0, date: TODAY, rows: [], files: 0, ...patch },
        { today: TODAY, scope: undefined, filesOn: false, t },
      ),
    );
  const pay = async (id: string, amount: number, self: boolean) => {
    const [r] = await inA((tx) => tx.select().from(reports).where(eq(reports.id, id)));
    return inA((tx) =>
      payReport(
        tx,
        id,
        { version: r!.version, amount, date: TODAY, self, files: 0 },
        { today: TODAY, scope: undefined, finScope: undefined, filesOn: true, partPay: true },
      ),
    );
  };
  const submit = async (id: string) => {
    const [r] = await inA((tx) => tx.select().from(reports).where(eq(reports.id, id)));
    return inA((tx) =>
      submitReport(
        tx,
        id,
        { date: TODAY, amount: null, lines: null, repeat: false, fileIds: [] },
        {
          today: TODAY,
          scope: undefined,
          contractorScope: undefined,
          confirmOn: false,
          filesOn: false,
          payFirst: false,
          inWork: true,
          t,
          version: r!.version,
          texts: { repeat: '', afterPayment: '' },
        },
      ),
    );
  };
  const funds = (contractorId: string) => inA((tx) => contractorFunds(tx, contractorId));
  const account = async (employeeId: string) =>
    (await inA((tx) => employeeAccountOf(tx, employeeId, undefined))).account;
  /**
   * Смена ответственного или «Деньги на налоги переводит», как в карточке контрагента: поле, запись
   * истории контрагента (как `updateContractor`) и перенос денег `syncMoneyHolders`.
   */
  const moveContractor = (
    id: string,
    patch: { responsibleEmployeeId?: string; paysTo?: 'org' | 'emp' },
    why: 'responsible' | 'paysTo',
  ) =>
    inA(async (tx) => {
      const [was] = await tx.select().from(contractors).where(eq(contractors.id, id));
      await tx.update(contractors).set(patch).where(eq(contractors.id, id));
      await writeHistory(tx, {
        entity: 'contractor',
        entityId: id,
        action: 'update',
        changes: Object.entries(patch).map(([field, to]) => ({
          field,
          from: was![field as keyof typeof patch],
          to,
        })),
        contractorId: id,
      });
      await syncMoneyHolders(tx, [id], why);
    });

  beforeAll(async () => {
    db = await createTestDatabase();
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    await seedPermissions(db.admin.db, refDB.permissions, { update: false });
    await seedRoleTemplates(db.admin.db, refDB.roleTemplates, { update: false });
    await seedAllPlatformDictionaries(db.admin.db);
    a = await createOrganization(db.app.db, {
      name: 'Организация А',
      inn: '01811201810466',
      slug: 'audit-a',
      owner: { fullName: 'Владелец', login: 'audit-owner-a', passwordHash: 'x' },
    });
    const role = a.roles.find((r) => r.templateCode === 'acc')!;
    const asOwner = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
      withOrgContext(db.app.db, { orgId: a.orgId, userId: a.ownerUserId }, fn);
    const employee = (fullName: string, shortName: string, login: string) =>
      asOwner((tx) =>
        createEmployee(tx, { fullName, shortName, login, passwordHash: 'x', phone: null, role }),
      );
    emp1 = await employee('Токтогулов Алишер Бакытович', 'Алишер Т.', 'audit-acc-1');
    emp2 = await employee('Касымова Айгуль Маратовна', 'Айгуль К.', 'audit-acc-2');
    const ids = await asOwner((tx) =>
      tx.execute<{ id: string; user_id: string }>(sql`select id, user_id from employees`),
    );
    accUser = ids.find((e) => e.id === emp1)!.user_id;
  });

  afterAll(async () => {
    await db?.drop();
  });

  describe('Н-1, П1: возврат по уточнённому отчёту', () => {
    it.fails(
      'налог оплатил контрагент сам — уточнённый с меньшей суммой денег на счёт не кладёт',
      async () => {
        const cp = await newContractor({ responsibleEmployeeId: emp1 });
        const aug = await reportOf(cp, '2026-08-01');
        await setAmount(aug.id, som(10_000));
        await pay(aug.id, som(10_000), true);
        const done = await submit(aug.id);
        const rev = await inA((tx) =>
          createRevision(tx, aug.id, {
            version: done.report.version,
            today: TODAY,
            scope: undefined,
          }),
        );
        const before = await account(emp1);
        await setAmount(rev.id, som(6_000));
        await submit(rev.id);
        // Контрагент своих денег не передавал: 4 000 вернёт ему бюджет, а не наш счёт.
        expect((await funds(cp)).available).toBe(0);
        expect((await account(emp1)).balance).toBe(before.balance);
        const back = await inA((tx) =>
          tx
            .select()
            .from(moneyOperations)
            .where(and(eq(moneyOperations.reportId, rev.id), eq(moneyOperations.kind, 'back'))),
        );
        expect(back).toEqual([]);
      },
    );
  });

  describe('Н-80, П7: получатель бонуса', () => {
    it.fails('смена ответственного прошлые бонусы не переносит', async () => {
      const cp = await newContractor({ responsibleEmployeeId: emp1 });
      await receipt(cp, { total: som(1_000) });
      await inA(async (tx) =>
        writeOff(
          tx,
          await lockMoneyContractor(tx, cp, undefined),
          { kind: 'bonus', amount: som(200), date: TODAY, note: 'Остаток после налогов' },
          { today: TODAY },
        ),
      );
      const was = await inA((tx) => bonusBalances(tx, [emp1, emp2]));
      await moveContractor(cp, { responsibleEmployeeId: emp2 }, 'responsible');
      const now = await inA((tx) => bonusBalances(tx, [emp1, emp2]));
      expect(now.get(emp1)?.cp).toBe(was.get(emp1)?.cp);
      expect(now.get(emp2)?.cp ?? 0).toBe(was.get(emp2)?.cp ?? 0);
    });

    it.fails('«Деньги на налоги переводит» на счёт организации — бонус не пропадает', async () => {
      const cp = await newContractor({ responsibleEmployeeId: emp1 });
      await receipt(cp, { total: som(1_000) });
      await inA(async (tx) =>
        writeOff(
          tx,
          await lockMoneyContractor(tx, cp, undefined),
          { kind: 'bonus', amount: som(300), date: TODAY, note: 'Остаток после налогов' },
          { today: TODAY },
        ),
      );
      const was = (await inA((tx) => bonusBalances(tx, [emp1]))).get(emp1)?.cp ?? 0;
      await moveContractor(cp, { paysTo: 'org' }, 'paysTo');
      expect((await inA((tx) => bonusBalances(tx, [emp1]))).get(emp1)?.cp ?? 0).toBe(was);
    });
  });

  describe('Н-81, П8: с какого счёта платится налог', () => {
    it.fails(
      'после перевода сотруднику оплата налога не оставляет на его счёте лишних денег',
      async () => {
        const cp = await newContractor({ paysTo: 'org', responsibleEmployeeId: emp1 });
        const aug = await reportOf(cp, '2026-08-01');
        await setAmount(aug.id, som(10_000));
        await receipt(cp, {
          total: som(10_000),
          rows: [{ reportId: aug.id, amount: som(10_000) }],
        });
        await inA(async (tx) =>
          transferToEmployee(
            tx,
            await lockMoneyContractor(tx, cp, undefined),
            { to: emp1, amount: som(6_000), date: TODAY, note: 'Для оплаты налога' },
            { today: TODAY, t },
          ),
        );
        await pay(aug.id, som(10_000), false);
        const f = await funds(cp);
        expect(f.available).toBe(0);
        const row = (await account(emp1)).rows.find((r) => r.contractorId === cp);
        // Деньги контрагента на счетах (организации и сотрудника) — столько же, сколько у контрагента.
        expect(f.orgHeld + (row?.rest ?? 0)).toBe(f.available);
      },
    );
  });
  describe('запрос «что будет исправлено» (план исправлений, раздел 4)', () => {
    it('находит записи Н-1, Н-80 и Н-81 из случаев выше: было и станет', async () => {
      const text = readFileSync(
        new URL('./audit/money-preview-06-12.sql', import.meta.url),
        'utf8',
      );
      const rows = await db.admin.db.execute<{
        finding: string;
        who_was: string | null;
        who_becomes: string | null;
        was_som: string;
        becomes_som: string;
      }>(sql.raw(text));
      const seen = rows
        .map((r) => [r.finding, r.who_was, r.who_becomes, r.was_som, r.becomes_som].join(' | '))
        .sort();
      expect(seen).toEqual(
        [
          'Н-1 |  |  | 4000.00 | 0.00',
          'Н-80 | Айгуль К. | Алишер Т. | 200.00 | 200.00',
          'Н-80 | счёт организации | Алишер Т. | 300.00 | 300.00',
          'Н-81 | Алишер Т. | Алишер Т. | 6000.00 | 0.00',
        ].sort(),
      );
    });
  });
});
