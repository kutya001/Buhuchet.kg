import { createHash, randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { platformAdmin } from './admin';
import { dictionary, setPolicy, uniqueWord, type Texts } from './dash';
import { onPhone, openSearch } from './helpers';
import { orgWithTypes } from './orgs';

// ИИ администратора, помощь по платформе и журнал (доработки 25.12.2026, П7, П10, П12). Claude играет сам
// тест: доступ получает методом страницы «Разрешить», дальше запросы идут по токену в `/api/mcp`.
// Администратор и организация — свои; главный выключатель и доступы ИИ общие на платформу — их проверяют
// тесты API (`ai-admin.test.ts`), здесь их не трогают.

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';

/** Подключённый Claude вошедшего в `api`: вопрос инструменту — текст ответа. */
async function connectClaude(api: APIRequestContext, outside: APIRequestContext, origin: string) {
  const meta = (await (
    await outside.get('/.well-known/oauth-protected-resource/api/mcp', { maxRetries: 2 })
  ).json()) as { resource: string };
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
  const send = (method: string, params: object) =>
    outside.post('/api/mcp', {
      headers: {
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`,
      },
      data: { jsonrpc: '2.0', id: 1, method, params },
    });
  return {
    send,
    async ask(name: string, args: object) {
      const res = await send('tools/call', { name, arguments: args });
      const raw = await res.text();
      expect(raw).toContain('"isError":false');
      const body = JSON.parse(/^data: (.+)$/m.exec(raw)?.[1] ?? raw) as {
        result: { content: { text: string }[] };
      };
      return body.result.content[0]!.text;
    },
  };
}

const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

const button = (tx: Texts, key: string) => ({ name: tx[key]!, exact: true });

/** Поиск по списку вкладки. */
async function find(page: Page, text: string) {
  await openSearch(page);
  await page.getByRole('searchbox').first().fill(text);
}

test('(доработки 25.12.2026, П12) ИИ администратора: черновик новости ждёт «Принять» на «Доступах» и появляется в «Новостях» черновиком; в «Журнале» видны запрос и ответ, «Отключить» на «Подключениях» закрывает доступ', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow(); // свой администратор и вход Claude
  const origin = new URL(baseURL!).origin;
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    const login = await platformAdmin(page.request, origin);
    const tx = await dictionary(page.request);
    const claude = await connectClaude(page.request, outside, origin);
    const title = uniqueWord('Новость от ИИ');
    const answer = await claude.ask('admin_propose_news', {
      title,
      short: 'Коротко о главном',
      text: '## Что изменилось\n\n- Пункт',
    });
    const id = /[?&]ai=([0-9a-f-]{36})/.exec(answer)![1]!;
    const drafts = async () =>
      (
        (await (
          await page.request.get(`/api/admin/news?q=${encodeURIComponent(title)}`, {
            maxRetries: 2,
          })
        ).json()) as { items: { title: string; status: string }[] }
      ).items.map((n) => [n.title, n.status]);
    expect(await drafts()).toEqual([]);

    // «Доступы»: предложение ждёт решения, окно открывается отсюда же.
    await page.goto('/app/ai/acc');
    const waiting = page.locator(`[data-ai-wait="${id}"]`);
    await expect(waiting).toContainText(title);
    await noSideScroll(page);
    await waiting.click();
    const dialog = page.getByRole('dialog', { name: tx['ai.prop.window']! });
    await expect(dialog).toContainText(title);
    await dialog.locator('[data-ai-accept]').click();
    await expect(dialog.locator('[data-ai-proposal]')).toHaveAttribute('data-state', 'done');
    expect(await drafts()).toEqual([[title, 'draft']]);
    await dialog.locator('[data-ai-open]').click();
    await expect(page).toHaveURL(/\/app\/kbadm\/news/);

    // «Журнал»: чтение администратора — с ответом целиком.
    const word = uniqueWord('заявка');
    await claude.ask('admin_leads', { q: word, status: 'all' });
    await page.goto('/app/ai/log');
    await find(page, login);
    const log = page.locator('[data-ai-admin="log"]');
    await log.getByText(tx['ai.tool.admin_leads']!, { exact: true }).first().click();
    const record = page.getByRole('dialog', { name: tx['ai.log.window']! });
    await expect(record).toContainText(word);
    await expect(record).toContainText(login);
    await expect(record.locator('[data-ai-answer]')).toContainText(tx['ai.adm.leads_none']!);
    await noSideScroll(page);
    await record.getByRole('button', button(tx, 'btn.done')).click();
    await expect(record).toHaveCount(0);

    // «Подключения»: нажатие на строку ведёт в журнал этого человека, «Отключить» закрывает доступ сразу.
    await page.goto('/app/ai/conn');
    await find(page, login);
    const grid = page.locator('[data-ai-adm-connections]');
    await expect(grid.getByText(login).first()).toBeVisible();
    await noSideScroll(page);
    await grid.locator('[data-row-menu]').first().click();
    await page
      .getByRole(onPhone(page) ? 'button' : 'menuitem', button(tx, 'ai.adm.act_off'))
      .last()
      .click();
    await page.getByRole('dialog').getByRole('button', button(tx, 'ai.adm.act_off')).click();
    await expect(grid.getByText(tx['ai.adm.st_off']!, { exact: true }).first()).toBeVisible();
    const refused = await claude.send('tools/call', { name: 'admin_leads', arguments: {} });
    expect(refused.status()).toBe(401);
  } finally {
    await outside.dispose();
  }
});

test('(доработки 25.12.2026, П10 и П7) помощь: ссылка из ответа ИИ открывает нужный экран, без ответа — форма запроса с вписанным вопросом; владелец видит обращение в «Журнале ИИ» с ответом целиком', async ({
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
    const tx = await dictionary(page.request);
    const claude = await connectClaude(page.request, outside, origin);
    /** Ссылки ответа — на этом же сайте. */
    const paths = (text: string) =>
      [...text.matchAll(/https?:\/\/[^\s|)]+/g)].map((m) => {
        const url = new URL(m[0]);
        return url.pathname + url.search;
      });

    const found = await claude.ask('platform_help', {
      question: 'где подписка и как оплатить тариф платформы',
    });
    expect(paths(found)).toContain('/app/org/sub');
    await page.goto('/app/org/sub');
    await expect(page).toHaveURL(/\/app\/org\/sub/);

    const question = `Зюзюблик ${uniqueWord('мурмалет')}`;
    const none = await claude.ask('platform_help', { question });
    const ask = paths(none).find((p) => p.includes('ask='));
    expect(ask, none).toBeTruthy();
    await page.goto(ask!);
    await expect(page.getByRole('dialog').getByText(question)).toBeVisible();

    await page.goto('/app/org/ailog');
    const log = page.locator('[data-ai-org-log]');
    await expect(log.getByText(tx['ai.log.org_note']!)).toBeVisible();
    await expect(log.getByText(tx['ai.tool.platform_help']!, { exact: true })).toHaveCount(2);
    await noSideScroll(page);
    // Новые сверху: первая строка — вопрос без ответа.
    await log.getByText(tx['ai.tool.platform_help']!, { exact: true }).first().click();
    const record = page.getByRole('dialog', { name: tx['ai.log.window']! });
    await expect(record).toContainText(question);
    await expect(record.locator('[data-ai-answer]')).toContainText(tx['ai.help.none']!);
    await noSideScroll(page);
  } finally {
    await outside.dispose();
  }
});
