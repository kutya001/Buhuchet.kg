import { expect, test, type APIRequestContext } from '@playwright/test';
import { platformAdmin, search } from './admin';
import { DEMO_PASSWORD, newOrgOwner, signIn } from './helpers';

// План переноса 29.11, этап 2 (прототип v176–v179): «Основное» организации карточкой с «Изменить»,
// учётная политика черновиком «Изменить → Сохранить», «Настройки» в две колонки, обзор «Какие отчёты
// в каком месяце» на вкладке «По месяцам», логотип в карточке организации Админки.
// Своя организация на тест: политика и профиль демо-организации общие для всех проверок.

/** Картинка PNG 1 × 1. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

type Policy = { version: number; reportConfirm: boolean; features: Record<string, boolean> };

async function policyOf(api: APIRequestContext): Promise<Policy> {
  return (await (await api.get('/api/org/policy', { maxRetries: 2 })).json()) as Policy;
}

test.describe('План переноса 29.11, этап 2: «Моя организация» и «По месяцам»', () => {
  test('(v176) «Основное» — карточка организации с «Изменить»; «Изменить» открывает форму с отметкой «изменение», «Отмена» возвращает карточку без правки', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    const login = await newOrgOwner(page.request, origin);
    const name = `ОсОО «${login}»`;
    await page.goto('/app/org/main');
    const main = page.locator('main');
    const head = main.locator('[data-org-head]');
    await expect(head).toContainText(name);
    await expect(main.locator('[data-org-subline]')).toContainText('ИНН');
    // Без логотипа — значок вместо картинки; счета — карточками рядом, а формы нет.
    await expect(head.locator('[data-org-logo-none]')).toBeVisible();
    await expect(main.locator('[data-org-form]')).toHaveCount(0);
    await expect(main.locator('[data-org-account-add]')).toBeVisible();

    await main.locator('[data-org-edit]').click();
    const edit = main.locator('[data-org-main-edit]');
    await expect(edit).toBeVisible();
    await expect(edit).toContainText('изменение');
    await expect(head).toHaveCount(0);
    await expect(edit.locator('[data-org-admin-line]')).toContainText(
      'ИНН и форму изменить может администратор платформы',
    );
    const field = edit.locator('[data-f="name"] input');
    await expect(field).toHaveValue(name);
    await field.fill('Другое название');
    await edit.locator('[data-org-cancel]').click();
    await expect(head).toContainText(name);
    await expect(main.locator('[data-org-form]')).toHaveCount(0);
    const profile = (await (await page.request.get('/api/org')).json()) as { name: string };
    expect(profile.name).toBe(name);
  });

  test('(v176) учётная политика: без «Изменить» переключатели закрыты; правки копятся с числом изменений, «Отмена» их отбрасывает, «Сохранить» — одним запросом', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await newOrgOwner(page.request, origin);
    const before = await policyOf(page.request);
    await page.goto('/app/org/policy');
    const main = page.locator('main');
    const bar = main.locator('[data-policy-bar]');
    const kpi = main.locator('[data-feat-row="indicators"]').getByRole('switch');
    const confirm = main.locator('[data-report-confirm] input[type=checkbox]');
    await expect(bar).toHaveAttribute('data-policy-bar', 'view');
    await expect(kpi).toBeDisabled();
    await expect(confirm).toBeDisabled();

    await main.locator('[data-policy-edit]').click();
    await expect(bar).toHaveAttribute('data-policy-bar', 'edit');
    await expect(bar).toContainText('изменений пока нет');
    await kpi.click();
    await expect(kpi).toBeChecked({ checked: !before.features.indicators });
    await expect(bar).toContainText('изменений: 1');
    await confirm.click();
    await expect(bar).toContainText('изменений: 2');
    // Вернули как было — правки нет.
    await kpi.click();
    await expect(bar).toContainText('изменений: 1');

    // «Отмена» — черновик отброшен, на сервере ничего не изменилось.
    await main.locator('[data-policy-cancel]').click();
    await expect(bar).toHaveAttribute('data-policy-bar', 'view');
    await expect(confirm).toBeChecked({ checked: before.reportConfirm });
    expect((await policyOf(page.request)).version).toBe(before.version);

    // «Сохранить» без правок — «Изменений нет».
    await main.locator('[data-policy-edit]').click();
    await main.locator('[data-policy-save]').click();
    await expect(page.getByRole('status').filter({ hasText: 'Изменений нет' })).toBeVisible();
    await expect(bar).toHaveAttribute('data-policy-bar', 'view');

    await main.locator('[data-policy-edit]').click();
    await confirm.click();
    await main.locator('[data-policy-save]').click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Учётная политика сохранена: 1 изменение' }),
    ).toBeVisible();
    await expect(bar).toHaveAttribute('data-policy-bar', 'view');
    await expect(confirm).toBeChecked({ checked: !before.reportConfirm });
    const after = await policyOf(page.request);
    expect(after.reportConfirm).toBe(!before.reportConfirm);
    expect(after.version).toBe(before.version + 1);
    await expect(main.locator('[data-timeline-item]').first()).toContainText(
      'Сдача отчётов требует подтверждения',
    );

    // Политику изменили, пока черновик открыт, — «Сохранить» не затирает чужую правку.
    await main.locator('[data-policy-edit]').click();
    await confirm.click();
    const patched = await page.request.patch('/api/org/policy', {
      headers: { origin },
      data: { version: after.version, features: { indicators: !before.features.indicators } },
    });
    expect(patched.status(), await patched.text()).toBe(200);
    await main.locator('[data-policy-save]').click();
    await expect(main.getByText('Запись изменена другим пользователем')).toBeVisible();
    expect((await policyOf(page.request)).reportConfirm).toBe(after.reportConfirm);
  });

  test('(v176) «Настройки» — блоки в две колонки на ПК и одной колонкой на телефоне', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    await newOrgOwner(page.request, new URL(baseURL!).origin);
    await page.goto('/app/org/settings');
    const grid = page.locator('main [data-settings-grid]');
    await expect(grid.locator('[data-org-storage]')).toBeVisible();
    await expect(grid.locator('[data-org-settings-save]')).toBeVisible();
    // Колонка блока — по его левому краю: на ПК их две, на телефоне одна.
    // Блоки дорисовываются после загрузки — раскладка колонок может смениться, поэтому с повтором.
    await expect
      .poll(() =>
        grid.evaluate(
          (el) =>
            new Set([...el.children].map((c) => Math.round(c.getBoundingClientRect().left))).size,
        ),
      )
      .toBe(isMobile ? 1 : 2);
  });

  test('(v176) «По месяцам»: обзор «Какие отчёты в каком месяце» — клетка открывает месяц со списком по виду, месяц в заголовке — без фильтра; свёрнутый обзор остаётся свёрнутым', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    await signIn(page.request, new URL(baseURL!).origin, 'erkin', DEMO_PASSWORD);
    await page.goto('/app/reports/months');
    const ov = page.locator('[data-months-overview]');
    await expect(ov.locator('[data-ov-month]')).toHaveCount(12);
    // На телефоне обзор по умолчанию свёрнут, на ПК — раскрыт.
    await expect(ov).toHaveJSProperty('open', !isMobile);
    if (isMobile) await ov.locator('summary').click();
    await expect(ov).toHaveJSProperty('open', true);
    await expect(ov.locator('thead [data-sel]')).toHaveCount(1);
    await expect(ov.locator('[data-ov-total]')).toBeVisible();

    const cell = ov.locator('[data-ov-cell][data-ov-type]').first();
    const month = (await cell.getAttribute('data-ov-cell'))!;
    const type = (await cell.getAttribute('data-ov-type'))!;
    const listed = page.waitForRequest((r) => {
      const u = new URL(r.url());
      return (
        u.pathname === '/api/reports' &&
        u.searchParams.get('month') === month &&
        (u.searchParams.get('filters') ?? '').includes(JSON.stringify(type))
      );
    });
    await cell.click();
    await listed;
    await expect(page.locator(`[data-months-grid="${month}"]`)).toBeVisible();
    await expect(ov.locator(`thead [data-sel] [data-ov-month="${month}"]`)).toHaveCount(1);

    // Месяц в заголовке обзора — тот же месяц без фильтра по виду.
    const other = ov.locator(`[data-ov-month]:not([data-ov-month="${month}"])`).first();
    const next = (await other.getAttribute('data-ov-month'))!;
    const plain = page.waitForRequest((r) => {
      const u = new URL(r.url());
      return (
        u.pathname === '/api/reports' &&
        u.searchParams.get('month') === next &&
        !(u.searchParams.get('filters') ?? '').includes('"type"')
      );
    });
    await other.click();
    await plain;
    await expect(page.locator(`[data-months-grid="${next}"]`)).toBeVisible();

    // «Все / Сдать / Уплатить» — в панели списка; выбор считает и обзор.
    const quick = page.locator(`[data-months-grid="${next}"] [data-grid-lead] [data-report-quick]`);
    await expect(quick).toBeVisible();
    const overviewPay = page.waitForRequest((r) => {
      const u = new URL(r.url());
      return u.pathname === '/api/reports/month-overview' && u.searchParams.get('quick') === 'pay';
    });
    await quick.locator('[data-quick="pay"]').click();
    await overviewPay;
    await quick.locator('[data-quick="all"]').click();

    // Свернул — после перезагрузки обзор свёрнут (выбор на устройстве).
    await ov.locator('summary').click();
    await expect(ov).toHaveJSProperty('open', false);
    await page.reload();
    await expect(ov.locator('[data-ov-month]')).toHaveCount(12);
    await expect(ov).toHaveJSProperty('open', false);
  });

  test('(v176) карточка организации в Админке: «Основное» — карточкой с логотипом организации', async ({
    page,
    playwright,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    const owner = await playwright.request.newContext({ baseURL });
    let name: string;
    try {
      name = `ОсОО «${await newOrgOwner(owner, origin)}»`;
      const { version } = (await (await owner.get('/api/org')).json()) as { version: number };
      const put = await owner.put(`/api/org/logo?version=${version}`, {
        headers: { origin, 'content-type': 'image/png' },
        data: PNG,
      });
      expect(put.status(), await put.text()).toBe(200);
    } finally {
      await owner.dispose();
    }

    await platformAdmin(page.request, origin);
    const orgs = (await (await page.request.get('/api/admin/organizations?size=all')).json()) as {
      items: { id: string; name: string }[];
    };
    const id = orgs.items.find((o) => o.name === name)!.id;
    const logo = await page.request.get(`/api/admin/organizations/${id}/logo`);
    expect(logo.status(), await logo.text()).toBe(200);
    expect(((await logo.json()) as { url: string }).url).toBeTruthy();

    await page.goto('/app/orgs');
    await expect(page.locator('[data-grid] [data-id]').first()).toBeVisible();
    await search(page, isMobile, name);
    const row = page.locator('[data-grid] [data-id]').filter({ hasText: name });
    await expect(row).toHaveCount(1);
    await row.getByText(name).click();
    const card = page.getByRole('dialog', { name });
    const head = card.locator('[data-org-head]');
    await expect(head).toContainText(name);
    // Админ только смотрит: без «Изменить»; картинку отдаёт хранилище по временной ссылке.
    await expect(card.locator('[data-org-edit]')).toHaveCount(0);
    await expect(head.locator('[data-org-logo]')).toHaveAttribute('src', /^https?:/);
  });
});
