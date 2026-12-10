import { randomUUID } from 'node:crypto';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { CP_FILL_MAX } from '@buhuchet/domain';
import { ApiError, CpBulkFillCurrent, CpBulkFillResult } from '@buhuchet/shared';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/*
 * «Заполнить по списку» у выбранных (доработки 10.12.2026, параметры оплаты, блок 1, пункт 3; сценарий
 * приёмки 7; прототип v202 `cpFillDlg`): текущие значения, права каждого столбца, функция «Плата за
 * обслуживание», область и чужая организация, «было → станет» и «Деньги» без записи, неверные ячейки (ничего
 * не пишется), пропуски с причиной, запись тем же действием, что в карточке, с пометкой «массовое изменение»,
 * повтор ничего не меняет, «данные изменились». Сегодня в тестах — 18.10.2026.
 */
describe.skipIf(!databaseAvailable())('Контрагенты: «Заполнить по списку»', () => {
  let f: Fixture;
  let owner: string;
  let acc: string;
  let chief: string;
  let ownerB: string;
  let innSeq = 100;

  const som = (n: number) => n * 100;
  const employee = (login: string) => f.people[login]!.employeeId;
  const nextInn = () => `0374409743${String(innSeq++).padStart(4, '0')}`;
  const failure = async (res: Response) => ApiError.parse(await res.json()).error;
  const post = (cookie: string, body: Record<string, unknown>) =>
    apiRequest(f.app, 'POST', '/api/contractors/bulk-fill', cookie, body);
  const ok = async (res: Response) => {
    expect(res.status, await res.clone().text()).toBe(200);
    return CpBulkFillResult.parse(await res.json());
  };
  const rate = (amount: number, from: string, period = 'M') => ({
    fee: { amount: som(amount), period, from },
  });

  /**
   * Постоянный контрагент с 10.07.2026, заведён 20.06.2026, оплата до 15-го; ставка 30 000 в месяц с
   * `rateFrom` (null — без ставки). Июль — октябрь просрочены.
   */
  async function contractor(
    patch: Partial<typeof schema.contractors.$inferInsert> = {},
    rateFrom: string | null = '2026-07-01',
  ) {
    const [row] = await f.t.admin.db
      .insert(schema.contractors)
      .values({
        orgId: f.a.orgId,
        name: `ОсОО «Список ${innSeq}»`,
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
        orgId: f.a.orgId,
        contractorId: id,
        amount: som(30_000),
        period: 'M',
        validFrom: rateFrom,
      });
    }
    return id;
  }

  const contractorOf = async (id: string) =>
    (await f.t.admin.db.select().from(schema.contractors).where(eq(schema.contractors.id, id)))[0]!;
  const tariffsOf = (id: string) =>
    f.t.admin.db
      .select({
        amount: schema.contractorTariffs.amount,
        period: schema.contractorTariffs.period,
        from: schema.contractorTariffs.validFrom,
      })
      .from(schema.contractorTariffs)
      .where(eq(schema.contractorTariffs.contractorId, id))
      .orderBy(asc(schema.contractorTariffs.validFrom));
  const historyOf = (id: string) =>
    f.t.admin.db
      .select({ changes: schema.auditLog.changes, reason: schema.auditLog.reason })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.contractorId, id))
      .orderBy(asc(schema.auditLog.id));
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
    [owner, acc, chief, ownerB] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
      signIn(f.app, 'chief-a', TEST_PASSWORD),
      signIn(f.app, 'owner-b', TEST_PASSWORD),
    ]);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('текущие значения — в порядке выбранных; плата — только тому, кто её видит', async () => {
    const a = await contractor({ head: 'Иванов И.', contractNo: '12', contractDate: '2026-07-01' });
    const b = await contractor({}, null);
    const res = await apiRequest(f.app, 'POST', '/api/contractors/bulk-fill/current', owner, {
      ids: [b, a],
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const cur = CpBulkFillCurrent.parse(await res.json());
    expect(cur.rows.map((r) => r.id)).toEqual([b, a]);
    expect(cur.rows[1]).toMatchObject({
      head: 'Иванов И.',
      contractNo: '12',
      contractDate: '2026-07-01',
      phone: '+996505890076',
      start: '2026-07-10',
      fee: {
        tariffs: [{ amount: som(30_000), period: 'M', from: '2026-07' }],
        feeDay: 15,
        createdOn: '2026-06-20',
        fromStart: false,
      },
    });
    const seen = CpBulkFillCurrent.parse(
      await (
        await apiRequest(f.app, 'POST', '/api/contractors/bulk-fill/current', acc, { ids: [a] })
      ).json(),
    );
    expect(seen.rows[0]!.fee).toBeNull();
    // Чужая организация — 404.
    const alien = await apiRequest(f.app, 'POST', '/api/contractors/bulk-fill/current', ownerB, {
      ids: [a],
    });
    expect(alien.status).toBe(404);
  });

  it('причина пропуска — по включённым в окне столбцам (cols): у разового с включённым «Телефон» — «без изменений», а не «разовый»', async () => {
    const oneOff = await contractor({ kind: 'oneoff' }, null);
    const body = { ids: [oneOff], rows: [{ id: oneOff, ...rate(5_000, '2026-10') }], apply: false };
    const byFee = await ok(await post(owner, body));
    expect(byFee.skipped.map((s) => s.reason)).toEqual(['one_off']);
    const withPhone = await ok(
      await post(owner, { ...body, cols: ['fee', 'per', 'from', 'phone'] }),
    );
    expect(withPhone.skipped.map((s) => s.reason)).toEqual(['same']);
    expect(withPhone.changed).toBe(0);
  });

  it('сценарий 7: у каждого своя сумма — «было → станет», рост долга, пропуски; «Применить» — с пометкой «массовое изменение», повтор ничего не меняет', async () => {
    const none = await contractor({}, null);
    const rated = await contractor();
    const same = await contractor();
    const archived = await contractor({ serviceStatus: 'archived' });
    const oneOff = await contractor({ kind: 'oneoff' }, null);
    const ids = [none, rated, same, archived, oneOff];
    const rows = [
      { id: none, ...rate(5_000, '2026-07') },
      { id: rated, ...rate(31_000, '2026-07') },
      { id: same, ...rate(30_000, '2026-07') },
      { id: archived, ...rate(5_000, '2026-10') },
      { id: oneOff, ...rate(5_000, '2026-10') },
    ];
    const body = { ids, rows, reason: 'По договорам' };
    const plan = await ok(await post(owner, { ...body, apply: false }));
    expect(plan).toMatchObject({ selected: 5, changed: 2, errors: [], applied: false });
    expect(plan.rows.map((r) => r.id)).toEqual([none, rated]);
    expect(plan.rows[0]).toMatchObject({
      lines: [{ k: 'tariff', amount: som(5_000), period: 'M', from: '2026-07', was: null }],
      debt: { before: 0, after: som(20_000) },
    });
    expect(plan.rows[1]).toMatchObject({
      lines: [
        {
          k: 'tariff',
          amount: som(31_000),
          from: '2026-07',
          was: { amount: som(30_000), period: 'M' },
        },
      ],
      debt: { before: som(120_000), after: som(124_000) },
    });
    expect(plan.money).toMatchObject({ grow: som(24_000), fall: 0, newDebt: 1, late: true });
    expect(plan.skipped.map((s) => [s.id, s.reason])).toEqual([
      [same, 'same'],
      [archived, 'archived'],
      [oneOff, 'one_off'],
    ]);
    expect(await tariffsOf(none)).toEqual([]);

    const done = await ok(await post(owner, { ...body, apply: true, check: plan.check }));
    expect(done).toMatchObject({ applied: true, changed: 2, rows: [], money: null });
    expect(await tariffsOf(none)).toEqual([
      { amount: som(5_000), period: 'M', from: '2026-07-01' },
    ]);
    expect(await tariffsOf(rated)).toEqual([
      { amount: som(31_000), period: 'M', from: '2026-07-01' },
    ]);
    const h = (await historyOf(none)).at(-1)!;
    expect(fields(h)).toEqual(['bulk', 'feeDebt', 'tariffAdded']);
    expect(h.reason).toBe('По договорам');
    expect((await historyOf(archived)).length).toBe(0);

    // Повтор: значения уже такие — ничего не меняется.
    const again = await ok(await post(owner, { ...body, apply: true }));
    expect(again.changed).toBe(0);
    expect(await tariffsOf(none)).toHaveLength(1);
  });

  it('неверные ячейки: месяц раньше допустимого, дата позже сегодня, оплата мешает дате начала — ничего не пишется', async () => {
    const a = await contractor({}, null);
    const b = await contractor();
    const [pay] = await f.t.admin.db
      .insert(schema.feePayments)
      .values({
        orgId: f.a.orgId,
        contractorId: b,
        amount: som(30_000),
        paidOn: '2026-07-20',
        toKind: 'owner',
      })
      .returning({ id: schema.feePayments.id });
    await f.t.admin.db
      .insert(schema.feeAllocations)
      .values({ orgId: f.a.orgId, paymentId: pay!.id, month: '2026-07-01', amount: som(30_000) });
    const body = {
      ids: [a, b],
      rows: [
        { id: a, ...rate(5_000, '2026-05'), contractDate: '2026-10-19' },
        { id: b, start: '2026-09-01', note: 'Новое' },
      ],
      reason: 'x',
    };
    for (const apply of [false, true]) {
      const r = await ok(await post(owner, { ...body, apply }));
      expect(r.applied).toBe(false);
      expect(r.errors).toEqual([
        { id: a, col: 'from', code: 'month_early', month: '2026-07' },
        { id: a, col: 'cdate', code: 'future' },
        { id: b, col: 'start', code: 'start_paid', month: '2026-07' },
      ]);
    }
    expect(await tariffsOf(a)).toEqual([]);
    expect((await contractorOf(b)).note).toBe('');
    // Без «Видеть плату» — только предел, без месяца оплаты.
    const seen = await ok(
      await post(acc, {
        ids: [b],
        rows: [{ id: b, start: '2026-09-01' }],
        reason: 'x',
        apply: false,
      }),
    );
    expect(seen.errors).toEqual([{ id: b, col: 'start', code: 'start_limit', month: '2026-07' }]);
    // Функция «Плата за обслуживание» выключена: и у владельца с «Видеть плату» — только предел, а в текущих
    // значениях платы нет.
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: { fee: false } })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    try {
      const off = await ok(
        await post(owner, {
          ids: [b],
          rows: [{ id: b, start: '2026-09-01' }],
          reason: 'x',
          apply: false,
        }),
      );
      expect(off.errors).toEqual([{ id: b, col: 'start', code: 'start_limit', month: '2026-07' }]);
      const res = await apiRequest(f.app, 'POST', '/api/contractors/bulk-fill/current', owner, {
        ids: [b],
      });
      expect(res.status, await res.clone().text()).toBe(200);
      expect(CpBulkFillCurrent.parse(await res.json()).rows[0]!.fee).toBeNull();
    } finally {
      await f.t.admin.db
        .update(schema.orgSettings)
        .set({ features: { fee: true } })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
    }
  });

  it('текстовые поля и день оплаты: «было → станет», запись одной правкой с пометкой; причина не нужна', async () => {
    const a = await contractor({ head: 'Иванов И.' });
    const r = await ok(
      await post(owner, {
        ids: [a],
        rows: [
          {
            id: a,
            phone: '+996555100200',
            head: 'Петров П.',
            contractNo: '7',
            contractDate: '2026-07-01',
            fday: 5,
          },
        ],
        apply: true,
      }),
    );
    expect(r).toMatchObject({ applied: true, changed: 1 });
    const c = await contractorOf(a);
    expect([c.phone, c.head, c.contractNo, c.contractDate, c.feeDay]).toEqual([
      '+996555100200',
      'Петров П.',
      '7',
      '2026-07-01',
      5,
    ]);
    expect(fields((await historyOf(a)).at(-1)!)).toEqual([
      'bulk',
      'contractDate',
      'contractNo',
      'feeDay',
      'head',
      'phone',
    ]);
    // Неверный телефон — 400 у поля, ничего не меняется.
    const bad = await post(owner, { ids: [a], rows: [{ id: a, phone: '+99655510' }], apply: true });
    expect(bad.status).toBe(400);
    expect(await failure(bad)).toMatchObject({
      code: 'invalid_phone',
      details: { field: 'phone', id: a },
    });
  });

  it('причина обязательна для ставки с прошлого месяца и даты начала', async () => {
    const a = await contractor({}, null);
    for (const row of [
      { id: a, ...rate(5_000, '2026-09') },
      { id: a, start: '2026-07-01' },
    ]) {
      const res = await post(owner, { ids: [a], rows: [row], apply: false });
      expect(res.status).toBe(400);
      expect(await failure(res)).toMatchObject({
        code: 'cp_params_reason',
        details: { field: 'reason' },
      });
    }
    // С будущего месяца — без причины.
    await ok(
      await post(owner, { ids: [a], rows: [{ id: a, ...rate(5_000, '2026-11') }], apply: false }),
    );
  });

  it('права столбцов, функция, область «Свои» и чужая организация', async () => {
    const id = await contractor();
    for (const row of [
      { id, ...rate(5_000, '2026-11') },
      { id, fday: 5 },
    ]) {
      const res = await post(acc, { ids: [id], rows: [row], apply: false });
      expect(res.status, JSON.stringify(row)).toBe(403);
      expect((await failure(res)).code).toBe('forbidden');
    }
    // Свои контрагенты — текстовые поля можно.
    await ok(await post(acc, { ids: [id], rows: [{ id, note: 'От бухгалтера' }], apply: true }));
    expect((await contractorOf(id)).note).toBe('От бухгалтера');
    // Чужой контрагент в области «Свои» — 404, ничего не меняется.
    const chiefs = await contractor({ responsibleEmployeeId: employee('chief-a') });
    const res = await post(acc, {
      ids: [id, chiefs],
      rows: [
        { id, note: 'x' },
        { id: chiefs, note: 'x' },
      ],
      apply: true,
    });
    expect(res.status).toBe(404);
    expect((await contractorOf(id)).note).toBe('От бухгалтера');
    // Чужая организация — 404.
    const alien = await post(ownerB, { ids: [id], rows: [{ id, note: 'x' }], apply: true });
    expect(alien.status).toBe(404);
    // Строка не выбранного контрагента — 400.
    const extra = await post(owner, { ids: [id], rows: [{ id: chiefs, note: 'x' }], apply: false });
    expect(extra.status).toBe(400);
    // «Плата за обслуживание» выключена — столбцы оплаты 403 `fee_off`, остальные можно.
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: { fee: false } })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    try {
      const off = await post(owner, { ids: [id], rows: [{ id, fday: 5 }], apply: true });
      expect(off.status).toBe(403);
      expect((await failure(off)).code).toBe('fee_off');
      await ok(await post(owner, { ids: [id], rows: [{ id, note: 'Без платы' }], apply: true }));
    } finally {
      await f.t.admin.db
        .update(schema.orgSettings)
        .set({ features: { fee: true } })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
    }
    expect((await contractorOf(id)).feeDay).toBe(15);
  });

  it('без права «Массово изменять параметры контрагентов» — 403 у обоих методов; столбец без своего права — 403 с недостающим правом; «Свои» у текущих значений — 404', async () => {
    const id = await contractor();
    const cur = (cookie: string, ids: string[]) =>
      apiRequest(f.app, 'POST', '/api/contractors/bulk-fill/current', cookie, { ids });
    expect((await cur(chief, [id])).status).toBe(403);
    const no = await post(chief, { ids: [id], rows: [{ id, note: 'x' }], apply: true });
    expect(no.status).toBe(403);
    expect((await contractorOf(id)).note).toBe('');
    // Чужой контрагент в области «Свои» — 404 и у текущих значений.
    const chiefs = await contractor({ responsibleEmployeeId: employee('chief-a') });
    expect((await cur(acc, [id, chiefs])).status).toBe(404);
    // «Видеть плату» без «Менять журнал тарифов»: ставка — 403 с недостающим правом, день оплаты — можно.
    const role = f.templateRole(f.a, 'acc');
    const grant = (permissionId: 'fee') =>
      f.t.admin.db
        .insert(schema.rolePermissions)
        .values({ orgId: f.a.orgId, roleId: role, permissionId });
    const revoke = (permissionId: 'fee' | 'createCp') =>
      f.t.admin.db
        .delete(schema.rolePermissions)
        .where(
          and(
            eq(schema.rolePermissions.roleId, role),
            eq(schema.rolePermissions.permissionId, permissionId),
          ),
        );
    await grant('fee');
    try {
      const tariff = await post(acc, {
        ids: [id],
        rows: [{ id, ...rate(5_000, '2026-11') }],
        apply: false,
      });
      expect(tariff.status).toBe(403);
      expect(await failure(tariff)).toMatchObject({
        code: 'forbidden',
        details: { param: 'fee', missing: ['tariff'] },
      });
      await ok(await post(acc, { ids: [id], rows: [{ id, fday: 5 }], apply: false }));
    } finally {
      await revoke('fee');
    }
    // Без «Создавать и изменять контрагентов» — текст и дата начала 403.
    await revoke('createCp');
    try {
      for (const row of [
        { id, note: 'x' },
        { id, start: '2026-07-01' },
      ]) {
        const res = await post(acc, { ids: [id], rows: [row], reason: 'Договор', apply: false });
        expect(res.status, JSON.stringify(row)).toBe(403);
        expect((await failure(res)).details).toMatchObject({ missing: ['createCp'] });
      }
    } finally {
      await f.t.admin.db
        .insert(schema.rolePermissions)
        .values({ orgId: f.a.orgId, roleId: role, permissionId: 'createCp' });
    }
    expect((await contractorOf(id)).note).toBe('');
  });

  it('неверный запрос — 400: пустой и повторный выбор, больше 500, повтор строки, день оплаты 29, месяц и знак NUL в причине', async () => {
    const id = await contractor();
    const many = Array.from({ length: CP_FILL_MAX + 1 }, () => randomUUID());
    for (const body of [
      { ids: [], rows: [], apply: false },
      { ids: [id, id], rows: [], apply: false },
      { ids: many, rows: [], apply: false },
      {
        ids: [id],
        rows: [
          { id, note: 'a' },
          { id, note: 'b' },
        ],
        apply: false,
      },
      { ids: [id], rows: [{ id, fday: 29 }], apply: false },
      {
        ids: [id],
        rows: [{ id, fee: { amount: 100, period: 'M', from: '2026-13' } }],
        apply: false,
      },
      { ids: [id], rows: [{ id, note: 'a' }], reason: 'до\u0000говор', apply: true },
    ]) {
      const res = await post(owner, body);
      expect(res.status, JSON.stringify(body).slice(0, 120)).toBe(400);
    }
    for (const ids of [[], many]) {
      const res = await apiRequest(f.app, 'POST', '/api/contractors/bulk-fill/current', owner, {
        ids,
      });
      expect(res.status).toBe(400);
    }
    expect((await contractorOf(id)).note).toBe('');
  });

  it('дата начала раньше и галочка «до заведения»: запись с причиной и пометкой, досчитанное со сроком; без «Видеть плату» — без долга и «Денег»', async () => {
    // Заведён 05.10.2026, начало 10.07.2026: июль — сентябрь начисляются только с галочкой.
    const late = await contractor({ createdAt: new Date('2026-10-05T10:00:00+06:00') }, null);
    const early = await post(owner, {
      ids: [late],
      rows: [{ id: late, ...rate(5_000, '2026-08') }],
      reason: 'Договор',
      apply: false,
    });
    expect((await ok(early)).errors).toMatchObject([
      { id: late, col: 'from', code: 'month_early' },
    ]);
    const body = {
      ids: [late],
      rows: [{ id: late, ...rate(5_000, '2026-08') }],
      fromStart: true,
      reason: 'Договор',
    };
    const plan = await ok(await post(owner, { ...body, apply: false }));
    expect(plan.rows[0]).toMatchObject({
      lines: [{ k: 'tariff', from: '2026-08', was: null }],
      debt: { before: 0, after: som(15_000) },
    });
    await ok(await post(owner, { ...body, apply: true, check: plan.check }));
    expect((await contractorOf(late)).feeFromStart).toBe(true);
    const h = (await historyOf(late)).at(-1)!;
    expect(fields(h)).toEqual(['bulk', 'feeDebt', 'feeFromStart', 'tariffAdded']);
    expect(h.reason).toBe('Договор');
    const lateRows = await f.t.admin.db
      .select()
      .from(schema.contractorFeeLate)
      .where(eq(schema.contractorFeeLate.contractorId, late));
    expect(lateRows.length).toBeGreaterThan(0);

    // Дата начала раньше: бухгалтер (без «Видеть плату») — строка без долга, «Деньги» нет.
    const a = await contractor();
    const start = { ids: [a], rows: [{ id: a, start: '2026-07-01' }], reason: 'По договору' };
    const seen = await ok(await post(acc, { ...start, apply: false }));
    expect(seen.rows[0]!.debt).toBeUndefined();
    expect(seen.money).toBeNull();
    const withFee = await ok(await post(owner, { ...start, apply: false }));
    expect(withFee.rows[0]!.debt).toBeDefined();
    await ok(await post(acc, { ...start, apply: true, check: seen.check }));
    expect((await contractorOf(a)).startDate).toBe('2026-07-01');
    const hs = (await historyOf(a)).at(-1)!;
    expect(fields(hs)).toEqual(expect.arrayContaining(['bulk', 'startDate']));
  });

  it('«данные изменились»: у «Применить» другой отпечаток — ничего не пишет, шаг заново', async () => {
    const id = await contractor();
    const body = { ids: [id], rows: [{ id, ...rate(32_000, '2026-09') }], reason: 'Договор' };
    const seen = await ok(await post(owner, { ...body, apply: false }));
    // Пока окно было открыто, контрагента переименовали.
    await f.t.admin.db
      .update(schema.contractors)
      .set({ name: 'ОсОО «Новое имя»' })
      .where(eq(schema.contractors.id, id));
    const stale = await ok(await post(owner, { ...body, apply: true, check: seen.check }));
    expect(stale).toMatchObject({ applied: false, stale: true, changed: 1 });
    expect((await tariffsOf(id)).map((r) => r.amount)).toEqual([som(30_000)]);
    const done = await ok(await post(owner, { ...body, apply: true, check: stale.check }));
    expect(done).toMatchObject({ applied: true, changed: 1 });
    expect((await tariffsOf(id)).map((r) => r.amount)).toEqual([som(30_000), som(32_000)]);
  });
});
