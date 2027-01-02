import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { dialogOf, post, read, som, today } from './everyday';
import { closeFileViewer, newOrgOwner, pickContractor, showStats } from './helpers';
import { newContractor } from './reports';
import { tinyPdf } from './view-files';

// «Управленческий учёт», деньги фирмы (ТЗ «Доработки 01.01.2027», П1–П4, П15, И1, К2; прототип v229):
// включение и настройка по шагам, расход, счёт поставщика частями, перевод и сверка, «Куда поступили» и
// бонус со счёта. Остатки и итоги общие на всю организацию — у каждого теста своя организация.

type Policy = { version: number; features: Record<string, boolean> };
type Main = { money: number; accounts: { key: string; balance: number }[] };

const yesterday = () => new Date(Date.now() + 6 * 3600_000 - 86_400_000).toISOString().slice(0, 10);
const mainOf = (api: APIRequestContext) => read<Main>(api, '/api/mgmt/money/main');

/** Своя организация с включённым учётом и наличными на начало. */
async function firm(page: Page, baseURL: string | undefined, cash: number) {
  const origin = new URL(baseURL!).origin;
  const api = page.request;
  await newOrgOwner(api, origin);
  const policy = await read<Policy>(api, '/api/org/policy');
  const on = await api.patch('/api/org/policy', {
    headers: { origin },
    data: {
      version: policy.version,
      features: {
        ...policy.features,
        finops: true,
        files: true,
        fee: true,
        projects: true,
        mgmt: true,
      },
    },
  });
  expect(on.status(), await on.text()).toBe(200);
  const s = await read<{ version: number }>(api, '/api/mgmt/money/settings');
  const set = await api.put('/api/mgmt/money/settings', {
    headers: { origin },
    data: { version: s.version, openings: [{ account: 'cash', opening: som(cash) }] },
  });
  expect(set.status(), await set.text()).toBe(200);
  return origin;
}

const field = (win: Locator, name: string) => win.locator(`[data-ma-field="${name}"]`);

/** «+ Добавить» → пункт на вкладке «Операции». */
async function add(page: Page, item: string) {
  await page.getByRole('button', { name: 'Добавить', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Добавить' })
    .getByRole('menuitem', { name: new RegExp(`^${item}`) })
    .click();
}

/** Строка операции со своим текстом: на ПК — строка таблицы, на телефоне — строка списка. */
const opRow = (page: Page, isMobile: boolean, text: string) =>
  (isMobile ? page.locator('[data-ma-op]') : page.locator('[data-grid] [data-id]')).filter({
    hasText: text,
  });

test.describe('«Учёт»: деньги фирмы', () => {
  test('(П1, П15) включение: окно выбора → семь шагов, каждый сохраняется, → модуль открыт с остатками и правами роли', async ({
    page,
    baseURL,
  }) => {
    // Семь окон подряд, у каждого своё сохранение и свои данные, — дольше обычного теста.
    test.slow();
    const origin = new URL(baseURL!).origin;
    await newOrgOwner(page.request, origin);
    await page.goto('/app/org/policy');
    // «?» у выключенной функции → «Посмотреть на примере» (доработки 02.01.2027, С5, Ф4).
    await page.locator('[data-feature-help="mgmt"]').click();
    await page.locator('[data-feature-help-example]').click();
    const pre = await dialogOf(page, 'Управленческий учёт');
    await expect(pre).toContainText('Что вы получите');
    await pre.locator('[data-ma-pre-on]').click();
    const on = await dialogOf(page, 'Управленческий учёт включён');
    // Нажатие на шаг открывает настройку на нём (С5); начинаем с первого.
    await expect(on.locator('button[data-ma-step]')).toHaveCount(7);
    await on.locator('button[data-ma-step]').first().click();

    const step = (name: string) => page.getByRole('dialog', { name });
    const next = async (name: string) => {
      const win = step(name);
      await expect(win).toBeVisible();
      await win.locator('[data-ma-wiz-next]').click();
    };
    // Пояснение шага: что это, что сделать, пример (С6).
    await expect(step('С какой даты вести учёт')).toContainText('Что сделать');
    await next('С какой даты вести учёт');
    await field(step('Счета и касса'), 'cash').fill('50 000');
    await next('Счета и касса');
    const methods = step('За что платите сотрудникам');
    await methods.locator('[data-ma-method-on="fee"] input').check();
    await field(methods, 'met-fee').fill('150');
    await methods.locator('[data-ma-wiz-next]').click();
    await expect(methods).toContainText('Не больше 100 %');
    await field(methods, 'met-fee').fill('12,5');
    await methods.locator('[data-ma-wiz-later]').click();
    await expect(methods).toBeHidden();

    // Вышли на третьем шаге: введённое сохранилось, продолжаем с него же.
    const box = page.locator('[data-ma-policy]');
    await expect(box).toContainText('Процент от оплат за обслуживание');
    await box.getByRole('button', { name: 'Продолжить по шагам: осталось 5' }).click();
    await expect(field(methods, 'met-fee')).toHaveValue('12,5');
    await next('За что платите сотрудникам');
    await expect(step('Сотрудники и стажёры').locator('[data-pay-setup="people"]')).toBeVisible();
    await next('Сотрудники и стажёры');
    const who = step('Кто что видит');
    await who.locator('[data-ma-role-right="Бухгалтер|maView"] input').check();
    await next('Кто что видит');
    await expect(step('Повторяющиеся платежи').locator('[data-setup-rec-add]')).toBeVisible();
    await next('Повторяющиеся платежи');
    await expect(step('Проверка: пробный расчёт').locator('[data-pay-setup="try"]')).toBeVisible();
    await step('Проверка: пробный расчёт')
      .getByRole('button', { name: 'Готово, открыть модуль' })
      .click();
    await expect(page).toHaveURL(/\/app\/ma\/main$/);
    await expect(page.locator('[data-ma-acc="cash"]')).toContainText('50 000,00');
    await expect(page.locator('[data-ma-setup]')).toHaveCount(0);

    const roles = await read<{ items: { id: string; name: string }[] }>(
      page.request,
      '/api/roles?size=all',
    );
    const acc = roles.items.find((r) => r.name === 'Бухгалтер')!;
    const role = await read<{ permissions: string[] }>(page.request, `/api/roles/${acc.id}`);
    expect(role.permissions).toContain('maView');
    expect(role.permissions).not.toContain('payView');
  });

  test('(П2, И1) расход 35 000 из кассы: остаток меньше на 35 000, операция в списке и в столбике месяца; удаление с причиной возвращает остаток', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    await firm(page, baseURL, 100_000);
    await page.goto('/app/ma/ops');
    await add(page, 'Расход');
    await (await dialogOf(page, 'Расход: что это?')).locator('[data-ma-go="exp"]').click();
    const win = await dialogOf(page, 'Расход');
    await win.locator('[data-ma-ok]').click();
    await expect(win).toContainText('Введите сумму');
    await field(win, 'sum').fill('35 000');
    await field(win, 'cat').selectOption({ label: 'Аренда' });
    await field(win, 'acc').selectOption('cash');
    await field(win, 'note').fill('Офис за месяц');
    await win
      .locator('input[type=file]')
      .setInputFiles({ name: 'Чек аренды.pdf', mimeType: 'application/pdf', buffer: tinyPdf() });
    await win.locator('[data-ma-ok]').click();
    await expect(win).toBeHidden();
    const row = opRow(page, isMobile, 'Офис за месяц');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('35 000,00');
    expect(await mainOf(page.request)).toMatchObject({ money: som(65_000) });

    await page.goto('/app/ma/main');
    await expect(page.locator('[data-ma-acc="cash"]')).toContainText('65 000,00');
    await page
      .locator('[data-main-bars]')
      .locator(`[data-bar-month="${today().slice(0, 7)}"]`)
      .click();
    await expect(page).toHaveURL(/\/app\/ma\/ops/);
    await row.click();
    const card = await dialogOf(page, /^Аренда/);
    await expect(card).toContainText('Оплачен');
    // Чек из окна «Расход» открывается в карточке.
    await card.getByRole('button', { name: /^Чек аренды\.pdf/ }).click();
    const file = await dialogOf(page, /Чек аренды/);
    await expect(file.locator('iframe, canvas, object, embed').first()).toBeVisible();
    await closeFileViewer(file);
    await card.locator('[data-ma-del]').click();
    const why = page.getByRole('dialog').filter({ has: page.locator('[data-ma-field="why"]') });
    await field(why, 'why').fill('Записан дважды');
    await why.locator('[data-ma-ok]').click();
    await expect(why).toBeHidden();
    await expect(row).toHaveCount(0);
    expect(await mainOf(page.request)).toMatchObject({ money: som(100_000) });
  });

  test('«Операции»: подвкладки показывают своё, «+ Добавить» на «Переводах» сразу открывает перевод', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = await firm(page, baseURL, 50_000);
    const form = await read<{ categories: { id: string }[] }>(page.request, '/api/mgmt/money/form');
    await post(page.request, origin, '/api/mgmt/money/expenses', {
      amount: som(900),
      categoryId: form.categories[0]!.id,
      month: today().slice(0, 7),
      note: 'Подвкладка расход',
      pay: { account: 'cash', date: today() },
    });
    await page.goto('/app/ma/ops');
    await expect(opRow(page, isMobile, 'Подвкладка расход')).toBeVisible();
    const subs = page.getByRole('group', { name: 'Операции' });
    await subs.getByRole('button', { name: 'Приходы' }).click();
    await expect(opRow(page, isMobile, 'Подвкладка расход')).toHaveCount(0);
    await subs.getByRole('button', { name: 'Расходы' }).click();
    await expect(opRow(page, isMobile, 'Подвкладка расход')).toBeVisible();
    await subs.getByRole('button', { name: 'Переводы' }).click();
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(page.getByRole('dialog', { name: /Перевод/ })).toBeVisible();
  });

  test('«Разложить по месяцам»: пояснение считает деньги и прибыль, в карточке — «В прибыли»', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    await firm(page, baseURL, 50_000);
    await page.goto('/app/ma/ops');
    await add(page, 'Расход');
    await (await dialogOf(page, 'Расход: что это?')).locator('[data-ma-go="exp"]').click();
    const win = await dialogOf(page, 'Расход');
    const note = win.locator('[data-ma-spread-note]');
    await expect(note).toContainText('Заплатили сразу за несколько месяцев');
    await field(win, 'sum').fill('30000');
    await field(win, 'spread').selectOption('3');
    await expect(note).toContainText('30 000 сом уйдёт со счёта сразу');
    await expect(note).toContainText('по 10 000 сом в каждом из 3 месяцев');
    await field(win, 'cat').selectOption({ label: 'Аренда' });
    await field(win, 'acc').selectOption('cash');
    await field(win, 'note').fill('Квартал вперёд');
    await win.locator('[data-ma-ok]').click();
    await expect(win).toBeHidden();
    await opRow(page, isMobile, 'Квартал вперёд').click();
    await expect(page.getByRole('dialog').last()).toContainText('по 10 000 сом в месяц');
  });

  test('карточки «Учёта» открываются кнопкой «Статистика»: «Операции», «Зарплата», «Закрытие месяца»', async ({
    page,
    baseURL,
  }) => {
    await firm(page, baseURL, 50_000);
    for (const path of ['ops', 'pay-docs', 'close']) {
      await page.goto(`/app/ma/${path}`);
      await showStats(page);
    }
    // На подвкладке — свои карточки, кнопка та же.
    await page.goto('/app/ma/ops');
    await page
      .getByRole('group', { name: 'Операции' })
      .getByRole('button', { name: 'Переводы' })
      .click();
    await showStats(page);
    await expect(page.locator('[data-plates]')).toContainText('Переведено');
  });

  test('(П3) счёт поставщика «ещё не оплачен» просрочен и стоит долгом; оплата части — «Оплачен частично», в следующем окне — остаток', async ({
    page,
    baseURL,
  }) => {
    await firm(page, baseURL, 50_000);
    await page.goto('/app/ma/ops');
    await add(page, 'Расход');
    await (await dialogOf(page, 'Расход: что это?')).locator('[data-ma-go="exp"]').click();
    const win = await dialogOf(page, 'Расход');
    await win.locator('[data-ma-unpaid] input').check();
    await field(win, 'sum').fill('12 000');
    await field(win, 'cat').selectOption({ label: 'Прочее' });
    await field(win, 'sup').selectOption({ label: '+ Новый поставщик' });
    await field(win, 'supname').fill('ИП Ремонтов');
    await field(win, 'due').fill(yesterday());
    await win.locator('[data-ma-ok]').click();
    await expect(win).toBeHidden();

    await page.goto('/app/ma/dict');
    const supplier = page.locator('[data-grid] [data-id]').filter({ hasText: 'ИП Ремонтов' });
    await expect(supplier).toContainText('12 000,00');
    await supplier.click();
    const card = await dialogOf(page, 'ИП Ремонтов');
    const bill = card.getByRole('row').filter({ hasText: 'Прочее' });
    await expect(bill).toContainText('Просрочен');
    await bill.click();
    const expense = await dialogOf(page, /^Прочее/);
    await expense.locator('[data-ma-pay]').click();
    const pay = page.getByRole('dialog').filter({ has: page.locator('[data-ma-ok]') });
    await expect(field(pay, 'sum')).toHaveValue(/12\s000/);
    await field(pay, 'sum').fill('5 000');
    await field(pay, 'acc').selectOption('cash');
    await pay.locator('[data-ma-ok]').click();
    await expect(pay).toBeHidden();
    await expect(expense).toContainText('Оплачен частично');
    await expense.locator('[data-ma-pay]').click();
    await expect(field(pay, 'sum')).toHaveValue(/^7\s000/);
    expect(await mainOf(page.request)).toMatchObject({ money: som(45_000) });
  });

  test('(П2, П4) перевод с комиссией — одна строка «откуда → куда», «Сверить»: сошлось и разница', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    await firm(page, baseURL, 10_000);
    await page.goto('/app/ma/ops');
    await add(page, 'Перевод');
    const win = await dialogOf(page, /Перевод/);
    await field(win, 'acc').selectOption('cash');
    await field(win, 'to').selectOption('owner');
    await field(win, 'sum').fill('3 000');
    await field(win, 'fee').fill('20');
    await field(win, 'note').fill('На закупку');
    await win.locator('[data-ma-ok]').click();
    await expect(win).toBeHidden();
    await expect(opRow(page, isMobile, 'На закупку')).toHaveCount(1);
    const main = await mainOf(page.request);
    expect(main.money).toBe(som(9980));
    expect(main.accounts.find((a) => a.key === 'owner')!.balance).toBe(som(3000));

    await page.goto('/app/ma/main');
    await page.locator('[data-ma-acc="owner"]').click();
    const acc = await dialogOf(page, 'У владельца');
    await expect(acc).toContainText('Наличные → У владельца');
    const check = async (bank: string) => {
      await acc.locator('[data-ma-rec]').click();
      const rec = page.getByRole('dialog').filter({ has: page.locator('[data-ma-field="bank"]') });
      await field(rec, 'bank').fill(bank);
      await rec.locator('[data-ma-ok]').click();
      await expect(rec).toBeHidden();
    };
    await check('3 000');
    await expect(acc).toContainText('всё сошлось');
    await check('2 900');
    await expect(acc).toContainText(/разница −100\s/);
  });

  test('(П2, 7) «Куда поступили» в оплате услуги и проекта и «С какого счёта выдали» у бонуса: деньги на выбранном счёте, расход «Бонусы сотрудникам»', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = await firm(page, baseURL, 20_000);
    const api = page.request;
    const staff = await read<{ items: { id: string }[] }>(api, '/api/staff?size=all');
    const employeeId = staff.items[0]!.id;
    const cp = await newContractor(api, origin, {
      name: 'ОсОО «Оплата на счёт»',
      responsible: employeeId,
    });
    const service = await post(api, origin, '/api/one-off-services', {
      contractorId: cp.id,
      name: 'Восстановление учёта',
      date: today(),
      amount: som(9000),
      performerId: null,
      bonuses: [{ employeeId, amount: som(5000) }],
    });
    await page.goto('/app/ma/ops');
    await add(page, 'Приход');
    await (await dialogOf(page, 'Приход: что это?')).locator('[data-ma-go="svc"]').click();
    await page.locator(`[data-ma-pick="svc"] [data-ma-go="${service.id}"]`).click();
    const pay = page.getByRole('dialog').filter({ has: page.locator('[data-svc-pay]') });
    await pay.locator('[data-pay-account]').selectOption('owner');
    await pay.locator('[data-svc-ok]').click();
    await expect(pay).toBeHidden();
    await expect(opRow(page, isMobile, 'Восстановление учёта')).toContainText('9 000,00');
    expect((await mainOf(api)).accounts.find((a) => a.key === 'owner')!.balance).toBe(som(9000));

    // Оплата проекта — тем же выбором: деньги на счёте, который назвали в окне.
    const project = await post(api, origin, '/api/projects', {
      contractorId: cp.id,
      status: 'in_progress',
      name: 'Переход на новую программу',
      startsOn: today(),
      endsOn: today(),
      description: '',
      plan: som(8000),
      members: [employeeId],
      lead: employeeId,
    });
    await add(page, 'Приход');
    await (await dialogOf(page, 'Приход: что это?')).locator('[data-ma-go="svc"]').click();
    await page.locator(`[data-ma-pick="svc"] [data-ma-go="${project.id}"]`).click();
    const paid = page.getByRole('dialog').filter({ has: page.locator('[data-pt-ok]') });
    await paid.locator('[data-pt-amount]').fill('3 000');
    await paid.locator('[data-pay-account]').selectOption('owner');
    await paid.locator('[data-pt-ok]').click();
    await expect(paid).toBeHidden();
    await expect(opRow(page, isMobile, 'Переход на новую программу')).toContainText('3 000,00');
    expect((await mainOf(api)).accounts.find((a) => a.key === 'owner')!.balance).toBe(som(12_000));

    await add(page, 'Расход');
    await (await dialogOf(page, 'Расход: что это?')).locator('[data-ma-go="bon"]').click();
    await page.locator(`[data-ma-pick="bon"] [data-ma-go="${employeeId}"]`).click();
    const out = page.getByRole('dialog').filter({ has: page.locator('[data-bonus-out-dialog]') });
    await out.locator('[data-pay-account]').selectOption('cash');
    await out.getByLabel(/Основание/).fill('Выдано с зарплатой');
    await out.locator('[data-bonus-out-ok]').click();
    await expect(out).toBeHidden();
    await expect(opRow(page, isMobile, 'Бонусы сотрудникам')).toContainText('5 000,00');
    expect((await mainOf(api)).accounts.find((a) => a.key === 'cash')!.balance).toBe(som(15_000));
  });

  test('(П2) «Приход» → «Клиент заплатил за обслуживание»: оплата сразу видна в «Операциях» и на счёте; услуга «Оплачено сразу» — на выбранном счёте', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = await firm(page, baseURL, 0);
    const api = page.request;
    const staff = await read<{ items: { id: string }[] }>(api, '/api/staff?size=all');
    const cp = await newContractor(api, origin, {
      name: 'ОсОО «Плата за месяц»',
      responsible: staff.items[0]!.id,
    });
    await page.goto('/app/ma/ops');
    await add(page, 'Приход');
    await (await dialogOf(page, 'Приход: что это?')).locator('[data-ma-go="fee"]').click();
    await page.locator(`[data-ma-pick="fee"] [data-ma-go="${cp.id}"]`).click();
    const pay = page.getByRole('dialog').filter({ has: page.locator('[data-fee-pay-dialog]') });
    await pay.locator('[data-fee-pay-sum]').fill('10 000');
    await pay.locator('[data-fee-pay-to]').selectOption('owner');
    await pay.locator('[data-fee-ok]').click();
    await expect(pay).toBeHidden();
    // Без перезагрузки: список «Операций» под окном уже с новой оплатой.
    await expect(opRow(page, isMobile, 'Плата за месяц')).toContainText('10 000,00');
    const owner = async () => (await mainOf(api)).accounts.find((a) => a.key === 'owner')!.balance;
    expect(await owner()).toBe(som(10_000));

    await page.goto('/app/fin/proj');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    const win = page.getByRole('dialog').filter({ has: page.locator('[data-svc-name]') });
    await pickContractor(win.locator('[data-svc-cp]'), 'Плата за месяц');
    await win.locator('[data-svc-name]').fill('Справка в банк');
    await win.locator('[data-svc-amount]').fill('500');
    await expect(win.locator('[data-pay-account]')).toHaveCount(0);
    await win.locator('[data-svc-paid] input').check();
    await win.locator('[data-pay-account]').selectOption('owner');
    await win.locator('[data-svc-ok]').click();
    await expect(win).toBeHidden();
    expect(await owner()).toBe(som(10_500));
  });

  test('(П2, К7) аванс из «Операций»: ведомость зарплаты открылась и выплачена, операция в списке и в Excel, нажатие открывает выплату', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    test.slow();
    const origin = await firm(page, baseURL, 100_000);
    const api = page.request;
    const worker = await post(api, origin, '/api/mgmt/pay/workers', {
      name: 'Курьеров Азамат',
      requisites: '',
    });
    const { stamp } = await read<{ stamp: string | null }>(
      api,
      `/api/mgmt/pay/people/${worker.id}`,
    );
    const terms = await api.put(`/api/mgmt/pay/people/${worker.id}/terms`, {
      headers: { origin },
      data: {
        kind: 'td',
        post: 'Курьер',
        hired: `${today().slice(0, 7)}-01`,
        from: null,
        rate: 1,
        extraDeduction: 0,
        noAvg: false,
        methods: { salary: { v: som(50_000) } },
        trialUntil: null,
        contractNumber: '',
        contractDate: null,
        hire: false,
        seen: stamp,
      },
    });
    expect(terms.ok(), await terms.text()).toBe(true);

    await page.goto('/app/ma/ops');
    await add(page, 'Расход');
    await (await dialogOf(page, 'Расход: что это?')).locator('[data-ma-go="adv"]').click();
    const list = page.locator('[data-pay-list]');
    await expect(list).toContainText('Курьеров Азамат');
    await page.locator('[data-pay-list-pay]').click();
    await page
      .getByRole('dialog', { name: /^Отметить выплату/ })
      .getByRole('button', { name: 'Выплатить' })
      .click();
    await expect(list).toContainText('Выплачена');
    const { money } = await mainOf(api);
    expect(money).toBeLessThan(som(100_000));

    await page.goto('/app/ma/ops');
    const row = opRow(page, isMobile, 'Курьеров Азамат');
    await expect(row).toHaveCount(1);
    // «В Excel» — на ПК: на телефоне у «Операций» простой список с поиском, как в прототипе.
    if (!isMobile) {
      const file = page.waitForEvent('download');
      await page.getByRole('button', { name: 'В Excel', exact: true }).click();
      await file;
      await expect(
        page.getByRole('status').filter({ hasText: 'Скачан файл Excel: 1 строка' }),
      ).toBeVisible();
    }
    await row.click();
    const card = page.getByRole('dialog').filter({ hasText: 'Курьеров Азамат' });
    await expect(card.locator('[data-pay-out-cancel]')).toBeVisible();
  });
});
