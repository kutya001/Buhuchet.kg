import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { E2E_SUBSCRIPTION, ownerPassword, platformAdmin, uniqueInn } from './admin';
import { connectClaude } from './claude';
import { dictionary, uniqueWord } from './dash';
import {
  botMessages,
  linkTelegram,
  signIn,
  stillElement,
  uniqueChat,
  uniqueLogin,
} from './helpers';

// ИИ администратора платформы (версия 224, П6, приёмка 11–15). Доступы ИИ общие на платформу, поэтому файл —
// *.shared: «Правку статей», «Витрину данных» и «Рассылку» тест открывает и закрывает за собой. Статья, шаблон,
// организация и чат — свои. Рассылка — только своей организации: «всем» дошла бы до чатов других тестов.
// Через ИИ — не больше трёх рассылок в сутки на платформу: ПК и телефон тратят две, поэтому в чате и на сайте
// отправка не повторяется (окно чата проверяет `admin-tools.test.ts`).

const CRON_SECRET = process.env.CRON_SECRET ?? 'local-cron-secret-change-me';
const POLL = { timeout: 120_000, intervals: [2_000, 5_000, 10_000] };

const button = (name: string) => ({ name, exact: true });

async function access(api: APIRequestContext, origin: string, section: string, v: boolean) {
  const { version } = (await (
    await api.get('/api/admin/ai/summary', { maxRetries: 2 })
  ).json()) as { version: number };
  const res = await api.patch('/api/admin/ai/settings', {
    headers: { origin },
    data: { version, set: { k: 'access', section, what: 'w', v } },
  });
  expect(res.status(), await res.text()).toBe(200);
}

const idOf = (answer: string) => /[?&]ai=([0-9a-f-]{36})/.exec(answer)![1]!;

/** Окно предложения: открывается со вкладки «Доступы», как у всех предложений администратора. */
async function openProposal(page: Page, id: string, title: string) {
  await page.goto('/app/ai/acc');
  await page.locator(`[data-ai-wait="${id}"]`).click();
  const dialog = page.getByRole('dialog', { name: title });
  await expect(dialog).toBeVisible();
  await stillElement(dialog);
  return dialog;
}

test('(версия 224, П6) доступы ИИ администратора: «Рассылка» и «Правка статей» сначала закрыты; шаблон Витрины одобрен в чате и лёг черновиком', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow(); // свой администратор и вход Claude
  const origin = new URL(baseURL!).origin;
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  await platformAdmin(page.request, origin);
  try {
    const tx = await dictionary(page.request);
    const claude = await connectClaude(page.request, outside, origin);
    const code = uniqueLogin('ai')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
    const template = {
      name: uniqueWord('Шаблон от ИИ'),
      code,
      module: 'cps',
      query: 'select c.name as cp from contractors c order by c.name',
    };
    const refusal = await claude.ask('admin_propose_mailing', { to: 'all', text: 'Текст' }, true);
    expect(refusal).toContain(tx['ai.adm.cast']!);

    await page.goto('/app/ai/acc');
    const row = (id: string) => page.locator(`[data-ai-section="${id}"]`);
    // У «Рассылки» и «Правки статей» один переключатель: читать там нечего.
    for (const id of ['cast', 'arts']) {
      await expect(row(id).getByRole('switch')).toHaveCount(1);
      await expect(row(id).getByRole('switch')).not.toBeChecked();
    }
    const write = row('dm').getByRole('switch').last();
    await expect(write).not.toBeChecked();
    await write.click();
    await expect(write).toBeChecked();

    const win = await claude.window('admin_propose_template', template);
    expect(win.message).toContain(template.query);
    await win.approve(win.lines.map((l) => l.const));
    const found = (await (
      await page.request.get(`/api/admin/dm/templates?q=${code}`, { maxRetries: 2 })
    ).json()) as { items: { name: string; state: string }[] };
    expect(found.items).toMatchObject([{ name: template.name, state: 'draft' }]);
  } finally {
    await access(page.request, origin, 'dm', false);
    await outside.dispose();
  }
});

test('(версия 224, П6) правка статьи: до «Принять» текст прежний, «Готовый вид статьи» показывает новый; «Вернуть прежний текст» возвращает', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow(); // свой администратор и вход Claude
  const origin = new URL(baseURL!).origin;
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  await platformAdmin(page.request, origin);
  const tx = await dictionary(page.request);
  const [title, was, now] = ['Статья', 'Прежний абзац', 'Новый абзац'].map(uniqueWord) as [
    string,
    string,
    string,
  ];
  const created = await page.request.post('/api/admin/kb/arts', {
    headers: { origin },
    data: {
      sec: 'Модули',
      t: title,
      mod: '',
      perm: '',
      aud: 'adm',
      active: true,
      html: `<p>${was}</p>`,
    },
  });
  expect(created.status(), await created.text()).toBe(200);
  const { id: article } = (await created.json()) as { id: string };
  const stored = async () => {
    const res = await page.request.get(`/api/admin/kb/arts/${article}`, { maxRetries: 2 });
    return (await res.json()) as { html: string; version: number };
  };
  try {
    await access(page.request, origin, 'arts', true);
    const claude = await connectClaude(page.request, outside, origin);
    const answer = await claude.ask('admin_propose_article_edit', {
      id: article,
      edits: [{ was: `<p>${was}</p>`, to: `<p>${now}</p>` }],
    });
    expect((await stored()).html).toContain(was);

    const dialog = await openProposal(page, idOf(answer), tx['ai.prop.window']!);
    await expect(dialog).toContainText(was);
    await expect(dialog).toContainText(now);
    await dialog.locator('[data-ai-preview]').click();
    const ready = page.getByRole('dialog', { name: title });
    await expect(ready).toContainText(now);
    await expect(ready).not.toContainText(was);
    await stillElement(ready);
    await page.keyboard.press('Escape');
    await expect(ready).toHaveCount(0);

    await dialog.locator('[data-ai-accept]').click();
    await expect(dialog.locator('[data-ai-proposal]')).toHaveAttribute('data-state', 'done');
    expect((await stored()).html).toContain(now);
    await dialog.locator('[data-ai-restore]').click();
    const sure = page.getByRole('dialog', { name: tx['ai.art.back_ask']! });
    await stillElement(sure);
    await sure.getByRole('button', button(tx['ai.art.back_ok']!)).click();
    await expect(page.getByText(tx['ai.art.back_done']!)).toBeVisible();
    await expect(dialog.locator('[data-ai-restore]')).toHaveCount(0);
    expect((await stored()).html).toBe(`<p>${was}</p>`);
  } finally {
    await access(page.request, origin, 'arts', false);
    const { version } = await stored();
    await page.request.post(`/api/admin/kb/arts/${article}/active`, {
      headers: { origin },
      data: { active: false, version },
    });
    await outside.dispose();
  }
});

test('(версия 226, П6) правка опубликованного шаблона: «Принять» на сайте меняет его сразу, «Вернуть прежний шаблон» возвращает', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow(); // свой администратор и вход Claude
  const origin = new URL(baseURL!).origin;
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  await platformAdmin(page.request, origin);
  const tx = await dictionary(page.request);
  const [was, now] = ['Шаблон прежний', 'Шаблон новый'].map(uniqueWord) as [string, string];
  const code = uniqueLogin('live')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  // Место запуска «Витрины» заняли другие тесты — 429 и ничего не сохранено: спрашиваем снова.
  let created!: APIResponse;
  await expect
    .poll(
      async () => {
        created = await page.request.post('/api/admin/dm/templates', {
          headers: { origin },
          data: {
            name: was,
            code,
            description: null,
            // Видит только администратор платформы: чужие организации шаблон не получают.
            audience: 'admin',
            module: null,
            needPermission: null,
            access: 'all',
            orgIds: [],
            query: 'select 1 as n',
            params: [],
            columns: [{ code: 'n', name: 'Число', type: 'num', total: false }],
            publish: true,
            checkOrgId: null,
          },
        });
        return created.status();
      },
      { timeout: 30_000 },
    )
    .not.toBe(429);
  expect(created.status(), await created.text()).toBe(201);
  const { id: template } = (await created.json()) as { id: string };
  const stored = async () => {
    const res = await page.request.get(`/api/admin/dm/templates/${template}`, { maxRetries: 2 });
    return (await res.json()) as { name: string; state: string; version: number };
  };
  try {
    await access(page.request, origin, 'dm', true);
    const claude = await connectClaude(page.request, outside, origin);
    const answer = await claude.ask('admin_propose_template', { id: template, name: now });
    expect((await stored()).name).toBe(was);

    const dialog = await openProposal(page, idOf(answer), tx['ai.prop.window']!);
    await expect(dialog).toContainText(tx['ai.dm.live_hint']!);
    await dialog.locator('[data-ai-accept]').click();
    await expect(dialog.locator('[data-ai-proposal]')).toHaveAttribute('data-state', 'done');
    expect(await stored()).toMatchObject({ name: now, state: 'published' });
    const back = dialog.locator('[data-ai-restore]');
    await expect(back).toHaveText(tx['ai.dm.back']!);
    await back.click();
    const sure = page.getByRole('dialog', { name: tx['ai.dm.back_ask']! });
    await stillElement(sure);
    await sure.getByRole('button', button(tx['ai.art.back_ok']!)).click();
    await expect(page.getByText(tx['ai.dm.back_done']!)).toBeVisible();
    await expect(back).toHaveCount(0);
    expect(await stored()).toMatchObject({ name: was, state: 'published' });
  } finally {
    await access(page.request, origin, 'dm', false);
    await outside.dispose();
  }
});

test('(версия 224, П6) рассылка от ИИ: «Добавить картинку в «Рассылке»» заполняет поля, отправка закрывает предложение и доходит в Telegram один раз', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.setTimeout(300_000); // своя организация, привязка Telegram и очередь по расписанию
  const origin = new URL(baseURL!).origin;
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  const owner = await playwright.request.newContext({ baseURL: baseURL! });
  await platformAdmin(page.request, origin);
  const tx = await dictionary(page.request);
  try {
    const ownerLogin = uniqueLogin('e2e-cast');
    const temporary = ownerPassword();
    const created = await page.request.post('/api/admin/organizations', {
      headers: { origin },
      data: {
        name: `ОсОО «${ownerLogin}»`,
        inn: uniqueInn(),
        ownerFullName: 'Рассылкина Сквозная',
        ownerLogin,
        temporaryPassword: temporary,
        subscription: E2E_SUBSCRIPTION,
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const org = ((await created.json()) as { organization: { id: string } }).organization.id;
    await signIn(owner, origin, ownerLogin, temporary);
    const changed = await owner.post('/api/auth/password', {
      headers: { origin },
      data: { currentPassword: temporary, newPassword: ownerPassword() },
    });
    expect(changed.status(), await changed.text()).toBe(200);
    const chat = uniqueChat();
    await linkTelegram(owner, origin, chat);

    await access(page.request, origin, 'cast', true);
    const claude = await connectClaude(page.request, outside, origin);

    // Карточка в чате: текст и число получателей видны до нажатия. Отправку карточкой проверяет тест API:
    // рассылок через ИИ — три в сутки на всю платформу.
    const declined = uniqueWord('Отклонённое объявление');
    const { frame, reopen } = await claude.card(page, 'admin_propose_mailing', {
      to: org,
      title: '',
      text: declined,
    });
    const inCard = (key: string) => frame.getByRole('button', { name: tx[key]!, exact: true });
    await expect(inCard('ai.chat.card_yes')).toBeEnabled();
    await expect(frame.locator('body')).toContainText(declined);
    await expect(frame.locator('body')).toContainText(tx['ai.cast.win_count']!.replace('{n}', '1'));
    await inCard('ai.chat.card_no').click();
    await expect(inCard('ai.chat.card_no')).toBeHidden();
    await reopen();
    await expect(frame.getByRole('status')).toHaveText(tx['ai.prop.over']!);

    const text = uniqueWord('Сдайте отчёты до пятницы');
    const id = idOf(await claude.ask('admin_propose_mailing', { to: org, title: '', text }));

    const dialog = await openProposal(page, id, tx['ai.prop.window']!);
    await expect(dialog).toContainText(text);
    await dialog.locator('[data-ai-cast]').click();
    await expect(page).toHaveURL(/\/app\/tg\/cast$/);
    await expect(page.locator('[data-tg-cast-text]')).toHaveValue(text);
    await expect(page.locator('[data-tg-cast-to]')).toHaveValue(org);
    await page.locator('[data-tg-cast-go]').click();
    const confirm = page.getByRole('dialog', { name: tx['tgadm.cast.confirm.title']! });
    await stillElement(confirm);
    await confirm.getByRole('button', button(tx['tgadm.cast.go']!)).click();
    await expect(page.locator('[data-tg-cast-text]')).toHaveValue('');
    const state = (await (
      await page.request.get(`/api/ai/proposals/${id}`, { maxRetries: 2 })
    ).json()) as { state: string };
    expect(state.state).toBe('done');
    const delivered = async () => {
      const tick = await page.request.post('/api/cron/tick', {
        headers: { authorization: `Bearer ${CRON_SECRET}` },
      });
      expect(tick.status(), await tick.text()).toBe(200);
      const messages = await botMessages(page.request, chat);
      expect(messages.filter((m) => m.includes(declined))).toEqual([]);
      return messages.filter((m) => m === text);
    };
    await expect.poll(delivered, POLL).toHaveLength(1);
    expect(await delivered()).toHaveLength(1);

    // Журнал Telegram глазами ИИ: текст сообщения виден.
    const log = await claude.ask('admin_telegram_log', { org, days: '7' });
    expect(log).toContain(text);
  } finally {
    await access(page.request, origin, 'cast', false);
    await owner.dispose();
    await outside.dispose();
  }
});
