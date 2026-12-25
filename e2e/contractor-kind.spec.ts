import { expect, test } from '@playwright/test';
import { contractor, dictionary, setPolicy, uniqueWord } from './dash';
import { stillElement } from './helpers';
import { orgWithTypes } from './orgs';

/** Месяц по Бишкеку (UTC+6): идущий или столько-то назад. */
const month = (back = 0) => {
  const now = new Date(Date.now() + 6 * 3_600_000);
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1))
    .toISOString()
    .slice(0, 7);
};

// «Постоянный ↔ разовый» в карточке контрагента (версия 222, П2). Своя организация теста.

test('(версия 222, П2) постоянного контрагента переводят в разовые из карточки: окно показывает, что изменится, прошлые начисления остаются; из того же меню — обратно в постоянные с прежней ставкой', async ({
  page,
  baseURL,
}) => {
  test.slow(); // своя организация с каталогом отчётов
  const origin = new URL(baseURL!).origin;
  const api = page.request;
  await orgWithTypes(api, origin);
  await setPolicy(api, origin, { features: { fee: true } });
  const tx = await dictionary(api);
  const staff = (await (await api.get('/api/staff?size=all', { maxRetries: 2 })).json()) as {
    items: { id: string }[];
  };
  const name = `ОсОО «${uniqueWord('Вид')}»`;
  const cp = await contractor(api, origin, staff.items[0]!.id, name, `${month(3)}-01`, 500_000);
  // Начисления и за месяцы до заведения: у контрагента есть прошлое, которое должно остаться.
  const early = await api.post(`/api/contractors/${cp.id}/tariffs`, {
    headers: { origin },
    data: {
      amount: 500_000,
      period: 'M',
      from: month(3),
      reason: 'с начала',
      fromStart: true,
      version: 1,
    },
  });
  expect(early.status(), await early.text()).toBe(201);
  const kind = async () =>
    (
      (await (await api.get(`/api/contractors/${cp.id}`, { maxRetries: 2 })).json()) as {
        kind: string;
      }
    ).kind;

  const months = async () =>
    (
      (await (await api.get(`/api/contractors/${cp.id}/fees`, { maxRetries: 2 })).json()) as {
        months: { month: string; charge: number }[];
      }
    ).months.map((m) => `${m.month} ${m.charge}`);
  const charged = await months();
  const past = charged.filter((m) => m.slice(0, 7) < month());
  expect(past).toEqual([3, 2, 1].map((back) => `${month(back)} 500000`));

  await page.goto(`/app/cps/all?contractor=${cp.id}`);
  const card = page.getByRole('dialog', { name });
  await expect(card.locator('[data-cp-card]')).toBeVisible();
  await stillElement(card);
  await card.locator('[data-cp-more]').click();
  await page.getByRole('menuitem', { name: tx['svc.menu.to_oneoff']! }).click();
  const ask = page.getByRole('dialog', { name: tx['svc.oneoff.title']! });
  await expect(ask.locator('[data-service-impact]')).toContainText(tx['svc.oneoff.what_past']!);
  await stillElement(ask);
  // С начала этого месяца: перевод действует сразу.
  await ask.locator('[data-service-month="from"]').selectOption({ index: 1 });
  await ask.locator('[data-service-ok]').click();
  await expect(ask).toBeHidden();
  await expect.poll(kind).toBe('oneoff');
  expect(await months()).toEqual(past);

  await card.locator('[data-cp-more]').click();
  await expect(page.getByRole('menuitem', { name: tx['svc.menu.to_oneoff']! })).toHaveCount(0);
  await page.getByRole('menuitem', { name: tx['svc.menu.to_regular']! }).click();

  // Обратно: прежняя ставка подставлена, после сохранения открывается «Подбор отчётов».
  const back = page.getByRole('dialog', { name: tx['svc.regular.title']! });
  await expect(back.locator('[data-service-fee]')).toHaveValue(/^5\s000/);
  await stillElement(back);
  await back.locator('[data-service-ok]').click();
  await expect(back).toBeHidden();
  await expect.poll(kind).toBe('regular');
  expect(await months()).toEqual(charged);
  await expect(card.locator('[data-pick-context]')).toBeVisible();
});
