import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { DEMO_PASSWORD, signIn } from './helpers';

// «Моя организация»: экраны, которые меняют общую запись демо-организации (функции, адрес страницы,
// дни напоминаний, настройки). Файл *.shared.spec.ts идёт после всех остальных тестов и по одному —
// сначала на ПК, потом на телефоне (playwright.config.ts), — чтобы выключенный на время модуль не
// попал в чужую проверку меню и прав. Всё изменённое возвращается как было.

test.describe.configure({ mode: 'serial' });

type Policy = {
  version: number;
  features: Record<string, boolean>;
  remindDays: number[];
  overdueRepeat: boolean;
  telegramActions: boolean;
  digestTime: string;
  weekDay: number;
  timezone: string;
  defaultRoleId: string | null;
  defaultRoleName: string | null;
};

type Logo = { logo: { url: string } | null };

/** Картинка PNG 1 × 1. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

async function policy(api: APIRequestContext) {
  const res = await api.get('/api/org/policy');
  expect(res.status()).toBe(200);
  return (await res.json()) as Policy;
}

async function patchPolicy(api: APIRequestContext, origin: string, data: Partial<Policy>) {
  const res = await api.patch('/api/org/policy', {
    headers: { origin },
    data: { version: (await policy(api)).version, ...data },
  });
  expect(res.status(), await res.text()).toBe(200);
}

async function setSlug(api: APIRequestContext, origin: string, slug: string) {
  const current = (await (await api.get('/api/org')).json()) as { version: number; slug: string };
  if (current.slug === slug) return;
  const res = await api.patch('/api/org', {
    headers: { origin },
    data: { version: current.version, slug },
  });
  expect(res.status(), await res.text()).toBe(200);
}

/** Ссылки меню на модуль в разметке страницы (левая панель; на телефоне она скрыта, но в разметке). */
const moduleLinks = (page: Page, moduleId: string) =>
  page.locator(`aside a[href^="/app/${moduleId}"]`);

test.describe('Этап 1: Моя организация — правки владельца', () => {
  test('владелец выключает модуль в учётной политике — он пропадает из меню у всех сотрудников; включает обратно — появляется', async ({
    page,
    browser,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const colleague = await browser.newContext({ baseURL });
    await signIn(colleague.request, origin, 'alisher', DEMO_PASSWORD);
    const other = await colleague.newPage();
    await other.goto('/app/reports/week');
    await expect(moduleLinks(other, 'projects')).toHaveCount(1);

    await page.goto('/app/org/policy');
    const main = page.locator('main');
    const projects = main.locator('[data-feat-row="projects"]').getByRole('switch');
    await expect(projects).toBeChecked();
    await expect(moduleLinks(page, 'projects')).toHaveCount(1);
    // Прототип v176: без «Изменить» переключатели закрыты.
    await expect(projects).toBeDisabled();
    try {
      await main.locator('[data-policy-edit]').click();
      await projects.click();
      await expect(projects).not.toBeChecked();
      // В черновике правка ещё ни на что не действует: модуль в меню на месте.
      await expect(main.locator('[data-policy-bar="edit"]')).toContainText('изменений: 1');
      await expect(moduleLinks(page, 'projects')).toHaveCount(1);
      await main.locator('[data-policy-save]').click();
      await expect(
        page.getByRole('status').filter({ hasText: 'Учётная политика сохранена: 1 изменение' }),
      ).toBeVisible();
      await expect(main.locator('[data-policy-bar="view"]')).toBeVisible();
      await expect(projects).not.toBeChecked();
      // У владельца модуль пропал сразу, без перезагрузки; в истории — запись.
      await expect(moduleLinks(page, 'projects')).toHaveCount(0);
      if (isMobile) {
        await page.getByRole('button', { name: 'Меню' }).click();
        const sheet = page.getByRole('dialog', { name: 'Меню' });
        const others = sheet.getByRole('navigation', { name: 'Другие модули' });
        await expect(others.getByRole('link', { name: 'Сотрудники' })).toBeVisible();
        await expect(others.getByRole('link', { name: /Проекты/ })).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(sheet).toBeHidden();
      }
      await expect(main.locator('[data-timeline-item]').first()).toContainText(
        'Отключена функция «Проекты контрагентов»',
      );
      // У сотрудника — при следующем открытии страницы.
      await other.reload();
      await expect(moduleLinks(other, 'projects')).toHaveCount(0);
      await expect(moduleLinks(other, 'reports')).toHaveCount(1);

      await main.locator('[data-policy-edit]').click();
      await projects.click();
      await main.locator('[data-policy-save]').click();
      const done = page.getByRole('dialog', { name: 'Функция «Проекты контрагентов» включена' });
      await expect(done).toBeVisible();
      await done.getByRole('button', { name: 'Позже' }).click();
      await expect(done).toBeHidden();
      await expect(projects).toBeChecked();
      await expect(moduleLinks(page, 'projects')).toHaveCount(1);
      await other.reload();
      await expect(moduleLinks(other, 'projects')).toHaveCount(1);
    } finally {
      if (!(await policy(page.request)).features.projects) {
        await patchPolicy(page.request, origin, { features: { projects: true } });
      }
      await colleague.close();
    }
  });

  test('владелец вводит «admin» в «Адрес страницы организации»: поле подсвечено «Этот адрес занят, выберите другой», сохранить нельзя; с адресом «ahti» сохраняется', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await page.goto('/app/org/main');
    const main = page.locator('main');
    // Прототип v176: поля — после «Изменить».
    await main.locator('[data-org-edit]').click();
    const slug = main.getByLabel('Адрес сайта и страниц контрагентов');
    const save = main.getByRole('button', { name: 'Сохранить' });
    await expect(slug).toHaveValue('buhgalter-plyus');
    try {
      await slug.fill('admin');
      await expect(main.getByText('Этот адрес занят, выберите другой')).toBeVisible();
      await expect(slug).toHaveAttribute('aria-invalid', 'true');
      await save.click();
      await expect(slug).toBeFocused();
      await expect(
        page.getByRole('dialog', { name: 'Сменить адрес страницы организации?' }),
      ).toHaveCount(0);
      expect(((await (await page.request.get('/api/org')).json()) as { slug: string }).slug).toBe(
        'buhgalter-plyus',
      );

      await slug.fill('ahti');
      await expect(slug).not.toHaveAttribute('aria-invalid');
      await save.click();
      // Смена адреса ломает ссылки, уже отправленные контрагентам, — сначала вопрос.
      const confirm = page.getByRole('dialog', { name: 'Сменить адрес страницы организации?' });
      await expect(confirm).toContainText('www.buhuchet.kg/ahti/inn/');
      await confirm.getByRole('button', { name: 'Сменить адрес' }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Сохранено' })).toBeVisible();
      // После «Сохранить» — снова карточка (прототип v176), адрес — в ней.
      await expect(main.locator('[data-org-head]')).toBeVisible();
      await expect(main.getByRole('definition').filter({ hasText: /^ahti$/ })).toBeVisible();
      const me = (await (await page.request.get('/api/auth/me')).json()) as {
        organization: { slug: string };
      };
      expect(me.organization.slug).toBe('ahti');
    } finally {
      await setSlug(page.request, origin, 'buhgalter-plyus');
    }
  });

  test('(доработки 20.12.2026, сайт П1) «Электронная почта» организации: неверный адрес — «Проверьте адрес почты», верный сохраняется и виден в карточке; название органа «gns» в адресе страницы занято', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const before = ((await (await page.request.get('/api/org')).json()) as { email: string | null })
      .email;
    await page.goto('/app/org/main');
    const main = page.locator('main');
    await main.locator('[data-org-edit]').click();
    // Названия органов и банков заняты для адреса страницы (сайт П1, прототип v212 `SLUG_BUSY`).
    const slug = main.getByLabel('Адрес сайта и страниц контрагентов');
    await expect(slug).toHaveValue('buhgalter-plyus');
    await slug.fill('gns');
    await expect(main.getByText('Этот адрес занят, выберите другой')).toBeVisible();
    await expect(slug).toHaveAttribute('aria-invalid', 'true');
    await slug.fill('buhgalter-plyus');
    await expect(slug).not.toHaveAttribute('aria-invalid');
    const email = main.getByLabel('Электронная почта');
    const save = main.getByRole('button', { name: 'Сохранить' });
    const typed = `office-${Date.now().toString(36)}@buhgalter-plyus.kg`;
    try {
      await email.fill('почта@');
      await save.click();
      await expect(main.getByText('Проверьте адрес почты')).toBeVisible();
      await email.fill(typed);
      await save.click();
      await expect(page.getByRole('status').filter({ hasText: 'Сохранено' })).toBeVisible();
      await expect(main.locator('[data-org-head]')).toBeVisible();
      await expect(main.getByRole('definition').filter({ hasText: typed })).toBeVisible();
      const saved = (await (await page.request.get('/api/org')).json()) as { email: string | null };
      expect(saved.email).toBe(typed);
    } finally {
      const now = (await (await page.request.get('/api/org')).json()) as {
        version: number;
        email: string | null;
      };
      if (now.email !== before) {
        const res = await page.request.patch('/api/org', {
          headers: { origin },
          data: { version: now.version, email: before },
        });
        expect(res.status(), await res.text()).toBe(200);
      }
    }
  });

  test('дни напоминаний добавляются вводом и убираются крестиком, неверный день — ошибка под полем; «Повторять при просрочке» в блоке «Telegram-уведомления» сохраняется сразу', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const before = await policy(page.request);
    try {
      await page.goto('/app/org/policy');
      const main = page.locator('main');
      const add = main.getByRole('textbox', { name: 'Добавить день напоминания' });
      // Прототип v176: поле ввода дня — только после «Изменить».
      await expect(add).toHaveCount(0);
      await main.locator('[data-policy-edit]').click();
      // Неверный день — ошибка под полем, день не добавляется; ввод убирает ошибку.
      await add.fill('61');
      await add.press('Enter');
      await expect(add).toHaveAttribute('aria-invalid', 'true');
      await expect(main.getByText('От 1 до 60 дней', { exact: true })).toBeVisible();
      await expect(main.locator('[data-chip="61"]')).toHaveCount(0);
      await add.fill('14');
      await expect(add).not.toHaveAttribute('aria-invalid', 'true');
      await add.press('Enter');
      const chip = main.locator('[data-chip="14"]');
      await expect(chip).toHaveText('за 14 дней');
      // Повтор дня не добавляется — уведомление об этом.
      await add.fill('14');
      await add.press('Enter');
      await expect(
        page.getByRole('status').filter({ hasText: 'За 14 дней уже есть в наборе' }),
      ).toBeVisible();
      await expect(main.locator('[data-chip="14"]')).toHaveCount(1);
      await main.locator('[data-policy-save]').click();
      await expect(
        page.getByRole('status').filter({ hasText: 'Учётная политика сохранена: 1 изменение' }),
      ).toBeVisible();
      expect((await policy(page.request)).remindDays).toContain(14);
      await main.locator('[data-policy-edit]').click();
      await chip.getByRole('button', { name: 'Убрать' }).click();
      await expect(chip).toHaveCount(0);
      await main.locator('[data-policy-save]').click();
      await expect.poll(async () => (await policy(page.request)).remindDays).not.toContain(14);

      await page.goto('/app/org/settings');
      const repeat = main.getByRole('switch', { name: /Повторять при просрочке/ });
      await expect(repeat).toBeChecked({ checked: before.overdueRepeat });
      // Пакет 14.11.2026, блок 3: строка «Напоминания сотрудникам о сроках» — дни из учётной политики,
      // повтор сохраняется сразу, без «Сохранить настройки».
      const remind = main.locator('[data-tgn="remind"]');
      await expect(remind).toContainText(`За ${before.remindDays.join(', ')}`);
      await repeat.click();
      await expect(
        page.getByRole('status').filter({
          hasText: before.overdueRepeat
            ? 'Повтор при просрочке выключен'
            : 'Повтор при просрочке включён',
        }),
      ).toBeVisible();
      await expect
        .poll(async () => (await policy(page.request)).overdueRepeat)
        .toBe(!before.overdueRepeat);
    } finally {
      await patchPolicy(page.request, origin, {
        remindDays: before.remindDays,
        overdueRepeat: before.overdueRepeat,
      });
    }
  });

  test('«Запись изменена другим пользователем»: сохранение поверх чужой правки не проходит, «Перечитать» показывает новые значения; часовой пояс и роль по умолчанию сохраняются', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const before = await policy(page.request);
    try {
      await page.goto('/app/org/settings');
      const main = page.locator('main');
      const repeat = main.getByRole('switch', { name: /Повторять при просрочке/ });
      const timezone = main.getByLabel('Часовой пояс');
      const role = main.getByLabel('Роль по умолчанию для новых сотрудников');
      const save = main.getByRole('button', { name: 'Сохранить настройки' });
      await expect(repeat).toBeChecked({ checked: before.overdueRepeat });

      // Пока форма открыта, настройки меняет другой пользователь.
      await patchPolicy(page.request, origin, { overdueRepeat: !before.overdueRepeat });
      await timezone.selectOption('Asia/Almaty');
      await save.click();
      await expect(main.getByText('Запись изменена другим пользователем')).toBeVisible();
      await expect(save).toBeDisabled();
      expect((await policy(page.request)).timezone).toBe(before.timezone);
      await main.getByRole('button', { name: 'Перечитать' }).click();
      await expect(main.getByText('Запись изменена другим пользователем')).toHaveCount(0);
      await expect(repeat).toBeChecked({ checked: !before.overdueRepeat });
      await expect(timezone).toHaveValue(before.timezone);

      await timezone.selectOption('Asia/Almaty');
      await role.selectOption({ label: 'Главный бухгалтер' });
      await save.click();
      await expect(
        page.getByRole('status').filter({ hasText: 'Настройки сохранены' }),
      ).toBeVisible();
      expect(await policy(page.request)).toMatchObject({
        timezone: 'Asia/Almaty',
        defaultRoleName: 'Главный бухгалтер',
      });
    } finally {
      await patchPolicy(page.request, origin, {
        overdueRepeat: before.overdueRepeat,
        timezone: before.timezone,
        ...(before.defaultRoleId ? { defaultRoleId: before.defaultRoleId } : {}),
      });
    }
  });

  test('(пакет заказчика 13.11.2026) «Действия из Telegram»: владелец выключает и включает переключателем — сохраняется сразу, несохранённые поля формы остаются', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const before = await policy(page.request);
    const toastOf = (on: boolean) =>
      page.getByRole('status').filter({
        hasText: on ? 'Действия из Telegram включены' : 'Действия из Telegram выключены',
      });
    try {
      await page.goto('/app/org/settings');
      const main = page.locator('main');
      const row = main.locator('[data-telegram-actions]');
      const actions = row.getByRole('switch');
      await expect(row).toContainText('Действия из Telegram');
      await expect(row).toContainText('пишется в историю с пометкой «через Telegram»');
      await expect(row).toContainText('Выключите, если действия должны быть только на сайте');
      await expect(actions).toBeChecked({ checked: before.telegramActions });

      // Соседнее поле изменено, но не сохранено: переключатель сохраняется сам и поле не сбрасывает.
      const timezone = main.getByLabel('Часовой пояс');
      const other = before.timezone === 'Asia/Almaty' ? 'Asia/Tashkent' : 'Asia/Almaty';
      await timezone.selectOption(other);
      await actions.click();
      await expect(toastOf(!before.telegramActions)).toBeVisible();
      await expect
        .poll(async () => (await policy(page.request)).telegramActions)
        .toBe(!before.telegramActions);
      expect((await policy(page.request)).timezone).toBe(before.timezone);
      await expect(timezone).toHaveValue(other);
      await expect(actions).toBeChecked({ checked: !before.telegramActions });

      // После перезагрузки выбор на месте; обратно — так же сразу.
      await page.reload();
      await expect(actions).toBeChecked({ checked: !before.telegramActions });
      await expect(timezone).toHaveValue(before.timezone);
      await actions.click();
      await expect(toastOf(before.telegramActions)).toBeVisible();
      await expect
        .poll(async () => (await policy(page.request)).telegramActions)
        .toBe(before.telegramActions);
    } finally {
      await patchPolicy(page.request, origin, {
        telegramActions: before.telegramActions,
        timezone: before.timezone,
      });
    }
  });

  test('(пакет 14.11.2026, блок 3) «Telegram-уведомления»: владелец выбирает день недельной сводки и «Час напоминаний» — сохраняется сразу, строки показывают новые день и время; несохранённый часовой пояс остаётся', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const before = await policy(page.request);
    expect(before.features.telegram).toBe(true);
    const nextDay = before.weekDay === 5 ? 3 : 5;
    const [dayName, dayPlural] =
      nextDay === 5 ? ['Пятница', 'по пятницам'] : ['Среда', 'по средам'];
    const nextHour = before.digestTime === '08:30' ? '07:45' : '08:30';
    try {
      await page.goto('/app/org/settings');
      const main = page.locator('main');
      const box = main.locator('[data-tgn-box]');
      await expect(box.getByRole('heading', { name: 'Telegram-уведомления' })).toBeVisible();
      for (const row of ['remind', 'week', 'actions', 'group', 'cpPay', 'cpFee']) {
        await expect(box.locator(`[data-tgn="${row}"]`)).toBeVisible();
      }
      // Прежних отдельных блоков больше нет.
      await expect(main.getByRole('heading', { name: 'Напоминания в Telegram' })).toHaveCount(0);
      await expect(main.getByRole('heading', { name: 'Telegram контрагентов' })).toHaveCount(0);

      // Несохранённый часовой пояс не сбрасывается правкой блока.
      const timezone = main.getByLabel('Часовой пояс');
      const other = before.timezone === 'Asia/Almaty' ? 'Asia/Tashkent' : 'Asia/Almaty';
      await timezone.selectOption(other);

      const week = box.locator('[data-tgn="week"]');
      await week.getByLabel('День сводки').selectOption({ label: dayName });
      await expect(
        page.getByRole('status').filter({ hasText: `Недельная сводка — ${dayPlural}` }),
      ).toBeVisible();
      await expect.poll(async () => (await policy(page.request)).weekDay).toBe(nextDay);
      await expect(week.locator('[data-tgn-kv="days"]')).toContainText(
        dayPlural.charAt(0).toUpperCase() + dayPlural.slice(1),
      );
      await expect(timezone).toHaveValue(other);

      const hour = box.getByLabel('Час напоминаний');
      await hour.fill(nextHour);
      await hour.press('Enter');
      await expect(
        page.getByRole('status').filter({ hasText: `Напоминания будут приходить в ${nextHour}` }),
      ).toBeVisible();
      await expect.poll(async () => (await policy(page.request)).digestTime).toBe(nextHour);
      await expect(week.locator('[data-tgn-kv="at"]')).toContainText(
        `${nextHour}, в час напоминаний`,
      );
      await expect(box.locator('[data-tgn="group"] [data-tgn-kv="at"]')).toContainText(nextHour);
      expect((await policy(page.request)).timezone).toBe(before.timezone);

      // Ничего не прокручивается вбок (на телефоне — тоже).
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(wide).toBe(false);
    } finally {
      await patchPolicy(page.request, origin, {
        weekDay: before.weekDay,
        digestTime: before.digestTime,
        timezone: before.timezone,
      });
    }
  });

  test('логотип PNG до 2 МБ: предпросмотр до сохранения, после «Сохранить» — у организации; «Убрать» и «Сохранить» убирают его', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const removeLogo = async () => {
      const current = (await (await page.request.get('/api/org')).json()) as {
        version: number;
        logo: unknown;
      };
      if (!current.logo) return;
      const res = await page.request.delete(`/api/org/logo?version=${current.version}`, {
        headers: { origin },
      });
      expect(res.status(), await res.text()).toBe(200);
    };
    await removeLogo();
    try {
      await page.goto('/app/org/main');
      const main = page.locator('main');
      await expect(main.locator('[data-org-logo]')).toHaveCount(0);
      await expect(main.locator('[data-org-logo-none]')).toBeVisible();
      await main.locator('[data-org-edit]').click();
      const file = main.getByLabel('Логотип');
      const remove = main.getByRole('button', { name: 'Убрать', exact: true });
      const pick = () =>
        file.setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG });
      await expect(remove).toHaveCount(0);
      // «Убрать» у выбранного, ещё не сохранённого файла отменяет выбор.
      await pick();
      await expect(main.locator('[data-org-logo]')).toHaveAttribute('src', /^blob:/);
      await remove.click();
      await expect(main.locator('[data-org-logo]')).toHaveCount(0);
      await expect(file).toHaveValue('');
      // Предпросмотр — выбранный файл, ещё не сохранённый.
      await pick();
      await expect(main.locator('[data-org-logo]')).toHaveAttribute('src', /^blob:/);
      // Оболочка перечитывает логотип для левой панели и «≡ Другие модули» (доработки 29.11, п. 8).
      const shellLogo = page.waitForResponse(
        (r) =>
          r.request().method() === 'GET' &&
          new URL(r.url()).pathname === '/api/org/logo' &&
          r.status() === 200,
      );
      await main.getByRole('button', { name: 'Сохранить' }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Сохранено' })).toBeVisible();
      await shellLogo;
      // Картинку отдаёт хранилище по временной ссылке (в docker-e2e браузер до него не дотягивается,
      // поэтому проверяется ссылка, а не то, что картинка открылась).
      await expect(main.locator('[data-org-logo]')).not.toHaveAttribute('src', /^blob:/);
      const profile = (await (await page.request.get('/api/org')).json()) as Logo;
      expect(profile.logo?.url).toBeTruthy();
      // После «Сохранить» — снова карточка, логотип в ней (прототип v176).
      await expect(main.locator('[data-org-head] [data-org-logo]')).toBeVisible();

      // «Убрать» у сохранённого логотипа: картинка пропадает сразу, у организации — после «Сохранить».
      await main.locator('[data-org-edit]').click();
      await remove.click();
      await expect(main.locator('[data-org-logo]')).toHaveCount(0);
      await expect(remove).toHaveCount(0);
      await main.getByRole('button', { name: 'Сохранить' }).click();
      await expect
        .poll(async () => ((await (await page.request.get('/api/org')).json()) as Logo).logo)
        .toBeNull();
      const noLogo = page.waitForResponse(
        (r) => new URL(r.url()).pathname === '/api/org/logo' && r.status() === 404,
      );
      await page.reload();
      await expect(main.locator('[data-org-logo]')).toHaveCount(0);
      // Без логотипа у организации в левой панели — значок здания (после ответа «логотипа нет»).
      await noLogo;
      await expect(page.locator('[data-side-org]').first()).toBeAttached();
      await expect(page.locator('[data-side-org-logo]')).toHaveCount(0);
    } finally {
      await removeLogo();
    }
  });
});
