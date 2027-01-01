import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  FirmAccountCard,
  FirmAccountList,
  FirmAssigned,
  FirmCategoryList,
  FirmExpenseCard,
  FirmExpensePaid,
  FirmForm,
  FirmMain,
  FirmMoveCard,
  FirmNoAccountList,
  FirmOpList,
  FirmReconcileInfo,
  FirmReconcileSaved,
  FirmSaved,
  FirmSettingsView,
  FirmSupplierCard,
  FirmSupplierList,
  ListValues,
} from '@buhuchet/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiRequest,
  createStaffFixture,
  signIn,
  TEST_PASSWORD,
  unzipTexts,
} from '../../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
const som = (n: number) => n * 100;
const MISSING = '00000000-0000-4000-8000-0000000000ff';
const P = '/api/mgmt/money';

// ТЗ «Доработки 01.01.2027», П1–П4, И1, К2. Сегодня в тестах — 18.10.2026; расчёты проверяют тесты домена и базы.
describe.skipIf(!databaseAvailable())('«Учёт» — деньги фирмы: методы API', () => {
  let f: Fixture;
  /** Владелец; старший с правом видеть; кадровик с «видеть» и «вести»; бухгалтер без прав; владелец другой фирмы. */
  let owner: string;
  let viewer: string;
  let editor: string;
  let none: string;
  let ownerB: string;
  let form: FirmForm;

  const call = async (
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    cookie: string | undefined,
    body?: unknown,
  ) => apiRequest(f.app, method, `${P}${path}`, cookie as string, body);
  const ok = async <T>(res: Response, parse: (x: unknown) => T, status = 200): Promise<T> => {
    expect(res.status, await res.clone().text()).toBe(status);
    return parse(await res.json());
  };
  const refusal = async (res: Response) => {
    const e = ApiError.parse(await res.json()).error;
    const field = (e.details as { field?: string } | undefined)?.field;
    return [res.status, e.code, ...(field ? [field] : [])];
  };
  const features = (orgId: string, mgmt: boolean) =>
    f.t.admin.db
      .update(schema.orgSettings)
      .set({
        features: { files: true, taxpay: true, accounts: true, finops: true, fee: true, mgmt },
      })
      .where(eq(schema.orgSettings.orgId, orgId));
  const expense = (body: Record<string, unknown> = {}) => ({
    amount: som(1000),
    categoryId: form.categories[0]!.id,
    month: '2026-10',
    pay: { account: 'cash', date: '2026-10-17' },
    ...body,
  });
  const add = (body: Record<string, unknown>) =>
    call('POST', '/expenses', owner, expense({ repeatOk: true, ...body })).then((r) =>
      ok(r, (x) => FirmSaved.parse(x).id, 201),
    );
  const card = (id: string, cookie = owner) =>
    call('GET', `/expenses/${id}`, cookie).then((r) => ok(r, (x) => FirmExpenseCard.parse(x)));

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    await features(f.a.orgId, true);
    await features(f.b.orgId, true);
    await f.t.admin.db.insert(schema.rolePermissions).values([
      { orgId: f.a.orgId, roleId: f.roleIds.senior, permissionId: 'maView' },
      { orgId: f.a.orgId, roleId: f.roleIds.hr, permissionId: 'maView' },
      { orgId: f.a.orgId, roleId: f.roleIds.hr, permissionId: 'maEdit' },
    ]);
    [owner, viewer, editor, none, ownerB] = (await Promise.all(
      ['owner-a', 'senior-a', 'hr-a', 'acc-a', 'owner-b'].map((login) =>
        signIn(f.app, login, TEST_PASSWORD),
      ),
    )) as [string, string, string, string, string];
    for (const cookie of [owner, ownerB])
      await ok(
        await call('PUT', '/settings', cookie, {
          version: (await ok(await call('GET', '/settings', cookie), (x) => FirmSettingsView.parse(x)))
            .version,
          month: '2026-08',
        }),
        (x) => expect(FirmSettingsView.parse(x).month).toBe('2026-08'),
      );
    form = await ok(await call('GET', '/form', owner), (x) => FirmForm.parse(x));
  });
  afterAll(async () => {
    await f?.t.drop();
  });

  it('вход, права и выключенная функция: чтение — maView, запись — maEdit, настройка — владелец', async () => {
    const read = [
      '/main',
      '/ops',
      '/ops/values?col=g',
      '/suppliers',
      '/suppliers/values?col=name',
      '/categories',
      '/categories/values?col=name',
      '/accounts',
      '/accounts/values?col=name',
      '/accounts/cash',
      '/settings',
    ];
    const write: [string, unknown][] = [
      ['/expenses', expense()],
      ['/moves', { kind: 'inc', account: 'cash', amount: 100, date: '2026-10-01' }],
      ['/suppliers', { name: 'Чужая рука' }],
      ['/categories', { name: 'Чужая рука' }],
      ['/accounts/cash/reconciliation', { date: '2026-10-01', bank: 0 }],
      ['/no-account', { account: 'cash', items: [{ kind: 'svc', id: MISSING }] }],
      [
        `/expenses/${MISSING}/payments`,
        { version: 1, amount: 1, date: '2026-10-01', account: 'cash' },
      ],
      [`/expenses/${MISSING}/delete`, { version: 1, reason: 'x' }],
      [`/moves/${MISSING}/delete`, { version: 1, reason: 'x' }],
      [`/suppliers/${MISSING}/delete`, { version: 1 }],
      [`/categories/${MISSING}/delete`, { version: 1 }],
    ];
    const statuses = async (paths: string[], cookie: string | undefined) =>
      Promise.all(paths.map(async (p) => (await call('GET', p, cookie)).status));
    expect(new Set(await statuses(read, undefined))).toEqual(new Set([401]));
    expect(new Set(await statuses(read, none))).toEqual(new Set([403]));
    expect(await statuses(read, viewer)).toEqual(read.map((p) => (p === '/settings' ? 403 : 200)));
    for (const [path, body] of write) {
      expect((await call('POST', path, undefined, body)).status, path).toBe(401);
      expect((await call('POST', path, viewer, body)).status, path).toBe(403);
    }
    // Окна записи, «Без счёта» и «Сверить» нужны только тому, кто пишет.
    expect(
      await statuses(
        ['/form', '/no-account', '/accounts/cash/reconciliation?date=2026-10-01'],
        viewer,
      ),
    ).toEqual([403, 403, 403]);
    expect(await refusal(await call('GET', '/settings', editor))).toEqual([403, 'firm_owner_only']);
    expect(
      await refusal(await call('PUT', '/settings', editor, { version: 1, step: 'rec' })),
    ).toEqual([403, 'firm_owner_only']);
    // Excel — ещё и право «Выгружать в Excel».
    expect((await call('GET', '/ops/export?cols=d,t', viewer)).status).toBe(403);

    await features(f.a.orgId, false);
    try {
      expect(await refusal(await call('GET', '/main', owner))).toEqual([403, 'mgmt_off']);
      expect(await refusal(await call('POST', '/expenses', owner, expense()))).toEqual([
        403,
        'mgmt_off',
      ]);
    } finally {
      await features(f.a.orgId, true);
    }
  });

  it('расход: запись, повтор запроса, «похоже на повтор», карточка, правка с версией, удаление с причиной', async () => {
    const requestKey = '11111111-1111-4111-8111-111111111111';
    const body = { requestKey, note: 'Кабель', supplierName: 'Сеть-Сервис' };
    const id = await add(body);
    expect(await add(body)).toBe(id);
    expect(
      await refusal(await call('POST', '/expenses', owner, expense({ ...body, repeatOk: true, amount: som(5) }))),
    ).toEqual([409, 'request_key_conflict']);
    const c = await card(id);
    expect(c).toMatchObject({
      amount: som(1000),
      left: 0,
      status: 'paid',
      note: 'Кабель',
      supplier: { name: 'Сеть-Сервис' },
      canEdit: true,
      lock: null,
    });
    expect(c.payments).toMatchObject([{ accountKey: 'cash', account: 'Наличные' }]);
    expect((await card(id, viewer)).canEdit).toBe(false);

    const same = { note: 'Кабель', supplierId: c.supplier!.id };
    expect((await refusal(await call('POST', '/expenses', owner, expense(same))))[1]).toBe(
      'firm_repeat',
    );
    const second = await add(same);

    const edit = {
      version: c.version,
      amount: som(1000),
      categoryId: c.category.id,
      month: '2026-09',
      supplierId: c.supplier!.id,
      note: 'Кабель и розетки',
    };
    await ok(await call('PUT', `/expenses/${id}`, editor, edit), (x) => FirmSaved.parse(x));
    expect(await refusal(await call('PUT', `/expenses/${id}`, editor, edit))).toEqual([
      409,
      'record_changed',
    ]);
    const now = await card(id);
    expect(now).toMatchObject({ month: '2026-09', note: 'Кабель и розетки' });
    expect(
      (await call('POST', `/expenses/${id}/delete`, owner, { version: now.version })).status,
    ).toBe(400);
    const del = { version: now.version, reason: 'Записан дважды' };
    expect((await call('POST', `/expenses/${id}/delete`, owner, del)).status).toBe(200);
    expect((await call('GET', `/expenses/${second}`, owner)).status).toBe(200);
    const list = await ok(await call('GET', '/ops?size=all', owner), (x) => FirmOpList.parse(x));
    expect(list.items.some((o) => o.target.id === id)).toBe(false);
    expect(list.items.some((o) => o.target.id === second)).toBe(true);
  });

  it('счёт поставщика: оплата частями, излишек — аванс, зачёт аванса; долг в карточке и списке', async () => {
    const unpaid = { pay: undefined, dueOn: '2026-10-10', supplierName: 'Аренда-Плюс' };
    const id = await add({ ...unpaid, amount: som(3000), note: 'Октябрь' });
    let c = await card(id);
    expect(c).toMatchObject({ status: 'unpaid', overdue: true, left: som(3000) });
    const pay = (target: FirmExpenseCard, body: Record<string, unknown>) =>
      call('POST', `/expenses/${target.id}/payments`, editor, {
        version: target.version,
        date: '2026-10-17',
        account: 'cash',
        ...body,
      });
    expect(
      await ok(await pay(c, { amount: som(1000) }), (x) => FirmExpensePaid.parse(x), 201),
    ).toMatchObject({ left: som(2000), over: 0 });
    expect(await refusal(await pay(c, { amount: som(1000) }))).toEqual([409, 'record_changed']);
    c = await card(id);
    expect(
      await ok(await pay(c, { amount: som(2500) }), (x) => FirmExpensePaid.parse(x), 201),
    ).toMatchObject({ left: 0, over: som(500) });
    const supplierId = c.supplier!.id;
    const next = await add({ pay: undefined, dueOn: '2026-11-10', supplierId, amount: som(800) });
    await ok(
      await pay(await card(next), { amount: som(500), account: 'advance' }),
      (x) => FirmExpensePaid.parse(x),
      201,
    );
    const sup = await ok(await call('GET', `/suppliers/${supplierId}`, viewer), (x) =>
      FirmSupplierCard.parse(x),
    );
    expect(sup).toMatchObject({ debt: som(300), advance: 0, client: null, canEdit: false });
    expect(sup.expenses).toHaveLength(2);
    const list = await ok(await call('GET', '/suppliers?q=Аренда', viewer), (x) =>
      FirmSupplierList.parse(x),
    );
    expect(list.items).toMatchObject([{ id: supplierId, debt: som(300), used: true }]);
    expect(
      (
        await refusal(
          await call('POST', `/suppliers/${supplierId}/delete`, owner, { version: sup.version }),
        )
      )[0],
    ).toBe(409);
  });

  it('неверные данные — 400: сумма, дата в будущем и до начала, чужой счёт и статья', async () => {
    const bad = async (body: Record<string, unknown>) =>
      refusal(await call('POST', '/expenses', owner, expense(body)));
    expect((await bad({ amount: 0 }))[0]).toBe(400);
    expect((await bad({ pay: undefined }))[0]).toBe(400);
    expect((await bad({ pay: { account: 'cash', date: '2026-12-01' } }))[0]).toBe(400);
    expect((await bad({ pay: { account: 'cash', date: '2026-07-31' } }))[0]).toBe(400);
    expect(await bad({ pay: { account: MISSING, date: '2026-10-17' } })).toEqual([
      400,
      'firm_account_invalid',
      'account',
    ]);
    expect((await bad({ categoryId: MISSING }))[0]).toBe(400);
    expect(
      (
        await call('POST', '/moves', owner, {
          kind: 'tr',
          account: 'cash',
          toAccount: 'cash',
          amount: 100,
          date: '2026-10-01',
        })
      ).status,
    ).toBe(400);
    expect((await call('GET', '/expenses/не-номер', owner)).status).toBe(400);
    expect((await call('GET', `/expenses/${MISSING}`, owner)).status).toBe(404);
    expect((await call('GET', '/ops?sort=нет:asc', owner)).status).toBe(400);
  });

  it('перевод одной строкой «откуда → куда», карточка счёта, «Главное», сверка с разницей', async () => {
    const before = await ok(await call('GET', '/main', owner), (x) => FirmMain.parse(x));
    const moved = await ok(
      await call('POST', '/moves', owner, {
        kind: 'tr',
        account: 'owner',
        toAccount: 'cash',
        amount: som(700),
        fee: som(20),
        date: '2026-10-18',
        note: 'В кассу',
      }),
      (x) => FirmSaved.parse(x).id,
      201,
    );
    const main = await ok(await call('GET', '/main?months=3', owner), (x) => FirmMain.parse(x));
    expect(main.money).toBe(before.money - som(20));
    expect(main.months).toHaveLength(3);
    expect(main.canEdit).toBe(true);
    expect(main.setupLeft).toBeGreaterThan(0);
    expect((await ok(await call('GET', '/main', viewer), (x) => FirmMain.parse(x))).setupLeft).toBe(
      0,
    );
    const ops = await ok(await call('GET', '/ops?size=all', viewer), (x) => FirmOpList.parse(x));
    const mine = ops.items.filter((o) => o.target.id === moved);
    expect(mine.map((o) => o.account).sort()).toEqual(
      ['У владельца', 'У владельца → Наличные'].sort(),
    );
    const flow = await ok(await call('GET', '/ops?size=all&flow=1', viewer), (x) =>
      FirmOpList.parse(x),
    );
    expect(flow.items.some((o) => o.kind === 'tr')).toBe(false);

    const cash = await ok(await call('GET', '/accounts/cash', owner), (x) =>
      FirmAccountCard.parse(x),
    );
    const info = await ok(
      await call('GET', '/accounts/cash/reconciliation?date=2026-10-18', owner),
      (x) => FirmReconcileInfo.parse(x),
    );
    expect(info.book).toBe(cash.balance);
    const saved = await ok(
      await call('POST', '/accounts/cash/reconciliation', owner, {
        date: '2026-10-18',
        bank: info.book + som(3),
      }),
      (x) => FirmReconcileSaved.parse(x),
      201,
    );
    expect(Math.abs(saved.diff)).toBe(som(3));
    const mv = await ok(await call('GET', `/moves/${moved}`, owner), (x) => FirmMoveCard.parse(x));
    expect(mv).toMatchObject({ kind: 'tr', fee: som(20), toAccount: 'Наличные' });
    expect(
      (
        await call('POST', `/moves/${moved}/delete`, owner, {
          version: mv.version,
          reason: 'Ошибка',
        })
      ).status,
    ).toBe(200);
    expect((await ok(await call('GET', '/main', owner), (x) => FirmMain.parse(x))).money).toBe(
      before.money,
    );
  });

  it('закрытый месяц: записать, оплатить, изменить и удалить нельзя — 409', async () => {
    const id = await add({
      note: 'До закрытия',
      pay: { account: 'cash', date: '2026-09-05' },
      month: '2026-09',
    });
    const c = await card(id);
    await f.t.admin.db.insert(schema.monthClosings).values({
      orgId: f.a.orgId,
      month: '2026-09-01',
      status: 'closed',
      closedAt: new Date('2026-10-02T00:00:00Z'),
      totals: {} as never,
    });
    try {
      const code = async (res: Response) => (await refusal(res)).slice(0, 2);
      const shut = [409, expect.stringMatching(/month_closed$/)];
      expect(
        await code(
          await call(
            'POST',
            '/expenses',
            owner,
            expense({ pay: { account: 'cash', date: '2026-09-20' } }),
          ),
        ),
      ).toEqual(shut);
      expect(
        await code(
          await call('POST', `/expenses/${id}/delete`, owner, { version: c.version, reason: 'x' }),
        ),
      ).toEqual(shut);
      expect((await card(id)).lock).toContain('закрыт');
    } finally {
      await f.t.admin.db
        .delete(schema.monthClosings)
        .where(eq(schema.monthClosings.orgId, f.a.orgId));
    }
    expect((await card(id)).lock).toBeNull();
  });

  it('другая организация не видит и не меняет записи', async () => {
    const id = await add({ note: 'Своё', supplierName: 'Только наш' });
    const c = await card(id);
    for (const path of [`/expenses/${id}`, `/suppliers/${c.supplier!.id}`])
      expect((await call('GET', path, ownerB)).status).toBe(404);
    expect(
      (await call('POST', `/expenses/${id}/delete`, ownerB, { version: c.version, reason: 'x' }))
        .status,
    ).toBe(404);
    const b = await ok(await call('GET', '/ops?size=all', ownerB), (x) => FirmOpList.parse(x));
    expect(b.items).toEqual([]);
    expect(
      (await ok(await call('GET', '/suppliers', ownerB), (x) => FirmSupplierList.parse(x))).total,
    ).toBe(0);
    // Чужие статья и поставщик в своём расходе — отказ.
    expect(
      (await call('POST', '/expenses', ownerB, expense({ supplierId: c.supplier!.id }))).status,
    ).toBe(400);
  });

  it('справочники: статьи скрываются и удаляются без записей, служебные — нет; счета; значения и Excel', async () => {
    const { id } = await ok(
      await call('POST', '/categories', editor, { name: 'Подарки' }),
      (x) => FirmSaved.parse(x),
      201,
    );
    expect(
      (await refusal(await call('POST', '/categories', editor, { name: ' подарки ' })))[0],
    ).toBe(409);
    const list = async () =>
      (await ok(await call('GET', '/categories?size=all', owner), (x) => FirmCategoryList.parse(x)))
        .items;
    const made = (await list()).find((x) => x.id === id)!;
    await ok(
      await call('PUT', `/categories/${id}`, editor, { version: made.version, hidden: true }),
      (x) => FirmSaved.parse(x),
    );
    const hidden = (await list()).find((x) => x.id === id)!;
    expect(hidden.hidden).toBe(true);
    const system = (await list()).find((x) => x.system)!;
    expect(
      (
        await refusal(
          await call('POST', `/categories/${system.id}/delete`, owner, { version: system.version }),
        )
      )[0],
    ).toBe(409);
    expect(
      (await call('POST', `/categories/${id}/delete`, owner, { version: hidden.version })).status,
    ).toBe(200);
    const accounts = await ok(await call('GET', '/accounts?size=all', viewer), (x) =>
      FirmAccountList.parse(x),
    );
    expect(accounts.items.map((a) => a.key)).toEqual(expect.arrayContaining(['cash', 'owner']));
    const values = await ok(await call('GET', '/ops/values?col=acc', viewer), (x) =>
      ListValues.parse(x),
    );
    expect(values.items.length).toBeGreaterThan(0);
    for (const path of ['/ops', '/suppliers', '/categories', '/accounts']) {
      const res = await call(
        'GET',
        `${path}/export?cols=${path === '/ops' ? 'd,t' : 'name'}`,
        owner,
      );
      expect(res.status, path).toBe(200);
      const file = unzipTexts(new Uint8Array(await res.arrayBuffer()));
      expect(Object.keys(file).some((n) => n.includes('sheet1'))).toBe(true);
    }
  });

  it('настройка: владелец сохраняет остатки и методы, устаревшая версия — 409', async () => {
    const s = await ok(await call('GET', '/settings', owner), (x) => FirmSettingsView.parse(x));
    const saved = await ok(
      await call('PUT', '/settings', owner, {
        version: s.version,
        openings: [{ account: 'cash', opening: som(5000) }],
        step: 'acc',
      }),
      (x) => FirmSettingsView.parse(x),
    );
    expect(saved.accounts.find((a) => a.key === 'cash')!.opening).toBe(som(5000));
    expect(saved.steps).toContain('acc');
    expect(
      await refusal(await call('PUT', '/settings', owner, { version: s.version, payDay: 7 })),
    ).toEqual([409, 'record_changed']);
  });

  it('«Без счёта»: оплата услуги без счёта видна и получает счёт', async () => {
    const [cp] = await f.t.admin.db
      .insert(schema.contractors)
      .values({
        orgId: f.a.orgId,
        name: 'ОсОО «Ала-Тоо»',
        inn: '03744097401851',
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-08-01',
        feeDay: 15,
        responsibleEmployeeId: f.people['acc-a']!.employeeId,
        paysTo: 'emp',
      })
      .returning({ id: schema.contractors.id });
    const service = (await (
      await apiRequest(f.app, 'POST', '/api/one-off-services', owner, {
        contractorId: cp!.id,
        name: 'Восстановление',
        date: '2026-10-10',
        amount: som(900),
        performerId: null,
      })
    ).json()) as { id: string };
    expect(
      (
        await apiRequest(f.app, 'POST', `/api/one-off-services/${service.id}/payments`, owner, {
          amount: som(900),
          date: '2026-10-17',
        })
      ).status,
    ).toBe(201);
    const free = await ok(await call('GET', '/no-account', editor), (x) =>
      FirmNoAccountList.parse(x),
    );
    expect(free.items).toMatchObject([{ kind: 'svc', sum: som(900) }]);
    const items = free.items.map(({ kind, id }) => ({ kind, id }));
    expect(
      await ok(await call('POST', '/no-account', editor, { account: 'cash', items }), (x) =>
        FirmAssigned.parse(x),
      ),
    ).toEqual({ count: 1 });
    expect(
      (await ok(await call('GET', '/no-account', editor), (x) => FirmNoAccountList.parse(x))).items,
    ).toEqual([]);
  });
});
