import { expect, test, type APIRequestContext } from '@playwright/test';
import { newOrgOwner, uniqueInn } from './helpers';

// Аудит 06.12.2026, этап 3, поток С, Н-23 (ТЗ «Доработки 06.12.2026», П21): с одного адреса — до 20 разных
// ИНН на странице контрагента за час; сверх — «Слишком много попыток, попробуйте позже» и для
// существующей, и для несуществующей страницы. Своя организация и свой адрес клиента на каждый запуск:
// предел считает только свои ИНН. Ответы методов и хеши в базе — тест пакета
// (`packages/api/src/modules/contractor-page/contractor-page.test.ts`).

/** Тексты словаря интерфейса: тест не копирует строки экрана. */
async function dictTexts(api: APIRequestContext): Promise<Record<string, string>> {
  const res = await api.get('/api/l10n', { maxRetries: 2 });
  expect(res.status()).toBe(200);
  return ((await res.json()) as { texts: Record<string, string> }).texts;
}

/** Владелец своей организации включает «Страницу контрагента», создаёт контрагента и его страницу. */
async function ownPage(api: APIRequestContext, origin: string) {
  await newOrgOwner(api, origin);
  const policy = (await (await api.get('/api/org/policy', { maxRetries: 2 })).json()) as {
    version: number;
  };
  const on = await api.patch('/api/org/policy', {
    headers: { origin },
    data: { version: policy.version, features: { cppage: true } },
  });
  expect(on.status(), await on.text()).toBe(200);
  const staff = (await (await api.get('/api/staff?size=all', { maxRetries: 2 })).json()) as {
    items: { id: string }[];
  };
  const created = await api.post('/api/contractors', {
    headers: { origin },
    data: {
      name: 'ОсОО «Перебор ИНН»',
      inn: `06${uniqueInn().slice(2)}`,
      phone: '+996505890076',
      kind: 'regular',
      formCode: 'ФС-01',
      regimeCode: 'РЕЖ-01',
      gked: '46.34.0',
      startDate: '2026-10-01',
      responsibleEmployeeId: staff.items[0]!.id,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const page = await api.post(`/api/contractors/${id}/page/enable`, { headers: { origin } });
  expect(page.status(), await page.text()).toBe(200);
  const { link } = (await page.json()) as { link: string };
  const [, slug, , inn] = new URL(link).pathname.split('/');
  return { path: new URL(link).pathname, slug: slug!, inn: inn! };
}

const part = () => Math.floor(Math.random() * 254) + 1;
// Свой диапазон адресов: 198.19.x.x берут для неверных кодов другие тесты страницы контрагента, а ввод
// кода тоже занимает место ИНН — совпавший адрес отказал бы чужому тесту.
const ownIp = () => `198.20.${part()}.${part()}`;

test('(аудит 06.12, Н-23; П21) перебор ИНН на странице контрагента: после 20 разных ИНН с адреса за час и своя, и чужая страница отвечают «Слишком много попыток, попробуйте позже»', async ({
  browser,
  baseURL,
  playwright,
}) => {
  // Своя организация запросами API, 20 запросов перебора и два окна браузера — дольше обычного.
  test.slow();
  const origin = new URL(baseURL!).origin;
  const api = await playwright.request.newContext({ baseURL });
  const t = await dictTexts(api);
  const own = await ownPage(api, origin);
  const ip = ownIp();
  // 20 разных несуществующих ИНН с одного адреса — «Страница недоступна».
  const probe = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': ip },
  });
  // Свои 20 разных ИНН: общий начальный кусок запуска и номер.
  const base = uniqueInn().slice(0, 12);
  for (let i = 0; i < 20; i++) {
    const res = await probe.get(`/api/page/${own.slug}/${base}${String(i).padStart(2, '0')}`);
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ state: 'unavailable' });
  }
  // 21-й ИНН — существующая страница: с этого адреса тот же отказ, что и для несуществующей.
  const blocked = await browser.newContext({
    baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': ip },
  });
  const page = await blocked.newPage();
  await page.goto(own.path);
  await expect(
    page.getByRole('heading', { name: t['pub.too_many.title'], level: 1 }),
  ).toBeVisible();
  await expect(page.locator('#pub-k')).toHaveCount(0);
  await page.goto(`/${own.slug}/inn/${base}99`);
  await expect(
    page.getByRole('heading', { name: t['pub.too_many.title'], level: 1 }),
  ).toBeVisible();
  // С другого адреса та же ссылка открывает ввод кода.
  const fresh = await browser.newContext({
    baseURL,
    // Другой адрес наверняка: тот же, но с другим последним числом.
    extraHTTPHeaders: {
      'x-forwarded-for': ip.replace(/\d+$/, (n) => String((Number(n) % 254) + 1)),
    },
  });
  const other = await fresh.newPage();
  await other.goto(own.path);
  await expect(other.getByRole('heading', { name: t['pub.code.title'], level: 1 })).toBeVisible();
  await expect(other.locator('#pub-k')).toBeVisible();
  await Promise.all([blocked.close(), fresh.close(), probe.dispose(), api.dispose()]);
});
