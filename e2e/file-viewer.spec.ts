import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { search } from './admin';
import { closeFileViewer, DEMO_PASSWORD, finger, signIn, stillElement } from './helpers';
import {
  oldDoc,
  solidPng,
  wideCsv,
  win1251,
  XLSX_SHEETS,
  XML_EXTERNAL,
  xlsxTwoSheets,
  xmlWithEntity,
} from './view-files';

// Окно просмотра файлов (доработки 16.11.2026, блок 5; прототип v126 `ui/file-view.js`): файл
// открывается в окне без скачивания, «‹ ›» — соседние файлы того же списка.

/** Своя метка на каждый тест и проект: список файлов демо-организации общий. */
const uniqueTag = () => `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;

/** Загрузить файл вручную через API, как браузер: начать → PUT в хранилище → закончить. */
async function apiUpload(api: APIRequestContext, origin: string, name: string, body: Buffer) {
  const start = await api.post('/api/files/uploads', {
    headers: { origin },
    data: { source: { kind: 'manual', id: null }, name, size: body.length },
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

const fileRow = (page: Page, id: string) => page.locator(`[data-grid] [data-id="${id}"]`);

/**
 * «Файловый менеджер» с поиском по своей метке: дождаться ответа списка с поиском и ровно своих строк —
 * иначе нажатие придёт в строку, которую сдвинет перерисовка (docs/typical-mistakes.md № 27).
 */
async function managerWithTag(page: Page, isMobile: boolean, tag: string, count: number) {
  await page.goto('/app/files');
  await expect(page.locator('[data-grid]')).toBeVisible();
  const searched = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/api/files/manager' && url.searchParams.get('q') === tag;
  });
  await search(page, isMobile, tag);
  expect((await searched).status()).toBe(200);
  await expect(page.locator('[data-grid] [data-id]')).toHaveCount(count);
}

/** Открыть файл из строки «Файлового менеджера»: окно с названием файла и его просмотром. */
async function openFile(page: Page, id: string, name: string) {
  await fileRow(page, id).getByText(name, { exact: true }).click();
  const card = page.getByRole('dialog', { name });
  await expect(card.locator(`[data-file-viewer="${id}"]`)).toBeVisible();
  return card;
}

test.describe('Доработки 16.11. Окно просмотра файлов', () => {
  test('(сценарий 9) XLSX — листы вкладками, числа как в файле, поиск по листу; «‹ ›» — соседний файл того же списка', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    const tag = uniqueTag();
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const names = { xlsx: `налоги-${tag}.xlsx`, doc: `договор-${tag}.doc` };
    const ids = {
      xlsx: await apiUpload(page.request, origin, names.xlsx, xlsxTwoSheets()),
      doc: await apiUpload(page.request, origin, names.doc, oldDoc()),
    };
    await managerWithTag(page, isMobile, tag, 2);

    // Листы вкладками внизу, буквы столбцов, жирные заголовки, число в формате файла.
    const card = await openFile(page, ids.xlsx, names.xlsx);
    await expect(card.locator('[data-fsh]')).toHaveText([...XLSX_SHEETS]);
    await expect(card.locator('[data-fsh="0"]')).toHaveAttribute('aria-selected', 'true');
    await expect(card.locator('[data-cell="0:0"]')).toHaveText('Налог');
    await expect(card.locator('[data-cell="0:0"]')).toHaveClass(/font-bold/);
    await expect(card.locator('[data-cell="1:1"]')).toHaveText(/^1\s250,50$/);
    await card.locator('[data-fsh="1"]').click();
    await expect(card.locator('[data-cell="0:0"]')).toHaveText('Журнал записей');
    // Поиск по листу.
    await card.locator('[data-fsh="0"]').click();
    await card.locator('[data-fv-q]').fill('ндс');
    await card.locator('[data-fv-q]').press('Enter');
    await expect(card.locator('[data-fv-found]')).toHaveText('Найдено: 1');
    await expect(card.locator('[data-fv-download]')).toHaveAttribute(
      'href',
      `/api/files/${ids.xlsx}/download`,
    );

    // «‹ ›» — соседний файл того же списка (на ПК — ещё стрелки клавиатуры), счётчик «N из 2».
    await expect(card.locator('[data-fv-n]')).toHaveText(/из 2$/);
    const viewer = page.locator('[data-file-viewer]');
    const next = page.locator('[data-fv-next]');
    const forward = await next.isEnabled();
    await (forward ? next : page.locator('[data-fv-prev]')).click();
    await expect(viewer).toHaveAttribute('data-file-viewer', ids.doc);
    if (!isMobile) {
      await page.keyboard.press(forward ? 'ArrowLeft' : 'ArrowRight');
      await expect(viewer).toHaveAttribute('data-file-viewer', ids.xlsx);
    }
    await closeFileViewer(page.getByRole('dialog').filter({ has: viewer }));
    await expect(viewer).toHaveCount(0);
  });

  test('(сценарий 9) TXT в Windows-1251 — по-русски; XML с внешней сущностью — без загрузки внешнего; DOC — только «Скачать»; PDF с чужим содержимым — «Предпросмотр недоступен»', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    const tag = uniqueTag();
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const names = {
      txt: `выписка-${tag}.txt`,
      xml: `отчёт-ГНС-${tag}.xml`,
      doc: `договор-${tag}.doc`,
      pdf: `скан-${tag}.pdf`,
    };
    const ids = {
      txt: await apiUpload(
        page.request,
        origin,
        names.txt,
        win1251('Отчёт за октябрь\nИтого: 1 250,50 сом'),
      ),
      xml: await apiUpload(page.request, origin, names.xml, xmlWithEntity()),
      doc: await apiUpload(page.request, origin, names.doc, oldDoc()),
      // Расширение «.pdf», а внутри — текст: во фрейм не попадает.
      pdf: await apiUpload(page.request, origin, names.pdf, Buffer.from('<html>не PDF</html>')),
    };
    // Ни один запрос страницы не уходит по адресу внешней сущности XML.
    const external: string[] = [];
    page.on('request', (req) => {
      if (req.url().startsWith(new URL(XML_EXTERNAL).origin)) external.push(req.url());
    });
    await managerWithTag(page, isMobile, tag, 4);

    // TXT в Windows-1251: русский текст, кодировка определена сама; номера строк.
    let card = await openFile(page, ids.txt, names.txt);
    await expect(card.locator('[data-fv="text"]')).toContainText('Отчёт за октябрь');
    await expect(card.locator('[data-fv="text"]')).toContainText('Итого: 1 250,50 сом');
    await expect(card.locator('[data-fv-enc]')).toHaveAttribute('data-fv-enc', 'windows-1251');
    await closeFileViewer(card);

    // XML с внешней сущностью: открыт с отступами, DOCTYPE пропущен с пометкой, внешнее не загружалось.
    card = await openFile(page, ids.xml, names.xml);
    await expect(card.locator('[data-fv="xml"]')).toContainText('ОсОО «Тест»');
    await expect(card.locator('[data-fv-doctype]')).toBeVisible();
    await closeFileViewer(card);
    expect(external).toEqual([]);

    // DOC — старый формат: просмотра нет, только «Скачать».
    card = await openFile(page, ids.doc, names.doc);
    await expect(card.locator('[data-fv-state="old"]')).toBeVisible();
    await expect(card.locator('[data-fv-state="old"] [data-fdl]')).toHaveAttribute(
      'href',
      `/api/files/${ids.doc}/download`,
    );
    await expect(card.locator('[data-fv="sheet"], [data-fv="doc"], [data-fv="text"]')).toHaveCount(
      0,
    );
    await closeFileViewer(card);

    // «.pdf» с чужим содержимым: тип проверен по байтам — «Предпросмотр недоступен», фрейма нет.
    card = await openFile(page, ids.pdf, names.pdf);
    await expect(card.locator('[data-fv-state="none"]')).toBeVisible();
    await expect(card.locator('[data-fv-state="none"] [data-fdl]')).toHaveAttribute(
      'href',
      `/api/files/${ids.pdf}/download`,
    );
    await expect(card.locator('iframe')).toHaveCount(0);
    await closeFileViewer(card);
    await expect(page.locator('[data-file-viewer]')).toHaveCount(0);
  });
  test('(доработки 20.12, П8) на телефоне просмотр — на всё место окна, сведения и кнопки — по «Сведения»; фото вписано целиком и увеличивается само, до любого края; у листа — «По ширине»', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    const tag = uniqueTag();
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const names = { png: `фото-${tag}.png`, csv: `таблица-${tag}.csv` };
    const ids = {
      png: await apiUpload(page.request, origin, names.png, solidPng(1600, 1200)),
      // На телефоне столбцов меньше: «По ширине» не уменьшает лист мельче 25 % (прототип v214 `data-fxfit`),
      // и 40 столбцов шире экрана и при 25 %.
      csv: await apiUpload(page.request, origin, names.csv, wideCsv(isMobile ? 10 : 40)),
    };
    await managerWithTag(page, isMobile, tag, 2);

    // Широкая таблица: «По ширине» уменьшает лист до ширины области, «+» — снова крупнее на 25 %.
    let card = await openFile(page, ids.csv, names.csv);
    const sheet = card.locator('[data-fv="sheet"]');
    await expect(sheet.locator('[data-cell="0:0"]')).toHaveText('Столбец 1');
    const area = sheet.locator('[data-fv-scroll]');
    const overflowX = () => area.evaluate((el) => el.scrollWidth - el.clientWidth);
    await expect.poll(overflowX).toBeGreaterThan(100);
    const zoom = sheet.locator('[data-fv-zoom]');
    await expect(sheet.locator('[data-fxfit]')).toHaveAttribute(
      'title',
      'Уменьшить лист до ширины окна',
    );
    await sheet.locator('[data-fxfit]').click();
    await expect(zoom).not.toHaveText('100 %');
    await expect.poll(overflowX).toBeLessThanOrEqual(1);
    const fitted = Number.parseInt((await zoom.textContent())!, 10);
    await sheet.locator('[data-fz="1"]').click();
    await expect(zoom).toHaveText(`${fitted + 25} %`);

    if (isMobile) {
      // Окно не прокручивается: таблица занимает всё место между шапкой окна и нижней строкой кнопок.
      const body = card.locator('[data-window-body]');
      await expect
        .poll(() => body.evaluate((el) => el.scrollHeight - el.clientHeight))
        .toBeLessThanOrEqual(1);
      const frame = (await sheet.boundingBox())!;
      const foot = (await card.locator('[data-window-foot]').boundingBox())!;
      expect(frame.height).toBeGreaterThan(page.viewportSize()!.height * 0.55);
      expect(foot.y - (frame.y + frame.height)).toBeLessThan(40);
      // Сведения о файле и его кнопки — в панели по «Сведения»; «Готово» в панели нет: окно закрывает
      // «Закрыть» нижней строки.
      const toggle = card.locator('[data-fv-info-toggle]');
      const panel = card.locator('[data-fv-info]');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(panel).toBeHidden();
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(panel).toBeVisible();
      await expect(panel).toHaveAccessibleName('Сведения о файле');
      await expect(panel.locator(`[data-file-window="${ids.csv}"]`)).toBeVisible();
      await expect(panel.locator('[data-file-window-delete]')).toBeVisible();
      await expect(panel.locator('[data-fv-close]')).toBeHidden();
      await panel.locator('[data-fv-info-hide]').click();
      await expect(panel).toBeHidden();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    } else {
      // На компьютере окно не меняется: сведения под просмотром, кнопки — в нижней строке.
      await expect(card.locator('[data-fv-info-toggle]')).toHaveCount(0);
      await expect(card.locator(`[data-file-window="${ids.csv}"]`)).toBeVisible();
      await expect(card.locator('[data-window-foot] [data-file-window-delete]')).toBeVisible();
    }
    await closeFileViewer(card);

    // Фото 1600×1200 при 100 % вписано в область целиком (на телефоне — и по высоте).
    card = await openFile(page, ids.png, names.png);
    const pic = card.locator('[data-fv="image"]');
    const img = pic.locator('[data-fv-img]');
    const box = pic.locator('[data-fv-scroll]');
    await expect(img).toHaveAttribute('style', /width/);
    // Область могла ещё менять размер (строка кнопок, шрифт): замер — когда картинка встала (№ 102).
    await stillElement(img);
    const sizes = async () => ({ i: (await img.boundingBox())!, b: (await box.boundingBox())! });
    let { i, b } = await sizes();
    expect(i.width).toBeLessThanOrEqual(b.width);
    if (isMobile) expect(i.height).toBeLessThanOrEqual(b.height);
    const fitW = i.width;
    // При увеличении растёт сама картинка: 300 % — втрое шире, прокрутка достаёт до любого края.
    for (let n = 0; n < 8; n++) await pic.locator('[data-fz="1"]').click();
    await expect(pic.locator('[data-fv-zoom]')).toHaveText('300 %');
    await expect
      .poll(async () => Math.round(((await img.boundingBox())!.width / fitW) * 100))
      .toBeGreaterThanOrEqual(290);
    await box.evaluate((el) => {
      el.scrollLeft = 0;
      el.scrollTop = 0;
    });
    ({ i, b } = await sizes());
    expect(i.x).toBeGreaterThanOrEqual(b.x - 1);
    expect(i.y).toBeGreaterThanOrEqual(b.y - 1);
    await box.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
    });
    ({ i, b } = await sizes());
    expect(i.x + i.width).toBeLessThanOrEqual(b.x + b.width + 1);
    // «Вписать» — снова целиком.
    await pic.locator('[data-ffit]').click();
    await expect(pic.locator('[data-fv-zoom]')).toHaveText('100 %');
    await expect
      .poll(async () => Math.abs((await img.boundingBox())!.width - fitW))
      .toBeLessThanOrEqual(2);
    if (isMobile) {
      // Двумя пальцами: развели вдвое — 200 %.
      ({ b } = await sizes());
      await (await finger(page)).pinch({ x: b.x + b.width / 2, y: b.y + b.height / 2 }, 80, 160);
      await expect(pic.locator('[data-fv-zoom]')).toHaveText('200 %');
    }
    await closeFileViewer(card);
  });
});
