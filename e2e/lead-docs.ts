import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

// Документы заявки с лендинга (доработки 14.11.2026, блок 1, и 22–23.12.2026; прототип v215 modules/landing.js,
// lead-docs.js) для сквозных тестов: свидетельство ГНС вымышленного ИП — синтетический PDF с текстовым слоем (тот же,
// что у «Из свидетельства и выписки» контрагента, e2e/contractor-regdocs.spec.ts).

/** Путь к PDF в `e2e/fixtures`. */
export const leadFixture = (name: string) =>
  fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

/** Свидетельство ГНС ИП: из него подставляются ФИО предпринимателя, ИНН и адрес. */
export const IP_CERT = leadFixture('regdocs-ipsv.pdf');

/** Что разбор находит в свидетельстве ИП. */
export const IP_CERT_INN = '21503199000123';

/**
 * Черновик документов формы через методы лендинга (как выбор файла в форме): начать загрузку, положить
 * PDF по подписанной ссылке, прочитать. `from` — адрес гостя (X-Forwarded-For): пределы загрузок — по
 * адресу. Возвращает номер черновика для `POST /api/leads/register`.
 */
export async function leadDocsDraft(
  api: APIRequestContext,
  origin: string,
  from: string,
): Promise<string> {
  const data = readFileSync(IP_CERT);
  const headers = { origin, 'x-forwarded-for': from };
  const start = await api.post('/api/leads/uploads', {
    headers,
    data: { draft: null, kind: 'gns_cert', name: 'Свидетельство ГНС.pdf', size: data.length },
  });
  expect(start.status(), await start.text()).toBe(201);
  const ticket = (await start.json()) as {
    id: string;
    draft: string;
    upload: { url: string; headers: Record<string, string> };
  };
  const put = await api.put(ticket.upload.url, { headers: ticket.upload.headers, data });
  expect(put.ok(), await put.text()).toBe(true);
  const read = await api.post(`/api/leads/uploads/${ticket.id}/read`, {
    headers,
    data: { draft: ticket.draft },
  });
  expect(read.status(), await read.text()).toBe(200);
  expect(((await read.json()) as { found: string }).found).toBe('found');
  return ticket.draft;
}

/**
 * Поля заявки с документами (ИП): форма, ИНН, ОКПО, адрес, руководитель и черновик. ИНН — свой на каждую
 * заявку: «Одобрить» не создаст вторую организацию с тем же ИНН.
 */
export function leadDocsFields(draft: string, inn: string) {
  return {
    form: 'ip',
    inn,
    okpo: '',
    address: 'г. Бишкек, ул. Сквозная, 1',
    head: '',
    draft,
  };
}

/** Лендинг ожил: до этого нажатие на кнопку страницы ничего не делает (docs/typical-mistakes.md № 41). */
export async function openLanding(page: Page, path = '/') {
  await page.goto(path);
  await expect(page.locator('.land')).toHaveClass(/(^| )lp-js( |$)/);
}

/** Окно «Оставить заявку» с короткой формой (`/#lead` открывает его сразу). */
export async function openLeadWindow(page: Page) {
  await openLanding(page, '/#lead');
  const dialog = page.getByRole('dialog', { name: 'Оставить заявку' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * Страница остановилась: раскрытая форма через 0,32 с сама плавно прокручивается к началу (`landing-sections.tsx`),
 * и нажатие посреди прокрутки может прийтись мимо кнопки (docs/typical-mistakes.md № 175).
 */
export async function scrollSettled(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const done = () => {
          window.removeEventListener('scroll', again, true);
          resolve();
        };
        let timer = window.setTimeout(done, 600);
        const again = () => {
          window.clearTimeout(timer);
          timer = window.setTimeout(done, 600);
        };
        window.addEventListener('scroll', again, true);
      }),
  );
}

/** «Зарегистрироваться» на лендинге: полная форма с документами; после отправки на её месте — `status`. */
export async function openRegister(page: Page, load = true) {
  if (load) await openLanding(page);
  await page.getByRole('button', { name: 'Зарегистрироваться', exact: true }).click();
  const form = page.locator('#lp-reg');
  await expect(form).toBeVisible();
  await scrollSettled(page);
  return { form, sent: page.locator('#lx-rgb').getByRole('status') };
}
