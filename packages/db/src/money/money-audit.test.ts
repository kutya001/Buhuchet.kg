import {
  formatText,
  RequestKeyConflictError,
  UI_TEXTS,
  type ListQuery,
  type Translate,
} from '@buhuchet/domain';
import { and, eq, sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bonusBalances } from '../finance/bonuses';
import { withOrgContext } from '../context';
import { createContractor, type ContractorFields } from '../contractors/contractors';
import {
  contractorFunds,
  employeeAccountOf,
  transferToEmployee,
  writeOff,
} from '../finance/finance';
import { writeHistory } from '../history';
import {
  createReceipt,
  lockMoneyContractor,
  MoneyRefusedError,
  overSelfOf,
  payReport,
  syncMoneyHolders,
  type ReceiptInput,
} from './money-tax';
import { createOrganization, type CreatedOrganization } from '../organizations';
import {
  exportNeedsMoney,
  getReportRow,
  listReportsPage,
  reportScope,
  type ReportListOptions,
} from '../reports/report-list';
import { submitReport } from '../reports/report-submit';
import {
  createAssignment,
  createRevision,
  type AssignmentInput,
  type AssignmentTexts,
} from '../reports/reports';
import { contractors, moneyOperations, reports } from '../schema';
import { seedPermissions, seedRoleTemplates } from '../seed';
import { readSpecJson } from '../spec-data';
import { createEmployee } from '../staff/staff';
import {
  createTestDatabase,
  databaseAvailable,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from '../testing';

/*
 * Ошибки денег из аудита 06.12.2026 (ТЗ «Доработки 06.12.2026: исправления по аудиту», блок 1, П1, П2,
 * П7, П8; прототип v196): сначала воспроизведены на функциях базы (`it.fails`), теперь — правильное
 * поведение. Запрос «что будет исправлено» проверяется на записях, какие делал прежний код.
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
  /** Пользователь Айгуль К. — другой автор для ключа повтора. */
  let otherUser = '';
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
    otherUser = ids.find((e) => e.id === emp2)!.user_id;
  });

  afterAll(async () => {
    await db?.drop();
  });

  /** Оплата со счёта `account` (Н-81): без него — счёт по умолчанию. */
  const payFrom = async (id: string, amount: number, account: string) => {
    const [r] = await inA((tx) => tx.select().from(reports).where(eq(reports.id, id)));
    return inA((tx) =>
      payReport(
        tx,
        id,
        { version: r!.version, amount, date: TODAY, self: false, files: 0, account },
        { today: TODAY, scope: undefined, finScope: undefined, filesOn: true, partPay: true },
      ),
    );
  };
  const refusal = (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: unknown) => (e instanceof MoneyRefusedError ? e.code : e),
    );
  const revise = async (id: string, amount: number) => {
    const [r] = await inA((tx) => tx.select().from(reports).where(eq(reports.id, id)));
    const rev = await inA((tx) =>
      createRevision(tx, id, { version: r!.version, today: TODAY, scope: undefined }),
    );
    await setAmount(rev.id, amount);
    await submit(rev.id);
    const [now] = await inA((tx) => tx.select().from(reports).where(eq(reports.id, rev.id)));
    return now!;
  };
  const backsOf = (reportId: string) =>
    inA((tx) =>
      tx
        .select()
        .from(moneyOperations)
        .where(and(eq(moneyOperations.reportId, reportId), eq(moneyOperations.kind, 'back'))),
    );
  const overSelf = (r: typeof reports.$inferSelect) => inA((tx) => overSelfOf(tx, r));

  describe('Н-1, П1: возврат по уточнённому отчёту', () => {
    it('налог оплатил контрагент сам — уточнённый с меньшей суммой денег на счёт не кладёт', async () => {
      const cp = await newContractor({ responsibleEmployeeId: emp1 });
      const aug = await reportOf(cp, '2026-08-01');
      await setAmount(aug.id, som(10_000));
      await pay(aug.id, som(10_000), true);
      await submit(aug.id);
      const before = await account(emp1);
      const rev = await revise(aug.id, som(6_000));
      // Контрагент своих денег не передавал: 4 000 вернёт ему бюджет, а не наш счёт.
      expect((await funds(cp)).available).toBe(0);
      expect((await account(emp1)).balance).toBe(before.balance);
      expect(await backsOf(rev.id)).toEqual([]);
      expect(rev.paid).toBe(som(6_000));
      expect(await overSelf(rev)).toBe(som(4_000));
    });

    it('часть со счёта, часть сам: возвращается только оплаченное со счёта, на счёт последней оплаты', async () => {
      const cp = await newContractor({ paysTo: 'org', responsibleEmployeeId: emp1 });
      const aug = await reportOf(cp, '2026-08-01');
      await setAmount(aug.id, som(10_000));
      await receipt(cp, { total: som(5_000), rows: [{ reportId: aug.id, amount: som(5_000) }] });
      await pay(aug.id, som(5_000), true);
      await pay(aug.id, som(5_000), false);
      await submit(aug.id);
      const rev1 = await revise(aug.id, som(6_000));
      // Разница 4 000, со счёта оплачено 5 000 — вернуть можно все 4 000.
      expect((await backsOf(rev1.id)).map((o) => [o.amount, o.holderKind])).toEqual([
        [som(4_000), 'org'],
      ]);
      expect(await overSelf(rev1)).toBe(0);
      const rev2 = await revise(rev1.id, 0);
      // Разница 6 000, со счёта осталось 1 000 — 5 000 «Переплата контрагента в бюджет».
      expect((await backsOf(rev2.id)).map((o) => o.amount)).toEqual([som(1_000)]);
      expect(await overSelf(rev2)).toBe(som(5_000));
      expect((await funds(cp)).available).toBe(som(5_000));
    });
  });

  describe('Н-2, П2: сверх нужного на отчёт — только из свободного остатка', () => {
    it('деньги, принятые под другой отчёт, на пеню этого не идут', async () => {
      const cp = await newContractor({ paysTo: 'org', responsibleEmployeeId: emp1 });
      const aug = await reportOf(cp, '2026-08-01');
      const sep = await reportOf(cp, '2026-09-01');
      await setAmount(aug.id, som(5_000));
      await setAmount(sep.id, som(3_000));
      await receipt(cp, { total: som(8_000), rows: [{ reportId: sep.id, amount: som(3_000) }] });
      expect(await refusal(pay(aug.id, som(8_000), false))).toBe('payment_free_short');
      await receipt(cp, { total: som(1_000) });
      expect(await refusal(pay(aug.id, som(6_000), false))).toBeNull();
    });
  });

  describe('Н-80, П7: получатель бонуса', () => {
    it('смена ответственного прошлые бонусы не переносит', async () => {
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

    it('«Деньги на налоги переводит» на счёт организации — бонус не пропадает', async () => {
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
    it('после перевода сотруднику оплата идёт с выбранного счёта и лишних денег не оставляет', async () => {
      const cp = await newContractor({ paysTo: 'org', responsibleEmployeeId: emp1 });
      const aug = await reportOf(cp, '2026-08-01');
      await setAmount(aug.id, som(10_000));
      await receipt(cp, { total: som(10_000), rows: [{ reportId: aug.id, amount: som(10_000) }] });
      await inA(async (tx) =>
        transferToEmployee(
          tx,
          await lockMoneyContractor(tx, cp, undefined),
          { to: emp1, amount: som(6_000), date: TODAY, note: 'Для оплаты налога' },
          { today: TODAY, t },
        ),
      );
      // Счёт по умолчанию — сотрудника (6 000): 10 000 с него не оплатить.
      expect(await refusal(pay(aug.id, som(10_000), false))).toBe('payment_account_short');
      expect(await refusal(payFrom(aug.id, som(1_000), crypto.randomUUID()))).toBe(
        'payment_account_invalid',
      );
      await payFrom(aug.id, som(6_000), emp1);
      await payFrom(aug.id, som(4_000), 'org');
      const f = await funds(cp);
      expect(f.available).toBe(0);
      expect(f.orgHeld).toBe(0);
      const row = (await account(emp1)).rows.find((r) => r.contractorId === cp);
      expect(row?.rest ?? 0).toBe(0);
    });
  });

  describe('Н-4: ключ повтора у поступления', () => {
    it('повтор отвечает первой записью; другие данные, контрагент или автор — 409 без записи', async () => {
      const cp = await newContractor({ paysTo: 'org', responsibleEmployeeId: emp1 });
      const aug = await reportOf(cp, '2026-08-01');
      await setAmount(aug.id, som(3_000));
      const requestKey = crypto.randomUUID();
      const input = {
        total: som(5_000),
        rows: [{ reportId: aug.id, amount: som(3_000) }],
        requestKey,
      };
      const first = await receipt(cp, input);
      expect(await receipt(cp, input)).toEqual(first);
      expect((await funds(cp)).available).toBe(som(5_000));
      expect(await refusal(receipt(cp, { ...input, total: som(6_000) }))).toBeInstanceOf(
        RequestKeyConflictError,
      );
      const cp2 = await newContractor({ paysTo: 'org', responsibleEmployeeId: emp1 });
      expect(await refusal(receipt(cp2, { total: som(5_000), requestKey }))).toBeInstanceOf(
        RequestKeyConflictError,
      );
      const asOther = await withOrgContext(db.app.db, { orgId: a.orgId, userId: otherUser }, (tx) =>
        createReceipt(
          tx,
          cp,
          { date: TODAY, files: 0, ...input },
          { today: TODAY, scope: undefined, filesOn: false, t },
        ),
      ).then(
        () => null,
        (e: unknown) => e,
      );
      expect(asOther).toBeInstanceOf(RequestKeyConflictError);
      const ops = await inA((tx) =>
        tx.select().from(moneyOperations).where(eq(moneyOperations.contractorId, cp)),
      );
      expect(ops).toHaveLength(1);
    });
  });

  describe('Н-11: резерв денег в списке отчётов — только по нужным контрагентам', () => {
    const lt = (key: string) => t(key as Parameters<Translate>[0]);
    const listOptions = (patch: Partial<ReportListOptions> = {}): ReportListOptions => ({
      t: lt,
      today: TODAY,
      scope: undefined,
      tab: 'all',
      quick: 'all',
      waiting: { confirm: false, own: null },
      taxpay: true,
      ...patch,
    });
    const query = (patch: Partial<ListQuery> = {}): ListQuery =>
      ({ sort: undefined, page: 1, size: 'all', filters: {}, ...patch }) as ListQuery;
    const moneyOf = (rows: { id: string; received: number; funds: unknown }[]) =>
      new Map(rows.map((r) => [r.id, { received: r.received, funds: r.funds }]));

    it('область «Свои» и карточка контрагента дают те же деньги, что весь список', async () => {
      const c1 = await newContractor({ name: 'ОсОО «Резерв 1»', responsibleEmployeeId: emp1 });
      const c2 = await newContractor({ name: 'ОсОО «Резерв 2»', responsibleEmployeeId: emp2 });
      const [r1, r1b, r2] = [
        await reportOf(c1, '2026-08-01'),
        await reportOf(c1, '2026-09-01'),
        await reportOf(c2, '2026-08-01'),
      ];
      await setAmount(r1.id, som(1_000));
      await setAmount(r1b.id, som(500));
      await setAmount(r2.id, som(800));
      // Под первый отчёт 600, свободно 700: резерв и свободный остаток делятся между отчётами c1.
      await receipt(c1, { total: som(1_300), rows: [{ reportId: r1.id, amount: som(600) }] });
      await receipt(c2, { total: som(300), rows: [] });

      const all = await inA((tx) => listReportsPage(tx, query(), listOptions()));
      const mine = await inA((tx) =>
        listReportsPage(tx, query(), listOptions({ scope: reportScope(emp1) })),
      );
      const card = await inA((tx) =>
        listReportsPage(tx, query(), listOptions({ contractorId: c1 })),
      );
      const full = moneyOf(all.rows);
      const ids1 = [r1.id, r1b.id];
      for (const page of [mine, card]) {
        expect(page.rows.some((r) => r.contractor.id === c2)).toBe(false);
        for (const id of ids1) expect(moneyOf(page.rows).get(id)).toEqual(full.get(id));
      }
      expect(full.get(r1.id)).toEqual({
        received: som(1_000),
        funds: { state: 'enough', need: som(1_000) },
      });
      expect(full.get(r1b.id)).toEqual({
        received: som(300),
        funds: expect.objectContaining({ state: 'short' }),
      });
      expect(full.get(r2.id)).toEqual({
        received: som(300),
        funds: expect.objectContaining({ state: 'short' }),
      });
      // Итог «Получено» своей области — сумма своих строк.
      expect(mine.totals.received).toBe(
        mine.rows.reduce(
          (s, r) => s + (r.act !== 'sub' && (r.amount ?? 0) > 0 ? r.received : 0),
          0,
        ),
      );
      // Карточка отчёта считает сверку по одному контрагенту — то же, что в списке.
      const one = await inA((tx) =>
        getReportRow(tx, r1b.id, { t: lt, today: TODAY, scope: undefined }),
      );
      expect({ received: one!.received, funds: one!.funds }).toEqual(full.get(r1b.id));
    });

    it('без «Учёта оплаты налогов» список строится без сверки', async () => {
      const c = await newContractor({ name: 'ОсОО «Резерв 3»', responsibleEmployeeId: emp1 });
      const r = await reportOf(c, '2026-08-01');
      await setAmount(r.id, som(1_000));
      await receipt(c, { total: som(1_000), rows: [{ reportId: r.id, amount: som(600) }] });
      const page = await inA((tx) =>
        listReportsPage(tx, query(), listOptions({ taxpay: false, contractorId: c })),
      );
      expect(page.rows.length).toBeGreaterThan(0);
      expect(page.rows.every((r) => r.selfPaid === 0 && r.receivedFor === 0)).toBe(true);
      // Окно «Не требуется» (Н-8) берёт деньги из карточки: она считает поступления и без функции.
      const card = await inA((tx) =>
        getReportRow(tx, r.id, { t: lt, today: TODAY, scope: undefined, taxpay: false }),
      );
      expect(card!.receivedFor).toBe(som(600));
    });

    it('выгрузке сверка нужна, только когда денежный столбец участвует', () => {
      const q = query();
      expect(exportNeedsMoney(q, ['cp', 'type', 'amount'])).toBe(false);
      expect(exportNeedsMoney(q, ['cp', 'received'])).toBe(true);
      expect(
        exportNeedsMoney(query({ filters: { funds: { type: 'enum', vals: ['short'] } } }), ['cp']),
      ).toBe(true);
      expect(exportNeedsMoney(query({ sort: { key: 'received', dir: 'asc' } }), ['cp'])).toBe(true);
      expect(exportNeedsMoney(query({ group: ['funds'] }), ['cp'])).toBe(true);
      expect(exportNeedsMoney(query({ search: { q: 'хватает', keys: [] } }), ['cp'])).toBe(true);
      expect(exportNeedsMoney(query({ search: { q: 'Аудит', keys: ['cp'] } }), ['cp'])).toBe(false);
    });
  });

  describe('запрос «что будет исправлено» (план исправлений, раздел 4)', () => {
    /** Тело миграции 0189 ещё раз — как выпуск, владельцем схемы (база теста уже на последней миграции). */
    const migrateFix = async () => {
      const text = readFileSync(
        new URL('../../migrations/0189_audit_0612_money_fix.sql', import.meta.url),
        'utf8',
      );
      for (const part of text.split('--> statement-breakpoint')) {
        if (part.trim() && !/^\s*(--[^\n]*\n\s*)*SET LOCAL/.test(part)) {
          await db.admin.db.execute(sql.raw(part));
        }
      }
    };
    const preview = async () => {
      const text = readFileSync(
        new URL('../audit/money-preview-06-12.sql', import.meta.url),
        'utf8',
      );
      const rows = await db.admin.db.execute<{
        contractor: string;
        finding: string;
        who_was: string | null;
        who_becomes: string | null;
        was_som: string;
        becomes_som: string;
      }>(sql.raw(text));
      return rows
        .filter((r) => r.contractor.startsWith('ОсОО «Было'))
        .map((r) => [r.finding, r.who_was, r.who_becomes, r.was_som, r.becomes_som].join(' | '))
        .sort();
    };

    it('находит записи, сделанные прежним кодом: было и станет', async () => {
      // Н-1: прежний код клал на счёт возврат с оплаты «сам».
      const c1 = await newContractor({ name: 'ОсОО «Было 1»', responsibleEmployeeId: emp1 });
      const aug = await reportOf(c1, '2026-08-01');
      await setAmount(aug.id, som(10_000));
      await pay(aug.id, som(10_000), true);
      await submit(aug.id);
      const rev = await revise(aug.id, som(6_000));
      await inA((tx) =>
        tx.insert(moneyOperations).values({
          contractorId: c1,
          kind: 'back',
          amount: som(4_000),
          opDate: TODAY,
          reportId: rev.id,
          holderKind: 'employee',
          holderEmployeeId: emp1,
        }),
      );
      // Н-80: бонус остался за прежним ответственным, деньги ушли за новым и на счёт организации.
      for (const [name, amount, patch, why] of [
        ['ОсОО «Было 2»', 200, { responsibleEmployeeId: emp2 }, 'responsible'],
        ['ОсОО «Было 3»', 300, { paysTo: 'org' }, 'paysTo'],
      ] as const) {
        const cp = await newContractor({ name, responsibleEmployeeId: emp1 });
        await receipt(cp, { total: som(1_000) });
        await inA(async (tx) =>
          writeOff(
            tx,
            await lockMoneyContractor(tx, cp, undefined),
            { kind: 'bonus', amount: som(amount), date: TODAY, note: '' },
            { today: TODAY },
          ),
        );
        await moveContractor(cp, patch, why);
      }
      // Н-81: прежний код платил налог со счёта организации, хотя 6 000 уже лежали у сотрудника.
      const c4 = await newContractor({
        name: 'ОсОО «Было 4»',
        paysTo: 'org',
        responsibleEmployeeId: emp1,
      });
      const r4 = await reportOf(c4, '2026-08-01');
      await setAmount(r4.id, som(10_000));
      await receipt(c4, { total: som(10_000), rows: [{ reportId: r4.id, amount: som(10_000) }] });
      await inA(async (tx) =>
        transferToEmployee(
          tx,
          await lockMoneyContractor(tx, c4, undefined),
          { to: emp1, amount: som(6_000), date: TODAY, note: '' },
          { today: TODAY, t },
        ),
      );
      await inA(async (tx) => {
        await tx.insert(moneyOperations).values({
          contractorId: c4,
          kind: 'pay',
          amount: som(10_000),
          opDate: TODAY,
          reportId: r4.id,
          holderKind: 'org',
        });
        await tx
          .update(reports)
          .set({ paid: som(10_000) })
          .where(eq(reports.id, r4.id));
      });
      expect(await preview()).toEqual(
        [
          'Н-1 |  |  | 4000.00 | 0.00',
          'Н-80 | Айгуль К. | Алишер Т. | 200.00 | 200.00',
          'Н-80 | счёт организации | Алишер Т. | 300.00 | 300.00',
          'Н-81 | Алишер Т. | Алишер Т. | 6000.00 | 0.00',
        ].sort(),
      );

      // Миграция-исправление 0189: обратные записи «Аудит 06.12», старые записи не меняются.
      const fixOps = (contractorId: string) =>
        inA((tx) =>
          tx
            .select({
              amount: moneyOperations.amount,
              holderKind: moneyOperations.holderKind,
              holderEmployeeId: moneyOperations.holderEmployeeId,
              refOperationId: moneyOperations.refOperationId,
            })
            .from(moneyOperations)
            .where(
              and(eq(moneyOperations.contractorId, contractorId), eq(moneyOperations.kind, 'corr')),
            ),
        );
      const [back] = await backsOf(rev.id);
      // Пользователь сам записал обратную запись с похожей причиной — миграция всё равно исправляет:
      // защита от повтора видит только свои записи (без автора).
      const c5 = await newContractor({ name: 'ОсОО «Резерв 5»', responsibleEmployeeId: emp1 });
      await receipt(c5, { total: som(1_000) });
      await inA((tx) =>
        tx.insert(moneyOperations).values({
          contractorId: c5,
          kind: 'corr',
          amount: -som(100),
          opDate: TODAY,
          holderKind: 'employee',
          holderEmployeeId: emp1,
          note: 'Аудит 06.12 (Н-1): ручная правка',
          createdBy: sql`app.current_user_id()`,
        }),
      );
      await migrateFix();
      expect(await fixOps(c1)).toEqual([
        {
          amount: -som(4_000),
          holderKind: 'employee',
          holderEmployeeId: emp1,
          refOperationId: back!.id,
        },
      ]);
      expect((await fixOps(c4)).sort((x, y) => Number(x.amount) - Number(y.amount))).toEqual([
        {
          amount: -som(6_000),
          holderKind: 'employee',
          holderEmployeeId: emp1,
          refOperationId: null,
        },
        { amount: som(6_000), holderKind: 'org', holderEmployeeId: null, refOperationId: null },
      ]);
      // После исправления: у c1 на счету сотрудника нет чужих 4 000, у c4 нет лишних 6 000; переплата
      // контрагента в бюджет по уточнённому — 4 000.
      const empRest = async (contractorId: string) =>
        (
          await db.admin.db.execute<{ n: string }>(
            sql`select coalesce(sum(case when kind in ('in', 'back', 'corr', 'xfer') then amount else -amount end), 0)::text as n
              from money_operations where contractor_id = ${contractorId} and holder_kind = 'employee' and cancelled_at is null`,
          )
        )[0]!.n;
      expect(await empRest(c1)).toBe('0');
      expect(await empRest(c4)).toBe('0');
      expect((await funds(c1)).available).toBe(0);
      expect((await funds(c4)).orgHeld).toBe(0);
      const [revNow] = await inA((tx) => tx.select().from(reports).where(eq(reports.id, rev.id)));
      expect(await overSelf(revNow!)).toBe(som(4_000));
      // В «было / станет» остаются только получатели бонусов (их заполнила 0188, деньги не двигаются).
      expect((await preview()).map((line) => line.split(' | ')[0])).toEqual(['Н-80', 'Н-80']);
      // История: запись о каждой обратной записи с причиной.
      const hist = await db.admin.db.execute<{ n: number }>(
        sql`select count(*)::int as n from audit_log where entity = 'money_operation' and action = 'create' and reason like 'Аудит 06.12 (Н-%' and contractor_id in (${c1}, ${c4})`,
      );
      expect(hist[0]!.n).toBe(3);
      // Повторный запуск ничего не меняет.
      await migrateFix();
      expect(await fixOps(c1)).toHaveLength(1);
      expect(await fixOps(c4)).toHaveLength(2);
    });
  });
});
