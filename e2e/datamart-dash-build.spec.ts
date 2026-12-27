import { randomBytes } from 'node:crypto';
import {
  devices,
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Browser,
  type Page,
} from '@playwright/test';
import { platformAdmin, search } from './admin';
import {
  dashOrg,
  dictionary,
  enterCode,
  issueLink,
  setPolicy,
  uniqueWord,
  visitor,
  visitorIp,
  type Texts,
} from './dash';
import { stillElement } from './helpers';
import { welcomeSeenState } from './page-help';

// Дашборды «Витрины данных», этап 2 — «строить и вести» (доработки 11.12.2026: дашборды в Витрине данных
// и просмотр по ссылке, блоки 2, 3, 5, 6; прототип v207 `vitrina-dash.js` `ddDesign`, `vitrina-links.js`
// `dlDlg`). Шаблон теста — свой, «Для организаций» с доступом только своей организации теста: чужие
// организации и общие шаблоны тест не видит и не меняет. Общее с этапом 1 — `e2e/dash.ts`.

/** Ответ запроса `method path` браузера страницы. */
const answered = (page: Page, path: string | RegExp, method: string) =>
  page.waitForResponse((r) => {
    const p = new URL(r.url()).pathname;
    return (
      (typeof path === 'string' ? p === path : path.test(p)) && r.request().method() === method
    );
  });

/** Свой браузер администратора платформы (на телефоне — телефон), вошедший через API. */
async function adminBrowser(browser: Browser, baseURL: string, isMobile: boolean) {
  const device = isMobile
    ? { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } }
    : { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } };
  const context = await browser.newContext({
    ...device,
    baseURL,
    locale: 'ru-RU',
    timezoneId: 'Asia/Bishkek',
    storageState: welcomeSeenState(baseURL),
  });
  await platformAdmin(context.request, new URL(baseURL).origin);
  return { context, page: await context.newPage() };
}

async function orgOf(api: APIRequestContext): Promise<{ id: string; name: string }> {
  const me = (await (await api.get('/api/auth/me', { maxRetries: 2 })).json()) as {
    organization: { id: string; name: string };
  };
  return me.organization;
}

/**
 * Свой опубликованный шаблон «Для организаций» с доступом одной организации: по строке на контрагента и
 * число 1 у каждого — карточка «Сумма» даёт число контрагентов.
 */
async function ownTemplate(admin: APIRequestContext, origin: string, orgId: string) {
  const name = uniqueWord('Дашборд шаблона');
  const code = `e2e-dd-${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  // «Опубликовать» с проверкой выполняет шаблон на месте запуска «Витрины» (`withRunSlot`): места заняты
  // другими тестами — 429 и ничего не сохранено, тогда спрашиваем снова; любой другой ответ — итог.
  let res!: APIResponse;
  const save = () =>
    admin.post('/api/admin/dm/templates', {
      headers: { origin },
      data: {
        name,
        code,
        description: null,
        audience: 'org',
        module: 'cps',
        needPermission: null,
        access: 'selected',
        orgIds: [orgId],
        query:
          "SELECT c.id AS contractor_id, c.name AS cp, 1 AS n FROM contractors c WHERE c.service_status <> 'archived' ORDER BY c.name, c.id",
        params: [],
        columns: [
          { code: 'contractor_id', name: 'Контрагент (для области)', type: 'cp', total: false },
          { code: 'cp', name: 'Контрагент', type: 'text', total: false },
          { code: 'n', name: 'Количество', type: 'num', total: true },
        ],
        publish: true,
        checkOrgId: orgId,
      },
    });
  await expect
    .poll(
      async () => {
        res = await save();
        return res.status();
      },
      { timeout: 30_000 },
    )
    .not.toBe(429);
  expect(res.status(), await res.text()).toBe(201);
  const card = (await res.json()) as { id: string; state: string };
  expect(card.state).toBe('published');
  return { id: card.id, name, code };
}

interface DashJson {
  pages: { id: string; n: string; items: Record<string, unknown>[] }[];
  flt: unknown[];
}

/** Дашборд из одной карточки «Сумма: Количество» (на телефоне конструктора нет — публикуем через API). */
const cardDash = (title?: string): DashJson => ({
  pages: [
    {
      id: 'p1',
      n: 'Страница 1',
      items: [
        {
          id: 'd1',
          k: 'card',
          x: 0,
          y: 0,
          w: 3,
          h: 3,
          v: [{ f: 'n', a: 'sum' }],
          ...(title ? { ttl: title } : {}),
        },
      ],
    },
  ],
  flt: [],
});

/** Администратор публикует версию `number + 1` через API (черновик не нужен). */
async function publishDash(
  admin: APIRequestContext,
  origin: string,
  id: string,
  body: DashJson,
  number: number,
) {
  const res = await admin.post(`/api/admin/dm/templates/${id}/dash/publish`, {
    headers: { origin },
    data: { body, number },
  });
  expect(res.status(), await res.text()).toBe(200);
}

/** «Вывод» → свой шаблон → «Показать»: дашборд (шаблон с опубликованным дашбордом сразу «Дашборд»). */
async function showDash(page: Page, code: string) {
  await page.goto('/app/dm/out');
  await page.locator('[data-dm-out-tpl]').selectOption(code);
  await expect(page.locator('[data-dd-sw]')).toHaveAttribute('data-dd-sw', 'dash');
  await page.locator('[data-dm-out-show]').click();
  const dash = page.locator('[data-dd-out] [data-dd]');
  await expect(dash).toBeVisible({ timeout: 30_000 });
  return dash;
}

/** «Сбросить к виду по умолчанию» с подтверждением: своё представление удалено на сервере. */
async function resetOwn(page: Page, tx: Texts, code: string) {
  await page.locator('[data-dd-reset]').click();
  const ask = page.getByRole('dialog', { name: tx['dm.de.reset_title']! });
  await expect(ask).toContainText(tx['dm.de.reset_text']!);
  const dropped = answered(page, `/api/dm/dash/view/${code}`, 'DELETE');
  await stillElement(ask.getByRole('button', { name: tx['dm.de.reset_ok']! }));
  await ask.getByRole('button', { name: tx['dm.de.reset_ok']! }).click();
  expect((await dropped).status()).toBe(200);
  await expect(page.locator('[data-dd-own]')).toHaveCount(0);
}

test.describe('Витрина данных: конструктор, своё представление и окно ссылки (дашборды, этап 2)', () => {
  test('(доработки 11.12.2026, дашборды) администратор строит дашборд шаблона в Админке и публикует версию 1 — у организации «Дашборд» во «Выводе»; сотрудник меняет вид под себя: плашка «Ваше представление»; новая версия — плашка «Администратор обновил дашборд», «Сбросить» — вид по умолчанию', async ({
    page,
    baseURL,
    browser,
    isMobile,
  }) => {
    // Два браузера (Админка и организация) и несколько запусков шаблона — дольше обычного.
    test.slow();
    const origin = new URL(baseURL!).origin;
    await dashOrg(page.request, origin);
    const org = await orgOf(page.request);
    const tx = await dictionary(page.request);
    const admin = await adminBrowser(browser, baseURL!, isMobile);
    try {
      const tpl = await ownTemplate(admin.context.request, origin, org.id);
      const adm = admin.page;

      // Админка → «Шаблоны» → окно шаблона → «Дашборд».
      await adm.goto(`/app/dm/tpl?tpl=${tpl.id}`);
      const card = adm.getByRole('dialog', { name: tpl.name });
      // На телефоне окно въезжает шторкой: нажимаем, когда кнопка встала (№ 34).
      await stillElement(card.locator('[data-dm-ed-dash]'));
      await card.locator('[data-dm-ed-dash]').click();
      if (isMobile) {
        // На телефоне конструктора нет (блок 2, пункт 9): уведомление, окно не открывается.
        await expect(adm.getByText(tx['dm.de.ds.mobile']!)).toBeVisible();
        await expect(adm.locator('[data-dd-design]')).toHaveCount(0);
        await publishDash(admin.context.request, origin, tpl.id, cardDash(), 0);
        // Окно шаблона закрываем и ждём снятия его записи истории до перехода (№ 28).
        await adm.keyboard.press('Escape');
        await expect(card).toHaveCount(0);
        await expect
          .poll(() =>
            adm.evaluate(
              () => (history.state as Record<string, unknown> | null)?.['__bhOverlay'] === true,
            ),
          )
          .toBe(false);
      } else {
        const design = adm.locator(`[data-dd-design="${tpl.code}"]`);
        await expect(design).toBeVisible();
        await expect(design.locator('[data-dd-design-ver]')).toHaveAttribute(
          'data-dd-design-ver',
          '0',
        );
        // «Предпросмотр как организация»: своя организация теста — на её данных (три контрагента).
        await design.locator('[data-dd-org]').selectOption(org.id);
        await expect(design.locator('[data-dd-mode="admin"] [data-dd]')).toBeVisible({
          timeout: 30_000,
        });
        // Пустой дашборд не публикуется.
        await design.locator('[data-dd-pub]').click();
        await expect(adm.getByText(tx['err.dm_dash_empty']!)).toBeVisible();
        // Нажатие на вид ставит элемент с уже подставленными полями: «Сумма: Количество» = 3.
        await design.locator('[data-ddk="card"]').click();
        const item = design.locator('[data-dd-kind="card"]');
        await expect(item).toHaveCount(1);
        await expect(item.locator('.dd-big').first()).toHaveText('3', { timeout: 30_000 });
        // «Сохранить черновик» → в списке «Черновик»; «Опубликовать» → «Опубликовать версию 1?».
        const drafted = answered(adm, `/api/admin/dm/templates/${tpl.id}/dash/draft`, 'PUT');
        await design.locator('[data-dd-save]').click();
        expect((await drafted).status()).toBe(200);
        await design.locator('[data-dd-pub]').click();
        const ask = adm.getByRole('dialog', {
          name: tx['dm.de.ds.pub_title']!.replace('{n}', '1'),
        });
        const published = answered(adm, `/api/admin/dm/templates/${tpl.id}/dash/publish`, 'POST');
        await stillElement(ask.getByRole('button', { name: tx['dm.de.ds.publish']! }));
        await ask.getByRole('button', { name: tx['dm.de.ds.publish']! }).click();
        expect((await published).status()).toBe(200);
        await expect(design.locator('[data-dd-design-ver]')).toHaveAttribute(
          'data-dd-design-ver',
          '1',
        );
        await design.locator('[data-dd-close]').click();
        await expect(design).toHaveCount(0);
        // Окно шаблона тоже закрываем и ждём, пока оно снимет свою запись истории: иначе её шаг «Назад»
        // вернёт страницу после перехода к списку (docs/typical-mistakes.md № 28).
        await adm.keyboard.press('Escape');
        await expect(card).toHaveCount(0);
        await expect
          .poll(() =>
            adm.evaluate(
              () => (history.state as Record<string, unknown> | null)?.['__bhOverlay'] === true,
            ),
          )
          .toBe(false);
      }

      // В списке шаблонов — столбец «Дашборд»: «Версия 1» (на телефоне в короткой карточке его нет).
      const tpls = (await (
        await admin.context.request.get('/api/admin/dm/templates?size=all', { maxRetries: 2 })
      ).json()) as { items: { id: string; dashNumber: number | null; dashDraft: boolean }[] };
      expect(tpls.items.find((x) => x.id === tpl.id)).toMatchObject({
        dashNumber: 1,
        dashDraft: false,
      });
      if (!isMobile) {
        await adm.goto('/app/dm/tpl');
        await search(adm, isMobile, tpl.name);
        const row = adm.locator(`[data-dm-tpl-admin] [data-grid] [data-id="${tpl.id}"]`);
        await expect(row).toContainText(tx['dm.tpl.dash.ver']!.replace('{n}', '1'));
      }
      // «Вывод» Админки: шаблон с дашбордом — сразу «Дашборд» глазами выбранной организации.
      await adm.goto('/app/dm/out');
      await adm.locator('[data-dm-out-tpl]').selectOption(tpl.code);
      await adm.locator('[data-dm-out-org]').selectOption(org.id);
      await expect(adm.locator('[data-dd-sw]')).toHaveAttribute('data-dd-sw', 'dash');
      await adm.locator('[data-dm-out-show]').click();
      await expect(adm.locator('[data-dd-out] [data-dd-kind="card"] .dd-big').first()).toHaveText(
        '3',
        { timeout: 30_000 },
      );

      // Организация: «Вывод» → шаблон — сразу «Дашборд», карточка — её три контрагента.
      const dash = await showDash(page, tpl.code);
      await expect(dash.locator('[data-dd-kind="card"] .dd-big').first()).toHaveText('3');
      await expect(page.locator('[data-dd-own]')).toHaveCount(0);

      // «В Excel» у элемента (блок 4, пункт 4): файл .xlsx из строк на экране.
      await dash.locator('[data-ddm]').first().click();
      const download = page.waitForEvent('download');
      // На телефоне меню въезжает шторкой: нажимаем, когда пункт встал (№ 34).
      const xls = page.locator('[data-dd-menu]').getByRole('menuitem', { name: tx['dm.de.xls']! });
      await stillElement(xls);
      await xls.click();
      expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
      await expect(page.getByText(tx['dm.de.xls_done']!)).toBeVisible();
      // «Печать / PDF» — печать браузера (окно печати подменено: в тесте его не закрыть).
      await page.evaluate(() => {
        const w = window as unknown as { printed: number };
        w.printed = 0;
        window.print = () => {
          w.printed += 1;
        };
      });
      await dash.locator('[data-dda="print"]').click();
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { printed: number }).printed))
        .toBe(1);

      if (isMobile) {
        // На телефоне «Изменить» нет (блок 3, пункт 6); своё представление, сохранённое на ПК, видно и
        // здесь — с плашкой и «Сбросить».
        await expect(dash.locator('[data-dda="edit"]')).toHaveCount(0);
        const own = await page.request.put('/api/dm/dash/view', {
          headers: { origin },
          data: { code: tpl.code, body: cardDash('Моё'), number: 1 },
        });
        expect(own.status(), await own.text()).toBe(200);
        await showDash(page, tpl.code);
        await expect(page.locator('[data-dd-own="mine"]')).toBeVisible();
        await expect(page.locator('[data-dd-kind="card"]')).toContainText('Моё');
      } else {
        // «Изменить» → таблица из панели «Элементы» → «Готово»: своё представление на сервере.
        await dash.locator('[data-dda="edit"]').click();
        await dash.locator('[data-ddk="table"]').click();
        await expect(dash.locator('[data-dd-kind]')).toHaveCount(2);
        const saved = answered(page, '/api/dm/dash/view', 'PUT');
        await dash.locator('[data-dda="done"]').click();
        expect((await saved).status()).toBe(200);
        const mine = page.locator('[data-dd-own="mine"]');
        await expect(mine).toContainText(tx['dm.de.own']!.split('{at}')[0]!.trim());
        // После перезагрузки — то же своё представление.
        await showDash(page, tpl.code);
        await expect(page.locator('[data-dd-own="mine"]')).toBeVisible();
        await expect(page.locator('[data-dd-out] [data-dd-kind]')).toHaveCount(2);
      }

      // Администратор опубликовал версию 2: своё представление остаётся, плашка «обновил дашборд».
      await publishDash(admin.context.request, origin, tpl.id, cardDash('Итого строк'), 1);
      await showDash(page, tpl.code);
      const old = page.locator('[data-dd-own="old"]');
      await expect(old).toContainText(tx['dm.de.own_old']!.split('«')[0]!.trim());
      await expect(page.locator('[data-dd-kind="card"]')).not.toContainText('Итого строк');

      // «Сбросить к виду по умолчанию»: виден новый вид, плашки нет.
      await resetOwn(page, tx, tpl.code);
      await expect(page.locator('[data-dd-out] [data-dd-kind]')).toHaveCount(1);
      await expect(page.locator('[data-dd-kind="card"]')).toContainText('Итого строк');
    } finally {
      await admin.context.close();
    }
  });

  test('(версия 226, П6) ссылка на дашборд из ответа ИИ открывает конструктор этого шаблона, адрес чистый; на телефоне — уведомление', async ({
    page,
    baseURL,
    browser,
    isMobile,
  }) => {
    // Второй браузер и запуск шаблона в общей очереди «Витрины» — дольше обычного.
    test.slow();
    const origin = new URL(baseURL!).origin;
    await dashOrg(page.request, origin);
    const org = await orgOf(page.request);
    const tx = await dictionary(page.request);
    const admin = await adminBrowser(browser, baseURL!, isMobile);
    try {
      const tpl = await ownTemplate(admin.context.request, origin, org.id);
      await admin.page.goto(`/app/dm/tpl?tpl=${tpl.id}&dash=1`);
      if (isMobile) {
        await expect(admin.page.getByText(tx['dm.de.ds.mobile']!)).toBeVisible();
        await expect(admin.page.locator('[data-dd-design]')).toHaveCount(0);
      } else {
        await expect(admin.page.locator(`[data-dd-design="${tpl.code}"]`)).toBeVisible();
      }
      await expect.poll(() => new URL(admin.page.url()).search).toBe('');
    } finally {
      await admin.context.close();
    }
  });

  test('(доработки 11.12.2026, дашборды) окно ссылки: журнал открытий с именем посетителя, «Сообщать мне», «Сменить код» — старый код и запомненный браузер не открывают, новый открывает; Админка видит ссылку без кода и отзывает её', async ({
    page,
    baseURL,
    browser,
    isMobile,
  }) => {
    // Три браузера (сотрудник, посетитель, Админка) и запуски шаблона по ссылке — дольше обычного.
    test.slow();
    const origin = new URL(baseURL!).origin;
    await dashOrg(page.request, origin);
    const org = await orgOf(page.request);
    const tx = await dictionary(page.request);
    await setPolicy(page.request, origin, { dashLinks: true });
    const name = uniqueWord('Окно ссылки');
    const link = await issueLink(page.request, origin, { name, code: '34df' });

    const guest = await visitor(browser, baseURL!, isMobile, visitorIp(22));
    const admin = await adminBrowser(browser, baseURL!, isMobile);
    try {
      const visitorName = uniqueWord('Айгерим');
      await guest.page.goto(link.path);
      await enterCode(guest.page, link.code, visitorName, 'ok');
      await expect(guest.page.locator('[data-dl-body] [data-dd]')).toBeVisible({
        timeout: 30_000,
      });

      // Строка колокольчика и `?lnk=<номер>` открывают окно ссылки; адрес — уже без `?lnk=`.
      await page.goto(`/app/dm/lnk?lnk=${link.id}`);
      const card = page.getByRole('dialog', { name });
      await expect(card.locator(`[data-dl-card="${link.id}"]`)).toBeVisible();
      await expect(page).not.toHaveURL(/[?&]lnk=/);
      await expect(card.locator('[data-dl-value="code"]')).toHaveText(link.code);
      const log = card.locator('[data-dl-log]');
      await expect(log).toContainText(visitorName);
      await expect(log).toContainText(tx['dm.lnk.res.open']!);

      // «Сообщать мне об открытиях» — только выдавшему, сразу на сервере.
      const notify = card.locator('[data-dl-ntf]').getByRole('checkbox');
      await expect(notify).not.toBeChecked();
      const noted = answered(page, `/api/dm/links/${link.id}/notify`, 'POST');
      await stillElement(notify);
      await notify.click();
      expect((await noted).status()).toBe(200);
      await expect(notify).toBeChecked();

      // «Сменить код» с подтверждением → «Новый код»: другой код того же вида.
      await stillElement(card.locator('[data-dl-card-recode]'));
      await card.locator('[data-dl-card-recode]').click();
      const ask = page.getByRole('dialog', { name: tx['dm.lnk.recode.title']! });
      const recoded = answered(page, `/api/dm/links/${link.id}/code`, 'POST');
      await stillElement(ask.getByRole('button', { name: tx['dm.lnk.recode.ok']! }));
      await ask.getByRole('button', { name: tx['dm.lnk.recode.ok']! }).click();
      const res = await recoded;
      expect(res.status(), await res.text()).toBe(200);
      const fresh = ((await res.json()) as { code: string }).code;
      expect(fresh).not.toBe(link.code);
      const ready = page.getByRole('dialog', { name: tx['dm.lnk.ready.title_code']! });
      await expect(ready.locator('[data-dl-value="code"]')).toHaveText(fresh);
      await page.keyboard.press('Escape');
      await expect(ready).toBeHidden();

      // Посетитель: запомненный браузер больше не пускает, старый код неверен, новый — открывает.
      await guest.page.reload();
      await enterCode(guest.page, link.code, visitorName, 'wrong');
      await enterCode(guest.page, fresh, visitorName, 'ok');
      await expect(guest.page.locator('[data-dl-body] [data-dd]')).toBeVisible({
        timeout: 30_000,
      });

      // Админка → «Витрина данных» → «Ссылки»: ссылка своей организации с её названием, без кода.
      const adm = admin.page;
      await adm.goto('/app/dm/lnk');
      await expect(adm.locator('[data-dl-adm]')).toBeVisible();
      // Строку нажимаем после ответа поиска: иначе он перерисует список во время нажатия (№ 27).
      const found = adm.waitForResponse((r) => {
        const url = new URL(r.url());
        return (
          url.pathname === '/api/admin/dm/links' && url.searchParams.get('q') === name && r.ok()
        );
      });
      await search(adm, isMobile, name);
      await found;
      const row = adm.locator(`[data-grid] [data-id="${link.id}"]`);
      const all = (await (
        await admin.context.request.get('/api/admin/dm/links?size=all', { maxRetries: 2 })
      ).json()) as { items: { id: string; orgName: string | null }[] };
      expect(all.items.find((x) => x.id === link.id)?.orgName).toBe(org.name);
      // Столбец «Организация» — в таблице ПК; на телефоне короткая карточка его не показывает.
      if (!isMobile) await expect(row).toContainText(org.name);
      await stillElement(row);
      await row.click();
      const admCard = adm.getByRole('dialog', { name });
      await expect(admCard.locator(`[data-dl-card="${link.id}"]`)).toContainText(
        tx['dm.lnk.card.hidden']!,
      );
      await expect(admCard.locator('[data-dl-value]')).toHaveCount(0);
      await expect(admCard.locator('[data-dl-log]')).toContainText(visitorName);
      // «Отозвать» администратором → ссылка больше не действует.
      await stillElement(admCard.locator('[data-dl-card-revoke]'));
      await admCard.locator('[data-dl-card-revoke]').click();
      const revoke = adm.getByRole('dialog', { name: tx['dm.lnk.revoke.title']! });
      const revoked = answered(adm, `/api/admin/dm/links/${link.id}/revoke`, 'POST');
      await stillElement(revoke.getByRole('button', { name: tx['dm.lnk.revoke.ok']! }));
      await revoke.getByRole('button', { name: tx['dm.lnk.revoke.ok']! }).click();
      expect((await revoked).status()).toBe(200);
      await expect(adm.getByText(tx['dm.lnk.revoked']!)).toBeVisible();
      await expect(row).toContainText(tx['dm.lnk.state.revoked']!);

      await guest.page.reload();
      await enterCode(guest.page, fresh, visitorName, 'gone');
      await expect(guest.page.locator('[data-dl-gate="code"]')).toContainText(
        tx['err.dm_link_gone']!,
      );
    } finally {
      await guest.context.close();
      await admin.context.close();
    }
  });
});
