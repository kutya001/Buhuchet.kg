import type { MemoryStorage } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable } from '@buhuchet/db/testing';
import {
  AdminSites,
  ApiError,
  SitePublicPage,
  SiteState,
  type SiteSnapshot,
} from '@buhuchet/shared';
import { SITE_VERSIONS_KEPT, siteBlockNew } from '@buhuchet/domain';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiRequest,
  createStaffFixture,
  linkTelegram,
  signIn,
  TEST_ORIGIN,
  TEST_PASSWORD,
} from '../../testing';

/*
 * Сайт организации (доработки 20.12.2026, сайт П1–П7; этап 1 плана стенда): конструктор, публикация, фото,
 * сайт без входа, жалобы и Админка. Проверки «Качества» карточки этапа: без входа — только опубликованная
 * копия; чужой сайт не открыть и не изменить; скрипт и опасная ссылка не проходят; в копию не попадают
 * номера сотрудников и их логины.
 */

const {
  auditLog,
  bellNotifications,
  organizations,
  orgSubscriptions,
  rateLimits,
  rolePermissions,
  telegramOutbox,
  users,
} = schema;

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
type Snap = SiteSnapshot & { blocks: Array<Record<string, unknown> & { id: string; k: string }> };

/** PNG из заголовка: подпись и IHDR с размером — сервер проверяет тип и размер по содержимому. */
function png(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const v = new DataView(b.buffer);
  v.setUint32(16, w);
  v.setUint32(20, h);
  return b;
}
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');

const apiErr = async (res: Response) => ApiError.parse(await res.json()).error;

describe.skipIf(!databaseAvailable())('Сайт организации: API', () => {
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

  const open = async (cookie = owner) => {
    const res = await call('POST', '/api/org/site/open', cookie);
    expect(res.status, await res.clone().text()).toBe(200);
    return SiteState.parse(await res.json());
  };
  const state = async (cookie = owner) => {
    const res = await call('GET', '/api/org/site', cookie);
    expect(res.status).toBe(200);
    return SiteState.parse(await res.json());
  };
  const draftOf = (s: SiteState) => structuredClone(s.draft) as unknown as Snap;
  const saveDraft = async (draft: Snap, cookie = owner, version?: number) =>
    call('PUT', '/api/org/site/draft', cookie, {
      version: version ?? (await state(cookie)).version,
      draft,
    });
  const publish = async (cookie = owner, rules = true) =>
    call('POST', '/api/org/site/publish', cookie, {
      version: (await state(cookie)).version,
      ...(rules ? { rules: true } : {}),
    });
  const visitor = (slug = 'org-a') => call('GET', `/api/site/${slug}`);
  const putPhoto = (bytes: Uint8Array, cookie = owner, shape = 'wide') =>
    f.app.request(`/api/org/site/photos?shape=${shape}`, {
      method: 'PUT',
      headers: { origin: TEST_ORIGIN, cookie, 'content-type': 'image/png' },
      body: bytes,
    });
  const policyVersion = async (cookie: string) =>
    ((await (await call('GET', '/api/org/policy', cookie)).json()) as { version: number }).version;
  const siteFeature = async (cookie: string, on: boolean) => {
    const res = await call('PATCH', '/api/org/policy', cookie, {
      version: await policyVersion(cookie),
      features: { site: on },
    });
    expect(res.status, await res.clone().text()).toBe(200);
  };
  const adminSites = async () => {
    const res = await call('GET', '/api/admin/sites', admin);
    expect(res.status).toBe(200);
    return AdminSites.parse(await res.json());
  };

  const userIdOf = async (login: string) => {
    const [row] = await f.t.admin.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.login, login));
    return row!.id;
  };
  /** События колокольчика и виды очереди Telegram человека с ключом события `site…`. */
  const siteNotices = async (userId: string) => {
    const bell = await f.t.admin.db
      .select({ event: bellNotifications.event, target: bellNotifications.targetKind })
      .from(bellNotifications)
      .where(eq(bellNotifications.userId, userId));
    const tg = await f.t.admin.db
      .select({
        kind: telegramOutbox.kind,
        key: telegramOutbox.dedupeKey,
        text: telegramOutbox.text,
      })
      .from(telegramOutbox)
      .where(eq(telegramOutbox.userId, userId));
    return {
      bell: bell.filter((b) => b.event.startsWith('site')).map((b) => `${b.event}:${b.target}`),
      tg: tg.filter((x) => x.kind.startsWith('site')).map((x) => x.kind),
      keys: tg.map((x) => x.key ?? ''),
      texts: tg.filter((x) => x.kind.startsWith('site')).map((x) => x.text),
    };
  };

  beforeAll(async () => {
    f = await createStaffFixture();
    owner = await signIn(f.app, 'owner-a', TEST_PASSWORD);
    acc = await signIn(f.app, 'acc-a', TEST_PASSWORD);
    ownerB = await signIn(f.app, 'owner-b', TEST_PASSWORD);
    admin = await signIn(f.app, 'platform-admin', TEST_PASSWORD);
    await siteFeature(owner, true);
    // Telegram владельца и администратора: сообщения о снятии, проверке и жалобе ложатся в очередь.
    await linkTelegram(f.app, owner, 7_120_001);
    await linkTelegram(f.app, admin, 7_120_002);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('без входа — 401; функция выключена — 403 site_off; без права «Управлять сайтом» и Админке — 403', async () => {
    expect((await call('POST', '/api/org/site/open')).status).toBe(401);
    const off = await call('POST', '/api/org/site/open', ownerB);
    expect(off.status).toBe(403);
    expect((await apiErr(off)).code).toBe('site_off');
    for (const cookie of [acc, admin]) {
      expect((await call('POST', '/api/org/site/open', cookie)).status).toBe(403);
      expect((await call('GET', '/api/org/site', cookie)).status).toBe(403);
    }
  });

  it('первый вход — черновик по шаблону и правка занята; второй сотрудник с правом только смотрит', async () => {
    const first = await open();
    expect(first.first).toBe(true);
    expect(first.lockedBy).toBeNull();
    expect(first.published).toBeNull();
    expect(first.visibility).toBe('nopub');
    expect(draftOf(first).blocks.at(0)?.k).toBe('head');
    expect(draftOf(first).blocks.at(-1)?.k).toBe('foot');
    expect((await open()).first).toBe(false);

    // Право «Управлять сайтом» бухгалтеру — правка занята владельцем: только просмотр, сохранить нельзя.
    const accSiteEdit = and(
      eq(rolePermissions.roleId, f.templateRole(f.a, 'acc')),
      eq(rolePermissions.permissionId, 'siteEdit'),
    );
    await f.t.admin.db
      .insert(rolePermissions)
      .values({ orgId: f.a.orgId, roleId: f.templateRole(f.a, 'acc'), permissionId: 'siteEdit' })
      .onConflictDoNothing();
    const seen = await open(acc);
    expect(seen.lockedBy).toBeTruthy();
    const locked = await saveDraft(draftOf(seen), acc, seen.version);
    expect(locked.status).toBe(409);
    expect((await apiErr(locked)).code).toBe('site_locked');
    // Владелец ушёл из вкладки — правка свободна.
    expect((await call('DELETE', '/api/org/site/lock', owner)).status).toBe(204);
    expect((await open(acc)).lockedBy).toBeNull();
    expect((await call('DELETE', '/api/org/site/lock', acc)).status).toBe(204);
    await f.t.admin.db.delete(rolePermissions).where(accSiteEdit);
    await open();
  });

  it('черновик сохраняется по версии строки: устаревшая версия — «запись изменена»', async () => {
    const s = await open();
    const d = draftOf(s);
    d.blocks[1]!.title = 'Бухгалтерия без забот';
    const ok = await saveDraft(d, owner, s.version);
    expect(ok.status, await ok.clone().text()).toBe(200);
    const stale = await saveDraft(d, owner, s.version);
    expect(stale.status).toBe(409);
    expect((await state()).draft).toMatchObject({ blocks: expect.any(Array) });
  });

  it('публикация: без согласия с правилами — 400; до публикации посетитель видит «Страница не найдена»; потом — только опубликованная копия, скрипт — текстом', async () => {
    expect((await visitor()).status).toBe(404);
    const s = await open();
    const d = draftOf(s);
    const hero = d.blocks.find((b) => b.k === 'hero')!;
    hero.title = '<script>alert(1)</script><img src=x onerror=alert(2)>';
    expect((await saveDraft(d, owner, s.version)).status).toBe(200);
    const noRules = await publish(owner, false);
    expect(noRules.status).toBe(400);
    expect((await apiErr(noRules)).code).toBe('site_rules');
    expect((await publish()).status).toBe(200);

    const page = SitePublicPage.parse(await (await visitor()).json());
    const shown = (page.snap.blocks as Snap['blocks']).find((b) => b.k === 'hero')!;
    // Текст хранится и отдаётся как есть: разметку экран показывает текстом (React экранирует).
    expect(shown.title).toBe('<script>alert(1)</script><img src=x onerror=alert(2)>');

    // Правка черновика посетителю не видна до новой публикации.
    const d2 = draftOf(await state());
    d2.blocks.find((b) => b.k === 'hero')!.title = 'Черновик, не для посетителя';
    expect((await saveDraft(d2)).status).toBe(200);
    const again = SitePublicPage.parse(await (await visitor()).json());
    expect(JSON.stringify(again.snap)).not.toContain('Черновик, не для посетителя');
    // Неизвестный адрес и сайт без функции отвечают так же.
    expect((await visitor('org-b')).status).toBe(404);
    expect((await visitor('no-such-org-site')).status).toBe(404);
  });

  it('опасное не проходит: второй блок «по одному», больше 40 блоков, цвет не «#rrggbb» — 400; кнопка не https, «javascript:» и чужой ролик посетителю не уходят', async () => {
    const base = draftOf(await open());
    const bad: Snap[] = [];
    const twice = structuredClone(base);
    const hero = twice.blocks.find((b) => b.k === 'hero')!;
    twice.blocks.splice(1, 0, { ...structuredClone(hero), id: 'bdup' });
    bad.push(twice);
    const many = structuredClone(base);
    let n = 0;
    for (let i = 0; i < 41; i++) {
      const about = siteBlockNew('about', { name: 'Организация А', head: null }, () => `bm${++n}`);
      many.blocks.splice(1, 0, about as Snap['blocks'][number]);
    }
    bad.push(many);
    const style = structuredClone(base);
    style.theme = { ...style.theme, accent: 'red;background:url(https://evil.example)' };
    bad.push(style);
    for (const d of bad) {
      const res = await saveDraft(d);
      expect(res.status, JSON.stringify(d.blocks.map((b) => b.k))).toBe(400);
    }
    // Неверную ссылку кнопки черновик хранит (окно проверки перед публикацией её покажет, как в прототипе),
    // но на странице посетителя её нет: ни ссылкой, ни текстом ответа.
    const links = structuredClone(base);
    links.blocks.splice(1, 0, {
      id: 'bvid',
      k: 'video',
      hide: false,
      w: 12,
      h: 0,
      bg: '',
      an: '',
      ic: '',
      title: 'Видео',
      items: [
        { url: 'https://evil.example/watch?v=dQw4w9WgXcQ', cap: '' },
        { url: 'https://youtu.be/dQw4w9WgXcQ', cap: 'Наш ролик' },
      ],
    });
    links.btns = [
      ...links.btns,
      { id: 'bjs', k: 'web', v: 'javascript:alert(1)', cap: '', head: false },
      { id: 'bhttp', k: 'web', v: 'http://example.com', cap: '', head: false },
      { id: 'bok', k: 'web', v: 'https://example.com/about', cap: '', head: false },
    ];
    expect((await saveDraft(links)).status).toBe(200);
    expect((await publish()).status).toBe(200);
    const text = await (await visitor()).text();
    expect(text).not.toContain('javascript:');
    expect(text).not.toContain('http://example.com');
    expect(text).toContain('https://example.com/about');
    expect(text).not.toContain('evil.example');
    expect(text).toContain('Наш ролик');
  });

  it('в опубликованную копию не попадают номер сотрудника, его логин и пароль', async () => {
    const s = await open();
    expect(s.team.length).toBeGreaterThan(0);
    const member = s.team[0]!;
    const d = draftOf(s);
    d.blocks.splice(d.blocks.length - 1, 0, {
      id: 'bteam',
      k: 'team',
      hide: false,
      w: 12,
      h: 0,
      bg: '',
      an: '',
      ic: '',
      title: 'Команда',
      items: [{ name: member.name, role: member.role, photo: null, emp: member.id }],
    });
    expect((await saveDraft(d, owner, s.version)).status).toBe(200);
    expect((await publish()).status).toBe(200);
    const text = await (await visitor()).text();
    expect(text).toContain(member.name);
    expect(text).not.toContain(member.id);
    // Имя карточки в тестовой организации — «Владелец owner-a»: логин проверяем полем, а не строкой.
    for (const secret of ['acc-a', '"login"', 'passwordHash', '"emp"', '"userId"']) {
      expect(text).not.toContain(secret);
    }
  });

  it('чужая организация: свой сайт, чужие фото и версии — 404', async () => {
    await siteFeature(ownerB, true);
    const b = await open(ownerB);
    expect(b.org.slug).toBe('org-b');
    const photo = await putPhoto(png(100, 80));
    expect(photo.status).toBe(200);
    const { id } = (await photo.json()) as { id: string };
    expect((await call('GET', `/api/org/site/photos/${id}`, ownerB)).status).toBe(404);
    expect((await call('DELETE', `/api/org/site/photos/${id}`, ownerB)).status).toBe(404);
    const versionA = (await state()).versions[0]!.id;
    expect((await call('GET', `/api/org/site/versions/${versionA}`, ownerB)).status).toBe(404);
    expect((await call('DELETE', '/api/org/site/lock', ownerB)).status).toBe(204);
    await siteFeature(ownerB, false);
  });

  it('фото: тип по содержимому, сторона не больше 2 560 px; удалённое с полки уходит из хранилища', async () => {
    await open();
    const svg = await putPhoto(SVG);
    expect(svg.status).toBe(400);
    expect((await apiErr(svg)).code).toBe('photo_type');
    const side = await putPhoto(png(2561, 100));
    expect(side.status).toBe(400);
    expect((await apiErr(side)).code).toBe('photo_side');
    const edge = await putPhoto(png(2560, 100));
    expect(edge.status).toBe(200);
    const { id: edgeId } = (await edge.json()) as { id: string };
    expect((await call('DELETE', `/api/org/site/photos/${edgeId}`, owner)).status).toBe(204);
    expect((await putPhoto(png(10, 10), acc)).status).toBe(403);

    const files = () => [...(f.deps.storage as MemoryStorage).files.keys()];
    const before = files().length;
    const res = await putPhoto(png(640, 480), owner, 'square');
    expect(res.status).toBe(200);
    const photo = (await res.json()) as { id: string; shape: string; width: number };
    expect(photo).toMatchObject({ shape: 'square', width: 640 });
    expect(files().length).toBe(before + 1);
    expect((await state()).photos.map((p) => p.id)).toContain(photo.id);
    expect((await call('DELETE', `/api/org/site/photos/${photo.id}`, owner)).status).toBe(204);
    expect(files().length).toBe(before);
    expect((await state()).photos.map((p) => p.id)).not.toContain(photo.id);
  });

  it('фото опубликованного сайта: «Удалить с полки» — 204, файл живёт, пока его показывают сайт и версии; скрытый блок и неверная ссылка 2ГИС посетителю не уходят', async () => {
    const files = () => [...(f.deps.storage as MemoryStorage).files.keys()];
    const upload = async () => {
      const res = await putPhoto(png(320, 200));
      expect(res.status).toBe(200);
      return ((await res.json()) as { id: string }).id;
    };
    const shown = await upload();
    const hidden = await upload();
    const d = draftOf(await open());
    const base = { hide: false, w: 12, h: 0, bg: '', an: '', ic: '' };
    d.blocks.splice(1, 0, { ...base, id: 'bgal', k: 'gallery', title: 'Галерея', photos: [shown] });
    d.blocks.splice(1, 0, {
      ...base,
      id: 'bhid',
      k: 'about',
      hide: true,
      title: 'Скрытый блок о нас',
      text: 'Прежний шаблон',
      photo: hidden,
    });
    const map = d.blocks.find((b) => b.k === 'map');
    if (map) map.gis = 'javascript:alert(1)';
    else
      d.blocks.splice(1, 0, {
        ...base,
        id: 'bmap',
        k: 'map',
        title: 'Как нас найти',
        own: true,
        addr: 'Бишкек',
        pt: null,
        gis: 'javascript:alert(1)',
      });
    expect((await saveDraft(d)).status).toBe(200);
    expect((await publish()).status).toBe(200);
    const text = await (await visitor()).text();
    expect(text).not.toContain('Скрытый блок о нас');
    expect(text).not.toContain(hidden);
    expect(text).not.toContain('javascript:');
    expect((await call('GET', `/api/site/org-a/photo/${shown}`)).status).toBe(302);
    expect((await call('GET', `/api/site/org-a/photo/${hidden}`)).status).toBe(404);

    // Убрали из черновика и с полки: строка остаётся с отметкой, файл — пока его показывает сайт.
    const keyOf = async (id: string) => {
      const [row] = await f.t.admin.db
        .select({ key: schema.orgSitePhotos.storageKey })
        .from(schema.orgSitePhotos)
        .where(eq(schema.orgSitePhotos.id, id));
      return row?.key ?? null;
    };
    const key = (await keyOf(shown))!;
    const d2 = draftOf(await state());
    d2.blocks = d2.blocks.filter((b) => b.id !== 'bgal' && b.id !== 'bhid');
    expect((await saveDraft(d2)).status).toBe(200);
    expect((await call('DELETE', `/api/org/site/photos/${shown}`, owner)).status).toBe(204);
    expect((await state()).photos.map((p) => p.id)).not.toContain(shown);
    expect(files()).toContain(key);
    expect((await call('GET', `/api/site/org-a/photo/${shown}`)).status).toBe(302);
    // Повторное удаление уже убранного — 404 (вернуть на полку нельзя).
    expect((await call('DELETE', `/api/org/site/photos/${shown}`, owner)).status).toBe(404);

    // Файл уходит, когда на фото не ссылаются ни сайт, ни хранимые версии «Истории».
    for (let i = 0; i < SITE_VERSIONS_KEPT; i++) {
      expect((await publish()).status).toBe(200);
    }
    expect(files()).not.toContain(key);
    expect(await keyOf(shown)).toBeNull();
    expect((await call('GET', `/api/site/org-a/photo/${shown}`)).status).toBe(404);
  });

  it('снятие администратором: посетитель — 404, публикация — 409; «Отправить на проверку» один раз; разрешили — сайт снова виден, всё в «Истории»; владельцам и администраторам — Telegram и колокольчик', async () => {
    const ownerId = await userIdOf('owner-a');
    const adminId = await userIdOf('platform-admin');
    expect(
      (await call('POST', `/api/admin/sites/${f.a.orgId}/off`, owner, { reason: 'x' })).status,
    ).toBe(403);
    const off = await call('POST', `/api/admin/sites/${f.a.orgId}/off`, admin, {
      reason: 'Чужой логотип',
    });
    expect(off.status).toBe(200);
    expect((await visitor()).status).toBe(404);
    const s = await state();
    expect(s.visibility).toBe('off');
    expect(s.offReason).toBe('Чужой логотип');
    const pub = await publish();
    expect(pub.status).toBe(409);
    expect((await apiErr(pub)).code).toBe('site_removed');
    // Владельцу — «Сайт снят с публикации» в Telegram и колокольчике (ведёт во вкладку «Сайт»).
    const offNotices = await siteNotices(ownerId);
    expect(offNotices.bell).toContain('site_off:site');
    expect(offNotices.tg).toContain('site');

    const sent = await call('POST', '/api/org/site/review', owner, {
      version: (await state()).version,
    });
    expect(sent.status).toBe(200);
    const twice = await call('POST', '/api/org/site/review', owner, {
      version: (await state()).version,
    });
    expect(twice.status).toBe(400);
    expect((await apiErr(twice)).code).toBe('site_review_sent');
    const row = (await adminSites()).sites.find((x) => x.orgId === f.a.orgId)!;
    expect(row.offReason).toBe('Чужой логотип');
    expect(row.reviewAt).not.toBeNull();
    // Администраторам — «Сайт отправлен на проверку» (прототип `siteAdmNotify('review')`), один раз.
    const review = await siteNotices(adminId);
    expect(review.bell).toEqual(['site_review:admin_site']);
    expect(review.tg).toEqual(['site']);
    expect(review.texts).toEqual(['Сайт отправлен на проверку: Организация А, buhuchet.kg/org-a']);

    expect(
      (await call('POST', `/api/admin/sites/${f.a.orgId}/off`, admin, { reason: null })).status,
    ).toBe(200);
    expect((await visitor()).status).toBe(200);
    const history = (await (await call('GET', '/api/org/site/history', owner)).json()) as {
      events: Array<{ action: string; reason: string | null; first: boolean }>;
    };
    const actions = history.events.map((e) => e.action);
    for (const a of ['site_publish', 'site_off', 'site_review', 'site_on'])
      expect(actions).toContain(a);
    // Первая публикация — с адресом сайта («Сайт организации опубликован: buhuchet.kg/org-a»).
    expect(
      history.events.filter((e) => e.action === 'site_publish' && e.first).map((e) => e.reason),
    ).toEqual(['buhuchet.kg/org-a']);
    expect((await siteNotices(ownerId)).bell).toContain('site_on:site');
  });

  it('подписка не оплачена: до 30 дней — без форм, дольше — «Страница не найдена»; заблокированная организация — 404', async () => {
    // Часы тестов — 18.10.2026. Доступ организации при неоплате закрыт (кроме «Подписки») — смотрим посетителем.
    const setPaid = (paidUntil: string) =>
      f.t.admin.db
        .update(orgSubscriptions)
        .set({ paidUntil })
        .where(eq(orgSubscriptions.orgId, f.a.orgId));
    const setStatus = (status: 'active' | 'blocked') =>
      f.t.admin.db.update(organizations).set({ status }).where(eq(organizations.id, f.a.orgId));
    try {
      await setPaid('2026-10-01');
      const soon = SitePublicPage.parse(await (await visitor()).json());
      expect(soon.formsOff).toBe(true);
      await setPaid('2026-09-10');
      expect((await visitor()).status).toBe(404);
    } finally {
      await setPaid('2099-12-31');
    }
    const paid = SitePublicPage.parse(await (await visitor()).json());
    expect(paid.formsOff).toBe(false);
    try {
      await setStatus('blocked');
      expect((await visitor()).status).toBe(404);
    } finally {
      await setStatus('active');
    }
    expect((await visitor()).status).toBe(200);
  });

  it('жалоба: поле-ловушка — «принято» без записи; больше 3 в час — 429; разобрать можно один раз', async () => {
    const complain = (body: Record<string, unknown>) =>
      call('POST', '/api/site/org-a/complaint', undefined, body);
    const count = async () =>
      (await adminSites()).complaints.filter((c) => c.orgId === f.a.orgId).length;
    const start = await count();
    expect(
      (await complain({ reason: 'fraud', text: 'робот', website: 'spam.example' })).status,
    ).toBe(200);
    expect(await count()).toBe(start);
    expect(
      (
        await call('POST', '/api/site/no-such-site/complaint', undefined, {
          reason: 'fraud',
          text: '',
        })
      ).status,
    ).toBe(404);
    for (let i = 0; i < 3; i++) {
      expect((await complain({ reason: 'stolen', text: `Фото с чужого сайта ${i}` })).status).toBe(
        200,
      );
    }
    const limited = await complain({ reason: 'stolen', text: 'ещё' });
    expect(limited.status).toBe(429);
    expect(await count()).toBe(start + 3);
    // Администраторам — Telegram и колокольчик (ведёт в «Жалобы»); в истории организации — причина без текста.
    const adminId = await userIdOf('platform-admin');
    const notices = await siteNotices(adminId);
    expect(notices.bell.filter((b) => b === 'site_complaint:admin_site')).toHaveLength(3);
    expect(notices.tg.filter((k) => k === 'site_complaint')).toHaveLength(3);
    const history = await f.t.admin.db
      .select({ reason: auditLog.reason, actor: auditLog.actorUserId })
      .from(auditLog)
      .where(and(eq(auditLog.orgId, f.a.orgId), eq(auditLog.action, 'site_complaint')));
    expect(history).toHaveLength(3);
    expect(history.every((h) => h.reason === 'stolen' && h.actor === null)).toBe(true);
    // Текста жалоб организация не видит; в «Истории сайта» — только причина, без автора (прототип `log`).
    expect(JSON.stringify(await state())).not.toContain('Фото с чужого сайта');
    const events = (await (await call('GET', '/api/org/site/history', owner)).json()) as {
      events: Array<{ action: string; reason: string | null; by: string | null }>;
    };
    const cmp = events.events.filter((e) => e.action === 'site_complaint');
    expect(cmp).toHaveLength(3);
    expect(cmp.every((e) => e.reason === 'stolen' && e.by === null)).toBe(true);
    expect(JSON.stringify(events)).not.toContain('Фото с чужого сайта');

    const c = (await adminSites()).complaints.find((x) => x.status === 'new')!;
    const done = (cookie: string) =>
      call('POST', `/api/admin/site-complaints/${c.id}/done`, cookie, {
        resolution: 'Нарушения нет',
      });
    expect((await done(owner)).status).toBe(403);
    expect((await done(admin)).status).toBe(204);
    expect((await done(admin)).status).toBe(404);
  });

  it('жалобы со всех адресов: не больше 10 в час на сайт и 30 на все сайты — дальше 429 и оповещение администратору', async () => {
    const complainFrom = (ip: string) =>
      f.app.request('/api/site/org-a/complaint', {
        method: 'POST',
        headers: { origin: TEST_ORIGIN, 'content-type': 'application/json', 'x-forwarded-for': ip },
        body: JSON.stringify({ reason: 'other', text: `Жалоба с адреса ${ip}` }),
      });
    const kinds = ['site_complaint_site', 'site_complaint_all'];
    const adminId = await userIdOf('platform-admin');
    const alerts = async () =>
      (await siteNotices(adminId)).keys.filter((k) => k.includes('site-complaints'));
    try {
      await f.t.admin.db.delete(rateLimits).where(inArray(rateLimits.kind, kinds));
      // 10 жалоб с разных адресов — 200, следующая — 429.
      for (let i = 1; i <= 10; i++) expect((await complainFrom(`198.18.40.${i}`)).status).toBe(200);
      // Очередь администратора разобрана: оповещение отправляется сразу, и отправка не ждёт прежние сообщения
      // (Telegram — не чаще сообщения в секунду в чат).
      await f.t.admin.db
        .delete(telegramOutbox)
        .where(and(eq(telegramOutbox.userId, adminId), eq(telegramOutbox.status, 'pending')));
      const perSite = await complainFrom('198.18.40.100');
      expect(perSite.status).toBe(429);
      expect((await apiErr(perSite)).code).toBe('complaint_rate');
      // Счёт сайта — по организации, а не по адресу: смена адреса его не обнуляет. Для общего предела счёт
      // сброшен, на всю платформу — уже 30 за час.
      const dropped = await f.t.admin.db
        .delete(rateLimits)
        .where(and(eq(rateLimits.kind, 'site_complaint_site'), eq(rateLimits.subject, f.a.orgId)))
        .returning({ kind: rateLimits.kind });
      expect(dropped.length).toBeGreaterThanOrEqual(10);
      await f.t.admin.db
        .insert(rateLimits)
        .values(Array.from({ length: 20 }, () => ({ kind: 'site_complaint_all', subject: 'all' })));
      const all = await complainFrom('198.18.41.1');
      expect(all.status).toBe(429);
      expect((await apiErr(all)).code).toBe('complaint_rate');
      // Оповещение — не чаще раза в час: два отказа, одно сообщение в очереди администратора.
      expect(await alerts()).toHaveLength(1);
    } finally {
      await f.t.admin.db.delete(rateLimits).where(inArray(rateLimits.kind, kinds));
    }
  });

  it('шаблоны: только администратор платформы; новый — без правки программы и виден организациям; устаревшая версия — 409', async () => {
    const body = {
      code: 'e2e-api-tpl',
      name: 'Проверочный',
      description: 'Шаблон из теста',
      style: 'std',
      theme: { accent: '#2563eb', mode: 'white', font: 'inter', radius: 'm', anim: 'up' },
      blocks: ['head', 'hero', { k: 'about', w: 6 }, { k: 'services', w: 6 }, 'foot'],
      active: true,
      sort: 500,
      version: null,
    };
    expect((await call('PUT', '/api/admin/site-templates', owner, body)).status).toBe(403);
    const created = await call('PUT', '/api/admin/site-templates', admin, body);
    expect(created.status, await created.clone().text()).toBe(200);
    const { version } = (await created.json()) as { version: number };
    expect((await call('PUT', '/api/admin/site-templates', admin, body)).status).toBe(409);
    expect(
      (
        await call('PUT', '/api/admin/site-templates', admin, {
          ...body,
          name: 'Проверочный 2',
          version,
        })
      ).status,
    ).toBe(200);
    expect(
      (await call('PUT', '/api/admin/site-templates', admin, { ...body, version })).status,
    ).toBe(409);
    expect((await state()).templates.map((x) => x.code)).toContain('e2e-api-tpl');
    const noHead = await call('PUT', '/api/admin/site-templates', admin, {
      ...body,
      code: 'e2e-api-nohead',
      blocks: ['hero', 'foot'],
    });
    expect(noHead.status).toBe(400);
  });
});
