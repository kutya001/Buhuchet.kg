import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { search } from './admin';
import { cardTab, DEMO_PASSWORD, expandCard, openCardFold, signIn } from './helpers';
import { asOwner, manualReport, newContractor } from './reports';

// «Отчеты для сдачи»: деньги по отчётам — поступления и оплата налога (задача 2.19, #75) через
// настоящий сайт. Отчёты — «Разовым отчётом» через API у своего на каждый запуск и проект (ПК и телефон)
// контрагента демо-организации: в ней включены «Учёт оплаты налогов» и «Сдача отчёта только после
// оплаты», сдача требует подтверждения. Владелец erkin; ответственный новых контрагентов — главный
// бухгалтер meerim (деньги контрагента — на его счёте).

type Card = {
  id: string;
  version: number;
  status: string;
  amount: number | null;
  received: number;
  paid: number;
  selfPaid: number;
};

type Balance = { received: number; paid: number; selfPaid: number; available: number };

/** Слово из кириллицы, своё на каждый запуск: по нему поиск находит только отчёты этого теста. */
const uniqueWord = (prefix: string) =>
  `${prefix}${Array.from({ length: 6 }, () => 'абвгдежзиклмнопрстуф'[Math.floor(Math.random() * 20)]).join('')}`;

/** Сегодня по Бишкеку. */
const today = () => new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);

/** Сумма на экране: «5 000 сом» с неразрывными пробелами. */
const som = (text: string) => new RegExp(text.replace(/ /g, '\\s'));
/** Отказ окна оплаты, когда «Частичная оплата налога» выключена (прототип v195, `PARTPAY_ERR`). */
const PARTIAL_OFF = 'Оплатите всю сумму: частичная оплата выключена в учётной политике';

async function cardOf(api: APIRequestContext, id: string): Promise<Card> {
  const res = await api.get(`/api/reports/${id}`, { maxRetries: 2 });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as Card;
}

/** «Баланс по контрагенту»: получено, оплачено, доступно. */
async function balanceOf(api: APIRequestContext, contractorId: string): Promise<Balance> {
  const res = await api.get(`/api/contractors/${contractorId}/money`);
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { balance: Balance }).balance;
}

/** «Указать сумму» через API. */
async function setAmount(api: APIRequestContext, origin: string, id: string, amount: number) {
  const res = await api.post(`/api/reports/${id}/amount`, {
    headers: { origin },
    data: { version: (await cardOf(api, id)).version, amount },
  });
  expect(res.status(), await res.text()).toBe(200);
}

/** «Поступление от контрагента» через API: общая сумма и детализация по отчётам (без неё — аванс). */
async function receive(
  api: APIRequestContext,
  origin: string,
  contractorId: string,
  total: number,
  rows: { reportId: string; amount: number }[] = [],
) {
  const res = await api.post(`/api/contractors/${contractorId}/receipts`, {
    headers: { origin },
    data: { total, date: today(), rows },
  });
  expect(res.status(), await res.text()).toBe(201);
}

/** «Отчеты для сдачи» → «Все» с общим поиском по слову теста. */
async function openList(page: Page, isMobile: boolean, word: string) {
  await page.goto('/app/reports/all');
  await expect(page.locator('[data-grid]')).toBeVisible();
  await search(page, isMobile, word);
}

const row = (page: Page, id: string) => page.locator(`[data-grid] [data-id="${id}"]`);

/** Маленький PDF: файл контрагента и платёжное поручение. */
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

/** Файл контрагента, загруженный вручную, — для «Из файлов контрагента»: начать, положить, закончить. */
async function contractorFile(
  api: APIRequestContext,
  origin: string,
  contractorId: string,
  name: string,
) {
  const start = await api.post('/api/files/uploads', {
    headers: { origin },
    data: { name, size: PDF.length, source: { kind: 'manual', id: null }, contractorId },
  });
  expect(start.status(), await start.text()).toBe(201);
  const ticket = (await start.json()) as {
    id: string;
    upload: { url: string; headers: Record<string, string> };
  };
  const put = await api.put(ticket.upload.url, { headers: ticket.upload.headers, data: PDF });
  expect(put.status(), await put.text()).toBe(200);
  const done = await api.post(`/api/files/${ticket.id}/complete`, { headers: { origin } });
  expect(done.status(), await done.text()).toBe(200);
}

/** Оплаты отчёта из карточки: сумма и файл «Платёжное поручение». */
async function paymentsOf(api: APIRequestContext, id: string) {
  const res = await api.get(`/api/reports/${id}`, { maxRetries: 2 });
  expect(res.status(), await res.text()).toBe(200);
  const card = (await res.json()) as {
    money: { payments: { amount: number; file: { name: string } | null }[] } | null;
  };
  return card.money?.payments.map((p) => ({ amount: p.amount, file: p.file?.name ?? null })) ?? [];
}

/** «Файл при оплате налога: обязательно требовать» контрагента. */
async function needPayFile(api: APIRequestContext, id: string): Promise<boolean> {
  const res = await api.get(`/api/contractors/${id}`, { maxRetries: 2 });
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { needPayFile: boolean }).needPayFile;
}

/** Включить «Файл при оплате налога: обязательно требовать» через API («Настройки оплаты»). */
async function requirePayFile(api: APIRequestContext, origin: string, id: string) {
  const got = await api.get(`/api/contractors/${id}/money`, { maxRetries: 2 });
  expect(got.status(), await got.text()).toBe(200);
  const { version } = ((await got.json()) as { contractor: { version: number } }).contractor;
  const res = await api.patch(`/api/contractors/${id}/money-settings`, {
    headers: { origin },
    data: { version, needPayFile: true },
  });
  expect(res.status(), await res.text()).toBe(200);
}

/** Касание строки или плитки открывает карточку отчёта (окно с названием вида). */
async function openCard(page: Page, id: string, text: string, typeName: string): Promise<Locator> {
  await expect(row(page, id)).toHaveCount(1);
  await row(page, id).getByText(text).first().click();
  const card = page.getByRole('dialog', { name: typeName });
  // Под шапкой — строка состояния; «Подробности» и «История» раскрываются (прототип v134). Шкалы в
  // карточке нет: шаги — кнопками в строке и плитках сумм (прототип v195, docs/deviations.md п. О-149).
  await expandCard(card.locator(`[data-report-card="${id}"]`));
  return card;
}

/** Ячейка блока сумм карточки по подписи («К уплате», «Получено», «Оплачено», «Осталось»). */
const sum = (card: Locator, label: string) =>
  card.locator('[data-report-sums] > div').filter({ hasText: label });

/** Текст ячейки столбца `key` в строке таблицы (по порядку заголовков). */
const cellText = (page: Page, id: string, key: string) =>
  page.locator('[data-grid]').evaluate(
    (el, [rowId, col]) => {
      const heads = Array.from(el.querySelectorAll('thead tr:first-child th'));
      const i = heads.findIndex((th) => th.getAttribute('data-column') === col);
      const r = el.querySelector(`tbody tr[data-id="${rowId}"]`);
      return i < 0 || !r ? null : (r.children[i]?.textContent ?? null);
    },
    [id, key] as const,
  );

test.describe('Этап 2: деньги по отчётам — поступления и оплата налога', () => {
  test('(п. 69) суммы идут столбцами «К уплате», «Получено от контрагента», «Оплачено в бюджет»; у НДС с суммой 5 000 сом без оплаты «Сдать» в строке под заголовком неактивна с причиной «Сначала оплатите налог…»; частичная оплата 3 000 сом не сохраняется («Оплатите всю сумму…»: в демо-организации она выключена), после оплаты 5 000 сом отчёт отмечается «Сдан»; статистический отчёт отмечается «Сдан» сразу', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Оплата');
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name });
    const report = (reportTypeCode: string) =>
      manualReport(request, origin, {
        contractorId: cp.id,
        reportTypeCode,
        month: '2026-09-01',
        due: '2030-01-15',
      });
    const nds = await report('nds');
    const t1 = await report('t1m');
    await setAmount(request, origin, nds, 500_000);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openList(page, isMobile, word);
    await expect(page.locator('[data-grid] [data-id]')).toHaveCount(2);
    if (isMobile) {
      // На плитке суммы — одной строкой в том же порядке.
      const line = row(page, nds).locator('[data-tile-line]');
      await expect(line).toContainText(/К уплате\s*5\s000.*Получено\s*0.*Оплачено\s*0/);
    } else {
      const heads = await page
        .locator('[data-grid] thead tr:first-child th')
        .evaluateAll((ths) => ths.map((th) => th.getAttribute('data-column')));
      const at = (key: string) => heads.indexOf(key);
      expect(at('amount')).toBeGreaterThan(-1);
      expect(at('received')).toBe(at('amount') + 1);
      expect(at('paid')).toBe(at('amount') + 2);
      const grid = page.locator('[data-grid]');
      await expect(grid.locator('th[data-column="amount"]')).toContainText('К уплате');
      await expect(grid.locator('th[data-column="received"]')).toContainText(
        'Получено от контрагента',
      );
      await expect(grid.locator('th[data-column="paid"]')).toContainText('Оплачено в бюджет');
      expect(await cellText(page, nds, 'amount')).toMatch(/5\s000/);
      // До оплаты в ячейке перед суммой — быстрая «Оплатить» (прототип v195 `repQA(r,'pay')`).
      expect(await cellText(page, nds, 'paid')).toMatch(/^Оплатить0,00/);
    }

    const card = await openCard(page, nds, name, 'НДС');
    const why = som('Сначала оплатите налог: к уплате 5 000 сом, оплачено 0 сом');
    // Сдача закрыта оплатой (прототип v195): «Сдать» в строке состояния неактивна с причиной подсказкой,
    // «Оплатить» — в плитке «Оплачено»; под плитками — «осталось …» с правилом под «?».
    const submitButton = card.locator('[data-report-button="submit"]');
    await expect(submitButton).toBeDisabled();
    await expect(submitButton).toHaveAttribute('title', why);
    await expect(sum(card, 'Оплачено').locator('[data-report-button="pay"]')).toBeEnabled();
    await expect(card.locator('[data-pay-first]')).toContainText(
      som('Сначала оплатите налог: осталось 5 000 сом'),
    );

    // «Отметить оплаченным»: денег контрагента нет — «Оплатил контрагент сам» уже включён.
    await card.locator('[data-report-button="pay"]').click();
    const pay = page.getByRole('dialog', { name: 'Оплата налога в бюджет' });
    await expect(pay.locator('[data-payment-self] input')).toBeChecked();
    // «Частичная оплата налога» в демо-организации выключена (прототип v195, docs/deviations.md п. О-148):
    // меньше остатка не сохраняется.
    await pay.locator('[data-payment-amount]').fill('3 000');
    await pay.locator('[data-money-ok]').click();
    await expect(pay.getByText(PARTIAL_OFF)).toBeVisible();
    expect((await cardOf(request, nds)).paid).toBe(0);
    await pay.locator('[data-payment-amount]').fill('5 000');
    await pay.locator('[data-money-ok]').click();
    await expect(pay).toBeHidden();
    await expect(sum(card, 'Оплачено')).toContainText(som('5 000 сом'));
    expect((await cardOf(request, nds)).paid).toBe(500_000);

    // Налог оплачен — «Сдан» можно поставить.
    await expect(card.locator('[data-report-button="submit"]')).toBeEnabled();
    await card.locator('[data-report-button="submit"]').click();
    const submit = page.getByRole('dialog', { name: 'Отметить отчёт сданным' });
    await expect(submit.locator('[data-report-amount]')).toHaveValue(/^5\s000$/);
    await submit.locator('[data-report-ok]').click();
    await expect(submit).toBeHidden();
    expect((await cardOf(request, nds)).status).toBe('submitted');
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();

    // Статистический отчёт: платить нечего — «Сдан» сразу.
    const stat = await openCard(page, t1, name, 'Форма 1-Т — отчёт по труду, месячный');
    await expect(stat.locator('[data-report-sums]')).toHaveCount(0);
    await expect(stat.locator('[data-report-button="submit"]')).toBeEnabled();
    await stat.locator('[data-report-button="submit"]').click();
    const dialog = page.getByRole('dialog', { name: 'Отметить отчёт сданным' });
    await dialog.locator('[data-report-ok]').click();
    await expect(dialog).toBeHidden();
    expect((await cardOf(request, t1)).status).toBe('submitted');
  });

  test('(п. 72, ТЗ ред. 282) у ЕН за III кв. 2026 ещё нет суммы: в плитке «К уплате» — «Указать сумму», «Сдать» неактивна с причиной «Сначала укажите сумму к уплате»; ввели 4 000 сом — сумма сохранена, отчёт не отмечен «Сдан», дальше — «Оплатить»', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Квартал');
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name });
    const en = await manualReport(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'enq',
      month: '2026-07-01',
      due: '2030-01-15',
    });

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openList(page, isMobile, word);
    const card = await openCard(page, en, name, 'Единый налог, квартальный');
    const why = 'Сначала укажите сумму к уплате';
    // Без суммы «Сдан» не ставится (прототип v190): «Указать сумму» — в плитке «К уплате», «Сдать» в
    // строке состояния неактивна с причиной, строки «осталось …» нет (прототип v195).
    await expect(card.locator('[data-pay-first]')).toHaveCount(0);
    await expect(sum(card, 'К уплате').locator('[data-report-button="amount"]')).toHaveText(
      'Указать сумму',
    );
    const submitButton = card.locator('[data-report-button="submit"]');
    await expect(submitButton).toBeDisabled();
    await expect(submitButton).toHaveAttribute('title', why);
    // «Отметить сданным» в «Действиях» карточки нет: шаги — кнопками (прототип v195 `RL_DUP`).
    await card.locator('[data-report-more]').click();
    const menu = page.getByRole('menu', { name: 'Действия' });
    await expect(menu.getByRole('menuitem', { name: /^Отметить сданным/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    await card.locator('[data-report-button="amount"]').click();
    const dialog = page.getByRole('dialog', { name: 'Сумма к уплате' });
    await dialog.locator('[data-report-amount]').fill('4 000');
    await dialog.locator('[data-report-ok]').click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: 'Сумма сохранена' })).toBeVisible();

    expect(await cardOf(request, en)).toMatchObject({ status: 'todo', amount: 400_000 });
    await expect(sum(card, 'К уплате')).toContainText(som('4 000 сом'));
    // Сумма есть, оплаты нет — следующий шаг «Оплатить», «Сдан» — после оплаты.
    await expect(submitButton).toBeDisabled();
    await expect(card.locator('[data-report-button="pay"]')).toBeEnabled();
    await expect(card.locator('[data-pay-first]')).toContainText(
      som('Сначала оплатите налог: осталось 4 000 сом'),
    );
    await expect(
      card
        .getByRole('list', { name: 'Изменения' })
        .locator('[data-timeline-item]')
        .filter({ hasText: som('Сумма к уплате: не указана → 4 000 сом') }),
    ).toHaveCount(1);
  });

  test('(п. 73) у контрагента на налоги 1 000 сом, а к уплате 5 000 сом: в окне «Отметить оплаченным» «Оплатил контрагент сам» уже включён; после сохранения «Оплачено в бюджет» — 5 000 сом, а «Получено от контрагента» и остаток контрагента не изменились', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Напрямую');
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name });
    const nds = await manualReport(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'nds',
      month: '2026-09-01',
      due: '2030-01-15',
    });
    await setAmount(request, origin, nds, 500_000);
    // 1 000 сом на налоги — аванс без детализации.
    await receive(request, origin, cp.id, 100_000);
    const before = await balanceOf(request, cp.id);
    expect(before).toMatchObject({ received: 100_000, paid: 0, available: 100_000 });

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openList(page, isMobile, word);
    const card = await openCard(page, nds, name, 'НДС');
    await card.locator('[data-report-button="pay"]').click();
    const pay = page.getByRole('dialog', { name: 'Оплата налога в бюджет' });
    await expect(pay).toContainText(som('1 000 сом'));
    await expect(pay.locator('[data-payment-self] input')).toBeChecked();
    await expect(pay.locator('[data-payment-amount]')).toHaveValue(/^5\s000$/);
    await pay.locator('[data-money-ok]').click();
    await expect(pay).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: 'Оплата контрагентом напрямую отмечена' }),
    ).toBeVisible();
    await expect(sum(card, 'Оплачено')).toContainText(som('5 000 сом'));
    await expect(sum(card, 'Оплачено')).toContainText(som('оплатил контрагент сам: 5 000 сом'));
    expect(await cardOf(request, nds)).toMatchObject({ paid: 500_000, selfPaid: 500_000 });
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();

    // «Баланс по контрагенту»: получено и остаток на счёте прежние — оплата не из денег контрагента.
    expect(await balanceOf(request, cp.id)).toMatchObject({
      received: before.received,
      paid: 500_000,
      selfPaid: 500_000,
      available: before.available,
    });
    await page.goto('/app/cps/all');
    await expect(page.locator('[data-grid] [data-id]').first()).toBeVisible();
    await search(page, isMobile, word);
    await page
      .locator('[data-grid] [data-id]')
      .filter({ hasText: name })
      .first()
      .getByText(name, { exact: true })
      .click();
    const cpCard = page.getByRole('dialog', { name });
    // «Баланс по контрагенту» — внизу вкладки «Деньги» (прототип v137).
    await cardTab(page, cpCard, isMobile, /^Деньги/);
    const balance = cpCard.locator('[data-money-balance]');
    const value = (label: string) =>
      balance.locator('dl > div').filter({ hasText: label }).locator('[data-kv-value]');
    await expect(value('Получено от контрагента')).toHaveText(som('^1 000 сом$'));
    await expect(value('Остаток на счёте')).toHaveText(som('^1 000 сом$'));
    await expect(value('Оплачено в бюджет')).toContainText(
      som('5 000 сом.*из них контрагент оплатил сам: 5 000 сом'),
    );
  });

  test('(п. 7, налоги) по отчёту видно, сколько денег на налог пришло от контрагента и сколько оплачено в бюджет: в списке и в карточке отчёта', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Поступление');
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name });
    const nds = await manualReport(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'nds',
      month: '2026-09-01',
      due: '2030-01-15',
    });
    await setAmount(request, origin, nds, 500_000);
    // Контрагент перевёл 5 000 сом за этот НДС; из них 2 000 сом оплачено в бюджет.
    await receive(request, origin, cp.id, 500_000, [{ reportId: nds, amount: 500_000 }]);
    // «Частичная оплата налога» в демо-организации выключена (прототип v195, docs/deviations.md п. О-148):
    // 2 000 сом — полная оплата суммы 2 000 сом, после неё к уплате снова 5 000 сом.
    await setAmount(request, origin, nds, 200_000);
    const { version } = await cardOf(request, nds);
    const paid = await request.post(`/api/reports/${nds}/payments`, {
      headers: { origin },
      data: { version, amount: 200_000, date: today(), self: false },
    });
    expect(paid.status(), await paid.text()).toBe(200);
    await setAmount(request, origin, nds, 500_000);
    expect(await cardOf(request, nds)).toMatchObject({ received: 500_000, paid: 200_000 });

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openList(page, isMobile, word);
    if (isMobile) {
      await expect(row(page, nds).locator('[data-tile-line]')).toContainText(
        /К уплате\s*5\s000.*Получено\s*5\s000.*Оплачено\s*2\s000/,
      );
    } else {
      // Строка появляется после поиска — ждать её, а не читать таблицу сразу.
      await expect(row(page, nds)).toHaveCount(1);
      expect(await cellText(page, nds, 'received')).toMatch(/5\s000/);
      expect(await cellText(page, nds, 'paid')).toMatch(/2\s000/);
    }
    const card = await openCard(page, nds, name, 'НДС');
    await expect(sum(card, 'К уплате')).toContainText(som('5 000 сом'));
    await expect(sum(card, 'Получено')).toContainText(som('5 000 сом'));
    await expect(sum(card, 'Оплачено')).toContainText(som('2 000 сом'));
    await expect(sum(card, 'Осталось')).toContainText(som('3 000 сом'));

    // Карточка контрагента, «Основное» (прототип v137, v142): вверху маленькие карточки — «Осталось
    // оплатить» (остаток по неоплаченным налогам) и «На счёте»; нажатие открывает «Деньги».
    await page.goto('/app/cps/all');
    await expect(page.locator('[data-grid] [data-id]').first()).toBeVisible();
    await search(page, isMobile, word);
    await page
      .locator('[data-grid] [data-id]')
      .filter({ hasText: name })
      .first()
      .getByText(name, { exact: true })
      .click();
    const cpCard = page.getByRole('dialog', { name });
    const hot = cpCard.locator('[data-cp-hot] [data-plate]');
    await expect(hot).toHaveCount(2);
    await expect(hot.filter({ hasText: 'Осталось оплатить' })).toContainText(som('3 000'));
    await expect(hot.filter({ hasText: 'На счёте' })).toContainText(som('3 000'));
    // Долга за обслуживание и просроченных отчётов нет — их карточек нет.
    await expect(hot.filter({ hasText: 'Долг за обслуживание' })).toHaveCount(0);
    await expect(hot.filter({ hasText: 'Просрочено отчётов' })).toHaveCount(0);
    await hot.filter({ hasText: 'На счёте' }).click();
    await expect(cpCard.locator('[data-money-balance]')).toBeVisible();
  });
});

test.describe('Доработки 05.12: обязательный файл при оплате налога (ТЗ ред. 303–305, прототип v194)', () => {
  test('в карточке контрагента («Основное», «Настройки оплаты») под «Файл при поступлении» — «Файл при оплате налога: обязательно требовать»; включили — «Сохранено», настройка у контрагента сохранена', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Квитанция');
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name });
    expect(await needPayFile(request, cp.id)).toBe(false);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await page.goto('/app/cps/all');
    await expect(page.locator('[data-grid]')).toBeVisible();
    await search(page, isMobile, word);
    await row(page, cp.id).getByText(name, { exact: true }).click();
    const cpCard = page.getByRole('dialog', { name });
    await expect(cpCard.locator('[data-cp-card]')).toBeVisible();
    const fold = await openCardFold(cpCard, 'pay');
    const need = fold.locator('[data-money-need-pay-file] input');
    await expect(need).not.toBeChecked();
    // Галочка сохраняется на сервере и встаёт после ответа — `check()` упал бы сразу (№ 109).
    await need.click();
    await expect(page.getByRole('status').filter({ hasText: 'Сохранено' })).toBeVisible();
    await expect(need).toBeChecked();
    await expect.poll(() => needPayFile(request, cp.id)).toBe(true);
  });

  test('у контрагента «Файл при оплате налога: обязательно требовать»: в окне «Оплата налога в бюджет» «Платёжное поручение» обязательно — «Оплатил контрагент сам» без файла не отмечается («Прикрепите файл…»); с новым файлом оплата отмечена и файл виден у оплаты; оплата другого отчёта — с файлом «Из файлов контрагента»', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Поручение');
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name });
    const nds = await manualReport(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'nds',
      month: '2026-09-01',
      due: '2030-01-15',
    });
    await setAmount(request, origin, nds, 500_000);
    const oct = await manualReport(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'nds',
      month: '2026-10-01',
      due: '2030-01-15',
    });
    await setAmount(request, origin, oct, 300_000);
    const kept = `чек-${word}.pdf`;
    await contractorFile(request, origin, cp.id, kept);
    await requirePayFile(request, origin, cp.id);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openList(page, isMobile, word);
    const card = await openCard(page, nds, name, 'НДС');
    await card.locator('[data-report-button="pay"]').click();
    const pay = page.getByRole('dialog', { name: 'Оплата налога в бюджет' });
    // Денег контрагента нет — «Оплатил контрагент сам» уже включён.
    await expect(pay.locator('[data-payment-self] input')).toBeChecked();
    await expect(pay).toContainText(
      'Для этого контрагента файл обязателен: чек или квитанция об оплате в бюджет',
    );
    // Вся сумма: «Частичная оплата налога» в демо-организации выключена (прототип v195, п. О-148).
    await expect(pay.locator('[data-payment-amount]')).toHaveValue(/^5\s000$/);
    await pay.locator('[data-money-ok]').click();
    await expect(pay).toContainText(
      'Прикрепите файл: для этого контрагента оплата налога без файла не сохраняется',
    );
    await expect(pay).toBeVisible();
    expect(await paymentsOf(request, nds)).toEqual([]);

    // С новым файлом — оплата отмечена, файл — у оплаты в карточке отчёта.
    const fresh = `пп-${word}.pdf`;
    await pay
      .locator('[data-money-files]')
      .setInputFiles({ name: fresh, mimeType: 'application/pdf', buffer: PDF });
    await pay.locator('[data-money-ok]').click();
    await expect(pay).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: 'Оплата контрагентом напрямую отмечена' }),
    ).toBeVisible();
    await expect(sum(card, 'Оплачено')).toContainText(som('5 000 сом'));
    await expect.poll(() => paymentsOf(request, nds)).toEqual([{ amount: 500_000, file: fresh }]);
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();

    // Другой отчёт того же контрагента — файл «Из файлов контрагента».
    const next = await openCard(page, oct, name, 'НДС');
    await next.locator('[data-report-button="pay"]').click();
    await expect(pay.locator('[data-payment-amount]')).toHaveValue(/^3\s000$/);
    await pay.locator('[data-link-pick]').click();
    const pick = page.getByRole('dialog', { name: 'Из файлов контрагента' });
    await expect(pick.locator('[data-file-pick-dialog]')).toBeVisible();
    await pick.locator(`[data-file-pick-row="${kept}"]`).click();
    await pick.locator('[data-file-pick-ok]').click();
    await expect(pick).toBeHidden();
    await expect(pay.locator(`[data-link-picked="${kept}"]`)).toBeVisible();
    const saved = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith(`/api/reports/${oct}/payments`),
    );
    await pay.locator('[data-money-ok]').click();
    const savedRes = await saved;
    expect(savedRes.status(), await savedRes.text()).toBe(200);
    const { operationId } = (await savedRes.json()) as { operationId: string };
    await expect(pay).toBeHidden();
    await expect(sum(next, 'Оплачено')).toContainText(som('3 000 сом'));
    // Своего файла у оплаты нет: файл контрагента прикреплён к ней ссылкой, без копии (доработки
    // 16.11, блок 2; прототип — `fPickSave` окна оплаты).
    await expect.poll(() => paymentsOf(request, oct)).toEqual([{ amount: 300_000, file: null }]);
    await expect
      .poll(async () => {
        const res = await request.get(`/api/files?kind=tax_payment&id=${operationId}`, {
          maxRetries: 2,
        });
        expect(res.status(), await res.text()).toBe(200);
        const files = (await res.json()) as { items: { name: string; linked: boolean }[] };
        return files.items.map((f) => [f.name, f.linked]);
      })
      .toEqual([[kept, true]]);
  });
});

test.describe('Исправления по аудиту 06.12. Этап 1: деньги (Н-81, П8)', () => {
  test('(Н-81) деньги контрагента на двух счетах: в окне «Оплата налога в бюджет» — «Со счёта» с остатками; оплатили со счёта сотрудника — у него ничего не осталось, на счёте организации остаток прежний', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Сосчёта');
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name });
    // «Деньги на налоги переводит» — на счёт организации: поступление ложится туда.
    const got = await request.get(`/api/contractors/${cp.id}/money`, { maxRetries: 2 });
    expect(got.status(), await got.text()).toBe(200);
    const { version } = ((await got.json()) as { contractor: { version: number } }).contractor;
    const set = await request.patch(`/api/contractors/${cp.id}/money-settings`, {
      headers: { origin },
      data: { version, paysTo: 'org' },
    });
    expect(set.status(), await set.text()).toBe(200);
    const nds = await manualReport(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'nds',
      month: '2026-09-01',
      due: '2030-01-15',
    });
    await setAmount(request, origin, nds, 600_000);
    await receive(request, origin, cp.id, 1_000_000);
    // 6 000 сом — на счёт ответственного («Перевод на счёт сотрудника»).
    const form = await request.get(`/api/contractors/${cp.id}/transfer-form`, { maxRetries: 2 });
    expect(form.status(), await form.text()).toBe(200);
    const target = (
      (await form.json()) as { targets: { id: string; responsible: boolean }[] }
    ).targets.find((x) => x.responsible)!;
    const xfer = await request.post(`/api/contractors/${cp.id}/transfers`, {
      headers: { origin },
      data: { to: target.id, amount: 600_000, date: today() },
    });
    expect(xfer.status(), await xfer.text()).toBe(201);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openList(page, isMobile, word);
    const card = await openCard(page, nds, name, 'НДС');
    await card.locator('[data-report-button="pay"]').click();
    const pay = page.getByRole('dialog', { name: 'Оплата налога в бюджет' });
    await expect(pay.locator('[data-payment-self] input')).not.toBeChecked();
    const account = pay.locator('[data-payment-account]');
    await expect(account.locator('option')).toHaveCount(2);
    await expect(account.locator('option').filter({ hasText: 'Счёт организации' })).toHaveText(
      som('^Счёт организации · 4 000 сом$'),
    );
    const emp = account.locator('option').filter({ hasNotText: 'Счёт организации' });
    await expect(emp).toHaveText(som('^Счёт .+ · 6 000 сом$'));
    // Первым выбран счёт сотрудника (прототип `cpAccs`); с «Оплатил контрагент сам» строки нет.
    await expect(account).toHaveValue((await emp.getAttribute('value'))!);
    await pay.locator('[data-payment-self] input').check();
    await expect(account).toBeHidden();
    await pay.locator('[data-payment-self] input').uncheck();
    await account.selectOption((await emp.getAttribute('value'))!);
    await pay.locator('[data-money-ok]').click();
    await expect(pay).toBeHidden();
    await expect(sum(card, 'Оплачено')).toContainText(som('6 000 сом'));

    // Остатки после оплаты: денег контрагента 4 000 сом, и все — на счёте организации (сколько можно
    // перевести сотруднику), то есть у сотрудника ничего не осталось.
    expect((await balanceOf(request, cp.id)).available).toBe(400_000);
    const left = await request.get(`/api/contractors/${cp.id}/transfer-form`, { maxRetries: 2 });
    expect(left.status(), await left.text()).toBe(200);
    expect(((await left.json()) as { max: number }).max).toBe(400_000);
  });

  test('(Н-1, П1) контрагент сам оплатил 10 000 сом, уточнённый снизил налог до 6 000 сом: на счёт ничего не вернулось, в карточке — «Переплата контрагента в бюджет: 4 000 сом», в истории — «платил сам, на счёт не зачисляется»', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Самплатил');
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name });
    const nds = await manualReport(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'nds',
      month: '2026-09-01',
      due: '2030-01-15',
    });
    await setAmount(request, origin, nds, 1_000_000);
    const paid = await request.post(`/api/reports/${nds}/payments`, {
      headers: { origin },
      data: {
        version: (await cardOf(request, nds)).version,
        amount: 1_000_000,
        date: today(),
        self: true,
      },
    });
    expect(paid.status(), await paid.text()).toBe(200);
    const submitted = await request.post(`/api/reports/${nds}/submit`, {
      headers: { origin },
      data: { version: (await cardOf(request, nds)).version, date: today() },
    });
    expect(submitted.status(), await submitted.text()).toBe(200);
    const created = await request.post(`/api/reports/${nds}/revision`, {
      headers: { origin },
      data: { version: (await cardOf(request, nds)).version },
    });
    expect(created.status(), await created.text()).toBe(201);
    const rev = ((await created.json()) as { id: string }).id;
    const done = await request.post(`/api/reports/${rev}/submit`, {
      headers: { origin },
      data: { version: (await cardOf(request, rev)).version, date: today(), amount: 600_000 },
    });
    expect(done.status(), await done.text()).toBe(200);
    // Денег контрагента на счетах не прибавилось.
    expect((await balanceOf(request, cp.id)).available).toBe(0);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openList(page, isMobile, word);
    const card = await openCard(page, rev, name, 'НДС');
    await expect(sum(card, 'Оплачено')).toContainText(
      som('Переплата контрагента в бюджет: 4 000 сом'),
    );
    await expect(card).toContainText(
      som('Переплата контрагента в бюджет: 4 000 сом — платил сам, на счёт не зачисляется'),
    );
  });
});
