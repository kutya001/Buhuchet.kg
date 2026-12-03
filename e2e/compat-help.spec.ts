import { expect, test, type APIRequestContext } from '@playwright/test';
import { search } from './admin';
import { cardTab, closeWindow, DEMO_PASSWORD, signIn } from './helpers';
import { asOwner, newContractor } from './reports';

// Доработки 03.12.2026, часть А (ТЗ ред. 276; прототип v188 `compatHelp`, `compatBox`, `compatTxt`,
// `data-mxw`): почему вид не подходит и что сделать — в «Кто что сдаёт» (штриховка: на ПК — наведение, на
// телефоне — нажатие), в описании вида «Подбора отчётов» (первым блоком) и в подсказке строки «Назначить
// отчёт нескольким контрагентам»; название контрагента в «Кто что сдаёт» открывает его окно на
// «Основном». Контрагенты — свои на каждый запуск и проект; вид «ЕНД ИП» (`endi`) у демо-организации
// подключён, организации он не подходит. Общие записи демо-организации тест не меняет.

type Texts = Record<string, string>;

/** Слово из кириллицы, своё на каждый запуск: по нему поиск находит только записи этого теста. */
const uniqueWord = (prefix: string) =>
  `${prefix}${Array.from({ length: 6 }, () => 'абвгдежзиклмнопрстуф'[Math.floor(Math.random() * 20)]).join('')}`;

/** Тексты словаря интерфейса (`GET /api/l10n`): тест не копирует строки экрана. */
async function dictionary(api: APIRequestContext): Promise<Texts> {
  const res = await api.get('/api/l10n');
  expect(res.status()).toBe(200);
  return ((await res.json()) as { texts: Texts }).texts;
}

/** Краткое название вида отчёта из каталога (`GET /api/report-types`): тест не копирует его из spec/data. */
async function typeShortName(api: APIRequestContext, code: string): Promise<string> {
  const res = await api.get('/api/report-types');
  expect(res.status()).toBe(200);
  const type = ((await res.json()) as { items: { code: string; shortName: string }[] }).items.find(
    (x) => x.code === code,
  );
  expect(type).toBeDefined();
  return type!.shortName;
}

/** Подстановки `{имя}` в текст словаря. */
const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? `{${k}}`);

test.describe('Доработки 03.12.2026, часть А: почему вид не подходит и что сделать', () => {
  test('(часть А, П1, П2, П4, П5) «Кто что сдаёт»: у штриховки — «Внимание:», причина и «Что сделать:»; при прокрутке клетки уходят под закреплённый первый столбец; название контрагента открывает окно на «Основном»; в «Подборе отчётов» описание неподходящего вида начинается с «Почему не подходит и что сделать»', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Неподходит');
    const name = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name });
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const texts = await dictionary(page.request);
    const why = texts['report.compat.for_org.why']!;
    const todo = texts['report.compat.for_org.todo']!;
    const endiShort = await typeShortName(page.request, 'endi');

    await page.goto('/app/reports/matrix');
    const grid = page.locator('[data-matrix]');
    await expect(grid).toBeVisible();
    await search(page, isMobile, word);
    const row = page.locator(`[data-matrix-cp="${cp.id}"]`);
    await expect(page.locator('[data-matrix-cp]')).toHaveCount(1);
    const na = row.locator('[data-na="endi"]');
    await expect(na.locator('[data-matrix-cell="endi"]')).toBeDisabled();

    await test.step('штриховка: на ПК — наведение, на телефоне — нажатие; Esc закрывает', async () => {
      if (isMobile) await na.click();
      else await na.hover();
      const tip = page.locator('[data-matrix-tip="endi"]');
      await expect(tip).toBeVisible();
      await expect(tip).toContainText(texts['report.matrix.na_head']!);
      await expect(tip).toContainText(
        fill(texts['report.matrix.na_text']!, { type: endiShort, cp: name }),
      );
      await expect(tip).toContainText(why);
      await expect(tip).toContainText(`${texts['report.compat.todo_label']!} ${todo}`);
      await page.keyboard.press('Escape');
      await expect(tip).toBeHidden();
    });

    await test.step('П4: при прокрутке вправо клетки уходят под закреплённый первый столбец', async () => {
      await grid.evaluate((el) => {
        el.scrollLeft = el.scrollWidth;
      });
      await expect.poll(() => grid.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      // У правого края закреплённой ячейки строки и шапки — сама ячейка, а не галочка или клетка под ней.
      for (const fixed of [row.locator('th'), grid.locator('thead th').first()]) {
        await expect
          .poll(() =>
            fixed.evaluate((th) => {
              const r = th.getBoundingClientRect();
              const hit = document.elementFromPoint(r.right - 4, r.top + r.height / 2);
              return !!hit && th.contains(hit);
            }),
          )
          .toBe(true);
      }
    });

    const card = page.getByRole('dialog', { name });
    // Сетка прокручена вправо: после окна контрагента она остаётся на том же месте.
    const scrolled = await grid.evaluate((el) => el.scrollLeft);
    expect(scrolled).toBeGreaterThan(0);
    await test.step('название контрагента — его окно на «Основном»', async () => {
      await row.locator(`[data-matrix-open="${cp.id}"]`).click();
      await expect(card.locator(`[data-cp-card="${cp.id}"]`)).toHaveAttribute(
        'data-cp-tab',
        'main',
      );
    });

    await test.step('«Подбор отчётов» → «Все» → «ЕНД ИП»: первым — «Почему не подходит и что сделать»', async () => {
      await cardTab(page, card, isMobile, /^Подбор отчётов/);
      const tab = card.locator('[data-pick-tab]');
      await tab.getByRole('button', { name: texts['cp.pick.ui.tab.all']!, exact: true }).click();
      await tab.locator('[data-pick-row="endi"]').click({ position: { x: 150, y: 12 } });
      // Описание: на ПК — справа, на телефоне — под строкой; блок причины — сразу под заголовком вида.
      const desc = tab.locator('[data-pick-side], [data-pick-row="endi"] + div');
      const help = desc.locator('h3 + [data-compat-help]');
      await expect(help).toContainText(texts['report.compat.title']!);
      await expect(help).toContainText(why);
      await expect(help).toContainText(`${texts['report.compat.todo_label']!} ${todo}`);
      await closeWindow(card);
    });
    await expect.poll(() => grid.evaluate((el) => el.scrollLeft)).toBe(scrolled);
  });

  test('(часть А, П1) «Назначить отчёт нескольким контрагентам»: у строки, которой вид не подходит, подсказка «<причина> Что сделать: <что сделать>»', async ({
    page,
    request,
    baseURL,
  }) => {
    const origin = await asOwner(request, baseURL);
    const cp = await newContractor(request, origin, { name: `ОсОО «${uniqueWord('Массово')}»` });
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const texts = await dictionary(page.request);

    await page.goto('/app/reports/matrix');
    await expect(page.locator('[data-matrix]')).toBeVisible();
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await page
      .getByRole('menu', { name: 'Добавить' })
      .getByRole('menuitem', { name: texts['add.reports.mass']! })
      .click();
    const dialog = page.getByRole('dialog', { name: texts['report.mass.title']! });
    await dialog.locator('[data-mass-type]').selectOption('endi');
    // Пока список прежнего вида (`aria-busy`), галочки выключены у всех: ждём список «ЕНД ИП».
    await expect(dialog.locator('[data-mass-list]')).toHaveAttribute('aria-busy', 'false');
    const line = dialog.locator(`[data-mass-cp="${cp.id}"]`);
    await expect(line.locator('input')).toBeDisabled();
    await expect(line).toHaveAttribute(
      'title',
      fill(texts['report.compat.text']!, {
        why: texts['report.compat.for_org.why']!,
        todo: texts['report.compat.for_org.todo']!,
      }),
    );
  });
});
