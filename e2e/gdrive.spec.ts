import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { search } from './admin';
import { cardTab, closeFileViewer, DEMO_PASSWORD, signIn } from './helpers';
import { newContractor } from './reports';
import { tinyPdf } from './view-files';

// «Прикрепить файл с Google Диска» (доработки 08.12.2026, П1, П4, П6). Сами окна Google в тестах не
// открываются: вход в Google и окно выбора — чужой сайт. Проверяется то, что делает платформа: кнопка
// есть ровно тогда, когда в настройках сайта заданы ключи; файл, загруженный с отметкой «gdrive», виден
// с отметкой «С Google Диска»; страница конфиденциальности открыта без входа.

/** Своя метка теста: список файлов демо-организации общий. */
const uniqueTag = () => `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;

const addButton = (page: Page) =>
  page
    .getByRole('button', { name: 'Добавить', exact: true })
    .and(page.locator('[data-add-button]'));

/** Загрузить файл, как браузер после окна Google: тот же путь, в начале — `origin: 'gdrive'`. */
async function uploadFromDrive(api: APIRequestContext, origin: string, name: string) {
  const body = tinyPdf();
  const start = await api.post('/api/files/uploads', {
    headers: { origin },
    data: { source: { kind: 'manual', id: null }, name, size: body.length, origin: 'gdrive' },
  });
  expect(start.status(), await start.text()).toBe(201);
  const ticket = (await start.json()) as {
    id: string;
    upload: { url: string; headers: Record<string, string> };
  };
  const put = await api.put(ticket.upload.url, { headers: ticket.upload.headers, data: body });
  expect(put.status(), await put.text()).toBe(200);
  const done = await api.post(`/api/files/${ticket.id}/complete`, { headers: { origin } });
  expect(done.status(), await done.text()).toBe(200);
  return ticket.id;
}

/** Ключи окна выбора по формату — подставляются ответом `GET /api/files/gdrive` (в CI их нет). */
const FAKE_KEYS = {
  clientId: '123456789012-e2e.apps.googleusercontent.com',
  apiKey: `AIza${'e'.repeat(35)}`,
  appId: '123456789012',
};
const FAKE_TOKEN = 'e2e-google-token';

/**
 * Окна Google без Google: ключи, скрипты входа (GIS) и окна выбора (gapi `picker`) и скачивание с
 * Диска подменяются на странице. Вход сразу даёт ключ доступа, окно выбора сразу «выбирает» `docs`.
 * Ответ — какие ключи доступа пришли при скачивании.
 */
async function fakeGoogle(
  page: Page,
  docs: { id: string; name: string; mimeType: string; sizeBytes?: number }[],
) {
  await page.route('**/api/files/gdrive', (route) =>
    route.fulfill({ json: { picker: FAKE_KEYS }, headers: { 'cache-control': 'no-store' } }),
  );
  await page.route('https://accounts.google.com/gsi/client', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.google = window.google || {};
window.google.accounts = { oauth2: { initTokenClient: (c) => ({
  requestAccessToken: () => setTimeout(() => c.callback({ access_token: ${JSON.stringify(FAKE_TOKEN)}, expires_in: 3600 }), 0),
}) } };`,
    }),
  );
  await page.route('https://apis.google.com/js/api.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.gapi = { load: (name, o) => {
  window.google = window.google || {};
  // Как было устроено окно (доработки 11.12.2026): заголовок, размер, вкладки, возможности — в window.__gdPicker.
  function B() { this.cb = null; this.seen = { title: null, size: null, locale: null, views: [], features: [] }; }
  ['setOAuthToken','setDeveloperKey','setAppId'].forEach((m) => { B.prototype[m] = function () { return this; }; });
  B.prototype.addView = function (v) { this.seen.views.push(v.calls); return this; };
  B.prototype.setLocale = function (l) { this.seen.locale = l; return this; };
  B.prototype.setTitle = function (t) { this.seen.title = t; return this; };
  B.prototype.setSize = function (w, h) { this.seen.size = [w, h]; return this; };
  B.prototype.enableFeature = function (f) { this.seen.features.push(f); return this; };
  B.prototype.setCallback = function (cb) { this.cb = cb; return this; };
  B.prototype.build = function () { const cb = this.cb; window.__gdPicker = this.seen; return { setVisible: () => setTimeout(() => cb({ action: 'picked', docs: ${JSON.stringify(docs)} }), 0) }; };
  function V() { this.calls = []; }
  ['setMode','setIncludeFolders','setSelectFolderEnabled','setParent','setOwnedByMe','setStarred','setEnableDrives'].forEach((m) => { V.prototype[m] = function (v) { this.calls.push(m + ':' + v); return this; }; });
  window.google.picker = { ViewId: { DOCS: 'all' }, DocsViewMode: { LIST: 'list' }, Feature: { MULTISELECT_ENABLED: 'multi', SUPPORT_DRIVES: 'drives' }, Action: { PICKED: 'picked', CANCEL: 'cancel' }, DocsView: V, PickerBuilder: B };
  o.callback();
} };`,
    }),
  );
  const auth: string[] = [];
  const urls: string[] = [];
  await page.route('https://www.googleapis.com/drive/v3/files/**', (route) => {
    auth.push(route.request().headers()['authorization'] ?? '');
    urls.push(route.request().url());
    return route.fulfill({ contentType: 'application/pdf', body: tinyPdf() });
  });
  return { auth, urls };
}

/** Что поддельное окно Google запомнило о настройках (`window.__gdPicker`). */
interface GdPickerSeen {
  title: string | null;
  size: [number, number] | null;
  locale: string | null;
  views: string[][];
  features: string[];
}

test.describe('Доработки 08.12.2026: файл с Google Диска', () => {
  test('(П1) кнопка «С Google Диска» в окне «Загрузить файл» — только когда ключи Google заданы', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const keys = await page.request.get('/api/files/gdrive');
    expect(keys.status()).toBe(200);
    const { picker } = (await keys.json()) as { picker: unknown };

    await page.goto('/app/files');
    const answered = page.waitForResponse((r) => r.url().endsWith('/api/files/gdrive'));
    await addButton(page).click();
    const upload = page.getByRole('dialog', { name: 'Загрузить файл' });
    await expect(upload.locator('[data-files-upload-input]')).toBeVisible();
    // Решение «есть кнопка или нет» — только после ответа о ключах.
    await answered;
    const button = upload.locator('[data-gdrive]');
    if (picker) await expect(button).toHaveText('С Google Диска');
    else await expect(button).toHaveCount(0);
    await upload.getByRole('button', { name: 'Отмена' }).click();
    await expect(upload).toBeHidden();
  });

  test('(П1–П4, П9) «С Google Диска» в окне «Загрузить файл»: окно Google по-русски, вкладки списком, заголовок «Выберите файл»; документ Google — как PDF с отметкой, форма — отказ, «×» убирает, загрузка — с отметкой', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    const tag = uniqueTag();
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const { auth, urls } = await fakeGoogle(page, [
      {
        id: `doc-${tag}`,
        name: `Акт сверки ${tag}`,
        mimeType: 'application/vnd.google-apps.document',
      },
      { id: `pdf-${tag}`, name: `Лишний ${tag}.pdf`, mimeType: 'application/pdf', sizeBytes: 300 },
      { id: `form-${tag}`, name: `Анкета ${tag}`, mimeType: 'application/vnd.google-apps.form' },
    ]);

    await page.goto('/app/files');
    await addButton(page).click();
    const upload = page.getByRole('dialog', { name: 'Загрузить файл' });
    await upload.locator('[data-gdrive]').click();
    // Форма Google — не файл: отказ с названием; документ — PDF; файлы — строкой под полем.
    await expect(
      page.getByText(`Этот файл Google нельзя прикрепить: Анкета ${tag}`).first(),
    ).toBeVisible();
    const chips = upload.locator('[data-gd-chip]');
    await expect(chips).toHaveCount(2);
    await expect(chips.first()).toHaveText(`Акт сверки ${tag}.pdf`);
    expect(auth).toEqual([`Bearer ${FAKE_TOKEN}`, `Bearer ${FAKE_TOKEN}`]);
    // Документ Google — выгрузкой в PDF, обычный файл — скачиванием и с общих дисков (П9).
    expect(urls).toEqual([
      expect.stringContaining(`/files/doc-${tag}/export?mimeType=application%2Fpdf`),
      expect.stringContaining(`/files/pdf-${tag}?alt=media&supportsAllDrives=true`),
    ]);
    // Окно Google (доработки 11.12.2026): по-русски, заголовок (у «Загрузить файл» нет записи — без
    // «для: …»), пять вкладок списком, общие диски, несколько файлов; размер — только на ПК.
    const seen = await page.evaluate(
      () => (window as unknown as { __gdPicker: GdPickerSeen }).__gdPicker,
    );
    expect(seen.locale).toBe('ru');
    expect(seen.title).toBe('Выберите файл');
    expect(seen.views).toHaveLength(5);
    for (const v of seen.views) expect(v).toContain('setMode:list');
    expect(seen.views[1]).toContain('setParent:root');
    expect(seen.views[4]).toContain('setEnableDrives:true');
    expect(seen.features).toEqual(expect.arrayContaining(['drives', 'multi']));
    if (isMobile) expect(seen.size).toBeNull();
    // ПК 1280×800: наибольший размер Google 1051×650 влезает.
    else expect(seen.size).toEqual([1051, 650]);
    await upload.getByRole('button', { name: `Не прикреплять Лишний ${tag}.pdf` }).click();
    await expect(chips).toHaveCount(1);

    const started = page.waitForRequest(
      (r) => r.url().endsWith('/api/files/uploads') && r.method() === 'POST',
    );
    await upload.getByRole('button', { name: 'Загрузить' }).click();
    expect((await started).postDataJSON()).toMatchObject({
      name: `Акт сверки ${tag}.pdf`,
      origin: 'gdrive',
    });
    await expect(upload).toBeHidden();

    await search(page, isMobile, tag);
    const row = page.locator('[data-grid] [data-id]', { hasText: `Акт сверки ${tag}.pdf` });
    await expect(row.locator('[data-tag]', { hasText: 'С Google Диска' })).toBeVisible();
    await expect(page.locator('[data-grid] [data-id]', { hasText: `Лишний ${tag}` })).toHaveCount(
      0,
    );
  });

  test('(П9) окно Google с вкладки «Файлы» контрагента: заголовок «Выберите файл для: <контрагент>», выбранный файл — в окно «Прикрепить файл»', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    const tag = uniqueTag();
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const cpName = `Google заголовок ${tag}`;
    const cp = await newContractor(page.request, origin, { name: cpName });
    await fakeGoogle(page, [
      { id: `pdf-${tag}`, name: `Договор ${tag}.pdf`, mimeType: 'application/pdf', sizeBytes: 300 },
    ]);

    await page.goto('/app/cps/all');
    await expect(page.locator('[data-grid]')).toBeVisible();
    await search(page, isMobile, tag);
    await page
      .locator(`[data-grid] [data-id="${cp.id}"]`)
      .getByText(cpName, { exact: true })
      .click();
    const card = page.getByRole('dialog', { name: cpName });
    await expect(card.locator('[data-cp-card]')).toBeVisible();
    await cardTab(page, card, isMobile, /^Файлы/);
    await card.locator('[data-cp-files] [data-gdrive]').click();

    const attach = page.getByRole('dialog', { name: 'Прикрепить файл' });
    await expect(
      attach.getByRole('listitem').filter({ hasText: `Договор ${tag}.pdf` }),
    ).toBeVisible();
    const seen = await page.evaluate(
      () => (window as unknown as { __gdPicker: GdPickerSeen }).__gdPicker,
    );
    expect(seen.title).toBe(`Выберите файл для: ${cpName}`);
    expect(seen.features).toContain('multi');
    await attach.getByRole('button', { name: 'Отмена' }).click();
    await expect(attach).toBeHidden();
  });

  test('(П4) файл с Google Диска — с отметкой в «Файловом менеджере» и в окне файла', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    const tag = uniqueTag();
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const name = `Акт сверки ${tag}.pdf`;
    const id = await uploadFromDrive(page.request, origin, name);

    await page.goto('/app/files');
    await expect(page.locator('[data-grid]')).toBeVisible();
    await search(page, isMobile, tag);
    const row = page.locator(`[data-grid] [data-id="${id}"]`);
    await expect(row).toBeVisible();
    const mark = row.locator('[data-tag]', { hasText: 'С Google Диска' });
    await expect(mark).toBeVisible();
    await expect(mark).toHaveAttribute(
      'title',
      'Файл взят с Google Диска: на платформе хранится его копия',
    );
    await row.getByText(name, { exact: true }).click();
    const card = page.getByRole('dialog', { name });
    await expect(card.locator('[data-file-window-kind]')).toContainText('С Google Диска');
    // На телефоне «Готово» — в панели «Сведения», окно закрывает «Закрыть» (доработки 20.12.2026, П8).
    await closeFileViewer(card);
  });

  test('(П6) страница конфиденциальности открыта без входа, ссылка — в подвале лендинга', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('.lp-foot [data-lp-privacy]')).toHaveAttribute('href', '/privacy');
    await expect(page.locator('.lp-foot [data-lp-privacy]')).toHaveText('Конфиденциальность');

    const res = await page.goto('/privacy');
    expect(res?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Конфиденциальность: файлы с Google Диска',
    );
    await expect(page.locator('[data-privacy-p]')).toHaveCount(7);
    await expect(page.locator('[data-privacy-p]').nth(1)).toContainText('drive.file');
    await page.getByRole('link', { name: 'Вернуться на сайт' }).click();
    await expect(page).toHaveURL(/\/$/);
  });
});
