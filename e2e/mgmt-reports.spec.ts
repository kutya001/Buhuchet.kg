import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { setPolicy } from './dash';
import { newOrgOwner } from './helpers';

// «Учёт»: платёжный календарь, долги, отчёты (доработки 01.01.2027; прототип v229 mgmt-plan.js, mgmt-rep.js).
// У каждого теста своя организация: чужих записей в суммах нет.

const bishkekToday = () => new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
const som = (n: number) => new RegExp(String(n).replace(/(\d)(?=(\d{3})+$)/g, '$1\\s'));

interface Firm {
  categories: { id: string; name: string }[];
}

async function firm(
  page: Page,
  baseURL: string,
): Promise<{ api: APIRequestContext; origin: string }> {
  const origin = new URL(baseURL).origin;
  const api = page.request;
  await newOrgOwner(api, origin);
  await setPolicy(api, origin, { features: { mgmt: true } });
  return { api, origin };
}

/** Счёт поставщика со сроком оплаты — через API: окно «Расход» проверяют тесты «Операций». */
async function bill(
  api: APIRequestContext,
  origin: string,
  supplierName: string,
  amount: number,
  dueOn: string,
) {
  const form = (await (
    await api.get('/api/mgmt/recurring/form', { maxRetries: 2 })
  ).json()) as Firm;
  const category = form.categories[0]!;
  const res = await api.post('/api/mgmt/money/expenses', {
    headers: { origin },
    data: {
      month: dueOn.slice(0, 7),
      categoryId: category.id,
      amount: amount * 100,
      supplierName,
      dueOn,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return category;
}

test.describe('«Учёт»: календарь, долги, отчёты', () => {
  test('плановый платёж: добавили, увидели в месяце, «Оплачено» — расход записан, раз закрыт и не повторяется в «Без плана»', async ({
    page,
    baseURL,
  }) => {
    await firm(page, baseURL!);
    await page.goto('/app/ma/cal');
    const cal = page.locator('[data-mgmt-cal]');
    await cal.locator('[data-cal-plan]').getByRole('button', { name: 'Запланировать' }).click();
    const win = page.getByRole('dialog', { name: 'Запланировать' });
    await win.getByLabel(/^Сумма, сом/).fill('1500');
    await win.getByLabel(/^Что это/).selectOption({ index: 1 });
    await win.getByLabel('Название').fill('Мойка окон');
    await win.locator('[data-rec-save]').click();
    await expect(win).toBeHidden();

    const row = cal.locator('[data-plan-row]').filter({ hasText: 'Мойка окон' });
    await expect(row).toContainText(som(1500));
    await row.locator('[data-plan-pay]').click();
    const pay = page.getByRole('dialog', { name: 'Оплачено' });
    await expect(pay).toContainText('Мойка окон');
    await expect(pay.getByLabel(/^Сумма, сом/)).toHaveValue(/^1\s?500/);
    await pay.getByLabel(/^Счёт/).selectOption('cash');
    await pay.getByRole('button', { name: 'Записать расход' }).click();
    // На новой кассе денег ещё нет: программа переспрашивает.
    await page.getByRole('button', { name: 'Всё равно записать' }).click();
    await expect(pay).toBeHidden();
    await expect(row).toHaveAttribute('data-plan-status', 'paid');
    await expect(cal.locator('[data-cal-free]')).not.toContainText('Мойка окон');

    await cal.getByRole('button', { name: 'Повторяющиеся' }).click();
    await expect(cal.locator('[data-rec-row]').filter({ hasText: 'Мойка окон' })).toBeVisible();
  });

  test('«по факту» без счёта: оплата просит сумму и счёт, «Пропустить» и «Вернуть» меняют месяц', async ({
    page,
    baseURL,
  }) => {
    const { api, origin } = await firm(page, baseURL!);
    const today = bishkekToday();
    const form = (await (
      await api.get('/api/mgmt/recurring/form', { maxRetries: 2 })
    ).json()) as Firm;
    const made = await api.post('/api/mgmt/recurring', {
      headers: { origin },
      data: {
        dir: 'out',
        amount: 90_000,
        estimated: true,
        categoryId: form.categories[0]!.id,
        freq: 'once',
        startDate: today,
        name: 'Свет',
      },
    });
    expect(made.status(), await made.text()).toBe(201);
    await page.goto('/app/ma/cal');
    const row = page.locator('[data-cal-plan] [data-plan-row]').filter({ hasText: 'Свет' });
    await row.getByRole('button', { name: /^Ещё/ }).click();
    await page.getByRole('menuitem', { name: 'Пропустить этот раз' }).click();
    await expect(row).toHaveAttribute('data-plan-status', 'skipped');
    await row.getByRole('button', { name: /^Ещё/ }).click();
    await page.getByRole('menuitem', { name: 'Вернуть в план' }).click();
    await expect(row).not.toHaveAttribute('data-plan-status', 'skipped');

    await row.locator('[data-plan-pay]').click();
    const pay = page.getByRole('dialog', { name: 'Оплачено' });
    await expect(pay).toContainText('введите, сколько вышло на самом деле');
    await expect(pay.getByLabel(/^Сумма, сом/)).toHaveValue('');
    await pay.getByLabel(/^Сумма, сом/).fill('870');
    await pay.getByRole('button', { name: 'Записать расход' }).click();
    await expect(pay).toContainText('Выберите счёт');
    await pay.getByLabel(/^Счёт/).selectOption('cash');
    await pay.getByRole('button', { name: 'Записать расход' }).click();
    await page.getByRole('button', { name: 'Всё равно записать' }).click();
    await expect(row).toHaveAttribute('data-plan-status', 'paid');
    await expect(row).toContainText(som(870));
  });

  test('«Повторять в календаре»: расход стал первым разом, следующий месяц — в календаре, оплата — за месяц срока', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const { api, origin } = await firm(page, baseURL!);
    const today = bishkekToday();
    const form = (await (
      await api.get('/api/mgmt/recurring/form', { maxRetries: 2 })
    ).json()) as Firm;
    const category = form.categories[0]!;
    const made = await api.post('/api/mgmt/money/expenses', {
      headers: { origin },
      data: {
        month: today.slice(0, 7),
        categoryId: category.id,
        amount: 250_000,
        note: 'Интернет офиса',
        pay: { account: 'cash', date: today },
      },
    });
    expect(made.status(), await made.text()).toBe(201);

    await page.goto('/app/ma/ops');
    await page
      .locator(isMobile ? '[data-ma-op]' : '[data-grid] [data-id]')
      .filter({ hasText: 'Интернет офиса' })
      .click();
    await page.locator('[data-ma-repeat]').click();
    const win = page.getByRole('dialog', { name: 'Повторять в календаре' });
    await expect(win).toContainText(`${category.name} 2`);
    await expect(win.getByLabel(/^Сумма, сом/)).toHaveValue(/^2\s?500/);
    await expect(win.getByLabel('Название')).toHaveValue('Интернет офиса');
    await win.locator('[data-rec-save]').click();
    await expect(win).toBeHidden();

    // Этот месяц оплачен самой операцией, следующий ждёт в ближайших платежах «Главного».
    await page.goto('/app/ma/cal');
    const first = page.locator('[data-cal-plan] [data-plan-row]').filter({ hasText: 'Интернет' });
    await expect(first).toHaveCount(1);
    await expect(first).toHaveAttribute('data-plan-status', 'paid');
    const [y, m] = today.split('-').map(Number) as [number, number];
    const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
    await page.goto('/app/ma/main');
    const wait = page.locator('[data-nearest] [data-plan-row]').filter({ hasText: 'Интернет' });
    await wait.locator('[data-plan-pay]').click();
    const pay = page.getByRole('dialog', { name: 'Оплачено' });
    await expect(pay.getByLabel(/^За какой месяц/)).toHaveValue(next);
  });

  test('шаг «Повторяющиеся платежи» настройки: добавили аренду, она в списке шага', async ({
    page,
    baseURL,
  }) => {
    await firm(page, baseURL!);
    await page.goto('/app/org/policy');
    await page.locator('[data-ma-pol="wizard"]').click();
    await page.getByRole('button', { name: /^Шаг 6/ }).click();
    const step = page.getByRole('dialog', { name: 'Повторяющиеся платежи' });
    await expect(step).toContainText('Пока нет');
    await step.locator('[data-setup-rec-add]').click();
    const win = page.getByRole('dialog', { name: 'Запланировать' });
    await win.getByLabel(/^Сумма, сом/).fill('25000');
    await win.getByLabel(/^Что это/).selectOption({ index: 1 });
    await win.getByLabel('Название').fill('Офис');
    await win.locator('[data-rec-save]').click();
    await expect(win).toBeHidden();
    await expect(step.locator('[data-rec-row]').filter({ hasText: 'Офис' })).toContainText(
      som(25_000),
    );
  });

  test('телефон и ПК: вкладки календаря, долгов и отчётов не шире экрана', async ({
    page,
    baseURL,
  }) => {
    const { api, origin } = await firm(page, baseURL!);
    await bill(
      api,
      origin,
      'ОсОО «Очень Длинное Название Поставщика Без Сокращений»',
      1_234_567,
      bishkekToday(),
    );
    for (const [tab, ready] of [
      ['cal', '[data-plan-row]'],
      ['debt', '[data-grid] [data-id]'],
      ['rep', '[data-formula]'],
    ] as const) {
      await page.goto(`/app/ma/${tab}`);
      await expect(page.locator(ready).first()).toBeVisible();
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(over, tab).toBeLessThanOrEqual(0);
    }
  });

  test('счёт поставщика виден в «Долгах» и в календаре, сумма сходится с плашкой', async ({
    page,
    baseURL,
  }) => {
    const { api, origin } = await firm(page, baseURL!);
    await bill(api, origin, 'ОсОО «Сквозная Аренда»', 4200, bishkekToday());
    await page.goto('/app/ma/debt');
    const debt = page.locator('[data-mgmt-debt]');
    await expect(debt.locator('[data-sum-card]').nth(2)).toContainText(som(4200));
    await debt.getByRole('button', { name: 'Должны вы', exact: true }).click();
    const row = debt.locator('[data-grid] [data-id]').filter({ hasText: 'Сквозная Аренда' });
    await expect(row).toContainText(som(4200));
    await debt.getByRole('button', { name: 'Должны вам', exact: true }).click();
    // Сначала пустой список этой стороны, потом — что чужой строки в нём нет.
    await expect(debt.getByText('Никто никому не должен')).toBeVisible();
    await expect(debt.getByText('Сквозная Аренда')).toHaveCount(0);

    await page.goto('/app/ma/cal');
    await expect(
      page.locator('[data-cal-plan] [data-plan-row]').filter({ hasText: 'Сквозная Аренда' }),
    ).toContainText(som(4200));
  });

  test('«Отчёты»: прибыль с расходом месяца, записи статьи, «Откуда цифры», план расходов сохраняется', async ({
    page,
    baseURL,
  }) => {
    const { api, origin } = await firm(page, baseURL!);
    const today = bishkekToday();
    const category = await bill(api, origin, 'ОсОО «Сквозной Отчёт»', 7300, today);
    const year = today.slice(0, 4);
    await page.goto('/app/ma/rep');
    const rep = page.locator('[data-mgmt-rep]');
    await rep.locator('[data-rep-year]').selectOption(year);
    await rep.locator('[data-rep-month]').selectOption('');
    await expect(rep.locator('[data-formula]')).toContainText(som(7300));
    await rep.locator('[data-share]').filter({ hasText: category.name }).click();
    const list = page.getByRole('dialog').filter({ hasText: category.name });
    await expect(list).toContainText('Сквозной Отчёт');
    await expect(list.locator('[data-sum-total]')).toHaveText(som(7300));
    await list.locator('[data-list-done]').click();
    await expect(list).toBeHidden();
    await rep.locator('[data-rep-how]').click();
    await expect(page.locator('[data-rep-how-list]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-rep-how-list]')).toBeHidden();

    await rep.getByRole('button', { name: 'План расходов' }).click();
    await rep.locator('[data-rep-month]').selectOption(today.slice(5, 7));
    await rep.locator('[data-plan-fill]').click();
    const plan = page.getByRole('dialog', { name: /План расходов|Заполнить план/ });
    await plan.locator(`[data-plan-item="${category.id}"]`).fill('9000');
    await plan.locator('[data-plan-save]').click();
    await expect(plan).toBeHidden();
    await expect(rep.locator('[data-plan-report]')).toContainText(som(9000));
  });
});
