import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { ADMIN_PASSWORD, platformAdmin, search } from './admin';
import { hire, newOrgOwner, signIn, stillElement, uniqueLogin } from './helpers';
import { asOwner, newContractor } from './reports';

// Видео платформы (решение заказчика 08.11.2026, прототип v79): видеоинструкция модуля — во вкладке
// «Видео» Базы знаний, первой в окне «?» и кнопкой ▶ в верхней панели; окно видео по ссылке; «Просмотры
// видео» у владельца; презентация «На лендинге» — карточка в «Как это выглядит».
// Видео общие для всех организаций, поэтому файл — *.shared.spec.ts: созданные видео в конце теста
// снимаются с публикации и удаляются. Настоящий YouTube в тестах не открывается: его плеер заменяет
// `fakeYoutube`.

test.describe.configure({ mode: 'serial' });

interface SavedVideo {
  video: { id: string; version: number; title: string };
}

const fields = (title: string, patch: Record<string, unknown> = {}) => ({
  title,
  kind: 'instr',
  source: 'yt',
  yt: 'https://youtu.be/dQw4w9WgXcQ',
  ytDuration: 100,
  cover: 'none',
  description: 'Пошагово: как добавить контрагента',
  module: 'cps',
  tab: null,
  article: null,
  ord: 1,
  audience: 'all',
  ...patch,
});

async function createVideo(
  admin: APIRequestContext,
  origin: string,
  title: string,
  patch: Record<string, unknown> = {},
) {
  const res = await admin.post('/api/admin/videos', {
    headers: { origin },
    data: { ...fields(title, patch), publish: true },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as SavedVideo).video;
}

/** Своя строка в «Видео» Админки: поиск по названию, ответ списка — до нажатий (№ 27). */
async function adminRow(page: Page, isMobile: boolean, title: string) {
  const found = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/api/admin/videos' && url.searchParams.get('q') === title;
  });
  await search(page, isMobile, title);
  expect((await found).status()).toBe(200);
  const row = page.locator('[data-grid] [data-id]').filter({ hasText: title });
  await expect(row).toHaveCount(1);
  return row;
}

/** Снять с публикации и удалить: видео общие, после теста их не остаётся. */
async function removeVideo(admin: APIRequestContext, origin: string, id: string) {
  const card = await admin.get(`/api/admin/videos/${id}`);
  if (card.status() === 404) return;
  let { version } = ((await card.json()) as { video: { version: number } }).video;
  const off = await admin.post(`/api/admin/videos/${id}/off`, {
    headers: { origin },
    data: { version, off: true },
  });
  if (off.ok()) version = ((await off.json()) as SavedVideo).video.version;
  const del = await admin.delete(`/api/admin/videos/${id}?version=${version}`, {
    headers: { origin },
  });
  expect([204, 404], await del.text()).toContain(del.status());
}

/** Разделы видео через API — как «Разделы и субтитры» Админки. */
async function saveGuide(
  admin: APIRequestContext,
  origin: string,
  video: { id: string; version: number },
  chapters: readonly unknown[],
) {
  const res = await admin.put(`/api/admin/videos/${video.id}/guide`, {
    headers: { origin },
    data: { version: video.version, chapters, cues: [] },
  });
  expect(res.status(), await res.text()).toBe(200);
}

/** Пароль сотрудников этих тестов после смены временного (как у `newOrgOwner`). */
const STAFF_PASSWORD = 'Свой-пароль-e2e-1';

/** Сменить временный пароль и войти через страницу входа: после неё — приветствие или «Что нового». */
async function firstLogin(page: Page, origin: string, login: string, temporary: string) {
  await signIn(page.request, origin, login, temporary);
  const changed = await page.request.post('/api/auth/password', {
    headers: { origin },
    data: { currentPassword: temporary, newPassword: STAFF_PASSWORD },
  });
  expect(changed.status(), await changed.text()).toBe(200);
  await page.request.post('/api/auth/logout', { headers: { origin } });
  await page.goto('/login');
  await page.getByLabel('Логин').fill(login);
  await page.getByLabel('Пароль', { exact: true }).fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Войти' }).click();
  await page.waitForURL(/\/app\//);
}

/** Минута пустой картинки в WebM: браузер теста играет его сам, без YouTube. */
const CLIP = readFileSync(new URL('./fixtures/video-guide.webm', import.meta.url));

/** Загрузить ролик, как это делает Админка: начать, отправить часть в хранилище, проверить. */
async function uploadClip(admin: APIRequestContext, origin: string): Promise<string> {
  const started = await admin.post('/api/admin/videos/uploads', {
    headers: { origin },
    data: { name: 'guide.webm', size: CLIP.length, type: 'video/webm' },
  });
  expect(started.status(), await started.text()).toBe(201);
  const { id } = (await started.json()) as { id: string };
  const parts = await admin.post(`/api/admin/videos/uploads/${id}/parts`, {
    headers: { origin },
    data: { numbers: [1] },
  });
  expect(parts.status(), await parts.text()).toBe(200);
  const { links } = (await parts.json()) as { links: { url: string }[] };
  const put = await admin.put(links[0]!.url, { data: CLIP });
  expect(put.status(), await put.text()).toBe(200);
  const done = await admin.post(`/api/admin/videos/uploads/${id}/complete`, {
    headers: { origin },
  });
  expect(done.status(), await done.text()).toBe(200);
  return id;
}

const GUIDE = {
  desc: 'Как добавить контрагента: с первого шага до отчётов.',
  chapters: [
    { start: 0, title: 'Список контрагентов', text: 'Открываем модуль.', steps: [] },
    { start: 20, title: 'Новый контрагент', text: 'Заполняем форму.', steps: ['ИНН', 'Режим'] },
    { start: 40, title: 'Отчёты', text: 'Отчёты появились сами.', steps: [] },
  ],
  cues: [
    { start: 0, end: 19, text: 'Вот список контрагентов' },
    { start: 20, end: 39, text: 'Нажимаем «Добавить»' },
    { start: 40, end: 59, text: 'Отчёты уже созданы' },
  ],
};

/**
 * Плеер YouTube для теста: отвечает на те же сообщения, что настоящий (рукопожатие `listening`,
 * команды, `infoDelivery`), минута «видео» идёт по часам. Секунду после перехода присылает прежнее
 * время, как настоящий: подсветка раздела не должна прыгать назад. `ready: false` — молчит до
 * `yt.ready()`; `yt.send` — любое событие; команды — в `yt.log`.
 */
const fakePlayer = (
  ready: boolean,
) => `<!doctype html><button id="pic" style="width:100%;height:100vh">Картинка</button><script>
const q = new URLSearchParams(location.search);
let ready = ${ready}, st = -1, t = +(q.get('start') || 0), at = 0, rate = 1, heard = false, old = 0, oldTill = 0;
const now = () => (st === 1 ? Math.min(60, t + ((performance.now() - at) / 1000) * rate) : t);
const send = (event, info) => parent.postMessage(JSON.stringify({ event, info, id: 1 }), '*');
const state = (n) => { t = now(); at = performance.now(); st = n; if (heard) send('onStateChange', n); };
const cmd = {
  playVideo: () => state(1),
  pauseVideo: () => state(2),
  seekTo: (x) => { old = now(); oldTill = performance.now() + 1000; t = x; at = performance.now(); if (st !== 2) state(1); },
  setPlaybackRate: (r) => { t = now(); at = performance.now(); rate = r; send('onPlaybackRateChange', r); },
};
window.yt = { log: [], send, ready: () => { ready = true; } };
addEventListener('message', (e) => {
  if (!ready) return;
  const d = JSON.parse(e.data);
  if (d.event === 'listening' && !heard) {
    heard = true;
    send('initialDelivery', { duration: 60, currentTime: now(), playerState: st, playbackRate: 1 });
    if (q.get('autoplay') === '1') state(1);
  }
  if (d.event === 'command') { yt.log.push([d.func, ...d.args].join(' ')); cmd[d.func]?.(...d.args); }
});
document.getElementById('pic').onclick = () => state(st === 1 ? 2 : 1);
setInterval(() => {
  if (!heard || st !== 1) return;
  if (now() >= 60) return state(0);
  send('infoDelivery', { currentTime: performance.now() < oldTill ? old : now() });
}, 100);
</script>`;

interface FakeYt {
  log: string[];
  send: (event: string, info: unknown) => void;
  ready: () => void;
}

async function fakeYoutube(page: Page, ready = true) {
  await page.route('https://www.youtube-nocookie.com/embed/**', (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: fakePlayer(ready) }),
  );
  await page.route('https://i.ytimg.com/**', (route) => route.abort());
}

test.describe('Видео платформы (прототип v79)', () => {
  test('(проверка прототипа v79) видеоинструкция модуля: во вкладке «Видео», первой в окне «Вся инструкция», кнопкой «Видео» у «?» и по ссылке; «Просмотры видео» у владельца; снятое с публикации пропадает', async ({
    page,
    baseURL,
    isMobile,
    playwright,
  }) => {
    const origin = new URL(baseURL!).origin;
    const admin = await playwright.request.newContext({ baseURL });
    await platformAdmin(admin, origin);
    await fakeYoutube(page);
    const title = `Как добавить контрагента ${uniqueLogin('e2e')}`;
    const video = await createVideo(admin, origin, title);
    try {
      await newOrgOwner(page.request, origin);

      // «Видео» в подсказке «?» у названия модуля (прототип v138: отдельной кнопки ▶ вверху нет) и
      // первая карточка в окне «Вся инструкция».
      await page.goto('/app/cps/all');
      const hint = page.getByRole('button', { name: 'Что здесь: подсказка по модулю' });
      await hint.click();
      await page.locator('[data-module-help-video]').click();
      {
        const win = page.getByRole('dialog', { name: title });
        await expect(win).toContainText('Видеоинструкция');
        await page.keyboard.press('Escape');
        await expect(win).toBeHidden();
      }
      await hint.click();
      await page.getByRole('button', { name: 'Вся инструкция' }).click();
      const help = page.getByRole('dialog').locator('[data-video-help]');
      await expect(help).toContainText(title);
      await help.locator(`[data-video-open="${video.id}"]`).click();
      const win = page.getByRole('dialog', { name: title });
      await expect(win).toContainText('Пошагово: как добавить контрагента');
      await page.keyboard.press('Escape');
      await expect(win).toBeHidden();

      // Вкладка «Видео» Базы знаний: карточка с «Новое» сменилась отметкой просмотра.
      await page.goto('/app/kb/video');
      const card = page.locator('[data-grid] [data-id]').filter({ hasText: title });
      await expect(card).toHaveCount(1);
      await card.click();
      await expect(page.getByRole('dialog', { name: title })).toBeVisible();
      await page.keyboard.press('Escape');

      // Ссылка на видео (`?video=<код>`) открывает окно сразу.
      await page.goto(`/app/kb/video?video=${video.id}`);
      await expect(page.getByRole('dialog', { name: title })).toBeVisible();
      await expect(page).toHaveURL(/\/app\/kb\/video$/);
      await page.keyboard.press('Escape');

      // «Просмотры видео»: владелец видит свои открытия.
      await page.goto('/app/kb/vviews');
      await search(page, isMobile, title);
      const row = page.locator('[data-grid] [data-id]').filter({ hasText: title });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText('Новикова Сквозная');

      // Снятое с публикации видео пропадает из «Видео» и из окна «?».
      const card2 = await admin.get(`/api/admin/videos/${video.id}`);
      const { version } = ((await card2.json()) as SavedVideo).video;
      const off = await admin.post(`/api/admin/videos/${video.id}/off`, {
        headers: { origin },
        data: { version, off: true },
      });
      expect(off.status(), await off.text()).toBe(200);
      // Видео других тестов может и не быть: тогда во вкладке «Видео пока нет».
      await page.goto('/app/kb/video');
      await expect(
        page.locator('[data-kb-video]').or(page.getByText('Видео пока нет')).first(),
      ).toBeVisible();
      await expect(page.getByText(title)).toHaveCount(0);
      await Promise.all([page.waitForResponse('**/api/kb/videos/all'), page.goto('/app/cps/all')]);
      // В окне «Вся инструкция» модуля снятого видео тоже нет.
      await hint.click();
      await page.getByRole('button', { name: 'Вся инструкция' }).click();
      await expect(page.getByRole('dialog', { name: 'Контрагенты' })).toBeVisible();
      await expect(page.locator(`[data-video-open="${video.id}"]`)).toHaveCount(0);
    } finally {
      await removeVideo(admin, origin, video.id);
      await admin.dispose();
    }
  });

  test('(проверка прототипа v79) вкладка «Видео» Админки: видео в списке со статусом, «Снять с публикации» спрашивает и снимает; «Кто смотрел» — раздел «Просмотры»', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    const title = `Вкладки отчётов ${uniqueLogin('e2e')}`;
    const video = await createVideo(page.request, origin, title, { module: 'reports' });
    try {
      await page.goto('/app/kbadm/video');
      await search(page, isMobile, title);
      const row = page.locator('[data-grid] [data-id]').filter({ hasText: title });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText('Опубликовано');
      await row.locator('[data-row-menu]').click();
      await page
        .getByRole('menu', { name: 'Действия' })
        .getByRole('menuitem', { name: 'Снять с публикации' })
        .click();
      const ask = page.getByRole('dialog', { name: `Снять «${title}» с публикации?` });
      await ask.getByRole('button', { name: 'Снять с публикации' }).click();
      await expect(
        page.getByRole('status').filter({ hasText: 'Видео снято с публикации' }),
      ).toBeVisible();
      await expect(row).toContainText('снято');

      // «Кто смотрел» (прототип v170 `vidWho`): раздел «Просмотры» вкладки «Видео» с фильтром по видео.
      await row.locator('[data-row-menu]').click();
      await page
        .getByRole('menu', { name: 'Действия' })
        .getByRole('menuitem', { name: 'Кто смотрел' })
        .click();
      await expect(page.locator('[data-kba-sub="views"]')).toBeVisible();
      await expect(page).toHaveURL(/\/app\/kbadm\/video$/);
    } finally {
      await removeVideo(page.request, origin, video.id);
    }
  });

  test('(проверка прототипа v79) лендинг: видео «На лендинге» — карточкой в «Как это выглядит»; гость открывает окно видео', async ({
    page,
    baseURL,
    playwright,
  }) => {
    // Справочники лендинга сервер хранит в памяти до минуты: новое видео появляется не сразу, а сразу
    // после того же теста на ПК (на той же машине CI) в памяти ещё может быть его видео, уже удалённое.
    test.setTimeout(150_000);
    const origin = new URL(baseURL!).origin;
    const admin = await playwright.request.newContext({ baseURL });
    await platformAdmin(admin, origin);
    await fakeYoutube(page);
    const title = `Buhuchet.kg за 2 минуты ${uniqueLogin('e2e')}`;
    const created = await createVideo(admin, origin, title, { kind: 'pres', module: null });
    try {
      const shown = await admin.put(`/api/admin/videos/${created.id}`, {
        headers: { origin },
        data: {
          ...fields(title, { kind: 'pres', module: null, cover: 'keep' }),
          version: created.version,
          landing: true,
          landingOrd: 1,
        },
      });
      expect(shown.status(), await shown.text()).toBe(200);
      const { version } = ((await shown.json()) as SavedVideo).video;
      const guide = await admin.put(`/api/admin/videos/${created.id}/guide`, {
        headers: { origin },
        data: { version, chapters: GUIDE.chapters, cues: GUIDE.cues },
      });
      expect(guide.status(), await guide.text()).toBe(200);

      // Ждём своё видео, а не любое: на странице может быть видео прошлого теста из памяти сервера.
      const own = page.locator(`#lp-look [data-lp-vid="${created.id}"]`);
      await expect(async () => {
        await page.goto('/');
        await expect(own).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 100_000, intervals: [5_000] });
      // Обложка — своя, без адресов YouTube.
      await expect(page.locator('img[src*="ytimg"]')).toHaveCount(0);

      await own.click();
      const win = page.getByRole('dialog', { name: title });
      await expect(win).toContainText('Презентация');
      await expect(win.getByRole('complementary', { name: 'Разделы видео' })).toContainText(
        'Новый контрагент',
      );
      // Оформление окна есть и без «Базы знаний» на странице (v220 его здесь теряла: значок — во всё окно).
      await expect(win.locator('.vp-box')).toHaveCSS('position', 'relative');
      await expect(win.locator('.vp-bar svg').first()).toHaveCSS('width', '18px');
      // Панель плеера — как у файла (прототип v219); субтитры выключены (по умолчанию).
      const subtitles = win.locator('.vp-bar').getByRole('switch', { name: 'Субтитры' });
      await expect(subtitles).not.toBeChecked();
      await expect(win.locator('.vp-sub')).toBeHidden();
      await subtitles.click();
      await expect(subtitles).toBeChecked();
      await expect(win.locator('.vp-sub')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(win).toBeHidden();
      await expect(own).toBeVisible();
    } finally {
      await removeVideo(admin, origin, created.id);
      await admin.dispose();
    }
  });

  test('(проверка прототипа v216) «Разделы и субтитры»: файл съёмочной группы в Админке; в окне видео нажатие на раздел переводит видео, раздел подсвечен, субтитры — по переключателю', async ({
    page,
    baseURL,
    isMobile,
    playwright,
  }) => {
    const origin = new URL(baseURL!).origin;
    const admin = await playwright.request.newContext({ baseURL });
    // Загрузка ролика, Админка, новая организация и окно видео — длиннее обычного теста.
    test.slow();
    const login = await platformAdmin(admin, origin);
    await signIn(page.request, origin, login, ADMIN_PASSWORD);
    const title = `Разделы видео ${uniqueLogin('e2e')}`;
    const upload = await uploadClip(admin, origin);
    const video = await createVideo(admin, origin, title, {
      source: 'file',
      yt: undefined,
      ytDuration: undefined,
      upload,
    });
    try {
      // Админка: меню строки → «Разделы и субтитры» → файл .json.
      await page.goto('/app/kbadm/video');
      await search(page, isMobile, title);
      const row = page.locator('[data-grid] [data-id]').filter({ hasText: title });
      await expect(row).toHaveCount(1);
      await row.locator('[data-row-menu]').click();
      await page
        .getByRole('menu', { name: 'Действия' })
        .getByRole('menuitem', { name: 'Разделы и субтитры' })
        .click();
      const form = page.getByRole('dialog', { name: 'Разделы и субтитры' });
      await expect(form).toContainText('Разделов пока нет');
      await stillElement(form);
      const file = (data: unknown) => ({
        name: 'guide.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(data)),
      });
      const input = form.locator('input[type="file"]');
      await input.setInputFiles(file({ ...GUIDE, chapters: [{ ...GUIDE.chapters[0], text: '' }] }));
      await expect(form.getByLabel('Название раздела 1')).toHaveValue('Список контрагентов');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      await expect(form.getByRole('alert')).toBeVisible();
      await expect(form.getByLabel('Пояснение раздела 1')).toBeFocused();
      await input.setInputFiles(file(GUIDE));
      await expect(form.getByLabel('Название раздела 3')).toHaveValue('Отчёты');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      await expect(form).toBeHidden();
      await expect(
        page.getByRole('status').filter({ hasText: 'Разделы и субтитры сохранены' }),
      ).toBeVisible();

      // Сотрудник: окно видео с разделами рядом (на телефоне — под видео).
      await page.goto('about:blank');
      await newOrgOwner(page.request, origin);
      await page.goto('/app/kb/video');
      // Выбор версии 216 («включены») не читается.
      await page.evaluate(() => localStorage.setItem('bh_vid_sub', '1'));
      await page.goto(`/app/kb/video?video=${video.id}`);
      const win = page.getByRole('dialog', { name: title });
      await expect(win).toContainText(GUIDE.desc);
      await stillElement(win);
      // Окно открывается с начала: описание на виду, а не под видео.
      const scrolled = win.locator('[data-window-body]').evaluate((el) => el.scrollTop);
      expect(await scrolled).toBe(0);
      const chapter = (name: string) => win.locator('.vg-c').filter({ hasText: name });
      await chapter('Новый контрагент').click();
      await expect(chapter('Новый контрагент')).toHaveAttribute('aria-current', 'true');
      await expect(win.getByText('Заполняем форму.')).toBeVisible();
      await expect(win.getByText('Отчёты появились сами.')).toBeHidden();
      await expect
        .poll(() => win.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThanOrEqual(19.9);
      const line = win.locator('.vp-sub');
      // Субтитры выключены (по умолчанию); переключатель — в панели плеера, на телефоне ещё и под видео.
      const inBar = win.locator('.vp-bar').getByRole('switch', { name: 'Субтитры' });
      const below = win.locator('.vid-i').getByRole('switch', { name: 'Субтитры' });
      await expect(line).toBeHidden();
      await expect(inBar).not.toBeChecked();
      await inBar.click();
      await expect(line).toBeVisible();
      await expect(line).toHaveText('Нажимаем «Добавить»');
      if (isMobile) {
        await expect(below).toBeChecked();
        await below.click();
      } else {
        await expect(below).toBeHidden();
        // После нажатия мышью пробел снова ставит паузу, а не переключает субтитры.
        const paused = () => win.locator('video').evaluate((v: HTMLVideoElement) => v.paused);
        const was = await paused();
        await page.keyboard.press('Space');
        await expect.poll(paused).toBe(!was);
        await expect(line).toBeVisible();
        await inBar.click();
      }
      await expect(line).toBeHidden();
      await expect(inBar).not.toBeChecked();
      await inBar.click();
      await expect(line).toBeVisible();

      // «Текст видео»: фраза — тоже ссылка на свою секунду.
      await win.getByRole('group').getByRole('button', { name: 'Текст', exact: true }).click();
      await chapter('Отчёты уже созданы').click();
      await expect(chapter('Отчёты уже созданы')).toHaveAttribute('aria-current', 'true');
      await expect(line).toHaveText('Отчёты уже созданы');

      const box = async (selector: string) => (await win.locator(selector).boundingBox())!;
      const [picture, list] = [await box('.vid-p'), await box('.vg')];
      if (isMobile) expect(list.y).toBeGreaterThanOrEqual(picture.y + picture.height - 1);
      else expect(list.x).toBeGreaterThanOrEqual(picture.x + picture.width - 1);

      // Выбор запоминается на устройстве: в следующем окне субтитры включены.
      await page.goto('about:blank');
      await page.goto(`/app/kb/video?video=${video.id}`);
      await expect(inBar).toBeChecked();
      await expect(line).toBeVisible();
      await page.goto('about:blank');
    } finally {
      await removeVideo(admin, origin, video.id);
      await admin.dispose();
    }
  });

  test('(проверка прототипа v219) файл заменён ссылкой YouTube: разделы и субтитры на месте; у сотрудника — кнопки платформы, переход на раздел, субтитры, «На весь экран», учёт секунд', async ({
    page,
    baseURL,
    isMobile,
    playwright,
  }) => {
    const origin = new URL(baseURL!).origin;
    const admin = await playwright.request.newContext({ baseURL });
    // Загрузка ролика, Админка, новая организация и окно видео — длиннее обычного теста.
    test.slow();
    const login = await platformAdmin(admin, origin);
    await signIn(page.request, origin, login, ADMIN_PASSWORD);
    await fakeYoutube(page);
    const title = `Ролик с YouTube ${uniqueLogin('e2e')}`;
    const upload = await uploadClip(admin, origin);
    const video = await createVideo(admin, origin, title, {
      source: 'file',
      yt: undefined,
      ytDuration: undefined,
      upload,
    });
    try {
      const guide = await admin.put(`/api/admin/videos/${video.id}/guide`, {
        headers: { origin },
        data: { version: video.version, chapters: GUIDE.chapters, cues: GUIDE.cues },
      });
      expect(guide.status(), await guide.text()).toBe(200);

      // Админка: меню строки → «Заменить файл» → «Ссылка YouTube».
      await page.goto('/app/kbadm/video');
      await search(page, isMobile, title);
      const row = page.locator('[data-grid] [data-id]').filter({ hasText: title });
      await expect(row).toHaveCount(1);
      await row.locator('[data-row-menu]').click();
      await page
        .getByRole('menu', { name: 'Действия' })
        .getByRole('menuitem', { name: 'Заменить файл' })
        .click();
      const form = page.getByRole('dialog', { name: 'Заменить файл' });
      await stillElement(form);
      await form.getByRole('button', { name: 'Ссылка YouTube' }).click();
      await form
        .getByRole('textbox', { name: 'Ссылка YouTube' })
        .fill('https://youtu.be/dQw4w9WgXcQ');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      await expect(form).toBeHidden();

      // Карточка просит проверить время; длительность форма узнаёт у плеера, а «Сохранить» снимает просьбу.
      const check = page.getByText('Видео заменено. Проверьте время разделов и субтитров.');
      await row.click();
      const card = page.getByRole('dialog', { name: title });
      await expect(card.filter({ has: check })).toBeVisible();
      await card.getByRole('button', { name: 'Разделы и субтитры' }).click();
      const times = page.getByRole('dialog', { name: 'Разделы и субтитры' });
      await expect(times).toContainText('1:00');
      await expect(times.getByLabel('Название раздела 3')).toHaveValue('Отчёты');
      await times.getByRole('button', { name: 'Сохранить' }).click();
      await expect(times).toBeHidden();
      await expect(
        page.getByRole('status').filter({ hasText: 'Разделы и субтитры сохранены' }),
      ).toBeVisible();
      await expect(check).toBeHidden();

      // Сотрудник: то же окно, что у файла.
      await page.goto('about:blank');
      await newOrgOwner(page.request, origin);
      await page.goto(`/app/kb/video?video=${video.id}`);
      const win = page.getByRole('dialog', { name: title });
      await stillElement(win);
      const bar = win.locator('.vp-bar');
      await expect(bar.locator('.vp-d')).toHaveText('1:00');
      await expect(bar.getByRole('button', { name: 'Пауза' })).toBeVisible();
      // Черты разделов — на шкале: у первого (0:00) черты нет.
      await expect(bar.locator('.vp-mk i')).toHaveCount(2);

      const chapter = (name: string) => win.locator('.vg-c').filter({ hasText: name });
      // Подсветка не возвращается на прежний раздел, пока YouTube присылает прежнее время.
      await win.locator('.vg').evaluate((el) => {
        const seen: string[] = [];
        (window as unknown as { seen: string[] }).seen = seen;
        new MutationObserver(() => {
          const on = el.querySelector('[aria-current="true"]')?.textContent ?? '';
          if (seen.at(-1) !== on) seen.push(on);
        }).observe(el, { attributes: true, subtree: true });
      });
      await chapter('Новый контрагент').click();
      await expect(chapter('Новый контрагент')).toHaveAttribute('aria-current', 'true');
      await expect(bar.locator('.vp-c')).toHaveText(/^0:2[1-9]$/);
      const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
      expect(seen.map((x) => x.replace(/^\d+:\d+/, ''))).toEqual(['Новый контрагент']);

      const subtitles = bar.getByRole('switch', { name: 'Субтитры' });
      await expect(subtitles).not.toBeChecked();
      await subtitles.click();
      const line = win.locator('.vp-sub');
      await expect(line).toHaveText('Нажимаем «Добавить»');

      // Нажатие на картинку — пауза самого YouTube: кнопка это видит, а клавиши остаются у плеера.
      const ytLog = () =>
        win
          .frameLocator('.vp-yt iframe')
          .locator('body')
          .evaluate(() => (window as unknown as { yt: FakeYt }).yt.log);
      const picture = win.frameLocator('.vp-yt iframe').getByRole('button', { name: 'Картинка' });
      await picture.click();
      const play = bar.getByRole('button', { name: 'Смотреть' });
      await expect(play).toBeVisible();
      if (isMobile) await play.click();
      else {
        await expect(win.locator('.vp-box')).toBeFocused();
        await page.keyboard.press('ArrowRight');
        await expect(bar.locator('.vp-c')).toHaveText(/^0:(2[6-9]|3\d)$/);
        await page.keyboard.press('Space');
        const rate = bar.getByRole('combobox', { name: 'Скорость' });
        await rate.selectOption('2');
        await expect.poll(async () => (await ytLog()).at(-1)).toBe('setPlaybackRate 2');
        await rate.selectOption('1');
      }
      await expect(bar.getByRole('button', { name: 'Пауза' })).toBeVisible();
      await bar.getByRole('button', { name: 'На весь экран' }).click();
      await expect(bar.getByRole('button', { name: 'Свернуть' })).toBeVisible();
      await expect(line).toBeInViewport();
      await bar.getByRole('button', { name: 'Свернуть' }).click();
      await expect(bar.getByRole('button', { name: 'На весь экран' })).toBeVisible();

      // Засчитаны только проигранные секунды: у 0:40 пропуски вместе с ними дали бы не меньше 66 %.
      await chapter('Отчёты').click();
      await expect(bar.locator('.vp-c')).toHaveText(/^0:4\d$/);
      await bar.getByRole('button', { name: 'Пауза' }).click();
      await expect(bar.getByRole('button', { name: 'Смотреть' })).toBeVisible();
      const pct = win.getByText(/^Вы посмотрели \d+ %$/);
      await expect(pct).not.toHaveText('Вы посмотрели 0 %');
      expect(Number(/\d+/.exec((await pct.textContent()) ?? '')![0])).toBeLessThan(60);
      // Esc после нажатия на картинку закрывает окно, как у файла.
      if (!isMobile) {
        await picture.click();
        await expect(win.locator('.vp-box')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(win).toBeHidden();
      }
      await page.goto('about:blank');
    } finally {
      await removeVideo(admin, origin, video.id);
      await admin.dispose();
    }
  });

  test('(проверка прототипа v219) YouTube ещё не ответил: раздел и звук, выбранные заранее, срабатывают; шкала и громкость; ролик закрыли — «Видео недоступно на YouTube»', async ({
    page,
    baseURL,
    isMobile,
    playwright,
  }) => {
    const origin = new URL(baseURL!).origin;
    const admin = await playwright.request.newContext({ baseURL });
    await platformAdmin(admin, origin);
    await fakeYoutube(page, false);
    const title = `Ролик ждёт YouTube ${uniqueLogin('e2e')}`;
    const video = await createVideo(admin, origin, title, { ytDuration: 60 });
    try {
      const guide = await admin.put(`/api/admin/videos/${video.id}/guide`, {
        headers: { origin },
        data: { version: video.version, chapters: GUIDE.chapters, cues: GUIDE.cues },
      });
      expect(guide.status(), await guide.text()).toBe(200);
      await newOrgOwner(page.request, origin);
      await page.goto(`/app/kb/video?video=${video.id}`);
      const win = page.getByRole('dialog', { name: title });
      await stillElement(win);
      const bar = win.locator('.vp-bar');
      const body = win.frameLocator('.vp-yt iframe').locator('body');
      const log = () => body.evaluate(() => (window as unknown as { yt: FakeYt }).yt.log);
      const chapter = (name: string) => win.locator('.vg-c').filter({ hasText: name });

      await chapter('Новый контрагент').click();
      await bar.getByRole('button', { name: 'Выключить звук' }).click();
      expect(await log()).toEqual([]);
      await body.evaluate(() => (window as unknown as { yt: FakeYt }).yt.ready());
      await expect(bar.getByRole('button', { name: 'Пауза' })).toBeVisible();
      await expect(bar.locator('.vp-c')).toHaveText(/^0:2\d$/);
      expect(await log()).toEqual(expect.arrayContaining(['seekTo 20 true', 'mute', 'playVideo']));

      await bar.getByRole('slider', { name: 'Шкала времени' }).fill('45');
      await expect(chapter('Отчёты')).toHaveAttribute('aria-current', 'true');
      expect(await log()).toEqual(expect.arrayContaining(['seekTo 45 false', 'seekTo 45 true']));
      if (!isMobile) {
        await bar.getByRole('slider', { name: 'Громкость' }).fill('0.5');
        await expect.poll(log).toEqual(expect.arrayContaining(['setVolume 50', 'unMute']));
      }

      await body.evaluate(() => (window as unknown as { yt: FakeYt }).yt.send('onError', 150));
      await expect(win.getByText('Видео недоступно на YouTube')).toBeVisible();
      await expect(
        win.getByText('Ролик удалили, закрыли или запретили показывать на других сайтах.'),
      ).toBeVisible();
      await chapter('Список контрагентов').click();
      await expect(
        page.getByRole('status').filter({ hasText: 'перейти к этому месту нельзя' }),
      ).toBeVisible();
      await page.goto('about:blank');
    } finally {
      await removeVideo(admin, origin, video.id);
      await admin.dispose();
    }
  });

  test('(проверка прототипа v216) видео без описания не публикуется: «Опубликовать» открывает форму с ошибкой под «Описанием», с описанием — опубликовано', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    const title = `Без описания ${uniqueLogin('e2e')}`;
    const res = await page.request.post('/api/admin/videos', {
      headers: { origin },
      data: { ...fields(title, { description: '' }), publish: false },
    });
    expect(res.status(), await res.text()).toBe(201);
    const { id } = ((await res.json()) as SavedVideo).video;
    try {
      await page.goto('/app/kbadm/video');
      await search(page, isMobile, title);
      const row = page.locator('[data-grid] [data-id]').filter({ hasText: title });
      await expect(row).toHaveCount(1);
      await row.locator('[data-row-menu]').click();
      await page
        .getByRole('menu', { name: 'Действия' })
        .getByRole('menuitem', { name: 'Опубликовать' })
        .click();
      const form = page.getByRole('dialog');
      await expect(
        form.getByText('Напишите, о чём видео: без описания его не опубликовать'),
      ).toBeVisible();
      await stillElement(form);
      await form.getByLabel('Описание').fill('О чём это видео');
      await form.getByRole('button', { name: 'Опубликовать' }).click();
      await expect(form).toBeHidden();
      await expect(row).toContainText('Опубликовано');
    } finally {
      await removeVideo(page.request, origin, id);
    }
  });

  test('(версия 229, Ф7) «Вкладка» в форме видео: список — по модулю, без модуля поле недоступно, выбранное сохраняется; сменили модуль — вкладка сброшена', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    const title = `Вкладка ${uniqueLogin('e2e')}`;
    const video = await createVideo(page.request, origin, title, { module: 'ma', tab: 'pay' });
    try {
      await page.goto('/app/kbadm/video');
      await search(page, isMobile, title);
      const row = page.locator('[data-grid] [data-id]').filter({ hasText: title });
      await expect(row).toHaveCount(1);
      await row.locator('[data-row-menu]').click();
      await page
        .getByRole('menu', { name: 'Действия' })
        .getByRole('menuitem', { name: 'Изменить' })
        .click();
      const form = page.getByRole('dialog');
      await stillElement(form);
      const tab = form.getByLabel('Вкладка');
      await expect(tab).toHaveValue('pay');
      await form.getByLabel('Модуль').selectOption('');
      await expect(tab).toHaveValue('');
      await expect(tab).toBeDisabled();
      await form.getByLabel('Модуль').selectOption('ma');
      await tab.selectOption('on');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      await expect(form).toBeHidden();
      const saved = (await (await page.request.get(`/api/admin/videos/${video.id}`)).json()) as {
        video: { tab: string | null };
      };
      expect(saved.video.tab).toBe('on');
    } finally {
      await removeVideo(page.request, origin, video.id);
    }
  });

  test('(24.12.2026, П1) раздел видео объясняет шаг урока: шаг выбирают в «Разделах и субтитрах»; у сотрудника кнопка «Видео» шага открывает видео с начала этого раздела', async ({
    page,
    baseURL,
    isMobile,
    playwright,
  }) => {
    const origin = new URL(baseURL!).origin;
    const admin = await playwright.request.newContext({ baseURL });
    // Админка, новая организация и окно видео — длиннее обычного теста.
    test.slow();
    const login = await platformAdmin(admin, origin);
    await signIn(page.request, origin, login, ADMIN_PASSWORD);
    await fakeYoutube(page);
    const title = `Шаг урока ${uniqueLogin('e2e')}`;
    const video = await createVideo(admin, origin, title, { ytDuration: 60 });
    try {
      await saveGuide(admin, origin, video, GUIDE.chapters);
      const steps = async () => {
        const res = await admin.get('/api/admin/kb/meta');
        expect(res.status(), await res.text()).toBe(200);
        return ((await res.json()) as { steps: { id: string; t: string }[] }).steps;
      };
      const theme = (await steps()).find((s) => s.id === 'theme')!;

      await page.goto('/app/kbadm/video');
      const row = await adminRow(page, isMobile, title);
      await row.locator('[data-row-menu]').click();
      await page
        .getByRole('menu', { name: 'Действия' })
        .getByRole('menuitem', { name: 'Разделы и субтитры' })
        .click();
      const form = page.getByRole('dialog', { name: 'Разделы и субтитры' });
      await expect(form.locator('[data-guide-lessons]').first()).toBeVisible();
      await stillElement(form);
      const second = form.locator('[data-guide-row="1"] [data-guide-lessons]');
      await second.getByRole('combobox').selectOption('theme');
      await expect(second).toContainText(theme.t);
      // Шаг объясняет один раздел: у других разделов этого видео его в списке уже нет.
      await expect(
        form.locator('[data-guide-row="0"] [data-guide-lessons] option[value="theme"]'),
      ).toHaveCount(0);
      await form.getByRole('button', { name: 'Сохранить' }).click();
      await expect(form).toBeHidden();

      await page.goto('about:blank');
      await newOrgOwner(page.request, origin);
      await page.goto('/app/kb/lessons');
      const step = page.locator('[data-kb-step="theme"]');
      const watch = step.locator(`[data-video-open="${video.id}"]`);
      await expect(watch).toHaveText('Видео · 0:20');
      if (isMobile) {
        // Кнопки шага переносятся на вторую строку, а не уходят за край карточки урока.
        const [row, button] = [(await step.boundingBox())!, (await watch.boundingBox())!];
        expect(button.x + button.width).toBeLessThanOrEqual(row.x + row.width);
      }
      await watch.click();
      const win = page.getByRole('dialog', { name: title });
      await expect(win.locator('.vg-c').filter({ hasText: 'Новый контрагент' })).toHaveAttribute(
        'aria-current',
        'true',
      );
      // Сразу с раздела: вопроса «Продолжить с…» нет.
      await expect(win.locator('iframe')).toHaveAttribute('src', /[?&]start=20(&|$)/);
      await page.goto('about:blank');
    } finally {
      await removeVideo(admin, origin, video.id);
      await admin.dispose();
    }
  });

  test('(24.12.2026, П2) видео «Для контрагентов»: в форме нет вида, модуля и лендинга; у клиента — в «Помощи» его страницы, окно видео открывается поверх «Помощи»; сотруднику видео не видно, просмотр — в «Гостях»', async ({
    page,
    request,
    baseURL,
    isMobile,
    playwright,
  }) => {
    const origin = new URL(baseURL!).origin;
    const admin = await playwright.request.newContext({ baseURL });
    // Форма Админки, контрагент и его страница по коду — длиннее обычного теста.
    test.slow();
    const login = await platformAdmin(admin, origin);
    await signIn(page.request, origin, login, ADMIN_PASSWORD);
    await fakeYoutube(page);
    const title = `Ваша страница ${uniqueLogin('e2e')}`;
    const video = await createVideo(admin, origin, title);
    try {
      // Форма: «Для контрагентов» закрывает вид, модуль, статью, «На лендинге» и первый вход.
      await page.goto('/app/kbadm/video');
      const row = await adminRow(page, isMobile, title);
      await row.locator('[data-row-menu]').click();
      await page
        .getByRole('menu', { name: 'Действия' })
        .getByRole('menuitem', { name: 'Изменить' })
        .click();
      const form = page.getByRole('dialog').filter({ has: page.locator('[data-video-form]') });
      const firstRole = form.getByLabel('Предлагать при первом входе');
      await expect(firstRole).toBeEnabled();
      await stillElement(form);
      await form.getByLabel(/^Для кого/).selectOption('client');
      await expect(firstRole).toBeDisabled();
      await expect(form.getByLabel(/^Модуль/)).toBeDisabled();
      await expect(form.getByLabel(/^Модуль/)).toHaveValue('');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      await expect(form).toBeHidden();
      const read = await admin.get(`/api/admin/videos/${video.id}`);
      expect(read.status(), await read.text()).toBe(200);
      const saved = (await read.json()) as {
        video: { version: number; audience: string; module: string | null };
      };
      expect(saved.video).toMatchObject({ audience: 'client', module: null });
      await saveGuide(admin, origin, { id: video.id, ...saved.video }, GUIDE.chapters);
      await page.goto('about:blank');

      // Сотруднику видео для контрагентов не видно ни в «Видео», ни по ссылке.
      await asOwner(request, baseURL);
      const all = await request.get('/api/kb/videos/all');
      expect(all.status()).toBe(200);
      expect(await all.text()).not.toContain(video.id);
      const cp = await newContractor(request, origin, { name: title, tariffAmount: 0 });
      const on = await request.post(`/api/contractors/${cp.id}/page/enable`, {
        headers: { origin },
      });
      expect(on.status(), await on.text()).toBe(200);
      const { link, code } = (await on.json()) as { link: string; code: string };

      // Клиент: страница по коду → «Помощь» → «Видео».
      const part = () => Math.floor(Math.random() * 256);
      await page.setExtraHTTPHeaders({ 'x-forwarded-for': `198.18.${part()}.${part()}` });
      await page.goto(new URL(link).pathname);
      const enter = page.getByRole('button', { name: 'Открыть' });
      await expect(enter).toBeEnabled();
      await page.getByLabel('Код доступа').fill(code);
      await enter.click();
      await expect(page.locator('[data-pub-page]')).toHaveAttribute('data-pub-ready', '');
      await page.locator('[data-pub-help]').click();
      const help = page.locator('[data-pub-help-panel]');
      const card = help.locator(`[data-pub-help-video="${video.id}"]`);
      await expect(card).toContainText(title);
      await stillElement(help);
      const started = page.waitForResponse(
        (r) => r.url().endsWith(`/videos/${video.id}/seen`) && r.request().method() === 'POST',
      );
      await card.click();
      const win = page.getByRole('dialog', { name: title });
      await expect(win.locator('.vg-c')).toHaveCount(GUIDE.chapters.length);
      expect((await started).status()).toBe(200);
      await stillElement(win);
      const chapter = win.locator('.vg-c').filter({ hasText: 'Новый контрагент' });
      await chapter.click();
      await expect(chapter).toHaveAttribute('aria-current', 'true');
      // Закрыли видео — «Помощь» на месте.
      await win.getByRole('button', { name: 'Закрыть' }).last().click();
      await expect(win).toBeHidden();
      await expect(card).toBeVisible();
      await expect
        .poll(async () => {
          const res = await admin.get('/api/admin/video-views', { maxRetries: 2 });
          if (!res.ok()) return res.status();
          const { guests } = (await res.json()) as {
            guests: { videoId: string; starts: number }[];
          };
          return guests.find((g) => g.videoId === video.id)?.starts;
        })
        .toBe(1);

      // Сняли с публикации, пока «Помощь» открыта: окно «Видео снято с публикации», карточка пропадает.
      const { version } = (
        (await (await admin.get(`/api/admin/videos/${video.id}`)).json()) as {
          video: { version: number };
        }
      ).video;
      const off = await admin.post(`/api/admin/videos/${video.id}/off`, {
        headers: { origin },
        data: { version, off: true },
      });
      expect(off.status(), await off.text()).toBe(200);
      await card.click();
      const gone = page.getByRole('dialog', { name: 'Видео снято с публикации' });
      await expect(gone).toContainText('Это видео больше не показывается.');
      await stillElement(gone);
      await gone.getByRole('button', { name: 'Закрыть' }).last().click();
      await expect(gone).toBeHidden();
      await expect(card).toHaveCount(0);
      await expect(help).toBeVisible();
      await page.goto('about:blank');
    } finally {
      await removeVideo(admin, origin, video.id);
      await admin.dispose();
    }
  });

  test('(24.12.2026, П3) видео при первом входе: отметка — в форме видео; у сотрудника — на экране «С чего начать» и в «Что нового», у владельца — своё; окно видео поверх приветствия, после закрытия приветствие на месте', async ({
    page,
    baseURL,
    isMobile,
    playwright,
  }) => {
    const origin = new URL(baseURL!).origin;
    const admin = await playwright.request.newContext({ baseURL });
    // Форма Админки, новая организация и два первых входа через страницу входа.
    test.slow();
    const login = await platformAdmin(admin, origin);
    await fakeYoutube(page);
    const word = uniqueLogin('e2e');
    const made: string[] = [];
    let news: { id: string; version: number } | null = null;
    try {
      const forOwner = await createVideo(admin, origin, `Первый день ${word}`);
      made.push(forOwner.id);
      const forStaff = await createVideo(admin, origin, `Новому бухгалтеру ${word}`);
      made.push(forStaff.id);
      // «Предлагать при первом входе» — у уже опубликованного видео: сотруднику — в форме Админки,
      // владельцу — тем же методом API.
      await signIn(page.request, origin, login, ADMIN_PASSWORD);
      await page.goto('/app/kbadm/video');
      const row = await adminRow(page, isMobile, forStaff.title);
      await row.locator('[data-row-menu]').click();
      await page
        .getByRole('menu', { name: 'Действия' })
        .getByRole('menuitem', { name: 'Изменить' })
        .click();
      const form = page.getByRole('dialog').filter({ has: page.locator('[data-video-form]') });
      await expect(form.getByLabel('Предлагать при первом входе')).toBeEnabled();
      await stillElement(form);
      await form.getByLabel('Предлагать при первом входе').selectOption('staff');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      await expect(form).toBeHidden();
      await page.goto('about:blank');
      const marked = await admin.put(`/api/admin/videos/${forOwner.id}`, {
        headers: { origin },
        data: {
          ...fields(forOwner.title, { firstLogin: 'owner' }),
          version: forOwner.version,
          publish: false,
        },
      });
      expect(marked.status(), await marked.text()).toBe(200);

      const owner = await newOrgOwner(page.request, origin);
      const listed = await page.request.get('/api/roles?size=all');
      expect(listed.status(), await listed.text()).toBe(200);
      const roles = (await listed.json()) as { items: { id: string; name: string }[] };
      const hired = await page.request.post('/api/staff', {
        headers: { origin },
        data: {
          fullName: 'Сотрудникова Сквозная Тестовна',
          login: `${owner}-acc`,
          roleId: roles.items.find((r) => r.name === 'Бухгалтер')!.id,
        },
      });
      expect(hired.status(), await hired.text()).toBe(201);
      const { temporaryPassword } = (await hired.json()) as { temporaryPassword: string };

      // Владелец: «Мой уровень» → «Приветствие»: на «С чего начать» — видео владельца.
      const w = page.getByRole('dialog', { name: 'Приветствие' });
      const first = w.locator('[data-video-first]');
      await page.goto('/app/kb/level');
      await page.getByRole('button', { name: 'Открыть', exact: true }).click();
      await expect(w).toBeVisible();
      await stillElement(w);
      await w.getByRole('button', { name: 'Далее', exact: true }).click();
      await expect(first).toHaveAttribute('data-video-first', forOwner.id);
      await expect(first).toContainText(forOwner.title);
      // Шаги приходят отдельным ответом и сдвигают окно: нажатие — когда оно встало (№ 34).
      await expect(w.locator('[data-welcome-steps]')).toBeVisible();
      await stillElement(w);
      await first.click();
      const win = page.getByRole('dialog', { name: forOwner.title });
      await expect(win.locator('iframe')).toBeVisible();
      await stillElement(win);
      await win.getByRole('button', { name: 'Закрыть' }).last().click();
      await expect(win).toBeHidden();
      await expect(first).toBeVisible();
      await page.goto('about:blank');

      // Сотрудник: первый вход — второй экран приветствия с видео сотрудника.
      await firstLogin(page, origin, `${owner}-acc`, temporaryPassword);
      await expect(w).toBeVisible();
      await stillElement(w);
      await w.getByRole('button', { name: 'Далее', exact: true }).click();
      await expect(first).toHaveAttribute('data-video-first', forStaff.id);
      await page.goto('about:blank');

      // Приветствия нет (организация пользуется программой давно) — видео в окне «Что нового».
      const reader = uniqueLogin('e2e-first');
      const joined = await hire(page.request, origin, reader);
      const res = await admin.post('/api/admin/news', {
        headers: { origin },
        data: {
          title: `Новость ${word}`,
          type: 'update',
          release: '1.4',
          date: '2026-01-01',
          short: 'Коротко',
          md: '## Что нового\n- Видео\n',
          link: null,
          pinned: false,
          showOnLogin: true,
          audience: 'all',
          publish: true,
        },
      });
      expect(res.status(), await res.text()).toBe(201);
      news = (await res.json()) as { id: string; version: number };
      await firstLogin(page, origin, reader, joined.temporaryPassword);
      const whatsNew = page.getByRole('dialog', { name: 'Что нового' });
      await expect(whatsNew.locator('[data-video-first]')).toHaveAttribute(
        'data-video-first',
        forStaff.id,
      );
      await page.goto('about:blank');
    } finally {
      for (const id of made) await removeVideo(admin, origin, id);
      if (news) {
        // Новость «Показывать при входе» видят все: осталась бы — открылась бы в следующих тестах (№ 43).
        const off = await admin.post(`/api/admin/news/${news.id}/off`, {
          headers: { origin },
          data: { version: news.version, off: true },
        });
        expect(off.status(), await off.text()).toBe(200);
      }
      await admin.dispose();
    }
  });
});
