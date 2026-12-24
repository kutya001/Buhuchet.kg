import { expect, test, type Locator, type Page } from '@playwright/test';
import { uniqueInn } from './admin';
import { stillElement } from './helpers';
import { orgWithTypes } from './orgs';
import { assign, editContractor, newContractor, reportsOf } from './reports';

// «Подбор отчётов» и «Льготы и особые статусы» (задача 2.07, #63). Формы контрагента (задача 2.09) и
// вкладки карточки (задача 2.11) ещё нет, поэтому окна проверяются на странице образцов /samples:
// черновик формы создания и вкладка «Подбор отчётов» сохранённого контрагента. Организация своя на
// каждый тест, в ней подключён весь каталог видов: «Рекомендуемые» не зависят от того, что подключила
// демо-организация, а её общие записи тест не меняет.

type Draft = { form?: string; regime?: string; gked?: string; biz?: string };

/** Черновик формы создания на странице образцов. */
async function draft(page: Page, baseURL: string | undefined, fields: Draft, connect = true) {
  await orgWithTypes(page.request, new URL(baseURL!).origin, connect);
  await page.goto('/samples');
  await fill(page, fields);
}

async function fill(page: Page, fields: Draft) {
  const box = page.locator('[data-pick-draft]');
  if (fields.form) await box.locator('[data-draft="formCode"]').selectOption(fields.form);
  if (fields.regime) await box.locator('[data-draft="regimeCode"]').selectOption(fields.regime);
  if (fields.gked !== undefined) await box.locator('[data-draft="gked"]').fill(fields.gked);
  if (fields.biz) await box.locator('[data-draft="bizSize"]').selectOption(fields.biz);
}

async function openPick(page: Page): Promise<Locator> {
  const button = page.getByRole('button', { name: 'Подобрать отчёты' });
  await expect(button).toBeEnabled();
  await button.click();
  const dialog = page.getByRole('dialog', { name: 'Подбор отчётов' });
  await expect(dialog.locator('[data-pick-row]').first()).toBeVisible();
  // На телефоне окно выезжает шторкой: нажатие во время переезда теряется (docs/typical-mistakes.md № 34).
  await stillElement(dialog);
  return dialog;
}

/**
 * Вкладка окна: данные окна пришли (строка о контрагенте над вкладками сдвигает их), окно стоит на месте,
 * нажатие, вкладка выбрана (№ 34).
 */
async function pickTab(dialog: Locator, name: string) {
  await expect(dialog.locator('[data-benefit-list] [aria-busy]')).toHaveCount(0);
  await stillElement(dialog);
  const tab = dialog.getByRole('button', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-pressed', 'true');
}

/** «Льготы и особые статусы»: отметить статусы по названию и применить. */
async function pickBenefits(page: Page, names: string[], tab: 'Подходят по ГКЭД' | 'Все') {
  await page.getByRole('button', { name: 'Льготы и статусы' }).click();
  const dialog = page.getByRole('dialog', { name: 'Льготы и особые статусы' });
  await pickTab(dialog, tab);
  for (const name of names) {
    const row = dialog.locator('[data-benefit-row]').filter({ hasText: name });
    await expect(row).toBeVisible();
    if (tab === 'Подходят по ГКЭД') await expect(row).toContainText('по ГКЭД');
    await row.getByRole('checkbox', { name, exact: true }).check();
  }
  await dialog.getByRole('button', { name: 'Применить' }).click();
  await expect(dialog).toBeHidden();
}

const group = (dialog: Locator, key: string) => dialog.locator(`[data-pick-group="${key}"]`);
const row = (scope: Locator, code: string) => scope.locator(`[data-pick-row="${code}"]`);
const box = (scope: Locator, code: string) => row(scope, code).getByRole('checkbox');

/** Описание вида по нажатию на строку: на ПК — справа, на телефоне — под строкой. */
async function describe(dialog: Locator, code: string) {
  await row(dialog, code).click({ position: { x: 150, y: 12 } });
  return dialog.locator(`[data-pick-side], [data-pick-row="${code}"] + div`);
}

/** Вкладка «Все»: раскрыть свёрнутые группы — виды одного органа, где одни формы Нацстаткома. */
async function openStat(dialog: Locator) {
  const folded = dialog.locator('[data-pick-group^="o:"] button[aria-expanded]');
  await expect(folded).toHaveCount(1);
  if ((await folded.getAttribute('aria-expanded')) === 'false') await folded.click();
  await expect(folded).toHaveAttribute('aria-expanded', 'true');
}

test.describe('Этап 2: подбор отчётов и налогов', () => {
  test('(п. 28) ОсОО на едином налоге со статусом «Резидент ПКИ» и наёмными сотрудниками: заранее отмечены ЕН, отчисления ПКИ и отчёт в Соцфонд; ЕНД не нужен по статусу, НДС не подходит к режиму; «Подходит» ставит галочку', async ({
    page,
    baseURL,
  }) => {
    await draft(page, baseURL, { form: 'ФС-01', regime: 'РЕЖ-03', gked: '62.01.0' });
    await pickBenefits(page, ['Резидент ПКИ'], 'Подходят по ГКЭД');
    await expect(page.locator('[data-result="benefits"]')).toContainText('Резидент ПКИ');
    const dialog = await openPick(page);
    await expect(dialog.locator('[data-pick-context]')).toContainText('Статусы: Резидент ПКИ');
    await dialog.getByRole('button', { name: 'Есть наёмные сотрудники' }).click();

    await expect(box(group(dialog, 'regime'), 'enq')).toBeChecked();
    await expect(box(group(dialog, 'status'), 'pkid')).toBeChecked();
    await expect(box(group(dialog, 'basis'), 'soc')).toBeChecked();
    await expect(row(dialog, 'endo')).toHaveCount(0);
    await expect(dialog.locator('[data-pick-sum]')).toContainText('Выбрано: 3 · новых 3');

    await pickTab(dialog, 'Все');
    await expect(row(dialog, 'endo')).toContainText('Не нужен по статусу «Резидент ПКИ»');
    await expect(box(dialog, 'endo')).not.toBeChecked();
    await expect(row(dialog, 'nds')).toContainText('Не подходит к режиму «Единый налог»');
    await expect(box(dialog, 'nds')).toBeDisabled();

    const desc = await describe(dialog, 'endo');
    await expect(desc).toContainText('Срок сдачи');
    await expect(desc).toContainText('Ближайший срок');
    await expect(desc).toContainText('Статья НК КР');
    await desc.getByRole('button', { name: 'Подходит', exact: true }).click();
    await expect(box(dialog, 'endo')).toBeChecked();
    await expect(row(dialog, 'endo')).toContainText('Будет добавлен');

    await dialog.getByRole('button', { name: 'Применить' }).click();
    await expect(page.locator('[data-result="reports"]')).toContainText('ЕНД орг.');
    await expect(page.locator('[data-result="bases"]')).toContainText('Есть наёмные сотрудники');
  });

  test('(п. 51) ОсОО на ОНР со средним бизнесом: «Годовая финансовая отчётность» отмечена в «Для всех»; у малого её нет, пока не отмечен «Субъект публичного интереса» — тогда она «По статусу»', async ({
    page,
    baseURL,
  }) => {
    await draft(page, baseURL, { form: 'ФС-01', regime: 'РЕЖ-01', gked: '47.11.0', biz: 'medium' });
    let dialog = await openPick(page);
    await expect(box(group(dialog, 'all'), 'fin')).toBeChecked();
    const desc = await describe(dialog, 'fin');
    await expect(desc).toContainText('Госфиннадзор');
    await expect(desc).toContainText('до 1 июня');
    await dialog.getByRole('button', { name: 'Отмена' }).click();

    await fill(page, { biz: 'small' });
    dialog = await openPick(page);
    await expect(row(group(dialog, 'all'), 'fin')).toHaveCount(0);
    await expect(row(group(dialog, 'status'), 'fin')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Отмена' }).click();

    await pickBenefits(page, ['Субъект публичного интереса'], 'Все');
    dialog = await openPick(page);
    await expect(row(group(dialog, 'status'), 'fin')).toContainText(
      'По статусу «Субъект публичного интереса»',
    );
  });

  test('(п. 53, 54) ГКЭД 94.99 без основания «В списке Нацстаткома»: 4-фин предложены «Подходит по ГКЭД 94»; отметили 4-фин — основание включилось само, свёрнутая группа «Формы Нацстаткома» с «отмечено 2 из N», поиск «6041017» находит 1-Т', async ({
    page,
    baseURL,
  }) => {
    await draft(page, baseURL, { form: 'ФС-01', regime: 'РЕЖ-01', gked: '94.99.0' });
    const dialog = await openPick(page);
    const gked = group(dialog, 'gked');
    for (const code of ['fin4y', 'fin4h']) {
      await expect(row(gked, code)).toContainText('Подходит по ГКЭД 94');
      await expect(box(gked, code)).not.toBeChecked();
    }
    await expect(group(dialog, 'stat')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'В списке Нацстаткома' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    await box(gked, 'fin4y').check();
    await expect(
      page.getByRole('status').filter({ hasText: 'Включено основание «В списке Нацстаткома»' }),
    ).toBeVisible();
    await expect(dialog).toContainText(
      'Основание «В списке Нацстаткома» включено само: отмечена форма Нацстаткома.',
    );
    await expect(dialog.getByRole('button', { name: 'В списке Нацстаткома' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const stat = group(dialog, 'stat');
    await expect(stat.locator('[data-pick-count]')).toHaveText(/^отмечено 2 из \d+$/);
    await expect(stat.locator('[data-pick-row]')).toHaveCount(0);
    await expect(stat.getByRole('button', { name: 'Формы Нацстаткома' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    // Несовпадение ГКЭД у остальных форм Нацстаткома предупреждений не даёт.
    await stat.getByRole('button', { name: 'Формы Нацстаткома' }).click();
    await expect(stat.locator('[data-pick-row]').nth(2)).toBeVisible();
    await expect(
      stat.locator('[data-pick-row] .text-danger-label, [data-pick-row] .text-warn-label'),
    ).toHaveCount(0);

    await dialog.getByRole('searchbox', { name: 'Поиск отчёта' }).fill('6041017');
    await expect(stat.locator('[data-pick-row]').filter({ hasText: '1-Т' }).first()).toBeVisible();
  });

  test('(п. 55) основание «Производство или импорт товаров с утилизационным сбором»: утильсбор производителей отмечен, утильсбор при импорте — «По желанию», разовый', async ({
    page,
    baseURL,
  }) => {
    await draft(page, baseURL, { form: 'ФС-01', regime: 'РЕЖ-01', gked: '47.11.0' });
    const dialog = await openPick(page);
    await dialog
      .getByRole('button', { name: 'Производство или импорт товаров с утилизационным сбором' })
      .click();
    await expect(box(group(dialog, 'basis'), 'utlq')).toBeChecked();
    const choice = group(dialog, 'choice');
    await expect(box(choice, 'utli')).not.toBeChecked();
    await expect(row(choice, 'utli')).toContainText('Разовый');
  });

  test('(проверка задачи #63) п. 52 в окне «Льготы и особые статусы»: при УГНС крупных налогоплательщиков у статуса «Крупный налогоплательщик» метка «по УГНС», в описании — «у контрагента»', async ({
    page,
    baseURL,
  }) => {
    await draft(page, baseURL, { form: 'ФС-01', regime: 'РЕЖ-01', gked: '47.11.0' });
    await page.locator('[data-draft="taxOfficeCode"]').selectOption('ugns-large');
    await page.getByRole('button', { name: 'Льготы и статусы' }).click();
    const dialog = page.getByRole('dialog', { name: 'Льготы и особые статусы' });
    await pickTab(dialog, 'Все');
    const big = dialog
      .locator('[data-benefit-row]')
      .filter({ hasText: 'Крупный налогоплательщик' });
    await expect(big).toContainText('по УГНС');
    await expect(big).toContainText('Статус');
    await big.click({ position: { x: 150, y: 12 } });
    await expect(dialog.getByText('Ставится по УГНС')).toBeVisible();
    await expect(dialog.getByText('у контрагента', { exact: true })).toBeVisible();
    // Статус тарифа СПиНО выбирается в блоке «Тариф Соцфонда», здесь его нет.
    await dialog.getByRole('searchbox').fill('СПиНО');
    await expect(dialog.locator('[data-benefit-row]')).toHaveCount(0);
  });

  test('(проверка задачи #63) «Добавить отчёт»: вкладка «Все» без оснований, новым отмечается один отчёт, выбранные остаются', async ({
    page,
    baseURL,
  }) => {
    await draft(page, baseURL, { form: 'ФС-01', regime: 'РЕЖ-01', gked: '47.11.0' });
    await page.getByRole('button', { name: 'Добавить отчёт' }).click();
    const dialog = page.getByRole('dialog', { name: 'Добавить отчёт' });
    await expect(row(dialog, 'utli')).toBeVisible();
    await expect(dialog.locator('[data-pick-bases]')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Рекомендуемые' })).toHaveCount(0);
    await expect(box(dialog, 'nds')).toBeChecked();
    const add = dialog.getByRole('button', { name: 'Добавить', exact: true });
    await expect(add).toBeDisabled();

    await box(dialog, 'utli').check();
    await box(dialog, 'utlq').check();
    await expect(box(dialog, 'utli')).not.toBeChecked();
    await expect(box(dialog, 'nds')).toBeChecked();
    await add.click();
    await expect(dialog).toBeHidden();

    const pick = await openPick(page);
    await pickTab(pick, 'Все');
    await expect(box(pick, 'utlq')).toBeChecked();
    await expect(box(pick, 'utli')).not.toBeChecked();
    await expect(box(pick, 'nds')).toBeChecked();
  });

  test('(проверка задачи #63) в организации без подключённых видов окно подбора просит подключить их: «Выбрать налоги» открывает «Выбор налогов»', async ({
    page,
    baseURL,
  }) => {
    await draft(page, baseURL, { form: 'ФС-01', regime: 'РЕЖ-01', gked: '47.11.0' }, false);
    const button = page.getByRole('button', { name: 'Подобрать отчёты' });
    await expect(button).toBeEnabled();
    await button.click();
    const note = page.getByRole('dialog', { name: 'Подбор отчётов' }).locator('[data-no-types]');
    await expect(note).toContainText('Подключите виды отчётов.');
    await note.getByRole('button', { name: 'Выбрать налоги' }).click();
    await expect(page.getByRole('dialog', { name: 'Выбор налогов' })).toBeVisible();
  });

  test('(п. 30) вкладка «Подбор отчётов»: снятый вид с текущим отчётом «К сдаче» — в подтверждении отмечена галочка «Убрать отчёты текущего и будущих периодов: 1», после сохранения текущий отчёт удалён, прошлый на месте', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await orgWithTypes(page.request, origin);
    const staff = (await (await page.request.get('/api/staff?size=all')).json()) as {
      items: { id: string }[];
    };
    const inn = uniqueInn().replace(/^9/, '0');
    const res = await page.request.post('/api/contractors', {
      headers: { origin },
      data: {
        name: `Подбор отчётов ${inn}`,
        inn,
        phone: '+996505890076',
        kind: 'regular',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        gked: '47.11.0',
        startDate: '2026-01-01',
        responsibleEmployeeId: staff.items[0]!.id,
      },
    });
    expect(res.status(), await res.text()).toBe(201);
    const cp = { ...((await res.json()) as { id: string }), inn };
    // Утильсбор производителей — квартальный: с прошлого квартала — отчёт прошлого и текущего.
    const now = new Date(Date.now() + 6 * 3600_000);
    const quarter = Math.floor(now.getUTCMonth() / 3) * 3;
    const prev = new Date(Date.UTC(now.getUTCFullYear(), quarter - 3, 1))
      .toISOString()
      .slice(0, 10);
    const cur = new Date(Date.UTC(now.getUTCFullYear(), quarter, 1)).toISOString().slice(0, 10);
    await assign(page.request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'utlq',
      fromMonth: prev,
    });
    const starts = (await reportsOf(page.request, cp.inn)).map((r) => r.periodStart).sort();
    expect(starts).toEqual([prev, cur]);

    await page.goto(`/samples?cp=${cp.id}`);
    const tab = page.locator('[data-pick-tab]');
    await tab.getByRole('button', { name: 'Все', exact: true }).click();
    await expect(row(tab, 'utlq')).toContainText('Назначен');
    await box(tab, 'utlq').uncheck();
    await expect(row(tab, 'utlq')).toContainText('Будет снят');
    await expect(tab.locator('[data-pick-sum]')).toContainText('будет снято 1');
    await tab.getByRole('button', { name: 'Применить' }).click();

    const ask = page.getByRole('dialog', { name: 'Изменить отчёты контрагента?' });
    await expect(ask).toContainText('Будет снято: Утильсбор произв.');
    // Доработки 05.12.2026, П1: «Что сделать с уже созданными отчётами», первая галочка отмечена.
    const drop = ask.locator('[data-report-drop-box]');
    await expect(drop).toContainText('Что сделать с уже созданными отчётами');
    const curRow = drop.locator('[data-report-drop="cur"]');
    await expect(curRow).toContainText('Убрать отчёты текущего и будущих периодов: 1');
    await expect(curRow.getByRole('checkbox')).toBeChecked();
    // Прошлый квартал не сдан: вторая галочка видна, но не отмечена — он остаётся.
    const pastRow = drop.locator('[data-report-drop="past"]');
    await expect(pastRow).toContainText(
      'Убрать отчёты прошлых периодов, которые не сданы и не оплачены: 1',
    );
    await expect(pastRow.getByRole('checkbox')).not.toBeChecked();
    await ask.getByRole('button', { name: 'Сохранить' }).click();
    await expect(
      page.getByRole('status').filter({
        hasText: 'Отчёты изменены: добавлено 0, снято 1, удалено отчётов «К сдаче»: 1',
      }),
    ).toBeVisible();
    await expect(box(tab, 'utlq')).not.toBeChecked();
    await expect(row(tab, 'utlq')).not.toContainText('Назначен');

    expect((await reportsOf(page.request, cp.inn)).map((r) => r.periodStart)).toEqual([prev]);
  });

  test('(доработки 24.12.2026, налоги П1–П3) ИП: ЛЬГ-15 есть в льготах, ЛЬГ-11 оставляет налог на имущество; сельхозформы — «Сдают только организации», 1-Э-коммерция и 1-КИНО подходят; у организации подходят все семь; индексы и «3-торг» — новые', async ({
    page,
    baseURL,
  }) => {
    const farm = ['sh4', 'sh7', 'sh29', 'sh10', 'cen2'];
    const both = ['ecom', 'kino1'];
    await draft(page, baseURL, { form: 'ФС-02', regime: 'РЕЖ-01', gked: '01.11.1' });
    await pickBenefits(
      page,
      [
        'Преференциальный приграничный населённый пункт',
        'Общество инвалидов или работодатель с долей инвалидов от 50 %',
      ],
      'Все',
    );
    const dialog = await openPick(page);
    await dialog.getByRole('button', { name: 'Есть имущество (здания, сооружения)' }).click();
    await expect(box(dialog, 'imn')).toBeChecked();
    await dialog.getByRole('button', { name: 'Все', exact: true }).click();
    // Налог на прибыль льготы снимают, как раньше.
    await expect(box(dialog, 'npa')).not.toBeChecked();
    const find = (text: string) => dialog.getByRole('searchbox').fill(text);
    await find('СХ');
    await expect(box(dialog, 'sh4')).toBeDisabled();
    const desc = await describe(dialog, 'sh4');
    await expect(desc.locator('[data-compat-help]')).toContainText(
      'Этот вид — для организаций, а контрагент — ИП.',
    );
    await expect(desc.locator('[data-compat-help]')).not.toContainText('ЕНД');
    await find('');
    await openStat(dialog);
    for (const code of farm) await expect(box(dialog, code)).toBeDisabled();
    for (const code of both) await expect(box(dialog, code)).toBeEnabled();

    // Новые индексы и название: прежних в каталоге нет.
    await find('6082286');
    await expect(row(dialog, 'inv2m')).toBeVisible();
    await find('6122840');
    await expect(row(dialog, 'fk1')).toBeVisible();
    await find('3-торг');
    await expect(row(dialog, 'trgz')).toBeVisible();
    for (const old of ['6081034', '6042071', 'З-торг']) {
      await find(old);
      await expect(dialog.locator('[data-pick-row]')).toHaveCount(0);
    }
    await page.keyboard.press('Escape');

    await page.goto('/samples');
    await fill(page, { form: 'ФС-01', regime: 'РЕЖ-01', gked: '01.11.1' });
    const org = await openPick(page);
    await org.getByRole('button', { name: 'Все', exact: true }).click();
    await openStat(org);
    for (const code of [...farm, ...both]) await expect(box(org, code)).toBeEnabled();
  });

  test('(доработки 24.12.2026, налоги П2) 7-СХ назначена раньше, контрагент — ИП: назначение и отчёты на месте, в «Подборе отчётов» видно, почему вид не подходит', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await orgWithTypes(page.request, origin);
    const cp = await newContractor(page.request, origin, { tariff: false });
    await assign(page.request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'sh7',
      fromMonth: '2026-01-01',
    });
    const before = await reportsOf(page.request, cp.inn);
    expect(before.length).toBeGreaterThan(0);
    // Вид раньше подходил и ИП: такое же назначение получается сменой формы собственности.
    await editContractor(page.request, origin, cp, { formCode: 'ФС-02' });

    await page.goto(`/samples?cp=${cp.id}`);
    const tab = page.locator('[data-pick-tab]');
    await tab.getByRole('button', { name: 'Все', exact: true }).click();
    await openStat(tab);
    await expect(row(tab, 'sh7')).toContainText('Назначен');
    const desc = await describe(tab, 'sh7');
    await expect(desc.locator('[data-compat-help]')).toContainText(
      'Этот вид — для организаций, а контрагент — ИП.',
    );
    // Отчёты те же, сроки прежние; в строке списка сменилась только форма собственности.
    const key = (r: (typeof before)[number]) => ({
      id: r.id,
      start: r.periodStart,
      due: r.dueDate,
    });
    expect((await reportsOf(page.request, cp.inn)).map(key)).toEqual(before.map(key));
  });

  test('(доработки 24.12.2026, недропользователи П1–П4) основание «Недропользование»: роялти своего размера бизнеса и «Инфраструктура» отмечены, сборы за лицензию и бонус — «По выбору»; с ЛЬГ-23 — налог на доходы горнодобывающих и роялти того же размера', async ({
    page,
    baseURL,
  }) => {
    test.slow(); // три размера бизнеса и окно льгот — пять открытий окна подбора
    const royalty = ['royq', 'roys', 'roym', 'roy'];
    const sizes = [
      ['small', ['royq']],
      ['medium', ['roys', 'roym']],
      ['large', ['roy']],
    ] as const;
    await draft(page, baseURL, { form: 'ФС-01', regime: 'РЕЖ-01', gked: '07.29.0' });
    for (const [biz, own] of sizes) {
      await page.goto('/samples');
      await fill(page, { form: 'ФС-01', regime: 'РЕЖ-01', gked: '07.29.0', biz });
      const dialog = await openPick(page);
      await dialog.getByRole('button', { name: 'Недропользование', exact: true }).click();
      for (const code of [...own, 'infr']) await expect(box(dialog, code)).toBeChecked();
      for (const code of royalty.filter((c) => !(own as readonly string[]).includes(c))) {
        await expect(row(dialog, code)).toHaveCount(0);
      }
      for (const code of ['lic', 'licd', 'bon']) {
        await expect(box(group(dialog, 'choice'), code)).not.toBeChecked();
      }
    }

    await page.goto('/samples');
    await fill(page, { form: 'ФС-01', regime: 'РЕЖ-01', gked: '07.29.0', biz: 'medium' });
    await pickBenefits(
      page,
      ['Добыча золота, серебра, меди, сурьмы, ртути, вольфрама, олова'],
      'Все',
    );
    const dialog = await openPick(page);
    const status = group(dialog, 'status');
    for (const code of ['gdn', 'roys', 'roym']) await expect(box(status, code)).toBeChecked();
    for (const code of ['roy', 'royq']) await expect(row(dialog, code)).toHaveCount(0);
  });
});
