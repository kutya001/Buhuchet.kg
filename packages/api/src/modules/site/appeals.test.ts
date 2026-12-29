import type { FakeTelegram } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  Contractor,
  ContractorPage,
  PublicPage,
  SiteAppealCard,
  SiteAppealCounts,
  SiteAppealList,
  SiteAppealReplied,
  SiteState,
} from '@buhuchet/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  apiRequest,
  createStaffFixture,
  linkTelegram,
  signIn,
  TEST_ORIGIN,
  TEST_PASSWORD,
} from '../../testing';
import { siteAppealRepeatJob } from './jobs';

/*
 * Обращения с сайта и сообщения контрагентов (доработки 20.12.2026, сайт П8, П9): форма без входа с пределами,
 * вкладка «Обращения с сайта» — право, функция, область и чужая организация, — «Написать бухгалтеру», ответ,
 * перенаправление адреса и действия администратора.
 */

const {
  auditLog,
  bellNotifications,
  contractors,
  orgSettings,
  orgSites,
  rolePermissions,
  siteAppealMessages,
  siteAppeals,
  telegramOutbox,
} = schema;

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

const CHAT_OWNER = 8101;
const CHAT_ACC = 8102;
const CLIENT_CHAT = 8201;
const PHONE = '+996555100201';
const HELLO = {
  kind: 'lead',
  name: 'Айбек Сыдыков',
  phone: PHONE,
  text: 'Нужен учёт',
  consent: true,
};

const fail = async (res: Response) => ApiError.parse(await res.json()).error;

describe.skipIf(!databaseAvailable())('Обращения с сайта: API', () => {
  let f: Fixture;
  let tg: FakeTelegram;
  let owner: string;
  let acc: string;
  let chief: string;
  let ownerB: string;
  let admin: string;
  let cpAcc: Contractor;
  let cpChief: Contractor;
  let grant: string;
  let ipN = 0;

  const db = () => f.t.admin.db;
  const call = (
    method: 'GET' | 'POST' | 'PUT' | 'PATCH',
    path: string,
    cookie?: string,
    body?: unknown,
  ) => apiRequest(f.app, method, path, cookie, body);
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    f.app.request(path, {
      method: 'POST',
      headers: { origin: TEST_ORIGIN, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  /** Отправить форму сайта: по умолчанию каждый раз с нового адреса. */
  const send = (body: Record<string, unknown> = {}, ip = `10.9.0.${++ipN}`, slug = 'org-a') =>
    post(`/api/site/${slug}/appeal`, { ...HELLO, ...body }, { 'x-forwarded-for': ip });
  const list = async (cookie = owner) => {
    const res = await call('GET', '/api/site-appeals', cookie);
    expect(res.status, await res.clone().text()).toBe(200);
    return SiteAppealList.parse(await res.json()).items;
  };
  const card = async (id: string, cookie = owner) => {
    const res = await call('GET', `/api/site-appeals/${id}`, cookie);
    expect(res.status, await res.clone().text()).toBe(200);
    return SiteAppealCard.parse(await res.json());
  };
  /** Действие с карточкой по её текущей версии. */
  const act = async (id: string, what: string, body: object = {}, cookie = owner) => {
    const { version } = await card(id, cookie);
    return call('POST', `/api/site-appeals/${id}/${what}`, cookie, { version, ...body });
  };
  const done = async (res: Response) => {
    expect(res.status, await res.clone().text()).toBe(200);
    return SiteAppealCard.parse(await res.json());
  };
  const bell = (userId: string, event: string) =>
    db()
      .select({ text: bellNotifications.text, target: bellNotifications.targetId })
      .from(bellNotifications)
      .where(and(eq(bellNotifications.userId, userId), eq(bellNotifications.event, event)));
  /** Довести предел до конца: ещё `n` отметок тому же субъекту. */
  const fillRate = (kind: string, n: number) =>
    db().execute(sql`insert into rate_limits (kind, subject)
      select kind, min(subject) from rate_limits, generate_series(1, ${n}::int) g
      where kind = ${kind} group by kind, g`);
  const siteState = async () =>
    SiteState.parse(await (await call('GET', '/api/org/site', owner)).json());
  const contractor = async (name: string, inn: string, responsible: string, extra: object = {}) => {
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
      responsibleEmployeeId: f.people[responsible]!.employeeId,
      tariff: { amount: 0, period: 'M' },
      ...extra,
    });
    expect(res.status, await res.clone().text()).toBe(201);
    return Contractor.parse(await res.json());
  };
  const page = (path = '', init?: object, cookie = grant) =>
    f.app.request(`/api/page/org-a/${cpAcc.inn}${path}`, { headers: { cookie }, ...init });
  const write = (text: string, cookie = grant) =>
    post(`/api/page/org-a/${cpAcc.inn}/message`, { text }, { cookie });

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(db());
    tg = f.deps.telegram as FakeTelegram;
    const features = { site: true, cppage: true, telegram: true, files: true, fee: true };
    await db().update(orgSettings).set({ features });
    // «Работать с обращениями с сайта» даёт владелец: главному бухгалтеру («все») и бухгалтеру («свои»).
    await db()
      .insert(rolePermissions)
      .values(
        ['chief', 'acc'].map((r) => ({
          orgId: f.a.orgId,
          roleId: f.templateRole(f.a, r),
          permissionId: 'siteAppeals',
        })),
      )
      .onConflictDoNothing();
    owner = await signIn(f.app, 'owner-a', TEST_PASSWORD);
    acc = await signIn(f.app, 'acc-a', TEST_PASSWORD);
    chief = await signIn(f.app, 'chief-a', TEST_PASSWORD);
    ownerB = await signIn(f.app, 'owner-b', TEST_PASSWORD);
    admin = await signIn(f.app, 'platform-admin', TEST_PASSWORD);
    await linkTelegram(f.app, owner, CHAT_OWNER);
    await linkTelegram(f.app, acc, CHAT_ACC);
    expect((await call('POST', '/api/org/site/open', owner)).status).toBe(200);
    const first = await siteState();
    const draft = structuredClone(first.draft) as { blocks: Record<string, unknown>[] };
    const base = { hide: false, w: 12, h: 0, bg: '', an: '', ic: '' };
    // Шаблоны сайтов в этой базе не загружены: «Услуги» и «Написать нам» — перед подвалом.
    draft.blocks.splice(
      -1,
      0,
      {
        ...base,
        id: 'b-srv',
        k: 'services',
        title: 'Услуги',
        items: [{ name: 'Учёт', desc: '', price: '', ic: '' }],
      },
      { ...base, id: 'b-wr', k: 'write', title: 'Написать нам', text: '', lead: true, q: true },
    );
    const saved = await call('PUT', '/api/org/site/draft', owner, {
      version: first.version,
      draft,
    });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const s = await siteState();
    const pub = await call('POST', '/api/org/site/publish', owner, {
      version: s.version,
      rules: true,
    });
    expect(pub.status, await pub.clone().text()).toBe(200);

    cpAcc = await contractor('ОсОО «Ала-Тоо Трейд»', '03744097401851', 'acc-a');
    cpChief = await contractor('ОсОО «Нарын Строй»', '02510199910105', 'chief-a');
    const on = await call('POST', `/api/contractors/${cpAcc.id}/page/enable`, owner);
    const { code } = ContractorPage.parse(await on.json());
    const opened = await post(`/api/page/org-a/${cpAcc.inn}/code`, { code });
    expect(opened.status).toBe(200);
    grant = (opened.headers.get('set-cookie') ?? '').split(';')[0]!;
  });

  beforeEach(async () => {
    await db().delete(siteAppealMessages);
    await db().delete(siteAppeals);
    await db().delete(bellNotifications);
    await db().delete(telegramOutbox);
    await db().execute(sql`delete from rate_limits where kind in
      ('site_appeal', 'site_appeal_site', 'site_seen', 'cp_message')`);
    await db().update(orgSites).set({ spamPhones: [], recipients: null, writesOff: false });
    tg.sent.length = 0;
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('заявка с сайта: «Новое» в списке, владельцу — Telegram и колокольчик без телефона и текста', async () => {
    const res = await send({ tg: 'aibek_s', firm: 'ИП Сыдыков', needs: ['Учёт', 'Чужая услуга'] });
    expect(res.status, await res.clone().text()).toBe(200);
    const [a, ...rest] = await list();
    expect(rest).toHaveLength(0);
    expect(a).toMatchObject({
      kind: 'lead',
      name: 'Айбек Сыдыков',
      firm: 'ИП Сыдыков',
      status: 'new',
    });
    const full = await card(a!.id);
    expect(full.tg).toBe('@aibek_s');
    expect(full.telegram).toBe('aibek_s');
    expect(full.needs).toEqual(['Учёт']);
    expect(decodeURIComponent(full.whatsApp ?? '')).toContain('Здравствуйте, Айбек!');
    expect(full.history.map((h) => h.action)).toContain('create');

    const text = 'Новое обращение с сайта: заявка, Айбек Сыдыков';
    expect(await bell(f.a.ownerUserId, 'site_appeal')).toEqual([{ text, target: a!.id }]);
    expect(await bell(f.people['acc-a']!.userId, 'site_appeal')).toEqual([]);
    const sent = tg.sent.filter((m) => m.chatId === CHAT_OWNER);
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent)).toContain(text);
    expect(JSON.stringify(sent)).not.toContain('555');
    expect(JSON.stringify(sent)).not.toContain('Нужен учёт');
  });

  it('проверка полей: без согласия, имени, вопроса без текста, неверный телефон и Telegram — 400', async () => {
    for (const bad of [
      { consent: false },
      { name: '  ' },
      { kind: 'q', text: '' },
      { phone: '+99655510' },
      { phone: '0555100201' },
      { tg: 'два слова' },
      { text: 'я'.repeat(1001) },
      { kind: 'cp' },
      // Сообщение бота не подделать абзацем в имени; NUL — 400, а не 500.
      { name: 'Айбек\n\nBuhuchet.kg: доступ закрыт' },
      { firm: 'ИП\u202egk.' },
      { text: 'Вопрос\u0000' },
    ]) {
      const res = await send(bad);
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    expect(await list()).toHaveLength(0);
  });

  it('ловушка — «принято» без записи; нет сайта — 404; «Написать нам» выключен — 409 без записи', async () => {
    expect((await send({ website: 'http://spam' })).status).toBe(200);
    expect(await list()).toHaveLength(0);
    expect((await send({}, undefined, 'org-b')).status).toBe(404);
    expect((await send({}, undefined, 'net-takoy')).status).toBe(404);

    const off = await call('POST', `/api/admin/sites/${f.a.orgId}/writes`, admin, { off: true });
    expect(off.status, await off.clone().text()).toBe(200);
    const res = await send();
    expect(res.status).toBe(409);
    expect((await fail(res)).code).toBe('appeal_closed');
    expect(await list()).toHaveLength(0);
    expect(
      (await call('POST', `/api/admin/sites/${f.a.orgId}/writes`, admin, { off: false })).status,
    ).toBe(200);
    expect((await send()).status).toBe(200);
    // Уже включено и организация без сайта.
    const again = await call('POST', `/api/admin/sites/${f.a.orgId}/writes`, admin, { off: false });
    expect(again.status).toBe(409);
    const none = await call('POST', `/api/admin/sites/${f.b.orgId}/writes`, admin, { off: true });
    expect(none.status).toBe(404);
    // Не администратору платформы — нет.
    expect(
      (await call('POST', `/api/admin/sites/${f.a.orgId}/writes`, owner, { off: true })).status,
    ).toBe(403);
  });

  it('пределы: четвёртое обращение за час с адреса — 429; больше 30 на сайт — 429 и с нового адреса', async () => {
    for (let i = 0; i < 3; i++) {
      expect((await send({ phone: `+99655510030${i}` }, '10.7.0.1')).status).toBe(200);
    }
    const res = await send({ phone: '+996555100309' }, '10.7.0.1');
    expect(res.status).toBe(429);
    // Кнопки «Позвонить» на сайте нет: номер организации посетителю не называем.
    const limited = await fail(res);
    expect(limited.code).toBe('appeal_rate');
    expect(limited.message).not.toMatch(/\d/);
    expect(await list()).toHaveLength(3);
    await fillRate('site_appeal_site', 30);
    expect((await send({ phone: '+996555100310' })).status).toBe(429);
    expect(await list()).toHaveLength(3);
    // Кнопка «Позвонить» есть — номер, который сайт и так показывает.
    const [site] = await db()
      .select({ published: orgSites.published })
      .from(orgSites)
      .where(eq(orgSites.orgId, f.a.orgId));
    const setPublished = (published: Record<string, unknown> | null) =>
      db().update(orgSites).set({ published }).where(eq(orgSites.orgId, f.a.orgId));
    const call1 = {
      id: 'b-call',
      k: 'call',
      text: 'Позвонить',
      v: '+996312900100',
      head: false,
      off: false,
    };
    try {
      await setPublished({ ...site!.published!, btns: [call1] });
      const shown = await fail(await send({ phone: '+996555100311' }));
      expect(shown.code).toBe('appeal_rate_phone');
      expect(shown.message.replace(/\D/g, '')).toContain('996312900100');
    } finally {
      await setPublished(site!.published);
    }
  });

  it('предел сайта — оповещение администратору платформы раз в час; предел адреса — без него', async () => {
    await linkTelegram(f.app, admin, 8103);
    const alerts = async () =>
      (await db().select({ key: telegramOutbox.dedupeKey }).from(telegramOutbox)).filter((x) =>
        x.key?.includes('site-appeals'),
      );
    await send({}, '10.7.0.9');
    await fillRate('site_appeal', 3);
    expect((await send({ phone: '+996555100401' }, '10.7.0.9')).status).toBe(429);
    expect(await alerts()).toHaveLength(0);
    await fillRate('site_appeal_site', 30);
    expect((await send({ phone: '+996555100402' })).status).toBe(429);
    expect((await send({ phone: '+996555100403' })).status).toBe(429);
    expect(await alerts()).toHaveLength(1);
  });

  it('NUL в заметке, ответе, сообщении со страницы и жалобе — 400, а не 500', async () => {
    await write('Вопрос');
    const [a] = await list();
    expect((await act(a!.id, 'note', { note: 'а\u0000' })).status).toBe(400);
    expect((await act(a!.id, 'reply', { text: 'а\u0000' })).status).toBe(400);
    expect((await write('а\u0000')).status).toBe(400);
    const complaint = { reason: 'other', text: 'а\u0000' };
    expect((await post('/api/site/org-a/complaint', complaint)).status).toBe(400);
  });

  it('кнопки нет или идут первые 30 дней неоплаты — 409 без записи', async () => {
    const [site] = await db()
      .select({ published: orgSites.published })
      .from(orgSites)
      .where(eq(orgSites.orgId, f.a.orgId));
    const noQuestion = structuredClone(site!.published!) as {
      blocks: { k: string; q?: boolean }[];
    };
    for (const b of noQuestion.blocks) if (b.k === 'write') b.q = false;
    const own = eq(orgSites.orgId, f.a.orgId);
    try {
      await db().update(orgSites).set({ published: noQuestion }).where(own);
      expect((await fail(await send({ kind: 'q' }))).code).toBe('appeal_closed');
      expect((await send()).status).toBe(200);
    } finally {
      await db().update(orgSites).set({ published: site!.published }).where(own);
    }
    const paid = schema.orgSubscriptions;
    const [before] = await db()
      .select({ paidUntil: paid.paidUntil })
      .from(paid)
      .where(eq(paid.orgId, f.a.orgId));
    const day = new Date(f.deps.clock.now().getTime() - 5 * 24 * 3_600_000);
    try {
      await db()
        .update(paid)
        .set({ paidUntil: day.toISOString().slice(0, 10) })
        .where(eq(paid.orgId, f.a.orgId));
      const res = await send({ phone: '+996555100355' });
      expect(res.status).toBe(409);
      expect((await fail(res)).code).toBe('appeal_closed');
    } finally {
      await db()
        .update(paid)
        .set({ paidUntil: before!.paidUntil })
        .where(eq(paid.orgId, f.a.orgId));
    }
    expect(await list()).toHaveLength(1);
  });

  it('повтор с того же телефона за сутки дописывается к первому, второго уведомления нет', async () => {
    expect((await send()).status).toBe(200);
    expect(
      (await send({ kind: 'q', text: 'И сколько стоит?', name: 'Нурлан', tg: 'nurlan_x' })).status,
    ).toBe(200);
    const [a, ...rest] = await list();
    expect(rest).toHaveLength(0);
    expect(a!.repeats).toBe(1);
    const full = await card(a!.id);
    expect(full.more).toMatchObject([
      { kind: 'q', text: 'И сколько стоит?', by: 'Нурлан · @nurlan_x' },
    ]);
    expect(full.tg).toBeNull();
    expect(full.history.map((h) => h.action)).toContain('ap_repeat');
    expect(tg.sent.filter((m) => m.chatId === CHAT_OWNER)).toHaveLength(1);
  });

  it('повтор после закрытия — новое обращение с уведомлением; закрытое не тронуто, следующий повтор — в новое', async () => {
    expect((await send()).status).toBe(200);
    const [old] = await list();
    // «В работе» — ещё не закрыто: дописывается, как у нового.
    await done(await act(old!.id, 'take'));
    expect((await send({ text: 'Уточнение' })).status).toBe(200);
    expect((await list()).map((x) => [x.id, x.repeats])).toEqual([[old!.id, 1]]);
    expect(tg.sent.filter((m) => m.chatId === CHAT_OWNER)).toHaveLength(1);

    const closed = await done(await act(old!.id, 'close', { result: 'answered' }));
    expect(closed.status).toBe('done');
    expect((await send({ kind: 'q', text: 'Всё-таки нужен учёт' })).status).toBe(200);
    const fresh = (await list()).filter((x) => x.id !== old!.id);
    expect(fresh).toMatchObject([{ kind: 'q', status: 'new', repeats: 0 }]);
    expect(await card(old!.id)).toMatchObject({ status: 'done', version: closed.version });
    expect(tg.sent.filter((m) => m.chatId === CHAT_OWNER)).toHaveLength(2);
    expect((await bell(f.a.ownerUserId, 'site_appeal')).map((b) => b.target)).toContain(
      fresh[0]!.id,
    );

    expect((await send({ text: 'И ещё' })).status).toBe(200);
    const all = await list();
    expect(all).toHaveLength(2);
    expect(all.find((x) => x.id === fresh[0]!.id)!.repeats).toBe(1);
  });

  it('право и функция: без права — 403, обе функции выключены — 403, чужая организация не видна', async () => {
    await send();
    const [a] = await list();
    const senior = await signIn(f.app, 'senior-a', TEST_PASSWORD);
    expect((await call('GET', '/api/site-appeals', senior)).status).toBe(403);
    expect((await call('GET', '/api/site-appeals')).status).toBe(401);
    expect(await list(ownerB)).toEqual([]);
    expect((await call('GET', `/api/site-appeals/${a!.id}`, ownerB)).status).toBe(404);
    expect(
      (await call('POST', `/api/site-appeals/${a!.id}/take`, ownerB, { version: a!.version }))
        .status,
    ).toBe(404);
    await db()
      .update(orgSettings)
      .set({ features: { site: false, cppage: false } })
      .where(eq(orgSettings.orgId, f.b.orgId));
    const off = await call('GET', '/api/site-appeals/counts', ownerB);
    expect(off.status).toBe(403);
    expect((await fail(off)).code).toBe('appeals_off');
  });

  it('взять, закрыть, вернуть: статус, ответственный, история и устаревшая версия', async () => {
    await send();
    const [a] = await list();
    const taken = await done(await act(a!.id, 'take', {}, acc));
    expect(taken).toMatchObject({ status: 'work', responsibleId: f.people['acc-a']!.userId });
    const stale = await call('POST', `/api/site-appeals/${a!.id}/close`, owner, {
      version: a!.version,
      result: 'answered',
    });
    expect(stale.status).toBe(409);
    expect((await act(a!.id, 'take')).status).toBe(409);
    const closed = await done(await act(a!.id, 'close', { result: 'answered' }));
    expect(closed).toMatchObject({ status: 'done', result: 'answered' });
    expect((await act(a!.id, 'close', { result: 'answered' })).status).toBe(409);
    const back = await done(await act(a!.id, 'reopen'));
    expect(back).toMatchObject({ status: 'work', result: null });
    const noted = await done(await act(a!.id, 'note', { note: 'Договорились на среду' }));
    expect(noted.note).toBe('Договорились на среду');
    const actions = noted.history.map((h) => h.action);
    for (const x of ['ap_take', 'ap_close', 'ap_reopen', 'ap_note']) expect(actions).toContain(x);
    const counts = SiteAppealCounts.parse(
      await (await call('GET', '/api/site-appeals/counts', owner)).json(),
    );
    expect(counts).toEqual({ new: 0, work: 1, noSite: false });
  });

  it('«Спам»: форма этому телефону — «Спасибо» без записи; возврат в работу открывает её снова', async () => {
    await send();
    const [a] = await list();
    await done(await act(a!.id, 'close', { result: 'spam' }));
    expect((await send()).status).toBe(200);
    expect((await list())[0]!.repeats).toBe(0);
    expect(await list()).toHaveLength(1);
    await done(await act(a!.id, 'reopen'));
    expect((await send({ text: 'Это не спам' })).status).toBe(200);
    expect((await list())[0]!.repeats).toBe(1);
  });

  it('«Назначить»: только владелец, только сотруднику с правом; ему — колокольчик', async () => {
    await send();
    const [a] = await list();
    const accUser = f.people['acc-a']!.userId;
    const byAcc = await act(a!.id, 'assign', { userId: accUser }, acc);
    expect(byAcc.status).toBe(403);
    expect((await act(a!.id, 'assign', { userId: f.people['senior-a']!.userId })).status).toBe(400);
    expect((await card(a!.id)).staff.map((s) => s.id)).toContain(accUser);
    expect((await card(a!.id, acc)).staff).toEqual([]);
    const res = await done(await act(a!.id, 'assign', { userId: accUser }));
    expect(res).toMatchObject({ status: 'work', responsibleId: accUser });
    expect(await bell(accUser, 'site_appeal_as')).toEqual([
      { text: 'Вам передано обращение с сайта: заявка, Айбек Сыдыков', target: a!.id },
    ]);
  });

  it('«Кому приходят обращения»: выбранному — да, владельцу — нет; без права — 400; ровно владельцы — null', async () => {
    const set = async (recipients: string[] | null) =>
      call('PUT', '/api/org/site/settings', owner, {
        version: (await siteState()).version,
        searchOn: true,
        recipients,
      });
    const accUser = f.people['acc-a']!.userId;
    expect((await siteState()).people.map((p) => p.id)).toContain(accUser);
    const bad = await set([f.people['senior-a']!.userId]);
    expect(bad.status).toBe(400);
    expect((await fail(bad)).code).toBe('recipients_person');
    expect((await set([f.a.ownerUserId])).status).toBe(200);
    expect((await siteState()).recipients).toBeNull();
    expect((await set([accUser])).status).toBe(200);
    await send();
    expect(await bell(accUser, 'site_appeal')).toHaveLength(1);
    expect(await bell(f.a.ownerUserId, 'site_appeal')).toHaveLength(0);
    expect(tg.sent.map((m) => m.chatId)).toEqual([CHAT_ACC]);
  });

  it('«Создать контрагента»: обращение закрыто «Стал клиентом» со ссылкой, в истории контрагента — откуда', async () => {
    await send();
    const [a] = await list();
    const cp = await contractor('ИП Сыдыков', '20101199001234', 'chief-a', { siteAppealId: a!.id });
    const full = await card(a!.id);
    expect(full).toMatchObject({ status: 'done', result: 'client', created: { id: cp.id } });
    // Бухгалтер с областью «Свои» обращение видит, а ссылку на чужого контрагента — нет.
    expect((await card(a!.id, acc)).created).toBeNull();
    const rows = await db()
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(and(eq(auditLog.entity, 'contractor'), eq(auditLog.entityId, cp.id)));
    expect(rows.map((r) => r.action)).toContain('from_appeal');
    // Закрытое обращение второй раз не связывается.
    const second = await contractor('ИП Другой', '20101199001235', 'chief-a', {
      siteAppealId: a!.id,
    });
    expect((await card(a!.id)).created?.id).toBe(cp.id);
    // Чужая организация и сообщение контрагента: контрагент создан, обращение не тронуто.
    await db()
      .update(siteAppeals)
      .set({
        orgId: f.b.orgId,
        status: 'new',
        result: null,
        closedAt: null,
        createdContractorId: null,
        responsibleId: null,
      })
      .where(eq(siteAppeals.id, a!.id));
    await write('Это не заявка');
    const [msg] = await list();
    const third = await contractor('ИП Третий', '20101199001236', 'chief-a', {
      siteAppealId: a!.id,
    });
    const fourth = await contractor('ИП Четвёртый', '20101199001237', 'chief-a', {
      siteAppealId: msg!.id,
    });
    const rest = await db()
      .select({ status: siteAppeals.status, created: siteAppeals.createdContractorId })
      .from(siteAppeals)
      .where(inArray(siteAppeals.id, [a!.id, msg!.id]));
    expect(rest).toEqual([
      { status: 'new', created: null },
      { status: 'new', created: null },
    ]);
    await db()
      .delete(contractors)
      .where(inArray(contractors.id, [second.id, third.id, fourth.id]));
  });

  it('«Написать бухгалтеру»: одно обращение «От клиента», ответственному — Telegram без текста, ответ — на странице и в Telegram', async () => {
    expect((await write('Когда сдадите НДС?')).status).toBe(200);
    expect((await write('И ещё вопрос')).status).toBe(200);
    const [a, ...rest] = await list(acc);
    expect(rest).toHaveLength(0);
    expect(a).toMatchObject({ kind: 'cp', name: cpAcc.name, text: 'И ещё вопрос' });
    const accUser = f.people['acc-a']!.userId;
    expect(await bell(accUser, 'cp_msg')).toHaveLength(2);
    const toAcc = tg.sent.filter((m) => m.chatId === CHAT_ACC);
    expect(toAcc).toHaveLength(2);
    expect(JSON.stringify(toAcc)).toContain('новое сообщение');
    expect(JSON.stringify(toAcc)).not.toContain('НДС');

    await db().insert(schema.contractorTelegramLinks).values({
      orgId: f.a.orgId,
      contractorId: cpAcc.id,
      chatId: CLIENT_CHAT,
      name: 'Клиент',
      status: 'on',
    });
    tg.sent.length = 0;
    const res = await act(a!.id, 'reply', { text: 'Сдадим завтра' }, acc);
    expect(res.status, await res.clone().text()).toBe(200);
    const replied = SiteAppealReplied.parse(await res.json());
    expect(replied.telegram).toBe(true);
    expect(replied.card).toMatchObject({ status: 'work', responsibleId: accUser });
    expect(JSON.stringify(tg.sent.filter((m) => m.chatId === CLIENT_CHAT))).toContain(
      'Сдадим завтра',
    );
    const open = PublicPage.parse(await (await page()).json());
    if (open.state !== 'open') throw new Error(open.state);
    expect(open.page.messages).toMatchObject({ total: 3, answers: 1 });
    expect(open.page.messages!.items.map((m) => [m.mine, m.text])).toEqual([
      [true, 'Когда сдадите НДС?'],
      [true, 'И ещё вопрос'],
      [false, 'Сдадим завтра'],
    ]);
    // Итог «Стал клиентом» у сообщения контрагента не выбирают.
    expect((await act(a!.id, 'close', { result: 'client' }, acc)).status).toBe(400);
    // Пустой ответ — 400; в закрытое обращение не отвечают; двойная отправка — без второго уведомления.
    expect((await act(a!.id, 'reply', { text: '  ' }, acc)).status).toBe(400);
    expect((await write('Повтор')).status).toBe(200);
    const bells = (await bell(accUser, 'cp_msg')).length;
    expect((await write('Повтор')).status).toBe(200);
    expect(await bell(accUser, 'cp_msg')).toHaveLength(bells);
    await done(await act(a!.id, 'close', { result: 'answered' }, acc));
    expect((await act(a!.id, 'reply', { text: 'Поздно' }, acc)).status).toBe(409);
    // На заявку с сайта отвечают по телефону, а не здесь.
    await send();
    const lead = (await list()).find((x) => x.kind === 'lead')!;
    expect((await act(lead.id, 'reply', { text: 'Здравствуйте' })).status).toBe(409);
  });

  it('сообщение контрагента видит только тот, кто видит контрагента', async () => {
    await write('Мой вопрос');
    const [a] = await list(chief);
    expect(a!.kind).toBe('cp');
    await db()
      .update(contractors)
      .set({ responsibleEmployeeId: f.people['chief-a']!.employeeId })
      .where(eq(contractors.id, cpAcc.id));
    try {
      expect(await list(acc)).toEqual([]);
      expect((await call('GET', `/api/site-appeals/${a!.id}`, acc)).status).toBe(404);
      expect(await list(chief)).toHaveLength(1);
      // Действия — с той же областью, что и карточка.
      for (const [what, body] of [
        ['take', {}],
        ['close', { result: 'answered' }],
        ['note', { note: 'чужое' }],
        ['reply', { text: 'чужой ответ' }],
      ] as const) {
        const res = await call('POST', `/api/site-appeals/${a!.id}/${what}`, acc, {
          version: a!.version,
          ...body,
        });
        expect(res.status, what).toBe(404);
      }
      // «Назначить» — только тому, кто видит контрагента.
      const accUser = f.people['acc-a']!.userId;
      const chiefUser = f.people['chief-a']!.userId;
      const people = (await card(a!.id)).staff.map((s) => s.id);
      expect(people).toContain(chiefUser);
      expect(people).not.toContain(accUser);
      expect((await fail(await act(a!.id, 'assign', { userId: accUser }))).code).toBe(
        'appeal_person',
      );
      const given = await done(await act(a!.id, 'assign', { userId: chiefUser }));
      expect(given.responsibleId).toBe(chiefUser);
    } finally {
      await db()
        .update(contractors)
        .set({ responsibleEmployeeId: f.people['acc-a']!.employeeId })
        .where(eq(contractors.id, cpAcc.id));
    }
    expect(cpChief.id).not.toBe(cpAcc.id);
  });

  it('страница: без кода — 404, пустое — 400, больше 10 в час — 429, раздел скрыт — 404 и поля нет', async () => {
    expect((await write('Привет', '')).status).toBe(404);
    expect((await write('   ')).status).toBe(400);
    await write('раз');
    await fillRate('cp_message', 10);
    const limited = await write('много');
    expect(limited.status).toBe(429);
    expect((await fail(limited)).code).toBe('cp_message_rate');
    await db().execute(sql`delete from rate_limits where kind = 'cp_message'`);
    const [own] = await db()
      .update(schema.contractorPages)
      .set({ hiddenSections: ['msg'] })
      .where(eq(schema.contractorPages.contractorId, cpAcc.id))
      .returning({ id: schema.contractorPages.contractorId });
    expect(own?.id).toBe(cpAcc.id);
    try {
      expect((await write('скрыто')).status).toBe(404);
      const open = PublicPage.parse(await (await page()).json());
      expect(open.state === 'open' && open.page.messages).toBeNull();
    } finally {
      await db()
        .update(schema.contractorPages)
        .set({ hiddenSections: [] })
        .where(eq(schema.contractorPages.contractorId, cpAcc.id));
    }
  });

  it('повтор: «Новое» дольше рабочего дня — одно повторное сообщение, второй запуск молчит', async () => {
    await send();
    const [a] = await list();
    const job = siteAppealRepeatJob('https://test.example');
    // 09:00 по Бишкеку в субботу и во вторник следующей недели — далеко после обращения.
    const base = new Date(f.deps.clock.now());
    const slot = new Date(base);
    slot.setUTCHours(3, 0, 0, 0);
    await db()
      .update(siteAppeals)
      .set({ createdAt: new Date(slot.getTime() - 20 * 24 * 3_600_000) })
      .where(eq(siteAppeals.id, a!.id));
    await db().delete(bellNotifications);
    tg.sent.length = 0;
    expect(await job.run(f.deps, slot)).toBe(1);
    expect(await bell(f.a.ownerUserId, 'site_appeal_rep')).toEqual([
      {
        text: 'Обращение с сайта ждёт ответа больше рабочего дня: заявка, Айбек Сыдыков',
        target: a!.id,
      },
    ]);
    expect(tg.sent.filter((m) => m.chatId === CHAT_OWNER)).toHaveLength(1);
    expect(await job.run(f.deps, slot)).toBe(0);
  });

  it('счётчик просмотров: всегда «принято»; выгрузка и значения столбцов — по праву', async () => {
    const today = async () => (await siteState()).views.at(-1)!.n;
    const before = await today();
    expect((await siteState()).views).toHaveLength(30);
    const seen = () => post('/api/site/org-a/seen', {}, { 'x-forwarded-for': '10.6.0.1' });
    expect((await seen()).status).toBe(200);
    expect(await today()).toBe(before + 1);
    // Больше 10 в минуту с адреса — «принято», но не засчитано.
    await fillRate('site_seen', 10);
    expect((await seen()).status).toBe(200);
    expect(await today()).toBe(before + 1);
    expect((await post('/api/site/net-takoy/seen', {})).status).toBe(200);
    await send();
    const values = await call('GET', '/api/site-appeals/values?col=kind', owner);
    expect(values.status, await values.clone().text()).toBe(200);
    expect(JSON.stringify(await values.json())).toContain('Заявка');
    const file = await call('GET', '/api/site-appeals/export?cols=at,kind,name', owner);
    expect(file.status).toBe(200);
    expect(file.headers.get('x-export-rows')).toBe('1');
    // Право на обращения есть, на выгрузку — нет.
    const own = and(
      eq(rolePermissions.orgId, f.a.orgId),
      eq(rolePermissions.roleId, f.templateRole(f.a, 'acc')),
      eq(rolePermissions.permissionId, 'export'),
    );
    const had = await db().delete(rolePermissions).where(own).returning();
    try {
      const res = await call('GET', '/api/site-appeals/export?cols=at,kind,name', acc);
      expect(res.status).toBe(403);
    } finally {
      if (had.length) await db().insert(rolePermissions).values(had);
    }
  });

  it('смена адреса: администратор — та же проверка, прежний адрес ведёт на новый; чужой адрес занят', async () => {
    const slug = (value: string, cookie = admin) =>
      call('PUT', `/api/admin/sites/${f.a.orgId}/slug`, cookie, { slug: value });
    expect((await slug('nova-a', owner)).status).toBe(403);
    expect((await fail(await slug('a'))).code).toBe('slug_invalid');
    expect((await fail(await slug('admin'))).code).toBe('slug_reserved');
    expect((await fail(await slug('org-b'))).code).toBe('slug_taken');
    const moved = async (from: string) =>
      (await (await call('GET', `/api/site/${from}/moved`)).json()) as { slug: string | null };
    expect(await moved('org-a')).toEqual({ slug: null });
    expect((await slug('nova-a')).status).toBe(204);
    try {
      expect(await moved('org-a')).toEqual({ slug: 'nova-a' });
      const events = (await (await call('GET', '/api/org/site/history', owner)).json()) as unknown;
      expect(JSON.stringify(events)).toContain('site_slug');
      // Прежний адрес 90 дней занят за организацией А: чужой его не возьмёт.
      const profile = (await (await call('GET', '/api/org', ownerB)).json()) as {
        version: number;
      };
      const taken = await call('PATCH', '/api/org', ownerB, {
        version: profile.version,
        slug: 'org-a',
      });
      expect(taken.status).toBe(400);
      expect((await fail(taken)).code).toBe('slug_taken');
    } finally {
      expect((await slug('org-a')).status).toBe(204);
    }
  });

  it('прежних адресов — не больше 5 одновременно: шестая смена — отказ, на свой прежний — можно', async () => {
    const move = async (slug: string) => {
      const p = (await (await call('GET', '/api/org', ownerB)).json()) as { version: number };
      return call('PATCH', '/api/org', ownerB, { version: p.version, slug });
    };
    for (let i = 1; i <= 5; i++) expect((await move(`many-${i}`)).status, String(i)).toBe(200);
    const res = await move('many-6');
    expect(res.status).toBe(400);
    expect((await fail(res)).code).toBe('slug_many');
    // Администратора платформы предел не касается.
    const byAdmin = await call('PUT', `/api/admin/sites/${f.b.orgId}/slug`, admin, {
      slug: 'many-6',
    });
    expect(byAdmin.status).toBe(204);
    expect((await move('org-b')).status).toBe(200);
  });
});
