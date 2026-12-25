import { randomBytes } from 'node:crypto';
import { devices, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { orgWithTypes } from './orgs';
import { welcomeSeenState } from './page-help';

// Общее сквозных тестов дашбордов «Витрины данных» и ссылок с кодом (доработки 11.12.2026: дашборды в
// Витрине данных и просмотр по ссылке): своя организация теста с контрагентами, выдача ссылки, посетитель
// без входа. У демо-организации ссылки не выдаются, а её общие записи тесты не трогают.

export type Texts = Record<string, string>;

/** Тексты словаря интерфейса (`GET /api/l10n`): тест не копирует строки экрана. */
export async function dictionary(api: APIRequestContext): Promise<Texts> {
  const res = await api.get('/api/l10n');
  expect(res.status()).toBe(200);
  return ((await res.json()) as { texts: Texts }).texts;
}

export const uniqueWord = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;

/**
 * Свой адрес IP посетителя в диапазоне файла (`198.<b>.x.x`): пределы неверных кодов считаются по адресу
 * (блок 8). 198.18 и 198.19 берут страница контрагента и лендинг (№ 128), 198.20 — свой файл; дашборды:
 * 198.21 — этап 1 (`datamart-dash.spec.ts`), 198.22 — этап 2 (`datamart-dash-build.spec.ts`).
 */
export const visitorIp = (b: 21 | 22) => `198.${b}.${randomBytes(1)[0]}.${randomBytes(1)[0]}`;

export const TEMPLATE = 'contractors';

/** ИНН контрагента — свой на каждый вызов. */
export const freshInn = () =>
  `08${Date.now().toString().slice(-8)}${Math.floor(Math.random() * 10_000)
    .toString()
    .padStart(4, '0')}`;

/**
 * Контрагент своей организации: ответственный — владелец, начало обслуживания — `start`. Без ставки:
 * у новой организации «Плата за обслуживание» выключена, и ставка дала бы 403 (№ 38).
 */
export async function contractor(
  api: APIRequestContext,
  origin: string,
  owner: string,
  name: string,
  start: string,
  /** Стоимость обслуживания в месяц, тыйыны: нужна, когда включена «Плата за обслуживание». */
  tariff?: number,
) {
  const res = await api.post('/api/contractors', {
    headers: { origin },
    data: {
      name,
      inn: freshInn(),
      phone: '+996505890076',
      kind: 'regular',
      formCode: 'ФС-01',
      regimeCode: 'РЕЖ-01',
      gked: '46.34.0',
      startDate: start,
      responsibleEmployeeId: owner,
      ...(tariff === undefined ? {} : { tariff: { amount: tariff, period: 'M' } }),
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as { id: string; inn: string };
}

/** Своя организация с тремя контрагентами: два начали обслуживаться в 2025, один — в 2026. */
export async function dashOrg(api: APIRequestContext, origin: string) {
  await orgWithTypes(api, origin, false);
  const staff = (await (await api.get('/api/staff?size=all')).json()) as {
    items: { id: string }[];
  };
  const owner = staff.items[0]!.id;
  const word = uniqueWord('Дашборд');
  const names = [`ОсОО «${word} А»`, `ОсОО «${word} Б»`, `ОсОО «${word} В»`];
  const cps = [
    await contractor(api, origin, owner, names[0]!, '2025-02-01'),
    await contractor(api, origin, owner, names[1]!, '2025-03-01'),
    await contractor(api, origin, owner, names[2]!, '2026-01-01'),
  ];
  return { owner, names, cps };
}

/** Учётная политика: поля `dashLinks`, `features` — с версией. */
export async function setPolicy(
  api: APIRequestContext,
  origin: string,
  data: Record<string, unknown>,
) {
  const { version } = (await (await api.get('/api/org/policy', { maxRetries: 2 })).json()) as {
    version: number;
  };
  const res = await api.patch('/api/org/policy', {
    headers: { origin },
    data: { version, ...data },
  });
  expect(res.status(), await res.text()).toBe(200);
}

export async function linkTemplateId(api: APIRequestContext): Promise<string> {
  const form = (await (await api.get('/api/dm/links/form', { maxRetries: 2 })).json()) as {
    refusal: string | null;
    templates: { id: string; code: string }[];
  };
  expect(form.refusal).toBeNull();
  const tpl = form.templates.find((x) => x.code === TEMPLATE);
  expect(tpl, `готовый шаблон «${TEMPLATE}» с дашбордом`).toBeTruthy();
  return tpl!.id;
}

/** Ссылка через API (окно выдачи проверяет свой тест): адрес и код — из ответа выдачи. */
export async function issueLink(
  api: APIRequestContext,
  origin: string,
  data: { name: string; contractorId?: string; code?: string },
) {
  const res = await api.post('/api/dm/links', {
    headers: { origin },
    data: {
      templateId: await linkTemplateId(api),
      name: data.name,
      term: 30,
      contractorId: data.contractorId ?? null,
      params: null,
      code: data.code ?? '34df',
      notify: false,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as { id: string; path: string; code: string };
}

/**
 * Посетитель без входа: свой браузер и свой адрес IP. Новый контекст не берёт настройки проекта —
 * язык, пояс Бишкека и отметку «приветствие уже видели» (иначе полоса «Добро пожаловать» страницы
 * контрагента закрыла бы кнопки раздела) задаём сами, как в `e2e/playwright.config.ts`.
 */
export async function visitor(browser: Browser, baseURL: string, isMobile: boolean, ip: string) {
  const device = isMobile
    ? { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } }
    : { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } };
  const context = await browser.newContext({
    ...device,
    baseURL,
    locale: 'ru-RU',
    timezoneId: 'Asia/Bishkek',
    storageState: welcomeSeenState(baseURL),
    extraHTTPHeaders: { 'x-forwarded-for': ip },
  });
  return { context, page: await context.newPage() };
}

/** Ввести код и имя на странице по ссылке; ответ проверки кода — дождаться (№ 131). */
export async function enterCode(
  page: Page,
  code: string,
  name: string,
  outcome: 'ok' | 'wrong' | 'gone',
) {
  const gate = page.locator('[data-dl-gate="code"]');
  await expect(gate).toBeVisible();
  await gate.locator('[data-dl-code]').fill(code);
  await gate.locator('[data-dl-visitor]').fill(name);
  const checked = page.waitForResponse(
    (r) =>
      /^\/api\/d\/[^/]+\/code$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST',
  );
  await gate.locator('[data-dl-open]').click();
  const res = await checked;
  expect(res.status(), await res.text()).toBe(200);
  expect(((await res.json()) as { outcome: string }).outcome).toBe(outcome);
}

/** Число в карточке дашборда (элемент `d1` «Контрагентов»). */
export const cardValue = (page: Page) => page.locator('[data-it="d1"] .dd-big').first();
