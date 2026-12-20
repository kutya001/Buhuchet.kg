import type { MemoryStorage } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable } from '@buhuchet/db/testing';
import { PHOTO_MAX_BYTES } from '@buhuchet/domain';
import {
  ApiError,
  BellPage,
  Employee,
  MeResponse,
  PhotoAskInfo,
  PhotoAskSent,
  PhotoSaved,
} from '@buhuchet/shared';
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_ORIGIN, TEST_PASSWORD } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/** Готовое фото, как его отправляет браузер: заголовок JPEG с кадром `w` × `h` (размер — из заголовка). */
const jpeg = (w: number, h: number, tag = 0) =>
  new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0x00,
    0x10,
    0x4a,
    0x46,
    0x49,
    0x46,
    0x00,
    0x01,
    0x01,
    0x00,
    0x00,
    0x01,
    0x00,
    0x01,
    0x00,
    tag,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    h >> 8,
    h & 0xff,
    w >> 8,
    w & 0xff,
    0x03,
    0x01,
    0x22,
    0x00,
    0x02,
    0x11,
    0x01,
    0x03,
    0x11,
    0x01,
    0xff,
    0xd9,
  ]);
const JPEG = jpeg(512, 512);
const JPEG2 = jpeg(512, 512, 1);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

async function apiErr(res: Response) {
  return ApiError.parse(await res.json()).error;
}

/**
 * Фото профиля (доработки 20.12.2026, П6; прототип v214 modules/profile.js): своё фото в «Мой профиль»,
 * чужое убирает только право «Сотрудники и роли», картинку видят коллеги своей организации по ссылке на
 * 15 минут, «Попросить дополнить профиль» — владелец, раз в день; строка «Дополните профиль» — один раз.
 */
describe.skipIf(!databaseAvailable())('Сотрудники: фото профиля (П6)', () => {
  let f: Fixture;
  let owner: string;
  let acc: string;
  let hr: string;
  let chief: string;
  let ownerB: string;
  let accB: string;
  let admin: string;

  const call = (method: 'GET' | 'POST' | 'DELETE', path: string, cookie?: string) =>
    apiRequest(f.app, method, path, cookie);

  const putPhoto = (bytes: Uint8Array, cookie?: string) =>
    f.app.request('/api/profile/photo', {
      method: 'PUT',
      headers: {
        origin: TEST_ORIGIN,
        'content-type': 'image/jpeg',
        ...(cookie ? { cookie } : {}),
      },
      body: bytes,
    });

  const files = () => (f.deps.storage as MemoryStorage).files;
  const photoFiles = (orgId: string) =>
    [...files().keys()].filter((k) => k.startsWith(`org/${orgId}/employee-photo/`));

  const me = async (cookie: string) =>
    MeResponse.parse(await (await call('GET', '/api/auth/me', cookie)).json());

  const employee = async (id: string, cookie = owner) => {
    const res = await call('GET', `/api/staff/${id}`, cookie);
    expect(res.status, await res.clone().text()).toBe(200);
    return Employee.parse(await res.json());
  };

  const bell = async (cookie: string) => {
    const res = await call('GET', '/api/bell', cookie);
    expect(res.status, await res.clone().text()).toBe(200);
    return BellPage.parse(await res.json()).items;
  };

  const lastHistory = async (entity: string, entityId: string) => {
    const [entry] = await f.t.admin.db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entity, entity), eq(schema.auditLog.entityId, entityId)))
      .orderBy(desc(schema.auditLog.id))
      .limit(1);
    return entry;
  };

  beforeAll(async () => {
    f = await createStaffFixture();
    owner = await signIn(f.app, 'owner-a', TEST_PASSWORD);
    acc = await signIn(f.app, 'acc-a', TEST_PASSWORD);
    hr = await signIn(f.app, 'hr-a', TEST_PASSWORD);
    chief = await signIn(f.app, 'chief-a', TEST_PASSWORD);
    ownerB = await signIn(f.app, 'owner-b', TEST_PASSWORD);
    accB = await signIn(f.app, 'acc-b', TEST_PASSWORD);
    admin = await signIn(f.app, 'platform-admin', TEST_PASSWORD);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('своё фото: загрузить, заменить (прежний файл удалён), коллеги видят по ссылке, история без ключа', async () => {
    const accId = f.people['acc-a']!.employeeId;
    const res = await putPhoto(JPEG, acc);
    expect(res.status, await res.clone().text()).toBe(200);
    const saved = PhotoSaved.parse(await res.json());
    expect(saved.photo).toMatch(/^[0-9a-f]{12}$/);
    const [key] = photoFiles(f.a.orgId);
    expect(key).toMatch(new RegExp(`^org/${f.a.orgId}/employee-photo/[0-9a-f-]{36}$`));
    expect(files().get(key!)).toEqual({ body: JPEG, contentType: 'image/jpeg' });

    // Метка одна и та же в ответе, «Мой профиль» и карточке сотрудника.
    expect((await me(acc)).employee?.photo).toBe(saved.photo);
    const card = await employee(accId);
    expect(card.photo).toBe(saved.photo);
    expect(card.version).toBe(saved.version);
    expect((await me(owner)).employee?.photo).toBeNull();

    // Любой сотрудник организации — переход на подписанную ссылку на 15 минут; кэш браузера — 10 минут.
    for (const cookie of [owner, acc, chief]) {
      const link = await call('GET', `/api/staff/${accId}/photo?v=${saved.photo}`, cookie);
      expect(link.status).toBe(302);
      expect(link.headers.get('location')).toBe(`memory://${key}?expires=900&inline=image%2Fjpeg`);
      expect(link.headers.get('cache-control')).toBe('private, max-age=600');
    }
    expect((await call('GET', `/api/staff/${accId}/photo`)).status).toBe(401);

    // В историю сотрудника — только факт смены фото, без ключа хранилища.
    expect((await lastHistory('employee', accId))?.changes).toEqual([{ field: 'photoKey' }]);

    const again = await putPhoto(JPEG2, acc);
    expect(again.status).toBe(200);
    const replaced = PhotoSaved.parse(await again.json());
    expect(replaced.photo).not.toBe(saved.photo);
    expect(replaced.version).toBe(saved.version + 1);
    const keys = photoFiles(f.a.orgId);
    expect(keys).toHaveLength(1);
    expect(keys[0]).not.toBe(key);
    expect(files().get(keys[0]!)?.body).toEqual(JPEG2);
  });

  it('не JPEG, больше 512 КБ, без входа, администратор платформы — отказ, лишних файлов нет', async () => {
    const before = [...files().keys()];
    const png = await putPhoto(PNG, chief);
    expect(png.status).toBe(400);
    expect(await apiErr(png)).toMatchObject({
      code: 'photo_type',
      message: 'Фото профиля — картинка JPG',
    });

    // Огромная картинка в маленьком файле: размер из заголовка больше 512 × 512 — отказ.
    const wide = await putPhoto(jpeg(4000, 4000), chief);
    expect(wide.status).toBe(400);
    expect(await apiErr(wide)).toMatchObject({ code: 'photo_side' });
    // Заголовок JPEG без кадра — не картинка.
    const bare = await putPhoto(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]), chief);
    expect(await apiErr(bare)).toMatchObject({ code: 'photo_type' });

    const big = new Uint8Array(PHOTO_MAX_BYTES + 1);
    big.set(JPEG);
    const tooBig = await putPhoto(big, chief);
    expect(tooBig.status).toBe(413);
    expect(await apiErr(tooBig)).toMatchObject({ code: 'photo_too_large' });

    expect((await putPhoto(JPEG)).status).toBe(401);
    expect((await putPhoto(JPEG, admin)).status).toBe(403);
    expect((await call('DELETE', '/api/profile/photo', admin)).status).toBe(403);
    expect([...files().keys()]).toEqual(before);
    expect((await me(chief)).employee?.photo).toBeNull();
  });

  it('чужое фото убирает только право «Сотрудники и роли», по версии; чужая организация не видна', async () => {
    const accId = f.people['acc-a']!.employeeId;
    const { version } = await employee(accId);

    // Без права «Сотрудники и роли» (бухгалтер, даже своё — через карточку) — 403, фото на месте.
    const denied = await call('DELETE', `/api/staff/${accId}/photo?version=${version}`, acc);
    expect(denied.status).toBe(403);
    // Организация Б: фото сотрудника А не открывается и не убирается.
    expect((await call('GET', `/api/staff/${accId}/photo`, accB)).status).toBe(404);
    expect(
      (await call('DELETE', `/api/staff/${accId}/photo?version=${version}`, ownerB)).status,
    ).toBe(404);
    expect(photoFiles(f.a.orgId)).toHaveLength(1);

    // Устаревшая версия — «запись изменена другим пользователем».
    const stale = await call('DELETE', `/api/staff/${accId}/photo?version=${version - 1}`, hr);
    expect(stale.status).toBe(409);
    expect(await apiErr(stale)).toMatchObject({ code: 'record_changed' });

    const res = await call('DELETE', `/api/staff/${accId}/photo?version=${version}`, hr);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(PhotoSaved.parse(await res.json()).photo).toBeNull();
    expect(photoFiles(f.a.orgId)).toHaveLength(0);
    expect((await me(acc)).employee?.photo).toBeNull();
    const entry = await lastHistory('employee', accId);
    expect(entry?.changes).toEqual([{ field: 'photoKey' }]);
    expect(entry?.actorUserId).toBe(f.people['hr-a']!.userId);

    // Фото нет — 404 и на ссылку, и на повторное «Убрать фото».
    expect((await call('GET', `/api/staff/${accId}/photo`, owner)).status).toBe(404);
    const { version: v2 } = await employee(accId);
    const none = await call('DELETE', `/api/staff/${accId}/photo?version=${v2}`, hr);
    expect(none.status).toBe(404);
    expect(await apiErr(none)).toMatchObject({ code: 'photo_none' });
  });

  it('«Убрать фото» в «Мой профиль»: снова инициалы, файл удалён', async () => {
    expect((await putPhoto(JPEG, chief)).status).toBe(200);
    expect(photoFiles(f.a.orgId)).toHaveLength(1);
    const res = await call('DELETE', '/api/profile/photo', chief);
    expect(res.status).toBe(200);
    expect(PhotoSaved.parse(await res.json()).photo).toBeNull();
    expect(photoFiles(f.a.orgId)).toHaveLength(0);
    expect((await call('DELETE', '/api/profile/photo', chief)).status).toBe(404);
  });

  it('«Дополните профиль: добавьте фото» кладёт миграция при выходе правки: добавленным позже — нет', async () => {
    // Сотрудники тестовой организации созданы после миграций — строки нет ни у кого.
    expect((await bell(chief)).filter((i) => i.event === 'profile_fill')).toHaveLength(0);
    // Фото у hr — для «Попросить дополнить профиль» ниже.
    expect((await putPhoto(JPEG, hr)).status).toBe(200);
  });

  it('«Попросить дополнить профиль»: только владелец, сотрудникам без фото, не чаще раза в день', async () => {
    for (const cookie of [acc, hr, chief]) {
      expect((await call('GET', '/api/staff/photo-ask', cookie)).status).toBe(403);
      expect((await call('POST', '/api/staff/photo-ask', cookie)).status).toBe(403);
    }

    const infoRes = await call('GET', '/api/staff/photo-ask', owner);
    expect(infoRes.status, await infoRes.clone().text()).toBe(200);
    const info = PhotoAskInfo.parse(await infoRes.json());
    // Организация А: владелец, chief, acc, hr, senior — фото только у hr; владелец в список не входит.
    expect(info.active).toBe(5);
    expect(info.withPhoto).toBe(1);
    expect(info.missing.map((e) => e.shortName).sort()).toEqual(['acc-a', 'chief-a', 'senior-a']);

    const sentRes = await call('POST', '/api/staff/photo-ask', owner);
    expect(sentRes.status).toBe(200);
    expect(PhotoAskSent.parse(await sentRes.json()).sent).toBe(3);
    const ownerName = (await me(owner)).employee!.shortName;
    const asked = (await bell(acc)).filter((i) => i.event === 'profile_ask');
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      text: `Дополните профиль: добавьте фото. Просит ${ownerName}`,
      open: { kind: 'profile' },
    });
    expect((await bell(hr)).filter((i) => i.event === 'profile_ask')).toHaveLength(0);
    expect((await bell(owner)).filter((i) => i.event === 'profile_ask')).toHaveLength(0);
    expect((await lastHistory('organization', f.a.orgId))?.changes).toEqual([
      { field: 'profileAsk', to: 3 },
    ]);

    // Второй раз за день — никому.
    const twice = await call('POST', '/api/staff/photo-ask', owner);
    expect(PhotoAskSent.parse(await twice.json()).sent).toBe(0);
    expect((await bell(acc)).filter((i) => i.event === 'profile_ask')).toHaveLength(1);

    // Организация Б не задета.
    expect((await bell(accB)).filter((i) => i.event === 'profile_ask')).toHaveLength(0);
    const infoB = PhotoAskInfo.parse(
      await (await call('GET', '/api/staff/photo-ask', ownerB)).json(),
    );
    expect(infoB.missing.map((e) => e.shortName)).toEqual(['acc-b']);
  });
});
