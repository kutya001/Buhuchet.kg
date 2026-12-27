import { expect, test, type Page } from '@playwright/test';
import { connectClaude, openAiActs } from './claude';
import { dictionary, setPolicy, uniqueWord, type Texts } from './dash';
import { stillElement } from './helpers';
import { orgWithTypes } from './orgs';

// Одобрение изменений прямо в чате и «Как подключить: видео» (версия 224, П1 и П3). Окно рисует сама программа
// Claude: тест отвечает на него тем же повтором запроса. Своя организация на каждый тест.

const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

/** Видео в каталог прогона не загружены: подставляем один ролик, остальное отвечает сайт. */
async function withClaudeVideo(page: Page) {
  await page.route('**/api/kb/videos/all', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { items: object[] };
    const video = {
      id: 'vd-claude',
      title: 'Как работать с Claude',
      kind: 'instr',
      source: 'file',
      ytId: null,
      duration: 180,
      module: null,
      moduleTitle: 'Общее',
      article: 'a_ai',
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
    await route.fulfill({ response: res, json: { ...body, items: [...body.items, video] } });
  });
}

test('(версия 224, П3) «Как подключить: видео» и статья: в настройках при выключенном ИИ, в «Журнале ИИ» и в «Моём профиле»', async ({
  page,
  baseURL,
}) => {
  test.slow(); // новая организация и три экрана
  const origin = new URL(baseURL!).origin;
  await orgWithTypes(page.request, origin, false);
  const tx: Texts = await dictionary(page.request);
  await withClaudeVideo(page);

  await page.goto('/app/org/settings');
  const box = page.locator('[data-ai-org]');
  await expect(box.locator('[data-ai-video-open]')).toHaveText(tx['ai.vid.open']!);
  await noSideScroll(page);
  const opened = page.waitForRequest(
    (r) => r.method() === 'POST' && r.url().endsWith('/api/kb/videos/vd-claude/open'),
  );
  await box.locator('[data-ai-video-open]').click();
  await opened;

  await page.goto('/app/org/ailog');
  const log = page.locator('[data-ai-org-log]');
  await expect(log.locator('[data-ai-video-open]')).toBeVisible();
  await noSideScroll(page);

  await page.goto('/app/home/today?profile=1');
  const mine = page
    .getByRole('dialog', { name: tx['profile.title']! })
    .locator('[data-profile-ai="off"]');
  await expect(mine).toContainText(tx['ai.stop.org']!);
  await expect(mine.locator('[data-ai-video-open]')).toBeVisible();
  await stillElement(mine);
  await mine.locator('[data-ai-article]').click();
  await expect(page.locator('[data-kb-article="a_ai"]')).toBeVisible();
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
    const tasks = (await (
      await page.request.get('/api/tasks?size=all', { maxRetries: 2 })
    ).json()) as { items: { title: string }[] };
    expect(tasks.items.map((x) => x.title)).toEqual([first]);

    await page.goto('/app/org/ailog');
    await expect(
      page.locator('[data-id]').filter({ hasText: tx['ai.log.res.accepted_chat']! }),
    ).toHaveCount(1);

    await page.goto('/app/org/settings');
    const chat = page.locator('[data-ai-org-chat]').getByRole('switch');
    await expect(chat).toBeChecked();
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
