import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { search } from './admin';
import { DEMO_PASSWORD, signIn } from './helpers';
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
    await addButton(page).click();
    const upload = page.getByRole('dialog', { name: 'Загрузить файл' });
    await expect(upload.locator('[data-files-upload-input]')).toBeVisible();
    const button = upload.locator('[data-gdrive]');
    if (picker) await expect(button).toHaveText('С Google Диска');
    else await expect(button).toHaveCount(0);
    await upload.getByRole('button', { name: 'Отмена' }).click();
    await expect(upload).toBeHidden();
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
    await card.getByRole('button', { name: 'Готово' }).click();
    await expect(card).toBeHidden();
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
