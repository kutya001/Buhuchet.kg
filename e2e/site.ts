import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
  type PlaywrightWorkerArgs,
  type Response,
} from '@playwright/test';
import { E2E_SUBSCRIPTION, ownerPassword, platformAdmin, uniqueInn } from './admin';
import { signIn, uniqueLogin } from './helpers';

// Сайт организации в сквозных тестах (доработки 20.12.2026): своя организация с включённой функцией «Сайт»
// на каждый тест и проект, посетитель без входа — свой контекст браузера со своим адресом.

const OWNER_PASSWORD = ownerPassword();
const OWN_PASSWORD = 'Свой-пароль-сайт-1';

/** Контексты теста (владелец через API, посетитель) — `closeOpened` закрывает их после теста, и при падении тоже. */
const opened: Array<() => Promise<void>> = [];
export async function closeOpened() {
  for (const close of opened.splice(0)) await close().catch(() => undefined);
}

/** Ответ метода API на действие экрана: ждём его, а не окно или уведомление (№ 131). */
export const apiResponse = (page: Page, method: string, path: RegExp) =>
  page.waitForResponse((r: Response) => r.request().method() === method && path.test(r.url()));

export interface SiteOrg {
  name: string;
  slug: string;
  orgId: string;
  owner: APIRequestContext;
  ownerLogin: string;
  adminLogin: string;
}

/**
 * Организация с подпиской и включённой функцией «Сайт»: администратор (свой контекст) создаёт её,
 * владелец (контекст `owner`) меняет временный пароль и включает «Сайт» в «Настройках».
 */
export async function siteOrg(
  playwright: PlaywrightWorkerArgs['playwright'],
  baseURL: string,
  /** «Страница контрагента по ссылке» — для «Кабинета клиента» и «Сообщений». */
  cppage = false,
): Promise<SiteOrg> {
  const origin = new URL(baseURL).origin;
  const admin = await playwright.request.newContext({ baseURL });
  opened.push(() => admin.dispose());
  const adminLogin = await platformAdmin(admin, origin);
  const ownerLogin = uniqueLogin('e2e-site');
  const name = `ОсОО «${uniqueLogin('Сайт')}»`;
  const created = await admin.post('/api/admin/organizations', {
    headers: { origin },
    data: {
      name,
      inn: uniqueInn(),
      ownerFullName: 'Сайтова Сквозная Тестовна',
      ownerLogin,
      temporaryPassword: OWNER_PASSWORD,
      subscription: E2E_SUBSCRIPTION,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { organization } = (await created.json()) as {
    organization: { id: string; slug: string };
  };
  const owner = await playwright.request.newContext({ baseURL });
  opened.push(() => owner.dispose());
  await signIn(owner, origin, ownerLogin, OWNER_PASSWORD);
  const changed = await owner.post('/api/auth/password', {
    headers: { origin },
    data: { currentPassword: OWNER_PASSWORD, newPassword: OWN_PASSWORD },
  });
  expect(changed.status(), await changed.text()).toBe(200);
  const read = await owner.get('/api/org/policy', { maxRetries: 2 });
  expect(read.status(), await read.text()).toBe(200);
  const policy = (await read.json()) as { version: number };
  const on = await owner.patch('/api/org/policy', {
    headers: { origin },
    data: { version: policy.version, features: { site: true, ...(cppage ? { cppage } : {}) } },
  });
  expect(on.status(), await on.text()).toBe(200);
  await admin.dispose();
  return { name, slug: organization.slug, orgId: organization.id, owner, ownerLogin, adminLogin };
}

/** Владелец в браузере `page`: вход тем же паролем, что у контекста `owner`. */
export async function ownerInPage(page: Page, site: SiteOrg, origin: string) {
  await signIn(page.request, origin, site.ownerLogin, OWN_PASSWORD);
}

/**
 * Опубликовать сайт через API: первый вход создаёт черновик по шаблону, `extra` — блоки, которых в шаблоне нет
 * (перед подвалом), публикация — с согласием.
 */
export async function publishByApi(
  site: SiteOrg,
  origin: string,
  extra: Record<string, unknown>[] = [],
) {
  const opened = await site.owner.post('/api/org/site/open', { headers: { origin } });
  expect(opened.status(), await opened.text()).toBe(200);
  const { draft, ...state } = (await opened.json()) as {
    version: number;
    draft: { blocks: unknown[] };
  };
  let version = state.version;
  if (extra.length) {
    const blocks = [...draft.blocks.slice(0, -1), ...extra, ...draft.blocks.slice(-1)];
    const saved = await site.owner.put('/api/org/site/draft', {
      headers: { origin },
      data: { version, draft: { ...draft, blocks } },
    });
    expect(saved.status(), await saved.text()).toBe(200);
    ({ version } = (await saved.json()) as { version: number });
  }
  const res = await site.owner.post('/api/org/site/publish', {
    headers: { origin },
    data: { version, rules: true },
  });
  expect(res.status(), await res.text()).toBe(200);
}

/**
 * Посетитель без входа — свой контекст браузера, без сеанса владельца. Свой адрес (X-Forwarded-For): предел
 * «3 жалобы в час» считается по адресу, без заголовка счёт общий у всех тестов.
 */
export async function visitorPage(browser: Browser, baseURL: string) {
  const part = () => 1 + Math.floor(Math.random() * 254);
  // Экран — как у проекта: на проекте mobile посетитель смотрит сайт с телефона.
  const { viewport, isMobile, hasTouch, userAgent, deviceScaleFactor } = test.info().project.use;
  const ctx = await browser.newContext({
    baseURL,
    viewport,
    isMobile,
    hasTouch,
    userAgent,
    deviceScaleFactor,
    extraHTTPHeaders: { 'x-forwarded-for': `198.18.${part()}.${part()}` },
  });
  opened.push(() => ctx.close());
  return ctx.newPage();
}
