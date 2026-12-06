import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEMO_PASSWORD, hire, openCardFold, signIn, tabRow, uniqueLogin } from './helpers';
import { asOwner, assign, newContractor } from './reports';

// Аудит 06.12.2026, этап 2, поток Э — экраны как в прототипе (Н-17, Н-91, Н-92, Н-94…Н-97, Н-103, Н-104).
// Столбцы по умолчанию смотрит новый главный бухгалтер демо-организации: у него нет сохранённых видов
// списков, общих настроек demo-пользователей тест не трогает. Свои записи — свой контрагент на каждый
// запуск и проект (ПК и телефон).

const PASSWORD = 'Свой-пароль-e2e-1';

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

/** Высоты строк таблицы списка: строка в одну линию — у всех одна высота. */
async function rowHeights(page: Page): Promise<number[]> {
  const grid = page.locator('[data-grid][data-view="table"]').first();
  await expect(grid.locator('tbody [data-id]').first()).toBeVisible();
  return grid
    .locator('tbody tr[data-id]')
    .evaluateAll((trs) => trs.map((tr) => Math.round(tr.getBoundingClientRect().height)));
}

test.describe('Аудит 06.12, этап 2: экраны как в прототипе', () => {
  test('(аудит 06.12, Н-96, Н-97, Н-104, Н-95) столбцы «Задач», «Сотрудников» и «Аналитики» по умолчанию, «0» на вкладке', async ({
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
    // Н-95: у «Моих» нового сотрудника — «0», а не пусто.
    await expect(tabRow(page).getByRole('tab', { name: /Мои/ })).toContainText('0');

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

  test('(аудит 06.12, Н-94) строки «Контрагентов», «Задач» и «Проектов» — в одну линию', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    test.skip(isMobile, 'строки таблицы — на ПК');
    const origin = new URL(baseURL!).origin;
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    for (const path of ['/app/cps/all', '/app/tasks/all', '/app/projects/all']) {
      await page.goto(path);
      const heights = await rowHeights(page);
      // Плашки «нет ответственного», «срок прошёл», «День / Месяц» не переносят строку: высоты равны
      // (последняя строка — без нижней границы, на 1 px ниже).
      expect(
        Math.max(...heights) - Math.min(...heights),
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
    await expect(page.locator('[data-cal-filters]').first()).toContainText('Фильтры');
    await expect(page.locator('[data-cal-reset]').first()).toContainText('Сбросить');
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
});
