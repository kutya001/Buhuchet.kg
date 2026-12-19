import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { ApiError, ContractorHistory, CpBulkParamsResult } from '@buhuchet/shared';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/*
 * Параметры оплаты в «Изменить параметры» у выбранных (доработки 10.12.2026, параметры оплаты, блок 1,
 * пункт 4; сценарий приёмки 8; прототип v202 `cpFeeDefs`, `cpParamsDlg`): права каждого параметра, функция
 * «Плата за обслуживание», область и чужая организация, пропуски с причиной, «Деньги» и «По контрагентам» без
 * записи, запись тем же действием, что в карточке (досчитанное со сроком, долг в истории, «массовое
 * изменение»), повторное «Применить» ничего не меняет, суммы — только с правом «Видеть плату». Сегодня в
 * тестах — 18.10.2026.
 */
describe.skipIf(!databaseAvailable())(
  'Контрагенты: параметры оплаты в «Изменить параметры»',
  () => {
    let f: Fixture;
    let owner: string;
    let acc: string;
    let ownerB: string;
    let innSeq = 100;

    const som = (n: number) => n * 100;
    const employee = (login: string) => f.people[login]!.employeeId;
    const nextInn = () => `0374409742${String(innSeq++).padStart(4, '0')}`;
    const failure = async (res: Response) => ApiError.parse(await res.json()).error;
    const post = (cookie: string, body: Record<string, unknown>) =>
      apiRequest(f.app, 'POST', '/api/contractors/bulk-params', cookie, body);
    const ok = async (res: Response) => {
      expect(res.status, await res.clone().text()).toBe(200);
      return CpBulkParamsResult.parse(await res.json());
    };
    const fee = (over: Record<string, unknown> = {}) => ({
      fee: {
        amount: som(5_000),
        period: 'M',
        from: '2026-11',
        only: true,
        fromStart: false,
        ...over,
      },
    });

    /**
     * Постоянный контрагент с 10.07.2026, заведён 20.06.2026, оплата до 15-го, первый месяц полный; ставка
     * 30 000 в месяц с `rateFrom` (null — без ставки). Июль — октябрь просрочены: долг 120 000.
     */
    async function contractor(
      patch: Partial<typeof schema.contractors.$inferInsert> = {},
      rateFrom: string | null = '2026-07-01',
    ) {
      const [row] = await f.t.admin.db
        .insert(schema.contractors)
        .values({
          orgId: f.a.orgId,
          name: `ОсОО «Оплата ${innSeq}»`,
          inn: nextInn(),
          phone: '+996505890076',
          formCode: 'ФС-01',
          regimeCode: 'РЕЖ-01',
          gked: '46.34.0',
          startDate: '2026-07-10',
          feeDay: 15,
          firstMonthMode: 'full',
          responsibleEmployeeId: employee('acc-a'),
          createdAt: new Date('2026-06-20T10:00:00+06:00'),
          ...patch,
        })
        .returning({ id: schema.contractors.id });
      const id = row!.id;
      if (rateFrom) {
        await f.t.admin.db.insert(schema.contractorTariffs).values({
          orgId: patch.orgId ?? f.a.orgId,
          contractorId: id,
          amount: som(30_000),
          period: 'M',
          validFrom: rateFrom,
        });
      }
      return id;
    }

    const contractorOf = async (id: string) =>
      (
        await f.t.admin.db.select().from(schema.contractors).where(eq(schema.contractors.id, id))
      )[0]!;
    const tariffsOf = (id: string) =>
      f.t.admin.db
        .select({
          amount: schema.contractorTariffs.amount,
          period: schema.contractorTariffs.period,
          from: schema.contractorTariffs.validFrom,
          note: schema.contractorTariffs.note,
        })
        .from(schema.contractorTariffs)
        .where(eq(schema.contractorTariffs.contractorId, id))
        .orderBy(asc(schema.contractorTariffs.validFrom));
    const lateOf = (id: string) =>
      f.t.admin.db
        .select({
          month: schema.contractorFeeLate.month,
          amount: schema.contractorFeeLate.amount,
          due: schema.contractorFeeLate.dueDate,
        })
        .from(schema.contractorFeeLate)
        .where(eq(schema.contractorFeeLate.contractorId, id))
        .orderBy(asc(schema.contractorFeeLate.month));
    const marksOf = (id: string) =>
      f.t.admin.db
        .select({
          month: schema.contractorFeeMonths.month,
          kind: schema.contractorFeeMonths.kind,
          amount: schema.contractorFeeMonths.amount,
        })
        .from(schema.contractorFeeMonths)
        .where(eq(schema.contractorFeeMonths.contractorId, id))
        .orderBy(asc(schema.contractorFeeMonths.month));
    const historyOf = (id: string) =>
      f.t.admin.db
        .select({ changes: schema.auditLog.changes, reason: schema.auditLog.reason })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.contractorId, id))
        .orderBy(asc(schema.auditLog.id));
    const lastHistory = async (id: string) => (await historyOf(id)).at(-1)!;
    /** «История» контрагента глазами сотрудника (`GET /contractors/{id}/history`). */
    const historySeen = async (cookie: string, id: string) => {
      const res = await apiRequest(f.app, 'GET', `/api/contractors/${id}/history`, cookie);
      expect(res.status, await res.clone().text()).toBe(200);
      return ContractorHistory.parse(await res.json()).items;
    };
    const fields = (h: { changes: { field: string }[] }) => h.changes.map((c) => c.field).sort();

    beforeAll(async () => {
      f = await createStaffFixture();
      await seedAllPlatformDictionaries(f.t.admin.db);
      for (const orgId of [f.a.orgId, f.b.orgId]) {
        await f.t.admin.db
          .update(schema.orgSettings)
          .set({ features: { fee: true } })
          .where(eq(schema.orgSettings.orgId, orgId));
      }
      // Бухгалтер (область «Свои», «Создавать и изменять», без «Видеть плату») — с правом окна.
      await f.t.admin.db.insert(schema.rolePermissions).values({
        orgId: f.a.orgId,
        roleId: f.templateRole(f.a, 'acc'),
        permissionId: 'cpBulk',
      });
      [owner, acc, ownerB] = await Promise.all([
        signIn(f.app, 'owner-a', TEST_PASSWORD),
        signIn(f.app, 'acc-a', TEST_PASSWORD),
        signIn(f.app, 'owner-b', TEST_PASSWORD),
      ]);
    });

    afterAll(async () => {
      await f?.t.drop();
    });

    it('сценарий 8: ставка 5 000 «Только тем, у кого ставки нет» — со ставкой пропускаются; повтор ничего не меняет', async () => {
      const none = await contractor({}, null);
      const rated = await contractor();
      const body = { ids: [none, rated], values: fee(), apply: false };
      const plan = await ok(await post(owner, body));
      expect(plan).toMatchObject({ selected: 2, changed: 1, counts: [{ param: 'fee', n: 1 }] });
      expect(plan.skipped).toEqual([
        expect.objectContaining({ id: rated, param: 'fee', reason: 'has_rate' }),
      ]);
      // С будущего месяца — долг не меняется; было ставки нет.
      expect(plan.rows).toEqual([
        expect.objectContaining({ id: none, tariff: null, debt: { before: 0, after: 0 } }),
      ]);
      expect(plan.money).toEqual({ grow: 0, fall: 0, advance: 0, newDebt: 0, late: false });
      expect(await tariffsOf(none)).toEqual([]);

      const done = await ok(await post(owner, { ...body, apply: true }));
      expect(done).toMatchObject({ applied: true, changed: 1, rows: [], money: null });
      expect(await tariffsOf(none)).toEqual([
        { amount: som(5_000), period: 'M', from: '2026-11-01', note: 'Массовое изменение' },
      ]);
      expect(fields(await lastHistory(none))).toEqual(['bulk', 'feeDebt', 'tariffAdded']);
      expect((await tariffsOf(rated)).length).toBe(1);

      // Двойное «Применить»: теперь ставка есть у обоих — ничего не меняется.
      const again = await ok(await post(owner, { ...body, apply: true }));
      expect(again.changed).toBe(0);
      expect(again.skipped.map((s) => s.reason)).toEqual(['has_rate', 'has_rate']);
      expect((await tariffsOf(none)).length).toBe(1);
    });

    it('ставка за прошлые месяцы: причина обязательна; долг растёт, досчитанное — со сроком ближайшего дня оплаты', async () => {
      const id = await contractor({}, null);
      const values = fee({ from: '2026-08' });
      const noReason = await post(owner, { ids: [id], values, apply: true });
      expect(noReason.status).toBe(400);
      expect(await failure(noReason)).toMatchObject({
        code: 'cp_params_reason',
        details: { field: 'reason' },
      });
      expect(await tariffsOf(id)).toEqual([]);

      const plan = await ok(
        await post(owner, { ids: [id], values, reason: 'Ставку забыли', apply: false }),
      );
      expect(plan.money).toEqual({
        grow: som(15_000),
        fall: 0,
        advance: 0,
        newDebt: 1,
        late: true,
      });
      expect(plan.rows[0]!.debt).toEqual({ before: 0, after: som(15_000) });

      await ok(await post(owner, { ids: [id], values, reason: 'Ставку забыли', apply: true }));
      expect(await lateOf(id)).toEqual(
        ['2026-08-01', '2026-09-01', '2026-10-01'].map((month) => ({
          month,
          amount: som(5_000),
          due: '2026-11-15',
        })),
      );
      const h = await lastHistory(id);
      expect(h.reason).toBe('Ставку забыли');
      expect(h.changes).toEqual(
        expect.arrayContaining([
          { field: 'feeDebt', from: 0, to: som(15_000) },
          { field: 'bulk', to: true },
        ]),
      );
      // Примечание ставки — причина.
      expect((await tariffsOf(id))[0]!.note).toBe('Ставку забыли');
    });

    it('галочка «Начислить и за месяцы до заведения» — тем, у кого начало раньше; месяц раньше допустимого — пропуск', async () => {
      const early = await contractor({ startDate: '2026-04-10' }, null);
      const late = await contractor({ startDate: '2026-07-10' }, null);
      const values = fee({ from: '2026-05', fromStart: true });
      const plan = await ok(
        await post(owner, { ids: [early, late], values, reason: 'С начала', apply: false }),
      );
      expect(plan.skipped).toEqual([
        expect.objectContaining({
          id: late,
          param: 'fee',
          reason: 'month_early',
          month: '2026-07',
        }),
      ]);
      await ok(await post(owner, { ids: [early, late], values, reason: 'С начала', apply: true }));
      expect((await contractorOf(early)).feeFromStart).toBe(true);
      expect(await tariffsOf(late)).toEqual([]);
    });

    it('месяц без обслуживания с галочками (доработки 11.12.2026, П1–П3): «Удалить уже созданные» — отчёт без движения удаляется, «Не создавать» снята — отчёт остаётся', async () => {
      const connect = await apiRequest(f.app, 'POST', '/api/org-report-types/connect', owner, {
        connect: ['soc'],
        disconnect: [],
      });
      expect(connect.status, await connect.clone().text()).toBe(200);
      const withSoc = async () => {
        const id = await contractor();
        const res = await apiRequest(f.app, 'POST', '/api/assignments', owner, {
          contractorId: id,
          reportTypeCode: 'soc',
          fromMonth: '2026-07-01',
          markPast: false,
        });
        expect(res.status, await res.clone().text()).toBe(201);
        return id;
      };
      const socSep = (id: string) =>
        f.t.admin.db
          .select({ status: schema.reports.status })
          .from(schema.reports)
          .where(
            and(eq(schema.reports.contractorId, id), eq(schema.reports.periodStart, '2026-09-01')),
          );
      const dropped = await withSoc();
      const kept = await withSoc();
      expect(await socSep(dropped)).toEqual([{ status: 'todo' }]);
      // «Что изменится»: у строки контрагента — сколько отчётов удалится и сколько получат «Не требуется»
      // (доработки 19.12.2026, П1, долг О-191; прототип v209 `feeOffSplit`); «Не создавать» снята — числа нет.
      const split = async (off: Record<string, unknown>) =>
        (
          await ok(
            await post(owner, {
              ids: [dropped],
              values: { off: { month: '2026-09', on: true, ...off } },
              reason: 'Не работал',
              apply: false,
            }),
          )
        ).rows[0]?.off;
      expect(await split({ reports: true, drop: true })).toEqual({ drop: 1, na: 0 });
      expect(await split({ reports: true, drop: false })).toEqual({ drop: 0, na: 1 });
      expect(await split({ reports: false })).toBeUndefined();
      // Счёт — сразу по всем строкам шага проверки, у каждой свои числа.
      const both = await ok(
        await post(owner, {
          ids: [dropped, kept],
          values: { off: { month: '2026-09', on: true, reports: true, drop: true } },
          reason: 'Не работал',
          apply: false,
        }),
      );
      expect(both.rows.map((r) => [r.id, r.off])).toEqual(
        expect.arrayContaining([
          [dropped, { drop: 1, na: 0 }],
          [kept, { drop: 1, na: 0 }],
        ]),
      );
      expect(await socSep(dropped)).toEqual([{ status: 'todo' }]);
      await ok(
        await post(owner, {
          ids: [dropped],
          values: { off: { month: '2026-09', on: true, reports: true, drop: true } },
          reason: 'Не работал',
          apply: true,
        }),
      );
      expect(await socSep(dropped)).toEqual([]);
      expect(await marksOf(dropped)).toEqual([{ month: '2026-09-01', kind: 'off', amount: null }]);
      // В «Истории» контрагента — те же числа, что на шаге проверки (П1): удалён 1, «Не требуется» — 0.
      const feeOff = (await historyOf(dropped))
        .flatMap((h) => h.changes)
        .find((c) => c.field === 'feeOff');
      expect(feeOff?.to).toMatchObject({ deleted: 1, notRequired: 0 });
      await ok(
        await post(owner, {
          ids: [kept],
          values: { off: { month: '2026-09', on: true, reports: false, drop: true } },
          reason: 'Без начисления',
          apply: true,
        }),
      );
      expect(await socSep(kept)).toEqual([{ status: 'todo' }]);
    });

    it('месяц без обслуживания и своя сумма: пропуски, «Деньги», запись с причиной', async () => {
      const a = await contractor();
      const b = await contractor({ startDate: '2026-10-05' });
      const off = { off: { month: '2026-09', on: true } };
      const plan = await ok(
        await post(owner, { ids: [a, b], values: off, reason: 'Каникулы', apply: false }),
      );
      expect(plan.skipped).toEqual([
        expect.objectContaining({ id: b, param: 'off', reason: 'month_before_start' }),
      ]);
      expect(plan.rows).toEqual([
        expect.objectContaining({ id: a, debt: { before: som(120_000), after: som(90_000) } }),
      ]);
      expect(plan.money).toMatchObject({ grow: 0, fall: som(30_000), newDebt: 0 });
      await ok(await post(owner, { ids: [a, b], values: off, reason: 'Каникулы', apply: true }));
      expect(await marksOf(a)).toEqual([{ month: '2026-09-01', kind: 'off', amount: null }]);
      const h = await lastHistory(a);
      expect(h.reason).toBe('Каникулы');
      expect(fields(h)).toEqual(['bulk', 'feeDebt', 'feeOff']);

      // Своя сумма на месяц без обслуживания и до начала — пропуск; на октябрь — 0.
      const ownSep = await ok(
        await post(owner, {
          ids: [a, b],
          values: { own: { month: '2026-09', amount: som(1_000) } },
          reason: 'Скидка',
          apply: false,
        }),
      );
      expect(ownSep.changed).toBe(0);
      expect(Object.fromEntries(ownSep.skipped.map((s) => [s.id, s.reason]))).toEqual({
        [a]: 'month_off',
        [b]: 'month_not_served',
      });
      const own = { own: { month: '2026-10', amount: 0 } };
      const ownPlan = await ok(
        await post(owner, { ids: [a], values: own, reason: 'Скидка', apply: false }),
      );
      expect(ownPlan.rows[0]).toMatchObject({
        own: som(30_000),
        debt: { before: som(90_000), after: som(60_000) },
      });
      await ok(await post(owner, { ids: [a], values: own, reason: 'Скидка', apply: true }));
      expect((await marksOf(a)).map((m) => [m.month, m.kind, m.amount])).toEqual([
        ['2026-09-01', 'off', null],
        ['2026-10-01', 'own', 0],
      ]);
      // «Вернуть сумму по ставке» — снова по ставке; повтор — «значение уже такое».
      const back = { own: { month: '2026-10', amount: null } };
      await ok(await post(owner, { ids: [a], values: back, reason: 'Ошиблись', apply: true }));
      expect((await marksOf(a)).length).toBe(1);
      const again = await ok(
        await post(owner, { ids: [a], values: back, reason: 'Ошиблись', apply: true }),
      );
      expect(again.changed).toBe(0);
    });

    it('первый неполный месяц и день оплаты: пропуски, долг в истории, пометка', async () => {
      const a = await contractor();
      const fromFirst = await contractor({ startDate: '2026-07-01' });
      const plan = await ok(
        await post(owner, {
          ids: [a, fromFirst],
          values: { first: 'next', fday: 20 },
          apply: false,
        }),
      );
      expect(plan.counts).toEqual([
        { param: 'first', n: 1 },
        { param: 'fday', n: 2 },
      ]);
      expect(plan.skipped).toEqual([
        expect.objectContaining({ id: fromFirst, param: 'first', reason: 'first_day' }),
      ]);
      // У первого месяца и дня оплаты строки «Было → станет» нет; «Деньги» — есть.
      expect(plan.rows).toEqual([]);
      expect(plan.money).toMatchObject({ fall: som(30_000) });
      await ok(
        await post(owner, {
          ids: [a, fromFirst],
          values: { first: 'next', fday: 20 },
          apply: true,
        }),
      );
      const row = await contractorOf(a);
      expect([row.firstMonthMode, row.feeDay]).toEqual(['next', 20]);
      expect((await contractorOf(fromFirst)).feeDay).toBe(20);
      const writes = (await historyOf(a)).filter((h) => h.changes.some((c) => c.field === 'bulk'));
      expect(writes.map(fields)).toEqual([
        ['bulk', 'feeDebt', 'firstMonthMode'],
        ['bulk', 'feeDay'],
      ]);
    });

    it('дата начала: раньше — досчёт со сроком; без «Видеть плату» — без сумм и без месяца оплаты', async () => {
      // Ставка с мая, заведён в апреле: сдвиг начала на 01.05 добавляет май и июнь.
      const a = await contractor(
        { createdAt: new Date('2026-04-01T10:00:00+06:00') },
        '2026-05-01',
      );
      const plan = await ok(
        await post(acc, {
          ids: [a],
          values: { start: '2026-05-01' },
          reason: 'Договор с мая',
          apply: false,
        }),
      );
      expect(plan.rows).toEqual([
        { id: a, name: expect.any(String), params: ['start'], start: '2026-07-10' },
      ]);
      expect(plan.money).toBeNull();
      await ok(
        await post(acc, {
          ids: [a],
          values: { start: '2026-05-01' },
          reason: 'Договор с мая',
          apply: true,
        }),
      );
      expect((await contractorOf(a)).startDate).toBe('2026-05-01');
      expect((await lateOf(a)).map((l) => [l.month, l.amount, l.due])).toEqual([
        ['2026-05-01', som(30_000), '2026-11-15'],
        ['2026-06-01', som(30_000), '2026-11-15'],
      ]);
      const h = await lastHistory(a);
      expect(fields(h)).toEqual(['bulk', 'feeDebt', 'startDate', 'startReason']);
      expect(h.changes).toContainEqual({ field: 'feeDebt', from: som(120_000), to: som(180_000) });

      // Оплата за июль мешает дате 01.09: владельцу — «есть оплата за …», бухгалтеру — только предел.
      const paid = await contractor();
      const [pay] = await f.t.admin.db
        .insert(schema.feePayments)
        .values({
          orgId: f.a.orgId,
          contractorId: paid,
          amount: som(30_000),
          paidOn: '2026-07-20',
          toKind: 'owner',
        })
        .returning({ id: schema.feePayments.id });
      await f.t.admin.db
        .insert(schema.feeAllocations)
        .values({ orgId: f.a.orgId, paymentId: pay!.id, month: '2026-07-01', amount: som(30_000) });
      const body = { ids: [paid], values: { start: '2026-09-01' }, reason: 'Позже', apply: false };
      expect((await ok(await post(owner, body))).skipped).toEqual([
        expect.objectContaining({ reason: 'start_paid', month: '2026-07' }),
      ]);
      expect((await ok(await post(acc, body))).skipped).toEqual([
        expect.objectContaining({ reason: 'start_limit', month: '2026-07' }),
      ]);
    });

    it('права каждого параметра оплаты, функция, область «Свои» и чужая организация', async () => {
      const id = await contractor();
      for (const values of [
        fee(),
        { first: 'next' },
        { fday: 5 },
        { off: { month: '2026-11', on: true } },
        { own: { month: '2026-11', amount: 0 } },
      ]) {
        const res = await post(acc, { ids: [id], values, reason: 'x', apply: false });
        expect(res.status, JSON.stringify(values)).toBe(403);
        expect((await failure(res)).code).toBe('forbidden');
      }
      // Чужой контрагент в области «Свои» — 404, ничего не меняется.
      const chiefs = await contractor({ responsibleEmployeeId: employee('chief-a') });
      const res = await post(acc, {
        ids: [id, chiefs],
        values: { start: '2026-07-01' },
        reason: 'x',
        apply: true,
      });
      expect(res.status).toBe(404);
      expect((await contractorOf(id)).startDate).toBe('2026-07-10');
      // Чужая организация — 404.
      const alien = await post(ownerB, { ids: [id], values: { fday: 5 }, apply: true });
      expect(alien.status).toBe(404);
      expect((await contractorOf(id)).feeDay).toBe(15);
      // «Плата за обслуживание» выключена — 403 `fee_off`, даже у даты начала.
      await f.t.admin.db
        .update(schema.orgSettings)
        .set({ features: { fee: false } })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
      try {
        const off = await post(owner, {
          ids: [id],
          values: { start: '2026-07-01' },
          reason: 'x',
          apply: true,
        });
        expect(off.status).toBe(403);
        expect((await failure(off)).code).toBe('fee_off');
      } finally {
        await f.t.admin.db
          .update(schema.orgSettings)
          .set({ features: { fee: true } })
          .where(eq(schema.orgSettings.orgId, f.a.orgId));
      }
      expect((await contractorOf(id)).startDate).toBe('2026-07-10');
    });

    it('без права «Видеть плату» массовые записи платы в «Истории» не видны — ни запись, ни причина; дата начала — без долга', async () => {
      const id = await contractor();
      const reason = 'скидка 3 000 за ноябрь';
      await ok(
        await post(owner, {
          ids: [id],
          values: {
            ...fee({ amount: som(28_000), from: '2026-09', only: false }),
            first: 'next',
            fday: 20,
            off: { month: '2026-11', on: true },
            own: { month: '2026-10', amount: som(27_000) },
          },
          reason,
          apply: true,
        }),
      );
      const own = await historySeen(owner, id);
      const bulk = own.filter((e) => e.changes.some((c) => c.field === 'bulk'));
      // Владельцу — все пять строк; причина и у первого неполного месяца (прототип: «. Причина: …»).
      expect(bulk).toHaveLength(5);
      expect(bulk.find((e) => e.changes.some((c) => c.field === 'firstMonthMode'))?.reason).toBe(
        reason,
      );
      // Бухгалтер (область «Свои», без «Видеть плату») — ни одной из них и ни одной причины.
      const seen = await historySeen(acc, id);
      expect(seen.filter((e) => e.changes.some((c) => c.field === 'bulk'))).toEqual([]);
      expect(JSON.stringify(seen)).not.toContain('3 000');
      // Дата начала видна и ему — без долга за обслуживание.
      await ok(
        await post(owner, {
          ids: [id],
          values: { start: '2026-07-01' },
          reason: 'договор с 1-го',
          apply: true,
        }),
      );
      const start = (await historySeen(acc, id)).filter((e) =>
        e.changes.some((c) => c.field === 'bulk'),
      );
      expect(start).toHaveLength(1);
      expect(start[0]!.changes.map((c) => c.field).sort()).toEqual([
        'bulk',
        'startDate',
        'startReason',
      ]);
    });

    it('«данные изменились»: у «Применить» другой отпечаток шага проверки — ничего не пишет, шаг заново', async () => {
      const id = await contractor();
      const body = {
        ids: [id],
        values: fee({ amount: som(32_000), from: '2026-09', only: false }),
        reason: 'новый договор',
      };
      const seen = await ok(await post(owner, { ...body, apply: false }));
      expect(seen.check).toMatch(/^[\w-]{20,}$/);
      // Тот же шаг — тот же отпечаток.
      expect((await ok(await post(owner, { ...body, apply: false }))).check).toBe(seen.check);
      // Пока окно было открыто, записали оплату: долг в «Деньгах» уже другой.
      const [pay] = await f.t.admin.db
        .insert(schema.feePayments)
        .values({
          orgId: f.a.orgId,
          contractorId: id,
          amount: som(30_000),
          paidOn: '2026-10-01',
          toKind: 'owner',
        })
        .returning({ id: schema.feePayments.id });
      await f.t.admin.db
        .insert(schema.feeAllocations)
        .values({ orgId: f.a.orgId, paymentId: pay!.id, month: '2026-07-01', amount: som(30_000) });
      const stale = await ok(await post(owner, { ...body, apply: true, check: seen.check }));
      expect(stale).toMatchObject({ applied: false, stale: true, changed: 1 });
      expect(stale.check).not.toBe(seen.check);
      expect(stale.money).not.toBeNull();
      expect(stale.rows).toHaveLength(1);
      expect((await tariffsOf(id)).map((r) => r.amount)).toEqual([som(30_000)]);
      // С новым отпечатком — записано.
      const done = await ok(await post(owner, { ...body, apply: true, check: stale.check }));
      expect(done).toMatchObject({ applied: true, changed: 1 });
      expect(done.stale).toBeUndefined();
      expect((await tariffsOf(id)).map((r) => r.amount)).toEqual([som(30_000), som(32_000)]);
    });

    it('сданный отчёт мешает дате начала: владельцу — его название, без «Просматривать отчёты» — только дата', async () => {
      const id = await contractor({ startDate: '2026-01-15' });
      const connect = await apiRequest(f.app, 'POST', '/api/org-report-types/connect', owner, {
        connect: ['soc'],
        disconnect: [],
      });
      expect(connect.status, await connect.clone().text()).toBe(200);
      const asg = await apiRequest(f.app, 'POST', '/api/assignments', owner, {
        contractorId: id,
        reportTypeCode: 'soc',
        fromMonth: '2026-03-01',
        markPast: true,
      });
      expect(asg.status, await asg.clone().text()).toBe(201);
      const body = { ids: [id], values: { start: '2026-09-01' }, reason: 'позже', apply: false };
      const byOwner = (await ok(await post(owner, body))).skipped;
      expect(byOwner).toEqual([
        expect.objectContaining({
          reason: 'start_report',
          report: expect.stringMatching(/^Соцфонд/),
          date: expect.any(String),
        }),
      ]);
      // Бухгалтер без «Просматривать отчёты» — «не позже даты», без названия отчёта.
      const accRole = f.templateRole(f.a, 'acc');
      const repView = and(
        eq(schema.rolePermissions.roleId, accRole),
        eq(schema.rolePermissions.permissionId, 'repView'),
      );
      const had = await f.t.admin.db.delete(schema.rolePermissions).where(repView).returning();
      try {
        const byAcc = (await ok(await post(acc, body))).skipped;
        expect(byAcc).toEqual([
          {
            id,
            name: expect.any(String),
            param: 'start',
            reason: 'start_limit',
            date: byOwner[0]!.date,
          },
        ]);
        expect(JSON.stringify(byAcc)).not.toContain('Соцфонд');
      } finally {
        if (had.length) await f.t.admin.db.insert(schema.rolePermissions).values(had);
      }
    });

    it('область «Свои»: дата начала и новый ответственный вместе — дата записана, контрагент передан', async () => {
      const id = await contractor();
      await ok(
        await post(acc, {
          ids: [id],
          values: { start: '2026-07-01', resp: employee('chief-a') },
          reason: 'договор с 1-го',
          apply: true,
        }),
      );
      const row = await contractorOf(id);
      expect([row.startDate, row.responsibleEmployeeId]).toEqual([
        '2026-07-01',
        employee('chief-a'),
      ]);
    });

    it('неверные значения — 400 у поля, ничего не меняется', async () => {
      const id = await contractor();
      const bad = async (values: Record<string, unknown>, code: string, field?: string) => {
        const res = await post(owner, { ids: [id], values, reason: 'x', apply: true });
        expect(res.status, JSON.stringify(values)).toBe(400);
        const e = await failure(res);
        expect(e.code).toBe(code);
        if (field) expect(e.details).toMatchObject({ field });
      };
      await bad({ start: '2026-10-19' }, 'start_future', 'start');
      await bad({ start: '1999-12-31' }, 'start_year', 'start');
      await bad({ off: { month: '2027-11', on: true } }, 'fee_mark_month_range', 'off');
      await bad({ own: { month: '2027-11', amount: 0 } }, 'fee_mark_month_range', 'own');
      await bad({ fday: 29 }, 'validation_failed');
      await bad(fee({ amount: -1 }), 'validation_failed');
      const noReason = await post(owner, {
        ids: [id],
        values: { off: { month: '2026-11', on: true } },
        apply: true,
      });
      expect((await failure(noReason)).code).toBe('cp_params_reason');
      expect(await marksOf(id)).toEqual([]);
      expect((await contractorOf(id)).startDate).toBe('2026-07-10');
    });
  },
);
