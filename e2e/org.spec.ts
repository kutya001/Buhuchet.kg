import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { DEMO_PASSWORD, signIn } from './helpers';

// «Моя организация» через настоящий сайт (Next.js → API) на демо-организации: методы API и экраны,
// которые общую запись не меняют. Сохранение адреса страницы, функций и настроек — в
// org.shared.spec.ts: те тесты идут после всех остальных и по одному.

const ORG_NAME = 'ОсОО «Бухгалтер Плюс»';

async function version(api: APIRequestContext, path: '/api/org' | '/api/org/policy') {
  // Чтение после шагов на странице — с повтором (docs/typical-mistakes.md № 26).
  const res = await api.get(path, { maxRetries: 2 });
  expect(res.status()).toBe(200);
  return ((await res.json()) as { version: number }).version;
}

/** Окно профиля организации: на ПК — из левой панели, на телефоне — из панели «Меню». */
async function openOrgProfile(page: Page, isMobile: boolean) {
  if (isMobile) {
    await page.getByRole('button', { name: 'Меню' }).click();
    await page.getByRole('dialog', { name: 'Меню' }).locator('[data-side-org]').click();
  } else {
    await page.getByRole('complementary', { name: 'Модули' }).locator('[data-side-org]').click();
  }
  const dialog = page.getByRole('dialog', { name: ORG_NAME });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe('Этап 1: Моя организация', () => {
  test('бухгалтер видит профиль организации, но изменить не может (403)', async ({
    playwright,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    const accountant = await playwright.request.newContext({ baseURL });
    await signIn(accountant, origin, 'alisher', DEMO_PASSWORD);
    const profile = await accountant.get('/api/org');
    expect(profile.status()).toBe(200);
    const body = (await profile.json()) as { name: string; slug: string; version: number };
    expect(body).toMatchObject({ name: ORG_NAME, slug: 'buhgalter-plyus' });

    const patch = await accountant.patch('/api/org', {
      headers: { origin },
      data: { version: body.version, name: 'Взлом' },
    });
    expect(patch.status()).toBe(403);
    expect(await patch.json()).toMatchObject({ error: { code: 'forbidden' } });
    const policy = await accountant.patch('/api/org/policy', {
      headers: { origin },
      data: { version: await version(accountant, '/api/org/policy'), features: { tasks: false } },
    });
    expect(policy.status()).toBe(403);
    const roles = await accountant.get('/api/org/role-options');
    expect(roles.status()).toBe(403);
    const logo = await accountant.put(`/api/org/logo?version=${body.version}`, {
      headers: { origin, 'content-type': 'image/png' },
      data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    });
    expect(logo.status()).toBe(403);
    const removed = await accountant.delete(`/api/org/logo?version=${body.version}`, {
      headers: { origin },
    });
    expect(removed.status()).toBe(403);
    await accountant.dispose();
  });

  test('зарезервированный и неверный адрес страницы сервер отклоняет с понятной причиной', async ({
    playwright,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    const owner = await playwright.request.newContext({ baseURL });
    await signIn(owner, origin, 'erkin', DEMO_PASSWORD);
    const save = async (slug: string) =>
      owner.patch('/api/org', {
        headers: { origin },
        data: { version: await version(owner, '/api/org'), slug },
      });

    for (const word of ['admin', 'api', 'login']) {
      const res = await save(word);
      expect(res.status(), word).toBe(400);
      expect(await res.json()).toMatchObject({
        error: { code: 'slug_reserved', message: 'Этот адрес занят, выберите другой' },
      });
    }
    const bad = await save('Не адрес');
    expect(await bad.json()).toMatchObject({
      error: {
        code: 'slug_invalid',
        message: '3–30 символов: строчные латинские буквы, цифры и дефис',
      },
    });
    await owner.dispose();
  });

  test('бухгалтер видит «Мою организацию» только для просмотра: замок, без полей и кнопок сохранения', async ({
    page,
    baseURL,
  }) => {
    await signIn(page.request, new URL(baseURL!).origin, 'alisher', DEMO_PASSWORD);
    const main = page.locator('main');

    await page.goto('/app/org/main');
    await expect(
      main.getByText('Редактировать может только владелец организации.', { exact: false }),
    ).toBeVisible();
    // Прототип v176: карточка организации без «Изменить», ниже — карточки счетов.
    await expect(main.locator('[data-org-head]')).toContainText(ORG_NAME);
    await expect(main.locator('[data-org-edit]')).toHaveCount(0);
    await expect(main.getByText('01203201910123')).toBeVisible();
    await expect(main.getByRole('textbox')).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Сохранить' })).toHaveCount(0);

    await page.goto('/app/org/policy');
    await expect(main.getByText('Менять учётную политику может только владелец.')).toBeVisible();
    await expect(main.locator('[data-policy-edit]')).toHaveCount(0);
    const switches = main.getByRole('switch');
    await expect(switches.first()).toBeVisible();
    expect(await switches.count()).toBeGreaterThan(10);
    for (const s of await switches.all()) await expect(s).toBeDisabled();
    const sections = main.locator('[data-page-section] input');
    await expect(sections.first()).toBeVisible();
    for (const c of await sections.all()) await expect(c).toBeDisabled();
    // Дни напоминаний — без поля «+ день» и крестиков (прототип: только для чтения).
    await expect(main.locator('[data-chip]').first()).toBeVisible();
    await expect(main.getByRole('textbox', { name: 'Добавить день напоминания' })).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Убрать' })).toHaveCount(0);

    await page.goto('/app/org/settings');
    await expect(main.getByLabel('Часовой пояс')).toBeDisabled();
    await expect(main.getByLabel('Роль по умолчанию для новых сотрудников')).toHaveValue(/.+/);
    await expect(main.getByRole('button', { name: 'Сохранить настройки' })).toHaveCount(0);
  });

  test('владелец: «admin» в «Адресе страницы организации» подсвечен под полем и не сохраняется; логотип больше 2 МБ и не картинка — отказ', async ({
    page,
    baseURL,
  }) => {
    await signIn(page.request, new URL(baseURL!).origin, 'erkin', DEMO_PASSWORD);
    const before = await version(page.request, '/api/org');
    await page.goto('/app/org/main');
    const main = page.locator('main');
    // Прототип v176: поля — после «Изменить».
    await main.locator('[data-org-edit]').click();
    const slug = main.getByLabel('Адрес сайта и страниц контрагентов');
    await expect(slug).toHaveValue('buhgalter-plyus');

    // Причина видна сразу при вводе, сохранить нельзя: окна «Сменить адрес…» нет, запись та же.
    await slug.fill('admin');
    await expect(main.getByText('Этот адрес занят, выберите другой')).toBeVisible();
    await expect(slug).toHaveAttribute('aria-invalid', 'true');
    await main.getByRole('button', { name: 'Сохранить' }).click();
    await expect(slug).toBeFocused();
    await expect(
      page.getByRole('dialog', { name: 'Сменить адрес страницы организации?' }),
    ).toHaveCount(0);
    await slug.fill('Не адрес');
    await expect(
      main.getByText('3–30 символов: строчные латинские буквы, цифры и дефис').last(),
    ).toBeVisible();
    await slug.fill('buhgalter-plyus');
    await expect(slug).not.toHaveAttribute('aria-invalid');

    const logo = main.getByLabel('Логотип');
    await logo.setInputFiles({
      name: 'big.png',
      mimeType: 'image/png',
      buffer: Buffer.alloc(2 * 1024 * 1024 + 1),
    });
    await expect(main.getByText('Файл больше 2 МБ')).toBeVisible();
    await logo.setInputFiles({ name: 'logo.gif', mimeType: 'image/gif', buffer: Buffer.alloc(10) });
    await expect(main.getByText('Логотип — картинка PNG или JPG')).toBeVisible();
    await main.getByRole('button', { name: 'Сохранить' }).click();
    await expect(logo).toBeFocused();
    expect(await version(page.request, '/api/org')).toBe(before);
  });

  test('функцию, которая нужна другой включённой, выключить нельзя — уведомление объясняет почему', async ({
    page,
    baseURL,
  }) => {
    await signIn(page.request, new URL(baseURL!).origin, 'erkin', DEMO_PASSWORD);
    const before = await version(page.request, '/api/org/policy');
    await page.goto('/app/org/policy');
    const main = page.locator('main');
    // В демо включены и «Учёт оплаты налогов», и «Виртуальные счета и бонусы», которым он нужен.
    await expect(main.locator('[data-feat-row="accounts"]').getByRole('switch')).toBeChecked();
    const taxpay = main.locator('[data-feat-row="taxpay"]').getByRole('switch');
    await expect(taxpay).toBeChecked();
    await main.locator('[data-policy-edit]').click();
    await taxpay.click();
    await expect(
      page.getByRole('status').filter({
        hasText:
          'Сначала отключите «Виртуальные счета и бонусы» — она работает только вместе с этой функцией',
      }),
    ).toBeVisible();
    await expect(taxpay).toBeChecked();
    expect(await version(page.request, '/api/org/policy')).toBe(before);
  });

  test('«Настройки», блок «Telegram-уведомления»: пустой «Час напоминаний» не сохраняется — ошибка под полем, прежнее время остаётся', async ({
    page,
    baseURL,
  }) => {
    await signIn(page.request, new URL(baseURL!).origin, 'erkin', DEMO_PASSWORD);
    const before = await version(page.request, '/api/org/policy');
    await page.goto('/app/org/settings');
    const main = page.locator('main');
    const digest = main.getByLabel('Час напоминаний');
    await expect(digest).toHaveValue(/^\d\d:\d\d$/);
    const was = await digest.inputValue();
    await digest.fill('');
    await digest.press('Enter');
    await expect(main.getByText('Укажите время', { exact: true })).toBeVisible();
    await expect(digest).toHaveAttribute('aria-invalid', 'true');
    await expect(digest).toHaveValue(was);
    expect(await version(page.request, '/api/org/policy')).toBe(before);
  });

  test('профиль организации открывается из левой панели (на телефоне — из «Меню»); «Редактировать» ведёт на «Основное»', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await page.goto('/app/reports/week');
    const dialog = await openOrgProfile(page, isMobile);
    await expect(dialog).toContainText('Профиль организации · только просмотр');
    await expect(dialog).toContainText('01203201910123');
    await expect(dialog).toContainText('buhgalter-plyus');
    await expect(dialog).toContainText('На платформе с');
    await dialog.getByRole('button', { name: 'Редактировать' }).click();
    await expect(page).toHaveURL(/\/app\/org\/main$/);
    await expect(dialog).toBeHidden();
    // Прототип v176: «Основное» — карточкой, поля — после «Изменить».
    await expect(page.locator('main [data-org-head]')).toContainText(ORG_NAME);

    // Без права «Настройки и учётная политика» — только «Закрыть».
    await page.goto('about:blank');
    await signIn(page.request, origin, 'alisher', DEMO_PASSWORD);
    await page.goto('/app/reports/week');
    const view = await openOrgProfile(page, isMobile);
    await expect(view.getByRole('button', { name: 'Редактировать' })).toHaveCount(0);
    await view.getByRole('button', { name: 'Закрыть', exact: true }).last().click();
    await expect(view).toBeHidden();
    await expect(page).toHaveURL(/\/app\/reports\/week$/);
  });
});
