import { UI_TEXTS, type IsoDate, type YearMonth } from '@buhuchet/domain';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrgContext } from '../../context';
import { createContractor, type ContractorFields } from '../../contractors/contractors';
import {
  addServicePayment,
  createOneOffService,
  oneOffServiceOf,
} from '../../contractors/one-off-services';
import { createOrganization, type CreatedOrganization } from '../../organizations';
import {
  firmSettings,
  monthClosings,
  orgSettings,
  payOuts,
  payTerms,
  payWorkers,
  closedMonths,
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
import { withPayAccess } from '../payroll/access';
import {
  assignFirmAccount,
  createFirmCategory,
  createFirmExpense,
  createFirmMove,
  createFirmSupplier,
  deleteFirmCategory,
  deleteFirmExpense,
  deleteFirmMove,
  deleteFirmSupplier,
  ensureFirmBooks,
  firmAccountCard,
  firmAccountList,
  firmAccounts,
  firmCategoryList,
  firmCategoryRows,
  firmExpenseCard,
  firmFormData,
  firmMain,
  firmMonthMoney,
  firmMoveCard,
  firmNoAccount,
  firmOpList,
  firmReconciledThrough,
  firmReconcileInfo,
  firmSupplierList,
  ledger,
  payFirmExpense,
  saveFirmReconciliation,
  saveFirmSettings,
  updateFirmCategory,
  updateFirmExpense,
  updateFirmSupplier,
  type FirmExpenseInput,
} from './index';
import { firmOpenings } from './books';

/*
 * Деньги фирмы на настоящей базе (ТЗ «Доработки 01.01.2027», П2–П4): движение по счетам, частичная оплата
 * и аванс поставщика, перевод с комиссией, сверка, «Без счёта», закрытый месяц, повтор запроса, изоляция
 * организаций и выплаты без имён для тех, кто зарплату не видит. Формулы сверены с прототипом в
 * `packages/domain` (`mgmt/money`).
 */

const TODAY: IsoDate = '2027-03-20';
const som = (v: number) => v * 100;
const texts = (key: string) => (UI_TEXTS as Record<string, { ru: string }>)[key]?.ru ?? key;
const ctx = { today: TODAY, t: texts };
const view = { ...ctx, payView: true };
const refused = (code: string, status = 409) =>
  expect.objectContaining({ name: 'FirmRefusedError', code, status });

const contractor: ContractorFields = {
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
  startDate: '2027-01-01',
  firstMonthMode: 'full',
  feeDay: 15,
  paysTo: 'org',
  gkedConfirmation: null,
  socfundFlags: {},
  socfundTariff: null,
};

describe.skipIf(!databaseAvailable())('Деньги фирмы', () => {
  let db: TestDatabase;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  let employeeId = '';
  let contractorId = '';
  let rent = '';
  let otherCategory = '';
  const run =
    (org: () => CreatedOrganization) =>
    <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
      withOrgContext(db.app.db, { orgId: org().orgId, userId: org().ownerUserId }, fn);
  const inA = run(() => a);
  const inB = run(() => b);
  const expense = (patch: Partial<FirmExpenseInput> = {}) =>
    inA((tx) =>
      createFirmExpense(
        tx,
        {
          amount: som(1_000),
          categoryId: rent,
          month: '2027-03',
          note: '',
          spread: 1,
          beforeStart: false,
          repeatOk: true,
          pay: { account: 'cash', date: TODAY },
          ...patch,
        },
        ctx,
      ),
    );
  const bill = (patch: Partial<FirmExpenseInput> = {}) =>
    expense({ pay: undefined, dueOn: '2027-03-25', ...patch });
  const card = (id: string) => inA((tx) => firmExpenseCard(tx, id, ctx));
  const balance = async (key: string) =>
    (await inA((tx) => firmAccountCard(tx, key, view))).balance;
  const pay = async (
    id: string,
    input: { amount: number; account?: string; date?: IsoDate; requestKey?: string },
  ) => {
    const { version } = await card(id);
    return inA((tx) =>
      payFirmExpense(tx, id, { version, account: 'cash', date: TODAY, ...input }, ctx),
    );
  };

  beforeAll(async () => {
    db = await createTestDatabase();
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    await seedPermissions(db.admin.db, refDB.permissions, { update: false });
    await seedRoleTemplates(db.admin.db, refDB.roleTemplates, { update: false });
    await seedAllPlatformDictionaries(db.admin.db);
    const org = (slug: string, inn: string) =>
      createOrganization(db.app.db, {
        name: `Организация ${slug}`,
        inn,
        slug,
        owner: { fullName: 'Владелец', login: `${slug}-owner`, passwordHash: 'x' },
      });
    a = await org('firm-a', '01811201810466');
    b = await org('firm-b', '02811201810467');
    employeeId = await inA((tx) =>
      createEmployee(tx, {
        fullName: 'Токтогулов Алишер Бакытович',
        shortName: 'Алишер Т.',
        login: 'firm-acc-a',
        passwordHash: 'x',
        phone: null,
        role: a.roles.find((r) => r.templateCode === 'acc')!,
      }),
    );
    contractorId = await inA((tx) => createContractor(tx, a.orgId, contractor, null));
    await db.admin.db
      .update(orgSettings)
      .set({ features: sql`${orgSettings.features} || '{"mgmt": true}'::jsonb` });
    await inA((tx) => ensureFirmBooks(tx, TODAY));
    await inB((tx) => ensureFirmBooks(tx, TODAY));
    await inA(async (tx) =>
      saveFirmSettings(
        tx,
        {
          version: (await ensureFirmBooks(tx, TODAY)).version,
          month: '2027-01',
          openings: [{ account: 'cash', opening: som(50_000) }],
        },
        { ...ctx, accounts: await firmAccounts(tx, texts) },
      ),
    );
    rent = (await inA((tx) => firmFormData(tx, ctx))).categories.find(
      (c) => c.name === 'Аренда',
    )!.id;
    otherCategory = (await inA((tx) => firmFormData(tx, ctx))).categories.find(
      (c) => c.id !== rent,
    )!.id;
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('при первом обращении появляются настройка и 14 статей; повтор ничего не добавляет', async () => {
    await inA((tx) => ensureFirmBooks(tx, TODAY));
    const rows = await inA((tx) => firmCategoryRows(tx, ctx));
    expect(rows).toHaveLength(14);
    expect(rows.filter((c) => c.system).map((c) => c.name)).toEqual([
      'Зарплата',
      'Налоги и взносы с зарплаты',
      'Стажёрские',
      'Бонусы сотрудникам',
    ]);
    expect(await inA((tx) => ensureFirmBooks(tx, TODAY))).toMatchObject({
      startsOn: '2027-01-01',
      payDay: 5,
    });
  });

  it('расход снимает деньги со счёта; удаление с причиной возвращает остаток', async () => {
    const before = await balance('cash');
    const { id } = await expense({ amount: som(1_200), note: 'Офис' });
    expect(await balance('cash')).toBe(before - som(1_200));
    const c = await card(id);
    expect(c).toMatchObject({ status: 'paid', left: 0, lock: null, deleted: false });
    await inA((tx) =>
      deleteFirmExpense(tx, id, { version: c.version, reason: 'Записан дважды' }, ctx),
    );
    expect(await balance('cash')).toBe(before);
    expect((await card(id)).deleted).toBe(true);
    await expect(
      inA((tx) => deleteFirmExpense(tx, id, { version: c.version + 1, reason: 'Ещё раз' }, ctx)),
    ).rejects.toEqual(refused('firm_deleted'));
  });

  it('счёт поставщика: оплата частями, переплата — аванс, аванс зачитывается в следующий счёт', async () => {
    const before = await balance('cash');
    const first = await bill({ supplierName: 'ОсОО «Бизнес-центр»', amount: som(10_000) });
    expect(await balance('cash')).toBe(before);
    expect(await card(first.id)).toMatchObject({ status: 'unpaid', left: som(10_000) });
    expect(await pay(first.id, { amount: som(4_000) })).toMatchObject({
      left: som(6_000),
      over: 0,
    });
    expect(await card(first.id)).toMatchObject({ status: 'part', left: som(6_000) });
    expect(await pay(first.id, { amount: som(8_000) })).toMatchObject({
      left: 0,
      over: som(2_000),
    });
    const supplier = (await card(first.id)).supplier!;
    expect(supplier.advance).toBe(som(2_000));
    await expect(pay(first.id, { amount: som(1) })).rejects.toEqual(refused('firm_paid_already'));

    // То же название другими буквами — тот же поставщик.
    const second = await bill({ supplierName: ' осоо  «бизнес-центр»', amount: som(3_000) });
    expect((await card(second.id)).supplier).toMatchObject({ id: supplier.id });
    await expect(pay(second.id, { amount: som(2_001), account: 'advance' })).rejects.toEqual(
      refused('firm_advance_short', 400),
    );
    const cash = await balance('cash');
    expect(await pay(second.id, { amount: som(2_000), account: 'advance' })).toMatchObject({
      left: som(1_000),
    });
    // Зачёт аванса деньги со счёта не снимает.
    expect(await balance('cash')).toBe(cash);
    expect((await card(second.id)).supplier!.advance).toBe(0);

    // Расход, чья переплата уже зачтена, удалить нельзя; поставщика с авансом не сменить.
    const c = await card(first.id);
    await expect(
      inA((tx) => deleteFirmExpense(tx, first.id, { version: c.version, reason: 'x' }, ctx)),
    ).rejects.toEqual(refused('firm_advance_used'));
    await expect(
      inA((tx) =>
        updateFirmExpense(
          tx,
          first.id,
          {
            version: c.version,
            amount: c.amount,
            categoryId: rent,
            month: '2027-03',
            supplierName: 'Другой',
            note: '',
            spread: 1,
            dueOn: c.dueOn,
          },
          ctx,
        ),
      ),
    ).rejects.toEqual(refused('firm_supplier_advance'));
    // Сумму первого счёта не поднять: его переплата уже оплатила второй.
    const grow = async (amount: number) => {
      const was = await card(first.id);
      return inA((tx) =>
        updateFirmExpense(
          tx,
          first.id,
          {
            version: was.version,
            amount,
            categoryId: rent,
            month: '2027-03',
            supplierId: supplier.id,
            note: was.note,
            spread: 1,
            dueOn: was.dueOn,
          },
          ctx,
        ),
      );
    };
    await expect(grow(c.amount + som(2_000))).rejects.toEqual(refused('firm_advance_used'));
    await expect(grow(c.amount + som(2_001))).rejects.toEqual(refused('firm_advance_used'));

    const { rows } = await inA(async (tx) => {
      const { list, extra } = await firmSupplierList(tx, TODAY, texts);
      const page = await list.page(tx, { page: 1, size: 50, filters: {} } as never);
      return { rows: page.rows.map((s) => ({ ...s, extra: extra(s) })) };
    });
    expect(rows.find((s) => s.id === supplier.id)).toMatchObject({
      debt: som(1_000),
      advance: 0,
      used: true,
      extra: { due: '2027-03-25', late: 0, paid: som(12_000), cnt: 2, cats: 'Аренда' },
    });
  });

  it('правка расхода: сумма не меньше оплаченного, чужая версия — отказ', async () => {
    const { id } = await expense({ amount: som(500) });
    const c = await card(id);
    const edit = (patch: object) =>
      inA((tx) =>
        updateFirmExpense(
          tx,
          id,
          {
            version: c.version,
            amount: som(500),
            categoryId: rent,
            month: '2027-02',
            supplierId: null,
            note: 'за февраль',
            spread: 1,
            dueOn: null,
            ...patch,
          },
          ctx,
        ),
      );
    await expect(edit({ amount: som(499) })).rejects.toEqual(refused('firm_less_paid'));
    await edit({});
    expect(await card(id)).toMatchObject({ month: '2027-02', note: 'за февраль' });
    await expect(edit({ note: 'ещё' })).rejects.toMatchObject({ name: 'RecordChangedError' });
  });

  it('повтор запроса не пишет второй расход; такой же расход без ключа — «похоже на повтор»', async () => {
    const requestKey = '6b0d4a55-5cf6-4f0a-9c6c-0a1c3a3f1e01';
    const one = await expense({ amount: som(777), requestKey });
    expect(await expense({ amount: som(777), requestKey })).toEqual(one);
    await expect(expense({ amount: som(778), requestKey })).rejects.toMatchObject({
      name: 'RequestKeyConflictError',
    });
    await expect(expense({ amount: som(777), repeatOk: false })).rejects.toEqual(
      refused('firm_repeat'),
    );
    const due = await bill({ supplierName: 'Повтор', amount: som(50) });
    const key = '6b0d4a55-5cf6-4f0a-9c6c-0a1c3a3f1e02';
    const paid = await pay(due.id, { amount: som(20), requestKey: key });
    expect((await pay(due.id, { amount: som(20), requestKey: key })).paymentId).toBe(
      paid.paymentId,
    );
    expect((await card(due.id)).payments).toHaveLength(1);
  });

  it('даты: не позже сегодня и не раньше начала учёта; чужой счёт и служебная статья — отказ', async () => {
    await expect(expense({ pay: { account: 'cash', date: '2027-03-21' } })).rejects.toEqual(
      refused('firm_future', 400),
    );
    await expect(expense({ pay: { account: 'cash', date: '2026-12-31' } })).rejects.toEqual(
      refused('firm_before_start', 400),
    );
    await expect(
      expense({ pay: { account: '6b0d4a55-5cf6-4f0a-9c6c-0a1c3a3f1e09', date: TODAY } }),
    ).rejects.toEqual(refused('firm_account_invalid', 400));
    const system = (await inA((tx) => firmCategoryRows(tx, ctx))).find((c) => c.system)!;
    await expect(expense({ categoryId: system.id })).rejects.toEqual(
      refused('firm_category_invalid', 400),
    );
    await expect(bill({})).rejects.toEqual(refused('firm_supplier_required', 400));
  });

  it('перевод меняет два счёта, комиссия — расход статьи «Банк»; удаление возвращает всё', async () => {
    const [cash, owner] = [await balance('cash'), await balance('owner')];
    const { id } = await inA((tx) =>
      createFirmMove(
        tx,
        {
          kind: 'tr',
          account: 'cash',
          toAccount: 'owner',
          amount: som(5_000),
          fee: som(50),
          date: TODAY,
          note: '',
        },
        ctx,
      ),
    );
    expect(await balance('cash')).toBe(cash - som(5_050));
    expect(await balance('owner')).toBe(owner + som(5_000));
    const rows = (await inA((tx) => ledger(tx, view))).filter((x) => x.ref.id === id);
    expect(rows.map((x) => [x.groupName, x.sum])).toEqual(
      expect.arrayContaining([
        ['Перевод', -som(5_000)],
        ['Перевод', som(5_000)],
        ['Банк', -som(50)],
      ]),
    );
    const move = await inA((tx) => firmMoveCard(tx, id, texts));
    await inA((tx) => deleteFirmMove(tx, id, { version: move.version, reason: 'Ошибка' }, ctx));
    expect(await balance('cash')).toBe(cash);
    await expect(
      inA((tx) =>
        createFirmMove(
          tx,
          { kind: 'inc', account: 'cash', amount: 1, fee: 0, date: TODAY, note: '' },
          ctx,
        ),
      ),
    ).rejects.toEqual(refused('firm_note_required', 400));
  });

  it('«Операции»: перевод одной строкой, статистика — по строкам после фильтра', async () => {
    await inA(async (tx) => {
      const ops = await firmOpList(tx, view);
      const page = await ops.list.page(tx, { page: 1, size: 50, filters: {} } as never);
      expect(page.total).toBe(page.rows.length);
      const filters = { k: { type: 'enum', vals: ['out'] } } as never;
      const only = await ops.stats({ filters } as never);
      expect(only.inCount).toBe(0);
      expect(only.outCount).toBeGreaterThan(0);
      const first = ops.out(page.rows[0]!);
      expect(first.extra).toMatchObject({ by: expect.any(String), at: expect.any(String) });
      const values = await ops.list.values(tx, 'g');
      expect(values.items.map((v) => v.value)).toContain('Аренда');
    });
  });

  it('оплата услуги без счёта ждёт, пока его не укажут; потом деньги появляются на счёте', async () => {
    const { id: service } = await inA((tx) =>
      createOneOffService(
        tx,
        {
          contractorId,
          name: 'Проверка учёта',
          date: '2027-03-01',
          amount: som(7_000),
          performerEmployeeId: employeeId,
          description: '',
          paidNow: false,
        } as never,
        { today: TODAY, scope: undefined },
      ),
    );
    await inA(async (tx) =>
      addServicePayment(
        tx,
        await oneOffServiceOf(tx, service, undefined, true),
        { amount: som(7_000), date: '2027-03-10', note: '' },
        { today: TODAY },
      ),
    );
    const [free] = await inA((tx) => firmNoAccount(tx, view));
    expect(free).toMatchObject({ kind: 'svc', sum: som(7_000), date: '2027-03-10' });
    const before = await balance('cash');
    const items = [{ kind: free!.kind, id: free!.id }];
    await expect(
      inB((tx) => assignFirmAccount(tx, { account: 'cash', items }, view)),
    ).rejects.toEqual(refused('firm_deleted'));
    expect(await inA((tx) => assignFirmAccount(tx, { account: 'cash', items }, view))).toBe(1);
    expect(await balance('cash')).toBe(before + som(7_000));
    expect(await inA((tx) => firmNoAccount(tx, view))).toEqual([]);
  });

  it('сверка: разница = банк − учёт, сама не исправляется; последняя дата видна закрытию', async () => {
    const info = await inA((tx) => firmReconcileInfo(tx, 'cash', TODAY, view));
    expect(info.last).toBeNull();
    const saved = await inA((tx) =>
      saveFirmReconciliation(tx, 'cash', { date: TODAY, bank: info.book + som(100) }, view),
    );
    expect(saved.diff).toBe(som(100));
    expect((await inA((tx) => firmAccountCard(tx, 'cash', view))).lastCheck).toEqual({
      date: TODAY,
      diff: som(100),
    });
    expect((await inA((tx) => firmReconcileInfo(tx, 'cash', TODAY, view))).ops).toEqual([]);
    expect(await inA((tx) => firmReconciledThrough(tx, texts))).toEqual([]);
  });

  it('выплаты: с правом на зарплату — с именами, без него — одной суммой, стажёрские отдельно', async () => {
    await inA((tx) =>
      withPayAccess(tx, async () => {
        const [worker] = await tx
          .insert(payWorkers)
          .values({ name: 'Айгуль стажёр' })
          .returning({ id: payWorkers.id });
        await tx.insert(payTerms).values({
          workerId: worker!.id,
          fromDate: '2027-01-01',
          kind: 'st',
          hiredOn: '2027-01-01',
          methods: {} as never,
        });
        const out = {
          month: '2027-02-01',
          kind: 'pay' as const,
          paidOn: '2027-03-05',
          accountKind: 'cash' as const,
        };
        await tx.insert(payOuts).values([
          { ...out, employeeId, amount: som(30_000) },
          { ...out, workerId: worker!.id, amount: som(5_000) },
        ]);
      }),
    );
    const rows = async (payView: boolean) =>
      (await inA((tx) => ledger(tx, { ...ctx, payView }))).filter((x) => x.ref.kind === 'out');
    const open = await rows(true);
    expect(open.map((x) => x.title).join()).toMatch(/Алишер Т\./);
    const shut = await rows(false);
    expect(shut.map((x) => [x.sum, x.categoryCode]).sort()).toEqual(
      [
        [-som(30_000), 'pay'],
        [-som(5_000), 'intern'],
      ].sort(),
    );
    expect(JSON.stringify(shut)).not.toMatch(/Алишер|Айгуль/);
    expect(shut.every((x) => x.ref.id === null && x.ref.personId === null && !x.party)).toBe(true);
    // Обе строки — в «Операциях» без права на зарплату нет ни столбцов сотрудника, ни имён.
    const list = await inA(async (tx) => {
      const ops = await firmOpList(tx, { ...ctx, payView: false });
      const page = await ops.list.page(tx, { page: 1, size: 50, filters: {} } as never);
      return page.rows.map(ops.out);
    });
    expect(JSON.stringify(list)).not.toMatch(/Алишер Т\.|Айгуль|e_post/);
  });

  it('«Главное» сходится с окнами счетов и итогами месяца', async () => {
    const main = await inA((tx) => firmMain(tx, { ...view, months: 12 }));
    const list = await inA(async (tx) => {
      const { list: l } = await firmAccountList(tx, ctx);
      return l.page(tx, { page: 1, size: 50, filters: {} } as never);
    });
    expect(main.money).toBe(list.totals.b);
    expect(main.months.map((m) => m.month)).toEqual(['2027-01', '2027-02', '2027-03']);
    const month = await inA((tx) => firmMonthMoney(tx, '2027-03', texts));
    expect(month.b1).toBe(main.money);
    expect(month.b1 - month.b0).toBe(month.in - month.out);
    expect(month.noAccount).toEqual({ count: 0, sum: 0 });
  });

  it('справочники: повтор названия, использованное и служебное удалить нельзя', async () => {
    const { id } = await inA((tx) =>
      createFirmSupplier(tx, { name: 'Мегаком', inn: '', phone: '', requisites: '', note: '' }),
    );
    await expect(
      inA((tx) =>
        createFirmSupplier(tx, { name: 'мегаком ', inn: '', phone: '', requisites: '', note: '' }),
      ),
    ).rejects.toEqual(refused('firm_supplier_exists'));
    await inA((tx) =>
      updateFirmSupplier(tx, id, {
        version: 1,
        name: 'Мегаком',
        inn: '01234567890123',
        phone: '0555',
        requisites: '',
        note: '',
      }),
    );
    await inA((tx) => deleteFirmSupplier(tx, id, 2));

    const category = await inA((tx) => createFirmCategory(tx, 'Кофе'));
    await expect(inA((tx) => createFirmCategory(tx, 'КОФЕ'))).rejects.toEqual(
      refused('firm_category_exists'),
    );
    await inA((tx) => updateFirmCategory(tx, category.id, { version: 1, hidden: true }));
    await expect(expense({ categoryId: category.id })).rejects.toEqual(
      refused('firm_category_invalid', 400),
    );
    await inA((tx) => deleteFirmCategory(tx, category.id, 2, ctx));
    const rows = await inA((tx) => firmCategoryRows(tx, ctx));
    const used = rows.find((c) => c.id === rent)!;
    await expect(inA((tx) => deleteFirmCategory(tx, rent, used.version, ctx))).rejects.toEqual(
      refused('firm_category_used'),
    );
    const system = rows.find((c) => c.system)!;
    await expect(
      inA((tx) => updateFirmCategory(tx, system.id, { version: 1, name: 'Моя' })),
    ).rejects.toEqual(refused('firm_category_system'));
    await inA(async (tx) => {
      const { list } = await firmCategoryList(tx, ctx);
      const page = await list.page(tx, { page: 1, size: 50, filters: {} } as never);
      expect(page.total).toBe(14);
    });
  });

  it('повтор перевода и сверки по ключу не пишет второй раз; другой счёт с тем же ключом — отказ', async () => {
    const requestKey = '0a000000-0000-4000-8000-000000000077';
    const move = (toAccount: string) =>
      inA((tx) =>
        createFirmMove(
          tx,
          {
            kind: 'tr',
            account: 'cash',
            toAccount,
            amount: som(10),
            fee: 0,
            date: TODAY,
            note: '',
            requestKey,
          },
          ctx,
        ),
      );
    const cash = await balance('cash');
    const first = await move('owner');
    expect((await move('owner')).id).toBe(first.id);
    expect(await balance('cash')).toBe(cash - som(10));
    const check = (bank: number) =>
      inA((tx) =>
        saveFirmReconciliation(
          tx,
          'owner',
          { date: TODAY, bank, requestKey: '0a000000-0000-4000-8000-000000000078' },
          view,
        ),
      );
    expect((await check(som(1))).id).toBe((await check(som(1))).id);
    await expect(check(som(2))).rejects.toMatchObject({ name: 'RequestKeyConflictError' });
  });

  it('столбцы контрагента в «Операциях»: только у тех, кого сотрудник видит; имя в операции остаётся', async () => {
    const rows = async (clients: SQL | null | undefined) =>
      inA(async (tx) => {
        const ops = await firmOpList(tx, { ...view, clients });
        const page = await ops.list.page(tx, { page: 1, size: 50, filters: {} } as never);
        return page.rows.map(ops.out).filter((x) => x.target.kind === 'svc');
      });
    const all = await rows(undefined);
    expect(JSON.stringify(all)).toContain(contractor.inn);
    for (const clients of [null, sql`false`]) {
      const shut = await rows(clients);
      expect(shut.map((x) => x.title)).toEqual(all.map((x) => x.title));
      expect(JSON.stringify(shut)).not.toContain(contractor.inn);
      expect(JSON.stringify(shut)).not.toContain(contractor.phone);
    }
  });

  it('прежнее закрытие «Финансов» остатки на начало не держит, дату начала — держит', async () => {
    await expect(
      inA(async (tx) => {
        await tx.insert(closedMonths).values({ month: '2027-01-01' });
        const save = async (input: object) =>
          saveFirmSettings(
            tx,
            { version: (await ensureFirmBooks(tx, TODAY)).version, ...input },
            { ...ctx, accounts: await firmAccounts(tx, texts) },
          );
        const was = (await firmOpenings(tx)).get('cash') ?? 0;
        await save({ openings: [{ account: 'cash', opening: was + 1 }] });
        expect((await firmOpenings(tx)).get('cash')).toBe(was + 1);
        await expect(save({ month: '2027-02' })).rejects.toEqual(refused('firm_start_closed'));
        throw new Error('откат');
      }),
    ).rejects.toThrow('откат');
  });

  it('закрытый месяц: записать, оплатить, изменить, перевести, сверить и удалить нельзя; долг до начала учёта — можно', async () => {
    const january = {
      kind: 'inc' as const,
      account: 'cash',
      amount: som(5),
      fee: 0,
      note: 'Кэшбэк',
    };
    const move = await inA((tx) =>
      createFirmMove(tx, { ...january, date: '2027-01-16' as IsoDate }, ctx),
    );
    const open = await bill({ month: '2027-01', supplierName: 'Счёт января' });
    // Расход марта, оплаченный в январе: удалить нельзя, а статью и примечание поправить можно.
    const march = await expense({ amount: som(7), pay: { account: 'cash', date: '2027-01-17' } });
    const { id } = await expense({
      amount: som(90),
      month: '2027-01',
      pay: { account: 'cash', date: '2027-01-15' },
    });
    await inA((tx) =>
      tx.insert(monthClosings).values({
        month: '2027-01-01',
        status: 'closed',
        closedAt: sql`now()` as never,
        totals: {} as never,
      }),
    );
    const closed = expect.objectContaining({ name: 'MonthClosedError' });
    await expect(expense({ month: '2027-01' })).rejects.toEqual(closed);
    await expect(expense({ pay: { account: 'cash', date: '2027-01-20' } })).rejects.toEqual(closed);
    const c = await card(id);
    expect(c.lock).toBeTruthy();
    await expect(
      inA((tx) => deleteFirmExpense(tx, id, { version: c.version, reason: 'x' }, ctx)),
    ).rejects.toEqual(closed);
    await expect(pay(open.id, { amount: som(1), date: '2027-01-20' })).rejects.toEqual(closed);
    const edit = async (
      expenseId: string,
      month: YearMonth,
      more: { categoryId?: string; spread?: number } = {},
    ) => {
      const was = await card(expenseId);
      return inA((tx) =>
        updateFirmExpense(
          tx,
          expenseId,
          {
            version: was.version,
            amount: was.amount,
            categoryId: rent,
            month,
            supplierId: was.supplier?.id,
            note: 'Правка',
            spread: 1,
            dueOn: was.dueOn,
            ...more,
          },
          ctx,
        ),
      );
    };
    await expect(edit(open.id, '2027-01')).rejects.toEqual(closed);
    await expect(edit(open.id, '2027-02')).rejects.toEqual(closed);
    await expect(edit(march.id, '2027-01')).rejects.toEqual(closed);
    expect(await card(march.id)).toMatchObject({ editLock: null, lock: expect.any(String) });
    await edit(march.id, '2027-03');
    // Статья делит и деньги января, которыми за расход заплатили.
    await expect(edit(march.id, '2027-03', { categoryId: otherCategory })).rejects.toEqual(closed);
    await expect(
      inA((tx) => createFirmMove(tx, { ...january, date: '2027-01-20' }, ctx)),
    ).rejects.toEqual(closed);
    await expect(
      inA((tx) => deleteFirmMove(tx, move.id, { version: 1, reason: 'x' }, ctx)),
    ).rejects.toEqual(closed);
    await expect(
      inA((tx) => saveFirmReconciliation(tx, 'cash', { date: '2027-01-31', bank: 0 }, view)),
    ).rejects.toEqual(closed);
    await bill({ month: '2027-01', beforeStart: true, supplierName: 'Старый долг' });
    // Остатки на начало: менять нельзя, те же самые — можно.
    const openings = async (opening: number) =>
      inA(async (tx) =>
        saveFirmSettings(
          tx,
          {
            version: (await ensureFirmBooks(tx, TODAY)).version,
            openings: [{ account: 'cash', opening }],
          },
          { ...ctx, accounts: await firmAccounts(tx, texts) },
        ),
      );
    const opening = await inA(async (tx) => (await firmOpenings(tx)).get('cash') ?? 0);
    await expect(openings(opening + 1)).rejects.toEqual(refused('firm_start_closed'));
    await openings(opening);
    await expect(
      inA(async (tx) =>
        saveFirmSettings(
          tx,
          { version: (await ensureFirmBooks(tx, TODAY)).version, month: '2027-02' },
          { ...ctx, accounts: await firmAccounts(tx, texts) },
        ),
      ),
    ).rejects.toEqual(refused('firm_start_closed'));

    // Разложенный расход входит в прибыль каждого своего месяца: закрыт любой — ни разложить, ни собрать.
    const wide = await expense({ amount: som(30), spread: 3 });
    await inA((tx) =>
      tx.insert(monthClosings).values({
        month: '2027-04-01',
        status: 'closed',
        closedAt: sql`now()` as never,
        totals: {} as never,
      }),
    );
    await expect(expense({ amount: som(31), spread: 2 })).rejects.toEqual(closed);
    await expect(edit(march.id, '2027-03', { spread: 2 })).rejects.toEqual(closed);
    await expect(edit(wide.id, '2027-03', { spread: 1 })).rejects.toEqual(closed);
    expect((await card(wide.id)).editLock).toBeTruthy();
    await edit(march.id, '2027-03', { spread: 1 });
  });

  it('чужая организация не видна', async () => {
    const { id } = await expense({ amount: som(11) });
    await expect(inB((tx) => firmExpenseCard(tx, id, ctx))).rejects.toMatchObject({
      name: 'RecordNotFoundError',
    });
    expect(await inB((tx) => ledger(tx, view))).toEqual([]);
    await expect(
      inB((tx) =>
        createFirmExpense(
          tx,
          {
            amount: 100,
            categoryId: rent,
            month: '2027-03',
            note: '',
            spread: 1,
            beforeStart: false,
            repeatOk: true,
            pay: { account: 'cash', date: TODAY },
          },
          ctx,
        ),
      ),
    ).rejects.toEqual(refused('firm_category_invalid', 400));
    const settings = await inB((tx) => tx.select().from(firmSettings));
    expect(settings.map((s) => s.orgId)).toEqual([b.orgId]);
  });
});
