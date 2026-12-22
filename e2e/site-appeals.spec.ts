import { expect, test, type Locator, type Page } from '@playwright/test';
import { ADMIN_PASSWORD, search, uniqueInn } from './admin';
import {
  botMessages,
  defaultResponsible,
  linkTelegram,
  signIn,
  stillElement,
  uniqueChat,
  uniqueLogin,
} from './helpers';
import { connectAllTypes } from './orgs';
import {
  apiResponse,
  closeOpened,
  ownerInPage,
  publishByApi,
  siteOrg,
  visitorPage,
  type SiteOrg,
} from './site';

// Обращения с сайта и кабинет клиента (доработки 20.12.2026, сайт П1, П7–П9; этап 2 плана стенда). Организация
// своя на каждый тест и проект; посетитель — без входа, со своего адреса.

test.afterEach(closeOpened);

/** Правильный ИНН контрагента: 14 цифр, первая — 0. */
const contractorInn = () => `0${uniqueInn().slice(1)}`;

/** Форма «Написать нам» на сайте: «Оставить заявку» или «Задать вопрос». */
async function openSiteForm(visitor: Page, name: 'Оставить заявку' | 'Задать вопрос') {
  const form = visitor.getByRole('dialog', { name });
  // Страница пришла с сервера: пока браузер её не оживил, нажатие ничего не делает — нажимаем, пока не откроется.
  await expect(async () => {
    if (!(await form.isVisible())) {
      await visitor.locator('.st-k-write').getByRole('button', { name }).click();
    }
    await expect(form).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await stillElement(form);
  return form;
}

/** «Отправить»: сервер принял обращение, у посетителя — «Спасибо!». */
async function sendSiteForm(visitor: Page, form: Locator) {
  const sent = apiResponse(visitor, 'POST', /\/api\/site\/[^/]+\/appeal$/);
  await form.locator('[data-st-fm-send]').click();
  const res = await sent;
  expect(res.status(), await res.text()).toBe(200);
  const thanks = visitor.getByRole('dialog', { name: 'Спасибо!' });
  await stillElement(thanks);
  return thanks;
}

/** Вкладка «Обращения с сайта» и строка обращения с этим текстом. */
async function appealRow(page: Page, text: string) {
  await page.goto('/app/cps/appeals');
  const row = page.locator('[data-grid] [data-id]').filter({ hasText: text });
  await expect(row).toHaveCount(1);
  return row;
}

/** Карточка обращения: нажатие по строке. */
async function openAppeal(page: Page, row: Locator, title: string) {
  await row.getByText(title).first().click();
  const card = page.getByRole('dialog', { name: title });
  await stillElement(card);
  await expect(card.locator('[data-ap-card]')).toBeVisible();
  return card;
}

/** Контрагент своей организации с включённой страницей по ссылке. */
async function contractorWithPage(site: SiteOrg, origin: string, name: string) {
  const inn = contractorInn();
  const created = await site.owner.post('/api/contractors', {
    headers: { origin },
    data: {
      name,
      inn,
      phone: '+996505890076',
      kind: 'regular',
      formCode: 'ФС-01',
      regimeCode: 'РЕЖ-01',
      gked: '46.34.0',
      startDate: '2026-10-01',
      responsibleEmployeeId: await defaultResponsible(site.owner),
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const on = await site.owner.post(`/api/contractors/${id}/page/enable`, { headers: { origin } });
  expect(on.status(), await on.text()).toBe(200);
  const { code } = (await on.json()) as { code: string };
  return { id, inn, code };
}

test.describe('Сайт организации: обращения и кабинет клиента', () => {
  test('(сайт П8) заявка с сайта: ошибки полей, «Спасибо!», владельцу — Telegram без телефона и текста, карточка, «Взять в работу», «Создать контрагента» — «Стал клиентом»', async ({
    page,
    baseURL,
    isMobile,
    playwright,
    browser,
  }) => {
    // Организация, форма посетителя, карточка обращения и форма контрагента — на машине CI ближе к 30 с.
    test.slow();
    const origin = new URL(baseURL!).origin;
    const site = await siteOrg(playwright, baseURL!);
    // Виды отчётов подключены: без них форма контрагента не сохраняется.
    await connectAllTypes(site.owner, origin);
    const chat = uniqueChat();
    await linkTelegram(site.owner, origin, chat);
    await publishByApi(site, origin);
    const word = uniqueLogin('Кофейня');

    const visitor = await visitorPage(browser, baseURL!);
    await visitor.goto(`/${site.slug}`);
    const form = await openSiteForm(visitor, 'Оставить заявку');
    // Пустая форма не уходит: ошибки под полями.
    await form.locator('[data-st-fm-send]').click();
    await expect(form).toContainText('Введите имя');
    await expect(form).toContainText('Нужно согласие');
    // «Задать вопрос» без текста не уходит.
    await visitor.keyboard.press('Escape');
    await expect(form).toBeHidden();
    const ask = await openSiteForm(visitor, 'Задать вопрос');
    await ask.locator('[data-st-fm-send]').click();
    await expect(ask).toContainText('Напишите вопрос');
    await visitor.keyboard.press('Escape');
    await expect(ask).toBeHidden();
    await openSiteForm(visitor, 'Оставить заявку');
    await form.locator('#st-fm-name').fill('Айбек Сквозной');
    await form.locator('input[inputmode="tel"]').fill('700112233');
    await form.getByLabel('Фирма или ИП').fill(`ИП ${word}`);
    // Разметка в тексте — обычный текст и у сотрудника.
    const text = `Нужен бухгалтер, ${word} <img src=x onerror=alert(1)>`;
    await form.getByLabel('Комментарий').fill(text);
    await form.getByRole('checkbox', { name: /вы соглашаетесь/ }).check();
    const thanks = await sendSiteForm(visitor, form);
    await expect(thanks).toContainText('700');

    // Владельцу — сообщение бота с именем, без телефона и текста.
    await expect
      .poll(async () => (await botMessages(site.owner, chat)).join('\n'))
      .toContain('Новое обращение с сайта: заявка, Айбек Сквозной');
    const told = (await botMessages(site.owner, chat)).join('\n');
    expect(told).not.toContain('112233');
    expect(told).not.toContain(word);

    await ownerInPage(page, site, origin);
    const row = await appealRow(page, word);
    await expect(row).toContainText('Новое');
    const card = await openAppeal(page, row, 'Айбек Сквозной');
    await expect(card).toContainText(text);
    await expect(card.locator('[data-ap-card] img')).toHaveCount(0);
    await expect(card.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute(
      'href',
      /^https:\/\/wa\.me\/996700112233/,
    );
    await card.locator('[data-ap-take]').click();
    await expect(card).toContainText('В работе');
    await expect(card.locator('[data-ap-resp]')).toContainText('Сквозная С.');

    // «Создать контрагента»: название, телефон и заметка уже заполнены.
    await card.locator('[data-ap-create]').click();
    const cp = page.getByRole('dialog', { name: 'Новый контрагент' });
    await expect(cp.locator('[data-cf]')).toBeVisible({ timeout: 15_000 });
    await expect(cp.locator('[data-cp-field="name"]')).toHaveValue(`ИП ${word}`);
    await expect(cp.getByLabel('Телефон (звонок и WhatsApp)')).toHaveValue(/700/);
    await cp.locator('[data-cp-field="inn"]').fill(contractorInn());
    await cp.locator('[data-gked-main]').click();
    const gked = page.getByRole('dialog', { name: 'Основной вид деятельности (ГКЭД)' });
    await gked.locator('[data-gked-search]').fill('46.34.0');
    await gked.locator('[data-gked="46.34.0"]').click();
    await expect(gked).toBeHidden();
    if (isMobile) await cp.locator('[data-cf-step="2"]').click();
    await cp.locator('[data-cp-field="regime"]').selectOption('РЕЖ-01');
    if (isMobile) await cp.locator('[data-cf-step="3"]').click();
    const responsible = cp.locator('[data-cp-field="responsible"]');
    if (!(await responsible.inputValue())) await responsible.selectOption({ index: 1 });
    const created = apiResponse(page, 'POST', /\/api\/contractors$/);
    await cp.locator('[data-cp-save]').click();
    const createdRes = await created;
    expect(createdRes.status(), await createdRes.text()).toBe(201);
    await expect(cp).toBeHidden();
    // После сохранения открывается карточка нового контрагента: уходим со страницы, когда она открылась.
    await stillElement(page.getByRole('dialog', { name: `ИП ${word}` }));

    // Обращение закрылось само: «Стал клиентом», в карточке — ссылка на контрагента.
    const closed = await appealRow(page, word);
    await expect(closed).toContainText('Стал клиентом');
    const after = await openAppeal(page, closed, 'Айбек Сквозной');
    await expect(after.locator('[data-ap-cp]')).toHaveText(`ИП ${word}`);
  });

  test('(сайт П9) «Кабинет клиента» ведёт на страницу контрагента; «Написать бухгалтеру» — в «Обращениях с сайта», ответ виден на странице', async ({
    page,
    baseURL,
    isMobile,
    playwright,
    browser,
  }) => {
    // Организация, сайт, страница контрагента с кодом и ответ сотрудника — на машине CI ближе к 30 с.
    test.slow();
    const origin = new URL(baseURL!).origin;
    const site = await siteOrg(playwright, baseURL!, true);
    const chat = uniqueChat();
    await linkTelegram(site.owner, origin, chat);
    await publishByApi(site, origin, [
      {
        id: 'e2ecab',
        k: 'cab',
        hide: false,
        w: 12,
        title: 'Кабинет клиента',
        text: '',
        bg: '',
        h: 0,
        an: '',
        ic: '',
      },
    ]);
    const name = `ОсОО «${uniqueLogin('Клиент')}»`;
    const cp = await contractorWithPage(site, origin, name);

    // С сайта — по ИНН на страницу контрагента, дальше код доступа.
    const visitor = await visitorPage(browser, baseURL!);
    await visitor.goto(`/${site.slug}`);
    const cab = visitor.locator('.st-k-cab');
    await expect(async () => {
      await cab.locator('input[name="inn"]').fill('123');
      await cab.locator('[data-st-cab] button').click();
      await expect(cab.locator('[data-st-cab-err]')).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await cab.locator('input[name="inn"]').fill(cp.inn);
    await cab.locator('[data-st-cab] button').click();
    await expect(visitor).toHaveURL(new RegExp(`/${site.slug}/inn/${cp.inn}$`));
    await expect(visitor.getByRole('button', { name: 'Открыть' })).toBeEnabled();
    await visitor.getByLabel('Код доступа').fill(cp.code);
    await visitor.getByRole('button', { name: 'Открыть' }).click();

    // «Написать бухгалтеру».
    const word = uniqueLogin('акт');
    await visitor.locator('[data-pub-msg]').first().click();
    const dlg = visitor.getByRole('dialog', { name: 'Написать бухгалтеру' });
    await stillElement(dlg);
    await dlg.getByRole('textbox').fill(`Пришлите ${word} сверки`);
    const sent = apiResponse(visitor, 'POST', /\/message$/);
    await dlg.locator('[data-pub-msg-send]').click();
    const sentRes = await sent;
    expect(sentRes.status(), await sentRes.text()).toBe(200);
    await expect(dlg).toBeHidden();
    await expect
      .poll(async () => (await botMessages(site.owner, chat)).join('\n'))
      .toContain(`${name}: новое сообщение`);

    // Сотрудник отвечает из карточки обращения.
    await ownerInPage(page, site, origin);
    const row = await appealRow(page, word);
    await expect(row).toContainText('От клиента');
    // Из Telegram и колокольчика карточка открывается по адресу с номером обращения.
    const id = await row.getAttribute('data-id');
    await page.goto(`/app/cps/appeals?appeal=${id}`);
    const card = page.getByRole('dialog', { name });
    await expect(card.locator('[data-ap-card]')).toBeVisible();
    const answer = `Отправим ${word} завтра`;
    await card.getByLabel('Ответить').fill(answer);
    const replied = apiResponse(page, 'POST', /\/api\/site-appeals\/[^/]+\/reply$/);
    await card.locator('[data-ap-send]').click();
    const repliedRes = await replied;
    expect(repliedRes.status(), await repliedRes.text()).toBe(200);
    await expect(card.locator('[data-ap-msg="out"]')).toContainText(answer);

    await visitor.reload();
    const messages = visitor.locator('[data-sec="msg"]');
    if (isMobile) {
      // На телефоне раздел свёрнут; нажатие работает, когда страница ожила (№ 41).
      const toggle = messages.locator('[data-pub-toggle]');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await toggle.click();
    }
    const reply = messages.locator('[data-pub-m="in"]');
    await expect(reply).toContainText(answer);
    await expect(reply).toBeVisible();
    await expect(messages.locator('[data-pub-m="out"]')).toContainText(word);

    // Заметка сохраняется при уходе с поля — в том числе сразу нажатием «Закрыть»; итог — «Ответили».
    const noted = apiResponse(page, 'POST', /\/api\/site-appeals\/[^/]+\/note$/);
    await card.getByLabel('Что ответили').fill(`Акт ${word} обещан`);
    await card.locator('[data-ap-close]').click();
    expect((await noted).status()).toBe(200);
    const close = page.getByRole('dialog', { name: 'Закрыть обращение' });
    await stillElement(close);
    await close.getByRole('radio', { name: 'Ответили' }).check();
    const closed = apiResponse(page, 'POST', /\/api\/site-appeals\/[^/]+\/close$/);
    await close.locator('[data-ap-close-ok]').click();
    const closedRes = await closed;
    expect(closedRes.status(), await closedRes.text()).toBe(200);
    const done = await appealRow(page, name);
    await expect(done).toContainText('Закрыто');
    await expect(done).toContainText('Ответили');
  });

  test('(сайт П1, П7) Админка: «Выключить «Написать нам»» убирает форму с сайта, «Сменить адрес» — старый адрес ведёт на новый', async ({
    page,
    baseURL,
    isMobile,
    playwright,
    browser,
  }) => {
    // Организация, сайт, два действия администратора и три захода посетителя — на машине CI ближе к 30 с.
    test.slow();
    const origin = new URL(baseURL!).origin;
    const site = await siteOrg(playwright, baseURL!);
    await publishByApi(site, origin);
    const visitor = await visitorPage(browser, baseURL!);
    await visitor.goto(`/${site.slug}`);
    const write = visitor.locator('.st-k-write').getByRole('button', { name: 'Оставить заявку' });
    await expect(write).toBeVisible();

    await signIn(page.request, origin, site.adminLogin, ADMIN_PASSWORD);
    await page.goto('/app/orgs/sites');
    await search(page, isMobile, site.slug);
    const rows = page.locator('[data-grid] [data-id]');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(site.slug);
    const menu = page.getByRole('menu', { name: 'Действия' });
    const writes = /\/api\/admin\/sites\/[^/]+\/writes$/;
    await rows.locator('[data-row-menu]').click();
    const off = page.waitForResponse((r) => writes.test(r.url()));
    await menu.getByRole('menuitem', { name: 'Выключить «Написать нам»' }).click();
    const offRes = await off;
    expect(offRes.status(), await offRes.text()).toBe(200);
    // Список перечитан — иначе перерисовка закроет следующее меню (№ 148).
    const on = menu.getByRole('menuitem', { name: 'Включить «Написать нам»' });
    await expect(async () => {
      if (await menu.count()) await page.keyboard.press('Escape');
      await rows.locator('[data-row-menu]').click();
      await expect(on).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await visitor.reload();
    await expect(visitor.getByRole('button', { name: 'Пожаловаться' })).toBeVisible();
    await expect(write).toHaveCount(0);

    // «Сменить адрес»: посетитель по старому адресу попадает на новый с подсказкой.
    const next = uniqueLogin('novyj').slice(0, 30);
    await rows.locator('[data-row-menu]').click();
    await menu.getByRole('menuitem', { name: 'Сменить адрес' }).click();
    const dlg = page.getByRole('dialog', { name: 'Сменить адрес организации' });
    await stillElement(dlg);
    await expect(dlg).toContainText('90 дней');
    await dlg.getByRole('textbox').fill(next);
    const moved = apiResponse(page, 'PUT', /\/api\/admin\/sites\/[^/]+\/slug$/);
    await dlg.locator('[data-site-slug-ok]').click();
    const movedRes = await moved;
    expect(movedRes.status()).toBe(204);
    await visitor.goto(`/${site.slug}`);
    await expect(visitor).toHaveURL(new RegExp(`/${next}\\?from=${site.slug}$`));
    await expect(visitor.locator('body')).toContainText('сменился');
    await expect(visitor.getByRole('button', { name: 'Пожаловаться' })).toBeVisible();
  });
});
