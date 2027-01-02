import { expect, test } from '@playwright/test';
import { today } from './everyday';
import { stillElement } from './helpers';
import { orgWithTypes } from './orgs';
import { assign, newContractor, reportsOf } from './reports';

// «Закрыть прошлые отчёты» (доработки 01.01.2027, правила Р1–Р5; прототип v229 modules/report-past.js).
// Своя организация: окно показывает все просроченные отчёты фирмы — демо-организацию тест не трогает.

const WHY = 'Сдали до подключения к платформе';

test('(версия 229, Р1–Р5) владелец закрывает просроченные отчёты месяца с причиной, отметка в карточке, отмена возвращает статус', async ({
  page,
  baseURL,
}) => {
  test.slow(); // Своя организация, закрытие, карточка и отмена.
  const origin = new URL(baseURL!).origin;
  const api = page.request;
  await orgWithTypes(api, origin);
  const cp = await newContractor(api, origin, { tariff: false });
  // Четвёртый месяц назад: срок сдачи точно прошёл, в какой бы день теста ни запустили.
  const [y, m] = today().split('-').map(Number) as [number, number];
  const month = new Date(Date.UTC(y, m - 5, 1)).toISOString().slice(0, 7);
  await assign(api, origin, {
    contractorId: cp.id,
    reportTypeCode: 'soc',
    fromMonth: `${month}-01`,
  });
  const one = async () =>
    (await reportsOf(api, cp.inn)).find(
      (r) => r.type.code === 'soc' && r.periodStart === `${month}-01`,
    )!;
  const before = await one();
  expect(before.status).toBe('todo');

  await page.goto('/app/reports/overdue');
  await page.locator('[data-report-past]').click();
  const win = page.locator('[data-past-reports]');
  const ok = page.locator('[data-past-ok]');
  await expect(win).toBeVisible();
  // Ничего не отмечено заранее: месяц выбирает человек.
  await expect(win.locator('[data-past-row]')).toHaveCount(0);
  await expect(ok).toBeDisabled();
  await win.locator(`[data-past-month="${month}"]`).click();
  const row = win.locator(`[data-past-row="${before.id}"]`);
  await expect(row).toBeVisible();

  // Без причины не закрывается.
  await ok.click();
  await expect(win).toContainText('Укажите причину');
  await win.locator('[data-past-why]').fill(WHY);
  const closed = page.waitForResponse((r) => r.url().endsWith('/api/reports/past/close'));
  await ok.click();
  expect((await closed).status()).toBe(200);
  await expect(win).toBeHidden();
  await expect.poll(async () => (await one()).status).toBe('submitted');
  // Закрытое окно снимает свою запись истории «Назад»: уходить со страницы — после неё (№ 6).
  await expect
    .poll(() =>
      page.evaluate(
        () => (history.state as Record<string, unknown> | null)?.['__bhOverlay'] === true,
      ),
    )
    .toBe(false);

  // Карточка: кто закрыл и почему; «Отменить» — с той же причиной в окне.
  await page.goto(`/app/reports/all?report=${before.id}`);
  const card = page.getByRole('dialog').filter({ hasText: WHY });
  await expect(card).toContainText('Закрыл владелец');
  const acts = card.getByRole('button', { name: 'Действия' });
  await stillElement(acts);
  await acts.click();
  await page.getByText('Вернуть прежние статусы сдачи и оплаты').click();
  await expect(win).toBeVisible();
  await win.locator('[data-past-why]').fill('Закрыли по ошибке');
  const undone = page.waitForResponse((r) => r.url().endsWith('/api/reports/past/undo'));
  await ok.click();
  expect((await undone).status()).toBe(200);
  await expect.poll(async () => (await one()).status).toBe('todo');
});
