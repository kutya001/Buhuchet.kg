import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { ApiError } from '@buhuchet/shared';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../../testing';

/*
 * Таблица «метод → раздел → отказ» закрытого месяца (правила v229 Н4, О1–О5; docs/mgmt-closed-month.md): деньги
 * клиентов, плата за обслуживание, услуги, проекты, бонусы, задачи. Всё внесено в сентябре 2026, сентябрь закрыт,
 * сегодня — 18.10.2026. Каждый запрос идёт дважды: закрытый раздел отказывает, открытый — пропускает, поэтому
 * отказ не может прийти из-за ошибки в самом запросе.
 */
type Body = Record<string, unknown>;
type Step = [
  name: string,
  method: 'POST' | 'PATCH' | 'PUT',
  path: string,
  body: () => Promise<Body> | Body,
];

describe.skipIf(!databaseAvailable())(
  'Закрытый месяц: каждый метод денег и задач отказывает',
  () => {
    let f: Awaited<ReturnType<typeof createStaffFixture>>;
    let owner = '';
    let cp = '';
    let acc = '';
    const ids: Record<string, string> = {};
    const DATE = '2026-09-15';
    const reason = 'Ошибка ввода';
    const admin = () => f.t.admin.db;
    const call = (method: Step[1], path: string, body: unknown) =>
      apiRequest(f.app, method, `/api${path}`, owner, body);
    const answer = async (res: Response) => {
      const text = await res.text();
      if (res.ok) return 'можно';
      const { error } = ApiError.parse(JSON.parse(text));
      return `${res.status} ${error.code}`;
    };
    const save = async (path: string, body: Body): Promise<string> => {
      const res = await call('POST', path, body);
      const json = (await res.json()) as { id: string; operationId?: string };
      if (res.status !== 201) throw new Error(`${path}: ${res.status} ${JSON.stringify(json)}`);
      return json.operationId ?? json.id;
    };
    type Table =
      | typeof schema.moneyOperations
      | typeof schema.feePayments
      | typeof schema.contractorTariffs
      | typeof schema.oneOffServices
      | typeof schema.oneOffServicePayments
      | typeof schema.projectPayments
      | typeof schema.bonusWriteoffs
      | typeof schema.tasks
      | typeof schema.reports
      | typeof schema.contractors;
    const version = async (table: Table, id: string): Promise<number> => {
      const [row] = await admin()
        .select({ version: table.version })
        .from(table as typeof schema.tasks)
        .where(eq(table.id, id));
      return row!.version;
    };
    const access = (section: string | null) =>
      admin()
        .update(schema.monthClosings)
        .set({
          access: (section
            ? { [section]: { by: null, at: '2026-10-06T04:00:00Z', reason: 'Проверка' } }
            : {}) as never,
        });
    /** Раздел закрыт — отказывают все; открыт — те же запросы проходят по порядку. */
    const check = async (section: string, steps: Step[]) => {
      await access(null);
      const shut: Body = {};
      for (const [name, method, path, body] of steps)
        shut[name] = await answer(await call(method, path, await body()));
      expect(shut).toEqual(Object.fromEntries(steps.map(([n]) => [n, '409 mgmt_month_closed'])));
      await access(section);
      const open: Body = {};
      for (const [name, method, path, body] of steps)
        open[name] = await answer(await call(method, path, await body()));
      await access(null);
      expect(open).toEqual(Object.fromEntries(steps.map(([n]) => [n, 'можно'])));
    };

    beforeAll(async () => {
      f = await createStaffFixture();
      await seedAllPlatformDictionaries(admin());
      await admin()
        .update(schema.orgSettings)
        .set({
          features: {
            taxpay: true,
            fee: true,
            mgmt: true,
            tasks: true,
            projects: true,
            finops: true,
            svcbonus: true,
          } as never,
          reportConfirm: false,
        })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
      owner = await signIn(f.app, 'owner-a', TEST_PASSWORD);
      const orgId = f.a.orgId;
      acc = f.people['acc-a']!.employeeId;
      const cps = await admin()
        .insert(schema.contractors)
        .values(
          ['03744097401851'].map((inn, i) => ({
            orgId,
            name: `ОсОО «Замок ${i + 1}»`,
            inn,
            phone: '+996505890076',
            formCode: 'ФС-01',
            regimeCode: 'РЕЖ-01',
            paysTo: 'org' as const,
            startDate: '2026-01-15',
            createdAt: new Date('2026-01-15T04:00:00Z'),
            responsibleEmployeeId: acc,
          })),
        )
        .returning({ id: schema.contractors.id });
      cp = cps[0]!.id;
      await admin().insert(schema.firmSettings).values({ orgId, since: '2026-08-01' });
      const [r] = await admin()
        .insert(schema.reports)
        .values({
          orgId,
          contractorId: cp,
          responsibleEmployeeId: acc,
          reportTypeCode: 't1m',
          period: 'M',
          periodStart: '2026-09-01',
          act: 'both',
          amount: 100_000,
          dueBase: '2026-10-22',
          dueDate: '2026-10-22',
          payDue: '2026-10-22',
        })
        .returning({ id: schema.reports.id });
      ids.report = r!.id;
      const money = { date: DATE, note: '' };
      // Деньги клиента.
      ids.receipt = await save(`/contractors/${cp}/receipts`, { total: 1_000_000, date: DATE });
      ids.spare = await save(`/contractors/${cp}/receipts`, { total: 50_000, date: DATE });
      // Плата за обслуживание, услуга, проект.
      await save(`/contractors/${cp}/tariffs`, {
        amount: 300_000,
        period: 'M',
        from: '2026-08',
        reason: 'Договор',
      });
      for (const key of ['fee', 'feeDrop'])
        ids[key] = await save(`/contractors/${cp}/fee-payments`, {
          amount: 300_000,
          to: 'org',
          ...money,
        });
      ids.service = await save('/one-off-services', {
        contractorId: cp,
        name: 'Справка',
        date: DATE,
        amount: 90_000,
        performerId: acc,
      });
      for (const key of ['servicePay', 'servicePayDrop'])
        ids[key] = await save(`/one-off-services/${ids.service}/payments`, {
          amount: 20_000,
          ...money,
        });
      ids.project = await save('/projects', {
        contractorId: cp,
        name: 'Восстановление учёта',
        startsOn: '2026-08-01',
        endsOn: '2026-12-31',
        plan: 500_000,
        members: [acc],
        lead: acc,
      });
      for (const key of ['projectPay', 'projectPayDrop'])
        ids[key] = await save(`/projects/${ids.project}/payments`, { amount: 30_000, ...money });
      ids.task = await save('/tasks', task(DATE));
      await admin()
        .insert(schema.monthClosings)
        .values({
          orgId,
          month: '2026-09-01',
          status: 'closed',
          closedAt: new Date('2026-10-05T04:00:00Z'),
          closedBy: f.a.ownerUserId,
          totals: {} as never,
        });
    }, 60_000);
    afterAll(() => f?.t.drop());

    const task = (dueDate: string) => ({
      title: 'Сверка',
      categoryCode: 'КАТ-001',
      contractorId: cp,
      executorEmployeeId: acc,
      term: 'day',
      dueDate,
      needFile: false,
      confirm: false,
    });

    it('деньги клиентов', async () => {
      const op = (id: string) => version(schema.moneyOperations, id);
      await check('fin', [
        [
          'поступление',
          'POST',
          `/contractors/${cp}/receipts`,
          () => ({ total: 1_000, date: DATE }),
        ],
        [
          'оплата налога',
          'POST',
          `/reports/${ids.report}/payments`,
          async () => ({
            amount: 100_000,
            date: DATE,
            version: await version(schema.reports, ids.report!),
          }),
        ],
        [
          'возврат контрагенту',
          'POST',
          `/contractors/${cp}/write-offs`,
          () => ({ kind: 'refund', amount: 1_000, date: DATE, note: reason }),
        ],
        [
          'перевод сотруднику',
          'POST',
          `/contractors/${cp}/transfers`,
          () => ({ to: acc, amount: 1_000, date: DATE }),
        ],
        [
          'обратная запись',
          'POST',
          `/money-operations/${ids.receipt}/corrections`,
          () => ({ sign: '-', amount: 1_000, date: DATE, reason }),
        ],
        [
          'правка поступления',
          'PUT',
          `/money-operations/${ids.spare}/receipt`,
          async () => ({
            total: 60_000,
            date: DATE,
            holder: 'org',
            reason,
            version: await op(ids.spare!),
          }),
        ],
        ['удаление', 'POST', `/money-operations/${ids.spare}/delete`, () => ({ reason })],
      ]);
    });

    it('поступление с частью платы: открыты только «Операции с деньгами клиентов» — удалить нельзя', async () => {
      await access('fin');
      const plain = await call('POST', `/contractors/${cp}/receipts`, { total: 1_000, date: DATE });
      expect(plain.status).toBe(201);
      const body = { total: 1_000, date: DATE, fee: [{ month: '2026-10', amount: 1_000 }] };
      expect(await answer(await call('POST', `/contractors/${cp}/receipts`, body))).toBe(
        '409 mgmt_month_closed',
      );
      const openBoth = { by: null, at: '2026-10-06T04:00:00Z', reason: 'Проверка' };
      await admin()
        .update(schema.monthClosings)
        .set({ access: { fin: openBoth, fee: openBoth } as never });
      const withFee = await save(`/contractors/${cp}/receipts`, body);
      const drop = () => call('POST', `/money-operations/${withFee}/delete`, { reason });
      await access('fin');
      expect(await answer(await drop())).toBe('409 mgmt_month_closed');
      const [live] = await admin()
        .select({ deletedAt: schema.feePayments.deletedAt })
        .from(schema.feePayments)
        .where(eq(schema.feePayments.operationId, withFee));
      expect(live).toEqual({ deletedAt: null });
      await admin()
        .update(schema.monthClosings)
        .set({ access: { fin: openBoth, fee: openBoth } as never });
      expect(await answer(await drop())).toBe('можно');
      await access(null);
    });

    it('оплата налога: правка и отмена', async () => {
      const [paid] = await admin()
        .select({ id: schema.moneyOperations.id })
        .from(schema.moneyOperations)
        .where(
          and(
            eq(schema.moneyOperations.contractorId, cp),
            eq(schema.moneyOperations.reportId, ids.report!),
          ),
        )
        .orderBy(asc(schema.moneyOperations.createdAt));
      await check('fin', [
        [
          'правка оплаты',
          'PUT',
          `/money-operations/${paid!.id}`,
          async () => ({
            amount: 100_000,
            date: '2026-09-16',
            reason,
            version: await version(schema.moneyOperations, paid!.id),
          }),
        ],
        [
          'отмена оплаты',
          'POST',
          `/reports/${ids.report}/payments/rollback`,
          async () => ({ reason, version: await version(schema.reports, ids.report!) }),
        ],
      ]);
    });

    it('операция октября в закрытый сентябрь не переносится', async () => {
      const id = await save(`/contractors/${cp}/receipts`, { total: 5_000, date: '2026-10-10' });
      expect(
        await answer(
          await call('PUT', `/money-operations/${id}/receipt`, {
            total: 5_000,
            date: DATE,
            holder: 'org',
            reason,
            version: await version(schema.moneyOperations, id),
          }),
        ),
      ).toBe('409 mgmt_month_closed');
    });

    it('обслуживание, разовые услуги и проекты', async () => {
      const [tariff] = await admin()
        .select({ id: schema.contractorTariffs.id })
        .from(schema.contractorTariffs)
        .where(eq(schema.contractorTariffs.contractorId, cp));
      await check('fee', [
        [
          'ставка с закрытого месяца',
          'POST',
          `/contractors/${cp}/tariffs`,
          () => ({ amount: 310_000, period: 'M', from: '2026-09', reason }),
        ],
        [
          'правка ставки',
          'PUT',
          `/contractors/${cp}/tariffs/${tariff!.id}`,
          async () => ({
            amount: 290_000,
            period: 'M',
            from: '2026-08',
            reason,
            version: await version(schema.contractorTariffs, tariff!.id),
          }),
        ],
        [
          'своя сумма месяца',
          'POST',
          `/contractors/${cp}/fee-own`,
          () => ({ month: '2026-09', amount: 200_000, reason }),
        ],
        [
          'оплата за обслуживание',
          'POST',
          `/contractors/${cp}/fee-payments`,
          () => ({ amount: 900_000, to: 'org', date: DATE }),
        ],
        [
          'возврат аванса',
          'POST',
          `/contractors/${cp}/fee-refunds`,
          () => ({ amount: 1_000, from: 'org', date: DATE, reason }),
        ],
        [
          'правка оплаты за обслуживание',
          'PUT',
          `/fee-payments/${ids.fee}`,
          async () => ({
            amount: 310_000,
            to: 'org',
            date: DATE,
            reason,
            version: await version(schema.feePayments, ids.fee!),
          }),
        ],
        [
          'удаление оплаты за обслуживание',
          'POST',
          `/fee-payments/${ids.feeDrop}/delete`,
          () => ({ reason }),
        ],
        [
          'новая услуга',
          'POST',
          '/one-off-services',
          () => ({
            contractorId: cp,
            name: 'Письмо',
            date: DATE,
            amount: 10_000,
            performerId: null,
          }),
        ],
        [
          'правка услуги',
          'PUT',
          `/one-off-services/${ids.service}`,
          async () => ({
            name: 'Справка',
            date: DATE,
            amount: 95_000,
            performerId: acc,
            reason,
            version: await version(schema.oneOffServices, ids.service!),
          }),
        ],
        [
          'оплата услуги',
          'POST',
          `/one-off-services/${ids.service}/payments`,
          () => ({ amount: 1_000, date: DATE }),
        ],
        [
          'возврат по услуге',
          'POST',
          `/one-off-services/${ids.service}/refunds`,
          () => ({ amount: 1_000, date: DATE, reason }),
        ],
        [
          'правка оплаты услуги',
          'PUT',
          `/one-off-service-payments/${ids.servicePay}`,
          async () => ({
            amount: 21_000,
            date: DATE,
            reason,
            version: await version(schema.oneOffServicePayments, ids.servicePay!),
          }),
        ],
        [
          'удаление оплаты услуги',
          'POST',
          `/one-off-service-payments/${ids.servicePayDrop}/delete`,
          () => ({ reason }),
        ],
        [
          'оплата проекта',
          'POST',
          `/projects/${ids.project}/payments`,
          () => ({ amount: 1_000, date: DATE }),
        ],
        [
          'возврат по проекту',
          'POST',
          `/projects/${ids.project}/refund`,
          () => ({ amount: 1_000, date: DATE, note: reason }),
        ],
        [
          'правка оплаты проекта',
          'PUT',
          `/project-payments/${ids.projectPay}`,
          async () => ({
            amount: 31_000,
            date: DATE,
            reason,
            version: await version(schema.projectPayments, ids.projectPay!),
          }),
        ],
        [
          'удаление оплаты проекта',
          'POST',
          `/project-payments/${ids.projectPayDrop}/delete`,
          () => ({ reason }),
        ],
      ]);
    });

    it('бонусы: списание и отмена списания', async () => {
      // Бонус накоплен в октябре: услуга оплачена целиком.
      const serviceId = await save('/one-off-services', {
        contractorId: cp,
        name: 'Консультация',
        date: '2026-10-05',
        amount: 10_000,
        performerId: acc,
      });
      await save(`/one-off-services/${serviceId}/payments`, { amount: 10_000, date: '2026-10-05' });
      await admin()
        .insert(schema.oneOffServiceBonuses)
        .values({ orgId: f.a.orgId, serviceId, employeeId: acc, amount: 9_000 });
      const out = { amount: 2_000, date: DATE, note: reason };
      await check('pay', [['списание', 'POST', `/bonuses/employees/${acc}/writeoffs`, () => out]]);
      const [w] = await admin().select().from(schema.bonusWriteoffs);
      await check('pay', [
        [
          'отмена списания',
          'POST',
          `/bonus-writeoffs/${w!.id}/undo`,
          async () => ({ version: await version(schema.bonusWriteoffs, w!.id) }),
        ],
      ]);
    });

    it('задачи: правка в закрытый месяц и из него', async () => {
      const october = await save('/tasks', task('2026-10-20'));
      await check('task', [
        ['новая', 'POST', '/tasks', () => task(DATE)],
        [
          'срок внутрь закрытого месяца',
          'PATCH',
          `/tasks/${october}`,
          async () => ({ ...task('2026-09-20'), version: await version(schema.tasks, october) }),
        ],
        [
          'срок из закрытого месяца',
          'PATCH',
          `/tasks/${ids.task}`,
          async () => ({
            ...task('2026-10-21'),
            version: await version(schema.tasks, ids.task!),
          }),
        ],
      ]);
    });
  },
);
