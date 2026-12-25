import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  ADMIN_PASSWORD,
  E2E_SUBSCRIPTION,
  ownerPassword,
  platformAdmin,
  search,
  uniqueInn,
} from './admin';
import { cardTab, signIn, uniqueLogin } from './helpers';

// Админка → «Организации» → «Сменить владельца» (доработки 25.12.2026, В1–В11; прототип v222): только
// администратор платформы. Организация, владелец и сотрудник — свои на каждый тест и проект.

const PASSWORD = ownerPassword();
const REASON = 'Приказ № 5 от 20.12.2026';

/** Организация с владельцем и бухгалтером, у обоих свои пароли. */
async function orgWithStaff(page: Page, origin: string) {
  const api = page.request;
  const admin = await platformAdmin(api, origin);
  const word = uniqueLogin('e2e-ow');
  const name = `ОсОО «${word}»`;
  const owner = `${word}-o`;
  const staff = `${word}-s`;
  const temporary = ownerPassword();
  const created = await api.post('/api/admin/organizations', {
    headers: { origin },
    data: {
      name,
      inn: uniqueInn(),
      ownerFullName: 'Прежний Владелец',
      ownerLogin: owner,
      temporaryPassword: temporary,
      subscription: E2E_SUBSCRIPTION,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const own = async (login: string, from: string) => {
    await signIn(api, origin, login, from);
    const res = await api.post('/api/auth/password', {
      headers: { origin },
      data: { currentPassword: from, newPassword: PASSWORD },
    });
    expect(res.status(), await res.text()).toBe(200);
  };
  await own(owner, temporary);
  const roles = (await (await api.get('/api/roles?size=all')).json()) as {
    items: { id: string; name: string }[];
  };
  const hired = await api.post('/api/staff', {
    headers: { origin },
    data: {
      fullName: 'Новый Сотрудников',
      login: staff,
      phone: null,
      roleId: roles.items.find((r) => r.name === 'Бухгалтер')!.id,
    },
  });
  expect(hired.status(), await hired.text()).toBe(201);
  const { employee, temporaryPassword } = (await hired.json()) as {
    employee: { id: string };
    temporaryPassword: string;
  };
  await own(staff, temporaryPassword);
  return { admin, name, owner, staff, staffId: employee.id };
}

/** Строка своей организации в «Организациях». */
async function orgRow(page: Page, isMobile: boolean, name: string): Promise<Locator> {
  await page.goto('/app/orgs');
  await expect(page.locator('[data-grid] [data-id]').first()).toBeVisible();
  await search(page, isMobile, name);
  const row = page.locator('[data-grid] [data-id]').filter({ hasText: name });
  await expect(row).toHaveCount(1);
  return row;
}

const loginStatus = async (page: Page, origin: string, login: string, password: string) =>
  (
    await page.request.post('/api/auth/login', { headers: { origin }, data: { login, password } })
  ).status();

test.describe('Админка: смена владельца организации', () => {
  test('(доработки 25.12.2026, В1–В8) сотрудник вместо владельца, прежний отключён: меню строки, «Было → Станет», вход обоих, карточка и история', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    test.slow(); // две смены пароля, вход троих и смена владельца — на медленной машине дольше 30 с
    const origin = new URL(baseURL!).origin;
    const org = await orgWithStaff(page, origin);
    await signIn(page.request, origin, org.admin, ADMIN_PASSWORD);
    const row = await orgRow(page, isMobile, org.name);
    await row.locator('[data-row-menu]').click();
    await page
      .getByRole('menu', { name: 'Действия' })
      .getByRole('menuitem', { name: 'Сменить владельца' })
      .click();
    const form = page.getByRole('dialog', { name: 'Сменить владельца' });
    await expect(form).toContainText(org.owner);
    await form.getByLabel(/^Сотрудник(?! организации)/).selectOption(org.staffId);

    // Что будет с прежним владельцем, выбирают всегда; до выбора роли и «перейдёт» нет.
    await expect(form.getByText('Перейдёт новому владельцу')).toHaveCount(0);
    await form.locator('[data-owner-option="off"]').click();
    await expect(form.locator('[data-owner-held]')).toContainText('Незавершённые отчёты');
    await form.getByLabel(/^Роль прежнего владельца/).selectOption({ label: 'Бухгалтер' });
    await form.getByLabel(/^Основание/).fill(REASON);
    await form.locator('[data-owner-next]').click();

    const check = page.getByRole('dialog', { name: 'Проверьте смену владельца' });
    await expect(check).toContainText('Прежний Владелец');
    await expect(check).toContainText('Новый Сотрудников');
    await expect(check).toContainText('Бухгалтер, отключён');
    await expect(check.locator('[data-owner-lines]')).toContainText(
      'Прежнему и новому владельцу нужно войти заново',
    );
    // «Назад» — в форму с тем, что введено.
    await check.getByRole('button', { name: 'Назад' }).click();
    await expect(check).toBeHidden();
    await expect(form.getByLabel(/^Основание/)).toHaveValue(REASON);
    await form.locator('[data-owner-next]').click();
    await check.locator('[data-owner-ok]').click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Владелец организации сменён' }),
    ).toBeVisible();
    await expect(form).toBeHidden();

    // Карточка: новый владелец, руководитель в реквизитах и строка истории.
    await row.getByText(org.name).click();
    const card = page.getByRole('dialog', { name: org.name });
    await expect(card.locator('[data-org-owner]')).toHaveText(org.staff);
    await cardTab(page, card, isMobile, 'История');
    await expect(
      card.getByText(`Прежний Владелец (${org.owner}) → Новый Сотрудников (${org.staff})`),
    ).toHaveCount(1);

    // Прежний не входит; новый входит своим паролем и видит раздел владельца.
    await page.goto('about:blank');
    expect(await loginStatus(page, origin, org.owner, PASSWORD)).toBe(403);
    await signIn(page.request, origin, org.staff, PASSWORD);
    expect((await page.request.get('/api/roles?size=all')).status()).toBe(200);
  });

  test('(доработки 25.12.2026, В2, В3, В7) новый человек из карточки: обязательные поля, занятый логин, временный пароль один раз; прежний остаётся сотрудником', async ({
    page,
    baseURL,
  }) => {
    test.slow(); // как выше: свои организация, владелец и сотрудник
    const origin = new URL(baseURL!).origin;
    const org = await orgWithStaff(page, origin);
    await signIn(page.request, origin, org.admin, ADMIN_PASSWORD);
    const orgs = (await (await page.request.get('/api/admin/organizations?size=all')).json()) as {
      items: { name: string; slug: string }[];
    };
    await page.goto(`/app/orgs#orgs/${orgs.items.find((o) => o.name === org.name)!.slug}`);
    const card = page.getByRole('dialog', { name: org.name });
    await card.locator('[data-org-action="owner"]').click();
    const form = page.getByRole('dialog', { name: 'Сменить владельца' });
    await form.locator('[data-owner-option="new"]').click();
    await form.locator('[data-owner-next]').click();
    for (const text of [
      'Введите ФИО',
      'Латиница, цифры, точка, дефис; от 3 символов',
      'Выберите, что будет с прежним владельцем',
      'Укажите основание',
    ])
      await expect(form.getByText(text)).toBeVisible();

    await form.getByLabel(/^ФИО/).fill('Новая Владелица');
    await form.getByLabel(/^Логин/).fill(org.staff);
    await form.locator('[data-owner-option="keep"]').click();
    await form.getByLabel(/^Роль прежнего владельца/).selectOption({ label: 'Бухгалтер' });
    await form.getByLabel(/^Основание/).fill(REASON);
    await form.locator('[data-owner-next]').click();
    const check = page.getByRole('dialog', { name: 'Проверьте смену владельца' });
    await check.locator('[data-owner-ok]').click();
    // Занятый логин: снова форма, ошибка под полем, остальное на месте.
    await expect(form.getByText('Такой логин уже занят на платформе')).toBeVisible();
    await expect(check).toBeHidden();
    const login = `${org.staff}2`;
    await form.getByLabel(/^Логин/).fill(login);
    await form.locator('[data-owner-next]').click();
    await expect(check).toContainText('останется сотрудником с ролью «Бухгалтер»');
    await check.locator('[data-owner-ok]').click();

    const done = page.getByRole('dialog', { name: 'Новый владелец создан' });
    await expect(done).toContainText(login);
    await expect(done.locator('[data-temporary-password]')).toBeVisible();
    await done.getByRole('button', { name: 'Готово' }).click();
    await expect(done).toBeHidden();
    await expect(card.locator('[data-org-owner]')).toHaveText(login);

    // Прежний владелец работает как бухгалтер: его пароль действует, раздела ролей больше нет.
    await page.goto('about:blank');
    await signIn(page.request, origin, org.owner, PASSWORD);
    expect((await page.request.get('/api/roles?size=all')).status()).toBe(403);
  });

  test('(доработки 25.12.2026, В1, В8) демо-организация недоступна с причиной; сотрудника изменили, пока окно открыто, — «Перечитать» и смена проходит', async ({
    page,
    baseURL,
    isMobile,
    playwright,
  }) => {
    test.slow(); // как выше
    const origin = new URL(baseURL!).origin;
    const org = await orgWithStaff(page, origin);
    await signIn(page.request, origin, org.admin, ADMIN_PASSWORD);
    const orgs = (await (await page.request.get('/api/admin/organizations?size=all')).json()) as {
      items: { name: string; isDemo: boolean }[];
    };
    const demo = await orgRow(page, isMobile, orgs.items.find((o) => o.isDemo)!.name);
    await demo.locator('[data-row-menu]').click();
    const menu = page.getByRole('menu', { name: 'Действия' });
    await expect(menu.getByRole('menuitem', { name: 'Сменить владельца' })).toBeDisabled();
    await expect(menu).toContainText('У демо-организации владелец не меняется');
    await page.keyboard.press('Escape');

    const row = await orgRow(page, isMobile, org.name);
    await row.locator('[data-row-menu]').click();
    await menu.getByRole('menuitem', { name: 'Сменить владельца' }).click();
    const form = page.getByRole('dialog', { name: 'Сменить владельца' });
    const employee = form.getByLabel(/^Сотрудник(?! организации)/);
    await employee.selectOption(org.staffId);

    // Тем временем владелец сам меняет этого сотрудника — отдельным сеансом.
    const other = await playwright.request.newContext({ baseURL: origin });
    try {
      await signIn(other, origin, org.owner, PASSWORD);
      const list = (await (await other.get('/api/staff?size=all')).json()) as {
        items: { id: string; version: number }[];
      };
      const saved = await other.patch(`/api/staff/${org.staffId}`, {
        headers: { origin },
        data: {
          fullName: 'Новый Переименованный',
          shortName: 'Новый П.',
          phone: null,
          version: list.items.find((e) => e.id === org.staffId)!.version,
        },
      });
      expect(saved.status(), await saved.text()).toBe(200);
    } finally {
      await other.dispose();
    }

    await form.locator('[data-owner-option="keep"]').click();
    await form.getByLabel(/^Роль прежнего владельца/).selectOption({ label: 'Бухгалтер' });
    await form.getByLabel(/^Основание/).fill(REASON);
    await form.locator('[data-owner-next]').click();
    const ok = page
      .getByRole('dialog', { name: 'Проверьте смену владельца' })
      .locator('[data-owner-ok]');
    await ok.click();
    const notice = form.getByRole('alert');
    await expect(notice).toBeVisible();
    await expect(form.locator('[data-owner-next]')).toBeDisabled();
    await notice.getByRole('button').click();
    await expect(notice).toBeHidden();
    await expect(employee).toContainText('Новый Переименованный');
    await expect(employee).toHaveValue(org.staffId);
    await form.locator('[data-owner-next]').click();
    await ok.click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Владелец организации сменён' }),
    ).toBeVisible();
  });
});
