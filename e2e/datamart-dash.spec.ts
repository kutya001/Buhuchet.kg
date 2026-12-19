import { expect, test, type Request } from '@playwright/test';
import {
  cardValue,
  dashOrg,
  dictionary,
  enterCode,
  issueLink,
  setPolicy,
  TEMPLATE,
  uniqueWord,
  visitor,
  visitorIp,
} from './dash';
import { stillElement } from './helpers';

// Дашборды «Витрины данных» и просмотр по ссылке с кодом (доработки 11.12.2026: дашборды в Витрине данных
// и просмотр по ссылке, блоки 1–2, 5, 7, 8; этап 1 — «смотреть»; прототип v207 `vitrina-dash.js`,
// `vitrina-links.js`). Всё — в своей организации теста: у демо-организации ссылки не выдаются, а её
// общие записи и учётную политику тест не трогает. Готовый шаблон «Контрагенты» (код `contractors`) —
// без параметров, с дашбордом: карточка «Контрагентов», столбцы «Начали обслуживаться, по годам»,
// таблица контрагентов. Общее с этапом 2 — `e2e/dash.ts`.

test.describe('Витрина данных: дашборды и ссылки с кодом (этап 1)', () => {
  test('(доработки 11.12.2026, дашборды) «Вывод» шаблона с дашбордом: «Таблица / Дашборд», строка «Данные на…», нажатие на столбец отбирает остальные элементы, повторное — снимает; на телефоне — одна колонка, срезы в «Фильтрах», высота элемента ограничена', async ({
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
      // Доработки 19.12.2026, П7: высота элемента ограничена и не растёт от перерисовки — диаграмма около
      // 260 px (рамка успокаивается, а не тянется вниз), таблица — до 8 строк с прокруткой внутри,
      // карточка с числом — по содержимому.
      const chart = page.locator('[data-it="d6"] > .dd-b');
      await stillElement(chart, 500);
      expect(Math.round((await chart.boundingBox())!.height)).toBe(260);
      const frame = page.locator('[data-it="d8"] > .dd-b');
      expect((await frame.boundingBox())!.height).toBeLessThanOrEqual(300);
      await expect(frame).toHaveCSS('overflow-y', 'auto');
      const card = await page.locator('[data-it="d1"] > .dd-b').boundingBox();
      expect(card!.height).toBeLessThan(150);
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
    const guest = await visitor(browser, baseURL!, isMobile, visitorIp(21));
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

  test('(доработки 11.12.2026, дашборды) ссылка с закреплённым контрагентом: по ссылке — только его строки, на телефоне высота элемента ограничена; на странице контрагента блок «Дашборды» — «Открыть» без второго кода, «Открыть отдельно» и код; после «Отозвать» блок пуст', async ({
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

    const guest = await visitor(browser, baseURL!, isMobile, visitorIp(21));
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
      if (isMobile) {
        // Доработки 19.12.2026, П7: и на странице по ссылке диаграмма не тянется вниз, а таблица
        // прокручивается внутри себя (до 8 строк — предел высоты рамки).
        const chart = guest.page.locator('[data-it="d6"] > .dd-b');
        await stillElement(chart, 500);
        expect(Math.round((await chart.boundingBox())!.height)).toBe(260);
        const frame = guest.page.locator('[data-it="d8"] > .dd-b');
        await expect(frame).toHaveCSS('overflow-y', 'auto');
        await expect(frame).toHaveCSS('max-height', '300px');
      }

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
