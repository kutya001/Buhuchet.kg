import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { platformAdmin, search, uniqueInn } from './admin';
import { IP_CERT } from './lead-docs';

// Документ заявки фотографией (доработки 19.12.2026, П11; ТЗ «Доработки 19.12.2026: папки файлов, привязки
// Telegram, импортёр, фото в заявке и другие правки», приёмка; прототип v211 modules/lead-docs.js — ldKind,
// ldDocErr, ldManual, ldFoundSync). Гость — в своём браузере без входа и со своим адресом: 198.23 — адреса
// этого файла (пределы загрузок и заявок — по адресу, № 128).

type Texts = Record<string, string>;

/** Тексты словаря интерфейса (`GET /api/l10n`): тест не копирует строки экрана. */
async function dictionary(api: APIRequestContext): Promise<Texts> {
  const res = await api.get('/api/l10n');
  expect(res.status()).toBe(200);
  return ((await res.json()) as { texts: Texts }).texts;
}

const guestIp = () => `198.23.${randomBytes(1)[0]}.${randomBytes(1)[0]}`;

/** Свой номер на каждый запуск: 9 цифр после кода страны. */
const uniquePhone = () =>
  `7${String(Date.now()).slice(-5)}${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}`;

/** Фото JPG: вид файла узнаётся по первым байтам (FF D8 FF), остальное содержимое не важно. */
const jpg = (name: string) => ({
  name,
  mimeType: 'image/jpeg',
  buffer: Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
    Buffer.from('JFIF сквозной тест'),
  ]),
});

test.describe('Доработки 19.12.2026, П11: документ заявки фотографией', () => {
  test('(доработки 19.12.2026, П11) в форме «Оставить заявку» вместо PDF приложено фото JPG: под полем предупреждение, что данные не заполняются сами; без названия, ИНН и адреса заявка не отправляется; после отправки фото открывается в Админке «Заявки»', async ({
    page,
    browser,
    baseURL,
    isMobile,
  }) => {
    // Разбор PDF в браузере, загрузка двух файлов, отправка заявки и Админка — дольше обычного теста (№ 9).
    test.slow();
    const origin = new URL(baseURL!).origin;
    const t = await dictionary(page.request);
    const name = `Фото ${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;

    const guest = await browser.newContext();
    const landing = await guest.newPage();
    await landing.setExtraHTTPHeaders({ 'x-forwarded-for': guestIp() });
    await landing.goto('/#lead');
    const form = landing.locator('#lp-lead form');
    await form
      .getByRole('group', { name: t['land.f.form']! })
      .getByRole('button', { name: t['land.f.form.ip']! })
      .click();
    const doc = form.getByLabel(t['land.f.doc.gns']!);
    const warn = form.locator('[data-lf-photo]');

    // PDF вместе с фото к одному документу — ошибка под полем, предупреждения нет.
    const pdf = {
      name: 'svidetelstvo.pdf',
      mimeType: 'application/pdf',
      buffer: readFileSync(IP_CERT),
    };
    await doc.setInputFiles([pdf, jpg('страница-2.jpg')]);
    await expect(form.getByText(t['land.e.mix']!)).toBeVisible();
    await expect(warn).toHaveCount(0);

    // Фото: предупреждение под полем, поля не заполнены, руководитель и адрес — обязательные.
    await doc.setInputFiles(jpg('svidetelstvo.jpg'));
    await expect(form.getByText(t['land.e.mix']!)).toHaveCount(0);
    await expect(warn).toContainText(t['land.f.photo.warn']!, { timeout: 30_000 });
    await expect(form.getByLabel(new RegExp(`^${t['land.f.inn']}`))).toHaveValue('');

    await form.getByLabel(t['land.f.name']!).fill(name);
    await form.getByLabel(t['land.f.phone']!).fill(uniquePhone());
    await form.getByLabel(t['land.f.size']!).selectOption('21–50');
    await form.getByLabel(new RegExp(t['land.f.consent.a']!)).check();
    const send = form.getByRole('button', { name: t['land.f.send']! });
    await send.click();
    // Без названия, ИНН, руководителя и адреса — ошибки под полями, заявка не уходит.
    for (const key of ['land.e.firm', 'land.e.inn', 'land.e.head', 'land.e.addr']) {
      await expect(form.getByText(t[key]!), key).toBeVisible();
    }
    await expect(landing.locator('#lp-lead').getByRole('status')).toHaveCount(0);

    const firm = `ИП ${name}`;
    await form.getByLabel(new RegExp(`^${t['land.f.firm']}`)).fill(firm);
    await form.getByLabel(new RegExp(`^${t['land.f.inn']}`)).fill(uniqueInn());
    await form.getByLabel(new RegExp(`^${t['land.f.head']}`)).fill('Сыдыкова Айгуль');
    await form.getByLabel(new RegExp(`^${t['land.f.addr']}`)).fill('г. Бишкек, ул. Сквозная, 11');
    // Ответ на отправку ждём до нажатия (№ 131): по нему видно, что заявка сохранена, а не что форма ушла.
    const sent = landing.waitForResponse(
      (r) => r.url().endsWith('/api/leads') && r.request().method() === 'POST',
    );
    await send.click();
    expect((await sent).status()).toBe(200);
    await expect(landing.locator('#lp-lead').getByRole('status')).toContainText(
      'Заявка отправлена',
    );
    await guest.close();

    // Админка → «Заявки»: документ — фото, «Открыть» даёт ссылку на файл на 15 минут.
    await platformAdmin(page.request, origin);
    await page.goto('/app/orgs/leads');
    await expect(page.locator('[data-grid] [data-id]').first()).toBeVisible();
    await search(page, isMobile, name);
    const row = page.locator('[data-grid] [data-id]').filter({ hasText: name });
    await expect(row).toHaveCount(1);
    await row.click();
    const card = page.getByRole('dialog', { name: firm });
    const file = card.locator('[data-lead-doc="gns_cert"]');
    await expect(file).toHaveAttribute('data-lead-doc-photo', '');
    await expect(file).toContainText('svidetelstvo.jpg');
    await expect(file).toContainText(`${t['land.f.doc.gns']} · ${t['leads.docs.photo']}`);
    const [link, tab] = await Promise.all([
      page.waitForResponse(
        (r) =>
          /\/api\/admin\/leads\/[^/]+\/docs\/[^/]+\/link$/.test(new URL(r.url()).pathname) &&
          r.request().method() === 'GET',
      ),
      page.context().waitForEvent('page'),
      file.locator('[data-lead-doc-open]').click(),
    ]);
    expect(link.status()).toBe(200);
    expect(((await link.json()) as { url: string }).url).toMatch(/^https?:\/\//);
    await tab.close();
  });

  test('(доработки 19.12.2026, П11) файл .jpg, внутри которого не изображение, — «Только PDF или фото»; шестое фото к одному документу — «Не больше 5 фото»', async ({
    page,
    browser,
  }) => {
    const t = await dictionary(page.request);
    const guest = await browser.newContext();
    const landing = await guest.newPage();
    await landing.setExtraHTTPHeaders({ 'x-forwarded-for': guestIp() });
    await landing.goto('/#lead');
    const form = landing.locator('#lp-lead form');
    await form
      .getByRole('group', { name: t['land.f.form']! })
      .getByRole('button', { name: t['land.f.form.ip']! })
      .click();
    const doc = form.getByLabel(t['land.f.doc.gns']!);

    // Вид файла узнаётся по первым байтам, а не по расширению.
    await doc.setInputFiles({
      name: 'svidetelstvo.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from('не изображение, а текст'),
    });
    await expect(form.getByText(t['land.e.pdf']!)).toBeVisible();

    await doc.setInputFiles([1, 2, 3, 4, 5, 6].map((n) => jpg(`страница-${n}.jpg`)));
    await expect(form.getByText(t['land.e.photo5']!)).toBeVisible();
    await expect(form.getByText(t['land.e.pdf']!)).toHaveCount(0);
    await guest.close();
  });
});
