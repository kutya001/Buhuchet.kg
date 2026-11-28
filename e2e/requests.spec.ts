import { expect, test, type Page } from '@playwright/test';
import { ADMIN_PASSWORD } from './admin';
import { closeWindow, signIn, uniqueLogin } from './helpers';
import { ownOrg } from './requests';

// Запросы администратору платформы (доработки 28.11.2026: запросы пользователей, этап 2, П13–П15;
// прототип v169 modules/requests.js) через настоящий сайт: своя организация теста (демо-организация
// запросы не отправляет), свой администратор платформы. Цепочка окон: «Написать администратору» →
// форма → уведомление «Запрос № … отправлен» с «Открыть» → карточка; ответ администратора — число у
// кнопки и «Мои запросы»; ответ автора — в карточке Админки; «Решён» — строкой колокольчика. Права, изоляция организаций,
// «Заметки», пределы и разметка — тесты packages/api/src/modules/requests/requests.test.ts.

/** Кнопка «Написать администратору» → пункт меню. */
async function menu(page: Page, item: string | RegExp) {
  await page.locator('[data-rq-button]').click();
  await page
    .getByRole('menu', { name: 'Написать администратору' })
    .getByRole('menuitem', { name: item })
    .click();
}

const toast = (page: Page, text: string | RegExp) =>
  page.getByRole('status').filter({ hasText: text });

test.describe('Доработки 28.11.2026: запросы администратору платформы', () => {
  test('(блоки 2, 4–6) вопрос: форма, «Запрос № … отправлен» с «Открыть», ответ администратора — число у кнопки и «Мои запросы», ответ автора — в карточке Админки, «Решён» из колокольчика', async ({
    page,
    baseURL,
    playwright,
  }) => {
    // Своя организация, свой администратор платформы и смена входа — дольше обычного.
    test.slow();
    const origin = new URL(baseURL!).origin;
    const admin = await playwright.request.newContext({ baseURL });
    try {
      const org = await ownOrg(admin, page.request, origin);
      const topic = `Уточнённый отчёт ${uniqueLogin('t')}`;

      // Форма «Задать вопрос»: пустые поля — ошибки под полями, «Где» — экран, откуда пришёл.
      await page.goto('/app/reports/all');
      await menu(page, 'Задать вопрос');
      const form = page.getByRole('dialog', { name: 'Задать вопрос' });
      await expect(form).toContainText('Отчеты для сдачи');
      await form.getByRole('button', { name: 'Отправить запрос' }).click();
      await expect(form).toContainText('Напишите тему');
      await form.getByLabel('Тема').fill(topic);
      await form.getByLabel('Вопрос').fill('Как сдать уточнённый отчёт <b>за октябрь</b>?');
      await form.getByRole('button', { name: 'Отправить запрос' }).click();
      await expect(form).toBeHidden();
      const sent = toast(page, /Запрос № \d+ отправлен/);
      await expect(sent).toBeVisible();
      const no = /№ (\d+)/.exec((await sent.textContent()) ?? '')?.[1];
      expect(no).toBeTruthy();

      // «Открыть» в уведомлении — карточка: шаги, «Что отправлено» (текст как есть), «Где».
      await sent.getByRole('button', { name: 'Открыть' }).click();
      const card = page.getByRole('dialog', { name: `№ ${no} · ${topic}` });
      await expect(card.locator('[data-rq-step="new"][data-cur]')).toBeVisible();
      await expect(card).toContainText('Как сдать уточнённый отчёт <b>за октябрь</b>?');
      await expect(card.locator('[data-rq-where]')).toContainText('Отчеты для сдачи');
      await expect(card.locator('[data-rq-withdraw]')).toBeVisible();
      await closeWindow(card);

      // Администратор отвечает (API — только чтобы не менять вход в середине).
      const mine = (await (await page.request.get('/api/requests')).json()) as {
        items: { id: string; no: number }[];
      };
      const id = mine.items.find((x) => String(x.no) === no)!.id;
      const answer = `Пришлите номер отчёта ${uniqueLogin('a')}`;
      const said = await admin.post(`/api/admin/requests/${id}/say`, {
        headers: { origin },
        data: { kind: 'ask', text: answer },
      });
      expect(said.status(), await said.text()).toBe(200);

      // Число непрочитанных у кнопки, «Мои запросы · 1», плашка «Ждут моего ответа».
      await page.reload();
      await expect(page.locator('[data-rq-button] [data-rq-count]')).toHaveText('1');
      await menu(page, 'Мои запросы · 1');
      const list = page.getByRole('dialog', { name: 'Мои запросы' });
      await list.locator('[data-rq-plate="wait"]').click();
      await expect(list.locator('[data-rq-plate="wait"]')).toHaveAttribute('aria-pressed', 'true');
      const rowOf = list.locator(`[data-grid] [data-id="${id}"]`);
      await expect(rowOf).toContainText('Ждёт вашего ответа');
      await rowOf.click();
      const again = page.getByRole('dialog', { name: `№ ${no} · ${topic}` });
      await expect(again.locator('[data-rq-msg="ask"]')).toContainText(answer);
      await again.getByLabel('Написать').fill('Номер отчёта — 123');
      await again.locator('[data-rq-send]').click();
      await expect(toast(page, 'Сообщение отправлено')).toBeVisible();
      await expect(again.locator('[data-rq-msg="msg"]').last()).toContainText('Номер отчёта — 123');
      await closeWindow(again);
      await expect(page.locator('[data-rq-button] [data-rq-count]')).toHaveCount(0);
      await list.getByRole('button', { name: 'Готово' }).click();
      await expect(list).toBeHidden();

      // Админка: карточка по ссылке `?rq=` (как из Telegram), ответ автора, «Решён».
      await page.goto('about:blank');
      await signIn(page.request, origin, org.admin, ADMIN_PASSWORD);
      await page.goto(`/app/reqs/all?rq=${id}`);
      const adm = page.getByRole('dialog', { name: `№ ${no} · ${topic}` });
      await expect(adm).toContainText('Номер отчёта — 123');
      await expect(adm).toContainText(`ОсОО «${org.owner}»`);
      await expect(page).not.toHaveURL(/rq=/);
      await adm.locator('[data-rq-note]').scrollIntoViewIfNeeded();
      await adm.getByLabel('Ответ автору').fill('Видно только администраторам');
      await adm.locator('[data-rq-note]').click();
      await expect(toast(page, 'Заметка сохранена')).toBeVisible();
      await expect(adm.locator('[data-rq-msg="note"]')).toContainText(
        'Видно только администраторам',
      );
      await adm.locator('[data-rq-done]').click();
      const done = page.getByRole('dialog', { name: 'Запрос решён' });
      await done.getByRole('button', { name: 'Отметить решённым' }).click();
      await expect(done).toBeHidden();
      await expect(toast(page, `Запрос № ${no}: Решён`)).toBeVisible();
      await expect(adm.locator('[data-rq-step="solved"][data-cur]')).toBeVisible();
      await closeWindow(adm);

      // Автор: строка колокольчика «Запрос № … решён» открывает карточку — «Решён», а заметки нет.
      await page.goto('about:blank');
      await signIn(page.request, origin, org.owner, org.password);
      await page.goto('/app/home/today');
      await page.locator('[data-bell]').click();
      await page
        .locator('[data-bell-panel] [data-bell-row]')
        .filter({ hasText: `Запрос № ${no} решён` })
        .click();
      const last = page.getByRole('dialog', { name: `№ ${no} · ${topic}` });
      await expect(last.locator('[data-rq-step="solved"][data-cur]')).toBeVisible();
      await expect(last).not.toContainText('Видно только администраторам');
      await expect(last.getByLabel('Написать')).toHaveAttribute(
        'placeholder',
        'Ответ вернёт запрос в «В работе»',
      );
    } finally {
      await admin.dispose();
    }
  });

  test('(блок 3, блок 6) «Попросить добавить» из окна справочника: форма со справочником окна; в Админке — «Справочники платформы» → «Запросы» ведут на новые запросы на добавление, «Отклонить» — с причиной', async ({
    page,
    baseURL,
    playwright,
  }) => {
    // Своя организация, свой администратор платформы и смена входа — дольше обычного.
    test.slow();
    const origin = new URL(baseURL!).origin;
    const admin = await playwright.request.newContext({ baseURL });
    try {
      const org = await ownOrg(admin, page.request, origin);
      const name = `Банк ${uniqueLogin('b')}`;

      await page.goto('/app/dicts/platform');
      await page.locator('[data-dict-tile="banks"]').click();
      const win = page.getByRole('dialog', { name: 'Банки', exact: true });
      await win.locator('[data-dict-ask]').click();
      await expect(win).toBeHidden();
      const form = page.getByRole('dialog', { name: 'Попросить добавить' });
      await expect(form.getByLabel('Справочник')).toHaveValue('bank');
      await form.getByLabel('Название').fill(name);
      await form.getByRole('button', { name: 'Отправить запрос' }).click();
      await expect(form).toBeHidden();
      await expect(toast(page, /Запрос № \d+ отправлен/)).toBeVisible();

      await page.goto('about:blank');
      await signIn(page.request, origin, org.admin, ADMIN_PASSWORD);
      await page.goto('/app/pdicts/requests');
      await page.locator('[data-pdicts-rq-link]').click();
      await expect(page).toHaveURL(/\/app\/reqs\/new/);
      const screen = page.locator('[data-rq-adm="new"]');
      const row = screen.locator('[data-grid] [data-id]').filter({ hasText: name });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText('Добавить в справочник');
      await row.click();
      const card = page.getByRole('dialog', { name: new RegExp(`· ${name}$`) });
      await expect(card).toContainText('Банковские провайдеры');
      await card.locator('[data-rq-take]').click();
      await expect(card.locator('[data-rq-step="in_work"][data-cur]')).toBeVisible();
      await card.locator('[data-rq-reject]').click();
      const reject = page.getByRole('dialog', { name: 'Отклонить запрос' });
      await reject.getByRole('button', { name: 'Отклонить' }).click();
      await expect(reject).toContainText('Напишите, почему запрос отклонён');
      await reject.getByLabel('Причина').fill('Такой банк уже есть под другим названием');
      await reject.getByRole('button', { name: 'Отклонить' }).click();
      await expect(reject).toBeHidden();
      await expect(card).toContainText('Отклонён');
      await expect(card).toContainText('Такой банк уже есть под другим названием');
      await expect(card.locator('[data-rq-reject]')).toHaveCount(0);
    } finally {
      await admin.dispose();
    }
  });
});
