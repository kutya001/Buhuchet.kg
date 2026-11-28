import type { MemoryStorage } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { SHOT_MAX_BYTES } from '@buhuchet/domain';
import { AdminRequestCard, RequestCard, RequestCreated } from '@buhuchet/shared';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_ORIGIN, TEST_PASSWORD } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/* Картинки собираются в памяти: блоки PNG и сегменты JPEG со скрытыми данными. */
const enc = (s: string) => Array.from(s, (ch) => ch.charCodeAt(0));
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const chunk = (type: string, data: number[]) => [
  ...u32(data.length),
  ...enc(type),
  ...data,
  0,
  0,
  0,
  0,
];
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = chunk('IHDR', new Array(13).fill(1));
const IDAT = chunk('IDAT', [9, 9, 9]);
const IEND = chunk('IEND', []);
const CLEAN_PNG = [...PNG_SIG, ...IHDR, ...IDAT, ...IEND];
const PNG_WITH_META = new Uint8Array([
  ...PNG_SIG,
  ...IHDR,
  ...chunk('tEXt', enc('GPS\0Bishkek 42.87')),
  ...chunk('eXIf', enc('Exif camera')),
  ...IDAT,
  ...IEND,
]);
const seg = (marker: number, data: number[]) => [
  0xff,
  marker,
  ((data.length + 2) >> 8) & 255,
  (data.length + 2) & 255,
  ...data,
];
const JPEG_WITH_EXIF = new Uint8Array([
  0xff,
  0xd8,
  ...seg(0xe0, enc('JFIF\0')),
  ...seg(0xe1, enc('Exif\0\0GPS 42.87 Canon')),
  ...seg(0xda, [1, 2, 3]),
  7,
  7,
  0xff,
  0xd9,
]);

/*
 * Снимки экрана к запросу и сообщению (доработки 28.11.2026, этап 3, П16–П17; блок 2, пункт 4; блок 7,
 * пункт 3): тип по содержимому, размер и число — сервер, скрытые данные вырезаны, приложить — только к
 * своему свежему запросу или сообщению открытого запроса, ссылка — тем, кто видит запрос, и Админке.
 */
describe.skipIf(!databaseAvailable())('Снимки экрана к запросам', () => {
  let f: Fixture;
  const c: Record<string, string> = {};
  const files = () => (f.deps.storage as MemoryStorage).files;
  const post = (who: string, path: string, body?: unknown) =>
    apiRequest(f.app, 'POST', path, c[who], body ?? {});
  const get = (who: string, path: string) => apiRequest(f.app, 'GET', path, c[who]);
  const put = (who: string, path: string, bytes: Uint8Array, type = 'image/png') =>
    f.app.request(path, {
      method: 'PUT',
      headers: { origin: TEST_ORIGIN, cookie: c[who]!, 'content-type': type },
      body: bytes,
    });
  const shot = (who: string, id: string, n: number, bytes: Uint8Array, name = 'снимок.png') =>
    put(who, `/api/requests/shots?id=${id}&n=${n}&name=${encodeURIComponent(name)}`, bytes);
  const adminShot = (id: string, n: number, bytes: Uint8Array) =>
    put('platform-admin', `/api/admin/requests/shots?id=${id}&n=${n}&name=a.png`, bytes);
  const code = async (res: Response) =>
    ((await res.json()) as { error: { code: string } }).error.code;
  const create = async (who: string, topic: string) => {
    const res = await post(who, '/api/requests', {
      kind: 'q',
      form: { topic, text: 'Не открывается отчёт' },
    });
    expect(res.status, await res.clone().text()).toBe(201);
    return RequestCreated.parse(await res.json());
  };

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    for (const login of ['owner-a', 'acc-a', 'chief-a', 'owner-b', 'platform-admin']) {
      c[login] = await signIn(f.app, login, TEST_PASSWORD);
    }
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('снимок к запросу: PNG без подписей и EXIF, на стороне платформы; ссылка — автору, владельцу и Админке', async () => {
    const { id } = await create('acc-a', 'Снимок к запросу');
    const res = await shot('acc-a', id, 0, PNG_WITH_META, 'C:\\Users\\a\\Ошибка.png');
    expect(res.status, await res.clone().text()).toBe(200);
    const card = RequestCard.parse(await res.json());
    expect(card.shots).toHaveLength(1);
    const s = card.shots[0]!;
    expect(s).toMatchObject({ n: null, name: 'Ошибка.png', size: CLEAN_PNG.length });

    const [row] = await f.t.admin.db
      .select()
      .from(schema.requestShots)
      .where(eq(schema.requestShots.id, s.id));
    expect(row).toMatchObject({ orgId: f.a.orgId, requestId: id, mime: 'image/png' });
    expect(row!.storageKey).toMatch(new RegExp(`^platform/requests/${f.a.orgId}/[0-9a-f-]{36}$`));
    const file = files().get(row!.storageKey)!;
    expect(file.contentType).toBe('image/png');
    expect(Array.from(file.body)).toEqual(CLEAN_PNG);
    expect(new TextDecoder('latin1').decode(file.body)).not.toMatch(/Bishkek|Exif|camera/);
    // В память организации и «Файловый менеджер» снимки не идут.
    expect(row!.storageKey.startsWith('org/')).toBe(false);

    const link = `/api/requests/${id}/shots/${s.id}`;
    const mine = await get('acc-a', link);
    expect(mine.status).toBe(302);
    expect(mine.headers.get('location')).toContain(row!.storageKey);
    // Подписанную ссылку не кладут в кэш браузера и посредников.
    expect(mine.headers.get('cache-control')).toBe('no-store');
    expect((await get('owner-a', link)).status).toBe(302);
    expect((await get('chief-a', link)).status).toBe(404);
    expect((await get('owner-b', link)).status).toBe(404);
    expect((await apiRequest(f.app, 'GET', link)).status).toBe(401);
    const admin = `/api/admin/requests/${id}/shots/${s.id}`;
    expect((await get('platform-admin', admin)).status).toBe(302);
    expect((await get('owner-a', admin)).status).toBe(403);
    // Снимок другого запроса по адресу этого — нет.
    const other = await create('acc-a', 'Другой запрос');
    expect((await get('acc-a', `/api/requests/${other.id}/shots/${s.id}`)).status).toBe(404);
    // Окончание имени — по содержимому: «.hta» под видом картинки не сохраняется.
    const hta = await shot('acc-a', other.id, 0, PNG_WITH_META, 'Ошибка.hta');
    expect(RequestCard.parse(await hta.json()).shots[0]!.name).toBe('Ошибка.hta.png');
  });

  it('тип — по содержимому: HTML под видом PNG, битая картинка, больше 5 МБ — отказ без записи', async () => {
    const { id } = await create('acc-a', 'Неверные снимки');
    const before = files().size;
    const html = new TextEncoder().encode('<html><script>alert(1)</script></html>');
    expect(await code(await shot('acc-a', id, 0, html))).toBe('shot_type');
    const broken = new Uint8Array([...PNG_SIG, ...IHDR, ...IDAT]);
    expect(await code(await shot('acc-a', id, 0, broken))).toBe('shot_broken');
    const big = new Uint8Array(SHOT_MAX_BYTES + 1);
    big.set(PNG_SIG);
    const tooBig = await shot('acc-a', id, 0, big);
    expect(tooBig.status).toBe(413);
    expect(await code(tooBig)).toBe('shot_too_large');
    expect(files().size).toBe(before);
    const card = RequestCard.parse(await (await get('acc-a', `/api/requests/${id}`)).json());
    expect(card.shots).toEqual([]);
  });

  it('JPEG: EXIF вырезан; не больше трёх снимков в одном месте — четвёртый отказ', async () => {
    const { id } = await create('acc-a', 'Четыре снимка');
    for (let i = 0; i < 3; i++) {
      const res = await put(
        'acc-a',
        `/api/requests/shots?id=${id}&n=0`,
        JPEG_WITH_EXIF,
        'image/jpeg',
      );
      expect(res.status, await res.clone().text()).toBe(200);
    }
    const before = files().size;
    const fourth = await shot('acc-a', id, 0, PNG_WITH_META);
    expect(fourth.status).toBe(409);
    expect(await code(fourth)).toBe('shot_many');
    expect(files().size).toBe(before);
    const card = RequestCard.parse(await (await get('acc-a', `/api/requests/${id}`)).json());
    expect(card.shots.map((x) => x.name)).toEqual([
      'screenshot.jpg',
      'screenshot.jpg',
      'screenshot.jpg',
    ]);
    const rows = await f.t.admin.db
      .select()
      .from(schema.requestShots)
      .where(eq(schema.requestShots.requestId, id));
    for (const r of rows) {
      const text = new TextDecoder('latin1').decode(files().get(r.storageKey)!.body);
      expect(text).not.toMatch(/Exif|Canon|GPS/);
      expect(r.mime).toBe('image/jpeg');
    }
  });

  it('одновременные загрузки в одно место: снимков не больше трёх, лишний объект удалён из хранилища', async () => {
    const { id } = await create('acc-a', 'Одновременные снимки');
    const before = files().size;
    const all = await Promise.all([0, 1, 2, 3].map(() => shot('acc-a', id, 0, PNG_WITH_META)));
    expect(all.map((r) => r.status).sort()).toEqual([200, 200, 200, 409]);
    const card = RequestCard.parse(await (await get('acc-a', `/api/requests/${id}`)).json());
    expect(card.shots).toHaveLength(3);
    // Отказ после записи объекта (вторая проверка места) объект удаляет: в хранилище ровно три.
    expect(files().size).toBe(before + 3);
  });

  it('приложить можно только к своему: чужой запрос, чужая организация, давний запрос, отозванный — отказ', async () => {
    const { id } = await create('acc-a', 'Чужие снимки');
    // Владелец видит вопрос сотрудника, но снимки к нему прикладывает только автор.
    expect(await code(await shot('owner-a', id, 0, PNG_WITH_META))).toBe('shot_place');
    expect((await shot('owner-b', id, 0, PNG_WITH_META)).status).toBe(404);
    expect((await shot('chief-a', id, 0, PNG_WITH_META)).status).toBe(404);
    // Нет такого сообщения.
    expect(await code(await shot('acc-a', id, 7, PNG_WITH_META))).toBe('shot_place');
    // Администратор к самому запросу не прикладывает.
    expect(await code(await adminShot(id, 0, PNG_WITH_META))).toBe('shot_place');

    // Снимки идут сразу вслед за запросом: через 10 минут — поздно.
    await f.t.admin.db
      .update(schema.dictChangeRequests)
      .set({ createdAt: sql`now() - interval '11 minutes'` })
      .where(eq(schema.dictChangeRequests.id, id));
    expect(await code(await shot('acc-a', id, 0, PNG_WITH_META))).toBe('shot_place');

    const fresh = await create('acc-a', 'Отозванный');
    expect((await post('acc-a', `/api/requests/${fresh.id}/withdraw`)).status).toBe(200);
    const closed = await shot('acc-a', fresh.id, 0, PNG_WITH_META);
    expect(closed.status).toBe(409);
    expect(await code(closed)).toBe('request_closed');
    expect((await adminShot(fresh.id, 0, PNG_WITH_META)).status).toBe(409);
    expect(
      (await shot('acc-a', '00000000-0000-4000-8000-000000000000', 0, PNG_WITH_META)).status,
    ).toBe(404);
  });

  it('сообщение из одних снимков: автор — к своему сообщению, администратор — к своему ответу, не наоборот', async () => {
    const { id } = await create('acc-a', 'Переписка со снимками');
    const said = await post('acc-a', `/api/requests/${id}/messages`, { text: '', shots: 1 });
    expect(said.status, await said.clone().text()).toBe(200);
    const mine = RequestCard.parse(await said.json()).feed.at(-1)!;
    expect(mine).toMatchObject({ kind: 'msg', text: '' });
    // Пустое сообщение без снимков — по-прежнему отказ.
    expect((await post('acc-a', `/api/requests/${id}/messages`, { text: ' ' })).status).toBe(400);

    const up = await shot('acc-a', id, mine.n, PNG_WITH_META);
    expect(up.status, await up.clone().text()).toBe(200);
    expect(RequestCard.parse(await up.json()).shots.map((x) => x.n)).toEqual([mine.n]);
    expect(await code(await adminShot(id, mine.n, PNG_WITH_META))).toBe('shot_place');

    const answered = await post('platform-admin', `/api/admin/requests/${id}/say`, {
      kind: 'msg',
      text: '',
      shots: 1,
    });
    expect(answered.status, await answered.clone().text()).toBe(200);
    const reply = AdminRequestCard.parse(await answered.json()).feed.at(-1)!;
    expect(reply).toMatchObject({ byAdmin: true });
    // Ответ из одних снимков: в колокольчике автора — подпись «(снимок экрана)», а не пустое место.
    const [bell] = await f.t.admin.db
      .select({ text: schema.bellNotifications.text })
      .from(schema.bellNotifications)
      .where(
        and(
          eq(schema.bellNotifications.userId, f.people['acc-a']!.userId),
          eq(schema.bellNotifications.eventKey, `req_ans:${id}:${reply.n}`),
        ),
      );
    expect(bell?.text).toContain('(снимок экрана)');
    expect(await code(await shot('acc-a', id, reply.n, PNG_WITH_META))).toBe('shot_place');
    const adminUp = await adminShot(id, reply.n, PNG_WITH_META);
    expect(adminUp.status, await adminUp.clone().text()).toBe(200);
    const adminCard = AdminRequestCard.parse(await adminUp.json());
    expect(adminCard.shots.map((x) => x.n)).toEqual([mine.n, reply.n]);
    expect((await adminShot(id, reply.n, PNG_WITH_META)).status).toBe(200);
    // Не администратор платформы в Админку не загружает.
    expect(
      (await put('owner-a', `/api/admin/requests/shots?id=${id}&n=${reply.n}`, PNG_WITH_META))
        .status,
    ).toBe(403);
    // Автор видит снимки ответа администратора.
    const card = RequestCard.parse(await (await get('acc-a', `/api/requests/${id}`)).json());
    expect(card.shots).toHaveLength(3);
    const last = card.shots.at(-1)!;
    expect((await get('acc-a', `/api/requests/${id}/shots/${last.id}`)).status).toBe(302);
  });

  it('неверные параметры — 400', async () => {
    expect((await shot('acc-a', 'not-a-uuid', 0, PNG_WITH_META)).status).toBe(400);
    const { id } = await create('acc-a', 'Неверный номер');
    expect((await shot('acc-a', id, -1, PNG_WITH_META)).status).toBe(400);
    expect((await get('acc-a', `/api/requests/${id}/shots/x`)).status).toBe(400);
  });
});
