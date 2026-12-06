import { expect, test, type Page } from '@playwright/test';
import { search } from './admin';
import { DEMO_PASSWORD, discardChanges, pickContractor, signIn } from './helpers';
import { asOwner, manualReport, newContractor, reportsOf } from './reports';

// «Кто что сдаёт», массовое назначение, «Календарь», «сменить» ответственного и перенос срока «Разового
// отчёта» с нерабочего дня (задача 2.15, #71) через настоящий сайт. Контрагенты — свои на каждый запуск
// и проект (ПК и телефон): по слову в названии их находит общий поиск вкладки. Демо-организация:
// владелец erkin, главный бухгалтер meerim, бухгалтер alisher.

/** Слово из кириллицы, своё на каждый запуск: по нему поиск находит только записи этого теста. */
const uniqueWord = (prefix: string) =>
  `${prefix}${Array.from({ length: 6 }, () => 'абвгдежзиклмнопрстуф'[Math.floor(Math.random() * 20)]).join('')}`;

/** Сегодня по Бишкеку. */
const bishkekToday = () => new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);

/** Месяц `YYYY-MM` через `n` месяцев. */
function addMonths(month: string, n: number): string {
  const total = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** Суббота и воскресенье — на понедельник (25-е и 15-е число праздниками в КР не бывают). */
function weekday(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const add = d.getUTCDay() === 6 ? 2 : d.getUTCDay() === 0 ? 1 : 0;
  return new Date(d.getTime() + add * 86_400_000).toISOString().slice(0, 10);
}

async function addMenu(page: Page, item: string) {
  await page.getByRole('button', { name: 'Добавить', exact: true }).click();
  await page.getByRole('menu', { name: 'Добавить' }).getByRole('menuitem', { name: item }).click();
}

/** Короткое имя сотрудника демо-организации по логину. */
async function shortName(page: Page, login: string): Promise<{ id: string; shortName: string }> {
  const res = await page.request.get('/api/staff?size=all');
  expect(res.status()).toBe(200);
  const { items } = (await res.json()) as {
    items: { id: string; login: string; shortName: string }[];
  };
  return items.find((e) => e.login === login)!;
}

test.describe('Этап 2: отчёты — «Кто что сдаёт», массовое назначение и «Календарь»', () => {
  test('(п. 1) вид «НДС» назначен трём контрагентам одним действием: у каждого отчёты на текущий и следующий месяц с правильным сроком; в «Кто что сдаёт» — галочки, снятая галочка спрашивает «Снять назначение» с галочками «Что сделать с уже созданными отчётами»', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Массово');
    const cps: Awaited<ReturnType<typeof newContractor>>[] = [];
    for (const n of [1, 2, 3]) {
      cps.push(await newContractor(request, origin, { name: `ОсОО «${word} ${n}»` }));
    }

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await page.goto('/app/reports/matrix');
    await expect(page.locator('[data-matrix]')).toBeVisible();

    await test.step('«+ Добавить» → «Назначить отчёты массово»: НДС, три компании, ставка 12 %', async () => {
      await addMenu(page, 'Назначить отчёты массово');
      const dialog = page.getByRole('dialog', { name: 'Назначить отчёт нескольким контрагентам' });
      await expect(dialog.locator('[data-mass-type]')).toHaveValue('nds');
      await expect(dialog).toContainText('Срок: до 25-го числа месяца после отчётного');
      const box = (id: string) => dialog.locator(`[data-mass-cp="${id}"] input`);
      // «Отметить все подходящие» — все, кто ещё не сдаёт и кому вид подходит; смена вида снимает отметки.
      await dialog.locator('[data-mass-all]').click();
      for (const cp of cps) await expect(box(cp.id)).toBeChecked();
      const free = await dialog.locator('[data-mass-cp] input:not(:disabled)').count();
      await expect(dialog.locator('[data-mass-selected]')).toHaveText(`Назначить: ${free}`);
      const other = await dialog
        .locator('[data-mass-type] option:not([value="nds"])')
        .first()
        .getAttribute('value');
      await dialog.locator('[data-mass-type]').selectOption(other!);
      await dialog.locator('[data-mass-type]').selectOption('nds');
      await expect(dialog.locator('[data-mass-selected]')).toHaveText('Назначить: 0');
      for (const cp of cps) await box(cp.id).check();
      await expect(dialog.locator('[data-mass-selected]')).toHaveText('Назначить: 3');
      await dialog.locator('[data-mass-rate]').selectOption('12 %');
      await dialog.getByRole('button', { name: 'Назначить' }).click();
      await expect(dialog).toBeHidden();
      await expect(
        page.getByRole('status').getByText('НДС: назначен 3 контрагентам'),
      ).toBeVisible();
    });

    await test.step('у каждого — НДС за текущий и следующий месяц, срок 25-го следующего месяца', async () => {
      const month = bishkekToday().slice(0, 7);
      const expected = [0, 1].map((n) => {
        const period = addMonths(month, n);
        const base = `${addMonths(period, 1)}-25`;
        return [`${period}-01`, base, weekday(base)];
      });
      for (const cp of cps) {
        const rows = (await reportsOf(request, cp.inn))
          .filter((r) => r.type.code === 'nds')
          .sort((a, b) => a.periodStart.localeCompare(b.periodStart));
        expect(rows.map((r) => [r.periodStart, r.dueBase, r.dueDate])).toEqual(expected);
      }
    });

    await test.step('«Кто что сдаёт»: три галочки НДС, снятая — после «Снять назначение»', async () => {
      await search(page, isMobile, word);
      await expect(page.locator('[data-matrix-cp]')).toHaveCount(3);
      const cell = (id: string) =>
        page.locator(`[data-matrix-cp="${id}"] [data-matrix-cell="nds"]`);
      for (const cp of cps) await expect(cell(cp.id)).toBeChecked();
      await expect(page.locator('[data-matrix-total="nds"]')).toHaveText('3');

      await cell(cps[2]!.id).click();
      const ask = page.getByRole('dialog', { name: 'Снять назначение: НДС?' });
      // Доработки 05.12.2026, П4: те же галочки, что у «Подбора отчётов»; текущий и будущие — отмечены.
      const cur = ask.locator('[data-report-drop="cur"]');
      await expect(cur).toContainText('Убрать отчёты текущего и будущих периодов: 2');
      await expect(cur.getByRole('checkbox')).toBeChecked();
      await ask.getByRole('button', { name: 'Снять' }).click();
      await expect(
        page.getByRole('status').getByText('Назначение снято; удалено отчётов «К сдаче»: 2'),
      ).toBeVisible();
      await expect(cell(cps[2]!.id)).not.toBeChecked();
      await expect(page.locator('[data-matrix-total="nds"]')).toHaveText('2');
      const left = (await reportsOf(request, cps[2]!.inn)).filter((r) => r.type.code === 'nds');
      expect(left).toEqual([]);

      // Галочка снова назначает вид: окно «С какого периода» — «С текущего периода» по умолчанию.
      await cell(cps[2]!.id).click();
      const again = page.getByRole('dialog', { name: 'Назначение: НДС', exact: true });
      await expect(again.locator('[data-mx-k="cur"]')).toBeChecked();
      await again.getByRole('button', { name: 'Назначить' }).click();
      await expect(again).toBeHidden();
      await expect(
        page.getByRole('status').getByText(`НДС назначен: ОсОО «${word} 3»`),
      ).toBeVisible();
      await expect(cell(cps[2]!.id)).toBeChecked();
    });
  });

  test('(задача 2.15) «Календарь»: у дня число отчётов к сдаче, нажатие на день открывает список отчётов на эту дату; в карточке «сменить» меняет ответственного, в истории — прежний и новый ответственный', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const [alisher, meerim] = [await shortName(page, 'alisher'), await shortName(page, 'meerim')];
    const word = uniqueWord('Календарь');
    const cp = await newContractor(request, origin, {
      name: `ОсОО «${word}»`,
      responsible: alisher.id,
    });
    const due = weekday(`${addMonths(bishkekToday().slice(0, 7), 1)}-15`);
    const id = await manualReport(request, origin, {
      contractorId: cp.id,
      reportTypeCode: 't1m',
      month: '2026-09-01',
      due,
    });

    // Общий календарь места «rep» (доработки 29.11.2026, блок 10): клетка дня — «N к сдаче», нажатие —
    // срез дня с таблицей отчётов среза.
    await page.goto('/app/reports/calendar');
    const cal = page.locator('[data-calendar="rep"]');
    await expect(cal.locator('[data-cal-month]')).toBeVisible();
    await cal.locator('[data-cal-move="1"]').click();
    const day = cal.locator(`[data-cal-day="${due}"]`).first();
    // На ПК — «N к сдаче», на телефоне клетка сжата: точка с подсказкой «Отчёты к сдаче: N».
    if (isMobile) await expect(day.locator('[title^="Отчёты к сдаче:"]')).toBeVisible();
    else await expect(day).toContainText('к сдаче');
    await day.click();
    await expect(cal.locator(`[data-cal-slice="${due}:${due}"]`)).toBeVisible();
    const list = cal.locator(`[data-calendar-list="${due}:${due}"]`);
    await search(page, isMobile, word);
    await expect(list.locator('[data-id]')).toHaveCount(1);
    await list.locator(`[data-id="${id}"]`).click();

    const card = page
      .getByRole('dialog')
      .filter({ has: page.locator(`[data-report-card="${id}"]`) });
    await expect(card).toContainText(alisher.shortName);
    await card.locator('[data-report-responsible]').click();
    await page
      .getByRole('menu', { name: 'Ответственный' })
      .getByRole('menuitem', { name: meerim.shortName, exact: true })
      .click();
    await expect(page.getByRole('status').getByText('Ответственный изменён')).toBeVisible();
    await expect(card).toContainText(`Ответственный: ${alisher.shortName} → ${meerim.shortName}`);
    const saved = await request.get(`/api/reports/${id}`);
    expect(((await saved.json()) as { responsible: { id: string } }).responsible.id).toBe(
      meerim.id,
    );
  });

  test('(задача 2.15) «Разовый отчёт»: срок на нерабочий день — подсказка «… — нерабочий день: срок будет …», отчёт создан со сроком на ближайший рабочий день', async ({
    page,
    request,
    baseURL,
  }) => {
    const origin = await asOwner(request, baseURL);
    const cp = await newContractor(request, origin, { name: `ОсОО «${uniqueWord('Перенос')}»` });
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await page.goto('/app/reports/all');
    await expect(page.locator('[data-grid]')).toBeVisible();
    await addMenu(page, 'Разовый отчёт');
    const dialog = page.getByRole('dialog', { name: 'Разовый отчёт' });
    await pickContractor(dialog.getByLabel('Контрагент'), cp.inn);
    await dialog.getByLabel('Вид отчёта').selectOption('t1m');
    await dialog.getByLabel('Месяц периода').fill('2026-09');
    // 12.12.2026 — суббота: срок будет 14.12.2026.
    await dialog.getByLabel('Срок сдачи').fill('2026-12-12');
    await expect(dialog.locator('[data-due-shift]')).toHaveText(
      '12.12.2026 — нерабочий день: срок будет 14.12.2026',
    );
    await dialog.getByRole('button', { name: 'Создать отчёт' }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page
        .getByRole('status')
        .getByText('Отчёт создан; срок 12.12.2026 — нерабочий день, перенесён на 14.12.2026'),
    ).toBeVisible();
    const rows = (await reportsOf(request, cp.inn)).filter((r) => r.type.code === 't1m');
    expect(rows.map((r) => r.dueDate)).toEqual(['2026-12-14']);
    const card = page.getByRole('dialog').filter({ has: page.locator('[data-report-card]') });
    await expect(card).toContainText('14.12.2026');
    await expect(card).toContainText('срок 12.12.2026 — нерабочий день, перенесён на 14.12.2026');
  });
  test('(доработки 03.12.2026) галочка в «Кто что сдаёт» открывает окно «С какого периода создавать отчёты?»: «Отмена» ничего не назначает; с прошлого периода — прошлые отчёты «К сдаче» или сразу сданные, в сообщении и истории — их число; внутренняя отчётность — сразу, без окна', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Прошлые');
    const cp = await newContractor(request, origin, { name: `ОсОО «${word}»` });
    const cp2 = await newContractor(request, origin, { name: `ОсОО «${word} 2»` });
    // Прошлые месяцы берутся из окна (ближайший и следующий за ним): «сегодня» считает сервер.
    let near = '';
    let from = '';

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await page.goto('/app/reports/matrix');
    await expect(page.locator('[data-matrix]')).toBeVisible();
    await expect(page.locator('[data-report-matrix]')).toContainText(
      'окно спросит, с текущего или с прошлого периода создавать отчёты',
    );
    await search(page, isMobile, word);
    await expect(page.locator('[data-matrix-cp]')).toHaveCount(2);
    const cellOf = (id: string, type = 'nds') =>
      page.locator(`[data-matrix-cp="${id}"] [data-matrix-cell="${type}"]`);
    const cell = cellOf(cp.id);
    const dialog = page.getByRole('dialog', { name: 'Назначение: НДС', exact: true });

    await test.step('«Отмена» — галочка пустая, отчётов нет', async () => {
      await cell.click();
      await expect(dialog).toContainText('С какого периода создавать отчёты?');
      await expect(dialog).toContainText(`ОсОО «${word}»`);
      await expect(dialog.locator('[data-mx-k="cur"]')).toBeChecked();
      // Фокус — на «С текущего периода» на ПК, на телефоне — нет (прототип: `if(!isMobile())`).
      if (isMobile) await expect(dialog.locator('[data-mx-k="cur"]')).not.toBeFocused();
      else await expect(dialog.locator('[data-mx-k="cur"]')).toBeFocused();
      await expect(dialog.locator('[data-mx-from]')).toBeDisabled();
      await expect(dialog.locator('[data-mx-mark]')).toHaveCount(0);
      await dialog.getByRole('button', { name: 'Отмена' }).click();
      await expect(dialog).toBeHidden();
      await expect(cell).not.toBeChecked();
      expect((await reportsOf(request, cp.inn)).filter((r) => r.type.code === 'nds')).toEqual([]);
    });

    await test.step('выбрал «С прошлого периода» и «Отмена» — «Закрыть без сохранения?» (аудит 06.12, Н-27)', async () => {
      await cell.click();
      await dialog.locator('[data-mx-k="old"]').check();
      await dialog.getByRole('button', { name: 'Отмена' }).click();
      await discardChanges(page);
      await expect(dialog).toBeHidden();
      await expect(cell).not.toBeChecked();
    });

    await test.step('«С прошлого периода»: два месяца назад — прошлые отчёты в списке «Будут созданы»', async () => {
      await cell.click();
      await dialog.locator('[data-mx-k="old"]').check();
      await expect(dialog.locator('[data-mx-from]')).toBeEnabled();
      if (!isMobile) await expect(dialog.locator('[data-mx-from]')).toBeFocused();
      // Прошлые месяцы — от ближайшего назад; обслуживание с 01.01.2026.
      const options = dialog.locator('[data-mx-from] option');
      near = (await options.nth(0).getAttribute('value'))!;
      from = (await options.nth(1).getAttribute('value'))!;
      expect(from < near && near < `${bishkekToday().slice(0, 7)}-01`).toBe(true);
      await expect(dialog.locator('[data-mx-from]')).toHaveValue(near);
      await dialog.locator('[data-mx-from]').selectOption(from);
      const label = (await dialog.locator(`[data-mx-from] option[value="${from}"]`).textContent())!;
      await expect(dialog.locator('[data-mx-will]')).toContainText(
        `Будут созданы отчёты: ${label} — срок`,
      );
      await expect(dialog.locator('[data-mx-will]')).toContainText('(просрочен)');
      // Прошлые отчёты будут созданы — можно сразу отметить сданными; оставляем «К сдаче».
      await expect(dialog.locator('[data-mx-mark]')).toBeVisible();
      await dialog.getByRole('button', { name: 'Назначить' }).click();
      await expect(dialog).toBeHidden();
      await expect(
        page
          .getByRole('status')
          .getByText(`НДС назначен: ОсОО «${word}»; за прошлые периоды — 2 отчёта`),
      ).toBeVisible();
      await expect(cell).toBeChecked();
    });

    await test.step('прошлые отчёты — «К сдаче»; в истории — с какого месяца и сколько', async () => {
      const rows = (await reportsOf(request, cp.inn))
        .filter((r) => r.type.code === 'nds')
        .sort((a, b) => a.periodStart.localeCompare(b.periodStart));
      expect(rows.slice(0, 2).map((r) => [r.periodStart, r.status])).toEqual([
        [from, 'todo'],
        [near, 'todo'],
      ]);
      const res = await request.get(`/api/contractors/${cp.id}/history`);
      expect(res.status()).toBe(200);
      const { items } = (await res.json()) as {
        items: { entity: string; action: string; changes: { field: string; to?: unknown }[] }[];
      };
      const created = items.find((e) => e.entity === 'assignment' && e.action === 'create');
      expect(created?.changes.find((c) => c.field === 'past')?.to).toEqual({
        n: 2,
        period: 'M',
        marked: false,
      });
    });

    await test.step('«Сразу отметить сданными» и Enter: прошлый месяц сразу «Сдан»', async () => {
      await cellOf(cp2.id).click();
      await expect(dialog).toContainText(`ОсОО «${word} 2»`);
      await dialog.locator('[data-mx-k="old"]').check();
      await expect(dialog.locator('[data-mx-from]')).toHaveValue(near);
      const nearLabel = (await dialog.locator('[data-mx-from] option').first().textContent())!;
      await expect(dialog.locator('[data-mx-will]')).toContainText(
        `Будут созданы отчёты: ${nearLabel} — срок`,
      );
      await dialog.locator('[data-mx-mark] input').check();
      // Enter в окне — «Назначить», как в прототипе; и когда фокус на самом окне (так его ставит окно
      // на телефоне).
      await dialog.focus();
      await page.keyboard.press('Enter');
      await expect(dialog).toBeHidden();
      await expect(
        page
          .getByRole('status')
          .getByText(`НДС назначен: ОсОО «${word} 2»; за прошлые периоды — 1 отчёт`),
      ).toBeVisible();
      const rows = (await reportsOf(request, cp2.inn)).filter(
        (r) => r.type.code === 'nds' && r.periodStart === near,
      );
      expect(rows.map((r) => r.status)).toEqual(['submitted']);
    });

    await test.step('внутренняя отчётность (ОПУ) — сразу, без окна', async () => {
      await expect(cellOf(cp2.id, 'opu')).not.toBeChecked();
      await cellOf(cp2.id, 'opu').click();
      await expect(
        page.getByRole('status').getByText(`ОПУ назначен: ОсОО «${word} 2»`),
      ).toBeVisible();
      await expect(cellOf(cp2.id, 'opu')).toBeChecked();
      await expect(page.getByRole('dialog', { name: 'Назначение: ОПУ', exact: true })).toHaveCount(
        0,
      );
    });
  });
});
