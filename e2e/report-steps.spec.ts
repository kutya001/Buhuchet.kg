import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { search } from './admin';
import {
  DEMO_PASSWORD,
  closeWindow,
  expandCard,
  phoneSelectMode,
  signIn,
  stillElement,
} from './helpers';
import { asOwner, manualReport, newContractor, prepay, staffIds } from './reports';

// «Отчеты для сдачи» — быстрые кнопки шагов, ссылка на оплату и массовые «Не требуется» и «Сменить
// ответственного» (доработки 05.12.2026, П1, П4, П5, П9; прототип v195 `repQA`, `repQA1`, `repOpLink`,
// `repNaDlg`, `repRespDlg`; docs/deviations.md п. О-149). Отчёты — «Разовым отчётом» через API у своего
// на каждый запуск и проект (ПК и телефон) контрагента: по слову в его названии их находит общий поиск.
// Демо-организация: «Учёт оплаты налогов» и «Сдан» с суммой только после оплаты включены; владелец
// erkin, главный бухгалтер meerim, бухгалтер alisher.

type Card = {
  id: string;
  version: number;
  status: string;
  paid: number;
  responsible: { id: string } | null;
  money: {
    payments: { id: string; amount: number; cancelled: boolean }[];
    receipts: { id: string }[];
  } | null;
};

/** Слово из кириллицы, своё на каждый запуск: по нему поиск находит только отчёты этого теста. */
const uniqueWord = (prefix: string) =>
  `${prefix}${Array.from({ length: 6 }, () => 'абвгдежзиклмнопрстуф'[Math.floor(Math.random() * 20)]).join('')}`;

/** Сегодня по Бишкеку: дата поступления и оплаты не может быть позже. */
const today = () => new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);

async function cardOf(api: APIRequestContext, id: string): Promise<Card> {
  const res = await api.get(`/api/reports/${id}`, { maxRetries: 2 });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as Card;
}

/** «Сумма к уплате» через API. */
async function setAmount(api: APIRequestContext, origin: string, id: string, amount: number) {
  const res = await api.post(`/api/reports/${id}/amount`, {
    headers: { origin },
    data: { version: (await cardOf(api, id)).version, amount },
  });
  expect(res.status(), await res.text()).toBe(200);
}

/** НДС за месяцы `months` у нового контрагента со словом теста в названии. */
async function ndsReports(
  api: APIRequestContext,
  origin: string,
  prefix: string,
  months: string[],
  responsible?: string,
) {
  const word = uniqueWord(prefix);
  const cp = await newContractor(api, origin, {
    name: `ОсОО «${word}»`,
    ...(responsible ? { responsible } : {}),
  });
  const ids: string[] = [];
  for (const month of months)
    ids.push(
      await manualReport(api, origin, {
        contractorId: cp.id,
        reportTypeCode: 'nds',
        month,
        due: '2030-01-15',
      }),
    );
  return { word, ids, contractorId: cp.id };
}

/** «Все отчёты» с общим поиском по слову теста: видны ровно `count` своих отчётов. */
async function openAll(page: Page, isMobile: boolean, word: string, count: number) {
  await page.goto('/app/reports/all');
  await expect(page.locator('[data-grid]')).toBeVisible();
  const searched = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/api/reports' && url.searchParams.get('q') === word;
  });
  await search(page, isMobile, word);
  expect((await searched).status()).toBe(200);
  await expect(page.locator('[data-grid] [data-id]')).toHaveCount(count);
}

const row = (page: Page, id: string) => page.locator(`[data-grid] [data-id="${id}"]`);

/** Окно операции (оплаты или поступления) по её номеру. */
const opWindow = (page: Page, id: string) =>
  page.getByRole('dialog').filter({ has: page.locator(`[data-fin-op-window="${id}"]`) });

/** Карточка отчёта из списка: нажатие на название контрагента в строке. */
async function openCard(page: Page, id: string, word: string): Promise<Locator> {
  await row(page, id).getByText(word).first().click();
  const card = page.getByRole('dialog', { name: 'НДС' });
  await expandCard(card.locator(`[data-report-card="${id}"]`));
  return card;
}

/** «Действия» карточки → пункт меню. */
async function cardAction(page: Page, card: Locator, name: string) {
  await card.locator('[data-report-more]').click();
  const menu = page.getByRole('menu', { name: 'Действия' });
  await stillElement(menu);
  await menu.getByRole('menuitem', { name }).click();
}

/** Галочки у строк (на телефоне — после «Выбрать несколько») и кнопка панели «Выбрано: N». */
async function bulkRun(page: Page, ids: string[], action: string) {
  await phoneSelectMode(page);
  for (const id of ids)
    await row(page, id)
      .getByRole('checkbox', { name: /Выбрать/ })
      .check();
  await page.locator('[data-grid-bulk]').getByRole('button', { name: action }).click();
}

test.describe('Доработки 05.12.2026: шаги отчёта в списке и массовые действия', () => {
  test('(доработки 05.12.2026, П1, П4) быстрые кнопки списка: у неоплаченного НДС — «Принять» и «Оплатить» (на телефоне справа — первая, «Принять»), «Сдать» нет; у оплаченного — «Сдать», сумма «Оплачено» ссылкой открывает операцию оплаты; кнопка открывает окно шага, а не карточку', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const { word, ids } = await ndsReports(request, origin, 'Шаги', ['2026-09-01', '2026-08-01']);
    const [unpaid, paid] = ids as [string, string];
    await setAmount(request, origin, unpaid, 500_000);
    await prepay(request, origin, paid, 500_000);
    const payId = (await cardOf(request, paid)).money?.payments[0]?.id;
    expect(payId).toBeTruthy();

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openAll(page, isMobile, word, 2);
    const qa = (id: string, action: string) =>
      row(page, id).locator(`[data-report-qa="${action}"]`);
    const card = page.getByRole('dialog', { name: 'НДС' });
    const submit = page.getByRole('dialog', { name: 'Отметить отчёт сданным' });

    if (isMobile) {
      // Короткая карточка телефона (прототип v195 `repQA1`): справа — одна кнопка, первый шаг, который
      // можно сделать сейчас.
      await expect(row(page, unpaid).locator('[data-card-right] [data-report-qa]')).toHaveCount(1);
      await expect(
        row(page, unpaid).locator('[data-card-right] [data-report-qa="receive"]'),
      ).toHaveText('Принять');
      await expect(row(page, paid).locator('[data-card-right] [data-report-qa]')).toHaveCount(1);
      await row(page, paid).locator('[data-card-right] [data-report-qa="submit"]').click();
      await expect(submit).toBeVisible();
      await expect(card).toHaveCount(0);
      // Шторка въезжает снизу: нажатие посреди анимации промахивается (docs/typical-mistakes.md № 34).
      await stillElement(submit);
      await submit.locator('[data-report-ok]').click();
      await expect(submit).toBeHidden();
      await expect.poll(async () => (await cardOf(request, paid)).status).toBe('submitted');
      return;
    }

    // ПК: «Принять» — в «Получено», «Оплатить» — в «Оплачено»; «Сдать» до оплаты нет.
    await expect(qa(unpaid, 'receive')).toHaveText('Принять');
    await expect(qa(unpaid, 'pay')).toHaveText('Оплатить');
    await expect(qa(unpaid, 'submit')).toHaveCount(0);
    await expect(qa(paid, 'submit')).toHaveText('Сдать');
    await expect(qa(paid, 'receive')).toHaveCount(0);
    await expect(qa(paid, 'pay')).toHaveCount(0);

    // Сумма «Оплачено» ссылкой (прототип `repOpLink`): одна операция — сразу её окно.
    await row(page, paid).locator('[data-report-ops="pay"]').click();
    const op = page.getByRole('dialog', { name: /^Оплата контрагентом напрямую 5\s000\sсом$/ });
    await expect(op.locator(`[data-fin-op-window="${payId}"]`)).toBeVisible();
    await expect(card).toHaveCount(0);
    await closeWindow(op);

    // «Принять» в строке — окно поступления с этим отчётом и остатком 5 000 сом.
    await qa(unpaid, 'receive').click();
    const receipt = page.getByRole('dialog', { name: 'Поступление от контрагента' });
    await expect(receipt.locator(`[data-receipt-row="${unpaid}"]`)).toHaveValue(/^5\s000$/);
    await expect(card).toHaveCount(0);
    await closeWindow(receipt);

    // «Оплатить» в строке — окно оплаты; в уведомлении «Оплата отмечена» — «Открыть оплату»; после
    // оплаты в строке «Сдать».
    await qa(unpaid, 'pay').click();
    const pay = page.getByRole('dialog', { name: 'Оплата налога в бюджет' });
    await expect(pay.locator('[data-payment-self] input')).toBeChecked();
    await expect(card).toHaveCount(0);
    await pay.locator('[data-payment-amount]').fill('5 000');
    await pay.locator('[data-money-ok]').click();
    await expect(pay).toBeHidden();
    await page
      .getByRole('status')
      .filter({ hasText: 'Оплата контрагентом напрямую отмечена' })
      .getByRole('button', { name: 'Открыть оплату' })
      .click();
    const unpaidPay = (await cardOf(request, unpaid)).money?.payments[0]?.id;
    expect(unpaidPay).toBeTruthy();
    const opened = opWindow(page, unpaidPay!);
    await expect(opened).toBeVisible();
    await closeWindow(opened);
    await expect(qa(unpaid, 'pay')).toHaveCount(0);
    await expect(qa(unpaid, 'submit')).toHaveText('Сдать');
    await qa(unpaid, 'submit').click();
    await expect(submit).toBeVisible();
    await submit.locator('[data-report-ok]').click();
    await expect(submit).toBeHidden();
    await expect.poll(async () => (await cardOf(request, unpaid)).status).toBe('submitted');
  });

  test('(доработки 05.12.2026, П1, П2) карточка отчёта: «Получено» с одним поступлением открывает его окно; «Оплачено» с двумя оплатами — меню «дата · сумма» и блок «Оплаты по отчёту · 2»; «Отменить последнюю оплату» и «Снять «Не требуется»» — в «Действиях»; после «Удалить» в окне оплаты карточка и строка сразу без неё', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const { word, ids, contractorId } = await ndsReports(request, origin, 'Оплаты', [
      '2026-09-01',
      '2026-08-01',
    ]);
    const [nds, off] = ids as [string, string];
    // НДС 5 000 сом: контрагент перевёл 5 000 сом под этот отчёт; оплачено двумя частями — 2 000 и
    // 3 000 сом («Частичная оплата налога» в демо-организации выключена: первая часть — полная оплата
    // суммы 2 000 сом, потом сумма снова 5 000 сом, п. О-148).
    await setAmount(request, origin, nds, 500_000);
    const received = await request.post(`/api/contractors/${contractorId}/receipts`, {
      headers: { origin },
      data: { total: 500_000, date: today(), rows: [{ reportId: nds, amount: 500_000 }] },
    });
    expect(received.status(), await received.text()).toBe(201);
    await prepay(request, origin, nds, 500_000, 200_000);
    const second = await request.post(`/api/reports/${nds}/payments`, {
      headers: { origin },
      data: {
        version: (await cardOf(request, nds)).version,
        amount: 300_000,
        date: today(),
        self: true,
      },
    });
    expect(second.status(), await second.text()).toBe(200);
    const money = (await cardOf(request, nds)).money;
    const inId = money?.receipts[0]?.id;
    const firstPay = money?.payments.find((p) => p.amount === 200_000)?.id;
    const lastPay = money?.payments.find((p) => p.amount === 300_000)?.id;
    expect(money?.receipts).toHaveLength(1);
    expect(inId && firstPay && lastPay).toBeTruthy();
    const na = await request.post(`/api/reports/${off}/not-required`, {
      headers: { origin },
      data: { version: (await cardOf(request, off)).version },
    });
    expect(na.status(), await na.text()).toBe(200);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openAll(page, isMobile, word, 2);
    const card = await openCard(page, nds, word);

    // Две оплаты — блок «Оплаты по отчёту · 2» под строкой состояния (прототип v195 `repOpsBox`).
    const box = card.locator('[data-report-ops-box]');
    await expect(box).toContainText('Оплаты по отчёту · 2');
    await expect(box.locator('[data-mini-row]')).toHaveCount(2);

    // «Получено»: одно поступление — сразу его окно (прототип `repOpLink`).
    await card.locator('[data-report-ops="in"]').click();
    const receipt = opWindow(page, inId!);
    await expect(receipt).toBeVisible();
    await closeWindow(receipt);

    // «Оплачено»: две оплаты — меню «дата · сумма», пункт открывает окно своей оплаты.
    const paid = card.locator('[data-report-ops="pay"]');
    await expect(paid).toHaveAttribute('aria-haspopup', 'menu');
    await paid.click();
    const menu = page.getByRole('menu', { name: 'Оплаты по отчёту' });
    await stillElement(menu);
    await expect(menu.getByRole('menuitem')).toHaveCount(2);
    await menu.getByRole('menuitem', { name: /3\s000\sсом · контрагент сам$/ }).click();
    const last = opWindow(page, lastPay!);
    await expect(last).toBeVisible();
    await closeWindow(last);

    // «Действия» → «Отменить последнюю оплату»: остаётся одна оплата — блока нет, ссылка без меню.
    await cardAction(page, card, 'Отменить последнюю оплату');
    const cancel = page.getByRole('dialog', { name: 'Отменить запись об оплате' });
    await stillElement(cancel);
    await cancel.getByRole('textbox').fill('Оплату 3 000 сом ввели по ошибке');
    await cancel.locator('[data-rollback-ok]').click();
    await expect(cancel).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: 'Оплата отменена' })).toBeVisible();
    await expect
      .poll(
        async () => (await cardOf(request, nds)).money?.payments.filter((p) => !p.cancelled).length,
      )
      .toBe(1);
    await expect(box).toHaveCount(0);
    await expect(paid).not.toHaveAttribute('aria-haspopup', 'menu');

    // Окно оставшейся оплаты из плитки → «Удалить»: карточка и строка сразу без оплаты — ссылки нет,
    // в плитке снова «Оплатить» (П1: после «Изменить» или «Удалить» в окне операции).
    await paid.click();
    const first = opWindow(page, firstPay!);
    await expect(first).toBeVisible();
    await first.locator('[data-fin-more]').click();
    const opMenu = page.getByRole('menu', { name: 'Действия' });
    await stillElement(opMenu);
    await opMenu.getByRole('menuitem', { name: 'Удалить', exact: true }).click();
    const del = page.getByRole('dialog', { name: 'Удалить операцию?' });
    await stillElement(del);
    await del.locator('[data-fin-reason]').fill('Оплата 2 000 сом — дубль');
    await del.getByRole('button', { name: 'Удалить', exact: true }).click();
    await expect(del).toBeHidden();
    await expect(first).toContainText('Удалена');
    await closeWindow(first);
    await expect.poll(async () => (await cardOf(request, nds)).paid).toBe(0);
    await expect(paid).toHaveCount(0);
    await expect(card.locator('[data-report-button="pay"]')).toBeEnabled();
    if (!isMobile)
      await expect(row(page, nds).locator('[data-report-qa="pay"]')).toHaveText('Оплатить');
    await closeWindow(card);

    // «Действия» → «Снять «Не требуется»»: отчёт снова ждёт сдачи.
    const offCard = await openCard(page, off, word);
    await cardAction(page, offCard, 'Снять «Не требуется»');
    const back = page.getByRole('dialog', { name: /^Откатить: «Не требуется» → / });
    await stillElement(back);
    await back.getByRole('textbox').fill('Отчёт всё-таки нужно сдать');
    await back.locator('[data-rollback-ok]').click();
    await expect(back).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: 'Откат выполнен' })).toBeVisible();
    await expect.poll(async () => (await cardOf(request, off)).status).not.toBe('not_required');
  });

  test('(доработки 05.12.2026, П5) массово «Не требуется»: уже «Не требуется» в окне пропускается с причиной, остальные отмечаются — «Не требуется: 2 отчёта; пропущено: 1»', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const { word, ids } = await ndsReports(request, origin, 'Ненужные', [
      '2026-09-01',
      '2026-08-01',
      '2026-07-01',
    ]);
    const [first, second, already] = ids as [string, string, string];
    const off = await request.post(`/api/reports/${already}/not-required`, {
      headers: { origin },
      data: { version: (await cardOf(request, already)).version },
    });
    expect(off.status(), await off.text()).toBe(200);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openAll(page, isMobile, word, 3);
    await bulkRun(page, [first, second, already], 'Не требуется');
    const dialog = page.getByRole('dialog', { name: 'Отметить «Не требуется»: 2 отчёта?' });
    await stillElement(dialog);
    await expect(dialog.locator('[data-report-bulk="na"]')).toContainText(
      'Отчёты не нужно сдавать за эти периоды.',
    );
    const skipped = dialog.locator('[data-report-bulk-skipped]');
    await expect(skipped).toContainText('Пропускаются · 1');
    await expect(skipped.locator('li')).toHaveCount(1);
    await expect(skipped.locator('li')).toContainText('— уже «Не требуется»');
    await dialog.locator('[data-report-ok]').click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: 'Не требуется: 2 отчёта; пропущено: 1' }),
    ).toBeVisible();
    for (const id of [first, second])
      expect((await cardOf(request, id)).status).toBe('not_required');
  });

  test('(доработки 05.12.2026, П9) массово «Сменить ответственного»: отчёт, у которого уже этот сотрудник, — в «пропущено»: «Ответственный изменён: 1 отчёт; пропущено: 1»', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const staff = await staffIds(request);
    const { word, ids } = await ndsReports(
      request,
      origin,
      'Передача',
      ['2026-09-01', '2026-08-01'],
      staff.alisher,
    );
    const [moved, same] = ids as [string, string];
    expect((await cardOf(request, moved)).responsible?.id).toBe(staff.alisher);
    const pre = await request.post('/api/reports/responsible', {
      headers: { origin },
      data: {
        items: [{ id: same, version: (await cardOf(request, same)).version }],
        responsibleEmployeeId: staff.meerim,
      },
    });
    expect(pre.status(), await pre.text()).toBe(200);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openAll(page, isMobile, word, 2);
    await bulkRun(page, [moved, same], 'Сменить ответственного');
    const dialog = page.getByRole('dialog', { name: 'Ответственный для 2 отчётов' });
    await stillElement(dialog);
    // Ответственные у выбранных разные — сотрудник не выбран.
    const pick = dialog.locator('[data-report-bulk-emp]');
    await expect(pick).toHaveValue('');
    await pick.selectOption(staff.meerim!);
    await dialog.locator('[data-report-ok]').click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: 'Ответственный изменён: 1 отчёт; пропущено: 1' }),
    ).toBeVisible();
    for (const id of [moved, same])
      expect((await cardOf(request, id)).responsible?.id).toBe(staff.meerim);
  });

  test('(аудит 06.12, Н-16) массово «Сменить ответственного»: список сотрудников не загрузился — «Повторить» загружает его, и смену можно сделать без перезагрузки страницы', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const staff = await staffIds(request);
    const { word, ids } = await ndsReports(
      request,
      origin,
      'Повтор',
      ['2026-07-01'],
      staff.alisher,
    );
    const [only] = ids as [string];

    // Список сотрудников отвечает ошибкой (и на повтор запроса) — до открытия страницы: доска списка
    // загружает его сразу, и окно иначе взяло бы ответ из кеша (typical-mistakes № 107).
    const options = '**/api/assignments/responsible-options';
    await page.route(options, (r) => r.fulfill({ status: 500, body: '{}' }));
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openAll(page, isMobile, word, 1);
    await bulkRun(page, [only], 'Сменить ответственного');
    const dialog = page.getByRole('dialog', { name: 'Ответственный для 1 отчёта' });
    await stillElement(dialog);
    const retry = dialog.locator('[data-report-bulk-retry]');
    await expect(retry).toBeVisible();
    // Окно само повторяет запрос (TanStack, через 1 с): снимать перехват — только когда повтор закончен.
    await expect(retry).toBeEnabled();
    await page.unroute(options);
    const loaded = page.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/assignments/responsible-options',
    );
    await retry.click();
    expect((await loaded).status()).toBe(200);
    await expect(retry).toBeHidden();
    await dialog.locator('[data-report-bulk-emp]').selectOption(staff.meerim!);
    await dialog.locator('[data-report-ok]').click();
    await expect(dialog).toBeHidden();
    expect((await cardOf(request, only)).responsible?.id).toBe(staff.meerim);
  });
});

test.describe('Аудит 06.12, этап 1: отчёты с деньгами, уплата без суммы, ожидание кнопок', () => {
  test('(аудит 06.12, Н-8, ТЗ П4) «Не требуется» у отчёта с оплатой: одиночное спрашивает «У отчёта есть оплата … Продолжить?» и после «Продолжить» оплату не трогает, массовое пропускает его с причиной «есть оплата»', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const { word, ids } = await ndsReports(request, origin, 'Соплатой', [
      '2026-09-01',
      '2026-08-01',
    ]);
    const [paid, free] = ids as [string, string];
    await prepay(request, origin, paid, 100_000);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openAll(page, isMobile, word, 2);
    await test.step('одиночное: вопрос с суммой оплаты и «Продолжить»; «Отмена» ничего не меняет', async () => {
      await row(page, paid).locator('[data-row-menu]').click();
      const menu = page.getByRole('menu', { name: 'Действия' });
      await stillElement(menu);
      await menu.getByRole('menuitem', { name: 'Не требуется' }).click();
      const ask = page.getByRole('dialog', { name: 'Отметить «Не требуется»?' });
      await stillElement(ask);
      await expect(ask).toContainText(
        /У отчёта есть оплата 1\s000\sсом\. Деньги останутся свободным остатком\. Продолжить\?/,
      );
      await expect(ask.getByRole('button', { name: 'Продолжить' })).toBeVisible();
      await ask.getByRole('button', { name: 'Отмена' }).click();
      await expect(ask).toBeHidden();
      expect((await cardOf(request, paid)).status).not.toBe('not_required');
    });
    await test.step('массовое: отчёт с оплатой — «Пропускаются · 1» с причиной «есть оплата»', async () => {
      await bulkRun(page, [paid, free], 'Не требуется');
      const dialog = page.getByRole('dialog', { name: 'Отметить «Не требуется»: 1 отчёт?' });
      await stillElement(dialog);
      const skipped = dialog.locator('[data-report-bulk-skipped]');
      await expect(skipped.locator('li')).toHaveCount(1);
      await expect(skipped.locator('li')).toContainText('— есть оплата');
      await dialog.locator('[data-report-ok]').click();
      await expect(dialog).toBeHidden();
      await expect(
        page.getByRole('status').filter({ hasText: 'Не требуется: 1 отчёт; пропущено: 1' }),
      ).toBeVisible();
      expect((await cardOf(request, free)).status).toBe('not_required');
      expect((await cardOf(request, paid)).status).not.toBe('not_required');
    });
    await test.step('одиночное «Продолжить»: «Не требуется», оплата остаётся у отчёта', async () => {
      await row(page, paid).locator('[data-row-menu]').click();
      const menu = page.getByRole('menu', { name: 'Действия' });
      await stillElement(menu);
      await menu.getByRole('menuitem', { name: 'Не требуется' }).click();
      const ask = page.getByRole('dialog', { name: 'Отметить «Не требуется»?' });
      await stillElement(ask);
      await ask.getByRole('button', { name: 'Продолжить' }).click();
      await expect(ask).toBeHidden();
      await expect.poll(async () => (await cardOf(request, paid)).status).toBe('not_required');
      expect(((await cardOf(request, paid)) as Card & { paid: number }).paid).toBe(100_000);
    });
  });

  test('(аудит 06.12, Н-10, ТЗ П6) «Сумма к уплате» меньше оплаченного — предупреждение «Уже оплачено …, излишек станет переплатой», сохранить можно', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const { word, ids } = await ndsReports(request, origin, 'Переплата', ['2026-09-01']);
    const [id] = ids as [string];
    await prepay(request, origin, id, 100_000);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openAll(page, isMobile, word, 1);
    await row(page, id).locator('[data-row-menu]').click();
    const menu = page.getByRole('menu', { name: 'Действия' });
    await stillElement(menu);
    await menu.getByRole('menuitem', { name: 'Указать сумму' }).click();
    const dialog = page.getByRole('dialog', { name: 'Сумма к уплате' });
    await stillElement(dialog);
    const over = dialog.locator('[data-report-amount-over]');
    await expect(over).toHaveCount(0);
    await dialog.locator('[data-report-amount]').fill('600');
    await expect(over).toHaveText(/Уже оплачено 1\s000\sсом, излишек станет переплатой/);
    await dialog.locator('[data-report-amount]').fill('1 200');
    await expect(over).toHaveCount(0);
    await dialog.locator('[data-report-amount]').fill('600');
    await dialog.locator('[data-report-ok]').click();
    await expect(dialog).toBeHidden();
    const card = (await cardOf(request, id)) as Card & { amount: number | null };
    expect(card.amount).toBe(60_000);
  });

  test('(аудит 06.12, Н-9, ТЗ П5) «Уплата» без суммы после срока оплаты — «Оплата просрочена» в строке списка, на телефоне — красный срок оплаты', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Безсуммы');
    const cp = await newContractor(request, origin, { name: `ОсОО «${word}»` });
    const id = await manualReport(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'pat',
      month: '2026-02-01',
      due: '2026-03-16',
    });
    const card = (await cardOf(request, id)) as Card & {
      amount: number | null;
      payDue: string | null;
      payOverdue: boolean;
    };
    expect(card.amount).toBeNull();
    expect(card.payDue! < today()).toBe(true);
    expect(card.payOverdue).toBe(true);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openAll(page, isMobile, word, 1);
    // ПК — значок «Просрочено» в «Оплачено в бюджет»; телефон — красный срок оплаты на короткой карточке
    // (прототип v196 `mcard`: у «только оплаты» срок — оплаты, красный при `payOverdue`).
    await expect(
      row(page, id)
        .locator(isMobile ? '[data-short-due="overdue"]' : '[data-pay-overdue]')
        .first(),
    ).toBeVisible();
  });

  test('(аудит 06.12, Н-14) быстрая кнопка строки ждёт ответа: недоступна и со значком ожидания, потом открывает окно', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    // На телефоне — та же кнопка (`QuickButton`) в короткой карточке строки.
    test.skip(isMobile, 'та же кнопка, что на ПК');
    const origin = await asOwner(request, baseURL);
    const { word, ids } = await ndsReports(request, origin, 'Ожидание', ['2026-09-01']);
    const [id] = ids as [string];

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openAll(page, isMobile, word, 1);
    // Карточку для окна «Сумма к уплате» сервер «держит», пока тест не отпустит.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**/api/reports/${id}`, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await held;
      await route.fallback();
    });
    const button = row(page, id).locator('[data-report-qa="amount"]');
    await button.click();
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute('data-busy', '');
    release();
    const dialog = page.getByRole('dialog', { name: 'Сумма к уплате' });
    await expect(dialog).toBeVisible();
    await page.unroute(`**/api/reports/${id}`);
    await closeWindow(dialog);
    await expect(button).toBeEnabled();
    await expect(button).not.toHaveAttribute('data-busy', '');
  });
});
