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
    const cell = (section: string) =>
      box.getByRole('switch', {
        name: fill(tx['ai.acc.aria_r']!, { раздел: tx[`ai.sec.${section}`]! }),
      });
    await expect(cell('rep')).toBeChecked();
    await cell('rep').click();
    await saved(page, tx['ai.acc.saved']!);
    await expect(cell('rep')).not.toBeChecked();
    expect(await ask('reports', {}, true)).toContain(
      fill(tx['ai.stop.sec_closed']!, { раздел: tx['ai.sec.rep']! }),
    );

    // Своя настройка владельца начинается с копии общей; у остальных ролей остаётся закрыто.
    const role = box.locator('[data-ai-acc-role]');
    await role.selectOption({ label: tx['ai.acc.owner']! });
    await expect(cell('rep')).not.toBeChecked();
    await cell('rep').click();
    await expect(role.locator('option:checked')).toHaveText(
      fill(tx['ai.acc.role_own']!, { роль: tx['ai.acc.owner']! }),
    );
    await expect(cell('rep')).toBeChecked();
    await ask('reports', {});
    await role.selectOption({ label: tx['ai.acc.all']! });
    await expect(cell('rep')).not.toBeChecked();
    await role.selectOption({ index: (await role.locator('option').count()) - 1 });
    await box.getByRole('button', { name: tx['ai.acc.same']! }).click();
    await saved(page, tx['ai.acc.same_done']!);
    await expect(cell('rep')).not.toBeChecked();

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

test('(доработки 25.12.2026, П13 и П16) «Что ИИ может менять»: сначала всё «Никому» и ИИ отказывает с причиной; «Настроить» открывает действие роли, «Мой ИИ» показывает «Да»; предел в день останавливает запись', async ({
  page,
  baseURL,
  playwright,
  isMobile,
}) => {
  test.slow();
  const origin = new URL(baseURL!).origin;
  await orgWithTypes(page.request, origin, false);
  await setPolicy(page.request, origin, { aiEnabled: true });
  const tx: Texts = await dictionary(page.request);
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    const { ask } = await connectClaude(page.request, outside, origin);
    const task = { tasks: [{ title: 'Позвонить', due: '2099-12-30' }] };
    const act = tx['ai.act.tasks']!;
    expect(await ask('propose_tasks', task, true)).toContain(
      fill(tx['ai.stop.act_closed']!, { действие: act }),
    );
    await page.goto('/app/org/settings');
    const acts = page.locator('[data-ai-acts]');
    await expect(acts.locator('[data-ai-act]')).toHaveCount(17);
    const roles = acts.locator('[data-ai-act-roles]');
    await expect(roles.filter({ hasText: tx['ai.act.nobody']! })).toHaveCount(17);
    await acts
      .getByRole('button', { name: fill(tx['ai.acts.set_aria']!, { действие: act }) })
      .click();
    const who = page.getByRole('dialog', { name: tx['ai.acts.who']! });
    await expect(who).toBeVisible();
    await stillElement(who);
    const owner = tx['ai.acc.owner']!;
    await who.getByRole('checkbox', { name: owner }).check();
    await who.locator('[data-ai-act-save]').click();
    await saved(page, fill(tx['ai.acts.opened']!, { кому: owner }));
    await expect(acts.locator('[data-ai-act="tasks"] [data-ai-act-roles]')).toHaveText(owner);
    await noSideScroll(page);
    await ask('propose_tasks', task);

    const limit = acts.locator('[data-ai-limit]');
    await limit.fill('0');
    await limit.blur();
    await expect(limit).toHaveValue('200');
    await limit.fill('1');
    await limit.blur();
    await saved(page, fill(tx['ai.acts.limit_done']!, { n: 1 }));
    await setPolicy(page.request, origin, { aiFast: true });

    await page.goto('/app/home/today?profile=ai');
    const mine = page.getByRole('dialog', { name: tx['ai.my.title']! });
    await stillElement(mine);
    await cardTab(page, mine, isMobile, tx['ai.my.tab_acc']!);
    const my = (id: string) => mine.locator(`[data-ai-my-acts] [data-ai-act="${id}"]`);
    await expect(my('tasks')).toContainText(tx['ai.my.yes']!);
    await expect(my('cp_new')).toContainText(tx['ai.my.no']!);
    await noSideScroll(page);
    await mine.locator('[data-ai-mode-pick="fast"] input').click();
    await saved(page, tx['ai.my.mode_done_fast']!);
    const two = { tasks: [task.tasks[0], { title: 'Написать', due: '2099-12-30' }] };
    expect(await ask('propose_tasks', two)).toContain(
      fill(tx['ai.prop.limit_wait']!, { n: 1, ждут: 1 }),
    );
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
  await expect(mine.locator('[data-ai-ask]')).toHaveCount(6);
  await noSideScroll(page);
  // ChatGPT (П9): свои четыре шага и тарифы, адрес тот же.
  await stillElement(mine);
  const gpt = mine.getByRole('button', { name: 'ChatGPT', exact: true });
  await gpt.click();
  await expect(gpt).toHaveAttribute('aria-pressed', 'true');
  await expect(mine.locator('[data-ai-steps] li')).toHaveCount(4);
  await expect(mine.locator('[data-ai-steps]')).toContainText(tx['ai.my.g2_x']!);
  await expect(mine.locator('[data-ai-how]')).toContainText(tx['ai.my.privacy_gpt']!);
  await expect(mine.locator('[data-ai-url]')).toHaveText(/\/api\/mcp$/);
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
