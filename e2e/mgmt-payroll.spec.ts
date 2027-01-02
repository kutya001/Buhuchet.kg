import { expect, test, type Page } from '@playwright/test';
import { newOrgOwner, onPhone, signIn, stillElement, uniqueLogin } from './helpers';
import { today } from './everyday';

// «Учёт» → «Зарплата» (доработки 01.01.2027, П5–П11, И3, К3–К7, Л1–Л7, Т1–Т7; прототип v229 modules/mgmt-pay.js,
// mgmt-doc.js, mgmt-outs.js, mgmt-time.js). Своя организация на каждый тест: демо-организацию тесты не трогают.

const SOM = 100;
const OWNER_PASSWORD = 'Свой-пароль-e2e-1';
const shift = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
// Месяцы считаются перед каждым тестом: файл мог загрузиться до полуночи последнего дня.
let NOW = '';
let PREV = '';
test.beforeEach(() => {
  NOW = today().slice(0, 7);
  PREV = shift(NOW, -1);
});
/** Сумма на экране: пробел между тысячами бывает неразрывным. */
const sum = (text: string) => new RegExp(text.replace(/ /g, '[\\s\\u00a0\\u202f]'));

/** Фирма с «Учётом» с прошлого месяца; `send` и `read` — от имени владельца. */
async function firm(page: Page, origin: string) {
  const api = page.request;
  const login = await newOrgOwner(api, origin);
  const send = async (method: 'post' | 'put' | 'patch', url: string, data: object) => {
    const res = await api[method](url, { headers: { origin }, data });
    expect(res.ok(), `${url}: ${await res.text()}`).toBe(true);
    return (await res.json()) as { id: string };
  };
  const read = async <T>(url: string) => {
    const res = await api.get(url, { maxRetries: 2 });
    expect(res.status(), `${url}: ${await res.text()}`).toBe(200);
    return (await res.json()) as T;
  };
  const { version } = await read<{ version: number }>('/api/org/policy');
  await send('patch', '/api/org/policy', { version, features: { mgmt: true } });
  const settings = await read<{ version: number }>('/api/mgmt/money/settings');
  await send('put', '/api/mgmt/money/settings', { version: settings.version, month: PREV });
  const terms = async (
    personId: string,
    salary: number,
    from: string | null = null,
    kind: 'td' | 'st' = 'td',
  ) => {
    const { stamp } = await read<{ stamp: string | null }>(`/api/mgmt/pay/people/${personId}`);
    return send('put', `/api/mgmt/pay/people/${personId}/terms`, {
      kind,
      post: 'Бухгалтер',
      hired: `${shift(PREV, -6)}-01`,
      from,
      rate: 1,
      extraDeduction: 0,
      noAvg: false,
      methods: { salary: { v: salary * SOM } },
      trialUntil: kind === 'st' ? `${shift(NOW, 2)}-01` : null,
      contractNumber: '',
      contractDate: null,
      hire: false,
      seen: stamp,
    });
  };
  /** Работник без входа в платформу с окладом. */
  const worker = async (name: string, salary: number, kind: 'td' | 'st' = 'td') => {
    const { id } = await send('post', '/api/mgmt/pay/workers', { name, requisites: '' });
    await terms(id, salary, null, kind);
    return id;
  };
  return { api, login, send, read, terms, worker };
}

const sub = async (page: Page, name: string) => {
  await page.locator('[data-pay-sub]').getByText(name, { exact: true }).first().click();
};

test('(доработки 01.01.2027, П5, П7, П11, К5, К6) документ месяца: создать, утвердить, выплатить; сотрудник видит свой листок', async ({
  page,
  baseURL,
}) => {
  // Своя организация, сотрудник, документ, выплата и второй вход — дольше обычного теста.
  test.slow();
  const origin = new URL(baseURL!).origin;
  const { api, send, read, terms } = await firm(page, origin);
  const roles = await read<{ items: { id: string; name: string }[] }>('/api/roles?size=all');
  const login = uniqueLogin('e2e-pay');
  const res = await api.post('/api/staff', {
    headers: { origin },
    data: {
      fullName: 'Окладова Айнура Сквозная',
      login,
      phone: null,
      roleId: roles.items.find((r) => r.name === 'Бухгалтер')!.id,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const hired = (await res.json()) as { employee: { id: string }; temporaryPassword: string };
  await terms(hired.employee.id, 50_000);

  // «+ Документ начисления» открывает документ сразу: месяц — самый ранний без документа.
  await page.goto('/app/ma/pay');
  await expect(page.locator('[data-pay-sub="over"]')).toBeVisible();
  await page.getByRole('button', { name: 'Добавить', exact: true }).first().click();
  await page
    .getByRole('menuitem', { name: /^Документ начисления/ })
    .or(page.getByRole('button', { name: /^Документ начисления/ }))
    .first()
    .click();
  const doc = page.locator('[data-pay-sheet]');
  await expect(doc).toContainText('Черновик');
  await expect(doc).toContainText(sum('50 000,00'));
  // 50 000 − взносы 5 000 − налог 10 % от (50 000 − 5 000 − 1 000) = 40 600.
  await expect(doc).toContainText(sum('40 600,00'));

  // «Как посчитано»: каждая сумма со своей причиной.
  await doc.getByText('Окладова Айнура Сквозная').click();
  const how = page.locator('[data-pay-how]');
  await expect(how).toContainText(sum('4 400 сом'));
  await page.keyboard.press('Escape');
  await expect(how).toBeHidden();

  await page.locator('[data-pay-approve]').click();
  await page
    .getByRole('dialog', { name: /^Утвердить документ/ })
    .getByRole('button', { name: 'Утвердить' })
    .click();
  await expect(doc).toContainText('Утверждена');

  // «Подробнее»: те же суммы столбцами — начислено, удержано, на руки; «Кратко» возвращает список.
  // На телефоне вместо таблицы — карточки: сверяется общее для обоих видов.
  const wide = doc.locator('[data-pay-wide-toggle]');
  await expect(wide).toHaveText('Подробнее');
  await wide.click();
  await expect(wide).toHaveText('Кратко');
  await expect(doc).toContainText(sum('9 400,00'));
  await expect(doc).toContainText(sum('1 125,00'));
  await wide.click();
  await expect(wide).toHaveText('Подробнее');

  // Ведомость: одна операция на каждого, повторно выплатить нельзя.
  await page.locator('[data-pay-out]').click();
  const list = page.locator('[data-pay-list]');
  await expect(list).toContainText('Окладова Айнура Сквозная');
  await page.locator('[data-pay-list-pay]').click();
  await page
    .getByRole('dialog', { name: /^Отметить выплату/ })
    .getByRole('button', { name: 'Выплатить' })
    .click();
  await expect(list).toContainText('Выплачена');
  await expect(page.locator('[data-pay-list-pay]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(doc).toBeHidden();
  // Закрытое окно снимает свою запись истории «Назад»: уходить со страницы — после неё (№ 6).
  await expect
    .poll(() =>
      page.evaluate(
        () => (history.state as Record<string, unknown> | null)?.['__bhOverlay'] === true,
      ),
    )
    .toBe(false);

  // «Начисление» → «По сотрудникам»: строка на человека и месяц, нажатие — «Как посчитано».
  await sub(page, 'Начисление');
  await page.getByRole('button', { name: 'По сотрудникам' }).click();
  const person = page.locator('[data-pay-grid]').getByText('Окладова Айнура Сквозная').first();
  await expect(person).toBeVisible();
  await person.click();
  await expect(how).toContainText(sum('4 400 сом'));
  await page.keyboard.press('Escape');
  await expect(how).toBeHidden();

  // Сотрудник: раздела «Зарплата» нет, методы закрыты, свой листок — в профиле.
  await page.goto('about:blank');
  await api.post('/api/auth/logout', { headers: { origin } });
  await signIn(api, origin, login, hired.temporaryPassword);
  await send('post', '/api/auth/password', {
    currentPassword: hired.temporaryPassword,
    newPassword: OWNER_PASSWORD,
  });
  expect((await api.get(`/api/mgmt/pay/overview?month=${PREV}`)).status()).toBe(403);
  await page.goto('/app/home/today');
  if (onPhone(page)) {
    await page.getByRole('button', { name: 'Меню' }).click();
    await page.getByRole('button', { name: /^Мой профиль/ }).click();
  } else {
    await page.getByRole('button', { name: 'Мой профиль' }).click();
  }
  const profile = page.getByRole('dialog', { name: 'Мой профиль' });
  const slips = profile.locator('[data-pay-my-slips]');
  await expect(slips).toContainText(sum('40 600 сом'));
  await slips.getByRole('button').first().click();
  await expect(how).toContainText('Оклад');
  await expect(how).not.toContainText('Стоит фирме');
});

test('(доработки 01.01.2027, П6, И4, К6, Л6) премия и табель попадают в черновик документа', async ({
  page,
  baseURL,
}) => {
  // Своя фирма, карточка, премия и табель — дольше обычного теста.
  test.slow();
  const { send, read, worker } = await firm(page, new URL(baseURL!).origin);
  const id = await worker('Табелева Жанара', 30_000);
  await page.goto('/app/ma/pay');
  await sub(page, 'Сотрудники');
  await page.getByText('Табелева Жанара').first().click();
  const card = page.locator(`[data-pay-person="${id}"]`);
  await expect(card).toBeVisible();

  // Премия — из карточки человека.
  await card.locator('[data-pay-act]', { hasText: 'Премия' }).click();
  const bonus = page.getByRole('dialog', { name: 'Премия' });
  await bonus.locator('[data-pay-field="amount"]').fill('5000');
  await bonus.locator('[data-pay-field="month"]').selectOption(PREV);
  await bonus.locator('[data-pay-field="reason"]').fill('Сдали всё в срок');
  await bonus.locator('[data-pay-ok]').click();
  await expect(bonus).toBeHidden();

  // Табель: выделить дни и нажать отметку, как в Excel; один рабочий день без содержания.
  const time = `/api/mgmt/pay/timesheets/${PREV}`;
  type Sheet = { rows: { days: number; cells: { date: string; kind: string }[] }[] };
  const before = (await read<Sheet>(time)).rows[0]!;
  const day = before.cells.findIndex((c) => c.kind === 'work');
  await page.goto('/app/ma/pay');
  await sub(page, 'Табель');
  await page
    .locator('[data-pay-grid]')
    .getByText(/^Табель за/)
    .nth(1)
    .click();
  const table = page.locator('[data-pay-time-table]');
  await expect(table).toBeVisible();
  const cell = table.locator(`td[data-sr="0"][data-sc="${day}"]`);
  await stillElement(cell);
  await cell.click();
  await expect(page.locator('[data-pay-picked="1"]')).toBeVisible();
  const saved = page.waitForResponse(
    (r) => r.url().endsWith(time) && r.request().method() === 'PUT',
  );
  await page.locator('[data-pay-mark="free"]').click();
  expect((await saved).status()).toBe(200);
  await expect(cell).toHaveText('БС');
  await expect(table.locator('[data-pay-days]').first()).toHaveText(String(before.days - 1));

  // «Табель» → «По сотрудникам» (С3): строка человека открывает табель своего месяца.
  await page.goto('/app/ma/pay');
  await sub(page, 'Табель');
  await page.getByRole('button', { name: 'По сотрудникам' }).click();
  const people = page.locator('[data-pay-grid]');
  await expect(people.getByText('Табелева Жанара')).toHaveCount(2);
  await people.getByText('Табелева Жанара').nth(1).click();
  await expect(table.locator('[data-pay-days]').first()).toHaveText(String(before.days - 1));

  const made = await send('post', '/api/mgmt/pay/sheets', {});
  const sheet = await read<{ rows: { gross: number; lines: { k: string; sum: number }[] }[] }>(
    `/api/mgmt/pay/sheets/${made.id}`,
  );
  const line = (k: string) => sheet.rows[0]!.lines.find((l) => l.k === k)?.sum;
  expect(line('prem')).toBe(5_000 * SOM);
  expect(line('salary')).toBe(Math.round((30_000 * SOM * (before.days - 1)) / before.days));
});

test('(доработки 01.01.2027, К4, Т1–Т7) исправление выплаченного: лишнее не вычитается само, «Удержать» и отмена', async ({
  page,
  baseURL,
}) => {
  // Фирма, документ, выплата и исправление — через API и экран: дольше обычного теста.
  test.slow();
  const { send, read, terms, worker } = await firm(page, new URL(baseURL!).origin);
  const id = await worker('Переплатов Бакыт', 50_000);
  type Doc = { id: string; version: number; print: string };
  const doc = async (sheetId: string) => read<Doc>(`/api/mgmt/pay/sheets/${sheetId}`);
  const approve = async (sheetId: string) => {
    const { version, print } = await doc(sheetId);
    await send('post', `/api/mgmt/pay/sheets/${sheetId}/approve`, { version, print });
  };
  const sheet = await send('post', '/api/mgmt/pay/sheets', {});
  await approve(sheet.id);
  const list = await send('post', '/api/mgmt/pay/lists', { kind: 'pay', month: PREV });
  const l = await read<{ version: number; rows: { personId: string; amount: number }[] }>(
    `/api/mgmt/pay/lists/${list.id}`,
  );
  await send('post', `/api/mgmt/pay/lists/${list.id}/pay`, {
    version: l.version,
    account: 'cash',
    paidOn: today(),
    rows: l.rows.map((r) => ({ personId: r.personId, amount: r.amount })),
    requestKey: crypto.randomUUID(),
  });

  // «Исправить» — с причиной; до «Записать исправление» действует прежний расчёт.
  await page.goto('/app/ma/pay');
  await page.locator('[data-pay-open-doc]').click();
  await page.locator('[data-pay-fix]').click();
  const reason = page.getByRole('dialog', { name: /^Исправить начисление/ });
  await reason.locator('[data-pay-field="reason"]').fill('Оклад был меньше');
  await reason.locator('[data-pay-ok]').click();
  await expect(page.locator('[data-pay-sheet]')).toContainText('Оклад был меньше');
  await terms(id, 40_000, `${PREV}-01`);
  await approve(sheet.id);

  // Лишнее видно в «Как посчитано», но само из зарплаты не вычитается.
  await page.reload();
  await page.locator('[data-pay-over]').getByText('Переплатов Бакыт').first().click();
  await expect(page.locator('[data-pay-how]')).toContainText(sum('8 100 сом'));
  await page.keyboard.press('Escape');
  const next = await send('post', '/api/mgmt/pay/sheets', { month: NOW });
  await approve(next.id);
  const left = async () =>
    (await read<{ left: number }>(`/api/mgmt/pay/how?personId=${id}&month=${NOW}`)).left;
  const whole = await left();
  await send('post', '/api/mgmt/pay/withholdings', {
    personId: id,
    overpaidMonth: PREV,
    month: NOW,
    reason: 'error',
    amount: 5_000 * SOM,
    paidOn: today(),
    agreed: true,
    requestKey: crypto.randomUUID(),
  });
  expect(await left()).toBe(whole - 5_000 * SOM);

  // Ошибочное удержание отменяют кнопкой в «Как посчитано», пока месяц открыт.
  await page.reload();
  await sub(page, 'Начисление');
  await page
    .locator('[data-pay-grid]')
    .getByText(/^Начисление №/)
    .first()
    .click();
  await page.locator('[data-pay-sheet]').getByText('Переплатов Бакыт').click();
  await page.locator('[data-pay-hold-undo]').click();
  const cancelled = page.waitForResponse((r) => /\/withholdings\/[^/]+\/cancel$/.test(r.url()));
  await page
    .getByRole('dialog', { name: 'Отменить удержание?' })
    .getByRole('button', { name: 'Отменить удержание' })
    .click();
  expect((await cancelled).status()).toBe(200);
  await expect(page.locator('[data-pay-hold-undo]')).toHaveCount(0);
  expect(await left()).toBe(whole);

  // «Отчёты» → «Расчётный листок»: выгружается в Excel с этого же экрана.
  await page.goto('/app/ma/pay');
  await sub(page, 'Отчёты');
  await page.locator('[data-pay-reps]').getByText('Расчётный листок', { exact: true }).click();
  await expect(page.locator('[data-pay-slip]')).toContainText('Переплатов Бакыт');
  const file = page.waitForResponse((r) => r.url().includes('/reports/slip/export'));
  await page.locator('[data-pay-export]').click();
  expect((await file).status()).toBe(200);
});

test('(доработки 01.01.2027, П6, П7, К7) стажёр: принять на работу со своими условиями, увольнение считает по этот день', async ({
  page,
  baseURL,
}) => {
  test.slow();
  const { read, worker } = await firm(page, new URL(baseURL!).origin);
  const id = await worker('Стажёрова Нурай', 15_000, 'st');
  type Person = {
    term: { kind: string; methods: { salary?: { v: number } } };
    terms: unknown[];
    dismissal: { date: string } | null;
  };
  const person = () => read<Person>(`/api/mgmt/pay/people/${id}`);
  await page.goto('/app/ma/pay');
  await sub(page, 'Сотрудники');
  await page.getByText('Стажёрова Нурай').first().click();
  const card = page.locator(`[data-pay-person="${id}"]`);

  // «Принять на работу»: новые условия действуют с даты, прежние остаются в истории.
  await card.locator('[data-pay-act="hire"]').click();
  const hire = page.getByRole('dialog', { name: 'Принять на работу' });
  await hire.locator('[data-pay-field="salary"]').fill('40000');
  await hire.locator('[data-pay-ok]').click();
  await expect(hire).toBeHidden();
  await expect.poll(async () => (await person()).term.kind).toBe('td');
  const now = await person();
  expect([now.term.methods.salary?.v, now.terms.length]).toEqual([40_000 * SOM, 2]);

  // «Уволить»: последний рабочий день, условия больше не правятся.
  await card.locator('[data-pay-act="more"]').click();
  await page
    .getByRole('menuitem', { name: 'Уволить' })
    .or(page.getByRole('button', { name: 'Уволить' }))
    .first()
    .click();
  const fire = page.getByRole('dialog', { name: 'Уволить' });
  await fire.locator('[data-pay-field="date"]').fill(today());
  await fire.locator('[data-pay-ok]').click();
  await expect(fire).toBeHidden();
  await expect(card.locator('[data-pay-act="hire"], [data-pay-act="prem"]')).toHaveCount(0);
  expect((await person()).dismissal).toEqual({ date: today() });
});

test('(доработки 01.01.2027, П9, К5, Л5) ведомость частями: сняли человека, выплатили, потом остаток', async ({
  page,
  baseURL,
}) => {
  test.slow();
  const { send, read, worker } = await firm(page, new URL(baseURL!).origin);
  await worker('Первая Айжан', 30_000);
  await worker('Второй Бакыт', 40_000);
  const { id } = await send('post', '/api/mgmt/pay/sheets', {});
  const { version, print } = await read<{ version: number; print: string }>(
    `/api/mgmt/pay/sheets/${id}`,
  );
  await send('post', `/api/mgmt/pay/sheets/${id}/approve`, { version, print });
  const made = await send('post', '/api/mgmt/pay/lists', { kind: 'pay', month: PREV });

  await page.goto('/app/ma/pay');
  await sub(page, 'Выплаты');
  await page
    .locator('[data-pay-grid]')
    .getByText(/^Ведомость №/)
    .first()
    .click();
  const list = page.locator('[data-pay-list]');
  const pay = async () => {
    await page.locator('[data-pay-list-pay]').click();
    await page
      .getByRole('dialog', { name: /^Отметить выплату/ })
      .getByRole('button', { name: 'Выплатить' })
      .click();
  };
  const paid = async () =>
    (
      await read<{ rows: { name: string; out: unknown }[] }>(`/api/mgmt/pay/lists/${made.id}`)
    ).rows.flatMap((r) => (r.out ? [r.name] : []));
  const second = list.getByRole('checkbox', { name: 'Второй Бакыт' });
  await second.uncheck();
  await pay();
  // Список перечитан: у выплаченной строки флажка нет.
  await expect(list.getByRole('checkbox', { name: 'Первая Айжан' })).toHaveCount(0);
  const stage = async () => (await read<{ stage: string }>(`/api/mgmt/pay/sheets/${id}`)).stage;
  // Снятый остался в ведомости, а документ месяца выплачен частично.
  await expect.poll(stage).toBe('partial');
  expect(await paid()).toEqual(['Первая Айжан']);

  // Остаток — из той же ведомости, выплаченной строки уже не снять.
  await second.check();
  await pay();
  await expect(page.locator('[data-pay-list-pay]')).toHaveCount(0);
  await expect.poll(stage).toBe('paid');
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await sub(page, 'Начисление');
  await expect(page.locator('[data-pay-grid]')).toContainText('Выплачена');
  expect((await paid()).sort()).toEqual(['Второй Бакыт', 'Первая Айжан']);
});

test('(docs/deviations.md п. О-256) зарплату получает один: предупреждение под «Видеть деньги и отчёты фирмы» в настройке и в правах роли', async ({
  page,
  baseURL,
}) => {
  // Своя организация через `pnpm db:create-org`, настройка «Учёта» и две загрузки страниц.
  test.slow();
  const { read, worker } = await firm(page, new URL(baseURL!).origin);
  const name = 'Одинцов Бакыт';
  await worker(name, 40_000);
  const text = new RegExp(`Зарплата — один получатель: ${name}\\. Общая сумма есть в отчётах`);

  await page.goto('/app/org/policy');
  await page.locator('[data-ma-pol="wizard"]').click();
  await page.getByRole('button', { name: /^Шаг 5/ }).click();
  const step = page.getByRole('dialog', { name: 'Кто что видит' });
  const right = (id: string) => step.locator(`[data-ma-role-right="Бухгалтер|${id}"] input`);
  const note = step.locator('[data-ma-solo]');
  await expect(right('maView')).toBeVisible();
  await expect(note).toHaveCount(0);
  await right('maView').check();
  await expect(note).toHaveCount(1);
  await expect(note).toContainText(text);
  // Кто видит зарплату всех, знает её и так.
  await right('payView').check();
  await expect(note).toHaveCount(0);
  await right('payView').uncheck();
  await step.locator('[data-ma-wiz-later]').click();
  await expect(step).toBeHidden();

  const roles = await read<{ items: { id: string; name: string }[] }>('/api/roles?size=all');
  const id = roles.items.find((r) => r.name === 'Бухгалтер')!.id;
  await expect
    .poll(async () => (await read<{ permissions: string[] }>(`/api/roles/${id}`)).permissions)
    .toContain('maView');
  // Закрытое окно снимает свою запись истории «Назад»: уходить со страницы — после неё (№ 6).
  await expect
    .poll(() =>
      page.evaluate(
        () => (history.state as Record<string, unknown> | null)?.['__bhOverlay'] === true,
      ),
    )
    .toBe(false);
  await page.goto('/app/staff/roles');
  const row = page
    .locator('[data-grid] [data-id]')
    .filter({ has: page.getByText('Бухгалтер', { exact: true }) });
  await expect(row).toHaveCount(1);
  await row.locator('[data-row-menu]').click();
  await page.getByRole('menuitem', { name: 'Изменить', exact: true }).click();
  const form = page.locator('[data-role-form]');
  const group = form.locator('[data-permission-group="ma"]');
  const head = group.locator('button[aria-expanded]');
  await expect(head).toBeVisible();
  await stillElement(form);
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  await expect(group.locator('[data-ma-solo]')).toContainText(text);
  await group.locator('[data-permission="maView"]').getByRole('checkbox').uncheck();
  await expect(group.locator('[data-ma-solo]')).toHaveCount(0);
});
