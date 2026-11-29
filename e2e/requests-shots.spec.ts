import { expect, test, type Locator, type Page } from '@playwright/test';
import { ADMIN_PASSWORD } from './admin';
import { closeWindow, signIn, uniqueLogin, tabRow } from './helpers';
import { ownOrg } from './requests';

// Запросы администратору, этап 3 (доработки 28.11.2026: запросы пользователей, блок 2, пункты 2–4;
// блок 7, пункт 3; план разработки 28.11, П16–П18; прототип v169 modules/requests.js `reqShots*`,
// ui/grid.js `reqbug`): снимок экрана к запросу и к сообщению переписки — от формы до карточки; запрос
// «с любого места» — ссылка из ошибки списка и выделенный текст. Своя организация теста: демо-организация
// запросы не отправляет. Тип по содержимому, метаданные, пределы, права и чужая организация — тесты
// packages/api/src/modules/requests/shots.test.ts.

/** PNG 1 × 1. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function menu(page: Page, item: string) {
  await page.locator('[data-rq-button]').click();
  await page
    .getByRole('menu', { name: 'Написать администратору' })
    .getByRole('menuitem', { name: item })
    .click();
}

const toast = (page: Page, text: string | RegExp) =>
  page.getByRole('status').filter({ hasText: text });

/** Картинка снимка загрузилась по ссылке (302 на хранилище). */
async function loaded(shot: Locator) {
  await expect
    .poll(() =>
      shot.locator('img').evaluate((i: HTMLImageElement) => (i.complete ? i.naturalWidth : 0)),
    )
    .toBe(1);
}

test.describe('Доработки 28.11.2026: запросы администратору, этап 3', () => {
  test('(блок 2, пункт 4; блок 7, пункт 3) снимок экрана: к запросу «Сообщить об ошибке» и к сообщению без текста — виден в карточке и открывается', async ({
    page,
    baseURL,
    playwright,
  }) => {
    // Своя организация и свой администратор платформы — дольше обычного.
    test.slow();
    const origin = new URL(baseURL!).origin;
    const admin = await playwright.request.newContext({ baseURL });
    try {
      const org = await ownOrg(admin, page.request, origin);
      const what = `Не открывается отчёт ${uniqueLogin('s')}`;

      await page.goto('/app/reports/all');
      await menu(page, 'Сообщить об ошибке');
      const form = page.getByRole('dialog', { name: 'Сообщить об ошибке' });
      await form.getByLabel('Что случилось').fill(what);
      // Не картинка — отказ сразу, снимок не добавляется.
      await form.locator('[data-rq-shot-input]').setInputFiles({
        name: 'notes.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('текст'),
      });
      await expect(form.locator('[data-rq-shot-error]')).toContainText('PNG или JPG');
      await form
        .locator('[data-rq-shot-input]')
        .setInputFiles({ name: 'screen.png', mimeType: 'image/png', buffer: PNG });
      await expect(form.locator('[data-rq-shot-draft]')).toHaveCount(1);
      await expect(form.locator('[data-rq-shot-error]')).toHaveCount(0);
      // Ctrl+V с картинкой буфера (без имени) — «снимок-2.png».
      await form.locator('[data-rq-form-kind]').evaluate((el, b64) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const data = new DataTransfer();
        data.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
      }, PNG.toString('base64'));
      await expect(form.locator('[data-rq-shot-draft]')).toHaveCount(2);
      await expect(form.locator('[data-rq-shot-draft]').last()).toContainText('снимок-2.png');
      await form.getByRole('button', { name: 'Отправить запрос' }).click();
      await expect(form).toBeHidden();
      const sent = toast(page, /Запрос № \d+ отправлен/);
      await expect(sent).toBeVisible();
      const no = /№ (\d+)/.exec((await sent.textContent()) ?? '')?.[1];
      expect(no).toBeTruthy();

      // Карточка: снимок запроса под «Что отправлено», открывается ссылкой в новой вкладке.
      await sent.getByRole('button', { name: 'Открыть' }).click();
      const card = page.getByRole('dialog', { name: new RegExp(`^№ ${no} · `) });
      const own = card.locator('[data-rq-shots] [data-rq-shot]');
      await expect(own).toHaveCount(2);
      await expect(own.first()).toContainText('screen.png');
      await expect(own.last()).toContainText('снимок-2.png');
      await expect(own.first()).toHaveAttribute('target', '_blank');
      await loaded(own.first());
      await loaded(own.last());

      // Сообщение только снимком (прототип `reqSay`: текст не нужен, если есть снимок).
      await card
        .locator('[data-rq-compose] [data-rq-shot-input]')
        .setInputFiles({ name: 'second.png', mimeType: 'image/png', buffer: PNG });
      await card.locator('[data-rq-send]').click();
      await expect(toast(page, 'Сообщение отправлено')).toBeVisible();
      const msg = card.locator('[data-rq-msg="msg"]').last();
      await expect(msg.locator('[data-rq-shot]')).toHaveCount(1);
      await expect(msg).toContainText('second.png');
      await loaded(msg.locator('[data-rq-shot]'));
      await expect(card.locator('[data-rq-compose] [data-rq-shot-draft]')).toHaveCount(0);
      await closeWindow(card);
      const mine = (await (await page.request.get('/api/requests')).json()) as {
        items: { id: string; no: number }[];
      };
      const id = mine.items.find((x) => String(x.no) === no)!.id;

      // Админка: снимки автора видны и открываются, ответ администратора — тоже снимком.
      await page.goto('about:blank');
      await signIn(page.request, origin, org.admin, ADMIN_PASSWORD);
      await page.goto(`/app/reqs/all?rq=${id}`);
      const adm = page.getByRole('dialog', { name: new RegExp(`^№ ${no} · `) });
      const sentShot = adm
        .locator('[data-rq-shots] [data-rq-shot]')
        .filter({ hasText: 'screen.png' });
      await loaded(sentShot);
      const authorMsg = adm.locator('[data-rq-msg="msg"]').filter({ hasText: 'second.png' });
      await loaded(authorMsg.locator('[data-rq-shot]'));
      await adm
        .locator('[data-rq-compose] [data-rq-shot-input]')
        .setInputFiles({ name: 'answer.png', mimeType: 'image/png', buffer: PNG });
      await adm.locator('[data-rq-send]').click();
      await expect(toast(page, 'Сообщение отправлено')).toBeVisible();
      const answer = adm.locator('[data-rq-msg="msg"]').filter({ hasText: 'answer.png' });
      await loaded(answer.locator('[data-rq-shot]'));
      await closeWindow(adm);

      // Автор видит снимок администратора: он в карточке и открывается по своей ссылке.
      await page.goto('about:blank');
      await signIn(page.request, origin, org.owner, org.password);
      const got = (await (await page.request.get(`/api/requests/${id}`)).json()) as {
        shots: { id: string; name: string }[];
      };
      const theirs = got.shots.find((x) => x.name === 'answer.png');
      expect(theirs).toBeTruthy();
      const link = await page.request.get(`/api/requests/${id}/shots/${theirs!.id}`, {
        maxRedirects: 0,
      });
      expect(link.status()).toBe(302);
    } finally {
      await admin.dispose();
    }
  });

  test('(блок 2, пункт 2) «с любого места»: «Сообщить об ошибке» из ошибки списка — форма ошибки с её текстом и местом', async ({
    page,
    baseURL,
    playwright,
  }) => {
    test.slow();
    const origin = new URL(baseURL!).origin;
    const admin = await playwright.request.newContext({ baseURL });
    try {
      await ownOrg(admin, page.request, origin);

      // Список не загрузился (и со второй попытки) — в сообщении ссылка «Сообщить об ошибке».
      await page.route(/\/api\/reports\?/, (route) =>
        route.fulfill({
          status: 500,
          json: { error: { code: 'internal', message: 'Внутренняя ошибка' } },
        }),
      );
      await page.goto('/app/reports/all');
      const report = page.locator('[data-grid-report]');
      await expect(report).toHaveText('Сообщить об ошибке');
      await report.click();
      const bug = page.getByRole('dialog', { name: 'Сообщить об ошибке' });
      await expect(bug.getByLabel('Что случилось')).toHaveValue('Не удалось загрузить список');
      await expect(bug).toContainText('Отчеты для сдачи');
      await closeWindow(bug);
    } finally {
      await admin.dispose();
    }
  });

  test('(блок 2, пункт 3) «с любого места»: выделенный текст — в «Опечатку» из меню кнопки и по Ctrl+Enter', async ({
    page,
    baseURL,
    playwright,
    isMobile,
  }) => {
    // Выделение мышью и Ctrl+Enter — на ПК (прототип: клавиатура).
    test.skip(isMobile, 'Выделение мышью и Ctrl+Enter — только на ПК');
    test.slow();
    const origin = new URL(baseURL!).origin;
    const admin = await playwright.request.newContext({ baseURL });
    try {
      await ownOrg(admin, page.request, origin);
      await page.goto('/app/reports/all');
      // Экран догрузился (список и числа вкладок) — выделение больше не сбросит перерисовка.
      await expect(tabRow(page)).toBeVisible();
      await expect(page.locator('[data-grid-scroll]').first()).toBeVisible();
      await expect(page.locator('[data-grid-scroll][aria-busy="true"]')).toHaveCount(0);
      // Выделяется подпись вкладки (без числа рядом) — настоящий текст экрана.
      const select = () =>
        page.evaluate(() => {
          // ПК: вкладки — в верхней панели (доработки 29.11.2026, п. 2).
          const tab = document.querySelector('[data-top-tabs] [role="tab"]')!;
          const walk = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT);
          let node = walk.nextNode();
          while (node && !node.textContent?.trim()) node = walk.nextNode();
          const range = document.createRange();
          range.selectNodeContents(node!);
          getSelection()!.removeAllRanges();
          getSelection()!.addRange(range);
          return String(getSelection()).trim();
        });
      const picked = await select();
      expect(picked).not.toBe('');

      // Кнопка запоминает выделение до клика: «Опечатка» из меню — с этим текстом.
      await menu(page, 'Опечатка');
      const typo = page.getByRole('dialog', { name: 'Опечатка' });
      await expect(typo.getByLabel('Как написано')).toHaveValue(picked);
      await closeWindow(typo);

      // Ctrl+Enter вне поля ввода — сразу «Опечатка» с выделенным текстом.
      expect(await select()).toBe(picked);
      await page.keyboard.press('Control+Enter');
      const quick = page.getByRole('dialog', { name: 'Опечатка' });
      await expect(quick.getByLabel('Как написано')).toHaveValue(picked);
      await closeWindow(quick);
    } finally {
      await admin.dispose();
    }
  });
});
