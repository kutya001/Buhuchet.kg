import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { orgWithTypes } from './orgs';
import { assign } from './reports';

// Календарь «Главной» (доработки 29.11.2026, блоки 1–7; прототип v172–v175 modules/calendar.js и
// modules/home.js): под плашками «Календарь», под ним «Ждут моих действий» и «Статистика». Своя
// организация на каждый тест и проект (ПК и телефон): события демо-организации меняют другие тесты.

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

/** Своя организация: контрагент с просроченным Соцфондом и задача владельца на сегодня. */
async function seed(api: APIRequestContext, origin: string, title: string) {
  await orgWithTypes(api, origin);
  const staff = (await (await api.get('/api/staff?size=all')).json()) as {
    items: { id: string }[];
  };
  const employeeId = staff.items[0]!.id;
  const inn = `2${String(Date.now()).slice(-9)}${String(Math.floor(Math.random() * 1e4)).padStart(4, '0')}`;
  const created = await api.post('/api/contractors', {
    headers: { origin },
    data: {
      name: 'ИП Календарь Главной',
      inn,
      phone: '+996505890077',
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
      dueDate: bishkekToday(),
      needFile: false,
      confirm: false,
    },
  });
  expect(task.status(), await task.text()).toBe(201);
}

/** Срез сегодняшнего дня: на ПК он сбоку сразу («Сегодня и просроченное»), на телефоне — по нажатию. */
async function todaySlice(page: Page, isMobile: boolean) {
  const cal = page.locator('[data-calendar="home"]');
  if (isMobile) {
    await cal.locator(`[data-cal-day="${bishkekToday()}"]`).first().click();
    const today = bishkekToday();
    return cal.locator(`[data-cal-slice="${today}:${today}"]`);
  }
  return cal.locator('[data-cal-slice="def"]');
}

/** Дождаться, пока вид календаря сохранится у пользователя (через 300 мс после правки). */
const savedView = (page: Page) =>
  page.waitForResponse(
    (r) => r.url().includes('/api/view-settings/cal.home') && r.request().method() === 'PUT',
  );

test.describe('«Главная» → «Календарь»', () => {
  test('(доработки 29.11, блоки 1–6) срез дня, вид запоминается, фильтры и «Сбросить», «Статистика» открывает список', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    const title = uniqueWord('Сверить календарь');
    await seed(page.request, origin, title);
    await page.goto('/app/home/today');
    const home = page.locator('[data-home-summary]');
    const cal = home.locator('[data-calendar="home"]');
    await expect(cal).toBeVisible();
    await expect(cal.locator('[data-cal-state="month"], [data-cal-month]').first()).toBeVisible();
    await expect(cal.locator('[data-cal-title]')).toHaveText(/^[А-Я][а-я]+ \d{4}$/);

    // Сегодня: задача владельца и просроченный Соцфонд («Просрочено» — только у среза с сегодня).
    const slice = await todaySlice(page, isMobile);
    await expect(slice).toBeVisible();
    await expect(slice.locator('[data-cal-sec="task"]')).toContainText(title);
    await expect(slice.locator('[data-cal-sec="over"]')).toBeVisible();

    // Строка задачи открывает её карточку.
    await slice.locator('[data-cal-task]').filter({ hasText: title }).click();
    const card = page.getByRole('dialog').filter({ hasText: title });
    await expect(card).toBeVisible();
    await card.locator('[data-window-close]').click();
    await expect(card).toBeHidden();

    // Вид «Неделя» запоминается у пользователя: после перезагрузки — снова неделя.
    let saved = savedView(page);
    await cal.locator('[data-cal-view]').click();
    await page.getByRole('menuitem', { name: 'Неделя' }).click();
    await expect(cal.locator('[data-cal-weekview]')).toBeVisible();
    await saved;
    await page.reload();
    await expect(page.locator('[data-calendar="home"] [data-cal-weekview]')).toBeVisible();

    // «Фильтры»: без задач — чип «Скрыто: задачи», задачи нет в неделе; «Сбросить» — снова месяц.
    await cal.locator('[data-cal-filters]').click();
    await page.locator('[data-cal-f="kind-task"]').uncheck();
    await page.locator('[data-cal-f-ok]').click();
    await expect(cal.locator('[data-cal-chips]')).toContainText('Скрыто: задачи');
    await expect(cal.locator('[data-cal-weekview]')).not.toContainText(title);
    await expect(cal.locator('[data-cal-filters="on"]')).toBeVisible();
    saved = savedView(page);
    await cal.locator('[data-cal-reset]').click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Календарь в первоначальном виде' }),
    ).toBeVisible();
    await expect(cal.locator('[data-cal-month]')).toBeVisible();
    await expect(cal.locator('[data-cal-chips]')).toHaveCount(0);
    await expect(cal.locator('[data-cal-reset]')).toBeDisabled();
    await saved;

    // «Статистика» за месяц: задача владельца есть, чип статуса открывает список с фильтром.
    const stats = home.locator('[data-home-stats]');
    await expect(stats.locator('[data-cal-st-part="task"]')).toBeVisible();
    await stats.locator('[data-cal-st-chip="task:todo"]').click();
    await expect(page).toHaveURL(/\/app\/tasks\/(all|mine)/);
    await expect(page.locator('[data-grid]').first()).toContainText(title);
  });
});
