import type { FakeTelegram } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { fillTemplate, TELEGRAM_TEMPLATE_DEFAULTS } from '@buhuchet/domain';
import {
  ApiError,
  Contractor,
  ContractorPage,
  ContractorPagesEnabled,
  PublicPage,
} from '@buhuchet/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiRequest,
  createStaffFixture,
  linkTelegram,
  signIn,
  TEST_ORIGIN,
  TEST_PASSWORD,
} from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/**
 * Экран ввода кода: подсказки — только «Что это за страница?» (раздел `cpHelp` наполнен). Ни о
 * контрагенте, ни об организации до кода в ответе нет (docs/deviations.md п. К-21): ответы сверяются
 * целиком (`toEqual`).
 */
const CODE = {
  state: 'code',
  help: { what: expect.any(String), whatX: expect.any(String) },
};

const PHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

describe.skipIf(!databaseAvailable())('Страница контрагента: методы API', () => {
  let f: Fixture;
  let owner: string;
  let chief: string;
  let acc: string;
  let senior: string;
  let ownerB: string;
  /** Контрагент бухгалтера acc-a и контрагент главного бухгалтера (бухгалтеру не виден). */
  let cpAcc: Contractor;
  let cpOther: Contractor;

  const employee = (login: string) => f.people[login]!.employeeId;
  const call = (method: 'GET' | 'POST' | 'PUT', path: string, cookie?: string, body?: unknown) =>
    apiRequest(f.app, method, path, cookie, body);
  const failure = async (res: Response) => ApiError.parse(await res.json()).error;
  const block = async (res: Response, status = 200) => {
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(status);
    return ContractorPage.parse(await res.json());
  };
  const page = (cookie: string, id: string) => call('GET', `/api/contractors/${id}/page`, cookie);
  const act = (cookie: string, id: string, action: string, body?: unknown) =>
    call(
      action === 'sections' ? 'PUT' : 'POST',
      `/api/contractors/${id}/page/${action}`,
      cookie,
      body,
    );
  const features = (orgId: string, value: Record<string, boolean>) =>
    f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: value })
      .where(eq(schema.orgSettings.orgId, orgId));
  const contractor = async (name: string, inn: string, responsible: string) => {
    const res = await call('POST', '/api/contractors', owner, {
      name,
      inn,
      phone: '+996505890076',
      kind: 'regular',
      formCode: 'ФС-01',
      regimeCode: 'РЕЖ-01',
      gked: '46.34.0',
      gkedExtra: [],
      bases: [],
      startDate: '2024-07-16',
      responsibleEmployeeId: responsible,
      tariff: { amount: 0, period: 'M' },
    });
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
    return Contractor.parse(await res.json());
  };
  const history = (contractorId: string) =>
    f.t.admin.db
      .select({ action: schema.auditLog.action, changes: schema.auditLog.changes })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.contractorId, contractorId),
          eq(schema.auditLog.entity, 'contractor_page'),
        ),
      )
      .orderBy(asc(schema.auditLog.at), asc(schema.auditLog.id));
  const pageRow = async (contractorId: string) => {
    const [row] = await f.t.admin.db
      .select()
      .from(schema.contractorPages)
      .where(eq(schema.contractorPages.contractorId, contractorId));
    return row!;
  };
  /** Снять перерыв, отметку «страница закрыта» и счёт неверных кодов за сутки. */
  const resetLock = async (contractorId: string) => {
    await f.t.admin.db.execute(sql`delete from rate_limits where kind = 'cp_page_fail'`);
    await f.t.admin.db
      .update(schema.contractorPages)
      .set({ failures: 0, lockedUntil: null, closedAt: null })
      .where(eq(schema.contractorPages.contractorId, contractorId));
  };
  /** Сообщение в Telegram о закрытой странице (решение заказчика 07.11.2026, Р-5 А). */
  const closedMessage = (chatId: number, contractorName: string) => ({
    chatId,
    text: `${fillTemplate(TELEGRAM_TEMPLATE_DEFAULTS.tgPageClosed, {
      контрагент: contractorName,
      неверных: 5,
    })}\n\nОткрыть в Buhuchet.kg: http://localhost:3000/app/cps/all`,
    options: { disableLinkPreview: true },
  });

  /** Страница без входа: без cookie сеанса, со своим cookie страницы, адресом и браузером. */
  const visit = (path: string, options: { cookie?: string; ua?: string } = {}) =>
    f.app.request(`/api/page/${path}`, {
      headers: {
        ...(options.cookie ? { cookie: options.cookie } : {}),
        ...(options.ua ? { 'user-agent': options.ua } : {}),
      },
    });
  const visited = async (path: string, options: { cookie?: string; ua?: string } = {}) => {
    const res = await visit(path, options);
    expect(res.status, await res.clone().text()).toBe(200);
    return PublicPage.parse(await res.json());
  };
  const enter = (path: string, code: unknown, ip = '198.51.100.1') =>
    f.app.request(`/api/page/${path}/code`, {
      method: 'POST',
      headers: {
        origin: TEST_ORIGIN,
        'content-type': 'application/json',
        'x-forwarded-for': `${ip}, 10.0.0.1`,
      },
      body: JSON.stringify({ code }),
    });
  const wrongOf = (code: string) => (code === '000000' ? '111111' : '000000');

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    await features(f.a.orgId, { cppage: true, fee: true });
    await features(f.b.orgId, { cppage: true });
    // «Старший» видит всех контрагентов, но права «Управлять страницей» у него нет.
    await f.t.admin.db
      .update(schema.roleScopes)
      .set({ scope: 'all' })
      .where(eq(schema.roleScopes.roleId, f.roleIds.senior));
    [owner, chief, acc, senior, ownerB] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'chief-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
      signIn(f.app, 'senior-a', TEST_PASSWORD),
      signIn(f.app, 'owner-b', TEST_PASSWORD),
    ]);
    cpAcc = await contractor('ОсОО «Ала-Тоо Трейд»', '03744097401851', employee('acc-a'));
    cpOther = await contractor('ИП Садыков', '03744097401852', employee('chief-a'));
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('без входа блок не отдаётся; функция выключена — 403; чужой контрагент — 404', async () => {
    expect((await call('GET', `/api/contractors/${cpAcc.id}/page`)).status).toBe(401);
    expect((await page(acc, cpOther.id)).status).toBe(404);
    expect((await page(ownerB, cpAcc.id)).status).toBe(404);
    expect((await act(ownerB, cpAcc.id, 'enable')).status).toBe(404);
    expect((await page(owner, 'не-номер')).status).toBe(400);
    await features(f.a.orgId, { fee: true });
    const res = await page(owner, cpAcc.id);
    expect(res.status).toBe(403);
    expect((await failure(res)).code).toBe('cppage_off');
    await features(f.a.orgId, { cppage: true, fee: true });
  });

  it('до включения: блок без ссылки и кода, разделы организации с учётом функций', async () => {
    const before = await block(await page(owner, cpAcc.id));
    expect(before).toMatchObject({
      featureOn: true,
      enabled: false,
      archived: false,
      link: null,
      code: null,
      version: null,
      manage: null,
      send: 'page_off',
      whatsApp: null,
    });
    // «Деньги на налоги» и «Показатели» — только при своих функциях.
    expect(before.sections).toEqual(['pay', 'reports', 'fee', 'contacts', 'dash', 'msg']);
  });

  it('«Включить» — право «Управлять страницей»: ссылка, код из 6 цифр, сообщение WhatsApp, история', async () => {
    const refused = await act(acc, cpAcc.id, 'enable');
    expect(refused.status).toBe(403);
    expect((await failure(refused)).code).toBe('page_manage_right');

    const on = await block(await act(owner, cpAcc.id, 'enable'));
    expect(on.enabled).toBe(true);
    expect(on.code).toMatch(/^\d{6}$/);
    expect(on.link).toBe('http://localhost:3000/org-a/inn/03744097401851');
    expect(on.whatsApp?.phone).toBe('+996505890076');
    expect(on.whatsApp?.text).toContain(on.link);
    expect(on.whatsApp?.text).toContain(on.code);
    expect(on.whatsApp?.text).toContain('ОсОО «Ала-Тоо Трейд»');
    // Повторное «Включить» ничего не меняет: тот же код, одна запись истории.
    const again = await block(await act(chief, cpAcc.id, 'enable'));
    expect(again.code).toBe(on.code);
    const log = await history(cpAcc.id);
    expect(log.map((h) => h.action)).toEqual(['page_on']);
  });

  it('ответственный бухгалтер без права видит код и может скопировать и отправить ссылку', async () => {
    const mine = await block(await page(acc, cpAcc.id));
    expect(mine).toMatchObject({ enabled: true, manage: 'page_manage_right', send: null });
    expect(mine.code).toMatch(/^\d{6}$/);
    expect(mine.whatsApp).not.toBeNull();
    await block(await act(acc, cpAcc.id, 'copied'));
    await block(await act(acc, cpAcc.id, 'sent'));
    for (const action of ['code', 'disable']) {
      const res = await act(acc, cpAcc.id, action);
      expect(res.status).toBe(403);
      expect((await failure(res)).code).toBe('page_manage_right');
    }
    // Видит контрагента, но не ответственный и без права — отправить нельзя.
    const other = await block(await page(senior, cpAcc.id));
    expect(other).toMatchObject({ send: 'page_send_right', whatsApp: null });
    const res = await act(senior, cpAcc.id, 'copied');
    expect(res.status).toBe(403);
    expect((await failure(res)).code).toBe('page_send_right');
    // Код копирует каждый, кто видит его в блоке (прототип v86): нажатие пишется в историю.
    expect(other.code).toBe(mine.code);
    await block(await act(senior, cpAcc.id, 'code-copied'));
    // Нажатия подряд тем же сотрудником — одна запись; у другого сотрудника — своя.
    await block(await act(senior, cpAcc.id, 'code-copied'));
    await block(await act(acc, cpAcc.id, 'code-copied'));
    const actions = (await history(cpAcc.id)).map((h) => h.action);
    expect(actions).toEqual([
      'page_on',
      'page_copy',
      'page_send',
      'page_code_copy',
      'page_code_copy',
    ]);
  });

  it('«Разделы страницы»: с версией, только разделы организации', async () => {
    const before = await block(await page(owner, cpAcc.id));
    const saved = await block(
      await act(owner, cpAcc.id, 'sections', { hiddenSections: ['fee'], version: before.version }),
    );
    expect(saved.hiddenSections).toEqual(['fee']);
    expect(saved.version).toBe(before.version! + 1);
    // Устаревшая версия — «запись изменена другим пользователем».
    const stale = await act(owner, cpAcc.id, 'sections', {
      hiddenSections: [],
      version: before.version,
    });
    expect(stale.status).toBe(409);
    // «Деньги на налоги» организация не показывает (функция выключена) — скрыть нельзя.
    const absent = await act(owner, cpAcc.id, 'sections', {
      hiddenSections: ['money'],
      version: saved.version,
    });
    expect(absent.status).toBe(400);
    for (const bad of [
      { hiddenSections: ['fee', 'fee'], version: saved.version },
      { hiddenSections: ['nothing'], version: saved.version },
      { hiddenSections: [] },
    ]) {
      expect((await act(owner, cpAcc.id, 'sections', bad)).status).toBe(400);
    }
    const refused = await act(acc, cpAcc.id, 'sections', {
      hiddenSections: [],
      version: saved.version,
    });
    expect(refused.status).toBe(403);
    // Ни разу не включённая страница — 404.
    expect(
      (await act(owner, cpOther.id, 'sections', { hiddenSections: [], version: 1 })).status,
    ).toBe(404);
  });

  it('по ссылке без входа: ввод кода, неверный код, верный — cookie этой ссылки на 1 день', async () => {
    const path = `org-a/${cpAcc.inn}`;
    const code = (await pageRow(cpAcc.id)).code;
    const first = await visit(path);
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(first.headers.get('x-robots-tag')).toContain('noindex');
    // До кода — только «Что это за страница?» и объяснение (доработки 15.11.2026, прототип v120; текст — v135).
    expect(PublicPage.parse(await first.json())).toEqual({
      state: 'code',
      help: {
        what: 'Что это за страница?',
        whatX:
          'Здесь бухгалтер показывает ваши отчёты, налоги и оплату. Код запоминается в этом браузере на 1 день.',
      },
    });
    // Код не попадает в ответ страницы без входа ни в каком виде.
    expect(JSON.stringify(await (await visit(path)).json())).not.toContain(code);

    const format = await enter(path, '12345');
    expect(format.status).toBe(400);
    const wrong = await enter(path, wrongOf(code));
    expect(wrong.status).toBe(403);
    // Остаток — меньший из двух: по ссылке 4, по адресу 2 (docs/deviations.md п. О-1).
    expect(await failure(wrong)).toMatchObject({
      code: 'page_code_wrong',
      message: 'Неверный код. Осталось попыток: 2',
      details: { triesLeft: 2 },
    });

    const ok = await enter(path, code);
    expect(ok.status).toBe(200);
    const setCookie = ok.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(/^bh_page=[A-Za-z0-9_-]+;/);
    expect(setCookie).toContain(`Path=/org-a/inn/${cpAcc.inn}`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    // Код запоминается на 1 день (доработки 14.11.2026, блок 6; было 30 дней).
    expect(setCookie).toContain('Max-Age=86400');
    const cookie = setCookie.split(';')[0]!;
    // Верный код сбросил счёт неверных.
    expect((await pageRow(cpAcc.id)).failures).toBe(0);

    const open = await visited(path, { cookie, ua: PHONE_UA });
    expect(open.state).toBe('open');
    if (open.state !== 'open') return;
    expect(open.page.contractor).toMatchObject({ name: 'ОсОО «Ала-Тоо Трейд»', inn: cpAcc.inn });
    expect(open.page.org).toEqual({ name: 'Организация А', logo: null, phone: null });
    // «Оплата за обслуживание» скрыта у этого контрагента.
    expect(open.page.sections).toEqual(['pay', 'reports', 'contacts', 'dash', 'msg']);
    const opened = (await history(cpAcc.id)).filter((h) => h.action === 'page_open');
    expect(opened).toHaveLength(1);
    expect(opened[0]!.changes).toEqual([{ field: 'device', to: 'Телефон · Safari' }]);
    // «Последнее открытие» в блоке карточки.
    const card = await block(await page(owner, cpAcc.id));
    expect(card.lastDevice).toBe('Телефон · Safari');
    expect(card.lastOpenAt).not.toBeNull();

    // Cookie подходит только к своей ссылке, выдуманный — как без cookie.
    expect(await visited(`org-a/${cpOther.inn}`, { cookie })).toEqual({ state: 'unavailable' });
    expect(await visited(path, { cookie: 'bh_page=not-a-token' })).toEqual(CODE);
    expect(await visited(path, { cookie: `bh_page=${'A'.repeat(43)}` })).toEqual(CODE);
  });

  it('без сеанса открыты только три пути страницы: другие пути под /api/page/ — 401', async () => {
    for (const path of [
      `/api/page/org-a/${cpAcc.inn}/code/more`,
      `/api/page/org-a`,
      `/api/page/org-a/${cpAcc.inn}/other`,
      `/api/page/org-a/${cpAcc.inn}/files`,
      `/api/page/org-a/${cpAcc.inn}/files/x/y`,
    ]) {
      expect((await f.app.request(path)).status, path).toBe(401);
    }
  });

  it('«Страница недоступна»: неизвестный адрес или ИНН, чужая организация, не включена', async () => {
    for (const path of [
      `org-x/${cpAcc.inn}`,
      'org-a/00000000000000',
      `org-b/${cpAcc.inn}`,
      `org-a/${cpOther.inn}`,
      `ORG-A/${cpAcc.inn}`,
      'org-a/12',
    ]) {
      expect(await visited(path), path).toEqual({ state: 'unavailable' });
      const res = await enter(path, '123456');
      expect(res.status, path).toBe(404);
      expect((await failure(res)).code).toBe('page_unavailable');
    }
  });

  it('5 неверных кодов за сутки с любых адресов — страница закрыта до «Сменить код», ответственному — Telegram', async () => {
    // Решение заказчика 07.11.2026, Р-5 А (docs/deviations.md п. О-21).
    const path = `org-a/${cpAcc.inn}`;
    const code = (await pageRow(cpAcc.id)).code;
    await resetLock(cpAcc.id);
    const tg = f.deps.telegram as FakeTelegram;
    await linkTelegram(f.app, acc, 7101, 'acc_tg');
    tg.sent.length = 0;
    let cookie = '';
    for (let i = 1; i <= 4; i++) {
      expect((await enter(path, wrongOf(code), `198.51.100.${10 + i}`)).status).toBe(403);
      // Верный код между неверными счёт за сутки не сбрасывает; браузер запомнен.
      if (i === 2) {
        const ok = await enter(path, code, '198.51.100.30');
        expect(ok.status).toBe(200);
        cookie = (ok.headers.get('set-cookie') ?? '').split(';')[0]!;
      }
    }
    const last = await enter(path, wrongOf(code), '198.51.100.15');
    expect(last.status).toBe(429);
    expect(await failure(last)).toMatchObject({ code: 'page_closed', message: 'Страница закрыта' });
    // Закрыта и для верного кода, и для запомненного браузера.
    const right = await enter(path, code, '198.51.100.2');
    expect(right.status).toBe(429);
    expect((await failure(right)).code).toBe('page_closed');
    expect(await visited(path, { cookie })).toEqual({ state: 'closed' });
    expect(await visited(path)).toEqual({ state: 'closed' });
    // Запись в истории и сообщение ответственному — по одному разу.
    expect((await history(cpAcc.id)).filter((h) => h.action === 'page_close')).toHaveLength(1);
    expect(tg.sent).toEqual([closedMessage(7101, 'ОсОО «Ала-Тоо Трейд»')]);
    const card = await block(await page(owner, cpAcc.id));
    expect(card).toMatchObject({ enabled: true, closed: true });

    // «Сменить код» открывает страницу снова: новый код подходит.
    const changed = await block(await act(chief, cpAcc.id, 'code'));
    expect(changed.closed).toBe(false);
    expect(await visited(path, { cookie })).toEqual(CODE);
    expect((await enter(path, changed.code, '198.51.100.31')).status).toBe(200);
    expect(tg.sent).toHaveLength(1);
  });

  it('нет ответственного с Telegram — сообщение о закрытой странице получает владелец', async () => {
    const tg = f.deps.telegram as FakeTelegram;
    await linkTelegram(f.app, owner, 7102, 'owner_tg');
    // У главного бухгалтера Telegram не привязан.
    const cp = await contractor('ИП Абдыкадыров', '03744097401860', employee('chief-a'));
    const on = await block(await act(owner, cp.id, 'enable'));
    tg.sent.length = 0;
    for (let i = 1; i <= 5; i++) await enter(`org-a/${cp.inn}`, wrongOf(on.code!), `192.0.2.${i}`);
    expect(await visited(`org-a/${cp.inn}`)).toEqual({ state: 'closed' });
    expect(tg.sent).toEqual([closedMessage(7102, 'ИП Абдыкадыров')]);
  });

  it('5 неверных подряд дольше суток — ввод закрыт на 15 минут, запись в истории', async () => {
    const path = `org-a/${cpAcc.inn}`;
    const code = (await pageRow(cpAcc.id)).code;
    await resetLock(cpAcc.id);
    // С разных адресов: с одного ввод закрылся бы раньше — на третьем неверном (п. Е-2).
    for (let i = 1; i <= 4; i++) await enter(path, wrongOf(code), `198.51.100.${40 + i}`);
    // Первые четыре — больше суток назад: за сутки неверный один, подряд — пять.
    await f.t.admin.db.execute(
      sql`update rate_limits set at = now() - interval '25 hours' where kind = 'cp_page_fail'`,
    );
    const last = await enter(path, wrongOf(code), '198.51.100.45');
    expect(last.status).toBe(429);
    const locked = await failure(last);
    expect(locked.code).toBe('page_locked');
    const until = new Date((locked.details as { lockedUntil: string }).lockedUntil).getTime();
    expect(until - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(until - Date.now()).toBeLessThanOrEqual(15 * 60_000 + 5_000);
    // Закрыт и верный код; страница показывает перерыв.
    expect((await enter(path, code, '198.51.100.2')).status).toBe(429);
    expect(await visited(path)).toEqual({
      state: 'locked',
      lockedUntil: expect.any(String),
    });
    const locks = (await history(cpAcc.id)).filter((h) => h.action === 'page_lock');
    expect(locks).toHaveLength(1);
    await resetLock(cpAcc.id);
  });

  it('3 неверных кода за час с одного адреса — час закрыто с этого адреса', async () => {
    // Решение заказчика 30.10.2026 (docs/deviations.md п. Е-2): 3 с адреса, по ссылке — 5 подряд.
    const path = `org-a/${cpAcc.inn}`;
    const code = (await pageRow(cpAcc.id)).code;
    const ip = '203.0.113.7';
    await resetLock(cpAcc.id);
    let last: Response | null = null;
    for (let i = 1; i <= 3; i++) {
      last = await enter(path, wrongOf(code), ip);
      if (i < 3) expect(last.status).toBe(403);
    }
    expect(last!.status).toBe(429);
    const locked = await failure(last!);
    expect(locked.code).toBe('page_ip_locked');
    const until = new Date((locked.details as { lockedUntil: string }).lockedUntil).getTime();
    expect(until - Date.now()).toBeGreaterThan(59 * 60_000);
    expect(until - Date.now()).toBeLessThanOrEqual(60 * 60_000 + 5_000);
    expect((await enter(path, code, ip)).status).toBe(429);
    // С другого адреса верный код подходит.
    expect((await enter(path, code, '203.0.113.8')).status).toBe(200);
    await resetLock(cpAcc.id);
  });

  it('перебор ИНН: с адреса до 20 разных ИНН за час, сверх — одинаковый ответ для любой страницы (Н-23, П21)', async () => {
    const ip = '203.0.113.40';
    const from = (path: string) =>
      f.app.request(`/api/page/${path}`, { headers: { 'x-forwarded-for': ip } });
    const code = (await pageRow(cpAcc.id)).code;
    await resetLock(cpAcc.id);
    // Вторая включённая страница: её ИНН с этого адреса ещё не открывали.
    const cpLimit = await contractor('ОсОО «Предел»', '03744097401869', employee('chief-a'));
    await block(await act(owner, cpLimit.id, 'enable'));
    // Своя страница — первый ИНН; её повтор место не занимает.
    expect(PublicPage.parse(await (await from(`org-a/${cpAcc.inn}`)).json()).state).toBe('code');
    for (let i = 1; i < 20; i++) {
      const inn = `0200000000${String(i).padStart(4, '0')}`;
      expect(PublicPage.parse(await (await from(`org-a/${inn}`)).json()), inn).toEqual({
        state: 'unavailable',
      });
      expect(PublicPage.parse(await (await from(`org-a/${cpAcc.inn}`)).json()).state).toBe('code');
    }
    // 21-й ИНН: несуществующая и существующая страница отвечают одинаково, до поиска страницы.
    const tooMany = { state: 'too_many' };
    expect(PublicPage.parse(await (await from('org-a/02000000009999')).json())).toEqual(tooMany);
    expect(PublicPage.parse(await (await from(`org-a/${cpLimit.inn}`)).json())).toEqual(tooMany);
    expect(PublicPage.parse(await (await from(`org-b/${cpAcc.inn}`)).json())).toEqual(tooMany);
    const limitCode = (await pageRow(cpLimit.id)).code;
    for (const [path, tried] of [
      [`org-a/${cpLimit.inn}`, limitCode],
      ['org-a/02000000009999', code],
    ] as const) {
      const res = await enter(path, tried, ip);
      expect(res.status, path).toBe(429);
      expect(await failure(res)).toMatchObject({
        code: 'page_inn_limited',
        message: 'Слишком много попыток, попробуйте позже',
      });
    }
    // «Забыли код?» и «Помощь» → «код» с этого адреса — тот же отказ для любой страницы.
    for (const path of [`org-a/${cpLimit.inn}`, 'org-a/02000000009999']) {
      const res = await f.app.request(`/api/page/${path}/forgot`, {
        method: 'POST',
        headers: { origin: TEST_ORIGIN, 'x-forwarded-for': ip },
      });
      expect(res.status, path).toBe(429);
      expect((await failure(res)).code).toBe('page_inn_limited');
    }
    // Уже открытый за час ИНН открывается и дальше; верный код с этого адреса подходит.
    expect(PublicPage.parse(await (await from(`org-a/${cpAcc.inn}`)).json()).state).toBe('code');
    expect((await enter(`org-a/${cpAcc.inn}`, code, ip)).status).toBe(200);
    // Другой адрес считает свои ИНН.
    const other = await f.app.request(`/api/page/org-a/${cpLimit.inn}`, {
      headers: { 'x-forwarded-for': '203.0.113.41' },
    });
    expect(PublicPage.parse(await other.json()).state).toBe('code');
    // В базе — только хеши адреса и ссылки.
    const rows = await f.t.admin.db.execute<{ subject: string }>(
      sql`select subject from rate_limits where kind like 'cp_inn_ip%'`,
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.subject).not.toContain('203.0.113');
      expect(r.subject).not.toContain(cpAcc.inn);
    }
    await resetLock(cpAcc.id);
  });

  it('«Сменить код»: прежний код и запомненные браузеры перестают действовать', async () => {
    const path = `org-a/${cpAcc.inn}`;
    const oldCode = (await pageRow(cpAcc.id)).code;
    const ok = await enter(path, oldCode, '198.51.100.3');
    const cookie = (ok.headers.get('set-cookie') ?? '').split(';')[0]!;
    expect((await visited(path, { cookie })).state).toBe('open');

    const before = await pageRow(cpAcc.id);
    const codesBefore = (await history(cpAcc.id)).filter((h) => h.action === 'page_code').length;
    const changed = await block(await act(chief, cpAcc.id, 'code'));
    const after = await pageRow(cpAcc.id);
    expect(after.codeVersion).toBe(before.codeVersion + 1);
    expect(changed.code).toBe(after.code);
    expect(await visited(path, { cookie })).toEqual(CODE);
    if (after.code !== oldCode) {
      expect((await enter(path, oldCode, '198.51.100.3')).status).toBe(403);
    }
    // Сам код в историю не пишется.
    const log = await history(cpAcc.id);
    expect(log.filter((h) => h.action === 'page_code')).toHaveLength(codesBefore + 1);
    expect(JSON.stringify(log)).not.toContain(after.code);
  });

  it('«Выключить»: ссылка не открывается, код сменить и ссылку отправить нельзя', async () => {
    const off = await block(await act(owner, cpAcc.id, 'disable'));
    expect(off).toMatchObject({ enabled: false, link: null, code: null, send: 'page_off' });
    expect(await visited(`org-a/${cpAcc.inn}`)).toEqual({ state: 'unavailable' });
    for (const action of ['code', 'copied', 'code-copied']) {
      const res = await act(owner, cpAcc.id, action);
      expect(res.status, action).toBe(409);
      expect((await failure(res)).code).toBe('page_off');
    }
    // Повторное «Выключить» ничего не пишет.
    await block(await act(owner, cpAcc.id, 'disable'));
    const offs = (await history(cpAcc.id)).filter((h) => h.action === 'page_off');
    expect(offs).toHaveLength(1);
    // Включить снова — новый номер кода, скрытые разделы остаются.
    const before = await pageRow(cpAcc.id);
    const on = await block(await act(owner, cpAcc.id, 'enable'));
    expect(on.hiddenSections).toEqual(['fee']);
    expect((await pageRow(cpAcc.id)).codeVersion).toBe(before.codeVersion + 1);
  });

  it('архивный контрагент: страница недоступна, включить нельзя', async () => {
    const cp = await contractor('ОсОО «Архив»', '03744097401853', employee('chief-a'));
    await block(await act(owner, cp.id, 'enable'));
    await f.t.admin.db
      .update(schema.contractors)
      .set({ serviceStatus: 'archived' })
      .where(eq(schema.contractors.id, cp.id));
    const card = await block(await page(owner, cp.id));
    expect(card).toMatchObject({ archived: true, enabled: false, manage: 'page_archived' });
    expect(await visited(`org-a/${cp.inn}`)).toEqual({ state: 'unavailable' });
    const res = await act(owner, cp.id, 'enable');
    expect(res.status).toBe(409);
    expect((await failure(res)).code).toBe('page_archived');
  });

  it('«Включить страницу» у выбранных: у каждого свой код, пропуск включённых и чужих', async () => {
    const one = await contractor('ИП Токтогулов', '03744097401854', employee('acc-a'));
    const two = await contractor('ОсОО «Нарын»', '03744097401855', employee('chief-a'));
    const ids = [one.id, two.id, cpAcc.id];
    const refused = await call('POST', '/api/contractor-pages/enable', acc, { ids });
    expect(refused.status).toBe(403);
    const res = await call('POST', '/api/contractor-pages/enable', owner, { ids });
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    expect(ContractorPagesEnabled.parse(await res.json())).toEqual({ enabled: 2, skipped: 1 });
    const [a, b] = [await pageRow(one.id), await pageRow(two.id)];
    expect(a.enabled && b.enabled).toBe(true);
    expect(a.code).toMatch(/^\d{6}$/);
    expect((await history(one.id)).map((h) => h.action)).toEqual(['page_on']);
    // Чужая организация: её контрагенты не найдены — пропущены.
    const other = await call('POST', '/api/contractor-pages/enable', ownerB, { ids: [one.id] });
    expect(ContractorPagesEnabled.parse(await other.json())).toEqual({ enabled: 0, skipped: 1 });
    for (const bad of [{ ids: [] }, { ids: [one.id, one.id] }, { ids: ['x'] }, {}]) {
      expect((await call('POST', '/api/contractor-pages/enable', owner, bad)).status).toBe(400);
    }
  });
});
