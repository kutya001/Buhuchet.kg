import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test';
import { DEMO_PASSWORD, openSearch, phoneSelectMode, signIn, stillElement } from './helpers';
import { asOwner, assign, newContractor, staffIds } from './reports';

// Доработки 03.12.2026, часть Б, П2 (ТЗ ред. 277; прототип v189 `cpParamsDlg`): «Изменить параметры» у
// выбранных контрагентов — что изменить, «Что изменится» и «Пропускаются» с причиной, «Применить», в
// «Истории» каждого — «массовое изменение». Контрагенты — свои на каждый запуск и проект, ищутся по
// своему слову.

type Texts = Record<string, string>;

/** Слово из кириллицы, своё на каждый запуск. */
const uniqueWord = (prefix: string) =>
  `${prefix}${Array.from({ length: 6 }, () => 'абвгдежзиклмнопрстуф'[Math.floor(Math.random() * 20)]).join('')}`;

/** Тексты словаря интерфейса (`GET /api/l10n`): тест не копирует строки экрана. */
async function dictionary(api: APIRequestContext): Promise<Texts> {
  const res = await api.get('/api/l10n');
  expect(res.status()).toBe(200);
  return ((await res.json()) as { texts: Texts }).texts;
}

/** Подстановки `{имя}` в текст словаря. */
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? `{${k}}`));

/**
 * «Применить» одного пользователя идёт по одному (docs/deviations.md п. О-136): копии теста для ПК и
 * телефона работают под одним входом, и чужое «Применить» в ту же секунду даёт 429 — нажать ещё раз.
 */
async function pressApply(
  page: Page,
  button: Locator,
  path = '/api/contractors/bulk-params',
): Promise<void> {
  let last: Response | null = null;
  await expect(async () => {
    const res = page.waitForResponse(
      (r) => new URL(r.url()).pathname === path && r.request().method() === 'POST',
    );
    await button.click();
    last = await res;
    expect(last.status()).not.toBe(429);
  }).toPass({ timeout: 20_000, intervals: [250, 500, 1_000] });
  // Отказ (400, 409) — с причиной, а не «окно не закрылось».
  expect(last!.status(), await last!.text()).toBe(200);
}

interface HistoryEntry {
  entity: string;
  action: string;
  changes: { field: string; from?: unknown; to?: unknown }[];
}

test('(часть Б, П2) «Изменить параметры» у выбранных: «Не менять» у остальных полей, «Что изменится» по каждому параметру, «Пропускаются» с причиной «значение уже такое», «Применить» меняет только тех, кому есть что менять; в истории — «массовое изменение»', async ({
  page,
  request,
  baseURL,
}) => {
  const origin = await asOwner(request, baseURL);
  const word = uniqueWord('Параметры');
  const a = await newContractor(request, origin, { name: `ОсОО «${word} 1»` });
  const b = await newContractor(request, origin, { name: `ОсОО «${word} 2»` });
  // У второго деньги на налоги уже идут на счёт организации: этот параметр у него пропустится.
  // Под тем же входом копия теста другого проекта может в эту секунду «Применять» (429) — повторить.
  await expect(async () => {
    const pre = await request.post('/api/contractors/bulk-params', {
      headers: { origin },
      data: { ids: [b.id], values: { pays: 'org' }, apply: true },
    });
    expect(pre.status(), await pre.text()).toBe(200);
  }).toPass({ timeout: 20_000, intervals: [250, 500, 1_000] });

  await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
  const texts = await dictionary(page.request);
  await page.goto('/app/cps/all');
  const row = (id: string) => page.locator(`[data-grid] [data-id="${id}"]`);
  // Ответ поиска — до галочек (docs/typical-mistakes.md № 27).
  const searched = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/api/contractors' && url.searchParams.get('q') === word;
  });
  await (await openSearch(page)).fill(word);
  expect((await searched).status()).toBe(200);
  await expect(row(a.id)).toBeVisible();
  await expect(row(b.id)).toBeVisible();
  await phoneSelectMode(page);
  for (const cp of [a, b]) {
    await row(cp.id)
      .getByRole('checkbox', { name: /Выбрать/ })
      .check();
  }
  // «Изменить параметры» — первая кнопка панели «Выбрано: N» (ТЗ ред. 277, блок 2, п. 1).
  const bulkBar = page.locator('[data-grid-bulk]');
  await expect(bulkBar.getByRole('button').first()).toHaveText(texts['cp.bulk.params']!);
  await bulkBar.getByRole('button', { name: texts['cp.bulk.params']! }).click();
  const dialog = page.getByRole('dialog', { name: fill(texts['cp.params.title.few']!, { n: 2 }) });

  await test.step('шаг 1: все поля — «Не менять», «Далее» — когда выбрано хоть одно', async () => {
    await expect(dialog.locator('[data-cp-params-form]')).toBeVisible();
    for (const p of ['pays', 'one', 'needf', 'needpf', 'page', 'svc', 'resp']) {
      await expect(dialog.locator(`[data-cp-params="${p}"]`)).toHaveValue('');
    }
    await expect(dialog.locator('[data-cp-params-next]')).toBeDisabled();
    // «Приостановить с месяца» — поле месяца появляется только у этого варианта.
    await dialog.locator('[data-cp-params="svc"]').selectOption('pause');
    await expect(dialog.locator('[data-cp-params-month]')).toBeVisible();
    await dialog.locator('[data-cp-params="svc"]').selectOption('');
    await expect(dialog.locator('[data-cp-params-month]')).toHaveCount(0);
    await dialog.locator('[data-cp-params="pays"]').selectOption('org');
    await dialog.locator('[data-cp-params="needf"]').selectOption('1');
    // «Обязательно требовать файл при оплате налога» (прототип v194).
    await dialog.locator('[data-cp-params="needpf"]').selectOption('1');
    await dialog.locator('[data-cp-params-next]').click();
  });

  await test.step('шаг 2: «Что изменится», «Пропускаются · 1», «Применить: 2»', async () => {
    await expect(dialog.locator('[data-cp-params-plan]')).toBeVisible();
    await expect(dialog.getByText(texts['cp.params.sub_check']!)).toBeVisible();
    await expect(dialog.getByText(texts['cp.params.note']!)).toBeVisible();
    await expect(dialog.locator('[data-cp-params-change="pays"]')).toHaveText(
      `${texts['cp.params.label.pays']}: ${texts['cp.params.opt.pays.org']} — ${fill(texts['cp.count.one']!, { n: 1 })}`,
    );
    await expect(dialog.locator('[data-cp-params-change="needf"]')).toHaveText(
      `${texts['cp.params.label.needf']}: ${texts['cp.params.opt.yes']} — ${fill(texts['cp.count.few']!, { n: 2 })}`,
    );
    await expect(dialog.locator('[data-cp-params-change="needpf"]')).toHaveText(
      `${texts['cp.params.label.needpf']}: ${texts['cp.params.opt.yes']} — ${fill(texts['cp.count.few']!, { n: 2 })}`,
    );
    await expect(dialog.getByText(fill(texts['cp.params.skipped']!, { n: 1 }))).toBeVisible();
    await expect(dialog.locator('[data-cp-params-skipped] li')).toHaveText([
      `ОсОО «${word} 2» — ${texts['cp.params.label.pays']}: ${texts['cp.params.skip.same']}`,
    ]);
    // «Назад» оставляет выбранное.
    await dialog.locator('[data-cp-params-back]').click();
    await expect(dialog.locator('[data-cp-params="pays"]')).toHaveValue('org');
    await dialog.locator('[data-cp-params-next]').click();
    await expect(dialog.locator('[data-cp-params-apply]')).toHaveText(
      fill(texts['cp.params.apply']!, { n: 2 }),
    );
    await pressApply(page, dialog.locator('[data-cp-params-apply]'));
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole('status').getByText(
        fill(texts['cp.params.done']!, {
          changed: fill(texts['cp.count.few']!, { n: 2 }),
          skipped: 0,
        }),
      ),
    ).toBeVisible();
    // Галочки списка сняты.
    await expect(page.locator('[data-grid-bulk]')).toHaveCount(0);
  });

  await test.step('записано у обоих; в истории — пометка «массовое изменение»', async () => {
    for (const [cp, entries] of [
      [a, 1],
      [b, 2],
    ] as const) {
      // Соединение простояло шаги интерфейса — повтор при обрыве (docs/typical-mistakes.md № 26).
      const card = await request.get(`/api/contractors/${cp.id}`, { maxRetries: 2 });
      expect(card.status()).toBe(200);
      expect(await card.json()).toMatchObject({
        paysTo: 'org',
        needReceiptFile: true,
        needPayFile: true,
      });
      const res = await request.get(`/api/contractors/${cp.id}/history`, { maxRetries: 2 });
      expect(res.status()).toBe(200);
      const marked = ((await res.json()) as { items: HistoryEntry[] }).items.filter((e) =>
        e.changes.some((c) => c.field === 'bulk' && c.to),
      );
      // Страницу и обслуживание («Не менять») массовое изменение не трогало.
      expect(marked.filter((e) => e.entity !== 'contractor')).toEqual([]);
      const items = marked;
      const fields = items.flatMap((e) => e.changes.map((c) => c.field));
      expect(fields).toContain('needReceiptFile');
      expect(fields).toContain('needPayFile');
      // У второго «Деньги на налоги» изменились раньше, тоже массово, а в этот раз пропущены.
      expect(fields.filter((f) => f === 'paysTo')).toHaveLength(1);
      expect(items).toHaveLength(entries);
      // У первого — одна запись: только выбранные параметры, «Не менять» у остальных.
      if (cp === a) {
        expect(items[0]!.changes.map((c) => c.field).sort()).toEqual([
          'bulk',
          'needPayFile',
          'needReceiptFile',
          'paysTo',
        ]);
      }
    }
  });
});

/** Прошлый месяц по Бишкеку (UTC+6) — от месяца, который сервер считает текущим. */
const previousMonth = () => {
  const [y, m] = new Date(Date.now() + 6 * 3_600_000)
    .toISOString()
    .slice(0, 7)
    .split('-')
    .map(Number);
  return m === 1 ? `${y! - 1}-12` : `${y}-${String(m! - 1).padStart(2, '0')}`;
};

/** Суммы на экране — с неразрывными пробелами: «5 000» в тексте словаря ищется как «5\s000». */
const spaced = (text: string) =>
  new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s'));

test('(доработки 10.12.2026, блок 1, пункт 4, сценарий приёмки) «Изменить параметры», «Стоимость обслуживания» 5 000 с галочкой «Только тем, у кого ставки нет»: контрагент со ставкой — в «Пропускаются» с причиной «ставка уже есть»; ставка с прошлого месяца (с галочкой «Начислить и за месяцы до заведения в программе») требует причину; на шаге 2 — «Деньги» и строка изменения с долгом «было — станет»; данные изменились до «Применить» — шаг заново с пометкой; после «Применить» ставка только у контрагента без ставки, в истории — «массовое изменение»', async ({
  page,
  request,
  baseURL,
}) => {
  const origin = await asOwner(request, baseURL);
  const staff = await staffIds(request);
  const word = uniqueWord('Ставки');
  const rateName = `ОсОО «${word} со ставкой»`;
  const bareName = `ОсОО «${word} без ставки»`;
  const withRate = await newContractor(request, origin, { name: rateName });
  // Без ставки контрагента заводит бухгалтер: без права «Видеть плату» ставка при заведении не нужна.
  await signIn(page.request, origin, 'alisher', DEMO_PASSWORD);
  const bare = await newContractor(page.request, origin, {
    name: bareName,
    tariff: false,
    responsible: staff.alisher!,
  });

  await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
  const texts = await dictionary(page.request);
  await page.goto('/app/cps/all');
  const row = (id: string) => page.locator(`[data-grid] [data-id="${id}"]`);
  const searched = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/api/contractors' && url.searchParams.get('q') === word;
  });
  await (await openSearch(page)).fill(word);
  expect((await searched).status()).toBe(200);
  await expect(row(withRate.id)).toBeVisible();
  await expect(row(bare.id)).toBeVisible();
  await phoneSelectMode(page);
  for (const cp of [withRate, bare]) {
    await row(cp.id)
      .getByRole('checkbox', { name: /Выбрать/ })
      .check();
  }
  await page
    .locator('[data-grid-bulk]')
    .getByRole('button', { name: texts['cp.bulk.params']! })
    .click();
  const dialog = page.getByRole('dialog', { name: fill(texts['cp.params.title.few']!, { n: 2 }) });
  // Прошлый месяц: контрагент заведён сегодня, начисление за прошлый месяц — только с галочкой «до
  // заведения»; начисление текущего месяца у заведённого сегодня в долг не входит (срок — следующий день
  // оплаты), поэтому «Деньги» считаются по прошлому месяцу.
  const month = previousMonth();

  await test.step('шаг 1: сумма, месяц, галочка «Только тем, у кого ставки нет» отмечена заранее; без причины — «Укажите причину»', async () => {
    await dialog.locator('[data-cp-params="fee"]').selectOption('set');
    const only = dialog.locator('[data-cp-params-fee-only]').getByRole('checkbox');
    await expect(only).toBeChecked();
    await dialog.locator('[data-cp-params-fee-amount]').fill('5000');
    await dialog.locator('[data-cp-params-fee-from]').fill(month);
    await dialog.locator('[data-cp-params-fee-pre]').getByRole('checkbox').check();
    await dialog.locator('[data-cp-params-next]').click();
    // Ставка с прошлого месяца — начисление за прошедшее: без причины дальше не пройти.
    await expect(dialog.getByText(texts['cp.params.err.reason']!)).toBeVisible();
    await expect(dialog.locator('[data-cp-params-plan]')).toHaveCount(0);
    await dialog.locator('[data-cp-params-reason]').fill('договор подписан');
    await dialog.locator('[data-cp-params-next]').click();
  });

  await test.step('шаг 2: «Пропускаются» — контрагент со ставкой; «Деньги» и строка «было → станет»', async () => {
    await expect(dialog.locator('[data-cp-params-plan]')).toBeVisible();
    await expect(dialog.locator('[data-cp-params-change="fee"]')).toContainText(
      `— ${fill(texts['cp.count.one']!, { n: 1 })}`,
    );
    await expect(dialog.locator('[data-cp-params-skipped] li')).toHaveText([
      `${rateName} — ${texts['cp.params.label.fee']}: ${texts['cp.params.skip.has_rate']}`,
    ]);
    const money = dialog.locator('[data-cp-params-money]');
    await expect(money).toContainText(
      spaced(fill(texts['cp.params.money.grow']!, { amount: '5 000 сом' })),
    );
    await expect(money).toContainText(fill(texts['cp.params.money.new_debt.one']!, { n: 1 }));
    const rows = dialog.locator('[data-cp-params-rows]');
    await expect(rows).toContainText(bareName);
    await expect(rows).not.toContainText(rateName);
    await expect(rows).toContainText(spaced(`${texts['cp.params.label.fee']}: — → 5 000 сом`));
    await expect(dialog.locator(`[data-cp-params-row-debt="${bare.id}"]`)).toHaveText(
      /^0,00 → 5\s000,00$/,
    );
    await expect(dialog.locator('[data-cp-params-apply]')).toHaveText(
      fill(texts['cp.params.apply']!, { n: 1 }),
    );
  });

  await test.step('пока окно открыто, контрагента переименовали: «Применить» — «данные изменились», шаг заново', async () => {
    // Блок 4, п. 3: сервер считает шаг заново и, если он другой, ничего не пишет.
    const renamed = `${rateName} новое`;
    const edit = await request.patch(`/api/contractors/${withRate.id}`, {
      headers: { origin },
      data: { version: withRate.version, name: renamed },
    });
    expect(edit.status(), await edit.text()).toBe(200);
    await pressApply(page, dialog.locator('[data-cp-params-apply]'));
    await expect(dialog.locator('[data-cp-params-stale]')).toHaveText(texts['cp.params.stale']!);
    await expect(dialog.locator('[data-cp-params-skipped] li')).toHaveText([
      `${renamed} — ${texts['cp.params.label.fee']}: ${texts['cp.params.skip.has_rate']}`,
    ]);
    await pressApply(page, dialog.locator('[data-cp-params-apply]'));
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole('status').getByText(
        fill(texts['cp.params.done']!, {
          changed: fill(texts['cp.count.one']!, { n: 1 }),
          skipped: 1,
        }),
      ),
    ).toBeVisible();
  });

  await test.step('ставка — только у контрагента без ставки; в его истории — «массовое изменение» с причиной', async () => {
    const list = await request.get('/api/contractors?size=all', { maxRetries: 2 });
    expect(list.status(), await list.text()).toBe(200);
    const items = (
      (await list.json()) as {
        items: { id: string; tariff: { amount: number; period: string; from: string } | null }[];
      }
    ).items;
    expect(items.find((r) => r.id === bare.id)?.tariff).toEqual({
      amount: 500_000,
      period: 'M',
      from: month,
    });
    expect(items.find((r) => r.id === withRate.id)?.tariff?.amount).toBe(1_000_000);
    const res = await request.get(`/api/contractors/${bare.id}/history`, { maxRetries: 2 });
    expect(res.status()).toBe(200);
    const added = (
      (await res.json()) as { items: (HistoryEntry & { reason?: string })[] }
    ).items.filter((e) => e.changes.some((c) => c.field === 'tariffAdded'));
    expect(added).toHaveLength(1);
    expect(added[0]!.changes.map((c) => c.field)).toEqual(
      expect.arrayContaining(['bulk', 'feeFromStart', 'feeDebt']),
    );
    expect(added[0]!.reason).toBe('договор подписан');
  });
});

test('(доработки 19.12.2026, П1, сценарий приёмки) массовое «Месяц без обслуживания»: на шаге проверки у строки контрагента — «удалится отчётов: 1» с галочкой «Удалить уже созданные отчёты без движения» и «Не требуется»: 1 без неё; после «Применить» в истории каждого те же числа', async ({
  page,
  request,
  baseURL,
}) => {
  const origin = await asOwner(request, baseURL);
  const word = uniqueWord('Безобсл');
  const month = previousMonth();
  // Соцфонд с прошлого месяца: его отчёт прошлого месяца — «К сдаче» без движения, удалить можно.
  const cps: { id: string; name: string }[] = [];
  for (const name of [`ОсОО «${word} один»`, `ОсОО «${word} два»`]) {
    const { id } = await newContractor(request, origin, { name });
    await assign(request, origin, {
      contractorId: id,
      reportTypeCode: 'soc',
      fromMonth: `${month}-01`,
    });
    cps.push({ id, name });
  }

  await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
  const texts = await dictionary(page.request);
  await page.goto('/app/cps/all');
  const row = (id: string) => page.locator(`[data-grid] [data-id="${id}"]`);
  const searched = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/api/contractors' && url.searchParams.get('q') === word;
  });
  await (await openSearch(page)).fill(word);
  expect((await searched).status()).toBe(200);
  for (const cp of cps) await expect(row(cp.id)).toBeVisible();
  await phoneSelectMode(page);
  for (const cp of cps) {
    await row(cp.id)
      .getByRole('checkbox', { name: /Выбрать/ })
      .check();
  }
  await page
    .locator('[data-grid-bulk]')
    .getByRole('button', { name: texts['cp.bulk.params']! })
    .click();
  const dialog = page.getByRole('dialog', { name: fill(texts['cp.params.title.few']!, { n: 2 }) });
  const rows = dialog.locator('[data-cp-params-rows]');
  const del = dialog.locator('[data-cp-params-off-del]').getByRole('checkbox');
  // Сколько раз текст виден в строках шага проверки (innerText — без скрытого).
  const seen = (text: string) =>
    expect.poll(async () => (await rows.innerText()).split(text).length - 1);
  const dropText = fill(texts['cp.params.row.off_del']!, { n: 1 });
  const naText = fill(texts['cp.params.row.off_na']!, { n: 1 });

  await test.step('с «Удалить уже созданные отчёты без движения» — у каждой строки «удалится отчётов: 1»', async () => {
    await dialog.locator('[data-cp-params="off"]').selectOption('on');
    await dialog.locator('[data-cp-params-off-month]').fill(month);
    await expect(dialog.locator('[data-cp-params-off-rep]').getByRole('checkbox')).toBeChecked();
    await del.check();
    await dialog.locator('[data-cp-params-reason]').fill('не работали');
    await dialog.locator('[data-cp-params-next]').click();
    await expect(dialog.locator('[data-cp-params-plan]')).toBeVisible();
    for (const cp of cps) await expect(rows).toContainText(cp.name);
    await seen(dropText).toBe(2);
    await expect(rows).not.toContainText(naText);
  });

  await test.step('без неё — «Не требуется»: 1; снова с ней — «Применить»', async () => {
    await dialog.locator('[data-cp-params-back]').click();
    await del.uncheck();
    await dialog.locator('[data-cp-params-next]').click();
    await seen(naText).toBe(2);
    await expect(rows).not.toContainText(dropText);
    await dialog.locator('[data-cp-params-back]').click();
    await del.check();
    await dialog.locator('[data-cp-params-next]').click();
    await seen(dropText).toBe(2);
    await pressApply(page, dialog.locator('[data-cp-params-apply]'));
    await expect(dialog).toBeHidden();
  });

  await test.step('в истории каждого — «Месяц без обслуживания»: удалён 1 отчёт, «Не требуется» — 0', async () => {
    for (const cp of cps) {
      const res = await request.get(`/api/contractors/${cp.id}/history`, { maxRetries: 2 });
      expect(res.status()).toBe(200);
      const feeOff = ((await res.json()) as { items: HistoryEntry[] }).items
        .flatMap((e) => e.changes)
        .find((c) => c.field === 'feeOff');
      expect(feeOff?.to).toMatchObject({ deleted: 1, notRequired: 0 });
    }
  });
});

/** Месяц `YYYY-MM` так, как его вводят в таблицу: «11.2026». */
const dotted = (month: string) => `${month.slice(5)}.${month.slice(0, 4)}`;

/** Вставка из буфера (Ctrl+V из Excel) в то, что сейчас в фокусе: ячейку таблицы или её поле правки. */
async function pasteText(page: Page, text: string): Promise<void> {
  await page.evaluate((t) => {
    const data = new DataTransfer();
    data.setData('text/plain', t);
    (document.activeElement ?? document.body).dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, text);
}

test('(доработки 10.12.2026, блок 1, пункт 3, сценарий приёмки 7) «Заполнить по списку» у 5 контрагентов: столбец сумм вставлен из Excel, неверная ячейка подсвечена и не пускает дальше; месяц раньше заведения — ошибка до галочки «Начислить и за месяцы до заведения в программе»; ставка с прошлого месяца требует причину; на шаге 2 — «Деньги» и у каждого своя строка «новая ставка … (задним числом)» с долгом «было → станет»; после «Применить» у каждого своя ставка, в истории — «массовое изменение» с причиной', async ({
  page,
  request,
  baseURL,
}) => {
  const origin = await asOwner(request, baseURL);
  const staff = await staffIds(request);
  const word = uniqueWord('Список');
  // Без ставки контрагентов заводит бухгалтер (без права «Видеть плату» ставка при заведении не нужна).
  await signIn(page.request, origin, 'alisher', DEMO_PASSWORD);
  const made = [];
  for (let i = 1; i <= 5; i++) {
    made.push(
      await newContractor(page.request, origin, {
        name: `ОсОО «${word} ${i}»`,
        tariff: false,
        responsible: staff.alisher!,
      }),
    );
  }

  await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
  const texts = await dictionary(page.request);
  await page.goto('/app/cps/all');
  const row = (id: string) => page.locator(`[data-grid] [data-id="${id}"]`);
  const searched = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/api/contractors' && url.searchParams.get('q') === word;
  });
  await (await openSearch(page)).fill(word);
  expect((await searched).status()).toBe(200);
  for (const cp of made) await expect(row(cp.id)).toBeVisible();
  await phoneSelectMode(page);
  // Порядок строк окна — как в списке (блок 1, п. 3), а не порядок галочек: галочки — снизу вверх.
  const madeIds = new Set(made.map((cp) => cp.id));
  const listOrder = [
    ...new Set(
      (
        await page
          .locator('[data-grid] [data-id]')
          .evaluateAll((els) => els.map((el) => el.getAttribute('data-id')!))
      ).filter((id) => madeIds.has(id)),
    ),
  ];
  expect(listOrder).toHaveLength(5);
  for (const id of [...listOrder].reverse()) {
    await row(id)
      .getByRole('checkbox', { name: /Выбрать/ })
      .check();
  }
  // Окно открывается, когда пришли текущие значения выбранных (№ 131).
  const current = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === '/api/contractors/bulk-fill/current' &&
      r.request().method() === 'POST',
  );
  await page
    .locator('[data-grid-bulk]')
    .getByRole('button', { name: texts['cp.bulk.fill']! })
    .click();
  const cur = await current;
  expect(cur.status(), await cur.text()).toBe(200);
  const dialog = page.getByRole('dialog', { name: fill(texts['cp.fill.title.many']!, { n: 5 }) });
  const lines = dialog.locator('[data-cp-fill-line]');
  await expect(lines).toHaveCount(5);
  await stillElement(dialog);
  // Суммы вставляются сверху вниз: у i-й строки — 6 000 + 1 000 × i.
  const ids = await lines.evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-cp-fill-line')!),
  );
  expect(ids).toEqual(listOrder);
  const amount = (id: string) => 6_000 + 1_000 * ids.indexOf(id);
  const cell = (id: string, col: string) => dialog.locator(`[data-cp-fill-cell="${id}|${col}"]`);
  const foot = dialog.locator('[data-cp-fill-foot]');
  const next = dialog.locator('[data-cp-fill-next]');
  // Прошлый месяц: контрагенты заведены сегодня — начислить за него можно только с галочкой «до
  // заведения»; ставка с прошлого месяца — начисление за прошедшее, нужна причина.
  const month = previousMonth();

  await test.step('столбец сумм из Excel: «абв» — красная ячейка с причиной, «Дальше» закрыт; вставка заново исправляет', async () => {
    await cell(ids[0]!, 'fee').click();
    await pasteText(page, ['6000', '7000', 'абв', '9000', '10000'].join('\n'));
    await expect(cell(ids[2]!, 'fee')).toHaveAttribute('data-cp-fill-bad', '');
    await expect(cell(ids[2]!, 'fee')).toHaveAttribute('title', texts['cp.fill.err.not_number']!);
    await expect(dialog.locator('[data-cp-fill-bad]')).toHaveCount(1);
    await expect(foot).toHaveText(fill(texts['cp.fill.errors']!, { n: 1 }));
    await expect(next).toBeDisabled();
    await cell(ids[0]!, 'fee').click();
    await pasteText(page, ids.map((id) => String(amount(id))).join('\n'));
    await expect(dialog.locator('[data-cp-fill-bad]')).toHaveCount(0);
    for (const id of ids) await expect(cell(id, 'fee')).toContainText(String(amount(id)));
  });

  await test.step('месяц ставки — прошлый: без галочки «до заведения» все 5 ячеек красные; с галочкой — нужна причина', async () => {
    await cell(ids[0]!, 'from').click();
    await pasteText(page, ids.map(() => dotted(month)).join('\n'));
    await expect(dialog.locator('[data-cp-fill-bad]')).toHaveCount(5);
    await expect(foot).toHaveText(fill(texts['cp.fill.errors']!, { n: 5 }));
    await dialog.locator('[data-cp-fill-pre]').getByRole('checkbox').check();
    await expect(dialog.locator('[data-cp-fill-bad]')).toHaveCount(0);
    await expect(foot).toHaveText(texts['cp.params.err.reason']!);
    await expect(next).toBeDisabled();
    await dialog.locator('[data-cp-fill-reason]').fill('договоры подписаны');
    await expect(next).toBeEnabled();
    // Шаг 2 считает сервер (№ 131): ждать его ответ.
    const plan = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/contractors/bulk-fill' &&
        r.request().method() === 'POST',
    );
    await next.click();
    const res = await plan;
    expect(res.status(), await res.text()).toBe(200);
  });

  await test.step('шаг 2: «Деньги» — долг вырастет на 40 000 сом у 5 контрагентов; у каждого своя строка и долг «было → станет»', async () => {
    await expect(dialog.locator('[data-cp-fill-plan]')).toBeVisible();
    const money = dialog.locator('[data-cp-params-money]');
    await expect(money).toContainText(
      spaced(fill(texts['cp.params.money.grow']!, { amount: '40 000 сом' })),
    );
    await expect(money).toContainText(fill(texts['cp.params.money.new_debt.many']!, { n: 5 }));
    await expect(dialog.locator('[data-cp-fill-skipped]')).toHaveCount(0);
    for (const id of ids) {
      const sum = amount(id).toLocaleString('ru-RU').replace(/\s/g, ' ');
      // «новая ставка 6 000 сом в месяц с ноября 2026 (задним числом)»: месяц — в родительном падеже.
      const line = fill(texts['cp.params.back_value']!, {
        text: fill(texts['cp.fill.line.rate_new']!, {
          amount: `${sum} сом`,
          per: texts['fee.tariffs.per_month']!,
          month: '§',
        }),
      });
      const [before, after] = line.split('§') as [string, string];
      await expect(dialog.locator(`[data-cp-fill-row="${id}"]`)).toHaveText(
        new RegExp(`^${spaced(before).source}\\S+ ${month.slice(0, 4)}${spaced(after).source}$`),
      );
      await expect(dialog.locator(`[data-cp-fill-row-debt="${id}"]`)).toHaveText(
        new RegExp(`^0,00 → ${sum.replace(/ /g, '\\s')},00$`),
      );
    }
    await expect(dialog.locator('[data-cp-fill-apply]')).toHaveText(
      fill(texts['cp.params.apply']!, { n: 5 }),
    );
  });

  await test.step('«Применить»: у каждого своя ставка с прошлого месяца, в истории — «массовое изменение» с причиной', async () => {
    await pressApply(page, dialog.locator('[data-cp-fill-apply]'), '/api/contractors/bulk-fill');
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole('status').getByText(
        fill(texts['cp.params.done']!, {
          changed: fill(texts['cp.count.many']!, { n: 5 }),
          skipped: 0,
        }),
      ),
    ).toBeVisible();
    const list = await request.get('/api/contractors?size=all', { maxRetries: 2 });
    expect(list.status(), await list.text()).toBe(200);
    const items = (
      (await list.json()) as {
        items: { id: string; tariff: { amount: number; period: string; from: string } | null }[];
      }
    ).items;
    const histories = await Promise.all(
      ids.map((id) => request.get(`/api/contractors/${id}/history`, { maxRetries: 2 })),
    );
    for (const [i, id] of ids.entries()) {
      expect(items.find((r) => r.id === id)?.tariff).toEqual({
        amount: amount(id) * 100,
        period: 'M',
        from: month,
      });
      const res = histories[i]!;
      expect(res.status()).toBe(200);
      const added = (
        (await res.json()) as { items: (HistoryEntry & { reason?: string })[] }
      ).items.filter((e) => e.changes.some((c) => c.field === 'tariffAdded'));
      expect(added).toHaveLength(1);
      expect(added[0]!.changes.map((c) => c.field)).toEqual(
        expect.arrayContaining(['bulk', 'feeFromStart', 'feeDebt']),
      );
      expect(added[0]!.reason).toBe('договоры подписаны');
    }
  });
});

test('(24.12.2026, ошибка прототипа) массовая «Дата начала обслуживания» → «Указать дату»: дата в прошлом принимается, завтрашняя — «не может быть позже сегодняшней»; после «Применить» дата новая у обоих', async ({
  page,
  request,
  baseURL,
}) => {
  const origin = await asOwner(request, baseURL);
  const word = uniqueWord('Начало');
  const cps: string[] = [];
  for (const name of [`ОсОО «${word} один»`, `ОсОО «${word} два»`]) {
    // Без стоимости обслуживания: начислений нет, перенос даты проверяется сам по себе.
    cps.push((await newContractor(request, origin, { name, tariffAmount: 0 })).id);
  }
  await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
  const texts = await dictionary(page.request);
  await page.goto('/app/cps/all');
  const row = (id: string) => page.locator(`[data-grid] [data-id="${id}"]`);
  const searched = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/api/contractors' && url.searchParams.get('q') === word;
  });
  await (await openSearch(page)).fill(word);
  expect((await searched).status()).toBe(200);
  for (const id of cps) await expect(row(id)).toBeVisible();
  await phoneSelectMode(page);
  for (const id of cps) {
    await row(id)
      .getByRole('checkbox', { name: /Выбрать/ })
      .check();
  }
  await page
    .locator('[data-grid-bulk]')
    .getByRole('button', { name: texts['cp.bulk.params']! })
    .click();
  const dialog = page.getByRole('dialog', { name: fill(texts['cp.params.title.few']!, { n: 2 }) });
  const next = dialog.locator('[data-cp-params-next]');
  const date = dialog.locator('[data-cp-params-start]');
  await dialog.locator('[data-cp-params="start"]').selectOption('set');
  await dialog.locator('[data-cp-params-reason]').fill('дата по договору');

  // Завтра по Бишкеку (UTC+6) — отказ под полем, выбор «Указать дату» на месте.
  const tomorrow = new Date(Date.now() + 30 * 3_600_000).toISOString().slice(0, 10);
  await date.fill(tomorrow);
  await next.click();
  await expect(dialog.getByText(texts['err.start_future']!)).toBeVisible();
  await expect(dialog.locator('[data-cp-params="start"]')).toHaveValue('set');

  await date.fill('2025-12-01');
  await next.click();
  await expect(dialog.locator('[data-cp-params-change="start"]')).toContainText('01.12.2025');
  await pressApply(page, dialog.locator('[data-cp-params-apply]'));
  await expect(dialog).toBeHidden();
  for (const id of cps) {
    const card = await request.get(`/api/contractors/${id}`, { maxRetries: 2 });
    expect(card.status(), await card.text()).toBe(200);
    expect(((await card.json()) as { startDate: string }).startDate).toBe('2025-12-01');
  }
});
