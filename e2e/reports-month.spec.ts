import { expect, test, type Page } from '@playwright/test';
import { newOrgOwner, notNearBishkekMidnight } from './helpers';
import { connectAllTypes } from './orgs';
import { manualReport } from './reports';

// «Отчеты для сдачи» → «В этом месяце» (доработки 03.12.2026, блок 1; прототип v186 `inMonth`,
// `S.repWk`): первая вкладка — несданное и неоплаченное за закончившийся период и со сроком в этом
// месяце или раньше; плашка «На этой неделе» — фильтр этой вкладки по сроку недели. Отчёты — у новой
// организации: в её списке только отчёты теста, а настройка «Статистики» — своего владельца.

type Counts = { week: number; thisMonth: number; weekFrom: string };

/** Первый день месяца `shift` месяцев от сегодняшнего по Бишкеку. */
function monthStart(shift: number): string {
  const now = new Date(Date.now() + 6 * 3600_000);
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + shift, 1));
  return d.toISOString().slice(0, 10);
}

async function counts(page: Page): Promise<Counts> {
  const res = await page.request.get('/api/reports/tab-counts');
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as Counts;
}

test.describe('Доработки 03.12.2026: «В этом месяце» в «Отчетах для сдачи»', () => {
  // Новая организация (`pnpm db:create-org`).
  test.describe.configure({ timeout: 120_000 });

  test('(доработки 03.12.2026, блок 1) первая вкладка «В этом месяце»: отчёт за закончившийся период и отчёт со сроком на этой неделе — в ней, отчёт идущего месяца со сроком позже — нет; плашка «На этой неделе» оставляет срок недели, повторное нажатие и вкладка снимают её, с другой вкладки плашка ведёт сюда с фильтром', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    // Месяц и неделя теста — по Бишкеку: в полночь с пятницы на субботу сменяется неделя, в последний
    // день месяца — месяц (типовая ошибка № 95).
    await notNearBishkekMidnight();
    const origin = new URL(baseURL!).origin;
    await newOrgOwner(page.request, origin);
    await connectAllTypes(page.request, origin);
    const staff = (await (await page.request.get('/api/staff?size=all')).json()) as {
      items: { id: string }[];
    };
    const made = await page.request.post('/api/contractors', {
      headers: { origin },
      data: {
        name: 'ОсОО «Отчёты месяца»',
        inn: `08${Date.now().toString().slice(-8)}${String(Math.floor(Math.random() * 10_000)).padStart(4, '0')}`,
        phone: '+996505890076',
        kind: 'regular',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        gked: '46.34.0',
        taxOfficeCode: null,
        startDate: '2026-01-01',
        responsibleEmployeeId: staff.items[0]!.id,
      },
    });
    expect(made.status(), await made.text()).toBe(201);
    const cp = ((await made.json()) as { id: string }).id;
    const { weekFrom } = await counts(page);
    // Период прошлого месяца закончился — срок далеко, а отчёт уже «в этом месяце».
    const ended = await manualReport(page.request, origin, {
      contractorId: cp,
      reportTypeCode: 'nds',
      month: monthStart(-1),
      due: '2030-01-15',
    });
    // Срок — в первый день недели плашки «На этой неделе».
    const week = await manualReport(page.request, origin, {
      contractorId: cp,
      reportTypeCode: 't1m',
      month: '2026-07-01',
      due: weekFrom,
    });
    // Идущий месяц, срок позже: ждёт.
    const later = await manualReport(page.request, origin, {
      contractorId: cp,
      reportTypeCode: 'nds',
      month: monthStart(0),
      due: '2030-01-15',
    });
    expect(await counts(page)).toMatchObject({ thisMonth: 2, week: 1 });

    await page.goto('/app/reports/week');
    const tab = (name: string) =>
      page.getByRole('tab', { name: new RegExp(`^${name}(\\s[\\d\\s]+)?$`) });
    await expect(tab('В этом месяце')).toHaveAttribute('aria-selected', 'true');
    const rows = page.locator('[data-grid] [data-id]');
    const row = (id: string) => page.locator(`[data-grid] [data-id="${id}"]`);
    await expect(rows).toHaveCount(2);
    await expect(row(ended)).toHaveCount(1);
    await expect(row(week)).toHaveCount(1);
    await expect(row(later)).toHaveCount(0);

    // На ПК «Статистика» по умолчанию скрыта (прототип v88) — плашки показывает её кнопка.
    if (!isMobile) await page.locator('[data-stats-toggle]').click();
    const plate = page.locator('[data-plate="week"]');
    await expect(plate).toHaveAttribute('aria-pressed', 'false');
    await plate.click();
    await expect(page).toHaveURL(/\/app\/reports\/week\?wk=1$/);
    await expect(plate).toHaveAttribute('aria-pressed', 'true');
    await expect(rows).toHaveCount(1);
    await expect(row(week)).toHaveCount(1);
    // Повторное нажатие снимает фильтр.
    await plate.click();
    await expect(page).toHaveURL(/\/app\/reports\/week$/);
    await expect(plate).toHaveAttribute('aria-pressed', 'false');
    await expect(rows).toHaveCount(2);

    // С «Просрочено» плашка ведёт на «В этом месяце» с фильтром, вкладка в ряду его снимает.
    await tab('Просрочено').click();
    await expect(page).toHaveURL(/\/app\/reports\/overdue$/);
    await expect(plate).toHaveAttribute('aria-pressed', 'false');
    await plate.click();
    await expect(page).toHaveURL(/\/app\/reports\/week\?wk=1$/);
    await expect(tab('В этом месяце')).toHaveAttribute('aria-selected', 'true');
    await expect(rows).toHaveCount(1);
    await tab('В этом месяце').click();
    await expect(page).toHaveURL(/\/app\/reports\/week$/);
    await expect(plate).toHaveAttribute('aria-pressed', 'false');
    await expect(rows).toHaveCount(2);
  });
});
