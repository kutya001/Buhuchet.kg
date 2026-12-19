import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { defaultResponsible, DEMO_PASSWORD, openCardFold, signIn } from './helpers';
import { asOwner, assign } from './reports';

// Доработки 19.12.2026, этап 1 (ТЗ «Доработки 19.12.2026: папки файлов, привязки Telegram, импортёр, фото в
// заявке и другие правки»; прототип v211). Свои записи — свой контрагент на каждый запуск и проект (ПК и
// телефон); демо-организация не меняется.

const uniqueWord = (prefix: string) =>
  `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

/** Сегодня по Бишкеку `YYYY-MM-DD`. */
const today = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);

const ruDate = (iso: string) => iso.split('-').reverse().join('.');

const addDays = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Правильный ИНН ИП, которого нет в демо-организации: 14 цифр, первая — 2. */
const freshIpInn = () =>
  `21${Date.now().toString().slice(-8)}${String(Math.floor(Math.random() * 10_000)).padStart(4, '0')}`;

/** Новый ИП демо-организации со своим режимом и основаниями (сразу при создании). */
async function newIp(
  api: APIRequestContext,
  origin: string,
  o: { name: string; regimeCode: string; gked: string; bases?: string[] },
) {
  const inn = freshIpInn();
  const res = await api.post('/api/contractors', {
    headers: { origin },
    data: {
      name: o.name,
      inn,
      phone: '+996505890076',
      kind: 'regular',
      formCode: 'ФС-02',
      regimeCode: o.regimeCode,
      gked: o.gked,
      taxOfficeCode: null,
      bases: o.bases ?? [],
      startDate: '2026-01-01',
      responsibleEmployeeId: await defaultResponsible(api),
      tariff: { amount: 1_000_000, period: 'M' },
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return { ...((await res.json()) as { id: string; version: number }), inn };
}

type TermLine = {
  id: string;
  period: string;
  periodStart: string;
  termDays: number | null;
  version: number;
  status: string;
};

/** Строки патента контрагента (фильтр «ИНН» списка отчётов). */
async function patentLines(api: APIRequestContext, inn: string): Promise<TermLine[]> {
  const filters = encodeURIComponent(JSON.stringify({ inn: { type: 'text', q: inn } }));
  const res = await api.get(`/api/reports?size=all&filters=${filters}`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { items: (TermLine & { type: { code: string } })[] }).items
    .filter((r) => r.type.code === 'pat')
    .sort((a, b) => (a.periodStart < b.periodStart ? -1 : 1));
}

/** Карточка контрагента → «Сдаёт отчёты» → «Ставки». */
async function openRates(page: Page, cp: { id: string }) {
  await page.goto(`/app/cps/all?contractor=${cp.id}`);
  const card = page.getByRole('dialog').filter({ has: page.locator('[data-cp-card]') });
  await openCardFold(card, 'asg');
  await card.locator('[data-cp-rates]').click();
  return page.getByRole('dialog', { name: 'Ставки и сроки отчётов' });
}

/** Карточка отчёта из списка «Все» с фильтром по ИНН: нажатие на название контрагента в строке. */
async function openReport(
  page: Page,
  cp: { inn: string; name: string },
  id: string,
  typeName: string,
) {
  const preset = encodeURIComponent(JSON.stringify({ inn: { type: 'text', q: cp.inn } }));
  await page.goto(`/app/reports/all?preset=${preset}`);
  const row = page.locator(`[data-grid] [data-id="${id}"]`);
  await expect(row).toHaveCount(1);
  await row.getByText(cp.name).first().click();
  const card = page.getByRole('dialog', { name: typeName });
  await expect(card.locator(`[data-report-card="${id}"]`)).toBeVisible();
  return card;
}

const toast = (page: Page, text: string | RegExp) =>
  page.getByRole('status').filter({ hasText: text }).first();

test.describe('Доработки 19.12.2026, этап 1', () => {
  test('П6: «Ставки и сроки отчётов» — патент «По сроку в днях» с «Действует с» и сроком; в карточке строки «Действует с», «Срок, дней», «Действует по» и «изменить срок»', async ({
    page,
    baseURL,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const name = `ИП ${uniqueWord('Патент')}`;
    const cp = await newIp(page.request, origin, { name, regimeCode: 'РЕЖ-02', gked: '47.11.0' });
    await assign(page.request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'pat',
      fixedAmount: 150_000,
    });
    const start = today();

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const dialog = await openRates(page, cp);
    await dialog.locator('[data-rates-period="pat"]').selectOption('D');
    const days = dialog.locator('[data-rates-days]');
    await expect(days).toHaveValue('30');
    await days.fill('90');
    await expect(dialog.locator('[data-rates-term-start="pat"]')).toHaveValue(start);
    const end = addDays(start, 89);
    await expect(dialog.locator('[data-rates-result="pat"]')).toHaveText(
      `Первая строка с ${ruDate(start)} по ${ruDate(end)}, оплата ${ruDate(start)}; следующая — после оплаты, с ${ruDate(addDays(end, 1))}`,
    );
    await dialog.locator('[data-rates-ok]').click();
    await expect(dialog).toBeHidden();

    // Первая строка — с «Действует с» и сроком 90 дней; календарных неоплаченных строк нет.
    await expect
      .poll(async () =>
        (await patentLines(page.request, cp.inn))
          .filter((l) => l.status !== 'not_required')
          .map((l) => `${l.period}:${l.periodStart}:${l.termDays}`),
      )
      .toContain(`D:${start}:90`);
    const line = (await patentLines(page.request, cp.inn)).find(
      (l) => l.period === 'D' && l.periodStart === start,
    )!;

    const card = await openReport(page, { inn: cp.inn, name }, line.id, 'Патент');
    await expect(card).toContainText('Действует с');
    await expect(card).toContainText(ruDate(end));
    await card.locator('[data-report-term]').click();
    const term = page.getByRole('dialog', { name: 'Срок строки' });
    await term.locator('[data-report-term-days]').fill('30');
    const end30 = addDays(start, 29);
    await expect(term.locator('[data-report-term-end]')).toHaveText(
      `Действует по ${ruDate(end30)}. Следующая строка появится после оплаты этой — с ${ruDate(addDays(end30, 1))}, с тем же сроком.`,
    );
    await term.locator('[data-report-term-ok]').click();
    await expect(term).toBeHidden();
    await expect(toast(page, 'Срок строки изменён')).toBeVisible();
    await expect(card).toContainText(ruDate(end30));
    const saved = await page.request.get(`/api/reports/${line.id}`);
    expect(await saved.json()).toMatchObject({ termDays: 30, periodStart: start, dueDate: start });
  });

  test('П6: ИП на ставке ЕН 0 % — отчёт по единому налогу сразу «Не требуется» с пояснением в карточке', async ({
    page,
    baseURL,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const name = `ИП ${uniqueWord('Ноль')}`;
    // 62.01.0 — без вопроса о праве на единый налог (как e2e/law-links.spec.ts).
    const cp = await newIp(page.request, origin, { name, regimeCode: 'РЕЖ-03', gked: '62.01.0' });
    await assign(page.request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'enq',
      enRates: [{ code: 'ЕНС-15', variant: null }],
    });
    const filters = encodeURIComponent(JSON.stringify({ inn: { type: 'text', q: cp.inn } }));
    const res = await page.request.get(`/api/reports?size=all&filters=${filters}`);
    const rows = ((await res.json()) as { items: { id: string; status: string }[] }).items;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.status === 'not_required')).toBe(true);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const card = await openReport(
      page,
      { inn: cp.inn, name },
      rows[0]!.id,
      'Единый налог, квартальный',
    );
    await expect(card.locator('[data-report-na-why]')).toHaveText(
      'ЕН 0 %: отчёт не сдаётся (ст. 426 ч. 5 НК)',
    );
  });

  test('П10: ИП на патенте с основанием «Импорт из третьих стран» — плашка в карточке и значок в списке', async ({
    page,
    baseURL,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const cp = await newIp(page.request, origin, {
      name: `ИП ${uniqueWord('Импортёр')}`,
      // ИП с 47.11.0 на патенте — без вопроса о праве на режим (e2e/contractor-form.spec.ts).
      regimeCode: 'РЕЖ-02',
      gked: '47.11.0',
      bases: ['importOther'],
    });
    const text =
      /^Режим «.+» не подходит импортёру \(ст\. 416 ч\. 4 п\. 2 НК\)\. Проверьте режим или основание$/;

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await page.goto(`/app/cps/all?contractor=${cp.id}`);
    const card = page.getByRole('dialog').filter({ has: page.locator('[data-cp-card]') });
    await expect(card.getByTestId('cp-regime-warn')).toHaveText(text);
  });
});
