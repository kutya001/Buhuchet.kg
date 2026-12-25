import { expect, test, type Page } from '@playwright/test';
import { ownerPassword } from './admin';
import { connectClaude } from './claude';
import { dictionary, setPolicy, type Texts } from './dash';
import { cardTab, closeWindow, signIn, stillElement, uniqueLogin } from './helpers';
import { orgWithTypes } from './orgs';

// «Что доступно ИИ» владельца и «Мой ИИ» (доработки 25.12.2026, П1 и П3). Своя организация теста.

const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{([^}]+)\}/g, (all, k: string) => String(values[k] ?? all));

const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

const saved = (page: Page, text: string) =>
  expect(page.getByRole('status').filter({ hasText: text })).toBeVisible();

test('(доработки 25.12.2026, П1) «Что доступно ИИ»: владелец закрывает раздел всем и открывает роли, ИИ сотрудника отвечает отказом с причиной; «Вернуть как у всех ролей»; «Делать сразу» разрешён', async ({
  page,
  baseURL,
  playwright,
}) => {
  // Новая организация, вход Claude и несколько сохранений подряд.
  test.slow();
  const origin = new URL(baseURL!).origin;
  await orgWithTypes(page.request, origin, false);
  await setPolicy(page.request, origin, { aiEnabled: true });
  const tx: Texts = await dictionary(page.request);
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    const { ask } = await connectClaude(page.request, outside, origin);
    await page.goto('/app/org/settings');
    const box = page.locator('[data-ai-org]');
    const cell = (section: string, what: 'r' | 'w') =>
      box.getByRole('switch', {
        name: fill(tx[`ai.acc.aria_${what}`]!, { раздел: tx[`ai.sec.${section}`]! }),
      });
    await expect(cell('rep', 'r')).toBeChecked();
    // Где ИИ ничего не меняет, «Предлагать изменения» недоступно.
    await expect(cell('cps', 'w')).toBeDisabled();
    await cell('rep', 'r').click();
    await saved(page, tx['ai.acc.saved']!);
    await expect(cell('rep', 'r')).not.toBeChecked();
    await expect(cell('rep', 'w')).toBeDisabled();
    await expect(cell('rep', 'w')).not.toBeChecked();
    expect(await ask('reports', {}, true)).toContain(
      fill(tx['ai.stop.sec_closed']!, { раздел: tx['ai.sec.rep']! }),
    );

    // Своя настройка владельца начинается с копии общей; у остальных ролей остаётся закрыто.
    const role = box.locator('[data-ai-acc-role]');
    await role.selectOption({ label: tx['ai.acc.owner']! });
    await expect(cell('rep', 'r')).not.toBeChecked();
    await cell('rep', 'r').click();
    await expect(role.locator('option:checked')).toHaveText(
      fill(tx['ai.acc.role_own']!, { роль: tx['ai.acc.owner']! }),
    );
    await expect(cell('rep', 'r')).toBeChecked();
    await ask('reports', {});
    await role.selectOption({ label: tx['ai.acc.all']! });
    await expect(cell('rep', 'r')).not.toBeChecked();
    await role.selectOption({ index: (await role.locator('option').count()) - 1 });
    await box.getByRole('button', { name: tx['ai.acc.same']! }).click();
    await saved(page, tx['ai.acc.same_done']!);
    await expect(cell('rep', 'r')).not.toBeChecked();

    const fast = box.locator('[data-ai-org-fast]').getByRole('switch');
    await fast.click();
    await saved(page, tx['ai.acc.fast_on']!);
    await noSideScroll(page);
    await box.getByRole('link', { name: tx['ai.acc.log_link']! }).click();
    await expect(page).toHaveURL(/\/app\/org\/ailog$/);
  } finally {
    await outside.dispose();
  }
});

test('(доработки 25.12.2026, П3) «Мой ИИ»: из «Мой профиль», адрес и четыре шага, подключение, «Да» и «Нет» с причиной, «Делать сразу» после разрешения владельца, мой журнал', async ({
  page,
  baseURL,
  playwright,
  isMobile,
}) => {
  // Новая организация, вход Claude и несколько сохранений подряд.
  test.slow();
  const origin = new URL(baseURL!).origin;
  await orgWithTypes(page.request, origin, false);
  const tx: Texts = await dictionary(page.request);
  // Пока ИИ выключен, блока в профиле нет.
  const seen = page.waitForResponse((r) => r.url().endsWith('/api/ai/mine'));
  await page.goto('/app/home/today?profile=1');
  await seen;
  const profile = page.getByRole('dialog', { name: tx['profile.title']! });
  await expect(profile.locator('[data-profile-telegram]')).toBeVisible();
  await expect(profile.locator('[data-profile-ai]')).toHaveCount(0);

  await setPolicy(page.request, origin, {
    aiEnabled: true,
    aiAccess: { all: { pay: { r: false, w: false } } },
  });
  await page.goto('/app/home/today?profile=1');
  await stillElement(profile);
  await profile.locator('[data-profile-ai-open]').click();
  const mine = page.getByRole('dialog', { name: tx['ai.my.title']! });
  await expect(mine).toContainText(tx['ai.my.conns_none']!);
  await expect(mine.locator('[data-ai-url]')).toHaveText(/\/api\/mcp$/);
  await expect(mine.locator('[data-ai-steps] li')).toHaveCount(4);
  await expect(mine.locator('[data-ai-ask]')).toHaveCount(4);
  await noSideScroll(page);
  await closeWindow(mine);

  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    const { ask } = await connectClaude(page.request, outside, origin);
    await ask('contractors', {});
    await page.goto('/app/home/today?profile=ai');
    await expect(mine.locator('[data-ai-connection]')).toHaveCount(1);
    await stillElement(mine);
    await cardTab(page, mine, isMobile, tx['ai.my.tab_acc']!);
    const row = (id: string) => mine.locator(`[data-ai-my-acc] [data-ai-section="${id}"]`);
    await expect(row('pay')).toContainText(
      fill(tx['ai.stop.sec_closed']!, { раздел: tx['ai.sec.pay']! }),
    );
    await expect(row('cps').locator('[data-ai-can="r"]')).toContainText(tx['ai.my.yes']!);
    const fast = mine.locator('[data-ai-mode-pick="fast"] input');
    await expect(fast).toBeDisabled();
    await expect(mine.locator('[data-ai-mode-pick="fast"]')).toContainText(
      tx['ai.my.mode_closed']!,
    );

    await setPolicy(page.request, origin, { aiFast: true });
    await page.goto('/app/home/today?profile=ai');
    await stillElement(mine);
    await cardTab(page, mine, isMobile, tx['ai.my.tab_acc']!);
    await fast.click();
    await saved(page, tx['ai.my.mode_done_fast']!);
    await expect(fast).toBeChecked();
    await cardTab(page, mine, isMobile, tx['ai.my.tab_log']!);
    await expect(mine.locator('[data-ai-my-log] [data-id]').first()).toBeVisible();
    await expect(mine.locator('[data-ai-my-log]')).toContainText(tx['ai.tool.contractors']!);
  } finally {
    await outside.dispose();
  }
});

test('(доработки 25.12.2026, сценарий 1) право «Подключать свой ИИ»: у сотрудника без права блока «Мой ИИ» нет, владелец дал право роли — блок появился', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow();
  const origin = new URL(baseURL!).origin;
  const owner = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    await orgWithTypes(owner, origin, false);
    await setPolicy(owner, origin, { aiEnabled: true });
    const tx: Texts = await dictionary(owner);
    const roles = (await (await owner.get('/api/roles?size=all', { maxRetries: 2 })).json()) as {
      items: { id: string; name: string }[];
    };
    const roleId = roles.items.find((r) => r.name === 'Бухгалтер')!.id;
    const login = uniqueLogin('e2e-ai');
    const hired = await owner.post('/api/staff', {
      headers: { origin },
      data: { fullName: 'Подключаев Сквозной', login, roleId },
    });
    expect(hired.status(), await hired.text()).toBe(201);
    const { temporaryPassword } = (await hired.json()) as { temporaryPassword: string };
    await signIn(page.request, origin, login, temporaryPassword);
    const changed = await page.request.post('/api/auth/password', {
      headers: { origin },
      data: { currentPassword: temporaryPassword, newPassword: ownerPassword() },
    });
    expect(changed.status(), await changed.text()).toBe(200);

    const profile = page.getByRole('dialog', { name: tx['profile.title']! });
    const open = async () => {
      await page.goto('/app/home/today?profile=1');
      await expect(profile.locator('[data-profile-telegram]')).toBeVisible();
    };
    await open();
    await expect(profile.locator('[data-profile-ai]')).toHaveCount(0);

    const role = (await (await owner.get(`/api/roles/${roleId}`, { maxRetries: 2 })).json()) as {
      version: number;
      permissions: string[];
    };
    const saved = await owner.patch(`/api/roles/${roleId}`, {
      headers: { origin },
      data: { version: role.version, permissions: [...role.permissions, 'aiOwn'] },
    });
    expect(saved.status(), await saved.text()).toBe(200);
    await open();
    await expect(profile.locator('[data-profile-ai-open]')).toBeVisible();
  } finally {
    await owner.dispose();
  }
});
