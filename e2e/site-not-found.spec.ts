import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { closeOpened, siteOrg } from './site';

type Dictionary = { texts: Record<string, string> };

/*
 * Сайт организации по адресу buhuchet.kg/<адрес> (доработки 20.12.2026, сайт П2; прототип v212
 * site-public.js). Адрес работающей организации без опубликованного сайта и неизвестный адрес
 * отвечают одинаково: «Страница не найдена» с кодом 404 — по ответу нельзя узнать, есть ли организация.
 */
test.afterEach(closeOpened);

test('(сайт П2) адрес организации без сайта и неизвестный адрес — одна и та же «Страница не найдена», 404', async ({
  page,
  playwright,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  // Своя организация: функция «Сайт» включена, но сайт не опубликован (у демо-организации сайт есть).
  const { slug, owner } = await siteOrg(playwright, origin);
  const { texts } = (await (await owner.get('/api/l10n')).json()) as Dictionary;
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
});
