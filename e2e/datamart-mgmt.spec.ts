import { expect, test } from '@playwright/test';
import { setPolicy } from './dash';
import { newOrgOwner } from './helpers';

// «Витрина данных»: группа «Учёт» — одиннадцать готовых шаблонов с дашбордами (план «Учёта», п. 2.16;
// docs/deviations.md п. У4-3). У теста своя организация: чужих записей в суммах нет.

const bishkekToday = () => new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);

test.describe('«Витрина»: шаблоны «Учёта»', () => {
  test('(доработки 01.01.2027, 2.16) группа «Учёт» появляется с функцией, сумма дашборда — как в «Долгах», токена нет', async ({
    page,
    baseURL,
  }) => {
    // Своя организация и первый запуск шаблона на холодной базе — дольше обычного.
    test.slow();
    const origin = new URL(baseURL!).origin;
    const api = page.request;
    await newOrgOwner(api, origin);
    await setPolicy(api, origin, { features: { mgmt: false } });
    await page.goto('/app/dm/tpl');
    await expect(page.locator('[data-dm-group="reports"]')).toBeVisible();
    await expect(page.locator('[data-dm-group="ma"]')).toHaveCount(0);

    await setPolicy(api, origin, { features: { mgmt: true } });
    const today = bishkekToday();
    const form = (await (await api.get('/api/mgmt/recurring/form', { maxRetries: 2 })).json()) as {
      categories: { id: string }[];
    };
    const res = await api.post('/api/mgmt/money/expenses', {
      headers: { origin },
      data: {
        month: today.slice(0, 7),
        categoryId: form.categories[0]!.id,
        amount: 420_000,
        supplierName: 'ОсОО «Сквозная Витрина»',
        dueOn: today,
      },
    });
    expect(res.status(), await res.text()).toBe(201);

    await page.reload();
    const group = page.locator('[data-dm-group="ma"]');
    await expect(group.locator('[data-dm-tpl-card]')).toHaveCount(11);
    await expect(group.locator('[data-dm-tok]')).toHaveCount(0);
    await expect(page.locator('[data-dm-group="reports"] [data-dm-tok]').first()).toBeVisible();

    await group.locator('[data-dm-dash="ma-debts"]').click();
    await expect(page.locator('[data-dm-out-tpl]')).toHaveValue('ma-debts');
    const dash = page.locator('[data-dd-out] [data-dd]');
    await page.locator('[data-dm-out-show]').click();
    await expect(dash).toBeVisible({ timeout: 30_000 });
    // «Должны нам» — ноль, «Должны мы» — счёт поставщика.
    await expect(page.locator('[data-it="m1"] .dd-big')).toHaveText('0');
    await expect(page.locator('[data-it="m3"] .dd-big')).toHaveText(/^4\s200$/);

    // Год и месяц — отдельно: месяц по умолчанию — текущий, «Весь год» — пустой.
    await page.locator('[data-dm-out-tpl]').selectOption('ma-budget');
    const month = page.locator('[data-dm-par="month"]');
    await expect(month).toHaveValue(today.slice(5, 7));
    await expect(month.locator('option')).toHaveCount(13);
    await month.selectOption('');
    await page.locator('[data-dm-out-show]').click();
    await expect(dash).toContainText('Потратили', { timeout: 30_000 });
    await expect(page.locator('[data-it="m2"] .dd-big')).toHaveText(/^4\s200$/);
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(over).toBeLessThanOrEqual(0);
  });
});
