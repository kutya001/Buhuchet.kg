import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { connectClaude, openAiActs } from './claude';
import { contractor, dictionary, freshInn, setPolicy, uniqueWord } from './dash';
import { stillElement } from './helpers';
import { orgWithTypes } from './orgs';

// Контрагенты через ИИ (доработки 25.12.2026, П14–П16). Claude играет сам тест (e2e/claude.ts). Своя организация на
// каждый тест: контрагентов и предложения других тестов здесь нет.

const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{([^}]+)\}/g, (all, k: string) => String(values[k] ?? all));

async function setup(page: Page, outside: APIRequestContext, origin: string) {
  const api = page.request;
  await orgWithTypes(api, origin);
  await setPolicy(api, origin, { aiEnabled: true, features: { fee: true } });
  await openAiActs(api, origin, ['cp_new', 'cp_types', 'cp_fee']);
  const { ask } = await connectClaude(api, outside, origin);
  const staff = (await (await api.get('/api/staff?size=all')).json()) as {
    items: { id: string; shortName: string }[];
  };
  return { api, tx: await dictionary(api), ask, me: staff.items[0]! };
}
const proposalId = (text: string) => {
  const id = /[?&]ai=([0-9a-f-]{36})/.exec(text)?.[1];
  expect(id, text).toBeTruthy();
  return id!;
};
const contractors = async (api: APIRequestContext) =>
  (
    (await (await api.get('/api/contractors?size=all', { maxRetries: 2 })).json()) as {
      items: { id: string; name: string }[];
    }
  ).items;
const doc = (word: string) => ({
  name: `ОсОО «${word}»`,
  inn: freshInn(),
  form: 'ОсОО',
  regime: 'Единый налог',
  gked: '47.11.0',
  head: 'Асанова Г. Б.',
});
const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

/** Телефон, ответственный и стоимость; на телефоне форма идёт шагами. */
async function complete(form: ReturnType<Page['getByRole']>, employeeId: string) {
  const next = form.locator('[data-cf-next]');
  await form.locator('input[inputmode="tel"]').fill('555120304');
  if (await next.isVisible()) {
    await next.click();
    await next.click();
  }
  await form.locator('[data-cp-field="responsible"]').selectOption(employeeId);
  await form.locator('[data-cp-field="fee"]').fill('5000');
}

test('(доработки 25.12.2026, П15) один новый контрагент: ссылка открывает заполненную форму, недостающее подсвечено, закрытая форма ждёт; «Сохранить» создаёт его «через ИИ», второго с тем же ИНН нет', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow(); // своя организация с каталогом отчётов и вход Claude
  const origin = new URL(baseURL!).origin;
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    const { api, tx, ask, me } = await setup(page, outside, origin);
    const row = doc(uniqueWord('Мурас'));
    const id = proposalId(await ask('propose_new_contractors', { rows: [row] }));

    const form = page.getByRole('dialog', { name: tx['cp.form.title_new']! });
    const left = form.locator('[data-cp-ai-left]');
    await page.goto(`/app?ai=${id}`);
    await expect(form.locator('[data-cp-field="name"]')).toHaveValue(row.name);
    await expect(form.locator('[data-cp-field="inn"]')).toHaveValue(row.inn);
    await expect(left).toHaveText(
      fill(tx['ai.cps.form.left']!, {
        что: ['phone', 'fee', 'responsible'].map((k) => tx[`ai.cps.miss.${k}`]!).join(', '),
      }),
    );
    await noSideScroll(page);

    // Закрыли без сохранения: предложение ждёт, данные на месте.
    await stillElement(form);
    await form.getByRole('button', { name: tx['btn.cancel']!, exact: true }).click();
    await expect(form).toBeHidden();
    // Закрытое окно ещё снимает свою запись истории — переход раньше прервётся (№ 6).
    await expect
      .poll(() =>
        page.evaluate(
          () => (window.history.state as Record<string, unknown> | null)?.['__bhOverlay'] === true,
        ),
      )
      .toBe(false);
    expect(await contractors(api)).toEqual([]);

    await page.goto(`/app?ai=${id}`);
    await expect(form.locator('[data-cp-field="name"]')).toHaveValue(row.name);
    await stillElement(form);
    await complete(form, me.id);
    await expect(left).toHaveText(tx['ai.cps.form.ready']!);
    await form.locator('[data-cp-save]').click();
    const card = page.getByRole('dialog', { name: row.name });
    await expect(card).toBeVisible();
    const [created] = await contractors(api);
    expect(created).toMatchObject({ name: row.name });
    const history = await (
      await api.get(`/api/contractors/${created!.id}/history?size=all`, { maxRetries: 2 })
    ).text();
    expect(history).toContain('"via":"ai"');

    const again = await ask('propose_new_contractors', { rows: [row] });
    expect(again).toContain(row.name);
    expect(again).toContain(`contractor=${created!.id}`);
    expect(again).not.toContain('?ai=');
  } finally {
    await outside.dispose();
  }
});

test('(доработки 25.12.2026, П15) несколько новых контрагентов: неполную строку дополняют в форме, создаёт их «Принять»; «Отклонить предложение» у одного ничего не создаёт', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow(); // своя организация с каталогом отчётов и вход Claude
  const origin = new URL(baseURL!).origin;
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    const { api, tx, ask, me } = await setup(page, outside, origin);
    const rows = [doc(uniqueWord('Первый')), doc(uniqueWord('Второй'))];
    const id = proposalId(await ask('propose_new_contractors', { rows }));

    await page.goto(`/app?ai=${id}`);
    const table = page.getByRole('dialog', { name: tx['ai.prop.window']! });
    const more = table.locator('[data-ai-need]');
    await expect(more).toHaveCount(2);
    await noSideScroll(page);
    await expect(table.locator('[data-ai-accept]')).toBeDisabled();
    await stillElement(table);
    await more.first().click();
    const form = page.getByRole('dialog', { name: tx['cp.form.title_new']! });
    await expect(form.locator('[data-cp-field="name"]')).toHaveValue(rows[0]!.name);
    await expect(form.locator('[data-cp-ai-reject]')).toHaveCount(0);
    await stillElement(form);
    await complete(form, me.id);
    await form.locator('[data-cp-save]').click();
    await expect(form).toBeHidden();
    await expect(more).toHaveCount(1);
    expect(await contractors(api)).toEqual([]);

    await table.locator('[data-ai-accept]').click();
    await expect(table.getByText(tx['ai.prop.row.done']!, { exact: true })).toBeVisible();
    expect((await contractors(api)).map((c) => c.name)).toEqual([rows[0]!.name]);
    // Вторая строка ждёт дальше.
    await expect(more).toHaveCount(1);

    const one = proposalId(
      await ask('propose_new_contractors', { rows: [doc(uniqueWord('Лишний'))] }),
    );
    await page.goto(`/app?ai=${one}`);
    await expect(form.locator('[data-cp-ai-reject]')).toBeVisible();
    await stillElement(form);
    await form.locator('[data-cp-ai-reject]').click();
    await expect(form).toBeHidden();
    expect(await contractors(api)).toHaveLength(1);
    const p = (await (await api.get(`/api/ai/proposals/${one}`, { maxRetries: 2 })).json()) as {
      state: string;
    };
    expect(p.state).toBe('rejected');
  } finally {
    await outside.dispose();
  }
});

test('(доработки 25.12.2026, П16) «Проверь мою базу»: чего не хватает — без телефонов; недостающие отчёты назначает «Принять»', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow(); // своя организация с каталогом отчётов и вход Claude
  const origin = new URL(baseURL!).origin;
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    const { api, tx, ask, me } = await setup(page, outside, origin);
    // Стоимость этого контрагента не нужна: проверяются отчёты.
    await setPolicy(api, origin, { features: { fee: false } });
    const name = `ОсОО «${uniqueWord('База')}»`;
    const cp = await contractor(api, origin, me.id, name, '2026-01-01');
    const seen = await ask('check_my_contractors', {});
    expect(seen).toContain(fill(tx['ai.cps.base.some']!, { n: 1 }));
    expect(seen).toContain(name);
    expect(seen).toContain(`contractor=${cp.id}`);
    expect(seen).not.toContain('505890076');

    const id = proposalId(await ask('propose_contractor_reports', { auto: true }));
    await page.goto(`/app?ai=${id}`);
    const table = page.getByRole('dialog', { name: tx['ai.prop.window']! });
    await expect(table).toBeVisible();
    await stillElement(table);
    await table.locator('[data-ai-accept]').click();
    await expect(table.getByText(tx['ai.prop.st.done']!, { exact: true })).toBeVisible();
    expect(await ask('check_my_contractors', {})).toContain(tx['ai.cps.base.none']!);
  } finally {
    await outside.dispose();
  }
});

test('(версия 222, П3) стоимость обслуживания через ИИ: владелец видит «Было / Станет», ставка меняется только после «Принять» и остаётся в истории «через ИИ»', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow(); // своя организация с каталогом отчётов и вход Claude
  const origin = new URL(baseURL!).origin;
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    const { api, tx, ask, me } = await setup(page, outside, origin);
    // «Делать сразу» на стоимость не действует: она всегда ждёт «Принять».
    await setPolicy(api, origin, { aiFast: true });
    const name = `ОсОО «${uniqueWord('Ставка')}»`;
    const cp = await contractor(api, origin, me.id, name, '2026-01-01', 500_000);
    const tariffs = async () => {
      const res = await api.get(`/api/contractors/${cp.id}/fees`, { maxRetries: 2 });
      return JSON.stringify(((await res.json()) as { tariffs: unknown[] }).tariffs);
    };
    const before = await tariffs();
    const id = proposalId(
      await ask('propose_service_fee', {
        rows: [{ inn: cp.inn, amount: 7654, reason: 'Договорились о новой стоимости' }],
      }),
    );
    expect(await tariffs()).toBe(before);

    await page.goto(`/app?ai=${id}`);
    const table = page.getByRole('dialog', { name: tx['ai.prop.window']! });
    await expect(table).toContainText(name);
    await expect(table).toContainText(/7\s654/);
    await noSideScroll(page);
    await stillElement(table);
    await table.locator('[data-ai-accept]').click();
    await expect(table.getByText(tx['ai.prop.st.done']!, { exact: true })).toBeVisible();
    expect(await tariffs()).toContain('765400');
    const history = await (
      await api.get(`/api/contractors/${cp.id}/history?size=all`, { maxRetries: 2 })
    ).text();
    expect(history).toContain('"via":"ai"');
  } finally {
    await outside.dispose();
  }
});
