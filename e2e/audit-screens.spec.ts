import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  defaultResponsible,
  DEMO_PASSWORD,
  hire,
  openCardFold,
  openSearch,
  signIn,
  tabRow,
  uniqueLogin,
} from './helpers';
import { asOwner, assign, newContractor } from './reports';

// Аудит 06.12.2026, этап 2, поток Э — экраны как в прототипе (Н-17, Н-91, Н-92, Н-94…Н-97, Н-103, Н-104).
// Столбцы по умолчанию смотрит новый главный бухгалтер демо-организации: у него нет сохранённых видов
// списков, общих настроек demo-пользователей тест не трогает. Свои записи — свой контрагент на каждый
// запуск и проект (ПК и телефон).

const PASSWORD = 'Свой-пароль-e2e-1';

const uniqueWord = (prefix: string) =>
  `${prefix} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Новый главный бухгалтер демо-организации входит в браузере (свои виды списков — по умолчанию). */
async function signInAsNewChief(page: Page, origin: string) {
  const login = uniqueLogin('e2e-audit');
  const { temporaryPassword } = await hire(page.request, origin, login, null, 'Главный бухгалтер');
  await signIn(page.request, origin, login, temporaryPassword);
  const changed = await page.request.post('/api/auth/password', {
    headers: { origin },
    data: { currentPassword: temporaryPassword, newPassword: PASSWORD },
  });
  expect(changed.status(), await changed.text()).toBe(200);
}

/** Ключи видимых столбцов таблицы списка. */
async function shownColumns(page: Page): Promise<string[]> {
  const grid = page.locator('[data-grid][data-view="table"]').first();
  await expect(grid.locator('tbody [data-id]').first()).toBeVisible();
  return grid
    .locator('thead th[data-column]')
    .evaluateAll((ths) => ths.map((th) => th.getAttribute('data-column') ?? ''));
}

test.describe('Аудит 06.12, этап 2: экраны как в прототипе', () => {
  test('(аудит 06.12, Н-96, Н-97, Н-104) столбцы «Задач», «Сотрудников» и «Аналитики» по умолчанию', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    // Столбцы — у таблицы ПК; на телефоне список — плитки.
    test.skip(isMobile, 'столбцы таблицы — на ПК');
    const origin = new URL(baseURL!).origin;
    await signInAsNewChief(page, origin);

    // Н-96: «Задачи» — задача, контрагент, исполнитель, срок, статус (прототип `SHOW['tasks-']`).
    await page.goto('/app/tasks/all');
    expect(await shownColumns(page)).toEqual(['title', 'cp', 'exec', 'date', 'status']);

    // Н-97: «Сотрудники» — контрагентов и просрочено считает сервер.
    await page.goto('/app/staff/list');
    expect(await shownColumns(page)).toEqual(
      expect.arrayContaining(['fullName', 'role', 'phone', 'cps', 'overdue', 'active']),
    );
    expect(await shownColumns(page)).not.toContain('open');
    const staff = (await (await page.request.get('/api/staff?size=all')).json()) as {
      items: { stats?: { cps: number } }[];
    };
    expect(staff.items.some((e) => (e.stats?.cps ?? 0) > 0)).toBe(true);

    // Н-104: «Аналитика» — пять столбцов прототипа `SHOW['an-cps']`.
    await page.goto('/app/home/analytics');
    expect((await shownColumns(page)).sort()).toEqual(['cp', 'debt', 'fee', 'feeCh', 'total']);
  });

  test('(аудит 06.12, Н-95) у вкладок «Задач» и «Проектов» без записей — «0»', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await signInAsNewChief(page, origin);
    // У нового сотрудника своих задач и проектов нет: число вкладки — «0», а не пусто (прототип `t.count!=null`).
    await page.goto('/app/tasks/all');
    for (const name of [/^Мои/, /^Поставленные мной/])
      await expect(tabRow(page).getByRole('tab', { name }).first()).toContainText('0');
    await page.goto('/app/projects/all');
    await expect(tabRow(page).getByRole('tab', { name: /^Мои/ }).first()).toContainText('0');
  });

  test('(аудит 06.12, Н-94) строки «Контрагентов», «Задач» и «Проектов» — в одну линию', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    test.skip(isMobile, 'строки таблицы — на ПК');
    const origin = new URL(baseURL!).origin;
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const api = page.request;
    const word = uniqueWord('Строка');
    const me = await defaultResponsible(api);
    // Свои записи: в каждом списке одна «длинная» (длинное название, «срок прошёл») и одна обычная.
    await newContractor(api, origin, {
      name: `ОсОО «${word} ${'очень длинное название '.repeat(6)}»`,
    });
    await newContractor(api, origin, { name: `ОсОО «${word}»` });
    const options = (await (await api.get('/api/tasks/form-options')).json()) as {
      categories: { code: string }[];
    };
    for (const dueDate of ['2026-01-05', '2099-12-30']) {
      const res = await api.post('/api/tasks', {
        headers: { origin },
        data: {
          title: `${word} ${dueDate}`,
          description: '',
          categoryCode: options.categories[0]!.code,
          contractorId: null,
          executorEmployeeId: me,
          term: 'day',
          dueDate,
          needFile: false,
          confirm: false,
        },
      });
      expect(res.status(), await res.text()).toBe(201);
    }
    const cp = await newContractor(api, origin);
    for (const endsOn of ['2026-01-31', '2099-12-31']) {
      const res = await api.post('/api/projects', {
        headers: { origin },
        data: {
          contractorId: cp.id,
          status: 'in_progress',
          name: `${word} ${endsOn}`,
          startsOn: '2026-01-01',
          endsOn,
          description: '',
          plan: null,
          members: [me],
          lead: me,
        },
      });
      expect(res.status(), await res.text()).toBe(201);
    }

    for (const path of ['/app/cps/all', '/app/tasks/all', '/app/projects/all']) {
      await page.goto(path);
      await (await openSearch(page)).fill(word);
      const rows = page
        .locator('[data-grid][data-view="table"]')
        .first()
        .locator('tbody tr[data-id]');
      await expect(rows).toHaveCount(2);
      if (path === '/app/tasks/all') await expect(rows.locator('[data-overdue]')).toHaveCount(1);
      if (path === '/app/projects/all') await expect(rows.getByText('срок прошёл')).toHaveCount(1);
      const heights = await rows.evaluateAll((trs) =>
        trs.map((tr) => Math.round(tr.getBoundingClientRect().height)),
      );
      // Длинное название и плашка «срок прошёл» не переносят строку: высоты равны (допуск 1 px — граница).
      expect(
        Math.abs(heights[0]! - heights[1]!),
        `${path}: ${heights.join(', ')}`,
      ).toBeLessThanOrEqual(1);
    }
  });

  test('(аудит 06.12, Н-103) блок «Файлы» — кнопки обычным регистром', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await page.goto('/samples');
    const attach = page.locator('[data-sample-files]').getByRole('button', { name: 'Прикрепить' });
    await expect(attach).toBeVisible();
    expect(await attach.evaluate((b) => getComputedStyle(b).textTransform)).toBe('none');
  });

  test('(аудит 06.12, Н-92) календарь на телефоне — «Фильтры» и «Сбросить» с подписями', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    test.skip(!isMobile, 'подписи на ПК были и раньше');
    const origin = new URL(baseURL!).origin;
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await page.goto('/app/home/today');
    // Подпись была в DOM и раньше, но скрыта на телефоне: проверяем, что её видно.
    await expect(page.locator('[data-cal-filters]').first().getByText('Фильтры')).toBeVisible();
    await expect(page.locator('[data-cal-reset]').first().getByText('Сбросить')).toBeVisible();
  });

  test('(аудит 06.12, Н-17) «Ставки и сроки»: запись изменили — «Перечитать» берёт свежие данные', async ({
    page,
    baseURL,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const cp = await newContractor(page.request, origin);
    await assign(page.request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'soc',
      fromMonth: '2026-07-01',
    });
    await page.goto(`/app/cps/all?contractor=${cp.id}`);
    const card = page.getByRole('dialog').filter({ has: page.locator('[data-cp-card]') });
    const fold = await openCardFold(card, 'asg');
    await fold.locator('[data-asg-edit="soc"]').click();
    const dialog: Locator = page
      .getByRole('dialog')
      .filter({ has: page.locator('[data-asg-dialog="soc"]') });
    await dialog.getByLabel('Примечание').fill('Своё примечание');

    // Пока окно открыто, назначение меняют в другом месте.
    const listed = (await (
      await page.request.get(`/api/contractors/${cp.id}/assignments`)
    ).json()) as { items: { id: string; version: number; reportTypeCode: string }[] };
    const a = listed.items.find((x) => x.reportTypeCode === 'soc')!;
    const other = await page.request.patch(`/api/assignments/${a.id}`, {
      headers: { origin },
      data: { note: 'Изменено в другом окне', markPast: false, version: a.version },
    });
    expect(other.status(), await other.text()).toBe(200);

    const save = dialog.locator('[data-asg-ok]');
    await save.click();
    const notice = dialog.locator('[data-asg-changed]');
    await expect(notice).toContainText('Запись изменена другим пользователем');
    await expect(save).toBeDisabled();
    await notice.getByRole('button', { name: 'Перечитать' }).click();
    await expect(notice).toBeHidden();
    await expect(dialog.getByLabel('Примечание')).toHaveValue('Изменено в другом окне');
    await expect(save).toBeEnabled();
  });

  test('(аудит 06.12, Н-19) «Ставки и сроки отчётов»: второй вид не сохранился — окно называет сохранённый', async ({
    page,
    baseURL,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const cp = await newContractor(page.request, origin);
    for (const reportTypeCode of ['soc', 'nds'])
      await assign(page.request, origin, {
        contractorId: cp.id,
        reportTypeCode,
        fromMonth: '2026-07-01',
      });
    await page.goto(`/app/cps/all?contractor=${cp.id}`);
    const card = page.getByRole('dialog').filter({ has: page.locator('[data-cp-card]') });
    await openCardFold(card, 'asg');
    // «Ставки» — в заголовке раздела «Сдаёт отчёты».
    await card.locator('[data-cp-rates]').click();
    const dialog = page.getByRole('dialog', { name: 'Ставки и сроки отчётов' });
    for (const code of ['soc', 'nds'])
      await dialog.locator(`[data-rates-fixed="${code}"]`).fill('1500');

    // Виды сохраняются по одному: второй запрос обрывается.
    let patches = 0;
    await page.route('**/api/assignments/*', async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      patches += 1;
      return patches === 2 ? route.abort('failed') : route.fallback();
    });
    await dialog.locator('[data-rates-ok]').click();
    await expect(dialog.getByRole('alert')).toContainText(/^Сохранено: \S+\. Не сохранено — \S+: /);
    expect(patches).toBe(2);
    await page.unroute('**/api/assignments/*');
  });
});
