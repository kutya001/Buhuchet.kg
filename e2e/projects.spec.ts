import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  cardTab,
  DEMO_PASSWORD,
  discardChanges,
  expandCard,
  pickContractor,
  showStats,
  signIn,
  openSearch,
  stillElement,
} from './helpers';
import { asOwner, newContractor } from './reports';

// «Проекты контрагентов» (задача 2.26, #82, часть 1) через настоящий сайт. Демо-организация: владелец
// erkin, главный бухгалтер meerim (право «Вести проекты и разовые услуги», без «Отката статусов»).
// Проекты демо-данных: «Восстановление учёта 2024–2025» у ОсОО «Ала-Тоо Трейд» (в работе), «Переход на
// единый налог» у ОсОО «Манас Авто Плюс». Свои контрагенты, проекты и задачи — со своим словом на каждый
// запуск и проект (ПК и телефон).

/** Слово из кириллицы, своё на каждый запуск: по нему поиск находит только запись теста. */
const uniqueWord = (prefix: string) =>
  `${prefix}${Array.from({ length: 6 }, () => 'абвгдежзиклмнопрстуф'[Math.floor(Math.random() * 20)]).join('')}`;

/** «+ Добавить» модуля с одним способом — сразу окно. */
const add = (page: Page) => page.getByRole('button', { name: 'Добавить', exact: true }).click();

/** Общий поиск по вкладке (на телефоне — кнопкой «Поиск» в верхней панели). */
async function search(page: Page, isMobile: boolean, text: string) {
  await openSearch(page);
  await page.getByRole('searchbox').first().fill(text);
}

/** Подпись выбранного значения выпадающего списка. */
const selected = (select: Locator) =>
  expect.poll(() => select.evaluate((el: HTMLSelectElement) => el.selectedOptions[0]?.text));

/** Подписи вариантов выпадающего списка. */
const optionsOf = (select: Locator) =>
  select.evaluate((el: HTMLSelectElement) => [...el.options].map((o) => o.text));

/**
 * «Проекты контрагентов» → «Все» → поиск → карточка проекта. Она открывается на вкладке «Главное»
 * (прототип v136): под шапкой — строка состояния, полная шкала раскрывается нажатием на короткую.
 */
async function openProject(page: Page, isMobile: boolean, name: string) {
  await page.goto('/app/projects/all');
  await expect(page.locator('[data-grid]')).toBeVisible();
  await search(page, isMobile, name);
  const row = page.locator('[data-grid] [data-id]').filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await row.getByText(name, { exact: true }).click();
  const card = page.getByRole('dialog', { name });
  await expect(card.locator('[data-project-card] [data-status-line]')).toBeVisible();
  await expect(card.getByRole('tab', { selected: true })).toContainText('Главное');
  return card;
}

test.describe('Этап 2: проекты контрагентов', () => {
  test('(п. 16, проект) задача «По контрагенту» под «Дополнительно» показывает необязательное поле проекта только с проектами выбранного контрагента; проект задачи — ссылкой в её карточке и в карточке проекта', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const title = uniqueWord('Акт сверки ');
    await signIn(page.request, new URL(baseURL!).origin, 'meerim', DEMO_PASSWORD);
    await page.goto('/app/tasks/byme');
    await expect(page.locator('[data-grid]')).toBeVisible();
    await add(page);
    const form = page.getByRole('dialog', { name: 'Новая задача' });
    await form.locator('[data-task-scope]').getByRole('button', { name: 'По контрагенту' }).click();
    // Прототип v136: галочки «Проект» нет — поле «Проект» под «Дополнительно», первым пунктом «Без проекта».
    await expect(form.getByRole('switch', { name: 'Проект' })).toHaveCount(0);
    await form.locator('[data-task-more-fields] > summary').click();
    const project = form.getByRole('combobox', { name: /^Проект/ });
    await expect(project).toBeVisible();
    // Контрагент не выбран — сначала его.
    await expect.poll(() => optionsOf(project)).toEqual(['— сначала выберите контрагента —']);
    await pickContractor(form.getByLabel(/^Контрагент/), 'Ала-Тоо Трейд');
    await expect
      .poll(() => optionsOf(project))
      .toEqual(['Без проекта', 'Восстановление учёта 2024–2025']);
    await form.getByLabel(/^Название/).fill(title);
    await project.selectOption({ label: 'Восстановление учёта 2024–2025' });
    // У другого контрагента — его проекты; выбранный проект снимается.
    await pickContractor(form.getByLabel(/^Контрагент/), 'Манас Авто Плюс');
    await expect.poll(() => optionsOf(project)).toEqual(['Без проекта', 'Переход на единый налог']);
    await selected(project).toBe('Без проекта');
    await pickContractor(form.getByLabel(/^Контрагент/), 'Ала-Тоо Трейд');
    await project.selectOption({ label: 'Восстановление учёта 2024–2025' });
    await form.getByRole('button', { name: 'Поставить задачу' }).click();
    await expect(form).toBeHidden();

    await search(page, isMobile, title);
    const row = page.locator('[data-grid] [data-id]').filter({ hasText: title });
    await expect(row).toHaveCount(1);
    await row.getByText(title, { exact: true }).click();
    const card = page.getByRole('dialog', { name: title });
    await expect(card).toContainText('ОсОО «Ала-Тоо Трейд»');
    await card.getByRole('button', { name: 'Восстановление учёта 2024–2025' }).click();
    const projectCard = page.getByRole('dialog', { name: 'Восстановление учёта 2024–2025' });
    await expect(projectCard.locator('[data-project-card]')).toBeVisible();
    // «Главное» — коротко «N открыто из M»; сами задачи — на вкладке «Работы» (прототип v136).
    await expect(projectCard.locator('[data-pj-tasks-short]')).toHaveText(/^\d+ открыто из \d+$/);
    await cardTab(page, projectCard, isMobile, 'Работы');
    await expect(projectCard.locator('[data-pj-task-row]').filter({ hasText: title })).toHaveCount(
      1,
    );
  });

  test('(п. 33, карточка проекта) на телефоне в карточке проекта шкала — шаги столбиком с датами справа, «История статусов» — записи одна под другой; ничего не обрезано и не прокручивается вбок', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    // Свой проект: создан «В работе» и завершён — две записи «Истории статусов» (у демо-проектов, как в
    // прототипе, одна: «Проект создан»).
    const origin = await asOwner(page.request, baseURL);
    const word = uniqueWord('Проверка');
    const cp = await newContractor(page.request, origin, {
      name: `ОсОО «${word}»`,
      tariffAmount: 0,
    });
    const me = (await (await page.request.get('/api/auth/me')).json()) as {
      employee: { id: string } | null;
    };
    const name = `Подготовка к налоговой проверке ${word}`;
    const created = await page.request.post('/api/projects', {
      headers: { origin },
      data: {
        contractorId: cp.id,
        status: 'in_progress',
        name,
        startsOn: '2026-10-01',
        endsOn: '2099-12-31',
        description: '',
        plan: null,
        members: [me.employee!.id],
        lead: me.employee!.id,
        works: [],
      },
    });
    expect(created.status()).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const { version } = (await (await page.request.get(`/api/projects/${id}`)).json()) as {
      version: number;
    };
    const done = await page.request.post(`/api/projects/${id}/status`, {
      headers: { origin },
      data: { to: 'done', version },
    });
    expect(done.status()).toBe(200);

    const card = await openProject(page, isMobile, name);
    // Полная шкала — под строкой состояния, раскрывается нажатием на короткую.
    await expect(card.locator('ol[data-status-scale]')).toBeHidden();
    await expandCard(card);
    const steps = card.locator('ol[data-status-scale] > li > button');
    await expect(steps).toHaveCount(3);
    const boxes = await Promise.all([0, 1].map(async (i) => (await steps.nth(i).boundingBox())!));
    const noOverflow = async () => {
      const overflow = await card.evaluate((dialog) => {
        const edge = dialog.getBoundingClientRect().right + 1;
        return [...dialog.querySelectorAll('[data-project-card] *')]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.right > edge;
          })
          .map((el) => `${el.tagName} ${(el.textContent ?? '').slice(0, 40)}`);
      });
      expect(overflow).toEqual([]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(0);
    };
    if (isMobile) {
      expect(Math.abs(boxes[1]!.x - boxes[0]!.x)).toBeLessThanOrEqual(1);
      expect(boxes[1]!.y).toBeGreaterThan(boxes[0]!.y + boxes[0]!.height - 1);
      const date = steps.nth(1).locator('small', { hasText: /^\d\d\.\d\d\.\d{4} \d\d:\d\d$/ });
      const at = (await date.boundingBox())!;
      expect(at.x).toBeGreaterThan(boxes[1]!.x + boxes[1]!.width / 2);
    } else {
      expect(boxes[1]!.x).toBeGreaterThan(boxes[0]!.x + boxes[0]!.width);
    }
    await noOverflow();
    // «История статусов» — на вкладке «История».
    await cardTab(page, card, isMobile, 'История');
    const rows = card.locator('[data-status-history] tbody > tr');
    await expect(rows).toHaveCount(2);
    if (isMobile) {
      await expect(card.locator('[data-status-history] thead')).toBeHidden();
      const [first, second] = await Promise.all([
        rows.nth(0).boundingBox(),
        rows.nth(1).boundingBox(),
      ]);
      expect(second!.y).toBeGreaterThanOrEqual(first!.y + first!.height - 1);
    }
    await noOverflow();
  });

  test('(проверка задачи #82) «+ Добавить» → «Проект»: карточка открывается сама; «В работу» на шкале после вопроса, работа отмечается сделанной, откат — только с причиной', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Проект');
    const cpName = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name: cpName, tariffAmount: 0 });
    const name = `Восстановление учёта ${word}`;

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await page.goto('/app/projects/active');
    await expect(page.locator('[data-grid]')).toBeVisible();
    // Плашки-итоги по умолчанию скрыты (прототип v88) — на ПК показать кнопкой «Статистика».
    if (!isMobile) {
      await showStats(page);
      await expect(page.locator('[data-plate="run"]')).toBeVisible();
    }
    await add(page);
    const dlg = page.getByRole('dialog', { name: 'Новый проект' });
    await dlg.locator('[data-pd-ok]').click();
    await expect(dlg).toContainText('Введите название');
    await expect(dlg).toContainText('Выберите контрагента');
    await dlg.locator('[data-pd-name]').fill(name);
    await pickContractor(dlg.locator('[data-pd-cp]'), cp.inn);
    // Прототип v136: стоимость, главный, описание и работы — под «Дополнительно».
    const more = dlg.locator('[data-pd-more]');
    await expect(more).not.toHaveAttribute('open', '');
    await expect(dlg.locator('[data-pd-plan]')).toBeHidden();
    await more.locator('summary').click();
    await dlg.locator('[data-pd-plan]').fill('50000');
    await expect(more.locator('summary')).toHaveText(/^Дополнительно\s*· заполнено 1$/);
    await dlg.locator('[data-pd-work-add]').click();
    await dlg.locator('[data-pd-work-name]').last().fill('Подготовить документы к освоению');
    await dlg.locator('[data-pd-ok]').click();
    await expect(dlg).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: 'Проект создан' })).toBeVisible();

    // Прототип: созданный проект сразу открывается.
    const card = page.getByRole('dialog', { name });
    await expect(card.locator('[data-project-card]')).toBeVisible();
    await expect(card).toContainText(cpName);
    // «Главное»: коротко работы и деньги; внизу — следующий шаг вместо «Готово» (пока есть остаток —
    // «Записать оплату»).
    await expect(card.locator('[data-pj-works-short]')).toHaveText('0 из 1');
    await expect(card).toContainText(/Запланировано\s*50\s000\sсом/);
    await expect(card.getByRole('button', { name: 'Готово', exact: true })).toHaveCount(0);
    // Главная кнопка открывает то же окно оплаты, что «Записать оплату» в блоке «Оплаты».
    await card.locator('[data-pj-main="pay"]').click();
    const payDlg = page.getByRole('dialog', { name: 'Оплата по проекту' });
    await expect(payDlg).toContainText('Осталось получить 50 000 сом');
    await payDlg.getByRole('button', { name: 'Отмена', exact: true }).click();
    await expect(payDlg).toBeHidden();

    await expandCard(card);
    await card.locator('ol[data-status-scale] button[title="Перевести в «В работе»"]').click();
    const ask = page.getByRole('dialog', { name: 'Перевести проект в «В работе»?' });
    await ask.getByRole('button', { name: 'В работу' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Статус проекта: В работе' }),
    ).toBeVisible();
    await cardTab(page, card, isMobile, 'История');
    await expect(card.locator('[data-status-history] tbody > tr')).toHaveCount(2);

    await cardTab(page, card, isMobile, 'Работы');
    await expect(card).toContainText('Работы · 0 из 1');
    await card.locator('[data-pj-work]').check();
    await expect(card).toContainText('Работы · 1 из 1');
    await expect(card.getByRole('tab', { selected: true })).toContainText('1/1');
    await cardTab(page, card, isMobile, 'История');
    await expect(card).toContainText('Сделано: Подготовить документы к освоению');

    await card.locator('[data-pj-more]').click();
    await page.getByRole('menuitem', { name: 'Откатить в «Планируется»' }).click();
    const back = page.getByRole('dialog', { name: 'Откатить: «В работе» → «Планируется»' });
    await expect(back).toContainText('Проект вернётся в план.');
    await back.locator('[data-rollback-ok]').click();
    await expect(back).toContainText('Укажите причину');
    await back.getByRole('textbox').fill('Ошиблись со сроком начала');
    await back.locator('[data-rollback-ok]').click();
    await expect(back).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: 'Откат выполнен' })).toBeVisible();
    await expect(card.locator('[data-status-history]')).toContainText('Ошиблись со сроком начала');
    const saved = (await (await request.get(`/api/contractors/${cp.id}/projects`)).json()) as {
      items: { name: string; status: string }[];
    };
    expect(saved.items).toEqual([expect.objectContaining({ name, status: 'planned' })]);
  });

  test('(доработки 17.11.2026, карточка проекта) у проекта без стоимости внизу карточки следующий шаг: «В работу» переводит сразу, без вопроса, после него кнопка — «Завершить»; у завершённого проекта следующего шага нет', async ({
    page,
    request,
    baseURL,
  }) => {
    const origin = await asOwner(request, baseURL);
    const word = uniqueWord('Шаг');
    const cpName = `ОсОО «${word}»`;
    const cp = await newContractor(request, origin, { name: cpName, tariffAmount: 0 });
    const name = `Сверка с налоговой ${word}`;

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await page.goto('/app/projects/active');
    await expect(page.locator('[data-grid]')).toBeVisible();
    await add(page);
    const dlg = page.getByRole('dialog', { name: 'Новый проект' });
    await dlg.locator('[data-pd-name]').fill(name);
    await pickContractor(dlg.locator('[data-pd-cp]'), cp.inn);
    await dlg.locator('[data-pd-ok]').click();
    await expect(dlg).toBeHidden();

    const card = page.getByRole('dialog', { name });
    await expect(card.locator('[data-project-card] [data-status-line]')).toBeVisible();
    // Стоимости нет — «Записать оплату» главной кнопкой не становится: внизу шаг по шкале.
    await expect(card.locator('[data-pj-main="pay"]')).toHaveCount(0);
    const start = card.locator('[data-pj-main="in_progress"]');
    await expect(start).toHaveText('В работу');
    await start.click();
    // Прототип `pj-next`: статус меняется сразу; вопрос — только у шага на шкале.
    await expect(
      page.getByRole('status').filter({ hasText: 'Статус проекта: В работе' }),
    ).toBeVisible();
    await expect(page.getByRole('dialog', { name: /^Перевести проект/ })).toHaveCount(0);
    const finish = card.locator('[data-pj-main="done"]');
    await expect(finish).toHaveText('Завершить');
    await finish.click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Статус проекта: Завершён' }),
    ).toBeVisible();
    await expect(card.locator('[data-pj-main]')).toHaveCount(0);
    const saved = (await (await request.get(`/api/contractors/${cp.id}/projects`)).json()) as {
      items: { name: string; status: string }[];
    };
    expect(saved.items).toEqual([expect.objectContaining({ name, status: 'done' })]);
  });

  test('(прототип v131, окно проекта) «Новый проект» без ввода закрывается сразу; после смены срока «Отмена» спрашивает «Закрыть без сохранения?», проект не создан', async ({
    page,
    request,
    baseURL,
  }) => {
    const origin = await asOwner(request, baseURL);
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await page.goto('/app/projects/active');
    await expect(page.locator('[data-grid]')).toBeVisible();
    const dlg = page.getByRole('dialog', { name: 'Новый проект' });
    const ask = page.getByRole('dialog', { name: 'Закрыть без сохранения?' });

    await add(page);
    await expect(dlg.locator('[data-pd-to]')).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
    await dlg.getByRole('button', { name: 'Отмена', exact: true }).click();
    await expect(dlg).toBeHidden();
    await expect(ask).toHaveCount(0);

    // Срок — тоже ввод: прежде вопрос задавался только после названия, стоимости, описания и работ.
    await add(page);
    await dlg.locator('[data-pd-to]').fill('2031-01-15');
    await dlg.getByRole('button', { name: 'Отмена', exact: true }).click();
    await discardChanges(page);
    await expect(dlg).toBeHidden();
  });

  test('(п. 66, транш проекта) транш 50 000 сом, изменённый на 45 000 сом с причиной, уменьшает «получено» проекта; без причины сумма не меняется', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    // Свой проект со стоимостью 60 000 сом: транш записывается в карточке, меняется в окне транша.
    const origin = await asOwner(page.request, baseURL);
    const word = uniqueWord('Транш');
    const cp = await newContractor(page.request, origin, {
      name: `ОсОО «${word}»`,
      tariffAmount: 0,
    });
    const me = (await (await page.request.get('/api/auth/me')).json()) as {
      employee: { id: string } | null;
    };
    const name = `Аудит запасов ${word}`;
    const created = await page.request.post('/api/projects', {
      headers: { origin },
      data: {
        contractorId: cp.id,
        status: 'in_progress',
        name,
        startsOn: '2026-10-01',
        endsOn: '2099-12-31',
        description: '',
        plan: 6_000_000,
        members: [me.employee!.id],
        lead: me.employee!.id,
        works: [],
      },
    });
    expect(created.status()).toBe(201);
    const { id } = (await created.json()) as { id: string };

    const card = await openProject(page, isMobile, name);
    await cardTab(page, card, isMobile, 'Оплаты');
    await expect(card).toContainText('Оплаты · 0');
    await expect(card).toContainText('Оплат пока не было');
    await card.locator('[data-pj-pay]').click();
    const pay = page.getByRole('dialog').filter({ has: page.locator('[data-pj-pay-dlg]') });
    await expect(pay).toContainText(/Осталось получить\s*60\s000\sсом/);
    await pay.locator('[data-pt-amount]').fill('70000');
    await pay.locator('[data-pt-ok]').click();
    await expect(pay).toContainText(/Больше остатка: осталось\s*60\s000\sсом/);
    await pay.locator('[data-pt-amount]').fill('50000');
    await pay.locator('[data-pt-note]').fill('Аванс');
    await pay.locator('[data-pt-ok]').click();
    await expect(pay).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: 'Оплата записана' })).toBeVisible();
    await expect(card).toContainText('Оплаты · 1');
    await expect(card.locator('[data-pj-paid]')).toHaveText(/^50\s000/);
    await expect(card).toContainText(/Получено\s*50\s000\sсом/);

    // Окно транша → «Изменить»: без причины сумма не меняется, с причиной — меняется.
    await card.locator('[data-pt-row]').click();
    const win = page.getByRole('dialog').filter({ has: page.locator('[data-pt-window]') });
    await expect(win.locator('[data-pt-received]')).toHaveText(/^50\s000\sсом из 60\s000\sсом$/);
    await win.locator('[data-fin-action="edit"]').click();
    const edit = page.getByRole('dialog').filter({ has: page.locator('[data-pt-edit]') });
    await edit.locator('[data-pt-amount]').fill('45000');
    await edit.locator('[data-pt-ok]').click();
    await expect(edit).toContainText('Укажите причину: меняется сумма');
    const before = (await (await page.request.get(`/api/projects/${id}`)).json()) as {
      money: { paid: number } | null;
    };
    expect(before.money?.paid).toBe(5_000_000);
    await edit.locator('[data-pt-reason]').fill('Клиент вернул 5 000 сом');
    await edit.locator('[data-pt-ok]').click();
    await expect(edit).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: 'Операция изменена' })).toBeVisible();
    await expect(win).toContainText('Изменена');
    await expect(win).toContainText('Клиент вернул 5 000 сом');
    await expect(win.locator('[data-pt-received]')).toHaveText(/^45\s000\sсом из 60\s000\sсом$/);
    // «Готово» в окне операции нет (прототип v136): закрывают крестиком.
    await expect(win.getByRole('button', { name: 'Готово', exact: true })).toHaveCount(0);
    await win.getByRole('button', { name: 'Закрыть', exact: true }).click();
    await expect(win).toBeHidden();

    await expect(card.locator('[data-pj-paid]')).toHaveText(/^45\s000/);
    await expect(card).toContainText(/Получено\s*45\s000\sсом/);
    await expect(card.locator('[data-pt-row]')).toContainText('изменена');
    const after = (await (await page.request.get(`/api/projects/${id}`)).json()) as {
      money: { paid: number } | null;
    };
    expect(after.money?.paid).toBe(4_500_000);
  });
  test('(аудит 06.12, Н-84, П9) «Возврат по проекту» уменьшает «Получено», не больше полученного; «Отменить проект» с оплатами спрашивает о возврате и отменяет вместе с ним', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const word = uniqueWord('Возврат');
    const cp = await newContractor(page.request, origin, {
      name: `ОсОО «${word}»`,
      tariffAmount: 0,
    });
    const me = (await (await page.request.get('/api/auth/me')).json()) as {
      employee: { id: string } | null;
    };
    const name = `Сопровождение ${word}`;
    const created = await page.request.post('/api/projects', {
      headers: { origin },
      data: {
        contractorId: cp.id,
        status: 'in_progress',
        name,
        startsOn: '2026-10-01',
        endsOn: '2099-12-31',
        description: '',
        plan: 6_000_000,
        members: [me.employee!.id],
        lead: me.employee!.id,
        works: [],
      },
    });
    expect(created.status()).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const paid = await page.request.post(`/api/projects/${id}/payments`, {
      headers: { origin },
      data: { amount: 5_000_000, date: '2026-10-15', note: 'Аванс' },
    });
    expect(paid.status()).toBe(201);
    const paidNow = async () =>
      (
        (await (await page.request.get(`/api/projects/${id}`)).json()) as {
          money: { paid: number } | null;
        }
      ).money?.paid;

    const card = await openProject(page, isMobile, name);
    await cardTab(page, card, isMobile, 'Оплаты');
    await expect(card.locator('[data-pj-paid]')).toHaveText(/^50\s000/);
    await card.locator('[data-pj-back]').click();
    const back = page.getByRole('dialog').filter({ has: page.locator('[data-pj-back-dlg]') });
    await expect(back).toContainText(/Получено по проекту\s*50\s000\sсом/);
    await back.locator('[data-pb-amount]').fill('60000');
    await back.locator('[data-pb-ok]').click();
    await expect(back).toContainText(/Не больше полученного:\s*50\s000\sсом/);
    expect(await paidNow()).toBe(5_000_000);
    await back.locator('[data-pb-amount]').fill('20000');
    await back.locator('[data-pb-note]').fill('Клиент отказался от части работ');
    await back.locator('[data-pb-ok]').click();
    await expect(back).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: 'Возврат по проекту записан' }),
    ).toBeVisible();
    await expect(card.locator('[data-pj-paid]')).toHaveText(/^30\s000/);
    await expect(card).toContainText(/Получено\s*30\s000\sсом/);
    await expect(card.locator('[data-pt-row]').filter({ hasText: 'возврат' })).toHaveCount(1);
    expect(await paidNow()).toBe(3_000_000);
    // Окно возврата → «Удалить»: что станет с «Получено» — для возврата свой текст (прототип v200);
    // «Отмена» ничего не меняет.
    await card.locator('[data-pt-row]').filter({ hasText: 'возврат' }).click();
    const backWin = page.getByRole('dialog').filter({ has: page.locator('[data-pt-window]') });
    await backWin.locator('[data-fin-more]').click();
    await page.getByRole('menuitem', { name: 'Удалить' }).click();
    const del = page.getByRole('dialog').filter({ has: page.locator('[data-pt-delete]') });
    await expect(del).toContainText(
      '«Получено» по проекту увеличится, остаток к получению уменьшится.',
    );
    await del.getByRole('button', { name: 'Отмена' }).click();
    await expect(del).toBeHidden();
    await backWin.getByRole('button', { name: 'Закрыть', exact: true }).click();
    await expect(backWin).toBeHidden();
    expect(await paidNow()).toBe(3_000_000);
    await cardTab(page, card, isMobile, 'История');
    await expect(card).toContainText(
      /Возврат по проекту 20\s000\sсом: Клиент отказался от части работ/,
    );

    // «Отменить проект»: по проекту получено — окно с «Не отменять», «Отменить без возврата» и
    // «Оформить возврат»; возврат всей суммы отменяет проект.
    await card.locator('[data-pj-more]').click();
    await page.getByRole('menuitem', { name: 'Отменить проект' }).click();
    const ask = page.getByRole('dialog', { name: 'Отменить проект?' });
    await expect(ask).toContainText(/По проекту получено\s*30\s000\sсом\./);
    await expect(ask.getByRole('button', { name: 'Не отменять' })).toBeVisible();
    await expect(ask.locator('[data-pc-no]')).toHaveText('Отменить без возврата');
    await ask.locator('[data-pc-back]').click();
    await expect(ask).toBeHidden();
    const whole = page.getByRole('dialog').filter({ has: page.locator('[data-pj-back-dlg]') });
    await expect(whole.locator('[data-pb-amount]')).toHaveValue(/^30\s?000/);
    await whole.locator('[data-pb-ok]').click();
    await expect(whole).toBeHidden();
    await expect
      .poll(async () => {
        const p = (await (await page.request.get(`/api/projects/${id}`)).json()) as {
          status: string;
          money: { paid: number } | null;
        };
        return [p.status, p.money?.paid];
      })
      .toEqual(['cancelled', 0]);
  });

  test('(228) клиент заплатил снова после возврата по проекту: удалить возврат нельзя, уменьшить — не ниже излишка', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const word = uniqueWord('Повтор');
    const cp = await newContractor(page.request, origin, {
      name: `ОсОО «${word}»`,
      tariffAmount: 0,
    });
    const me = (await (await page.request.get('/api/auth/me')).json()) as {
      employee: { id: string } | null;
    };
    const send = async (path: string, data: Record<string, unknown>) => {
      const res = await page.request.post(path, { headers: { origin }, data });
      expect(res.status()).toBe(201);
      return (await res.json()) as { id: string };
    };
    const name = `Сопровождение ${word}`;
    const { id } = await send('/api/projects', {
      contractorId: cp.id,
      status: 'in_progress',
      name,
      startsOn: '2026-10-01',
      endsOn: '2099-12-31',
      description: '',
      plan: 1_000_000,
      members: [me.employee!.id],
      lead: me.employee!.id,
      works: [],
    });
    // Получено 10 000, вернули 5 000, заплатили ещё 3 000: без возврата было бы 13 000 из 10 000.
    await send(`/api/projects/${id}/payments`, { amount: 1_000_000, date: '2026-10-15' });
    await send(`/api/projects/${id}/refund`, {
      amount: 500_000,
      date: '2026-10-16',
      note: 'Вернули часть',
    });
    await send(`/api/projects/${id}/payments`, { amount: 300_000, date: '2026-10-17' });

    const card = await openProject(page, isMobile, name);
    await cardTab(page, card, isMobile, 'Оплаты');
    await card.locator('[data-pt-row]').filter({ hasText: 'возврат' }).click();
    const win = page.getByRole('dialog').filter({ has: page.locator('[data-pt-window]') });
    const act = async (item: string) => {
      await stillElement(win);
      await win.locator('[data-fin-more]').click();
      const point = page.getByRole('menuitem', { name: item });
      await stillElement(point);
      await point.click();
    };
    await act('Удалить');
    const blocked = page
      .getByRole('dialog')
      .filter({ has: page.locator('[data-pt-delete-blocked]') });
    await expect(blocked).toContainText('Удалить нельзя');
    await expect(blocked).toContainText(
      /«Получено» станет 13\s000\sсом при стоимости проекта 10\s000\sсом/,
    );
    await blocked.getByRole('button', { name: 'Понятно' }).click();
    await expect(blocked).toBeHidden();

    await act('Изменить');
    const edit = page.getByRole('dialog').filter({ has: page.locator('[data-pt-edit]') });
    await edit.locator('[data-pt-amount]').fill('2999');
    await edit.locator('[data-pt-ok]').click();
    await expect(edit).toContainText(/Возврат не меньше 3\s000\sсом/);
    await edit.locator('[data-pt-amount]').fill('3000');
    await edit.locator('[data-pt-reason]').fill('Вернули меньше');
    await edit.locator('[data-pt-ok]').click();
    await expect(edit).toBeHidden();
    await expect
      .poll(
        async () =>
          (
            (await (await page.request.get(`/api/projects/${id}`)).json()) as {
              money: { paid: number } | null;
            }
          ).money?.paid,
      )
      .toBe(1_000_000);
  });
});
