import type { MemoryStorage } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable } from '@buhuchet/db/testing';
import { ApiError, SitePublicPage, SiteState, type SiteSnapshot } from '@buhuchet/shared';
import {
  SITE_PHOTO_MAX_BYTES,
  SITE_PHOTO_UPLOADS_PER_HOUR,
  SITE_PHOTOS_MAX,
} from '@buhuchet/domain';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_ORIGIN, TEST_PASSWORD } from '../../testing';

/*
 * Сайт организации, этап 1: «Настройки сайта» и карта для поисковиков, пределы полки фото, картинки страницы
 * без входа (логотип, «Команда», обложки роликов), возврат версии и отказы Админки. Организация своя —
 * отдельно от site.test.ts.
 */

const { employees, organizations, orgSitePhotos, rateLimits } = schema;

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
type Snap = SiteSnapshot & { blocks: Array<Record<string, unknown> & { id: string; k: string }> };

const BASE = { hide: false, w: 12, h: 0, bg: '', an: '', ic: '' };

/** PNG из заголовка с размером: сервер читает тип и сторону из содержимого. */
function png(w: number, h: number, length = 33): Uint8Array {
  const b = new Uint8Array(length);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const v = new DataView(b.buffer);
  v.setUint32(16, w);
  v.setUint32(20, h);
  return b;
}

const code = async (res: Response) => ApiError.parse(await res.json()).error.code;

describe.skipIf(!databaseAvailable())('Сайт организации: настройки, пределы и картинки', () => {
  let f: Fixture;
  let owner: string;
  let acc: string;
  let ownerB: string;
  let admin: string;

  const call = (
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    cookie?: string,
    body?: unknown,
  ) => apiRequest(f.app, method, path, cookie, body);
  const putPhoto = (bytes: Uint8Array, cookie = owner) =>
    f.app.request('/api/org/site/photos?shape=wide', {
      method: 'PUT',
      headers: { origin: TEST_ORIGIN, cookie, 'content-type': 'image/png' },
      body: bytes,
    });
  const state = async (cookie = owner) => {
    const res = await call('GET', '/api/org/site', cookie);
    expect(res.status, await res.clone().text()).toBe(200);
    return SiteState.parse(await res.json());
  };
  /** Черновик с правкой `edit` сохранён и опубликован. */
  const publishWith = async (edit: (d: Snap) => void, cookie = owner) => {
    const s = await state(cookie);
    const draft = structuredClone(s.draft) as unknown as Snap;
    edit(draft);
    const saved = await call('PUT', '/api/org/site/draft', cookie, { version: s.version, draft });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const res = await call('POST', '/api/org/site/publish', cookie, {
      version: (await state(cookie)).version,
      rules: true,
    });
    expect(res.status, await res.clone().text()).toBe(200);
    return (await saved.json()) as { covers?: string[] };
  };
  const files = () => (f.deps.storage as MemoryStorage).files;
  const siteOn = async (cookie: string) => {
    const policy = (await (await call('GET', '/api/org/policy', cookie)).json()) as {
      version: number;
    };
    const res = await call('PATCH', '/api/org/policy', cookie, {
      version: policy.version,
      features: { site: true },
    });
    expect(res.status, await res.clone().text()).toBe(200);
  };

  beforeAll(async () => {
    f = await createStaffFixture();
    owner = await signIn(f.app, 'owner-a', TEST_PASSWORD);
    acc = await signIn(f.app, 'acc-a', TEST_PASSWORD);
    ownerB = await signIn(f.app, 'owner-b', TEST_PASSWORD);
    admin = await signIn(f.app, 'platform-admin', TEST_PASSWORD);
    await siteOn(owner);
    await siteOn(ownerB);
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await f?.t.drop();
  });

  it('фото до первого входа во вкладку — 404 site_none, файла в хранилище не остаётся', async () => {
    const before = files().size;
    const res = await putPhoto(png(100, 100), ownerB);
    expect(res.status).toBe(404);
    expect(await code(res)).toBe('site_none');
    expect(files().size).toBe(before);
  });

  it('пределы фото: больше 4 МБ — 413; больше 60 на полке — 400, обложки роликов не в счёт; больше 30 загрузок в час — 429', async () => {
    expect((await call('POST', '/api/org/site/open', owner)).status).toBe(200);
    const big = await putPhoto(png(100, 100, SITE_PHOTO_MAX_BYTES + 1));
    expect(big.status).toBe(413);
    expect(await code(big)).toBe('photo_too_large');

    const row = (i: number, yt: string | null = null) => ({
      id: crypto.randomUUID(),
      orgId: f.a.orgId,
      storageKey: `org/${f.a.orgId}/site-photo/limit-${yt ?? i}.png`,
      shape: 'wide' as const,
      width: 10,
      height: 10,
      bytes: 10,
      createdBy: f.a.ownerUserId,
      yt,
    });
    try {
      await f.t.admin.db
        .insert(orgSitePhotos)
        .values([
          ...Array.from({ length: SITE_PHOTOS_MAX - 1 }, (_, i) => row(i)),
          row(0, 'aaaaaaaaaaa'),
        ]);
      expect((await putPhoto(png(100, 100))).status).toBe(200);
      const before = files().size;
      const over = await putPhoto(png(100, 100));
      expect(over.status).toBe(400);
      expect(await code(over)).toBe('photo_max');
      expect(files().size).toBe(before);
    } finally {
      await f.t.admin.db.delete(orgSitePhotos).where(eq(orgSitePhotos.orgId, f.a.orgId));
    }

    try {
      await f.t.admin.db.insert(rateLimits).values(
        Array.from({ length: SITE_PHOTO_UPLOADS_PER_HOUR }, () => ({
          kind: 'site_photo',
          subject: f.a.orgId,
        })),
      );
      const often = await putPhoto(png(100, 100));
      expect(often.status).toBe(429);
      expect(await code(often)).toBe('photo_rate');
    } finally {
      await f.t.admin.db.delete(rateLimits).where(eq(rateLimits.kind, 'site_photo'));
    }
  });

  it('«Показывать в поиске»: без права — 403, устаревшая версия и чужая правка — 409, не по схеме — 400; карта для поисковиков — только опубликованные с включённым поиском', async () => {
    const put = async (body: Record<string, unknown>, cookie?: string) =>
      call('PUT', '/api/org/site/settings', cookie, body);
    const mapped = async () =>
      ((await (await call('GET', '/api/site-map')).json()) as { sites: { slug: string }[] }).sites
        .map((s) => s.slug)
        .filter((s) => s === 'org-a');
    // Пока не опубликован, сайта в карте нет.
    expect(await mapped()).toEqual([]);
    await publishWith(() => undefined);

    const { version } = await state();
    const body = { version, searchOn: true, recipients: null };
    expect((await put(body)).status).toBe(401);
    expect((await put(body, acc)).status).toBe(403);
    expect((await put({ ...body, searchOn: 'да' }, owner)).status).toBe(400);
    const stale = await put({ ...body, version: version - 1 }, owner);
    expect(stale.status).toBe(409);
    expect(await code(stale)).toBe('record_changed');

    expect((await put(body, owner)).status).toBe(200);
    expect((await state()).searchOn).toBe(true);
    expect(await mapped()).toEqual(['org-a']);
    const page = SitePublicPage.parse(await (await call('GET', '/api/site/org-a')).json());
    expect(page.searchOn).toBe(true);

    // Снятый сайт в карте не показывается, хотя «Показывать в поиске» включено.
    const off = (reason: string | null) =>
      call('POST', `/api/admin/sites/${f.a.orgId}/off`, admin, { reason });
    expect((await off('Проверка карты')).status).toBe(200);
    expect(await mapped()).toEqual([]);
    expect((await off(null)).status).toBe(200);
    expect(await mapped()).toEqual(['org-a']);

    const off2 = await put({ ...body, version: (await state()).version, searchOn: false }, owner);
    expect(off2.status).toBe(200);
    expect(await mapped()).toEqual([]);
  });

  it('картинки страницы: логотип и фото «Команды» — только свои; скрытый блок, выключенное фото и карточка без сотрудника — 404', async () => {
    const [emp] = await f.t.admin.db
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.id, f.people['acc-a']!.employeeId));
    const setKeys = async (org: string) => {
      const logo = `org/${org}/logo/site-test.png`;
      const photo = `org/${org}/employee-photo/site-test.jpg`;
      for (const key of [logo, photo]) {
        await f.deps.storage.put(key, png(10, 10), { contentType: 'image/png' });
      }
      await f.t.admin.db
        .update(organizations)
        .set({ logoKey: logo })
        .where(eq(organizations.id, f.a.orgId));
      await f.t.admin.db
        .update(employees)
        .set({ photoKey: photo })
        .where(eq(employees.id, emp!.id));
    };
    const card = (o: Record<string, unknown> = {}) => ({
      name: 'Асанова А.',
      role: 'Бухгалтер',
      photo: null,
      ...o,
    });
    await publishWith((d) => {
      d.blocks.splice(1, 0, {
        ...BASE,
        id: 'bteam',
        k: 'team',
        title: 'Команда',
        items: [card({ emp: emp!.id }), card({ emp: emp!.id, profPh: false }), card()],
      });
      d.blocks.splice(1, 0, {
        ...BASE,
        id: 'bteamhid',
        k: 'team',
        hide: true,
        title: 'Прежняя команда',
        items: [card({ emp: emp!.id })],
      });
    });
    const status = async (path: string) => (await call('GET', `/api/site/org-a/${path}`)).status;

    expect(await status('logo')).toBe(404);
    expect(await status('team/bteam/0')).toBe(404);
    await setKeys(f.a.orgId);
    expect(await status('logo')).toBe(302);
    expect(await status('team/bteam/0')).toBe(302);
    expect(await status('team/bteam/1')).toBe(404);
    expect(await status('team/bteam/2')).toBe(404);
    expect(await status('team/bteam/9')).toBe(404);
    expect(await status('team/bteamhid/0')).toBe(404);

    // Уволенный сотрудник — без фото; ключ файла другой организации посетителю не отдаётся.
    await f.t.admin.db.update(employees).set({ active: false }).where(eq(employees.id, emp!.id));
    expect(await status('team/bteam/0')).toBe(404);
    await f.t.admin.db.update(employees).set({ active: true }).where(eq(employees.id, emp!.id));
    await setKeys(f.b.orgId);
    expect(await status('logo')).toBe(404);
    expect(await status('team/bteam/0')).toBe(404);
  });

  it('обложка ролика: берётся с YouTube один раз и хранится у себя; не картинка — заставка; чужой номер ролика — 404', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46]);
    const asked: string[] = [];
    const env = f.deps.config.APP_ENV;
    vi.stubGlobal('fetch', async (url: string | URL) => {
      asked.push(String(url));
      // Второй ролик отвечает страницей вместо картинки.
      return String(url).includes('bbbbbbbbbbb')
        ? new Response('<html></html>', { status: 200 })
        : new Response(jpeg, { status: 200 });
    });
    // В окружении test обложки не берутся; у стенда своё имя куки сеанса — вход заново.
    f.deps.config.APP_ENV = 'staging';
    try {
      const staged = await signIn(f.app, 'owner-a', TEST_PASSWORD);
      const video = (d: Snap) => {
        d.blocks = d.blocks.filter((b) => b.id !== 'bvid');
        d.blocks.splice(1, 0, {
          ...BASE,
          id: 'bvid',
          k: 'video',
          title: 'Видео',
          items: ['aaaaaaaaaaa', 'bbbbbbbbbbb'].map((id) => ({
            url: `https://www.youtube.com/watch?v=${id}`,
            cap: 'Ролик',
          })),
        });
      };
      expect((await publishWith(video, staged)).covers).toEqual(['aaaaaaaaaaa']);
      expect(asked.filter((u) => u.includes('aaaaaaaaaaa'))).toEqual([
        'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg',
      ]);
      // Повторное сохранение за готовой обложкой не ходит.
      await publishWith(video, staged);
      expect(asked.filter((u) => u.includes('aaaaaaaaaaa'))).toHaveLength(1);
    } finally {
      f.deps.config.APP_ENV = env;
      vi.unstubAllGlobals();
    }
    const [row] = await f.t.admin.db
      .select({ key: orgSitePhotos.storageKey })
      .from(orgSitePhotos)
      .where(and(eq(orgSitePhotos.orgId, f.a.orgId), eq(orgSitePhotos.yt, 'aaaaaaaaaaa')));
    expect(files().has(row!.key)).toBe(true);
    const status = async (path: string, cookie?: string) =>
      (await call('GET', path, cookie)).status;
    expect(await status('/api/site/org-a/yt/aaaaaaaaaaa')).toBe(302);
    expect(await status('/api/site/org-a/yt/bbbbbbbbbbb')).toBe(404);
    expect(await status('/api/site/org-a/yt/ccccccccccc')).toBe(404);
    expect(await status('/api/org/site/yt/aaaaaaaaaaa', owner)).toBe(302);
    expect(await status('/api/org/site/yt/aaaaaaaaaaa', ownerB)).toBe(404);
    // Обложки на полке «Фото сайта» нет.
    expect((await state()).photos).toEqual([]);
  });

  it('прошлая версия своей организации открывается снимком; отказы: проверка неснятого, снятие без причины и без сайта, список и жалоба', async () => {
    await publishWith((d) => {
      d.blocks.find((b) => b.k === 'hero')!.title = 'Заголовок версии';
    });
    const { versions, version } = await state();
    const res = await call('GET', `/api/org/site/versions/${versions[0]!.id}`, owner);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Заголовок версии');

    const review = await call('POST', '/api/org/site/review', owner, { version });
    expect(review.status).toBe(400);
    expect(await code(review)).toBe('site_not_removed');

    const off = (orgId: string, reason: unknown) =>
      call('POST', `/api/admin/sites/${orgId}/off`, admin, { reason });
    expect((await off(f.a.orgId, '  ')).status).toBe(400);
    const none = await off(f.b.orgId, 'Причина');
    expect(none.status).toBe(404);
    expect(await code(none)).toBe('site_none');
    expect((await call('GET', '/api/admin/sites', owner)).status).toBe(403);

    const complain = (body: Record<string, unknown>) =>
      call('POST', '/api/site/org-a/complaint', undefined, body);
    expect((await complain({ reason: 'выдумано', text: '' })).status).toBe(400);
    expect((await complain({ reason: 'fraud', text: 'я'.repeat(1001) })).status).toBe(400);
  });
});
