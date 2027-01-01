import { expect, test, type APIRequestContext } from '@playwright/test';
import { platformAdmin, search } from './admin';
import { uniqueLogin } from './helpers';

// Админка → «Справочники платформы» → «Среднемесячная зарплата» (доработки 04.12.2026, ТЗ «Доработки
// 04.12.2026: взнос ИП за себя…», П5; прототип v192 admin/avg-wage.js; docs/deviations.md п. О-141).
// Справочник — общие данные платформы, поэтому файл — *.shared.spec.ts. Запись теста — без УГНС (справочная,
// расчёт взноса по ней не идёт) и с датой далеко впереди; в конце она удаляется.

type Wage = {
  key: string;
  place: string;
  from: string;
  amount: number | null;
  offices: string[];
  version: number;
};
type Rate = { key: string; from: string; basis: string; version: number };

async function tabData(api: APIRequestContext): Promise<{ items: Wage[]; rates: Rate[] }> {
  const res = await api.get('/api/admin/avg-wages');
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as { items: Wage[]; rates: Rate[] };
}

const wages = async (api: APIRequestContext) => (await tabData(api)).items;

/** Ставка теста — по основанию; убираются и ставки прежних упавших запусков (файл идёт один). */
const RATE_BASIS = 'Тестовая ставка';

/** Убрать записи и ставки теста (тест мог упасть посередине). */
async function cleanup(api: APIRequestContext, origin: string, word: string) {
  const { items, rates } = await tabData(api);
  for (const w of items.filter((x) => x.place.includes(word))) {
    const res = await api.delete(`/api/admin/avg-wages/${w.key}?version=${w.version}`, {
      headers: { origin },
    });
    expect(res.status(), await res.text()).toBe(204);
  }
  for (const r of rates.filter((x) => x.basis.startsWith(RATE_BASIS))) {
    const res = await api.delete(`/api/admin/ip-self-rates/${r.key}?version=${r.version}`, {
      headers: { origin },
    });
    expect(res.status(), await res.text()).toBe(204);
  }
}

test.describe('Админка: «Среднемесячная зарплата» (прототип v192)', () => {
  test('ставка 6 % действует; новая запись без УГНС сохраняется, правится и удаляется, «История изменений» пишет каждое действие; «Значение на новый год» берёт место и УГНС образца с 01.01 следующего года, запись без суммы — предупреждение «Без суммы»; «Новая ставка» сохраняется и удаляется', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    // Запись, «Значение на новый год» и ставка — около десятка шагов с перечитыванием списка: на телефоне
    // в CI это ближе к пределу 30 с.
    test.slow();
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    const word = uniqueLogin('smz');
    const place = `Тестовое место ${word}`;
    await cleanup(page.request, origin, word);
    try {
      await page.goto('/app/pdicts/smz');
      const tab = page.locator('[data-smz-tab]');
      const rates = tab.locator('[data-smz-rates]');
      await expect(rates).toContainText('6 %');
      await expect(rates).toContainText('действует');

      await tab.locator('[data-smz-add]').click();
      const dialog = page.getByRole('dialog', { name: 'Новая запись' });
      const field = (name: string) => dialog.locator(`[data-smz-field="${name}"]`);
      // Сумма не число — ошибка у поля, окно не закрывается.
      await field('place').fill(place);
      await field('from').fill('2031-01-01');
      await field('amount').fill('много');
      await dialog.locator('[data-smz-save]').click();
      await expect(dialog).toContainText('Введите сумму больше 0 или оставьте пусто');
      await field('amount').fill('25 000');
      const created = page.waitForResponse(
        (r) => r.url().endsWith('/api/admin/avg-wages') && r.request().method() === 'POST',
      );
      await dialog.locator('[data-smz-save]').click();
      expect((await created).status()).toBe(200);
      await expect(dialog).toBeHidden();
      const [own] = (await wages(page.request)).filter((w) => w.place === place);
      expect(own).toBeDefined();

      const history = page.locator('[data-pdicts-history]');
      await expect(history).toContainText(
        `Среднемесячная зарплата: добавлена «${place} с 01.01.2031`,
      );

      // Строка — в списке по поиску; окно записи — нажатием на неё.
      await search(page, isMobile, word);
      const row = page.locator(`[data-grid] [data-id="${own!.key}"]`);
      await expect(row).toHaveCount(1);
      await expect(row).toContainText('не привязано');

      // «Значение на новый год»: место и УГНС образца, дата — 01.01 следующего за ним года, сумма пуста;
      // запись без суммы — предупреждение «Без суммы» над списком.
      await row.locator('[data-row-menu]').click();
      await page
        .getByRole('menu', { name: 'Действия' })
        .getByRole('menuitem', { name: /^Значение на новый год/ })
        .click();
      const next = page.getByRole('dialog', { name: 'Новая запись' });
      await expect(next.locator('[data-smz-field="place"]')).toHaveValue(place);
      await expect(next.locator('[data-smz-field="from"]')).toHaveValue('2032-01-01');
      await expect(next.locator('[data-smz-field="amount"]')).toHaveValue('');
      const copied = page.waitForResponse(
        (r) => r.url().endsWith('/api/admin/avg-wages') && r.request().method() === 'POST',
      );
      await next.locator('[data-smz-save]').click();
      expect((await copied).status()).toBe(200);
      await expect(next).toBeHidden();
      await expect(tab.locator('[data-smz-warn="empty"]')).toContainText(/Без суммы: \d+ запис/);
      const copy = (await wages(page.request)).find(
        (w) => w.place === place && w.from === '2032-01-01',
      );
      expect(copy).toMatchObject({ amount: null, offices: [] });
      const gone = await page.request.delete(
        `/api/admin/avg-wages/${copy!.key}?version=${copy!.version}`,
        { headers: { origin } },
      );
      expect(gone.status(), await gone.text()).toBe(204);

      await row.getByText(place).first().click();
      const edit = page.getByRole('dialog', { name: 'Среднемесячная зарплата' });
      await edit.locator('[data-smz-field="amount"]').fill('26 000');
      // «Полная средняя» (v229) — для зарплаты в «Учёте»: не число — ошибка, верная видна в столбце.
      const full = edit.locator('[data-smz-field="fullAmount"]');
      await expect(full).toHaveValue('');
      await full.fill('много');
      await edit.locator('[data-smz-save]').click();
      await expect(edit).toContainText('Введите сумму больше 0 или оставьте пусто');
      await full.fill('41 000');
      const updated = page.waitForResponse(
        (r) =>
          r.url().includes(`/api/admin/avg-wages/${own!.key}`) && r.request().method() === 'PUT',
      );
      await edit.locator('[data-smz-save]').click();
      expect((await updated).status()).toBe(200);
      await expect(edit).toBeHidden();
      await expect(history).toContainText(
        new RegExp(
          `Среднемесячная зарплата: «${place} с 01\\.01\\.2031: 25\\s000\\sсом, полная — как сумма» → «${place} с 01\\.01\\.2031: 26\\s000\\sсом, полная — 41\\s000\\sсом»`,
        ),
      );

      // «Удалить» берёт версию из строки списка: сначала строка с новой суммой.
      await expect(row).toContainText(/26\s000/);
      if (!isMobile) await expect(row).toContainText(/41\s000/);
      await row.locator('[data-row-menu]').click();
      await page
        .getByRole('menu', { name: 'Действия' })
        .getByRole('menuitem', { name: 'Удалить' })
        .click();
      const ask = page.getByRole('dialog', { name: `Удалить «${place}» с 01.01.2031?` });
      await ask.getByRole('button', { name: 'Удалить' }).click();
      await expect(row).toHaveCount(0);
      await expect(history).toContainText(`Среднемесячная зарплата: «${place}» с 01.01.2031`);
      expect((await wages(page.request)).filter((w) => w.place === place)).toEqual([]);

      // «Значение на новый год» у записи с УГНС: те же УГНС выбраны, дата — 01.01.2028; «Отмена» ничего
      // не пишет.
      await search(page, isMobile, 'г. Бишкек');
      const bishkek = page.locator('[data-grid] [data-id="smz-bishkek-2027"]');
      await expect(bishkek).toHaveCount(1);
      await bishkek.locator('[data-row-menu]').click();
      await page
        .getByRole('menu', { name: 'Действия' })
        .getByRole('menuitem', { name: /^Значение на новый год/ })
        .click();
      const nextBishkek = page.getByRole('dialog', { name: 'Новая запись' });
      await expect(nextBishkek.locator('[data-smz-field="place"]')).toHaveValue('г. Бишкек');
      await expect(nextBishkek.locator('[data-smz-field="from"]')).toHaveValue('2028-01-01');
      await expect(nextBishkek.locator('[data-smz-field="amount"]')).toHaveValue('');
      await expect(
        nextBishkek.locator('[data-smz-field="offices"] button[aria-pressed="true"]'),
      ).toHaveCount(4);
      await nextBishkek.getByRole('button', { name: 'Отмена' }).click();
      await expect(nextBishkek).toBeHidden();

      // «Новая ставка»: строка в блоке ставок и в «Истории изменений»; «Удалить» в окне ставки. Дата — своя у
      // ПК и телефона (общая база), ставка — своя у запуска: строка истории прежнего прогона не подойдёт.
      const rateFrom = isMobile ? '2031-02-01' : '2031-01-01';
      const rateDay = isMobile ? '01.02.2031' : '01.01.2031';
      // Обе цифры после запятой — не ноль: экран пишет ставку без нулей на конце (7,90 → «7,9 %»),
      // и строка «7,90 %» в блоке ставок и в истории не нашлась бы (docs/typical-mistakes.md № 111).
      const n = Date.now();
      const pct = `7,${1 + (n % 9)}${1 + (Math.floor(n / 9) % 9)}`;
      await tab.locator('[data-smz-rate-add]').click();
      const rateNew = page.getByRole('dialog', { name: 'Новая ставка взноса ИП за себя' });
      await rateNew.locator('[data-smz-rate-field="from"]').fill(rateFrom);
      await rateNew.locator('[data-smz-rate-field="rate"]').fill(pct);
      await rateNew.locator('[data-smz-rate-field="basis"]').fill(`${RATE_BASIS} ${word}`);
      const rateCreated = page.waitForResponse(
        (r) => r.url().endsWith('/api/admin/ip-self-rates') && r.request().method() === 'POST',
      );
      await rateNew.locator('[data-smz-rate-save]').click();
      expect((await rateCreated).status()).toBe(200);
      await expect(rateNew).toBeHidden();
      await expect(rates).toContainText(`${pct} %`);
      await expect(history).toContainText(
        `Ставка взноса ИП за себя: добавлена ${pct} % с ${rateDay}`,
      );
      await rates.getByText(`${RATE_BASIS} ${word}`).click();
      const rateEdit = page.getByRole('dialog', { name: 'Ставка взноса ИП за себя' });
      await expect(rateEdit.locator('[data-smz-rate-field="basis"]')).toHaveValue(
        `${RATE_BASIS} ${word}`,
      );
      await rateEdit.locator('[data-smz-rate-delete]').click();
      await expect(rateEdit).toBeHidden();
      await expect(rates).not.toContainText(`${pct} %`);
      await expect(history).toContainText(
        `Ставка взноса ИП за себя с ${rateDay} (${pct} %) удалена`,
      );
      expect(
        (await tabData(page.request)).rates.filter((r) => r.basis.startsWith(RATE_BASIS)),
      ).toEqual([]);
    } finally {
      await cleanup(page.request, origin, word);
    }
  });
});
