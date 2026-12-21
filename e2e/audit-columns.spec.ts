import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { dictionary } from './dash';
import { openColumns, phoneTableView } from './helpers';
import { orgWithTypes } from './orgs';
import { newContractor } from './reports';
import { tinyPdf } from './view-files';

// Мини-доработки 20.12.2026, П5 (прототип v214 `contractors.js`): в списке контрагентов — новые скрытые
// столбцы со счётчиками из связанных записей; включаются в «Столбцах», числа считает сервер.

/** Загрузить файл контрагента через API, как браузер: начать → PUT в хранилище → закончить. */
async function cpFile(api: APIRequestContext, origin: string, contractorId: string, name: string) {
  const body = tinyPdf();
  const start = await api.post('/api/files/uploads', {
    headers: { origin },
    data: { source: { kind: 'manual', id: null }, contractorId, name, size: body.length },
  });
  expect(start.status(), await start.text()).toBe(201);
  const ticket = (await start.json()) as {
    id: string;
    upload: { url: string; headers: Record<string, string> };
  };
  const put = await api.put(ticket.upload.url, { headers: ticket.upload.headers, data: body });
  expect(put.status(), await put.text()).toBe(200);
  const done = await api.post(`/api/files/${ticket.id}/complete`, { headers: { origin } });
  expect(done.status(), await done.text()).toBe(200);
}

/** Ячейка строки в столбце `key`: место столбца — по заголовкам таблицы (с колонкой галочек). */
async function cell(page: Page, rowId: string, key: string) {
  const at = await page
    .locator('[data-grid] thead tr')
    .first()
    .locator('th')
    .evaluateAll((ths, k) => ths.findIndex((th) => th.getAttribute('data-column') === k), key);
  expect(at, `столбец ${key}`).toBeGreaterThanOrEqual(0);
  return page.locator(`[data-grid] tbody [data-id="${rowId}"] td`).nth(at);
}

test('(доработки 20.12.2026, мини П5) контрагенты: «Отчётов всего» и «Файлов» скрыты, включаются в «Столбцах» и считают записи контрагента', async ({
  page,
  baseURL,
  isMobile,
}) => {
  const origin = new URL(baseURL!).origin;
  const t = await dictionary(page.request);
  // Своя организация без видов отчётов: у нового контрагента отчётов нет, файлов — два.
  await orgWithTypes(page.request, origin, false);
  const cp = await newContractor(page.request, origin, { tariff: false });
  await cpFile(page.request, origin, cp.id, 'акт-1.pdf');
  await cpFile(page.request, origin, cp.id, 'акт-2.pdf');

  await page.goto('/app/cps/all');
  await expect(page.locator('[data-grid] [data-id]').first()).toBeVisible();
  if (isMobile) await phoneTableView(page);
  const heads = page.locator('[data-grid] th[data-column]');
  await expect(heads.first()).toBeVisible();
  await expect(page.locator('[data-grid] th[data-column="filesCount"]')).toHaveCount(0);
  await expect(page.locator('[data-grid] th[data-column="reportsAll"]')).toHaveCount(0);

  const panel = await openColumns(page);
  await panel.getByRole('checkbox', { name: t['cp.col.reports_all']!, exact: true }).check();
  await panel.getByRole('checkbox', { name: t['cp.col.files']!, exact: true }).check();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page.locator('[data-grid] th[data-column="filesCount"]')).toBeVisible();
  await expect(await cell(page, cp.id, 'filesCount')).toHaveText('2');
  await expect(await cell(page, cp.id, 'reportsAll')).toHaveText('0');
});
