import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { openBoard } from './board';
import { expandCard, newOrgOwner } from './helpers';
import { manualReport, newContractor } from './reports';

// Доработки 05.12.2026, П3, П7 (прототип v195; docs/deviations.md п. О-148): переключатели учётной
// политики «Статус «В работе» у отчётов» и «Частичная оплата налога». У новой организации оба
// выключены; тест меняет политику только своей организации.

type Policy = { version: number; inWorkStatus: boolean; partialPay: boolean };

async function policyOf(api: APIRequestContext): Promise<Policy> {
  const res = await api.get('/api/org/policy', { maxRetries: 2 });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as Policy;
}

async function report(api: APIRequestContext, id: string) {
  const res = await api.get(`/api/reports/${id}`, { maxRetries: 2 });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as {
    version: number;
    status: string;
    paid: number;
    paymentStatus: string;
  };
}

/** Своя организация: владелец вошёл, вид отчёта подключён, контрагент заведён. */
async function ownOrgWith(page: Page, origin: string, type: string) {
  const api = page.request;
  await newOrgOwner(api, origin);
  const connect = await api.post('/api/org-report-types/connect', {
    headers: { origin },
    data: { connect: [type], disconnect: [] },
  });
  expect(connect.status(), await connect.text()).toBe(200);
  const name = `ОсОО «Политика ${Date.now().toString(36)}»`;
  const cp = await newContractor(api, origin, { tariff: false, name });
  const reportOf = (month: string) =>
    manualReport(api, origin, {
      contractorId: cp.id,
      reportTypeCode: type,
      month,
      due: '2030-01-15',
    });
  return { api, name, reportOf };
}

/**
 * «Моя организация» → «Учётная политика»: «Изменить» → переключатель → «Сохранить». В черновике
 * переключатель меняется сразу, без сервера: перед «Сохранить» он уже в новом положении.
 */
async function toggle(page: Page, row: string, on: boolean) {
  await page.goto('/app/org/policy');
  const main = page.locator('main');
  await main.locator('[data-policy-edit]').click();
  const box = main.locator(`[${row}] input[type=checkbox]`);
  await box.click();
  await expect(box).toBeChecked({ checked: on });
  await main.locator('[data-policy-save]').click();
}

const row = (page: Page, id: string) => page.locator(`[data-grid] [data-id="${id}"]`);

test.describe('Доработки 05.12.2026: переключатели учётной политики (ТЗ ред. 309, П3; прототип v195)', () => {
  test('«Статус «В работе» у отчётов» выключен: в меню отчёта нет «Взять в работу», на «Доске» столбцы «К сдаче» и «Сдан»; включили — пункт и столбец появились; выключили при двух отчётах «В работе» — вопрос, после «Выключить и сохранить» оба «К сдаче»', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    // Своя организация (db:create-org), три прохода по списку и «Доске», два сохранения политики.
    test.setTimeout(120_000);
    const origin = new URL(baseURL!).origin;
    const { api, reportOf } = await ownOrgWith(page, origin, 't1m');
    expect(await policyOf(api)).toMatchObject({ inWorkStatus: false, partialPay: false });
    const aug = await reportOf('2026-08-01');
    const sep = await reportOf('2026-09-01');
    const menu = page.getByRole('menu', { name: 'Действия' });

    const check = async (on: boolean) => {
      // Каждый проход — с таблицы: «Доска» прошлого прохода сохранена в виде списка.
      const reset = await api.delete('/api/view-settings/reports.all', { headers: { origin } });
      expect(reset.ok(), await reset.text()).toBe(true);
      await page.goto('/app/reports/all');
      await expect(row(page, aug)).toBeVisible();
      await row(page, aug).locator('[data-row-menu]').click();
      await expect(menu).toBeVisible();
      await expect(menu.getByRole('menuitem', { name: 'Взять в работу' })).toHaveCount(on ? 1 : 0);
      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
      const saved = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === '/api/view-settings/reports.all' &&
          r.request().method() === 'PUT',
      );
      const board = await openBoard(page, isMobile);
      await saved;
      const column = (key: string) => board.locator(`[data-board-column="${key}"]`);
      await expect(column('todo')).toBeVisible();
      await expect(column('submitted')).toBeVisible();
      await expect(column('in_progress')).toHaveCount(on ? 1 : 0);
    };

    await test.step('выключен: ни пункта меню, ни столбца «В работе»', () => check(false));

    await test.step('включили — пункт меню и столбец появились; оба отчёта «В работе»', async () => {
      await toggle(page, 'data-policy-work-st', true);
      await expect(
        page.getByRole('status').filter({ hasText: 'Учётная политика сохранена: 1 изменение' }),
      ).toBeVisible();
      expect((await policyOf(api)).inWorkStatus).toBe(true);
      await check(true);
      for (const id of [aug, sep]) {
        const res = await api.post(`/api/reports/${id}/start`, {
          headers: { origin },
          data: { version: (await report(api, id)).version },
        });
        expect(res.status(), await res.text()).toBe(200);
      }
    });

    await test.step('выключили — вопрос о двух отчётах, после «Выключить и сохранить» оба «К сдаче»', async () => {
      await toggle(page, 'data-policy-work-st', false);
      const ask = page.getByRole('dialog', { name: 'Выключить статус «В работе»?' });
      await expect(ask).toContainText('2 отчёта «В работе» станут «К сдаче».');
      await ask.getByRole('button', { name: 'Выключить и сохранить' }).click();
      await expect(ask).toBeHidden();
      await expect(
        page.getByRole('status').filter({ hasText: 'Учётная политика сохранена: 1 изменение' }),
      ).toBeVisible();
      expect((await policyOf(api)).inWorkStatus).toBe(false);
      for (const id of [aug, sep]) expect((await report(api, id)).status).toBe('todo');
      // В «Истории» политики — переключатель и сколько отчётов стали «К сдаче».
      const last = page.locator('main [data-timeline-item]').first();
      await expect(last).toContainText('Статус «В работе» у отчётов: выключено');
      await expect(last).toContainText('Отчёты «В работе» стали «К сдаче»: 2');
    });
  });

  test('«Частичная оплата налога» выключена: оплата 3 000 при остатке 5 000 не сохраняется — «Оплатите всю сумму…»; включили переключатель — оплата сохранена, отчёт «Оплачено частично»', async ({
    page,
    baseURL,
  }) => {
    // Своя организация (db:create-org), два прохода через окно оплаты и сохранение политики.
    test.setTimeout(120_000);
    const origin = new URL(baseURL!).origin;
    const { api, name, reportOf } = await ownOrgWith(page, origin, 'nds');
    // Переключатель виден только при «Учёте оплаты налогов».
    await page.goto('/app/org/policy');
    await expect(page.locator('main [data-policy-work-st]')).toBeVisible();
    await expect(page.locator('main [data-policy-part-pay]')).toHaveCount(0);
    const features = await api.patch('/api/org/policy', {
      headers: { origin },
      data: { version: (await policyOf(api)).version, features: { taxpay: true } },
    });
    expect(features.status(), await features.text()).toBe(200);
    const nds = await reportOf('2026-09-01');
    const amount = await api.post(`/api/reports/${nds}/amount`, {
      headers: { origin },
      data: { version: (await report(api, nds)).version, amount: 500_000 },
    });
    expect(amount.status(), await amount.text()).toBe(200);

    const pay = page.getByRole('dialog', { name: 'Оплата налога в бюджет' });
    const payPart = async () => {
      await page.goto('/app/reports/all');
      await expect(row(page, nds)).toBeVisible();
      await row(page, nds).getByText(name).first().click();
      const card = page.getByRole('dialog', { name: 'НДС' });
      await expandCard(card.locator(`[data-report-card="${nds}"]`));
      await card.locator('[data-report-button="pay"]').click();
      await expect(pay.locator('[data-payment-amount]')).toHaveValue(/^5\s000$/);
      await pay.locator('[data-payment-amount]').fill('3 000');
      await pay.locator('[data-money-ok]').click();
      return card;
    };

    await test.step('выключена: 3 000 из 5 000 не сохраняется, ошибка у поля суммы', async () => {
      await payPart();
      await expect(
        pay.getByText('Оплатите всю сумму: частичная оплата выключена в учётной политике'),
      ).toBeVisible();
      await expect(pay).toBeVisible();
      expect(await report(api, nds)).toMatchObject({ paid: 0, paymentStatus: 'unpaid' });
    });

    await test.step('включили — 3 000 сохранено, отчёт «Оплачено частично»', async () => {
      await toggle(page, 'data-policy-part-pay', true);
      await expect(
        page.getByRole('status').filter({ hasText: 'Учётная политика сохранена: 1 изменение' }),
      ).toBeVisible();
      await expect(page.locator('main [data-timeline-item]').first()).toContainText(
        'Частичная оплата налога: включено',
      );
      const card = await payPart();
      await expect(pay).toBeHidden();
      expect(await report(api, nds)).toMatchObject({ paid: 300_000, paymentStatus: 'partial' });
      await expect(
        card.locator('[data-report-sums] > div').filter({ hasText: 'Оплачено' }),
      ).toContainText(/3\s000/);
      // ТЗ п. 69: при «Сдаче только после оплаты» после частичной оплаты отчёт можно отметить «Сдан».
      await expect(card.locator('[data-report-button="submit"]')).toBeEnabled();
    });
  });
});
