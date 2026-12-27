import { expect, test, type APIRequestContext, type Page, type Route } from '@playwright/test';
import { newOrgOwner, stillElement, uniqueLogin } from './helpers';
import { connectAllTypes } from './orgs';
import { manualReport, newContractor } from './reports';

// «Показать как», «Обзор экрана» и знакомые элементы (задача 2.31). Шаги засчитываются один раз, а
// знакомые элементы копятся у пользователя, поэтому каждый тест — со своей новой организацией и её
// владельцем (`newOrgOwner`). Пункты 48 и 59 приёмки — на «Отчетах для сдачи» (2.13) и форме
// «Новый контрагент» (2.09); тот же механизм — на «Сотрудниках», «Ролях» и «Задачах».

async function stepDone(api: APIRequestContext, id: string) {
  // Чтение — повтор безопасен: после долгого показа сайт мог закрыть простаивающее соединение
  // (docs/typical-mistakes.md № 26).
  const res = await api.get('/api/kb/me', { maxRetries: 2 });
  expect(res.status(), await res.text()).toBe(200);
  const me = (await res.json()) as {
    lessons: { steps: { id: string; done: { how: string } | null }[] }[];
  };
  return me.lessons.flatMap((l) => l.steps).find((s) => s.id === id)?.done ?? null;
}

async function knownCount(api: APIRequestContext) {
  const res = await api.get('/api/kb/known');
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { keys: string[] }).keys.length;
}

const bubble = (page: Page) => page.locator('[data-tour-bubble]');
const nextButton = (page: Page) => page.locator('[data-tour-next]');
const titleOf = (page: Page) => bubble(page).locator('b').first();

/**
 * Облачко стоит на месте. Оно переезжает к элементу за 250 мс и ставится ещё раз через 260 мс
 * (packages/ui/src/tour.tsx): нажатие по переезжающей кнопке теряется молча (типовая ошибка № 34).
 */
const bubbleSettled = (page: Page) => stillElement(bubble(page));

/** Облачко готово («Далее» доступна, облачко не переезжает): «N из M». */
async function position(page: Page) {
  await expect(nextButton(page)).toBeEnabled();
  await bubbleSettled(page);
  const text = (await page.locator('[data-tour-count]').textContent()) ?? '';
  const m = /^(\d+) из (\d+)$/.exec(text);
  expect(m, text).not.toBeNull();
  return { i: Number(m![1]), n: Number(m![2]) };
}

/**
 * «Далее» и дождаться следующего облачка. Подготовка облачка со сменой экрана или окна на медленной
 * машине идёт до ~8 с (закрыть окна, перейти, дождаться загрузки — apps/web/src/kb/tour/tour-dom.ts).
 */
async function forward(page: Page) {
  const { i, n } = await position(page);
  await nextButton(page).click();
  await expect(page.locator('[data-tour-count]')).not.toHaveText(`${i} из ${n}`, {
    timeout: 10_000,
  });
}

/**
 * Листать «Далее» до облачка с одной из кнопок `stop`: заголовки и пояснения пройденных облачков и
 * кнопка.
 */
async function toEnd(page: Page, stop: string[] = ['Готово']) {
  const titles: string[] = [];
  const texts: string[] = [];
  for (let k = 0; k < 120; k++) {
    await position(page);
    titles.push(((await titleOf(page).textContent()) ?? '').trim());
    texts.push(((await bubble(page).locator('p').first().textContent()) ?? '').trim());
    const label = ((await nextButton(page).textContent()) ?? '').trim();
    if (stop.includes(label)) return { titles, texts, label };
    await forward(page);
  }
  throw new Error(`Показ не дошёл до ${stop.join(' / ')}: ${titles.join(' · ')}`);
}

/** Знакомые элементы уходят на сервер, когда показ закончен. */
const knownSaved = (page: Page) =>
  page.waitForResponse(
    (r) => r.url().endsWith('/api/kb/known') && r.request().method() === 'POST' && r.ok(),
  );

async function endShow(page: Page) {
  await bubbleSettled(page);
  await bubble(page).getByRole('button', { name: 'Закончить показ', exact: true }).last().click();
}

async function showStep(page: Page, id: string) {
  await page.goto('/app/kb/lessons');
  await page
    .locator(`[data-kb-step="${id}"]`)
    .getByRole('button', { name: /^Показать (как|ещё раз)$/ })
    .click();
}

/** Новая организация с контрагентом и отчётом НДС на вкладке «В этом месяце» (срок — сегодня). */
async function reportThisWeek(page: Page, origin: string) {
  await newOrgOwner(page.request, origin);
  await connectAllTypes(page.request, origin);
  const staff = (await (await page.request.get('/api/staff?size=all')).json()) as {
    items: { id: string }[];
  };
  const made = await page.request.post('/api/contractors', {
    headers: { origin },
    data: {
      name: 'ОсОО «Показ отчётов»',
      inn: `08${Date.now().toString().slice(-8)}${String(Math.floor(Math.random() * 10_000)).padStart(4, '0')}`,
      phone: '+996505890076',
      kind: 'regular',
      formCode: 'ФС-01',
      regimeCode: 'РЕЖ-01',
      gked: '46.34.0',
      taxOfficeCode: null,
      startDate: '2026-01-01',
      responsibleEmployeeId: staff.items[0]!.id,
    },
  });
  expect(made.status(), await made.text()).toBe(201);
  const cp = (await made.json()) as { id: string };
  await manualReport(page.request, origin, {
    contractorId: cp.id,
    reportTypeCode: 'nds',
    month: '2026-09-01',
    // Срок — сегодня по Бишкеку: отчёт на вкладке «В этом месяце».
    due: new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10),
  });
}

test.describe('Этап 2: База знаний — «Показать как» и «Обзор экрана»', () => {
  // Новая организация (`pnpm db:create-org`) и показ на десятки облачков.
  test.describe.configure({ timeout: 120_000 });

  test('(проверка задачи #87; механизм п. 48 на «Ролях») «Показать как» у шага «Посмотреть»: облачка с «N из M»; «Закончить показ» на середине не засчитывает шаг; «Продолжить с 3 из M» — без пройденных облачков; проход до «Готово» засчитывает шаг показом', async ({
    page,
    baseURL,
  }) => {
    await newOrgOwner(page.request, new URL(baseURL!).origin);
    await showStep(page, 'roles');
    await expect(page).toHaveURL(/\/app\/staff\/roles/);
    const first = await position(page);
    expect(first.i).toBe(1);
    const n = first.n;
    expect(n).toBeGreaterThan(4);
    await expect(titleOf(page)).toHaveText('Посмотреть роли и права');

    await forward(page);
    await forward(page);
    expect(await position(page)).toEqual({ i: 3, n });
    const saved = knownSaved(page);
    await endShow(page);
    await saved;
    await expect(bubble(page)).toHaveCount(0);
    await expect(page.getByText('Показ не пройден до конца')).toBeVisible();
    expect(await stepDone(page.request, 'roles')).toBeNull();

    // Второй раз — «Продолжить показ?»: «Продолжить» пропускает уже пройденные (знакомые) облачки.
    await showStep(page, 'roles');
    const ask = page.getByRole('dialog', { name: 'Продолжить показ?' });
    await expect(ask).toContainText(`В прошлый раз вы закончили показ на облачке 3 из ${n}.`);
    await expect(ask.getByRole('button', { name: 'Сначала' })).toBeVisible();
    await ask.getByRole('button', { name: `Продолжить с 3 из ${n}` }).click();
    // Вступление знакомым не становится — пропущено одно облачко, второе.
    const resumed = await position(page);
    expect(resumed).toEqual({ i: 1, n: n - 1 });
    await expect(page.locator('[data-tour-skipped]')).toHaveText(
      /Пропущено знакомых элементов: 1\s*Показать всё/,
    );

    const { label } = await toEnd(page);
    expect(label).toBe('Готово');
    await nextButton(page).click();
    await expect(bubble(page)).toHaveCount(0);
    await expect(
      page.getByRole('dialog', { name: 'Шаг выполнен: вы посмотрели «Посмотреть роли и права»' }),
    ).toBeVisible();
    expect(await stepDone(page.request, 'roles')).toMatchObject({ how: 'show' });

    await page.goto('/app/kb/lessons');
    const step = page.locator('[data-kb-step="roles"]');
    await expect(step).toHaveAttribute('data-kb-state', 'done');
    await expect(step).toContainText('засчитано показом');
    await expect(step.getByRole('button', { name: 'Показать ещё раз' })).toBeVisible();
  });

  // ОТКЛОНЕНИЕ: docs/deviations.md#Г-7
  test('(п. 59, решение Г-7) после показа «Ролей» показ карточки сотрудника пропускает знакомые общие элементы: «Пропущено знакомых элементов: N» и «Показать всё»; повторный показ «Ролей» — «Всё на этом экране вам уже знакомо»; «Показывать всё заново» в «Мой уровень»', async ({
    page,
    baseURL,
  }) => {
    await newOrgOwner(page.request, new URL(baseURL!).origin);
    await showStep(page, 'roles');
    const roles = await toEnd(page);
    expect(roles.titles).toContain('«На весь экран»');
    let saved = knownSaved(page);
    await nextButton(page).click();
    await saved;
    await page.getByRole('button', { name: 'Остаться здесь' }).click();

    // Карточка сотрудника: общие элементы, объяснённые в «Ролях», не показываются.
    await showStep(page, 'empcard');
    await position(page);
    const skipped = page.locator('[data-tour-skipped]');
    await expect(skipped).toContainText(/Пропущено знакомых элементов: \d+/);
    await expect(skipped.getByRole('button', { name: 'Показать всё' })).toBeVisible();
    const card = await toEnd(page);
    expect(card.titles).not.toContain('«На весь экран»');
    expect(card.titles.some((x) => x.startsWith('Карточка'))).toBe(true);
    saved = knownSaved(page);
    await endShow(page);
    await saved;

    // «Показать всё» — тот же показ целиком, с «На весь экран».
    await showStep(page, 'empcard');
    const ask = page.getByRole('dialog', { name: 'Продолжить показ?' });
    await ask.getByRole('button', { name: 'Сначала' }).click();
    const full = await toEnd(page);
    expect(full.titles).toContain('«На весь экран»');
    await expect(skipped).toHaveCount(0);
    await endShow(page);
    await expect(bubble(page)).toHaveCount(0);

    // Повторный показ пройденного шага «Посмотреть» — одно облачко «Всё на этом экране вам уже знакомо».
    await showStep(page, 'roles');
    expect(await position(page)).toEqual({ i: 1, n: 1 });
    await expect(titleOf(page)).toHaveText('Всё на этом экране вам уже знакомо');
    await expect(nextButton(page)).toHaveText('Готово');
    await expect(skipped).toContainText(`Пропущено знакомых элементов: ${roles.titles.length - 2}`);
    await bubbleSettled(page);
    await bubble(page).getByRole('button', { name: 'Показать всё' }).click();
    await expect(page.locator('[data-tour-count]')).toHaveText(`1 из ${roles.titles.length}`);
    await expect(skipped).toHaveCount(0);
    await endShow(page);

    // «Показывать всё заново»: знакомых элементов нет, выполненные шаги остаются.
    expect(await knownCount(page.request)).toBeGreaterThan(0);
    await page.goto('/app/kb/level');
    await page.getByRole('button', { name: 'Показывать всё заново' }).click();
    const confirm = page.getByRole('dialog', { name: 'Показывать всё заново?' });
    await expect(confirm).toContainText('сейчас знакомых элементов');
    await confirm.getByRole('button', { name: 'Показывать всё заново' }).click();
    await expect(page.getByText('Показы снова проходят по всем элементам')).toBeVisible();
    expect(await knownCount(page.request)).toBe(0);
    expect(await stepDone(page.request, 'roles')).toMatchObject({ how: 'show' });

    await showStep(page, 'roles');
    expect(await position(page)).toEqual({ i: 1, n: roles.titles.length });
    await expect(skipped).toHaveCount(0);
  });

  test('(п. 48) «Показать как» у шага «Посмотреть вкладки «На неделе», «Просрочено»…»: показ проходит по каждой вкладке, плашке, фильтру и кнопке с пояснением и счётчиком «N из M»; «Закончить показ» на середине не засчитывает шаг, проход до «Готово» засчитывает', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    await reportThisWeek(page, origin);
    // «Статистика» по умолчанию скрыта (прототип v88): показ обходит плашки, когда она включена.
    const stats = await page.request.put('/api/view-settings/stats.reports', {
      headers: { origin },
      data: { stats: true },
    });
    expect(stats.status(), await stats.text()).toBe(200);
    await showStep(page, 'rtabs');
    await expect(page).toHaveURL(/\/app\/reports\/week/);
    const first = await position(page);
    expect(first.i).toBe(1);
    await expect(titleOf(page)).toHaveText(
      /^Посмотреть вкладки «В этом месяце», «По месяцам», «Просрочено»/,
    );
    await forward(page);
    await forward(page);
    await endShow(page);
    await expect(bubble(page)).toHaveCount(0);
    await expect(page.getByText('Показ не пройден до конца')).toBeVisible();
    expect(await stepDone(page.request, 'rtabs')).toBeNull();

    await showStep(page, 'rtabs');
    await page
      .getByRole('dialog', { name: 'Продолжить показ?' })
      .getByRole('button', { name: 'Сначала' })
      .click();
    const all = await position(page);
    const { titles, texts, label } = await toEnd(page);
    expect(label).toBe('Готово');
    expect(titles.length).toBe(all.n);
    expect(titles).toEqual(
      expect.arrayContaining([
        'Вкладка «В этом месяце»',
        'Вкладка «Просрочено»',
        'Вкладка «Ожидают подтверждения»',
        'Вкладка «Календарь»',
        'Кнопка «…» — действия',
      ]),
    );
    // На телефоне (прототип v139) кнопки «Статистика» нет, плашки — одной строкой (за «Ещё N» — те,
    // что после третьей), а список — карточками без фильтров столбцов: облачка показывают только видимое.
    if (isMobile) {
      expect(titles).not.toContain('Кнопка «Статистика»');
      expect(titles.some((x) => x.startsWith('Плашка «'))).toBe(true);
    } else {
      expect(titles).toEqual(
        expect.arrayContaining([
          'Кнопка «Статистика»',
          'Плашка «Просрочено»',
          'Плашка «На этой неделе»',
          'Фильтр столбца',
        ]),
      );
    }
    expect(titles.some((x) => x.startsWith('Кнопка «+'))).toBe(true);
    // У каждого облачка — пояснение.
    expect(texts.every((x) => x.length > 0)).toBe(true);
    await nextButton(page).click();
    await expect(
      page.getByRole('dialog', { name: /^Шаг выполнен: вы посмотрели «Посмотреть вкладки/ }),
    ).toBeVisible();
    expect(await stepDone(page.request, 'rtabs')).toMatchObject({ how: 'show' });
  });

  test('(задача 2.14) «Показать как» у шага «Отметить отчёт сданным»: показ на «На неделе» открывает карточку отчёта «К сдаче», «Сделать сейчас» открывает окно «Отметить отчёт сданным»', async ({
    page,
    baseURL,
  }) => {
    await reportThisWeek(page, new URL(baseURL!).origin);
    await showStep(page, 'submit');
    await expect(page).toHaveURL(/\/app\/reports\/week/);
    const { titles, label } = await toEnd(page, ['Сделать сейчас']);
    expect(label).toBe('Сделать сейчас');
    expect(titles).toEqual(expect.arrayContaining(['Отчёт в списке', 'Как отметить «Сдан»']));
    await nextButton(page).click();
    // Показ продолжается облачками по окну (у облачка — своё название «Окно «…»»), поэтому — точно.
    await expect(
      page.getByRole('dialog', { name: 'Отметить отчёт сданным', exact: true }),
    ).toBeVisible();
  });

  // ОТКЛОНЕНИЕ: docs/deviations.md#Г-7
  test('(проверка задачи #87) «Показать как» у шага «Заполнить профиль организации», затем у «Добавить первого контрагента»: показ на «Контрагентах», «Сделать сейчас» открывает «Новый контрагент» и идёт по разделам и полям с пояснениями; «На весь экран» показывается — в показе профиля общих элементов нет, как в прототипе', async ({
    page,
    baseURL,
  }) => {
    await newOrgOwner(page.request, new URL(baseURL!).origin);
    // Профиль отвечает медленно (так бывает на загруженной машине CI): пока его нет, на экране —
    // заглушка загрузки, и показ ждёт её, а не собирает облачка по пустому экрану (типовая ошибка
    // № 81). Ответ держится, пока тест не увидел заглушку, и не меньше 600 мс: показ без ожидания
    // собрал бы облачка через ~0,4 с после смены экрана.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const slowProfile = async (route: Route) => {
      await Promise.all([held, new Promise<void>((resolve) => void setTimeout(resolve, 600))]);
      await route.continue();
    };
    const profileUrl = '**/api/org';
    await page.route(profileUrl, slowProfile);
    let profile: Awaited<ReturnType<typeof toEnd>>;
    try {
      await showStep(page, 'profile');
      await expect(page.locator('main [data-org-loading][aria-busy="true"]')).toBeVisible({
        timeout: 10_000,
      });
      await expect(page.locator('[data-tour-count]')).toHaveCount(0);
      release();
      // Первое облачко — после двух запросов показа, смены экрана и ответа профиля.
      await expect(nextButton(page)).toBeEnabled({ timeout: 15_000 });
      profile = await toEnd(page, ['Сделать сейчас']);
    } finally {
      release();
      await page.unroute(profileUrl, slowProfile);
    }
    expect(profile.titles).toEqual(
      expect.arrayContaining(['Профиль организации', 'Кнопка «Сохранить»']),
    );
    await endShow(page);
    await expect(bubble(page)).toHaveCount(0);
    // Показ закончен на середине: «Изменить», нажатую показом, он закрыл (прототип v183 tourEnd).
    await expect(page.locator('main [data-org-edit]')).toBeVisible();
    // Показ профиля пройден: его элементы стали знакомыми на сервере.
    await expect.poll(() => knownCount(page.request), { timeout: 15_000 }).toBeGreaterThan(0);

    await showStep(page, 'cp1');
    await expect(page).toHaveURL(/\/app\/cps\/all/);
    await position(page);
    await expect(titleOf(page)).toHaveText('Добавить первого контрагента или загрузить из Excel');
    const screen = await toEnd(page, ['Сделать сейчас']);
    // «+ Добавить» на телефоне — «+».
    expect(screen.titles.some((x) => x.startsWith('Кнопка «+'))).toBe(true);
    await nextButton(page).click();
    const form = page.getByRole('dialog', { name: 'Новый контрагент', exact: true });
    await expect(form).toBeVisible();
    await position(page);
    await expect(page.locator('[data-tour-skipped]')).toHaveCount(0);
    const fields = await toEnd(page, ['Понятно, заполню']);
    expect(fields.titles).toContain('«На весь экран»');
    // Оглавление формы (разделы) в показ не попадает, как в прототипе.
    expect(fields.titles.some((x) => x.startsWith('Вкладка'))).toBe(false);
    // Пояснение поля — из справочника показов по коду поля прототипа (nc-inn).
    const inn = fields.titles.indexOf('ИНН · обязательно');
    expect(inn).toBeGreaterThan(-1);
    expect(fields.texts[inn]).toBe(
      '14 цифр. Система проверит, что такого ИНН ещё нет, в том числе среди архивных.',
    );
    await nextButton(page).click();
    await expect(bubble(page)).toHaveCount(0);
    await expect(form).toBeVisible();
    expect(await stepDone(page.request, 'cp1')).toBeNull();
  });

  // ОТКЛОНЕНИЕ: docs/deviations.md#Г-7
  test('(проверка задачи #87) после показа «Ролей» показ «Добавить первого контрагента» пропускает знакомые общие элементы формы: «Пропущено знакомых элементов: N» и «Показать всё», «На весь экран» не показывается', async ({
    page,
    baseURL,
  }) => {
    await newOrgOwner(page.request, new URL(baseURL!).origin);
    await showStep(page, 'roles');
    const roles = await toEnd(page);
    expect(roles.titles).toContain('«На весь экран»');
    const saved = knownSaved(page);
    await nextButton(page).click();
    await saved;
    await page.getByRole('button', { name: 'Остаться здесь' }).click();

    await showStep(page, 'cp1');
    await toEnd(page, ['Сделать сейчас']);
    await nextButton(page).click();
    await expect(page.getByRole('dialog', { name: 'Новый контрагент', exact: true })).toBeVisible();
    await position(page);
    const skipped = page.locator('[data-tour-skipped]');
    await expect(skipped).toContainText(/Пропущено знакомых элементов: \d+/);
    await expect(skipped.getByRole('button', { name: 'Показать всё' })).toBeVisible();
    const fields = await toEnd(page, ['Понятно, заполню']);
    expect(fields.titles).not.toContain('«На весь экран»');
    expect(fields.titles).toContain('Название · обязательно');
  });

  test('(доработки 24.12.2026, П3) уроки v217: «Посмотреть производственный календарь» и «Папки в «Файловом менеджере»» — показ открывает свой экран, проходит все облачка урока, «Готово» засчитывает шаг', async ({
    page,
    baseURL,
  }) => {
    await newOrgOwner(page.request, new URL(baseURL!).origin);
    const res = await page.request.get('/api/kb/shows', { maxRetries: 2 });
    expect(res.status()).toBe(200);
    const { shows } = (await res.json()) as {
      shows: { step: string; items: { ctx?: string | null; t?: string }[] }[];
    };
    // «Файловый менеджер» — модуль без вкладок: показ `files.all` открывает сам модуль.
    // У новой организации файлов нет, поэтому облачко у файла («Переместить в папку») не ставится.
    for (const [id, url] of [
      ['pcal', /\/app\/dicts\/cal$/],
      ['fold', /\/app\/files$/],
    ] as const) {
      const own = shows
        .find((x) => x.step === id)!
        .items.flatMap((x) => (x.t && !x.ctx ? [x.t] : []));
      expect(own.length).toBeGreaterThan(1);
      await showStep(page, id);
      await expect(page).toHaveURL(url);
      const { titles, label } = await toEnd(page);
      expect(label).toBe('Готово');
      expect(titles).toEqual(expect.arrayContaining(own));
      await nextButton(page).click();
      await expect(
        page.getByRole('dialog', { name: /^Шаг выполнен: вы посмотрели/ }),
      ).toBeVisible();
      expect(await stepDone(page.request, id)).toMatchObject({ how: 'show' });
    }
  });

  test('(доработки 24.12.2026, П3) уроки v217 на своих данных: массовое изменение, место учёта, месяц без обслуживания, обращения, файлы контрагентов, дашборд и ссылка — показ каждого доходит до конца; «Принять оплату за обслуживание» — «Сделать сейчас» открывает окно оплаты', async ({
    page,
    baseURL,
  }) => {
    // Восемь показов подряд, у каждого — свой экран и окна.
    test.setTimeout(240_000);
    const origin = new URL(baseURL!).origin;
    await newOrgOwner(page.request, origin);
    const policy = (await (await page.request.get('/api/org/policy')).json()) as {
      version: number;
    };
    const on = await page.request.patch('/api/org/policy', {
      headers: { origin },
      data: { version: policy.version, features: { fee: true, cppage: true } },
    });
    expect(on.status(), await on.text()).toBe(200);
    await newContractor(page.request, origin, { name: 'ОсОО «Показ уроков»' });
    // Долг за обслуживание у новой организации появится только после срока оплаты, поэтому список
    // «Должников» отвечает всеми контрагентами: показу нужна строка, её карточка — настоящая.
    await page.route(
      (url) => url.pathname === '/api/contractors' && url.searchParams.get('tab') === 'debtors',
      async (route) => {
        const url = new URL(route.request().url());
        url.searchParams.set('tab', 'all');
        await route.continue({ url: url.toString() });
      },
    );
    const res = await page.request.get('/api/kb/shows', { maxRetries: 2 });
    expect(res.status()).toBe(200);
    const { shows } = (await res.json()) as {
      shows: { step: string; items: { s?: string | null; m?: string | null; t?: string }[] }[];
    };
    // Обращений и присланных файлов у новой организации нет: облачка у их строк и окон не ставятся.
    const noRow = ['.sap-card', '.mf', '#mbody tbody tr[data-id] || #mbody .gcard'];
    for (const id of ['cpbulk', 'places', 'feemon', 'appeals', 'fsent', 'dmdash', 'dmlnk']) {
      await test.step(id, async () => {
        const own = shows
          .find((x) => x.step === id)!
          .items.flatMap((x) => (x.t && !noRow.includes(x.s ?? '') ? [x.t] : []));
        await showStep(page, id);
        const { titles } = await toEnd(page, ['Готово', 'Сделать сейчас']);
        expect(titles).toEqual(expect.arrayContaining(own));
        await endShow(page);
        await expect(bubble(page)).toHaveCount(0);
      });
    }
    // Плата за обслуживание отвечает медленно: показ ждёт заглушку вкладки, а не собирает облачка по
    // пустой карточке (типовая ошибка № 81). Не меньше 1,5 с: без ожидания хватало ~0,6 с.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const feesUrl = (url: URL) => /^\/api\/contractors\/[^/]+\/fees$/.test(url.pathname);
    await page.route(feesUrl, async (route) => {
      await Promise.all([held, new Promise<void>((resolve) => void setTimeout(resolve, 1500))]);
      await route.continue();
    });
    await showStep(page, 'feepay');
    await expect(page.locator('[data-window] [data-cp-loading][aria-busy="true"]')).toBeVisible({
      timeout: 10_000,
    });
    release();
    const pay = await toEnd(page, ['Сделать сейчас']);
    expect(pay.titles).toContain('Кнопка «Принять оплату за обслуживание»');
    await nextButton(page).click();
    await expect(page.locator('[data-fee-pay-dialog]')).toBeVisible();
  });

  test('(проверка задачи #87) шаг «Выбрать тему оформления» без экрана засчитывается только показом: «Показать как» подсвечивает переключатель темы, «Готово» засчитывает шаг', async ({
    page,
    baseURL,
  }) => {
    await newOrgOwner(page.request, new URL(baseURL!).origin);
    await showStep(page, 'theme');
    const { titles, label } = await toEnd(page);
    expect(label).toBe('Готово');
    expect(titles[0]).toBe('Выбрать тему оформления');
    expect(titles.length).toBeGreaterThan(2);
    await nextButton(page).click();
    await expect(
      page.getByRole('dialog', {
        name: 'Шаг выполнен: вы посмотрели «Выбрать тему оформления»',
      }),
    ).toBeVisible();
    expect(await stepDone(page.request, 'theme')).toMatchObject({ how: 'show' });
  });

  test('(проверка задачи #87) «Показать экран» у урока «Задачи»: «Обзор экрана: Задачи · …» по каждому элементу, «Готово» засчитывает шаги «Посмотреть» этого экрана; «Показать экран» из «?» другого модуля', async ({
    page,
    baseURL,
  }) => {
    await newOrgOwner(page.request, new URL(baseURL!).origin);
    expect(await stepDone(page.request, 'daymonth')).toBeNull();
    await page.goto('/app/kb/lessons');
    await page.locator('[data-ck-scr="tasks.mine"]').first().click();
    await expect(page).toHaveURL(/\/app\/tasks\/mine/);
    await position(page);
    await expect(titleOf(page)).toHaveText(/^Обзор экрана: Задачи · /);
    const { titles, label } = await toEnd(page);
    expect(label).toBe('Готово');
    expect(titles.length).toBeGreaterThan(3);
    await nextButton(page).click();
    await expect(bubble(page)).toHaveCount(0);
    await expect(
      page.getByText(/^База знаний: (шаг просмотрен — «.+»|просмотрено шагов: \d+)$/),
    ).toBeVisible();
    expect(await stepDone(page.request, 'daymonth')).toMatchObject({ how: 'show' });

    // «?» на экране «Сотрудников» → «Показать на экране»: обзор этого экрана.
    await page.goto('/app/staff/list');
    await page.getByRole('button', { name: 'Что здесь: подсказка по модулю' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Показать на экране' }).click();
    await position(page);
    await expect(titleOf(page)).toHaveText(/^Обзор экрана: Сотрудники/);
    await forward(page);
    await endShow(page);
    await expect(bubble(page)).toHaveCount(0);
    // Обзор экрана шагов не засчитывает раньше «Готово» и не пишет про шаг «Посмотреть».
    await expect(page.getByText(/^Показ не пройден до конца/)).toHaveCount(0);
  });

  test('(проверка задачи #87) шаг «Сделать» — «Сделать сейчас»: открывается «Новый сотрудник», показ идёт по полям формы с «· обязательно» и пояснением поля; «Понятно, заполню» оставляет форму открытой, сохранение засчитывает шаг', async ({
    page,
    baseURL,
  }) => {
    await newOrgOwner(page.request, new URL(baseURL!).origin);
    await showStep(page, 'emps');
    const before = await toEnd(page, ['Сделать сейчас']);
    expect(before.label).toBe('Сделать сейчас');
    await nextButton(page).click();
    const form = page.getByRole('dialog', { name: 'Новый сотрудник', exact: true });
    await expect(form).toBeVisible();
    const fields = await toEnd(page, ['Понятно, заполню']);
    // Пояснение поля — из справочника показов по коду поля прототипа (ne-fio).
    const fio = fields.titles.indexOf('ФИО · обязательно');
    expect(fio).toBeGreaterThan(-1);
    expect(fields.texts[fio]).toBe('Фамилия, имя, отчество сотрудника.');
    await nextButton(page).click();
    await expect(bubble(page)).toHaveCount(0);
    await expect(form).toBeVisible();
    expect(await stepDone(page.request, 'emps')).toBeNull();

    // Форма заполнена и сохранена — шаг засчитан действием, окно «Готово: шаг … выполнен».
    await form.getByLabel('ФИО').fill('Показов Сквозной Тестович');
    await form.getByLabel('Логин').fill(uniqueLogin('e2e-show'));
    await form.getByRole('button', { name: 'Создать' }).click();
    await expect(form).toBeHidden();
    await expect(
      page.getByRole('dialog', { name: 'Готово: шаг «Добавить сотрудников» выполнен' }),
    ).toBeVisible();
    expect(await stepDone(page.request, 'emps')).toMatchObject({ how: 'action' });
  });

  test('(показы «Настройки» и «Хранилище», задача 2.29) «Показать как» у шага «Проверить часовой пояс и час напоминаний» показывает кнопку «Сохранить настройки», «Сделать сейчас» подсвечивает её; у шага «Посмотреть занятый объём хранилища» — облачко «Хранилище», «Готово» засчитывает шаг', async ({
    page,
    baseURL,
  }) => {
    await newOrgOwner(page.request, new URL(baseURL!).origin);
    // До первого облачка — переход с «Уроков» и загрузка «Настроек» (политика, роли, объём хранилища).
    await showStep(page, 'settings');
    await expect(nextButton(page)).toBeEnabled({ timeout: 15_000 });
    const settings = await toEnd(page, ['Сделать сейчас']);
    expect(settings.label).toBe('Сделать сейчас');
    expect(settings.titles).toContain('Кнопка «Сохранить настройки»');
    await nextButton(page).click();
    await expect(bubble(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/app\/org\/settings/);
    await expect(page.locator('main [data-org-settings-save][data-ck-flash]')).toBeVisible();

    await showStep(page, 'storage');
    await expect(nextButton(page)).toBeEnabled({ timeout: 15_000 });
    const storage = await toEnd(page);
    expect(storage.titles).toContain('Хранилище');
    await nextButton(page).click();
    await expect(bubble(page)).toHaveCount(0);
    await expect(
      page.getByRole('dialog', {
        name: 'Шаг выполнен: вы посмотрели «Посмотреть занятый объём хранилища»',
      }),
    ).toBeVisible();
    expect(await stepDone(page.request, 'storage')).toMatchObject({ how: 'show' });
  });

  test('(проверка задачи #87) «Сделать сейчас» у шага без формы: показ заканчивается, «Моя организация» открыта и нужное место подсвечено', async ({
    page,
    baseURL,
  }) => {
    await newOrgOwner(page.request, new URL(baseURL!).origin);
    await showStep(page, 'profile');
    const before = await toEnd(page, ['Сделать сейчас']);
    expect(before.label).toBe('Сделать сейчас');
    // Прототип v183: поля профиля — после «Изменить»; показ сначала показывает кнопку, потом сам
    // нажимает её и идёт по полям до «Сохранить».
    // Перед облачками — облачко с названием шага, поэтому порядок, а не номер.
    const edit = before.titles.indexOf('Кнопка «Изменить»');
    expect(edit).toBeGreaterThanOrEqual(0);
    const name = before.titles.indexOf('Название · обязательно');
    expect(name).toBeGreaterThan(edit);
    // После «Сохранить» у шага с действием ещё облачко «Теперь сделайте сами».
    expect(before.titles.indexOf('Кнопка «Сохранить»')).toBeGreaterThan(name);
    // Последнее облачко — уже не про поля: показ вернул профиль к просмотру (прототип tPrep → tBase).
    await expect(page.locator('main [data-org-edit]')).toBeVisible();
    await nextButton(page).click();
    await expect(bubble(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/app\/org\/main/);
    // Как прототип (tourDoit → ckGo): «Моя организация» в просмотре, место подсвечено.
    await expect(page.locator('main [data-org-edit]')).toBeVisible();
    await expect(page.locator('main [data-ck-flash]')).toBeVisible();
    expect(await stepDone(page.request, 'profile')).toBeNull();
  });

  test('(уроки прототипа v185) «Показать как» у шагов «Календарь на «Главной»…» и «Календарь задач»: показ проходит по каждому элементу календаря, «Готово» засчитывает шаг показом', async ({
    page,
    baseURL,
  }) => {
    await newOrgOwner(page.request, new URL(baseURL!).origin);
    await showStep(page, 'hcal');
    await expect(nextButton(page)).toBeEnabled({ timeout: 15_000 });
    const home = await toEnd(page);
    // Первое облачко — название шага, последнее — «Готово».
    expect(home.titles).toEqual([
      'Календарь на «Главной»: день, срез и «Сбросить»',
      'Календарь',
      'Срез дня',
      '«Все», «Задачи», «Отчёты»',
      'Вид календаря',
      '«Фильтры»',
      '«Сбросить»',
      'Готово',
    ]);
    await nextButton(page).click();
    await expect(bubble(page)).toHaveCount(0);
    // Показ засчитывается запросом после «Готово» — ждать ответа, а не читать сразу.
    await expect.poll(() => stepDone(page.request, 'hcal')).toMatchObject({ how: 'show' });

    await showStep(page, 'tcal');
    await expect(nextButton(page)).toBeEnabled({ timeout: 15_000 });
    const tasks = await toEnd(page);
    expect(tasks.titles).toEqual([
      'Календарь задач',
      'Календарь задач',
      'Задачи дня',
      'Вид календаря',
      'Готово',
    ]);
    await expect(page).toHaveURL(/\/app\/tasks/);
    await nextButton(page).click();
    await expect(bubble(page)).toHaveCount(0);
    // Показ засчитывается запросом после «Готово» — ждать ответа, а не читать сразу.
    await expect.poll(() => stepDone(page.request, 'tcal')).toMatchObject({ how: 'show' });
  });

  test('(уроки прототипа v185, типовая ошибка № 81) «Показать как» у шага «Календарь задач», когда настройки вида отвечают медленно: показ ждёт заглушку календаря и проходит по каждому его элементу', async ({
    page,
    baseURL,
  }) => {
    await newOrgOwner(page.request, new URL(baseURL!).origin);
    // Страница уроков настроек вида не грузит, и календарь «Задач» до их ответа рисует заглушку
    // (ночной прогон 06.12: kb-show.spec.ts:579 со второй попытки). Показ ждёт заглушку `aria-busy`,
    // а не выбрасывает облачка календаря. Ответ держится, пока тест не увидел заглушку, и не меньше
    // 600 мс: показ без ожидания собрал бы облачка через ~0,4 с после смены экрана.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const settingsUrl = '**/api/view-settings';
    const slowSettings = async (route: Route) => {
      if (route.request().method() === 'GET') {
        await Promise.all([held, new Promise<void>((resolve) => void setTimeout(resolve, 600))]);
      }
      await route.continue();
    };
    await page.route(settingsUrl, slowSettings);
    let tasks: Awaited<ReturnType<typeof toEnd>>;
    try {
      await showStep(page, 'tcal');
      await expect(page.locator('main [data-cal-loading][aria-busy="true"]')).toBeVisible({
        timeout: 10_000,
      });
      await expect(page.locator('[data-tour-count]')).toHaveCount(0);
      release();
      await expect(nextButton(page)).toBeEnabled({ timeout: 15_000 });
      tasks = await toEnd(page);
    } finally {
      release();
      await page.unroute(settingsUrl, slowSettings);
    }
    expect(tasks.titles).toEqual([
      'Календарь задач',
      'Календарь задач',
      'Задачи дня',
      'Вид календаря',
      'Готово',
    ]);
    await nextButton(page).click();
    await expect(bubble(page)).toHaveCount(0);
    // Показ засчитывается запросом после «Готово» — ждать ответа, а не читать сразу.
    await expect.poll(() => stepDone(page.request, 'tcal')).toMatchObject({ how: 'show' });
  });

  test('(версия 223) «Показать как» у шагов «Передать дела», «Назначить заместителя», «Приостановить прошлым месяцем», «Сменить режим с будущего месяца» и «Перерегистрация»: облачко стоит на своём пункте меню, показ доходит до конца', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await reportThisWeek(page, origin);
    // Замещать некого, пока в организации один владелец: второй сотрудник — свой, в этой же организации.
    const roles = (await (await page.request.get('/api/roles?size=all')).json()) as {
      items: { id: string; name: string }[];
    };
    const hired = await page.request.post('/api/staff', {
      headers: { origin },
      data: {
        fullName: 'Показова Сквозная',
        login: uniqueLogin('show'),
        phone: null,
        roleId: roles.items.find((r) => r.name === 'Бухгалтер')!.id,
      },
    });
    expect(hired.status(), await hired.text()).toBe(201);
    for (const [step, title, item] of [
      ['handover', '«Передать дела»', 'Передать дела'],
      ['deputy', '«Назначить заместителя»', 'Назначить заместителя'],
      ['pausepast', '«Приостановить обслуживание»', 'Приостановить обслуживание'],
      ['regplan', '«Изменить»', 'Изменить'],
      ['rereg', '«Перерегистрация (новый ИНН)»', 'Перерегистрация (новый ИНН)'],
    ] as const) {
      await showStep(page, step);
      // Первое облачко — общее, второе стоит на пункте меню.
      await forward(page);
      await position(page);
      // Меню открыл сам показ, и нужный пункт в нём есть.
      await expect(page.getByRole('menuitem', { name: item })).toBeVisible();
      const { titles } = await toEnd(page);
      expect(titles, step).toContain(title);
      await nextButton(page).click();
      // Показ сам возвращает на урок: уйти со страницы раньше — оборвать этот переход.
      await expect(page.getByRole('dialog', { name: /^Шаг выполнен: / })).toBeVisible();
      await expect.poll(() => stepDone(page.request, step)).toMatchObject({ how: 'show' });
    }
  });
});
