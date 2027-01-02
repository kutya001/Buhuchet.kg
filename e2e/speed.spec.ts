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
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (url.pathname.startsWith('/api/')) calls.push(url.pathname);
    });
    const counted = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/reads');
    await page.goto(path);
    expect((await counted).status()).toBe(200);
    await page.waitForLoadState('networkidle');
    expect(calls.length, calls.join('\n')).toBeLessThanOrEqual(max);
  });
}
