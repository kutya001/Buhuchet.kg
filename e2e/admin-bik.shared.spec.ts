import { expect, test, type APIRequestContext } from '@playwright/test';
import { platformAdmin, search } from './admin';

// Админка → «Справочники платформы» → «БИК банков» (доработки 19.12.2026, ТЗ «Доработки 19.12.2026: …», П5;
// прототип v107–v108 admin/platform-dicts-bik.js). Справочник — общие данные платформы, поэтому файл —
// *.shared.spec.ts. Новый БИК тест не записывает (удалить БИК нельзя): у нового проверяются ошибки полей.
// Действующий филиал — свой у ПК и телефона; «Закрыть БИК» и «Сделать активным» возвращают его как было,
// а `finally` — даже после падения посередине.

type Bik = {
  bik: string;
  swift: string;
  kind: string;
  name: string;
  address: string;
  status: string;
  successor: string | null;
  bankCode: string | null;
  version: number;
};

async function bikOf(api: APIRequestContext, code: string): Promise<Bik> {
  const res = await api.get('/api/admin/bik');
  expect(res.status(), await res.text()).toBe(200);
  const found = ((await res.json()) as { items: Bik[] }).items.find((x) => x.bik === code);
  expect(found, code).toBeDefined();
  return found!;
}

type Load = { id: string; rolledBackAt: string | null };

async function lastLoad(api: APIRequestContext): Promise<Load | undefined> {
  const res = await api.get('/api/admin/platform-dict-loads?sort=at.desc&size=all');
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { items: Load[] }).items[0];
}

/** Вернуть БИК «Активный» (тест мог упасть после «Закрыть БИК»). */
async function restore(api: APIRequestContext, origin: string, code: string) {
  const x = await bikOf(api, code);
  if (x.status === 'Активный') return;
  const res = await api.put(`/api/admin/bik/${code}`, {
    headers: { origin },
    data: {
      swift: x.swift,
      kind: x.kind,
      name: x.name,
      address: x.address,
      status: 'Активный',
      successor: x.successor ?? '',
      bankCode: x.bankCode ?? '',
      version: x.version,
    },
  });
  expect(res.status(), await res.text()).toBe(200);
}

test.describe('Админка: «БИК банков» (доработки 19.12.2026, П5)', () => {
  test('плашки и список; у нового БИК — «6 цифр» и «Такой БИК уже есть»; «Закрыть БИК» ставит «Закрыт» и пишет историю, «Сделать активным» возвращает; без правок — «Изменений нет»; загрузка выгрузки НБКР показывает «Будет добавлено» и «Будет закрыто», новый БИК — в справочнике поля БИК счёта, откат убирает его; у банка — «Код банка в БИК»', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    // Окно БИК, загрузка файла НБКР с откатом и справочник «Банки» — дольше обычного теста (№ 9).
    test.slow();
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    // Действующие филиалы ОАО «Мбанк» из наполнения, которых не касаются другие тесты.
    const code = isMobile ? '103009' : '103011';
    // Новый БИК загрузки — свой у запуска (кода «199…» у банков нет); откат загрузки его убирает.
    const fresh = `199${String(Date.now()).slice(-3)}`;
    let loadId: string | undefined;
    await restore(page.request, origin, code);
    try {
      await page.goto('/app/pdicts/bik');
      const tab = page.locator('[data-bik-tab]');
      await expect(tab).toContainText('Всего БИК');
      await expect(tab).toContainText('Закрытых');

      await test.step('новый БИК: ошибки полей, окно не закрывается', async () => {
        await tab.locator('[data-bik-add]').click();
        const dialog = page.getByRole('dialog', { name: 'Новый БИК' });
        const field = (name: string) => dialog.locator(`[data-bik-field="${name}"]`);
        await expect(field('kind')).toHaveValue('Филиал банка');
        await expect(field('status')).toHaveValue('Активный');
        await field('bik').fill('12');
        await dialog.locator('[data-bik-save]').click();
        await expect(dialog).toContainText('БИК — 6 цифр');
        await expect(dialog).toContainText('Введите наименование');
        await field('bik').fill(code);
        await field('name').fill('Тестовый филиал');
        await field('successor').fill(code);
        await dialog.locator('[data-bik-save]').click();
        await expect(dialog).toContainText('Такой БИК уже есть');
        await expect(dialog).toContainText('Совпадает с самим БИК');
        await dialog.getByRole('button', { name: 'Отмена' }).click();
        await page
          .getByRole('dialog', { name: 'Закрыть без сохранения?' })
          .getByText('Закрыть', { exact: true })
          .click();
        await expect(dialog).toBeHidden();
      });

      await search(page, isMobile, code);
      const row = page.locator(`[data-grid] [data-id="${code}"]`);
      await expect(row).toHaveCount(1);
      await expect(row).toContainText('ОАО "Мбанк"');
      await expect(row).toContainText('M-Bank');
      const history = page.locator('[data-pdicts-history]');

      await test.step('«Закрыть БИК»: статус «Закрыт», строка в истории', async () => {
        await row.locator('[data-row-menu]').click();
        await page
          .getByRole('menu', { name: 'Действия' })
          .getByRole('menuitem', { name: /^Закрыть БИК/ })
          .click();
        const dialog = page.getByRole('dialog', { name: `Закрыть БИК ${code}` });
        await expect(dialog.locator('[data-bik-field="status"]')).toHaveValue('Закрыт');
        const saved = page.waitForResponse(
          (r) => r.url().includes(`/api/admin/bik/${code}`) && r.request().method() === 'PUT',
        );
        await dialog.getByRole('button', { name: 'Закрыть БИК' }).click();
        expect((await saved).status()).toBe(200);
        await expect(dialog).toBeHidden();
        await expect(page.getByText('БИК закрыт')).toBeVisible();
        await expect(row).toContainText('Закрыт');
        await expect(history).toContainText(`БИК банков: ${code} — статус «Активный» → «Закрыт»`);
        expect((await bikOf(page.request, code)).status).toBe('Закрыт');
      });

      await test.step('«Сделать активным» — сразу, без окна', async () => {
        await row.locator('[data-row-menu]').click();
        await page
          .getByRole('menu', { name: 'Действия' })
          .getByRole('menuitem', { name: 'Сделать активным' })
          .click();
        await expect(page.getByText('БИК снова активный')).toBeVisible();
        await expect(history).toContainText(`БИК банков: ${code} — статус «Закрыт» → «Активный»`);
        await expect.poll(async () => (await bikOf(page.request, code)).status).toBe('Активный');
      });

      await test.step('окно без правок — «Изменений нет»', async () => {
        await expect(row).toContainText('Активный');
        await row.getByText(code).first().click();
        const dialog = page.getByRole('dialog', { name: `БИК ${code}` });
        await expect(dialog.locator('[data-bik-field="bik"]')).toBeDisabled();
        await dialog.locator('[data-bik-save]').click();
        await expect(dialog).toBeHidden();
        await expect(page.getByText('Изменений нет')).toBeVisible();
      });

      await test.step('загрузка выгрузки НБКР как есть: добавится и закроется, откат', async () => {
        const name = (await bikOf(page.request, code)).name;
        await page.locator('[data-io-bar]').getByRole('button', { name: 'Загрузить' }).click();
        const load = page.getByRole('dialog', { name: 'Загрузка: БИК банков' });
        await expect(load).toContainText('строка заголовков ищется сама');
        await load
          .getByLabel('Данные')
          .fill(
            [
              'Справочник БИК участников платёжной системы',
              'БИК*\tТип участника\tНаименование\tСтатус',
              'Бишкек',
              `${fresh}\t3\tТестовый филиал ${fresh}\t1`,
              `${code}\t3\t${name}\t0`,
            ].join('\n'),
          );
        await load.getByRole('button', { name: 'Сравнить' }).click();
        const plates = load.locator('[data-plates]');
        await expect(plates.locator('[data-plate="add"]')).toContainText('1');
        await expect(plates.locator('[data-plate="off"]')).toContainText('Будет закрыто');
        await expect(plates.locator('[data-plate="off"]')).toContainText('1');
        await expect(plates.locator('[data-plate="errors"]')).toContainText('ошибок нет');
        await expect(load).toContainText('Пропущено строк без БИК или с повтором БИК: 1');
        await load.getByRole('button', { name: 'ОК, применить 2' }).click();
        await expect(load).toBeHidden();
        loadId = (await lastLoad(page.request))?.id;
        expect((await bikOf(page.request, fresh)).kind).toBe('Филиал банка');
        expect((await bikOf(page.request, code)).status).toBe('Закрыт');
        // Новый БИК — в справочнике, который читает поле «БИК» счёта организации.
        const list = await page.request.get('/api/bik');
        expect(list.status()).toBe(200);
        const items = ((await list.json()) as { items: { bik: string }[] }).items;
        expect(items.map((x) => x.bik)).toContain(fresh);

        const rolled = await page.request.post(
          `/api/admin/platform-dict-loads/${loadId}/rollback`,
          {
            headers: { origin },
          },
        );
        expect(rolled.status(), await rolled.text()).toBe(200);
        loadId = undefined;
        const after = await page.request.get('/api/admin/bik');
        const bikItems = ((await after.json()) as { items: Bik[] }).items;
        expect(bikItems.map((x) => x.bik)).not.toContain(fresh);
        expect(bikItems.find((x) => x.bik === code)!.status).toBe('Активный');
      });

      await test.step('«Банки»: «Код банка в БИК» у M-Bank (ОАО «Мбанк») — 103', async () => {
        await page.goto('/app/pdicts/banks');
        await search(page, isMobile, 'M-Bank');
        const bank = page.locator('[data-grid] [data-id="БНК-13"]');
        await expect(bank).toHaveCount(1);
        await expect(bank).toContainText('103');
      });
    } finally {
      // Тест упал до отката — откатить свою загрузку (она последняя: shared-тесты идут по одному).
      const last = await lastLoad(page.request);
      if (loadId && last?.id === loadId && !last.rolledBackAt) {
        const back = await page.request.post(`/api/admin/platform-dict-loads/${loadId}/rollback`, {
          headers: { origin },
        });
        expect(back.ok(), await back.text()).toBe(true);
      }
      await restore(page.request, origin, code);
    }
  });
});
