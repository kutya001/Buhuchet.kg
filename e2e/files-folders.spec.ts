import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { cardTab, fileInfo, stillElement } from './helpers';
import { orgWithTypes } from './orgs';
import { newContractor } from './reports';
import { tinyPdf } from './view-files';

// Папки файлов (доработки 19.12.2026, П9; ТЗ «Доработки 19.12.2026: папки файлов, привязки Telegram,
// импортёр, фото в заявке и другие правки», приёмка; прототип v211 `fdSideHtml`, `fdEditDlg`, `fMoveDlg`,
// `fdChipsHtml`). Свои папки — общие для организации, поэтому у каждого запуска и проекта (ПК, телефон)
// своя организация: демо-организация не меняется.

type Texts = Record<string, string>;

/** Тексты словаря интерфейса (`GET /api/l10n`): тест не копирует строки экрана. */
async function dictionary(api: APIRequestContext): Promise<Texts> {
  const res = await api.get('/api/l10n');
  expect(res.status()).toBe(200);
  return ((await res.json()) as { texts: Texts }).texts;
}

/** Подстановки `{имя}` в текст словаря. */
const fill = (text: string, values: Record<string, string | number> = {}) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? `{${k}}`));

const uniqueTag = () => `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;

/** Загрузить PDF через API, как это делает браузер: начать → PUT в хранилище → закончить. */
async function apiUpload(
  api: APIRequestContext,
  origin: string,
  data: Record<string, unknown> & { name: string; source: { kind: string; id: string | null } },
) {
  const body = tinyPdf();
  const start = await api.post('/api/files/uploads', {
    headers: { origin },
    data: { size: body.length, ...data },
  });
  expect(start.status(), await start.text()).toBe(201);
  const ticket = (await start.json()) as {
    id: string;
    upload: { url: string; headers: Record<string, string> };
  };
  const put = await api.put(ticket.upload.url, { headers: ticket.upload.headers, data: body });
  expect(put.status(), await put.text()).toBe(200);
  const done = await api.post(`/api/files/${ticket.id}/complete`, { headers: { origin } });
  expect(done.status(), await done.text()).toBe(200);
  return ticket.id;
}

/** Своя организация теста с «Файлами в карточках» и задачами. */
async function folderOrg(api: APIRequestContext, origin: string) {
  await orgWithTypes(api, origin);
  const policy = (await (await api.get('/api/org/policy')).json()) as { version: number };
  const on = await api.patch('/api/org/policy', {
    headers: { origin },
    data: { version: policy.version, features: { files: true, tasks: true } },
  });
  expect(on.status(), await on.text()).toBe(200);
}

/** Задача по контрагенту на себя; ответ — id задачи. */
async function newTask(
  api: APIRequestContext,
  origin: string,
  contractorId: string,
  title: string,
) {
  const options = (await (await api.get('/api/tasks/form-options')).json()) as {
    categories: { code: string }[];
  };
  const me = (await (await api.get('/api/auth/me')).json()) as { employee: { id: string } };
  const res = await api.post('/api/tasks', {
    headers: { origin },
    data: {
      title,
      description: '',
      categoryCode: options.categories[0]!.code,
      contractorId,
      executorEmployeeId: me.employee.id,
      term: 'day',
      dueDate: '2099-12-30',
      needFile: false,
      confirm: false,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

const panel = (page: Page) => page.locator('[data-fold-panel]');

test.describe('Доработки 19.12.2026, П9: папки в файлах', () => {
  test('(приёмка П9) создал папку «Договоры» и перенёс файл контрагента: файл в папке и во вкладке «Файлы» карточки, «Перейти к источнику» открывает задачу; удалил папку — файл в основной папке, сам цел', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    // Своя организация, задача с файлом, перенос, окно файла, карточка контрагента и удаление папки (№ 9).
    test.slow();
    const origin = new URL(baseURL!).origin;
    await folderOrg(page.request, origin);
    const t = await dictionary(page.request);
    const tag = uniqueTag();
    const cpName = `ОсОО «Папки ${tag}»`;
    const cp = await newContractor(page.request, origin, { name: cpName, tariff: false });
    const title = `Сверка ${tag}`;
    const task = await newTask(page.request, origin, cp.id, title);
    const act = `акт-${tag}.pdf`;
    const file = await apiUpload(page.request, origin, {
      source: { kind: 'task', id: task },
      name: act,
    });
    const charter = await apiUpload(page.request, origin, {
      source: { kind: 'manual', id: null },
      contractorId: cp.id,
      name: `устав-${tag}.pdf`,
    });

    // Панель папок: «Все файлы» и основные папки, где есть файлы, — «Документы компании» и «Задачи».
    await page.goto('/app/files');
    await expect(panel(page)).toBeVisible();
    await expect(panel(page).locator('[data-fold="all"]')).toContainText('2');
    await expect(panel(page).locator('[data-fold="task"]')).toContainText(t['files.fold.task']!);
    await expect(panel(page).locator('[data-fold="task"]')).toContainText('1');
    await expect(panel(page).locator('[data-fold="doc"]')).toContainText('1');
    await expect(panel(page)).toContainText(t['files.fold.none']!);

    // «+ Папка»: название основной папки занято; «Договоры» — создана и сразу открыта, пока пустая.
    await panel(page).locator('[data-fold-add]').click();
    const edit = page.getByRole('dialog', { name: t['files.fold.new'] });
    await expect(edit).toBeVisible();
    await edit.getByLabel(t['files.fold.name']!).fill(t['files.fold.rep']!);
    await edit.locator('[data-folder-save]').click();
    await expect(edit).toContainText(t['err.folder_name_taken']!);
    await edit.getByLabel(t['files.fold.name']!).fill('Договоры');
    await edit.locator('[data-folder-save]').click();
    await expect(edit).toBeHidden();
    await expect(page.getByText(t['files.fold.created']!)).toBeVisible();
    const current = page.locator('[data-fold-current]');
    // Над списком своей папки — путь «Все файлы › Договоры» (мини П1, прототип v214 `fdCurHtml`).
    await expect(current.locator('[data-fold-path]')).toContainText(t['files.fold.all']!);
    await expect(current.locator('[data-fold-path]')).toContainText('Договоры');
    await expect(page.locator('[data-grid]')).toContainText(t['files.fold.empty']!);

    // «Все файлы» → «…» у файла задачи → «Переместить в папку» → «Договоры».
    await panel(page).locator('[data-fold="all"]').click();
    await expect(current).toHaveCount(0);
    const row = page.locator(`[data-grid] [data-id="${file}"]`);
    await expect(row).toBeVisible();
    await row.locator('[data-row-menu]').click();
    await page
      .getByRole('menu', { name: 'Действия' })
      .getByRole('menuitem', { name: t['files.move.act'] })
      .click();
    const move = page.getByRole('dialog', { name: t['files.move.title'] });
    await expect(move).toContainText(act);
    // Отмечено, где файл сейчас: основная папка «Задачи»; «Переместить» доступна сразу.
    await expect(move.locator('[data-move-fold="main"]')).toBeChecked();
    await move.getByRole('radio', { name: /Договоры/ }).check();
    await move.locator('[data-move-ok]').click();
    await expect(move).toBeHidden();
    await expect(
      page.getByText(fill(t['files.move.done_one']!, { name: 'Договоры' })),
    ).toBeVisible();

    // В панели: «Договоры · 1», «Задачи» без файлов пропала.
    const own = panel(page).locator('[data-fold-item^="f:"]');
    await expect(own).toHaveCount(1);
    await expect(own).toContainText('Договоры');
    await expect(own).toContainText('1');
    await expect(panel(page).locator('[data-fold="task"]')).toHaveCount(0);
    await own.locator('[data-fold]').click();
    await expect(page.locator('[data-grid] [data-id]')).toHaveCount(1);
    await expect(row).toBeVisible();
    await expect(page.locator(`[data-grid] [data-id="${charter}"]`)).toHaveCount(0);

    // Окно файла: строка «Папка»; «Перейти к источнику» открывает задачу, как раньше.
    await row.getByText(act, { exact: true }).click();
    const win = page.getByRole('dialog', { name: act });
    await expect(win.locator('[data-file-window-fold]')).toHaveText('Договоры');
    await expect(win.locator('[data-fv-state="loading"]')).toHaveCount(0);
    await fileInfo(win);
    // Окно ещё выезжает (№ 34): нажимать — когда оно встало на место.
    const go = win.getByRole('button', { name: 'Перейти к источнику' });
    await stillElement(go);
    await go.click();
    const taskCard = page.getByRole('dialog', { name: title });
    await expect(taskCard).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(taskCard).toBeHidden();

    // Вкладка «Файлы» карточки контрагента: плашки «Все · 2», «Документы компании · 1», «Договоры · 1».
    await page.goto(`/app/cps/all?contractor=${cp.id}`);
    const card = page.getByRole('dialog', { name: cpName });
    await expect(card.locator('[data-cp-card]')).toBeVisible();
    await cardTab(page, card, isMobile, /^Файлы/);
    const chips = card.locator('[data-cp-folds] [data-cp-fold]');
    await expect(chips).toHaveCount(3);
    await expect(chips.nth(0)).toHaveText(fill(t['files.fold.chip_all']!, { n: 2 }));
    await expect(chips.nth(1)).toHaveText(
      fill(t['files.fold.chip']!, { name: t['files.fold.doc']!, n: 1 }),
    );
    await expect(chips.nth(2)).toHaveText(fill(t['files.fold.chip']!, { name: 'Договоры', n: 1 }));
    await chips.nth(2).click();
    const files = card.locator('[data-cp-files]');
    await expect(files).toContainText(act);
    await expect(files).not.toContainText(`устав-${tag}.pdf`);

    // «Удалить папку»: файл вернулся в «Задачи», сам цел.
    await page.goto('/app/files');
    await panel(page).locator('[data-fold-menu^="f:"]').click();
    await page
      .getByRole('menu', { name: fill(t['files.fold.menu']!, { name: 'Договоры' }) })
      .getByRole('menuitem', { name: t['files.fold.del_menu'] })
      .click();
    const del = page.getByRole('dialog', {
      name: fill(t['files.fold.del_title']!, { name: 'Договоры' }),
    });
    await expect(del).toContainText(
      fill(t['files.fold.del_text']!, { kids: 0, n: 1, dest: t['files.fold.del_mains']! }),
    );
    await del.getByRole('button', { name: t['files.fold.delete'] }).click();
    await expect(page.getByText(t['files.fold.deleted']!)).toBeVisible();
    await expect(panel(page).locator('[data-fold-item^="f:"]')).toHaveCount(0);
    await expect(panel(page).locator('[data-fold="task"]')).toContainText('1');
    await expect(page.locator(`[data-grid] [data-id="${file}"]`)).toBeVisible();
  });
});

/** Свои папки организации теста через API: номер по названию. */
async function folderIds(api: APIRequestContext): Promise<Record<string, string>> {
  const res = await api.get('/api/files/folders');
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { items: { id: string; name: string }[] };
  return Object.fromEntries(body.items.map((f) => [f.name, f.id]));
}

test.describe('Доработки 20.12.2026, мини П1–П2: папки деревом и значки', () => {
  test('(приёмка мини П1–П2) подпапка со значком через меню папки, «Акты» перенесены в «Договоры» вместе с файлом, в «Договоры» — путь и плитки подпапок', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    // Своя организация, две папки и файл через API, подпапка и перенос на экране (№ 9).
    test.slow();
    const origin = new URL(baseURL!).origin;
    await folderOrg(page.request, origin);
    const t = await dictionary(page.request);
    const tag = uniqueTag();
    for (const name of ['Договоры', 'Акты']) {
      const res = await page.request.post('/api/files/folders', {
        headers: { origin },
        data: { name },
      });
      expect(res.status(), await res.text()).toBe(200);
    }
    let ids = await folderIds(page.request);
    const act = `акт-сверки-${tag}.pdf`;
    await apiUpload(page.request, origin, {
      source: { kind: 'manual', id: null },
      name: act,
      folderId: ids['Акты']!,
    });

    await page.goto('/app/files');
    const contracts = panel(page).locator(`[data-fold-item="f:${ids['Договоры']}"]`);
    await expect(contracts).toBeVisible();
    // Меню папки: на ПК — правая кнопка мыши, на телефоне — «…».
    const menuOf = async (row: typeof contracts, name: string) => {
      if (isMobile) await row.locator('[data-fold-menu]').click();
      else await row.locator('[data-fold]').click({ button: 'right' });
      return page.getByRole('menu', { name: fill(t['files.fold.menu']!, { name }) });
    };
    await (
      await menuOf(contracts, 'Договоры')
    )
      .getByRole('menuitem', { name: t['files.fold.sub_new'] })
      .click();
    const edit = page.getByRole('dialog', { name: t['files.fold.new_sub'] });
    await expect(edit).toBeVisible();
    // «Внутри папки» — сразу «Договоры»; значок — звезда.
    await expect(edit.locator('[data-folder-where]')).toHaveValue(ids['Договоры']!);
    await edit.getByLabel(t['files.fold.name']!).fill('2026');
    // Лист окна на телефоне ещё выезжает снизу: нажатие с `force` по скрытому радио попало бы ниже экрана
    // (№ 34) — дождаться, пока окно встанет, и нажать на сам значок.
    await stillElement(edit);
    await edit.locator('label', { has: page.locator('[data-folder-icon="star"]') }).click();
    await expect(edit.locator('[data-folder-icon="star"]')).toBeChecked();
    await edit.locator('[data-folder-save]').click();
    await expect(edit).toBeHidden();
    await expect(page.getByText(t['files.fold.created']!)).toBeVisible();
    ids = await folderIds(page.request);
    // Новая подпапка открыта: путь «Все файлы › Договоры › 2026».
    const path = page.locator('[data-fold-current] [data-fold-path]');
    await expect(path).toContainText('Договоры');
    await expect(path).toContainText('2026');
    if (!isMobile) {
      // В дереве у «Договоры» стрелка раскрыта, внутри — «2026» вторым уровнем со звездой.
      await expect(contracts.locator('[data-fold-toggle]')).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      const sub = panel(page).locator(`[data-fold-item="f:${ids['2026']}"]`);
      await expect(sub).toHaveAttribute('data-fold-level', '1');
      await expect(sub).toHaveAttribute('data-fold-icon', 'star');
    }

    // «Акты» — в «Договоры»: на ПК перетаскиванием, на телефоне — «…» → «Переместить».
    const acts = panel(page).locator(`[data-fold-item="f:${ids['Акты']}"]`);
    if (isMobile) {
      await (
        await menuOf(acts, 'Акты')
      )
        .getByRole('menuitem', { name: t['files.fold.move'] })
        .click();
      const place = page.getByRole('dialog', {
        name: fill(t['files.fold.move_title']!, { name: 'Акты' }),
      });
      await place.locator(`[data-place-fold="${ids['Договоры']}"] input`).check();
      await place.locator('[data-place-ok]').click();
      await expect(place).toBeHidden();
    } else {
      await acts.dragTo(contracts);
    }
    await expect(page.getByText(fill(t['files.fold.moved']!, { name: 'Договоры' }))).toBeVisible();

    // Открыл «Договоры»: путь, плитки «2026» и «Акты» (у «Акты» — его файл), файлов самой папки нет.
    await page.locator('[data-fold-crumb^="f:"]').click();
    await expect(path).not.toContainText('2026');
    const tiles = page.locator('[data-fold-tiles] [data-fold-tile]');
    await expect(tiles).toHaveCount(2);
    const actsTile = page.locator(`[data-fold-tile="f:${ids['Акты']}"]`);
    await expect(actsTile).toContainText(fill(t['files.count.one']!, { n: 1 }));
    const subTile = page.locator(`[data-fold-tile="f:${ids['2026']}"]`);
    await expect(subTile).toContainText('2026');
    // Выбранный при создании значок виден и на плитке (ПК и телефон).
    await expect(subTile).toHaveAttribute('data-fold-icon', 'star');
    await expect(page.locator('[data-grid]')).toContainText(t['files.fold.empty']!);
    // Плитка открывает подпапку: там файл, «Перейти к источнику» и запись не тронуты.
    await actsTile.click();
    await expect(page.locator('[data-grid]')).toContainText(act);
    await expect(path).toContainText('Акты');
  });
});
