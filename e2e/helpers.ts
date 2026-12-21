import { execFileSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

// Общее для сквозных тестов: вход и новый сотрудник через API, бот-подделка (fake-telegram.ts),
// палец на телефоне и положение элемента после анимации.

export const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'demo';

/** Свой логин на каждый запуск и проект (ПК и телефон): неверные пароли считаются по логину. */
export const uniqueLogin = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${randomBytes(4).toString('hex').slice(0, 5)}`;

export async function signIn(
  api: APIRequestContext,
  origin: string,
  login: string,
  password: string,
) {
  const res = await api.post('/api/auth/login', { headers: { origin }, data: { login, password } });
  expect(res.status(), await res.text()).toBe(200);
  return res;
}

/** Владелец демо-организации (erkin) создаёт сотрудника с ролью (по умолчанию «Бухгалтер») и временным паролем. */
export async function hire(
  api: APIRequestContext,
  origin: string,
  login: string,
  phone: string | null = null,
  roleName = 'Бухгалтер',
) {
  await signIn(api, origin, 'erkin', DEMO_PASSWORD);
  const roles = (await (await api.get('/api/roles?size=all')).json()) as {
    items: { id: string; name: string }[];
  };
  const res = await api.post('/api/staff', {
    headers: { origin },
    data: {
      fullName: 'Входов Сквозной Тестович',
      login,
      phone,
      roleId: roles.items.find((r) => r.name === roleName)!.id,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  await api.post('/api/auth/logout', { headers: { origin } });
  return (await res.json()) as { employee: { id: string }; temporaryPassword: string };
}

/**
 * Ответственный по умолчанию для контрагента, которого тест создаёт через API: в демо-организации —
 * главный бухгалтер meerim, в своей организации теста — первый активный сотрудник. Не первый в списке
 * (он — самый новый): им бывает только что нанятый сотрудник другого теста, у которого в карточке
 * проверяют «Закреплено контрагентов: 0».
 */
export async function defaultResponsible(api: APIRequestContext): Promise<string> {
  const res = await api.get('/api/staff?size=all');
  expect(res.status()).toBe(200);
  const { items } = (await res.json()) as {
    items: { id: string; login: string; active: boolean }[];
  };
  return (items.find((e) => e.login === 'meerim' && e.active) ?? items.find((e) => e.active))!.id;
}

/** Подделка Telegram Bot API (fake-telegram.ts): её запускает Playwright на этом компьютере. */
export const FAKE_TELEGRAM = `http://127.0.0.1:${process.env.FAKE_TELEGRAM_PORT ?? 8091}`;
/** Секрет вебхука бота сайта — тот же, что в .env (по умолчанию из .env.example). */
export const WEBHOOK_SECRET =
  process.env.TELEGRAM_WEBHOOK_SECRET ?? 'local-webhook-secret-change-me';

/** Свой чат Telegram на каждый тест: сообщения бота подделка хранит по чату. */
export const uniqueChat = () => Date.now() * 1000 + randomInt(1000);

/** Что бот сайта отправил в чат. */
export async function botMessages(api: APIRequestContext, chat: number): Promise<string[]> {
  const res = await api.get(`${FAKE_TELEGRAM}/messages?chat=${chat}`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { text: string }[]).map((m) => m.text);
}

/** Сообщение бота в чате, как его хранит подделка: текст, вид с таблицами, кнопки, номер в чате. */
export interface BotSent {
  messageId: number;
  text: string;
  /** Вид с таблицами (`sendRichMessage`); у простого сообщения нет. */
  html?: string;
  /** Ряды кнопок — как в `reply_markup.inline_keyboard` Bot API. */
  keyboard?: {
    text: string;
    callback_data?: string;
    copy_text?: { text: string };
    url?: string;
  }[][];
  /** Кнопки меню под полем ввода (ряды подписей; `[]` — меню убрано); у сообщения без меню нет. */
  menu?: string[][];
  /** Картинка (оформленная рассылка, задача Т6): номер файла и размер, если файл загружали. */
  photo?: { fileId: string; bytes?: number };
}

/** Что бот сайта отправил в чат — вместе с видом и кнопками (основа бота, поток Т). */
export async function botSent(api: APIRequestContext, chat: number): Promise<BotSent[]> {
  const res = await api.get(`${FAKE_TELEGRAM}/messages?chat=${chat}`);
  expect(res.status()).toBe(200);
  return (await res.json()) as BotSent[];
}

/** Скрытые ответы бота на нажатия кнопок (их видит только нажавший). */
export async function botAnswers(
  api: APIRequestContext,
): Promise<{ id: string; text: string; alert: boolean }[]> {
  const res = await api.get(`${FAKE_TELEGRAM}/answers`);
  expect(res.status()).toBe(200);
  return (await res.json()) as { id: string; text: string; alert: boolean }[];
}

/**
 * Пользователь нажал кнопку под сообщением бота в личном чате: Telegram присылает вебхуком
 * `callback_query`. Возвращает идентификатор нажатия — по нему ищется скрытый ответ (`botAnswers`).
 */
export async function pressBotButton(
  api: APIRequestContext,
  chat: number,
  messageId: number,
  data: string,
): Promise<string> {
  const id = `e2e-${chat}-${messageId}-${Date.now()}-${randomInt(1000)}`;
  const res = await api.post('/api/telegram/webhook', {
    headers: { 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    data: {
      // Номер обновления у каждого нажатия свой: повторную доставку Telegram шлёт с тем же номером.
      update_id: Date.now() * 1000 + randomInt(1000),
      callback_query: {
        id,
        from: { id: chat, is_bot: false, first_name: 'Сквозной' },
        chat_instance: 'e2e',
        data,
        message: { message_id: messageId, date: 0, chat: { id: chat, type: 'private' } },
      },
    },
  });
  expect(res.status(), await res.text()).toBe(200);
  return id;
}

/** Пользователь открыл ссылку привязки в Telegram: Telegram присылает вебхуком «/start <токен>». */
export function pressStart(api: APIRequestContext, linkUrl: string, chat: number) {
  const token = new URL(linkUrl).searchParams.get('start')!;
  return api.post('/api/telegram/webhook', {
    headers: { 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    data: {
      update_id: chat,
      message: {
        text: `/start ${token}`,
        chat: { id: chat, type: 'private' },
        from: { username: `e2e_${chat}`, first_name: 'Сквозной' },
      },
    },
  });
}

/** Пользователь написал боту в личном чате (например, код подтверждения замены Telegram). */
export function tellBot(api: APIRequestContext, chat: number, text: string) {
  return api.post('/api/telegram/webhook', {
    headers: { 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    data: {
      update_id: chat + 1,
      message: {
        text,
        chat: { id: chat, type: 'private' },
        from: { username: `e2e_${chat}`, first_name: 'Сквозной' },
      },
    },
  });
}

/**
 * Файл, который человек пришлёт боту (поток Т, задача Т2): подделка Telegram отдаст его сайту по
 * `getFile`. Возвращает номер файла для `sendToBot`.
 */
export async function botFile(
  api: APIRequestContext,
  file: { name: string; content: string | Buffer; tooBig?: boolean },
): Promise<string> {
  const id = `e2e-file-${Date.now()}-${randomInt(1_000_000)}`;
  const res = await api.post(`${FAKE_TELEGRAM}/files`, {
    data: {
      id,
      name: file.name,
      base64: Buffer.from(file.content).toString('base64'),
      tooBig: file.tooBig === true,
    },
  });
  expect(res.status(), await res.text()).toBe(200);
  return id;
}

/**
 * Человек написал боту в личном чате: текст, документ (`botFile`) или ответ на сообщение бота
 * (`replyTo` — номер сообщения в чате).
 */
export async function sendToBot(
  api: APIRequestContext,
  chat: number,
  message: {
    text?: string;
    document?: { fileId: string; name: string; size?: number };
    caption?: string;
    replyTo?: number;
  },
) {
  // Номер сообщения — свой у каждого, как у Telegram: одно сообщение бот принимает один раз.
  const id = Date.now() * 1000 + randomInt(1000);
  const res = await api.post('/api/telegram/webhook', {
    headers: { 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    data: {
      update_id: id,
      message: {
        message_id: id,
        ...(message.text !== undefined ? { text: message.text } : {}),
        ...(message.caption !== undefined ? { caption: message.caption } : {}),
        ...(message.document
          ? {
              document: {
                file_id: message.document.fileId,
                file_name: message.document.name,
                ...(message.document.size !== undefined
                  ? { file_size: message.document.size }
                  : {}),
              },
            }
          : {}),
        ...(message.replyTo !== undefined
          ? { reply_to_message: { message_id: message.replyTo } }
          : {}),
        chat: { id: chat, type: 'private' },
        from: { id: chat, is_bot: false, username: `e2e_${chat}`, first_name: 'Сквозной' },
      },
    },
  });
  expect(res.status(), await res.text()).toBe(200);
}

/** Вошедший пользователь привязывает Telegram по ссылке из профиля. */
export async function linkTelegram(api: APIRequestContext, origin: string, chat: number) {
  const link = await api.post('/api/telegram/link', { headers: { origin } });
  expect(link.status(), await link.text()).toBe(200);
  const { url } = (await link.json()) as { url: string };
  expect((await pressStart(api, url, chat)).status()).toBe(200);
}

export interface Point {
  x: number;
  y: number;
}

/**
 * Палец по экрану. `drag` — настоящие касания через протокол отладки Chromium: ведём по 12 px за кадр
 * и перед отпусканием останавливаемся (рывка нет); `holding` выполняется, пока палец ещё на экране.
 * `hold` — долгое нажатие на месте (меню записи в списке).
 * `flick` — быстрый рывок с частотой экрана
 * 120 Гц: без экрана Chromium доставляет касания протокола раз в ~50 мс, и рывок вышел бы медленным,
 * поэтому события касания создаются на странице с нужными промежутками.
 */
export async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', p?: Point) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  return {
    async drag(from: Point, to: Point, holding?: () => Promise<void>) {
      const steps = Math.max(4, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 12));
      await send('touchStart', from);
      for (let i = 1; i <= steps; i++) {
        await send('touchMove', {
          x: from.x + ((to.x - from.x) * i) / steps,
          y: from.y + ((to.y - from.y) * i) / steps,
        });
        await page.waitForTimeout(16);
      }
      await page.waitForTimeout(150);
      await holding?.();
      await send('touchEnd');
    },
    /**
     * Долгое нажатие: палец стоит на месте `ms` миллисекунд. Отпускается `touchCancel`: в headless
     * Chromium жеста долгого нажатия нет, и `touchEnd` дал бы click в точке касания — по пункту меню,
     * открытого под пальцем (docs/typical-mistakes.md № 32); на телефоне после долгого нажатия click нет.
     */
    async hold(at: Point, ms = 700) {
      await send('touchStart', at);
      await page.waitForTimeout(ms);
      await send('touchCancel');
    },
    /**
     * Два пальца (масштаб щипком, доработки 20.12.2026, П8): пальцы по обе стороны от `at`, расстояние
     * между ними меняется с `from` до `to` px.
     */
    async pinch(at: Point, from: number, to: number) {
      const points = (d: number) => [
        { x: at.x - d / 2, y: at.y, id: 1 },
        { x: at.x + d / 2, y: at.y, id: 2 },
      ];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(from) });
      for (let i = 1; i <= 6; i++) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: points(from + ((to - from) * i) / 6),
        });
        // Темп жеста (кадр между движениями пальцев), как у `drag`, а не ожидание состояния: итог тест ждёт
        // по экрану (подпись масштаба).
        await page.waitForTimeout(16);
      }
      await send('touchEnd');
    },
    flick: (from: Point, to: Point) =>
      page.evaluate(
        async ([a, b]) => {
          const target = document.elementFromPoint(a.x, a.y)!;
          let last = new Touch({ identifier: 1, target, clientX: a.x, clientY: a.y });
          const fire = (type: string, touches: Touch[]) =>
            target.dispatchEvent(
              new TouchEvent(type, {
                bubbles: true,
                cancelable: true,
                touches,
                targetTouches: touches,
                changedTouches: [last],
              }),
            );
          fire('touchstart', [last]);
          for (let i = 1; i <= 6; i++) {
            await new Promise((r) => setTimeout(r, 8));
            last = new Touch({
              identifier: 1,
              target,
              clientX: a.x + ((b.x - a.x) * i) / 6,
              clientY: a.y + ((b.y - a.y) * i) / 6,
            });
            fire('touchmove', [last]);
          }
          fire('touchend', []);
        },
        [from, to] as const,
      ),
  };
}

/**
 * Телефон: вид списка «Таблица». Кнопка вида называет следующий вид по кругу: у списка с «Доской»
 * после «Карточек» (вид телефона по умолчанию) идёт «Доска» и только за ней «Таблица», у списка без
 * доски — сразу «Таблица» (прототип v84, ui/grid.js).
 */
export async function phoneTableView(page: Page) {
  await phoneListMenu(page, /^Таблица/);
  await expect(page.locator('[data-grid]')).toHaveAttribute('data-view', 'table');
}

/** Экран теста — телефон (уже 768 px): панель списка там другая (прототип v139). */
export const onPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

/**
 * Телефон (прототип v139): пункт меню «⋯» над списком — вид («Таблица», «Карточки», «Доска»),
 * «Группировка», «Столбцы доски», «Столбцы» или «Поля карточки», «Плотность», «Выбрать несколько»,
 * «В Excel». У пункта после названия может стоять значение («Столбцы 5 из 9») — имя задаётся началом.
 */
export async function phoneListMenu(page: Page, item: RegExp) {
  await page.locator('[data-grid] [data-grid-phone="more"]').click();
  await page.getByRole('menu', { name: 'Ещё' }).getByRole('menuitem', { name: item }).click();
}

/**
 * Телефон (прототип v139): галочки у записей появляются после «⋯» → «Выбрать несколько» и остаются,
 * пока что-то отмечено; на ПК они видны всегда. Зовётся перед отметкой записи галочкой.
 */
export async function phoneSelectMode(page: Page) {
  if (!onPhone(page)) return;
  const rows = page.locator('[data-grid] [data-id]');
  await expect(rows.first()).toBeVisible();
  const boxes = rows.getByRole('checkbox');
  if (await boxes.first().isVisible()) return;
  await phoneListMenu(page, /^Выбрать несколько/);
  await expect(boxes.first()).toBeVisible();
}

/**
 * Окно фильтра столбца: на ПК — кнопка у заголовка таблицы, на телефоне — «Фильтр» над списком и
 * столбец в меню (прототип v139: фильтр работает и в плитках).
 */
export async function openColumnFilter(page: Page, column: string): Promise<Locator> {
  if (onPhone(page)) {
    await page.locator('[data-grid] [data-grid-phone="filter"]').click();
    await page
      .getByRole('menu', { name: 'Фильтр' })
      .getByRole('menuitem', { name: new RegExp(`^${column}`) })
      .click();
  } else {
    await page
      .locator('[data-grid]')
      .getByRole('button', { name: `Фильтр: ${column}` })
      .click();
  }
  return page.getByRole('dialog', { name: column });
}

/** Окно «Столбцы» списка: на ПК — кнопка над списком, на телефоне — пункт «⋯». */
export async function openColumns(page: Page): Promise<Locator> {
  // «Столбцы доски» в виде «Доска» — другое окно (поле столбцов), а не список столбцов.
  if (onPhone(page)) await phoneListMenu(page, /^(Столбцы(?! доски)|Поля карточки)/);
  else await page.getByRole('button', { name: /^Столбцы/ }).click();
  return page.getByRole('dialog', { name: 'Столбцы' });
}

/** Окно «Группировка» списка: на ПК — кнопка над списком, на телефоне — пункт «⋯». */
export async function openGrouping(page: Page): Promise<Locator> {
  if (onPhone(page)) await phoneListMenu(page, /^Группировка/);
  else await page.locator('[data-grid] [data-grid-group-button]').click();
  return page.getByRole('dialog', { name: 'Группировка' });
}

/**
 * Ряд вкладок модуля, который сейчас на виду: на ПК — в верхней панели (доработки 29.11.2026,
 * компактный интерфейс, п. 2), на телефоне — строкой под ней.
 */
export function tabRow(page: Page): Locator {
  return page.locator('[data-top-tabs] [role=tablist], [data-tabrow]').locator('visible=true');
}

/**
 * Открыть вкладку модуля по названию: на ПК вкладка, которой не хватило места в верхней панели,
 * открывается из «Ещё N» (доработки 29.11.2026, v176); на телефоне — строка вкладок под панелью.
 */
export async function openTab(page: Page, name: string | RegExp): Promise<void> {
  await expect(async () => {
    const tab = tabRow(page).getByRole('tab', { name });
    if (await tab.count()) {
      await tab.first().click({ timeout: 1_000 });
      return;
    }
    await page.locator('header [data-top-more]').click({ timeout: 1_000 });
    await page.getByRole('menuitem', { name }).click({ timeout: 1_000 });
  }).toPass();
}

/**
 * Общее поле поиска верхней панели: свёрнуто в лупу «Поиск» и на ПК (доработки 29.11.2026, компактный
 * интерфейс, п. 2), и на телефоне — раскрыть, если оно не на виду. Возвращает поле.
 */
export async function openSearch(page: Page): Promise<Locator> {
  const box = page.locator('header [role=search] input[type=search]');
  // Нажатие до того, как React подхватил страницу, теряется — повторить.
  await expect(async () => {
    if (!(await box.isVisible()))
      await page.locator('header [data-search-open]').click({ timeout: 1_000 });
    await expect(box).toBeVisible({ timeout: 1_000 });
  }).toPass();
  return box;
}

/**
 * «Статистика» модуля по умолчанию скрыта и на ПК, и на телефоне (прототип v88, docs/deviations.md
 * п. И-1): показать плашки-итоги кнопкой, если они ещё не показаны. Выбор запоминается за
 * пользователем, поэтому показанные плашки второй раз не скрываются. Нажатие, попавшее до ответа
 * настроек вида, ответ затирает (кнопка «нажата», плашек нет) — тогда выключить и включить заново.
 */
export async function showStats(page: Page) {
  const toggle = page.locator('[data-stats-toggle]');
  const plates = page.locator('[data-plates]').first();
  // Телефон (прототип v139): кнопки «Статистика» нет, плашки — всегда одной строкой над списком;
  // плашек больше четырёх — за «Ещё N» спрятаны все после третьей.
  if (onPhone(page)) {
    await expect(plates).toBeVisible();
    const more = page.locator('[data-plates-more][aria-expanded="false"]');
    if (await more.isVisible()) await more.click();
    return;
  }
  await expect(toggle).toBeVisible();
  await expect(async () => {
    if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true', { timeout: 1_000 });
    try {
      await expect(plates).toBeVisible({ timeout: 3_000 });
    } catch (error) {
      await toggle.click();
      throw error;
    }
  }).toPass();
}

/** Положение элемента, когда анимация появления закончилась (два одинаковых замера подряд). */
export async function settledBox(locator: Locator) {
  let last = '';
  await expect
    .poll(async () => {
      const box = await locator.boundingBox();
      const now = JSON.stringify(box);
      const same = box !== null && now === last;
      last = now;
      return same;
    })
    .toBe(true);
  return (await locator.boundingBox())!;
}

/**
 * Элемент стоит на месте: `ms` мс без сдвига и без своих идущих анимаций и переходов (не дольше 5 с).
 * Нужен перед нажатием по элементу, который переезжает CSS-переходом: нажатие по движущейся кнопке
 * теряется молча (типовая ошибка № 34).
 */
export async function stillElement(locator: Locator, ms = 120) {
  await locator.evaluate(
    (el, still) =>
      new Promise<void>((resolve, reject) => {
        const start = performance.now();
        let last = '';
        let since = start;
        const tick = () => {
          const r = el.getBoundingClientRect();
          const at = `${r.left},${r.top},${r.width},${r.height}`;
          const moving = el.getAnimations().some((a) => a.playState === 'running');
          const now = performance.now();
          if (at !== last || moving) {
            last = at;
            since = now;
          }
          if (now - since >= still) resolve();
          else if (now - start > 5_000) reject(new Error(`элемент не успокоился: ${at}`));
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    ms,
  );
}

/**
 * Свёрнутый блок «Основного» карточки контрагента (прототип v137): «Договор и обслуживание» (`contract`),
 * «Настройки оплаты» (`pay`), «Регистрационные данные» (`reg`), «Ставки, сроки и ответственные» (`asg`),
 * «Страница клиента» (`page`). Раскрывает, если свёрнут, и отдаёт сам блок. Раскрытое въезжает со сдвигом
 * (0,25 с): нажатие по кнопке внутри сразу после раскрытия попало бы в середину анимации и потерялось
 * (docs/typical-mistakes.md № 34), поэтому помощник ждёт, пока содержимое встанет на место.
 */
export async function openCardFold(
  card: Locator,
  name: 'contract' | 'pay' | 'reg' | 'asg' | 'page',
): Promise<Locator> {
  const fold = card.locator(name === 'page' ? '[data-cp-page-fold]' : `[data-cp-det="${name}"]`);
  await expect(fold).toBeVisible();
  if ((await fold.getAttribute('open')) === null) await fold.locator('> summary').click();
  await expect(fold).toHaveAttribute('open', '');
  await stillElement(fold.locator('> div'));
  return fold;
}

/**
 * Полная шкала статусов записи со строки состояния (прототип v134 `stLine`): в карточке контрагента под
 * ней — периоды обслуживания и «История статусов». Раскрывает, если свёрнута, и ждёт конца анимации
 * раскрытия (docs/typical-mistakes.md № 34).
 */
export async function openStatusLine(card: Locator): Promise<Locator> {
  const toggle = card.locator('[data-status-line-scale]');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const full = card.locator('[data-status-line-full]');
  await stillElement(full);
  return full;
}

/**
 * Раздел формы «Изменить контрагента» (прототип v137): на телефоне разделы — шаги, поле другого шага
 * скрыто; на ПК все три раздела идут лентой и делать ничего не нужно.
 */
export async function editSection(edit: Locator, isMobile: boolean, sec: 1 | 2 | 3) {
  if (!isMobile) return;
  await edit.locator(`[data-cf-step="${sec}"]`).click();
  await expect(edit.locator(`[data-cf-sec="${sec}"]`)).toBeVisible();
}

/** Закрыть окно крестиком в шапке: «Готово» у карточки контрагента — только у «Подбора отчётов» (прототип v137). */
export async function closeWindow(dialog: Locator) {
  await dialog.locator('[data-window-close]').click();
  await expect(dialog).toBeHidden();
}

/**
 * Сведения о файле и кнопки окна просмотра (доработки 20.12.2026, П8; прототип v214): на телефоне они в
 * панели «Сведения о файле» по кнопке «Сведения» (свёрнута при открытии окна и при «‹ ›») — открыть её;
 * на ПК они под просмотром и в нижней строке, ничего делать не нужно.
 */
export async function fileInfo(win: Locator) {
  if (!onPhone(win.page())) return;
  const toggle = win.locator('[data-fv-info-toggle]');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(win.locator('[data-fv-info]')).toBeVisible();
}

/**
 * Закрыть окно просмотра файла кнопкой нижней строки (`data-fv-close`): на ПК — своя кнопка окна
 * («Готово», «Закрыть»), на телефоне — «Закрыть» (такая же кнопка в панели «Сведения» скрыта, П8).
 */
export async function closeFileViewer(win: Locator) {
  await win.locator('[data-fv-close]').filter({ visible: true }).click();
  await expect(win).toBeHidden();
}

/**
 * Раскрыть карточку целиком (решение заказчика 17.11.2026, прототип v134): под шапкой — строка состояния,
 * полная шкала открывается нажатием на короткую, «Подробности» и «История» свёрнуты. Скрытое не нажать и
 * не найти по роли, поэтому тест шкалы, реквизитов и истории сначала раскрывает их.
 */
export async function expandCard(card: Locator) {
  await expect(card.locator('[data-status-line]')).toBeVisible();
  const scale = card.locator('[data-status-line-scale][aria-expanded="false"]');
  if (await scale.count()) await scale.click();
  const closed = card.locator('details[data-fold]:not([open]) > summary');
  while (await closed.count()) await closed.first().click();
  // Раскрытое въезжает со сдвигом (0,25 с): замер геометрии сразу после раскрытия попал бы в середину
  // анимации (docs/typical-mistakes.md № 34).
  const full = card.locator('[data-status-line-full]');
  if (await full.count()) await stillElement(full.first());
  const folds = card.locator('details[data-fold][open]');
  for (let i = 0, n = await folds.count(); i < n; i += 1) await stillElement(folds.nth(i));
}

/**
 * Вкладка окна-карточки: на ПК — кнопкой вкладки, на телефоне — из списка под текущей вкладкой («N из M ▾»).
 * Список выезжает анимацией, и её первый кадр стоит на конечном месте: Playwright считает пункт неподвижным,
 * а нажатие уходит соседнему пункту или мимо и теряется молча (типовая ошибка № 34) — поэтому сначала
 * `stillElement`, а после нажатия — проверка, что вкладка сменилась. `switches: false` — переход
 * перехватывает вопрос (несохранённый «Подбор отчётов»): вкладка не меняется, проверяет сам тест.
 */
export async function cardTab(
  page: Page,
  card: Locator,
  isMobile: boolean,
  name: string | RegExp,
  { switches = true }: { switches?: boolean } = {},
) {
  if (isMobile) {
    // Шторка окна тоже выезжает: нажатие по вкладке во время выезда теряется так же.
    await stillElement(card);
    await card.getByRole('tab', { selected: true }).click();
    const menu = page.getByRole('menu');
    await stillElement(menu);
    await menu.getByRole('menuitem', { name }).click();
  } else {
    await card.getByRole('tab', { name }).click();
  }
  if (switches) await expect(card.getByRole('tab', { selected: true })).toContainText(name);
}

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Свой ИНН (14 цифр) на каждый запуск: второй организации с тем же ИНН быть не может. */
export const uniqueInn = () =>
  `9${Date.now().toString().slice(-9)}${randomInt(10_000).toString().padStart(4, '0')}`;

/**
 * Новая организация с владельцем (`pnpm db:create-org`, база сайта — та же, что в .env): владелец
 * входит в `api` и сразу меняет временный пароль. Для проверок, которым нужна организация без
 * истории действий (своя на каждый тест и проект), — демо-организацию они не трогают.
 */
export async function newOrgOwner(api: APIRequestContext, origin: string) {
  const login = uniqueLogin('e2e-org');
  const out = execFileSync(
    'pnpm',
    [
      '--silent',
      'db:create-org',
      '--name',
      `ОсОО «${login}»`,
      '--inn',
      uniqueInn(),
      '--owner-fio',
      'Новикова Сквозная',
      '--owner-login',
      login,
    ],
    { cwd: ROOT, encoding: 'utf8' },
  );
  const temporary = /Временный пароль[^:]*:\s*(\S+)/.exec(out)?.[1];
  expect(temporary, out).toBeTruthy();
  await signIn(api, origin, login, temporary!);
  const changed = await api.post('/api/auth/password', {
    headers: { origin },
    data: { currentPassword: temporary, newPassword: 'Свой-пароль-e2e-1' },
  });
  expect(changed.status(), await changed.text()).toBe(200);
  return login;
}

/**
 * Выбрать контрагента в поле «Контрагент» формы — общий список с поиском (доработки 13.11, задача И3;
 * прототип v93): открыть список, найти по части названия или по цифрам ИНН и нажать на первую строку.
 */
export async function pickContractor(field: Locator, query: string) {
  const page = field.page();
  await field.click();
  await page.getByRole('combobox', { name: 'Поиск контрагента по названию или ИНН' }).fill(query);
  const list = page.getByRole('listbox');
  await list.getByRole('option').first().click();
  await expect(list).toBeHidden();
}

/**
 * Форма с несохранёнными изменениями на «Отмена», крестик, Esc и касание фона спрашивает «Закрыть без
 * сохранения?» (прототип v131): ответ «Закрыть» — окно закрывается, введённое пропадает. В подвале
 * вопроса «Закрыть» словом — последняя (крестик в шапке тоже «Закрыть»).
 */
export async function discardChanges(page: Page) {
  const ask = page.getByRole('dialog', { name: 'Закрыть без сохранения?' });
  await expect(ask).toContainText('Введённое пропадёт.');
  await ask.getByRole('button', { name: 'Закрыть', exact: true }).last().click();
  await expect(ask).toBeHidden();
}

/**
 * Тест сам создаёт активность и сверяет её с «сегодня» и «вчера» по Бишкеку. Если до полуночи по Бишкеку
 * остаётся меньше, чем предел теста с запасом, ждём её: иначе данные попадают во вчера, а проверки идут
 * уже по новому дню (типовая ошибка № 95). Ожидание — до известного момента часов, а не «на всякий
 * случай»; предел теста продлевается на это время. Вызывать первой строкой теста, до подготовки данных.
 */
export async function notNearBishkekMidnight() {
  const timeout = test.info().timeout;
  const left = 86_400_000 - ((Date.now() + 6 * 3_600_000) % 86_400_000);
  if (left > Math.max(timeout, 30_000) + 10_000) return;
  if (timeout > 0) test.setTimeout(timeout + left + 5_000);
  await new Promise((resolve) => setTimeout(resolve, left + 1_000));
}
