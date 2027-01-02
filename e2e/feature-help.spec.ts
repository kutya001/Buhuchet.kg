import { expect, test } from '@playwright/test';
import { newOrgOwner, stillElement } from './helpers';
import { dictionary, setPolicy } from './dash';

// «?» у функций, ссылки новости и видео модуля по вкладкам (доработки 02.01.2027, Ф1–Ф7; прототип v229
// modules/feat-help.js). Своя организация; ролики подставлены в каталог, база прогона не меняется.

const video = (id: string, title: string, module: string, tab: string | null, ord: number) => ({
  id,
  title,
  kind: 'instr',
  source: 'yt',
  ytId: 'dQw4w9WgXcQ',
  duration: 60,
  module,
  moduleTitle: 'Учёт',
  tab,
  article: null,
  ord,
  description: '',
  chapters: 0,
  cover: false,
  status: 'published',
  off: false,
  publishedAt: '2027-01-02T00:00:00.000Z',
  isNew: false,
  view: null,
});

test('(версия 229, Ф1, Ф2, Ф4) новость ведёт к переключателю «Учёта»; «?» рядом объясняет, открывает видео и статью ещё выключенной функции', async ({
  page,
  baseURL,
}) => {
  test.slow(); // Своя организация и четыре экрана.
  const origin = new URL(baseURL!).origin;
  await newOrgOwner(page.request, origin);
  const tx = await dictionary(page.request);
  const on = video('vd-ma-on', 'Как включить учёт', 'ma', 'on', 1);
  await page.route('**/api/kb/videos/all', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { off: object[] };
    await route.fulfill({ response: res, json: { ...body, off: [on] } });
  });
  await page.route('**/api/kb/videos/vd-ma-on/open', (route) =>
    route.fulfill({
      json: {
        video: on,
        play: { kind: 'yt', ytId: on.ytId },
        guide: { chapters: [], cues: [] },
        session: null,
      },
    }),
  );
  await page.route(/youtube(-nocookie)?\.com/, (route) => route.abort());

  await page.goto('/app/kb/news?news=v229');
  const link = page.locator('[data-news="v229"] [data-news-link="feat:mgmt"]').first();
  await expect(link).toBeVisible();
  await stillElement(link);
  await link.click();
  await expect(page).toHaveURL(/\/app\/org\/policy/);

  const help = page.locator('[data-feature-help="mgmt"]');
  await expect(help).toBeInViewport();
  await stillElement(help);
  await help.click();
  const pop = page.locator('[data-feature-help-pop="mgmt"]');
  await expect(pop).toContainText(tx['fh.how']!);
  await expect(pop).toContainText(tx['fh.edit']!);
  await pop.locator('[data-feature-help-video="vd-ma-on"]').click();
  const win = page.getByRole('dialog', { name: on.title });
  await expect(win).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(win).toBeHidden();

  await help.click();
  await pop.locator('[data-feature-help-article]').click();
  await expect(page.locator('[data-kb-article="a_ma1"]')).toBeVisible();
});

test('(версия 229, Ф6) «Видео» у «?» модуля: список по вкладкам, открытая — первой', async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  await newOrgOwner(page.request, origin);
  await setPolicy(page.request, origin, { features: { mgmt: true } });
  const list = [
    video('vd-t-main', 'Главное за минуту', 'ma', 'main', 1),
    video('vd-t-pay', 'Зарплата по шагам', 'ma', 'pay', 2),
    video('vd-t-all', 'Весь учёт', 'ma', null, 3),
  ];
  await page.route('**/api/kb/videos/all', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { items: object[] };
    await route.fulfill({ response: res, json: { ...body, items: list } });
  });
  await page.goto('/app/ma/pay');
  await page.getByRole('button', { name: 'Что здесь: подсказка по модулю' }).click();
  await page.locator('[data-module-help-video]').click();
  const cards = page.locator('[data-module-videos] [data-video-open]');
  await expect(cards).toHaveText([/Зарплата по шагам/, /Весь учёт/, /Главное за минуту/]);
  await expect(cards.first()).toContainText('эта вкладка');
});
