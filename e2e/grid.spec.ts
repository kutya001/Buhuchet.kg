import { expect, test, type APIRequestContext, type Page, type Response } from '@playwright/test';
import {
  DEMO_PASSWORD,
  finger,
  hire,
  onPhone,
  openColumnFilter,
  openColumns,
  openGrouping,
  phoneListMenu,
  phoneTableView,
  settledBox,
  signIn,
  uniqueLogin,
  openSearch,
} from './helpers';
import { openBoard } from './board';
import { dictionary } from './dash';

// Общий список записей (UnifiedDataGrid, задачи #14–#16) на списке сотрудников через настоящий
// сайт: страницы с сервера, настройки вида пользователя, группировка, фильтры у столбцов, поиск и
// действия над записью без правого клика. У каждого теста свой новый сотрудник с ролью «Главный
// бухгалтер» (видит модуль «Сотрудники») или своей ролью с правом «Сотрудники и роли»: его вид списка
// не пересекается с другими тестами.

const isStaffList = (r: Response) =>
  r.request().method() === 'GET' && new URL(r.url()).pathname === '/api/staff';

/** Число с разрядами через неразрывный пробел, как «1–25 из 1 250» внизу списка. */
const grouped = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

interface StaffPage {
  items: { id: string; fullName: string }[];
  total: number;
  page: number;
  groups?: {
    key: string;
    label: string | null;
    count: number;
    sub?: { label: string | null; count: number }[];
  }[];
}

/** Ответ списка, у которого параметр `name` равен `value`. */
const listWith = (name: string, value: string) => (r: Response) =>
  isStaffList(r) && new URL(r.url()).searchParams.get(name) === value;

/** Ответ сохранения вида списка сотрудников без группировки. */
const savedUngrouped = (r: Response) =>
  r.request().method() === 'PUT' &&
  new URL(r.url()).pathname === '/api/view-settings/staff.list' &&
  !(JSON.parse(r.request().postData() ?? '{}') as { group?: string[] }).group?.length;

/**
 * Владелец создаёт двух бухгалтеров с общим редким словом в ФИО и блокирует второго: поиск по слову
 * находит обоих, фильтр «Статус: Активен» оставляет первого.
 */
async function hirePair(
  api: APIRequestContext,
  origin: string,
  word: string,
  roleName = 'Бухгалтер',
) {
  await signIn(api, origin, 'erkin', DEMO_PASSWORD);
  const roles = (await (await api.get('/api/roles?size=all')).json()) as {
    items: { id: string; name: string }[];
  };
  const roleId = roles.items.find((r) => r.name === roleName)!.id;
  const made: { id: string; version: number; login: string }[] = [];
  for (const n of ['Первый', 'Второй']) {
    const login = uniqueLogin('e2e-pair');
    const res = await api.post('/api/staff', {
      headers: { origin },
      data: { fullName: `Сочетаев ${word} ${n}`, login, roleId },
    });
    expect(res.status(), await res.text()).toBe(201);
    made.push({
      ...((await res.json()) as { employee: { id: string; version: number } }).employee,
      login,
    });
  }
  const blocked = await api.post(`/api/staff/${made[1]!.id}/block`, {
    headers: { origin },
    data: { version: made[1]!.version },
  });
  expect(blocked.status(), await blocked.text()).toBe(200);
  await api.post('/api/auth/logout', { headers: { origin } });
  return made;
}

/**
 * Роль «Бухгалтера» без «Подключать свой ИИ»: это право выдаёт только владелец, и сотрудника с ним
 * кадровик не меняет и не блокирует.
 */
async function plainRole(api: APIRequestContext, origin: string) {
  await signIn(api, origin, 'erkin', DEMO_PASSWORD);
  const roles = (await (await api.get('/api/roles?size=all')).json()) as {
    items: { id: string; name: string }[];
  };
  const name = `Без ИИ ${uniqueLogin('e2e')}`;
  const made = await api.post('/api/roles', {
    headers: { origin },
    data: { name, copyFromRoleId: roles.items.find((r) => r.name === 'Бухгалтер')!.id },
  });
  expect(made.status(), await made.text()).toBe(201);
  const role = (await made.json()) as { id: string; version: number; permissions: string[] };
  const saved = await api.patch(`/api/roles/${role.id}`, {
    headers: { origin },
    data: { version: role.version, permissions: role.permissions.filter((p) => p !== 'aiOwn') },
  });
  expect(saved.status(), await saved.text()).toBe(200);
  return name;
}

/** В демо-организации не меньше `min` сотрудников: недостающих владелец создаёт через API. */
async function ensureStaff(api: APIRequestContext, origin: string, min: number) {
  await signIn(api, origin, 'erkin', DEMO_PASSWORD);
  const { total } = (await (await api.get('/api/staff?size=25')).json()) as StaffPage;
  const roles = (await (await api.get('/api/roles?size=all')).json()) as {
    items: { id: string; name: string }[];
  };
  const roleId = roles.items.find((r) => r.name === 'Бухгалтер')!.id;
  const prefix = uniqueLogin('e2e-many');
  for (let made = 0; made < min - total; made += 10) {
    await Promise.all(
      Array.from({ length: Math.min(10, min - total - made) }, async (_, i) => {
        const res = await api.post('/api/staff', {
          headers: { origin },
          data: {
            fullName: `Списков Сквозной ${made + i + 1}`,
            login: `${prefix}-${made + i}`,
            roleId,
          },
        });
        expect(res.status(), await res.text()).toBe(201);
      }),
    );
  }
  await api.post('/api/auth/logout', { headers: { origin } });
}

/** Новый главный бухгалтер входит в браузере и меняет временный пароль. */
async function signInAsNewChief(page: Page, origin: string) {
  const login = uniqueLogin('e2e-grid');
  const { temporaryPassword } = await hire(page.request, origin, login, null, 'Главный бухгалтер');
  await signIn(page.request, origin, login, temporaryPassword);
  const changed = await page.request.post('/api/auth/password', {
    headers: { origin },
    data: { currentPassword: temporaryPassword, newPassword: 'Свой-пароль-e2e-1' },
  });
  expect(changed.status(), await changed.text()).toBe(200);
}

/**
 * Владелец создаёт роль «как у главного бухгалтера и ещё «Сотрудники и роли»» и сотрудника с ней;
 * сотрудник входит в браузере и меняет временный пароль. Действия над сотрудниками не трогают
 * владельца демо-организации, которым входят другие тесты.
 */
async function signInAsStaffManager(page: Page, origin: string, setup: APIRequestContext) {
  await signIn(setup, origin, 'erkin', DEMO_PASSWORD);
  const roles = (await (await setup.get('/api/roles?size=all')).json()) as {
    items: { id: string; name: string }[];
  };
  const chief = roles.items.find((r) => r.name === 'Главный бухгалтер')!.id;
  const made = await setup.post('/api/roles', {
    headers: { origin },
    data: { name: `Сквозная роль ${uniqueLogin('staff')}`, copyFromRoleId: chief },
  });
  expect(made.status(), await made.text()).toBe(201);
  const role = (await made.json()) as { id: string; version: number; permissions: string[] };
  const saved = await setup.patch(`/api/roles/${role.id}`, {
    headers: { origin },
    data: { version: role.version, permissions: [...role.permissions, 'staff'] },
  });
  expect(saved.status(), await saved.text()).toBe(200);
  const login = uniqueLogin('e2e-staff');
  const hired = await setup.post('/api/staff', {
    headers: { origin },
    data: { fullName: 'Кадров Сквозной Тестович', login, roleId: role.id },
  });
  expect(hired.status(), await hired.text()).toBe(201);
  const { temporaryPassword } = (await hired.json()) as { temporaryPassword: string };
  await setup.post('/api/auth/logout', { headers: { origin } });
  await signIn(page.request, origin, login, temporaryPassword);
  const changed = await page.request.post('/api/auth/password', {
    headers: { origin },
    data: { currentPassword: temporaryPassword, newPassword: 'Свой-пароль-e2e-1' },
  });
  expect(changed.status(), await changed.text()).toBe(200);
}

/** Заголовки таблицы по порядку (ключи столбцов). */
const headers = (page: Page) =>
  page
    .locator('[data-grid] th[data-column]')
    .evaluateAll((ths) => ths.map((th) => th.getAttribute('data-column')));

test.describe('Списки: UnifiedDataGrid', () => {
  test('список из 250 записей листается страницами, сервер отдаёт только текущую страницу', async ({
    page,
    playwright,
    baseURL,
  }) => {
    test.setTimeout(180_000);
    const origin = new URL(baseURL!).origin;
    const setup = await playwright.request.newContext({ baseURL });
    await ensureStaff(setup, origin, 250);
    await setup.dispose();
    await signInAsNewChief(page, origin);

    const firstLoad = page.waitForResponse(isStaffList);
    await page.goto('/app/staff/list');
    const first = (await (await firstLoad).json()) as StaffPage;
    expect(first.items).toHaveLength(25);
    expect(first.page).toBe(1);
    expect(first.total).toBeGreaterThanOrEqual(250);

    const grid = page.locator('[data-grid]');
    const footer = page.locator('[data-grid-footer]');
    await expect(grid.locator('[data-id]')).toHaveCount(25);
    await expect(footer).toContainText(`1–25 из ${grouped(first.total)}`);
    await expect(page.locator('[data-grid-page]')).toHaveText(`1 / ${Math.ceil(first.total / 25)}`);

    const secondLoad = page.waitForResponse(
      (r) => isStaffList(r) && new URL(r.url()).searchParams.get('page') === '2',
    );
    await page.getByRole('button', { name: 'Вперёд' }).click();
    const second = (await (await secondLoad).json()) as StaffPage;
    expect(second.items).toHaveLength(25);
    expect(second.page).toBe(2);
    expect(second.items[0]!.id).not.toBe(first.items[0]!.id);
    await expect(grid.locator('[data-id]').first()).toHaveAttribute('data-id', second.items[0]!.id);
    await expect(grid.locator('[data-id]')).toHaveCount(25);
    await expect(footer).toContainText(`26–50 из ${grouped(second.total)}`);
    await expect(page.locator('[data-grid-page]')).toHaveText(
      `2 / ${Math.ceil(second.total / 25)}`,
    );
  });

  test('скрыл столбец, поменял порядок и сортировку — после перезагрузки страницы вид тот же', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    await signInAsNewChief(page, origin);
    await page.goto('/app/staff/list');
    await expect(page.locator('[data-grid] [data-id]').first()).toBeVisible();
    // На телефоне по умолчанию — карточки: переключаемся на таблицу (выбор тоже запоминается).
    if (isMobile) await phoneTableView(page);
    // «Уровень» — у главбуха есть право «Видеть уровни сотрудников» (База знаний, 2.30); «Контрагентов»
    // и «Просрочено» — по умолчанию, как в прототипе `SHOW['staff']` (аудит 06.12, Н-97).
    await expect
      .poll(() => headers(page))
      .toEqual(['fullName', 'role', 'phone', 'cps', 'overdue', 'active', 'kb']);

    // «Столбцы»: скрыть «Телефон», «Роль» — наверх.
    const panel = await openColumns(page);
    await panel.getByRole('checkbox', { name: 'Телефон' }).uncheck();
    // «Роль» — третья в общем порядке столбцов (после ФИО и скрытого «Логина»).
    for (let i = 0; i < 2; i++) await panel.getByRole('button', { name: 'Выше: Роль' }).click();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect
      .poll(() => headers(page))
      .toEqual(['role', 'fullName', 'cps', 'overdue', 'active', 'kb']);

    // Сортировка по «ФИО»: настройки уходят на сервер вместе со всеми правками.
    const saved = page.waitForResponse(
      (r) =>
        r.request().method() === 'PUT' &&
        new URL(r.url()).pathname === '/api/view-settings/staff.list' &&
        (JSON.parse(r.request().postData() ?? '{}') as { sort?: { key: string } }).sort?.key ===
          'fullName',
    );
    const sorted = page.waitForResponse(
      (r) => isStaffList(r) && new URL(r.url()).searchParams.get('sort') === 'fullName.asc',
    );
    await page.getByTitle('Сортировать: ФИО').click();
    expect((await saved).status()).toBe(200);
    expect((await sorted).status()).toBe(200);
    await expect(page.locator('th[data-column="fullName"]')).toHaveAttribute(
      'aria-sort',
      'ascending',
    );

    const reloaded = page.waitForResponse(
      (r) => isStaffList(r) && new URL(r.url()).searchParams.get('sort') === 'fullName.asc',
    );
    await page.reload();
    expect((await reloaded).status()).toBe(200);
    await expect
      .poll(() => headers(page))
      .toEqual(['role', 'fullName', 'cps', 'overdue', 'active', 'kb']);
    await expect(page.locator('th[data-column="fullName"]')).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
    await expect(page.locator('[data-grid]')).toHaveAttribute('data-view', 'table');
  });

  test('(доработки 20.12.2026, П3–П4) «Убрать все», «Выделить все», «По умолчанию» в «Столбцах»; карточки «В ряд: 2» запоминаются, на телефоне — всегда одна', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    await signInAsNewChief(page, origin);
    const t = await dictionary(page.request);
    const word = (key: string, n?: string) => t[key]!.replace('{n}', n ?? '');
    if (isMobile) {
      // Телефон: «В ряд: 2», сохранённое на ПК, — до открытия списка: страница загрузит его вместе с видом
      // и сама сохранит дальше (своя запись в обход страницы после её правок столкнулась бы с отложенным
      // сохранением страницы, № 33).
      const put = await page.request.put('/api/view-settings/staff.list', {
        headers: { origin },
        data: { ccols: 2 },
      });
      expect(put.status(), await put.text()).toBe(200);
    }
    await page.goto('/app/staff/list');
    await expect(page.locator('[data-grid] [data-id]').first()).toBeVisible();
    if (isMobile) await phoneTableView(page);
    const initial = await headers(page);
    expect(initial.length).toBeGreaterThan(2);

    const panel = await openColumns(page);
    await panel.getByRole('button', { name: word('grid.cols_none') }).click();
    // Остаётся первый столбец по порядку — «ФИО».
    await expect.poll(() => headers(page)).toEqual(['fullName']);
    await panel.getByRole('button', { name: word('grid.cols_all') }).click();
    const boxes = panel.getByRole('checkbox');
    await expect(boxes.first()).toBeChecked();
    expect(
      await boxes.evaluateAll((all) => all.every((b) => (b as HTMLInputElement).checked)),
    ).toBe(true);
    await expect.poll(async () => (await headers(page)).length).toBeGreaterThan(initial.length);
    await panel.getByRole('button', { name: word('grid.cols_default') }).click();
    await expect.poll(() => headers(page)).toEqual(initial);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();

    if (isMobile) {
      // На телефоне карточки всегда по одной в ряд, даже когда на ПК сохранено «В ряд: 2»: кнопки «В ряд» нет.
      await phoneListMenu(page, /^Карточки/);
      await expect(page.locator('[data-grid]')).toHaveAttribute('data-view', 'cards');
      await expect(page.locator('[data-grid] [data-id]').first()).toBeVisible();
      await expect(page.locator('[data-grid-per-row]')).toHaveCount(0);
      await expect(page.locator('[data-grid-cards]').first()).not.toHaveAttribute('data-per-row');
      const phoneColumns = await page
        .locator('[data-grid-cards]')
        .first()
        .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
      expect(phoneColumns).toBe(1);
      // Страница сохранила вид «Карточки» (из настроек после «По умолчанию»), а «В ряд: 2» не сбросилось.
      await expect
        .poll(async () => {
          const res = await page.request.get('/api/view-settings');
          const body = (await res.json()) as {
            items: Record<string, { phoneView?: string; ccols?: number }>;
          };
          const view = body.items['staff.list'];
          return { phoneView: view?.phoneView, ccols: view?.ccols };
        })
        .toEqual({ phoneView: 'cards', ccols: 2 });
      return;
    }
    await page.locator('[data-grid-view] [data-view="cards"]').click();
    await expect(page.locator('[data-grid]')).toHaveAttribute('data-view', 'cards');
    const saved = page.waitForResponse(
      (r) =>
        r.request().method() === 'PUT' &&
        new URL(r.url()).pathname === '/api/view-settings/staff.list' &&
        (JSON.parse(r.request().postData() ?? '{}') as { ccols?: number }).ccols === 2,
    );
    await page.getByRole('button', { name: word('grid.per_row', t['grid.per_row_auto']) }).click();
    await page.getByRole('menuitem', { name: word('grid.per_row_n.few', '2') }).click();
    expect((await saved).status()).toBe(200);
    await expect(page.locator('[data-grid-cards]').first()).toHaveAttribute('data-per-row', '2');
    await page.reload();
    await expect(page.locator('[data-grid-cards]').first()).toHaveAttribute('data-per-row', '2');
    await expect(page.getByRole('button', { name: word('grid.per_row', '2') })).toBeVisible();
    const columns = await page
      .locator('[data-grid-cards]')
      .first()
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
    expect(columns).toBe(2);
  });

  test('группировка по двум полям показывает вложенные группы с числом записей; фильтр-плашка и поиск сочетаются', async ({
    page,
    playwright,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    // Слово из букв без цифр: поиск ищет его в ФИО, а не в логине.
    const word = `Сквозь${Array.from({ length: 6 }, () => 'абвгдежзиклмнопрстуф'[Math.floor(Math.random() * 20)]).join('')}`;
    const setup = await playwright.request.newContext({ baseURL });
    await hirePair(setup, origin, word);
    await setup.dispose();
    await signInAsNewChief(page, origin);
    await page.goto('/app/staff/list');
    const grid = page.locator('[data-grid]');
    await expect(grid.locator('[data-id]').first()).toBeVisible();
    // Фильтры — у заголовков таблицы: на телефоне переключаемся с карточек на таблицу.
    if (isMobile) await phoneTableView(page);

    // «Группировка»: роль, внутри — статус.
    const panel = await openGrouping(page);
    await panel.getByLabel('Уровень 1').selectOption({ label: 'Роль' });
    await panel.getByLabel('Уровень 2 (внутри первого)').selectOption({ label: 'Статус' });
    const grouped = page.waitForResponse(listWith('group', 'role,active'));
    await panel.getByRole('button', { name: 'Применить' }).click();
    const all = (await (await grouped).json()) as StaffPage;
    expect(all.groups!.length).toBeGreaterThan(0);
    // Суммы по группам здесь не сверяем: это сотрудники всей демо-организации, уровни группировки
    // база считает отдельными запросами, а соседние тесты в это время нанимают бухгалтеров и меняют
    // им роли — числа расходятся на одного (docs/typical-mistakes.md № 153). Сверка — ниже, на своей
    // паре.
    const accountants = all.groups!.find((g) => g.label === 'Бухгалтер')!;
    expect(accountants.sub!.length).toBeGreaterThan(0);

    await expect(grid.locator('[data-chip="group"]')).toContainText('Группировка: Роль → Статус');
    await expect(grid.locator('[data-group-level="0"]')).toHaveCount(all.groups!.length);
    const path = `›${accountants.key}`;
    const top = grid.locator(`[data-group="${path}"]`);
    await expect(top).toContainText('Бухгалтер');
    await expect(top).toContainText(String(accountants.count));
    await expect(grid.locator(`[data-group^="${path}›"]`)).toHaveCount(accountants.sub!.length);
    await expect(grid.locator('[data-grid-footer]').first()).toContainText(
      `Групп: ${all.groups!.length} · записей: ${all.total}`,
    );

    // Одна кнопка над списком (прототип v83): «Свернуть все» прячет записи и вложенные группы и
    // становится «Развернуть все»; на телефоне это значок у чипа «Группировка». Ссылок внизу нет.
    const fold = grid.locator('[data-grid-fold]');
    await expect(fold).toHaveAttribute('title', 'Свернуть все группы');
    if (!isMobile) await expect(fold).toHaveText('Свернуть все');
    await expect(grid.locator('[data-grid-footer]').first()).not.toContainText('Свернуть все');
    await fold.click();
    await expect(grid.locator('[data-id]')).toHaveCount(0);
    await expect(grid.locator('[data-group-level="1"]')).toHaveCount(0);
    await expect(grid.locator('[data-group-level="0"]')).toHaveCount(all.groups!.length);
    await expect(fold).toHaveAttribute('title', 'Развернуть все группы');
    if (!isMobile) await expect(fold).toHaveText('Развернуть все');
    // На телефоне кнопка стоит у плашки группировки, на ПК — в панели над списком.
    await expect(grid.locator('[data-grid-chips] [data-grid-fold]')).toHaveCount(isMobile ? 1 : 0);
    // Свёрнуты и вложенные группы: раскрытая верхняя показывает их без записей, а кнопка снова
    // «Свернуть все» — свёрнуты уже не все.
    await top.getByRole('button').first().click();
    await expect(grid.locator(`[data-group^="${path}›"]`)).toHaveCount(accountants.sub!.length);
    await expect(grid.locator('[data-id]')).toHaveCount(0);
    await expect(fold).toHaveAttribute('data-grid-fold', 'collapse');
    await fold.click();
    await expect(grid.locator('[data-group-level="1"]')).toHaveCount(0);
    await expect(fold).toHaveAttribute('data-grid-fold', 'expand');
    await fold.click();
    await expect(fold).toHaveAttribute('data-grid-fold', 'collapse');
    await expect(grid.locator(`[data-group^="${path}›"]`)).toHaveCount(accountants.sub!.length);
    await expect(grid.locator('[data-id]').first()).toBeVisible();

    // Фильтр у столбца «Статус»: только «Активен».
    await grid.getByRole('button', { name: 'Фильтр: Статус' }).click();
    const filter = page.getByRole('dialog', { name: 'Статус' });
    await filter.getByRole('checkbox', { name: 'Заблокирован' }).uncheck();
    const filtered = page.waitForResponse(
      (r) =>
        isStaffList(r) && (new URL(r.url()).searchParams.get('filters') ?? '').includes('active'),
    );
    await filter.getByRole('button', { name: 'Применить' }).click();
    expect((await filtered).status()).toBe(200);
    await expect(grid.locator('[data-chip="active"]')).toContainText('Статус: Активен');

    // Поиск по редкому слову вместе с фильтром: остаётся один активный бухгалтер.
    await openSearch(page);
    const searched = page.waitForResponse(listWith('q', word));
    await page.getByRole('searchbox').fill(word);
    const found = (await (await searched).json()) as StaffPage;
    expect(found.total).toBe(1);
    expect(found.items[0]!.fullName).toBe(`Сочетаев ${word} Первый`);
    expect(found.groups).toEqual([
      expect.objectContaining({
        label: 'Бухгалтер',
        count: 1,
        sub: [expect.objectContaining({ label: 'Активен', count: 1 })],
      }),
    ]);
    await expect(grid.locator('[data-chip="search"]')).toContainText(`Поиск: «${word}»`);
    await expect(grid.locator('[data-id]')).toHaveCount(1);
    await expect(grid.locator('[data-id]')).toContainText(`Сочетаев ${word} Первый`);

    // Без фильтра тот же поиск находит обоих — фильтр и поиск действительно сочетаются.
    const both = page.waitForResponse(
      (r) => listWith('q', word)(r) && !new URL(r.url()).searchParams.has('filters'),
    );
    await grid
      .locator('[data-chip="active"]')
      .getByRole('button', { name: 'Убрать фильтр' })
      .click();
    const pair = (await (await both).json()) as StaffPage;
    expect(pair.total).toBe(2);
    // Числа групп сходятся с числом записей на обоих уровнях — на своей паре: один активен, второй
    // заблокирован.
    expect(pair.groups).toHaveLength(1);
    expect(pair.groups![0]).toEqual(expect.objectContaining({ label: 'Бухгалтер', count: 2 }));
    expect(pair.groups![0]!.sub!.map((g) => [g.label, g.count])).toEqual([
      ['Активен', 1],
      ['Заблокирован', 1],
    ]);
    await expect(grid.locator('[data-id]')).toHaveCount(2);

    // «Сбросить фильтры» в «Ничего не найдено» снимает поиск и фильтры, а группировку оставляет: её
    // снимает только «Сбросить всё» в чипах (прототип v191 clrall, docs/deviations.md п. О-137). Ответа
    // списка после сброса не ждём — он из кеша (docs/typical-mistakes.md № 107).
    const nothing = page.waitForResponse(listWith('q', `${word}нет`));
    await page.getByRole('searchbox').fill(`${word}нет`);
    expect(((await (await nothing).json()) as StaffPage).total).toBe(0);
    await grid.getByRole('button', { name: 'Сбросить фильтры' }).click();
    await expect(grid.locator('[data-chip="search"]')).toHaveCount(0);
    await expect(grid.locator('[data-chip="group"]')).toBeVisible();
    await expect(grid.locator('[data-group-level="0"]').first()).toBeVisible();
    // Поиск снова — «Сбросить всё» ниже проверяет и его снятие. Ответа не ждём: с теми же параметрами
    // список уже загружен шагом без фильтра (№ 107).
    await (await openSearch(page)).fill(word);
    await expect(grid.locator('[data-chip="search"]')).toContainText(`Поиск: «${word}»`);
    await expect(grid.locator('[data-id]')).toHaveCount(2);

    // «Сбросить всё» убирает всё, что в чипах: поиск, фильтры и группировку (docs/deviations.md
    // п. О-137); вид сохраняется без группировки. Ответа списка не ждём: с теми же параметрами, что
    // при первой загрузке, он берётся из кеша (docs/typical-mistakes.md № 107).
    const ungrouped = page.waitForResponse(savedUngrouped);
    await grid.locator('[data-grid-reset]').click();
    expect((await ungrouped).status()).toBe(200);
    await expect(grid.locator('[data-chip="search"]')).toHaveCount(0);
    await expect(grid.locator('[data-chip="group"]')).toHaveCount(0);
    await expect(grid.locator('[data-grid-chips]')).toHaveCount(0);
    await expect(grid.locator('[data-group-level="0"]')).toHaveCount(0);
    // Список без поиска: видны и сотрудники без слова теста.
    await expect(grid.locator('[data-id]').filter({ hasNotText: word }).first()).toBeVisible();
  });
  test('(прототип v191, п. О-137) «Сбросить всё» на «Доске», где чипа группировки нет, снимает и сохранённую группировку таблицы', async ({
    page,
    playwright,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    // Слово из букв без цифр: поиск ищет его в ФИО, а не в логине.
    const word = `Доска${Array.from({ length: 6 }, () => 'абвгдежзиклмнопрстуф'[Math.floor(Math.random() * 20)]).join('')}`;
    const setup = await playwright.request.newContext({ baseURL });
    await hirePair(setup, origin, word);
    await setup.dispose();
    await signInAsNewChief(page, origin);
    await page.goto('/app/staff/list');
    const grid = page.locator('[data-grid]');
    await expect(grid.locator('[data-id]').first()).toBeVisible();
    if (isMobile) await phoneTableView(page);

    // Таблица сгруппирована по роли; на «Доске» чипа группировки нет, поиск даёт чип и «Сбросить всё».
    const panel = await openGrouping(page);
    await panel.getByLabel('Уровень 1').selectOption({ label: 'Роль' });
    await panel.getByRole('button', { name: 'Применить' }).click();
    await expect(grid.locator('[data-chip="group"]')).toContainText('Группировка: Роль');
    const board = await openBoard(page, isMobile);
    await expect(grid.locator('[data-chip="group"]')).toHaveCount(0);
    await (await openSearch(page)).fill(word);
    await expect(grid.locator('[data-chip="search"]')).toContainText(`Поиск: «${word}»`);
    await expect(board.locator('[data-board-card]')).toHaveCount(2);

    // «Сбросить всё» сохраняет вид без группировки, как `clrall` прототипа v191 с `data-all`.
    const saved = page.waitForResponse(savedUngrouped);
    await grid.locator('[data-grid-reset]').click();
    expect((await saved).status()).toBe(200);
    await expect(grid.locator('[data-chip="search"]')).toHaveCount(0);
    await expect(board).toBeVisible();

    // В «Таблице» группировки больше нет.
    if (isMobile) await phoneTableView(page);
    else await grid.getByRole('button', { name: 'Таблица', exact: true }).click();
    await expect(grid).toHaveAttribute('data-view', 'table');
    await expect(grid.locator('[data-id]').first()).toBeVisible();
    await expect(grid.locator('[data-chip="group"]')).toHaveCount(0);
    await expect(grid.locator('[data-group-level="0"]')).toHaveCount(0);
  });
  test('фильтр-галочки: значений больше, чем показано, — «Найти значение» ищет по всем, «Выбрать все» отмечает и не показанные', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    await signInAsNewChief(page, origin);
    // Столько ролей в демо-организации нет: сервер отдаёт настоящие значения, а здесь из них
    // остаётся первое — как будто пришли первые 500 из 1 240.
    await page.route(/\/api\/staff\/values\?/, async (route) => {
      const real = await route.fetch();
      const body = (await real.json()) as { items: unknown[]; total: number };
      const total = new URL(route.request().url()).searchParams.has('q') ? body.total : 1240;
      await route.fulfill({
        response: real,
        json: { items: body.items.slice(0, 1), total, more: true },
      });
    });
    await page.goto('/app/staff/list');
    const grid = page.locator('[data-grid]');
    await expect(grid.locator('[data-id]').first()).toBeVisible();
    if (isMobile) await phoneTableView(page);

    await grid.getByRole('button', { name: 'Фильтр: Роль' }).click();
    const filter = page.getByRole('dialog', { name: 'Роль' });
    await expect(filter.locator('[data-filter-more]')).toHaveText(
      /^Показаны первые 1 значений из 1\s240 — сузьте список поиском$/,
    );
    // Снять всё, найти «бух» на сервере и отметить все подходящие: показан только «Бухгалтер».
    await filter.getByRole('checkbox', { name: 'Выбрать все' }).uncheck();
    const searched = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/staff/values' &&
        new URL(r.url()).searchParams.get('q') === 'бух',
    );
    await filter.getByRole('textbox', { name: 'Найти значение' }).fill('бух');
    await searched;
    const values = filter.locator('[data-filter-values] label');
    await expect(values).toHaveCount(2);
    await expect(values.nth(1)).toContainText('Бухгалтер');
    await expect(filter.getByRole('checkbox', { name: /Бухгалтер/ })).not.toBeChecked();
    await expect(filter.locator('[data-filter-more]')).toContainText(
      'Показаны первые 1 значений из 2',
    );
    await filter.getByRole('checkbox', { name: 'Выбрать все' }).check();
    await expect(filter.getByRole('checkbox', { name: /Бухгалтер/ })).toBeChecked();
    const filtered = page.waitForResponse(
      (r) => isStaffList(r) && new URL(r.url()).searchParams.has('filters'),
    );
    await filter.getByRole('button', { name: 'Применить' }).click();
    const res = await filtered;
    expect(JSON.parse(new URL(res.url()).searchParams.get('filters')!)).toEqual({
      role: { type: 'enum', vals: [], steps: [{ on: true, match: 'бух' }] },
    });
    // В список попал и «Главный бухгалтер», которого в галочках не было, а других ролей нет.
    const grouped = await page.request.get(
      `/api/staff?${new URLSearchParams({ filters: new URL(res.url()).searchParams.get('filters')!, group: 'role' })}`,
    );
    const labels = ((await grouped.json()) as StaffPage).groups!.map((g) => g.label ?? '');
    expect(labels).toContain('Главный бухгалтер');
    expect(labels.every((name) => name.toLowerCase().includes('бух'))).toBe(true);
    await expect(grid.locator('[data-chip="role"]')).toContainText('Роль: содержит «бух»');
  });

  test('(проверка задачи #16) на телефоне доступны поиск, фильтры и действия над записью без правого клика: «⋯» и долгое нажатие', async ({
    page,
    playwright,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    const word = `Действ${Array.from({ length: 6 }, () => 'абвгдежзиклмнопрстуф'[Math.floor(Math.random() * 20)]).join('')}`;
    const setup = await playwright.request.newContext({ baseURL });
    const [first, second] = await hirePair(setup, origin, word, await plainRole(setup, origin));
    await signInAsStaffManager(page, origin, setup);
    await page.goto('/app/staff/list');
    const grid = page.locator('[data-grid]');
    await expect(grid.locator('[data-id]').first()).toBeVisible();
    // На телефоне список — плитками, на ПК — таблицей (прототип: вид по умолчанию по ширине).
    await expect(grid).toHaveAttribute('data-view', isMobile ? 'cards' : 'table');

    // Поиск: на телефоне — кнопкой «Поиск» в верхней панели.
    await openSearch(page);
    const searched = page.waitForResponse(listWith('q', word));
    await page.getByRole('searchbox').fill(word);
    expect(((await (await searched).json()) as StaffPage).total).toBe(2);
    const card = (id: string) => grid.locator(`[data-id="${id}"]`);
    await expect(card(first!.id)).toContainText('Активен');
    await expect(card(second!.id)).toContainText('Заблокирован');

    // Группировка по статусу — заголовки групп над плитками (на ПК — строки групп в таблице).
    const panel = await openGrouping(page);
    await panel.getByLabel('Уровень 1').selectOption({ label: 'Статус' });
    await panel.getByRole('button', { name: 'Применить' }).click();
    await expect(grid.locator('[data-group-level="0"]')).toHaveCount(2);
    await expect(grid).toHaveAttribute('data-view', isMobile ? 'cards' : 'table');
    await grid
      .locator('[data-chip="group"]')
      .getByRole('button', { name: 'Убрать группировку' })
      .click();
    await expect(grid.locator('[data-group-level="0"]')).toHaveCount(0);

    // Фильтр у столбца «Статус»: на ПК — у заголовка, на телефоне — «Фильтр» над плитками и столбец
    // в меню (прототип v139); плашка фильтра видна и в плитках, там же фильтр снимается.
    const filter = await openColumnFilter(page, 'Статус');
    await filter.getByRole('checkbox', { name: 'Активен' }).uncheck();
    await filter.getByRole('button', { name: 'Применить' }).click();
    await expect(grid.locator('[data-id]')).toHaveCount(1);
    await expect(card(second!.id)).toBeVisible();
    if (isMobile) {
      // Число на кнопке «Фильтр»; вид остался «Карточки».
      await expect(grid.locator('[data-grid-phone="filter"]')).toHaveAccessibleName('Фильтр: 1');
      await expect(grid).toHaveAttribute('data-view', 'cards');
    }
    const chip = grid.locator('[data-chip="active"]');
    await expect(chip).toContainText('Статус: Заблокирован');
    await chip.getByRole('button', { name: 'Убрать фильтр' }).click();
    await expect(grid.locator('[data-id]')).toHaveCount(2);
    if (isMobile) {
      // «Сортировка» над плитками (прототип v139): столбец в меню — по возрастанию, ещё раз — по убыванию.
      const sort = grid.locator('[data-grid-phone="sort"]');
      const sortMenu = page.getByRole('menu', { name: 'Сортировка' });
      for (const dir of ['asc', 'desc']) {
        const sorted = page.waitForResponse(listWith('sort', `fullName.${dir}`));
        await sort.click();
        await sortMenu.getByRole('menuitem', { name: /^ФИО/ }).click();
        const ids = ((await (await sorted).json()) as StaffPage).items.map((i) => i.id);
        await expect(grid.locator('[data-id]').first()).toHaveAttribute('data-id', ids[0]!);
      }
      await sort.click();
      await expect(sortMenu.getByRole('menuitem', { name: /^ФИО/ })).toContainText('по убыванию');
      await page.keyboard.press('Escape');
      await expect(sortMenu).toHaveCount(0);
    }

    const menu = page.getByRole('menu', { name: 'Действия' });
    const toast = page.getByRole('status');

    // «⋯» на плитке или в строке: «Заблокировать» — после подтверждения.
    const more = card(first!.id).locator('[data-row-menu]');
    if (isMobile) {
      // Касание «⋯» на телефоне — не меньше 44 px: сама кнопка — 40 px (прототип v131), нажатие рядом
      // с ней, в пределах 2 px, попадает в неё.
      const box = await settledBox(more);
      expect(box.width).toBeLessThan(44);
      expect(box.width).toBeGreaterThanOrEqual(40);
      const hit = await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.closest('[data-row-menu]') !== null,
        [box.x + box.width / 2, box.y - 1] as const,
      );
      expect(hit).toBe(true);
    }
    if (isMobile) {
      // Меню на телефоне закрывается протяжкой вниз, как окна и панели.
      await more.click();
      const box = await settledBox(menu);
      const from = { x: box.x + box.width / 2, y: box.y + 20 };
      await (await finger(page)).drag(from, { x: from.x, y: from.y + 160 });
      await expect(menu).toHaveCount(0);
    }
    await more.click();
    // «Сбросить пароль» — только у владельца (docs/deviations.md п. 11): у кадровика его нет.
    await expect(menu.getByRole('menuitem')).toHaveText([
      'Открыть карточку',
      'Изменить',
      'Передать дела',
      /^Назначить заместителя/,
      'Сменить роль',
      'Заблокировать',
    ]);
    await menu.getByRole('menuitem', { name: 'Заблокировать' }).click();
    const ask = page.getByRole('dialog', { name: /^Заблокировать / });
    await expect(ask).toContainText('Сотрудник не сможет войти. Его история сохранится.');
    await ask.getByRole('button', { name: 'Заблокировать' }).click();
    // Рядом могут быть уведомления «Базы знаний» о первом поиске и группировке (задача 2.30).
    await expect(toast.filter({ hasText: 'Сотрудник заблокирован' })).toBeVisible();
    await expect(card(first!.id)).toContainText('Заблокирован');

    // Меню без «⋯»: на телефоне — долгим нажатием на плитку, на ПК — правым кликом.
    const target = card(second!.id);
    if (isMobile) {
      const box = await settledBox(target.locator('dl'));
      await (await finger(page)).hold({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    } else {
      await target.click({ button: 'right' });
    }
    await menu.getByRole('menuitem', { name: 'Разблокировать' }).click();
    await expect(toast.filter({ hasText: 'Сотрудник разблокирован' })).toBeVisible();
    await expect(target).toContainText('Активен');
    // После долгого нажатия карточка записи не открылась: окон нет.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await setup.dispose();
  });

  test('(проверка задачи #56) после 20 выгрузок «В Excel» за час — уведомление «Не больше 20 выгрузок в Excel за час. Попробуйте позже.»', async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const origin = new URL(baseURL!).origin;
    // Свой главный бухгалтер: его предел выгрузок не мешает другим тестам.
    await signInAsNewChief(page, origin);
    // 20 выгрузок подряд через API (выгрузка отпускается сама, следующую можно сразу), 21-я — отказ.
    for (let i = 0; i < 20; i++) {
      const file = await page.request.get('/api/staff/export?cols=fullName');
      expect(file.status(), await file.text()).toBe(200);
    }
    const limited = await page.request.get('/api/staff/export?cols=fullName');
    expect(limited.status()).toBe(429);
    expect(((await limited.json()) as { error: { code: string } }).error.code).toBe('export_limit');

    await page.goto('/app/staff/list');
    await expect(page.locator('[data-grid] [data-id]').first()).toBeVisible();
    // На телефоне «В Excel» — пункт меню «⋯» над списком (прототип v139).
    if (onPhone(page)) await phoneListMenu(page, /^В Excel/);
    else await page.getByRole('button', { name: 'В Excel' }).click();
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: 'Не больше 20 выгрузок в Excel за час. Попробуйте позже.' }),
    ).toBeVisible();
  });
});
