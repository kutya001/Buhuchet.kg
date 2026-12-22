import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
  type PlaywrightWorkerArgs,
  type Response,
} from '@playwright/test';
import {
  ADMIN_PASSWORD,
  E2E_SUBSCRIPTION,
  ownerPassword,
  platformAdmin,
  search,
  uniqueInn,
} from './admin';
import { signIn, stillElement, uniqueLogin } from './helpers';

// Сайт организации (доработки 20.12.2026, сайт П1–П7; этап 1 плана стенда): конструктор вкладки «Сайт»,
// публикация, страница без входа, жалоба посетителя и Админка «Сайты организаций». Организация своя на
// каждый тест и проект: её создаёт администратор платформы, функцию «Сайт» включает владелец.

const OWNER_PASSWORD = ownerPassword();
const OWN_PASSWORD = 'Свой-пароль-сайт-1';

/** Контексты теста (владелец через API, посетитель) — закрываются после теста, и при падении тоже. */
const opened: Array<() => Promise<void>> = [];
test.afterEach(async () => {
  for (const close of opened.splice(0)) await close().catch(() => undefined);
});

/** Ответ метода API на действие экрана: ждём его, а не окно или уведомление (№ 131). */
const apiResponse = (page: Page, method: string, path: RegExp) =>
  page.waitForResponse((r: Response) => r.request().method() === method && path.test(r.url()));

interface SiteOrg {
  name: string;
  slug: string;
  orgId: string;
  owner: APIRequestContext;
  ownerLogin: string;
  adminLogin: string;
}

/**
 * Организация с подпиской и включённой функцией «Сайт»: администратор (свой контекст) создаёт её,
 * владелец (контекст `owner`) меняет временный пароль и включает «Сайт» в «Настройках».
 */
async function siteOrg(
  playwright: PlaywrightWorkerArgs['playwright'],
  baseURL: string,
): Promise<SiteOrg> {
  const origin = new URL(baseURL).origin;
  const admin = await playwright.request.newContext({ baseURL });
  opened.push(() => admin.dispose());
  const adminLogin = await platformAdmin(admin, origin);
  const ownerLogin = uniqueLogin('e2e-site');
  const name = `ОсОО «${uniqueLogin('Сайт')}»`;
  const created = await admin.post('/api/admin/organizations', {
    headers: { origin },
    data: {
      name,
      inn: uniqueInn(),
      ownerFullName: 'Сайтова Сквозная Тестовна',
      ownerLogin,
      temporaryPassword: OWNER_PASSWORD,
      subscription: E2E_SUBSCRIPTION,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { organization } = (await created.json()) as {
    organization: { id: string; slug: string };
  };
  const owner = await playwright.request.newContext({ baseURL });
  opened.push(() => owner.dispose());
  await signIn(owner, origin, ownerLogin, OWNER_PASSWORD);
  const changed = await owner.post('/api/auth/password', {
    headers: { origin },
    data: { currentPassword: OWNER_PASSWORD, newPassword: OWN_PASSWORD },
  });
  expect(changed.status(), await changed.text()).toBe(200);
  const read = await owner.get('/api/org/policy', { maxRetries: 2 });
  expect(read.status(), await read.text()).toBe(200);
  const policy = (await read.json()) as { version: number };
  const on = await owner.patch('/api/org/policy', {
    headers: { origin },
    data: { version: policy.version, features: { site: true } },
  });
  expect(on.status(), await on.text()).toBe(200);
  await admin.dispose();
  return { name, slug: organization.slug, orgId: organization.id, owner, ownerLogin, adminLogin };
}

/** Владелец в браузере `page`: вход тем же паролем, что у контекста `owner`. */
async function ownerInPage(page: Page, site: SiteOrg, origin: string) {
  await signIn(page.request, origin, site.ownerLogin, OWN_PASSWORD);
}

/** Опубликовать сайт через API (первый вход создаёт черновик по шаблону, публикация — с согласием). */
async function publishByApi(site: SiteOrg, origin: string) {
  const opened = await site.owner.post('/api/org/site/open', { headers: { origin } });
  expect(opened.status(), await opened.text()).toBe(200);
  const { version } = (await opened.json()) as { version: number };
  const res = await site.owner.post('/api/org/site/publish', {
    headers: { origin },
    data: { version, rules: true },
  });
  expect(res.status(), await res.text()).toBe(200);
}

/**
 * Посетитель без входа — свой контекст браузера, без сеанса владельца. Свой адрес (X-Forwarded-For): предел
 * «3 жалобы в час» считается по адресу, без заголовка счёт общий у всех тестов.
 */
async function visitorPage(browser: Browser, baseURL: string) {
  const part = () => 1 + Math.floor(Math.random() * 254);
  // Экран — как у проекта: на проекте mobile посетитель смотрит сайт с телефона.
  const { viewport, isMobile, hasTouch, userAgent, deviceScaleFactor } = test.info().project.use;
  const ctx = await browser.newContext({
    baseURL,
    viewport,
    isMobile,
    hasTouch,
    userAgent,
    deviceScaleFactor,
    extraHTTPHeaders: { 'x-forwarded-for': `198.18.${part()}.${part()}` },
  });
  opened.push(() => ctx.close());
  return ctx.newPage();
}

/** Редактор открыт: окно «Выберите шаблон» на первом входе — «Оставить «Стандартный»». */
async function openEditor(page: Page) {
  await page.goto('/app/org/site');
  const tpl = page.getByRole('dialog', { name: 'Выберите шаблон' });
  await expect(tpl).toBeVisible();
  await stillElement(tpl);
  await tpl.getByRole('button', { name: 'Оставить «Стандартный»' }).click();
  await expect(tpl).toBeHidden();
  // На телефоне редактор открывается видом «Страница».
  await expect(page.locator('.se-canvas [data-sb]').first()).toBeVisible();
}

/** На телефоне редактор — три вида: «Блоки», «Страница», «Настройки». */
async function phoneView(page: Page, isMobile: boolean, name: 'Блоки' | 'Страница' | 'Настройки') {
  if (!isMobile) return;
  await page.getByRole('group', { name: 'Что показать' }).getByRole('button', { name }).click();
}

const blockRow = (page: Page, name: string) => page.locator('.se-bl', { hasText: name });

/** Плитки «Добавить блок»: кнопка — переключатель, после добавления плитки остаются открытыми. */
async function addTile(page: Page, kind: string) {
  const add = page.locator('[data-se-add]');
  if ((await add.getAttribute('aria-expanded')) !== 'true') await add.click();
  await page.locator(`[data-se-tile="${kind}"]`).click();
}

/** «Опубликовать» в редакторе: согласие с «Правилами размещения», ответ сервера, окно «Ссылка готова». */
async function publishInEditor(page: Page) {
  await page.locator('.se-bar').getByRole('button', { name: 'Опубликовать', exact: true }).click();
  const pub = page.getByRole('dialog', { name: 'Опубликовать сайт?' });
  await stillElement(pub);
  await pub.getByRole('checkbox', { name: /Согласен с «Правилами размещения»/ }).check();
  const published = apiResponse(page, 'POST', /\/api\/org\/site\/publish$/);
  await pub.locator('[data-se-pub-ok]').click();
  const res = await published;
  expect(res.status(), await res.text()).toBe(200);
  const ready = page.getByRole('dialog', { name: 'Ссылка готова' });
  await stillElement(ready);
  await ready.getByRole('button', { name: 'Закрыть' }).click();
  await expect(ready).toBeHidden();
}

test.describe('Сайт организации: конструктор, публикация и Админка', () => {
  test('(сайт П2, П3, П5) первый вход: шаблон, название из «Основного», свой заголовок, публикация — посетитель видит только опубликованную копию', async ({
    page,
    baseURL,
    isMobile,
    playwright,
    browser,
  }) => {
    const origin = new URL(baseURL!).origin;
    const site = await siteOrg(playwright, baseURL!);
    await ownerInPage(page, site, origin);
    await openEditor(page);
    const bar = page.locator('.se-bar');
    await expect(bar).toContainText('Черновик: посетители не видят');

    // Название организации уже в «Шапке» — из «Основного».
    await phoneView(page, isMobile, 'Страница');
    await expect(page.locator('.se-canvas [data-sb]').first()).toContainText(site.name);

    await phoneView(page, isMobile, 'Блоки');
    await blockRow(page, 'Первый экран').click();
    const word = uniqueLogin('Учёт');
    const title = page.locator('.se-set').getByLabel('Заголовок').first();
    await title.fill(`Бухгалтерия ${word}`);
    await phoneView(page, isMobile, 'Страница');
    await expect(page.locator('.se-canvas .st-k-hero')).toContainText(`Бухгалтерия ${word}`);

    // Публикация: окно проверки, согласие с «Правилами размещения» — один раз.
    await bar.getByRole('button', { name: 'Опубликовать', exact: true }).click();
    const pub = page.getByRole('dialog', { name: 'Опубликовать сайт?' });
    await expect(pub).toContainText(site.slug);
    // На телефоне окно выезжает нижним листом — нажимаем, когда встало на место (№ 34).
    await stillElement(pub);
    await pub.locator('[data-se-pub-ok]').click();
    await expect(pub).toContainText('Нужно согласие с «Правилами размещения»');
    await pub.getByRole('checkbox', { name: /Согласен с «Правилами размещения»/ }).check();
    const published = apiResponse(page, 'POST', /\/api\/org\/site\/publish$/);
    await pub.locator('[data-se-pub-ok]').click();
    const pubRes = await published;
    expect(pubRes.status(), await pubRes.text()).toBe(200);
    await expect(pub).toBeHidden();
    // После первой публикации — «Ссылка готова» с адресом сайта.
    const ready = page.getByRole('dialog', { name: 'Ссылка готова' });
    await expect(ready).toContainText(site.slug);
    await stillElement(ready);
    await ready.getByRole('button', { name: 'Закрыть' }).click();
    await expect(ready).toBeHidden();
    await expect(bar).toContainText('Опубликован');

    const visitor = await visitorPage(browser, baseURL!);
    await visitor.goto(`/${site.slug}`);
    await expect(visitor.locator('.st-k-hero')).toContainText(`Бухгалтерия ${word}`);
    await expect(visitor.getByRole('button', { name: 'Пожаловаться' })).toBeVisible();

    // Правка черновика посетителю не видна, пока её не опубликовали.
    await phoneView(page, isMobile, 'Блоки');
    await blockRow(page, 'Первый экран').click();
    // Черновик уходит на сервер через 0,7 с: посетителя перечитываем после ответа сохранения (№ 33).
    const saved = apiResponse(page, 'PUT', /\/api\/org\/site\/draft$/);
    await page.locator('.se-set').getByLabel('Заголовок').first().fill(`Черновик ${word}`);
    const saveRes = await saved;
    expect(saveRes.status(), await saveRes.text()).toBe(200);
    await expect(bar).toContainText('Есть неопубликованные изменения');
    await visitor.reload();
    await expect(visitor.locator('.st-k-hero')).toContainText(`Бухгалтерия ${word}`);
    await expect(visitor.locator('body')).not.toContainText(`Черновик ${word}`);
  });

  test('(сайт П3) блоки: «Добавить блок», ряд из двух, «Скрыть» и «Показать», «Шаг назад», второй «Написать нам» не ставится', async ({
    page,
    baseURL,
    isMobile,
    playwright,
  }) => {
    const origin = new URL(baseURL!).origin;
    const site = await siteOrg(playwright, baseURL!);
    await ownerInPage(page, site, origin);
    await openEditor(page);
    const toast = page.getByRole('status');

    await phoneView(page, isMobile, 'Блоки');
    await addTile(page, 'faq');
    await expect(toast.filter({ hasText: 'Блок «Вопросы и ответы» добавлен' })).toBeVisible();
    await phoneView(page, isMobile, 'Блоки');
    await expect(blockRow(page, 'Вопросы и ответы')).toHaveCount(1);

    // «Написать нам» уже есть в шаблоне: второй не ставится — выбран тот, что на странице.
    await phoneView(page, isMobile, 'Блоки');
    await addTile(page, 'write');
    await expect(
      toast.filter({ hasText: '«Написать нам» уже на странице — блок выбран' }),
    ).toBeVisible();
    await phoneView(page, isMobile, 'Блоки');
    await expect(blockRow(page, 'Написать нам')).toHaveCount(1);

    // Ряд из двух: «О компании» и «Услуги» по половине ряда.
    const width = page.getByRole('group', { name: 'Ширина в ряду' });
    for (const name of ['О компании', 'Услуги']) {
      await phoneView(page, isMobile, 'Блоки');
      await blockRow(page, name).click();
      const lay = page.locator('.se-set details.se-lay');
      if (!(await lay.evaluate((d) => (d as HTMLDetailsElement).open))) {
        await lay.locator('summary').click();
      }
      await width.getByRole('button', { name: '1/2' }).click();
      await expect(width.getByRole('button', { name: '1/2' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    }
    const aboutId = (await blockRow(page, 'О компании').getAttribute('data-se-pick'))!;
    const servicesId = (await blockRow(page, 'Услуги').getAttribute('data-se-pick'))!;
    if (!isMobile) {
      const a = await page.locator(`.se-canvas [data-sb="${aboutId}"]`).boundingBox();
      const s = await page.locator(`.se-canvas [data-sb="${servicesId}"]`).boundingBox();
      expect(Math.abs(a!.y - s!.y)).toBeLessThan(2);
      expect(s!.x).toBeGreaterThan(a!.x + a!.width - 2);
    }

    // «Скрыть»: на ПК — правой кнопкой по блоку на странице, на телефоне — «⋯» у строки списка;
    // «Шаг назад» возвращает блок.
    const menu = page.getByRole('menu');
    const row = blockRow(page, 'О компании');
    if (isMobile) {
      await phoneView(page, isMobile, 'Блоки');
      await page.locator(`[data-se-more="${aboutId}"]`).click();
    } else {
      await page.locator(`.se-canvas [data-sb="${aboutId}"]`).click({ button: 'right' });
    }
    await menu.getByRole('menuitem', { name: /^Скрыть/ }).click();
    await phoneView(page, isMobile, 'Блоки');
    await expect(row).toHaveClass(/\bhid\b/);
    await expect(page.locator(`.se-canvas [data-sb="${aboutId}"]`)).toHaveClass(/\bst-hid\b/);
    await page.locator('.se-bar').getByRole('button', { name: 'Шаг назад' }).click();
    await expect(row).not.toHaveClass(/\bhid\b/);

    // Меню строки списка: «Скрыть», затем «Показать».
    await page.locator(`[data-se-more="${aboutId}"]`).click();
    await menu.getByRole('menuitem', { name: /^Скрыть/ }).click();
    await expect(row).toHaveClass(/\bhid\b/);
    await page.locator(`[data-se-more="${aboutId}"]`).click();
    await menu.getByRole('menuitem', { name: /^Показать/ }).click();
    await expect(row).not.toHaveClass(/\bhid\b/);
  });

  test('(сайт П7) Админка: жалоба посетителя в «Жалобах»; снятый сайт — «Страница не найдена» и причина у владельца; «Разрешить публикацию» возвращает сайт', async ({
    page,
    baseURL,
    isMobile,
    playwright,
    browser,
  }) => {
    // Длинный путь одним тестом: организация, публикация, посетитель с жалобой, вход администратора, два
    // действия в Админке и три перечитывания страницы посетителя — на машине CI ближе к 30 с.
    test.slow();
    const origin = new URL(baseURL!).origin;
    const site = await siteOrg(playwright, baseURL!);
    await publishByApi(site, origin);
    const word = uniqueLogin('жалоба');

    // Посетитель жалуется из подвала сайта.
    const visitor = await visitorPage(browser, baseURL!);
    await visitor.goto(`/${site.slug}`);
    await visitor.getByRole('button', { name: 'Пожаловаться' }).click();
    const cmp = visitor.getByRole('dialog', { name: 'Пожаловаться на сайт' });
    await stillElement(cmp);
    await cmp.getByRole('radio', { name: 'Чужие фото или тексты' }).check();
    await cmp.getByLabel('Что не так').fill(`Фото с чужого сайта ${word}`);
    const complained = apiResponse(visitor, 'POST', /\/api\/site\/[^/]+\/complaint$/);
    await cmp.getByRole('button', { name: 'Отправить' }).click();
    const cmpRes = await complained;
    expect(cmpRes.status(), await cmpRes.text()).toBe(200);
    const sent = visitor.getByRole('dialog', { name: 'Жалоба отправлена' });
    await expect(sent).toContainText('Администратор платформы проверит сайт.');
    await stillElement(sent);
    await sent.getByRole('button', { name: 'Готово' }).click();
    await expect(sent).toBeHidden();

    // Администратор видит жалобу и снимает сайт с причиной.
    await signIn(page.request, origin, site.adminLogin, ADMIN_PASSWORD);
    await page.goto('/app/orgs/sites');
    const parts = page.getByRole('group', { name: 'Раздел' });
    await parts.getByRole('button', { name: /Жалобы/ }).click();
    const cmpRow = page.locator('[data-grid] [data-id]').filter({ hasText: word });
    await expect(cmpRow).toContainText(`Фото с чужого сайта ${word}`);
    // Причина — словами окна «Пожаловаться», а не кодом.
    await expect(cmpRow).toContainText('Чужие фото или тексты');
    await parts.getByRole('button', { name: 'Сайты' }).click();
    await search(page, isMobile, site.slug);
    const row = page.locator('[data-grid] [data-id]').filter({ hasText: site.slug });
    // Поиск применён: в списке осталась только своя строка — перерисовка не застанет открытое меню (№ 148).
    await expect(page.locator('[data-grid] [data-id]')).toHaveCount(1);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Опубликован');
    const menu = page.getByRole('menu', { name: 'Действия' });
    await row.locator('[data-row-menu]').click();
    await menu.getByRole('menuitem', { name: 'Снять с публикации' }).click();
    const off = page.getByRole('dialog', { name: 'Снять сайт с публикации?' });
    await stillElement(off);
    await off.getByLabel('Причина').fill(`Чужой логотип ${word}`);
    const offPath = /\/api\/admin\/sites\/[^/]+\/off$/;
    const taken = apiResponse(page, 'POST', offPath);
    await off.getByRole('button', { name: 'Снять с публикации' }).click();
    const takenRes = await taken;
    expect(takenRes.status(), await takenRes.text()).toBe(200);
    await expect(off).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: 'Сайт снят с публикации' }),
    ).toBeVisible();
    await expect(row).toContainText('Снят с публикации');

    await visitor.reload();
    await expect(visitor.getByRole('heading', { name: 'Страница не найдена' })).toBeVisible();
    const read = await site.owner.get('/api/org/site', { maxRetries: 2 });
    expect(read.status(), await read.text()).toBe(200);
    const state = (await read.json()) as { visibility: string; offReason: string | null };
    expect(state).toMatchObject({ visibility: 'off', offReason: `Чужой логотип ${word}` });

    await row.locator('[data-row-menu]').click();
    const allowed = apiResponse(page, 'POST', offPath);
    await menu.getByRole('menuitem', { name: 'Разрешить публикацию' }).click();
    const allowedRes = await allowed;
    expect(allowedRes.status(), await allowedRes.text()).toBe(200);
    await expect(
      page.getByRole('status').filter({ hasText: 'Публикация разрешена' }),
    ).toBeVisible();
    await expect(row).not.toContainText('Снят с публикации');
    await visitor.reload();
    await expect(visitor.getByRole('button', { name: 'Пожаловаться' })).toBeVisible();
  });

  test('(сайт П5, П3, мини П6–П7) шаблон из «Оформления», «Команда» из сотрудников, «Наши клиенты», кнопка WhatsApp — всё у посетителя', async ({
    page,
    baseURL,
    isMobile,
    playwright,
    browser,
  }) => {
    // Организация, четыре правки в редакторе, публикация и страница посетителя — на машине CI ближе к 30 с.
    test.slow();
    const origin = new URL(baseURL!).origin;
    const site = await siteOrg(playwright, baseURL!);
    await ownerInPage(page, site, origin);
    await openEditor(page);
    const toast = page.getByRole('status');

    // Шаблон: «Оформление» → «Сменить шаблон» → карточки всех шаблонов → «Команда» → «Применить».
    await page.locator('[data-se-theme]').click();
    const theme = page.getByRole('dialog', { name: 'Оформление' });
    await stillElement(theme);
    await theme.getByRole('button', { name: 'Сменить шаблон' }).click();
    const tpl = page.getByRole('dialog', { name: 'Шаблон сайта' });
    await stillElement(tpl);
    const siteRes = await site.owner.get('/api/org/site', { maxRetries: 2 });
    expect(siteRes.status(), await siteRes.text()).toBe(200);
    const { templates } = (await siteRes.json()) as { templates: unknown[] };
    await expect(tpl.locator('[role="button"][tabindex="0"]')).toHaveCount(templates.length);
    await tpl.getByRole('button', { name: /^Команда/ }).click();
    await tpl.locator('[data-se-tpl-ok]').click();
    await expect(toast.filter({ hasText: 'Шаблон «Команда» применён' })).toBeVisible();

    // «Команда» → «Добавить из сотрудников»: владелец с должностью из «Сотрудников».
    await phoneView(page, isMobile, 'Блоки');
    await blockRow(page, 'Команда').click();
    await page.locator('.se-set [data-se-emp]').click();
    const emp = page.getByRole('dialog', { name: 'Добавить из сотрудников' });
    await stillElement(emp);
    await emp.locator('label', { hasText: 'Сайтова Сквозная Тестовна' }).locator('input').check();
    await emp.getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(toast.filter({ hasText: 'Добавлено в «Команду»: 1' })).toBeVisible();

    // «Наши клиенты»: плитка → «Добавить клиента» → название.
    const client = `ОсОО «${uniqueLogin('Клиент')}»`;
    await phoneView(page, isMobile, 'Блоки');
    await addTile(page, 'clients');
    await phoneView(page, isMobile, 'Блоки');
    await blockRow(page, 'Наши клиенты').click();
    await page.locator('.se-set').getByRole('button', { name: 'Добавить клиента' }).click();
    await page.locator('.se-set').getByLabel('Название (обязательно)').last().fill(client);

    // «Контакты» → «Добавить кнопку» → WhatsApp с номером.
    await phoneView(page, isMobile, 'Блоки');
    await blockRow(page, 'Контакты').click();
    await page.locator('.se-set [data-se-badd]').click();
    await page.getByRole('menu').getByRole('menuitem', { name: 'WhatsApp' }).click();
    // Поле номера включается, когда пришёл справочник кодов: fill ждёт этого сам.
    const tel = page.locator('.se-set .se-btn').last().locator('input[inputmode="tel"]');
    await tel.fill('700111222');
    await expect(tel).toHaveValue(/700/);

    await publishInEditor(page);
    const visitor = await visitorPage(browser, baseURL!);
    await visitor.goto(`/${site.slug}`);
    await expect(visitor.locator('.st-k-team')).toContainText('Сайтова Сквозная Тестовна');
    await expect(visitor.locator('.st-k-clients')).toContainText(client);
    await expect(visitor.locator('a[href^="https://wa.me/996700111222"]').first()).toBeVisible();
  });
});
