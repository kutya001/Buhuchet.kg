import { expect, test } from '@playwright/test';
import { newOrgOwner } from './helpers';

// CSP страниц (аудит 06.12.2026, Н-56): ни лендинг, ни вход, ни страницы программы не нарушают
// политику — ни свои скрипты (nonce, отпечатки строк первой загрузки), ни Zod (`new Function`, его
// выключает строка ZOD_BOOT в <head>). Браузер сообщает о нарушении событием
// `securitypolicyviolation` и в режиме наблюдения — тест ловит его до включения запрета скриптов.

type Violation = { directive: string; blocked: string; source: string; page: string };

test.describe('CSP страниц', () => {
  test('лендинг, вход и программа — без нарушений политики; включённая часть — в заголовке', async ({
    page,
    baseURL,
  }) => {
    // Своя организация (db:create-org) и пять страниц — дольше обычного теста.
    test.setTimeout(90_000);
    const found: Violation[] = [];
    await page.exposeFunction('__cspViolation', (v: Violation) => found.push(v));
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) => {
        (window as unknown as { __cspViolation: (v: unknown) => void }).__cspViolation({
          directive: e.effectiveDirective,
          blocked: e.blockedURI,
          source: e.sourceFile,
          page: location.pathname,
        });
      });
    });

    const landing = await page.goto('/');
    const headers = landing!.headers();
    expect(headers['content-security-policy']).toContain("object-src 'none'");
    expect(headers['content-security-policy']).toContain("base-uri 'self'");
    expect(headers['content-security-policy-report-only']).toMatch(
      /script-src 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/,
    );
    await expect(page.locator('.lp-wrap').first()).toBeVisible();

    await page.goto('/login');
    await expect(page.locator('input[type="password"]')).toBeVisible();

    await newOrgOwner(page.request, new URL(baseURL!).origin);
    for (const path of ['/app/home/today', '/app/contractors', '/app/reports']) {
      await page.goto(path);
      await expect(page.locator('main').first()).toBeVisible();
    }
    // Событие о нарушении браузер посылает сразу при попытке; страницы программы загружены (ждали их
    // разметку), а части экранов, которые они подгружают, — до появления содержимого `main`.
    expect(found).toEqual([]);
  });
});
