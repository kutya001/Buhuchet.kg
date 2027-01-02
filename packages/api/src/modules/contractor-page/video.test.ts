import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  Contractor,
  ContractorPage,
  LandingVideoOpened,
  PublicPage,
  VideoAdminCard,
  VideoAdminSaved,
  VideoViewList,
} from '@buhuchet/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_ORIGIN, TEST_PASSWORD } from '../../testing';
import {
  PAGE_VIDEO_COVER_RATE_LIMIT,
  PAGE_VIDEO_PLAY_RATE_LIMIT,
  PAGE_VIDEO_SEEN_RATE_LIMIT,
} from './video';

// Видео «для контрагентов» в «Помощи» на странице контрагента (решение заказчика 24.12.2026; прототип
// v220 `vidClient`): страница публичная — видео отдаётся только браузеру, где она открыта по коду.

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

describe.skipIf(!databaseAvailable())('Страница контрагента: видео в «Помощи»', () => {
  let f: Fixture;
  let owner: string;
  let ownerB: string;
  let admin: string;
  let path: string;
  /** Cookie страницы после верного кода. */
  let cookie: string;
  /** Ввести код ещё раз — новый cookie той же страницы. */
  let enter: () => Promise<string>;
  let client: { id: string; version: number };
  let staff: { id: string };
  let draft: { id: string };
  /** Видео для контрагентов, снятое с публикации. */
  let off: { id: string };
  let contractorId: string;

  const call = (method: 'GET' | 'POST' | 'PUT', url: string, auth?: string, body?: unknown) =>
    apiRequest(f.app, method, url, auth, body);
  const ok = async (res: Response, status = 200) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return res.json();
  };
  const page = async (auth: string, inn: string, responsible: string, slug: string) => {
    const cp = Contractor.parse(
      await ok(
        await call('POST', '/api/contractors', auth, {
          name: `ОсОО «${inn}»`,
          inn,
          phone: '+996505890076',
          kind: 'regular',
          formCode: 'ФС-01',
          regimeCode: 'РЕЖ-01',
          gked: '46.34.0',
          gkedExtra: [],
          bases: [],
          startDate: '2024-07-16',
          responsibleEmployeeId: responsible,
          tariff: { amount: 0, period: 'M' },
        }),
        201,
      ),
    );
    const { code } = ContractorPage.parse(
      await ok(await call('POST', `/api/contractors/${cp.id}/page/enable`, auth)),
    );
    const enter = async () => {
      const res = await f.app.request(`/api/page/${slug}/${inn}/code`, {
        method: 'POST',
        headers: { origin: TEST_ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      expect(res.status).toBe(200);
      return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
    };
    return { contractorId: cp.id, path: `${slug}/${inn}`, cookie: await enter(), enter };
  };
  const video = async (patch: Record<string, unknown>, publish = true) =>
    VideoAdminSaved.parse(
      await ok(
        await call('POST', '/api/admin/videos', admin, {
          title: 'Ваша страница: что где',
          kind: 'pres',
          source: 'yt',
          yt: 'https://youtu.be/dQw4w9WgXcQ',
          ytDuration: 75,
          cover: 'none',
          description: 'Как пользоваться страницей',
          module: null,
          tab: null,
          article: null,
          ord: 1,
          audience: 'client',
          ...patch,
          publish,
        }),
        201,
      ),
    ).video;
  const visit = async (at: string, pageCookie?: string) =>
    PublicPage.parse(
      await ok(
        await f.app.request(`/api/page/${at}`, {
          headers: pageCookie ? { cookie: pageCookie } : {},
        }),
      ),
    );
  const get = (what: 'play' | 'cover', id: string, pageCookie?: string, at = path) =>
    f.app.request(`/api/page/${at}/videos/${id}/${what}`, {
      headers: pageCookie ? { cookie: pageCookie } : {},
    });
  const seen = (id: string, body: unknown, pageCookie?: string) =>
    f.app.request(`/api/page/${path}/videos/${id}/seen`, {
      method: 'POST',
      headers: {
        origin: TEST_ORIGIN,
        'content-type': 'application/json',
        ...(pageCookie ? { cookie: pageCookie } : {}),
      },
      body: JSON.stringify(body),
    });
  const refused = async (res: Response) => {
    expect(res.status).toBe(404);
    expect(ApiError.parse(await res.json()).error.code).toBe('page_unavailable');
  };
  const guests = async () =>
    VideoViewList.parse(await ok(await call('GET', '/api/admin/video-views', admin))).guests ?? [];

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    for (const orgId of [f.a.orgId, f.b.orgId]) {
      await f.t.admin.db
        .update(schema.orgSettings)
        .set({ features: { cppage: true, fee: true } })
        .where(eq(schema.orgSettings.orgId, orgId));
    }
    [owner, ownerB, admin] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'owner-b', TEST_PASSWORD),
      signIn(f.app, 'platform-admin', TEST_PASSWORD),
    ]);
    ({ contractorId, path, cookie, enter } = await page(
      owner,
      '03744097401861',
      f.people['acc-a']!.employeeId,
      'org-a',
    ));
    client = await video({});
    staff = await video({ title: 'Для сотрудников', audience: 'all' });
    draft = await video({ title: 'Черновик для клиента' }, false);
    const taken = await video({ title: 'Снятое для клиента' });
    await ok(
      await call('POST', `/api/admin/videos/${taken.id}/off`, admin, {
        version: taken.version,
        off: true,
      }),
    );
    off = taken;
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('открытая страница получает опубликованные видео для контрагентов, по порядку и без лишнего', async () => {
    const early = await video({ title: 'Сначала это', ord: 0 });
    const open = await visit(path, cookie);
    if (open.state !== 'open') throw new Error(open.state);
    expect(open.page.videos).toEqual([
      {
        id: early.id,
        title: 'Сначала это',
        source: 'yt',
        ytId: 'dQw4w9WgXcQ',
        duration: 75,
        description: 'Как пользоваться страницей',
        cover: false,
      },
      expect.objectContaining({ id: client.id, title: 'Ваша страница: что где' }),
    ]);
    // Без кода страница не говорит ни об одном видео.
    expect(JSON.stringify(await visit(path))).not.toContain(client.id);
    await ok(
      await call('POST', `/api/admin/videos/${early.id}/off`, admin, {
        version: early.version,
        off: true,
      }),
    );
    const after = await visit(path, cookie);
    if (after.state !== 'open') throw new Error(after.state);
    expect(after.page.videos.map((v) => v.id)).toEqual([client.id]);
  });

  it('чем играть: разделы и субтитры — только открытой странице; без кода и для другого видео — 404', async () => {
    await ok(
      await call('PUT', `/api/admin/videos/${client.id}/guide`, admin, {
        version: client.version,
        chapters: [{ start: 0, title: 'Суммы', text: 'Сколько платить', steps: [] }],
        cues: [{ start: 0, end: 2, text: 'Здравствуйте' }],
      }),
    );
    const res = await get('play', client.id, cookie);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(LandingVideoOpened.parse(await ok(res))).toEqual({
      play: { kind: 'yt', ytId: 'dQw4w9WgXcQ' },
      guide: {
        chapters: [{ start: 0, title: 'Суммы', text: 'Сколько платить', steps: [] }],
        cues: [{ start: 0, end: 2, text: 'Здравствуйте' }],
      },
    });
    // Без cookie, с чужим кодом, у страницы другой организации — одинаковый ответ.
    await refused(await get('play', client.id));
    await refused(await get('play', client.id, `bh_page=${'A'.repeat(43)}`));
    const other = await page(ownerB, '03744097401862', f.b.ownerEmployeeId, 'org-b');
    await refused(await get('play', client.id, cookie, other.path));
    expect((await get('play', client.id, other.cookie, other.path)).status).toBe(200);
    // Видео сотрудников, черновик, снятое и неизвестный код — тот же 404, что у закрытой страницы.
    for (const id of [staff.id, draft.id, off.id, 'net-takogo']) {
      await refused(await get('play', id, cookie));
      await refused(await get('cover', id, cookie));
      await refused(await seen(id, { start: true }, cookie));
    }
    // Сеанс сотрудника страницу не открывает.
    await refused(await get('play', client.id, owner));
  });

  it('обложка: переход на подписанную ссылку; своей обложки нет — 404', async () => {
    await refused(await get('cover', client.id, cookie));
    const key = 'platform/video-covers/klient';
    await f.t.admin.db
      .update(schema.videos)
      .set({ coverKey: key, coverKind: 'own' })
      .where(eq(schema.videos.id, client.id));
    const res = await get('cover', client.id, cookie);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('klient');
    await refused(await get('cover', client.id));
  });

  it('просмотры — общим числом без имён, вместе с гостями лендинга; без кода не считаются', async () => {
    await refused(await seen(client.id, { start: true }));
    expect((await guests()).find((g) => g.videoId === client.id)).toBeUndefined();
    await ok(await seen(client.id, { start: true }, cookie));
    await ok(await seen(client.id, { pct: 40 }, cookie));
    expect((await guests()).find((g) => g.videoId === client.id)).toMatchObject({
      starts: 1,
      avgPct: 40,
    });
    for (const body of [{}, { pct: 400 }, { start: false }, { start: true, pct: 5 }]) {
      expect((await seen(client.id, body, cookie)).status, JSON.stringify(body)).toBe(400);
    }
    // Сводка карточки Админки показывает те же запуски.
    const card = VideoAdminCard.parse(
      await ok(await call('GET', `/api/admin/videos/${client.id}`, admin)),
    );
    expect(card.guests).toBe(1);
  });

  it('пределы на контрагента: новый ввод кода счёт не сбрасывает', async () => {
    let last = 200;
    for (let i = 0; i <= PAGE_VIDEO_SEEN_RATE_LIMIT.max && last === 200; i++) {
      last = (await seen(client.id, { pct: 1 }, cookie)).status;
    }
    expect(last).toBe(429);
    const again = await enter();
    expect(again).not.toBe(cookie);
    expect((await seen(client.id, { pct: 1 }, again)).status).toBe(429);
    // Само видео открывается: у «чем играть» и обложки — свои пределы, больше.
    expect((await get('play', client.id, again)).status).toBe(200);
    for (const [what, limit] of [
      ['play', PAGE_VIDEO_PLAY_RATE_LIMIT],
      ['cover', PAGE_VIDEO_COVER_RATE_LIMIT],
    ] as const) {
      expect(limit.max).toBeGreaterThan(PAGE_VIDEO_SEEN_RATE_LIMIT.max);
      await f.t.admin.db
        .insert(schema.rateLimits)
        .values(
          Array.from({ length: limit.max }, () => ({ kind: limit.kind, subject: contractorId })),
        );
      const res = await get(what, client.id, again);
      expect(res.status, what).toBe(429);
      expect(ApiError.parse(await res.json()).error.code).toBe('rate_limited');
    }
  });

  it('«Сменить код» и «Выключить» закрывают видео вместе со страницей', async () => {
    const p = await page(owner, '03744097401863', f.people['acc-a']!.employeeId, 'org-a');
    const play = (auth: string) => get('play', client.id, auth, p.path);
    expect((await play(p.cookie)).status).toBe(200);
    const { code } = ContractorPage.parse(
      await ok(await call('POST', `/api/contractors/${p.contractorId}/page/code`, owner)),
    );
    await refused(await play(p.cookie));
    const res = await f.app.request(`/api/page/${p.path}/code`, {
      method: 'POST',
      headers: { origin: TEST_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const fresh = (res.headers.get('set-cookie') ?? '').split(';')[0]!;
    expect((await play(fresh)).status).toBe(200);
    await ok(await call('POST', `/api/contractors/${p.contractorId}/page/disable`, owner));
    await refused(await play(fresh));
  });
});
