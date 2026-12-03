import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { DEMO_PASSWORD, signIn } from './helpers';
import { asOwner, assign, newContractor, reportsOf } from './reports';

// Доработки 03.12.2026, часть Б, П1 (ТЗ ред. 277; прототип v189 `massAssignDlg`, `maRow`, `maMake`):
// «Назначить отчёт нескольким контрагентам» — «С какого периода»: с прошлого периода новому контрагенту
// создаются отчёты за прошлые периоды, у того, кто вид уже сдаёт, период сдвигается назад («изменится
// период», вопрос «Изменить период назначения?»); «Сразу отметить сданными» — прошлые отчёты «Сдан»; в
// истории — «массовое назначение». Контрагенты — свои на каждый запуск и проект, ищутся по номеру.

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

async function addMenu(page: Page, item: string) {
  await page.getByRole('button', { name: 'Добавить', exact: true }).click();
  await page.getByRole('menu', { name: 'Добавить' }).getByRole('menuitem', { name: item }).click();
}

interface HistoryEntry {
  entity: string;
  action: string;
  changes: { field: string; from?: unknown; to?: unknown }[];
}

async function historyOf(api: APIRequestContext, id: string): Promise<HistoryEntry[]> {
  const res = await api.get(`/api/contractors/${id}/history`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { items: HistoryEntry[] }).items;
}

test('(часть Б, П1) массовое назначение «С прошлого периода»: новому — отчёты за прошлые периоды, у того, кто вид уже сдаёт, период сдвигается назад после вопроса; «Сразу отметить сданными» — прошлые отчёты «Сдан»; в истории — «массовое назначение»', async ({
  page,
  request,
  baseURL,
}) => {
  const origin = await asOwner(request, baseURL);
  const word = uniqueWord('Спрошлого');
  const fresh = await newContractor(request, origin, { name: `ОсОО «${word} 1»` });
  const has = await newContractor(request, origin, { name: `ОсОО «${word} 2»` });
  // Уже сдаёт НДС — с периода, за который сегодня должен быть отчёт.
  await assign(request, origin, { contractorId: has.id, reportTypeCode: 'nds', rate: '12 %' });
  const hasBefore = (await reportsOf(request, has.inn)).filter((r) => r.type.code === 'nds');

  await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
  const texts = await dictionary(page.request);
  await page.goto('/app/reports/matrix');
  await expect(page.locator('[data-matrix]')).toBeVisible();
  await addMenu(page, texts['add.reports.mass']!);
  const dialog = page.getByRole('dialog', { name: texts['report.mass.title']! });
  await expect(dialog.locator('[data-mass-type]')).toHaveValue('nds');
  const row = (id: string) => dialog.locator(`[data-mass-cp="${id}"]`);
  let from = '';

  await test.step('по умолчанию — «С текущего периода»: список прошлых закрыт, уже сдающий не отмечается', async () => {
    await expect(dialog.locator('[data-mass-k="cur"]')).toBeChecked();
    await expect(dialog.locator('[data-mass-from]')).toBeDisabled();
    await expect(dialog.locator('[data-mass-mark]')).toHaveCount(0);
    await expect(row(has.id)).toHaveAttribute('data-mass-row', 'has');
    await expect(row(has.id).locator('input')).toBeDisabled();
    await expect(row(has.id).locator('[data-mass-note]')).toContainText(
      fill(texts['report.mass.since']!, { since: '' }).trim(),
    );
  });

  await test.step('«С прошлого периода»: у уже сдающего — «изменится период», его можно отметить', async () => {
    await dialog.locator('[data-mass-k="old"]').check();
    await expect(dialog.locator('[data-mass-from]')).toBeEnabled();
    // Прошлые периоды — от ближайшего назад; третий заведомо раньше начала уже сдающего.
    from = (await dialog.locator('[data-mass-from] option').nth(2).getAttribute('value'))!;
    await dialog.locator('[data-mass-from]').selectOption(from);
    await expect(row(has.id)).toHaveAttribute('data-mass-row', 'chg');
    await expect(row(has.id)).toContainText(texts['report.mass.change']!);
    await expect(row(has.id).locator('input')).toBeEnabled();
    await expect(row(fresh.id)).toHaveAttribute('data-mass-row', 'new');
    await row(fresh.id).locator('input').check();
    await row(has.id).locator('input').check();
    await expect(dialog.locator('[data-mass-selected]')).toHaveText(
      fill(texts['report.mass.count_change']!, { n: 1, m: 1 }),
    );
    await expect(dialog.locator('[data-mass-will]')).toContainText(
      fill(texts['report.mass.will.few']!, { n: 'N', m: 2, late: 'K' }).split(':')[0]!,
    );
    await dialog.locator('[data-mass-rate]').selectOption('12 %');
    await dialog.locator('[data-mass-mark] input').check();
  });

  await test.step('«Назначить» — вопрос «Изменить период назначения?», «Продолжить»', async () => {
    await dialog.locator('[data-mass-ok]').click();
    const ask = page.getByRole('dialog', { name: texts['report.mass.ask.title']! });
    await expect(ask).toContainText(
      fill(texts['report.mass.ask.text.one']!, { n: 1, count: '' }).split(',')[0]!,
    );
    await ask.getByRole('button', { name: texts['report.mass.ask.ok']! }).click();
    await expect(dialog).toBeHidden();
    const done = fill(texts['report.mass.done_changed']!, {
      text: fill(texts['report.mass.done.one']!, { type: 'НДС', n: 1 }),
      n: 1,
    });
    await expect(page.getByRole('status').getByText(done)).toBeVisible();
  });

  await test.step('отчёты с выбранного периода, прошлые — «Сдан»; в истории — «массовое назначение»', async () => {
    const today = new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 7);
    for (const cp of [fresh, has]) {
      const rows = (await reportsOf(request, cp.inn))
        .filter((r) => r.type.code === 'nds')
        .sort((a, b) => a.periodStart.localeCompare(b.periodStart));
      expect(rows[0]?.periodStart).toBe(from);
      const past = rows.filter(
        (r) =>
          r.periodStart < `${today}-01` &&
          !hasBefore.some((h) => cp === has && h.periodStart === r.periodStart),
      );
      expect(past.length).toBeGreaterThan(0);
      expect(past.every((r) => r.status === 'submitted')).toBe(true);
    }
    const created = (await historyOf(request, fresh.id)).find(
      (e) => e.entity === 'assignment' && e.action === 'create',
    );
    expect(created?.changes.find((c) => c.field === 'bulk')?.to).toBe(true);
    expect(created?.changes.find((c) => c.field === 'fromMonth')?.to).toBe(from);
    const moved = (await historyOf(request, has.id)).find(
      (e) =>
        e.entity === 'assignment' &&
        e.action === 'update' &&
        e.changes.some((c) => c.field === 'bulk'),
    );
    expect(moved?.changes.find((c) => c.field === 'fromMonth')?.to).toBe(from);
    expect(moved?.changes.find((c) => c.field === 'past')?.to).toMatchObject({ marked: true });
  });
});
