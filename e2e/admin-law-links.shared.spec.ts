import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { platformAdmin, search } from './admin';
import { uniqueLogin } from './helpers';

// Админка → «Справочники платформы»: вкладка «Акты и редакции» и окно «Ссылки на закон» записи
// (доработки 30.11.2026, ТЗ «Ссылки на закон у налогов и отчётов», блоки 2–3; прототип v181
// admin/law-admin.js; план разработки 01.12.2026, этап 1, П6–П7). Ссылки записи — общие данные платформы,
// поэтому файл — *.shared.spec.ts, а добавленная ссылка в конце убирается.

type Link = {
  id: string;
  version: number;
  act: string;
  place: string;
  edition: string | null;
  url: string | null;
  exact: boolean;
  opensAt: string;
  verify: boolean;
};

const LINKS = '/api/admin/law-links/report_types/nds';
/** Налог «НДС на облагаемые поставки» — окно налога в «Налогах и ставках» (этап 3, П14). */
const TAX = 'НАЛ-06';
const TAX_LINKS = `/api/admin/law-links/taxes/${encodeURIComponent(TAX)}`;

async function links(api: APIRequestContext, path = LINKS): Promise<Link[]> {
  const res = await api.get(path);
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { links: Link[] }).links;
}

/** Убрать ссылки теста (тест мог упасть посередине): остальные — как были. */
async function cleanup(api: APIRequestContext, origin: string, word: string, path = LINKS) {
  const now = await links(api, path);
  if (!now.some((l) => l.place.includes(word))) return;
  const res = await api.put(path, {
    headers: { origin },
    data: {
      expect: now.map((l) => ({ id: l.id, version: l.version })),
      links: now
        .filter((l) => !l.place.includes(word))
        .map(({ act, place, edition, url, exact, opensAt, verify }) => ({
          act,
          place,
          edition,
          url,
          exact,
          opensAt,
          verify,
        })),
    },
  });
  expect(res.status(), await res.text()).toBe(200);
}

/** Записи «Истории изменений» вида `nds` о ссылках: номера записей. */
async function lawHistoryIds(api: APIRequestContext): Promise<string[]> {
  const res = await api.get('/api/admin/platform-dicts/types/history');
  expect(res.status(), await res.text()).toBe(200);
  const { items } = (await res.json()) as {
    items: { id: string; code: string; changes: { field: string }[] }[];
  };
  return items
    .filter((x) => x.code === 'nds' && x.changes.some((c) => c.field === 'law'))
    .map((x) => x.id);
}

/** Строка вида отчёта после ответа поиска с этим текстом (docs/typical-mistakes.md № 27). */
async function typeRow(page: Page, isMobile: boolean, text: string) {
  const searched = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/api/admin/platform-dicts/types' && url.searchParams.get('q') === text;
  });
  await search(page, isMobile, text);
  expect((await searched).status()).toBe(200);
  const found = page.locator('[data-grid] [data-id="nds"]');
  await expect(found).toHaveCount(1);
  return found;
}

test.describe('Админка: ссылки на закон', () => {
  test('«Акты и редакции»: список актов', async ({ page, baseURL }) => {
    await platformAdmin(page.request, new URL(baseURL!).origin);
    await page.goto('/app/pdicts/acts');
    const grid = page.locator('[data-law-acts]');
    await expect(grid.locator('[data-id="nk"]')).toContainText('Налоговый кодекс');
  });

  test('вид отчёта: «Изменить ссылки» — новая ссылка сохраняется, видна в блоке «Ссылки на закон» и в истории', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    const word = uniqueLogin('law');
    const place = `ст. 1 ${word}`;
    const typeName = await (async () => {
      const res = await page.request.get('/api/admin/platform-dicts/types/nds');
      expect(res.status(), await res.text()).toBe(200);
      return ((await res.json()) as { name: string }).name;
    })();

    try {
      await page.goto('/app/pdicts/types');
      const found = await typeRow(page, isMobile, typeName);
      await found.locator('[data-row-menu]').click();
      await page
        .getByRole('menu', { name: 'Действия' })
        .getByRole('menuitem', { name: 'Изменить' })
        .click();
      const edit = page.getByRole('dialog', { name: typeName });
      const box = edit.locator('[data-law-box="report_types|nds"]');
      await expect(box).toBeVisible();
      const before = (await links(page.request)).length;
      const historyBefore = new Set(await lawHistoryIds(page.request));

      await box.locator('[data-law-edit]').click();
      const dialog = page.locator('[role="dialog"]:has([data-law-dialog])');
      await expect(dialog.locator('[data-law-row]')).toHaveCount(before);
      await dialog.locator('[data-law-add]').click();
      const added = dialog.locator(`[data-law-row="${before}"]`);
      await added.locator('[data-law-field="place"]').fill(place);
      // Адрес не https — ошибка у поля, окно не закрывается.
      await added.locator('[data-law-field="url"]').fill('http://cbd.minjust.gov.kg/3-39');
      const saving = page.waitForResponse(
        (r) => r.url().endsWith(LINKS) && r.request().method() === 'PUT',
      );
      await dialog.locator('[data-law-save]').click();
      await expect(added.locator('[data-law-field="url"]')).toHaveAttribute('aria-invalid', 'true');
      await added.locator('[data-law-field="url"]').fill('');
      await dialog.locator('[data-law-save]').click();
      expect((await saving).status()).toBe(200);
      await expect(dialog).toBeHidden();
      await expect(box.locator('[data-law-link]').filter({ hasText: word })).toHaveCount(1);
      expect((await links(page.request)).at(-1)).toMatchObject({ act: 'nk', place });
      // «История изменений»: новая запись этого сохранения (не чужая такая же строка — № 3), её текст
      // виден на вкладке после закрытия окна вида.
      const fresh = async () =>
        (await lawHistoryIds(page.request)).filter((id) => !historyBefore.has(id));
      await expect.poll(async () => (await fresh()).length).toBe(1);
      await page.keyboard.press('Escape');
      await expect(edit).toBeHidden();
      await expect(
        page
          .getByText(`«${typeName}» — ссылки на закон: было ${before}, стало ${before + 1}`)
          .first(),
      ).toBeVisible();
    } finally {
      await cleanup(page.request, origin, word);
    }
  });

  test('окно налога: после «Сохранить» в «Ссылках на закон» строка «Закон» показывает новую ссылку без перезагрузки', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    // Обновление строки «Закон» в открытом окне налога (docs/deviations.md п. О-124, О-125; план
    // 01.12.2026, этап 3, П14): окно перечитывает ссылки после сохранения (`useLawRefresh`).
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    const word = uniqueLogin('lawtax');
    const place = `ст. 1 ${word}`;
    const taxName = await (async () => {
      const res = await page.request.get('/api/taxes');
      expect(res.status(), await res.text()).toBe(200);
      const { items } = (await res.json()) as { items: { code: string; name: string }[] };
      return items.find((x) => x.code === TAX)!.name;
    })();
    // Короткое название акта новой ссылки (окно ставит новой строке «nk») — из справочника, а не копией.
    const actName = await (async () => {
      const res = await page.request.get('/api/dicts/law');
      expect(res.status(), await res.text()).toBe(200);
      const { acts } = (await res.json()) as { acts: { key: string; shortName: string }[] };
      return acts.find((a) => a.key === 'nk')!.shortName;
    })();
    const before = (await links(page.request, TAX_LINKS)).length;
    // Ссылка из наполнения есть: `toHaveCount(before)` ниже ждёт загрузки каталога до «Сохранить».
    expect(before).toBeGreaterThan(0);

    try {
      await page.goto('/app/pdicts/taxes');
      // Строку — после ответа списка с этим поиском (docs/typical-mistakes.md № 27).
      const searched = page.waitForResponse((r) => {
        const url = new URL(r.url());
        return url.pathname === '/api/admin/tax-ref/taxes' && url.searchParams.get('q') === taxName;
      });
      await search(page, isMobile, taxName);
      expect((await searched).status()).toBe(200);
      const found = page.locator(`[data-grid] [data-id="${TAX}"]`);
      await expect(found).toHaveCount(1);
      await found.getByText(taxName, { exact: true }).click();
      const view = page.getByRole('dialog', { name: taxName });
      const law = view.locator('[data-value-view] [data-law-link]');
      await expect(law).toHaveCount(before);
      await expect(law.filter({ hasText: word })).toHaveCount(0);

      await view.locator('[data-law-edit="taxes"]').click();
      const dialog = page.locator('[role="dialog"]:has([data-law-dialog])');
      await expect(dialog.locator('[data-law-row]')).toHaveCount(before);
      await dialog.locator('[data-law-add]').click();
      await dialog.locator(`[data-law-row="${before}"] [data-law-field="place"]`).fill(place);
      const saving = page.waitForResponse(
        (r) => r.url().endsWith(TAX_LINKS) && r.request().method() === 'PUT',
      );
      await dialog.locator('[data-law-save]').click();
      expect((await saving).status()).toBe(200);
      await expect(dialog).toBeHidden();
      // Окно налога открыто и уже показывает новую ссылку — без перезагрузки и повторного открытия.
      await expect(view).toBeVisible();
      await expect(law).toHaveCount(before + 1);
      await expect(law.filter({ hasText: word })).toContainText(`${actName}, ${place}`);
      expect((await links(page.request, TAX_LINKS)).at(-1)).toMatchObject({ act: 'nk', place });
    } finally {
      await cleanup(page.request, origin, word, TAX_LINKS);
    }
  });
});
