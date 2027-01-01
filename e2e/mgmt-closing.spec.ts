import { expect, test, type Page } from '@playwright/test';
import { defaultResponsible, newOrgOwner } from './helpers';
import { today } from './everyday';

// «Учёт» → «Закрытие месяца» (доработки 01.01.2027, правила Н1–Н10 и О1–О8; прототип v229 modules/mgmt-close.js).
// Своя организация: закрытый месяц запирает отчёты, задачи и деньги — демо-организацию тест не трогает.

const SOM = 100;
const shift = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};

/** Фирма с «Учётом» с прошлого месяца: один расход и одна несделанная задача того месяца. */
async function firm(page: Page, origin: string) {
  const api = page.request;
  await newOrgOwner(api, origin);
  const send = async (method: 'post' | 'put' | 'patch', url: string, data: object) => {
    const res = await api[method](url, { headers: { origin }, data });
    expect(res.ok(), `${url}: ${await res.text()}`).toBe(true);
    return (await res.json()) as { id: string };
  };
  const read = async <T>(url: string) => (await (await api.get(url)).json()) as T;
  const { version } = await read<{ version: number }>('/api/org/policy');
  await send('patch', '/api/org/policy', {
    version,
    features: { taxpay: true, accounts: true, finops: true, mgmt: true },
  });
  const month = shift(today().slice(0, 7), -1);
  const settings = await read<{ version: number }>('/api/mgmt/money/settings');
  await send('put', '/api/mgmt/money/settings', { version: settings.version, month });
  const { categories } = await read<{ categories: { id: string; name: string }[] }>(
    '/api/mgmt/money/form',
  );
  const expense = (note: string, sum = 1_500) => ({
    amount: sum * SOM,
    categoryId: categories.find((c) => c.name === 'Аренда')!.id,
    month,
    note,
    pay: { account: 'cash', date: `${month}-10` },
  });
  await send('post', '/api/mgmt/money/expenses', expense('Офис'));
  const options = await read<{ categories: { code: string }[] }>('/api/tasks/form-options');
  await send('post', '/api/tasks', {
    title: 'Сверить акты',
    description: '',
    categoryCode: options.categories[0]!.code,
    contractorId: null,
    executorEmployeeId: await defaultResponsible(api),
    term: 'day',
    dueDate: `${month}-20`,
    needFile: false,
    confirm: false,
  });
  /** Ещё один расход закрытого месяца: статус ответа; суммы разные, чтобы не вышло «похоже на повтор». */
  const late = async (note: string, sum: number) =>
    (
      await api.post('/api/mgmt/money/expenses', { headers: { origin }, data: expense(note, sum) })
    ).status();
  return { late };
}

test('(доработки 01.01.2027, Н1–Н8, О1–О5) закрыть месяц: перенос задач, отказ в записи, доступ к разделу, открыть заново', async ({
  page,
  baseURL,
}) => {
  const { late } = await firm(page, new URL(baseURL!).origin);

  // Документ — одним нажатием, месяц выбирать не нужно: самый ранний незакрытый.
  await page.goto('/app/ma/close');
  await page.getByRole('button', { name: 'Закрытие месяца', exact: true }).last().click();
  const doc = page.locator('[data-mac-doc]');
  await expect(doc).toContainText('Черновик');
  const close = page.locator('[data-mac-close]');

  // Несделанная задача не даёт закрыть: её переносят.
  await expect(doc.locator('[data-mac-cond="task"]')).toContainText('осталось: 1');
  await doc.getByRole('button', { name: 'Перенести' }).click();
  await expect(page.locator('[data-mac-move]')).toContainText('Сверить акты');
  await page.locator('[data-mac-move-ok]').click();
  await expect(page.locator('[data-mac-move]')).toBeHidden();

  await close.click();
  await page
    .getByRole('dialog', { name: /^Закрыть .+\?$/ })
    .getByRole('button', { name: 'Закрыть месяц' })
    .click();
  await expect(doc).toContainText('Доступ к закрытому месяцу');
  expect(await late('После закрытия', 100)).toBe(409);

  // Владелец открывает один раздел — с причиной; запись проходит, а итоги показывают, что изменилось.
  await page.locator('[data-mac-access]').getByText('Операции «Учёта»').click();
  await page.locator('[data-mac-reason]').fill('Забыли счёт за аренду');
  await page.locator('[data-mac-reason-ok]').click();
  await expect(page.locator('[data-mac-reason-form]')).toBeHidden();
  expect(await late('Забытый счёт', 200)).toBe(201);
  await page.reload();
  await page.getByText('Закрытие № 1').first().click();
  await expect(doc).toContainText('Изменилось после закрытия');
  await page.locator('[data-mac-accept]').click();
  await page
    .getByRole('dialog')
    .last()
    .getByRole('button', { name: /Принять/ })
    .click();
  await expect(doc).not.toContainText('Изменилось после закрытия');

  // Открыть целиком — с причиной: месяц снова черновик с условиями.
  await page.locator('[data-mac-reopen]').click();
  await page.locator('[data-mac-reason]').fill('Пересчитываем аренду');
  await page.locator('[data-mac-reason-ok]').click();
  await expect(close).toBeVisible();
  expect(await late('После открытия', 300)).toBe(201);
});
