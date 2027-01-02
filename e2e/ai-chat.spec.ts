import { expect, test, type Locator, type Page } from '@playwright/test';
import { connectClaude, openAiActs } from './claude';
import { dictionary, setPolicy, uniqueWord, type Texts } from './dash';
import { closeWindow, stillElement } from './helpers';
import { orgWithTypes } from './orgs';

// Одобрение изменений прямо в чате и «Как подключить: видео» (версия 224, П1 и П3). Окно рисует сама программа
// Claude: тест отвечает на него тем же повтором запроса. Своя организация на каждый тест.

const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

const VIDEO = {
  id: 'vd-claude',
  title: 'Как работать с Claude',
  kind: 'instr',
  source: 'yt',
  ytId: 'dQw4w9WgXcQ',
  duration: 180,
  module: null,
  tab: null,
  moduleTitle: 'Общее',
  article: null,
  ord: 1,
  description: '',
  chapters: 0,
  cover: false,
  status: 'published',
  off: false,
  publishedAt: '2026-12-26T00:00:00.000Z',
  isNew: false,
  view: null,
};

/** Видео в базу прогона не загружены: ролик подставлен в каталог и в ответ «открыть», остальное отвечает сайт. */
async function withClaudeVideo(page: Page) {
  await page.route('**/api/kb/videos/all', async (route) => {
    const res = await route.fetch();
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { items: object[] };
    await route.fulfill({ response: res, json: { ...body, items: [...body.items, VIDEO] } });
  });
  await page.route('**/api/kb/videos/vd-claude/open', (route) =>
    route.fulfill({
      json: {
        video: VIDEO,
        play: { kind: 'yt', ytId: VIDEO.ytId },
        guide: { chapters: [], cues: [] },
        session: null,
      },
    }),
  );
  // Плеер YouTube тесту не нужен: проверяется окно ролика, а не воспроизведение.
  await page.route(/youtube(-nocookie)?\.com/, (route) => route.abort());
}

/** «?» у ИИ открыт: кнопки «Видео» и «Вся инструкция» (версия 229, Ф4, Ф5). */
async function aiHelp(page: Page, box: Locator) {
  const help = box.locator('[data-feature-help="ai"]');
  await expect(help).toBeVisible();
  await stillElement(help);
  await help.click();
  const pop = page.locator('[data-feature-help-pop="ai"]');
  await expect(pop).toBeVisible();
  return { help, pop };
}

/** «Видео» в «?» открывает ролик, после закрытия человек на том же экране. */
async function watchHelp(page: Page, box: Locator) {
  const { help, pop } = await aiHelp(page, box);
  await noSideScroll(page);
  const url = page.url();
  await pop.locator('[data-feature-help-video="vd-claude"]').click();
  const video = page.getByRole('dialog', { name: VIDEO.title });
  await expect(video).toBeVisible();
  await stillElement(video);
  await closeWindow(video);
  await expect(help).toBeVisible();
  expect(page.url()).toBe(url);
}

/** Кнопка открывает ролик, после закрытия человек на том же экране. */
async function watch(page: Page, button: Locator) {
  await expect(button).toBeVisible();
  await stillElement(button);
  const url = page.url();
  await button.click();
  const video = page.getByRole('dialog', { name: VIDEO.title });
  await expect(video).toBeVisible();
  await stillElement(video);
  await closeWindow(video);
  await expect(button).toBeVisible();
  expect(page.url()).toBe(url);
}

test('(версия 224, П3) «?» у ИИ: видео и статья в настройках при выключенном ИИ, в «Журнале ИИ» и в «Моём профиле»; ролик закрыли — тот же экран', async ({
  page,
  baseURL,
}) => {
  test.slow(); // новая организация и три экрана
  const origin = new URL(baseURL!).origin;
  await orgWithTypes(page.request, origin, false);
  const tx: Texts = await dictionary(page.request);
  await withClaudeVideo(page);

  await page.goto('/app/org/settings');
  await watchHelp(page, page.locator('[data-ai-org]'));

  await page.goto('/app/org/ailog');
  await watchHelp(page, page.locator('[data-ai-org-log]'));
  await noSideScroll(page);

  await page.goto('/app/home/today?profile=1');
  const mine = page
    .getByRole('dialog', { name: tx['profile.title']! })
    .locator('[data-profile-ai="off"]');
  await expect(mine).toContainText(tx['ai.stop.org']!);
  const { pop } = await aiHelp(page, mine);
  await pop.locator('[data-feature-help-article]').click();
  await expect(page.locator('[data-kb-article="a_ai"]')).toBeVisible();
});

test('(версия 224, П4 и П5) видео в новости и статье: кнопка с названием открывает ролик; ролика нет — нет и кнопки', async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  await orgWithTypes(page.request, origin, false);
  const item = page.locator('[data-news="v222"]');
  const news = item.locator('[data-news-md]');
  const article = page.locator('[data-kb-article="a_ai"]');

  const catalog = page.waitForResponse((r) => r.url().endsWith('/api/kb/videos/all'));
  await page.goto('/app/kb/news?news=v222');
  await expect(news).toBeVisible();
  expect((await catalog).status()).toBe(200);
  await expect(item.locator('[data-news-videos] button')).toHaveCount(0);

  await withClaudeVideo(page);
  await page.goto('/app/kb/news?news=v222');
  // Кнопка — над текстом новости, в самом тексте её больше нет (версия 229, Ф3).
  const inNews = item.locator('[data-news-videos] button');
  await expect(inNews).toContainText(VIDEO.title);
  await noSideScroll(page);
  // Параметр ссылки уходит из адреса чуть позже, чем открывается новость: `watch` сверяет адрес.
  await expect(page).toHaveURL(/\/app\/kb\/news$/);
  await watch(page, inNews);

  await page.goto('/app/kb/arts?article=a_ai');
  const inArticle = article.locator('.md-vid').first();
  await expect(inArticle).toContainText(VIDEO.title);
  await inArticle.click();
  await expect(page.getByRole('dialog', { name: VIDEO.title })).toBeVisible();
});

test('(версия 224, П1) одобрение в чате: отмеченная строка записана без перехода на сайт и видна в «Журнале ИИ»; владелец выключил — ИИ даёт ссылку и причину', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow(); // своя организация и вход Claude
  const origin = new URL(baseURL!).origin;
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    await orgWithTypes(page.request, origin, false);
    await setPolicy(page.request, origin, { aiEnabled: true });
    await openAiActs(page.request, origin, ['tasks']);
    const tx: Texts = await dictionary(page.request);
    const claude = await connectClaude(page.request, outside, origin);
    const [first, second] = [uniqueWord('Акт'), uniqueWord('Договор')];
    const input = {
      tasks: [first, second].map((title) => ({ title, due: '2099-12-30' })),
    };
    const asked = await claude.window('propose_tasks', input);
    expect(asked.message).toContain(tx['ai.chat.do.tasks']!);
    expect(asked.lines.map((l) => l.title).join('\n')).toContain(second);
    const done = await asked.approve([asked.lines[0]!.const]);
    expect(done).toContain(tx['ai.chat.written']!.split('{')[0]!);
    const res = await page.request.get('/api/tasks?size=all', { maxRetries: 2 });
    expect(res.status(), await res.text()).toBe(200);
    const tasks = (await res.json()) as { items: { title: string }[] };
    expect(tasks.items.map((x) => x.title)).toEqual([first]);

    await page.goto('/app/org/ailog');
    await expect(
      page.locator('[data-id]').filter({ hasText: tx['ai.log.res.accepted_chat']! }),
    ).toHaveCount(1);

    await page.goto('/app/org/settings');
    const chat = page.locator('[data-ai-org-chat]').getByRole('switch');
    await expect(chat).toBeChecked();
    await stillElement(chat);
    await chat.click();
    await expect(
      page.getByRole('status').filter({ hasText: tx['ai.chat.switch_off']! }),
    ).toBeVisible();
    const link = await claude.ask('propose_tasks', input);
    expect(link).toContain('/app?ai=');
    expect(link).toContain(tx['ai.chat.site.off']!);
  } finally {
    await outside.dispose();
  }
});

test('(версия 224, П1) карточка в чате без окна: снятая строка не записана, «Одобрить» пишет без перехода на сайт', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow(); // своя организация и вход Claude
  const origin = new URL(baseURL!).origin;
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    await orgWithTypes(page.request, origin, false);
    await setPolicy(page.request, origin, { aiEnabled: true });
    await openAiActs(page.request, origin, ['tasks']);
    const tx: Texts = await dictionary(page.request);
    const claude = await connectClaude(page.request, outside, origin);
    const [first, second] = [uniqueWord('Акт'), uniqueWord('Договор')];
    const input = { tasks: [first, second].map((title) => ({ title, due: '2099-12-30' })) };
    const { frame } = await claude.card(page, 'propose_tasks', input);
    const box = frame.getByRole('checkbox', { name: second });
    await expect(box).toBeEnabled();
    const wide = await frame
      .locator('body')
      .evaluate((b) => b.ownerDocument.documentElement.scrollWidth - b.clientWidth);
    expect(wide).toBeLessThanOrEqual(0);
    await box.uncheck();
    await frame.getByRole('button', { name: tx['ai.chat.card_yes']!, exact: true }).click();
    await expect(frame.getByRole('status')).toContainText(tx['ai.chat.written']!.split('{')[0]!);
    await expect(frame.getByRole('checkbox')).toHaveCount(0);
    const res = await page.request.get('/api/tasks?size=all', { maxRetries: 2 });
    expect(res.status(), await res.text()).toBe(200);
    const tasks = (await res.json()) as { items: { title: string }[] };
    expect(tasks.items.map((x) => x.title)).toEqual([first]);
  } finally {
    await outside.dispose();
  }
});

test('(версия 224, П1) карточка в чате: «Отклонить» ничего не записывает, открытая заново — без кнопок', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow(); // своя организация и вход Claude
  const origin = new URL(baseURL!).origin;
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    await orgWithTypes(page.request, origin, false);
    await setPolicy(page.request, origin, { aiEnabled: true });
    await openAiActs(page.request, origin, ['tasks']);
    const tx: Texts = await dictionary(page.request);
    const claude = await connectClaude(page.request, outside, origin);
    const { frame, reopen } = await claude.card(page, 'propose_tasks', {
      tasks: [{ title: uniqueWord('Акт'), due: '2099-12-30' }],
    });
    const button = (key: string) => frame.getByRole('button', { name: tx[key]!, exact: true });
    await expect(button('ai.chat.card_no')).toBeEnabled();
    await button('ai.chat.card_no').click();
    await expect(button('ai.chat.card_no')).toBeHidden();
    await reopen();
    await expect(frame.getByRole('status')).toHaveText(tx['ai.prop.over']!);
    await expect(button('ai.chat.card_site')).toBeVisible();
    await expect(button('ai.chat.card_yes')).toBeHidden();
    const res = await page.request.get('/api/tasks?size=all', { maxRetries: 2 });
    expect(res.status(), await res.text()).toBe(200);
    expect(((await res.json()) as { items: unknown[] }).items).toEqual([]);
  } finally {
    await outside.dispose();
  }
});
