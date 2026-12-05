import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { DEMO_PASSWORD, openSearch, phoneSelectMode, signIn } from './helpers';
import { asOwner, newContractor } from './reports';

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
async function pressApply(page: Page, button: Locator): Promise<void> {
  await expect(async () => {
    const res = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/contractors/bulk-params' &&
        r.request().method() === 'POST',
    );
    await button.click();
    expect((await res).status()).not.toBe(429);
  }).toPass({ timeout: 20_000, intervals: [250, 500, 1_000] });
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
