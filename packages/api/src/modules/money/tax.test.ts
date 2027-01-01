import type { MemoryStorage } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  ContractorHistory,
  ContractorMoney,
  FileManagerList,
  FileUploadTicket,
  MONEY_FILES_MAX,
  PaymentSaved,
  ReceiptForm,
  ReceiptSaved,
  ReportCard,
  ReportBatchSubmitResult,
  ReportList,
  ReportSubmitted,
} from '@buhuchet/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/** Сомы в тыйынах. */
const som = (n: number) => n * 100;

// Сегодня в тестах — 18.10.2026 (`createTestDeps`): сентябрьский НДС (срок оплаты 25.10) ждёт оплаты.
describe.skipIf(!databaseAvailable())('Деньги по отчётам — методы API (задача 2.19)', () => {
  let f: Fixture;
  let owner: string;
  let chief: string;
  let acc: string;
  let senior: string;
  let ownerB: string;
  let cpA = '';
  let cpChief = '';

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
  const card = async (cookie: string, id: string) =>
    ReportCard.parse(
      await (await expectStatus(await call('GET', `/api/reports/${id}`, cookie), 200)).json(),
    );
  const reportOf = async (cp: string, type: string, periodStart: string) => {
    const res = await expectStatus(await call('GET', '/api/reports?size=all&tab=all', owner), 200);
    return ReportList.parse(await res.json()).items.find(
      (r) => r.contractor.id === cp && r.type.code === type && r.periodStart === periodStart,
    )!;
  };
  const money = async (cookie: string, cp: string, query = '') =>
    ContractorMoney.parse(
      await (
        await expectStatus(await call('GET', `/api/contractors/${cp}/money${query}`, cookie), 200)
      ).json(),
    );
  const setAmount = async (id: string, amount: number) => {
    const r = await card(owner, id);
    await expectStatus(
      await call('POST', `/api/reports/${id}/amount`, owner, { version: r.version, amount }),
      200,
    );
  };
  const features = (on: Record<string, boolean>) =>
    f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: on })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
  /** Файл в источник: начать загрузку, положить содержимое, завершить. */
  const upload = async (cookie: string, source: { kind: string; id: string }, name: string) => {
    const started = await call('POST', '/api/files/uploads', cookie, { name, size: 5, source });
    if (started.status !== 201) return started;
    const ticket = FileUploadTicket.parse(await started.json());
    const [row] = await f.t.admin.db
      .select({ key: schema.files.storageKey, type: schema.files.contentType })
      .from(schema.files)
      .where(eq(schema.files.id, ticket.id));
    await (f.deps.storage as MemoryStorage).put(row!.key, new Uint8Array(5), {
      contentType: row!.type,
    });
    return call('POST', `/api/files/${ticket.id}/complete`, cookie);
  };

  async function contractor(orgId: string, name: string, inn: string, responsible: string) {
    const [row] = await f.t.admin.db
      .insert(schema.contractors)
      .values({
        orgId,
        name,
        inn,
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-01-15',
        responsibleEmployeeId: responsible,
      })
      .returning({ id: schema.contractors.id });
    return row!.id;
  }

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    await f.t.admin.db
      .update(schema.orgSettings)
      // «Частичная оплата налога» включена: тесты оплаты частями писались до неё; выключенная —
      // отдельный тест (доработки 05.12.2026, П3, П7).
      .set({ features: { files: true, taxpay: true }, reportConfirm: false, partialPay: true })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    // У другой организации учёт тоже включён: чужие записи — 404, а не «выключено».
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: { files: true, taxpay: true } })
      .where(eq(schema.orgSettings.orgId, f.b.orgId));
    [owner, chief, acc, senior, ownerB] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'chief-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
      signIn(f.app, 'senior-a', TEST_PASSWORD),
      signIn(f.app, 'owner-b', TEST_PASSWORD),
    ]);
    await expectStatus(
      await call('POST', '/api/org-report-types/connect', owner, {
        connect: ['nds', 't1m'],
        disconnect: [],
      }),
      200,
    );
    cpA = await contractor(f.a.orgId, 'ОсОО «Ала-Тоо Трейд»', '03744097401851', employee('acc-a'));
    cpChief = await contractor(f.a.orgId, 'ИП Садыков', '20101199000123', employee('chief-a'));
    for (const [cp, type, rate] of [
      [cpA, 'nds', '12 %'],
      [cpA, 't1m', null],
      [cpChief, 'nds', '12 %'],
    ] as const) {
      await expectStatus(
        await call('POST', '/api/assignments', owner, {
          contractorId: cp,
          reportTypeCode: type,
          rate,
          fromMonth: '2026-09-01',
          markPast: false,
        }),
        201,
      );
    }
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('вход, права, область, изоляция и «Учёт оплаты налогов»', async () => {
    const nds = await reportOf(cpA, 'nds', '2026-09-01');
    const pay = { version: nds.version, amount: som(10), date: '2026-10-18', self: true };
    expect((await apiRequest(f.app, 'GET', `/api/contractors/${cpA}/money`)).status).toBe(401);
    expect(
      (await apiRequest(f.app, 'POST', `/api/reports/${nds.id}/payments`, '', pay)).status,
    ).toBe(401);
    // «Старший»: нет «Видеть финансовые операции» и «Учёт денег».
    expect((await call('GET', `/api/contractors/${cpA}/money`, senior)).status).toBe(403);
    expect((await call('POST', `/api/reports/${nds.id}/payments`, senior, pay)).status).toBe(403);
    // «Бухгалтер» (область «Свои»): чужой контрагент — 404, другая организация — 404.
    expect((await call('GET', `/api/contractors/${cpChief}/money`, acc)).status).toBe(404);
    expect((await call('GET', `/api/contractors/${cpChief}/receipt-form`, acc)).status).toBe(404);
    expect((await call('GET', `/api/contractors/${cpA}/money`, ownerB)).status).toBe(404);
    expect((await call('POST', `/api/reports/${nds.id}/payments`, ownerB, pay)).status).toBe(404);
    expect(
      (
        await call('POST', `/api/contractors/${cpA}/receipts`, ownerB, {
          total: som(1),
          date: '2026-10-18',
        })
      ).status,
    ).toBe(404);
    expect((await money(acc, cpA)).contractor.id).toBe(cpA);
    // Отчёт чужого контрагента своей организации: оплата, её отмена и настройки денег — 404.
    const other = await reportOf(cpChief, 'nds', '2026-09-01');
    const otherPay = { ...pay, version: other.version };
    expect((await call('POST', `/api/reports/${other.id}/payments`, acc, otherPay)).status).toBe(
      404,
    );
    const cpVersion = (await money(owner, cpChief)).contractor.version;
    const settings = { version: cpVersion, needReceiptFile: true };
    expect(
      (await call('PATCH', `/api/contractors/${cpChief}/money-settings`, acc, settings)).status,
    ).toBe(404);
    // Область «Финансовые операции — Все» не открывает чужую карточку: настройки денег — по области
    // «Контрагенты», как «Изменить» (у «Кадров» — «Создавать и изменять контрагентов», «Свои»).
    await f.t.admin.db
      .update(schema.roleScopes)
      .set({ scope: 'all' })
      .where(
        and(eq(schema.roleScopes.roleId, f.roleIds.hr), eq(schema.roleScopes.permGroup, 'fin')),
      );
    await f.t.admin.db
      .insert(schema.rolePermissions)
      .values({ orgId: f.a.orgId, roleId: f.roleIds.hr, permissionId: 'rollback' });
    const hr = await signIn(f.app, 'hr-a', TEST_PASSWORD);
    expect(
      (await call('PATCH', `/api/contractors/${cpChief}/money-settings`, hr, settings)).status,
    ).toBe(404);
    // Отмена оплаты — ещё и по области «Отчёты» («Свои»): чужой отчёт — 404.
    expect(
      (
        await call('POST', `/api/reports/${other.id}/payments/rollback`, hr, {
          version: other.version,
          reason: 'Ошибка',
        })
      ).status,
    ).toBe(404);
    expect((await money(owner, cpChief)).contractor).toMatchObject({
      version: cpVersion,
      needReceiptFile: false,
    });
    // Неверное тело — 400.
    for (const body of [
      { total: 0, date: '2026-10-18' },
      { total: som(1), date: '18.10.2026' },
      { total: som(1), date: '2026-10-18', rows: [{ reportId: 'x', amount: 1 }] },
      { total: som(1), date: '2026-10-18', extra: 1 },
    ]) {
      expect((await call('POST', `/api/contractors/${cpA}/receipts`, acc, body)).status).toBe(400);
    }
    expect(
      (await call('POST', `/api/reports/${nds.id}/payments`, acc, { ...pay, amount: -1 })).status,
    ).toBe(400);
    expect((await call('GET', `/api/contractors/${cpA}/money?month=2026-01`, acc)).status).toBe(
      400,
    );
    // «Учёт оплаты налогов» выключен — 403 и в карточке денег нет.
    await features({ files: true });
    try {
      const off = await call('GET', `/api/contractors/${cpA}/money`, owner);
      expect(off.status).toBe(403);
      expect((await failure(off)).code).toBe('taxpay_off');
      expect((await call('POST', `/api/reports/${nds.id}/payments`, owner, pay)).status).toBe(403);
      // Без учёта — только график оплаты (прототип report-card.js), денег и действий нет.
      const c = await card(owner, nds.id);
      expect(c).toMatchObject({
        taxpay: false,
        payFirst: false,
        money: {
          available: null,
          payments: [],
          canPay: false,
          canReceive: false,
          canCancel: false,
        },
      });
      expect(c.money?.schedule).toHaveLength(1);
    } finally {
      await features({ files: true, taxpay: true });
    }
  });

  it('п. 69, 73: поступление, оплата деньгами контрагента, «Оплатил сам», «Сдан» после оплаты', async () => {
    const nds = await reportOf(cpA, 'nds', '2026-09-01');
    await setAmount(nds.id, som(5000));
    const row = await reportOf(cpA, 'nds', '2026-09-01');
    expect(row).toMatchObject({
      amount: som(5000),
      received: 0,
      paid: 0,
      paymentStatus: 'unpaid',
      funds: { state: 'short', need: som(5000), short: som(5000) },
    });
    // «Осталось оплатить» на «Основном» карточки (прототип v137): остаток по неоплаченным налогам.
    const oweBefore = (await money(acc, cpA)).owe;
    expect(oweBefore).toBeGreaterThanOrEqual(som(5000));
    let c = await card(acc, nds.id);
    expect(c).toMatchObject({ taxpay: true, payFirst: true });
    expect(c.money).toMatchObject({
      available: 0,
      canPay: true,
      canReceive: true,
      canCancel: false,
    });
    // «Сдан» без оплаты: сумма сохранена, статус прежний.
    const submitted = await expectStatus(
      await call('POST', `/api/reports/${nds.id}/submit`, acc, {
        version: c.version,
        date: '2026-10-18',
        amount: som(5000),
      }),
      200,
    );
    expect(ReportSubmitted.parse(await submitted.json()).waitsPayment).toEqual({
      amount: som(5000),
      paid: 0,
    });
    expect((await card(acc, nds.id)).status).toBe('todo');

    // п. 73: у контрагента 1 000 — денег не хватает, «Оплатил контрагент сам».
    const form = ReceiptForm.parse(
      await (
        await expectStatus(await call('GET', `/api/contractors/${cpA}/receipt-form`, acc), 200)
      ).json(),
    );
    expect(form.rows.map((r) => r.reportId)).toContain(nds.id);
    const receipt = await expectStatus(
      await call('POST', `/api/contractors/${cpA}/receipts`, acc, {
        total: som(1000),
        date: '2026-10-17',
        rows: [{ reportId: nds.id, amount: som(1000) }],
      }),
      201,
    );
    const receiptId = ReceiptSaved.parse(await receipt.json()).id;
    c = await card(acc, nds.id);
    expect(c.money!.available).toBe(som(1000));
    const short = await call('POST', `/api/reports/${nds.id}/payments`, acc, {
      version: c.version,
      amount: som(5000),
      date: '2026-10-18',
      self: false,
    });
    expect(short.status).toBe(409);
    expect(await failure(short)).toMatchObject({
      code: 'payment_not_enough',
      details: { field: 'amount', variant: 'short' },
    });
    // Дата позже сегодня — 400 с полем.
    const future = await call('POST', `/api/reports/${nds.id}/payments`, acc, {
      version: c.version,
      amount: som(5000),
      date: '2026-10-19',
      self: true,
    });
    expect(future.status).toBe(400);
    expect((await failure(future)).details).toMatchObject({ field: 'date' });
    const self = await expectStatus(
      await call('POST', `/api/reports/${nds.id}/payments`, acc, {
        version: c.version,
        amount: som(5000),
        date: '2026-10-18',
        self: true,
      }),
      200,
    );
    const paid = PaymentSaved.parse(await self.json());
    const after = await reportOf(cpA, 'nds', '2026-09-01');
    // «Получено» отчёта — его деньги, оплаченные и отложенные под него; «оплатил сам» сюда не входит, а
    // отложенная 1 000 освободилась: отчёт оплачен (прототип derive.js, r.got).
    expect(after).toMatchObject({
      paid: som(5000),
      selfPaid: som(5000),
      received: 0,
      paymentStatus: 'paid',
    });
    const m = await money(acc, cpA);
    // Оплаченный налог из «Осталось оплатить» ушёл целиком.
    expect(m.owe).toBe(oweBefore - som(5000));
    // Получено и деньги контрагента не изменились: оплатил сам.
    expect(m.balance).toMatchObject({
      received: som(1000),
      selfPaid: som(5000),
      available: som(1000),
    });
    expect(m.operations.map((o) => o.kind)).toEqual(['pay', 'in']);
    // Устаревшая версия — 409 «запись изменена».
    const stale = await call('POST', `/api/reports/${nds.id}/payments`, acc, {
      version: c.version,
      amount: som(1),
      date: '2026-10-18',
      self: true,
    });
    expect(stale.status).toBe(409);

    // Файлы: скрин к поступлению и платёжка к оплате — в Файловом менеджере со своими источниками.
    await expectStatus(await upload(acc, { kind: 'receipt', id: receiptId }, 'скрин.png'), 200);
    await expectStatus(
      await upload(acc, { kind: 'tax_payment', id: paid.operationId }, 'пп.pdf'),
      200,
    );
    expect((await upload(ownerB, { kind: 'receipt', id: receiptId }, 'x.png')).status).toBe(404);
    // Без права «Загружать файлы» — 403.
    expect((await upload(senior, { kind: 'receipt', id: receiptId }, 'x.png')).status).toBe(403);
    const manager = FileManagerList.parse(
      await (await call('GET', '/api/files/manager?size=all', acc)).json(),
    ).items;
    expect(manager.find((x) => x.name === 'скрин.png')).toMatchObject({ kind: 'receipt' });
    expect(manager.find((x) => x.name === 'пп.pdf')).toMatchObject({ kind: 'tax_payment' });
    c = await card(acc, nds.id);
    expect(c.money!.payments).toEqual([
      expect.objectContaining({
        id: paid.operationId,
        amount: som(5000),
        self: true,
        file: expect.objectContaining({ name: 'пп.pdf' }),
        files: ['пп.pdf'],
      }),
    ]);
    // Доработки 05.12.2026, П1: поступление под отчёт и окна операций по ссылке — своему бухгалтеру.
    expect(c.money).toMatchObject({
      receipts: [{ id: receiptId, date: '2026-10-17', amount: som(1000) }],
      opsOpen: true,
    });
    // Отчёт виден «Кадрам» (они ответственные за отчёт), а контрагент — вне их области «Финансовых
    // операций» («Свои», ответственный — бухгалтер): ссылок нет, поступлений и чьих счетов нет.
    const hrFin = and(
      eq(schema.roleScopes.roleId, f.roleIds.hr),
      eq(schema.roleScopes.permGroup, 'fin'),
    );
    const [hrScope] = await f.t.admin.db
      .select({ scope: schema.roleScopes.scope })
      .from(schema.roleScopes)
      .where(hrFin);
    await f.t.admin.db.update(schema.roleScopes).set({ scope: 'own' }).where(hrFin);
    await f.t.admin.db
      .update(schema.reports)
      .set({ responsibleEmployeeId: f.people['hr-a']!.employeeId })
      .where(eq(schema.reports.id, nds.id));
    try {
      const outside = await card(await signIn(f.app, 'hr-a', TEST_PASSWORD), nds.id);
      expect(outside.money).toMatchObject({
        receipts: [],
        opsOpen: false,
        canPay: false,
        canReceive: false,
      });
      expect(outside.money!.payments.map((p) => p.holder.name)).toEqual([null]);
    } finally {
      await f.t.admin.db
        .update(schema.reports)
        .set({ responsibleEmployeeId: employee('acc-a') })
        .where(eq(schema.reports.id, nds.id));
      await f.t.admin.db.update(schema.roleScopes).set({ scope: hrScope!.scope }).where(hrFin);
    }

    // Оплачено — «Сдан» ставится.
    await expectStatus(
      await call('POST', `/api/reports/${nds.id}/submit`, acc, {
        version: c.version,
        date: '2026-10-18',
      }),
      200,
    );
    expect((await card(acc, nds.id)).status).toBe('submitted');
  });

  it('откат оплаты: право «Откат статусов» и причина; деньги контрагента возвращаются', async () => {
    const nds = await reportOf(cpChief, 'nds', '2026-09-01');
    await setAmount(nds.id, som(3000));
    await expectStatus(
      await call('POST', `/api/contractors/${cpChief}/receipts`, chief, {
        total: som(3000),
        date: '2026-10-18',
        rows: [{ reportId: nds.id, amount: som(3000) }],
      }),
      201,
    );
    let c = await card(chief, nds.id);
    expect(c.money).toMatchObject({ available: som(3000), canPay: true, canCancel: false });
    await expectStatus(
      await call('POST', `/api/reports/${nds.id}/payments`, chief, {
        version: c.version,
        amount: som(3000),
        date: '2026-10-18',
        self: false,
      }),
      200,
    );
    expect((await money(chief, cpChief)).balance.available).toBe(0);
    c = await card(owner, nds.id);
    expect(c.money!.canCancel).toBe(true);
    // Главный бухгалтер без «Откат статусов» — 403; без причины — 400.
    expect(
      (
        await call('POST', `/api/reports/${nds.id}/payments/rollback`, chief, {
          version: c.version,
          reason: 'ошибка',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call('POST', `/api/reports/${nds.id}/payments/rollback`, owner, {
          version: c.version,
          reason: ' ',
        })
      ).status,
    ).toBe(400);
    await expectStatus(
      await call('POST', `/api/reports/${nds.id}/payments/rollback`, owner, {
        version: c.version,
        reason: 'ошибка в сумме',
      }),
      200,
    );
    c = await card(owner, nds.id);
    expect(c).toMatchObject({ paid: 0, paymentStatus: 'unpaid' });
    expect(c.money!.payments[0]!.cancelled).toMatchObject({ reason: 'ошибка в сумме' });
    expect((await money(owner, cpChief)).balance.available).toBe(som(3000));
    const none = await call('POST', `/api/reports/${nds.id}/payments/rollback`, owner, {
      version: c.version,
      reason: 'ещё раз',
    });
    expect((await failure(none)).code).toBe('payment_none');
  });

  it('«Файл при поступлении» и «Деньги на налоги переводит»: право, версия, обязательный файл', async () => {
    let m = await money(owner, cpChief);
    const body = { version: m.contractor.version, needReceiptFile: true };
    expect(
      (await call('PATCH', `/api/contractors/${cpChief}/money-settings`, senior, body)).status,
    ).toBe(403);
    expect(
      (
        await call('PATCH', `/api/contractors/${cpChief}/money-settings`, owner, {
          version: m.contractor.version,
        })
      ).status,
    ).toBe(400);
    await expectStatus(
      await call('PATCH', `/api/contractors/${cpChief}/money-settings`, owner, body),
      200,
    );
    expect(
      (await call('PATCH', `/api/contractors/${cpChief}/money-settings`, owner, body)).status,
    ).toBe(409);
    const noFile = await call('POST', `/api/contractors/${cpChief}/receipts`, chief, {
      total: som(100),
      date: '2026-10-18',
    });
    expect(noFile.status).toBe(400);
    expect(await failure(noFile)).toMatchObject({
      code: 'receipt_file_required',
      details: { field: 'files' },
    });
    // Файлы к поступлению — только если их можно загрузить: «Файлы в карточках» выключены — 403.
    await features({ taxpay: true });
    try {
      const claimed = await call('POST', `/api/contractors/${cpChief}/receipts`, chief, {
        total: som(100),
        date: '2026-10-18',
        files: 1,
      });
      expect(claimed.status).toBe(403);
      expect((await failure(claimed)).code).toBe('forbidden');
    } finally {
      await features({ files: true, taxpay: true });
    }
    m = await money(owner, cpChief);
    expect(m.contractor).toMatchObject({ needReceiptFile: true, paysTo: 'emp' });
    await expectStatus(
      await call('PATCH', `/api/contractors/${cpChief}/money-settings`, owner, {
        version: m.contractor.version,
        paysTo: 'org',
      }),
      200,
    );
    expect((await money(owner, cpChief)).contractor.paysTo).toBe('org');
    // Карточка контрагента отдаёт отметку файла для «Основного».
    const cpCard = await expectStatus(await call('GET', `/api/contractors/${cpChief}`, owner), 200);
    expect(await cpCard.json()).toMatchObject({ needReceiptFile: true, paysTo: 'org' });
  });

  it('ТЗ ред. 303, П6: «Файл при оплате налога: обязательно требовать» — без файла оплата не сохраняется', async () => {
    const cp = await contractor(
      f.a.orgId,
      'ОсОО «Файл к оплате»',
      '01512199010022',
      employee('acc-a'),
    );
    await expectStatus(
      await call('POST', '/api/assignments', owner, {
        contractorId: cp,
        reportTypeCode: 'nds',
        rate: '12 %',
        fromMonth: '2026-09-01',
        markPast: false,
      }),
      201,
    );
    const nds = await reportOf(cp, 'nds', '2026-09-01');
    await setAmount(nds.id, som(3000));
    const m = await money(owner, cp);
    expect(m.contractor.needPayFile).toBe(false);
    expect((await card(acc, nds.id)).money!.needPayFile).toBe(false);
    const on = { version: m.contractor.version, needPayFile: true };
    // Право — как у остальных настроек оплаты.
    expect((await call('PATCH', `/api/contractors/${cp}/money-settings`, senior, on)).status).toBe(
      403,
    );
    // «Файлы в карточках» выключены — настройки нет (в прототипе её не видно).
    await features({ taxpay: true });
    try {
      const off = await call('PATCH', `/api/contractors/${cp}/money-settings`, owner, on);
      expect(off.status).toBe(403);
      expect((await failure(off)).code).toBe('files_off');
    } finally {
      await features({ files: true, taxpay: true });
    }
    await expectStatus(
      await call('PATCH', `/api/contractors/${cp}/money-settings`, owner, on),
      200,
    );
    expect((await money(owner, cp)).contractor.needPayFile).toBe(true);
    const cpCard = await expectStatus(await call('GET', `/api/contractors/${cp}`, owner), 200);
    expect(await cpCard.json()).toMatchObject({ needPayFile: true });
    let c = await card(acc, nds.id);
    expect(c.money!.needPayFile).toBe(true);

    // Неверное число файлов и неверное значение настройки — 400 до записи.
    // Код ответа — схемы, а не `payment_file_required`: требование у контрагента уже включено.
    for (const files of [-1, 1.5, MONEY_FILES_MAX + 1, '1']) {
      const bad = await call('POST', `/api/reports/${nds.id}/payments`, acc, {
        version: c.version,
        amount: som(3000),
        date: '2026-10-18',
        self: true,
        files,
      });
      expect(bad.status).toBe(400);
      expect((await failure(bad)).code).toBe('validation_failed');
    }
    const fresh = await money(owner, cp);
    const badFlag = await call('PATCH', `/api/contractors/${cp}/money-settings`, owner, {
      version: fresh.contractor.version,
      needPayFile: 'yes',
    });
    expect(badFlag.status).toBe(400);
    expect((await failure(badFlag)).code).toBe('validation_failed');

    // «Оплатил контрагент сам» без файла — 400 у поля файлов.
    const selfNoFile = await call('POST', `/api/reports/${nds.id}/payments`, acc, {
      version: c.version,
      amount: som(3000),
      date: '2026-10-18',
      self: true,
    });
    expect(selfNoFile.status).toBe(400);
    expect(await failure(selfNoFile)).toMatchObject({
      code: 'payment_file_required',
      details: { field: 'files' },
    });
    // Деньгами контрагента без файла — тоже.
    await expectStatus(
      await call('POST', `/api/contractors/${cp}/receipts`, acc, {
        total: som(3000),
        date: '2026-10-17',
        rows: [{ reportId: nds.id, amount: som(3000) }],
      }),
      201,
    );
    c = await card(acc, nds.id);
    const noFile = await call('POST', `/api/reports/${nds.id}/payments`, acc, {
      version: c.version,
      amount: som(3000),
      date: '2026-10-18',
      files: 0,
    });
    expect(noFile.status).toBe(400);
    expect((await failure(noFile)).code).toBe('payment_file_required');

    // «Файлы в карточках» выключены: требования нет, а файлы к оплате окно не обещает (403).
    await features({ taxpay: true });
    try {
      c = await card(acc, nds.id);
      expect(c.money!.needPayFile).toBe(false);
      const claimed = await call('POST', `/api/reports/${nds.id}/payments`, acc, {
        version: c.version,
        amount: som(1000),
        date: '2026-10-18',
        self: true,
        files: 1,
      });
      expect(claimed.status).toBe(403);
      expect((await failure(claimed)).code).toBe('forbidden');
      await expectStatus(
        await call('POST', `/api/reports/${nds.id}/payments`, acc, {
          version: c.version,
          amount: som(1000),
          date: '2026-10-18',
          self: true,
        }),
        200,
      );
    } finally {
      await features({ files: true, taxpay: true });
    }
    // Без права «Загружать файлы» — тоже 403: файл к оплате ему не загрузить, оплата не записана.
    const right = and(
      eq(schema.rolePermissions.roleId, f.templateRole(f.a, 'acc')),
      eq(schema.rolePermissions.permissionId, 'filesUpload'),
    );
    await f.t.admin.db.delete(schema.rolePermissions).where(right);
    try {
      c = await card(acc, nds.id);
      const noRight = await call('POST', `/api/reports/${nds.id}/payments`, acc, {
        version: c.version,
        amount: som(2000),
        date: '2026-10-18',
        files: 1,
      });
      expect(noRight.status).toBe(403);
      expect((await failure(noRight)).code).toBe('forbidden');
      expect(await reportOf(cp, 'nds', '2026-09-01')).toMatchObject({ paid: som(1000) });
    } finally {
      await f.t.admin.db.insert(schema.rolePermissions).values({
        orgId: f.a.orgId,
        roleId: f.templateRole(f.a, 'acc'),
        permissionId: 'filesUpload',
      });
    }
    // С платёжным поручением — сохраняется.
    c = await card(acc, nds.id);
    await expectStatus(
      await call('POST', `/api/reports/${nds.id}/payments`, acc, {
        version: c.version,
        amount: som(2000),
        date: '2026-10-18',
        files: 1,
      }),
      200,
    );
    expect(await reportOf(cp, 'nds', '2026-09-01')).toMatchObject({
      paid: som(3000),
      paymentStatus: 'paid',
    });
  });

  it('контрагента с деньгами нельзя удалить — только в архив (has_money); поступление — в истории', async () => {
    const cpNew = await contractor(
      f.a.orgId,
      'ОсОО «Аванс»',
      '01234567890123',
      employee('senior-a'),
    );
    await expectStatus(
      await call('POST', `/api/contractors/${cpNew}/receipts`, owner, {
        total: som(500),
        date: '2026-10-18',
      }),
      201,
    );
    const res = await call('DELETE', `/api/contractors/${cpNew}`, owner);
    expect(res.status).toBe(409);
    expect(await failure(res)).toMatchObject({
      code: 'contractor_in_use',
      details: { variant: 'has_money' },
    });
    // История контрагента: поступление видно с правом на деньги, без него — нет.
    const entities = async (cookie: string) =>
      ContractorHistory.parse(
        await (
          await expectStatus(await call('GET', `/api/contractors/${cpNew}/history`, cookie), 200)
        ).json(),
      ).items.map((h) => h.entity);
    expect(await entities(owner)).toContain('money_operation');
    expect(await entities(senior)).not.toContain('money_operation');
  });

  it('ТЗ ред. 282, П6: «Сдача + уплата» без суммы — 400 у поля суммы, массово — «без суммы не отмечено»', async () => {
    const oct = await reportOf(cpChief, 'nds', '2026-10-01');
    expect(oct).toMatchObject({ amount: null, status: 'todo' });
    // Чужая организация и отчёт вне области «Свои» — 404 раньше правила суммы, а не 400.
    for (const cookie of [ownerB, acc]) {
      const body = { version: oct.version, date: '2026-10-18' };
      expect((await call('POST', `/api/reports/${oct.id}/submit`, cookie, body)).status).toBe(404);
      const batch = { date: '2026-10-18', items: [{ id: oct.id, version: oct.version }] };
      expect((await call('POST', '/api/reports/submit', cookie, batch)).status).toBe(404);
    }
    const one = await expectStatus(
      await call('POST', `/api/reports/${oct.id}/submit`, chief, {
        version: oct.version,
        date: '2026-10-18',
      }),
      400,
    );
    expect(await failure(one)).toMatchObject({
      code: 'report_sum_required',
      message: 'Укажите сумму к уплате. Нулевой отчёт — 0',
      details: { field: 'amount' },
    });
    const many = await expectStatus(
      await call('POST', '/api/reports/submit', chief, {
        date: '2026-10-18',
        items: [{ id: oct.id, version: oct.version }],
      }),
      200,
    );
    expect(ReportBatchSubmitResult.parse(await many.json())).toEqual({
      done: 0,
      skippedFile: 0,
      skipped: 0,
      skippedPay: 0,
      skippedSum: 1,
      skippedShut: 0,
    });
    expect(await card(chief, oct.id)).toMatchObject({ status: 'todo', version: oct.version });
    // Нулевой отчёт: сумма 0 — «Сдан» сразу.
    const zero = await expectStatus(
      await call('POST', `/api/reports/${oct.id}/submit`, chief, {
        version: oct.version,
        date: '2026-10-18',
        amount: 0,
      }),
      200,
    );
    expect(ReportSubmitted.parse(await zero.json()).waitsPayment).toBeNull();
    expect(await card(chief, oct.id)).toMatchObject({ status: 'submitted', amount: 0 });
  });

  it('доработки 05.12.2026, П3, П7: «Частичная оплата налога» выключена — меньше остатка 400 у поля суммы, остаток целиком и больше (пеня) — можно; включена — частями', async () => {
    const partial = (on: boolean) =>
      f.t.admin.db
        .update(schema.orgSettings)
        .set({ partialPay: on })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
    const cp = await contractor(f.a.orgId, 'ОсОО «Частями»', '01512199010033', employee('acc-a'));
    await expectStatus(
      await call('POST', '/api/assignments', owner, {
        contractorId: cp,
        reportTypeCode: 'nds',
        rate: '12 %',
        fromMonth: '2026-09-01',
        markPast: false,
      }),
      201,
    );
    const nds = await reportOf(cp, 'nds', '2026-09-01');
    await setAmount(nds.id, som(5000));
    const pay = async (amount: number) =>
      call('POST', `/api/reports/${nds.id}/payments`, acc, {
        version: (await card(acc, nds.id)).version,
        amount,
        date: '2026-10-18',
        self: true,
      });
    await partial(false);
    try {
      const less = await pay(som(3000));
      expect(less.status).toBe(400);
      expect(await failure(less)).toMatchObject({
        code: 'payment_partial_off',
        message: 'Оплатите всю сумму: частичная оплата выключена в учётной политике',
        details: { field: 'amount' },
      });
      expect(await card(acc, nds.id)).toMatchObject({ paymentStatus: 'unpaid', paid: 0 });
      // Больше остатка (пеня) — сохраняется.
      await expectStatus(await pay(som(5100)), 200);
      expect(await card(acc, nds.id)).toMatchObject({ paymentStatus: 'paid', paid: som(5100) });
      // Сумму к уплате увеличили после оплаты — «Оплачено частично»; остаток — только целиком.
      await setAmount(nds.id, som(8000));
      expect((await card(acc, nds.id)).paymentStatus).toBe('partial');
      expect((await failure(await pay(som(1000)))).code).toBe('payment_partial_off');
      const rest = await expectStatus(await pay(som(2900)), 200);
      expect(await card(acc, nds.id)).toMatchObject({ paymentStatus: 'paid', paid: som(8000) });
      // «Изменить» оплаты (`PUT /api/money-operations/{id}`): уменьшить так, что отчёт станет оплачен
      // частично, нельзя — 400 у поля суммы (прототип v195 opEditDlg).
      const { operationId } = (await rest.json()) as { operationId: string };
      const [op] = await f.t.admin.db
        .select({ version: schema.moneyOperations.version })
        .from(schema.moneyOperations)
        .where(eq(schema.moneyOperations.id, operationId));
      const edit = await apiRequest(f.app, 'PUT', `/api/money-operations/${operationId}`, owner, {
        version: op!.version,
        amount: som(1000),
        date: '2026-10-18',
        reason: 'Ошибка',
      });
      expect(edit.status).toBe(400);
      expect(await failure(edit)).toMatchObject({
        code: 'payment_partial_off',
        details: { field: 'amount' },
      });
      expect((await card(acc, nds.id)).paid).toBe(som(8000));
      // Включили — частями можно.
      await partial(true);
      await setAmount(nds.id, som(9000));
      await expectStatus(await pay(som(300)), 200);
      expect(await card(acc, nds.id)).toMatchObject({ paymentStatus: 'partial', paid: som(8300) });
    } finally {
      await partial(true);
    }
  });

  it('статистический отчёт отмечается «Сдан» сразу (п. 69)', async () => {
    const t1 = await reportOf(cpA, 't1m', '2026-09-01');
    const res = await expectStatus(
      await call('POST', `/api/reports/${t1.id}/submit`, acc, {
        version: t1.version,
        date: '2026-10-18',
      }),
      200,
    );
    expect(ReportSubmitted.parse(await res.json()).waitsPayment).toBeNull();
    expect((await card(acc, t1.id)).money).toBeNull();
  });

  it('аудит 06.12, Н-81 и Н-2: в карточке счета и свободный остаток; «Со счёта» — счёт с деньгами контрагента', async () => {
    const cp = await contractor(f.a.orgId, 'ОсОО «Два счёта»', '03744097409911', employee('acc-a'));
    await f.t.admin.db
      .update(schema.contractors)
      .set({ paysTo: 'org' })
      .where(eq(schema.contractors.id, cp));
    await expectStatus(
      await call('POST', '/api/assignments', owner, {
        contractorId: cp,
        reportTypeCode: 'nds',
        rate: '12 %',
        fromMonth: '2026-09-01',
        markPast: false,
      }),
      201,
    );
    const nds = await reportOf(cp, 'nds', '2026-09-01');
    await setAmount(nds.id, som(10_000));
    await expectStatus(
      await call('POST', `/api/contractors/${cp}/receipts`, owner, {
        total: som(10_000),
        date: '2026-10-17',
        rows: [{ reportId: nds.id, amount: som(10_000) }],
      }),
      201,
    );
    // Перевод 6 000 на счёт ответственного (как «Перевод на счёт сотрудника»).
    await f.t.admin.db.insert(schema.moneyOperations).values({
      orgId: f.a.orgId,
      contractorId: cp,
      kind: 'xfer',
      amount: som(6_000),
      opDate: '2026-10-17',
      holderKind: 'employee',
      holderEmployeeId: employee('acc-a'),
    });
    let c = await card(owner, nds.id);
    expect(c.money).toMatchObject({
      available: som(10_000),
      free: 0,
      overSelf: 0,
      accounts: [
        { account: employee('acc-a'), name: expect.any(String), amount: som(6_000) },
        { account: 'org', name: null, amount: som(4_000) },
      ],
    });
    const pay = (amount: number, account?: string | null) =>
      call('POST', `/api/reports/${nds.id}/payments`, owner, {
        version: c.version,
        amount,
        date: '2026-10-18',
        ...(account === undefined ? {} : { account }),
      });
    // Счёт по умолчанию — сотрудника: 10 000 с него не оплатить.
    const short = await pay(som(10_000));
    expect(short.status).toBe(409);
    expect(await failure(short)).toMatchObject({ code: 'payment_account_short' });
    const invalid = await pay(som(1_000), '00000000-0000-4000-8000-000000000000');
    expect(invalid.status).toBe(400);
    expect(await failure(invalid)).toMatchObject({ code: 'payment_account_invalid' });
    expect((await pay(som(1_000), 'кошелёк')).status).toBe(400);
    await expectStatus(await pay(som(6_000), employee('acc-a')), 200);
    c = await card(owner, nds.id);
    await expectStatus(await pay(som(4_000), 'org'), 200);
    const m = await money(owner, cp);
    expect(m.balance.available).toBe(0);
    c = await card(owner, nds.id);
    // Оплачено целиком — оплачивать нечего: счета и свободный остаток не отдаются.
    expect(c.money).toMatchObject({ canPay: false, free: null, accounts: [] });
    // Н-4: повтор поступления с тем же ключом — тот же ответ, другие данные — 409 без подробностей.
    const requestKey = crypto.randomUUID();
    const advance = (total: number) =>
      call('POST', `/api/contractors/${cp}/receipts`, owner, {
        total,
        date: '2026-10-17',
        requestKey,
      });
    const once = ReceiptSaved.parse(
      await (await expectStatus(await advance(som(100)), 201)).json(),
    );
    const again = ReceiptSaved.parse(
      await (await expectStatus(await advance(som(100)), 201)).json(),
    );
    expect(again).toEqual(once);
    expect(JSON.stringify(once)).not.toContain(requestKey);
    const clash = await advance(som(200));
    expect(clash.status).toBe(409);
    expect(await failure(clash)).toMatchObject({ code: 'request_key_conflict' });
  });
});
