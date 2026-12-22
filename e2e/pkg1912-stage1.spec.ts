import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { search } from './admin';
import { freshInn } from './dash';
import {
  botAnswers,
  botFile,
  botSent,
  defaultResponsible,
  DEMO_PASSWORD,
  hire,
  linkTelegram,
  openCardFold,
  pressBotButton,
  pressStart,
  sendToBot,
  signIn,
  stillElement,
  uniqueChat,
  uniqueLogin,
} from './helpers';
import { asOwner, assign } from './reports';

// Доработки 19.12.2026, этап 1 (ТЗ «Доработки 19.12.2026: папки файлов, привязки Telegram, импортёр, фото в
// заявке и другие правки»; прототип v211). Свои записи — свой контрагент на каждый запуск и проект (ПК и
// телефон); демо-организация не меняется.

const uniqueWord = (prefix: string) =>
  `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

/** Сегодня по Бишкеку `YYYY-MM-DD`. */
const today = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);

const ruDate = (iso: string) => iso.split('-').reverse().join('.');

const addDays = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Правильный ИНН ИП, которого нет в демо-организации: 14 цифр, первая — 2. */
const freshIpInn = () =>
  `21${Date.now().toString().slice(-8)}${String(Math.floor(Math.random() * 10_000)).padStart(4, '0')}`;

/** Новый ИП демо-организации со своим режимом и основаниями (сразу при создании). */
async function newIp(
  api: APIRequestContext,
  origin: string,
  o: { name: string; regimeCode: string; gked: string; bases?: string[] },
) {
  const inn = freshIpInn();
  const res = await api.post('/api/contractors', {
    headers: { origin },
    data: {
      name: o.name,
      inn,
      phone: '+996505890076',
      kind: 'regular',
      formCode: 'ФС-02',
      regimeCode: o.regimeCode,
      gked: o.gked,
      taxOfficeCode: null,
      bases: o.bases ?? [],
      startDate: '2026-01-01',
      responsibleEmployeeId: await defaultResponsible(api),
      tariff: { amount: 1_000_000, period: 'M' },
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return { ...((await res.json()) as { id: string; version: number }), inn };
}

type TermLine = {
  id: string;
  period: string;
  periodStart: string;
  termDays: number | null;
  version: number;
  status: string;
};

/** Строки патента контрагента (фильтр «ИНН» списка отчётов). */
async function patentLines(api: APIRequestContext, inn: string): Promise<TermLine[]> {
  const filters = encodeURIComponent(JSON.stringify({ inn: { type: 'text', q: inn } }));
  const res = await api.get(`/api/reports?size=all&filters=${filters}`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { items: (TermLine & { type: { code: string } })[] }).items
    .filter((r) => r.type.code === 'pat')
    .sort((a, b) => (a.periodStart < b.periodStart ? -1 : 1));
}

/** Карточка контрагента → «Сдаёт отчёты» → «Ставки». */
async function openRates(page: Page, cp: { id: string }) {
  // Плитки «что горит» над «Сдаёт отчёты» появляются по ответам «Деньги» и «Плата» карточки и сдвигают блок
  // вниз (№ 34, сдвиг по приходу данных): нажимать — после этих ответов (у владельца демо-организации обе вкладки).
  const loaded = (part: 'money' | 'fees') =>
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/contractors/${cp.id}/${part}` &&
        r.request().method() === 'GET',
    );
  const money = loaded('money');
  const fees = loaded('fees');
  await page.goto(`/app/cps/all?contractor=${cp.id}`);
  await Promise.all([money, fees]);
  const card = page.getByRole('dialog').filter({ has: page.locator('[data-cp-card]') });
  await openCardFold(card, 'asg');
  // Кнопка «Ставки» в заголовке блока ещё может ехать вместе с карточкой (№ 34): нажатие по ней теряется молча.
  const rates = card.locator('[data-cp-rates]');
  await stillElement(rates);
  await rates.click();
  const dialog = page.getByRole('dialog', { name: 'Ставки и сроки отчётов' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Карточка отчёта из списка «Все» с фильтром по ИНН: нажатие на название контрагента в строке. */
async function openReport(
  page: Page,
  cp: { inn: string; name: string },
  id: string,
  typeName: string,
) {
  const preset = encodeURIComponent(JSON.stringify({ inn: { type: 'text', q: cp.inn } }));
  await page.goto(`/app/reports/all?preset=${preset}`);
  const row = page.locator(`[data-grid] [data-id="${id}"]`);
  await expect(row).toHaveCount(1);
  await row.getByText(cp.name).first().click();
  const card = page.getByRole('dialog', { name: typeName });
  await expect(card.locator(`[data-report-card="${id}"]`)).toBeVisible();
  return card;
}

const toast = (page: Page, text: string | RegExp) =>
  page.getByRole('status').filter({ hasText: text }).first();

test.describe('Доработки 19.12.2026, этап 1', () => {
  test('П6: «Ставки и сроки отчётов» — патент «По сроку в днях» с «Действует с» и сроком; в карточке строки «Действует с», «Срок, дней», «Действует по» и «изменить срок»', async ({
    page,
    baseURL,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const name = `ИП ${uniqueWord('Патент')}`;
    const cp = await newIp(page.request, origin, { name, regimeCode: 'РЕЖ-02', gked: '47.11.0' });
    await assign(page.request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'pat',
      fixedAmount: 150_000,
    });
    const start = today();

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    // «Сегодня» окно берёт из ответа «Подбора отчётов»: пока его нет, окно открыто и считает без даты
    // (раньше страница падала — docs/typical-mistakes.md № 168).
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/contractors/report-pick', async (route) => {
      await held;
      await route.continue();
    });
    const dialog = await openRates(page, cp);
    const period = dialog.locator('[data-rates-period="pat"]');
    await expect(period).toBeVisible();
    await period.selectOption('D');
    await expect(dialog.locator('[data-rates-result="pat"]')).toHaveText('—');
    await expect(dialog.locator('[data-rates-ok]')).toBeDisabled();
    release();
    const days = dialog.locator('[data-rates-days]');
    await expect(days).toHaveValue('30');
    await days.fill('90');
    await expect(dialog.locator('[data-rates-term-start="pat"]')).toHaveValue(start);
    const end = addDays(start, 89);
    await expect(dialog.locator('[data-rates-result="pat"]')).toHaveText(
      `Первая строка с ${ruDate(start)} по ${ruDate(end)}, оплата ${ruDate(start)}; следующая — после оплаты, с ${ruDate(addDays(end, 1))}`,
    );
    await dialog.locator('[data-rates-ok]').click();
    await expect(dialog).toBeHidden();

    // Первая строка — с «Действует с» и сроком 90 дней; календарных неоплаченных строк нет.
    await expect
      .poll(async () =>
        (await patentLines(page.request, cp.inn))
          .filter((l) => l.status !== 'not_required')
          .map((l) => `${l.period}:${l.periodStart}:${l.termDays}`),
      )
      .toContain(`D:${start}:90`);
    const line = (await patentLines(page.request, cp.inn)).find(
      (l) => l.period === 'D' && l.periodStart === start,
    )!;

    const card = await openReport(page, { inn: cp.inn, name }, line.id, 'Патент');
    await expect(card).toContainText('Действует с');
    await expect(card).toContainText(ruDate(end));
    // Карточка ещё выезжает (№ 34): нажимать — когда она встала на место.
    const change = card.locator('[data-report-term]');
    await stillElement(change);
    await change.click();
    const term = page.getByRole('dialog', { name: 'Срок строки' });
    await term.locator('[data-report-term-days]').fill('30');
    const end30 = addDays(start, 29);
    await expect(term.locator('[data-report-term-end]')).toHaveText(
      `Действует по ${ruDate(end30)}. Следующая строка появится после оплаты этой — с ${ruDate(addDays(end30, 1))}, с тем же сроком.`,
    );
    await term.locator('[data-report-term-ok]').click();
    await expect(term).toBeHidden();
    await expect(toast(page, 'Срок строки изменён')).toBeVisible();
    await expect(card).toContainText(ruDate(end30));
    const saved = await page.request.get(`/api/reports/${line.id}`);
    expect(await saved.json()).toMatchObject({ termDays: 30, periodStart: start, dueDate: start });
  });

  test('П6: ИП на ставке ЕН 0 % — отчёт по единому налогу сразу «Не требуется» с пояснением в карточке', async ({
    page,
    baseURL,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const name = `ИП ${uniqueWord('Ноль')}`;
    // 62.01.0 — без вопроса о праве на единый налог (как e2e/law-links.spec.ts).
    const cp = await newIp(page.request, origin, { name, regimeCode: 'РЕЖ-03', gked: '62.01.0' });
    await assign(page.request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'enq',
      enRates: [{ code: 'ЕНС-15', variant: null }],
    });
    const filters = encodeURIComponent(JSON.stringify({ inn: { type: 'text', q: cp.inn } }));
    const res = await page.request.get(`/api/reports?size=all&filters=${filters}`);
    // Только отчёты по единому налогу (у ИП могут быть и другие виды по умолчанию).
    const rows = (
      (await res.json()) as { items: { id: string; status: string; type: { code: string } }[] }
    ).items.filter((r) => r.type.code === 'enq');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.status === 'not_required')).toBe(true);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const card = await openReport(
      page,
      { inn: cp.inn, name },
      rows[0]!.id,
      'Единый налог, квартальный',
    );
    await expect(card.locator('[data-report-na-why]')).toHaveText(
      'ЕН 0 %: отчёт не сдаётся (ст. 426 ч. 5 НК)',
    );
  });

  test('П10: ИП на патенте с основанием «Импорт из третьих стран» — плашка в карточке и значок в списке', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const name = `ИП ${uniqueWord('Импортёр')}`;
    const cp = await newIp(page.request, origin, {
      name,
      // ИП с 47.11.0 на патенте — без вопроса о праве на режим (e2e/contractor-form.spec.ts).
      regimeCode: 'РЕЖ-02',
      gked: '47.11.0',
      bases: ['importOther'],
    });
    const text =
      /^Режим «.+» не подходит импортёру \(ст\. 416 ч\. 4 п\. 2 НК\)\. Проверьте режим или основание$/;

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    // Список: у строки — значок с тем же текстом (на телефоне столбца «Режим» нет — только поле ответа).
    const list = await page.request.get('/api/contractors?size=all', { maxRetries: 2 });
    const item = (
      (await list.json()) as { items: { id: string; regimeWarning?: string | null }[] }
    ).items.find((x) => x.id === cp.id);
    expect(item?.regimeWarning ?? '').toMatch(text);
    if (!isMobile) {
      await page.goto('/app/cps/all');
      await search(page, isMobile, name);
      const row = page.locator(`[data-grid] [data-id="${cp.id}"]`);
      await expect(row.getByTestId('cp-regime-warn')).toHaveAttribute('title', text);
    }

    await page.goto(`/app/cps/all?contractor=${cp.id}`);
    const card = page.getByRole('dialog').filter({ has: page.locator('[data-cp-card]') });
    await expect(card.getByTestId('cp-regime-warn')).toHaveText(text);
  });

  test('П10: ИП на едином налоге 0 % с основанием «Экспорт в ЕАЭС» — предупреждение есть; на ставке 0,5 % с тем же основанием — нет', async ({
    page,
    baseURL,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const exporter = async (rate: string) => {
      const name = `ИП ${uniqueWord('Экспорт')}`;
      // 62.01.0 — без вопроса о праве на единый налог (как e2e/law-links.spec.ts).
      const cp = await newIp(page.request, origin, {
        name,
        regimeCode: 'РЕЖ-03',
        gked: '62.01.0',
        bases: ['exportEAEU'],
      });
      await assign(page.request, origin, {
        contractorId: cp.id,
        reportTypeCode: 'enq',
        enRates: [{ code: rate, variant: null }],
      });
      return cp;
    };
    const zero = await exporter('ЕНС-15');
    const half = await exporter('ЕНС-01');

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const card = page.getByRole('dialog').filter({ has: page.locator('[data-cp-card]') });
    await page.goto(`/app/cps/all?contractor=${zero.id}`);
    await expect(card.getByTestId('cp-regime-warn')).toHaveText(
      /^Режим «.+ 0 %» не подходит экспортёру \(ст\. 423 ч\. 1 п\. 1 «а» и ч\. 8 НК\)\. Проверьте режим или основание$/,
    );
    await page.goto(`/app/cps/all?contractor=${half.id}`);
    await expect(card.locator('[data-cp-card]')).toBeVisible();
    await expect(card.getByTestId('cp-regime-warn')).toHaveCount(0);
  });
});

// П8. Telegram с несколькими привязками (ТЗ, блок П8 и пункты приемки 8–10 раздела). Свой сотрудник, свой
// контрагент и свой чат на каждый запуск и проект; бот — подделка Telegram (fake-telegram.ts).
test.describe('Доработки 19.12.2026, этап 1, П8: один Telegram — сотрудник и клиент', () => {
  /** Адрес демо-организации «Бухгалтер Плюс». */
  const SLUG = 'buhgalter-plyus';
  const TO_STAFF = '👤 Вам как сотруднику · ';
  const WHO =
    'От чьего имени отправить? Файл уже у бота — второй раз отправлять не нужно. От имени сотрудника файлы загружаются в программе.';
  const NOT_LINKED =
    'Этот Telegram не подключён к контрагенту. Подключиться можно на странице контрагента, в разделе «Telegram».';

  test('строка «кому» у сообщений клиенту и сотруднику; файл — «От чьего имени отправить?»: «Клиент: …» отправляет, «Отмена» удаляет; кнопку из другого Telegram — скрытый отказ', async ({
    request,
    playwright,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    const chat = uniqueChat();
    // Сотрудник — новый главный бухгалтер; его Telegram — тот же, что подключит клиент.
    const staff = await playwright.request.newContext({ baseURL });
    let employee: { id: string };
    try {
      const login = uniqueLogin('e2e-p8');
      const hired = await hire(staff, origin, login, null, 'Главный бухгалтер');
      employee = hired.employee;
      await signIn(staff, origin, login, hired.temporaryPassword);
      const passwordSet = await staff.post('/api/auth/password', {
        headers: { origin },
        data: { currentPassword: hired.temporaryPassword, newPassword: 'Свой-пароль-e2e-1' },
      });
      expect(passwordSet.status()).toBe(200);
      await linkTelegram(staff, origin, chat);
    } finally {
      await staff.dispose();
    }

    // Контрагент с включённой страницей, ответственный — этот сотрудник.
    await signIn(request, origin, 'erkin', DEMO_PASSWORD);
    const name = `ОсОО «${uniqueWord('Привязки')}»`;
    const inn = freshInn();
    const created = await request.post('/api/contractors', {
      headers: { origin },
      data: {
        name,
        inn,
        phone: '+996505890076',
        kind: 'regular',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        gked: '46.34.0',
        startDate: '2026-10-01',
        responsibleEmployeeId: employee.id,
        tariff: { amount: 0, period: 'M' },
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const on = await request.post(`/api/contractors/${id}/page/enable`, { headers: { origin } });
    expect(on.status(), await on.text()).toBe(200);
    const { code } = (await on.json()) as { code: string };

    // Клиент с кодом страницы подключает тот же Telegram; бухгалтер подтверждает в карточке.
    const part = () => Math.floor(Math.random() * 256);
    const client = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { 'x-forwarded-for': `198.18.${part()}.${part()}` },
    });
    let url: string;
    try {
      const opened = await client.post(`/api/page/${SLUG}/${inn}/code`, {
        headers: { origin },
        data: { code },
      });
      expect(opened.status(), await opened.text()).toBe(200);
      // Запомненный код страницы — в куке пути страницы: ссылку на бота просит её адрес.
      const link = await client.post(`/${SLUG}/inn/${inn}/telegram`, { headers: { origin } });
      expect(link.status(), await link.text()).toBe(200);
      url = ((await link.json()) as { url: string }).url;
    } finally {
      await client.dispose();
    }
    expect((await pressStart(request, url, chat)).status()).toBe(200);
    // Пока у Telegram одна привязка (логин сотрудника), строки «кому» нет.
    await expect
      .poll(async () => (await botSent(request, chat)).at(-1)?.text ?? '')
      .toContain(`${name}: запрос на подключение Telegram`);
    expect((await botSent(request, chat)).at(-1)!.text.startsWith('Telegram контрагента\n')).toBe(
      true,
    );
    const list = (await (await request.get(`/api/contractors/${id}/page/telegram`)).json()) as {
      items: { id: string; status: string; version: number }[];
    };
    const row = list.items.find((x) => x.status === 'wait')!;
    const approved = await request.post(`/api/contractors/${id}/page/telegram/${row.id}`, {
      headers: { origin },
      data: { action: 'approve', version: row.version },
    });
    expect(approved.status(), await approved.text()).toBe(200);
    // Теперь привязок две: сообщение клиенту начинается строкой «🏢 Вам как клиенту · <контрагент>».
    await expect
      .poll(async () => (await botSent(request, chat)).at(-1)?.text ?? '')
      .toBe(
        `🏢 Вам как клиенту · ${name}\nTelegram подключён: ${name}. Сюда будут приходить суммы налогов к оплате и напоминания. Чтобы отключиться, отправьте боту «Отключить».`,
      );

    const sentFiles = async () => {
      const res = await request.get(`/api/contractors/${id}/sent-files`);
      expect(res.status()).toBe(200);
      return ((await res.json()) as { items: { name: string }[] }).items.map((x) => x.name);
    };
    /** Файл боту без ответа: бот спрашивает, от чьего имени отправить. */
    const askWho = async (file: string) => {
      const before = (await botSent(request, chat)).length;
      const fileId = await botFile(request, { name: file, content: '%PDF-1.7\nакт' });
      await sendToBot(request, chat, { document: { fileId, name: file, size: 12 } });
      await expect.poll(async () => (await botSent(request, chat)).length).toBeGreaterThan(before);
      const ask = (await botSent(request, chat)).at(-1)!;
      expect(ask.text).toBe(WHO);
      // Название короче 40 знаков кнопки — целиком.
      expect(ask.keyboard?.map((r) => r.map((b) => b.text))).toEqual([
        [`Клиент: ${name}`],
        ['Отмена'],
      ]);
      return {
        messageId: ask.messageId,
        choose: ask.keyboard![0]![0]!.callback_data!,
        cancel: ask.keyboard![1]![0]!.callback_data!,
      };
    };
    const answerOf = async (pressId: string) => {
      await expect
        .poll(async () => (await botAnswers(request)).some((a) => a.id === pressId))
        .toBe(true);
      return (await botAnswers(request)).find((a) => a.id === pressId)!;
    };

    // Кнопку выбора нажал другой Telegram (вопрос переслали): скрытый отказ, файл не отправлен.
    const first = await askWho('Акт сверки.pdf');
    const other = await pressBotButton(request, uniqueChat(), first.messageId, first.choose);
    expect(await answerOf(other)).toMatchObject({ text: NOT_LINKED, alert: true });
    expect(await sentFiles()).toEqual([]);
    // «Клиент: …» — файл в «Отправленных файлах» контрагента, бот пишет, от кого отправлено.
    await pressBotButton(request, chat, first.messageId, first.choose);
    await expect.poll(sentFiles).toEqual(['Акт сверки.pdf']);
    await expect
      .poll(async () => (await botSent(request, chat)).map((m) => m.text))
      .toContain(`Файл передан вашему бухгалтеру.\nОтправлено как клиент ${name}`);
    // Сообщение сотруднику о файле — со строкой «👤 Вам как сотруднику · <организация>».
    await expect
      .poll(async () =>
        (await botSent(request, chat)).some(
          (m) => m.text.startsWith(TO_STAFF) && m.text.includes('Акт сверки.pdf'),
        ),
      )
      .toBe(true);

    // «Отмена» — файл удалён, никуда не отправлен.
    const second = await askWho('Черновик.pdf');
    const cancel = await pressBotButton(request, chat, second.messageId, second.cancel);
    expect(await answerOf(cancel)).toMatchObject({
      text: 'Файл удалён: бот его никуда не отправил',
    });
    expect(await sentFiles()).toEqual(['Акт сверки.pdf']);
  });
});
