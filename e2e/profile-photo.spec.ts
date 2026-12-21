import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { settledBox, signIn, uniqueLogin } from './helpers';
import { orgWithTypes } from './orgs';

// Фото профиля (доработки 20.12.2026, П6; ТЗ «Доработки 20.12.2026: папки, карточки, столбцы, фото
// профиля, «Наши клиенты»», приёмка; прототип v214 modules/profile.js `pfPhotoPick`, `pfPhotoDel`,
// `pfAskDlg`). Просьба «Дополните профиль» — раз в день на организацию, поэтому у каждого запуска и
// проекта (ПК, телефон) своя организация: демо-организация не меняется.

type Texts = Record<string, string>;

/** Тексты словаря интерфейса (`GET /api/l10n`): тест не копирует строки экрана. */
async function dictionary(api: APIRequestContext): Promise<Texts> {
  const res = await api.get('/api/l10n');
  expect(res.status()).toBe(200);
  return ((await res.json()) as { texts: Texts }).texts;
}

/** Подстановки `{имя}` в текст словаря. */
const fill = (text: string, values: Record<string, string | number> = {}) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? `{${k}}`));

/** Картинка 1 × 1 PNG: браузер вырежет квадрат и сожмёт его до 512 × 512 JPEG сам. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
/**
 * Готовое фото, как его отправляет браузер: настоящий JPEG 8 × 8 — сервер проверяет тип по первым байтам
 * и размер из заголовка (не больше 512 × 512).
 */
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCrRRRX7gfm5//Z',
  'base64',
);

async function openProfile(page: Page, isMobile: boolean, t: Texts) {
  await page.goto('/app/home/today');
  if (isMobile) {
    await page.getByRole('button', { name: 'Меню' }).click();
    await page.getByRole('button', { name: new RegExp(`^${t['profile.title']}`) }).click();
  } else {
    await page.getByRole('button', { name: t['profile.title'] }).click();
  }
  const profile = page.getByRole('dialog', { name: t['profile.title'] });
  await settledBox(profile);
  return profile;
}

test.describe('Доработки 20.12.2026, П6: фото профиля', () => {
  test('(приёмка П6) владелец просит дополнить профиль — строка у сотрудника, раз в день; сотрудник загрузил фото — владелец убирает его в карточке; своё фото — загрузить, заменить, убрать в «Мой профиль»', async ({
    page,
    playwright,
    baseURL,
    isMobile,
  }) => {
    // Своя организация, второй сотрудник со своим входом, просьба, карточка и «Мой профиль» (№ 9).
    test.slow();
    const origin = new URL(baseURL!).origin;
    await orgWithTypes(page.request, origin, false);
    const t = await dictionary(page.request);
    const roles = (await (await page.request.get('/api/roles?size=all')).json()) as {
      items: { id: string; name: string }[];
    };
    const login = uniqueLogin('e2e-photo');
    const hired = await page.request.post('/api/staff', {
      headers: { origin },
      data: {
        fullName: 'Фотова Сквозная Тестовна',
        login,
        phone: null,
        roleId: roles.items.find((r) => r.name === 'Бухгалтер')!.id,
      },
    });
    expect(hired.status(), await hired.text()).toBe(201);
    const { employee, temporaryPassword } = (await hired.json()) as {
      employee: { id: string; shortName: string; fullName: string };
      temporaryPassword: string;
    };
    const staff = await playwright.request.newContext({ baseURL });
    try {
      await signIn(staff, origin, login, temporaryPassword);
      const changed = await staff.post('/api/auth/password', {
        headers: { origin },
        data: { currentPassword: temporaryPassword, newPassword: 'Фото-пароль-e2e-1' },
      });
      expect(changed.status(), await changed.text()).toBe(200);

      // «Сотрудники»: фото нет ни у кого — плашка и «Попросить дополнить профиль».
      await page.goto('/app/staff/list');
      const note = page.locator('[data-photo-ask]');
      await expect(note).toContainText(fill(t['staff.photo_ask.note']!, { n: 0, m: 2 }));
      await note.getByRole('button', { name: t['staff.photo_ask.button'] }).click();
      const ask = page.getByRole('dialog', { name: t['staff.photo_ask.title'] });
      await expect(ask).toContainText(employee.shortName);
      await ask.getByRole('button', { name: t['staff.photo_ask.ok'] }).click();
      await expect(page.getByText(fill(t['staff.photo_ask.sent']!, { n: 1 }))).toBeVisible();
      // Второй раз за день — никому.
      await note.getByRole('button', { name: t['staff.photo_ask.button'] }).click();
      await ask.getByRole('button', { name: t['staff.photo_ask.ok'] }).click();
      await expect(page.getByText(t['staff.photo_ask.again']!)).toBeVisible();

      // У сотрудника — одна строка колокольчика, она открывает «Мой профиль».
      const bell = (await (await staff.get('/api/bell')).json()) as {
        items: { event: string; text: string; open: { kind: string } | null }[];
      };
      const asked = bell.items.filter((i) => i.event === 'profile_ask');
      expect(asked).toHaveLength(1);
      expect(asked[0]!.open?.kind).toBe('profile');

      // Сотрудник загрузил фото — плашки больше нет (у владельца своего фото нет, но просить себя он не может).
      const put = await staff.put('/api/profile/photo', {
        headers: { origin, 'content-type': 'image/jpeg' },
        data: JPEG,
      });
      expect(put.status(), await put.text()).toBe(200);
      // Плашка приходит своим запросом: «нет плашки» проверяем после его ответа, а не до.
      const askLoaded = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === '/api/staff/photo-ask' && r.request().method() === 'GET',
      );
      await page.reload();
      expect((await askLoaded).status()).toBe(200);
      await expect(page.locator('[data-grid] [data-id]').first()).toBeVisible();
      await expect(note).toHaveCount(0);

      // Карточка сотрудника: фото из профиля и «Убрать фото» у владельца.
      const row = page.locator('[data-grid] [data-id]').filter({ hasText: employee.fullName });
      await row.getByText(employee.fullName).first().click();
      const card = page.getByRole('dialog', { name: employee.fullName });
      const photoRow = card.locator('[data-employee-photo]');
      await expect(photoRow).toContainText(t['staff.photo.hint']!);
      await photoRow.locator('[data-employee-photo-remove]').click();
      const drop = page.getByRole('dialog', {
        name: fill(t['staff.photo.del.title']!, { name: employee.fullName }),
      });
      await drop.getByRole('button', { name: t['staff.photo.remove'] }).click();
      await expect(page.getByText(t['staff.photo.removed']!).first()).toBeVisible();
      await expect(photoRow).toHaveCount(0);
      const mine = (await (await staff.get('/api/auth/me')).json()) as {
        employee: { photo: string | null };
      };
      expect(mine.employee.photo).toBeNull();
    } finally {
      await staff.dispose();
    }

    // «Мой профиль»: своё фото — загрузить (браузер сам вырезает квадрат), заменить, убрать.
    const profile = await openProfile(page, isMobile, t);
    const row = profile.locator('[data-profile-photo]');
    await expect(row).toContainText(t['profile.photo.hint']!);
    await expect(row.locator('[data-profile-photo-pick]')).toHaveText(t['profile.photo.upload']!);
    await row.locator('[data-profile-photo-input]').setInputFiles({
      name: 'я.png',
      mimeType: 'image/png',
      buffer: PNG,
    });
    await expect(page.getByText(t['profile.photo.saved']!)).toBeVisible();
    await expect(row.locator('[data-profile-photo-pick]')).toHaveText(t['profile.photo.replace']!);
    const me = (await (await page.request.get('/api/auth/me')).json()) as {
      employee: { id: string; photo: string | null };
    };
    expect(me.employee.photo).toMatch(/^[0-9a-f]{12}$/);
    await expect(row.locator('img')).toHaveAttribute(
      'src',
      `/api/staff/${me.employee.id}/photo?v=${me.employee.photo}`,
    );
    // Картинку отдаёт хранилище по временной ссылке.
    const link = await page.request.get(`/api/staff/${me.employee.id}/photo`, { maxRedirects: 0 });
    expect(link.status()).toBe(302);

    // «Заменить фото»: новый файл — новая версия фото.
    const replaced = page.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/profile/photo' && r.request().method() === 'PUT',
    );
    await row.locator('[data-profile-photo-input]').setInputFiles({
      name: 'я-2.png',
      mimeType: 'image/png',
      buffer: PNG,
    });
    expect((await replaced).status()).toBe(200);
    await expect
      .poll(async () => {
        const now = (await (await page.request.get('/api/auth/me')).json()) as {
          employee: { photo: string | null };
        };
        return now.employee.photo;
      })
      .not.toBe(me.employee.photo);

    // «.jpg», а внутри не картинка — браузер не прочитал фото, запроса нет.
    await row.locator('[data-profile-photo-input]').setInputFiles({
      name: 'фото.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from('это не картинка'),
    });
    await expect(page.getByText(t['profile.photo.err.read']!)).toBeVisible();

    // Не картинка — отказ без запроса.
    await row.locator('[data-profile-photo-input]').setInputFiles({
      name: 'акт.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4'),
    });
    await expect(page.getByText(t['profile.photo.err.type']!)).toBeVisible();

    await row.locator('[data-profile-photo-remove]').click();
    const drop = page.getByRole('dialog', { name: t['profile.photo.del.title'] });
    await drop.getByRole('button', { name: t['profile.photo.remove'] }).click();
    // «Фото убрано» могло ещё не погаснуть после карточки — первое из двух.
    await expect(page.getByText(t['profile.photo.removed']!).first()).toBeVisible();
    await expect(row.locator('[data-profile-photo-pick]')).toHaveText(t['profile.photo.upload']!);
    await expect(row.locator('[data-profile-photo-remove]')).toHaveCount(0);

    // Сотрудник: строка «Дополните профиль» в колокольчике открывает «Мой профиль» (цепочка окон, № 42).
    // Перед сменой входа — уход со страницы.
    await page.goto('about:blank');
    await signIn(page.request, origin, login, 'Фото-пароль-e2e-1');
    await page.goto('/app/home');
    await page.locator('[data-bell]').click();
    const bellRow = page
      .locator('[data-bell-panel] [data-bell-row]')
      .filter({ hasText: t['bell.line.profile_ask']!.split('.')[0]! });
    await expect(bellRow).toHaveCount(1);
    await bellRow.click();
    const own = page.getByRole('dialog', { name: t['profile.title'] });
    await expect(own).toBeVisible();
    await expect(own.locator('[data-profile-photo]')).toContainText(t['profile.photo.hint']!);
  });
});
