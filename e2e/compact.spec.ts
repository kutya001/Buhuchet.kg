import { expect, test, type APIRequestContext } from '@playwright/test';
import { DEMO_PASSWORD, newOrgOwner, openSearch, showStats, signIn } from './helpers';

// Компактный интерфейс (доработки 29.11.2026, прототип v176–v179; план переноса 29.11, этап 1,
// П2–П6): вкладки в верхней панели, плашки одной строкой с описанием подсказкой, кнопка статистики
// после часов, «+ Добавить» в панели над списком, таблица до низа, вертикальные границы столбцов.
// Своя организация на каждый тест и проект: функции и вид статистики меняются только у неё.

async function enable(api: APIRequestContext, origin: string, features: Record<string, boolean>) {
  const policy = (await (await api.get('/api/org/policy')).json()) as { version: number };
  const res = await api.patch('/api/org/policy', {
    headers: { origin },
    data: { version: policy.version, features },
  });
  expect(res.status(), await res.text()).toBe(200);
}

test.describe('Доработки 29.11: компактный интерфейс', () => {
  test('(v176, v179) вкладки модуля — в верхней панели, не поместившиеся — в «Ещё N»; на телефоне — строкой под панелью', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    await newOrgOwner(page.request, new URL(baseURL!).origin);
    await page.goto('/app/staff/list');
    const top = page.locator('header [data-top-tabs]');
    if (isMobile) {
      await expect(top).toBeHidden();
      await expect(page.locator('[data-tabrow] [role=tab][aria-selected=true]')).toBeVisible();
      return;
    }
    // Короткие вкладки помещаются все, открытая отмечена.
    await expect(top.locator('[role=tab][aria-selected=true]')).toHaveAttribute(
      'data-tab-id',
      'list',
    );
    await expect(top.locator('[role=tab]:visible')).toHaveCount(3);
    await expect(top.locator('[data-top-more]')).toBeHidden();
    await expect(page.locator('[data-tabrow] [role=tab]:visible')).toHaveCount(0);

    // «Отчёты» на узком ПК (1000 px): не поместившиеся вкладки — в «Ещё N»; видимые и число в «Ещё N»
    // дают все вкладки модуля, в меню «Ещё» — ровно скрытые (число и меню сверяются вместе: счётчики
    // вкладок приходят позже и ряд пересчитывается).
    await page.setViewportSize({ width: 1000, height: 800 });
    await page.goto('/app/reports/week');
    await expect(top.locator('[role=tab][aria-selected=true]')).toBeVisible();
    const total = await top.locator('[role=tab]').count();
    const more = top.locator('[data-top-more]');
    await expect(more).toBeVisible();
    await expect(async () => {
      if (!(await page.locator('[data-top-more-tab]').count()))
        await more.click({ timeout: 1_000 });
      const shown = await top.locator('[role=tab]:visible').count();
      const n = Number(await more.locator('[data-top-more-n]').innerText());
      expect(n).toBeGreaterThan(0);
      expect(shown + n).toBe(total);
      expect(await page.locator('[data-top-more-tab]').count()).toBe(n);
    }).toPass();
    await page.keyboard.press('Escape');
  });

  test('(v176, v177) статистика: кнопка после часов, плашка одной строкой, описание — подсказкой; «Должники по обслуживанию» — плашкой', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    await newOrgOwner(page.request, origin);
    await enable(page.request, origin, { fee: true });
    await page.goto('/app/home/today');
    const home = page.locator('[data-home-summary]');
    await expect(home).toBeVisible();
    if (isMobile) {
      // Телефон без изменений: кнопки статистики нет, плашки всегда над содержимым.
      await expect(page.locator('[data-stats-toggle]')).toBeHidden();
      await showStats(page);
      await expect(home.locator('[data-plate="deb"]')).toBeVisible();
      return;
    }
    // Кнопка статистики — в верхней панели сразу после часов.
    const toggle = page.locator('header [data-stats-toggle]');
    await expect(toggle).toBeVisible();
    await expect(async () => {
      const [clockRight, toggleLeft] = await page.evaluate(() => [
        document.querySelector('header [data-clock]')!.getBoundingClientRect().right,
        document.querySelector('header [data-stats-toggle]')!.getBoundingClientRect().left,
      ]);
      expect(toggleLeft).toBeGreaterThanOrEqual(clockRight);
    }).toPass();
    await showStats(page);

    // Плашка — одна строка около 46 px; описание — не строкой, а подсказкой при наведении.
    const ovr = home.locator('[data-plate="ovr"]');
    expect((await ovr.boundingBox())!.height).toBeLessThanOrEqual(52);
    const sub = (await ovr.locator('[data-plate-sub]').textContent())!.trim();
    expect(sub).not.toBe('');
    await ovr.hover();
    const tip = page.locator('[data-plate-tip]');
    await expect(tip).toBeVisible();
    await expect(tip).toHaveText(sub);
    await page.mouse.move(1, 1);
    await expect(tip).toBeHidden();

    // «Должники по обслуживанию»: долгов нет — 0, плашка в две колонки, нажатие — «Должники».
    const deb = home.locator('[data-plate="deb"]');
    await expect(deb.locator('[data-plate-value]')).toHaveText(/^0\s*сом$/);
    await expect(deb).toContainText('Должники по обслуживанию');
    expect((await deb.boundingBox())!.width).toBeGreaterThan(
      (await ovr.boundingBox())!.width * 1.6,
    );
    await expect(home.locator('[data-home-debtors]')).toHaveCount(0);
    await deb.click();
    await expect(page).toHaveURL(/\/app\/cps\/debtors$/);
  });

  test('(v177, v178) «+ Добавить» — в панели над списком, таблица до низа рабочей области, границы между столбцами', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    test.skip(isMobile, 'Телефон без изменений: «+» внизу экрана, список карточками');
    const origin = new URL(baseURL!).origin;
    await newOrgOwner(page.request, origin);
    await enable(page.request, origin, { indicators: true });
    await page.goto('/app/staff/list');
    const dock = page.locator('[data-gdock]');
    const add = dock.getByRole('button', { name: 'Добавить', exact: true });
    await expect(add).toBeVisible();
    // В одном ряду с «Таблица / Карточки / Доска».
    const view = page.getByRole('button', { name: 'Таблица', exact: true }).first();
    // Пока список грузится, панель перестраивается — сверять, когда устоится.
    await expect(async () => {
      const a = (await add.boundingBox())!;
      const v = (await view.boundingBox())!;
      expect(Math.abs(a.y + a.height / 2 - (v.y + v.height / 2))).toBeLessThan(12);
    }).toPass();
    // Строки «+ Добавить» под верхней панелью нет: кнопка одна — в панели над списком.
    await expect(page.getByRole('button', { name: 'Добавить', exact: true })).toHaveCount(1);

    // Таблица до низа: строка «1–N из N» у нижнего края рабочей области, страница не прокручивается.
    const foot = page.locator('[data-grid-footer]').first();
    await expect(async () => {
      const gap = await page.evaluate(() => {
        const main = document.querySelector('main')!;
        const f = document.querySelector('[data-grid-footer]')!;
        return main.getBoundingClientRect().bottom - f.getBoundingClientRect().bottom;
      });
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThan(48);
    }).toPass();
    await expect(foot).toBeVisible();
    expect(
      await page.evaluate(() => {
        const main = document.querySelector('main')!;
        return main.scrollHeight - main.clientHeight;
      }),
    ).toBeLessThanOrEqual(1);

    // Вертикальные границы между столбцами (у первого столбца границы слева нет).
    const cells = page.locator('[data-grid-scroll] tbody tr').first().locator('td');
    expect(await cells.nth(0).evaluate((el) => getComputedStyle(el).borderLeftWidth)).toBe('0px');
    expect(await cells.nth(1).evaluate((el) => getComputedStyle(el).borderLeftWidth)).toBe('1px');

    // Ни списка, ни своей строки инструментов (у «Показателей» без контрагентов — только подсказка):
    // «Ввод из Excel» и «+ Добавить» остаются строкой под верхней панелью справа (v177, по умолчанию).
    await page.goto('/app/kpi/month');
    await expect(page.locator('[data-empty-state]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ввод из Excel' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Добавить', exact: true })).toBeVisible();
    await expect(page.locator('[data-gdock]')).toHaveCount(0);
  });

  test('(v176, v177) лупа: Esc в пустом поле закрывает его; «Показать удалённые» «Финансов» — в начале панели списка; кнопки «Показателей» — в конце строки месяца', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    test.skip(isMobile, 'Телефон без изменений');
    // Демо-организация только для чтения: ничего не меняется.
    await signIn(page.request, new URL(baseURL!).origin, 'erkin', DEMO_PASSWORD);
    await page.goto('/app/fin/journal');
    const search = await openSearch(page);
    await search.press('Escape');
    await expect(search).toBeHidden();
    await expect(page.locator('header [data-search-open]')).toBeVisible();

    const lead = page.locator('[data-grid-lead]').first();
    await expect(lead).toBeVisible();
    await expect(lead.locator('[data-fin-deleted]')).toBeAttached();
    const view = page.getByRole('button', { name: 'Таблица', exact: true }).first();
    await expect(async () => {
      const l = (await lead.boundingBox())!;
      const v = (await view.boundingBox())!;
      expect(l.x).toBeLessThan(v.x);
      expect(Math.abs(l.y + l.height / 2 - (v.y + v.height / 2))).toBeLessThan(12);
    }).toPass();

    // У «Ввода за месяц» своя строка (выбор месяца): кнопки — в её конце, а не в панели списка.
    await page.goto('/app/kpi/month');
    const dock = page.locator('[data-gdock]');
    await expect(dock.getByRole('button', { name: 'Ввод из Excel' })).toBeVisible();
    await expect(dock.getByRole('button', { name: 'Добавить', exact: true })).toBeVisible();
    await expect(page.locator('[data-kpi-table]').first()).toBeVisible();
    await expect(page.locator('[data-kpi-table] [data-gdock]')).toHaveCount(0);

    // «За период»: кнопки — в строке периода, а таблица всё равно до низа рабочей области (v178).
    await page.goto('/app/kpi/period');
    await expect(
      page.locator('[data-gdock]').getByRole('button', { name: 'Ввод из Excel' }),
    ).toBeVisible();
    await expect(async () => {
      const gap = await page.evaluate(() => {
        const main = document.querySelector('main')!;
        const f = document.querySelector('[data-grid-footer]');
        return f ? main.getBoundingClientRect().bottom - f.getBoundingClientRect().bottom : -1;
      });
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThan(48);
    }).toPass();
  });
});
