import { expect, test } from '@playwright/test';
import { newOrgOwner } from './helpers';

// «Нет связи» (аудит 06.12.2026, Н-29; ТЗ «Доработки 06.12.2026» П20; в прототипе полосы нет —
// docs/deviations.md п. О-152): браузер потерял связь — сверху полоса «Нет связи. Изменения не
// сохранятся, пока связь не вернётся»; связь вернулась — полоса уходит, открытый экран перечитывается.

test.describe('Нет связи', () => {
  test('(П20) пропала связь — полоса сверху; вернулась — полоса уходит, данные экрана перечитываются', async ({
    page,
    baseURL,
  }) => {
    await newOrgOwner(page.request, new URL(baseURL!).origin);
    const res = await page.request.get('/api/l10n', { maxRetries: 2 });
    expect(res.status()).toBe(200);
    const text = ((await res.json()) as { texts: Record<string, string> }).texts['shell.offline'];
    expect(text).toBeTruthy();

    await page.goto('/app/home/today');
    await expect(page.locator('[data-home-summary]')).toBeVisible();
    const bar = page.locator('[data-offline]');
    await expect(bar).toHaveCount(0);

    await page.context().setOffline(true);
    await expect(bar).toBeVisible();
    await expect(bar).toHaveText(text!);

    const reread = page.waitForRequest((r) => new URL(r.url()).pathname.startsWith('/api/home'));
    await page.context().setOffline(false);
    await expect(bar).toHaveCount(0);
    await reread;
  });
});
