import { expect, test, type Locator, type Page } from '@playwright/test';
import { ownerPassword } from './admin';
import { connectClaude } from './claude';
import { dictionary, setPolicy, type Texts } from './dash';
import { cardTab, closeWindow, signIn, stillElement, uniqueLogin } from './helpers';
import { orgWithTypes } from './orgs';

// Доступы ИИ в правах роли (версия 222, П1) и «Мой ИИ» (доработки 25.12.2026, П3). Своя организация теста.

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

/** Форма роли «Сотрудники» → «Роли» → «Изменить»; на телефоне группы доступов свёрнуты. */
async function openRole(page: Page, name: string, item: string) {
  await page.goto('/app/staff/roles');
  const row = page
    .locator('[data-grid] [data-id]')
    .filter({ has: page.getByText(name, { exact: true }) });
  await expect(row).toHaveCount(1);
  await row.locator('[data-row-menu]').click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

/** Группа «Доступов ИИ», раскрытая. */
async function aiGroup(win: Locator, id: 'read' | 'acts') {
  const group = win.locator(`[data-ai-group="${id}"]`);
  const head = group.locator('button[aria-expanded]');
  await expect(head).toBeVisible();
  await stillElement(win);
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  await expect(head).toHaveAttribute('aria-expanded', 'true');
  return group;
}

test('(версия 222, П1) доступы ИИ — в правах роли: владелец закрывает раздел и открывает действие той же кнопкой «Сохранить», стоимость обслуживания роли не открыть; в «Настройках» — ссылка на «Роли» и «Делать сразу»', async ({
  page,
  baseURL,
}) => {
  test.slow(); // новая организация и несколько сохранений подряд
  const origin = new URL(baseURL!).origin;
  await orgWithTypes(page.request, origin, false);
  await setPolicy(page.request, origin, { aiEnabled: true });
  const tx: Texts = await dictionary(page.request);

  await page.goto('/app/org/settings');
  const box = page.locator('[data-ai-org]');
  const fast = box.locator('[data-ai-org-fast]').getByRole('switch');
  await fast.click();
  await saved(page, tx['ai.acc.fast_on']!);
  await noSideScroll(page);
  await expect(box.getByRole('link', { name: tx['ai.acc.log_link']! })).toHaveAttribute(
    'href',
    '/app/org/ailog',
  );
  await box.locator('[data-ai-roles]').click();
  await expect(page).toHaveURL(/\/app\/staff\/roles$/);

  const role = 'Бухгалтер';
  await openRole(page, role, tx['roles.action.edit']!);
  const form = page.locator('[data-role-form]');
  const read = await aiGroup(form, 'read');
  const acts = await aiGroup(form, 'acts');
  const check = (group: Locator, id: string) =>
    group.locator(`[data-ai-row="${id}"]`).getByRole('checkbox');
  await expect(check(read, 'pay')).toBeChecked();
  await check(read, 'pay').uncheck();
  await expect(check(acts, 'tasks')).not.toBeChecked();
  await check(acts, 'tasks').check();
  await expect(check(acts, 'cp_fee')).toBeDisabled();
  await expect(acts.locator('[data-ai-row="cp_fee"]')).toContainText(tx['ai.role.owner_only']!);
  await noSideScroll(page);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: tx['btn.save']!, exact: true })
    .click();
  await saved(page, tx['roles.form.done']!);

  // Доступы сохранились за этой ролью; права роли не тронуты.
  const roles = (await (
    await page.request.get('/api/roles?size=all', { maxRetries: 2 })
  ).json()) as {
    items: { id: string; name: string }[];
  };
  const id = roles.items.find((r) => r.name === role)!.id;
  const policy = (await (await page.request.get('/api/org/policy', { maxRetries: 2 })).json()) as {
    aiAccess: Record<string, Record<string, { r: boolean }>>;
    aiActs: Record<string, string[]>;
  };
  expect(policy.aiAccess[id]!['pay']!.r).toBe(false);
  expect(policy.aiActs['tasks']).toEqual([id]);
  await openRole(page, role, tx['roles.action.edit']!);
  await aiGroup(form, 'read');
  await aiGroup(form, 'acts');
  await expect(check(read, 'pay')).not.toBeChecked();
  await expect(check(acts, 'tasks')).toBeChecked();
});

test('(версия 222, П1; доработки 25.12.2026, П13 и П16) «Настроить доступы ИИ» владельца: сначала всё закрыто и ИИ отказывает с причиной; открытое действие и раздел действуют сразу, «Мой ИИ» показывает «Да»; предел в день останавливает запись', async ({
  page,
  baseURL,
  playwright,
  isMobile,
}) => {
  test.slow();
  const origin = new URL(baseURL!).origin;
  await orgWithTypes(page.request, origin, false);
  await setPolicy(page.request, origin, { aiEnabled: true, features: { fee: true } });
  const tx: Texts = await dictionary(page.request);
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    const { ask } = await connectClaude(page.request, outside, origin);
    const task = { tasks: [{ title: 'Позвонить', due: '2099-12-30' }] };
    expect(await ask('propose_tasks', task, true)).toContain(
      fill(tx['ai.stop.act_closed']!, { действие: tx['ai.act.tasks']! }),
    );
    await openRole(page, tx['ai.acc.owner']!, tx['ai.role.set']!);
    const own = page.locator('[data-ai-role-dialog]');
    await expect(own).toBeVisible();
    const acts = await aiGroup(own, 'acts');
    const read = await aiGroup(own, 'read');
    await expect(acts.getByRole('checkbox', { checked: true })).toHaveCount(0);
    await acts.locator('[data-ai-row="tasks"]').getByRole('checkbox').check();
    await acts.locator('[data-ai-row="cp_fee"]').getByRole('checkbox').check();
    await read.locator('[data-ai-row="rep"]').getByRole('checkbox').uncheck();
    await noSideScroll(page);
    await page.locator('[data-ai-role-save]').click();
    await saved(page, tx['ai.role.saved']!);
    await ask('propose_tasks', task);
    expect(await ask('reports', {}, true)).toContain(
      fill(tx['ai.stop.sec_closed']!, { раздел: tx['ai.sec.rep']! }),
    );

    await page.goto('/app/org/settings');
    const limit = page.locator('[data-ai-org] [data-ai-limit]');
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
    await expect(my('cp_fee')).toContainText(tx['ai.my.yes']!);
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
  // Пока ИИ выключен, в профиле — причина и «?» вместо кнопки (версия 224, П3; версия 229, Ф5).
  await page.goto('/app/home/today?profile=1');
  const profile = page.getByRole('dialog', { name: tx['profile.title']! });
  await expect(profile.locator('[data-profile-telegram]')).toBeVisible();
  await expect(profile.locator('[data-profile-ai="off"] [data-feature-help="ai"]')).toBeVisible();
  await expect(profile.locator('[data-profile-ai-open]')).toHaveCount(0);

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

test('(доработки 25.12.2026, сценарий 1) право «Подключать свой ИИ»: у сотрудника без права в «Мой ИИ» причина вместо кнопки, владелец дал право роли — кнопка появилась', async ({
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
    await expect(profile.locator('[data-profile-ai="off"]')).toBeVisible();
    await expect(profile.locator('[data-profile-ai-open]')).toHaveCount(0);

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
