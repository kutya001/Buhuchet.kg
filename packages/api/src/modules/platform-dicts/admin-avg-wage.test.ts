import {
  databaseAvailable,
  seedAllPlatformDictionaries,
  seedIpSelfDictionary,
} from '@buhuchet/db/testing';
import { ioTsv, UI_TEXTS } from '@buhuchet/domain';
import {
  AdminAvgWages,
  AdminDictHistory,
  AdminDictImportApplied,
  AdminDictImportPreview,
  AdminDictIoFile,
  ApiError,
  AvgWageSaved,
  IpSelfRateSaved,
} from '@buhuchet/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_ORIGIN, TEST_PASSWORD } from '../../testing';

// Админка → «Справочники платформы» → «Среднемесячная зарплата» (доработки 04.12.2026, П5; прототип v192
// admin/avg-wage.js): права, проверка полей, версии, «та же дата с общим УГНС», ставки, последнюю ставку
// не удалить, история вкладки, Excel с откатом загрузки.

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

const title = (key: keyof typeof UI_TEXTS) => UI_TEXTS[key].ru;

describe.skipIf(!databaseAvailable())('Админка → «Среднемесячная зарплата»', () => {
  let f: Fixture;
  let admin: string;
  let owner: string;

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    await seedIpSelfDictionary(f.t.admin.db);
    [admin, owner] = await Promise.all([
      signIn(f.app, 'platform-admin', TEST_PASSWORD),
      signIn(f.app, 'owner-a', TEST_PASSWORD),
    ]);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  const P = '/api/admin/avg-wages';
  const R = '/api/admin/ip-self-rates';
  const IO = '/api/admin/platform-dicts-io';
  const get = (path: string, cookie = admin) => apiRequest(f.app, 'GET', path, cookie);
  const send = (method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, cookie = admin) =>
    apiRequest(f.app, method, path, cookie, body);
  const errorOf = async (res: Response) => ApiError.parse(await res.json()).error;
  const tab = async () => {
    const res = await get(P);
    expect(res.status, await res.clone().text()).toBe(200);
    return AdminAvgWages.parse(await res.json());
  };
  const form = (over: Record<string, unknown> = {}) => ({
    place: 'Тестовый город',
    region: 'Тестовая обл.',
    offices: ['ugns-osh-alai'],
    from: '2030-01-01',
    amount: 3_000_000,
    source: 'ГНС',
    note: '',
    verify: false,
    active: true,
    ...over,
  });
  const rateForm = (over: Record<string, unknown> = {}) => ({
    from: '2031-01-01',
    rate: 6.5,
    basis: 'ст. 6 п. 1',
    note: '',
    verify: false,
    ...over,
  });
  const upload = (path: string, text: string) =>
    f.app.request(path, {
      method: 'POST',
      headers: { origin: TEST_ORIGIN, cookie: admin, 'content-type': 'text/plain; charset=utf-8' },
      body: text,
    });
  const preview = async (text: string) => {
    const res = await upload(`${IO}/smz/preview`, text);
    expect(res.status, await res.clone().text()).toBe(200);
    return AdminDictImportPreview.parse(await res.json());
  };

  it('только администратор платформы: сотруднику организации — 403, без входа — 401; ничего не меняется', async () => {
    const before = await tab();
    for (const [method, path, body] of [
      ['GET', P, undefined],
      ['GET', `${P}/history`, undefined],
      ['POST', P, form()],
      ['PUT', `${P}/smz-bishkek`, { ...form(), version: 1 }],
      ['DELETE', `${P}/smz-bishkek?version=1`, undefined],
      ['POST', R, rateForm()],
      ['PUT', `${R}/ip-self`, { ...rateForm(), version: 1 }],
      ['DELETE', `${R}/ip-self?version=1`, undefined],
    ] as const) {
      const res = await apiRequest(f.app, method, path, owner, body);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect((await apiRequest(f.app, method, path, '', body)).status).toBe(401);
    }
    const after = await tab();
    expect(after.items).toEqual(before.items);
    expect(after.rates).toEqual(before.rates);
  });

  it('вкладка: записи, ставка 6 %, УГНС для окна, предупреждения и «сегодня»', async () => {
    const t = await tab();
    // Число записей — сколько положило наполнение (refDB.json меняет `pnpm spec:sync`, № 43).
    const [seeded] = await f.t.admin.db.execute<{ n: number }>(
      sql`select count(*)::int as n from public.avg_wages`,
    );
    expect(seeded!.n).toBeGreaterThan(0);
    expect(t.items).toHaveLength(seeded!.n);
    expect(t.items.find((x) => x.key === 'smz-bishkek')).toMatchObject({
      place: 'г. Бишкек',
      from: '2026-01-01',
      amount: 2_882_900,
      ips: 0,
    });
    expect(t.rates).toEqual([expect.objectContaining({ key: 'ip-self', rate: 6 })]);
    expect(t.offices.some((o) => o.code === 'ugns-bishkek-lenin')).toBe(true);
    // Сегодня в тестах — 18.10.2026: до 1 ноября записи на новый год не ищутся.
    expect(t.warnings).toEqual({ empty: 0, nextYear: null });
  });

  it('запись: новая, неверные поля — 400 smz_invalid, та же дата с общим УГНС — dup с названием; правка по версии', async () => {
    const res = await send('POST', P, form());
    expect(res.status, await res.clone().text()).toBe(200);
    const { item } = AvgWageSaved.parse(await res.json());
    expect(item).toMatchObject({ place: 'Тестовый город', version: 1, ips: 0 });
    expect(item.key).toMatch(/^smz-/);

    for (const [body, details] of [
      [form({ place: ' ' }), { field: 'place', problem: 'required' }],
      [form({ from: '2030-02-30' }), { field: 'from', problem: 'date' }],
      [form({ amount: 150, from: '2032-01-01' }), { field: 'amount', problem: 'amount' }],
      [form({ offices: ['ugns-nope'] }), { field: 'offices', problem: 'office' }],
      [form({ place: `Ош${String.fromCharCode(0x202e)}` }), { field: 'place', problem: 'chars' }],
      [
        form({ offices: ['ugns-osh-alai', 'ugns-osh-aravan'] }),
        { field: 'from', problem: 'dup', place: 'Тестовый город' },
      ],
    ] as const) {
      const bad = await send('POST', P, body);
      expect(bad.status).toBe(400);
      expect(await errorOf(bad)).toMatchObject({ code: 'smz_invalid', details });
    }

    const upd = await send('PUT', `${P}/${item.key}`, {
      ...form({ amount: null, verify: true }),
      version: 1,
    });
    expect(upd.status, await upd.clone().text()).toBe(200);
    expect(AvgWageSaved.parse(await upd.json()).item).toMatchObject({ amount: null, version: 2 });
    const stale = await send('PUT', `${P}/${item.key}`, { ...form(), version: 1 });
    expect(stale.status).toBe(409);
    expect((await errorOf(stale)).code).toBe('record_changed');
    expect((await send('PUT', `${P}/smz-nope`, { ...form(), version: 1 })).status).toBe(404);
    // Действующая запись без суммы — предупреждение вкладки.
    expect((await tab()).warnings.empty).toBe(1);

    expect((await send('DELETE', `${P}/${item.key}?version=1`)).status).toBe(409);
    expect((await send('DELETE', `${P}/${item.key}?version=2`)).status).toBe(204);
    expect((await send('DELETE', `${P}/${item.key}?version=2`)).status).toBe(404);

    const history = AdminDictHistory.parse(await (await get(`${P}/history`)).json());
    expect(history.items.filter((h) => h.code === item.key).map((h) => h.action)).toEqual([
      'delete',
      'update',
      'create',
    ]);
  });

  it('ставка: одна на дату (rate_dup), от 0 до 100, правка по версии, последнюю не удалить — 409 smz_rate_last', async () => {
    const dup = await send('POST', R, rateForm({ from: '2026-01-01' }));
    expect(dup.status).toBe(400);
    expect(await errorOf(dup)).toMatchObject({
      code: 'smz_invalid',
      details: { field: 'from', problem: 'rate_dup' },
    });
    const wrong = await send('POST', R, rateForm({ rate: 120 }));
    expect(await errorOf(wrong)).toMatchObject({ details: { field: 'rate', problem: 'rate' } });

    const res = await send('POST', R, rateForm({ rate: 6.555 }));
    expect(res.status, await res.clone().text()).toBe(200);
    const { rate } = IpSelfRateSaved.parse(await res.json());
    expect(rate).toMatchObject({ key: 'ip-self-2031-01-01', rate: 6.56, version: 1 });
    const upd = await send('PUT', `${R}/${rate.key}`, { ...rateForm({ rate: 7 }), version: 1 });
    expect(IpSelfRateSaved.parse(await upd.json()).rate).toMatchObject({ rate: 7, version: 2 });
    expect((await send('PUT', `${R}/${rate.key}`, { ...rateForm(), version: 1 })).status).toBe(409);
    expect((await send('DELETE', `${R}/${rate.key}?version=2`)).status).toBe(204);

    const [only] = (await tab()).rates;
    const last = await send('DELETE', `${R}/${only!.key}?version=${only!.version}`);
    expect(last.status).toBe(409);
    expect((await errorOf(last)).code).toBe('smz_rate_last');
    expect((await tab()).rates).toHaveLength(1);
  });

  it('«полная средняя» (v229): сохраняется, пустая — «как сумма», без поля прежняя остаётся, неверная — 400; Excel без столбца её не стирает', async () => {
    const made = await send('POST', P, form({ from: '2033-01-01', fullAmount: 4_500_000 }));
    expect(made.status, await made.clone().text()).toBe(200);
    const own = async () =>
      (await tab()).items.find((x) => x.place === 'Тестовый город' && x.from === '2033-01-01')!;
    const row = await own();
    expect(row).toMatchObject({ amount: 3_000_000, fullAmount: 4_500_000 });
    const put = (over: Record<string, unknown>, version: number) =>
      send('PUT', `${P}/${row.key}`, { ...form({ from: '2033-01-01', ...over }), version });
    for (const bad of [0, -100, 150]) {
      const res = await put({ fullAmount: bad }, 1);
      expect(res.status, String(bad)).toBe(400);
      expect((await errorOf(res)).details).toMatchObject({ field: 'fullAmount' });
    }
    expect((await put({ note: 'старая страница' }, 1)).status).toBe(200);
    expect(await own()).toMatchObject({ note: 'старая страница', fullAmount: 4_500_000 });

    // Excel: без столбца — как было; со столбцом — новое значение, пусто — «как сумма».
    const file = AdminDictIoFile.parse(await (await get(`${IO}/smz`)).json());
    const keyCol = file.header.indexOf(title('pdicts.io.col.key'));
    const col = file.header.indexOf(title('pdicts.smz.f.full'));
    expect(col).toBeGreaterThan(keyCol);
    const cut = (r: readonly string[]) => r.filter((_, i) => i !== col);
    const old = await preview(ioTsv([cut(file.header), ...file.rows.map(cut)]));
    expect({ change: old.change, errors: old.errors }).toEqual({ change: [], errors: [] });
    for (const [cell, want] of [
      ['46 000', 4_600_000],
      ['', null],
    ] as const) {
      const text = ioTsv([
        file.header,
        ...file.rows.map((r) =>
          r[keyCol] === row.key ? r.map((v, i) => (i === col ? cell : v)) : r,
        ),
      ]);
      const p = await preview(text);
      expect(p.change).toHaveLength(1);
      const res = await upload(`${IO}/smz/apply?stamp=${p.stamp}`, text);
      expect(res.status, await res.clone().text()).toBe(200);
      expect((await own()).fullAmount).toBe(want);
    }
    const last = await own();
    expect((await send('DELETE', `${P}/${row.key}?version=${last.version}`)).status).toBe(204);
  });

  it('Excel: выгрузка по ключу, правка суммы, история загрузки, откат возвращает прежнее; неизвестный УГНС — ошибка строки', async () => {
    const file = AdminDictIoFile.parse(await (await get(`${IO}/smz`)).json());
    const keyCol = file.header.indexOf(title('pdicts.io.col.key'));
    const sumCol = file.header.indexOf(title('pdicts.smz.col.sum'));
    const ugnsCol = file.header.indexOf(title('pdicts.smz.col.ugns'));
    expect(keyCol).toBeGreaterThanOrEqual(0);
    expect(sumCol).toBeGreaterThan(keyCol);
    expect(file.rows).toHaveLength((await tab()).items.length);
    const same = await preview(ioTsv([file.header, ...file.rows]));
    expect({ change: same.change, add: same.add, errors: same.errors }).toEqual({
      change: [],
      add: [],
      errors: [],
    });

    const rows = file.rows.map((r) => [...r]);
    const row = rows.find((r) => r[keyCol] === 'smz-bishkek')!;
    row[sumCol] = '30 000';
    const text = ioTsv([file.header, ...rows]);
    const p = await preview(text);
    expect(p.change).toHaveLength(1);
    const res = await upload(`${IO}/smz/apply?stamp=${p.stamp}`, text);
    expect(res.status, await res.clone().text()).toBe(200);
    const applied = AdminDictImportApplied.parse(await res.json());
    expect((await tab()).items.find((x) => x.key === 'smz-bishkek')!.amount).toBe(3_000_000);
    const history = AdminDictHistory.parse(await (await get(`${P}/history`)).json());
    expect(history.items.some((x) => x.action === 'import')).toBe(true);

    const back = await apiRequest(
      f.app,
      'POST',
      `/api/admin/platform-dict-loads/${applied.load.id}/rollback`,
      admin,
    );
    expect(back.status, await back.clone().text()).toBe(200);
    expect((await tab()).items.find((x) => x.key === 'smz-bishkek')!.amount).toBe(2_882_900);

    const wrong = file.rows.map((r) => [...r]);
    wrong.find((r) => r[keyCol] === 'smz-bishkek')![ugnsCol] = 'УГНС, которого нет';
    const refused = await preview(ioTsv([file.header, ...wrong]));
    expect(refused.errors.length).toBeGreaterThan(0);
  });
});
