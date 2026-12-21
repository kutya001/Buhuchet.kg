import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { DEMO_PASSWORD, signIn } from './helpers';

type Dictionary = { texts: Record<string, string> };

/*
 * Сайт организации по адресу buhuchet.kg/<адрес> (доработки 20.12.2026, сайт П2; прототип v212
 * site-public.js): этап 0 плана стенда — сайтов ещё нет. Адрес работающей организации и неизвестный адрес
 * отвечают одинаково: «Страница не найдена» с кодом 404 — по ответу нельзя узнать, есть ли организация.
 */
test('(сайт П2) адрес организации без сайта и неизвестный адрес — одна и та же «Страница не найдена», 404', async ({
  page,
  playwright,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const api = await playwright.request.newContext({ baseURL: origin });
  try {
    await signIn(api, origin, 'erkin', DEMO_PASSWORD);
    const me = (await (await api.get('/api/auth/me')).json()) as {
      organization: { slug: string | null } | null;
    };
    const slug = me.organization?.slug;
    expect(slug).toBeTruthy();
    const { texts } = (await (await api.get('/api/l10n')).json()) as Dictionary;
    const unknown = `nf-${randomBytes(5).toString('hex')}`;

    const answers: string[] = [];
    for (const path of [`/${slug}`, `/${unknown}`]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(404);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(texts['site.nf.title']!);
      await expect(page.getByText(texts['site.nf.text']!)).toBeVisible();
      await expect(page).toHaveTitle(new RegExp(texts['site.nf.title']!));
      answers.push(await page.locator('[data-site-nf]').innerText());
    }
    // Ни название организации, ни её адрес на странице не появляются.
    expect(answers[0]).toBe(answers[1]);
  } finally {
    await api.dispose();
  }
});
