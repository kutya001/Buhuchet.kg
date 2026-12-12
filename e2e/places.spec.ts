import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEMO_PASSWORD, openSearch, signIn } from './helpers';
import { asOwner, assign, newContractor, reportsOf } from './reports';

// Места учёта контрагента (доработки 11.12.2026, места учёта, П1–П3; прототип v208 `cp-places.js`) через
// настоящий сайт. Демо-организация, владелец erkin. Контрагенты — свои на каждый запуск и проект (ПК и
// телефон), по слову в названии их находит поиск. Основное УГНС — Ленинский, место — Первомайский.

/** Слово из кириллицы, своё на каждый запуск: по нему поиск находит только контрагентов теста. */
const uniqueWord = (prefix: string) =>
  `${prefix}${Array.from({ length: 6 }, () => 'абвгдежзиклмнопрстуф'[Math.floor(Math.random() * 20)]).join('')}`;

/** Идущий месяц по Бишкеку (UTC+6). */
const currentMonth = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 7);

/** Месяц на n раньше или позже: «2026-12» → «2026-09». */
const shiftMonth = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const total = y * 12 + m - 1 + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
};

/** Карточка контрагента из списка «Все» по слову теста. */
async function openCard(page: Page, word: string, id: string, name: string): Promise<Locator> {
  await page.goto('/app/cps/all');
  await expect(page.locator('[data-grid]')).toBeVisible();
  await openSearch(page);
  await page.getByRole('searchbox').first().fill(word);
  await page.locator(`[data-grid] [data-id="${id}"]`).getByText(name, { exact: true }).click();
  const card = page.getByRole('dialog', { name });
  await expect(card.locator('[data-cp-card]')).toBeVisible();
  return card;
}

/** Отчёты места учёта контрагента: «вид период статус». */
async function placeRows(page: Page, inn: string) {
  return (await reportsOf(page.request, inn))
    .filter((r) => (r as { place?: { id: string } | null }).place)
    .map((r) => `${r.type.code} ${r.periodStart} ${r.status}`);
}

test.describe('Доработки 11.12.2026: места учёта у контрагента', () => {
  test('(доработки 11.12.2026, места учёта, П1–П3) «+ Добавить место учёта»: УГНС Первомайского района, Соцфонд с текущего месяца — «Создано отчётов: N», в карточке строка «Места учёта (УГНС)», у отчётов места метка района; «По месяц» текущий месяц — несданный отчёт места следующего месяца «Не требуется», текущего — как был', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Склад');
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, {
      name,
      taxOfficeCode: 'ugns-bishkek-lenin',
    });
    const month = currentMonth();
    const [m1, next] = [shiftMonth(month, -1), shiftMonth(month, 1)];
    await assign(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'soc',
      fromMonth: `${m1}-01`,
    });

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const card = await openCard(page, word, cp.id, name);
    await card.locator('[data-cp-place-add]').click();
    const dialog = page.getByRole('dialog', { name: 'Добавить место учёта' });
    await expect(dialog.locator('[data-cp-place-dialog]')).toBeVisible();
    // Основное УГНС контрагента в выборе не предлагается (сначала ждём, что справочник УГНС загрузился).
    await expect(
      dialog.locator('[data-cp-place-office] option[value="ugns-bishkek-perv"]'),
    ).toHaveCount(1);
    await expect(
      dialog.locator('[data-cp-place-office] option[value="ugns-bishkek-lenin"]'),
    ).toHaveCount(0);
    await dialog.locator('[data-cp-place-office]').selectOption('ugns-bishkek-perv');
    await dialog.locator('[data-cp-place-name]').fill('Склад');
    // «С какого месяца» по умолчанию — текущий.
    await dialog.locator('[data-cp-place-type="soc"]').getByRole('checkbox').check();
    const saved = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        new URL(r.url()).pathname === `/api/contractors/${cp.id}/places`,
    );
    await dialog.locator('[data-cp-place-ok]').click();
    const res = await saved;
    expect(res.status(), await res.text()).toBe(200);
    const { placeId } = (await res.json()) as { placeId: string; created: number };
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: /Место учёта добавлено\. Создано отчётов: \d+/ }),
    ).toBeVisible();
    const places = card.locator('[data-cp-places]');
    await expect(places).toContainText('основное');
    await expect(places.locator(`[data-cp-place="${placeId}"]`)).toContainText('Склад');
    expect(await placeRows(page, cp.inn)).toEqual(
      expect.arrayContaining([`soc ${month}-01 todo`, `soc ${next}-01 todo`]),
    );
    expect((await placeRows(page, cp.inn)).some((x) => x.startsWith(`soc ${m1}`))).toBe(false);

    // «Отчёты» (таблица на ПК): у отчёта места рядом с видом — метка района.
    if (!isMobile) {
      await page.goto('/app/reports/all');
      await expect(page.locator('[data-grid]')).toBeVisible();
      await openSearch(page);
      await page.getByRole('searchbox').first().fill(word);
      await expect(
        page
          .locator('[data-grid] [data-id]')
          .filter({ hasText: word })
          .locator('[data-report-place]')
          .first(),
      ).toContainText('Первомайский');
    }

    // Закрыть место текущим месяцем: отчёт следующего месяца места — «Не требуется», текущего — как был.
    const closed = await page.request.put(`/api/contractors/${cp.id}/places/${placeId}`, {
      headers: { origin },
      data: {
        taxOffice: 'ugns-bishkek-perv',
        name: 'Склад',
        from: month,
        to: month,
        types: ['soc'],
        version: 1,
      },
    });
    expect(closed.status(), await closed.text()).toBe(200);
    expect(await placeRows(page, cp.inn)).toEqual(
      expect.arrayContaining([`soc ${month}-01 todo`, `soc ${next}-01 not_required`]),
    );
  });

  test('(доработки 11.12.2026, места учёта, П3–П4) место с «С месяца» три месяца назад: в окне места «Прошлые периоды» — «Создать отчёты и за прошлые периоды: N», с галочкой «Сохранить» создаёт отчёты места за прошлые месяцы; «Кто что сдаёт» — у Соцфонда число «2», по нажатию — основное УГНС и Первомайский, строка открывает отчёт', async ({
    page,
    request,
    baseURL,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Магазин');
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, {
      name,
      taxOfficeCode: 'ugns-bishkek-lenin',
    });
    const month = currentMonth();
    const m3 = shiftMonth(month, -3);
    await assign(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'soc',
      fromMonth: `${m3}-01`,
    });
    // Место с текущего месяца — через API; «С месяца» сдвигаем назад в окне.
    const added = await request.post(`/api/contractors/${cp.id}/places`, {
      headers: { origin },
      data: {
        taxOffice: 'ugns-bishkek-perv',
        name: 'Магазин',
        from: month,
        to: null,
        types: ['soc'],
      },
    });
    expect(added.status(), await added.text()).toBe(200);
    const { placeId } = (await added.json()) as { placeId: string };

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    expect((await placeRows(page, cp.inn)).some((x) => x.startsWith(`soc ${m3}`))).toBe(false);
    const card = await openCard(page, word, cp.id, name);
    await card.locator(`[data-cp-place-edit="${placeId}"]`).click();
    const dialog = page.getByRole('dialog', { name: 'Место учёта', exact: true });
    await expect(dialog.locator('[data-cp-place-dialog]')).toBeVisible();
    await expect(dialog.locator('[data-cp-place-past]')).toHaveCount(0);
    const past = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/contractors/${cp.id}/places/past` &&
        new URL(r.url()).searchParams.get('from') === m3 &&
        r.ok(),
    );
    await dialog.locator('[data-cp-place-from]').fill(m3);
    await dialog.locator('[data-cp-place-from]').blur();
    await past;
    const box = dialog.locator('[data-cp-place-past]');
    await expect(box).toContainText('Прошлые периоды');
    await expect(box).toContainText(/Создать отчёты и за прошлые периоды: \d+/);
    await expect(box.locator('[data-cp-place-past-list]')).toContainText('Соцфонд');
    await box.locator('[data-cp-place-past-check]').getByRole('checkbox').check();
    const saved = page.waitForResponse(
      (r) =>
        r.request().method() === 'PUT' &&
        new URL(r.url()).pathname === `/api/contractors/${cp.id}/places/${placeId}`,
    );
    await dialog.locator('[data-cp-place-ok]').click();
    const res = await saved;
    expect(res.status(), await res.text()).toBe(200);
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: /Место учёта сохранено\. Создано отчётов: \d+/ }),
    ).toBeVisible();
    expect(await placeRows(page, cp.inn)).toEqual(
      expect.arrayContaining([`soc ${m3}-01 todo`, `soc ${month}-01 todo`]),
    );

    // «Кто что сдаёт»: у Соцфонда — «2» (основное и место), список по районам, строка открывает отчёт.
    await page.goto('/app/reports/matrix');
    await expect(page.locator('[data-matrix]')).toBeVisible();
    await openSearch(page);
    await page.getByRole('searchbox').first().fill(word);
    // Поиск применяется после ввода и перерисовывает сетку: окно по районам открываем уже в отфильтрованной
    // (иначе перерисовка закрывает его, docs/typical-mistakes.md № 148).
    await expect(page.locator('[data-matrix-cp]')).toHaveCount(1);
    const row = page.locator(`[data-matrix-cp="${cp.id}"]`);
    const chip = row.locator('[data-matrix-places="soc"]');
    await expect(chip).toHaveText('2');
    await chip.click();
    const list = page.locator('[data-matrix-places-list="soc"]');
    await expect(list).toContainText('Отчёты по районам: 2');
    await expect(list.locator('[data-matrix-place-row="main"]')).toContainText('основное');
    const placeRow = list.locator(`[data-matrix-place-row="${placeId}"]`);
    await expect(placeRow).toContainText('Первомайский');
    await expect(placeRow).toContainText('Магазин');
    await placeRow.click();
    await expect(page.locator('[data-report-card]')).toBeVisible();
  });
});
