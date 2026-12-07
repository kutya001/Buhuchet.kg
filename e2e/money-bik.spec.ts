import { expect, test } from '@playwright/test';
import { newOrgOwner, settledBox } from './helpers';

// Аудит 06.12.2026, этап 3, поток С, Н-73 (прототип v107–v108 core/bik.js, modules/org.js orgAccDlg):
// справочник «БИК банков» в счёте организации — БИК первым полем с поиском, банк определяется сам и не
// меняется руками, закрытый БИК не сохраняется, БИК не из справочника — с банком, выбранным вручную,
// «Счёт, похоже, другого банка», в карточке — отметка «БИК не из справочника». Своя организация на каждый запуск: счета демо-организации не трогаем.
// Правила проверки и поиска сверены с прототипом тестом домена (`packages/domain/src/money/bik.test.ts`),
// отказы сервера — тестом API (`packages/api/src/modules/money/requisites.test.ts`).

test.describe('Аудит 06.12, Н-73: БИК банков в счёте организации', () => {
  test('БИК подставляет банк и филиал; закрытый — «БИК закрыт»; не из справочника — банк вручную; счёт другого банка — предупреждение', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    await newOrgOwner(page.request, origin);

    await page.goto('/app/org/main');
    await page.getByRole('button', { name: 'Добавить счёт' }).click();
    const dialog = page.getByRole('dialog', { name: 'Счёт организации' });
    await settledBox(dialog);
    const bik = dialog.getByRole('combobox', { name: 'БИК' });
    // По роли и имени: getByLabel на телефоне поле банка не находил (docker-e2e PR #423, mobile).
    const bank = dialog.getByRole('combobox', { name: 'Банк', exact: true });

    // Пока БИК не введён — банк определится по нему и выбрать его нельзя.
    await expect(bank).toBeDisabled();
    await expect(bank.locator('option:checked')).toHaveText('— определится по БИК —');

    // Закрытый БИК: строка справочника со статусом и ошибка при сохранении.
    await bik.fill('103003');
    await expect(dialog.locator('[data-bik-info]')).toContainText('Закрыт');
    await dialog.getByLabel('Расчётный счёт').fill('1031820000884107');
    await dialog.getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(dialog.getByText('БИК закрыт', { exact: true })).toBeVisible();

    // БИК не из справочника: предупреждение, банк выбирается вручную.
    await bik.fill('999999');
    await expect(dialog.locator('[data-bik-warn]')).toContainText(
      'БИК не найден в справочнике НБКР',
    );
    await expect(bank).toBeEnabled();
    await expect(bank.locator('option:checked')).toHaveText('— выберите банк —');

    // Шесть цифр руками: банк — провайдер этого БИК, выбрать другой нельзя.
    await bik.fill('124001');
    await expect(bank).toBeDisabled();
    await expect(bank.locator('option:checked')).toHaveText('Бакай Банк');

    // Поиск по цифрам: выбор из списка подставляет БИК, банк — Optima Bank, и он заблокирован.
    await bik.fill('10901');
    const list = dialog.getByRole('listbox', { name: 'БИК' });
    await expect(list).toBeVisible();
    await list.locator('[data-bik="109018"]').click();
    await expect(list).toBeHidden();
    await expect(bik).toHaveValue('109018');
    await expect(bank).toBeDisabled();
    await expect(bank.locator('option:checked')).toHaveText('Optima Bank');
    await expect(dialog.locator('[data-bik-info]')).toContainText(
      'Бишкекский Центральный ФОАО "Оптима Банк"',
    );

    // Первые три цифры счёта — не код банка БИК: предупреждение, сохранить можно.
    await dialog.getByLabel('Расчётный счёт').fill('1241820000884107');
    await expect(dialog.locator('[data-bik-acc-warn]')).toContainText(
      'Счёт, похоже, другого банка',
    );
    await dialog.getByLabel('Расчётный счёт').fill('1091820000884107');
    await expect(dialog.locator('[data-bik-acc-warn]')).toHaveCount(0);

    await dialog.getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(dialog).toBeHidden();
    const card = page.locator('[data-org-account]').filter({ hasText: '1091820000884107' });
    await expect(card).toContainText('Optima Bank');
    await expect(card).toContainText('БИК 109018');
    await expect(card.locator('[data-bik-mark]')).toHaveCount(0);

    // Счёт с БИК не из справочника и банком, выбранным вручную, сохраняется — в карточке отметка.
    await page.getByRole('button', { name: 'Добавить счёт' }).click();
    await settledBox(dialog);
    await bik.fill('999999');
    await expect(bank).toBeEnabled();
    await bank.selectOption({ label: 'Бакай Банк' });
    await dialog.getByLabel('Расчётный счёт').fill('9991820000884107');
    await dialog.getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(dialog).toBeHidden();
    const unknown = page.locator('[data-org-account]').filter({ hasText: '9991820000884107' });
    await expect(unknown).toContainText('Бакай Банк');
    await expect(unknown.locator('[data-bik-mark]')).toHaveText('БИК не из справочника');
  });
});
