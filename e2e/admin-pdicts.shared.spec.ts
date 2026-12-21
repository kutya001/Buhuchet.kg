import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { ADMIN_PASSWORD, platformAdmin, search } from './admin';
import { discardChanges, signIn, uniqueLogin } from './helpers';
import { ownOrg } from './requests';

// Админка → «Справочники платформы», часть 1 задачи 2.36 (ТЗ «Админка» → «Справочники платформы»;
// прототип admin/platform-dicts*.js): вкладки по группам с шапкой, правка органов, УГНС и банков, «Запросы»
// организаций с ответом. Справочники общие для всех организаций, поэтому файл — *.shared.spec.ts, а
// добавленные значения в конце удаляются.

type Value = {
  code: string;
  n: number | null;
  name: string;
  used: number;
  version: number;
  data: {
    gnsCode?: string | null;
    site?: string;
    kind?: string;
    byPhone?: boolean;
    adds?: string[];
    act?: string;
    regimes?: string[];
  };
};

/** Значения справочника через API администратора. */
async function values(api: APIRequestContext, dict: string): Promise<Value[]> {
  const res = await api.get(`/api/admin/platform-dicts/${dict}?size=all`);
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { items: Value[] }).items;
}

/** Удалить значение, если тест его оставил (упал посередине). */
async function cleanup(api: APIRequestContext, origin: string, dict: string, name: string) {
  for (const x of (await values(api, dict)).filter((v) => v.name.startsWith(name))) {
    const res = await api.delete(
      `/api/admin/platform-dicts/${dict}/${encodeURIComponent(x.code)}`,
      {
        headers: { origin },
        params: { version: x.version },
      },
    );
    expect(res.ok(), await res.text()).toBe(true);
  }
}

/**
 * Строка списка по коду; на телефоне и ПК — `[data-id]`. `list` — адрес списка вкладки: тогда строка
 * берётся после ответа поиска с этим текстом. Без него строку из прежнего ответа (прежний поиск — начало
 * нового, или список без поиска) можно нажать раньше, чем придёт ответ поиска (поиск уходит через
 * 300 мс) — меню строки открывается по прежней записи (docs/typical-mistakes.md № 27).
 */
async function row(page: Page, isMobile: boolean, text: string, code: string, list?: string) {
  const searched = list
    ? page.waitForResponse((r) => {
        const url = new URL(r.url());
        return url.pathname === list && url.searchParams.get('q') === text;
      })
    : null;
  await search(page, isMobile, text);
  if (searched) expect((await searched).status()).toBe(200);
  const found = page.locator(`[data-grid] [data-id="${code}"]`);
  await expect(found).toHaveCount(1);
  return found;
}

/** Список вкладки «Органы». */
const ORGANS_LIST = '/api/admin/platform-dicts/organs';

/** Пункт меню «Действия» строки. */
async function rowAction(page: Page, found: ReturnType<Page['locator']>, name: string) {
  await found.locator('[data-row-menu]').click();
  return page.getByRole('menu', { name: 'Действия' }).getByRole('menuitem', { name });
}

/** Пункт меню «Добавить»: на вкладках справочников в нём ещё «Выгрузить в Excel» и «Загрузить из Excel». */
async function addMenu(page: Page, item: string) {
  await page.getByRole('button', { name: 'Добавить', exact: true }).click();
  await page.getByRole('menu', { name: 'Добавить' }).getByRole('menuitem', { name: item }).click();
}

test.describe('Админка: справочники платформы', () => {
  test('(п. 37) ряд вкладок «Справочники платформы» разделён по группам, у вкладки шапка с пояснением', async ({
    page,
    baseURL,
  }) => {
    await platformAdmin(page.request, new URL(baseURL!).origin);
    await page.goto('/app/pdicts/organs');
    const tabs = page.getByRole('tablist', { name: 'Справочники платформы' });
    // Шесть групп — пять черт между ними.
    await expect(tabs.locator('[data-tab-sep]')).toHaveCount(5);
    await expect(tabs.locator('a[href="/app/pdicts/organs"]')).toHaveAttribute(
      'title',
      'Органы и банки · Органы',
    );
    const head = page.locator('[data-pdicts-head]');
    await expect(head).toContainText('Органы и банки · Органы');
    await expect(head).toContainText('Где используется:');
    // «Причины изменения срока» описаны вместе с «Категориями задач» (прототип).
    await page.goto('/app/pdicts/reasons');
    await expect(head).toContainText('Работа системы · Категории задач');
    await expect(page.getByText('Шаблон для организаций: причины')).toBeVisible();
  });

  test('(п. 37) «Налоги и ставки»: строка налога открывает ту же форму просмотра налога; ставки единого налога и налога на имущество, размер бизнеса', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    await platformAdmin(page.request, new URL(baseURL!).origin);
    await page.goto('/app/pdicts/taxes');
    await expect(page.getByText('Справка по НК КР (ред. 06.08.2026 № 145)')).toBeVisible();
    for (const title of [
      'Налоги и обязательные платежи',
      'Ставки единого налога (ст. 423)',
      'Ставки налога на имущество (ст. 379)',
      'Размер бизнеса (ст. 4)',
    ]) {
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
    }
    // Над ставками единого налога — кто не может его применять; размер бизнеса — «правило; примечание».
    await expect(page.getByText('Кто не может применять ЕН (ст. 419 ч. 2)')).toBeVisible();
    await expect(
      page.getByText(
        'выручка за 12 месяцев до 8 млн сом; единый налог и налог с продаж — ежеквартально',
      ),
    ).toBeVisible();
    // Ставки на имущество — сомы за м²: с копейками только дробные.
    const city = page.locator('[data-grid] [data-id="ИМН-01"]');
    await expect(city).toContainText('г. Джалал-Абад');
    await expect(city).toContainText('50,50');
    await expect(city).not.toContainText('116,00');

    const tax = await row(page, isMobile, 'НДС на облагаемые', 'НАЛ-06');
    await expect(tax).toContainText('Сверить');
    await tax.getByText('НДС на облагаемые поставки', { exact: true }).click();
    const view = page.getByRole('dialog', { name: 'НДС на облагаемые поставки' });
    await expect(view).toContainText(
      'НАЛ-06 · Общегосударственные налоги · справочник платформы «Налоги и ставки»',
    );
    for (const section of ['Что это', 'Кто платит и с чего', 'Ставки', 'Сроки']) {
      await expect(view.getByText(section, { exact: true }).first()).toBeVisible();
    }
    await view.getByRole('button', { name: 'Закрыть' }).last().click();
    await expect(view).toBeHidden();
    // То же — «Открыть» в действиях строки.
    await (await rowAction(page, tax, 'Открыть')).click();
    await expect(view).toBeVisible();
  });

  test('(доработки 20.12.2026, налоги, Д1 п. 3) ставка единого налога: «Ставки по датам» — период без дат не сохраняется; в таблице ставка на сегодня и «есть ставки по датам»; без периодов — снова одна ставка', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    // ЕНС-10 (сауны и бани) другие тесты не берут; файл общий — периоды убираются и при падении.
    const RATE = '/api/admin/platform-enrates/ЕНС-10';
    try {
      await page.goto('/app/pdicts/taxes');
      const found = page.locator('[data-grid] [data-id="ЕНС-10"]');
      await expect(found).toContainText('5 %');
      await expect(found.locator('[data-en-dated]')).toHaveCount(0);
      const open = async () => {
        await (await rowAction(page, found, 'Виды деятельности (ГКЭД)')).click();
        const dialog = page.getByRole('dialog', { name: /^ЕНС-10 · / });
        await expect(dialog.locator('[data-en-periods]')).toBeVisible();
        return dialog;
      };

      let dialog = await open();
      await dialog.getByRole('button', { name: 'Добавить период' }).click();
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog.getByText('У периода 1 укажите хотя бы одну дату')).toBeVisible();
      const period = dialog.locator('[data-en-period="0"]');
      await period.getByLabel('Действует с').fill('2020-01-01');
      await period.getByLabel('Ставка', { exact: true }).fill('9,5');
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog).toBeHidden();
      await expect(found).toContainText('9,5 %');
      await expect(found.locator('[data-en-dated]')).toHaveText('есть ставки по датам');

      dialog = await open();
      await dialog.getByRole('button', { name: 'Удалить период 1' }).click();
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog).toBeHidden();
      await expect(found.locator('[data-en-dated]')).toHaveCount(0);
      await expect(found).not.toContainText('9,5 %');
      await expect(found).toContainText('5 %');
    } finally {
      const res = await page.request.get(RATE, { maxRetries: 2 });
      expect(res.status(), await res.text()).toBe(200);
      const rate = (await res.json()) as {
        gked: { in: string[]; ex: string[] } | null;
        periods: unknown[];
        version: number;
      };
      if (rate.periods.length) {
        const back = await page.request.put(`${RATE}/gked`, {
          headers: { origin },
          data: {
            gked: { in: rate.gked?.in ?? [], ex: rate.gked?.ex ?? [] },
            periods: [],
            version: rate.version,
          },
        });
        expect(back.status(), await back.text()).toBe(200);
      }
    }
  });

  test('(проверка задачи #92) органы: добавить с телефоном, повтор названия — ошибка, «Выше», переименовать, отключить, удалить только неиспользуемое; история', async ({
    page,
    baseURL,
    isMobile,
  }, testInfo) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    const name = `Минэкономики ${testInfo.project.name} ${Date.now()}`;
    const before = await values(page.request, 'organs');
    const taken = before[0]!.name;
    const toast = (text: string) => page.getByRole('status').filter({ hasText: text });

    try {
      await page.goto('/app/pdicts/organs');
      await expect(page.locator('[data-grid] [data-id]').first()).toBeVisible();
      await addMenu(page, 'Значение');
      const dialog = page.getByRole('dialog', { name: 'Новое значение · Органы' });
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog.getByText('Введите название')).toBeVisible();
      await dialog.getByLabel('Название').fill(taken);
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog.getByText('Такое значение уже есть')).toBeVisible();
      await dialog.getByLabel('Название').fill(name);
      await dialog.getByRole('button', { name: 'Добавить телефон' }).click();
      await dialog.getByLabel('Подпись').fill('Приёмная');
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog.getByText('Введите номер')).toBeVisible();
      await dialog.getByLabel('Номер').fill('+996 312 62 05 10');
      await dialog.getByLabel('Сайт').fill('mineconom.gov.kg');
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog).toBeHidden();
      await expect(toast('Сохранено')).toBeVisible();

      const created = (await values(page.request, 'organs')).find((x) => x.name === name)!;
      expect(created.n).toBe(before.length + 1);
      // Сайт без протокола сохраняется с https:// — у организации он открывается ссылкой.
      expect(created.data.site).toBe('https://mineconom.gov.kg');
      let found = await row(page, isMobile, name, created.code, ORGANS_LIST);
      // «№» — первый столбец таблицы (вид закреплён: «Таблица» и на телефоне, как в прототипе);
      // перед ним — галочка массовых действий, у ячеек данных есть title.
      const n = found.locator('td[title]').first();
      await expect(n).toHaveText(String(created.n));
      // Последнее значение ниже не опустить.
      await expect(await rowAction(page, found, 'Ниже')).toBeDisabled();
      await page
        .getByRole('menu', { name: 'Действия' })
        .getByRole('menuitem', { name: 'Выше' })
        .click();
      await expect(n).toHaveText(String(created.n! - 1));
      const history = page.locator('[data-pdicts-history]');
      await expect(history).toContainText(
        `Органы: «${name}» перемещено с № ${created.n} на № ${created.n! - 1}`,
      );

      await (await rowAction(page, found, 'Переименовать')).click();
      const edit = page.getByRole('dialog', { name: 'Изменить' });
      await expect(edit).toContainText('Новое название увидят все организации');
      await expect(edit.getByLabel('Номер')).toHaveValue('+996 312 62 05 10');
      await edit.getByLabel('Название').fill(`${name} (ред.)`);
      await edit.getByRole('button', { name: 'Сохранить' }).click();
      await expect(edit).toBeHidden();
      await expect(history).toContainText(`Органы: «${name}» → «${name} (ред.)»`);

      found = await row(page, isMobile, `${name} (ред.)`, created.code, ORGANS_LIST);
      await (await rowAction(page, found, 'Отключить')).click();
      await expect(toast('Значение отключено')).toBeVisible();
      await expect(found).toContainText('Отключено');
      await expect(history).toContainText(`«${name} (ред.)» отключено (было: активно)`);
      await (await rowAction(page, found, 'Включить')).click();
      await expect(found).toContainText('Активно');

      await (await rowAction(page, found, 'Удалить')).click();
      const ask = page.getByRole('dialog', { name: `Удалить «${name} (ред.)»?` });
      await expect(ask).toContainText('Значение нигде не используется и будет удалено.');
      await ask.getByRole('button', { name: 'Удалить' }).click();
      await expect(toast('Удалено')).toBeVisible();
      await expect(found).toHaveCount(0);
      await expect(history).toContainText(`Органы: «${name} (ред.)» удалено`);

      // Орган, к которому привязаны виды отчётов, удалить нельзя — только отключить.
      const used = before.find((x) => x.used > 0)!;
      found = await row(page, isMobile, used.name, used.code);
      const remove = await rowAction(page, found, 'Удалить');
      await expect(remove).toBeDisabled();
      await expect(remove).toContainText(
        `Используется в ${used.used} записях — можно только отключить`,
      );
    } finally {
      await cleanup(page.request, origin, 'organs', name);
    }
  });

  test('(проверка задачи #92) УГНС: код ГНС — три цифры или пусто, повтор кода — ошибка; без кода — «—»', async ({
    page,
    baseURL,
    isMobile,
  }, testInfo) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    const name = `УГНС по новому району ${testInfo.project.name} ${Date.now()}`;
    const taken = (await values(page.request, 'ugns')).find((x) => x.data.gnsCode)!.data.gnsCode!;

    try {
      await page.goto('/app/pdicts/ugns');
      await expect(page.getByText('Налоговые органы: республиканские управления')).toBeVisible();
      await addMenu(page, 'Налоговый орган');
      const dialog = page.getByRole('dialog', { name: 'Новый налоговый орган' });
      await expect(dialog.getByLabel('Регион')).toHaveValue('г. Бишкек');
      await dialog.getByLabel('Код').fill('12');
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog.getByText('Ровно три цифры')).toBeVisible();
      await expect(dialog.getByText('Введите краткое название')).toBeVisible();
      await dialog.getByLabel('Код').fill(taken);
      await dialog.getByLabel('Полное название').fill(name);
      await dialog.getByLabel('Краткое название').fill('Новый р-н');
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog.getByText('Такой код уже есть')).toBeVisible();
      await dialog.getByLabel('Код').fill('');
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog).toBeHidden();

      const created = (await values(page.request, 'ugns')).find((x) => x.name === name)!;
      expect(created).toMatchObject({ n: null, data: { gnsCode: null } });
      const found = await row(page, isMobile, name, created.code);
      await expect(found).toContainText('—');
      // У УГНС нет «№» и «Выше»/«Ниже»: список — по региону (решение заказчика, deviations Д-2).
      await found.locator('[data-row-menu]').click();
      const menu = page.getByRole('menu', { name: 'Действия' });
      await expect(menu.getByRole('menuitem', { name: 'Изменить' })).toBeVisible();
      await expect(menu.getByRole('menuitem', { name: 'Выше' })).toHaveCount(0);
      await page.keyboard.press('Escape');
    } finally {
      await cleanup(page.request, origin, 'ugns', name);
    }
  });

  test('(проверка задачи #92) банковские провайдеры: «Тип» и «Переводы по номеру телефона», у кошелька код КШЛ', async ({
    page,
    baseURL,
    isMobile,
  }, testInfo) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    const name = `Кошелёк ${testInfo.project.name} ${Date.now()}`;

    try {
      await page.goto('/app/pdicts/banks');
      await expect(page.locator('[data-grid] [data-id]').first()).toBeVisible();
      await addMenu(page, 'Значение');
      const dialog = page.getByRole('dialog', { name: 'Новое значение · Банковские провайдеры' });
      await dialog.getByLabel('Название').fill(name);
      await dialog.getByLabel('Тип').selectOption({ label: 'Электронный кошелёк' });
      await dialog.getByRole('switch', { name: /Переводы по номеру телефона/ }).check();
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog).toBeHidden();

      const created = (await values(page.request, 'banks')).find((x) => x.name === name)!;
      expect(created).toMatchObject({ data: { kind: 'wallet', byPhone: true } });
      expect(created.code).toMatch(/^КШЛ-\d{2}$/);
      const found = await row(page, isMobile, name, created.code);
      await expect(found).toContainText('Электронный кошелёк');
      await expect(found).toContainText('Да');
      await expect(await rowAction(page, found, 'Изменить')).toBeVisible();
      await page.keyboard.press('Escape');
    } finally {
      await cleanup(page.request, origin, 'banks', name);
    }
  });

  test('(доработки 28.11.2026, блок 3, п. 5) «Добавить в справочник»: окно справочника заполнено из запроса, после «Сохранить» запрос «Добавлено» со ссылкой «Запись»; автор видит её в карточке', async ({
    page,
    baseURL,
    playwright,
  }) => {
    // Своя организация, свой администратор платформы и смена входа — дольше обычного.
    test.slow();
    const origin = new URL(baseURL!).origin;
    const admin = await playwright.request.newContext({ baseURL });
    const name = `Причина ${uniqueLogin('r')}`;
    try {
      // Запрос — от своей организации теста (демо-организация запросы не отправляет).
      const org = await ownOrg(admin, page.request, origin);
      const made = await page.request.post('/api/requests', {
        headers: { origin },
        data: { kind: 'dict', formId: 'reason', form: { name }, where: null },
      });
      expect(made.status(), await made.text()).toBe(201);
      const { id, no } = (await made.json()) as { id: string; no: number };

      await signIn(page.request, origin, org.admin, ADMIN_PASSWORD);
      await page.goto(`/app/reqs/new?rq=${id}`);
      const card = page.getByRole('dialog', { name: `№ ${no} · ${name}` });
      await card.locator('[data-rq-add]').click();
      const value = page.getByRole('dialog', { name: /Новое значение/ });
      await expect(value.getByLabel('Название')).toHaveValue(name);
      await value.getByRole('button', { name: 'Сохранить' }).click();
      await expect(value).toBeHidden();
      await expect(
        page.getByRole('status').filter({ hasText: `Запрос № ${no}: Добавлено` }),
      ).toBeVisible();
      await expect(card.locator('[data-rq-step="added"][data-cur]')).toBeVisible();
      await expect(card.locator('[data-rq-link]')).toContainText(name);
      expect((await values(page.request, 'reasons')).some((x) => x.name === name)).toBe(true);

      await page.goto('about:blank');
      await signIn(page.request, origin, org.owner, org.password);
      const mine = (await (await page.request.get(`/api/requests/${id}`)).json()) as {
        status: string;
        addedLink: { name: string } | null;
      };
      expect(mine).toMatchObject({ status: 'added', addedLink: { name } });
    } finally {
      // Уборка — уже вошедшим администратором (`admin`), после ухода со страницы: запрос открытой
      // страницы не тронет сеанс.
      await page.goto('about:blank');
      await cleanup(admin, origin, 'reasons', name);
      await admin.dispose();
    }
  });
  test('(проверка задачи #92) режимы и основания: полное название режима обязательно; виды отчётов основания — из сквозных', async ({
    page,
    baseURL,
    isMobile,
  }, testInfo) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    const regime = `Режим ${testInfo.project.name} ${Date.now()}`;
    const base = `Основание ${testInfo.project.name} ${Date.now()}`;
    const options = await page.request.get('/api/admin/platform-dicts/report-type-options');
    const type = (
      (await options.json()) as { items: { kind: string; active: boolean; shortName: string }[] }
    ).items.find((x) => x.kind === 'cross' && x.active)!;

    try {
      await page.goto('/app/pdicts/regimes');
      await expect(page.getByText('Состав — по ст. 46 НК КР')).toBeVisible();
      await addMenu(page, 'Режим');
      const dialog = page.getByRole('dialog', { name: 'Новый режим' });
      await dialog.getByLabel('Краткое название').fill(regime);
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog.getByText('Введите полное название')).toBeVisible();
      await dialog.getByLabel('Полное название').fill(`${regime} — полное`);
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog).toBeHidden();
      const created = (await values(page.request, 'regimes')).find((x) => x.name === regime)!;
      expect(created.code).toMatch(/^РЕЖ-\d{2}$/);
      const found = await row(page, isMobile, regime, created.code);
      await expect(found).toContainText('Специальный');

      await page.goto('/app/pdicts/bases');
      await addMenu(page, 'Основание');
      const baseDialog = page.getByRole('dialog', { name: 'Новое основание' });
      await baseDialog.getByLabel('Название').fill(base);
      await baseDialog
        .getByRole('group', { name: 'Виды отчётов' })
        .getByRole('button', { name: type.shortName, exact: true })
        .click();
      await baseDialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(baseDialog).toBeHidden();
      const saved = (await values(page.request, 'bases')).find((x) => x.name === base)!;
      const baseRow = await row(page, isMobile, base, saved.code);
      await expect(baseRow).toContainText(type.shortName);
      // Основание с видом отчёта «используется» — удалить нельзя, пока связь есть; у оснований нет
      // «Выше»/«Ниже» (docs/deviations.md п. Д-2).
      await expect(await rowAction(page, baseRow, 'Удалить')).toBeDisabled();
      await expect(
        page.getByRole('menu', { name: 'Действия' }).getByRole('menuitem', { name: 'Выше' }),
      ).toHaveCount(0);
      await page.keyboard.press('Escape');
    } finally {
      await cleanup(page.request, origin, 'regimes', regime);
      for (const x of (await values(page.request, 'bases')).filter((v) => v.name === base)) {
        await page.request.put(`/api/admin/platform-dicts/bases/${encodeURIComponent(x.code)}`, {
          headers: { origin },
          data: { name: x.name, types: [], version: x.version },
        });
      }
      await cleanup(page.request, origin, 'bases', base);
    }
  });

  test('(проверка задачи #92) льготы и статусы: «Что даёт» обязательно, тип, отчёты и «Меняет сроки»; после правки сроков — строка в истории', async ({
    page,
    baseURL,
    isMobile,
  }, testInfo) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    const name = `Статус ${testInfo.project.name} ${Date.now()}`;

    try {
      await page.goto('/app/pdicts/benefits');
      await expect(page.getByText('Признаки контрагента, от которых зависят ставки')).toBeVisible();
      await addMenu(page, 'Льгота или статус');
      const dialog = page.getByRole('dialog', { name: 'Новая льгота или статус' });
      await dialog.getByLabel('Название').fill(name);
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog.getByText('Опишите, что даёт статус')).toBeVisible();
      await dialog.getByLabel('Что даёт').fill('Сдача НДС до последнего дня');
      await dialog
        .getByLabel('Тип')
        .selectOption({ label: 'Статус — льгот не даёт, меняет отчёты или сроки' });
      await dialog
        .getByRole('group', { name: 'Отчёты, которые статус добавляет' })
        .getByRole('button', { name: 'Соцфонд', exact: true })
        .click();
      // «Меняет сроки»: без нового срока — подсказка, с ним — строка с правилом словами.
      await expect(dialog.getByText('Сроки не меняет')).toBeVisible();
      await dialog.getByLabel('Вид отчёта', { exact: true }).selectOption({ label: 'НДС' });
      await dialog.getByRole('button', { name: 'Добавить', exact: true }).click();
      await expect(
        page.getByText('Выберите вид отчёта и новый срок сдачи или уплаты'),
      ).toBeVisible();
      await dialog.getByLabel('Срок сдачи').selectOption({ label: 'сдача до последнего дня' });
      await dialog.getByLabel('Срок уплаты').selectOption({ label: 'уплата до 25-го' });
      await dialog.getByRole('button', { name: 'Добавить', exact: true }).click();
      await expect(dialog.locator('[data-due-rule]')).toHaveText(
        /НДС\s*сдача — до последнего дня месяца после отчётного; уплата — до 25-го числа месяца после отчётного/,
      );
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog).toBeHidden();
      const created = (await values(page.request, 'benefits')).find((x) => x.name === name)!;
      expect(created.code).toMatch(/^ЛЬГ-\d{2}$/);
      expect(created.data).toMatchObject({ kind: 'status', adds: ['soc'] });

      // Убрать срок — в истории «сроки по статусу пересчитаны» (прототип benefitDlg).
      const found = await row(page, isMobile, name, created.code);
      await (await rowAction(page, found, 'Изменить')).click();
      const edit = page.getByRole('dialog', { name });
      await edit.locator('[data-due-rule]').getByRole('button', { name: 'Убрать' }).click();
      await expect(edit.getByText('Сроки не меняет')).toBeVisible();
      await edit.getByRole('button', { name: 'Сохранить' }).click();
      await expect(edit).toBeHidden();
      await expect(
        page.getByText(`«${name}» изменено, сроки по статусу пересчитаны у 0 отчётов`),
      ).toBeVisible();
    } finally {
      await cleanup(page.request, origin, 'benefits', name);
    }
  });

  test('(проверка задачи #92) виды отчётов: краткое название и «Что нужно сделать» обязательны, режимный — с режимом, «Что уплачивается» и график оплаты; правка срока — предупреждение и строка в истории', async ({
    page,
    baseURL,
    isMobile,
  }, testInfo) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    const name = `Вид ${testInfo.project.name} ${Date.now()}`;
    const short = `В-${Date.now() % 100000}`;

    try {
      await page.goto('/app/pdicts/types');
      await expect(page.getByText('Единый каталог для всех организаций.')).toBeVisible();
      await addMenu(page, 'Вид отчёта');
      const dialog = page.getByRole('dialog', { name: 'Новый вид отчёта' });
      await dialog.getByRole('textbox', { name: 'Название', exact: true }).fill(name);
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog.getByText('Введите краткое название')).toBeVisible();
      await expect(dialog.getByText('Выберите, что нужно сделать')).toBeVisible();
      await dialog.getByLabel('Краткое название').fill(short);
      // «Сдача + уплата» — сразу платёж с названием вида; режимный без режима — ошибка.
      await dialog
        .getByRole('group', { name: 'Что нужно сделать' })
        .getByRole('button', { name: 'Сдача + уплата' })
        .click();
      await expect(dialog.getByLabel('Платёж')).toHaveValue(name);
      await dialog.getByLabel('Тип', { exact: true }).selectOption({ label: 'Режимный' });
      await dialog.getByLabel('График оплаты').fill('20/03');
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog.getByText('Выберите хотя бы один режим')).toBeVisible();
      await expect(dialog.getByText('Формат: ДД.ММ через точку с запятой')).toBeVisible();
      await dialog
        .getByRole('group', { name: 'Применимые режимы' })
        .getByRole('button', { name: 'ОНР', exact: true })
        .click();
      await dialog.getByLabel('График оплаты').fill('20.03; 20.09');
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog).toBeHidden();
      const created = (await values(page.request, 'types')).find((x) => x.name === name)!;
      expect(created.code).toMatch(/^type-[0-9a-f]{8}$/);
      expect(created.data).toMatchObject({
        act: 'both',
        kind: 'regime',
        regimes: ['РЕЖ-01'],
        paySchedule: [
          [3, 20],
          [9, 20],
        ],
      });

      // Правка правила срока — предупреждение о пересчёте; в истории — поле «было → стало».
      const found = await row(page, isMobile, name, created.code);
      await (await rowAction(page, found, 'Изменить')).click();
      const edit = page.getByRole('dialog', { name });
      await edit.getByLabel('Срок сдачи: N-е число').fill('15');
      await expect(
        edit.getByText(
          'Правило срока изменится: сроки пересчитаются у 0 несданных отчётов. Сданные не меняются.',
        ),
      ).toBeVisible();
      await edit.getByRole('button', { name: 'Сохранить' }).click();
      await expect(edit).toBeHidden();
      await expect(
        page.getByText(`Виды отчётов: ${short} — срок: число: «20» → «15»`),
      ).toBeVisible();
    } finally {
      await cleanup(page.request, origin, 'types', name);
    }
  });

  test('(доработки 20.12.2026, налоги, Д2) виды отчётов: месяц −1 — только у срока «от начала периода», под полем подсказка; сохраняется срок до начала периода', async ({
    page,
    baseURL,
  }, testInfo) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    const name = `Вид до начала ${testInfo.project.name} ${Date.now()}`;

    try {
      await page.goto('/app/pdicts/types');
      await expect(page.getByText('Единый каталог для всех организаций.')).toBeVisible();
      await addMenu(page, 'Вид отчёта');
      const dialog = page.getByRole('dialog', { name: 'Новый вид отчёта' });
      await dialog.getByRole('textbox', { name: 'Название', exact: true }).fill(name);
      await dialog.getByLabel('Краткое название').fill(`ДН-${Date.now() % 100000}`);
      await dialog
        .getByRole('group', { name: 'Что нужно сделать' })
        .getByRole('button', { name: 'Сдача', exact: true })
        .click();
      // «от начала периода»: −1 — месяц перед периодом, подсказка под полем (знак минуса вводится только здесь:
      // у «от конца периода» поле на одну цифру).
      const from = dialog.getByLabel('Срок считается');
      await from.selectOption({ label: 'от начала периода' });
      await expect(
        dialog.getByText('−1 — месяц перед периодом: срок до начала периода'),
      ).toBeVisible();
      await dialog.getByLabel('M-го месяца от начала периода').fill('−1');
      await expect(dialog.getByLabel('M-го месяца от начала периода')).toHaveValue('−1');
      // «от конца периода»: месяца −1 нет — введённое значение остаётся и не сохраняется.
      await from.selectOption({ label: 'от конца периода' });
      await expect(dialog.getByLabel('M-го месяца после периода')).toHaveValue('−1');
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog.getByText('Число от 0 до 6')).toBeVisible();
      await from.selectOption({ label: 'от начала периода' });
      await expect(dialog.getByLabel('M-го месяца от начала периода')).toHaveValue('−1');
      await dialog.getByLabel('Срок сдачи: N-е число').fill('31');
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      await expect(dialog).toBeHidden();
      const created = (await values(page.request, 'types')).find((x) => x.name === name);
      expect(created?.data).toMatchObject({ dueFrom: 'start', dueDay: 31, dueAfter: -1 });
    } finally {
      await cleanup(page.request, origin, 'types', name);
    }
  });

  test('(проверка задачи #92) коды стран: Кыргызстан по умолчанию не отключается, коды стран не удаляются', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    await platformAdmin(page.request, new URL(baseURL!).origin);
    await page.goto('/app/pdicts/phones');
    await expect(page.getByText('У Казахстана и России общий код +7')).toBeVisible();
    const found = await row(page, isMobile, 'Кыргызстан', 'KG');
    await expect(found).toContainText('+996');
    await expect(found).toContainText('+996 555 123 456');
    const off = await rowAction(page, found, 'Отключить');
    await expect(off).toBeDisabled();
    await expect(off).toContainText('Код по умолчанию отключить нельзя');
    await expect(
      page.getByRole('menu', { name: 'Действия' }).getByRole('menuitem', { name: 'Удалить' }),
    ).toHaveCount(0);
    await page
      .getByRole('menu', { name: 'Действия' })
      .getByRole('menuitem', { name: 'Изменить' })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Изменить код страны' });
    await expect(dialog).toContainText('сохранённые номера не меняются');
    // С «+» код не сохраняется: поле — только цифры.
    await dialog.getByLabel('Код без +').fill('+996');
    await dialog.getByRole('button', { name: 'Сохранить' }).click();
    await expect(dialog.getByText('1–4 цифры')).toBeVisible();
    await dialog.getByRole('button', { name: 'Отмена' }).click();
    await discardChanges(page);
  });

  test('(проверка задачи #92) календарь: нерабочий день добавляется и удаляется, праздник «каждый год» не удаляется; копирование на следующий год', async ({
    page,
    baseURL,
    isMobile,
  }, testInfo) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    type Day = { key: string; date: string; version: number };
    const days = async () => {
      const res = await page.request.get('/api/admin/platform-dicts/calendar?size=all');
      expect(res.status(), await res.text()).toBe(200);
      return (await res.json()) as { year: number; items: Day[] };
    };
    const { year, items } = await days();
    const next = year + 1;
    // Свободный будний день следующего года: с 1 июня вперёд.
    const taken = new Set(items.map((x) => x.date));
    let date = `${next}-06-01`;
    while (taken.has(date) || [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay())) {
      const d = new Date(`${date}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 1);
      date = d.toISOString().slice(0, 10);
    }
    const ru = `${date.slice(8)}.${date.slice(5, 7)}.${date.slice(0, 4)}`;
    const name = `Перенос: проверка ${testInfo.project.name}`;
    const toast = (text: string) => page.getByRole('status').filter({ hasText: text });

    try {
      await page.goto('/app/pdicts/calendar');
      await expect(page.getByText('Правило «суббота → понедельник» не используется')).toBeVisible();
      await page.getByRole('button', { name: 'Добавить', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Нерабочий день' }).click();
      const dialog = page.getByRole('dialog', { name: 'Нерабочий день' });
      await expect(dialog.getByLabel('Название')).toHaveValue('Орозо айт');
      await dialog.getByLabel('Дата').fill(date);
      await dialog.getByLabel('Тип').selectOption({ label: 'Рабочая суббота' });
      await dialog.getByRole('button', { name: 'Добавить' }).click();
      await expect(dialog.getByText('Рабочая суббота — только суббота')).toBeVisible();
      await dialog.getByLabel('Тип').selectOption({ label: 'Праздник или перенос' });
      await dialog.getByLabel('Название').fill(name);
      await dialog.getByRole('button', { name: 'Добавить' }).click();
      await expect(dialog).toBeHidden();
      await expect(toast('Календарь обновлён, сроки пересчитаны')).toBeVisible();

      let found = await row(page, isMobile, name, `${date}|${date}`);
      await expect(found).toContainText('Перенос');
      await expect(found).toContainText('Только в этом году');
      await (await rowAction(page, found, 'Удалить')).click();
      const ask = page.getByRole('dialog', { name: `Удалить ${ru}?` });
      await expect(ask).toContainText('Сроки несданных отчётов будут пересчитаны.');
      await ask.getByRole('button', { name: 'Удалить' }).click();
      await expect(toast('Удалено')).toBeVisible();
      await expect(found).toHaveCount(0);
      // «История изменений» под календарём (ТЗ; docs/deviations.md п. Д-6).
      const history = page.locator('[data-pdicts-history]');
      await expect(history).toContainText(`Календарь: «${ru} ${name}» удалено`);
      await expect(history).toContainText(`Календарь: добавлено «${ru} ${name}»`);

      // Государственный праздник «каждый год» удалить нельзя.
      found = await row(page, isMobile, 'Новый год', `${year}-01-01|01-01`);
      const remove = await rowAction(page, found, 'Удалить');
      await expect(remove).toBeDisabled();
      await expect(remove).toContainText('Государственный праздник по закону, удалить нельзя');
      await page.keyboard.press('Escape');

      await page.getByRole('button', { name: `Создать ${next} год копированием` }).click();
      const copy = page.getByRole('dialog', {
        name: `Создать календарь ${next} года копированием`,
      });
      await expect(copy).toContainText(`Праздники «Каждый год» уже есть в ${next} году`);
      // Кнопка внизу окна: «Отмена», а если копировать нечего — «Закрыть» (у крестика нет текста).
      await copy.getByText(/^(Отмена|Закрыть)$/).click();
      await expect(copy).toBeHidden();
    } finally {
      for (const x of (await days()).items.filter((d) => d.key === date)) {
        await page.request.delete(`/api/admin/platform-dicts/calendar/${x.key}`, {
          headers: { origin },
          params: { version: x.version },
        });
      }
    }
  });
});
