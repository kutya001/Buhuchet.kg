import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { hire, openSearch, signIn, stillElement, uniqueLogin } from './helpers';
import { newContractor } from './reports';

// Общее для сквозных тестов версии 223 «Обычные перемены без обходных путей» (сборки А и Б).

/** Слово из кириллицы, своё на каждый запуск: по нему поиск находит только запись теста. */
export const uniqueWord = (prefix: string) =>
  `${prefix}${Array.from({ length: 6 }, () => 'абвгдежзиклмнопрстуф'[Math.floor(Math.random() * 20)]).join('')}`;

export const som = (n: number) => n * 100;
export const today = () => new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
export const monthAt = (shift: number) => {
  const [y, m] = today().split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1 + shift, 1)).toISOString().slice(0, 7);
};

export type Fees = {
  debt: number;
  owed: number;
  advance: number;
  months: { month: string; charge: number }[];
  payments: { id: string; amount: number; back: boolean; movedFrom: string | null }[];
};

export const feesOf = async (api: APIRequestContext, id: string): Promise<Fees> => {
  const res = await api.get(`/api/contractors/${id}/fees`, { maxRetries: 2 });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as Fees;
};

/** Изменяющий запрос с ожидаемым ответом. */
export async function post(
  api: APIRequestContext,
  origin: string,
  path: string,
  data: Record<string, unknown>,
  status = 201,
) {
  const res = await api.post(path, { headers: { origin }, data });
  expect(res.status(), `${path} ${await res.text()}`).toBe(status);
  return (await res.json()) as Record<string, unknown> & { id: string };
}

/** «Принять оплату» за обслуживание: месяцы от старых к новым, остаток — в аванс. */
export async function payFee(api: APIRequestContext, origin: string, id: string, amount: number) {
  const form = (await (await api.get(`/api/contractors/${id}/fee-payment-form`)).json()) as {
    to: { key: string }[];
    months: { month: string; left: number }[];
  };
  let rest = amount;
  const allocation: { month: string; amount: number }[] = [];
  for (const m of form.months.filter((x) => x.month.slice(0, 7) <= monthAt(0))) {
    const take = Math.min(rest, m.left);
    if (take > 0) allocation.push({ month: m.month, amount: take });
    rest -= take;
  }
  await post(api, origin, `/api/contractors/${id}/fee-payments`, {
    amount,
    date: today(),
    to: form.to[0]!.key,
    allocation,
  });
}

/** Ответ чтения — только успешный: иначе тест назовёт путь и код, а не «undefined». */
export async function read<T>(api: APIRequestContext, path: string): Promise<T> {
  const res = await api.get(path, { maxRetries: 2 });
  expect(res.status(), `${path} ${await res.text()}`).toBe(200);
  return (await res.json()) as T;
}

/** Открытое окно: видно и не движется — кнопки окна уже на своих местах. */
export async function dialogOf(page: Page, name: string | RegExp) {
  const win = page.getByRole('dialog', { name });
  await expect(win).toBeVisible();
  await stillElement(win);
  return win;
}

/** Поиск в открытом списке: ждёт ответ на своё слово, а не прежние строки. */
export async function searchList(page: Page, api: string, word: string) {
  await expect(page.locator('[data-grid]')).toBeVisible();
  const found = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === api && url.searchParams.get('q') === word;
  });
  await (await openSearch(page)).fill(word);
  expect((await found).status()).toBe(200);
}

export const refusal = (body: Record<string, unknown>) => (body.error as { code: string }).code;

/** Карточка контрагента по прямой ссылке: в архиве он или нет. */
export async function openCp(page: Page, cp: { id: string; name: string }) {
  await page.goto(`/app/cps/all?contractor=${cp.id}`);
  const card = page.getByRole('dialog', { name: cp.name });
  await expect(card.locator('[data-cp-card]')).toBeVisible();
  await stillElement(card);
  return card;
}

/** Контрагент со стоимостью обслуживания с начала года: у него есть начисления за прошлые месяцы. */
export async function servedCp(
  api: APIRequestContext,
  origin: string,
  name: string,
  amount: number,
) {
  const { id } = await newContractor(api, origin, { name, tariffAmount: amount });
  await post(api, origin, `/api/contractors/${id}/tariffs`, {
    amount,
    period: 'M',
    from: '2026-01',
    fromStart: true,
    version: 1,
    reason: 'договор с начала года',
  });
  return { id, name };
}

/** Дальше на сайте работает новый сотрудник с этой ролью: звать до открытия страницы. */
export async function asNewEmployee(page: Page, origin: string, roleName: string) {
  const login = uniqueLogin('e2e-223');
  const hired = await hire(page.request, origin, login, null, roleName);
  await signIn(page.request, origin, login, hired.temporaryPassword);
  const changed = await page.request.post('/api/auth/password', {
    headers: { origin },
    data: { currentPassword: hired.temporaryPassword, newPassword: `${login}-Pass1` },
  });
  expect(changed.status(), await changed.text()).toBe(200);
}

/** Контрагент без платы за обслуживание — вместе с названием. */
export async function plainCp(
  api: APIRequestContext,
  origin: string,
  name: string,
  options: { responsible?: string } = {},
) {
  const { id, inn } = await newContractor(api, origin, { name, tariffAmount: 0, ...options });
  return { id, inn, name };
}

/** Пункт меню «Действия» окна. */
export async function act(page: Page, win: Locator, name: string) {
  await stillElement(win);
  await win.getByRole('button', { name: 'Действия' }).click();
  const menu = page.getByRole('menu', { name: 'Действия' });
  await expect(menu).toBeVisible();
  await stillElement(menu);
  await menu.getByRole('menuitem', { name: new RegExp(`^${name}`) }).click();
}

export const toast = (page: Page, text: string | RegExp) =>
  page.getByRole('status').filter({ hasText: text });
