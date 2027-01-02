import type { FixedClock, MemoryStorage } from '@buhuchet/adapters';
import { databaseAvailable, seedKbReference } from '@buhuchet/db/testing';
import {
  AdminKbStep,
  ApiError,
  KbState,
  VideoAdminCard,
  VideoAdminList,
  VideoAdminSaved,
  VideoCatalog,
  KbArticleList,
  VideoList,
  VideoOpened,
  VideoOptions,
  VideoPartLinks,
  VideoProgressSaved,
  VideoUploadChecked,
  VideoUploadStarted,
  VideoViewHistory,
  VideoViewList,
  type VideoAdminItem,
} from '@buhuchet/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readLandingDicts } from '../../landing-dicts';
import {
  apiRequest,
  createStaffFixture,
  signIn,
  TEST_ORIGIN,
  TEST_PASSWORD,
  unzipTexts,
} from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const box = (type: string, body: number[]) => [...be32(8 + body.length), ...text(type), ...body];

/** Короткий MP4: ftyp, moov с mvhd (135 с), mdat. */
function mp4(): Uint8Array {
  const ftyp = box('ftyp', [...text('isom'), 0, 0, 2, 0, ...text('isomavc1')]);
  const mvhd = box('mvhd', [
    0,
    0,
    0,
    0,
    ...be32(0),
    ...be32(0),
    ...be32(1000),
    ...be32(135_000),
    ...new Array(80).fill(0),
  ]);
  return Uint8Array.from([...ftyp, ...box('moov', mvhd), ...box('mdat', new Array(64).fill(7))]);
}

/** Начало JPEG: FF D8 FF E0 … JFIF. */
const jpeg = () =>
  Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...text('JFIF'), 0, ...new Array(64).fill(1)]);

describe.skipIf(!databaseAvailable())('Видео платформы: API', () => {
  let f: Fixture;
  let owner: string;
  let acc: string;
  let ownerB: string;
  let admin: string;

  const clock = () => f.deps.clock as FixedClock;
  const storage = () => f.deps.storage as MemoryStorage;
  const call = (
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    cookie?: string,
    body?: unknown,
  ) => apiRequest(f.app, method, path, cookie, body);
  const ok = async (res: Response, status = 200) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return status === 204 ? null : res.json();
  };
  const errorOf = async (res: Response) => ApiError.parse(await res.json()).error.code;
  const fields = (patch: Record<string, unknown> = {}) => ({
    title: 'Как сдать отчёт',
    kind: 'instr',
    source: 'yt',
    yt: 'https://youtu.be/dQw4w9WgXcQ',
    ytDuration: 100,
    cover: 'none',
    description: 'Пошагово',
    module: 'reports',
    tab: null,
    article: null,
    ord: 1,
    audience: 'all',
    ...patch,
  });
  const create = async (patch: Record<string, unknown> = {}, publish = true) =>
    VideoAdminSaved.parse(
      await ok(await call('POST', '/api/admin/videos', admin, { ...fields(patch), publish }), 201),
    ).video;
  const update = async (v: VideoAdminItem, patch: Record<string, unknown>) =>
    VideoAdminSaved.parse(
      await ok(
        await call('PUT', `/api/admin/videos/${v.id}`, admin, {
          ...fields({
            title: v.title,
            kind: v.kind,
            module: v.module,
            audience: v.audience,
            cover: 'keep',
          }),
          version: v.version,
          ...patch,
        }),
      ),
    ).video;
  const catalog = async (cookie: string) =>
    VideoCatalog.parse(await ok(await call('GET', '/api/kb/videos/all', cookie)));
  const open = async (cookie: string, id: string) =>
    VideoOpened.parse(await ok(await call('POST', `/api/kb/videos/${id}/open`, cookie)));
  const progress = (cookie: string, id: string, session: string, segs: number[][], pos = 0) =>
    call('PUT', `/api/kb/videos/${id}/sessions/${session}`, cookie, { segs, pos });
  const guest = (method: 'GET' | 'POST', path: string, body?: unknown) =>
    apiRequest(f.app, method, path, undefined, body);

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedKbReference(f.t.admin.db);
    owner = await signIn(f.app, 'owner-a', TEST_PASSWORD);
    acc = await signIn(f.app, 'acc-a', TEST_PASSWORD);
    ownerB = await signIn(f.app, 'owner-b', TEST_PASSWORD);
    admin = await signIn(f.app, 'platform-admin', TEST_PASSWORD);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('без входа — 401; Админка → «Видео» и загрузка — только администратору платформы', async () => {
    expect((await call('GET', '/api/kb/videos/all')).status).toBe(401);
    expect((await call('GET', '/api/kb/videos')).status).toBe(401);
    expect((await call('GET', '/api/kb/video-views')).status).toBe(401);
    for (const cookie of [owner, acc]) {
      expect((await call('GET', '/api/admin/videos', cookie)).status).toBe(403);
      expect(
        (await call('POST', '/api/admin/videos', cookie, { ...fields(), publish: true })).status,
      ).toBe(403);
      expect(
        (await call('POST', '/api/admin/videos/uploads', cookie, { name: 'a.mp4', size: 10 }))
          .status,
      ).toBe(403);
      expect((await call('GET', '/api/admin/video-views', cookie)).status).toBe(403);
    }
    // Неверные поля — 400 с полем.
    const bad = await call('POST', '/api/admin/videos', admin, {
      ...fields({ title: ' ' }),
      publish: true,
    });
    expect(bad.status).toBe(400);
    expect((ApiError.parse(await bad.json()).error.details as { field: string }).field).toBe(
      'title',
    );
    const noLink = await call('POST', '/api/admin/videos', admin, {
      ...fields({ yt: 'https://example.com/x' }),
      publish: true,
    });
    expect(noLink.status).toBe(400);
  });

  it('кому видно: черновик, «для администраторов» и модуль не из меню сотруднику не показываются', async () => {
    const reports = await create({ title: 'Отчёты: вкладки' });
    const draft = await create({ title: 'Черновик' }, false);
    const adm = await create({ title: 'Для администраторов', audience: 'adm' });
    const staff = await create({ title: 'Сотрудники', module: 'staff' });
    const pres = await create({ title: 'Презентация', kind: 'pres', module: null });

    const own = (await catalog(owner)).items.map((v) => v.id);
    expect(own).toEqual(expect.arrayContaining([reports.id, staff.id, pres.id]));
    expect(own).not.toContain(draft.id);
    expect(own).not.toContain(adm.id);
    // Бухгалтер не видит модуль «Сотрудники» — и его видео.
    const mine = await catalog(acc);
    expect(mine.tracked).toBe(true);
    expect(mine.items.map((v) => v.id)).not.toContain(staff.id);
    expect(mine.items.find((v) => v.id === reports.id)).toMatchObject({
      isNew: true,
      view: { opens: 0, status: 'none' },
    });
    expect((await call('POST', `/api/kb/videos/${staff.id}/open`, acc)).status).toBe(403);
    const off = await call('POST', `/api/kb/videos/${draft.id}/open`, owner);
    expect(off.status).toBe(404);
    expect(await errorOf(off)).toBe('video_off');
    // Администратор платформы видит и «для администраторов», его просмотры не учитываются.
    const forAdmin = await catalog(admin);
    expect(forAdmin.tracked).toBe(false);
    expect(forAdmin.items.map((v) => v.id)).toContain(adm.id);
    const adminOpen = await open(admin, draft.id);
    expect(adminOpen.session).toBeNull();

    // Вкладка «Видео»: страница списка и «Не просмотренные».
    const tab = VideoList.parse(await ok(await call('GET', '/api/kb/videos?size=50', owner)));
    expect(tab.tracked).toBe(true);
    expect(tab.items.map((v) => v.id)).toEqual(expect.arrayContaining([reports.id, pres.id]));
    expect(tab.unseen).toBe(tab.total);
    // Поиск — по названию и описанию (прототип `searchText: t + desc`), в «Видео» и в Админке.
    const q = `q=${encodeURIComponent('ПОШАГОВО')}&qcols=title`;
    const found = VideoList.parse(
      await ok(await call('GET', `/api/kb/videos?size=50&${q}`, owner)),
    );
    expect(found.items.map((v) => v.id)).toEqual(expect.arrayContaining([reports.id, pres.id]));
    const none = `q=${encodeURIComponent('нет такого текста')}&qcols=title`;
    expect(
      VideoList.parse(await ok(await call('GET', `/api/kb/videos?${none}`, owner))).total,
    ).toBe(0);
    const adminFound = VideoAdminList.parse(
      await ok(await call('GET', `/api/admin/videos?size=50&${q}`, admin)),
    );
    expect(adminFound.items.map((v) => v.id)).toEqual(expect.arrayContaining([draft.id, adm.id]));
    // «В Excel» вкладки «Видео» — с правом «Выгрузка в Excel».
    const file = await call('GET', '/api/kb/videos/export?cols=title,kind', owner);
    expect(file.status).toBe(200);
    expect(Object.values(unzipTexts(new Uint8Array(await file.arrayBuffer()))).join('')).toContain(
      'Отчёты: вкладки',
    );
    const senior = await signIn(f.app, 'senior-a', TEST_PASSWORD);
    expect((await call('GET', '/api/kb/videos/export?cols=title', senior)).status).toBe(403);
    expect((await call('GET', '/api/kb/videos/export?cols=secret', owner)).status).toBe(400);
  });

  it('(Ф2, Ф6) видео и статья выключенной функции — только владельцу: в `off`, открываются по ссылке, в списках их нет; вкладка ролика', async () => {
    const v = await create({ title: 'Учёт: зарплата', module: 'ma', tab: 'pay' });
    expect(v.tab).toBe('pay');
    const mine = await catalog(owner);
    expect(mine.items.map((x) => x.id)).not.toContain(v.id);
    expect(mine.off.find((x) => x.id === v.id)).toMatchObject({ tab: 'pay', module: 'ma' });
    await open(owner, v.id);
    const tab = VideoList.parse(await ok(await call('GET', '/api/kb/videos?size=50', owner)));
    expect(tab.items.map((x) => x.id)).not.toContain(v.id);
    // Сотруднику — ни в каталоге, ни по ссылке; черновик не виден и владельцу.
    expect((await catalog(acc)).off).toEqual([]);
    expect((await call('POST', `/api/kb/videos/${v.id}/open`, acc)).status).toBe(403);
    const draft = await create({ title: 'Учёт: черновик', module: 'ma', tab: 'main' }, false);
    expect((await catalog(owner)).off.map((x) => x.id)).not.toContain(draft.id);

    const articles = async (cookie: string) =>
      KbArticleList.parse(await ok(await call('GET', '/api/kb/articles', cookie))).items;
    expect((await articles(owner)).find((a) => a.id === 'a_ma')).toMatchObject({
      off: true,
      text: '',
    });
    expect((await call('GET', '/api/kb/articles/a_ma', owner)).status).toBe(200);
    expect((await call('POST', '/api/kb/articles/a_ma/read', owner, {})).status).toBe(200);
    expect((await articles(acc)).some((a) => a.off)).toBe(false);
    expect((await call('GET', '/api/kb/articles/a_ma', acc)).status).toBe(404);
    // Статья администратора платформы владельцу не открывается и так.
    expect((await call('GET', '/api/kb/articles/a_kbadm', owner)).status).toBe(404);

    // Без модуля вкладки нет; негодный код — 400.
    expect((await create({ kind: 'pres', module: null, tab: 'pay' })).tab).toBeNull();
    const bad = await call('POST', '/api/admin/videos', admin, {
      ...fields({ tab: '<b>' }),
      publish: false,
    });
    expect(bad.status).toBe(400);
  });

  it('просмотр: открытия, секунды не больше, чем могло проиграться, «Просмотрено» при 90 % засчитывает шаг урока', async () => {
    const v = await create({ title: 'Вкладки отчётов' });
    // Шаг «Посмотреть» урока «Отчеты для сдачи» с этим видео (Админка → «База знаний (содержимое)»).
    const step = AdminKbStep.parse(await ok(await call('GET', '/api/admin/kb/steps/rtabs', admin)));
    const stepBody = {
      g: step.g,
      t: step.t,
      w: step.w,
      learn: step.learn,
      art: step.art,
      star: step.star,
      perm: step.perm,
      featk: step.featk,
      evk: step.evk,
      active: step.active,
      version: step.version,
    };
    const unknown = await call('PUT', '/api/admin/kb/steps/rtabs', admin, {
      ...stepBody,
      video: 'net-takogo',
    });
    expect(unknown.status).toBe(400);
    await ok(await call('PUT', '/api/admin/kb/steps/rtabs', admin, { ...stepBody, video: v.id }));

    const first = await open(owner, v.id);
    expect(first.play).toEqual({ kind: 'yt', ytId: 'dQw4w9WgXcQ' });
    expect(first.video.view).toMatchObject({ opens: 1, status: 'none', pct: 0 });
    const session = first.session!;
    // Сразу после открытия 50 секунд проиграться не могли.
    const cheat = await progress(owner, v.id, session, [[0, 50]]);
    expect(cheat.status).toBe(400);
    expect(await errorOf(cheat)).toBe('video_progress_invalid');
    // Чужое открытие не принимается.
    clock().advance(30_000);
    expect((await progress(ownerB, v.id, session, [[0, 10]])).status).toBe(404);
    expect((await progress(admin, v.id, session, [[0, 10]])).status).toBe(403);

    const half = VideoProgressSaved.parse(
      await ok(await progress(owner, v.id, session, [[0, 50]], 50)),
    );
    expect(half).toMatchObject({ done: false, steps: [] });
    expect(half.view).toMatchObject({ pct: 50, status: 'started', pos: 50 });
    clock().advance(30_000);
    const done = VideoProgressSaved.parse(
      await ok(
        await progress(
          owner,
          v.id,
          session,
          [
            [0, 50],
            [50, 95],
          ],
          95,
        ),
      ),
    );
    expect(done.done).toBe(true);
    expect(done.view).toMatchObject({ pct: 95, status: 'done' });
    expect(done.steps.map((s) => s.id)).toEqual(['rtabs']);
    const again = await open(owner, v.id);
    expect(again.video.view).toMatchObject({ opens: 2, status: 'done' });
    expect((await catalog(owner)).items.find((x) => x.id === v.id)?.isNew).toBe(false);

    // «Просмотры видео»: владелец (уровни сотрудников) видит свою организацию, бухгалтер — нет права.
    const views = VideoViewList.parse(
      await ok(await call('GET', '/api/kb/video-views?size=all', owner)),
    );
    const row = views.items.find((r) => r.videoId === v.id && r.fullName === 'Владелец owner-a');
    expect(row).toMatchObject({ pct: 95, status: 'done', opens: 2 });
    expect(views.items.every((r) => r.fullName.endsWith('-a'))).toBe(true);
    expect((await call('GET', '/api/kb/video-views', acc)).status).toBe(403);
    // Чужая организация не видна.
    const other = VideoViewList.parse(
      await ok(await call('GET', '/api/kb/video-views?size=all', ownerB)),
    );
    expect(other.items.length).toBeGreaterThan(0);
    expect(other.items.every((r) => r.fullName.endsWith('-b'))).toBe(true);
    expect(other.items.find((r) => r.videoId === v.id && r.status !== 'none')).toBeUndefined();
    const history = VideoViewHistory.parse(
      await ok(await call('GET', `/api/kb/video-views/${row!.userId}/${v.id}`, owner)),
    );
    expect(history.sessions.length).toBe(2);
    expect((await call('GET', `/api/kb/video-views/${row!.userId}/${v.id}`, ownerB)).status).toBe(
      404,
    );

    // Администратор платформы: все организации и сводка по видео.
    const all = VideoViewList.parse(
      await ok(await call('GET', '/api/admin/video-views?size=all', admin)),
    );
    expect(new Set(all.items.map((r) => r.orgName))).toEqual(
      new Set(['Организация А', 'Организация Б']),
    );
    expect(all.summary?.find((s) => s.videoId === v.id)).toMatchObject({ viewers: 1, done: 1 });
  });

  it('ссылка «Подробнее» новости на видео: черновик видео — можно, удалённое и неизвестное — нет', async () => {
    const draft = await create({ title: 'Видео к новости' }, false);
    const options = VideoOptions.parse(
      await ok(await call('GET', '/api/admin/videos/options', admin)),
    );
    expect(options.items.find((v) => v.id === draft.id)).toMatchObject({
      draft: true,
      live: false,
    });
    const news = (link: { kind: string; id: string }) =>
      call('POST', '/api/admin/news', admin, {
        title: 'Видео о новом',
        type: 'announce',
        release: '',
        date: '2026-11-08',
        short: 'Коротко',
        md: 'Текст',
        link,
        pinned: false,
        showOnLogin: false,
        audience: 'all',
        publish: false,
      });
    expect((await news({ kind: 'video', id: draft.id })).status).toBe(201);
    const unknown = await news({ kind: 'video', id: 'net-takogo' });
    expect(unknown.status).toBe(400);
    expect(await errorOf(unknown)).toBe('news_link');
    await ok(
      await call('DELETE', `/api/admin/videos/${draft.id}?version=${draft.version}`, admin),
      204,
    );
    expect((await news({ kind: 'video', id: draft.id })).status).toBe(400);
  });

  it('накрутка просмотра: серия сохранений, второе окно и нулевые отрезки не добавляют секунд', async () => {
    const v = await create({ title: 'Длинное видео', ytDuration: 600 });
    const first = (await open(acc, v.id)).session!;
    clock().advance(60_000);
    // За минуту — не больше 125 секунд, сколько бы сохранений ни было.
    await ok(await progress(acc, v.id, first, [[0, 120]], 120));
    const series = await progress(acc, v.id, first, [[120, 250]], 250);
    expect(series.status).toBe(400);
    expect(await errorOf(series)).toBe('video_progress_invalid');
    // Второе окно того же видео запаса не добавляет: считается от первого открытия.
    const second = (await open(acc, v.id)).session!;
    expect((await progress(acc, v.id, second, [[300, 420]], 420)).status).toBe(400);
    // Отрезки короче 0,1 с не сохраняются и не копятся.
    const tiny = Array.from({ length: 500 }, (_, i) => [200 + i * 0.5, 200 + i * 0.5 + 0.04]);
    const saved = VideoProgressSaved.parse(await ok(await progress(acc, v.id, second, tiny, 0)));
    expect(saved.view).toMatchObject({ pct: 20, status: 'started' });

    // Много окон сразу: запас общий для всех открытий видео, сколько бы их ни было.
    const w = await create({ title: 'Много окон', ytDuration: 600 });
    const windows: string[] = [];
    for (let i = 0; i < 21; i++) windows.push((await open(acc, w.id)).session!);
    clock().advance(10_000);
    await ok(await progress(acc, w.id, windows[0]!, [[0, 24]], 24));
    for (const [i, s] of windows.slice(1).entries()) {
      const at = 24 * (i + 1);
      expect((await progress(acc, w.id, s, [[at, at + 24]], at + 24)).status).toBe(400);
    }
    // Два сохранения одного окна сразу идут по очереди: второе видит отрезки первого.
    const both = await Promise.all([
      progress(acc, w.id, windows[0]!, [[100, 101]], 101),
      progress(acc, w.id, windows[0]!, [[200, 201]], 201),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    // Снятое с публикации видео прогресс не принимает.
    const card = VideoAdminCard.parse(
      await ok(await call('GET', `/api/admin/videos/${w.id}`, admin)),
    );
    await ok(
      await call('POST', `/api/admin/videos/${w.id}/off`, admin, {
        version: card.video.version,
        off: true,
      }),
    );
    const off = await progress(acc, w.id, windows[0]!, [[0, 1]], 1);
    expect(off.status).toBe(404);
    expect(await errorOf(off)).toBe('video_off');
  });

  it('пределы частоты: длительность и «YouTube недоступно» — не чаще 30 раз в час от пользователя', async () => {
    const v = await create({ title: 'Предел сообщений', kind: 'pres', module: null });
    const senior = await signIn(f.app, 'senior-a', TEST_PASSWORD);
    const meta = () => call('POST', `/api/kb/videos/${v.id}/meta`, senior, { ytOk: true });
    for (let i = 0; i < 30; i++) expect((await meta()).status).toBe(204);
    const limited = await meta();
    expect(limited.status).toBe(429);
    expect(await errorOf(limited)).toBe('rate_limited');
  });

  it('загрузка файла частями: проверка содержимого, файл играет по подписанной ссылке, замена и удаление', async () => {
    const bytes = mp4();
    const started = VideoUploadStarted.parse(
      await ok(
        await call('POST', '/api/admin/videos/uploads', admin, {
          name: 'Знакомство.mp4',
          size: bytes.length,
          type: 'video/mp4',
        }),
        201,
      ),
    );
    expect(started.parts).toBe(1);
    expect(
      (await call('POST', '/api/admin/videos/uploads', admin, { name: 'вирус.exe', size: 10 }))
        .status,
    ).toBe(400);
    const links = VideoPartLinks.parse(
      await ok(
        await call('POST', `/api/admin/videos/uploads/${started.id}/parts`, admin, {
          numbers: [1],
        }),
      ),
    );
    const uploadId = new URL(
      links.links[0]!.url.replace('memory://', 'http://x/'),
    ).searchParams.get('uploadId')!;
    // Видео нельзя сохранить, пока файл не проверен.
    const early = await call('POST', '/api/admin/videos', admin, {
      ...fields({ source: 'file', upload: started.id, yt: undefined }),
      publish: true,
    });
    expect(early.status).toBe(400);
    storage().putPart(uploadId, 1, bytes);
    const checked = VideoUploadChecked.parse(
      await ok(await call('POST', `/api/admin/videos/uploads/${started.id}/complete`, admin)),
    );
    expect(checked).toMatchObject({ type: 'video/mp4', duration: 135 });

    const cover = await f.app.request('/api/admin/videos/covers', {
      method: 'POST',
      headers: { origin: TEST_ORIGIN, cookie: admin, 'content-type': 'image/jpeg' },
      body: jpeg(),
    });
    const coverId = ((await ok(cover, 201)) as { id: string }).id;
    const notJpeg = await f.app.request('/api/admin/videos/covers', {
      method: 'POST',
      headers: { origin: TEST_ORIGIN, cookie: admin, 'content-type': 'image/jpeg' },
      body: Uint8Array.from(text('<svg></svg>')),
    });
    expect(notJpeg.status).toBe(400);

    const v = await create({
      title: 'Знакомство',
      kind: 'pres',
      module: null,
      source: 'file',
      yt: undefined,
      ytDuration: undefined,
      upload: started.id,
      cover: { upload: coverId, kind: 'own' },
    });
    expect(v).toMatchObject({
      source: 'file',
      fileName: 'Знакомство.mp4',
      duration: 135,
      coverKind: 'own',
    });
    const opened = await open(owner, v.id);
    expect(opened.play.kind).toBe('file');
    expect(opened.play.kind === 'file' && opened.play.url).toMatch(
      /^memory:\/\/platform\/videos\//,
    );
    const coverLink = await call('GET', `/api/kb/videos/${v.id}/cover`, owner);
    expect(coverLink.status).toBe(302);

    // Файл, который не видео, не принимается и удаляется из хранилища.
    const junk = new Uint8Array(200).fill(9);
    const s2 = VideoUploadStarted.parse(
      await ok(
        await call('POST', '/api/admin/videos/uploads', admin, {
          name: 'x.mp4',
          size: junk.length,
        }),
        201,
      ),
    );
    const l2 = VideoPartLinks.parse(
      await ok(
        await call('POST', `/api/admin/videos/uploads/${s2.id}/parts`, admin, { numbers: [1] }),
      ),
    );
    storage().putPart(
      new URL(l2.links[0]!.url.replace('memory://', 'http://x/')).searchParams.get('uploadId')!,
      1,
      junk,
    );
    const rejected = await call('POST', `/api/admin/videos/uploads/${s2.id}/complete`, admin);
    expect(rejected.status).toBe(400);
    expect(await errorOf(rejected)).toBe('video_not_video');
    expect([...storage().files.keys()].some((k) => k.includes(s2.id))).toBe(false);

    // Карточка, список, удаление: опубликованное не удаляется, снятое — да, файл и обложка уходят.
    const card = VideoAdminCard.parse(
      await ok(await call('GET', `/api/admin/videos/${v.id}`, admin)),
    );
    expect(card.history.map((h) => h.kind)).toEqual(expect.arrayContaining(['upload', 'publish']));
    const list = VideoAdminList.parse(
      await ok(await call('GET', '/api/admin/videos?size=all', admin)),
    );
    expect(list.items.map((x) => x.id)).toContain(v.id);
    expect((await call('GET', '/api/admin/videos/options', admin)).status).toBe(200);
    expect(
      (await call('DELETE', `/api/admin/videos/${v.id}?version=${v.version}`, admin)).status,
    ).toBe(400);
    const offed = VideoAdminSaved.parse(
      await ok(
        await call('POST', `/api/admin/videos/${v.id}/off`, admin, {
          version: v.version,
          off: true,
        }),
      ),
    ).video;
    expect((await call('POST', `/api/kb/videos/${v.id}/open`, owner)).status).toBe(404);
    const keysBefore = [...storage().files.keys()].filter((k) => k.includes('platform/video'));
    await ok(
      await call('DELETE', `/api/admin/videos/${v.id}?version=${offed.version}`, admin),
      204,
    );
    const keysAfter = [...storage().files.keys()].filter((k) => k.includes('platform/video'));
    expect(keysAfter.length).toBe(keysBefore.length - 2);
  });

  it('лендинг: только опубликованное «На лендинге» видео, без входа; гости — запуски и средний процент', async () => {
    const pres = await create({ title: 'О Buhuchet.kg', kind: 'pres', module: null });
    const hidden = await create({ title: 'Не на лендинге', kind: 'pres', module: null });
    // Новое видео на лендинг не попадает — отметка доступна только у опубликованного.
    expect(pres.landing).toBe(false);
    const shown = await update(pres, { landing: true, landingOrd: 1 });
    expect(shown.landing).toBe(true);

    const dicts = await readLandingDicts(f.t.app.db);
    expect(dicts.videos.map((v) => v.id)).toContain(pres.id);
    expect(dicts.videos.map((v) => v.id)).not.toContain(hidden.id);
    expect(dicts.videos.find((v) => v.id === pres.id)).not.toHaveProperty('fileKey');

    expect(await ok(await guest('GET', `/api/landing/videos/${pres.id}/play`))).toEqual({
      play: { kind: 'yt', ytId: 'dQw4w9WgXcQ' },
      guide: { chapters: [], cues: [] },
    });
    // Шаги уроков у раздела гостю не нужны и не уходят.
    const chapter = { start: 0, title: 'Начало', text: 'О программе', steps: ['Шаг'] };
    await ok(
      await call('PUT', `/api/admin/videos/${pres.id}/guide`, admin, {
        version: shown.version,
        chapters: [{ ...chapter, stepIds: ['storage'] }],
        cues: [],
      }),
    );
    const opened = await ok(await guest('GET', `/api/landing/videos/${pres.id}/play`));
    expect((opened as { guide: unknown }).guide).toEqual({ chapters: [chapter], cues: [] });
    expect((await guest('GET', `/api/landing/videos/${hidden.id}/play`)).status).toBe(404);
    expect((await guest('POST', `/api/landing/videos/${hidden.id}/start`)).status).toBe(404);
    expect((await guest('GET', `/api/landing/videos/${pres.id}/cover`)).status).toBe(404);
    await ok(await guest('POST', `/api/landing/videos/${pres.id}/start`), 204);
    await ok(await guest('POST', `/api/landing/videos/${pres.id}/watched`, { pct: 40 }), 204);
    expect(
      (await guest('POST', `/api/landing/videos/${pres.id}/watched`, { pct: 400 })).status,
    ).toBe(400);
    // Без входа другие методы видео закрыты.
    expect((await guest('POST', `/api/kb/videos/${pres.id}/open`)).status).toBe(401);

    const all = VideoViewList.parse(await ok(await call('GET', '/api/admin/video-views', admin)));
    expect(all.guests?.find((g) => g.videoId === pres.id)).toMatchObject({ starts: 1, avgPct: 40 });
  });

  describe('шаги уроков, первый вход и видео для контрагентов (24.12.2026, прототип v220)', () => {
    const saveGuide = (v: VideoAdminItem, chapters: { start: number; stepIds?: string[] }[]) =>
      call('PUT', `/api/admin/videos/${v.id}/guide`, admin, {
        version: v.version,
        cues: [],
        chapters: chapters.map((c, i) => ({
          title: `Раздел ${i + 1}`,
          text: 'Т',
          steps: [],
          ...c,
        })),
      });
    const stepVideo = async (cookie: string, id: string) => {
      const state = KbState.parse(await ok(await call('GET', '/api/kb/me', cookie)));
      return state.lessons.flatMap((l) => l.steps).find((s) => s.id === id)?.video;
    };
    const setStep = async (id: string, video: string) => {
      const step = AdminKbStep.parse(
        await ok(await call('GET', `/api/admin/kb/steps/${id}`, admin)),
      );
      const { id: _id, isNew: _n, module: _m, ord: _o, mod, ...rest } = step;
      await ok(
        await call('PUT', `/api/admin/kb/steps/${id}`, admin, {
          ...rest,
          ...(mod ? { mod } : {}),
          video,
        }),
      );
    };

    it('шаг отмечен у раздела — кнопка с этим временем; просмотр засчитывает шаг; выбранное у шага важнее', async () => {
      const v = await create({ title: 'Лента отчётов', module: 'reports' });
      await ok(
        await saveGuide(v, [
          { start: 0, stepIds: ['net-takogo'] },
          { start: 85.4, stepIds: ['daymonth', 'rtabs'] },
        ]),
      );
      const card = VideoAdminCard.parse(
        await ok(await call('GET', `/api/admin/videos/${v.id}`, admin)),
      );
      // Незнакомый код сервер отбрасывает.
      expect(card.guide.chapters.map((c) => c.stepIds)).toEqual([undefined, ['daymonth', 'rtabs']]);
      const expected = { id: v.id, title: 'Лента отчётов', start: 85.4 };
      expect(await stepVideo(owner, 'daymonth')).toEqual(expected);
      expect(await stepVideo(owner, 'profile')).toBeNull();

      // Досмотрел видео — шаг «Посмотреть», отмеченный у раздела, засчитан.
      const { session } = await open(owner, v.id);
      clock().advance(120_000);
      const saved = VideoProgressSaved.parse(
        await ok(await progress(owner, v.id, session!, [[0, 100]])),
      );
      expect(saved.done).toBe(true);
      expect(saved.steps.map((s) => s.id)).toContain('daymonth');

      // Видео, выбранное у самого шага, важнее отмеченного раздела; снято — снова по разделам.
      const own = await create({ title: 'Своё у шага', kind: 'pres', module: null });
      await setStep('daymonth', own.id);
      expect(await stepVideo(owner, 'daymonth')).toEqual({
        id: own.id,
        title: 'Своё у шага',
        start: null,
      });
      await ok(
        await call('POST', `/api/admin/videos/${own.id}/off`, admin, {
          version: own.version,
          off: true,
        }),
      );
      expect(await stepVideo(owner, 'daymonth')).toEqual(expected);
      await setStep('daymonth', '');
    });

    it('видео модуля, которого у сотрудника нет, шаг ему не показывает', async () => {
      const v = await create({ title: 'Роли и права', module: 'staff' });
      await ok(await saveGuide(v, [{ start: 0, stepIds: ['profile'] }]));
      expect(await stepVideo(owner, 'profile')).toMatchObject({ id: v.id, start: 0 });
      expect((await stepVideo(acc, 'profile')) ?? null).toBeNull();
    });

    it('первый вход: владельцу и тому, кто ведёт отчёты, — своё; у роли одно; админу — никакое', async () => {
      const first = async (cookie: string) => (await catalog(cookie)).firstVideoId;
      const forOwner = await create({ title: 'Первый день', kind: 'pres', module: null });
      const forStaff = await create({ title: 'Новому бухгалтеру', kind: 'pres', module: null });
      expect(await first(owner)).toBeNull();
      const marked = await update(forOwner, { firstLogin: 'owner' });
      expect(marked.firstLogin).toBe('owner');
      await update(forStaff, { firstLogin: 'staff' });
      expect(await first(owner)).toBe(forOwner.id);
      expect(await first(acc)).toBe(forStaff.id);
      expect(await first(admin)).toBeNull();
      // Другое видео владельцу — у прежнего отметка снимается, это видно в истории.
      const next = await create({ title: 'Первый день, новое', kind: 'pres', module: null });
      await update(next, { firstLogin: 'owner' });
      expect(await first(owner)).toBe(next.id);
      // Сотруднику предлагается только то, что ему видно: видео модуля, которого у него нет, или снятое —
      // никакого.
      const { video: staffVideo } = VideoAdminCard.parse(
        await ok(await call('GET', `/api/admin/videos/${forStaff.id}`, admin)),
      );
      const hidden = await update(staffVideo, { module: 'staff' });
      expect(hidden.firstLogin).toBe('staff');
      expect(await first(acc)).toBeNull();
      const shown = await update(hidden, { module: null });
      expect(await first(acc)).toBe(forStaff.id);
      await ok(
        await call('POST', `/api/admin/videos/${forStaff.id}/off`, admin, {
          version: shown.version,
          off: true,
        }),
      );
      expect(await first(acc)).toBeNull();
      const before = VideoAdminCard.parse(
        await ok(await call('GET', `/api/admin/videos/${forOwner.id}`, admin)),
      );
      expect(before.video.firstLogin).toBeNull();
      expect(before.history.map((h) => h.kind)).toContain('first_off');
      // Неизвестная роль — 400; столбец «При первом входе» — в списке и фильтре.
      const bad = await call('PUT', `/api/admin/videos/${next.id}`, admin, {
        ...fields(),
        cover: 'keep',
        version: next.version,
        firstLogin: 'guest',
      });
      expect(bad.status).toBe(400);
      const found = VideoAdminList.parse(
        await ok(
          await call(
            'GET',
            `/api/admin/videos?size=50&filters=${encodeURIComponent(
              JSON.stringify({ first: { type: 'enum', vals: ['Владельцу'] } }),
            )}`,
            admin,
          ),
        ),
      );
      expect(found.items.map((x) => x.id)).toEqual([next.id]);
    });

    it('видео для контрагентов: без модуля, статьи и лендинга; сотрудникам, лендингу и редакторам не видно', async () => {
      const v = await create({
        title: 'Ваша страница',
        audience: 'client',
        kind: 'instr',
        module: 'cps',
        article: 'a7',
      });
      expect(v).toMatchObject({ audience: 'client', kind: 'pres', module: null, article: null });
      const same = await update(v, { landing: true, landingOrd: 1, firstLogin: 'owner' });
      expect(same).toMatchObject({ landing: false, firstLogin: null });

      for (const cookie of [owner, acc]) {
        expect((await catalog(cookie)).items.map((x) => x.id)).not.toContain(v.id);
        for (const [method, path] of [
          ['POST', 'open'],
          ['GET', 'cover'],
        ] as const) {
          const res = await call(method, `/api/kb/videos/${v.id}/${path}`, cookie);
          expect(res.status, path).toBe(404);
        }
      }
      // Администратор платформы проверяет его из Админки.
      expect((await open(admin, v.id)).session).toBeNull();
      expect((await guest('GET', `/api/landing/videos/${v.id}/play`)).status).toBe(404);
      expect((await guest('POST', `/api/landing/videos/${v.id}/start`)).status).toBe(404);
      // Выбор видео для статьи, новости и шага — без него; в сохранение по коду — тоже нельзя.
      const options = VideoOptions.parse(
        await ok(await call('GET', '/api/admin/videos/options', admin)),
      );
      expect(options.items.map((x) => x.id)).not.toContain(v.id);
      const news = await call('POST', '/api/admin/news', admin, {
        title: 'Новость',
        type: 'announce',
        release: '',
        date: '2026-12-24',
        short: 'Коротко',
        md: 'Текст',
        link: { kind: 'video', id: v.id },
        pinned: false,
        showOnLogin: false,
        audience: 'all',
        publish: false,
      });
      expect(news.status).toBe(400);
      expect(await errorOf(news)).toBe('news_link');
      const step = AdminKbStep.parse(
        await ok(await call('GET', '/api/admin/kb/steps/profile', admin)),
      );
      const { id: _id, isNew: _n, module: _m, ord: _o, mod, ...rest } = step;
      const refused = await call('PUT', '/api/admin/kb/steps/profile', admin, {
        ...rest,
        ...(mod ? { mod } : {}),
        video: v.id,
      });
      expect(refused.status).toBe(400);
      expect(await errorOf(refused)).toBe('kb_unknown');
      // В «Просмотрах видео» сотрудников строки «не смотрел» по нему нет.
      const views = VideoViewList.parse(
        await ok(await call('GET', '/api/admin/video-views?size=all', admin)),
      );
      expect(views.items.some((r) => r.videoId === v.id)).toBe(false);
    });
  });

  describe('разделы и субтитры (решение заказчика 23.12.2026, прототип v216)', () => {
    const chapters = [
      { start: 0, title: 'Вход', text: 'Открываем платформу.', steps: ['Логин', 'Пароль'] },
      { start: 40.5, title: 'Отчёты', text: 'Смотрим сроки.', steps: [] },
    ];
    const cues = [
      { start: 0, end: 3.5, text: 'Здравствуйте' },
      { start: 41, end: 44, text: 'Это отчёты' },
    ];
    const guide = (cookie: string | undefined, id: string, body: unknown) =>
      call('PUT', `/api/admin/videos/${id}/guide`, cookie, body);

    it('сохраняет только администратор платформы; их видно в окне, в списке — число; в истории — запись', async () => {
      const v = await create({ title: 'С разделами' });
      const body = { version: v.version, chapters, cues, description: 'Описание из файла' };
      expect((await guide(undefined, v.id, body)).status).toBe(401);
      for (const cookie of [owner, acc]) {
        expect((await guide(cookie, v.id, body)).status).toBe(403);
      }
      const saved = VideoAdminSaved.parse(await ok(await guide(admin, v.id, body))).video;
      expect(saved).toMatchObject({
        chapters: 2,
        cues: 2,
        guideCheck: false,
        description: 'Описание из файла',
        version: v.version + 1,
      });
      const opened = await open(owner, v.id);
      expect(opened.guide).toEqual({ chapters, cues });
      expect(opened.video.chapters).toBe(2);
      expect((await catalog(owner)).items.find((x) => x.id === v.id)?.chapters).toBe(2);
      const card = VideoAdminCard.parse(
        await ok(await call('GET', `/api/admin/videos/${v.id}`, admin)),
      );
      expect(card.guide).toEqual({ chapters, cues });
      expect(card.history.map((h) => h.kind)).toContain('guide');
      // Во вкладке «Видео» поиск находит видео и по названию раздела.
      const found = VideoList.parse(
        await ok(await call('GET', `/api/kb/videos?q=${encodeURIComponent('Отчёты')}`, owner)),
      );
      expect(found.items.map((x) => x.id)).toContain(v.id);

      // Прежняя версия — «запись изменена»; пустые списки — разделы и субтитры убраны.
      const stale = await guide(admin, v.id, body);
      expect(stale.status).toBe(409);
      expect(await errorOf(stale)).toBe('record_changed');
      const cleared = VideoAdminSaved.parse(
        await ok(await guide(admin, v.id, { version: saved.version, chapters: [], cues: [] })),
      ).video;
      expect(cleared).toMatchObject({ chapters: 0, cues: 0, description: 'Описание из файла' });
      expect((await guide(admin, 'v000000000000', body)).status).toBe(404);
    });

    it('неверное время и пустое пояснение не принимаются', async () => {
      const v = await create({ title: 'Проверка времени' });
      const [first, second] = chapters;
      for (const bad of [
        { chapters: [{ ...first, start: 5 }], cues: [] },
        { chapters: [first, { ...second, start: 0 }], cues: [] },
        { chapters: [first, { ...second, start: 100 }], cues: [] },
        { chapters: [{ ...first, text: ' ' }], cues: [] },
        { chapters: [{ ...first, text: 'а\u0000б' }], cues: [] },
        { chapters: [], cues: [{ start: 5, end: 5, text: 'х' }] },
        { chapters: [], cues: [cues[1], cues[0]] },
        { chapters: [], cues: [{ start: 100, end: 101, text: 'х' }] },
        { chapters: Array.from({ length: 61 }, (_, i) => ({ ...first, start: i })), cues: [] },
      ]) {
        const res = await guide(admin, v.id, { version: v.version, ...bad });
        expect(res.status, JSON.stringify(bad).slice(0, 80)).toBe(400);
      }
      const late = await guide(admin, v.id, {
        version: v.version,
        chapters: [first, { ...second, start: 100 }],
        cues: [],
      });
      expect(ApiError.parse(await late.json()).error).toMatchObject({
        code: 'video_guide',
        details: { index: 1, problem: 'chapter_late' },
      });
      expect((await open(owner, v.id)).guide).toEqual({ chapters: [], cues: [] });
    });

    it('видео заменили — разделы остаются с пометкой «Проверьте время», сохранение её снимает', async () => {
      const v = await create({ title: 'Замена' });
      const saved = VideoAdminSaved.parse(
        await ok(await guide(admin, v.id, { version: v.version, chapters, cues })),
      ).video;
      const replaced = await update(saved, { yt: 'https://youtu.be/aaaaaaaaaaa' });
      expect(replaced).toMatchObject({ guideCheck: true, chapters: 2 });
      const again = VideoAdminSaved.parse(
        await ok(await guide(admin, v.id, { version: replaced.version, chapters, cues })),
      ).video;
      expect(again.guideCheck).toBe(false);
    });

    it('без описания видео не публикуется и не возвращается; черновик сохраняется', async () => {
      const res = await call('POST', '/api/admin/videos', admin, {
        ...fields({ description: ' ' }),
        publish: true,
      });
      expect(res.status).toBe(400);
      const error = ApiError.parse(await res.json()).error;
      expect(error).toMatchObject({
        code: 'description_required',
        details: { field: 'description' },
      });
      const draft = await create({ title: 'Черновик без описания', description: '' }, false);
      const publish = await call('POST', `/api/admin/videos/${draft.id}/publish`, admin, {
        version: draft.version,
      });
      expect(publish.status).toBe(400);
      expect(await errorOf(publish)).toBe('description_required');
      const live = await create({ title: 'Опубликовано' });
      const wiped = await call('PUT', `/api/admin/videos/${live.id}`, admin, {
        ...fields({ title: 'Опубликовано', description: '', cover: 'keep' }),
        version: live.version,
      });
      expect(wiped.status).toBe(400);
      // Старое видео без описания снять можно, вернуть — только с описанием.
      await f.t.admin.db.execute(sql`update videos set description = '' where id = ${live.id}`);
      const offed = VideoAdminSaved.parse(
        await ok(
          await call('POST', `/api/admin/videos/${live.id}/off`, admin, {
            version: live.version,
            off: true,
          }),
        ),
      ).video;
      const back = await call('POST', `/api/admin/videos/${live.id}/off`, admin, {
        version: offed.version,
        off: false,
      });
      expect(back.status).toBe(400);
      expect(await errorOf(back)).toBe('description_required');
    });

    it('гость лендинга получает разделы видео «На лендинге», остальных видео — нет', async () => {
      const v = await create({ title: 'Лендинг с разделами', kind: 'pres', module: null });
      const saved = VideoAdminSaved.parse(
        await ok(await guide(admin, v.id, { version: v.version, chapters, cues })),
      ).video;
      expect((await guest('GET', `/api/landing/videos/${v.id}/play`)).status).toBe(404);
      await update(saved, { landing: true, landingOrd: 2 });
      expect(await ok(await guest('GET', `/api/landing/videos/${v.id}/play`))).toMatchObject({
        guide: { chapters, cues },
      });
      // В списке лендинга самих субтитров нет — только в окне видео.
      const dicts = await readLandingDicts(f.t.app.db);
      expect(dicts.videos.find((x) => x.id === v.id)).not.toHaveProperty('cues');
    });
  });
});
