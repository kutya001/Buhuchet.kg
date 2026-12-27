import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { E2E_SUBSCRIPTION, ownerPassword, platformAdmin, uniqueInn } from './admin';
import {
  act,
  dialogOf,
  monthAt,
  openCp,
  plainCp,
  post,
  read,
  refusal,
  searchList,
  toast,
  today,
  uniqueWord,
} from './everyday';
import { cardTab, editSection, hire, newOrgOwner, onPhone, signIn, uniqueLogin } from './helpers';
import { connectAllTypes } from './orgs';
import { asOwner, freshInn, manualReport, newContractor } from './reports';

// Версия 223 «Обычные перемены без обходных путей», сборка Б (П4, П5, П6, П10) через настоящий сайт. Что делают задачи
// по расписанию (перемена 1-го числа, архив старой карточки, напоминание о договоре) и чат Telegram — тесты API:
// packages/api/src/modules/contractors/{info-changes,rereg,lists}.test.ts, staff/substitutions.test.ts.

/** Окно контрагента на шаге с полем: на телефоне форма разбита на шаги. */
const section = (page: Page, form: Parameters<typeof editSection>[0], sec: 1 | 2 | 3) =>
  editSection(form, onPhone(page), sec);

/** Нанятый сотрудник со своим паролем: вернуться к владельцу — `asOwner`. */
async function hired(api: APIRequestContext, origin: string) {
  const login = uniqueLogin('e2e-223b');
  const { employee, temporaryPassword } = await hire(api, origin, login);
  await signIn(api, origin, login, temporaryPassword);
  const password = `${login}-Pass1`;
  const changed = await api.post('/api/auth/password', {
    headers: { origin },
    data: { currentPassword: temporaryPassword, newPassword: password },
  });
  expect(changed.status(), await changed.text()).toBe(200);
  return { id: employee.id, login, password };
}

test.describe('Версия 223: заместитель, «Действует с», перерегистрация, контакты и договоры', () => {
  test('(223, п. 8) заместитель видит контрагента отсутствующего, пока замещает; после «Завершить» карточки снова нет', async ({
    page,
    baseURL,
  }) => {
    test.slow();
    const origin = new URL(baseURL!).origin;
    const api = page.request;
    const away = await hired(api, origin);
    const stand = await hired(api, origin);
    await asOwner(api, baseURL);
    const cp = await plainCp(api, origin, uniqueWord('Отпуск'), { responsible: away.id });
    const status = async () => (await api.get(`/api/contractors/${cp.id}`)).status();

    await signIn(api, origin, stand.login, stand.password);
    expect(await status()).toBe(404);

    await asOwner(api, baseURL);
    await page.goto(`/app/staff/list?employee=${away.id}`);
    const card = page.getByRole('dialog').filter({ has: page.locator('[data-dep="assign"]') });
    await card.locator('[data-dep="assign"]').click();
    const form = await dialogOf(page, 'Назначить заместителя');
    await form.locator('[data-dep-ok]').click();
    await expect(form.getByText('Выберите сотрудника')).toBeVisible();
    await form.locator('[data-dep-field="who"]').selectOption(stand.id);
    await form.locator('[data-dep-field="from"]').fill(today());
    // Доступ считает база по своим часам: последний день с запасом на полночь Бишкека.
    await form.locator('[data-dep-field="to"]').fill(`${monthAt(1)}-28`);
    await form.locator('[data-dep-ok]').click();
    await expect(form).toBeHidden();
    await expect(card.locator('[data-dep-row="now"]')).toBeVisible();

    await page.goto('about:blank');
    await signIn(api, origin, stand.login, stand.password);
    await page.goto('/app/cps/mine');
    await searchList(page, '/api/contractors', cp.name);
    await expect(page.locator('[data-acting]').first()).toBeVisible();
    expect(await status()).toBe(200);

    await page.goto('about:blank');
    await asOwner(api, baseURL);
    await page.goto(`/app/staff/list?employee=${away.id}`);
    await card.locator('[data-dep-row="now"] [data-dep="end"]').click();
    const ask = await dialogOf(page, /Завершить/);
    await ask.getByRole('button', { name: /Завершить/ }).click();
    await expect(card.locator('[data-dep-row="now"]')).toHaveCount(0);

    await page.goto('about:blank');
    await signIn(api, origin, stand.login, stand.password);
    expect(await status()).toBe(404);
  });

  test('(223, п. 9) новый режим со следующего месяца: до него в карточке прежний, перемена ждёт плашкой, отчёты выбирают заранее, отменённая уходит', async ({
    page,
    baseURL,
  }) => {
    test.slow();
    const origin = new URL(baseURL!).origin;
    await asOwner(page.request, baseURL);
    const cp = await plainCp(page.request, origin, uniqueWord('Режим'));
    const card = await openCp(page, cp);
    await act(page, card, 'Изменить');
    const edit = await dialogOf(page, 'Изменить контрагента');
    await section(page, edit, 2);
    await edit.locator('[data-cp-field="regime"]').selectOption('РЕЖ-02');
    // Вид деятельности не из перечня патента — вопрос о праве на режим.
    await page.getByRole('button', { name: 'Подтверждаю' }).click();
    await edit.locator('[data-since]').selectOption('m');
    await expect(edit.locator('[data-since-month]')).toHaveValue(monthAt(1));
    await expect(
      edit.locator('[data-since-impact="plan"] [data-since-kind="regime"]'),
    ).toBeVisible();
    await edit.locator('[data-cp-save]').click();
    await expect(edit).toBeHidden();

    // Подбор отчётов будущего месяца открывается сам.
    const pick = await dialogOf(page, 'Подбор отчётов');
    await pick.getByRole('button', { name: 'Применить', exact: true }).click();
    await expect(toast(page, 'Отчёты выбраны')).toBeVisible();
    const plan = card.locator('[data-plan]');
    await expect(plan).toContainText('Налог на основе патента');
    await expect(plan).toContainText('Отчёты:');
    const now = await read<{ regime: { code: string } }>(page.request, `/api/contractors/${cp.id}`);
    expect(now.regime.code).toBe('РЕЖ-01');

    await plan.locator('[data-plan-cancel]').click();
    const ask = await dialogOf(page, 'Отменить изменение?');
    await ask.getByRole('button', { name: 'Отменить изменение' }).click();
    await expect(card.locator('[data-plan]')).toHaveCount(0);
  });

  test('(223, п. 9) «Действует с» прошлым месяцем: режим меняется сразу, прежний остаётся в «Сведениях по месяцам»', async ({
    page,
    baseURL,
  }) => {
    test.slow();
    const origin = new URL(baseURL!).origin;
    await asOwner(page.request, baseURL);
    const cp = await plainCp(page.request, origin, uniqueWord('Прошлый'));
    await manualReport(page.request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'soc',
      month: `${monthAt(-1)}-01`,
      due: `${monthAt(1)}-15`,
    });
    const card = await openCp(page, cp);
    await act(page, card, 'Изменить');
    const edit = await dialogOf(page, 'Изменить контрагента');
    await section(page, edit, 2);
    await edit.locator('[data-cp-field="regime"]').selectOption('РЕЖ-02');
    // Вид деятельности не из перечня патента — вопрос о праве на режим.
    await page.getByRole('button', { name: 'Подтверждаю' }).click();
    await edit.locator('[data-since]').selectOption('m');
    await edit.locator('[data-since-month]').fill(monthAt(-2));
    await expect(edit.locator('[data-since-impact="past"]')).toBeVisible();
    await edit.locator('[data-cp-save]').click();
    const check = await dialogOf(page, 'Проверьте отчёты');
    await check.getByRole('button', { name: 'Готово' }).click();
    const info = await read<{ journal: { month: string; kind: string }[] }>(
      page.request,
      `/api/contractors/${cp.id}/info`,
    );
    expect(info.journal).toContainEqual(
      expect.objectContaining({ month: monthAt(-2), kind: 'regime' }),
    );
    await expect(card.getByText(/Сведения по месяцам · \d/)).toBeVisible();
  });

  test('(223, п. 10) ИП → ОсОО при полном пакете: новая карточка создаётся, вторая без перерегистрации — нет; ссылки ведут туда и обратно, «Оставить в работе» без места отказывает', async ({
    page,
    baseURL,
    playwright,
  }) => {
    test.slow();
    const origin = new URL(baseURL!).origin;
    const api = page.request;
    const admin = await playwright.request.newContext({ baseURL });
    try {
      await platformAdmin(admin, origin);
      const owner = uniqueLogin('e2e-rereg');
      const temporary = ownerPassword();
      const org = await admin.post('/api/admin/organizations', {
        headers: { origin },
        data: {
          name: `ОсОО «${owner}»`,
          inn: uniqueInn(),
          ownerFullName: 'Новикова Сквозная',
          ownerLogin: owner,
          temporaryPassword: temporary,
          subscription: { ...E2E_SUBSCRIPTION, seats: 10 },
        },
      });
      expect(org.status(), await org.text()).toBe(201);
      await signIn(api, origin, owner, temporary);
      await post(
        api,
        origin,
        '/api/auth/password',
        { currentPassword: temporary, newPassword: ownerPassword() },
        200,
      );
      await connectAllTypes(api, origin);
      const old = {
        ...(await newContractor(api, origin, { name: 'ИП Прежний', tariff: false })),
        name: 'ИП Прежний',
      };
      for (let i = 0; i < 9; i++)
        await newContractor(api, origin, { name: `Место ${i}`, tariff: false });

      const card = await openCp(page, old);
      await act(page, card, 'Перерегистрация');
      const form = await dialogOf(page, 'Перерегистрация (новый ИНН)');
      await expect(form.locator('[data-rereg]')).toContainText('Старая карточка: ИП Прежний');
      await expect(form.locator('[data-rereg-from]')).toHaveValue(monthAt(1));
      await form.locator('[data-rereg-from]').fill(monthAt(2));
      await expect(form.locator('[data-rereg-till]')).toHaveValue(monthAt(1));
      await form.locator('[data-rereg-till]').fill(monthAt(2));
      await expect(form.locator('[data-rereg-overlap]')).toBeVisible();
      await form.locator('[data-rereg-till]').fill(monthAt(1));
      await expect(form.locator('[data-rereg-overlap]')).toHaveCount(0);
      await expect(form.locator('[data-rereg-impact]')).toContainText(
        'Места учёта и договоры на новую карточку не переносятся',
      );
      await expect(form.locator('[data-cp-field="kind"]')).toHaveCount(0);
      await form.locator('[data-cp-field="name"]').fill('ОсОО «Новый»');
      await form.locator('[data-cp-field="inn"]').fill(freshInn());
      await form.locator('[data-cp-field="form"]').selectOption('ФС-01');
      await section(page, form, 2);
      await form.locator('[data-cp-field="regime"]').selectOption('РЕЖ-01');
      await section(page, form, 3);
      await expect(form.locator('[data-cp-field="start"]')).toHaveValue(`${monthAt(2)}-01`);
      await expect(form.locator('[data-cp-field="start"]')).toBeDisabled();
      await expect(form.locator('[data-cp-type]').first()).toBeVisible();
      await form.locator('[data-cp-save]').click();
      await expect(form).toBeHidden();
      await expect(toast(page, 'ИП Прежний уйдёт в архив после')).toBeVisible();

      const fresh = page.getByRole('dialog', { name: 'ОсОО «Новый»' });
      await cardTab(page, fresh, onPhone(page), 'Основное');
      await fresh.locator('[data-rereg-go]').click();
      const back = page.getByRole('dialog', { name: 'ИП Прежний' });
      await expect(back.locator('[data-rereg-plate]')).toContainText('Теперь: ОсОО «Новый»');

      // Пара занимает одно место; ещё одному контрагенту и старой карточке отдельно места нет.
      const direct = await api.post('/api/contractors', {
        headers: { origin },
        data: {
          name: 'Лишний',
          inn: freshInn(),
          phone: '+996505890076',
          kind: 'regular',
          formCode: 'ФС-01',
          responsibleEmployeeId: (await read<{ employee: { id: string } }>(api, '/api/auth/me'))
            .employee.id,
          startDate: today(),
          gked: '46.34.0',
        },
      });
      expect(direct.status(), await direct.text()).toBe(409);
      expect(refusal((await direct.json()) as Record<string, unknown>)).toBe('no_seats');
      await back.locator('[data-rereg-keep]').click();
      const ask = await dialogOf(page, 'Оставить старую карточку в работе?');
      await ask.getByRole('button', { name: 'Оставить в работе' }).click();
      await expect(page.getByRole('dialog', { name: /нет свободных мест/ })).toBeVisible();
    } finally {
      await admin.dispose();
    }
  });

  test('(223, п. 10) прошлым месяцем: без причины не сохраняется, старая карточка сразу в архиве', async ({
    page,
    baseURL,
  }) => {
    test.slow();
    const origin = new URL(baseURL!).origin;
    await asOwner(page.request, baseURL);
    const old = await plainCp(page.request, origin, uniqueWord('Старый'));
    const name = uniqueWord('Новый');
    const card = await openCp(page, old);
    await act(page, card, 'Перерегистрация');
    const form = await dialogOf(page, 'Перерегистрация (новый ИНН)');
    await form.locator('[data-rereg-from]').fill(monthAt(0));
    await expect(form.locator('[data-rereg-till]')).toHaveValue(monthAt(-1));
    await form.locator('[data-cp-field="name"]').fill(name);
    await form.locator('[data-cp-field="inn"]').fill(freshInn());
    await form.locator('[data-cp-field="form"]').selectOption('ФС-01');
    if (onPhone(page)) {
      // На телефоне дальше первого шага без причины не пускает.
      await form.locator('[data-cf-next]').click();
      await expect(form.getByText('Укажите причину: выбран прошлый месяц')).toBeVisible();
      await form.locator('[data-rereg-reason]').fill('клиент сообщил позже');
    }
    await section(page, form, 2);
    await form.locator('[data-cp-field="regime"]').selectOption('РЕЖ-01');
    await section(page, form, 3);
    await expect(form.locator('[data-cp-type]').first()).toBeVisible();
    await form.locator('[data-cp-save]').click();
    if (!onPhone(page)) {
      await expect(form.getByText('Укажите причину: выбран прошлый месяц')).toBeVisible();
      await form.locator('[data-rereg-reason]').fill('клиент сообщил позже');
      await form.locator('[data-cp-save]').click();
    }
    await expect(form).toBeHidden();
    await expect(toast(page, `${old.name} в архиве`)).toBeVisible();
    const was = await read<{ serviceStatus: string }>(page.request, `/api/contractors/${old.id}`);
    expect(was.serviceStatus).toBe('archived');
  });

  test('(223, п. 14) второй контакт делают основным: поиск находит по обоим телефонам; договор, который скоро закончится, виден в карточке', async ({
    page,
    baseURL,
  }) => {
    test.slow();
    const origin = new URL(baseURL!).origin;
    await asOwner(page.request, baseURL);
    const cp = await plainCp(page.request, origin, uniqueWord('Контакты'));
    const tail = String(Date.now()).slice(-6);
    await post(
      page.request,
      origin,
      `/api/contractors/${cp.id}/contacts`,
      {
        name: 'Бухгалтер Клиента',
        title: 'бухгалтер',
        phone: `+996700${tail}`,
        email: '',
        main: false,
      },
      200,
    );
    const card = await openCp(page, cp);
    const contacts = card.locator('[data-cpl="contacts"]');
    await contacts.locator('[data-cpl-contact="Бухгалтер Клиента"] [data-cpl-menu]').click();
    await page.getByRole('menuitem', { name: /^Сделать основным/ }).click();
    await expect(toast(page, 'Основной контакт изменён')).toBeVisible();
    const saved = await read<{ phone: string }>(page.request, `/api/contractors/${cp.id}`);
    expect(saved.phone).toBe(`+996700${tail}`);
    // WhatsApp под названием карточки — новому основному контакту.
    await expect(card.getByRole('link', { name: 'Написать в WhatsApp' }).first()).toHaveAttribute(
      'href',
      new RegExp(`996700${tail}`),
    );
    const byPhone = async (phone: string) =>
      (
        await read<{ items: { id: string }[] }>(
          page.request,
          `/api/contractors?q=${encodeURIComponent(phone)}&size=all`,
        )
      ).items.some((x) => x.id === cp.id);
    expect(await byPhone(`700${tail}`)).toBe(true);
    expect(await byPhone('505890076')).toBe(true);

    // Последний день с выставленными часами — тест API; здесь срок с запасом на полночь.
    const soon = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    await card.locator('[data-cpl-add="contract"]').click();
    const form = await dialogOf(page, 'Новый договор');
    await form.locator('[data-cpl-field="no"]').fill('45/26');
    await form.locator('[data-cpl-field="signedOn"]').fill('2026-01-10');
    await form.locator('[data-cpl-field="endsOn"]').fill('2026-01-09');
    await form.locator('[data-cpl-ok]').click();
    await expect(form.getByText('Раньше даты договора')).toBeVisible();
    await form.locator('[data-cpl-field="endsOn"]').fill(soon);
    await form.locator('[data-cpl-ok]').click();
    await expect(form).toBeHidden();
    await expect(card.locator('[data-cpl-soon]')).toBeVisible();
  });

  test('(223, п. 15) чужая организация не видит замещения, перемены, контакты и договоры и не перерегистрирует чужого', async ({
    page,
    baseURL,
    playwright,
  }) => {
    test.slow();
    const origin = new URL(baseURL!).origin;
    await asOwner(page.request, baseURL);
    const cp = await plainCp(page.request, origin, uniqueWord('Чужой'));
    const me = await read<{ employee: { id: string } }>(page.request, '/api/auth/me');
    const other = await playwright.request.newContext({ baseURL });
    try {
      await newOrgOwner(other, origin);
      for (const path of [
        `/api/contractors/${cp.id}/info`,
        `/api/contractors/${cp.id}/lists`,
        `/api/staff/${me.employee.id}/substitutions`,
      ]) {
        expect((await other.get(path)).status(), path).toBe(404);
      }
      const plan = await other.post(`/api/contractors/${cp.id}/rereg-preview`, {
        headers: { origin },
        data: { till: null },
      });
      expect(plan.status()).toBe(404);
      const keep = await other.post(`/api/contractors/${cp.id}/rereg-keep`, {
        headers: { origin },
      });
      expect(keep.status()).toBe(404);
    } finally {
      await other.dispose();
    }
  });
});
