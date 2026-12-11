import { randomBytes } from 'node:crypto';
import {
  devices,
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
  type Request,
} from '@playwright/test';
import { stillElement } from './helpers';
import { orgWithTypes } from './orgs';
import { welcomeSeenState } from './page-help';

// Дашборды «Витрины данных» и просмотр по ссылке с кодом (доработки 11.12.2026: дашборды в Витрине данных
// и просмотр по ссылке, блоки 1–2, 5, 7, 8; этап 1 — «смотреть»; прототип v207 `vitrina-dash.js`,
// `vitrina-links.js`). Всё — в своей организации теста: у демо-организации ссылки не выдаются, а её
// общие записи и учётную политику тест не трогает. Готовый шаблон «Контрагенты» (код `contractors`) —
// без параметров, с дашбордом: карточка «Контрагентов», столбцы «Начали обслуживаться, по годам»,
// таблица контрагентов.

type Texts = Record<string, string>;

/** Тексты словаря интерфейса (`GET /api/l10n`): тест не копирует строки экрана. */
async function dictionary(api: APIRequestContext): Promise<Texts> {
  const res = await api.get('/api/l10n');
  expect(res.status()).toBe(200);
  return ((await res.json()) as { texts: Texts }).texts;
}

const uniqueWord = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;

/**
 * Свой адрес IP посетителя: пределы неверных кодов считаются по адресу (блок 8). Диапазон 198.21.x.x —
 * только этого файла: 198.18 и 198.19 берут страница контрагента и лендинг (№ 128).
 */
const visitorIp = () => `198.21.${randomBytes(1)[0]}.${randomBytes(1)[0]}`;

const TEMPLATE = 'contractors';

/** ИНН контрагента — свой на каждый вызов. */
const freshInn = () =>
  `08${Date.now().toString().slice(-8)}${Math.floor(Math.random() * 10_000)
    .toString()
    .padStart(4, '0')}`;

/**
 * Контрагент своей организации: ответственный — владелец, начало обслуживания — `start`. Без ставки:
 * у новой организации «Плата за обслуживание» выключена, и ставка дала бы 403 (№ 38).
 */
async function contractor(
  api: APIRequestContext,
  origin: string,
  owner: string,
  name: string,
  start: string,
) {
  const res = await api.post('/api/contractors', {
    headers: { origin },
    data: {
      name,
      inn: freshInn(),
      phone: '+996505890076',
      kind: 'regular',
      formCode: 'ФС-01',
      regimeCode: 'РЕЖ-01',
      gked: '46.34.0',
      startDate: start,
      responsibleEmployeeId: owner,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as { id: string; inn: string };
}

/** Своя организация с тремя контрагентами: два начали обслуживаться в 2025, один — в 2026. */
async function dashOrg(api: APIRequestContext, origin: string) {
  await orgWithTypes(api, origin, false);
  const staff = (await (await api.get('/api/staff?size=all')).json()) as {
    items: { id: string }[];
  };
  const owner = staff.items[0]!.id;
  const word = uniqueWord('Дашборд');
  const names = [`ОсОО «${word} А»`, `ОсОО «${word} Б»`, `ОсОО «${word} В»`];
  const cps = [
    await contractor(api, origin, owner, names[0]!, '2025-02-01'),
    await contractor(api, origin, owner, names[1]!, '2025-03-01'),
    await contractor(api, origin, owner, names[2]!, '2026-01-01'),
  ];
  return { owner, names, cps };
}

/** Учётная политика: поля `dashLinks`, `features` — с версией. */
async function setPolicy(api: APIRequestContext, origin: string, data: Record<string, unknown>) {
  const { version } = (await (await api.get('/api/org/policy', { maxRetries: 2 })).json()) as {
    version: number;
  };
  const res = await api.patch('/api/org/policy', {
    headers: { origin },
    data: { version, ...data },
  });
  expect(res.status(), await res.text()).toBe(200);
}

async function linkTemplateId(api: APIRequestContext): Promise<string> {
  const form = (await (await api.get('/api/dm/links/form', { maxRetries: 2 })).json()) as {
    refusal: string | null;
    templates: { id: string; code: string }[];
  };
  expect(form.refusal).toBeNull();
  const tpl = form.templates.find((x) => x.code === TEMPLATE);
  expect(tpl, `готовый шаблон «${TEMPLATE}» с дашбордом`).toBeTruthy();
  return tpl!.id;
}

/** Ссылка через API (окно выдачи проверяет свой тест): адрес и код — из ответа выдачи. */
async function issueLink(
  api: APIRequestContext,
  origin: string,
  data: { name: string; contractorId?: string; code?: string },
) {
  const res = await api.post('/api/dm/links', {
    headers: { origin },
    data: {
      templateId: await linkTemplateId(api),
      name: data.name,
      term: 30,
      contractorId: data.contractorId ?? null,
      params: null,
      code: data.code ?? '34df',
      notify: false,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as { id: string; path: string; code: string };
}

/**
 * Посетитель без входа: свой браузер и свой адрес IP. Новый контекст не берёт настройки проекта —
 * язык, пояс Бишкека и отметку «приветствие уже видели» (иначе полоса «Добро пожаловать» страницы
 * контрагента закрыла бы кнопки раздела) задаём сами, как в `e2e/playwright.config.ts`.
 */
async function visitor(browser: Browser, baseURL: string, isMobile: boolean) {
  const device = isMobile
    ? { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } }
    : { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } };
  const context = await browser.newContext({
    ...device,
    baseURL,
    locale: 'ru-RU',
    timezoneId: 'Asia/Bishkek',
    storageState: welcomeSeenState(baseURL),
    extraHTTPHeaders: { 'x-forwarded-for': visitorIp() },
  });
  return { context, page: await context.newPage() };
}

/** Ввести код и имя на странице по ссылке; ответ проверки кода — дождаться (№ 131). */
async function enterCode(page: Page, code: string, name: string, outcome: 'ok' | 'wrong' | 'gone') {
  const gate = page.locator('[data-dl-gate="code"]');
  await expect(gate).toBeVisible();
  await gate.locator('[data-dl-code]').fill(code);
  await gate.locator('[data-dl-visitor]').fill(name);
  const checked = page.waitForResponse(
    (r) =>
      /^\/api\/d\/[^/]+\/code$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST',
  );
  await gate.locator('[data-dl-open]').click();
  const res = await checked;
  expect(res.status(), await res.text()).toBe(200);
  expect(((await res.json()) as { outcome: string }).outcome).toBe(outcome);
}

/** Число в карточке дашборда (элемент `d1` «Контрагентов»). */
const cardValue = (page: Page) => page.locator('[data-it="d1"] .dd-big').first();

test.describe('Витрина данных: дашборды и ссылки с кодом (этап 1)', () => {
  test('(доработки 11.12.2026, дашборды) «Вывод» шаблона с дашбордом: «Таблица / Дашборд», строка «Данные на…», нажатие на столбец отбирает остальные элементы, повторное — снимает; на телефоне — одна колонка, срезы в «Фильтрах»', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    // Своя организация с контрагентами и первый запуск шаблона на холодной базе — дольше обычного.
    test.slow();
    const origin = new URL(baseURL!).origin;
    const { names } = await dashOrg(page.request, origin);
    const tx = await dictionary(page.request);

    await page.goto('/app/dm/out');
    await page.locator('[data-dm-out-tpl]').selectOption(TEMPLATE);
    const sw = page.locator('[data-dd-sw]');
    // Шаблон с опубликованным дашбордом — сначала «Дашборд».
    await expect(sw).toHaveAttribute('data-dd-sw', 'dash');
    await page.locator('[data-dm-out-show]').click();
    const dash = page.locator('[data-dd-out] [data-dd]');
    await expect(dash).toBeVisible({ timeout: 30_000 });
    await expect(dash.locator('[data-dd-at]')).toBeVisible();
    await expect(cardValue(page)).toHaveText('3');
    await expect(page.locator('[data-it="d8"]')).toContainText(names[0]!);

    if (isMobile) {
      // Телефон: элементы друг под другом, срез «Ответственный» — не на холсте, а в «Фильтрах».
      const [a, b] = await Promise.all([
        page.locator('[data-it="d1"]').boundingBox(),
        page.locator('[data-it="d4"]').boundingBox(),
      ]);
      expect(Math.abs(a!.x - b!.x)).toBeLessThan(2);
      expect(b!.y).toBeGreaterThan(a!.y);
      await expect(page.locator('[data-it="d3"]')).toBeHidden();
      // Строить вид — только на ПК (блок 2): на телефоне «Изменить» (прототип `data-dda="edit"`) нет.
      await expect(dash.locator('[data-dda="edit"]')).toHaveCount(0);
      await dash.locator('[data-dda="side"]').click();
      const sheet = page.getByRole('complementary', { name: tx['dm.dd.side.title']! });
      // Срез виден в самом листе «Фильтры» (на ПК тот же текст есть в скрытой части панели).
      await expect(sheet.locator('.dd-slm').getByText('Ответственный')).toBeVisible();
      // Лист закрывает его «Готово»: второе нажатие «Фильтров» пришлось бы под лист.
      await sheet.getByRole('button', { name: tx['dm.dd.side.done']! }).click();
      await expect(sheet).toBeHidden();
    } else {
      // Связь элементов: столбец «2026» — карточка считает только его, повторное нажатие снимает отбор.
      const col2026 = page.locator('[data-it="d6"] [data-dk="2026"]').first();
      await col2026.click();
      await expect(cardValue(page)).toHaveText('1');
      await col2026.click();
      await expect(cardValue(page)).toHaveText('3');
    }

    // «Таблица» — прежний результат таблицей; выбор запоминается: после перезагрузки — снова «Таблица».
    await sw.getByRole('button', { name: tx['dm.dd.sw.table']! }).click();
    await expect(page.locator('[data-dm-out-result]')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-dd-out]')).toHaveCount(0);
    await page.reload();
    await page.locator('[data-dm-out-tpl]').selectOption(TEMPLATE);
    await expect(page.locator('[data-dd-sw]')).toHaveAttribute('data-dd-sw', 'table');
    await page.locator('[data-dd-sw]').getByRole('button', { name: tx['dm.dd.sw.dash']! }).click();
    await page.locator('[data-dm-out-show]').click();
    await expect(page.locator('[data-dd-out] [data-dd]')).toBeVisible({ timeout: 30_000 });
  });

  test('(доработки 11.12.2026, дашборды) владелец включает «Дашборды по ссылке», на вкладке «Ссылки» выдаёт ссылку: окно «Ссылка готова» с адресом /d/… и кодом; человек без входа вводит код — неверный регистр не открывает, верный и имя — дашборд без «Изменить»; выключатель выключен — ссылка не открывается', async ({
    page,
    baseURL,
    browser,
    isMobile,
  }) => {
    // Два браузера (сотрудник и посетитель), запуск шаблона по ссылке — дольше обычного.
    test.slow();
    const origin = new URL(baseURL!).origin;
    await dashOrg(page.request, origin);
    const tx = await dictionary(page.request);

    // Адрес ссылки неверного вида (№ 143): раскодированный обход пути не уводит запрос браузера вошедшего
    // сотрудника на другой метод API — страница ведёт себя как с неизвестной ссылкой.
    const dmCalls: string[] = [];
    const onRequest = (r: Request) => {
      const path = new URL(r.url()).pathname;
      if (path.startsWith('/api/dm/')) dmCalls.push(path);
    };
    page.on('request', onRequest);
    await page.goto('/d/..%2Fdm%2Flinks%2Fform');
    await expect(page.locator('[data-dl-gate="code"]')).toBeVisible();
    page.off('request', onRequest);
    expect(dmCalls).toEqual([]);

    // Сначала выключены: на вкладке «Ссылки» — строка и «Открыть настройки».
    await page.goto('/app/dm/lnk');
    await expect(page.locator('[data-dl-off]')).toContainText(tx['dm.lnk.off']!);
    await page.locator('[data-dl-set]').click();
    await expect(page).toHaveURL(/\/app\/org\/settings$/);
    const toggle = page.locator('[data-dash-links] [data-dash-links-switch]').getByRole('switch');
    await expect(toggle).not.toBeChecked();
    await expect(toggle).toBeEnabled();
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/api/org/policy') && r.request().method() === 'PATCH',
    );
    await toggle.click();
    expect((await saved).status()).toBe(200);
    await expect(toggle).toBeChecked();

    // «+ Добавить» → «Ссылка»: шаблон, название, срок 30 дней, без контрагента — предупреждение.
    await page.goto('/app/dm/lnk');
    // Пояснение загруженной формы — с пределом действующих ссылок (до загрузки предела в нём нет).
    await expect(page.locator('[data-dl-note]')).toContainText(
      tx['dm.lnk.note']!.replace('{live}', '0').replace('{max}', '20'),
    );
    await expect(page.locator('[data-dl-off]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await page
      .getByRole('menu', { name: 'Добавить' })
      .getByRole('menuitem', { name: tx['add.dm.lnk']! })
      .click();
    const dialog = page.getByRole('dialog', { name: tx['dm.lnk.new.title']! });
    await expect(dialog.locator('[data-dl-new]')).toBeVisible();
    await dialog.locator('[data-dl-tpl]').selectOption({ label: 'Контрагенты' });
    const linkName = uniqueWord('Для банка');
    await dialog.locator('[data-dl-name]').fill(linkName);
    await expect(dialog.locator('[data-dl-term="30"]')).toBeVisible();
    await expect(dialog.locator('[data-dl-all-warn]')).toContainText(tx['dm.lnk.new.all_warn']!);
    const code = (await dialog.locator('[data-dl-code]').innerText()).trim();
    expect(code).toMatch(
      /^(?=(?:[^0-9]*[0-9]){2}[^0-9]*$)(?=(?:[^A-Za-z]*[A-Za-z]){2}[^A-Za-z]*$)[0-9A-Za-z]{4}$/,
    );
    const created = page.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/dm/links' && r.request().method() === 'POST',
    );
    // На телефоне окно въезжает шторкой: нажатие по движущейся кнопке теряется (№ 34).
    await stillElement(dialog.locator('[data-dl-ok]'));
    await dialog.locator('[data-dl-ok]').click();
    const res = await created;
    expect(res.status(), await res.text()).toBe(201);
    const ready = (await res.json()) as { id: string; url: string; path: string; code: string };
    expect(ready.path).toMatch(/^\/d\/[A-Za-z0-9]{22}$/);
    expect(ready.code).toBe(code);

    const shown = page.getByRole('dialog', { name: tx['dm.lnk.ready.title']! });
    // Ссылка показана без «https://» (прототип `dmCp`), копируется целиком нажатием на неё.
    await expect(shown.locator('[data-dl-value="link"]')).toHaveText(
      ready.url.replace(/^https?:\/\//, ''),
    );
    await expect(shown.locator('[data-dl-value="code"]')).toHaveText(code);
    await page.keyboard.press('Escape');
    await expect(shown).toBeHidden();
    await expect(page.locator('[data-dm-links]')).toContainText(linkName);

    // Человек без входа: «34DF» вместо «34df» — неверный код, ничего не открыто.
    const guest = await visitor(browser, baseURL!, isMobile);
    try {
      await guest.page.goto(ready.path);
      const swapped = code.replace(/[a-z]/gi, (c) =>
        c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase(),
      );
      await enterCode(guest.page, swapped, 'Айбек', 'wrong');
      await expect(guest.page.locator('[data-dl-gate="code"]')).toContainText(
        tx['dm.pub.wrong']!.split('{n}')[0]!.trim(),
      );
      await expect(guest.page.locator('[data-dl-body]')).toHaveCount(0);

      // Верный код и имя — дашборд «только смотреть».
      const visitorName = uniqueWord('Айбек');
      await enterCode(guest.page, code, visitorName, 'ok');
      const body = guest.page.locator('[data-dl-body]');
      await expect(body.locator('[data-dl-who]')).toContainText(visitorName);
      await expect(body.locator('[data-dd-mode="link"] [data-dd]')).toBeVisible({
        timeout: 30_000,
      });
      await expect(guest.page.locator('[data-it="d1"] .dd-big').first()).toHaveText('3');
      // Посетитель только смотрит: «Изменить» (прототип `data-dda="edit"`, этап 2 — у сотрудников) нет.
      await expect(body.locator('[data-dda="refresh"]')).toBeVisible();
      await expect(body.locator('[data-dda="edit"]')).toHaveCount(0);

      // В списке ссылок — последнее открытие с именем посетителя.
      const list = (await (await page.request.get('/api/dm/links', { maxRetries: 2 })).json()) as {
        items: { id: string; lastName: string | null; n30: number }[];
      };
      const row = list.items.find((x) => x.id === ready.id)!;
      expect(row.lastName).toBe(visitorName);
      expect(row.n30).toBeGreaterThanOrEqual(1);

      // Выключили «Дашборды по ссылке» — выданная ссылка «временно не работает», новые не выдаются.
      await setPolicy(page.request, origin, { dashLinks: false });
      await guest.page.reload();
      await expect(guest.page.locator('[data-dl-gate="paused"]')).toContainText(
        tx['dm.pub.paused_title']!,
      );
      const form = (await (
        await page.request.get('/api/dm/links/form', { maxRetries: 2 })
      ).json()) as {
        refusal: string | null;
      };
      expect(form.refusal).toBe('dm_link_off');
    } finally {
      await guest.context.close();
    }
  });

  test('(доработки 11.12.2026, дашборды) ссылка с закреплённым контрагентом: по ссылке — только его строки; на странице контрагента блок «Дашборды» — «Открыть» без второго кода, «Открыть отдельно» и код; после «Отозвать» блок пуст', async ({
    page,
    baseURL,
    browser,
    isMobile,
  }) => {
    // Посетитель открывает и ссылку, и страницу контрагента: два запуска шаблона — дольше обычного.
    test.slow();
    const origin = new URL(baseURL!).origin;
    const { names, cps } = await dashOrg(page.request, origin);
    const tx = await dictionary(page.request);
    await setPolicy(page.request, origin, { dashLinks: true, features: { cppage: true } });
    const [mine] = cps;
    const on = await page.request.post(`/api/contractors/${mine!.id}/page/enable`, {
      headers: { origin },
    });
    expect(on.status(), await on.text()).toBe(200);
    const pageBlock = (await on.json()) as { code: string; link: string };
    const pagePath = new URL(pageBlock.link).pathname;
    const link = await issueLink(page.request, origin, {
      name: uniqueWord('Клиенту'),
      contractorId: mine!.id,
      code: '7aB3',
    });

    const guest = await visitor(browser, baseURL!, isMobile);
    try {
      // По самой ссылке: только строки закреплённого контрагента, его имя над дашбордом.
      await guest.page.goto(link.path);
      await enterCode(guest.page, link.code, 'Бухгалтер клиента', 'ok');
      const body = guest.page.locator('[data-dl-body]');
      await expect(body.locator('[data-dl-cp]')).toContainText(names[0]!);
      const table = guest.page.locator('[data-it="d8"]');
      await expect(table).toContainText(names[0]!, { timeout: 30_000 });
      await expect(table).not.toContainText(names[1]!);
      await expect(guest.page.locator('[data-it="d1"] .dd-big').first()).toHaveText('1');

      // Страница контрагента по коду из 6 цифр: блок «Дашборды».
      await guest.page.goto(pagePath);
      const open = guest.page.getByRole('button', { name: 'Открыть' });
      await expect(open).toBeEnabled();
      await guest.page.getByLabel('Код доступа').fill(pageBlock.code);
      await open.click();
      await expect(guest.page.getByRole('heading', { name: names[0]!, level: 1 })).toBeVisible();
      const sec = guest.page.locator('[data-sec="dash"]');
      if (isMobile) {
        // На телефоне раздел свёрнут; нажатие работает, когда React узнал телефон (№ 41), а тело
        // раздела въезжает — кнопки нажимаем, когда они встали (№ 34).
        await expect(sec).toHaveAttribute('data-folded', '');
        const toggle = sec.locator('[data-pub-toggle]');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await toggle.click();
        await expect(sec).not.toHaveAttribute('data-folded', '');
      }
      const item = sec.locator(`[data-pub-dash-item="${link.id}"]`);
      await expect(item).toBeVisible();
      await expect(item.locator(`[data-pub-dash-apart="${link.id}"]`)).toHaveAttribute(
        'href',
        link.path,
      );
      await expect(item.locator(`[data-pub-dash-code="${link.id}"]`)).toHaveText(link.code);
      const openBtn = item.locator(`[data-pub-dash-open="${link.id}"]`);
      await stillElement(openBtn);
      await openBtn.click();
      const inBlock = item.locator('[data-dd-mode="cp"] [data-dd]');
      await expect(inBlock).toBeVisible({ timeout: 30_000 });
      await expect(item.locator('[data-it="d8"]')).toContainText(names[0]!);
      await expect(item.locator('[data-it="d8"]')).not.toContainText(names[2]!);

      // «На весь экран» у открытого дашборда — тот же дашборд во весь экран без новой загрузки: в журнале
      // ссылки одно «Открыто» (прототип `was`), Esc — обратно.
      const opens = async () => {
        const res = await page.request.get('/api/dm/links', { maxRetries: 2 });
        const list = (await res.json()) as { items: { id: string; n30: number }[] };
        return list.items.find((x) => x.id === link.id)!.n30;
      };
      const before = await opens();
      await item.locator(`[data-pub-dash-full="${link.id}"]`).click();
      await expect(item.locator('[data-dd].dd-fs')).toBeVisible();
      await guest.page.keyboard.press('Escape');
      await expect(item.locator('[data-dd].dd-fs')).toHaveCount(0);
      await expect(inBlock).toBeVisible();
      expect(await opens()).toBe(before);

      // «Отозвать» из меню строки «Ссылок»: вопрос → «Отозвана»; в блоке страницы контрагента ссылки
      // больше нет, а по самой ссылке верный код отвечает «Ссылка больше не действует».
      await page.goto('/app/dm/lnk');
      const row = page.locator(`[data-grid] [data-id="${link.id}"]`);
      await expect(row).toContainText(tx['dm.lnk.state.active']!);
      await row.locator('[data-row-menu]').click();
      await page
        .getByRole('menu', { name: 'Действия' })
        .getByRole('menuitem', { name: tx['dm.lnk.act.revoke']! })
        .click();
      const confirm = page.getByRole('dialog', { name: tx['dm.lnk.revoke.title']! });
      const revoked = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === `/api/dm/links/${link.id}/revoke` &&
          r.request().method() === 'POST',
      );
      await confirm.getByRole('button', { name: tx['dm.lnk.revoke.ok']! }).click();
      expect((await revoked).status()).toBe(200);
      await expect(page.getByText(tx['dm.lnk.revoked']!)).toBeVisible();
      await expect(row).toContainText(tx['dm.lnk.state.revoked']!);
      await guest.page.reload();
      await expect(guest.page.getByRole('heading', { name: names[0]!, level: 1 })).toBeVisible();
      await expect(guest.page.locator(`[data-pub-dash-item="${link.id}"]`)).toHaveCount(0);
      await guest.page.goto(link.path);
      await enterCode(guest.page, link.code, 'Бухгалтер клиента', 'gone');
      await expect(guest.page.locator('[data-dl-gate="code"]')).toContainText(
        tx['err.dm_link_gone']!,
      );
    } finally {
      await guest.context.close();
    }
  });
});
