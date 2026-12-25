import { createHash, randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { ownerPassword, uniqueInn, E2E_SUBSCRIPTION, platformAdmin } from './admin';
import { dictionary, setPolicy } from './dash';
import { signIn, stillElement, uniqueLogin } from './helpers';

// Подключение ИИ (доработки 25.12.2026, этап 0): Claude играет сам тест — просит доступ (OAuth), человек
// нажимает «Разрешить» на странице, дальше запросы идут по токену в `/api/mcp`. Своя организация теста.

/** Адрес Claude, на который возвращает согласие: наружу тест не ходит, адрес перехвачен. */
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';

/** Новая организация: владелец с постоянным паролем, сеанс — в `api`. */
async function ownOrg(api: APIRequestContext, origin: string) {
  await platformAdmin(api, origin);
  const login = uniqueLogin('e2e-ai');
  const temporary = ownerPassword();
  const password = ownerPassword();
  const created = await api.post('/api/admin/organizations', {
    headers: { origin },
    data: {
      name: `ОсОО «${login}»`,
      inn: uniqueInn(),
      ownerFullName: 'Клодова Сквозная',
      ownerLogin: login,
      temporaryPassword: temporary,
      subscription: E2E_SUBSCRIPTION,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  await signIn(api, origin, login, temporary);
  const changed = await api.post('/api/auth/password', {
    headers: { origin },
    data: { currentPassword: temporary, newPassword: password },
  });
  expect(changed.status(), await changed.text()).toBe(200);
  return { login, password };
}

/** Claude: регистрация, просьба о доступе, обмен кода на токен и запросы MCP. */
async function claude(api: APIRequestContext, site: string) {
  const found = await api.get('/.well-known/oauth-protected-resource/api/mcp', { maxRetries: 2 });
  expect(found.status(), await found.text()).toBe(200);
  // Описание хранит сеть доставки: после простоя Claude не ждёт запуска функции (О-112).
  expect(found.headers()['cdn-cache-control']).toContain('stale-while-revalidate');
  const meta = (await found.json()) as { resource: string; authorization_servers: string[] };
  expect(new URL(meta.resource).pathname).toBe('/api/mcp');
  const server = (await (
    await api.get('/.well-known/oauth-authorization-server', { maxRetries: 2 })
  ).json()) as { registration_endpoint: string; authorization_endpoint: string };
  const at = (url: string) => site + new URL(url).pathname;
  const registered = await api.post(at(server.registration_endpoint), {
    data: { client_name: 'Claude', redirect_uris: [CLAUDE], token_endpoint_auth_method: 'none' },
  });
  expect(registered.status(), await registered.text()).toBe(201);
  const { client_id: clientId } = (await registered.json()) as { client_id: string };
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(8).toString('hex');
  const link = `${at(server.authorization_endpoint)}?${new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CLAUDE,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    resource: meta.resource,
    state,
  }).toString()}`;
  return {
    link,
    state,
    async token(code: string) {
      const res = await api.post('/api/oauth/token', {
        form: {
          grant_type: 'authorization_code',
          client_id: clientId,
          redirect_uri: CLAUDE,
          resource: meta.resource,
          code,
          code_verifier: verifier,
        },
      });
      expect(res.status(), await res.text()).toBe(200);
      return ((await res.json()) as { access_token: string }).access_token;
    },
    ask: (token: string, name: string) =>
      api.post('/api/mcp', {
        headers: {
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${token}`,
        },
        data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } },
      }),
  };
}

test('(доработки 25.12.2026, подключение ИИ, сценарии 1 и 2) пока владелец не включил — страница согласия говорит причину; владелец включает в «Настройках» — после входа «Разрешить» возвращает в Claude, ответ «Мои сроки» и подключение у владельца, «Отключить» закрывает доступ', async ({
  page,
  baseURL,
  playwright,
}) => {
  // Два входа Claude, вход человека и две настройки подряд — дольше обычного теста.
  test.slow();
  const origin = new URL(baseURL!).origin;
  const { login, password } = await ownOrg(page.request, origin);
  const tx = await dictionary(page.request);

  // У Claude своих cookie нет: отдельный контекст запросов.
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  let back: URL | null = null;
  await page.route('https://claude.ai/**', async (route) => {
    back = new URL(route.request().url());
    await route.fulfill({ contentType: 'text/html', body: '<title>Claude</title>' });
  });
  try {
    const first = await claude(outside, origin);
    await page.goto(first.link);
    await expect(
      page.getByRole('heading', { name: tx['ai.consent.title']!.replace('{ии}', 'Claude') }),
    ).toBeVisible();
    await expect(page.getByText(tx['ai.stop.org']!)).toBeVisible();
    await expect(page.getByRole('button', { name: tx['ai.consent.ok']!, exact: true })).toHaveCount(
      0,
    );
    await expect(page.getByRole('button', { name: tx['ai.consent.no']! })).toBeEnabled();
    await page.getByRole('button', { name: tx['ai.consent.no']! }).click();
    await page.waitForURL('https://claude.ai/**');
    expect(back!.searchParams.get('error')).toBe('access_denied');
    expect(back!.searchParams.get('state')).toBe(first.state);

    // Владелец включает: окно «что увидит Claude», адрес для подключения появляется под выключателем.
    await page.goto('/app/org/settings');
    const box = page.locator('[data-ai-org]');
    const toggle = box.getByRole('switch').or(box.getByRole('checkbox')).first();
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await stillElement(page.getByRole('dialog'));
    await page.locator('[data-ai-on]').click();
    await expect(toggle).toBeChecked();
    await expect(box.locator('[data-ai-url]')).toHaveText(/\/api\/mcp$/);
    await expect(box.getByText(tx['ai.org.conns_empty']!)).toBeVisible();

    // Не вошёл — вход и обратно на страницу согласия.
    const second = await claude(outside, origin);
    await page.goto('about:blank');
    await page.context().clearCookies();
    await page.goto(second.link);
    await page.getByLabel('Логин').fill(login);
    await page.getByLabel('Пароль', { exact: true }).fill(password);
    await page.keyboard.press('Enter');
    const allow = page.getByRole('button', { name: tx['ai.consent.ok']!, exact: true });
    await expect(allow).toBeEnabled({ timeout: 20_000 });
    await expect(page.locator('[data-ai-person]')).toHaveText('Клодова Сквозная');
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(wide).toBeLessThanOrEqual(0);
    // Отметка «только что вошли» открыла бы на рабочей странице «Приветствие» поверх «Настроек».
    await page.evaluate(() => sessionStorage.clear());
    await allow.click();
    await page.waitForURL('https://claude.ai/**');
    expect(back!.searchParams.get('state')).toBe(second.state);
    const token = await second.token(back!.searchParams.get('code')!);

    const answer = await second.ask(token, 'my_deadlines');
    expect(answer.status()).toBe(200);
    const text = await answer.text();
    expect(text).toContain('"isError":false');
    // Контрагентов у новой организации ещё нет; что в ответе с отчётами — тест API (ai.test.ts).
    expect(text).toContain('сдавать нечего');

    await page.goto('/app/org/settings');
    const row = box.locator('[data-ai-connection]');
    await expect(row).toHaveCount(1);
    await row.getByRole('button', { name: tx['ai.conn.off']! }).click();
    await stillElement(page.getByRole('dialog'));
    await page
      .getByRole('dialog')
      .getByRole('button', { name: tx['ai.conn.off']!, exact: true })
      .click();
    await expect(row).toHaveCount(0);
    expect((await second.ask(token, 'my_deadlines')).status()).toBe(401);
  } finally {
    await outside.dispose();
  }
});

test('(доработки 25.12.2026, подключение ИИ, сценарий 1) просьба с чужим адресом возврата или без просьбы: страница отвечает «Подключить не получилось» и никуда не уводит; без токена `/api/mcp` отвечает 401 и называет адрес входа', async ({
  page,
}) => {
  const tx = await dictionary(page.request);
  await page.goto('/ai-connect');
  await expect(page.getByRole('heading', { name: tx['ai.consent.bad_title']! })).toBeVisible();
  const forged = new URLSearchParams({
    response_type: 'code',
    client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
    redirect_uri: 'https://example.com/steal',
    code_challenge: 'x'.repeat(43),
    code_challenge_method: 'S256',
  });
  await page.goto(`/api/oauth/authorize?${forged.toString()}`);
  await expect(page).toHaveURL(/\/ai-connect\?error=/);
  await expect(page.getByRole('heading', { name: tx['ai.consent.bad_title']! })).toBeVisible();
  const res = await page.request.post('/api/mcp', {
    data: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
  });
  expect(res.status()).toBe(401);
  expect(res.headers()['www-authenticate']).toContain(
    '/.well-known/oauth-protected-resource/api/mcp',
  );
});

test('(доработки 25.12.2026, П9) ChatGPT: страница согласия называет его и OpenAI, «Разрешить» возвращает код в ChatGPT, подключение «ChatGPT» видно в «Мой ИИ»', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow(); // своя организация и вход ChatGPT
  const origin = new URL(baseURL!).origin;
  await ownOrg(page.request, origin);
  await setPolicy(page.request, origin, { aiEnabled: true });
  const tx = await dictionary(page.request);
  const back = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const app = { client_id: 'https://chatgpt.com/oauth/client.json', redirect_uri: back };
  const verifier = randomBytes(32).toString('base64url');
  let returned: URL | null = null;
  await page.route('https://chatgpt.com/**', async (route) => {
    returned = new URL(route.request().url());
    await route.fulfill({ contentType: 'text/html', body: '<title>ChatGPT</title>' });
  });
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    await page.goto(
      `/api/oauth/authorize?${new URLSearchParams({
        ...app,
        response_type: 'code',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        scope: 'offline_access',
        state: 'e2e',
      }).toString()}`,
    );
    await expect(
      page.getByRole('heading', { name: tx['ai.consent.title']!.replace('{ии}', 'ChatGPT') }),
    ).toBeVisible();
    await expect(
      page.getByText(tx['ai.consent.where']!.replace('{компания}', 'OpenAI')),
    ).toBeVisible();
    await page.getByRole('button', { name: tx['ai.consent.ok']!, exact: true }).click();
    await page.waitForURL('https://chatgpt.com/**');
    expect(returned!.origin + returned!.pathname).toBe(back);
    expect(returned!.searchParams.get('iss')).toBeTruthy();
    const given = await outside.post('/api/oauth/token', {
      form: {
        ...app,
        grant_type: 'authorization_code',
        code: returned!.searchParams.get('code')!,
        code_verifier: verifier,
      },
    });
    expect(given.status(), await given.text()).toBe(200);
    await page.goto('/app/home/today?profile=ai');
    const mine = page.getByRole('dialog', { name: tx['ai.my.title']! });
    await expect(mine.locator('[data-ai-connection]')).toContainText('ChatGPT');
    // Подключён ChatGPT — и шаги сразу его.
    await expect(mine.locator('[data-ai-steps]')).toContainText(tx['ai.my.g1']!);
  } finally {
    await outside.dispose();
  }
});
