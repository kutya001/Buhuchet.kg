import { createHash, randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { contractor, dictionary, setPolicy, uniqueWord, type Texts } from './dash';
import { botMessages, pressStart, stillElement, uniqueChat } from './helpers';
import { orgWithTypes } from './orgs';

// Предложения от ИИ и «Сообщение клиенту» (доработки 25.12.2026, П6 и П11). Claude играет сам тест: доступ
// получает методом страницы «Разрешить» (саму страницу проверяет ai-connect.spec.ts), дальше запросы идут по
// токену в `/api/mcp`. Своя организация на каждый тест.

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';

/** Подстановки словаря: `{кто}` → значение. */
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{([^}]+)\}/g, (all, k: string) => String(values[k] ?? all));

/** Подключённый Claude владельца: вопрос инструменту — текст ответа и номер предложения из ссылки. */
async function connectClaude(api: APIRequestContext, outside: APIRequestContext, origin: string) {
  const meta = (await (
    await outside.get('/.well-known/oauth-protected-resource/api/mcp')
  ).json()) as {
    resource: string;
  };
  const registered = await outside.post('/api/oauth/register', {
    data: { client_name: 'Claude', redirect_uris: [CLAUDE], token_endpoint_auth_method: 'none' },
  });
  expect(registered.status(), await registered.text()).toBe(201);
  const { client_id: clientId } = (await registered.json()) as { client_id: string };
  const verifier = randomBytes(32).toString('base64url');
  const asked = await outside.get(
    `/api/oauth/authorize?${new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: CLAUDE,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      resource: meta.resource,
      state: 'e2e',
    }).toString()}`,
    { maxRedirects: 0 },
  );
  const req = new URL(asked.headers()['location']!, origin).searchParams.get('req');
  const allowed = await api.post('/api/ai/consent', {
    headers: { origin },
    data: { req, allow: true },
  });
  expect(allowed.status(), await allowed.text()).toBe(200);
  const { redirect } = (await allowed.json()) as { redirect: string };
  const exchanged = await outside.post('/api/oauth/token', {
    form: {
      grant_type: 'authorization_code',
      client_id: clientId,
      redirect_uri: CLAUDE,
      resource: meta.resource,
      code: new URL(redirect).searchParams.get('code')!,
      code_verifier: verifier,
    },
  });
  expect(exchanged.status(), await exchanged.text()).toBe(200);
  const { access_token: token } = (await exchanged.json()) as { access_token: string };
  return async (name: string, args: object) => {
    const res = await outside.post('/api/mcp', {
      headers: {
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`,
      },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    });
    const text = await res.text();
    expect(text).toContain('"isError":false');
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
    features: { cppage: true, telegram: true },
  });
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
  return { tx: await dictionary(api), cps, ask: await connectClaude(api, outside, origin) };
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
