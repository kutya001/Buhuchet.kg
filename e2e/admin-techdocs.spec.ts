import { expect, test, type Page } from '@playwright/test';
import { platformAdmin, search } from './admin';
import { cardTab, newOrgOwner, stillElement } from './helpers';

// Админка → «Документация платформы» (ТЗ «Админка» → «Техническая документация», решение заказчика
// 09.11.2026; доработки 29.11.2026, блок 1; прототип v170 admin/techdocs.js): 7 вкладок в группах
// «Платформа», «База данных», «Для разработчиков» — «О платформе», «Модули», «Таблицы», «Схема связей»
// (страница схемы в рамке), «Значения полей», «Устройство базы», «API». Окна таблицы, метода, модуля,
// списка значений и функции — у сайта; «На весь экран» — один режим на весь модуль. Только просмотр;
// видит только администратор платформы. Данные собраны при сборке сайта по исходникам этого репозитория.

const USERS = 'GET /admin/users';

/** «Готово» окна документации: на телефоне — когда шторка встала (№ 34); дальше окна нет. */
async function done(page: Page) {
  const dialog = page.getByRole('dialog');
  await stillElement(dialog);
  await dialog.getByRole('button', { name: 'Готово' }).click();
  await expect(dialog).toHaveCount(0);
}

test.describe('Админка: техническая документация', () => {
  test('(приёмка) GET /admin/users: карточка метода со схемой Zod, таблица users на «Схеме базы» с блоком «Где используется в API», «Показать на схеме»', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    await page.goto('/app/tdocs/api');

    // Строка версии: по какой версии продукта собрано описание.
    const version = page.locator('[data-td-version]');
    await expect(version).toContainText('Описание API собрано по репозиторию продукта');
    await expect(version).toContainText('коммит');
    await expect(version).toContainText(/\d+ метод/);
    await expect(version).toContainText(/Схема базы — описание версии \d+/);

    // По умолчанию — группами разделов; поиск по адресу находит метод.
    await expect(page.locator('[data-grid]')).toContainText('Админка');
    await search(page, isMobile, '/admin/users');
    const row = page.locator(`[data-grid] [data-id="${USERS}"]`);
    await expect(row).toContainText('/admin/users');
    await expect(row).toContainText('Администратор платформы');
    await row.click();

    const card = page.getByRole('dialog', { name: USERS });
    const body = card.locator(`[data-td-method="${USERS}"]`);
    const openTab = (tab: string) => cardTab(page, card, isMobile, tab);
    await expect(body).toContainText('Только администратор платформы');
    await expect(card).toContainText('Только просмотр: из Админки метод не вызывается');

    // «Запрос»: параметры строки запроса списка.
    await expect(body).toContainText('Параметры строки запроса');
    await expect(body.locator('[data-td-tab="req"]')).toContainText('page');

    // «Ответы»: коды с описанием, успешный раскрыт.
    await openTab('Ответы');
    const responses = body.locator('[data-td-tab="res"] details');
    await expect(responses.first()).toContainText('200');
    await expect(responses.first()).toHaveAttribute('open', '');
    await expect(body.locator('[data-td-tab="res"]')).toContainText('403');
    // Тип поля со схемой Zod открывает окно её полей.
    await responses.first().locator('[data-td-schema="AdminUser"]').first().click();
    const zod = page.getByRole('dialog', { name: 'AdminUser', exact: true });
    await expect(zod).toContainText('Схема Zod из пакета shared продукта');
    await expect(zod.locator('[data-td-zod="AdminUser"]')).toContainText('login');
    await zod.getByRole('button', { name: 'Готово' }).click();
    await expect(zod).toHaveCount(0);

    // «SQL»: контекст, текст запроса с подсветкой и «Копировать».
    await openTab('SQL');
    const sql = body.locator('[data-td-tab="sql"]');
    await expect(sql).toContainText('Контекст выполнения');
    await expect(sql).toContainText('requirePlatformAdmin');
    await expect(sql.locator('[data-td-query]').first()).toContainText('Копировать');
    await expect(sql.locator('[data-td-query="view"] pre i.k').first()).toBeVisible();

    // «Код»: файлы продукта ссылками на GitHub.
    await openTab('Код');
    const code = body.locator('[data-td-tab="code"]');
    await expect(code).toContainText('packages/api/src/modules/admin/users.ts');
    await expect(code.locator('a').first()).toHaveAttribute(
      'href',
      /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/blob\/[0-9a-f]+\/packages\//,
    );

    // «Таблицы»: users — в «Читает»; нажатие открывает окно таблицы поверх карточки метода.
    await openTab('Таблицы');
    const tables = body.locator('[data-td-tab="tbl"]');
    await expect(tables).toContainText('Читает');
    await expect(tables).toContainText('Меняет (добавляет, изменяет, удаляет) · 0');
    await tables.locator('[data-td-table="users"]').click();
    await expect(card).toHaveCount(0);
    const table = page.getByRole('dialog', { name: 'Пользователи (учётные записи)' });
    const tableBody = table.locator('[data-tdoc-table="users"]');
    await expect(tableBody.locator('[data-tdoc-col="login"]')).toBeVisible();

    // Окно таблицы: «API» — методы, которые читают и меняют таблицу; метод открывает свою карточку.
    await cardTab(page, table, isMobile, 'API');
    await expect(tableBody.locator(`[data-tdoc-method="${USERS}"]`)).toContainText('/admin/users');
    // «Связи» → «Показать на схеме связей»: таблица и соседи на холсте вкладки «Схема связей».
    await cardTab(page, table, isMobile, 'Связи');
    await tableBody.locator('[data-tdoc-erd]').click();
    await expect(page).toHaveURL(/\/app\/tdocs\/erd$/);
    await expect(table).toHaveCount(0);

    // Страница схемы — в рамке, без доступа к сайту; на холсте — users. На ПК справа описание таблицы с
    // блоком «Где используется в API» (на телефоне оно не раскрывается само).
    const frameEl = page.locator('iframe.td-frame');
    await expect(frameEl).toHaveAttribute('sandbox', 'allow-scripts');
    const schema = page.frameLocator('iframe.td-frame');
    await expect(schema.locator('#nodes .node[data-n="users"]')).toBeVisible();
    if (!isMobile) {
      const ins = schema.locator('#eins');
      await expect(ins).toContainText('Пользователи (учётные записи)');
      await expect(ins).toContainText('Где используется в API');
      const usage = ins.locator(`[data-api="${USERS}"]`).first();
      await expect(usage).toContainText('/admin/users');
      await expect(usage).toContainText('чтение');

      // «Полное описание» в описании таблицы — окно таблицы у сайта.
      await schema.locator('#eins [data-iact="full"]').click();
      await expect(page.locator('[data-tdoc-table]')).toBeVisible();
      await done(page);

      // Метод из блока открывает карточку поверх схемы; «Показать на схеме» — диаграмма таблиц метода.
      await usage.click();
      await expect(body).toContainText('Только администратор платформы');
      await openTab('Таблицы');
      await tables.locator('[data-td-show]').click();
      await expect(card).toHaveCount(0);
      await expect(page).toHaveURL(/\/app\/tdocs\/erd$/);
      await expect
        .poll(
          () =>
            page
              .frames()
              .find((f) => f.url().includes('/schema-page'))
              ?.url() ?? '',
        )
        .toMatch(/#\/d\/(%40|@)/);
    }

    // «На весь экран» — на весь модуль: левая панель уходит, Esc возвращает обычный вид.
    const full = page.locator('[data-td-full]');
    await full.click();
    await expect(full).toHaveAttribute('data-td-full', 'on');
    await expect(page.locator('body')).toHaveClass(/(^|\s)td-full-on(\s|$)/);
    await page.keyboard.press('Escape');
    await expect(full).toHaveAttribute('data-td-full', '');
    await expect(page.locator('body')).not.toHaveClass(/(^|\s)td-full-on(\s|$)/);
  });

  test('«О платформе» → плашка «Модули организаций» → «Модули» только организаций → окно модуля', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);

    // Без вкладки в адресе — «О платформе»: плашки с числами модулей, таблиц, методов и прав.
    await page.goto('/app/tdocs');
    await expect(page).toHaveURL(/\/app\/tdocs\/about$/);
    const about = page.locator('[data-td-about]');
    await expect(about.locator('[data-plate="tbl"]')).toContainText(/\d/);
    await about.locator('[data-plate="biz"]').click();
    await expect(page).toHaveURL(/\/app\/tdocs\/mods$/);
    const grid = page.locator('[data-td-list="mods"] [data-grid]');
    await expect(grid.locator('[data-id="biz.cps"]')).toBeVisible();
    await expect(grid.locator('[data-id^="adm."]')).toHaveCount(0);
    await grid.locator('[data-id="biz.cps"]').click();
    await expect(page.locator('[data-tdoc-module="biz.cps"]')).toBeVisible();
    await done(page);
  });

  test('«Таблицы» → «Все поля»: строка поля открывает окно таблицы с подсвеченным полем', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    await page.goto('/app/tdocs/tables');
    await expect(page.locator('[data-td-view="tables"]')).toBeVisible();
    await page.getByRole('button', { name: /^Все поля/ }).click();
    await expect(page.locator('[data-td-view="fields"]')).toBeVisible();
    await search(page, isMobile, 'login');
    const row = page.locator('[data-td-list="fields"] [data-grid] [data-id="users.login"]');
    await expect(row).toBeVisible();
    await row.click();
    const table = page.locator('[data-tdoc-table="users"]');
    await expect(table.locator('[data-tdoc-col="login"]')).toHaveAttribute('data-hl', '');
    await done(page);
  });

  test('«Значения полей» и «Устройство базы»: строка открывает окно списка значений и окно функции базы', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);

    await page.goto('/app/tdocs/enums');
    const enums = page.locator('[data-td-list="enums"] [data-grid] [data-id]').first();
    await expect(enums).toBeVisible();
    const name = (await enums.getAttribute('data-id'))!;
    await enums.click();
    await expect(page.locator(`[data-tdoc-enum-window="${name}"]`)).toBeVisible();
    // Окно закрылось — «Назад» его заглушки истории прошёл, только потом другой адрес (№ 6).
    await done(page);

    // «Устройство базы»: правила, легенда, функции базы — строка открывает окно функции.
    await page.goto('/app/tdocs/base');
    const base = page.locator('[data-td-base]');
    await expect(base.locator('[data-td-legend]')).toBeVisible();
    const fn = base.locator('[data-td-list="fns"] [data-grid] [data-id]').first();
    await expect(fn).toBeVisible();
    await fn.click();
    await expect(page.locator('[data-tdoc-fn-window]')).toBeVisible();
  });

  test('прежние адреса: «Схема базы» → «Таблицы», «Показы» → «Уроки» с разделом «Показы», «Просмотры видео» → «Видео» с разделом «Просмотры»', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    await page.goto('/app/tdocs/db');
    await expect(page).toHaveURL(/\/app\/tdocs\/tables$/);
    await expect(page.locator('[data-td-view]')).toBeVisible();

    await page.goto('/app/kbadm/shows');
    await expect(page).toHaveURL(/\/app\/kbadm\/steps$/);
    await expect(page.locator('[data-kba-sub="shows"]')).toBeVisible();
    // Раздел «Шаги» — переключателем над вкладкой.
    await page
      .getByRole('group', { name: 'Раздел вкладки' })
      .getByRole('button', { name: 'Шаги' })
      .click();
    await expect(page.locator('[data-kba-sub="steps"]')).toBeVisible();

    await page.goto('/app/kbadm/vviews');
    await expect(page).toHaveURL(/\/app\/kbadm\/video$/);
    await expect(page.locator('[data-kba-sub="views"]')).toBeVisible();
  });

  test('«API»: фильтр «Таблица», «Скачать OpenAPI» с таблицами и доступом методов', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    await page.goto('/app/tdocs/api');
    const grid = page.locator('[data-grid]');
    await expect(grid.locator('[data-id]').first()).toBeVisible();
    const all = (await (await page.request.get('/api/admin/tech-docs/methods?size=25')).json()) as {
      total: number;
    };
    const filtered = (await (
      await page.request.get('/api/admin/tech-docs/methods?size=25&table=sessions')
    ).json()) as { total: number };
    expect(filtered.total).toBeGreaterThan(0);
    expect(filtered.total).toBeLessThan(all.total);

    // Фильтр «Таблица» оставляет методы, которые читают или меняют таблицу.
    await page.locator('[data-td-table-filter]').selectOption('sessions');
    await search(page, isMobile, 'sessions/end');
    const row = grid.locator('[data-id="POST /admin/users/{id}/sessions/end"]');
    await expect(row).toContainText('Да');
    await row.click();
    const card = page.getByRole('dialog', { name: 'POST /admin/users/{id}/sessions/end' });
    await expect(card).toContainText('Параметры адреса');

    await card.getByRole('button', { name: 'Готово' }).click();

    // «Скачать OpenAPI»: openapi.json 3.1 с x-tables, x-access и x-permissions.
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-td-openapi]').click(),
    ]);
    expect(download.suggestedFilename()).toBe('openapi.json');
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    const doc = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      openapi: string;
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    expect(doc.openapi).toBe('3.1.0');
    const users = doc.paths['/admin/users']!.get!;
    expect(users['x-access']).toBe('Администратор платформы');
    expect((users['x-tables'] as { read: string[] }).read).toContain('users');
    const perm = Object.values(doc.paths)
      .flatMap((p) => Object.values(p))
      .find((op) => Array.isArray(op['x-permissions']));
    expect(perm).toBeTruthy();
  });

  test('сотруднику организации и гостю модуль недоступен: ни данных, ни страницы схемы', async ({
    page,
    baseURL,
    playwright,
  }) => {
    const origin = new URL(baseURL!).origin;
    const paths = [
      '/api/admin/tech-docs',
      '/api/admin/tech-docs/methods',
      '/api/admin/tech-docs/method?id=GET%20%2Fadmin%2Fusers',
      '/api/admin/tech-docs/schema-page',
      '/api/admin/tech-docs/openapi',
    ];
    const guest = await playwright.request.newContext({ baseURL: origin });
    for (const path of paths) expect((await guest.get(path)).status(), path).toBe(401);
    await guest.dispose();

    await newOrgOwner(page.request, origin);
    for (const path of paths) expect((await page.request.get(path)).status(), path).toBe(403);
    const me = (await (await page.request.get('/api/auth/me')).json()) as { modules: string[] };
    expect(me.modules).not.toContain('tdocs');

    // Страница схемы отдаётся администратору только для рамки своего сайта и без доступа к сети.
    const admin = await playwright.request.newContext({ baseURL: origin });
    await platformAdmin(admin, origin);
    const res = await admin.get('/api/admin/tech-docs/schema-page');
    expect(res.status()).toBe(200);
    const csp = res.headers()['content-security-policy'] ?? '';
    expect(csp).toContain('sandbox allow-scripts');
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("frame-ancestors 'self'");
    expect(await res.text()).toContain('window.TDX_IN=');
    const adminMe = (await (await admin.get('/api/auth/me')).json()) as { modules: string[] };
    expect(adminMe.modules).toContain('tdocs');
    await admin.dispose();
  });
});
