import type { MemoryStorage } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  ContractorFees,
  ContractorHistory,
  ContractorList,
  ContractorSummary,
  ContractorTabCounts,
  FEE_IMPACT_CHANGES_MAX,
  FeePaymentForm,
  FeePaymentSaved,
  FeeImpactResult,
  FeeReminder,
  FileManagerList,
  FileUploadTicket,
  ReceiptForm,
  ReceiptSaved,
  TariffSaved,
} from '@buhuchet/shared';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  apiRequest,
  createStaffFixture,
  signIn,
  TEST_PASSWORD,
  withRoleScopes,
} from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/** Сомы в тыйынах. */
const som = (n: number) => n * 100;

// Сегодня в тестах — 18.10.2026 (`createTestDeps`): начисления с июля по октябрь, срок — 15-е число.
describe.skipIf(!databaseAvailable())('Плата за обслуживание — методы API (задача 2.21)', () => {
  let f: Fixture;
  let owner: string;
  let chief: string;
  let acc: string;
  let ownerB: string;
  let cpPay = '';
  let cpDebt = '';
  let cpOne = '';

  const employee = (login: string) => f.people[login]!.employeeId;
  const call = (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    cookie: string,
    body?: unknown,
  ) => apiRequest(f.app, method, path, cookie, body);
  const failure = async (res: Response) => ApiError.parse(await res.json()).error;
  const expectStatus = async (res: Response, status: number) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return res;
  };
  const fees = async (cookie: string, cp: string) =>
    ContractorFees.parse(
      await (
        await expectStatus(await call('GET', `/api/contractors/${cp}/fees`, cookie), 200)
      ).json(),
    );
  const features = (on: Record<string, boolean>) =>
    f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: on })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
  const ALL_ON = { fee: true, files: true, taxpay: true };
  /** Загрузить файл к записи: начать, положить в хранилище, завершить. */
  const upload = async (cookie: string, source: { kind: string; id: string }, name: string) => {
    const started = await expectStatus(
      await call('POST', '/api/files/uploads', cookie, { name, size: 5, source }),
      201,
    );
    const ticket = FileUploadTicket.parse(await started.json());
    const [row] = await f.t.admin.db
      .select({ key: schema.files.storageKey, type: schema.files.contentType })
      .from(schema.files)
      .where(eq(schema.files.id, ticket.id));
    await (f.deps.storage as MemoryStorage).put(row!.key, new Uint8Array(5), {
      contentType: row!.type,
    });
    await expectStatus(await call('POST', `/api/files/${ticket.id}/complete`, cookie), 200);
    return ticket.id;
  };

  async function contractor(
    orgId: string,
    name: string,
    inn: string,
    patch: Partial<typeof schema.contractors.$inferInsert> = {},
  ) {
    const [row] = await f.t.admin.db
      .insert(schema.contractors)
      .values({
        orgId,
        name,
        inn,
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-07-01',
        feeDay: 15,
        paysTo: 'org',
        createdAt: new Date('2026-06-20T10:00:00+06:00'),
        ...patch,
      })
      .returning({ id: schema.contractors.id });
    if (patch.kind !== 'oneoff') {
      await f.t.admin.db.insert(schema.contractorTariffs).values({
        orgId,
        contractorId: row!.id,
        amount: som(30_000),
        period: 'M',
        validFrom: '2026-07-01',
      });
    }
    return row!.id;
  }

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    await features(ALL_ON);
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: ALL_ON })
      .where(eq(schema.orgSettings.orgId, f.b.orgId));
    [owner, chief, acc, ownerB] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'chief-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
      signIn(f.app, 'owner-b', TEST_PASSWORD),
    ]);
    cpPay = await contractor(f.a.orgId, 'ОсОО «Ала-Тоо Трейд»', '03744097401851', {
      responsibleEmployeeId: employee('acc-a'),
    });
    cpDebt = await contractor(f.a.orgId, 'ИП Садыкова', '21503198700015', {
      responsibleEmployeeId: employee('acc-a'),
    });
    cpOne = await contractor(f.a.orgId, 'ИП Разовый', '21503198700023', { kind: 'oneoff' });
  }, 120_000);

  it('вкладка «Обслуживание»: начисления, долг, журнал и действия — владельцу и главному', async () => {
    const v = await fees(owner, cpPay);
    expect(v.months.map((m) => [m.month, m.charge, m.status, m.overdue])).toEqual([
      ['2026-07', som(30_000), 'unpaid', true],
      ['2026-08', som(30_000), 'unpaid', true],
      ['2026-09', som(30_000), 'unpaid', true],
      ['2026-10', som(30_000), 'unpaid', true],
    ]);
    expect(v.debt).toBe(som(120_000));
    expect(v.current).toEqual({ amount: som(30_000), period: 'M', from: '2026-07' });
    expect([v.canAccept, v.canTariff, v.canRemind]).toEqual([true, true, true]);
    expect(v.tariffForm).toMatchObject({ amount: som(30_000), from: '2026-11', hasTariff: true });
    expect((await fees(chief, cpPay)).debt).toBe(som(120_000));
    // У разового — без начислений и действий.
    const one = await fees(owner, cpOne);
    expect([one.months, one.canAccept, one.canTariff]).toEqual([[], false, false]);
  });

  it('обычный бухгалтер платы не видит; выключенная функция и чужая организация — отказ', async () => {
    await expectStatus(await call('GET', `/api/contractors/${cpPay}/fees`, acc), 403);
    await expectStatus(await call('GET', `/api/contractors/${cpPay}/fee-payment-form`, acc), 403);
    await expectStatus(
      await call('POST', `/api/contractors/${cpPay}/fee-payments`, acc, {
        amount: som(1_000),
        date: '2026-10-18',
        to: 'org',
      }),
      403,
    );
    await expectStatus(await call('GET', `/api/contractors/${cpPay}/fees`, ownerB), 404);
    await features({ ...ALL_ON, fee: false });
    try {
      const res = await expectStatus(
        await call('GET', `/api/contractors/${cpPay}/fees`, owner),
        403,
      );
      expect((await failure(res)).code).toBe('fee_off');
    } finally {
      await features(ALL_ON);
    }
  });

  it('п. 64: «Принять оплату» — подставлен долг, начисления «Оплачено», долг 0', async () => {
    const form = FeePaymentForm.parse(
      await (
        await expectStatus(
          await call('GET', `/api/contractors/${cpPay}/fee-payment-form`, chief),
          200,
        )
      ).json(),
    );
    expect(form.amount).toBe(som(120_000));
    expect(form.to.map((x) => x.key)).toEqual(['org', 'owner']);
    const saved = FeePaymentSaved.parse(
      await (
        await expectStatus(
          await call('POST', `/api/contractors/${cpPay}/fee-payments`, chief, {
            amount: form.amount,
            date: '2026-10-18',
            to: form.to[0]!.key,
            allocation: form.allocation,
          }),
          201,
        )
      ).json(),
    );
    const v = await fees(owner, cpPay);
    expect(v.debt).toBe(0);
    expect(v.months.every((m) => m.status === 'paid')).toBe(true);
    expect(v.payments[0]).toMatchObject({ id: saved.id, amount: som(120_000), fromReceipt: false });
    // Долга нет — принять ещё можно (аванс), напомнить — нет.
    expect([v.canAccept, v.canRemind]).toEqual([true, false]);
    const res = await expectStatus(
      await call('GET', `/api/contractors/${cpPay}/fee-reminder`, owner),
      409,
    );
    expect((await failure(res)).code).toBe('fee_no_debt');
  });

  it('оплата: неверная сумма, дата и строки — 400 с кодом', async () => {
    const post = (body: Record<string, unknown>) =>
      call('POST', `/api/contractors/${cpDebt}/fee-payments`, owner, {
        amount: som(1_000),
        date: '2026-10-18',
        to: 'org',
        ...body,
      });
    await expectStatus(await post({ amount: 0 }), 400);
    expect((await failure(await expectStatus(await post({ date: '2026-10-19' }), 400))).code).toBe(
      'fee_date_future',
    );
    expect(
      (
        await failure(
          await expectStatus(
            await post({ allocation: [{ month: '2026-07', amount: som(40_000) }] }),
            400,
          ),
        )
      ).code,
    ).toBe('fee_row_over_debt');
    expect((await failure(await expectStatus(await post({ to: 'acc:x' }), 400))).code).toBe(
      'fee_to_invalid',
    );
    const res = await expectStatus(
      await call('POST', `/api/contractors/${cpOne}/fee-payments`, owner, {
        amount: som(1_000),
        date: '2026-10-18',
        to: 'org',
      }),
      409,
    );
    expect((await failure(res)).code).toBe('fee_not_accepted');
  });

  it('новая ставка с любого месяца (доработки 10.12.2026, блок 2): причина, правка ставки этого месяца, право «Менять журнал тарифов»', async () => {
    const post = (cookie: string, from: string, patch: Record<string, unknown> = {}) =>
      call('POST', `/api/contractors/${cpDebt}/tariffs`, cookie, {
        amount: som(35_000),
        period: 'M',
        from,
        ...patch,
      });
    const saved = async (res: Response) =>
      TariffSaved.parse(await (await expectStatus(res, 201)).json());
    // Текущий месяц — только с причиной; поле прежнего окна «Примечание» не принимается.
    expect((await failure(await expectStatus(await post(owner, '2026-10'), 400))).code).toBe(
      'tariff_reason_required',
    );
    await expectStatus(await post(owner, '2026-11', { note: 'x' }), 400);
    await expectStatus(await post(acc, '2026-11'), 403);
    await expectStatus(await post(ownerB, '2026-11'), 404);
    const first = await saved(await post(chief, '2026-11'));
    expect(first).toMatchObject({ edited: false, changed: true, debtDelta: 0 });
    // Тот же месяц — правка этой ставки, с причиной; вторая на месяц не добавляется.
    expect(
      (
        await failure(
          await expectStatus(await post(owner, '2026-11', { amount: som(36_000) }), 400),
        )
      ).code,
    ).toBe('tariff_reason_required');
    // Окно видело месяц свободным, а ставку на него уже внесли — «Запись изменена другим пользователем»,
    // чужая ставка молча не переписывается (блок 4, пункт 3).
    const edit = { amount: som(36_000), reason: 'договорились' };
    expect((await failure(await expectStatus(await post(owner, '2026-11', edit), 409))).code).toBe(
      'record_changed',
    );
    const seen = (await fees(owner, cpDebt)).tariffs.find((x) => x.id === first.id)!.version;
    expect(await saved(await post(owner, '2026-11', { ...edit, version: seen }))).toMatchObject({
      id: first.id,
      edited: true,
      changed: true,
    });
    // Повтор того же нажатия со старой версией — снова 409, второй правки нет.
    await expectStatus(await post(owner, '2026-11', { ...edit, version: seen }), 409);
    // Из списка контрагентов без причины — примечание по умолчанию.
    await saved(await post(owner, '2026-12', { amount: som(36_000), list: true }));
    const v = await fees(owner, cpDebt);
    expect(v.tariffs.map((x) => [x.from, x.amount, x.note, !!x.edited])).toEqual([
      ['2026-12', som(36_000), 'Указана в списке контрагентов', false],
      ['2026-11', som(36_000), '', true],
      ['2026-07', som(30_000), '', false],
    ]);
    expect([v.debt, v.soon]).toEqual([som(120_000), 0]);
    expect(v.tariffForm).toMatchObject({ minFrom: '2026-07', early: false, hasTariff: true });
    await expectStatus(
      await call('POST', `/api/contractors/${cpDebt}/tariffs/${v.tariffs[0]!.id}/delete`, owner, {
        reason: 'лишняя',
        version: v.tariffs[0]!.version,
      }),
      200,
    );
  });

  it('«Что изменится» (доработки 10.12.2026, блок 2, пункт 2): расчёт без записи, права, область и организация', async () => {
    const body = {
      changes: [{ type: 'tariff', amount: som(33_000), period: 'M', from: '2026-09' }],
    };
    const impact = (cookie: string, payload: unknown = body, cp = cpDebt) =>
      call('POST', `/api/contractors/${cp}/fee-impact`, cookie, payload);
    // Снимок того, что расчёт мог бы записать: досчитанное, история, версия контрагента, долг и досчитанное.
    const snapshot = async () => {
      const late = await f.t.admin.db
        .select()
        .from(schema.contractorFeeLate)
        .where(eq(schema.contractorFeeLate.contractorId, cpDebt));
      const history = await f.t.admin.db
        .select({ id: schema.auditLog.id })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.contractorId, cpDebt));
      const [row] = await f.t.admin.db
        .select({ version: schema.contractors.version, fromStart: schema.contractors.feeFromStart })
        .from(schema.contractors)
        .where(eq(schema.contractors.id, cpDebt));
      const v = await fees(owner, cpDebt);
      return { late, history: history.length, row, tariffs: v.tariffs, debt: v.debt, soon: v.soon };
    };
    const was = await snapshot();
    const r = FeeImpactResult.parse(await (await expectStatus(await impact(owner), 200)).json());
    expect(r.rows.map((x) => [x.month, x.before, x.after, x.late])).toEqual([
      ['2026-09', som(30_000), som(33_000), true],
      ['2026-10', som(30_000), som(33_000), true],
    ]);
    expect([r.debtBefore, r.debtAfter, r.lateDue]).toEqual([
      som(120_000),
      som(126_000),
      '2026-11-15',
    ]);
    expect(r.span).toEqual({
      from: '2026-09',
      to: '2026-10',
      next: { amount: som(36_000), period: 'M', from: '2026-11' },
    });
    // Ничего не записано: ни ставки, ни досчитанного, ни истории, ни версии контрагента.
    expect(await snapshot()).toEqual(was);
    expect(was.tariffs).toHaveLength(2);
    await expectStatus(await impact(acc), 403);
    await expectStatus(await impact(ownerB), 404);
    await expectStatus(await impact(owner, { changes: [] }), 400);
    await expectStatus(
      await impact(owner, { changes: Array(FEE_IMPACT_CHANGES_MAX + 1).fill(body.changes[0]) }),
      400,
    );
    expect(
      (await impact(owner, { changes: Array(FEE_IMPACT_CHANGES_MAX).fill(body.changes[0]) }))
        .status,
    ).toBe(200);
    // Правка ставки: где она действует, считается по журналу без неё самой — до следующей ставки нет.
    const moved = FeeImpactResult.parse(
      await (
        await expectStatus(
          await impact(owner, {
            changes: [
              {
                type: 'tariffEdit',
                was: '2026-11',
                amount: som(36_000),
                period: 'M',
                from: '2026-09',
              },
            ],
          }),
          200,
        )
      ).json(),
    );
    expect(moved.span).toEqual({ from: '2026-09', to: null, next: null });
    await expectStatus(await impact(owner, { changes: [{ type: 'drop', month: '2026-09' }] }), 400);
    // Дата начала позже (блок 2, пункт 7): июль и август без начислений, ставка не трогается.
    const later = FeeImpactResult.parse(
      await (
        await expectStatus(
          await impact(owner, { changes: [{ type: 'start', date: '2026-09-01' }] }),
          200,
        )
      ).json(),
    );
    expect(later.rows.map((r) => [r.month, r.before, r.after])).toEqual([
      ['2026-07', som(30_000), 0],
      ['2026-08', som(30_000), 0],
    ]);
    expect(later.span).toBeNull();
    await expectStatus(
      await impact(owner, { changes: [{ type: 'start', date: '2026-13-01' }] }),
      400,
    );
    // Дату, которую «Сохранить» не примет, сервер не считает: позже сегодня, раньше 2000 года, позже
    // окончания первого периода или оплаты — 400 без расчёта (прототип прячет блок при `cpStartWhy`).
    for (const [date, code] of [
      ['2026-10-19', 'start_future'],
      ['1999-12-31', 'start_year'],
    ] as const) {
      const refused = await expectStatus(
        await impact(owner, { changes: [{ type: 'start', date }] }),
        400,
      );
      expect((await failure(refused)).code).toBe(code);
    }
    // Две даты начала в одном запросе — 400: проверяется одна.
    await expectStatus(
      await impact(owner, {
        changes: [
          { type: 'start', date: '2026-05-01' },
          { type: 'start', date: '1999-01-01' },
        ],
      }),
      400,
    );
    await features({ ...ALL_ON, fee: false });
    try {
      await expectStatus(await impact(owner), 403);
    } finally {
      await features(ALL_ON);
    }
  });

  it('напоминание в WhatsApp: текст по шаблону, нажатие — в историю', async () => {
    const r = FeeReminder.parse(
      await (
        await expectStatus(await call('GET', `/api/contractors/${cpDebt}/fee-reminder`, chief), 200)
      ).json(),
    );
    expect(r.phone).toBe('+996505890076');
    expect(r.text.replace(/\u00a0/g, ' ')).toBe(
      'Уважаемые ИП Садыкова! Напоминаем об оплате за обслуживание за июль 2026, август 2026, сентябрь 2026, октябрь 2026: 120 000 сом. Просим оплатить до 15.11.2026.',
    );
    await expectStatus(await call('POST', `/api/contractors/${cpDebt}/fee-reminder`, chief), 200);
    await expectStatus(await call('POST', `/api/contractors/${cpDebt}/fee-reminder`, acc), 403);
    const hist = ContractorHistory.parse(
      await (
        await expectStatus(await call('GET', `/api/contractors/${cpDebt}/history`, owner), 200)
      ).json(),
    );
    expect(hist.items.some((h) => h.changes.some((x) => x.field === 'feeReminder'))).toBe(true);
  });

  it('список: «Долг за обслуживание», «Должники», плашка — только тому, кто видит плату', async () => {
    const list = async (cookie: string, query = '') =>
      ContractorList.parse(
        await (
          await expectStatus(await call('GET', `/api/contractors?size=all${query}`, cookie), 200)
        ).json(),
      );
    const all = await list(owner);
    expect(all.items.find((r) => r.id === cpDebt)!.feeDebt).toBe(som(120_000));
    expect(all.items.find((r) => r.id === cpPay)!.feeDebt).toBe(0);
    // «Принять оплату» в меню строки — по начислениям (прототип feeAccOk): долга нет, начисления есть.
    expect(all.items.find((r) => r.id === cpPay)!.feeCharged).toBe(true);
    expect(all.items.find((r) => r.id === cpOne)!.feeCharged).toBe(false);
    expect((await list(owner, '&tab=debtors')).items.map((r) => r.id)).toEqual([cpDebt]);
    const s = ContractorSummary.parse(
      await (await expectStatus(await call('GET', '/api/contractors/summary', owner), 200)).json(),
    );
    expect(s.debtors).toEqual({ count: 1, sum: som(120_000) });
    const counts = ContractorTabCounts.parse(
      await (
        await expectStatus(await call('GET', '/api/contractors/tab-counts', owner), 200)
      ).json(),
    );
    expect(counts.debtors).toBe(1);
    // Бухгалтер: ни долга, ни «Должников».
    expect(
      (await list(acc)).items.every(
        (r) => r.feeDebt === null && r.feeSoon === null && r.feeCharged === null,
      ),
    ).toBe(true);
    expect((await list(acc, '&tab=debtors')).items).toEqual([]);
    const sAcc = ContractorSummary.parse(
      await (await expectStatus(await call('GET', '/api/contractors/summary', acc), 200)).json(),
    );
    expect(sAcc.debtors).toBeNull();
    const cAcc = ContractorTabCounts.parse(
      await (await expectStatus(await call('GET', '/api/contractors/tab-counts', acc), 200)).json(),
    );
    expect(cAcc.debtors).toBeNull();
  });

  it('(доработки 10.12.2026, блок 1, пункты 1–2) список: «Без стоимости обслуживания», «Ставка указана», будущая ставка', async () => {
    const list = async (cookie: string, query = '') =>
      ContractorList.parse(
        await (
          await expectStatus(await call('GET', `/api/contractors?size=all${query}`, cookie), 200)
        ).json(),
      );
    const summary = async (cookie: string) =>
      ContractorSummary.parse(
        await (
          await expectStatus(await call('GET', '/api/contractors/summary', cookie), 200)
        ).json(),
      );
    const before = (await summary(owner)).noFee!;
    const bare = async (
      name: string,
      inn: string,
      patch: Partial<typeof schema.contractors.$inferInsert> = {},
    ) => {
      const id = await contractor(f.a.orgId, name, inn, patch);
      await f.t.admin.db
        .delete(schema.contractorTariffs)
        .where(eq(schema.contractorTariffs.contractorId, id));
      return id;
    };
    const cpNoFee = await bare('ИП Без ставки', '21503198700911');
    const cpArch = await bare('ИП Архивный без ставки', '21503198700920', {
      serviceStatus: 'archived',
    });
    const cpLater = await bare('ИП С будущей ставкой', '21503198700938');
    await f.t.admin.db.insert(schema.contractorTariffs).values({
      orgId: f.a.orgId,
      contractorId: cpLater,
      amount: som(5_000),
      period: 'M',
      validFrom: '2027-01-01',
    });
    // Действующая ставка и будущая — в строке действующая (будущая её не заменяет).
    const cpBoth = await contractor(f.a.orgId, 'ИП Ставка и будущая', '21503198700946');
    await f.t.admin.db.insert(schema.contractorTariffs).values({
      orgId: f.a.orgId,
      contractorId: cpBoth,
      amount: som(45_000),
      period: 'M',
      validFrom: '2027-02-01',
    });
    // Плашка — постоянные не в архиве без единой ставки: архивный, разовый и с будущей ставкой не считаются.
    expect((await summary(owner)).noFee).toBe(before + 1);
    const rows = (await list(owner)).items;
    // Строка: действующая ставка, а без неё — ближайшая будущая с месяцем.
    expect(rows.find((r) => r.id === cpPay)!.tariff).toEqual({
      amount: som(30_000),
      period: 'M',
      from: '2026-07',
    });
    expect(rows.find((r) => r.id === cpLater)!.tariff).toEqual({
      amount: som(5_000),
      period: 'M',
      from: '2027-01',
    });
    expect(rows.find((r) => r.id === cpNoFee)!.tariff).toBeNull();
    expect(rows.find((r) => r.id === cpBoth)!.tariff).toEqual({
      amount: som(30_000),
      period: 'M',
      from: '2026-07',
    });
    const filter = (vals: string[]) =>
      `&filters=${encodeURIComponent(JSON.stringify({ feeSet: { type: 'enum', vals } }))}`;
    const ids = (await list(owner, filter(['no']))).items.map((r) => r.id);
    expect(ids).toContain(cpNoFee);
    expect(ids).not.toContain(cpLater);
    expect(ids).not.toContain(cpPay);
    expect((await list(owner, filter(['oneoff']))).items.map((r) => r.id)).toContain(cpOne);
    expect(
      (
        await list(
          owner,
          `&filters=${encodeURIComponent(
            JSON.stringify({
              feeSet: { type: 'enum', vals: ['no'] },
              service: { type: 'enum', vals: ['archived'] },
            }),
          )}`,
        )
      ).items.map((r) => r.id),
    ).toEqual([cpArch]);
    // Без права «Видеть плату» — ни плашки, ни ставок в строках.
    expect((await summary(acc)).noFee).toBeNull();
    expect((await list(acc)).items.every((r) => r.tariff === null)).toBe(true);
    // Карточка контрагента — только действующая ставка: будущей там нет.
    const card = await (
      await expectStatus(await call('GET', `/api/contractors/${cpLater}`, owner), 200)
    ).json();
    expect((card as { tariff: unknown }).tariff).toBeNull();
  });

  it('поступление: часть за обслуживание — только тому, кто видит плату', async () => {
    const form = async (cookie: string) =>
      ReceiptForm.parse(
        await (
          await expectStatus(
            await call('GET', `/api/contractors/${cpDebt}/receipt-form`, cookie),
            200,
          )
        ).json(),
      );
    const own = await form(owner);
    expect(own.fee!.months.map((m) => [m.month, m.left])).toEqual([
      ['2026-07', som(30_000)],
      ['2026-08', som(30_000)],
      ['2026-09', som(30_000)],
      ['2026-10', som(30_000)],
    ]);
    expect((await form(acc)).fee).toBeNull();
    const body = {
      total: som(30_000),
      date: '2026-10-18',
      fee: [{ month: '2026-07', amount: som(30_000) }],
    };
    const res = await expectStatus(
      await call('POST', `/api/contractors/${cpDebt}/receipts`, acc, body),
      400,
    );
    expect((await failure(res)).code).toBe('receipt_fee_invalid');
    await expectStatus(await call('POST', `/api/contractors/${cpDebt}/receipts`, owner, body), 201);
    expect((await fees(owner, cpDebt)).debt).toBe(som(90_000));
    // Бухгалтер не видит поступление только за обслуживание и часть за обслуживание в истории.
    const hist = ContractorHistory.parse(
      await (
        await expectStatus(await call('GET', `/api/contractors/${cpDebt}/history`, acc), 200)
      ).json(),
    );
    const fields = hist.items.flatMap((h) => h.changes.map((x) => x.field));
    expect(fields).not.toContain('feeTotal');
    expect(fields).not.toContain('feeReminder');
    expect(fields).not.toContain('tariffAdded');
    expect(hist.items.some((h) => h.entity === 'fee_payment')).toBe(false);
    expect(hist.items.some((h) => h.entity === 'money_operation')).toBe(false);
  });

  it('«Платит одной суммой»: меняет тот, кто видит плату', async () => {
    const version = async () =>
      (
        await f.t.admin.db
          .select({ v: schema.contractors.version })
          .from(schema.contractors)
          .where(eq(schema.contractors.id, cpDebt))
      )[0]!.v;
    await expectStatus(
      await call('PATCH', `/api/contractors/${cpDebt}/money-settings`, acc, {
        version: await version(),
        oneSum: true,
      }),
      403,
    );
    await expectStatus(
      await call('PATCH', `/api/contractors/${cpDebt}/money-settings`, owner, {
        version: await version(),
        oneSum: true,
      }),
      200,
    );
    const form = ReceiptForm.parse(
      await (
        await expectStatus(await call('GET', `/api/contractors/${cpDebt}/receipt-form`, owner), 200)
      ).json(),
    );
    expect(form.contractor.oneSum).toBe(true);
  });

  it('файлы оплаты: загружает тот, кто принимает оплату; бухгалтер их не видит; в «Файловом менеджере» — с источником «Оплата за обслуживание» тому, кто видит плату', async () => {
    const [p] = await f.t.admin.db
      .select({
        id: schema.feePayments.id,
        amount: schema.feePayments.amount,
        paidOn: schema.feePayments.paidOn,
      })
      .from(schema.feePayments)
      .where(eq(schema.feePayments.contractorId, cpPay));
    const source = { kind: 'fee_payment', id: p!.id };
    const start = (cookie: string) =>
      call('POST', '/api/files/uploads', cookie, { name: 'скрин.png', size: 5, source });
    const started = await expectStatus(await start(chief), 201);
    const ticket = FileUploadTicket.parse(await started.json());
    const [row] = await f.t.admin.db
      .select({ key: schema.files.storageKey, type: schema.files.contentType })
      .from(schema.files)
      .where(eq(schema.files.id, ticket.id));
    await (f.deps.storage as MemoryStorage).put(row!.key, new Uint8Array(5), {
      contentType: row!.type,
    });
    await expectStatus(await call('POST', `/api/files/${ticket.id}/complete`, chief), 200);
    expect([403, 404]).toContain((await start(acc)).status);
    expect([403, 404]).toContain(
      (await call('GET', `/api/files?kind=fee_payment&id=${p!.id}`, acc)).status,
    );

    // «Файловый менеджер» (доработки 20.11.2026, пакет 2, блок 5, пункт 1; п. К-25): файл виден с
    // источником тому, кто видит плату; бухгалтеру без права на плату и при выключенной функции — нет.
    const inManager = async (cookie: string) =>
      FileManagerList.parse(
        await (
          await expectStatus(await call('GET', '/api/files/manager?size=all', cookie), 200)
        ).json(),
      )
        .items.filter((r) => r.id === ticket.id)
        .map((r) => [r.kind, r.source.replace(/\u00a0/g, ' ')]);
    const whole = String(Number(p!.amount) / 100).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    const [y, m, d] = p!.paidOn.split('-');
    const fileRow = ['fee_payment', `Оплата за обслуживание ${whole} сом от ${d}.${m}.${y}`];
    expect(Number(p!.amount) % 100).toBe(0);
    expect(await inManager(owner)).toEqual([fileRow]);
    expect(await inManager(chief)).toEqual([fileRow]);
    expect(await inManager(acc)).toEqual([]);
    await features({ ...ALL_ON, fee: false });
    try {
      expect(await inManager(owner)).toEqual([]);
    } finally {
      await features(ALL_ON);
    }
    // Область «Свои» группы «Контрагенты» у главного бухгалтера: файл оплаты чужого контрагента не виден,
    // хотя «Файловый менеджер» у него — «Все».
    await withRoleScopes(
      f.t.admin.db,
      employee('chief-a'),
      { cps: 'own', files: 'all' },
      async () => {
        expect(await inManager(chief)).toEqual([]);
      },
    );
    expect(await inManager(chief)).toEqual([fileRow]);
  });

  it('поступление с частью за обслуживание: без права на плату — только часть на налоги, поступления только за обслуживание не видно (п. В-19)', async () => {
    const receipt = async (total: number, month: string, fee: number) =>
      ReceiptSaved.parse(
        await (
          await expectStatus(
            await call('POST', `/api/contractors/${cpDebt}/receipts`, owner, {
              total,
              date: '2026-10-18',
              fee: [{ month, amount: fee }],
            }),
            201,
          )
        ).json(),
      ).id;
    // 400 сом на налоги (аванс) и 100 сом за обслуживание; второе — только за обслуживание.
    const mixed = await receipt(som(500), '2026-08', som(100));
    const pure = await receipt(som(300), '2026-09', som(300));
    await upload(owner, { kind: 'receipt', id: mixed }, 'смешанное.png');
    await upload(owner, { kind: 'receipt', id: pure }, 'обслуживание.png');
    const receipts = async (cookie: string) =>
      FileManagerList.parse(
        await (
          await expectStatus(await call('GET', '/api/files/manager?size=all', cookie), 200)
        ).json(),
      )
        .items.filter((r) => r.kind === 'receipt' && r.contractor?.id === cpDebt)
        .map((r) => [r.name, r.source.replace(/\u00a0/g, ' ')])
        .sort();
    expect(await receipts(owner)).toEqual([
      ['обслуживание.png', 'Поступление 300 сом от 18.10.2026'],
      ['смешанное.png', 'Поступление 500 сом от 18.10.2026'],
    ]);
    expect(await receipts(acc)).toEqual([['смешанное.png', 'Поступление 400 сом от 18.10.2026']]);
    expect([403, 404]).toContain(
      (await call('GET', `/api/files?kind=receipt&id=${pure}`, acc)).status,
    );
    await expectStatus(await call('GET', `/api/files?kind=receipt&id=${pure}`, owner), 200);
    // Вкладка «Деньги» бухгалтера: общая сумма — часть на налоги, поступления только за обслуживание нет.
    const ops = async (cookie: string) =>
      (
        (await (
          await expectStatus(await call('GET', `/api/contractors/${cpDebt}/money`, cookie), 200)
        ).json()) as { operations: { id: string; amount: number; total: number | null }[] }
      ).operations.filter((o) => o.id === mixed || o.id === pure);
    expect((await ops(acc)).map((o) => [o.id, o.amount, o.total])).toEqual([
      [mixed, som(400), som(400)],
    ]);
    expect((await ops(owner)).map((o) => o.id).sort()).toEqual([mixed, pure].sort());
  });

  it('право на плату с областью «Свои»: чужой контрагент — 404, свой — 200; часть за обслуживание в поступлении — ещё и с «Менять журнал тарифов»', async () => {
    const hr = employee('hr-a');
    const [role] = await f.t.admin.db
      .select({ id: schema.employees.roleId })
      .from(schema.employees)
      .where(eq(schema.employees.id, hr));
    const grant = (permissionId: string) =>
      f.t.admin.db
        .insert(schema.rolePermissions)
        .values({ orgId: f.a.orgId, roleId: role!.id, permissionId });
    const mine = await contractor(f.a.orgId, 'ИП Своя', '21503198700031', {
      responsibleEmployeeId: hr,
    });
    const hrCookie = await signIn(f.app, 'hr-a', TEST_PASSWORD);
    // Только «Видеть плату»: части за обслуживание в поступлении нет, запрос с ней — 400 (п. В-19).
    await grant('fee');
    const impact = (cp: string) =>
      call('POST', `/api/contractors/${cp}/fee-impact`, hrCookie, {
        changes: [{ type: 'tariff', amount: som(1_000), period: 'M', from: '2026-12' }],
      });
    // «Что изменится» — только с «Менять журнал тарифов» (доработки 10.12.2026, блок 2, пункт 2).
    await expectStatus(await impact(mine), 403);
    // У новой даты начала — по «Видеть плату» и «Создавать и изменять контрагентов» (блок 2, пункт 7;
    // прототип v202 `sImp`), без журнала тарифов; чужой контрагент — 404.
    const startImpact = (cp: string) =>
      call('POST', `/api/contractors/${cp}/fee-impact`, hrCookie, {
        changes: [{ type: 'start', date: '2026-05-01' }],
      });
    await expectStatus(await startImpact(mine), 200);
    await expectStatus(await startImpact(cpDebt), 404);
    const receiptForm = async () =>
      ReceiptForm.parse(
        await (
          await expectStatus(
            await call('GET', `/api/contractors/${mine}/receipt-form`, hrCookie),
            200,
          )
        ).json(),
      );
    expect((await receiptForm()).fee).toBeNull();
    const feeReceipt = {
      total: som(100),
      date: '2026-10-18',
      fee: [{ month: '2026-07', amount: som(100) }],
    };
    const refused = await expectStatus(
      await call('POST', `/api/contractors/${mine}/receipts`, hrCookie, feeReceipt),
      400,
    );
    expect((await failure(refused)).code).toBe('receipt_fee_invalid');
    await grant('tariff');
    expect((await receiptForm()).fee!.months[0]!.month).toBe('2026-07');
    await expectStatus(await impact(mine), 200);
    await expectStatus(await impact(cpDebt), 404);
    for (const path of ['fees', 'fee-payment-form', 'fee-reminder']) {
      await expectStatus(await call('GET', `/api/contractors/${cpDebt}/${path}`, hrCookie), 404);
    }
    await expectStatus(
      await call('POST', `/api/contractors/${cpDebt}/tariffs`, hrCookie, {
        amount: som(1_000),
        period: 'M',
        from: '2026-12',
      }),
      404,
    );
    await expectStatus(
      await call('POST', `/api/contractors/${cpDebt}/fee-payments`, hrCookie, {
        amount: som(100),
        date: '2026-10-18',
        to: 'owner',
        allocation: [],
      }),
      404,
    );
    expect((await fees(hrCookie, mine)).canAccept).toBe(true);
  });
});
