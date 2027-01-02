import { gzipSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { DEMO_PASSWORD, signIn } from './helpers';

// Скорость открытия экранов (docs/decisions.md п. О-129): сколько скрипта скачивает любой экран и сколько
// запросов к серверу делает. Предел превышен — сначала искать причину (окно прямым импортом в оболочке
// вместо `shell/lazy-windows.tsx`, новый счётчик мимо `SHELL_READS`), потом поднимать с записью в решения.

/** Скрипт из разметки страницы, КБ после gzip: общий для всех экранов (02.01.2027 — 535). */
const SHELL_KB = 600;
/** Запросов к API при открытии (02.01.2027: 10, 9 и 17). */
const SCREENS = [
  { path: '/app/cps/all', max: 13 },
  { path: '/app/tasks/mine', max: 12 },
  { path: '/app/home/today', max: 20 },
];

test.beforeEach(async ({ page, baseURL }) => {
  await signIn(page.request, new URL(baseURL!).origin, 'erkin', DEMO_PASSWORD);
});

test('общий скрипт экрана — в пределе', async ({ page }) => {
  const html = await (await page.request.get('/app/cps/all')).text();
  const files = new Set(
    [...html.matchAll(/<script[^>]*src="([^"]+\.js[^"]*)"/g)].map((m) => m[1]!),
  );
  expect(files.size).toBeGreaterThan(5);
  const sizes = await Promise.all(
    [...files].map(async (src) => gzipSync(await (await page.request.get(src)).body()).length),
  );
  const total = Math.round(sizes.reduce((sum, n) => sum + n, 0) / 1000);
  expect(total, `общий скрипт ${total} КБ`).toBeLessThanOrEqual(SHELL_KB);
});

for (const { path, max } of SCREENS) {
  test(`запросов при открытии ${path} — не больше ${max}`, async ({ page }) => {
    const calls: string[] = [];
    let last = Date.now();
    page.on('request', (r) => {
      const url = new URL(r.url());
      // Отчёт браузера о CSP — не запрос экрана.
      if (!url.pathname.startsWith('/api/') || url.pathname === '/api/csp-report') return;
      calls.push(url.pathname);
      last = Date.now();
    });
    await page.goto(path);
    await expect(page.locator('[data-bell]')).toBeVisible();
    // Экран открылся: запросов не было полторы секунды (`networkidle` ждёт и недочитанный ответ 404 логотипа).
    await expect
      .poll(() => calls.includes('/api/reads') && Date.now() - last > 1_500, { timeout: 20_000 })
      .toBe(true);
    expect(calls.length, calls.join('\n')).toBeLessThanOrEqual(max);
  });
}

test('код окон не загрузился — экран остаётся, окно открывается, когда связь вернулась', async ({
  page,
}) => {
  await page.goto('/app/cps/all');
  await expect(page.locator('[data-bell]')).toBeVisible();
  // Код окон уже мог прийти в паузе: новая страница, где части скрипта после показа экрана не приходят.
  let blocked = true;
  await page.addInitScript(() => {
    window.requestIdleCallback = () => 0;
  });
  await page.reload();
  await expect(page.locator('[data-bell]')).toBeVisible();
  await expect(page.locator('[data-screen-loading]')).toHaveCount(0);
  await page.route('**/_next/static/**', (route) =>
    blocked ? route.abort('internetdisconnected') : route.continue(),
  );
  await page.evaluate(() => {
    window.history.pushState(null, '', '/app/cps/all?profile=1');
  });
  await expect(page.getByText('Нет связи с сервером').first()).toBeVisible();
  await expect(page.locator('[data-bell]')).toBeVisible();
  blocked = false;
  await expect(page.getByRole('dialog', { name: 'Мой профиль' })).toBeVisible({ timeout: 15_000 });
});
