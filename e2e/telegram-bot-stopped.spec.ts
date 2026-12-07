import { expect, test, type APIRequestContext } from '@playwright/test';
import {
  DEMO_PASSWORD,
  hire,
  linkTelegram,
  settledBox,
  signIn,
  uniqueChat,
  uniqueLogin,
  WEBHOOK_SECRET,
} from './helpers';

// «Бот остановлен» (ТЗ «Доработки 06.12.2026», П15; аудит Н-46; прототип v196): сотрудник заблокировал
// бота — в «Мой профиль» и карточке сотрудника «Бот остановлен», у владельца строка в колокольчике;
// нажал в боте «Запустить» — снова «Привязан». Правила (403 при отправке, очередь, история, повтор) —
// `packages/api/src/modules/telegram/bot-stopped.test.ts`, `packages/db/src/telegram/telegram-outbox.test.ts`.

const PASSWORD = 'Свой-пароль-e2e-1';

/** Telegram сообщает вебхуком, что человек остановил (`kicked`) или снова запустил (`member`) бота. */
function botMember(api: APIRequestContext, chat: number, status: 'kicked' | 'member') {
  const bot = { id: 1, is_bot: true, first_name: 'Бот' };
  return api.post('/api/telegram/webhook', {
    headers: { 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    data: {
      update_id: chat + 2,
      my_chat_member: {
        chat: { id: chat, type: 'private', first_name: 'Сквозной' },
        from: { id: chat, is_bot: false, first_name: 'Сквозной' },
        date: Math.floor(Date.now() / 1000),
        old_chat_member: { status: status === 'kicked' ? 'member' : 'kicked', user: bot },
        new_chat_member: { status, user: bot },
      },
    },
  });
}

/** «Запустить» в боте — Telegram присылает «/start» без токена. */
function pressRestart(api: APIRequestContext, chat: number) {
  return api.post('/api/telegram/webhook', {
    headers: { 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
    data: {
      update_id: chat + 3,
      message: {
        text: '/start',
        chat: { id: chat, type: 'private' },
        from: { username: `e2e_${chat}`, first_name: 'Сквозной' },
      },
    },
  });
}

interface BellRow {
  id: string;
  event: string;
  text: string;
  open: { kind: string; id: string } | null;
}

/** Строки колокольчика вошедшего пользователя, которые ведут в карточку сотрудника `employeeId`. */
async function bellAbout(api: APIRequestContext, employeeId: string): Promise<BellRow[]> {
  const found: BellRow[] = [];
  let before = '';
  for (let page = 0; page < 10; page++) {
    const res = await api.get(`/api/bell${before ? `?before=${before}` : ''}`, { maxRetries: 2 });
    expect(res.status()).toBe(200);
    const { items, more } = (await res.json()) as { items: BellRow[]; more: boolean };
    found.push(...items.filter((b) => b.open?.id === employeeId));
    if (!more || !items.length) break;
    before = items.at(-1)!.id;
  }
  return found;
}

test.describe('Исправления по аудиту 06.12. Этап 1: бот остановлен', () => {
  test('Этап 1. Сотрудник заблокировал бота: в «Мой профиль» и карточке — «Бот остановлен», у владельца строка в колокольчике; «Запустить» — снова «Привязан»', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const api = page.request;
    const origin = new URL(baseURL!).origin;
    const login = uniqueLogin('e2e-tgstop');
    const { employee, temporaryPassword } = await hire(api, origin, login);
    await signIn(api, origin, login, temporaryPassword);
    const changed = await api.post('/api/auth/password', {
      headers: { origin },
      data: { currentPassword: temporaryPassword, newPassword: PASSWORD },
    });
    expect(changed.status(), await changed.text()).toBe(200);
    const chat = uniqueChat();
    await linkTelegram(api, origin, chat);
    const telegram = async () =>
      (
        (await (await api.get('/api/auth/me', { maxRetries: 2 })).json()) as {
          telegram: Record<string, unknown>;
        }
      ).telegram;
    expect(await telegram()).not.toHaveProperty('stopped');

    expect((await botMember(api, chat, 'kicked')).status()).toBe(200);
    expect(await telegram()).toMatchObject({ stopped: true });

    // «Мой профиль» сотрудника.
    await page.goto('/app/home/today');
    if (isMobile) {
      await page.getByRole('button', { name: 'Меню' }).click();
      await page.getByRole('button', { name: /^Мой профиль/ }).click();
    } else {
      await page.getByRole('button', { name: 'Мой профиль' }).click();
    }
    const profile = page.getByRole('dialog', { name: 'Мой профиль' });
    await settledBox(profile);
    await expect(profile.locator('[data-telegram-stopped]')).toContainText(
      'Бот остановлен: напоминания не доходят',
    );
    await profile.getByRole('button', { name: 'Готово' }).click();
    await expect(profile).toBeHidden();

    // Владелец: карточка сотрудника на экране и строка колокольчика о нём.
    await page.goto('about:blank');
    await api.post('/api/auth/logout', { headers: { origin } });
    await signIn(api, origin, 'erkin', DEMO_PASSWORD);
    await page.goto(`/app/staff/list?employee=${employee.id}`);
    const card = page.getByRole('dialog', { name: 'Входов Сквозной Тестович' });
    await expect(card.locator('[data-telegram-stopped]')).toContainText(
      'Бот остановлен: напоминания не доходят',
    );
    // Строку ищем по ссылке на своего сотрудника — у erkin строк много от соседних тестов.
    await expect
      .poll(async () => (await bellAbout(api, employee.id)).map((b) => b.event))
      .toEqual(['bot_stopped']);
    expect((await bellAbout(api, employee.id))[0]!.text).toContain(
      'остановил бота Telegram: напоминания не доходят',
    );

    // Сотрудник нажал «Запустить» — снова привязан: в карточке отметки нет.
    expect((await pressRestart(api, chat)).status()).toBe(200);
    await page.goto('about:blank');
    await page.goto(`/app/staff/list?employee=${employee.id}`);
    await expect(card).toBeVisible();
    await expect(card).toContainText(`@e2e_${chat}`);
    await expect(card.locator('[data-telegram-stopped]')).toHaveCount(0);
    await page.goto('about:blank');
    await api.post('/api/auth/logout', { headers: { origin } });
  });

  test('Этап 1. Технические работы: вверху полоса «Идут технические работы…», после выпуска — как обычно (П19)', async ({
    page,
    baseURL,
  }) => {
    // Режим ставит владелец базы (`pnpm db:maintenance`), из сквозного теста — нельзя: ответы API этой
    // страницы получают заголовок режима, как во время выпуска. 503 на сохранение — тест API
    // (`packages/api/src/modules/telegram/bot-stopped.test.ts`).
    const origin = new URL(baseURL!).origin;
    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    const until = new Date(Date.now() + 20 * 60_000).toISOString();
    await page.route(/\/api\//, async (route) => {
      const real = await route.fetch();
      await route.fulfill({
        response: real,
        headers: { ...real.headers(), 'x-maintenance': until },
      });
    });
    await page.goto('/app/home/today');
    const bar = page.locator('[data-maintenance]');
    await expect(bar).toContainText('Идут технические работы');
    // Режим кончился — ответы без заголовка, полоса уходит.
    // Запросы, которые ещё идут через подмену, при уходе со страницы обрываются — их ошибки не нужны.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.goto('about:blank');
    await page.goto('/app/home/today');
    await expect(page.locator('[data-bell]')).toBeVisible();
    await expect(bar).toHaveCount(0);
  });
});
