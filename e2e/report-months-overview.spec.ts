import { expect, test } from '@playwright/test';
import { DEMO_PASSWORD, signIn } from './helpers';

// Доработки 03.12.2026 (ТЗ ред. 274–275; прототип v187 `rmOvHtml`, `rmOvBind`, `rmTypeF`): обзор «Какие
// отчёты в каком месяце» вкладки «По месяцам» — название вида отбирает список месяца по этому виду,
// повторное нажатие снимает отбор; на ПК подсвечены строка и столбец месяца под курсором. Тест только
// читает отчёты демо-организации и меняет фильтр своего списка на экране. Ждёт состояние экрана, а не
// запросы: список того же месяца и фильтра берётся из кеша без запроса (docs/typical-mistakes.md № 107).

/** Следующий месяц «ГГГГ-ММ». */
function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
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
    const grid = (m: string) => page.locator(`[data-months-grid="${m}"]`);
    const chip = (m: string) => grid(m).locator('[data-chip="type"]');
    await expect(grid(month)).toBeVisible();
    await expect(chip(month)).toHaveCount(0);

    const picks = ov.locator('[data-ov-type-pick]');
    await expect(picks.first()).toBeVisible();
    await expect(ov.locator('[aria-pressed="true"]')).toHaveCount(0);
    const type = (await picks.first().getAttribute('data-ov-type-pick'))!;
    const pick = ov.locator(`[data-ov-type-pick="${type}"]`);
    const row = ov.locator(`tbody tr:has([data-ov-type-pick="${type}"])`);

    // Название вида: список того же месяца — только этот вид, строка выделена.
    await pick.click();
    await expect(chip(month)).toContainText(type);
    await expect(ov.locator(`thead [data-sel] [data-ov-month="${month}"]`)).toHaveCount(1);
    await expect(pick).toHaveAttribute('aria-pressed', 'true');
    await expect(row).toHaveAttribute('data-on', '');
    await expect(ov.locator('tbody tr[data-on]')).toHaveCount(1);

    // Стрелка месяца отбор не снимает (прототип: фильтры списка при смене месяца остаются).
    const next = nextMonth(month);
    await page.locator('[data-months-move="1"]').click();
    await expect(chip(next)).toContainText(type);
    await expect(pick).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-months-move="-1"]').click();
    await expect(chip(month)).toContainText(type);

    // Повторное нажатие — все виды, выделения нет.
    await pick.click();
    await expect(grid(month)).toBeVisible();
    await expect(chip(month)).toHaveCount(0);
    await expect(pick).toHaveAttribute('aria-pressed', 'false');
    await expect(ov.locator('tbody tr[data-on]')).toHaveCount(0);

    // Клетка вида тоже отбирает список по виду — строка её вида выделена (прототип `rmTypeF`).
    const cell = ov.locator('[data-ov-cell][data-ov-type]').first();
    const cellMonth = (await cell.getAttribute('data-ov-cell'))!;
    const cellType = (await cell.getAttribute('data-ov-type'))!;
    await cell.click();
    await expect(chip(cellMonth)).toContainText(cellType);
    await expect(ov.locator(`thead [data-sel] [data-ov-month="${cellMonth}"]`)).toHaveCount(1);
    await expect(ov.locator(`[data-ov-type-pick="${cellType}"]`)).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // На телефоне наведения нет — столбец не подсвечивается и после касаний.
    if (isMobile) {
      await expect(ov.locator('thead th[data-col]')).toHaveCount(0);
      return;
    }
    // На ПК: под курсором — столбец месяца (метка у заголовка) и строка (поверх фона первого столбца).
    const code = (await ov.locator('tbody tr:not([data-on])').first().getAttribute('data-ov-row'))!;
    const other = ov.locator(`tbody tr[data-ov-row="${code}"]`);
    const colMonth = (await ov
      .locator('thead [data-ov-month]')
      .nth(2)
      .getAttribute('data-ov-month'))!;
    await other.locator('td').nth(2).hover();
    await expect(ov.locator('thead th[data-col]')).toHaveCount(1);
    await expect(ov.locator(`thead th[data-col] [data-ov-month="${colMonth}"]`)).toHaveCount(1);
    await expect(other.locator('th').first()).not.toHaveCSS('background-image', 'none');
    await page.mouse.move(0, 0);
    await expect(ov.locator('thead th[data-col]')).toHaveCount(0);
  });
});
