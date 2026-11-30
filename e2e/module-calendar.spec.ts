import { expect, test, type APIRequestContext } from '@playwright/test';
import { openTab } from './helpers';
import { orgWithTypes } from './orgs';
import { assign } from './reports';

// «Календарь» в «Отчетах для сдачи» и «Задачах» (доработки 29.11.2026, блоки 10–11; прототип v172–v175
// modules/reports.js `renderCalendar`, modules/tasks.js, modules/calendar.js `calMount` → `#cal-grid`):
// общий календарь места, в срезе дня — общий список модуля со строками тех же событий, что в клетках.
// Своя организация на каждый тест и проект (ПК и телефон): события демо-организации меняют другие тесты.

const uniqueWord = (prefix: string) =>
  `${prefix} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Сегодня по Бишкеку (UTC+6). */
const bishkekToday = () => new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);

/** Первое число месяца `shift` месяцев назад по Бишкеку. */
function monthStart(shift: number): string {
  const now = new Date(Date.now() + 6 * 3600_000);
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - shift, 1))
    .toISOString()
    .slice(0, 10);
}

/** Своя организация: контрагент `name` с просроченным Соцфондом и задача владельца на сегодня. */
async function seed(
  api: APIRequestContext,
  origin: string,
  name: string,
  title: string,
  today: string,
) {
  await orgWithTypes(api, origin);
  const staff = (await (await api.get('/api/staff?size=all')).json()) as {
    items: { id: string }[];
  };
  const employeeId = staff.items[0]!.id;
  const inn = `2${String(Date.now()).slice(-9)}${String(Math.floor(Math.random() * 1e4)).padStart(4, '0')}`;
  const created = await api.post('/api/contractors', {
    headers: { origin },
    data: {
      name,
      inn,
      phone: '+996505890078',
      kind: 'regular',
      formCode: 'ФС-01',
      regimeCode: 'РЕЖ-01',
      gked: '46.34.0',
      startDate: monthStart(5),
      responsibleEmployeeId: employeeId,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const cp = (await created.json()) as { id: string };
  await assign(api, origin, {
    contractorId: cp.id,
    reportTypeCode: 'soc',
    fromMonth: monthStart(4),
  });
  const options = (await (await api.get('/api/tasks/form-options')).json()) as {
    categories: { code: string }[];
  };
  const task = await api.post('/api/tasks', {
    headers: { origin },
    data: {
      title,
      description: '',
      categoryCode: options.categories[0]!.code,
      contractorId: null,
      executorEmployeeId: employeeId,
      term: 'day',
      dueDate: today,
      needFile: false,
      confirm: false,
    },
  });
  expect(task.status(), await task.text()).toBe(201);
}

test.describe('«Календарь» модулей', () => {
  test('(доработки 29.11, блок 10) «Отчеты для сдачи» → «Календарь»: срез сегодняшнего дня — таблица с просроченными отчётами, строка открывает карточку отчёта', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    const name = `ИП ${uniqueWord('Календарь отчётов')}`;
    const today = bishkekToday();
    await seed(page.request, origin, name, uniqueWord('Задача'), today);
    await page.goto('/app/reports/calendar');
    const cal = page.locator('[data-calendar="rep"]');
    await expect(cal.locator('[data-cal-month]')).toBeVisible();
    // ПК: «+ Добавить» модуля — в конце шапки календаря, одна на странице (прототип v177 `.pg-bar`).
    if (!isMobile) {
      await expect(
        cal
          .locator('[data-cal-head] [data-gdock]')
          .getByRole('button', { name: 'Добавить', exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Добавить', exact: true })).toHaveCount(1);
    }

    await cal.locator(`[data-cal-day="${today}"]`).first().click();
    const slice = cal.locator(`[data-cal-slice="${today}:${today}"]`);
    await expect(slice).toBeVisible();
    // Таблица среза вместо разделов: просроченный Соцфонд своего контрагента (срез с сегодняшним днём).
    const grid = slice.locator('[data-cal-grid="rep"]');
    await expect(grid.locator('[data-id]').first()).toContainText(name);
    // Под таблицей — только «Прогноз отчётов · предварительно» (если он есть), других разделов нет.
    await expect(slice.locator('[data-cal-sec]:not([data-cal-sec="fc"])')).toHaveCount(0);

    await grid.locator('[data-id]').first().click();
    const card = page.getByRole('dialog').filter({ has: page.locator('[data-report-card]') });
    await expect(card).toContainText(name);
  });

  test('(доработки 29.11, блок 11) «Задачи» → «Календарь»: новая вкладка, срез дня — таблица задач, строка открывает задачу, «+ Задача» ставит задачу на этот день', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    const title = uniqueWord('Сверить календарь задач');
    const today = bishkekToday();
    await seed(page.request, origin, `ИП ${uniqueWord('Контрагент')}`, title, today);
    await page.goto('/app/tasks/all');
    await openTab(page, 'Календарь');
    await expect(page).toHaveURL(/\/app\/tasks\/cal$/);
    const cal = page.locator('[data-calendar="task"]');
    await expect(cal.locator('[data-cal-month]')).toBeVisible();

    await cal.locator(`[data-cal-day="${today}"]`).first().click();
    const slice = cal.locator(`[data-cal-slice="${today}:${today}"]`);
    const grid = slice.locator('[data-cal-grid="task"]');
    // Под таблицей — только «Повторы» (если они есть), других разделов нет.
    await expect(slice.locator('[data-cal-sec]:not([data-cal-sec="ser"])')).toHaveCount(0);
    const row = grid.locator('[data-id]').filter({ hasText: title });
    await expect(row).toHaveCount(1);

    await row.click();
    const card = page.getByRole('dialog').filter({ hasText: title });
    await expect(card).toBeVisible();
    await card.locator('[data-window-close]').click();
    await expect(card).toBeHidden();

    await slice.locator(`[data-cal-add="${today}"]`).click();
    const form = page.getByRole('dialog', { name: 'Новая задача' });
    await expect(form.getByLabel(/^Дата/)).toHaveValue(today);
    const added = uniqueWord('Задача из календаря задач');
    await form.getByLabel(/^Название/).fill(added);
    await form.getByRole('button', { name: 'Поставить задачу' }).click();
    await expect(form).toBeHidden();
    await expect(grid.locator('[data-id]').filter({ hasText: added })).toHaveCount(1);
  });
});
