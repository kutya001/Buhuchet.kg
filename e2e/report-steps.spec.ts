import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { search } from './admin';
import { DEMO_PASSWORD, closeWindow, phoneSelectMode, signIn } from './helpers';
import { asOwner, manualReport, newContractor, prepay, staffIds } from './reports';

// «Отчеты для сдачи» — быстрые кнопки шагов, ссылка на оплату и массовые «Не требуется» и «Сменить
// ответственного» (доработки 05.12.2026, П1, П4, П5, П9; прототип v195 `repQA`, `repQA1`, `repOpLink`,
// `repNaDlg`, `repRespDlg`; docs/deviations.md п. О-149). Отчёты — «Разовым отчётом» через API у своего
// на каждый запуск и проект (ПК и телефон) контрагента: по слову в его названии их находит общий поиск.
// Демо-организация: «Учёт оплаты налогов» и «Сдан» с суммой только после оплаты включены; владелец
// erkin, главный бухгалтер meerim, бухгалтер alisher.

type Card = {
  id: string;
  version: number;
  status: string;
  responsible: { id: string } | null;
  money: { payments: { id: string }[] } | null;
};

/** Слово из кириллицы, своё на каждый запуск: по нему поиск находит только отчёты этого теста. */
const uniqueWord = (prefix: string) =>
  `${prefix}${Array.from({ length: 6 }, () => 'абвгдежзиклмнопрстуф'[Math.floor(Math.random() * 20)]).join('')}`;

async function cardOf(api: APIRequestContext, id: string): Promise<Card> {
  const res = await api.get(`/api/reports/${id}`);
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as Card;
}

/** НДС за месяцы `months` у нового контрагента со словом теста в названии. */
async function ndsReports(
  api: APIRequestContext,
  origin: string,
  prefix: string,
  months: string[],
  responsible?: string,
) {
  const word = uniqueWord(prefix);
  const cp = await newContractor(api, origin, {
    name: `ОсОО «${word}»`,
    ...(responsible ? { responsible } : {}),
  });
  const ids: string[] = [];
  for (const month of months)
    ids.push(
      await manualReport(api, origin, {
        contractorId: cp.id,
        reportTypeCode: 'nds',
        month,
        due: '2030-01-15',
      }),
    );
  return { word, ids };
}

/** «Все отчёты» с общим поиском по слову теста: видны ровно `count` своих отчётов. */
async function openAll(page: Page, isMobile: boolean, word: string, count: number) {
  await page.goto('/app/reports/all');
  await expect(page.locator('[data-grid]')).toBeVisible();
  const searched = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/api/reports' && url.searchParams.get('q') === word;
  });
  await search(page, isMobile, word);
  expect((await searched).status()).toBe(200);
  await expect(page.locator('[data-grid] [data-id]')).toHaveCount(count);
}

const row = (page: Page, id: string) => page.locator(`[data-grid] [data-id="${id}"]`);

/** Галочки у строк (на телефоне — после «Выбрать несколько») и кнопка панели «Выбрано: N». */
async function bulkRun(page: Page, ids: string[], action: string) {
  await phoneSelectMode(page);
  for (const id of ids)
    await row(page, id)
      .getByRole('checkbox', { name: /Выбрать/ })
      .check();
  await page.locator('[data-grid-bulk]').getByRole('button', { name: action }).click();
}

test.describe('Доработки 05.12.2026: шаги отчёта в списке и массовые действия', () => {
  test('(доработки 05.12.2026, П1, П4) быстрые кнопки списка: у неоплаченного НДС — «Принять» и «Оплатить» (на телефоне справа — первая, «Принять»), «Сдать» нет; у оплаченного — «Сдать», сумма «Оплачено» ссылкой открывает операцию оплаты; кнопка открывает окно шага, а не карточку', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const { word, ids } = await ndsReports(request, origin, 'Шаги', ['2026-09-01', '2026-08-01']);
    const [unpaid, paid] = ids as [string, string];
    const setAmount = async (id: string, amount: number) => {
      const res = await request.post(`/api/reports/${id}/amount`, {
        headers: { origin },
        data: { version: (await cardOf(request, id)).version, amount },
      });
      expect(res.status(), await res.text()).toBe(200);
    };
    await setAmount(unpaid, 500_000);
    await prepay(request, origin, paid, 500_000);
    const payId = (await cardOf(request, paid)).money?.payments[0]?.id;
    expect(payId).toBeTruthy();

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openAll(page, isMobile, word, 2);
    const qa = (id: string, action: string) =>
      row(page, id).locator(`[data-report-qa="${action}"]`);
    const card = page.getByRole('dialog', { name: 'НДС' });
    const submit = page.getByRole('dialog', { name: 'Отметить отчёт сданным' });

    if (isMobile) {
      // Короткая карточка телефона (прототип v195 `repQA1`): справа — одна кнопка, первый шаг, который
      // можно сделать сейчас.
      await expect(row(page, unpaid).locator('[data-card-right] [data-report-qa]')).toHaveCount(1);
      await expect(
        row(page, unpaid).locator('[data-card-right] [data-report-qa="receive"]'),
      ).toHaveText('Принять');
      await expect(row(page, paid).locator('[data-card-right] [data-report-qa]')).toHaveCount(1);
      await row(page, paid).locator('[data-card-right] [data-report-qa="submit"]').click();
      await expect(submit).toBeVisible();
      await expect(card).toHaveCount(0);
      await submit.locator('[data-report-ok]').click();
      await expect(submit).toBeHidden();
      await expect.poll(async () => (await cardOf(request, paid)).status).toBe('submitted');
      return;
    }

    // ПК: «Принять» — в «Получено», «Оплатить» — в «Оплачено»; «Сдать» до оплаты нет.
    await expect(qa(unpaid, 'receive')).toHaveText('Принять');
    await expect(qa(unpaid, 'pay')).toHaveText('Оплатить');
    await expect(qa(unpaid, 'submit')).toHaveCount(0);
    await expect(qa(paid, 'submit')).toHaveText('Сдать');
    await expect(qa(paid, 'receive')).toHaveCount(0);
    await expect(qa(paid, 'pay')).toHaveCount(0);

    // Сумма «Оплачено» ссылкой (прототип `repOpLink`): одна операция — сразу её окно.
    await row(page, paid).locator('[data-report-ops="pay"]').click();
    const op = page.getByRole('dialog', { name: /^Оплата контрагентом напрямую 5\s000\sсом$/ });
    await expect(op.locator(`[data-fin-op-window="${payId}"]`)).toBeVisible();
    await expect(card).toHaveCount(0);
    await closeWindow(op);

    // «Оплатить» в строке — окно оплаты; после оплаты в строке «Сдать».
    await qa(unpaid, 'pay').click();
    const pay = page.getByRole('dialog', { name: 'Оплата налога в бюджет' });
    await expect(pay.locator('[data-payment-self] input')).toBeChecked();
    await expect(card).toHaveCount(0);
    await pay.locator('[data-payment-amount]').fill('5 000');
    await pay.locator('[data-money-ok]').click();
    await expect(pay).toBeHidden();
    await expect(qa(unpaid, 'pay')).toHaveCount(0);
    await expect(qa(unpaid, 'submit')).toHaveText('Сдать');
    await qa(unpaid, 'submit').click();
    await expect(submit).toBeVisible();
    await submit.locator('[data-report-ok]').click();
    await expect(submit).toBeHidden();
    await expect.poll(async () => (await cardOf(request, unpaid)).status).toBe('submitted');
  });

  test('(доработки 05.12.2026, П5) массово «Не требуется»: уже «Не требуется» в окне пропускается с причиной, остальные отмечаются — «Не требуется: 2 отчёта; пропущено: 1»', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const { word, ids } = await ndsReports(request, origin, 'Ненужные', [
      '2026-09-01',
      '2026-08-01',
      '2026-07-01',
    ]);
    const [first, second, already] = ids as [string, string, string];
    const off = await request.post(`/api/reports/${already}/not-required`, {
      headers: { origin },
      data: { version: (await cardOf(request, already)).version },
    });
    expect(off.status(), await off.text()).toBe(200);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openAll(page, isMobile, word, 3);
    await bulkRun(page, [first, second, already], 'Не требуется');
    const dialog = page.getByRole('dialog', { name: 'Отметить «Не требуется»: 2 отчёта?' });
    await expect(dialog.locator('[data-report-bulk="na"]')).toContainText(
      'Отчёты не нужно сдавать за эти периоды.',
    );
    const skipped = dialog.locator('[data-report-bulk-skipped]');
    await expect(skipped).toContainText('Пропускаются · 1');
    await expect(skipped.locator('li')).toHaveCount(1);
    await expect(skipped.locator('li')).toContainText('— уже «Не требуется»');
    await dialog.locator('[data-report-ok]').click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: 'Не требуется: 2 отчёта; пропущено: 1' }),
    ).toBeVisible();
    for (const id of [first, second])
      expect((await cardOf(request, id)).status).toBe('not_required');
  });

  test('(доработки 05.12.2026, П9) массово «Сменить ответственного»: отчёт, у которого уже этот сотрудник, — в «пропущено»: «Ответственный изменён: 1 отчёт; пропущено: 1»', async ({
    page,
    request,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(request, baseURL);
    const staff = await staffIds(request);
    const { word, ids } = await ndsReports(
      request,
      origin,
      'Передача',
      ['2026-09-01', '2026-08-01'],
      staff.alisher,
    );
    const [moved, same] = ids as [string, string];
    expect((await cardOf(request, moved)).responsible?.id).toBe(staff.alisher);
    const pre = await request.post('/api/reports/responsible', {
      headers: { origin },
      data: {
        items: [{ id: same, version: (await cardOf(request, same)).version }],
        responsibleEmployeeId: staff.meerim,
      },
    });
    expect(pre.status(), await pre.text()).toBe(200);

    await signIn(page.request, origin, 'erkin', DEMO_PASSWORD);
    await openAll(page, isMobile, word, 2);
    await bulkRun(page, [moved, same], 'Сменить ответственного');
    const dialog = page.getByRole('dialog', { name: 'Ответственный для 2 отчётов' });
    // Ответственные у выбранных разные — сотрудник не выбран.
    const pick = dialog.locator('[data-report-bulk-emp]');
    await expect(pick).toHaveValue('');
    await pick.selectOption(staff.meerim!);
    await dialog.locator('[data-report-ok]').click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: 'Ответственный изменён: 1 отчёт; пропущено: 1' }),
    ).toBeVisible();
    for (const id of [moved, same])
      expect((await cardOf(request, id)).responsible?.id).toBe(staff.meerim);
  });
});
