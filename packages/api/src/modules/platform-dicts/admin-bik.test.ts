import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { ioTsv } from '@buhuchet/domain';
import {
  AdminBikList,
  AdminDictHistory,
  AdminDictImportApplied,
  AdminDictImportPreview,
  AdminDictValue,
  ApiError,
  BikSaved,
} from '@buhuchet/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_ORIGIN, TEST_PASSWORD } from '../../testing';

// Админка → «Справочники платформы» → «БИК банков» (доработки 19.12.2026, П5; прототип v107–v108
// admin/platform-dicts-bik.js, DX.bik, valueDlg банков): только администратор платформы, проверка окна БИК,
// «Закрыть БИК» с преемником и «Сделать активным» по версии, «Изменений нет», «В реквизитах» по счетам всех
// организаций, загрузка выгрузки НБКР как есть с откатом, «Код банка в БИК» у провайдера.

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

describe.skipIf(!databaseAvailable())('Админка → «БИК банков»', () => {
  let f: Fixture;
  let admin: string;
  let owner: string;

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    [admin, owner] = await Promise.all([
      signIn(f.app, 'platform-admin', TEST_PASSWORD),
      signIn(f.app, 'owner-a', TEST_PASSWORD),
    ]);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  const P = '/api/admin/bik';
  const IO = '/api/admin/platform-dicts-io';
  const get = (path: string, cookie = admin) => apiRequest(f.app, 'GET', path, cookie);
  const send = (method: 'POST' | 'PUT', path: string, body: unknown, cookie = admin) =>
    apiRequest(f.app, method, path, cookie, body);
  const errorOf = async (res: Response) => ApiError.parse(await res.json()).error;
  const tab = async () => {
    const res = await get(P);
    expect(res.status, await res.clone().text()).toBe(200);
    return AdminBikList.parse(await res.json());
  };
  const form = (over: Record<string, unknown> = {}) => ({
    swift: '',
    kind: 'Филиал банка',
    name: 'Тестовый филиал ОАО «Бакай Банк»',
    address: 'г. Ош',
    status: 'Активный',
    successor: '',
    bankCode: '',
    ...over,
  });
  const upload = (path: string, text: string) =>
    f.app.request(path, {
      method: 'POST',
      headers: { origin: TEST_ORIGIN, cookie: admin, 'content-type': 'text/plain; charset=utf-8' },
      body: text,
    });

  it('не администратору платформы — 403; вкладка — все БИК наполнения и провайдеры с «Кодом банка в БИК»', async () => {
    expect((await get(P, owner)).status).toBe(403);
    expect((await send('POST', P, { ...form(), bik: '124901' }, owner)).status).toBe(403);
    expect((await send('PUT', `${P}/124001`, { ...form(), version: 1 }, owner)).status).toBe(403);
    expect((await get(`${P}/history`, owner)).status).toBe(403);
    const list = await tab();
    expect(list.items.length).toBeGreaterThan(400);
    expect(list.items[0]!.bik < list.items[1]!.bik).toBe(true);
    expect(list.banks.find((b) => b.code === 'БНК-02')!.bikCode).toBe('124');
  });

  it('новый БИК: 6 цифр, не повтор, наименование, преемник из справочника; добавление — в историю', async () => {
    const create = (over: Record<string, unknown>) => send('POST', P, { ...form(), ...over });
    const bad = async (over: Record<string, unknown>, field: string, problem: string) => {
      const res = await create(over);
      expect(res.status, await res.clone().text()).toBe(400);
      const err = await errorOf(res);
      const details = (err.details ?? {}) as { field?: string; problem?: string };
      expect([err.code, details.field, details.problem]).toEqual([
        'bik_invalid',
        field,
        problem,
      ]);
    };
    await bad({ bik: '12490' }, 'bik', 'format');
    await bad({ bik: '124001' }, 'bik', 'taken');
    await bad({ bik: '124901', name: ' ' }, 'name', 'required');
    await bad({ bik: '124901', successor: '124901' }, 'successor', 'self');
    await bad({ bik: '124901', successor: '999999' }, 'successor', 'unknown');
    await bad({ bik: '124901', bankCode: 'НЕТ-01' }, 'bankCode', 'bank');

    const res = await create({ bik: '124901', swift: 'bakakg22x', bankCode: 'БНК-02' });
    expect(res.status, await res.clone().text()).toBe(200);
    const { item } = BikSaved.parse(await res.json());
    expect(item).toMatchObject({ bik: '124901', swift: 'BAKAKG22X', used: 0, version: 1 });
    const history = AdminDictHistory.parse(await (await get(`${P}/history`)).json());
    expect(history.items[0]).toMatchObject({ section: 'bik', code: '124901', action: 'create' });
  });

  it('«Закрыть БИК» с преемником, «Изменений нет», устаревшая версия — 409, «Сделать активным»', async () => {
    const now = (await tab()).items.find((x) => x.bik === '124901')!;
    const closeBody = { ...form({ ...now, status: 'Закрыт', successor: '124001' }) };
    const { version: _v, used: _u, note: _n, bik: _b, ...base } = now;
    void [_v, _u, _n, _b];
    const closed = await send('PUT', `${P}/124901`, {
      ...base,
      successor: '124001',
      bankCode: now.bankCode ?? '',
      status: 'Закрыт',
      version: now.version,
    });
    expect(closed.status, await closed.clone().text()).toBe(200);
    const saved = BikSaved.parse(await closed.json());
    expect(saved).toMatchObject({ changed: true, item: { status: 'Закрыт', successor: '124001' } });
    expect(closeBody.status).toBe('Закрыт');

    const stale = await send('PUT', `${P}/124901`, {
      ...base,
      successor: '',
      bankCode: '',
      status: 'Активный',
      version: now.version,
    });
    expect(stale.status).toBe(409);

    const same = await send('PUT', `${P}/124901`, {
      ...base,
      successor: '124001',
      bankCode: now.bankCode ?? '',
      status: 'Закрыт',
      version: saved.item.version,
    });
    expect(BikSaved.parse(await same.json())).toMatchObject({
      changed: false,
      item: { version: saved.item.version },
    });

    const open = await send('PUT', `${P}/124901`, {
      ...base,
      successor: '124001',
      bankCode: now.bankCode ?? '',
      status: 'Активный',
      version: saved.item.version,
    });
    expect(BikSaved.parse(await open.json()).item.status).toBe('Активный');
    const history = AdminDictHistory.parse(await (await get(`${P}/history`)).json());
    expect(history.items[0]!.changes).toEqual([
      { field: 'status', from: 'Закрыт', to: 'Активный' },
    ]);
    expect((await send('PUT', `${P}/124999`, { ...form(), version: 1 })).status).toBe(404);
  });

  it('«В реквизитах» — счета всех организаций с этим БИК', async () => {
    const account = await apiRequest(f.app, 'POST', '/api/org/accounts', owner, {
      kind: 'acc',
      bankCode: 'БНК-02',
      accountNo: '1240 2000 0456 7012',
      bik: '124901',
      phone: null,
      phoneBanks: [],
      holderName: 'Организация А',
      purpose: 'both',
      mainTax: false,
      mainFee: false,
    });
    expect(account.status, await account.clone().text()).toBe(200);
    expect((await tab()).items.find((x) => x.bik === '124901')!.used).toBe(1);
  });

  it('загрузка выгрузки НБКР как есть: заголовки ищутся, коды типа и статуса, пропуск, «закроется», откат', async () => {
    const text = ioTsv([
      ['Справочник БИК участников платёжной системы (на 01.12.2026)'],
      ['БИК', 'БИК SWIFT', 'Тип участника', 'Наименование', 'Адрес', 'Статус', 'БИК преемника'],
      ['Бишкек'],
      ['124902', '', '3', 'Новый филиал Бакай Банка', 'г. Бишкек', '', ''],
      ['124901', '', '3', 'Тестовый филиал ОАО «Бакай Банк»', 'г. Ош', '0', '124001'],
      ['124902', '', '3', 'Повтор', '', '1', ''],
      ['124903', '', '9', 'Чужой тип', '', '1', ''],
    ]);
    const res = await upload(`${IO}/bik/preview`, text);
    expect(res.status, await res.clone().text()).toBe(200);
    const p = AdminDictImportPreview.parse(await res.json());
    expect(p.skipped).toBe(2);
    expect(p.add.map((x) => x.code)).toEqual(['124902']);
    expect(p.off.map((x) => x.code)).toEqual(['124901']);
    expect(p.errors.map((x) => x.code)).toEqual(['124903']);
    expect(p.errors[0]!.errors.join(' ')).toContain('код 1, 2, 3, 4, 7');

    const applied = await upload(`${IO}/bik/apply?stamp=${p.stamp}`, text);
    expect(applied.status, await applied.clone().text()).toBe(200);
    const load = AdminDictImportApplied.parse(await applied.json());
    const after = (await tab()).items;
    expect(after.find((x) => x.bik === '124902')).toMatchObject({
      status: 'Активный',
      kind: 'Филиал банка',
    });
    expect(after.find((x) => x.bik === '124901')!.status).toBe('Закрыт');

    const back = await apiRequest(
      f.app,
      'POST',
      `/api/admin/platform-dict-loads/${load.load.id}/rollback`,
      admin,
    );
    expect(back.status, await back.clone().text()).toBe(200);
    const restored = (await tab()).items;
    expect(restored.find((x) => x.bik === '124902')).toBeUndefined();
    expect(restored.find((x) => x.bik === '124901')!.status).toBe('Активный');
  });

  it('«Код банка в БИК» провайдера: 3 цифры, только у банка, не повторяется', async () => {
    const value = AdminDictValue.parse(
      await (await get('/api/admin/platform-dicts/banks/БНК-03')).json(),
    );
    const put = (data: Record<string, unknown>) =>
      send('PUT', '/api/admin/platform-dicts/banks/БНК-03', {
        name: value.name,
        kind: 'bank',
        byPhone: value.data.byPhone ?? false,
        note: value.data.note ?? '',
        version: value.version,
        ...data,
      });
    const codeOf = async (res: Response) => {
      expect(res.status, await res.clone().text()).toBe(400);
      return (await errorOf(res)).code;
    };
    expect(await codeOf(await put({ bikCode: '12' }))).toBe('validation_failed');
    expect(await codeOf(await put({ bikCode: '124' }))).toBe('bik_code_taken');
    expect(await codeOf(await put({ bikCode: '777', kind: 'wallet' }))).toBe('bik_code_wallet');
    const ok = await put({ bikCode: '777' });
    expect(ok.status, await ok.clone().text()).toBe(200);
    const saved = AdminDictValue.parse(
      await (await get('/api/admin/platform-dicts/banks/БНК-03')).json(),
    );
    expect(saved.data.bikCode).toBe('777');
  });
});
