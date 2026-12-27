import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { connectClaude, openAiActs } from './claude';
import { contractor, dictionary, setPolicy, uniqueWord, type Texts } from './dash';
import { botMessages, pressStart, stillElement, uniqueChat } from './helpers';
import { orgWithTypes } from './orgs';

// Предложения от ИИ и «Сообщение клиенту» (доработки 25.12.2026, П6 и П11). Claude играет сам тест: доступ
// получает методом страницы «Разрешить» (саму страницу проверяет ai-connect.spec.ts), дальше запросы идут по
// токену в `/api/mcp`. Своя организация на каждый тест.

/** Подстановки словаря: `{кто}` → значение. */
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{([^}]+)\}/g, (all, k: string) => String(values[k] ?? all));

/** Подключённый Claude владельца: просьба инструменту — номер предложения из ссылки ответа. */
async function connectProposals(
  api: APIRequestContext,
  outside: APIRequestContext,
  origin: string,
) {
  const { ask } = await connectClaude(api, outside, origin);
  return async (name: string, args: object) => {
    const text = await ask(name, args);
    const id = /[?&]ai=([0-9a-f-]{36})/.exec(text)?.[1];
    expect(id, text).toBeTruthy();
    return id!;
  };
}

/** Организация теста с включённым ИИ и два контрагента владельца. */
async function setup(page: Page, outside: APIRequestContext, origin: string) {
  const api = page.request;
  await orgWithTypes(api, origin);
  await setPolicy(api, origin, {
    aiEnabled: true,
    features: { cppage: true, telegram: true, indicators: true },
  });
  await openAiActs(api, origin, ['tasks', 'comments', 'message', 'kpi']);
  const staff = (await (await api.get('/api/staff?size=all')).json()) as {
    items: { id: string }[];
  };
  const word = uniqueWord('Предложение');
  const names = [`ОсОО «${word} А»`, `ОсОО «${word} Б»`] as const;
  const cps: { id: string; inn: string; name: string }[] = [];
  for (const name of names) {
    const cp = await contractor(api, origin, staff.items[0]!.id, name, '2026-01-01');
    cps.push({ id: cp.id, inn: cp.inn, name });
  }
  return { tx: await dictionary(api), cps, ask: await connectProposals(api, outside, origin) };
}

/** Строка предложения в «Ждут моих действий» «Главной». */
async function openWaiting(page: Page, id: string) {
  await page.goto('/app/home');
  const row = page.locator(`[data-home-wait-row][data-id="${id}"]`);
  await expect(row).toBeVisible();
  return row;
}

const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

const button = (tx: Texts, key: string) => ({ name: tx[key]!, exact: true });

test('(доработки 25.12.2026, П6) предложение ИИ из трёх задач: ссылка открывает окно, приняты две — записаны только они «через ИИ», повторное «Принять» ничего не меняет; «Отклонить» ничего не пишет', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow(); // своя организация с каталогом отчётов и вход Claude
  const origin = new URL(baseURL!).origin;
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    const { tx, cps, ask } = await setup(page, outside, origin);
    const titles = [uniqueWord('Акт сверки'), uniqueWord('Договор'), uniqueWord('Выписка')];
    const propose = (list: string[]) =>
      ask('propose_tasks', {
        tasks: list.map((title, i) => ({ title, due: '2099-12-30', inn: cps[i % 2]!.inn })),
      });
    const id = await propose(titles);
    const tasks = async () =>
      (
        (await (await page.request.get('/api/tasks?size=all', { maxRetries: 2 })).json()) as {
          items: { id: string; title: string }[];
        }
      ).items;
    expect(await tasks()).toEqual([]);

    await page.goto(`/app?ai=${id}`);
    const dialog = page.getByRole('dialog', { name: tx['ai.prop.window']! });
    await expect(dialog).toBeVisible();
    await expect(page).not.toHaveURL(/[?&]ai=/);
    await expect(dialog).toContainText(/№ \d+ · /);
    await expect(dialog.getByText(cps[1]!.name)).toBeVisible();
    await noSideScroll(page);
    const boxes = dialog.locator('[data-ai-line]');
    await expect(boxes).toHaveCount(3);
    await stillElement(dialog);
    await boxes.nth(2).uncheck();
    const accept = dialog.locator('[data-ai-accept]');
    await expect(accept).toHaveText(fill(tx['ai.prop.btn.ok_n']!, { n: 2, из: 3 }));
    await accept.click();
    await expect(dialog.getByText(tx['ai.prop.st.done']!, { exact: true })).toBeVisible();
    expect((await tasks()).map((x) => x.title).sort()).toEqual(titles.slice(0, 2).sort());

    // Второе «Принять» с другой вкладки: ничего не добавилось.
    const p = (await (
      await page.request.get(`/api/ai/proposals/${id}`, { maxRetries: 2 })
    ).json()) as {
      lines: { id: string }[];
    };
    const again = await page.request.post(`/api/ai/proposals/${id}/accept`, {
      headers: { origin },
      data: { lines: p.lines.map((l) => l.id) },
    });
    expect(again.status(), await again.text()).toBe(200);
    expect(((await again.json()) as { written: number }).written).toBe(0);
    expect(await tasks()).toHaveLength(2);

    // «Открыть» ведёт в задачу; в её истории — «через ИИ».
    await dialog.locator('[data-ai-open]').first().click();
    const card = page.getByRole('dialog', { name: titles[0]! });
    await expect(card).toBeVisible();
    await expect(card.getByText(tx['ai.via']!).first()).toBeAttached();

    const other = await propose([titles[2]!]);
    await (await openWaiting(page, other)).click();
    await stillElement(dialog);
    await dialog.getByRole('button', button(tx, 'ai.prop.btn.no')).click();
    await expect(dialog.getByText(tx['ai.prop.st.rejected']!, { exact: true })).toBeVisible();
    expect(await tasks()).toHaveLength(2);
  } finally {
    await outside.dispose();
  }
});

test('(доработки 25.12.2026, П16) «Отменить изменение»: в журнале видно «Сейчас» и «Вернётся», прежнее значение возвращается, второй раз кнопка неактивна с причиной', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow(); // своя организация с каталогом отчётов и вход Claude
  const origin = new URL(baseURL!).origin;
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    const { tx, cps, ask } = await setup(page, outside, origin);
    const cp = cps[0]!;
    // Текущий месяц по Бишкеку (UTC+6).
    const month = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 7);
    const id = await ask('propose_indicators', {
      rows: [{ inn: cp.inn, indicator: 'Выручка', month, value: 1250 }],
    });
    const read = async (path: string) =>
      (await page.request.get(path, { maxRetries: 2 })).json() as Promise<unknown>;
    const p = (await read(`/api/ai/proposals/${id}`)) as { lines: { id: string }[] };
    const done = await page.request.post(`/api/ai/proposals/${id}/accept`, {
      headers: { origin },
      data: { lines: p.lines.map((l) => l.id) },
    });
    expect(done.status(), await done.text()).toBe(200);
    const history = async () =>
      (
        (await read(`/api/kpi/entry?contractorId=${cp.id}&month=${month}`)) as {
          history: { to: number | null; via: string | null }[];
        }
      ).history.map((h) => [h.to, h.via]);
    expect(await history()).toEqual([[125_000, 'ai']]);

    // Свежая запись журнала — сверху.
    await page.goto('/app/org/ailog');
    const accepted = page
      .locator('[data-id]')
      .filter({ hasText: tx['ai.log.res.accepted']! })
      .first();
    await accepted.click();
    const entry = page.getByRole('dialog', { name: tx['ai.log.window']! });
    const undo = entry.locator('[data-ai-undo]');
    await expect(undo).toBeEnabled();
    await stillElement(entry);
    await undo.click();
    const dialog = page.getByRole('dialog', { name: tx['ai.undo.btn']! });
    await expect(dialog).toContainText(cp.name);
    await expect(dialog).toContainText(tx['ai.undo.back']!);
    await expect(dialog).toContainText(tx['ai.prop.kpi.none']!);
    await noSideScroll(page);
    await stillElement(dialog);
    await dialog.locator('[data-ai-undo-ok]').click();
    await expect(page.getByRole('status').filter({ hasText: tx['ai.undo.toast']! })).toBeVisible();
    expect(await history()).toEqual([
      [null, 'ai_undo'],
      [125_000, 'ai'],
    ]);
    await expect(undo).toBeDisabled();
    await expect(entry).toContainText(tx['ai.undo.no']!.split('{')[0]!.trim());
    await page.goto('/app/org/ailog');
    await expect(page.locator('[data-id]').first()).toContainText(tx['ai.log.res.undone']!);
  } finally {
    await outside.dispose();
  }
});

test('(доработки 25.12.2026, П11) «Сообщение клиенту» в два шага: принятый текст ждёт в «Ждут моих действий», «Отправить» дважды — клиенту одно сообщение; у клиента без Telegram отправить нельзя, «Скопировать текст» закрывает предложение', async ({
  page,
  context,
  baseURL,
  playwright,
}) => {
  test.slow(); // своя организация, вход Claude и привязка Telegram клиента
  const origin = new URL(baseURL!).origin;
  const api = page.request;
  const outside = await playwright.request.newContext({
    baseURL: baseURL!,
    extraHTTPHeaders: {
      'x-forwarded-for': `198.18.${randomBytes(1)[0]}.${randomBytes(1)[0]}`,
    },
  });
  try {
    const { tx, cps, ask } = await setup(page, outside, origin);
    const [cp, silent] = [cps[0]!, cps[1]!];
    // Telegram клиента: страница включена, код введён, «Старт» в боте, сотрудник подтвердил.
    const on = await api.post(`/api/contractors/${cp.id}/page/enable`, { headers: { origin } });
    expect(on.status(), await on.text()).toBe(200);
    const { code, link } = (await on.json()) as { code: string; link: string };
    const path = new URL(link).pathname; // cookie кода страницы живёт на её адресе
    const codePath = path.replace(/^\/([^/]+)\/inn\//, '/api/page/$1/');
    const opened = await outside.post(`${codePath}/code`, { headers: { origin }, data: { code } });
    expect(opened.status(), await opened.text()).toBe(200);
    const bot = await outside.post(`${path}/telegram`, { headers: { origin } });
    expect(bot.status(), await bot.text()).toBe(200);
    const chat = uniqueChat();
    const { url } = (await bot.json()) as { url: string };
    expect((await pressStart(api, url, chat)).status()).toBe(200);
    const waiting = (await (await api.get(`/api/contractors/${cp.id}/page/telegram`)).json()) as {
      items: { id: string; version: number }[];
    };
    const approved = await api.post(
      `/api/contractors/${cp.id}/page/telegram/${waiting.items[0]!.id}`,
      { headers: { origin }, data: { action: 'approve', version: waiting.items[0]!.version } },
    );
    expect(approved.status(), await approved.text()).toBe(200);

    const text = `Добрый день! Пришлите выписку ${uniqueWord('банк')}`;
    const mine = async () => (await botMessages(api, chat)).filter((m) => m.includes(text));
    const id = await ask('propose_client_message', { messages: [{ inn: cp.inn, text }] });
    await page.goto(`/app?ai=${id}`);
    const dialog = page.getByRole('dialog', { name: tx['ai.msg.window']! });
    await expect(dialog.locator('[data-ai-text]')).toHaveValue(text);
    await stillElement(dialog);
    await dialog.locator('[data-ai-text]').fill(`${text}. Спасибо`);
    await dialog.locator('[data-ai-text-ok]').click();
    await expect(dialog.locator('[data-step="2"]')).toBeVisible();
    await expect(dialog.getByText(`@e2e_${chat}`)).toBeVisible();
    await noSideScroll(page);
    expect(await mine()).toEqual([]);

    // Окно закрыли — принятый текст ждёт на «Главной».
    const row = await openWaiting(page, id);
    await expect(row).toContainText(tx['ai.prop.wait_send']!);
    await row.click();
    const send = dialog.locator('[data-ai-send]');
    await expect(send).toBeEnabled();
    await stillElement(dialog);
    await send.dblclick();
    await expect(dialog).toHaveCount(0);
    await expect.poll(mine).toHaveLength(1);
    const again = await api.post(`/api/ai/proposals/${id}/send`, { headers: { origin } });
    expect(again.status(), await again.text()).toBe(200);
    expect(((await again.json()) as { sent: unknown[] }).sent).toEqual([]);
    expect(await mine()).toHaveLength(1);
    expect((await mine())[0]).toContain('Спасибо');

    // Клиент без Telegram.
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    const other = await ask('propose_client_message', { messages: [{ inn: silent.inn, text }] });
    await (await openWaiting(page, other)).click();
    await stillElement(dialog);
    await dialog.locator('[data-ai-text-ok]').click();
    await expect(dialog.getByText(tx['ai.msg.no_tg']!)).toBeVisible();
    await expect(send).toBeDisabled();
    await dialog.locator('[data-ai-copy]').click();
    await expect(dialog.getByText(tx['ai.msg.done']!, { exact: true }).first()).toBeVisible();
    await expect(dialog.locator('[data-state="done"]')).toBeVisible();
  } finally {
    await outside.dispose();
  }
});
