import { expect, test } from '@playwright/test';
import { DEMO_PASSWORD } from './helpers';

type Dictionary = { lang: string; version: string; texts: Record<string, string> };

test.describe('Этап 1: словарь текстов интерфейса', () => {
  test('(аудит 06.12, Н-60) лендинг и вход несут в разметке только свои тексты, не словарь программы', async ({
    request,
  }) => {
    const { texts } = (await (await request.get('/api/l10n')).json()) as Dictionary;
    // Ключи экранов программы, которых нет ни в части лендинга, ни в части входа (PAGE_TEXTS).
    const program = Object.keys(texts).filter((k) => /^(staff|tasks)\./.test(k));
    expect(program.length).toBeGreaterThan(10);
    for (const path of ['/', '/login']) {
      const html = await (await request.get(path)).text();
      const leaked = program.filter((k) => html.includes(`"${k}"`) || html.includes(`\\"${k}\\"`));
      expect(leaked, path).toEqual([]);
    }
  });

  test('(аудит 06.12, Н-60) словарь программы не загрузился — причина и «Повторить»; после повтора программа открывается', async ({
    page,
  }) => {
    // До страницы входа: она заранее подгружает словарь программы в простое.
    await page.route('**/api/l10n', (route) => route.abort());
    await page.goto('/login');
    await page.getByLabel('Логин').fill('erkin');
    await page.locator('input[type="password"]').fill(DEMO_PASSWORD);
    await page.getByRole('button', { name: 'Войти' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    const retry = page.getByRole('button', { name: 'Повторить' });
    await expect(retry).toBeVisible();
    await page.unroute('**/api/l10n');
    await retry.click();
    await expect(page.locator('main').first()).toBeVisible();
    await expect(retry).toHaveCount(0);
  });

  test('словарь открыт без входа и перепроверяется по версии (ETag, 304)', async ({ request }) => {
    const res = await request.get('/api/l10n');
    expect(res.status()).toBe(200);
    expect(res.headers()['cache-control']).toBe('no-cache');
    const body = (await res.json()) as Dictionary;
    expect(body.lang).toBe('ru');
    expect(res.headers()['etag']).toBe(`"${body.version}"`);
    // Тексты прототипа (refDB.json) и тексты экранов продукта.
    expect(body.texts['nav.home']).toBe('Главная');
    expect(body.texts['health.title']).toBeTruthy();

    const again = await request.get('/api/l10n', {
      headers: { 'if-none-match': res.headers()['etag']! },
    });
    expect(again.status()).toBe(304);
  });

  test('страница приходит с текстами словаря в первом ответе, без мигания', async ({
    page,
    request,
  }) => {
    const { texts } = (await (await request.get('/api/l10n')).json()) as Dictionary;
    // Страница собирается на каждый запрос, и её разметка до выполнения скриптов уже содержит
    // тексты словаря: заголовок — готовым элементом h1, а не только в данных для браузера.
    const res = await request.get('/health');
    expect(res.headers()['cache-control']).toContain('no-store');
    const html = await res.text();
    const title = texts['health.title']!;
    expect(html).toMatch(
      new RegExp(`<h1[^>]*>${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</h1>`),
    );
    expect(html).toContain(`content="${texts['app.description']}"`);

    await page.goto('/health');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(texts['health.title']!);
    // Без входа — только «работает или нет» (docs/deviations.md п. О-9).
    await expect(page.getByTestId('health')).toContainText(texts['health.all_ok']!);
  });
});
