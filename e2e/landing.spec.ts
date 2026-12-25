import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEMO_PASSWORD } from './helpers';
import { IP_CERT, openLanding, openLeadWindow, openRegister, scrollSettled } from './lead-docs';

// Лендинг buhuchet.kg для гостей, вход с возвратом на ссылку и демо-версия /demo (задача #165, ТЗ
// «Лендинг — buhuchet.kg для гостей»). Тексты — словарь, группа «Лендинг» (refDB.json).

const HERO = 'Клиентов много, программа одна';
const BLOCKS = [
  'Считает сроки',
  'Напоминает в Telegram',
  'Видно, кто не сдал',
  '100 сом за клиента',
  'Было и стало',
  'Ни один отчёт не потеряется',
  'Кому подходит',
  'Возможности',
  'Как это выглядит',
  'Цена',
  'Как начать',
  'Безопасность и данные',
  'Три символа герба бухгалтеров — в Buhuchet.kg',
  'Вопросы',
  'Оставить заявку',
  'Уже решили подключиться?',
];

/**
 * Свой адрес на каждый тест: с одного адреса — не больше 3 заявок в час, а тесты обоих проектов и
 * повторы идут с одной машины. Адрес берётся из первого X-Forwarded-For, как за Vercel и Caddy.
 */
async function ownAddress(page: Page) {
  const part = () => Math.floor(Math.random() * 256);
  const address = `198.19.${part()}.${part()}`;
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': address });
  return address;
}

/** Свой номер на каждый запуск: повтор с тем же телефоном за сутки дописывается к первой заявке. */
const uniquePhone = () =>
  `7${String(Date.now()).slice(-5)}${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}`;

async function signInByForm(page: Page, login: string, password: string) {
  // «Войти» лендинга — обычная ссылка: страница входа грузится заново, поля видны раньше, чем React их
  // подхватил; «Войти» доступна только после этого (docs/typical-mistakes.md № 41).
  await expect(page.getByRole('button', { name: 'Войти' })).toBeEnabled();
  await page.getByLabel('Логин').fill(login);
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await Promise.all([
    page.waitForResponse('**/api/auth/login'),
    page.getByRole('button', { name: 'Войти' }).click(),
  ]);
}

/**
 * Заставки с логотипом (прототип v78) в браузере под управлением тестов нет (`navigator.webdriver`,
 * docs/deviations.md п. О-52): сквозные тесты открывают сотни страниц. Проверки заставки открывают
 * страницы как обычный браузер.
 */
const withIntro = (page: Page) =>
  page.addInitScript(() =>
    Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }),
  );

/** Короткая заявка в окне: имя, телефон, сколько клиентов. */
async function fillLead(form: Locator, phone: string) {
  await form.getByLabel('Имя и фамилия').fill('Сквозная Заявка');
  await form.getByLabel('Телефон').fill(phone);
  await form.getByLabel('Сколько клиентов ведёте').selectOption('21–50');
}

test.describe('Этап 3: лендинг для гостей (задача #165)', () => {
  test('(лендинг, гость) гость видит лендинг от первого экрана до «Вопросов» и «Зарегистрироваться»; «Войти» — страница входа, после входа владелец на Главной; повторно buhuchet.kg — сразу Главная', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page).toHaveTitle('Buhuchet.kg — программа для бухгалтерских фирм Кыргызстана');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(HERO);
    for (const name of BLOCKS) {
      await expect(page.getByRole('heading', { level: 2, name })).toBeAttached();
    }
    // Числа — из справочников платформы, а не вручную; у «Зарегистрироваться» форма ещё закрыта.
    await expect(page.getByText('видов отчётов и платежей')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Зарегистрироваться', exact: true }),
    ).toHaveAttribute('aria-expanded', 'false');

    await page.locator('header').getByRole('link', { name: 'Войти' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('link', { name: 'О платформе' })).toHaveAttribute('href', '/');
    await signInByForm(page, 'erkin', DEMO_PASSWORD);
    await expect(page).toHaveURL(/\/app\/home\//);

    await page.goto('/');
    await expect(page).toHaveURL(/\/app\/home\//);
  });

  test('(лендинг, ссылка из Telegram) гость открыл ссылку на отчёты из Telegram без входа: страница входа, после входа — эта страница', async ({
    page,
  }) => {
    // Ссылка сообщения бота о новом отчёте (packages/api/src/modules/telegram/events.ts).
    await page.goto('/app/reports/all');
    await expect(page).toHaveURL(/\/login\?next=%2Fapp%2Freports%2Fall$/);
    await signInByForm(page, 'erkin', DEMO_PASSWORD);
    await expect(page).toHaveURL(/\/app\/reports\/all$/);
    // Чужой адрес в next не уводит с сайта: после входа — программа.
    await page.goto('/login?next=//example.com/app');
    await expect(page).toHaveURL(/\/app\/home\//);
  });

  test('(лендинг, телефон) на телефоне лендинг без горизонтальной прокрутки; после первого экрана внизу закреплена «Оставить заявку», над блоком заявки она скрыта, нажатие открывает окно заявки', async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, 'кнопка внизу экрана — только на телефоне');
    await openLanding(page);
    const width = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      window.innerWidth,
    ]);
    expect(width[0]).toBeLessThanOrEqual(width[1]!);
    const fab = page.locator('.lp-fab');
    await expect(fab).toBeHidden();
    await page.getByRole('heading', { level: 2, name: 'Возможности' }).scrollIntoViewIfNeeded();
    await expect(fab).toBeVisible();
    await fab.getByRole('button', { name: 'Оставить заявку' }).click();
    const dialog = page.getByRole('dialog', { name: 'Оставить заявку' });
    await expect(dialog.getByLabel('Имя и фамилия')).toBeVisible();
    await dialog.getByRole('button', { name: 'Закрыть' }).click();
    await expect(dialog).toBeHidden();
    await page.locator('#lp-lead h2').first().scrollIntoViewIfNeeded();
    await expect(fab).toBeHidden();
    // Панель «≡»: ссылки на блоки, «Оставить заявку» и «Посмотреть демо».
    await page.getByRole('button', { name: 'Меню' }).click();
    const menu = page.locator('#lp-menu');
    await expect(menu.getByRole('button', { name: 'Как начать' })).toBeVisible();
    await expect(menu.getByRole('link', { name: 'Посмотреть демо' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  });

  test('(проверка прототипа v72 и v88) кнопка темы: без выбора лендинг и страница входа светлые и при тёмной теме устройства; тема меняется волной; выбор запоминается и действует в программе', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    const html = page.locator('html');
    const scheme = () =>
      page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);

    // Страница входа без выбора — светлая: от темы устройства тема не зависит (прототип v88).
    await page.goto('/login');
    await expect.poll(scheme).toBe('light');

    await page.goto('/');
    await expect.poll(scheme).toBe('light');
    await expect(html).not.toHaveAttribute('data-theme', /./);
    const toggle = page.locator('header').getByRole('button', { name: 'Светлая или тёмная тема' });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('title', 'Светлая или тёмная тема');
    // Значок: в светлой — луна, в тёмной — солнце.
    const moon = toggle.locator('.bu-light-only');
    const sun = toggle.locator('.bu-dark-only');
    await expect(moon).toBeVisible();
    await expect(sun).toBeHidden();
    // Ссылка «Демо-организация» в шапке — только на экранах от 1 280 px.
    const demo = page.locator('header').getByRole('link', { name: 'Демо-организация' });
    if (page.viewportSize()!.width >= 1280) await expect(demo).toBeVisible();
    else await expect(demo).toBeHidden();

    // Смена темы идёт круговой волной от кнопки (прототип v179): на время волны у страницы отметка
    // data-wave «c», после — отметки нет.
    const waves = await page.evaluate(() => {
      const seen: string[] = [];
      const root = document.documentElement;
      new MutationObserver(() => {
        if (root.dataset.wave) seen.push(root.dataset.wave);
      }).observe(root, { attributes: true, attributeFilter: ['data-wave'] });
      return ((window as unknown as { __waves: string[] }).__waves = seen);
    });
    expect(waves).toEqual([]);
    await toggle.click();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect.poll(scheme).toBe('dark');
    await expect(sun).toBeVisible();
    await expect(moon).toBeHidden();
    await expect(html).not.toHaveAttribute('data-wave', /./);
    const seen = await page.evaluate(() => (window as unknown as { __waves: string[] }).__waves);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe('c');
    await toggle.click();
    await expect(html).toHaveAttribute('data-theme', 'light');
    await expect.poll(scheme).toBe('light');
    await toggle.click();

    // Выбор запомнен на этом устройстве: после перезагрузки и на странице входа — тёмная.
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect.poll(scheme).toBe('dark');
    await page.goto('/login');
    await expect(html).toHaveAttribute('data-theme', 'dark');
  });

  test('(доработки 22.12.2026, П6) «Оставить заявку»: окно с именем, телефоном и числом клиентов; пустая — ошибки под полями, без галочки — «Нужно согласие…»; нет связи — «Не удалось отправить…», введённое не пропадает; отправлена — «Спасибо!», «Подключить Telegram» и «Приложить документы»', async ({
    page,
  }) => {
    await ownAddress(page);
    const dialog = await openLeadWindow(page);
    const form = dialog.locator('form');
    const send = form.getByRole('button', { name: 'Отправить заявку' });
    // Документов и формы организации на этом шаге нет.
    await expect(form.getByRole('group', { name: 'Форма организации' })).toHaveCount(0);
    await send.click();
    for (const text of [
      'Введите имя и фамилию',
      'Номер — 9 цифр после кода страны',
      'Выберите, сколько клиентов ведёте',
      'Нужно согласие на обработку персональных данных',
    ]) {
      await expect(form.getByText(text)).toBeVisible();
    }
    await expect(form.getByLabel('Имя и фамилия')).toBeFocused();
    const phone = uniquePhone();
    await fillLead(form, phone);
    await send.click();
    await expect(form.getByText('Нужно согласие на обработку персональных данных')).toBeVisible();

    await form.getByRole('button', { name: 'обработку персональных данных' }).click();
    const consent = page.getByRole('dialog', { name: 'Согласие на обработку персональных данных' });
    await expect(consent).toContainText('Законом КР «Об информации персонального характера»');
    await consent.getByRole('button', { name: 'Понятно' }).click();
    await form.getByLabel(/Согласен на/).check();

    await page.route('**/api/leads', (route) => route.abort('internetdisconnected'));
    await send.click();
    await expect(form.getByRole('alert')).toHaveText(
      'Не удалось отправить заявку. Проверьте подключение и попробуйте ещё раз',
    );
    await expect(form.getByLabel('Имя и фамилия')).toHaveValue('Сквозная Заявка');
    await page.unroute('**/api/leads');

    await send.click();
    const sent = dialog.getByRole('status');
    await expect(sent).toContainText('Спасибо! Заявка отправлена.');
    const bot = sent.getByRole('link', { name: 'Подключить Telegram' });
    await expect(bot).toHaveAttribute('href', /^https:\/\/t\.me\/[A-Za-z0-9_]+\?start=l_/);
    await expect(bot).toHaveAttribute('target', '_blank');
    await expect(sent.getByRole('button', { name: 'Приложить документы' })).toBeVisible();
    await expect(sent).toContainText('Уже решили подключаться?');
    // Окно закрыли и открыли снова — «Спасибо!», а не пустая форма.
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.locator('#lp-hero').getByRole('button', { name: 'Оставить заявку' }).click();
    await expect(sent).toContainText('Спасибо! Заявка отправлена.');
    // «Зарегистрироваться» после заявки: имя, телефон и число клиентов уже вписаны (прототип v216).
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    const { form: full } = await openRegister(page, false);
    await expect(full.getByLabel('Имя и фамилия')).toHaveValue('Сквозная Заявка');
    await expect(full.getByLabel('Сколько клиентов ведёте')).toHaveValue('21–50');
    expect((await full.getByLabel('Телефон').inputValue()).replace(/\D/g, '')).toBe(
      phone.replace(/\D/g, '').slice(-9),
    );
  });

  test('(доработки 14.11.2026, блок 1; лендинг v215) «Зарегистрироваться» раскрывает полную форму на странице: пустая — ошибки под полями, курсор в «Форме организации»; отправлена — «Документы получены…», кнопка на бота и срок ссылки', async ({
    page,
  }) => {
    test.slow();
    await ownAddress(page);
    const { form, sent } = await openRegister(page);
    const send = form.getByRole('button', { name: 'Отправить заявку' });
    const osoo = form
      .getByRole('group', { name: 'Форма организации' })
      .getByRole('button', { name: 'ОсОО' });
    await send.click();
    await expect(osoo).toBeFocused();
    for (const text of [
      'Выберите форму организации',
      'ИНН — 14 цифр',
      'Введите название фирмы',
      'Введите имя и фамилию',
      'Номер — 9 цифр после кода страны',
      'Выберите, сколько клиентов ведёте',
      'Нужно согласие на обработку персональных данных',
    ]) {
      await expect(form.getByText(text)).toBeVisible();
    }
    // «Свернуть форму» прячет её, но введённое остаётся.
    const toggle = page.locator('[data-lp-reg]');
    await form.getByLabel('Имя и фамилия').fill('Сквозная Регистрация');
    await toggle.click();
    await expect(toggle).toHaveText('Зарегистрироваться');
    await expect(form).toBeHidden();
    await toggle.click();
    await expect(form.getByLabel('Имя и фамилия')).toHaveValue('Сквозная Регистрация');

    await scrollSettled(page);
    const ip = form
      .getByRole('group', { name: 'Форма организации' })
      .getByRole('button', { name: 'ИП' });
    await ip.click();
    await expect(ip).toHaveAttribute('aria-pressed', 'true');
    await form.getByLabel('Свидетельство ГНС').setInputFiles(IP_CERT);
    await expect(
      form.getByText('Данные из документов подставлены в поля — проверьте и поправьте, если нужно'),
    ).toBeVisible({ timeout: 30_000 });
    await fillLead(form, uniquePhone());
    await form.getByLabel(/Согласен на/).check();
    await send.click();
    await expect(sent).toContainText(
      'Документы получены. Подключите Telegram, чтобы узнать решение',
    );
    await expect(sent).toBeInViewport();
    await expect(sent.getByRole('link', { name: 'Подключить Telegram' })).toHaveAttribute(
      'href',
      /^https:\/\/t\.me\/[A-Za-z0-9_]+\?start=l_/,
    );
    await expect(sent).toContainText('Ссылка на бота действует до');
    await expect(sent.getByRole('button', { name: 'Приложить документы' })).toHaveCount(0);
  });

  test('(проверка задачи #165) четвёртая заявка за час с одного адреса: «Отправляем…», затем «Слишком много заявок…» с телефоном для связи; введённое не пропадает', async ({
    page,
    baseURL,
  }) => {
    const address = await ownAddress(page);
    const origin = new URL(baseURL!).origin;
    // Три заявки с этого адреса уже пришли (как с другой вкладки).
    for (let i = 0; i < 3; i += 1) {
      const res = await page.request.post('/api/leads', {
        headers: { origin, 'x-forwarded-for': address },
        data: {
          name: 'Сквозная Заявка',
          phone: `+996${uniquePhone()}`,
          size: '21–50',
          consent: true,
          website: '',
        },
      });
      expect(res.status()).toBe(200);
    }
    const form = (await openLeadWindow(page)).locator('form');
    await fillLead(form, uniquePhone());
    await form.getByLabel(/Согласен на/).check();
    // Пока заявка отправляется — «Отправляем…», кнопка неактивна.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/leads', async (route) => {
      await held;
      await route.continue();
    });
    await form.getByRole('button', { name: 'Отправить заявку' }).click();
    await expect(form.getByRole('button', { name: 'Отправляем…' })).toBeDisabled();
    release();
    await expect(form.getByRole('alert')).toHaveText(
      'Слишком много заявок с этого адреса. Попробуйте через час или позвоните нам: +996 500 888 268',
    );
    await expect(form.getByLabel('Имя и фамилия')).toHaveValue('Сквозная Заявка');
    await page.unroute('**/api/leads');
  });

  /** Имя первой строки списка «Контрагенты» демо: самый новый не из архива (сортировка по умолчанию). */
  const NEWEST_CP = `[...CPS].filter((c) => !c.archived).sort((a, b) => (a._ca < b._ca ? 1 : a._ca > b._ca ? -1 : 0))[0].name`;

  test('(лендинг, демо) «Посмотреть демо»: программа с полосой «Демо-версия…»; изменения — без единого запроса к серверу, только в этой странице и до её обновления (Н-26); «Оставить заявку» в полосе — окно заявки на лендинге', async ({
    page,
    browser,
  }) => {
    await page.goto('/');
    const requests: string[] = [];
    const onRequest = (r: { url: () => string }) => requests.push(r.url());
    await Promise.all([
      page.waitForURL(/\/demo$/),
      page.locator('#lp-hero').getByRole('link', { name: 'Посмотреть демо' }).click(),
    ]);
    const strip = page.locator('#demo-strip');
    await expect(strip).toContainText(
      'Демо-версия: данные выдуманные, ваши правки пропадут при обновлении страницы',
    );
    page.on('request', onRequest);
    // Новый контрагент и отчёт «Сдан» — данными самой демо-версии (те же записи, что сохраняют её формы):
    // формы прототипа проверяет его репозиторий, здесь — что всё остаётся в браузере гостя.
    // Данные демо-версии — переменные её скрипта (`const CPS`, `let TODAY`), а не свойства `window`:
    // их видит только выражение, выполненное в странице. `born()` — отметка заведения «сейчас», как у формы:
    // список по умолчанию — новые сверху, 25 на странице, и копия со старой датой уезжала на 2-ю страницу,
    // когда в демо прибавлялись контрагенты (docs/typical-mistakes.md № 132). `dbSave()` — запись, как при уходе со страницы:
    // в песочнице хранилища нет, она не удаётся молча, без сообщения гостю.
    const made = await page
      .evaluate(
        `(() => {
          CPS.push(born({ ...structuredClone(CPS[0]), id: 990001, name: 'ОсОО «Сквозная демо»' }));
          const report = REPORTS.find((r) => r.status === 'К сдаче' && !r.superseded);
          report.status = 'Сдан';
          report.subDate = TODAY;
          dbSave();
          return true;
        })()`,
      )
      .catch(() => false);
    expect(made).toBe(true);
    await page.evaluate(() => {
      window.location.hash = '#cps';
    });
    await expect(page.getByText('ОсОО «Сквозная демо»').first()).toBeVisible();
    // Демо — в песочнице без своего адреса (аудит 06.12.2026, Н-26, docs/deviations.md п. Э-5): для
    // браузера это чужой сайт, хранилище программы ему недоступно, а правки гостя живут до обновления.
    expect(await page.evaluate(() => self.origin)).toBe('null');
    expect(
      await page.evaluate(() => {
        try {
          return Object.keys(localStorage).length;
        } catch {
          return 'нет доступа';
        }
      }),
    ).toBe('нет доступа');
    await page.reload();
    await expect(strip).toBeVisible();
    await page.evaluate(() => {
      window.location.hash = '#cps';
    });
    // Сначала — что список нарисован (первый контрагент демо виден), потом — что нашего нет.
    // Первая строка списка — самый новый контрагент не из архива (по умолчанию новые сверху).
    const firstCp = String(await page.evaluate(NEWEST_CP));
    await expect(page.getByText(firstCp).first()).toBeVisible();
    await expect(page.getByText('ОсОО «Сквозная демо»')).toHaveCount(0);
    // Формы демо работают и в песочнице (`allow-forms`): обработчик отправки формы вызывается — так
    // экран кода страницы клиента принимает код; отправить данные куда-то не даёт `form-action 'none'`.
    expect(
      await page.evaluate(() => {
        const form = document.createElement('form');
        let handled = false;
        form.onsubmit = (e) => {
          e.preventDefault();
          handled = true;
        };
        document.body.append(form);
        form.requestSubmit();
        form.remove();
        return handled;
      }),
    ).toBe(true);
    // Ни одного запроса к серверу, кроме самого файла демо-версии при обновлении страницы.
    expect(requests.filter((u) => !/\/demo$/.test(new URL(u).pathname))).toEqual([]);

    const other = await browser.newContext();
    const fresh = await other.newPage();
    await fresh.goto('/demo');
    await expect(fresh.locator('#demo-strip')).toBeVisible();
    await fresh.evaluate(() => {
      window.location.hash = '#cps';
    });
    const freshFirst = String(await fresh.evaluate(NEWEST_CP));
    await expect(fresh.getByText(freshFirst).first()).toBeVisible();
    await expect(fresh.getByText('ОсОО «Сквозная демо»')).toHaveCount(0);
    await other.close();

    page.off('request', onRequest);
    await Promise.all([
      page.waitForURL((url) => url.pathname === '/'),
      strip.getByRole('button', { name: 'Оставить заявку' }).click(),
    ]);
    await expect(page.getByRole('dialog', { name: 'Оставить заявку' })).toBeVisible();
  });

  test('(проверка задачи #165) /demo — запрет исходящих запросов и без индексации; лендинг рабочего сайта — с превью ссылки', async ({
    request,
  }) => {
    const demo = await request.get('/demo');
    expect(demo.status()).toBe(200);
    const csp = demo.headers()['content-security-policy'] ?? '';
    for (const rule of ["default-src 'none'", "connect-src 'none'", "form-action 'none'"]) {
      expect(csp.split('; ')).toContain(rule);
    }
    // Песочница без своего адреса (аудит 06.12.2026, Н-26).
    expect(csp).toMatch(/(^|; )sandbox allow-scripts[ ;]/);
    expect(csp).toContain('allow-forms');
    expect(csp).not.toContain('allow-same-origin');
    expect(demo.headers()['x-robots-tag']).toBe('noindex, nofollow');
    expect(await demo.text()).toContain('var BU_DEMO=');
    const landing = await (await request.get('/')).text();
    expect(landing).toContain('property="og:image"');
    expect(landing).toContain('og.jpg');
    expect((await request.get('/og.jpg')).headers()['content-type']).toBe('image/jpeg');
  });

  test('(доработки 20.11.2026, цена; прототип v215) лендинг, «Вопросы», «Сколько стоит?» и блок «Цена» — из «Цен и реквизитов»: 100 сом за клиента, пакетами по 10, скидка до 20 %; подсчёт на свою фирму по сроку и числу клиентов', async ({
    page,
  }) => {
    await openLanding(page);
    const faq = page.locator('#lp-faq');
    // Первый вопрос раскрыт сразу.
    await expect(
      faq.getByText(
        '100 сом в месяц за одного вашего клиента, пакетами по 10. При оплате сразу за несколько месяцев скидка до 20 %, первый месяц за полцены.',
      ),
    ).toBeVisible();
    await faq.getByText('Заменяет ли Buhuchet.kg программу 1С?').click();
    await expect(faq.locator('details').nth(1)).toHaveAttribute('open', '');

    const price = page.locator('#lp-price');
    await expect(price.locator('#lx-s1')).toHaveText('3 000 сом в месяц');
    // Год: 80 сом за клиента, пакет на 30 клиентов.
    await price.getByRole('button', { name: /12 месяцев/ }).click();
    await expect(price.locator('#lx-bigp')).toHaveText('80');
    await expect(price.locator('#lx-s1')).toHaveText('2 400 сом в месяц');
    await expect(price.locator('#lx-s2')).toContainText('28 800');
    await expect(price.locator('#lx-sv')).toContainText('7 200');
    await price.getByLabel(/Сколько у вас клиентов/).fill('41');
    await expect(price.locator('#lx-s1')).toHaveText('4 000 сом в месяц');
  });
});

test.describe('Лендинг: заставка, спираль на фоне и живые блоки (прототип v78, v145, v215)', () => {
  test('(проверка прототипа v78 и v143) заставка — один раз за сеанс: знак и BuhUchet.kg, любая клавиша — сразу к странице, знак встаёт в шапку, спираль выходит на фон; при новом открытии в той же вкладке и по «Войти» заставки нет, в новой вкладке — снова', async ({
    page,
  }) => {
    await withIntro(page);
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const intro = page.locator('.lp-intro');
    await expect(intro).toBeVisible();
    await expect(intro).toContainText('BuhUchet.kg');
    await page.keyboard.press('Shift');
    await expect(intro).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(HERO);
    await expect(page.locator('.lp-logo .logo')).toHaveCSS('opacity', '1');
    // Спираль логотипа вышла из знака на фон (прототип v145): отметки «ещё не видна» больше нет.
    await expect(page.locator('#lp-bgsp')).not.toHaveClass(/(^| )pre( |$)/);
    await expect(page.locator('#lp-path')).toHaveCount(0);

    // Новое открытие в той же вкладке — без заставки: она одна за сеанс (прототип v133, оставлено в v143).
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(HERO);
    await expect(intro).toBeHidden({ timeout: 1_000 });
    await expect(page.locator('.lp-logo .logo')).toHaveCSS('opacity', '1');

    // «Войти» — страница входа сразу, без заставки.
    await page.locator('a[href="/login"]:visible').first().click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
    // Заставка сама ушла бы через 3,5 с — здесь её не должно быть сразу.
    await expect(intro).toBeHidden({ timeout: 1_000 });

    // Новая вкладка — новый сеанс: заставка снова, без нажатия она уходит сама.
    const other = await page.context().newPage();
    try {
      await withIntro(other);
      await other.goto('/', { waitUntil: 'domcontentloaded' });
      await expect(other.locator('.lp-intro')).toBeVisible();
      await expect(other.locator('.lp-intro')).toHaveCount(0, { timeout: 10_000 });
      await expect(other.locator('.lp-logo .logo')).toHaveCSS('opacity', '1');
    } finally {
      await other.close();
    }
  });

  test('(проверка прототипа v78 и v143) заставка при входе: на странице входа; после входа по логину в той же вкладке её нет — она одна за сеанс; открытие программы в новой вкладке — снова, знак улетает в меню слева, на телефоне меню скрыто — вверх', async ({
    page,
  }, testInfo) => {
    await withIntro(page);
    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    const intro = page.locator('.lp-intro');
    await expect(intro).toBeVisible();
    await page.keyboard.press('Shift');
    await expect(intro).toHaveCount(0, { timeout: 10_000 });

    await signInByForm(page, 'erkin', DEMO_PASSWORD);
    await expect(page).toHaveURL(/\/app\//);
    await expect(page.locator('[data-grid], [data-home-summary]').first()).toBeVisible();
    await expect(intro).toBeHidden({ timeout: 1_000 });

    // Программа в новой вкладке (вход уже есть) — новый сеанс: заставка, знак улетает в меню слева.
    const other = await page.context().newPage();
    try {
      await withIntro(other);
      await other.goto('/app/home', { waitUntil: 'domcontentloaded' });
      const again = other.locator('.lp-intro');
      await expect(again).toBeVisible();
      await expect(again).toContainText('BuhUchet.kg');
      await expect(again).toHaveCount(0, { timeout: 10_000 });
      await expect(other.locator('.bu-intro-tg')).toHaveCount(0);
      if (!testInfo.project.name.startsWith('mobile')) {
        // Знак в левой панели — снова на месте.
        await expect(other.locator('[data-brand-mark]:visible').first()).toHaveCSS('opacity', '1');
      }
    } finally {
      await other.close();
    }
  });

  test('(лендинг v215) живые блоки: ползунок «Было и стало», точки спирали отчётов, «Возможности» и «Все функции, ещё 13», окно «Как это выглядит» с фильтром, слои щита, символы герба', async ({
    page,
  }) => {
    await openLanding(page);
    // «Было и стало»: ползунок ведёт человек.
    const slider = page.getByRole('slider', { name: /Было и стало|ползунок/i }).first();
    await slider.scrollIntoViewIfNeeded();
    // Пока блок появляется, ползунок сам показывает «как было» — ждём, когда он отдан человеку.
    await expect(page.locator('#lx-st')).toHaveClass(/lx-vis/);
    await slider.fill('20');
    await expect(page.locator('#lx-st')).toHaveCSS('--x', '20%');
    await expect(page.locator('#lx-st')).toHaveClass(/lx-lo/);

    // Спираль: стрелка переходит к соседней точке, под ней — чей это отчёт.
    const spiral = page.locator('#lx-sp');
    await spiral.focus();
    // Первое нажатие останавливает самостоятельный ход на шесть секунд — после него число не сдвинется само.
    await spiral.press('ArrowRight');
    const now = Number(await spiral.getAttribute('aria-valuenow'));
    await spiral.press('ArrowRight');
    await expect(spiral).toHaveAttribute('aria-valuenow', String((now % 74) + 1));
    await expect(page.locator('#lx-cap')).toContainText('ОсОО «');

    // «Возможности»: шесть главных, остальные тринадцать — по «Все функции».
    const features = page.locator('#lp-features');
    await expect(features.locator('#lx-f6 > details summary')).toHaveText([
      'Отчёты создаются сами',
      'Сроки по закону',
      'Уведомления',
      'Напоминания в Telegram',
      'Деньги на налоги',
      'Страница для клиента',
    ]);
    await features.locator('#lx-f6 [data-feature="6"] summary').click();
    await expect(features.locator('#lx-f6 [data-feature="6"] > p')).toBeVisible();
    const rest = features.locator('.lx-more .lx-f6 > details');
    await expect(rest).toHaveCount(13);
    await expect(rest.first()).toBeHidden();
    await features.getByText('Все функции, ещё 13').click();
    await expect(rest.locator('summary')).toHaveText([
      'Свой сайт организации',
      'Обращения с сайта',
      'Подбор налогов',
      'Задачи',
      'Плата за обслуживание',
      'Файлы',
      'Папки как в проводнике',
      'Просмотр файлов',
      'Календарь',
      'Показатели клиентов',
      'Витрина данных и дашборды',
      'Роли и права',
      'Обучение внутри',
    ]);

    // «Как это выглядит»: плашка оставляет только свои строки, второе нажатие возвращает все.
    const look = page.locator('#lx-app');
    await expect(look.locator('.lx-row[data-k]')).toHaveCount(4);
    const done = look.getByRole('button', { name: /Сдано за 30 дней/ });
    await done.click();
    await expect(done).toHaveAttribute('aria-pressed', 'true');
    await expect(look.locator('.lx-row[data-k]:not(.lx-hid)')).toHaveCount(1);
    await done.click();
    await expect(look.locator('.lx-hid')).toHaveCount(0);

    // Щит: нажатие на уровень защиты зажигает его слой.
    const level = page.locator('#lx-lvl button').nth(3);
    await level.click();
    await expect(level).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#lx-shl .lx-lv').nth(3)).toHaveClass(/lx-on/);

    // Герб: «Весы» приближают весы, второе нажатие — снова весь герб.
    const emb = page.locator('#lx-e9');
    const scales = emb.getByRole('button', { name: /Весы: баланс/ });
    await scales.click();
    await expect(emb).toHaveAttribute('data-z', '1');
    await expect(scales).toHaveAttribute('aria-pressed', 'true');
    await scales.click();
    await expect(scales).toHaveAttribute('aria-pressed', 'false');
  });

  test('(проверка прототипа v91 и v144–v146) на фоне — спираль логотипа, она поворачивается при прокрутке; в гербе — спираль; у каждой из 19 функций свой значок; в подвале — версия платформы без даты', async ({
    page,
  }) => {
    await page.goto('/');
    // На фоне — та же спираль, что в знаке шапки (прототип v145): сквозной линии и спирали первого экрана
    // больше нет. Спираль закреплена на экране, под содержимым блоков, и нажатий не перехватывает.
    const spiral = page.locator('#lp-bgsp');
    await expect(spiral).toHaveCount(1);
    await expect(page.locator('#lp-path, .lp-hb-sp')).toHaveCount(0);
    await expect(spiral).not.toHaveClass(/(^| )pre( |$)/);
    await expect(spiral).toHaveCSS('pointer-events', 'none');
    const same = await page.evaluate(() => {
      const d = (sel: string) => document.querySelector(sel)?.getAttribute('d');
      return d('#lp-bgsp .lg-sp') === d('.lp-logo .logo .lg-sp') && !!d('#lp-bgsp .lg-sp');
    });
    expect(same).toBe(true);
    // Спираль шире половины экрана и не вызывает прокрутку вбок. После заставки она две секунды растёт
    // из знака шапки — размер меряется, когда рост закончился.
    await expect(spiral).not.toHaveClass(/(^| )(grow0|growing)( |$)/);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.querySelector('.lp-bgsp-g')!.getBoundingClientRect().width /
            document.documentElement.clientWidth,
        ),
      )
      .toBeGreaterThan(0.5);
    const fit = await page.evaluate(() => ({
      spiral: document.querySelector('.lp-bgsp-g')!.getBoundingClientRect().width,
      screen: document.documentElement.clientWidth,
      page: document.documentElement.scrollWidth,
    }));
    expect(fit.spiral).toBeGreaterThan(fit.screen * 0.5);
    expect(fit.page).toBeLessThanOrEqual(fit.screen);
    // При прокрутке спираль поворачивается по часовой стрелке и чуть сжимается.
    const turn = () =>
      page
        .locator('.lp-bgsp-s')
        .evaluate((e) =>
          Number(/rotate\(([-\d.]+)deg\)/.exec((e as SVGElement).style.transform)?.[1] ?? 0),
        );
    expect(await turn()).toBe(0);
    await page.locator('#lp-who h2').scrollIntoViewIfNeeded();
    await expect.poll(turn).toBeGreaterThan(5);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(turn).toBe(0);

    // Герб: под весами — спираль Бернулли, а не «∞»: кривая не замыкается.
    const curve = page.locator('#lp-emb .e-curve .e-inf').first();
    expect(await curve.getAttribute('d')).not.toMatch(/z/i);

    // «Возможности»: у каждой функции свой значок.
    const icons = page.locator('#lp-features summary .lx-fi > svg');
    await expect(icons).toHaveCount(19);
    expect(new Set(await icons.evaluateAll((list) => list.map((x) => x.innerHTML))).size).toBe(19);

    // Подвал: версия платформы — номером, без даты.
    const foot = page.locator('.lp-foot');
    await expect(foot.locator('.lp-ver')).toHaveText(/^Версия \d+$/);
    await expect(foot).not.toContainText(/\d{2}\.\d{2}\.\d{4}/);
  });

  test.describe('«уменьшить движение»', () => {
    test.use({ reducedMotion: 'reduce' });

    test('(проверка прототипа v78 и v146) при «уменьшить движение» нет заставки и анимаций: спираль сразу стоит на фоне и не поворачивается, всё видно сразу', async ({
      page,
    }) => {
      await withIntro(page);
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('.lp-intro')).toBeHidden();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(HERO);
      await expect(page.locator('.lp-intro')).toHaveCount(0);
      await expect(page.locator('.land')).not.toHaveClass(/lp-anim/);
      // Спираль сразу на фоне: не растёт из знака и при прокрутке не поворачивается.
      const spiral = page.locator('#lp-bgsp');
      await expect(spiral).not.toHaveClass(/(^| )(pre|grow0|growing|over)( |$)/);
      await page.locator('#lp-who h2').scrollIntoViewIfNeeded();
      await expect(page.locator('.lp-bgsp-s')).toHaveCSS(
        'transform',
        /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/,
      );
      await expect(page.locator('#lp-who h2')).toHaveCSS('opacity', '1');
      // Рисунки стоят, ползунок посередине, папка доехала, сама страница ничего не листает.
      await expect(page.locator('.lx-rv')).toHaveCount(0);
      await expect(page.locator('.lx-nd.lx-on')).toHaveCount(4);
      await expect(page.locator('#lx-f6')).not.toHaveClass(/lx-auto/);
    });
  });
});
