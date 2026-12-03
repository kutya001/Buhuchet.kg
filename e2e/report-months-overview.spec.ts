import { expect, test, type Page, type Request } from '@playwright/test';
import { DEMO_PASSWORD, signIn } from './helpers';

// Доработки 03.12.2026 (ТЗ ред. 274; прототип v187 `rmOvHtml`, `rmOvBind`, `rmTypeF`): обзор «Какие
// отчёты в каком месяце» вкладки «По месяцам» — название вида отбирает список месяца по этому виду,
// повторное нажатие снимает отбор; на ПК подсвечены строка и столбец месяца под курсором. Тест только
// читает отчёты демо-организации и меняет фильтр своего списка на экране.

/** Следующий месяц «ГГГГ-ММ». */
function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** Запрос списка отчётов месяца: с фильтром по виду `type` или (`null`) без фильтра по виду. */
function monthList(page: Page, month: string, type: string | null): Promise<Request> {
  return page.waitForRequest((r) => {
    const u = new URL(r.url());
    if (u.pathname !== '/api/reports' || u.searchParams.get('month') !== month) return false;
    const filters = u.searchParams.get('filters') ?? '';
    return type ? filters.includes(JSON.stringify(type)) : !filters.includes('"type"');
  });
}

test.describe('Доработки 03.12.2026: обзор «Какие отчёты в каком месяце» — подсветка и отбор по виду', () => {
  test('(доработки 03.12.2026, обзор) название вида оставляет в списке месяца только этот вид и выделяет строку, повторное нажатие показывает все виды, месяц не меняется; на ПК строка и столбец под курсором подсвечены', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    await signIn(page.request, new URL(baseURL!).origin, 'erkin', DEMO_PASSWORD);
    await page.goto('/app/reports/months');
    const ov = page.locator('[data-months-overview]');
    await expect(ov.locator('[data-ov-month]')).toHaveCount(12);
    if (isMobile) await ov.locator('summary').click();
    await expect(ov).toHaveJSProperty('open', true);
    const month = (await ov
      .locator('thead [data-sel] [data-ov-month]')
      .getAttribute('data-ov-month'))!;

    const picks = ov.locator('[data-ov-type-pick]');
    await expect(picks.first()).toBeVisible();
    await expect(ov.locator('[aria-pressed="true"]')).toHaveCount(0);
    const type = (await picks.first().getAttribute('data-ov-type-pick'))!;
    const first = ov.locator(`[data-ov-type-pick="${type}"]`);
    const row = ov.locator(`tbody tr:has([data-ov-type-pick="${type}"])`);

    // Название вида: список того же месяца — только этот вид, строка выделена.
    const only = monthList(page, month, type);
    await first.click();
    await only;
    await expect(page.locator(`[data-months-grid="${month}"]`)).toBeVisible();
    await expect(ov.locator(`thead [data-sel] [data-ov-month="${month}"]`)).toHaveCount(1);
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await expect(row).toHaveAttribute('data-on', '');
    await expect(ov.locator('tbody tr[data-on]')).toHaveCount(1);

    // Стрелка месяца отбор не снимает (прототип: фильтры списка при смене месяца остаются).
    const next = nextMonth(month);
    const moved = monthList(page, next, type);
    await page.locator('[data-months-move="1"]').click();
    await moved;
    await expect(page.locator(`[data-months-grid="${next}"]`)).toBeVisible();
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    const back = monthList(page, month, type);
    await page.locator('[data-months-move="-1"]').click();
    await back;
    await expect(page.locator(`[data-months-grid="${month}"]`)).toBeVisible();

    // Повторное нажатие — все виды, выделения нет.
    const all = monthList(page, month, null);
    await first.click();
    await all;
    await expect(first).toHaveAttribute('aria-pressed', 'false');
    await expect(ov.locator('tbody tr[data-on]')).toHaveCount(0);

    // Клетка вида тоже отбирает список по виду — строка её вида выделена (прототип `rmTypeF`).
    const cell = ov.locator('[data-ov-cell][data-ov-type]').first();
    const cellMonth = (await cell.getAttribute('data-ov-cell'))!;
    const cellType = (await cell.getAttribute('data-ov-type'))!;
    const byCell = monthList(page, cellMonth, cellType);
    await cell.click();
    await byCell;
    await expect(ov.locator(`[data-ov-type-pick="${cellType}"]`)).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    if (isMobile) return;
    // На ПК: под курсором — столбец месяца (метка у заголовка) и строка (поверх фона первого столбца).
    const other = ov.locator('tbody tr:not([data-on])').first();
    const target = other.locator('td').nth(2);
    await target.hover();
    const colMonth = await ov.locator('thead [data-ov-month]').nth(2).getAttribute('data-ov-month');
    await expect(ov.locator('thead th[data-col]')).toHaveCount(1);
    await expect(ov.locator(`thead th[data-col] [data-ov-month="${colMonth}"]`)).toHaveCount(1);
    await expect(other.locator('th').first()).not.toHaveCSS('background-image', 'none');
    await page.mouse.move(0, 0);
    await expect(ov.locator('thead th[data-col]')).toHaveCount(0);
  });
});
