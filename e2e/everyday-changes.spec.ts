import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import {
  cardTab,
  hire,
  newOrgOwner,
  openSearch,
  phoneSelectMode,
  pickContractor,
  showStats,
  signIn,
  stillElement,
  uniqueLogin,
} from './helpers';
import { asOwner, find, manualReport, newContractor, reportsOf } from './reports';

// Версия 223 «Обычные перемены без обходных путей», сборка А (П1, П2, П3, П7, П8, П9) через настоящий сайт.
// Демо-организация, владелец erkin; контрагенты, сотрудники и проекты — свои на каждый запуск и проект.

/** Слово из кириллицы, своё на каждый запуск: по нему поиск находит только запись теста. */
const uniqueWord = (prefix: string) =>
  `${prefix}${Array.from({ length: 6 }, () => 'абвгдежзиклмнопрстуф'[Math.floor(Math.random() * 20)]).join('')}`;

const som = (n: number) => n * 100;
const today = () => new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
const monthAt = (shift: number) => {
  const [y, m] = today().split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1 + shift, 1)).toISOString().slice(0, 7);
};

type Fees = {
  debt: number;
  owed: number;
  advance: number;
  months: { month: string; charge: number }[];
  payments: { id: string; amount: number; back: boolean; movedFrom: string | null }[];
};

const feesOf = async (api: APIRequestContext, id: string): Promise<Fees> => {
  const res = await api.get(`/api/contractors/${id}/fees`, { maxRetries: 2 });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as Fees;
};

/** Изменяющий запрос с ожидаемым ответом. */
async function post(
  api: APIRequestContext,
  origin: string,
  path: string,
  data: Record<string, unknown>,
  status = 201,
) {
  const res = await api.post(path, { headers: { origin }, data });
  expect(res.status(), `${path} ${await res.text()}`).toBe(status);
  return (await res.json()) as Record<string, unknown> & { id: string };
}

/** «Принять оплату» за обслуживание: месяцы от старых к новым, остаток — в аванс. */
async function payFee(api: APIRequestContext, origin: string, id: string, amount: number) {
  const form = (await (await api.get(`/api/contractors/${id}/fee-payment-form`)).json()) as {
    to: { key: string }[];
    months: { month: string; left: number }[];
  };
  let rest = amount;
  const allocation: { month: string; amount: number }[] = [];
  for (const m of form.months.filter((x) => x.month.slice(0, 7) <= monthAt(0))) {
    const take = Math.min(rest, m.left);
    if (take > 0) allocation.push({ month: m.month, amount: take });
    rest -= take;
  }
  await post(api, origin, `/api/contractors/${id}/fee-payments`, {
    amount,
    date: today(),
    to: form.to[0]!.key,
    allocation,
  });
}

/** Ответ чтения — только успешный: иначе тест назовёт путь и код, а не «undefined». */
async function read<T>(api: APIRequestContext, path: string): Promise<T> {
  const res = await api.get(path, { maxRetries: 2 });
  expect(res.status(), `${path} ${await res.text()}`).toBe(200);
  return (await res.json()) as T;
}

/** Открытое окно: видно и не движется — кнопки окна уже на своих местах. */
async function dialogOf(page: Page, name: string | RegExp) {
  const win = page.getByRole('dialog', { name });
  await expect(win).toBeVisible();
  await stillElement(win);
  return win;
}

/** Поиск в открытом списке: ждёт ответ на своё слово, а не прежние строки. */
async function searchList(page: Page, api: string, word: string) {
  const found = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === api && url.searchParams.get('q') === word;
  });
  await (await openSearch(page)).fill(word);
  expect((await found).status()).toBe(200);
}

const refusal = (body: Record<string, unknown>) => (body.error as { code: string }).code;

/** Карточка контрагента по прямой ссылке: в архиве он или нет. */
async function openCp(page: Page, cp: { id: string; name: string }) {
  await page.goto(`/app/cps/all?contractor=${cp.id}`);
  const card = page.getByRole('dialog', { name: cp.name });
  await expect(card.locator('[data-cp-card]')).toBeVisible();
  await stillElement(card);
  return card;
}

/** Контрагент со стоимостью обслуживания с начала года: у него есть начисления за прошлые месяцы. */
async function servedCp(api: APIRequestContext, origin: string, name: string, amount: number) {
  const { id } = await newContractor(api, origin, { name, tariffAmount: amount });
  await post(api, origin, `/api/contractors/${id}/tariffs`, {
    amount,
    period: 'M',
    from: '2026-01',
    fromStart: true,
    version: 1,
    reason: 'договор с начала года',
  });
  return { id, name };
}

/** Дальше на сайте работает новый сотрудник с этой ролью: звать до открытия страницы. */
async function asNewEmployee(page: Page, origin: string, roleName: string) {
  const login = uniqueLogin('e2e-223');
  const hired = await hire(page.request, origin, login, null, roleName);
  await signIn(page.request, origin, login, hired.temporaryPassword);
  const changed = await page.request.post('/api/auth/password', {
    headers: { origin },
    data: { currentPassword: hired.temporaryPassword, newPassword: `${login}-Pass1` },
  });
  expect(changed.status(), await changed.text()).toBe(200);
}

/** Контрагент без платы за обслуживание — вместе с названием. */
async function plainCp(
  api: APIRequestContext,
  origin: string,
  name: string,
  options: { responsible?: string } = {},
) {
  const { id, inn } = await newContractor(api, origin, { name, tariffAmount: 0, ...options });
  return { id, inn, name };
}

/** Пункт меню «Действия» окна. */
async function act(page: Page, win: Locator, name: string) {
  await stillElement(win);
  await win.getByRole('button', { name: 'Действия' }).click();
  const menu = page.getByRole('menu', { name: 'Действия' });
  await expect(menu).toBeVisible();
  await stillElement(menu);
  await menu.getByRole('menuitem', { name: new RegExp(`^${name}`) }).click();
}

const toast = (page: Page, text: string | RegExp) =>
  page.getByRole('status').filter({ hasText: text });

test.describe('Версия 223: обычные перемены без обходных путей', () => {
  test('(223, п. 1) контрагент в архиве с долгом: из карточки принимают часть долга, больше долга — отказ', async ({
    page,
    baseURL,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const word = uniqueWord('Архив');
    const name = `ОсОО «${word}»`;
    const { id } = await servedCp(page.request, origin, name, som(1000));
    await post(page.request, origin, '/api/contractors/archive', { ids: [id] }, 200);
    const before = await feesOf(page.request, id);
    expect(before.owed).toBeGreaterThan(som(1000));

    const card = await openCp(page, { id, name });
    await expect(card).toContainText('в архиве');
    await act(page, card, 'Принять оплату за обслуживание');
    const pay = await dialogOf(page, 'Принять оплату за обслуживание');
    await expect(pay).toContainText('в архиве');
    // Сумма заранее равна всему долгу; больше долга не принимается.
    const sum = pay.locator('[data-fee-pay-sum]');
    await expect
      .poll(async () => Number((await sum.inputValue()).replace(/\s/g, '').replace(',', '.')))
      .toBe(before.owed / 100);
    await sum.fill(String(before.owed / 100 + 1));
    await pay.locator('[data-fee-ok]').click();
    await expect(pay).toContainText(/Не больше долга/);
    await sum.fill('1000');
    await pay.locator('[data-fee-ok]').click();
    await expect(pay).toBeHidden();
    await expect
      .poll(async () => (await feesOf(page.request, id)).owed)
      .toBe(before.owed - som(1000));
    const service = await read<{ status: string }>(page.request, `/api/contractors/${id}/service`);
    expect(service.status).toBe('archived');
  });

  test('(223, П1) плашка «В архиве с долгом» показывает архивного должника в списке контрагентов', async ({
    page,
    baseURL,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const word = uniqueWord('Должник');
    const { id } = await servedCp(page.request, origin, `ОсОО «${word}»`, som(1000));
    await post(page.request, origin, '/api/contractors/archive', { ids: [id] }, 200);
    // Свой сотрудник: «Статистика» и столбцы списка запоминаются за тем, кто их включил.
    await asNewEmployee(page, origin, 'Главный бухгалтер');
    await page.goto('/app/cps/all');
    await expect(page.locator('[data-grid]')).toBeVisible();
    await showStats(page);
    await page.locator('[data-plate="arcd"]').click();
    await searchList(page, '/api/contractors', word);
    await expect(page.locator(`[data-grid] [data-id="${id}"]`)).toBeVisible();
  });

  test('(223, п. 2) налог контрагента в архиве: из меню карточки принимается ровно неоплаченная сумма, отчёт становится «Оплачен»; без долгов поступление закрыто', async ({
    page,
    baseURL,
  }) => {
    const { request } = page;
    const origin = await asOwner(request, baseURL);
    const cp = await plainCp(request, origin, `ОсОО «${uniqueWord('Налог')}»`);
    const month = monthAt(-1);
    await manualReport(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'soc',
      month: `${month}-01`,
      due: `${monthAt(1)}-15`,
    });
    const report = async () => {
      const row = find(await reportsOf(request, cp.inn), 'soc', `${month}-01`)!;
      const res = await request.get(`/api/reports/${row.id}`);
      expect(res.status()).toBe(200);
      return (await res.json()) as { id: string; version: number; paid: number; amount: number };
    };
    const r = await report();
    await post(
      request,
      origin,
      `/api/reports/${r.id}/amount`,
      { version: r.version, amount: som(700) },
      200,
    );
    await post(request, origin, '/api/contractors/archive', { ids: [cp.id] }, 200);
    const take = (total: number, status: number) =>
      post(
        request,
        origin,
        `/api/contractors/${cp.id}/receipts`,
        { date: today(), total, rows: [{ reportId: r.id, amount: Math.min(total, som(700)) }] },
        status,
      );
    expect(refusal(await take(som(701), 400))).toBe('receipt_archived_over');
    const card = await openCp(page, cp);
    await act(page, card, 'Поступление денег');
    const win = await dialogOf(page, 'Поступление от контрагента');
    await expect(win.locator(`[data-receipt-row="${r.id}"]`)).toBeVisible();
    await win.locator('[data-receipt-total]').fill('700');
    await win.locator('[data-receipt-auto]').click();
    await win.locator('[data-money-ok]').click();
    await expect(win).toBeHidden();
    await post(
      request,
      origin,
      `/api/reports/${r.id}/payments`,
      {
        amount: som(700),
        date: today(),
        self: false,
        version: (await report()).version,
      },
      200,
    );
    expect(await report()).toMatchObject({ paid: som(700), amount: som(700) });
    expect(refusal(await take(som(100), 409))).toBe('receipt_archived_none');
  });

  test('(223, п. 4) без права «Менять журнал тарифов» прошлый месяц закрыт и в окне, и прямым запросом', async ({
    page,
    baseURL,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const word = uniqueWord('Пауза');
    const name = `ОсОО «${word}»`;
    const { id } = await servedCp(page.request, origin, name, som(1000));
    const from = monthAt(-2);
    const roles = await read<{ items: { id: string; name: string }[] }>(
      page.request,
      '/api/roles?size=all',
    );
    const role = await post(page.request, origin, '/api/roles', {
      name: `Пауза ${word}`,
      copyFromRoleId: roles.items.find((r) => r.name === 'Главный бухгалтер')!.id,
    });
    const saved = await page.request.patch(`/api/roles/${role.id}`, {
      headers: { origin },
      data: {
        version: role.version,
        permissions: (role.permissions as string[]).filter((p) => p !== 'tariff'),
      },
    });
    expect(saved.status(), await saved.text()).toBe(200);
    // Дальше на сайте работает этот сотрудник: страница ещё не открыта, вход меняется до неё.
    await asNewEmployee(page, origin, `Пауза ${word}`);
    const { version } = await read<{ version: number }>(
      page.request,
      `/api/contractors/${id}/service`,
    );
    const refused = await post(
      page.request,
      origin,
      `/api/contractors/${id}/pause`,
      { from, reason: 'прошлым месяцем', version },
      403,
    );
    expect(refusal(refused)).toBe('service_past_right');

    const card = await openCp(page, { id, name });
    await act(page, card, 'Приостановить обслуживание');
    const pause = await dialogOf(page, 'Приостановить обслуживание');
    await pause.locator('[data-service-month="from"]').fill(from);
    await pause.locator('[data-service-ok]').click();
    await expect(pause).toContainText('Прошлые месяцы доступны с правом «Менять журнал тарифов»');
    expect(
      (await read<{ version: number }>(page.request, `/api/contractors/${id}/service`)).version,
    ).toBe(version);
  });

  test('(223, п. 3) пауза с прошлого месяца: окно показывает «Что изменится», без причины не сохраняет, после записи начисление за месяц снято', async ({
    page,
    baseURL,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const word = uniqueWord('Пауза');
    const name = `ОсОО «${word}»`;
    const { id } = await servedCp(page.request, origin, name, som(1000));
    const from = monthAt(-2);
    const charge = async (month: string) =>
      (await feesOf(page.request, id)).months.find((m) => m.month === month)?.charge ?? 0;
    expect(await charge(from)).toBe(som(1000));

    const card = await openCp(page, { id, name });
    await act(page, card, 'Приостановить обслуживание');
    const pause = await dialogOf(page, 'Приостановить обслуживание');
    await pause.locator('[data-service-month="from"]').fill(from);
    await expect(pause.locator('[data-service-impact]')).toBeVisible();
    await pause.locator('[data-service-ok]').click();
    await expect(pause).toContainText('Укажите причину: выбран прошлый месяц');
    await pause.locator('[data-service-reason]').fill('клиент закрылся раньше');
    await pause.locator('[data-service-ok]').click();
    await expect(pause).toBeHidden();
    await expect.poll(() => charge(from)).toBe(0);
    expect(await charge(monthAt(-3))).toBe(som(1000));
  });

  test('(223, П2) «В архив» двум контрагентам сразу с прошлого месяца: «Что изменится» по каждому, причина обязательна, начисления после месяца сняты', async ({
    page,
    baseURL,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const word = uniqueWord('Уходят');
    const cps = await Promise.all(
      ['Первый', 'Второй'].map((n) =>
        servedCp(page.request, origin, `ОсОО «${word} ${n}»`, som(1000)),
      ),
    );
    await page.goto('/app/cps/all');
    await expect(page.locator('[data-grid]')).toBeVisible();
    await searchList(page, '/api/contractors', word);
    const row = (id: string) => page.locator(`[data-grid] [data-id="${id}"]`);
    for (const cp of cps) await expect(row(cp.id)).toBeVisible();
    await phoneSelectMode(page);
    for (const cp of cps)
      await row(cp.id)
        .getByRole('checkbox', { name: /Выбрать/ })
        .check();
    const bar = page.locator('[data-grid-bulk]');
    const archive = bar.getByRole('button', { name: 'В архив' });
    if (!(await archive.isVisible()))
      await bar.getByRole('button', { name: /Ещё|Действия/ }).click();
    await page
      .getByRole('button', { name: 'В архив' })
      .or(page.getByRole('menuitem', { name: 'В архив' }))
      .first()
      .click();
    const win = await dialogOf(page, /^Отправить в архив 2/);
    await win.locator('[data-service-month="end"]').fill(monthAt(-2));
    for (const cp of cps) await expect(win).toContainText(cp.name);
    await win.locator('[data-service-ok]').click();
    await expect(win).toContainText('Укажите причину');
    await win.locator('[data-service-reason]').fill('ушли раньше');
    await win.locator('[data-service-ok]').click();
    await expect(win).toBeHidden();
    for (const cp of cps) {
      const { months } = await feesOf(page.request, cp.id);
      const charge = (month: string) => months.find((m) => m.month === month)?.charge ?? 0;
      expect([charge(monthAt(-2)), charge(monthAt(-1))], cp.name).toEqual([som(1000), 0]);
    }
  });

  test('(223, п. 5) «Вернуть из архива» с прошлого месяца: начисления за месяцы в архиве возвращаются', async ({
    page,
    baseURL,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const word = uniqueWord('Возврат');
    const name = `ОсОО «${word}»`;
    const { id } = await servedCp(page.request, origin, name, som(1000));
    await post(
      page.request,
      origin,
      '/api/contractors/archive',
      { ids: [id], end: monthAt(-3), reason: 'по ошибке' },
      200,
    );
    const charge = async (month: string) =>
      (await feesOf(page.request, id)).months.find((m) => m.month === month)?.charge ?? 0;
    expect(await charge(monthAt(-1))).toBe(0);

    const card = await openCp(page, { id, name });
    await act(page, card, 'Вернуть из архива');
    const back = await dialogOf(page, 'Вернуть из архива');
    await back.locator('[data-service-month="from"]').fill(monthAt(-1));
    await back.locator('[data-service-reason]').fill('клиент не уходил');
    await expect(back.locator('[data-service-impact]')).toBeVisible();
    await back.locator('[data-service-ok]').click();
    await expect(toast(page, 'Контрагент возвращён из архива')).toBeVisible();
    await expect.poll(() => charge(monthAt(-1))).toBe(som(1000));
    expect(await charge(monthAt(-2))).toBe(0);
  });

  test('(223, п. 6) сотрудника с делами не заблокировать, пока дела не переданы: окно «Передать дела», прямой запрос — отказ, после передачи задача у другого и вход закрыт', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    const word = uniqueWord('Уходит');
    const login = uniqueLogin('e2e-hand');
    const { employee } = await hire(page.request, origin, login);
    await asOwner(page.request, baseURL);
    const staff = async () => {
      const res = await page.request.get(`/api/staff/${employee.id}`);
      return (await res.json()) as { version: number; active: boolean; fullName: string };
    };
    const { id: taskId } = await post(page.request, origin, '/api/tasks', {
      title: word,
      description: '',
      categoryCode: 'КАТ-001',
      contractorId: null,
      executorEmployeeId: employee.id,
      term: 'day',
      dueDate: '2099-12-30',
      needFile: false,
      confirm: true,
    });
    const direct = await post(
      page.request,
      origin,
      `/api/staff/${employee.id}/block`,
      { version: (await staff()).version },
      409,
    );
    expect(refusal(direct)).toBe('handover_needed');

    await page.goto(`/app/staff/list?employee=${employee.id}`);
    const card = page.getByRole('dialog', { name: (await staff()).fullName });
    await act(page, card, 'Заблокировать');
    const hand = await dialogOf(page, 'Передать дела');
    await expect(hand.locator('[data-hand-row="tasks"] [data-hand-count]')).toHaveText('1');
    const me = (await (await page.request.get('/api/auth/me')).json()) as {
      employee: { id: string };
    };
    await hand.locator('[data-hand-all]').selectOption(me.employee.id);
    await hand.locator('[data-hand-ok]').click();
    await expect(hand).toBeHidden();
    await expect(toast(page, /Сотрудник заблокирован/)).toBeVisible();
    expect((await staff()).active).toBe(false);
    const task = (await (await page.request.get(`/api/tasks/${taskId}`)).json()) as {
      executor: { id: string };
    };
    expect(task.executor.id).toBe(me.employee.id);
  });

  test('(223, п. 7) «Выбрать контрагентов»: дела одного сотрудника расходятся двум разным людям', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    const word = uniqueWord('Делим');
    const people = [];
    for (let i = 0; i < 3; i++)
      people.push((await hire(page.request, origin, uniqueLogin('e2e-split'))).employee);
    const [gone, one, two] = people as [{ id: string }, { id: string }, { id: string }];
    await asOwner(page.request, baseURL);
    const cps = [];
    for (const n of ['Первый', 'Второй'])
      cps.push(
        await plainCp(page.request, origin, `ОсОО «${word} ${n}»`, { responsible: gone.id }),
      );
    const { fullName } = await read<{ fullName: string }>(page.request, `/api/staff/${gone.id}`);

    await page.goto(`/app/staff/list?employee=${gone.id}`);
    const card = await dialogOf(page, fullName);
    await act(page, card, 'Передать дела');
    const hand = await dialogOf(page, 'Передать дела');
    await expect(hand.locator('[data-hand-row="contractors"] [data-hand-count]')).toHaveText('2');
    await hand.locator('[data-hand-pick]').click();
    const pick = page.getByRole('dialog').filter({ has: page.locator('[data-hand-pick-dialog]') });
    await stillElement(pick);
    for (const [cp, to] of [
      [cps[0]!, one],
      [cps[1]!, two],
    ] as const) {
      await pick.getByRole('checkbox', { name: cp.name }).check();
      await pick.getByRole('combobox', { name: 'Кому' }).selectOption(to.id);
      await pick.locator('[data-hand-assign]').click();
    }
    await pick.locator('[data-hand-pick-ok]').click();
    await expect(pick).toBeHidden();
    await hand.locator('[data-hand-ok]').click();
    await expect(hand).toBeHidden();
    for (const [cp, to] of [
      [cps[0]!, one],
      [cps[1]!, two],
    ] as const) {
      const now = await read<{ responsible: { id: string } }>(
        page.request,
        `/api/contractors/${cp.id}`,
      );
      expect(now.responsible.id, cp.name).toBe(to.id);
    }
  });

  test('(223, п. 11) платёж записали не тому контрагенту: «Перенести другому контрагенту» снимает его с первого и зачисляет второму, обе карточки ссылаются друг на друга', async ({
    page,
    baseURL,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const word = uniqueWord('Перенос');
    const [a, b] = await Promise.all(
      ['Первый', 'Второй'].map(async (n) => {
        const name = `ОсОО «${word} ${n}»`;
        return servedCp(page.request, origin, name, som(5000));
      }),
    );
    const debt = { a: await feesOf(page.request, a!.id), b: await feesOf(page.request, b!.id) };
    await payFee(page.request, origin, a!.id, som(5000));
    expect((await feesOf(page.request, a!.id)).owed).toBe(debt.a.owed - som(5000));

    const card = await openCp(page, a!);
    await cardTab(page, card, (page.viewportSize()?.width ?? 1280) < 768, 'Обслуживание');
    await card
      .getByRole('table', { name: /^Оплаты/ })
      .locator('tbody tr')
      .first()
      .click();
    const win = page.getByRole('dialog').filter({ has: page.locator('[data-fee-payment-window]') });
    await act(page, win, 'Перенести другому контрагенту');
    const move = await dialogOf(page, 'Перенести другому контрагенту');
    await pickContractor(move.locator('[data-move-contractor]'), b!.name);
    await move.locator('[data-move-ok]').click();
    await expect(move).toContainText('Укажите причину');
    await move.locator('[data-move-reason]').fill('записали не тому');
    await move.locator('[data-move-ok]').click();
    await expect(move).toBeHidden();
    await expect.poll(async () => (await feesOf(page.request, a!.id)).owed).toBe(debt.a.owed);
    const got = await feesOf(page.request, b!.id);
    expect(got.owed).toBe(debt.b.owed - som(5000));
    expect(got.payments.map((p) => p.movedFrom)).toEqual([a!.name]);
  });

  test('(223, п. 12) «Вернуть аванс»: больше аванса — отказ, возврат уменьшает аванс и виден в истории оплат; возврат всей оплаты услуги делает её «Не оплачено»', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const word = uniqueWord('Аванс');
    const name = `ОсОО «${word}»`;
    const { id } = await servedCp(page.request, origin, name, som(1000));
    const { owed } = await feesOf(page.request, id);
    await payFee(page.request, origin, id, owed + som(2000));
    expect((await feesOf(page.request, id)).advance).toBe(som(2000));

    const card = await openCp(page, { id, name });
    await cardTab(page, card, isMobile, 'Обслуживание');
    await card.locator('[data-cp-feeback]').click();
    const back = await dialogOf(page, 'Вернуть аванс');
    await back.locator('[data-refund-amount]').fill('2100');
    await back.locator('[data-refund-reason]').fill('клиент уходит');
    await back.locator('[data-refund-ok]').click();
    await expect(back).toContainText(/Не больше аванса/);
    await back.locator('[data-refund-amount]').fill('1500');
    await back.locator('[data-refund-ok]').click();
    await expect(back).toBeHidden();
    await expect.poll(async () => (await feesOf(page.request, id)).advance).toBe(som(500));
    await expect(card).toContainText('возврат');

    const service = await post(page.request, origin, '/api/one-off-services', {
      contractorId: id,
      name: `Услуга ${word}`,
      date: today(),
      amount: som(1000),
      performerId: null,
    });
    const path = `/api/one-off-services/${service.id}`;
    await post(page.request, origin, `${path}/payments`, { amount: som(1000), date: today() });
    const refund = { date: today(), reason: 'не сделали' };
    expect(
      refusal(
        await post(page.request, origin, `${path}/refunds`, { ...refund, amount: som(1001) }, 400),
      ),
    ).toBe('service_back_over');
    await page.goto('/app/fin/proj');
    await expect(page.locator('[data-grid]')).toBeVisible();
    await (await openSearch(page)).fill(word);
    await page.locator(`[data-grid] [data-id="svc:${service.id}"]`).getByText(name).first().click();
    const work = await dialogOf(page, `Услуга ${word}`);
    await work.locator('[data-svc-refund]').click();
    const give = await dialogOf(page, 'Возврат по услуге');
    await give.locator('[data-refund-amount]').fill('1000');
    await give.locator('[data-refund-reason]').fill('не сделали');
    await give.locator('[data-refund-ok]').click();
    await expect(give).toBeHidden();
    await expect(work).toContainText('Не оплачено');
    expect((await read<{ paid: number }>(page.request, path)).paid).toBe(0);
  });

  test('(223, п. 13) проект приостанавливают с причиной и продолжают; контрагента меняют в «Изменить», пока нет оплат, после оплаты поле закрыто и прямой запрос — отказ', async ({
    page,
    baseURL,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const word = uniqueWord('Стройка');
    const [a, b] = await Promise.all(
      ['Первый', 'Второй'].map((n) => plainCp(page.request, origin, `ОсОО «${word} ${n}»`)),
    );
    const me = (await (await page.request.get('/api/auth/me')).json()) as {
      employee: { id: string };
    };
    const name = `Проект ${word}`;
    const body = {
      contractorId: a!.id,
      name,
      startsOn: '2026-10-01',
      endsOn: '2099-12-31',
      description: '',
      plan: som(60_000),
      members: [me.employee.id],
      lead: me.employee.id,
      works: [],
    };
    const { id } = await post(page.request, origin, '/api/projects', {
      ...body,
      status: 'in_progress',
    });
    const project = async () =>
      (await (await page.request.get(`/api/projects/${id}`)).json()) as {
        version: number;
        status: string | { code: string };
        contractor: { id: string };
      };

    await page.goto('/app/projects/all');
    await expect(page.locator('[data-grid]')).toBeVisible();
    await searchList(page, '/api/projects', name);
    await page.locator(`[data-grid] [data-id="${id}"]`).getByText(name, { exact: true }).click();
    const card = await dialogOf(page, name);
    await act(page, card, 'Приостановить');
    const pause = await dialogOf(page, 'Приостановить проект');
    await pause.locator('[data-ph-ok]').click();
    await expect(pause).toContainText('Укажите причину');
    await pause.locator('[data-ph-reason]').fill('ждём документы клиента');
    await pause.locator('[data-ph-ok]').click();
    await expect(pause).toBeHidden();
    await expect(card.locator('[data-pj-paused]')).toBeVisible();
    await card.locator('[data-pj-main="resume"]').click();
    await expect(toast(page, 'Проект продолжен')).toBeVisible();
    await expect(card.locator('[data-pj-paused]')).toHaveCount(0);

    const change = async (contractorId: string) =>
      page.request.put(`/api/projects/${id}`, {
        headers: { origin },
        data: { ...body, contractorId, version: (await project()).version },
      });
    const edit = async () => {
      await act(page, card, 'Изменить');
      return dialogOf(page, 'Изменить проект');
    };
    const form = await edit();
    await pickContractor(form.locator('[data-pd-cp]'), b!.name);
    await form.locator('[data-pd-ok]').click();
    await expect(form).toBeHidden();
    await expect.poll(async () => (await project()).contractor.id).toBe(b!.id);
    await post(page.request, origin, `/api/projects/${id}/payments`, {
      amount: som(100),
      date: today(),
      note: '',
    });
    const refused = await change(a!.id);
    expect(refused.status()).toBe(409);
    expect(refusal((await refused.json()) as Record<string, unknown>)).toBe(
      'project_contractor_paid',
    );
    await page.goto('/app/projects/all');
    await searchList(page, '/api/projects', name);
    await page.locator(`[data-grid] [data-id="${id}"]`).getByText(name, { exact: true }).click();
    await stillElement(card);
    const locked = await edit();
    await expect(locked.locator('[data-pd-cp-locked]')).toHaveText(b!.name);
    await expect(locked.locator('[data-pd-cp]')).toHaveCount(0);
  });

  test('(223, п. 15) другая организация не видит и не меняет дела, оплаты и паузы чужих записей', async ({
    request,
    baseURL,
    playwright,
  }) => {
    const origin = await asOwner(request, baseURL);
    const cp = await newContractor(request, origin, { tariffAmount: som(1000) });
    await payFee(request, origin, cp.id, som(1000));
    const [payment] = (await feesOf(request, cp.id)).payments;
    const me = (await (await request.get('/api/auth/me')).json()) as { employee: { id: string } };
    const other = await playwright.request.newContext({ baseURL });
    try {
      await newOrgOwner(other, origin);
      const reason = 'чужая организация';
      for (const path of [
        `/api/staff/${me.employee.id}/handover`,
        `/api/operation-moves/fee/${payment!.id}`,
        `/api/contractors/${cp.id}/fee-refund-form`,
      ])
        // Правила 404 для чужих записей при включённых модулях — тесты API; у новой организации плата за
        // обслуживание ещё выключена, и ответ — отказ в самом методе.
        expect([403, 404], path).toContain((await other.get(path)).status());
      for (const [path, data] of [
        [
          `/api/contractors/${cp.id}/fee-refunds`,
          { amount: som(1), date: today(), from: 'org', reason },
        ],
        [`/api/operation-moves/fee/${payment!.id}`, { contractorId: cp.id, reason }],
      ] as const) {
        const res = await other.post(path, { headers: { origin }, data });
        expect([403, 404], path).toContain(res.status());
      }
      await post(
        other,
        origin,
        `/api/contractors/${cp.id}/pause`,
        { from: monthAt(0), reason, version: 1 },
        404,
      );
    } finally {
      await other.dispose();
    }
    expect((await feesOf(request, cp.id)).payments).toHaveLength(1);
  });
});
