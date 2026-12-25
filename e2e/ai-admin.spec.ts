import { createHash, randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { platformAdmin } from './admin';
import { dictionary, setPolicy, uniqueWord, type Texts } from './dash';
import { helpMap } from '../packages/domain/src/ai/help';
import { closeWindow, openSearch, stillElement } from './helpers';
import { orgWithTypes } from './orgs';
import { ownOrg } from './requests';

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

/**
 * Поиск по списку вкладки; строка — по логину. Ждём ответ с этим поиском: до него на экране строки всей
 * платформы, и первая может быть чужой (docs/typical-mistakes.md № 27).
 */
async function find(page: Page, path: string, login: string) {
  const found = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === path && url.searchParams.get('q') === login;
  });
  await openSearch(page);
  await page.getByRole('searchbox').first().fill(login);
  expect((await found).status()).toBe(200);
  return page.locator('[data-grid] [data-id]').filter({ hasText: login });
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
    const drafts = async () => {
      const res = await page.request.get(`/api/admin/news?q=${encodeURIComponent(title)}`, {
        maxRetries: 2,
      });
      expect(res.status(), await res.text()).toBe(200);
      const { items } = (await res.json()) as { items: { title: string; status: string }[] };
      return items.map((n) => [n.title, n.status]);
    };
    expect(await drafts()).toEqual([]);

    // «Доступы»: предложение ждёт решения, окно открывается отсюда же.
    await page.goto('/app/ai/acc');
    const waiting = page.locator(`[data-ai-wait="${id}"]`);
    await expect(waiting).toContainText(title);
    await noSideScroll(page);
    await waiting.click();
    const dialog = page.getByRole('dialog', { name: tx['ai.prop.window']! });
    await expect(dialog).toContainText(title);
    await stillElement(dialog);
    await dialog.locator('[data-ai-accept]').click();
    await expect(dialog.locator('[data-ai-proposal]')).toHaveAttribute('data-state', 'done');
    expect(await drafts()).toEqual([[title, 'draft']]);
    await dialog.locator('[data-ai-open]').click();
    await expect(page).toHaveURL(/\/app\/kbadm\/news/);

    // «Журнал»: чтение администратора — с ответом целиком.
    const word = uniqueWord('заявка');
    await claude.ask('admin_leads', { q: word, status: 'all' });
    await page.goto('/app/ai/log');
    const asked = await find(page, '/api/admin/ai/log', login);
    await asked.filter({ hasText: tx['ai.tool.admin_leads']! }).click();
    const record = page.getByRole('dialog', { name: tx['ai.log.window']! });
    await expect(record).toContainText(word);
    await expect(record).toContainText(login);
    await expect(record.locator('[data-ai-answer]')).toContainText(tx['ai.adm.leads_none']!);
    await noSideScroll(page);
    await stillElement(record);
    await record.getByRole('button', button(tx, 'btn.done')).click();
    await expect(record).toHaveCount(0);

    // «Подключения»: нажатие на строку ведёт в журнал этого человека, «Отключить» закрывает доступ сразу.
    await page.goto('/app/ai/conn');
    const mine = await find(page, '/api/admin/ai/connections', login);
    await expect(mine).toHaveCount(1);
    await noSideScroll(page);
    await mine.click();
    await expect(page).toHaveURL(/\/app\/ai\/log/);
    const rows = page.locator('[data-ai-admin="log"] [data-grid] [data-id]');
    await expect(rows.filter({ hasText: login }).first()).toBeVisible();
    // Отбор по человеку: строк других людей в списке нет.
    await expect(rows.filter({ hasNotText: login })).toHaveCount(0);

    await page.goto('/app/ai/conn');
    const again = await find(page, '/api/admin/ai/connections', login);
    await expect(again).toHaveCount(1);
    await again.locator('[data-row-menu]').click();
    await page.getByRole('menuitem', button(tx, 'ai.adm.act_off')).click();
    const sure = page.getByRole('dialog');
    await stillElement(sure);
    await sure.getByRole('button', button(tx, 'ai.adm.act_off')).click();
    await expect(again).toContainText(tx['ai.adm.st_off']!);
    const refused = await claude.send('tools/call', { name: 'admin_leads', arguments: {} });
    expect(refused.status()).toBe(401);
  } finally {
    await outside.dispose();
  }
});

test('(доработки 25.12.2026, П10 и П7) помощь: без ответа — форма с вписанным вопросом, отправленный вопрос виден в «Моих запросах» и в «Запросах» Админки; владелец видит обращение в «Журнале ИИ» с ответом целиком', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow(); // своя организация, свой администратор и вход Claude
  const origin = new URL(baseURL!).origin;
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  const admin = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    await ownOrg(admin, page.request, origin);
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

    const question = `Зюзюблик ${uniqueWord('мурмалет')}`;
    const none = await claude.ask('platform_help', { question });
    const ask = paths(none).find((p) => p.includes('ask='));
    expect(ask, none).toBeTruthy();
    await page.goto(ask!);
    const form = page.getByRole('dialog', { name: tx['rq.kind.q']! });
    await expect(form.locator('input').first()).toHaveValue(question);
    await expect(form.locator('textarea')).toHaveValue(question);
    await stillElement(form);
    await form.locator('[data-rq-send]').click();
    await expect(page.locator('[data-rq-form-kind]')).toHaveCount(0);
    // «Мои запросы» — ссылкой из ответа ИИ; администратор видит вопрос в «Запросах».
    await page.goto('/app/home/today?requests=1');
    const list = page.getByRole('dialog', { name: tx['rq.my.title']! });
    await expect(list.locator('[data-grid] [data-id]').filter({ hasText: question })).toHaveCount(
      1,
    );
    const seen = await admin.get(`/api/admin/requests?q=${encodeURIComponent(question)}`);
    expect(seen.status(), await seen.text()).toBe(200);
    expect(((await seen.json()) as { items: { topic: string }[] }).items).toMatchObject([
      { topic: question },
    ]);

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
    await admin.dispose();
    await outside.dispose();
  }
});

test('(доработки 25.12.2026, П10) помощь: каждая ссылка карты экранов открывает свой экран, ссылки с окном — окно', async ({
  page,
  baseURL,
}) => {
  test.slow(); // своя организация и около 90 экранов подряд
  await orgWithTypes(page.request, new URL(baseURL!).origin, false);
  const tx = await dictionary(page.request);
  const res = await page.request.get('/api/auth/me');
  expect(res.status(), await res.text()).toBe(200);
  const me = (await res.json()) as { features: Record<string, boolean>; reportConfirm: boolean };
  const open = helpMap({
    isOwner: true,
    reportConfirm: me.reportConfirm,
    can: () => true,
    feature: (f) => me.features[f] === true,
  }).filter((spot) => !spot.stop);
  const paths = [...new Set(open.map((spot) => spot.path))];
  expect(paths.length).toBeGreaterThan(30);
  // Закрытую и несуществующую вкладку сайт заменяет другой: переход (ответом или в самой странице).
  const opens = async (path: string) => {
    const html = await page.request.get(path, { maxRedirects: 0, maxRetries: 2 });
    return html.status() === 200 && !(await html.text()).includes('NEXT_REDIRECT;');
  };
  expect(await opens('/app/reports/no-such-tab')).toBe(false);
  const screens = paths.filter((x) => !x.includes('?'));
  const isTab = (x: string) => x.split('/').length > 3;
  for (const path of screens.filter(isTab)) expect(await opens(path), path).toBe(true);
  // В браузере — по одному экрану модуля: адрес без вкладки открывает первую.
  const modules = screens.filter((x) => !isTab(x));
  expect(modules.length).toBeGreaterThan(8);
  for (const path of modules) {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('main').first(), path).toBeVisible();
    expect(new URL(page.url()).pathname.startsWith(path), path).toBe(true);
  }
  const windows = paths.filter((x) => x.includes('?'));
  expect(windows.length).toBeGreaterThan(1);
  for (const path of windows) {
    const title = path.includes('requests=')
      ? 'rq.my.title'
      : path.includes('profile=ai')
        ? 'ai.my.title'
        : 'profile.title';
    await page.goto(path);
    const dialog = page.getByRole('dialog', { name: tx[title]! });
    await expect(dialog, path).toBeVisible();
    await stillElement(dialog);
    await closeWindow(dialog);
  }
});
