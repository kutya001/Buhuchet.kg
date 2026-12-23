import { expect, test } from '@playwright/test';
import { pdfOf } from '../apps/web/src/prod-cal/pdf-fixture';
import { platformAdmin } from './admin';
import { calendarState, freeWeekday, orderText, pickDay, putDay, showYear } from './prod-calendar';

// Админка → «Производственный календарь» (доработки 23.12.2026, П2; прототип v215
// admin/prod-cal-admin.js): «Изменить день» и «Загрузить файл года» с откатом. Календарь общий для всей
// платформы, поэтому файл — *.shared.spec.ts: свой день возвращается, загрузка откатывается.

test.describe('Админка: «Производственный календарь»', () => {
  test('(П2; проверка задачи #92) «Изменить день»: отказы под полями, перенос выходного виден в сведениях, «Списке» и истории, «Сделать обычным днём» возвращает; копирование на следующий год', async ({
    page,
    baseURL,
  }, testInfo) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    const year = Number((await calendarState(page.request)).today.slice(0, 4));
    const next = year + 1;
    const date = await freeWeekday(page.request, `${next}-06-01`);
    const ru = `${date.slice(8)}.${date.slice(5, 7)}.${date.slice(0, 4)}`;
    const name = `Проверка ${testInfo.project.name}`;
    const toast = (text: string) => page.getByRole('status').filter({ hasText: text });
    try {
      await page.goto('/app/pdicts/calendar');
      const cal = await showYear(page, next);
      await (await pickDay(page, date)).locator('[data-pcal-edit]').click();
      const dialog = page.getByRole('dialog', { name: 'Изменить день календаря' });
      await expect(dialog).toContainText('Сейчас: Рабочий день');
      const save = dialog.getByRole('button', { name: 'Сохранить' });
      await dialog.getByLabel('Вид дня').selectOption('work');
      await save.click();
      await expect(dialog).toContainText('«Рабочая суббота» — только у субботы');
      await dialog.getByLabel('Вид дня').selectOption('mov');
      await save.click();
      await expect(dialog).toContainText('Введите название');
      await dialog.getByLabel('Название').fill(name);
      await save.click();
      await expect(dialog).toBeHidden();
      await expect(toast('Календарь обновлён')).toBeVisible();
      await expect(cal.locator(`[data-pcal-date="${date}"]`)).toHaveAttribute(
        'title',
        new RegExp(name),
      );

      const history = page.locator('[data-pdicts-history]');
      await expect(history).toContainText(
        `Календарь: ${ru} — было: Рабочий день, стало: Перенесённый выходной «Перенос: ${name}»`,
      );
      await putDay(page.request, origin, date, 'std');
      await page.reload();
      await showYear(page, next);
      await expect(await pickDay(page, date)).toContainText('Рабочий день');
      await expect(history).toContainText(
        `Календарь: ${ru} — было: Перенесённый выходной «Перенос: ${name}», стало: Рабочий день`,
      );

      // На телефоне «+ Добавить» прячется при прокрутке вниз — страница открывается заново.
      await page.goto('/app/pdicts/calendar');
      await page.getByRole('button', { name: 'Добавить', exact: true }).click();
      await page.getByRole('menuitem', { name: /копированием/ }).click();
      const copy = page.getByRole('dialog', {
        name: `Создать календарь ${next} года копированием`,
      });
      await expect(copy).toContainText(`Праздники «Каждый год» уже есть в ${next} году`);
      // Кнопка внизу окна: «Отмена», а если копировать нечего — «Закрыть» (у крестика нет текста).
      await copy.getByText(/^(Отмена|Закрыть)$/).click();
      await expect(copy).toBeHidden();
    } finally {
      await putDay(page.request, origin, date, 'std');
    }
  });

  test('(П2) «Загрузить файл года»: не приказ — понятный отказ; PDF приказа — сравнение с календарём и загрузка; откат в «Загрузках» возвращает правку дня', async ({
    page,
    baseURL,
  }, testInfo) => {
    const origin = new URL(baseURL!).origin;
    await platformAdmin(page.request, origin);
    const date = await freeWeekday(page.request, '2027-08-03');
    const name = `Проверка файла ${testInfo.project.name}`;
    const marked = async () =>
      (await calendarState(page.request)).entries.some((x) => x.day === date);
    let loadId = '';
    try {
      // Правка дня, которую файл года заменит.
      await putDay(page.request, origin, date, 'mov', name);
      await page.goto('/app/pdicts/calendar');
      await page.locator('[data-pcal-load]').click();
      const pick = page.getByRole('dialog', { name: 'Загрузить файл года' });
      const input = pick.locator('[data-pcal-file-input]');
      const pdf = (text: string) => ({
        name: `${name}.pdf`,
        mimeType: 'application/pdf',
        buffer: pdfOf(text.split('\n')),
      });
      await input.setInputFiles({ ...pdf(''), buffer: Buffer.from('просто текст') });
      await expect(pick.getByRole('alert')).toHaveText(
        'Это не PDF. Нужен файл приказа в формате PDF.',
      );
      await input.setInputFiles(pdf(orderText(2027)));
      const preview = page.getByRole('dialog', { name: 'Календарь на 2027 год' });
      await expect(preview).toContainText('Приказ № 313 от 01.12.2026');
      await expect(preview).toContainText('Что изменится: 1');
      await expect(preview).toContainText('Перенесённый выходной → Рабочий день');
      await preview.getByRole('button', { name: 'Загрузить 2027 год' }).click();
      await expect(preview).toBeHidden();
      await expect(
        page.getByRole('status').filter({ hasText: 'Календарь 2027 года загружен' }),
      ).toBeVisible();
      expect(await marked()).toBe(false);

      const loads = (await (
        await page.request.get('/api/admin/platform-dict-loads?sort=at.desc&size=all')
      ).json()) as { items: { id: string; dict: string }[] };
      loadId = loads.items.find((x) => x.dict === 'calendar')?.id ?? '';
      expect(loadId).not.toBe('');
      const back = await page.request.post(`/api/admin/platform-dict-loads/${loadId}/rollback`, {
        headers: { origin },
      });
      expect(back.status(), await back.text()).toBe(200);
      loadId = '';
      expect(await marked()).toBe(true);
    } finally {
      if (loadId)
        await page.request.post(`/api/admin/platform-dict-loads/${loadId}/rollback`, {
          headers: { origin },
        });
      await putDay(page.request, origin, date, 'std');
    }
  });
});
