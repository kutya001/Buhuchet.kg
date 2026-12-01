import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { ioTsv, UI_TEXTS } from '@buhuchet/domain';
import {
  AdminDictHistory,
  AdminDictImportApplied,
  AdminDictImportPreview,
  AdminDictIoFile,
  AdminLawActMoved,
  AdminLawActs,
  AdminLawActSaved,
  AdminLawLinks,
  AdminLawLinksSaved,
  ApiError,
  type LawLinkBody,
} from '@buhuchet/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_ORIGIN, TEST_PASSWORD } from '../../testing';

// Админка → «Справочники платформы» → «Акты и редакции» и окно «Ссылки на закон» (доработки 30.11.2026;
// план разработки 01.12.2026, этап 1, П6–П9): права, проверка полей, версии, перевод ссылок, история,
// Excel актов и ссылок с откатом загрузки.

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

const title = (key: keyof typeof UI_TEXTS) => UI_TEXTS[key].ru;

describe.skipIf(!databaseAvailable())('Админка → «Акты и редакции» и «Ссылки на закон»', () => {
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

  const ACTS = '/api/admin/law-acts';
  const LINKS = '/api/admin/law-links';
  const IO = '/api/admin/platform-dicts-io';
  const get = (path: string, cookie = admin) => apiRequest(f.app, 'GET', path, cookie);
  const send = (method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, cookie = admin) =>
    apiRequest(f.app, method, path, cookie, body);
  const errorOf = async (res: Response) => ApiError.parse(await res.json()).error;
  const acts = async () => AdminLawActs.parse(await (await get(ACTS)).json()).items;
  const act = async (key: string) => (await acts()).find((a) => a.key === key);
  const links = async (dict: string, code: string) => {
    const res = await get(`${LINKS}/${dict}/${encodeURIComponent(code)}`);
    expect(res.status, await res.clone().text()).toBe(200);
    return AdminLawLinks.parse(await res.json());
  };
  const body = (l: LawLinkBody): LawLinkBody => ({
    act: l.act,
    place: l.place,
    edition: l.edition,
    url: l.url,
    exact: l.exact,
    opensAt: l.opensAt,
    verify: l.verify,
  });
  const expectOf = (now: AdminLawLinks) => now.links.map((l) => ({ id: l.id, version: l.version }));
  const saveLinks = (dict: string, code: string, payload: unknown) =>
    send('PUT', `${LINKS}/${dict}/${encodeURIComponent(code)}`, payload);
  const history = async () => AdminDictHistory.parse(await (await get(`${ACTS}/history`)).json());
  const upload = (path: string, text: string) =>
    f.app.request(path, {
      method: 'POST',
      headers: { origin: TEST_ORIGIN, cookie: admin, 'content-type': 'text/plain; charset=utf-8' },
      body: text,
    });
  const file = async (dict: string) =>
    AdminDictIoFile.parse(await (await get(`${IO}/${dict}`)).json());
  const preview = async (dict: string, text: string) => {
    const res = await upload(`${IO}/${dict}/preview`, text);
    expect(res.status, await res.clone().text()).toBe(200);
    return AdminDictImportPreview.parse(await res.json());
  };
  const apply = async (dict: string, text: string) => {
    const p = await preview(dict, text);
    const res = await upload(`${IO}/${dict}/apply?stamp=${p.stamp}`, text);
    expect(res.status, await res.clone().text()).toBe(200);
    return AdminDictImportApplied.parse(await res.json());
  };
  const rollback = (id: string) =>
    apiRequest(f.app, 'POST', `/api/admin/platform-dict-loads/${id}/rollback`, admin);

  /** Новый акт с адресом редакции (как в Минюсте) — свой у каждого теста. */
  const newAct = async (key: string, edition: string | null = '2026-08-06', no = 57656) => {
    const res = await send('POST', ACTS, {
      key,
      shortName: `Акт ${key}`,
      name: `Полное название ${key}`,
      edition,
      editionLaw: '',
      url: `https://cbd.minjust.gov.kg/77${no}/edition/${no}/ru`,
      note: '',
    });
    expect(res.status, await res.clone().text()).toBe(200);
    return AdminLawActSaved.parse(await res.json()).act;
  };

  const LINK: LawLinkBody = {
    act: 'nk',
    place: 'ст. 1',
    edition: null,
    url: null,
    exact: false,
    opensAt: '',
    verify: true,
  };

  it('только администратор платформы: сотруднику организации — 403, без входа — 401; ничего не меняется', async () => {
    const reads = [
      ACTS,
      `${ACTS}/history`,
      `${LINKS}/report_types/nds`,
      `${IO}/lawacts`,
      `${IO}/lawlinks`,
    ];
    for (const path of reads) {
      expect((await get(path, owner)).status, path).toBe(403);
      expect((await get(path, '')).status, path).toBe(401);
    }
    const nk = (await act('nk'))!;
    const writes: ['POST' | 'PUT' | 'DELETE', string, unknown][] = [
      [
        'POST',
        ACTS,
        {
          key: 'stranger',
          shortName: 'x',
          name: 'x',
          edition: null,
          editionLaw: '',
          url: null,
          note: '',
        },
      ],
      [
        'PUT',
        `${ACTS}/nk`,
        {
          shortName: 'x',
          name: 'x',
          edition: null,
          editionLaw: '',
          url: null,
          note: '',
          version: nk.version,
        },
      ],
      ['DELETE', `${ACTS}/nk?version=${nk.version}`, undefined],
      ['POST', `${ACTS}/nk/move`, { version: nk.version, from: null }],
      ['PUT', `${LINKS}/report_types/nds`, { expect: [], links: [] }],
    ];
    for (const [method, path, payload] of writes) {
      expect((await send(method, path, payload, owner)).status, path).toBe(403);
      expect((await send(method, path, payload, '')).status, path).toBe(401);
    }
    expect(await act('stranger')).toBeUndefined();
    expect((await act('nk'))!).toMatchObject({ shortName: nk.shortName, version: nk.version });
  });

  it('акт: новый, ключ занят, адрес только https, без управляющих знаков; правка по версии', async () => {
    const created = await newAct('apiAct');
    expect(created).toMatchObject({ key: 'apiAct', links: 0, old: 0, version: 1 });

    const again = await send('POST', ACTS, {
      key: 'apiAct',
      shortName: 'Другой',
      name: 'Другой',
      edition: null,
      editionLaw: '',
      url: null,
      note: '',
    });
    expect(again.status).toBe(400);
    expect(await errorOf(again)).toMatchObject({
      code: 'law_invalid',
      details: { field: 'key', problem: 'key_taken' },
    });

    const bad: [string, Record<string, unknown>, string, string][] = [
      ['http', { url: 'http://cbd.minjust.gov.kg/1/edition/1/ru' }, 'url', 'url'],
      ['javascript:', { url: 'javascript:alert(1)' }, 'url', 'url'],
      ['data:', { url: 'data:text/html,<b>x</b>' }, 'url', 'url'],
      ['U+202E', { shortName: 'Кодекс\u202Eтxet' }, 'shortName', 'chars'],
    ];
    for (const [what, patch, field, problem] of bad) {
      const res = await send('PUT', `${ACTS}/apiAct`, {
        shortName: 'Акт apiAct',
        name: 'Полное название apiAct',
        edition: '2026-08-06',
        editionLaw: '',
        url: 'https://cbd.minjust.gov.kg/7757656/edition/57656/ru',
        note: '',
        version: 1,
        ...patch,
      });
      expect(res.status, what).toBe(400);
      expect((await errorOf(res)).details, what).toMatchObject({ field, problem });
    }
    expect((await act('apiAct'))!.version).toBe(1);

    const form = {
      shortName: 'Акт apiAct',
      name: 'Полное название apiAct',
      edition: '2026-09-01',
      editionLaw: 'Закон 1',
      url: 'https://cbd.minjust.gov.kg/7757656/edition/60000/ru',
      note: 'Примечание',
    };
    const updated = await send('PUT', `${ACTS}/apiAct`, { ...form, version: 1 });
    expect(updated.status, await updated.clone().text()).toBe(200);
    // Ссылок на акт нет — «ссылки остались на прежней редакции» не показывается.
    expect(AdminLawActSaved.parse(await updated.json())).toMatchObject({
      editionChanged: false,
      act: { edition: '2026-09-01', version: 2 },
    });

    const stale = await send('PUT', `${ACTS}/apiAct`, { ...form, note: 'Чужая', version: 1 });
    expect(stale.status).toBe(409);
    expect((await act('apiAct'))!.note).toBe('Примечание');

    const missing = await send('PUT', `${ACTS}/noSuchAct`, { ...form, version: 1 });
    expect(missing.status).toBe(404);
  });

  it('ссылки записи: сохранение целиком по версиям, «без изменений», устаревший набор — 409, ошибка поля — 400 с номером ссылки', async () => {
    const before = await links('report_types', 'nds');
    const next = [...before.links.map(body), { ...LINK, place: 'ст. 999 (тест API)' }];
    const saved = await saveLinks('report_types', 'nds', { expect: expectOf(before), links: next });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const after = AdminLawLinksSaved.parse(await saved.json());
    expect(after.changed).toBe(true);
    expect(after.links).toHaveLength(before.links.length + 1);
    expect(after.links.at(-1)).toMatchObject({
      act: 'nk',
      place: 'ст. 999 (тест API)',
      ord: after.links.length,
    });

    const same = await saveLinks('report_types', 'nds', {
      expect: expectOf(after),
      links: after.links.map(body),
    });
    expect(same.status).toBe(200);
    expect(AdminLawLinksSaved.parse(await same.json()).changed).toBe(false);

    // Окно загрузило прежний набор (другой администратор успел сохранить) — правка не проходит.
    const stale = await saveLinks('report_types', 'nds', {
      expect: expectOf(before),
      links: before.links.map(body),
    });
    expect(stale.status).toBe(409);
    expect((await links('report_types', 'nds')).links).toHaveLength(after.links.length);

    const bad: [string, Partial<LawLinkBody>, string, string][] = [
      ['http', { url: 'http://cbd.minjust.gov.kg/3-39/edition/57656/ru' }, 'url', 'url'],
      ['javascript:', { url: 'javascript:alert(1)' }, 'url', 'url'],
      ['data:', { url: 'data:text/html;base64,PGI+' }, 'url', 'url'],
      ['U+202E', { place: 'ст. 1\u202E' }, 'place', 'chars'],
      ['U+0000', { place: 'ст.\u0000 1' }, 'place', 'chars'],
      ['U+061C', { opensAt: 'глава\u061C 1' }, 'opensAt', 'chars'],
      ['нет акта', { act: 'noSuchAct' }, 'act', 'act'],
    ];
    for (const [what, patch, field, problem] of bad) {
      const res = await saveLinks('report_types', 'nds', {
        expect: expectOf(after),
        links: [...after.links.map(body), { ...LINK, ...patch }],
      });
      expect(res.status, what).toBe(400);
      expect(await errorOf(res), what).toMatchObject({
        code: 'law_invalid',
        details: { field, problem, index: after.links.length },
      });
    }
    expect((await links('report_types', 'nds')).links).toHaveLength(after.links.length);

    expect((await get(`${LINKS}/report_types/noSuchType`)).status).toBe(404);
    expect(
      (await saveLinks('report_types', 'noSuchType', { expect: [], links: [LINK] })).status,
    ).toBe(404);

    // Окно сохранения — в «Истории изменений» записи: поле «law».
    const h = AdminDictHistory.parse(
      await (await get('/api/admin/platform-dicts/types/history')).json(),
    );
    expect(h.items.some((x) => x.code === 'nds' && x.changes.some((c) => c.field === 'law'))).toBe(
      true,
    );
  });

  it('акт со ссылками не удаляется (409 law_act_used); без ссылок — по версии; перевод ссылок прежней редакции на текущую', async () => {
    const used = (await act('nk'))!;
    expect(used.links).toBeGreaterThan(0);
    const refused = await send('DELETE', `${ACTS}/nk?version=${used.version}`);
    expect(refused.status).toBe(409);
    expect(await errorOf(refused)).toMatchObject({
      code: 'law_act_used',
      details: { n: used.links },
    });

    const empty = await newAct('apiEmpty', null);
    expect((await send('DELETE', `${ACTS}/apiEmpty?version=${empty.version + 1}`)).status).toBe(
      409,
    );
    expect((await send('DELETE', `${ACTS}/apiEmpty?version=${empty.version}`)).status).toBe(204);
    expect(await act('apiEmpty')).toBeUndefined();
    expect((await send('DELETE', `${ACTS}/apiEmpty?version=1`)).status).toBe(404);

    // Акт с ссылкой на редакцию 06.08.2026, потом новая редакция 01.09.2026 — ссылка на прежней.
    const moving = await newAct('apiMove', '2026-08-06', 57656);
    const rec = await links('report_types', 'nds');
    const saved = await saveLinks('report_types', 'nds', {
      expect: expectOf(rec),
      links: [
        ...rec.links.map(body),
        {
          ...LINK,
          act: 'apiMove',
          place: 'ст. 5',
          edition: '2026-08-06',
          url: 'https://cbd.minjust.gov.kg/7757656/edition/57656/ru#st_5',
          exact: true,
          verify: false,
        },
      ],
    });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const upd = await send('PUT', `${ACTS}/apiMove`, {
      shortName: moving.shortName,
      name: moving.name,
      edition: '2026-09-01',
      editionLaw: '',
      url: 'https://cbd.minjust.gov.kg/7757656/edition/61000/ru',
      note: '',
      version: moving.version,
    });
    expect(upd.status, await upd.clone().text()).toBe(200);
    const saved2 = AdminLawActSaved.parse(await upd.json());
    expect(saved2.editionChanged).toBe(true);
    const now = saved2.act;
    expect(now).toMatchObject({ links: 1, old: 1 });

    expect(
      (await send('POST', `${ACTS}/apiMove/move`, { version: 1, from: '2026-08-06' })).status,
    ).toBe(409);
    const res = await send('POST', `${ACTS}/apiMove/move`, {
      version: now.version,
      from: '2026-08-06',
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const moved = AdminLawActMoved.parse(await res.json());
    expect(moved.n).toBe(1);
    expect(moved.act.old).toBe(0);
    const link = (await links('report_types', 'nds')).links.find((l) => l.act === 'apiMove')!;
    expect(link).toMatchObject({
      edition: '2026-09-01',
      url: 'https://cbd.minjust.gov.kg/7757656/edition/61000/ru#st_5',
      place: 'ст. 5',
    });

    // У акта без редакции переводить некуда.
    const bare = await newAct('apiBare', null);
    const cannot = await send('POST', `${ACTS}/apiBare/move`, {
      version: bare.version,
      from: null,
    });
    expect(cannot.status).toBe(400);
    expect((await errorOf(cannot)).code).toBe('law_cannot_move');

    const h = await history();
    const actions = h.items.filter((x) => x.code === 'apiMove').map((x) => x.action);
    expect(actions).toEqual(expect.arrayContaining(['create', 'update']));
    expect(
      h.items.some((x) => x.code === 'apiMove' && x.changes.some((c) => c.field === 'move')),
    ).toBe(true);
    expect(h.items.some((x) => x.code === 'apiEmpty' && x.action === 'delete')).toBe(true);
  });

  it('Excel актов: правка примечания, история загрузки, откат возвращает прежнее', async () => {
    await newAct('apiIo', null);
    const data = await file('lawacts');
    const keyCol = data.header.indexOf(title('pdicts.io.col.key'));
    const noteCol = data.header.indexOf(title('pdicts.io.col.remark'));
    expect(keyCol).toBeGreaterThanOrEqual(0);
    expect(noteCol).toBeGreaterThan(keyCol);
    const same = await preview('lawacts', ioTsv([data.header, ...data.rows]));
    expect({ change: same.change, add: same.add, errors: same.errors }).toEqual({
      change: [],
      add: [],
      errors: [],
    });

    const rows = data.rows.map((r) => [...r]);
    const row = rows.find((r) => r[keyCol] === 'apiIo')!;
    row[noteCol] = 'Из Excel';
    const applied = await apply('lawacts', ioTsv([data.header, ...rows]));
    expect(applied.preview.change).toHaveLength(1);
    expect((await act('apiIo'))!.note).toBe('Из Excel');
    expect((await history()).items.some((x) => x.action === 'import')).toBe(true);

    const back = await rollback(applied.load.id);
    expect(back.status, await back.clone().text()).toBe(200);
    expect((await act('apiIo'))!.note).toBe('');
  });

  it('Excel ссылок: правка места по коду «запись#номер», после загрузки запись изменили в окне — откат отказывает (load_changed_after)', async () => {
    const data = await file('lawlinks');
    const codeCol = data.header.indexOf(title('pdicts.io.col.code'));
    const placeCol = data.header.indexOf(title('pdicts.law.col.place'));
    expect(codeCol).toBeGreaterThanOrEqual(0);
    expect(placeCol).toBeGreaterThan(codeCol);

    const rec = await links('taxes', 'НАЛ-01');
    expect(rec.links.length).toBeGreaterThan(0);
    const first = rec.links[0]!;
    const rows = data.rows.map((r) => [...r]);
    const row = rows.find((r) => r[codeCol] === `НАЛ-01#${first.ord}`)!;
    expect(row, 'строка ссылки в файле').toBeDefined();
    row[placeCol] = 'ст. 1 (из Excel)';
    const applied = await apply('lawlinks', ioTsv([data.header, ...rows]));
    expect(applied.preview.change).toHaveLength(1);
    const edited = await links('taxes', 'НАЛ-01');
    expect(edited.links[0]).toMatchObject({
      place: 'ст. 1 (из Excel)',
      version: first.version + 1,
    });

    // Неизвестная запись — ошибка строки, ничего не применяется.
    const wrong = rows.map((r) => [...r]);
    wrong[0]![codeCol] = 'NOPE#1';
    const p = await preview('lawlinks', ioTsv([data.header, ...wrong]));
    expect(p.errors.length).toBeGreaterThan(0);

    const later = await saveLinks('taxes', 'НАЛ-01', {
      expect: expectOf(edited),
      links: edited.links.map((l, i) =>
        i === 0 ? { ...body(l), place: 'ст. 1 (из окна)' } : body(l),
      ),
    });
    expect(later.status, await later.clone().text()).toBe(200);
    const refused = await rollback(applied.load.id);
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).code).toBe('load_changed_after');
    expect((await links('taxes', 'НАЛ-01')).links[0]!.place).toBe('ст. 1 (из окна)');
  });
  it('Excel ссылок: неизвестный акт — ошибка строки; правка и новый номер, откат возвращает только записи загрузки, правка другой записи после загрузки остаётся', async () => {
    const data = await file('lawlinks');
    const col = (key: keyof typeof UI_TEXTS) => data.header.indexOf(title(key));
    const [codeCol, actCol, placeCol] = [
      col('pdicts.io.col.code'),
      col('pdicts.law.col.act'),
      col('pdicts.law.col.place'),
    ];
    // Выгрузка → загрузка без правок — без изменений (дата редакции, «куда откроется», «Сверить»).
    const same = await preview('lawlinks', ioTsv([data.header, ...data.rows]));
    expect(data.rows.length).toBeGreaterThan(400);
    expect({ change: same.change, add: same.add, errors: same.errors }).toEqual({
      change: [],
      add: [],
      errors: [],
    });

    const target = data.rows.find((r) => /^НАЛ-(?!01#)/.test(r[codeCol] ?? ''))!;
    const record = target[codeCol]!.split('#')[0]!;
    const before = await links('taxes', record);
    expect(before.links.length).toBeGreaterThan(0);

    const wrongAct = data.rows.map((r) => [...r]);
    wrongAct.find((r) => r[codeCol] === target[codeCol])![actCol] = 'Нет такого акта';
    const refused = await preview('lawlinks', ioTsv([data.header, ...wrongAct]));
    expect(refused.errors.length).toBeGreaterThan(0);
    expect(refused.change).toEqual([]);
    // Адрес не https и знак U+202E в строке файла — тоже ошибка строки, а не отказ базы.
    const urlCol = col('pdicts.law.col.url');
    for (const bad of [
      'http://cbd.minjust.gov.kg/3-39',
      'javascript:alert(1)',
      'https://x.kg/\u202E',
    ]) {
      const wrongUrl = data.rows.map((r) => [...r]);
      wrongUrl.find((r) => r[codeCol] === target[codeCol])![urlCol] = bad;
      const p = await preview('lawlinks', ioTsv([data.header, ...wrongUrl]));
      expect(p.errors.length, bad).toBeGreaterThan(0);
      expect(p.change, bad).toEqual([]);
    }

    const rows = data.rows.map((r) => [...r]);
    rows.find((r) => r[codeCol] === `${record}#1`)![placeCol] = 'ст. 2 (из Excel)';
    const added = data.header.map(() => '');
    added[codeCol] = `${record}#${before.links.length + 1}`;
    added[actCol] = 'nk';
    added[placeCol] = 'ст. 3 (новая из Excel)';
    const applied = await apply('lawlinks', ioTsv([data.header, ...rows, added]));
    expect({ change: applied.preview.change.length, add: applied.preview.add.length }).toEqual({
      change: 1,
      add: 1,
    });
    const loaded = await links('taxes', record);
    expect(loaded.links).toHaveLength(before.links.length + 1);
    expect(loaded.links[0]!.place).toBe('ст. 2 (из Excel)');
    expect(loaded.links.at(-1)).toMatchObject({ act: 'nk', place: 'ст. 3 (новая из Excel)' });

    // Другая запись, которую загрузка не трогала, правится после загрузки.
    const other = await links('report_types', 'nds');
    const kept = await saveLinks('report_types', 'nds', {
      expect: expectOf(other),
      links: [...other.links.map(body), { ...LINK, place: 'ст. 4 (после загрузки)' }],
    });
    expect(kept.status, await kept.clone().text()).toBe(200);

    const back = await rollback(applied.load.id);
    expect(back.status, await back.clone().text()).toBe(200);
    const restored = await links('taxes', record);
    expect(restored.links.map(body)).toEqual(before.links.map(body));
    expect((await links('report_types', 'nds')).links.at(-1)!.place).toBe('ст. 4 (после загрузки)');
  });

  it('удаление записи справочника уносит её ссылки, в истории записи — удаление', async () => {
    const PD = '/api/admin/platform-dicts';
    const created = await send('POST', `${PD}/benefits`, {
      name: 'Льгота со ссылкой (тест API)',
      gives: 'x',
      dueRules: [],
      types: [],
    });
    expect(created.status, await created.clone().text()).toBe(201);
    const { code, version } = (await created.json()) as { code: string; version: number };
    const saved = await saveLinks('benefits', code, { expect: [], links: [LINK] });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const count = async () =>
      Number(
        (
          await f.t.admin.db.execute<{ n: string }>(
            sql`select count(*) as n from law_links where dict = 'benefits' and record_code = ${code}`,
          )
        )[0]!.n,
      );
    expect(await count()).toBe(1);

    const del = await send(
      'DELETE',
      `${PD}/benefits/${encodeURIComponent(code)}?version=${version}`,
    );
    expect(del.status, await del.clone().text()).toBe(204);
    expect(await count()).toBe(0);
    expect((await get(`${LINKS}/benefits/${encodeURIComponent(code)}`)).status).toBe(404);
    const h = AdminDictHistory.parse(await (await get(`${PD}/benefits/history`)).json());
    expect(h.items.some((x) => x.code === code && x.action === 'delete')).toBe(true);
    // Ссылки ушли с записью — в истории «было 1, стало 0».
    expect(
      h.items.some(
        (x) =>
          x.code === code && x.changes.some((c) => c.field === 'law' && c.from === 1 && c.to === 0),
      ),
    ).toBe(true);
  });
});
