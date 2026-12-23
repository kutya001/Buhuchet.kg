import { expect, test } from '@playwright/test';
import { ADMIN_PASSWORD } from './admin';
import { DEMO_PASSWORD, signIn } from './helpers';
import { pickDay, showYear } from './prod-calendar';
import { ownOrg } from './requests';

// Модуль «Производственный календарь» у организации (доработки 23.12.2026, П2; прототип v215
// modules/prod-cal.js): год по дням, сведения о дне, плашки, норма времени, «Список», переход с даты в
// верхней панели и «Сообщить о неточности». Правка дней и файл года — e2e/prod-calendar.shared.spec.ts.

test.describe('«Справочники» → «Производственный календарь»', () => {
  test('(П2) год по дням: плашки по приказу 2027 года, день с переносом срока, норма по кварталам, рабочие дни между датами, «Список» с окном дня', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    await signIn(page.request, new URL(baseURL!).origin, 'erkin', DEMO_PASSWORD);
    await page.goto('/app/dicts/cal');
    const cal = await showYear(page, 2027);
    await expect(cal.locator('[data-pcal-order]')).toContainText('№ 313 от 01.12.2026');
    // Числа приказа: 248 рабочих дней и 1 978 часов.
    await expect(cal.locator('[data-plate="pcal-work"]')).toContainText('248');
    await expect(cal.locator('[data-plate="pcal-hours"]')).toContainText(/1\s978/);
    await expect(cal.locator('[data-pcal-month]')).toHaveCount(12);

    const info = await pickDay(page, '2027-01-07');
    await expect(info).toContainText('Нерабочий праздничный день');
    await expect(info).toContainText('Срок, который попал на этот день, переносится на');
    // Править день организация не может.
    await expect(info.locator('[data-pcal-edit]')).toHaveCount(0);
    if (isMobile) {
      await page
        .getByRole('dialog', { name: 'День календаря' })
        .getByRole('button', { name: 'Закрыть' })
        .last()
        .click();
    }

    await expect(cal.locator('[data-pcal-stat]')).toContainText('Норма рабочего времени, 2027 год');
    const between = cal.locator('[data-pcal-between]');
    await between.getByLabel('С даты').fill('2027-01-04');
    await between.getByLabel('По дату').fill('2027-01-08');
    await expect(between.locator('[data-pcal-range-result]')).toContainText('Всего дней 5');
    await between.getByLabel('По дату').fill('2027-01-01');
    await expect(between).toContainText('Вторая дата раньше первой.');

    await cal
      .getByRole('radiogroup', { name: 'Вид календаря' })
      .or(cal.getByRole('group', { name: 'Вид календаря' }))
      .getByText('Список')
      .click();
    const row = cal.locator('[data-grid] [data-id="2027-03-21"]');
    await expect(row).toContainText('Нооруз');
    await row.getByText('Нооруз').first().click();
    const win = page.getByRole('dialog', { name: 'День календаря' });
    await expect(win).toContainText('Нооруз');
  });

  test('(П2) дата в верхней панели и кнопка в «≡» на телефоне открывают календарь на сегодня; в меню телефона тема меняется одним нажатием, меню остаётся открытым', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    await signIn(page.request, new URL(baseURL!).origin, 'erkin', DEMO_PASSWORD);
    await page.goto('/app/home/today');
    const today = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
    if (isMobile) {
      await page.getByRole('button', { name: 'Меню', exact: true }).click();
      const sheet = page.getByRole('dialog', { name: 'Меню' });
      await sheet.getByRole('button', { name: /^Тёмная тема/ }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(sheet.getByRole('button', { name: /^Светлая тема/ })).toBeVisible();
      await sheet.locator('[data-sheet-calendar]').click();
      await expect(sheet).toBeHidden();
    } else {
      await page.locator('header [data-clock]').click();
    }
    await expect(page).toHaveURL(/\/app\/dicts\/cal$/);
    await expect(page.locator(`[data-pcal-date="${today}"]`)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('(П2) «Сообщить о неточности»: день и «Как показано сейчас» подставлены, заявка приходит администратору с кнопкой «Исправить день» и закрывается «Решён»', async ({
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
      await page.goto('/app/dicts/cal');
      await showYear(page, 2027);
      const info = await pickDay(page, '2027-06-02');
      await info.locator('[data-pcal-report-day]').click();
      const form = page.getByRole('dialog', { name: 'Сообщить о неточности в календаре' });
      await expect(form.getByLabel('День', { exact: true })).toHaveValue('2027-06-02');
      await expect(form.getByLabel('Как показано сейчас')).toHaveValue('Рабочий день');
      const wrong = `Это выходной, ${org.owner}`;
      await form.getByLabel('Что неверно').fill(wrong);
      await form.getByRole('button', { name: 'Отправить запрос' }).click();
      await expect(form).toBeHidden();

      await page.goto('about:blank');
      await signIn(page.request, origin, org.admin, ADMIN_PASSWORD);
      await page.goto('/app/reqs/new');
      const row = page.locator('[data-rq-adm="new"] [data-grid] [data-id]').filter({
        hasText: wrong,
      });
      await expect(row).toHaveCount(1);
      await row.click();
      const card = page.getByRole('dialog', { name: new RegExp(wrong) });
      await card.locator('[data-rq-take]').click();
      await card.locator('[data-rq-fix-day]').click();
      const edit = page.getByRole('dialog', { name: 'Изменить день календаря' });
      await expect(edit.getByLabel('Дата')).toHaveValue('2027-06-02');
      await edit.getByRole('button', { name: 'Отмена' }).click();
      await expect(edit).toBeHidden();
      // «Добавить» в справочник у неточности календаря нет: она закрывается «Решён».
      await expect(card.locator('[data-rq-add]')).toHaveCount(0);
      await expect(card.locator('[data-rq-done]')).toHaveText('Решён');
    } finally {
      await admin.dispose();
    }
  });
});
