import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { DEMO_PASSWORD, newOrgOwner, signIn } from './helpers';
import {
  asOwner,
  assign,
  editContractor,
  find,
  newContractor,
  reportsOf,
  type NewContractor,
} from './reports';

// «Взнос ИП за себя» в окнах «Сумма к уплате» и «Сдан» отчётов «Соцфонд» и «Взносы ИП (полис)» у ИП
// (доработки 04.12.2026, ТЗ «Доработки 04.12.2026: взнос ИП за себя…», П1–П4; прототип v192
// modules/kpi-tax.js: ipsHtml; docs/deviations.md п. О-141). Среднемесячная зарплата г. Бишкек на 2026 год —
// 28 829 сом (справочник наполнения), ставка — 6 %: за месяц 1 729,74 → 1 730 сом. Контрагент — свой на
// каждый запуск и проект (ПК и телефон).

const PERIOD = '2026-09-01';
const SOC = 'Подоходный налог и взносы в Соцфонд';
const POLIS = 'Страховые взносы ИП за себя (полис)';
const OFFICE = 'ugns-bishkek-lenin';
const AMOUNT = 173_000;

type Ips = {
  ips: {
    typeCode: string;
    checked: boolean;
    polis: boolean;
    result: { kind: string; amount?: number };
  } | null;
};

async function ipsOf(api: APIRequestContext, reportId: string): Promise<Ips['ips']> {
  const res = await api.get(`/api/reports/${reportId}/ip-self`);
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as Ips).ips;
}

/** Карточка отчёта из списка с фильтром «ИНН и период». */
async function openCard(
  page: Page,
  cp: NewContractor,
  name: string,
  reportId: string,
  typeName: string,
) {
  const preset = encodeURIComponent(
    JSON.stringify({
      inn: { type: 'text', q: cp.inn },
      period: { type: 'enum', vals: [PERIOD] },
    }),
  );
  await page.goto(`/app/reports/all?preset=${preset}`);
  const row = page.locator(`[data-grid] [data-id="${reportId}"]`);
  await expect(row).toHaveCount(1);
  await row.getByText(name).first().click();
  const card = page.getByRole('dialog', { name: typeName });
  await expect(card.locator(`[data-report-card="${reportId}"]`)).toBeVisible();
  return card;
}

/** Карточка отчёта → «Указать сумму» (кнопка в плитке «К уплате» или сумма ссылкой). */
async function openAmount(
  page: Page,
  cp: NewContractor,
  name: string,
  reportId: string,
  typeName: string,
) {
  const card = await openCard(page, cp, name, reportId, typeName);
  // Прототип v195: без суммы — «Указать сумму» в плитке «К уплате», с суммой — сама сумма ссылкой.
  await card.locator('[data-report-button="amount"], [data-report-amount-edit]').click();
  return page.getByRole('dialog', { name: 'Сумма к уплате' });
}

const toast = (page: Page, text: string | RegExp) =>
  page.getByRole('status').filter({ hasText: text }).first();

/** Сумма поля окна в тыйынах. */
const digits = async (dialog: Locator, selector: string) =>
  Number((await dialog.locator(selector).inputValue()).replace(/\D/g, '')) * 100;

/** Версия записи с сервера (контрагент, отчёт). */
async function versionOf(api: APIRequestContext, path: string): Promise<number> {
  const res = await api.get(path);
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { version: number }).version;
}

/** Расчёт по показателям отчёта с сервера: подоходный налог и взносы по сотрудникам. */
async function staffTax(api: APIRequestContext, reportId: string) {
  const res = await api.get(`/api/kpi/tax/${reportId}`);
  expect(res.status(), await res.text()).toBe(200);
  const { box } = (await res.json()) as {
    box: { result: { kind: string; incomeTax?: number; contributions?: number } } | null;
  };
  expect(box?.result.kind).toBe('socfund');
  return { incomeTax: box!.result.incomeTax!, contributions: box!.result.contributions! };
}

test.describe('Доработки 04.12.2026: взнос ИП за себя (прототип v192)', () => {
  test('«Соцфонд» у ИП: часть «ИП за себя» с галочкой под расчётом по показателям, 6 % от среднемесячной зарплаты г. Бишкек; без расчёта по сотрудникам «Подставить в сумму» ставит 0 в подоходный налог и взнос в страховые взносы; галочка снята — кнопки нет', async ({
    page,
    request,
    baseURL,
  }) => {
    const origin = await asOwner(request, baseURL);
    const name = `ИП Взнос за себя ${Date.now() % 1_000_000}`;
    const cp = await newContractor(request, origin, {
      name,
      formCode: 'ФС-02',
      taxOfficeCode: OFFICE,
    });
    await assign(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'soc',
      fromMonth: PERIOD,
    });
    const soc = find(await reportsOf(request, cp.inn), 'soc', PERIOD)!.id;
    expect(await ipsOf(request, soc)).toMatchObject({
      typeCode: 'soc',
      checked: true,
      polis: false,
      result: { kind: 'ok', amount: AMOUNT },
    });

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const dialog = await openAmount(page, cp, name, soc, SOC);
    // Демо-организация ведёт показатели: часть «ИП за себя» — в том же блоке под расчётом по ФОТ.
    const kpi = dialog.locator('[data-kpi-tax-box="fot"]');
    await expect(kpi.locator('[data-kpi-tax-result="missing"]')).toContainText(
      'Нет значения «Фонд оплаты труда» за сентябрь 2026 — внесите выше, появится расчёт по сотрудникам.',
    );
    const box = kpi.locator('[data-ips-box="soc"]');
    await expect(box).toContainText('ИП за себя');
    const check = box.getByRole('checkbox', { name: 'Учитывать взнос ИП за себя' });
    await expect(check).toBeChecked();
    await expect(box).not.toContainText('Взнос ИП за себя ведётся в отчёте «Взносы ИП (полис)»');
    const row = box.locator('[data-ips-row]');
    await expect(row).toContainText(/Взнос ИП за себя ≈ 1\s730\sсом/);
    await expect(row).toContainText(/6 % от 28\s829\sсом, г\. Бишкек, с 01\.01\.2026/);
    await expect(box).toContainText(
      'Освобождения (пенсионеры, инвалидность I–II группы) и ставка 3 % для торговых мест на рынках не учтены',
    );

    await box.locator('[data-ips-fill]').click();
    await expect(toast(page, 'Подставлен взнос ИП за себя — проверьте и сохраните')).toBeVisible();
    await expect.poll(() => digits(dialog, '[data-line-tax="pay:1"]')).toBe(AMOUNT);
    expect(await digits(dialog, '[data-line-tax="pay:0"]')).toBe(0);
    expect(await digits(dialog, '[data-report-amount]')).toBe(AMOUNT);

    // Галочка снята — взнос не учитывается: кнопки нет, строка бледная.
    await check.uncheck();
    await expect(box.locator('[data-ips-fill]')).toHaveCount(0);
    await check.check();
    await expect(box.locator('[data-ips-fill]')).toHaveCount(1);

    await dialog.locator('[data-report-ok]').click();
    await expect(dialog).toBeHidden();
    await expect(toast(page, 'Сумма сохранена')).toBeVisible();
    const saved = await request.get(`/api/reports/${soc}`);
    expect(((await saved.json()) as { amount: number }).amount).toBe(AMOUNT);
  });

  test('полис назначен: у «Соцфонда» галочка снята с пометкой «ведётся в отчёте «Взносы ИП (полис)»»; у полиса — та же строка без галочки и «Подставить в сумму»; без «Показателей контрагентов» часть стоит своим блоком', async ({
    page,
    baseURL,
  }) => {
    // Своя организация: в демо «Взносы ИП (полис)» не подключены, и «Показатели контрагентов» выключены.
    const origin = new URL(baseURL!).origin;
    await newOrgOwner(page.request, origin);
    const connect = await page.request.post('/api/org-report-types/connect', {
      headers: { origin },
      data: { connect: ['soc', 'socip'], disconnect: [] },
    });
    expect(connect.status(), await connect.text()).toBe(200);
    const name = `ИП Полис ${Date.now() % 1_000_000}`;
    const cp = await newContractor(page.request, origin, {
      name,
      formCode: 'ФС-02',
      taxOfficeCode: OFFICE,
      tariff: false,
    });
    for (const reportTypeCode of ['soc', 'socip']) {
      await assign(page.request, origin, {
        contractorId: cp.id,
        reportTypeCode,
        fromMonth: PERIOD,
      });
    }
    const rows = await reportsOf(page.request, cp.inn);
    const soc = find(rows, 'soc', PERIOD)!.id;
    const socip = find(rows, 'socip', PERIOD)!.id;
    expect(await ipsOf(page.request, soc)).toMatchObject({ checked: false, polis: true });

    const socDialog = await openAmount(page, cp, name, soc, SOC);
    await expect(socDialog.locator('[data-kpi-tax-box]')).toHaveCount(0);
    const socBox = socDialog.locator('[data-ips-box="soc"]');
    await expect(
      socBox.getByRole('checkbox', { name: 'Учитывать взнос ИП за себя' }),
    ).not.toBeChecked();
    await expect(socBox).toContainText('Взнос ИП за себя ведётся в отчёте «Взносы ИП (полис)»');
    await expect(socBox.locator('[data-ips-fill]')).toHaveCount(0);

    // Окно ничего не меняло: переход к другому отчёту — без вопроса о несохранённом.
    const dialog = await openAmount(page, cp, name, socip, POLIS);
    const box = dialog.locator('[data-ips-box="socip"]');
    await expect(box).toContainText('Взнос ИП за себя');
    await expect(box.getByRole('checkbox')).toHaveCount(0);
    await expect(box.locator('[data-ips-row]')).toContainText(/Взнос ИП за себя ≈ 1\s730\sсом/);
    await box.locator('[data-ips-fill]').click();
    await expect(toast(page, 'Подставлен взнос ИП за себя — проверьте и сохраните')).toBeVisible();
    await expect.poll(() => digits(dialog, '[data-report-amount]')).toBe(AMOUNT);
    await dialog.locator('[data-report-ok]').click();
    await expect(dialog).toBeHidden();
    const saved = await page.request.get(`/api/reports/${socip}`);
    expect(((await saved.json()) as { amount: number }).amount).toBe(AMOUNT);
  });

  test('П3: «Есть наёмные сотрудники» без расчёта — подсказка; ФОТ внесён — «Подставить в сумму вместе со взносом ИП» прибавляет взнос к страховым взносам по сотрудникам, галочка снята — без него', async ({
    page,
    request,
    baseURL,
  }) => {
    const origin = await asOwner(request, baseURL);
    const name = `ИП Сотрудники ${Date.now() % 1_000_000}`;
    const cp = await newContractor(request, origin, {
      name,
      formCode: 'ФС-02',
      taxOfficeCode: OFFICE,
    });
    await assign(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'soc',
      fromMonth: PERIOD,
    });
    const soc = find(await reportsOf(request, cp.inn), 'soc', PERIOD)!.id;
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);

    // «Есть наёмные сотрудники», расчёта по сотрудникам нет — вместо кнопки подсказка (П3).
    await editContractor(
      request,
      origin,
      { id: cp.id, version: await versionOf(request, `/api/contractors/${cp.id}`) },
      { bases: ['employees'] },
    );
    const tip = await openAmount(page, cp, name, soc, SOC);
    const tipBox = tip.locator('[data-kpi-tax-box="fot"] [data-ips-box="soc"]');
    await expect(tipBox.locator('[data-ips-tip]')).toHaveText(
      'Взносы и подоходный налог по сотрудникам впишите сами и прибавьте взнос ИП к страховым взносам',
    );
    await expect(tipBox.locator('[data-ips-fill]')).toHaveCount(0);

    // Тариф Соцфонда определён, ФОТ внесён в окне — расчёт «Сотрудники» и «Подставить в сумму вместе со
    // взносом ИП»: в страховые взносы — взносы по сотрудникам плюс 1 730 сом (П3); галочка снята — без него.
    const tariff = await request.put(`/api/contractors/${cp.id}/socfund`, {
      headers: { origin },
      data: {
        version: await versionOf(request, `/api/contractors/${cp.id}`),
        flags: { pay: 'card', registry: true, confirmed: true, gov: false },
      },
    });
    expect(tariff.status(), await tariff.text()).toBe(200);
    const both = await openAmount(page, cp, name, soc, SOC);
    const fot = both.locator('[data-kpi-tax-box="fot"]');
    const cell = fot.locator('[data-kpi-tax-cell="fot:2026-09"]');
    await cell.fill('500 000');
    await cell.press('Enter');
    await expect(
      toast(page, '«Фонд оплаты труда», сентябрь 2026: записано в показатели'),
    ).toBeVisible();
    const result = fot.locator('[data-kpi-tax-result="socfund"]');
    await expect(fot.locator('[data-kpi-tax-staff]')).toHaveText('Сотрудники');
    await expect(result).toContainText('— только по сотрудникам');
    const fill = result.locator('[data-kpi-tax-fill="sum"]');
    await expect(fill).toHaveText('Подставить в сумму вместе со взносом ИП');
    const bothBox = fot.locator('[data-ips-box="soc"]');
    await expect(bothBox.locator('[data-ips-row]')).toContainText(/Взнос ИП за себя ≈ 1\s730\sсом/);
    await expect(bothBox.locator('[data-ips-fill]')).toHaveCount(0);
    await expect(bothBox.locator('[data-ips-tip]')).toHaveCount(0);
    const { incomeTax, contributions } = await staffTax(request, soc);
    await fill.click();
    await expect(toast(page, 'Подставлено из показателей — проверьте и сохраните')).toBeVisible();
    await expect.poll(() => digits(both, '[data-line-tax="pay:1"]')).toBe(contributions + AMOUNT);
    expect(await digits(both, '[data-line-tax="pay:0"]')).toBe(incomeTax);
    await bothBox.getByRole('checkbox', { name: 'Учитывать взнос ИП за себя' }).uncheck();
    await expect(fill).toHaveText('Подставить в сумму');
    await fill.click();
    await expect.poll(() => digits(both, '[data-line-tax="pay:1"]')).toBe(contributions);
  });

  test('П1: окно «Сдан» «Соцфонда» у ИП без полиса и без «Показателей контрагентов»: «Взнос ИП за себя и другое» → «Подставить в сумму»', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await newOrgOwner(page.request, origin);
    const connect = await page.request.post('/api/org-report-types/connect', {
      headers: { origin },
      data: { connect: ['soc'], disconnect: [] },
    });
    expect(connect.status(), await connect.text()).toBe(200);

    // Сумма 0 заранее — кнопкой карточки будет «Отметить сданным» при любой учётной политике; «Взнос ИП за
    // себя и другое» → «Подставить в сумму» — 0 в подоходный налог, взнос в страховые взносы. У «Взносов ИП
    // (полис)» окна «Сдан» нет — вид «Уплата».
    const name2 = `ИП Без полиса ${Date.now() % 1_000_000}`;
    const cp2 = await newContractor(page.request, origin, {
      name: name2,
      formCode: 'ФС-02',
      taxOfficeCode: OFFICE,
      tariff: false,
    });
    await assign(page.request, origin, {
      contractorId: cp2.id,
      reportTypeCode: 'soc',
      fromMonth: PERIOD,
    });
    const soc2 = find(await reportsOf(page.request, cp2.inn), 'soc', PERIOD)!.id;
    const zero = await page.request.post(`/api/reports/${soc2}/amount`, {
      headers: { origin },
      data: { version: await versionOf(page.request, `/api/reports/${soc2}`), amount: 0 },
    });
    expect(zero.status(), await zero.text()).toBe(200);
    const card = await openCard(page, cp2, name2, soc2, SOC);
    await card.locator('[data-report-button="submit"]').click();
    const submit = page.getByRole('dialog', { name: 'Отметить отчёт сданным' });
    await expect(submit.locator('[data-report-amount]')).toBeVisible();
    expect(await digits(submit, '[data-report-amount]')).toBe(0);
    const more = submit.locator('[data-report-more-fields]');
    await expect(more).toContainText('Взнос ИП за себя и другое');
    if (!(await more.evaluate((el) => (el as HTMLDetailsElement).open)))
      await more.locator('summary').click();
    const submitBox = submit.locator('[data-ips-box="soc"]');
    await expect(
      submitBox.getByRole('checkbox', { name: 'Учитывать взнос ИП за себя' }),
    ).toBeChecked();
    await expect(submitBox.locator('[data-ips-row]')).toContainText(
      /Взнос ИП за себя ≈ 1\s730\sсом/,
    );
    await submitBox.locator('[data-ips-fill]').click();
    await expect(toast(page, 'Подставлен взнос ИП за себя — проверьте и сохраните')).toBeVisible();
    await expect.poll(() => digits(submit, '[data-line-tax="pay:1"]')).toBe(AMOUNT);
    expect(await digits(submit, '[data-line-tax="pay:0"]')).toBe(0);
    expect(await digits(submit, '[data-report-amount]')).toBe(AMOUNT);
  });
});
