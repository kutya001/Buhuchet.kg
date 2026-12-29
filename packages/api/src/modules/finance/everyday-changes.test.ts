import type { MemoryStorage } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  ContractorFees,
  ContractorList,
  ContractorMoney,
  ContractorSummary,
  FeePaymentForm,
  FeePaymentWindow,
  FeeRefundForm,
  FeeReminder,
  FileUploadTicket,
  OperationMoved,
  OperationMoveForm,
  OperationWindow,
  ProjectPaymentWindow,
  ServiceCard,
  ServicePaymentWindow,
} from '@buhuchet/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/** Сомы в тыйынах. */
const som = (n: number) => n * 100;
const ALL_ON = {
  files: true,
  taxpay: true,
  accounts: true,
  finops: true,
  fee: true,
  projects: true,
};
const DAY = '2026-10-17';

// Сегодня в тестах — 18.10.2026 (`createTestDeps`): обслуживание с июля по октябрь по 1 000 сом.
describe.skipIf(!databaseAvailable())(
  'Обычные перемены (версия 223): долг архивного, возврат аванса и по услуге, перенос операции — методы API',
  () => {
    let f: Fixture;
    let owner: string;
    let acc: string;
    let ownerB: string;
    let inn = 10000000000000;

    const employee = (login: string) => f.people[login]!.employeeId;
    const call = (method: 'GET' | 'POST', path: string, cookie: string, body?: unknown) =>
      apiRequest(f.app, method, path, cookie, body);
    const ok = async (res: Response, status = 200) => {
      expect(res.status, await res.clone().text()).toBe(status);
      return res.json();
    };
    const refused = async (res: Response, status: number) =>
      ApiError.parse(await ok(res, status)).error;
    const fees = async (cp: string) =>
      ContractorFees.parse(await ok(await call('GET', `/api/contractors/${cp}/fees`, owner)));
    const features = (on: Record<string, boolean>) =>
      f.t.admin.db
        .update(schema.orgSettings)
        .set({ features: on, reportConfirm: false })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));

    /** Контрагент: обслуживание 1 000 сом в месяц с июля, деньги — на счёт организации. */
    async function contractor(
      name: string,
      patch: Partial<typeof schema.contractors.$inferInsert> = {},
    ) {
      const [row] = await f.t.admin.db
        .insert(schema.contractors)
        .values({
          orgId: f.a.orgId,
          name,
          inn: String(++inn),
          phone: '+996505890076',
          formCode: 'ФС-01',
          regimeCode: 'РЕЖ-01',
          startDate: '2026-07-01',
          feeDay: 15,
          paysTo: 'org',
          responsibleEmployeeId: employee('acc-a'),
          createdAt: new Date('2026-06-20T10:00:00+06:00'),
          ...patch,
        })
        .returning({ id: schema.contractors.id });
      await f.t.admin.db.insert(schema.contractorTariffs).values({
        orgId: f.a.orgId,
        contractorId: row!.id,
        amount: som(1_000),
        period: 'M',
        validFrom: '2026-07-01',
      });
      return row!.id;
    }
    const archive = (id: string) =>
      f.t.admin.db
        .update(schema.contractors)
        .set({ serviceStatus: 'archived' })
        .where(eq(schema.contractors.id, id));

    /** Отчёт НДС с суммой к оплате. */
    async function nds(contractorId: string, amount: number) {
      await ok(
        await call('POST', '/api/assignments', owner, {
          contractorId,
          reportTypeCode: 'nds',
          rate: '12 %',
          fromMonth: '2026-09-01',
          markPast: false,
        }),
        201,
      );
      const [row] = await f.t.admin.db
        .update(schema.reports)
        .set({ amount })
        .where(
          and(
            eq(schema.reports.contractorId, contractorId),
            eq(schema.reports.periodStart, '2026-09-01'),
          ),
        )
        .returning({ id: schema.reports.id });
      return row!.id;
    }

    const post = async (path: string, body: unknown, cookie = owner) =>
      ((await ok(await call('POST', path, cookie, body), 201)) as { id: string }).id;
    const receipt = (cp: string, total: number, body: Record<string, unknown> = {}) =>
      post(`/api/contractors/${cp}/receipts`, { date: DAY, total, ...body });
    const feePayment = (cp: string, amount: number, months: Record<string, number>) =>
      post(`/api/contractors/${cp}/fee-payments`, {
        amount,
        date: DAY,
        to: 'org',
        note: 'по счёту 7',
        allocation: Object.entries(months).map(([month, a]) => ({ month, amount: a })),
      });
    const service = (contractorId: string, amount: number, body: Record<string, unknown> = {}) =>
      post('/api/one-off-services', {
        contractorId,
        name: 'Восстановление учёта',
        date: '2026-10-10',
        amount,
        performerId: null,
        ...body,
      });
    const servicePay = (id: string, amount: number) =>
      post(`/api/one-off-services/${id}/payments`, { amount, date: DAY });
    const serviceCard = async (id: string) =>
      ServiceCard.parse(await ok(await call('GET', `/api/one-off-services/${id}`, owner)));
    const refund = (cp: string, amount: number, body: Record<string, unknown> = {}) =>
      call('POST', `/api/contractors/${cp}/fee-refunds`, owner, {
        amount,
        date: DAY,
        from: 'org',
        reason: 'клиент уходит',
        ...body,
      });

    const moveForm = async (kind: string, id: string, query = '', cookie = owner) =>
      OperationMoveForm.parse(
        await ok(await call('GET', `/api/operation-moves/${kind}/${id}${query}`, cookie)),
      );
    const move = (
      kind: string,
      id: string,
      contractorId: string,
      body: Record<string, unknown> = {},
      cookie = owner,
    ) =>
      call('POST', `/api/operation-moves/${kind}/${id}`, cookie, {
        contractorId,
        reason: 'записали не тому',
        ...body,
      });
    const moved = async (...a: Parameters<typeof move>) =>
      OperationMoved.parse(await ok(await move(...a))).id;
    const operation = async (id: string) =>
      OperationWindow.parse(await ok(await call('GET', `/api/money-operations/${id}`, owner)));
    const feeWindow = async (id: string) =>
      FeePaymentWindow.parse(await ok(await call('GET', `/api/fee-payments/${id}`, owner)));

    beforeAll(async () => {
      f = await createStaffFixture();
      await seedAllPlatformDictionaries(f.t.admin.db);
      await features(ALL_ON);
      await f.t.admin.db
        .update(schema.orgSettings)
        .set({ features: ALL_ON })
        .where(eq(schema.orgSettings.orgId, f.b.orgId));
      [owner, acc, ownerB] = await Promise.all([
        signIn(f.app, 'owner-a', TEST_PASSWORD),
        signIn(f.app, 'acc-a', TEST_PASSWORD),
        signIn(f.app, 'owner-b', TEST_PASSWORD),
      ]);
      await ok(
        await call('POST', '/api/org-report-types/connect', owner, {
          connect: ['nds'],
          disconnect: [],
        }),
      );
    }, 120_000);

    afterAll(async () => {
      await f?.t.drop();
    });

    describe('П8: возврат аванса и возврат по услуге', () => {
      it('весь аванс, не больше аванса; окно, правка и удаление; месяцы остаются оплаченными', async () => {
        const cp = await contractor('Аванс');
        await feePayment(cp, som(3_000), { '2026-07': som(1_000) });
        // Аванс 2 000 сом закрывает август и сентябрь — вернуть нечего.
        expect((await refused(await refund(cp, som(1)), 409)).code).toMatch(/^fee_refund/);
        await feePayment(cp, som(1_500), {});
        const form = FeeRefundForm.parse(
          await ok(await call('GET', `/api/contractors/${cp}/fee-refund-form`, owner)),
        );
        expect(form.advance).toBe(som(500));
        const paid = (await fees(cp)).months.map((m) => m.status);
        expect((await refused(await refund(cp, som(501)), 400)).code).toMatch(/^fee_refund/);
        expect((await refund(cp, som(100), { reason: ' ' })).status).toBe(400);
        expect((await refund(cp, som(100), { date: '2026-10-19' })).status).toBe(400);

        const { id } = (await ok(await refund(cp, som(300)), 201)) as { id: string };
        expect((await feeWindow(id)).back).toBe(true);
        expect((await fees(cp)).months.map((m) => m.status)).toEqual(paid);
        expect(
          FeeRefundForm.parse(
            await ok(await call('GET', `/api/contractors/${cp}/fee-refund-form`, owner)),
          ).advance,
        ).toBe(som(200));
        await ok(await call('POST', `/api/fee-payments/${id}/delete`, owner, { reason: 'ошибка' }));
        expect(
          FeeRefundForm.parse(
            await ok(await call('GET', `/api/contractors/${cp}/fee-refund-form`, owner)),
          ).advance,
        ).toBe(som(500));
      });

      it('два одновременных возврата не уводят аванс ниже нуля; повтор по ключу — одна запись', async () => {
        const cp = await contractor('Два возврата');
        await feePayment(cp, som(5_000), {});
        const both = await Promise.all([refund(cp, som(800)), refund(cp, som(800))]);
        expect(both.map((r) => r.status).sort()).toEqual([201, 400]);
        const requestKey = '11111111-1111-4111-8111-111111111111';
        const [a, b] = await Promise.all([
          refund(cp, som(100), { requestKey }),
          refund(cp, som(100), { requestKey }),
        ]);
        expect(((await ok(a, 201)) as { id: string }).id).toBe(
          ((await ok(b, 201)) as { id: string }).id,
        );
      });

      it('оплату, из которой аванс уже вернули, не удалить', async () => {
        const cp = await contractor('Возврат держит оплату');
        const id = await feePayment(cp, som(5_000), {});
        await ok(await refund(cp, som(1_000)), 201);
        const before = await fees(cp);
        const no = await refused(
          await call('POST', `/api/fee-payments/${id}/delete`, owner, { reason: 'ошибка' }),
          409,
        );
        expect(no.code).toBe('fee_refund_spent');
        const after = await fees(cp);
        expect([after.debt, after.advance]).toEqual([before.debt, before.advance]);
      });

      it('без права, чужая организация и закрытый месяц — отказ', async () => {
        const cp = await contractor('Отказы возврата');
        await feePayment(cp, som(5_000), {});
        const body = { amount: som(1), date: DAY, from: 'org', reason: 'x' };
        expect((await call('POST', `/api/contractors/${cp}/fee-refunds`, acc, body)).status).toBe(
          403,
        );
        expect(
          (await call('POST', `/api/contractors/${cp}/fee-refunds`, ownerB, body)).status,
        ).toBe(404);
        expect((await apiRequest(f.app, 'POST', `/api/contractors/${cp}/fee-refunds`)).status).toBe(
          401,
        );
        await f.t.admin.db
          .insert(schema.closedMonths)
          .values({ orgId: f.a.orgId, month: '2026-08-01' });
        expect((await refund(cp, som(1), { date: '2026-08-20' })).status).toBe(400);
      });

      it('услуга: не больше полученного, причина обязательна, статус пересчитан', async () => {
        const cp = await contractor('Услуга с возвратом');
        const id = await service(cp, som(1_000));
        await servicePay(id, som(1_000));
        const back = (amount: number, reason = 'не сделали', cookie = owner) =>
          call('POST', `/api/one-off-services/${id}/refunds`, cookie, {
            amount,
            date: DAY,
            reason,
          });
        expect((await refused(await back(som(1_001)), 400)).code).toBe('service_back_over');
        expect((await back(som(10), '  ')).status).toBe(400);
        expect((await back(som(10), 'x', acc)).status).toBe(403);
        expect((await back(som(10), 'x', ownerB)).status).toBe(404);
        const both = await Promise.all([back(som(600)), back(som(600))]);
        expect(both.map((r) => r.status).sort()).toEqual([201, 400]);
        const card = await serviceCard(id);
        expect([card.status, card.paid]).toEqual(['partial', som(400)]);
        // Оплату, из которой уже вернули, не удалить: «Получено» ушло бы ниже нуля.
        const pay = card.payments.find((p) => !p.back)!;
        expect(
          (
            await refused(
              await call('POST', `/api/one-off-service-payments/${pay.id}/delete`, owner, {
                reason: 'x',
              }),
              409,
            )
          ).code,
        ).toBe('service_paid_negative');
      });

      it('услуга: после возврата клиент заплатил снова — возврат не удалить и не уменьшить ниже излишка', async () => {
        const cp = await contractor('Услуга оплачена снова');
        const id = await service(cp, som(1_000));
        await servicePay(id, som(1_000));
        const refundId = await post(`/api/one-off-services/${id}/refunds`, {
          amount: som(500),
          date: DAY,
          reason: 'часть работы не сделана',
        });
        const again = await servicePay(id, som(300));
        const path = `/api/one-off-service-payments/${refundId}`;
        const w = async () => ServicePaymentWindow.parse(await ok(await call('GET', path, owner)));
        const edit = async (amount: number) => {
          const { version } = await w();
          return apiRequest(f.app, 'PUT', path, owner, {
            version,
            amount,
            date: DAY,
            reason: 'ошиблись суммой',
          });
        };
        const drop = (payId: string) =>
          call('POST', `/api/one-off-service-payments/${payId}/delete`, owner, {
            reason: 'ошибка',
          });
        expect((await w()).min).toBe(som(300));
        const low = await refused(await edit(som(299)), 400);
        expect(low).toMatchObject({ code: 'op_service_back_min', details: { field: 'amount' } });
        const del = await refused(await drop(refundId), 409);
        expect(del.code).toBe('service_back_delete_over');
        expect((await serviceCard(id)).paid).toBe(som(800));
        // Излишек, накопленный до этой правки: примечание при прежней сумме сохраняется.
        const cost = (amount: number) =>
          f.t.admin.db
            .update(schema.oneOffServices)
            .set({ amount: amount })
            .where(eq(schema.oneOffServices.id, id));
        await cost(som(700));
        expect((await w()).min).toBe(som(600));
        await ok(await edit(som(500)));
        await cost(som(1_000));
        // Ровно до стоимости — можно; лишней оплаты нет — возврат удаляется.
        await ok(await edit(som(300)));
        expect((await serviceCard(id)).paid).toBe(som(1_000));
        await ok(await drop(again));
        expect((await w()).min).toBe(0);
        await ok(await drop(refundId));
        const card = await serviceCard(id);
        expect([card.status, card.paid]).toEqual(['paid', som(1_000)]);
      });
    });

    describe('П1: деньги от контрагента в архиве', () => {
      it('обслуживание — не больше долга и без аванса; налоги — только неоплаченные', async () => {
        const cp = await contractor('Архив с долгом');
        const report = await nds(cp, som(700));
        await archive(cp);
        const pay = (amount: number) =>
          call('POST', `/api/contractors/${cp}/fee-payments`, owner, {
            amount,
            date: DAY,
            to: 'org',
            allocation: [{ month: '2026-07', amount: som(1_000) }],
          });
        expect((await refused(await pay(som(100_000)), 400)).code).toBe('fee_archived_over');
        expect((await refused(await pay(som(1_500)), 400)).code).toBe('fee_archived_rest');
        await ok(await pay(som(1_000)), 201);
        const take = (total: number, amount: number) =>
          call('POST', `/api/contractors/${cp}/receipts`, owner, {
            date: DAY,
            total,
            rows: [{ reportId: report, amount }],
          });
        expect((await refused(await take(som(701), som(700)), 400)).code).toBe(
          'receipt_archived_over',
        );
        expect((await refused(await take(som(700), som(600)), 400)).code).toBe(
          'receipt_archived_rest',
        );
        await ok(await take(som(700), som(700)), 201);
        expect((await refused(await take(som(1), som(1)), 409)).code).toBe('receipt_archived_none');
      });

      it('возврат из архива с прошлого месяца: доначисленное — к оплате, но до дня оплаты не просрочено', async () => {
        const cp = await contractor('Доначислено');
        const version = async () =>
          (
            await f.t.admin.db
              .select({ v: schema.contractors.version })
              .from(schema.contractors)
              .where(eq(schema.contractors.id, cp))
          )[0]!.v;
        await ok(
          await call('POST', '/api/contractors/archive', owner, {
            ids: [cp],
            end: '2026-07',
            reason: 'по ошибке',
          }),
        );
        const before = await fees(cp);
        await ok(
          await call('POST', `/api/contractors/${cp}/unarchive`, owner, {
            from: '2026-08',
            reason: 'не уходил',
            version: await version(),
          }),
        );
        const after = await fees(cp);
        expect(before.debt).toBe(som(1_000));
        // Август–октябрь вернулись начислением, срок — следующий день оплаты.
        expect([after.debt, after.soon]).toEqual([som(1_000), som(3_000)]);
      });

      it('список, карточка и напоминание: долг архивного виден, в «Активных» его нет', async () => {
        const cp = await contractor('Архив в списке');
        await nds(cp, som(700));
        await archive(cp);
        const service = encodeURIComponent(
          JSON.stringify({
            service: { type: 'enum', vals: ['archived'] },
            debt: { type: 'num', from: 1, to: null },
          }),
        );
        const list = async (query: string, cookie = owner) =>
          ContractorList.parse(await ok(await call('GET', `/api/contractors?${query}`, cookie)));
        const find = async (query: string) =>
          (await list(query)).items.find((r) => r.id === cp) ?? null;
        expect(await find('size=all')).toBeNull();
        const row = await find(`size=all&filters=${service}`);
        const fees = ContractorFees.parse(
          await ok(await call('GET', `/api/contractors/${cp}/fees`, owner)),
        );
        expect(fees.owed).toBeGreaterThan(0);
        expect(row).toMatchObject({ taxOwed: som(700), feeDebt: fees.owed, feeAdvance: 0 });
        expect(await find('size=all&tab=debtors')).not.toBeNull();
        const money = ContractorMoney.parse(
          await ok(await call('GET', `/api/contractors/${cp}/money`, owner)),
        );
        expect(money).toMatchObject({ canReceive: true, taxOwed: som(700) });

        const summary = async () =>
          ContractorSummary.parse(await ok(await call('GET', '/api/contractors/summary', owner)))
            .archivedDebtors!;
        const before = await summary();
        expect(before.sum).toBeGreaterThanOrEqual(fees.owed);
        const reminder = FeeReminder.parse(
          await ok(await call('GET', `/api/contractors/${cp}/fee-reminder`, owner)),
        );
        expect(reminder.contractor.id).toBe(cp);

        // Окно оплаты подставляет весь долг; оплатили — плашка меньше, пунктов нет.
        const form = FeePaymentForm.parse(
          await ok(await call('GET', `/api/contractors/${cp}/fee-payment-form`, owner)),
        );
        expect(form).toMatchObject({ amount: fees.owed, contractor: { archived: true } });
        await ok(
          await call('POST', `/api/contractors/${cp}/fee-payments`, owner, {
            amount: form.amount,
            date: DAY,
            to: 'org',
            allocation: form.allocation,
          }),
          201,
        );
        expect(await summary()).toEqual({
          count: before.count - 1,
          sum: before.sum - fees.owed,
        });
        expect((await list('size=all&tab=debtors', ownerB)).items.some((r) => r.id === cp)).toBe(
          false,
        );
      });
    });

    describe('П7: «Перенести другому контрагенту»', () => {
      it('обслуживание: месяцы от старых к новым, счёт, дата, примечание и чек — те же; долг вернулся', async () => {
        const from = await contractor('Перенос из');
        const to = await contractor('Перенос в');
        const id = await feePayment(from, som(1_500), { '2026-07': som(1_000) });
        const ticket = FileUploadTicket.parse(
          await ok(
            await call('POST', '/api/files/uploads', owner, {
              name: 'чек.pdf',
              size: 5,
              source: { kind: 'fee_payment', id },
            }),
            201,
          ),
        );
        const [file] = await f.t.admin.db
          .select({ key: schema.files.storageKey, type: schema.files.contentType })
          .from(schema.files)
          .where(eq(schema.files.id, ticket.id));
        await (f.deps.storage as MemoryStorage).put(file!.key, new Uint8Array(5), {
          contentType: file!.type,
        });
        await ok(await call('POST', `/api/files/${ticket.id}/complete`, owner));

        const list = await moveForm('fee', id);
        expect(list.contractors!.map((c) => c.id)).toContain(to);
        expect(list.contractors!.map((c) => c.id)).not.toContain(from);
        const { plan } = await moveForm('fee', id, `?contractor=${to}`);
        expect(plan!.lines).toEqual([
          { kind: 'month', label: '2026-07', amount: som(1_000) },
          { kind: 'month', label: '2026-08', amount: som(500) },
        ]);
        expect(plan!.problem).toBeNull();

        const next = await moved('fee', id, to);
        const was = await feeWindow(id);
        expect(was.deleted?.reason).toBe('записали не тому');
        expect(was.moved.to).toEqual({ id: next, contractor: 'Перенос в' });
        const now = await feeWindow(next);
        expect(now).toMatchObject({
          amount: som(1_500),
          date: DAY,
          note: 'по счёту 7',
          to: was.to,
          deleted: null,
          moved: {
            to: null,
            from: { id, contractor: 'Перенос из', reason: 'записали не тому' },
          },
        });
        expect(now.history.map((h) => h.changes.map((x) => x.field)).flat()).toContain('movedFrom');
        const [moveFile] = await f.t.admin.db
          .select({ source: schema.files.sourceId, contractor: schema.files.contractorId })
          .from(schema.files)
          .where(eq(schema.files.id, ticket.id));
        expect(moveFile).toEqual({ source: next, contractor: to });
        expect((await fees(from)).debt).toBe(som(4_000));
        expect((await fees(to)).debt).toBe(som(2_500));
        // Во вкладке «Обслуживание» — ярлык «перенесена» с прежним контрагентом.
        expect((await fees(to)).payments[0]).toMatchObject({ id: next, movedFrom: 'Перенос из' });

        // Второе нажатие и потерянный ответ: та же новая операция, а не ещё одна.
        expect(await moved('fee', id, to)).toBe(next);
        expect((await refused(await move('fee', next, to), 400)).code).toBe('op_move_contractor');
        expect((await moveForm('fee', id)).block?.code).toBe('op_deleted');
      });

      it('поступление: сначала налоги, потом обслуживание, остаток — аванс; потраченное не переносится', async () => {
        const from = await contractor('Поступление из');
        const to = await contractor('Поступление в');
        const report = await nds(to, som(700));
        const id = await receipt(from, som(5_000));
        // Принятый чек прикреплён к поступлению ссылкой: уходит вместе с ним.
        const [file] = await f.t.admin.db
          .insert(schema.files)
          .values({
            id: from,
            orgId: f.a.orgId,
            contractorId: from,
            sourceKind: 'sent_file',
            name: 'чек.pdf',
            contentType: 'application/pdf',
            sizeBytes: 5,
            storageKey: `org/${f.a.orgId}/files/${from}`,
            state: 'ready',
            createdBy: f.people['acc-a']!.userId,
          })
          .returning({ id: schema.files.id });
        await f.t.admin.db.insert(schema.fileLinks).values({
          orgId: f.a.orgId,
          fileId: file!.id,
          sourceKind: 'receipt',
          sourceId: id,
          createdBy: f.people['acc-a']!.userId,
        });
        await f.t.admin.db.insert(schema.contractorSentFiles).values({
          id: from,
          orgId: f.a.orgId,
          contractorId: from,
          source: 'page',
          name: 'чек.pdf',
          contentType: 'application/pdf',
          sizeBytes: 5,
          storageKey: `org/${f.a.orgId}/sent/${from}`,
          state: 'ready',
          status: 'accepted',
          decidedBy: f.people['acc-a']!.userId,
          decidedAt: new Date('2026-10-17T10:00:00+06:00'),
          fileId: file!.id,
        });
        const [a, b] = await Promise.all([move('in', id, to), move('in', id, to)]);
        const next = OperationMoved.parse(await ok(a)).id;
        expect(OperationMoved.parse(await ok(b)).id).toBe(next);
        expect(
          await f.t.admin.db
            .select({ to: schema.fileLinks.sourceId, contractor: schema.files.contractorId })
            .from(schema.fileLinks)
            .innerJoin(schema.files, eq(schema.files.id, schema.fileLinks.fileId))
            .where(eq(schema.files.id, file!.id)),
          // Кто прислал файл, не переписывается: он остаётся у прежнего контрагента, к операции ведёт ссылка.
        ).toEqual([{ to: next, contractor: from }]);
        const op = await operation(next);
        expect(op).toMatchObject({
          amount: som(5_000),
          receiptParts: { tax: som(1_000), fee: som(4_000), advance: som(300) },
          moved: { from: { id, contractor: 'Поступление из' } },
        });
        expect(op.allocations.map((x) => [x.reportId, x.amount])).toEqual([[report, som(700)]]);
        expect((await operation(id)).deleted).not.toBeNull();
        expect((await fees(to)).debt).toBe(0);

        // Из этих денег оплачен налог: окно называет оплату, сервер отказывает.
        await ok(
          await call('POST', `/api/reports/${report}/payments`, owner, {
            amount: som(700),
            date: DAY,
            self: false,
            version: (
              await f.t.admin.db
                .select({ v: schema.reports.version })
                .from(schema.reports)
                .where(eq(schema.reports.id, report))
            )[0]!.v,
          }),
        );
        const { block } = await moveForm('in', next);
        expect(block).toMatchObject({
          code: 'op_move_spent',
          ops: [{ src: 'op', kind: 'pay', amount: som(700) }],
        });
        expect(block!.text).toContain('300');
        expect((await refused(await move('in', next, from), 409)).code).toBe('op_move_spent');
      });

      it('деньги на другом счёте: окно просит выбрать; чужой счёт не принимается', async () => {
        const from = await contractor('Счёт организации');
        const to = await contractor('Счёт сотрудника', { paysTo: 'emp' });
        const id = await receipt(from, som(100));
        const { plan } = await moveForm('in', id, `?contractor=${to}`);
        expect(plan!.account).toMatchObject({
          current: 'org',
          wanted: employee('acc-a'),
          value: employee('acc-a'),
        });
        expect((await refused(await move('in', id, to, { account: 'client' }), 400)).code).toBe(
          'op_move_account',
        );
        const kept = await moved('in', id, to, { account: 'org' });
        expect((await operation(kept)).holder.kind).toBe('org');
      });

      it('архивному — не больше долга; часть поступления и возвращённый аванс не переносятся', async () => {
        const from = await contractor('Из для архива');
        const arch = await contractor('Архив для переноса');
        await archive(arch);
        const big = await feePayment(from, som(9_000), {});
        const { plan } = await moveForm('fee', big, `?contractor=${arch}`);
        expect(plan!.problem).toMatchObject({ code: 'op_move_archived_over', field: 'contractor' });
        expect((await refused(await move('fee', big, arch), 400)).code).toBe(
          'op_move_archived_over',
        );
        await ok(await refund(from, som(5_000)), 201);
        expect((await moveForm('fee', big)).block).toMatchObject({
          code: 'op_move_refunded',
          ops: [{ src: 'fee', kind: 'fee_back', amount: som(5_000) }],
        });
        expect((await refused(await move('fee', big, arch), 409)).code).toBe('op_move_refunded');

        const both = await contractor('Одной суммой');
        await receipt(both, som(1_000), { fee: [{ month: '2026-07', amount: som(1_000) }] });
        const [part] = await f.t.admin.db
          .select({ id: schema.feePayments.id })
          .from(schema.feePayments)
          .where(eq(schema.feePayments.contractorId, both));
        expect((await moveForm('fee', part!.id)).block).toMatchObject({
          code: 'op_move_receipt_part',
          ops: [{ src: 'op', kind: 'in' }],
        });
      });

      it('услуга и проект: вся сумма в остаток одной записи; единственная выбрана сразу', async () => {
        const from = await contractor('Услуги из');
        const to = await contractor('Услуги в');
        const id = await service(from, som(500));
        const payId = await servicePay(id, som(500));
        await service(to, som(400));
        expect((await moveForm('sp', payId, `?contractor=${to}`)).plan!.problem).toMatchObject({
          code: 'op_move_service_none',
          field: 'contractor',
        });
        const one = await service(to, som(600));
        expect((await moveForm('sp', payId, `?contractor=${to}`)).plan).toMatchObject({
          target: one,
          problem: null,
        });
        const two = await service(to, som(800));
        expect((await refused(await move('sp', payId, to), 400)).code).toBe('op_move_service');
        const next = await moved('sp', payId, to, { target: two });
        expect((await serviceCard(two)).paid).toBe(som(500));
        expect((await serviceCard(id)).status).toBe('unpaid');
        const w = ServicePaymentWindow.parse(
          await ok(await call('GET', `/api/one-off-service-payments/${next}`, owner)),
        );
        expect(w.moved.from).toMatchObject({ id: payId, contractor: 'Услуги из' });

        const project = (contractorId: string, plan: number | null) =>
          post('/api/projects', {
            contractorId,
            name: 'Проект переноса',
            startsOn: '2026-10-01',
            endsOn: '2026-12-01',
            plan,
            members: [employee('acc-a')],
            lead: employee('acc-a'),
          });
        const p1 = await project(from, som(1_000));
        const p2 = await project(to, null);
        const pay = await post(`/api/projects/${p1}/payments`, { amount: som(900), date: DAY });
        const newPay = await moved('pt', pay, to);
        const pw = ProjectPaymentWindow.parse(
          await ok(await call('GET', `/api/project-payments/${newPay}`, owner)),
        );
        expect(pw.project).toMatchObject({ id: p2, paid: som(900) });
      });

      it('списанный бонус, обратная запись и закрытый месяц останавливают перенос', async () => {
        const from = await contractor('Стоп из');
        const to = await contractor('Стоп в');
        await service(to, som(500));
        const id = await service(from, som(500), {
          bonuses: [{ employeeId: employee('acc-a'), amount: som(50) }],
        });
        const payId = await servicePay(id, som(500));
        await ok(
          await call('POST', `/api/bonuses/employees/${employee('acc-a')}/writeoffs`, owner, {
            amount: som(50),
            date: DAY,
            note: 'выплата',
          }),
          201,
        );
        expect((await refused(await move('sp', payId, to), 409)).code).toBe('op_move_bonus');

        const r = await receipt(from, som(300));
        await ok(
          await call('POST', `/api/money-operations/${r}/corrections`, owner, {
            sign: '-',
            amount: som(10),
            date: DAY,
            reason: 'меньше',
          }),
          201,
        );
        expect((await moveForm('in', r)).block?.code).toBe('op_move_correction');

        const old = await post(`/api/contractors/${from}/fee-payments`, {
          amount: som(1),
          date: '2026-08-10',
          to: 'org',
          allocation: [],
        });
        expect((await moveForm('fee', old)).block?.code).toBe('op_move_month');
      });

      it('присланный клиентом чек перенесённой оплаты открывает и тот, кто видит только нового контрагента', async () => {
        const from = await contractor('Чек прежнего', {
          responsibleEmployeeId: employee('chief-a'),
        });
        const to = await contractor('Чек нового');
        // Деньги уходят в налог: поступление только за обслуживание бухгалтер без права на плату не видит.
        await nds(to, som(700));
        const id = await receipt(from, som(100));
        const userId = f.people['chief-a']!.userId;
        const file = (name: string, sourceKind: string, sourceId: string | null) => {
          const fileId = crypto.randomUUID();
          return f.t.admin.db
            .insert(schema.files)
            .values({
              id: fileId,
              orgId: f.a.orgId,
              contractorId: from,
              sourceKind,
              sourceId,
              name,
              contentType: 'application/pdf',
              sizeBytes: 5,
              storageKey: `org/${f.a.orgId}/files/${fileId}`,
              state: 'ready',
              createdBy: userId,
            })
            .then(() => fileId);
        };
        const own = await file('свой.pdf', 'receipt', id);
        const sent = await file('присланный.pdf', 'sent_file', null);
        const other = await file('договор.pdf', 'contractor', null);
        await f.t.admin.db.insert(schema.fileLinks).values({
          orgId: f.a.orgId,
          fileId: sent,
          sourceKind: 'receipt',
          sourceId: id,
          createdBy: userId,
        });
        const open = async (fileId: string, cookie = acc) =>
          (await call('GET', `/api/files/${fileId}/link`, cookie)).status;
        expect([await open(own), await open(sent)]).toEqual([404, 404]);
        await moved('in', id, to);
        expect([await open(own), await open(sent), await open(other)]).toEqual([200, 200, 404]);
        expect(await open(sent, ownerB)).toBe(404);
        // На страницу нового контрагента чек прежнего сам не попадает.
        const [row] = await f.t.admin.db
          .select({ contractor: schema.files.contractorId, hidden: schema.files.pageHidden })
          .from(schema.files)
          .where(eq(schema.files.id, own));
        expect(row).toEqual({ contractor: to, hidden: true });
      });

      it('право на вид операции, область обоих контрагентов, причина и чужая организация', async () => {
        const mine = await contractor('Свой');
        const alien = await contractor('Чужой', { responsibleEmployeeId: employee('chief-a') });
        const fee = await feePayment(mine, som(100), { '2026-10': som(100) });
        const tax = await receipt(mine, som(100));
        const mixed = await receipt(mine, som(1_000), {
          fee: [{ month: '2026-07', amount: som(1_000) }],
        });
        // «Бухгалтер» ведёт деньги своих контрагентов, но не плату за обслуживание.
        expect((await call('GET', `/api/operation-moves/fee/${fee}`, acc)).status).toBe(403);
        expect((await move('fee', fee, alien, {}, acc)).status).toBe(403);
        expect((await move('in', mixed, alien, {}, acc)).status).toBe(403);
        // «Менять журнал тарифов» без «Видеть плату за обслуживание» — тоже отказ.
        const [role] = await f.t.admin.db
          .select({ id: schema.employees.roleId })
          .from(schema.employees)
          .where(eq(schema.employees.id, employee('acc-a')));
        const tariff = { orgId: f.a.orgId, roleId: role!.id, permissionId: 'tariff' };
        await f.t.admin.db.insert(schema.rolePermissions).values(tariff);
        try {
          expect((await call('GET', `/api/operation-moves/fee/${fee}`, acc)).status).toBe(403);
          expect((await move('fee', fee, alien, {}, acc)).status).toBe(403);
        } finally {
          await f.t.admin.db
            .delete(schema.rolePermissions)
            .where(
              and(
                eq(schema.rolePermissions.roleId, role!.id),
                eq(schema.rolePermissions.permissionId, 'tariff'),
              ),
            );
        }
        const form = await moveForm('in', tax, '', acc);
        expect(form.contractors!.map((c) => c.id)).not.toContain(alien);
        expect((await refused(await move('in', tax, alien, {}, acc), 400)).code).toBe(
          'op_move_contractor',
        );
        const hidden = await receipt(alien, som(100));
        expect((await move('in', hidden, mine, {}, acc)).status).toBe(404);
        // Другая организация и вход.
        expect((await move('in', tax, alien, {}, ownerB)).status).toBe(404);
        expect((await call('GET', `/api/operation-moves/in/${tax}`, ownerB)).status).toBe(404);
        const [cpB] = await f.t.admin.db
          .insert(schema.contractors)
          .values({
            orgId: f.b.orgId,
            name: 'Другая организация',
            inn: '99999999999999',
            phone: '+996505890076',
            formCode: 'ФС-01',
            regimeCode: 'РЕЖ-01',
            startDate: '2026-07-01',
            feeDay: 15,
          })
          .returning({ id: schema.contractors.id });
        expect((await refused(await move('in', tax, cpB!.id), 400)).code).toBe(
          'op_move_contractor',
        );
        expect((await apiRequest(f.app, 'POST', `/api/operation-moves/in/${tax}`)).status).toBe(
          401,
        );
        // Причина обязательна; оплату налога и возврат не переносят.
        expect((await move('in', tax, alien, { reason: '  ' })).status).toBe(400);
        expect((await operation(tax)).deleted).toBeNull();
        await features({ ...ALL_ON, taxpay: false });
        try {
          expect((await refused(await move('in', tax, alien), 403)).code).toBe('taxpay_off');
        } finally {
          await features(ALL_ON);
        }
        // Кто видит только прежнего контрагента, второй операции по ссылке не откроет.
        const next = await moved('in', tax, alien);
        const w = OperationWindow.parse(
          await ok(await call('GET', `/api/money-operations/${tax}`, acc)),
        );
        expect(w.moved.to).toEqual({ id: null, contractor: 'Чужой' });
        expect((await call('GET', `/api/money-operations/${next}`, acc)).status).toBe(404);
      });
    });
  },
);
