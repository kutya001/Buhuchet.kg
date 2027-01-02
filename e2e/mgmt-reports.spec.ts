import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { setPolicy } from './dash';
import { newOrgOwner, notNearBishkekMidnight, showStats } from './helpers';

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

/** «+ Добавить» → пункт своей вкладки. */
async function add(page: Page, item: string) {
  await page.getByRole('button', { name: 'Добавить', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Добавить' })
    .getByRole('menuitem', { name: new RegExp(`^${item}`) })
    .click();
}

test.describe('«Учёт»: календарь, долги, отчёты', () => {
  test('плановый платёж: добавили, увидели в месяце, «Оплачено» — расход записан, раз закрыт и не повторяется в «Прошло без плана»', async ({
    page,
    baseURL,
  }) => {
    await firm(page, baseURL!);
    await page.goto('/app/ma/cal');
    const cal = page.locator('[data-mgmt-cal]');
    await add(page, 'Запланировать');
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
    // Оплаченное уходит в свёрнутое «Уже оплачено и получено»; «Прошло без плана» его не повторяет.
    await expect(row).toBeHidden();
    await cal.locator('[data-fold="cal:done"] > summary').click();
    await expect(row).toHaveAttribute('data-plan-status', 'paid');
    await expect(cal.locator('[data-fold="cal:free"]')).toHaveCount(0);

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
    await page.locator('[data-fold="cal:done"] > summary').click();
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
    await page.locator('[data-fold="cal:done"] > summary').click();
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
    isMobile,
  }) => {
    const { api, origin } = await firm(page, baseURL!);
    await bill(api, origin, 'ОсОО «Сквозная Аренда»', 4200, bishkekToday());
    await page.goto('/app/ma/debt');
    const debt = page.locator('[data-mgmt-debt]');
    // На ПК карточки — под общей кнопкой «Статистика», на телефоне видны всегда.
    const card = debt.locator('[data-plate="out"]');
    await expect(debt.getByText('Сквозная Аренда').first()).toBeVisible();
    if (!isMobile) await expect(card).toHaveCount(0);
    await showStats(page);
    await expect(card).toContainText(som(4200));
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

  test('календарь: выбранный день встаёт в «Запланировать», сумма дня и месяца — «осталось заплатить»', async ({
    page,
    baseURL,
  }) => {
    await firm(page, baseURL!);
    const today = bishkekToday();
    const [y, m] = today.split('-').map(Number) as [number, number];
    const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
    await page.goto('/app/ma/cal');
    const cal = page.locator('[data-mgmt-cal]');
    await expect(cal.locator('[data-cal-sum]')).toBeVisible();
    await page
      .getByRole('group', { name: 'Вид календаря' })
      .getByRole('button', { name: 'Месяц', exact: true })
      .click();
    await cal.locator('[data-step="1"]').click();
    await cal.locator(`[data-cal-day="${next}-10"]`).click();
    await add(page, 'Запланировать');
    const win = page.getByRole('dialog', { name: 'Запланировать' });
    await expect(win.getByLabel(/^День месяца/)).toHaveValue('10');
    await expect(win.getByLabel(/^Начиная с/)).toHaveValue(next);
    await win.getByLabel(/^Сумма, сом/).fill('3200');
    await win.getByLabel(/^Что это/).selectOption({ index: 1 });
    await win.getByLabel('Название').fill('Полив цветов');
    await win.locator('[data-rec-save]').click();
    await expect(win).toBeHidden();
    await expect(cal.locator('[data-cal-top="out"]')).toContainText(som(3200));
    await expect(
      cal.locator('[data-plan-side="out"] [data-plan-row]').filter({ hasText: 'Полив цветов' }),
    ).toContainText(som(3200));
  });

  test('«Баланс» и «Что есть и что должны»: стороны равны, строка раскрывается до записи', async ({
    page,
    baseURL,
  }) => {
    const { api, origin } = await firm(page, baseURL!);
    const today = bishkekToday();
    await bill(api, origin, 'ОсОО «Сквозной Баланс»', 5100, today);
    await page.goto('/app/ma/rep');
    const rep = page.locator('[data-mgmt-rep]');
    await rep.getByRole('button', { name: 'Что есть и что должны' }).click();
    const sup = rep.locator('[data-fold="state:sup"]');
    await expect(sup.locator('[data-state-line="sup"]')).toHaveText(som(5100));
    await rep.locator('[data-state-all]').click();
    await sup.locator('[data-state-record]').filter({ hasText: 'Сквозной Баланс' }).click();
    const win = page.getByRole('dialog');
    await expect(win.first()).toContainText('Сквозной Баланс');
    await page.keyboard.press('Escape');
    await expect(win).toHaveCount(0);

    await rep.getByRole('button', { name: 'Баланс', exact: true }).click();
    await expect(rep.locator('[data-balance-check="ok"]')).toBeVisible();
    await expect(rep.locator('[data-rep-month] option[value=""]')).toHaveCount(0);
    await expect(rep.locator('[data-formula-part="owe"]')).toContainText(som(5100));
    await rep.locator('[data-balance-line="sup"]').click();
    await expect(page.locator('[data-sum-total]')).toHaveText(som(5100));
    await page.locator('[data-list-done]').click();
    // Прибыль открывает свой отчёт за тот же месяц.
    await rep.locator('[data-balance-line="net"]').click();
    await expect(page.locator('[data-mgmt-rep="prof"]')).toBeVisible();
    await expect(rep.locator('[data-rep-month]')).toHaveValue(today.slice(5, 7));
  });

  test('«Движение денег» по дням: столбцы — дни, операция в своём дне, день без денег не открывает список', async ({
    page,
    baseURL,
  }) => {
    await notNearBishkekMidnight();
    const { api, origin } = await firm(page, baseURL!);
    const today = bishkekToday();
    const rep = page.locator('[data-mgmt-rep]');
    const table = rep.locator('[data-day-table]');
    const openDays = async () => {
      await page.goto('/app/ma/rep');
      await rep.getByRole('button', { name: 'Движение денег' }).click();
      await rep.locator('[data-rep-year]').selectOption(today.slice(0, 4));
      await rep.locator('[data-rep-month]').selectOption('');
      // «По дням» у всего года — последний месяц, идущий.
      await rep.getByRole('button', { name: 'По дням', exact: true }).click();
      await expect(rep.locator('[data-rep-month]')).toHaveValue(today.slice(5, 7));
      await expect(table.locator('[data-day]')).toHaveCount(Number(today.slice(8)));
    };
    await openDays();
    await table.locator(`[data-day="${today}"]`).click();
    await expect(page.getByText('В этот день движения денег не было')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const form = (await (
      await api.get('/api/mgmt/recurring/form', { maxRetries: 2 })
    ).json()) as Firm;
    const category = form.categories[0]!;
    const made = await api.post('/api/mgmt/money/expenses', {
      headers: { origin },
      data: {
        month: today.slice(0, 7),
        categoryId: category.id,
        amount: 640_000,
        note: 'Сквозной день',
        pay: { account: 'cash', date: today },
      },
    });
    expect(made.status(), await made.text()).toBe(201);
    await openDays();
    await expect(table.locator('[data-day-line="went"]')).toContainText(som(6400));
    await table.locator(`[data-day="${today}"]`).click();
    const list = page.getByRole('dialog');
    await expect(list).toContainText('Сквозной день');
    await list.locator('[data-list-done]').click();
    await expect(list).toBeHidden();
    await rep.locator('[data-days-full]').click();
    await expect(table.locator('[data-day-line]')).toHaveCount(4);
  });
});
