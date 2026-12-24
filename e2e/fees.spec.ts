import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import {
  cardTab,
  closeWindow,
  DEMO_PASSWORD,
  editSection,
  hire,
  showStats,
  signIn,
  stillElement,
  openSearch,
  uniqueLogin,
} from './helpers';
import { asOwner, assign, find, newContractor, reportsOf, staffIds } from './reports';

// «Контрагенты» → плата за обслуживание (задача 2.21, #77) через настоящий сайт. Демо-организация:
// «Плата за обслуживание» включена, владелец erkin видит плату и меняет журнал тарифов, бухгалтер
// alisher (роль «Бухгалтер», «Свои контрагенты») платы не видит. Контрагенты — свои на каждый запуск и
// проект (ПК и телефон), по слову в названии их находит поиск; начисление есть с месяца, когда
// контрагента завели, — с текущего.

type Fees = {
  debt: number;
  soon: number;
  advance: number;
  contractor: { fromStart: boolean };
  tariffs: { id: string; from: string; first: boolean; version: number }[];
  months: { month: string; charge: number; got: number; status: string }[];
  payments: { id: string; amount: number; allocation: { month: string; amount: number }[] }[];
};

/** Слово из кириллицы, своё на каждый запуск: по нему поиск находит только контрагентов теста. */
const uniqueWord = (prefix: string) =>
  `${prefix}${Array.from({ length: 6 }, () => 'абвгдежзиклмнопрстуф'[Math.floor(Math.random() * 20)]).join('')}`;

/** Идущий месяц по Бишкеку (UTC+6). */
/** Свой новый «Главный бухгалтер»: вход с постоянным паролем (вид списка — свой у этого входа). */
async function signInAsNewChief(page: Page, origin: string) {
  const login = uniqueLogin('e2e-fee');
  const { temporaryPassword } = await hire(page.request, origin, login, null, 'Главный бухгалтер');
  await signIn(page.request, origin, login, temporaryPassword);
  const changed = await page.request.post('/api/auth/password', {
    headers: { origin },
    data: { currentPassword: temporaryPassword, newPassword: 'Свой-пароль-e2e-1' },
  });
  expect(changed.status(), await changed.text()).toBe(200);
}

const currentMonth = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 7);

/** Месяц на n раньше или позже: «2026-12» → «2026-09». */
const shiftMonth = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const total = y * 12 + m - 1 + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
};

/** Сумма на экране — с неразрывными пробелами: «60 000». */
const som = (text: string) => new RegExp(`^${text.replace(/ /g, '\\s')}$`);

/** Общий поиск по вкладке (на телефоне — кнопкой «Поиск» в верхней панели). */
async function search(page: Page, isMobile: boolean, text: string) {
  await openSearch(page);
  await page.getByRole('searchbox').first().fill(text);
}

const row = (page: Page, id: string) => page.locator(`[data-grid] [data-id="${id}"]`);

/** «Контрагенты» → «Все» с поиском по слову теста. */
async function openList(page: Page, isMobile: boolean, word: string) {
  await page.goto('/app/cps/all');
  await expect(page.locator('[data-grid]')).toBeVisible();
  await search(page, isMobile, word);
}

/** Карточка контрагента из списка: строка (на телефоне — плитка) по названию. */
async function openCard(page: Page, id: string, name: string): Promise<Locator> {
  await row(page, id).getByText(name, { exact: true }).click();
  const card = page.getByRole('dialog', { name });
  await expect(card.locator('[data-cp-card]')).toBeVisible();
  return card;
}

/** Названия вкладок карточки (на телефоне — пункты списка под текущей вкладкой). */
async function tabNames(page: Page, card: Locator, isMobile: boolean): Promise<string[]> {
  if (!isMobile) return card.getByRole('tab').allInnerTexts();
  await stillElement(card);
  await card.getByRole('tab', { selected: true }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem').first()).toBeVisible();
  const names = await menu.getByRole('menuitem').allInnerTexts();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  return names;
}

/** «Сохранить» в окне ставки: ждёт ответ сервера (201) и закрытие окна (№ 131). */
async function saveRate(page: Page, dialog: Locator, id: string) {
  const saved = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      new URL(r.url()).pathname === `/api/contractors/${id}/tariffs`,
  );
  await dialog.locator('[data-fee-ok]').click();
  const res = await saved;
  expect(res.status(), await res.text()).toBe(201);
  await expect(dialog).toBeHidden();
}

async function feesOf(api: APIRequestContext, id: string): Promise<Fees> {
  // Чтение после шагов в браузере — повтор при обрыве соединения (docs/typical-mistakes.md № 26).
  const res = await api.get(`/api/contractors/${id}/fees`, { maxRetries: 2 });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as Fees;
}

test.describe('Этап 2: плата за обслуживание', () => {
  test('(п. 64) в меню «…» строки контрагента с начислением за обслуживание 60 000 сом «Принять оплату за обслуживание»: сумма подставлена 60 000, после сохранения начисление «Оплачено», долг 0, на вкладке «Обслуживание» — новая оплата, в «Финансовых операциях» на вкладке «Обслуживание» — её строка', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Плата');
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name, tariffAmount: 6_000_000 });
    const month = currentMonth();

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openList(page, isMobile, word);
    await expect(row(page, cp.id)).toHaveCount(1);
    await row(page, cp.id).locator('[data-row-menu]').click();
    const menu = page.getByRole('menu', { name: 'Действия' });
    await menu.getByRole('menuitem', { name: /Принять оплату за обслуживание/ }).click();

    const dialog = page.getByRole('dialog', { name: 'Принять оплату за обслуживание' });
    await expect(dialog.locator('[data-fee-pay-sum]')).toHaveValue(som('60 000'));
    // Сумма сама распределена на неоплаченный месяц: «Станет» — «оплачено», «сходится».
    await expect(dialog.locator(`[data-fee-pay-row="${month}"]`)).toHaveValue(som('60 000'));
    await expect(dialog.locator('[data-fee-pay-line]')).toContainText('сходится');
    await dialog.locator('[data-fee-ok]').click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Оплата за обслуживание принята' }),
    ).toBeVisible();
    await expect(dialog).toBeHidden();

    const fees = await feesOf(request, cp.id);
    expect(fees.debt).toBe(0);
    expect(fees.months.find((m) => m.month === month)).toMatchObject({
      charge: 6_000_000,
      got: 6_000_000,
      status: 'paid',
    });
    expect(fees.payments).toEqual([
      expect.objectContaining({ amount: 6_000_000, allocation: [{ month, amount: 6_000_000 }] }),
    ]);

    // Карточка → «Обслуживание»: долг 0, начисление «Оплачено», оплата в «Оплаты · 1».
    const card = await openCard(page, cp.id, name);
    await cardTab(page, card, isMobile, /Обслуживание/);
    const tab = card.locator('[data-fee-tab]');
    // Значение плашки — вместе с единицей: «0 сом».
    await expect(tab.locator('[data-plate="debt"] [data-plate-value]')).toHaveText(/^0\s*сом$/);
    await expect(tab).toContainText('Оплачено');
    await expect(tab).toContainText('Оплаты · 1');
    // Долга нет — «Напомнить в WhatsApp» нет; «Новая ставка» есть.
    await expect(tab.locator('[data-fee-tariff]')).toBeVisible();
    await expect(tab.locator('[data-fee-remind]')).toHaveCount(0);

    // «Финансовые операции» → «Обслуживание» (вторая половина п. 64, задача 2.22): строка оплаты.
    await page.goto('/app/fin/fee');
    await expect(page.locator('[data-grid]')).toBeVisible();
    await search(page, isMobile, word);
    const line = row(page, `fee:${fees.payments[0]!.id}`);
    await expect(line).toHaveCount(1);
    await expect(line).toContainText(name);
    await expect(line).toContainText('Оплата за обслуживание');
    await expect(line).toContainText(/\+60\s000,00/);
  });

  test('(п. 7, плата за обслуживание) плата ведётся отдельно от налогов, и обычный бухгалтер её не видит: нет вкладки «Обслуживание», плашки «Должники», долга в строке списка и записей об оплате в истории; API отвечает 403', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const staff = await staffIds(request);
    const word = uniqueWord('Обслуж');
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name, responsible: staff.alisher! });
    // Владелец принимает оплату 5 000 сом: часть начисления, на налоги контрагента она не попадает.
    const form = (await (
      await request.get(`/api/contractors/${cp.id}/fee-payment-form`)
    ).json()) as { to: { key: string }[] };
    const paid = await request.post(`/api/contractors/${cp.id}/fee-payments`, {
      headers: { origin },
      data: {
        amount: 500_000,
        date: new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10),
        to: form.to[0]!.key,
        allocation: [{ month: currentMonth(), amount: 500_000 }],
      },
    });
    expect(paid.status(), await paid.text()).toBe(201);
    const money = (await (await request.get(`/api/contractors/${cp.id}/money`)).json()) as {
      balance: { received: number };
    };
    expect(money.balance.received).toBe(0);

    // Владелец видит вкладку «Обслуживание» и оплату в истории.
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openList(page, isMobile, word);
    let card = await openCard(page, cp.id, name);
    expect(await tabNames(page, card, isMobile)).toEqual(
      expect.arrayContaining([expect.stringMatching(/Обслуживание/)]),
    );
    await cardTab(page, card, isMobile, /История/);
    await expect(card).toContainText('Оплата за обслуживание');
    // «Готово» в подвале карточки — только у «Подбора отчётов» (прототип v137): окно закрывает крестик.
    await closeWindow(card);

    // Бухгалтер alisher: ответы API — 403, в строке списка долга нет. Перед сменой входа — уход со страницы:
    // открытая страница владельца перезаписывает cookie нового сеанса (docs/typical-mistakes.md № 6); сначала
    // закрытая карточка снимает свою запись истории (№ 28), иначе шаг «Назад» вернёт страницу после ухода.
    await expect
      .poll(() =>
        page.evaluate(
          () => (history.state as Record<string, unknown> | null)?.['__bhOverlay'] === true,
        ),
      )
      .toBe(false);
    await page.goto('about:blank');
    await signIn(page.request, origin, 'alisher', DEMO_PASSWORD);
    const api = page.request;
    expect((await api.get(`/api/contractors/${cp.id}/fees`)).status()).toBe(403);
    expect((await api.get(`/api/contractors/${cp.id}/fee-payment-form`)).status()).toBe(403);
    expect((await api.get(`/api/contractors/${cp.id}/fee-reminder`)).status()).toBe(403);
    // Вкладка «Должники» без права «Видеть плату» пуста, даже если должники есть.
    const debtors = await api.get('/api/contractors?tab=debtors&size=all');
    expect(debtors.status(), await debtors.text()).toBe(200);
    expect(((await debtors.json()) as { items: unknown[] }).items).toEqual([]);
    const list = (await (await api.get('/api/contractors?size=all')).json()) as {
      items: { id: string; feeDebt: number | null; feeCharged: boolean | null; tariff: unknown }[];
    };
    expect(list.items.find((r) => r.id === cp.id)).toMatchObject({
      feeDebt: null,
      feeCharged: null,
      tariff: null,
    });
    const summary = (await (await api.get('/api/contractors/summary')).json()) as {
      debtors: unknown;
    };
    expect(summary.debtors).toBeNull();

    // На экране: ни плашки «Должники», ни вкладки «Обслуживание», ни строки об оплате в истории.
    await openList(page, isMobile, word);
    // «Статистика» по умолчанию скрыта (прототип v88): плашки показать, иначе проверка пустая.
    await showStats(page);
    await expect(page.locator('[data-plate]').first()).toBeVisible();
    await expect(page.locator('[data-plate="deb"]')).toHaveCount(0);
    card = await openCard(page, cp.id, name);
    // «Деньги» появляются с ответом карточки: открытая из строки списка карточка сначала рисует вкладки без
    // них — список вкладок читается, пока «Деньги» не появятся, а не один раз (docs/typical-mistakes.md № 172).
    let names: string[] = [];
    await expect
      .poll(async () => {
        names = await tabNames(page, card, isMobile);
        return names.some((n) => /Деньги/.test(n));
      })
      .toBe(true);
    expect(names.some((n) => /Обслуживание/.test(n))).toBe(false);
    await cardTab(page, card, isMobile, /История/);
    await expect(card.locator('[data-timeline-item]').first()).toBeVisible();
    await expect(card).not.toContainText('Оплата за обслуживание');
    await expect(card).not.toContainText('Ставка обслуживания');
  });

  test('(проверка прототипа v86) в «Журнале тарифов» ошибочно внесённую ставку можно изменить с причиной: начисление пересчитано, у записи ярлык «изменена», правка — в истории контрагента; ставку, которая ещё не начала действовать, можно удалить', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Ставка');
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name, tariffAmount: 6_000_000 });
    const month = currentMonth();
    const [y, m] = month.split('-').map(Number) as [number, number];
    const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
    // Вторая ставка — со следующего месяца: она ещё не действует.
    const added = await request.post(`/api/contractors/${cp.id}/tariffs`, {
      headers: { origin },
      data: { amount: 7_000_000, period: 'M', from: next, reason: 'Повышение' },
    });
    expect(added.status(), await added.text()).toBe(201);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openList(page, isMobile, word);
    const card = await openCard(page, cp.id, name);
    await cardTab(page, card, isMobile, /Обслуживание/);
    const tab = card.locator('[data-fee-tab]');
    const journal = tab.locator('[data-fee-tariffs] li');
    await expect(journal).toHaveCount(2);

    // Первая ставка (с месяца начала обслуживания): удалить нельзя, причина обязательна.
    await tab.locator('[data-fee-tariff-edit="2026-01"]').click();
    const dialog = page.getByRole('dialog', { name: 'Изменить ставку обслуживания' });
    await expect(dialog.locator('[data-fee-tedit-amount]')).toHaveValue(som('60 000'));
    await expect(dialog.locator('[data-fee-tedit-delete]')).toHaveCount(0);
    // Пока сумма прежняя, «Что изменится» говорит, что начисления не меняются (прототип v202).
    await expect(dialog.locator('[data-fee-impact]')).toContainText(
      'Начисления за прошлые и текущий месяц не меняются',
    );
    // «Сохранить» без правок: «Изменений нет», окно закрывается, запись журнала прежняя.
    await dialog.locator('[data-fee-tedit-reason]').fill('проверка');
    await dialog.locator('[data-fee-tedit-ok]').click();
    await expect(page.getByRole('status').filter({ hasText: 'Изменений нет' })).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(tab.locator('[data-fee-tariffs]')).not.toContainText('изменена');
    await tab.locator('[data-fee-tariff-edit="2026-01"]').click();
    await expect(dialog.locator('[data-fee-tedit-reason]')).toHaveValue('');
    await dialog.locator('[data-fee-tedit-amount]').fill('50000');
    await dialog.locator('[data-fee-tedit-ok]').click();
    await expect(dialog).toContainText('Укажите причину');
    await dialog.locator('[data-fee-tedit-reason]').fill('ставку внесли с ошибкой');
    await dialog.locator('[data-fee-tedit-ok]').click();
    await expect(page.getByRole('status').filter({ hasText: 'Ставка изменена' })).toBeVisible();
    await expect(dialog).toBeHidden();

    // Журнал: новая сумма и ярлык «изменена» с причиной в подсказке; начисление месяца пересчитано.
    const edited = journal.filter({ hasText: /50\s000/ });
    await expect(edited).toHaveCount(1);
    await expect(edited.locator('[data-tag]')).toHaveText('изменена');
    await expect(edited.locator('[data-tag]')).toHaveAttribute(
      'title',
      /Причина: ставку внесли с ошибкой/,
    );
    const fees = await feesOf(request, cp.id);
    expect(fees.months.find((x) => x.month === month)).toMatchObject({ charge: 5_000_000 });

    // Ставка со следующего месяца ещё не действует: её можно удалить — тоже с причиной.
    await tab.locator(`[data-fee-tariff-edit="${next}"]`).click();
    await expect(dialog.locator('[data-fee-tedit-amount]')).toHaveValue(som('70 000'));
    await dialog.locator('[data-fee-tedit-delete]').click();
    await expect(dialog).toContainText('Укажите причину');
    await dialog.locator('[data-fee-tedit-reason]').fill('внесли по ошибке');
    await dialog.locator('[data-fee-tedit-delete]').click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Ставка удалена из журнала' }),
    ).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(journal).toHaveCount(1);

    // История контрагента: правка и удаление — с причиной.
    await cardTab(page, card, isMobile, /История/);
    await expect(card).toContainText(
      /Изменена ставка обслуживания: сумма 60\s000\sсом → 50\s000\sсом\. Причина: ставку внесли с ошибкой/,
    );
    await expect(card).toContainText(
      /Удалена ставка 70\s000\sсом в месяц с .+ \(ещё не действовала\)\. Причина: внесли по ошибке/,
    );
  });
});

test.describe('Доработки 10.12.2026 (параметры оплаты), блок 2: ставка с прошлых месяцев', () => {
  test('(доработки 10.12.2026, блок 2) контрагент заведён сегодня со ставкой 0, обслуживание с января 2026: ставка 5 000 с прошлого месяца без галочки «Начислить и за месяцы до заведения в программе» — отказ «Не раньше»; с галочкой «Что изменится» — оба месяца с 0 до 5 000, после сохранения долг не красный, контрагента нет в «Должниках», в истории — «(задним числом)» и долг за обслуживание с 0 до 5 000', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Задним');
    const name = `ОсОО «${word}»`;
    // Начало обслуживания — 01.01.2026 (newContractor), завели сегодня со ставкой 0: без галочки
    // начисления — с текущего месяца (новый контрагент без суммы не заводится, «0 — допустимо»).
    const cp = await newContractor(request, origin, { name, tariffAmount: 0 });
    const month = currentMonth();
    const prev = shiftMonth(month, -1);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openList(page, isMobile, word);
    const card = await openCard(page, cp.id, name);
    await cardTab(page, card, isMobile, /Обслуживание/);
    const tab = card.locator('[data-fee-tab]');
    await tab.locator('[data-fee-tariff]').click();
    const dialog = page.getByRole('dialog', { name: 'Новая ставка обслуживания' });
    const pre = dialog.locator('[data-fee-tariff-pre]');
    await expect(pre).toContainText(
      'Начислить и за месяцы до заведения в программе: с января 2026',
    );
    await expect(pre.getByRole('checkbox')).not.toBeChecked();

    await dialog.locator('[data-fee-tariff-amount]').fill('5000');
    await dialog.locator('[data-fee-tariff-from]').fill(prev);
    await dialog.locator('[data-fee-tariff-reason]').fill('не внесли при заведении');
    await dialog.locator('[data-fee-ok]').click();
    await expect(dialog).toContainText('Не раньше:');
    await expect(dialog).toContainText('Раньше — отметьте «Начислить и за месяцы до заведения»');

    // С галочкой: прошлый и текущий месяц — по 0 → 5 000. «День оплаты» нового контрагента — 1-е:
    // срок прошлого месяца — 1-е текущего (уже наступило), поэтому в долге он; срок текущего — 1-е
    // следующего, его в долге пока нет (прототип `feeDue`).
    await pre.getByRole('checkbox').check();
    const impact = dialog.locator('[data-fee-impact]');
    await expect(impact).toContainText(/0,00\s*5\s000,00/);
    await expect(impact).toContainText(/долг вырастет на 5\s000\sсом/);
    await expect(impact).toContainText(/Долг за обслуживание: 0\sсом → 5\s000\sсом/);
    await expect(dialog.locator('[data-fee-impact-late]')).toContainText(
      `Срок оплаты добавленных сумм — 01.${shiftMonth(month, 1).slice(5)}.${shiftMonth(month, 1).slice(0, 4)}`,
    );
    await saveRate(page, dialog, cp.id);
    await expect(
      page.getByRole('status').filter({ hasText: /долг за обслуживание вырос на 5\s000\sсом/ }),
    ).toBeVisible();

    // Досчитанное задним числом — со своим сроком: в долге, но не просрочено (блок 2, пункт 6).
    const fees = await feesOf(request, cp.id);
    expect([fees.debt, fees.soon]).toEqual([0, 500_000]);
    expect(fees.months.filter((m) => m.charge > 0).map((m) => [m.month, m.charge])).toEqual([
      [prev, 500_000],
      [month, 500_000],
    ]);
    await expect(tab.locator('[data-plate="debt"] [data-plate-value]')).toHaveText(
      /^5\s000\s*сом$/,
    );
    await expect(tab.locator(`[data-fee-month-soon="${prev}"]`)).toContainText('срок 01.');
    const debtors = await request.get('/api/contractors?tab=debtors&size=all');
    expect(debtors.status(), await debtors.text()).toBe(200);
    expect(
      ((await debtors.json()) as { items: { id: string }[] }).items.some((r) => r.id === cp.id),
    ).toBe(false);

    // Галочка запомнилась у контрагента: в окне новой ставки её больше нет.
    await tab.locator('[data-fee-tariff]').click();
    await expect(dialog.locator('[data-fee-tariff-amount]')).toBeVisible();
    await expect(dialog.locator('[data-fee-tariff-pre]')).toHaveCount(0);
    await closeWindow(dialog);

    await cardTab(page, card, isMobile, /История/);
    await expect(card).toContainText(/Новая ставка 5\s000\sсом в месяц с .+ \(задним числом\)/);
    await expect(card).toContainText(/Долг за обслуживание: 0\sсом → 5\s000\sсом/);
  });

  /**
   * Контрагент со ставкой 5 000 с позапрошлого-1 месяца (галочка «до заведения») и оплатой трёх прошлых
   * месяцев по 5 000; открыта вкладка «Обслуживание» и окно «Новая ставка».
   */
  async function paidThreeMonths(
    page: Page,
    request: APIRequestContext,
    baseURL: string | undefined,
    isMobile: boolean,
    prefix: string,
  ) {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord(prefix);
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name, tariffAmount: 0 });
    const month = currentMonth();
    const [m3, m2, m1] = [shiftMonth(month, -3), shiftMonth(month, -2), shiftMonth(month, -1)];
    const first = await request.post(`/api/contractors/${cp.id}/tariffs`, {
      headers: { origin },
      data: { amount: 500_000, period: 'M', from: m3, reason: 'с начала', fromStart: true },
    });
    expect(first.status(), await first.text()).toBe(201);
    const form = (await (
      await request.get(`/api/contractors/${cp.id}/fee-payment-form`)
    ).json()) as { to: { key: string }[] };
    const paid = await request.post(`/api/contractors/${cp.id}/fee-payments`, {
      headers: { origin },
      data: {
        amount: 1_500_000,
        date: new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10),
        to: form.to[0]!.key,
        allocation: [m3, m2, m1].map((m) => ({ month: m, amount: 500_000 })),
      },
    });
    expect(paid.status(), await paid.text()).toBe(201);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openList(page, isMobile, word);
    const card = await openCard(page, cp.id, name);
    await cardTab(page, card, isMobile, /Обслуживание/);
    const tab = card.locator('[data-fee-tab]');
    await tab.locator('[data-fee-tariff]').click();
    const dialog = page.getByRole('dialog', { name: 'Новая ставка обслуживания' });
    await expect(dialog.locator('[data-fee-tariff-amount]')).toBeVisible();
    return { cp, tab, dialog, month, m3, m2, m1 };
  }

  test('(доработки 10.12.2026, блок 2, пункт 4) ставка 5 000, три месяца оплачены; новая ставка 6 000 с позапрошлого месяца: «Что изменится» — долг вырастет на 2 000, оплаченные месяцы — «Оплачено частично» с долгом по 1 000, записанная оплата прежняя; на месяц со ставкой окно предлагает «Изменить ставку»', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const { cp, tab, dialog, m3, m2, m1 } = await paidThreeMonths(
      page,
      request,
      baseURL,
      isMobile,
      'Пересчёт',
    );
    // На месяц, где ставка уже есть, — правка этой ставки, а не вторая (блок 2, пункт 5).
    await dialog.locator('[data-fee-tariff-from]').fill(m3);
    await expect(dialog).toContainText('ставка уже есть: 5 000 сом в месяц');
    await expect(dialog.locator('[data-fee-ok]')).toHaveText('Изменить ставку');

    await dialog.locator('[data-fee-tariff-amount]').fill('6000');
    await dialog.locator('[data-fee-tariff-from]').fill(m2);
    await expect(dialog.locator('[data-fee-ok]')).toHaveText('Сохранить');
    // Ставка до следующей в журнале: следующей нет — «и дальше».
    await expect(dialog.locator('[data-fee-tariff-span]')).toContainText('и дальше');
    // Позапрошлый и прошлый месяц — по 1 000 долга (их сроки прошли), текущий месяц — 6 000 со сроком
    // 1-го следующего, в долг пока не входит.
    const impact = dialog.locator('[data-fee-impact]');
    await expect(impact).toContainText(/долг вырастет на 2\s000\sсом/);
    await expect(impact).toContainText(/Долг за обслуживание: 0\sсом → 2\s000\sсом/);
    // Прошлый месяц — только с причиной.
    await dialog.locator('[data-fee-ok]').click();
    await expect(dialog).toContainText('Укажите причину');
    await dialog.locator('[data-fee-tariff-reason]').fill('договорились о повышении');
    await saveRate(page, dialog, cp.id);

    const fees = await feesOf(request, cp.id);
    expect([fees.debt, fees.soon]).toEqual([0, 200_000]);
    expect(
      fees.months
        .filter((m) => [m2, m1].includes(m.month))
        .map((m) => [m.month, m.charge, m.got, m.status]),
    ).toEqual([
      [m2, 600_000, 500_000, 'partial'],
      [m1, 600_000, 500_000, 'partial'],
    ]);
    // Записанные оплаты не меняются (блок 2, пункт 4).
    expect(fees.payments).toEqual([
      expect.objectContaining({
        amount: 1_500_000,
        allocation: [m3, m2, m1].map((m) => ({ month: m, amount: 500_000 })),
      }),
    ]);
    await expect(tab.locator('[data-plate="debt"] [data-plate-value]')).toHaveText(
      /^2\s000\s*сом$/,
    );
    // Досчитанное — жёлтым со своим сроком, не красным (блок 2, пункт 6).
    await expect(tab.locator(`[data-fee-month-soon="${m1}"]`)).toContainText('срок 01.');
  });

  test('(доработки 10.12.2026, блок 2, пункт 4) ставка 5 000, три месяца оплачены; новая ставка 4 000 с позапрошлого месяца: излишек 2 000 — аванс, он закрывает часть текущего месяца; оплата прежняя', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const { cp, tab, dialog, month, m3, m2, m1 } = await paidThreeMonths(
      page,
      request,
      baseURL,
      isMobile,
      'Излишек',
    );
    await dialog.locator('[data-fee-tariff-amount]').fill('4000');
    await dialog.locator('[data-fee-tariff-from]').fill(m2);
    await dialog.locator('[data-fee-tariff-reason]').fill('скидка с позапрошлого месяца');
    await expect(dialog.locator('[data-fee-impact]')).toContainText(/4\s000,00/);
    await saveRate(page, dialog, cp.id);

    const fees = await feesOf(request, cp.id);
    expect(
      fees.months
        .filter((m) => [m2, m1, month].includes(m.month))
        .map((m) => [m.month, m.charge, m.got, m.status]),
    ).toEqual([
      [m2, 400_000, 400_000, 'paid'],
      [m1, 400_000, 400_000, 'paid'],
      [month, 400_000, 200_000, 'partial'],
    ]);
    expect(fees.debt).toBe(0);
    expect(fees.payments).toEqual([
      expect.objectContaining({
        amount: 1_500_000,
        allocation: [m3, m2, m1].map((m) => ({ month: m, amount: 500_000 })),
      }),
    ]);
    // Текущий месяц оплачен из аванса — ярлык «из аванса».
    await expect(tab).toContainText('из аванса');
  });

  test('(доработки 10.12.2026, блок 2, пункт 3) галочку «Начислять и за месяцы до заведения» сняли в «Изменить ставку» первой ставки: «Что изменится» — три прошлых месяца с 5 000 до 0 и аванс, после сохранения начисления — с месяца заведения, оплата за прошлые месяцы стала авансом', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const { cp, tab, dialog, month, m3, m2, m1 } = await paidThreeMonths(
      page,
      request,
      baseURL,
      isMobile,
      'Сняли',
    );
    await closeWindow(dialog);
    const first = (await feesOf(request, cp.id)).tariffs.find((x) => x.first)!;
    await tab.locator(`[data-fee-tariff-edit="${first.from}"]`).click();
    const edit = page.getByRole('dialog', { name: 'Изменить ставку обслуживания' });
    const pre = edit.locator('[data-fee-tedit-pre]').getByRole('checkbox');
    await expect(pre).toBeChecked();
    await pre.uncheck();
    const impact = edit.locator('[data-fee-impact]');
    await expect(impact).toContainText(/5\s000,00\s*0,00/);
    await expect(impact).toContainText(/появится аванс 10\s000\sсом/);
    await edit.locator('[data-fee-tedit-reason]').fill('завели позже, до этого не обслуживали');
    const saved = page.waitForResponse(
      (r) =>
        r.request().method() === 'PUT' &&
        r.url().includes(`/api/contractors/${cp.id}/tariffs/${first.id}`),
    );
    await edit.locator('[data-fee-tedit-ok]').click();
    expect((await saved).status()).toBe(200);
    await expect(edit).toBeHidden();

    const fees = await feesOf(request, cp.id);
    expect(fees.contractor.fromStart).toBe(false);
    expect(fees.months.filter((m) => m.charge > 0).map((m) => [m.month, m.charge, m.got])).toEqual([
      [month, 500_000, 500_000],
    ]);
    expect(fees.months.some((m) => [m3, m2, m1].includes(m.month) && m.charge > 0)).toBe(false);
    expect([fees.debt, fees.advance]).toEqual([0, 1_000_000]);
    // Записанная оплата прежняя — изменилось только, куда она легла.
    expect(fees.payments).toEqual([
      expect.objectContaining({
        amount: 1_500_000,
        allocation: [m3, m2, m1].map((m) => ({ month: m, amount: 500_000 })),
      }),
    ]);
    await expect(tab).toContainText('из аванса');
  });
});

/** «сентябрь 2026» (как `monthLabel` домена). */
const monthName = (month: string) =>
  `${'январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь'.split(' ')[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;

/**
 * «Сохранить» в окне отметки месяца: ждёт ответ сервера (200, не расчёт до сохранения), закрытие окна и
 * перечитанную вкладку (окна берут отметки из её данных при открытии).
 */
async function saveMark(
  page: Page,
  dialog: Locator,
  id: string,
  path: 'fee-off' | 'fee-own',
  ok: string,
) {
  const saved = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      new URL(r.url()).pathname === `/api/contractors/${id}/${path}` &&
      !(r.request().postData() ?? '').includes('"preview":true'),
  );
  const reread = page.waitForResponse(
    (r) =>
      r.request().method() === 'GET' && new URL(r.url()).pathname === `/api/contractors/${id}/fees`,
  );
  await dialog.locator(`[${ok}]`).click();
  const res = await saved;
  expect(res.status(), await res.text()).toBe(200);
  await expect(dialog).toBeHidden();
  expect((await reread).status()).toBe(200);
}

/** Статус обслуживания контрагента и месяцы без обслуживания (ответ «Обслуживания»). */
async function serviceOf(api: APIRequestContext, id: string) {
  const res = await api.get(`/api/contractors/${id}/service`);
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as { status: string; offMonths: string[] };
}

/** Карточка контрагента на вкладке «Обслуживание» под владельцем erkin. */
async function feeTab(page: Page, origin: string, isMobile: boolean, word: string, id: string) {
  const name = `ОсОО «${word}»`;
  await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
  await openList(page, isMobile, word);
  const card = await openCard(page, id, name);
  await cardTab(page, card, isMobile, /Обслуживание/);
  return { card, tab: card.locator('[data-fee-tab]') };
}

/** Пункт меню «…» строки месяца. */
async function monthAction(page: Page, tab: Locator, month: string, item: string | RegExp) {
  await tab.locator(`[data-fee-month-menu="${month}"]`).click();
  await page.getByRole('menuitem', { name: item }).click();
}

test.describe('Доработки 10.12.2026 (параметры оплаты), блок 3: месяц без обслуживания и своя сумма', () => {
  test('(доработки 10.12.2026, блок 3, пункты 1–2) ставка 5 000 с позапрошлого месяца: меню «…» прошлого месяца → «Без обслуживания в этом месяце» с причиной — начисление 0, статус «Без обслуживания»; позапрошлому — «Своя сумма за этот месяц» 2 500 с отметкой «своя сумма»; обе записи — в истории', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Каникулы');
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name, tariffAmount: 0 });
    const month = currentMonth();
    const [m2, m1] = [shiftMonth(month, -2), shiftMonth(month, -1)];
    const first = await request.post(`/api/contractors/${cp.id}/tariffs`, {
      headers: { origin },
      data: { amount: 500_000, period: 'M', from: m2, reason: 'с начала', fromStart: true },
    });
    expect(first.status(), await first.text()).toBe(201);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openList(page, isMobile, word);
    const card = await openCard(page, cp.id, name);
    await cardTab(page, card, isMobile, /Обслуживание/);
    const tab = card.locator('[data-fee-tab]');

    // Прошлый месяц — без обслуживания: окно с месяцем, причиной, «Что изменится» и отчётами месяца.
    await tab.locator(`[data-fee-month-menu="${m1}"]`).click();
    await page.getByRole('menuitem', { name: /Без обслуживания в этом месяце/ }).click();
    const off = page.getByRole('dialog', { name: 'Без обслуживания в этом месяце' });
    await expect(off).toContainText(`${name} · ${monthName(m1)}`);
    await expect(off.locator('[data-fee-off-note]')).toContainText(
      'Статус контрагента остаётся «Обслуживается».',
    );
    await expect(off.locator('[data-fee-off-reports]')).toHaveText(/^\d+$/);
    await expect(off.locator('[data-fee-impact]')).toContainText(/5\s000,00\s*0,00/);
    // Без причины — не сохраняется.
    await off.locator('[data-fee-off-ok]').click();
    await expect(off).toContainText('Укажите причину');
    await off.locator('[data-fee-off-reason]').fill('клиент не работал');
    await saveMark(page, off, cp.id, 'fee-off', 'data-fee-off-ok');
    await expect(
      page.getByRole('status').filter({ hasText: `${monthName(m1)} — без обслуживания` }),
    ).toBeVisible();
    await expect(tab.locator(`[data-fee-month-off="${m1}"]`)).toContainText('Без обслуживания');

    // Позапрошлый месяц — своя сумма 2 500.
    await tab.locator(`[data-fee-month-menu="${m2}"]`).click();
    await page.getByRole('menuitem', { name: 'Своя сумма за этот месяц' }).click();
    const own = page.getByRole('dialog', { name: 'Своя сумма за этот месяц' });
    await expect(own).toContainText(/По ставке: 5\s000\sсом в месяц/);
    await own.locator('[data-fee-own-amount]').fill('2500');
    await expect(own.locator('[data-fee-impact]')).toContainText(/5\s000,00\s*2\s500,00/);
    await own.locator('[data-fee-own-reason]').fill('скидка за месяц');
    await saveMark(page, own, cp.id, 'fee-own', 'data-fee-own-ok');
    await expect(
      page.getByRole('status').filter({ hasText: /Своя сумма за .+: 2\s500\sсом/ }),
    ).toBeVisible();
    await expect(tab.locator(`[data-fee-month-own="${m2}"]`)).toContainText('своя сумма');

    const fees = await feesOf(request, cp.id);
    expect(fees.months.filter((m) => m.month < month).map((m) => [m.month, m.charge])).toEqual(
      expect.arrayContaining([
        [m2, 250_000],
        [m1, 0],
      ]),
    );

    await cardTab(page, card, isMobile, /История/);
    await expect(card).toContainText(
      `${monthName(m1)} — без обслуживания. Причина: клиент не работал.`,
    );
    await expect(card).toContainText(
      new RegExp(`Своя сумма за ${monthName(m2)}: 2\\s500\\sсом \\(по ставке 5\\s000\\sсом\\)`),
    );
  });

  test('(доработки 10.12.2026, блок 3, пункт 1) «Месяцы без обслуживания»: следующий месяц отмечен галочкой с причиной — в карточке «Периоды обслуживания: …; без обслуживания: ММ.ГГГГ», статус «Обслуживается»; снятая галочка возвращает обслуживание', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Отпуск');
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name });
    const next = shiftMonth(currentMonth(), 1);
    const mmYyyy = `${next.slice(5)}.${next.slice(0, 4)}`;

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openList(page, isMobile, word);
    const card = await openCard(page, cp.id, name);
    await cardTab(page, card, isMobile, /Обслуживание/);
    const tab = card.locator('[data-fee-tab]');
    const dialog = page.getByRole('dialog', { name: 'Месяцы без обслуживания' });
    const done = page
      .getByRole('status')
      .filter({ hasText: 'Месяцы без обслуживания сохранены: изменено 1' });
    const pick = async (checked: boolean, reason: string) => {
      // Сообщение прошлого сохранения ушло (3 с) — проверяется сообщение этого.
      await expect(done).toHaveCount(0);
      await tab.locator('[data-fee-off-list]').click();
      const box = dialog.locator(`[data-fee-offs-month="${next}"]`).getByRole('checkbox');
      await expect(box).toBeChecked({ checked: !checked });
      await box.setChecked(checked);
      await expect(dialog.locator('[data-fee-impact]')).toContainText('Меняется месяцев: 1.');
      await dialog.locator('[data-fee-offs-reason]').fill(reason);
      await saveMark(page, dialog, cp.id, 'fee-off', 'data-fee-offs-ok');
      await expect(done).toBeVisible();
    };
    await pick(true, 'клиент уезжает');

    await cardTab(page, card, isMobile, /Основное/);
    await expect(card.locator('[data-service-periods]')).toContainText(
      `Периоды обслуживания: 01.2026–…; без обслуживания: ${mmYyyy}`,
    );
    // Статус контрагента прежний — «Обслуживается».
    expect(await serviceOf(request, cp.id)).toMatchObject({ status: 'active', offMonths: [next] });

    await cardTab(page, card, isMobile, /Обслуживание/);
    await pick(false, 'планы изменились');
    await cardTab(page, card, isMobile, /Основное/);
    await expect(card.locator('[data-service-periods]')).toHaveText(
      'Периоды обслуживания: 01.2026–…',
    );
  });

  test('(доработки 10.12.2026, блок 3, сценарий приёмки) август 2026 — «Без обслуживания в этом месяце»: в окне — сколько и какие отчёты получат «Не требуется»; ежемесячный Соцфонд за август — «Не требуется», квартальный НсП за III квартал остаётся «К сдаче», долг меньше на начисление августа; «Вернуть обслуживание за этот месяц» — Соцфонд за август снова «К сдаче»', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Отчётымесяца');
    const cp = await newContractor(request, origin, { name: `ОсОО «${word}»`, tariffAmount: 0 });
    const rate = await request.post(`/api/contractors/${cp.id}/tariffs`, {
      headers: { origin },
      data: { amount: 500_000, period: 'M', from: '2026-07', reason: 'с июля', fromStart: true },
    });
    expect(rate.status(), await rate.text()).toBe(201);
    await assign(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'soc',
      fromMonth: '2026-07-01',
    });
    await assign(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'nspq',
      rate: '2 %',
      fromMonth: '2026-07-01',
    });
    const statuses = async () => {
      const rows = await reportsOf(request, cp.inn);
      return [
        find(rows, 'soc', '2026-08-01')?.status,
        find(rows, 'soc', '2026-09-01')?.status,
        find(rows, 'nspq', '2026-07-01')?.status,
      ];
    };
    expect(await statuses()).toEqual(['todo', 'todo', 'todo']);
    // Ставка задним числом — досчитанное со сроком (блок 2, п. 6): считаем долг вместе с ним.
    const owed = async () => {
      const f = await feesOf(request, cp.id);
      return f.debt + f.soon;
    };
    const debt = await owed();

    const { tab } = await feeTab(page, origin, isMobile, word, cp.id);
    await monthAction(page, tab, '2026-08', /Без обслуживания в этом месяце/);
    const off = page.getByRole('dialog', { name: 'Без обслуживания в этом месяце' });
    await expect(off.locator('[data-fee-off-reports]')).toHaveText('1');
    await expect(off.locator('[data-fee-off-note]')).toContainText('08.2026');
    await expect(off.locator('[data-fee-off-note]')).toContainText(
      'Квартальные и годовые отчёты остаются',
    );
    await off.locator('[data-fee-off-reason]').fill('клиент не работал в августе');
    await saveMark(page, off, cp.id, 'fee-off', 'data-fee-off-ok');
    await expect(
      page.getByRole('status').filter({
        hasText: 'август 2026 — без обслуживания, отчётов «Не требуется»: 1',
      }),
    ).toBeVisible();
    expect(await statuses()).toEqual(['not_required', 'todo', 'todo']);
    expect(await owed()).toBe(debt - 500_000);

    await monthAction(page, tab, '2026-08', 'Вернуть обслуживание за этот месяц');
    const back = page.getByRole('dialog', { name: 'Вернуть обслуживание за этот месяц' });
    await expect(back).toContainText('вернутся в «К сдаче»');
    await back.locator('[data-fee-off-reason]').fill('отметку поставили по ошибке');
    await saveMark(page, back, cp.id, 'fee-off', 'data-fee-off-ok');
    await expect(
      page.getByRole('status').filter({
        hasText: 'Обслуживание за август 2026 возвращено, отчётов к сдаче: 1',
      }),
    ).toBeVisible();
    expect(await statuses()).toEqual(['todo', 'todo', 'todo']);
    await expect(tab.locator('[data-fee-month-off="2026-08"]')).toHaveCount(0);
  });

  test('(доработки 10.12.2026, блок 3, сценарии приёмки) ставка 5 000 с третьего месяца назад, за позапрошлый оплачено 5 000, его отметили «Без обслуживания»: оплата стала авансом и закрыла самый старый неоплаченный месяц («из аванса»); своя сумма 2 500 за прошлый месяц; новая ставка 6 000 с позапрошлого месяца эти два месяца не пересчитывает; «Вернуть сумму по ставке» — 6 000', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Авансканикул');
    const cp = await newContractor(request, origin, { name: `ОсОО «${word}»`, tariffAmount: 0 });
    const month = currentMonth();
    const [m3, m2, m1] = [shiftMonth(month, -3), shiftMonth(month, -2), shiftMonth(month, -1)];
    const rate = await request.post(`/api/contractors/${cp.id}/tariffs`, {
      headers: { origin },
      data: { amount: 500_000, period: 'M', from: m3, reason: 'с начала', fromStart: true },
    });
    expect(rate.status(), await rate.text()).toBe(201);
    const form = (await (
      await request.get(`/api/contractors/${cp.id}/fee-payment-form`)
    ).json()) as { to: { key: string }[] };
    const paid = await request.post(`/api/contractors/${cp.id}/fee-payments`, {
      headers: { origin },
      data: {
        amount: 500_000,
        date: new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10),
        to: form.to[0]!.key,
        allocation: [{ month: m2, amount: 500_000 }],
      },
    });
    expect(paid.status(), await paid.text()).toBe(201);

    const { tab } = await feeTab(page, origin, isMobile, word, cp.id);
    await monthAction(page, tab, m2, /Без обслуживания в этом месяце/);
    const off = page.getByRole('dialog', { name: 'Без обслуживания в этом месяце' });
    await expect(off.locator('[data-fee-off-note]')).toContainText(
      /За месяц уже оплачено 5\s000\sсом: оплата не удаляется, а становится авансом/,
    );
    await off.locator('[data-fee-off-reason]').fill('клиент не работал');
    await saveMark(page, off, cp.id, 'fee-off', 'data-fee-off-ok');
    let fees = await feesOf(request, cp.id);
    expect(
      fees.months
        .filter((m) => [m3, m2, m1].includes(m.month))
        .map((m) => [m.month, m.charge, m.got]),
    ).toEqual([
      [m3, 500_000, 500_000],
      [m2, 0, 0],
      [m1, 500_000, 0],
    ]);
    // Записанная оплата прежняя: месяц m2 в ней остался, деньги легли авансом.
    expect(fees.payments).toEqual([
      expect.objectContaining({ amount: 500_000, allocation: [{ month: m2, amount: 500_000 }] }),
    ]);
    await expect(tab).toContainText('из аванса');

    // Своя сумма 2 500 за прошлый месяц.
    await monthAction(page, tab, m1, 'Своя сумма за этот месяц');
    const own = page.getByRole('dialog', { name: 'Своя сумма за этот месяц' });
    await own.locator('[data-fee-own-amount]').fill('2500');
    await own.locator('[data-fee-own-reason]').fill('скидка');
    await saveMark(page, own, cp.id, 'fee-own', 'data-fee-own-ok');

    // Новая ставка 6 000 с позапрошлого месяца: месяц без обслуживания и месяц со своей суммой — «не
    // пересчитываются», меняется только текущий.
    await tab.locator('[data-fee-tariff]').click();
    const dialog = page.getByRole('dialog', { name: 'Новая ставка обслуживания' });
    await dialog.locator('[data-fee-tariff-amount]').fill('6000');
    await dialog.locator('[data-fee-tariff-from]').fill(m2);
    await dialog.locator('[data-fee-tariff-reason]').fill('повышение');
    const impact = dialog.locator('[data-fee-impact]');
    await expect(impact).toContainText(`${monthName(m2)} (без обслуживания)`);
    await expect(impact).toContainText(`${monthName(m1)} (своя сумма)`);
    await saveRate(page, dialog, cp.id);
    fees = await feesOf(request, cp.id);
    expect(
      fees.months
        .filter((m) => [m3, m2, m1, month].includes(m.month))
        .map((m) => [m.month, m.charge]),
    ).toEqual([
      [m3, 500_000],
      [m2, 0],
      [m1, 250_000],
      [month, 600_000],
    ]);

    // «Вернуть сумму по ставке» — прошлый месяц снова по ставке, уже новой.
    await monthAction(page, tab, m1, 'Вернуть сумму по ставке');
    const rated = page.getByRole('dialog', { name: 'Вернуть сумму по ставке' });
    await expect(rated).toContainText(/По ставке: 6\s000\sсом в месяц/);
    await rated.locator('[data-fee-own-reason]').fill('скидка кончилась');
    await saveMark(page, rated, cp.id, 'fee-own', 'data-fee-own-ok');
    await expect(
      page.getByRole('status').filter({ hasText: 'Сумма за месяц снова по ставке' }),
    ).toBeVisible();
    fees = await feesOf(request, cp.id);
    expect(fees.months.find((m) => m.month === m1)?.charge).toBe(600_000);
    await expect(tab.locator(`[data-fee-month-own="${m1}"]`)).toHaveCount(0);
  });
});

test.describe('Доработки 10.12.2026 (параметры оплаты), блок 1: стоимость обслуживания прямо в списке', () => {
  test('(доработки 10.12.2026, блок 1, пункты 1–2, сценарии приёмки) владелец нажал плашку «Без стоимости обслуживания»: в списке только контрагенты без ставки, столбец «Стоимость обслуживания» виден; «Указать» → 5 000 с прошлого месяца → «Сохранить»: в строке 5 000 и долг; клик по сумме у контрагента со ставкой открывает окно с текущей суммой; бухгалтер без права «Видеть плату» ссылок не видит', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const staff = await staffIds(request);
    const word = uniqueWord('Указать');
    const rateName = `ОсОО «${word} со ставкой»`;
    const withRate = await newContractor(request, origin, {
      name: rateName,
      responsible: staff.alisher!,
    });
    // Без ставки контрагента заводит бухгалтер: без права «Видеть плату» ставка при заведении не нужна.
    await signIn(page.request, origin, 'alisher', DEMO_PASSWORD);
    const bareName = `ОсОО «${word} без ставки»`;
    const bare = await newContractor(page.request, origin, {
      name: bareName,
      tariff: false,
      responsible: staff.alisher!,
    });
    await openList(page, isMobile, word);
    await expect(row(page, bare.id)).toBeVisible();
    await expect(row(page, withRate.id)).toBeVisible();
    await expect(page.locator('[data-fee-set]')).toHaveCount(0);

    // Перед сменой входа — уход со страницы (docs/typical-mistakes.md № 6).
    await page.goto('about:blank');
    // Свой новый «Главный бухгалтер» (права «Видеть плату» и «Менять журнал тарифов»): плашка сохраняет
    // показ столбца в виде списка, а вид у этого входа свой — копии теста на ПК и телефоне не мешают
    // друг другу и общему виду владельца.
    await signInAsNewChief(page, origin);
    await openList(page, isMobile, word);
    await expect(row(page, withRate.id)).toBeVisible();
    // Вид по умолчанию: столбца «Стоимость обслуживания» нет, его показывает плашка.
    await expect(page.locator('[data-fee-set]')).toHaveCount(0);
    await showStats(page);
    const plate = page.locator('[data-plate="nofee"]');
    await expect(plate).toContainText('Без стоимости обслуживания');
    await plate.click();
    await expect(plate).toHaveAttribute('aria-pressed', 'true');
    await expect(row(page, withRate.id)).toHaveCount(0);
    const set = row(page, bare.id).locator(`[data-fee-set="${bare.id}"]`);
    await expect(set).toHaveText('Указать');

    await set.click();
    const dialog = page.getByRole('dialog', { name: `Стоимость обслуживания: ${bareName}` });
    await expect(dialog).toContainText('Ставка ещё не указана');
    // Месяц заранее — первый месяц начислений (контрагента завели сегодня — текущий).
    await expect(dialog.locator('[data-fee-tariff-from]')).toHaveValue(currentMonth());
    await dialog.locator('[data-fee-tariff-amount]').fill('5000');
    const prev = shiftMonth(currentMonth(), -1);
    await dialog.locator('[data-fee-tariff-from]').fill(prev);
    await dialog.locator('[data-fee-tariff-pre]').getByRole('checkbox').check();
    await dialog.locator('[data-fee-tariff-reason]').fill('договор подписан в прошлом месяце');
    await saveRate(page, dialog, bare.id);
    await expect(
      page.getByRole('status').filter({ hasText: /^Стоимость обслуживания указана/ }),
    ).toBeVisible();
    // Ставка указана — под фильтром «Без стоимости обслуживания» контрагента больше нет.
    await expect(row(page, bare.id)).toHaveCount(0);

    // Без фильтра: в строке 5 000 — ссылка на изменение, долг — досчитанное задним числом.
    await openList(page, isMobile, word);
    const amount = row(page, bare.id).locator(`[data-fee-set="${bare.id}"]`);
    await expect(amount).toHaveText(/^5\s000,00\s\/\sмес$/);
    const list = await request.get('/api/contractors?size=all', { maxRetries: 2 });
    expect(list.status(), await list.text()).toBe(200);
    const items = (
      (await list.json()) as {
        items: { id: string; feeDebt: number; feeSoon: number; tariff: unknown }[];
      }
    ).items;
    const got = items.find((r) => r.id === bare.id)!;
    expect(got.tariff).toEqual({ amount: 500_000, period: 'M', from: prev });
    expect(got.feeDebt + got.feeSoon).toBe(500_000);

    // Клик по сумме у контрагента со ставкой — окно с текущей суммой и текущим месяцем.
    await row(page, withRate.id).locator(`[data-fee-set="${withRate.id}"]`).click();
    const edit = page.getByRole('dialog', { name: `Стоимость обслуживания: ${rateName}` });
    await expect(edit).toContainText(/Сейчас: 10\s000\sсом/);
    await expect(edit.locator('[data-fee-tariff-amount]')).toHaveValue(/^10\s?000$/);
    await expect(edit.locator('[data-fee-tariff-from]')).toHaveValue(currentMonth());
    await closeWindow(edit);
  });
});

test.describe('Доработки 10.12.2026 (параметры оплаты), блок 2, пункт 7: дата начала обслуживания', () => {
  test('(доработки 10.12.2026, блок 2, пункт 7) «Изменить контрагента»: новая дата начала — блок «Что изменится» с начислениями за месяцы, которые ушли или добавились, и долгом; после сохранения в истории дата, причина и долг «было → стало»', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Начало');
    const name = `ОсОО «${word}»`;
    // Обслуживание с 01.01.2026, ставка 10 000 с января и галочка «Начислить и за месяцы до заведения».
    const cp = await newContractor(request, origin, { name });
    const [first] = (await feesOf(request, cp.id)).tariffs;
    const pre = await request.post(`/api/contractors/${cp.id}/tariffs`, {
      headers: { origin },
      data: {
        amount: 1_000_000,
        period: 'M',
        from: '2026-01',
        reason: 'договор с января',
        fromStart: true,
        list: false,
        version: first!.version,
      },
    });
    expect(pre.status(), await pre.text()).toBe(201);
    const before = await feesOf(request, cp.id);
    expect(before.months.find((m) => m.month === '2026-01')?.charge).toBe(1_000_000);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openList(page, isMobile, word);
    const card = await openCard(page, cp.id, name);
    await card.locator('[data-cp-more]').click();
    await page
      .getByRole('menu', { name: 'Действия' })
      .getByRole('menuitem', { name: 'Изменить' })
      .click();
    const edit = page.getByRole('dialog', { name: 'Изменить контрагента' });
    await expect(edit.locator('[data-cf-toc]')).toBeVisible({ timeout: 15_000 });
    await editSection(edit, isMobile, 3);
    const date = edit.locator('[data-cp-field="start-date"]');
    await expect(date).toHaveValue('2026-01-01');
    await expect(edit.locator('[data-cp-start-impact]')).toHaveCount(0);

    await date.fill('2026-03-01');
    const impact = edit.locator('[data-cp-start-impact] [data-fee-impact]');
    await expect(impact).toContainText(/январь 2026\s*10\s000,00\s*0,00/i);
    await expect(impact).toContainText(/февраль 2026\s*10\s000,00\s*0,00/i);
    await expect(impact).toContainText(/долг уменьшится на 20\s000\sсом/);
    await edit.locator('[data-cp-field="start-reason"]').fill('договор с марта');
    await edit.locator('[data-cp-save]').click();
    await expect(edit).toBeHidden();

    const after = await feesOf(request, cp.id);
    expect(after.months.some((m) => m.month < '2026-03' && m.charge > 0)).toBe(false);
    expect(before.debt + before.soon - (after.debt + after.soon)).toBe(2_000_000);
    await cardTab(page, card, isMobile, /История/);
    await expect(card).toContainText(
      /Дата начала обслуживания: 01\.01\.2026 → 01\.03\.2026\. Причина: договор с марта\. Долг за обслуживание: [\d\s]+сом → [\d\s]+сом/,
    );

    // Дата раньше (блок 2, пункт 7): февраль снова с начислением; досчитанное за прошедший месяц — со сроком
    // «ближайший день оплаты»: долг не красный, растёт сумма «до срока».
    await card.locator('[data-cp-more]').click();
    await page
      .getByRole('menu', { name: 'Действия' })
      .getByRole('menuitem', { name: 'Изменить' })
      .click();
    await expect(edit.locator('[data-cf-toc]')).toBeVisible({ timeout: 15_000 });
    await editSection(edit, isMobile, 3);
    await expect(date).toHaveValue('2026-03-01');
    await date.fill('2026-02-01');
    await expect(impact).toContainText(/февраль 2026\s*0,00\s*10\s000,00/i);
    await expect(impact).toContainText(/долг вырастет на 10\s000\sсом/);
    await edit.locator('[data-cp-field="start-reason"]').fill('договор с февраля');
    await edit.locator('[data-cp-save]').click();
    await expect(edit).toBeHidden();
    const back = await feesOf(request, cp.id);
    expect(back.months.find((m) => m.month === '2026-02')?.charge).toBe(1_000_000);
    expect(back.debt).toBe(after.debt);
    expect(back.soon - after.soon).toBe(1_000_000);
    await expect(card).toContainText(
      /Дата начала обслуживания: 01\.03\.2026 → 01\.02\.2026\. Причина: договор с февраля\. Долг за обслуживание: [\d\s]+сом → [\d\s]+сом/,
    );
  });
});

test.describe('Доработки 11.12.2026: отчёты месяца без обслуживания', () => {
  test('(доработки 11.12.2026, отчёты месяца без обслуживания, П1–П3) прошлый месяц с отчётом Соцфонда «К сдаче» без движения: в окне «Без обслуживания в этом месяце» блок «Отчёты этого месяца» — «Не создавать» отмечена, «Удалить уже созданные отчёты: 1» снята; с ней отчёт удалён; позапрошлый месяц со снятой «Не создавать» — отчёт остаётся «К сдаче», нет только начисления', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Отчмес');
    const cp = await newContractor(request, origin, { name: `ОсОО «${word}»`, tariffAmount: 0 });
    const month = currentMonth();
    const [m2, m1] = [shiftMonth(month, -2), shiftMonth(month, -1)];
    const tariff = await request.post(`/api/contractors/${cp.id}/tariffs`, {
      headers: { origin },
      data: { amount: 500_000, period: 'M', from: m2, reason: 'с начала', fromStart: true },
    });
    expect(tariff.status(), await tariff.text()).toBe(201);
    // Соцфонд с позапрошлого месяца: отчёты прошлых месяцев создаёт назначение (как в API-тесте блока 3).
    await assign(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'soc',
      fromMonth: `${m2}-01`,
    });
    const before = await reportsOf(request, cp.inn);
    expect(find(before, 'soc', `${m1}-01`)?.status).toBe('todo');
    expect(find(before, 'soc', `${m2}-01`)?.status).toBe('todo');

    const { tab } = await feeTab(page, origin, isMobile, word, cp.id);
    await monthAction(page, tab, m1, /Без обслуживания в этом месяце/);
    const off = page.getByRole('dialog', { name: 'Без обслуживания в этом месяце' });
    const box = off.locator('[data-fee-off-rep-box]');
    await expect(box).toContainText('Отчёты этого месяца');
    await expect(box.locator('[data-fee-off-rep]').getByRole('checkbox')).toBeChecked();
    const del = box.locator('[data-fee-off-del]');
    await expect(del).toContainText('Удалить уже созданные отчёты: 1');
    await expect(del.getByRole('checkbox')).not.toBeChecked();
    await del.getByRole('checkbox').check();
    await expect(off.locator('[data-fee-off-deleted]')).toHaveText('1');
    await off.locator('[data-fee-off-reason]').fill('не работал');
    await saveMark(page, off, cp.id, 'fee-off', 'data-fee-off-ok');
    await expect(
      page.getByRole('status').filter({ hasText: 'удалено отчётов «К сдаче»: 1' }),
    ).toBeVisible();

    await monthAction(page, tab, m2, /Без обслуживания в этом месяце/);
    const off2 = page.getByRole('dialog', { name: 'Без обслуживания в этом месяце' });
    await off2.locator('[data-fee-off-rep]').getByRole('checkbox').uncheck();
    await expect(off2.locator('[data-fee-off-del]').getByRole('checkbox')).toBeDisabled();
    await expect(off2.locator('[data-fee-off-rep-hint]')).toContainText(
      'Отчёты месяца создаются и сдаются как обычно',
    );
    await off2.locator('[data-fee-off-reason]').fill('отчёты сдаём');
    await saveMark(page, off2, cp.id, 'fee-off', 'data-fee-off-ok');

    const rows = await reportsOf(request, cp.inn);
    expect(find(rows, 'soc', `${m1}-01`)).toBeUndefined();
    expect(find(rows, 'soc', `${m2}-01`)?.status).toBe('todo');
    const fees = await feesOf(request, cp.id);
    expect(fees.months.filter((m) => [m2, m1].includes(m.month)).map((m) => m.charge)).toEqual([
      0, 0,
    ]);
  });
});
