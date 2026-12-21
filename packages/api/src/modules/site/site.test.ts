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
import { siteBlockNew } from '@buhuchet/domain';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_ORIGIN, TEST_PASSWORD } from '../../testing';

/*
 * Сайт организации (доработки 20.12.2026, сайт П1–П7; этап 1 плана стенда): конструктор, публикация, фото,
 * сайт без входа, жалобы и Админка. Проверки «Качества» карточки этапа: без входа — только опубликованная
 * копия; чужой сайт не открыть и не изменить; скрипт и опасная ссылка не проходят; в копию не попадают
 * номера сотрудников и их логины.
 */

const { organizations, orgSubscriptions, rolePermissions } = schema;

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

  beforeAll(async () => {
    f = await createStaffFixture();
    owner = await signIn(f.app, 'owner-a', TEST_PASSWORD);
    acc = await signIn(f.app, 'acc-a', TEST_PASSWORD);
    ownerB = await signIn(f.app, 'owner-b', TEST_PASSWORD);
    admin = await signIn(f.app, 'platform-admin', TEST_PASSWORD);
    await siteFeature(owner, true);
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

  it('в опубликованную копию не попадают номер сотрудника, его логин и телефон', async () => {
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

  it('фото: тип по содержимому, не больше 1 920 px; удалённое с полки уходит из хранилища', async () => {
    await open();
    const svg = await putPhoto(SVG);
    expect(svg.status).toBe(400);
    expect((await apiErr(svg)).code).toBe('photo_type');
    const side = await putPhoto(png(3000, 100));
    expect(side.status).toBe(400);
    expect((await apiErr(side)).code).toBe('photo_side');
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

  it('снятие администратором: посетитель — 404, публикация — 409; «Отправить на проверку» один раз; разрешили — сайт снова виден, всё в «Истории»', async () => {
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

    expect(
      (await call('POST', `/api/admin/sites/${f.a.orgId}/off`, admin, { reason: null })).status,
    ).toBe(200);
    expect((await visitor()).status).toBe(200);
    const history = (await (await call('GET', '/api/org/site/history', owner)).json()) as {
      events: Array<{ action: string }>;
    };
    const actions = history.events.map((e) => e.action);
    for (const a of ['site_publish', 'site_off', 'site_review', 'site_on'])
      expect(actions).toContain(a);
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
    // Организация жалоб не видит: их нет ни в состоянии сайта, ни в списках организации.
    expect(JSON.stringify(await state())).not.toContain('Фото с чужого сайта');

    const c = (await adminSites()).complaints.find((x) => x.status === 'new')!;
    const done = (cookie: string) =>
      call('POST', `/api/admin/site-complaints/${c.id}/done`, cookie, {
        resolution: 'Нарушения нет',
      });
    expect((await done(owner)).status).toBe(403);
    expect((await done(admin)).status).toBe(204);
    expect((await done(admin)).status).toBe(404);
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
