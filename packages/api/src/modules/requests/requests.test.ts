import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  AdminRequestCard,
  AdminRequestCounts,
  AdminRequestList,
  MyRequestCounts,
  MyRequestList,
  RequestCard,
  RequestCreated,
} from '@buhuchet/shared';
import { takeRateLimit } from '@buhuchet/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiRequest,
  createStaffFixture,
  linkTelegram,
  signIn,
  TEST_PASSWORD,
  unzipTexts,
} from '../../testing';
import { REQUEST_MESSAGE_RATE_LIMIT } from './org';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
type Sent = { chatId: string | number; text: string; options?: { html?: boolean } };

/*
 * Запросы администратору платформы (доработки 28.11.2026, этап 2, П11–П12, П15): кто видит, отправка с
 * проверкой формы на сервере, пределы, переписка и закрытие, «Заметки» только Админке, уведомления автору
 * и администраторам, Админка — только администратору платформы.
 */
describe.skipIf(!databaseAvailable())('Запросы администратору платформы', () => {
  let f: Fixture;
  const c: Record<string, string> = {};
  const sent = () => (f.deps.telegram as unknown as { sent: Sent[] }).sent;
  const post = (who: string, path: string, body?: unknown) =>
    apiRequest(f.app, 'POST', path, c[who], body ?? {});
  const get = (who: string, path: string) => apiRequest(f.app, 'GET', path, c[who]);
  const code = async (res: Response) =>
    ((await res.json()) as { error: { code: string } }).error.code;
  const create = async (who: string, body: unknown) => {
    const res = await post(who, '/api/requests', body);
    expect(res.status, await res.clone().text()).toBe(201);
    return RequestCreated.parse(await res.json());
  };
  const question = (topic: string) => ({
    kind: 'q',
    form: { topic, text: 'Как сдать уточнённый отчёт?' },
    where: {
      path: 'Отчёты → Все',
      hash: '#/reports/all?q=секрет',
      ver: 'v169',
      br: 'Chrome 131',
      scr: '1280×800',
      at: '2026-11-28 10:00',
    },
  });

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    for (const login of [
      'owner-a',
      'acc-a',
      'chief-a',
      'senior-a',
      'owner-b',
      'acc-b',
      'platform-admin',
    ]) {
      c[login] = await signIn(f.app, login, TEST_PASSWORD);
    }
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: { telegram: true } })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    await linkTelegram(f.app, c['acc-a']!, 7201, 'acc_a');
    await linkTelegram(f.app, c['platform-admin']!, 7209, 'platform');
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('вопрос видят автор и владелец; коллега и чужая организация — 404; «Где» — без параметров адреса', async () => {
    const { id, no } = await create('acc-a', question('Уточнённый отчёт'));
    expect(no).toBeGreaterThanOrEqual(1201);
    const card = RequestCard.parse(await (await get('acc-a', `/api/requests/${id}`)).json());
    expect(card).toMatchObject({
      kind: 'q',
      topic: 'Уточнённый отчёт',
      status: 'new',
      mine: true,
      canWithdraw: true,
    });
    expect(card.form).toEqual({ text: 'Как сдать уточнённый отчёт?' });
    expect(card.where?.hash).toBe('#/reports/all');
    expect((await get('owner-a', `/api/requests/${id}`)).status).toBe(200);
    expect((await get('chief-a', `/api/requests/${id}`)).status).toBe(404);
    expect((await get('owner-b', `/api/requests/${id}`)).status).toBe(404);
    expect((await post('owner-b', `/api/requests/${id}/messages`, { text: 'чужой' })).status).toBe(
      404,
    );
    const chief = MyRequestList.parse(await (await get('chief-a', '/api/requests')).json());
    expect(chief.items.map((x) => x.id)).not.toContain(id);
    const mine = MyRequestList.parse(await (await get('acc-a', '/api/requests?plate=open')).json());
    expect(mine.items.map((x) => x.id)).toContain(id);
    // Владелец видит вопрос сотрудника и в «Отправил» — кто его отправил (прототип `reqCols` → `by`).
    const owners = MyRequestList.parse(await (await get('owner-a', '/api/requests')).json());
    const row = owners.items.find((x) => x.id === id)!;
    expect(row.mine).toBe(false);
    expect(row.createdBy).toBe(mine.items.find((x) => x.id === id)!.createdBy);
    expect(row.createdBy).toBeTruthy();
    const by = (await (await get('owner-a', '/api/requests/values?col=by')).json()) as {
      items: { value: string }[];
    };
    expect(by.items.map((x) => x.value)).toContain(row.createdBy);
  });

  it('«Добавить в справочник» видят все сотрудники; шаблон «Витрины данных» — только с правом её смотреть', async () => {
    const { id } = await create('acc-a', {
      kind: 'dict',
      formId: 'organ',
      form: { name: 'Госстрах' },
    });
    expect((await get('chief-a', `/api/requests/${id}`)).status).toBe(200);
    expect((await get('owner-b', `/api/requests/${id}`)).status).toBe(404);
    const dm = await post('senior-a', '/api/requests', {
      kind: 'dict',
      formId: 'dm',
      form: { name: 'Шаблон' },
    });
    expect(dm.status).toBe(403);
    expect(await code(dm)).toBe('request_kind');
    const similar = (await (
      await get('acc-a', `/api/requests/similar?form=organ&q=${encodeURIComponent('гнс')}`)
    ).json()) as {
      match: string | null;
    };
    expect(similar.match).toBe('ГНС');
  });

  it('форма проверяется на сервере: пустое, лишнее поле, чужой вид формы — 400 без записи', async () => {
    const before = await f.t.admin.db.$count(schema.dictChangeRequests);
    for (const body of [
      { kind: 'q', form: { topic: ' ', text: 'x' } },
      { kind: 'bug', form: { what: 'сломалось', evil: 'x' } },
      { kind: 'typo', formId: 'organ', form: { was: 'опечатка' } },
      { kind: 'dict', form: { name: 'Без формы' } },
    ]) {
      const res = await post('acc-a', '/api/requests', body);
      expect(res.status).toBe(400);
    }
    expect(await f.t.admin.db.$count(schema.dictChangeRequests)).toBe(before);
  });

  it('разметка в тексте хранится как есть и не исполняется: ответ — JSON-строка', async () => {
    const { id } = await create('acc-a', {
      kind: 'bug',
      form: { what: '<img src=x onerror=alert(1)>' },
    });
    const card = RequestCard.parse(await (await get('acc-a', `/api/requests/${id}`)).json());
    expect(card.form.what).toBe('<img src=x onerror=alert(1)>');
    expect(card.topic).toBe('<img src=x onerror=alert(1)>');
    // В Telegram администраторам — простым текстом, без разметки (П15: «сайт, Админка, Telegram»).
    const tg = sent().filter(
      (m) => String(m.chatId) === '7209' && m.text.includes('<img src=x onerror=alert(1)>'),
    );
    expect(tg.length).toBeGreaterThan(0);
    expect(tg.every((m) => !m.options?.html)).toBe(true);
  });

  it('накопленные сообщения администратору не задерживают отправку запроса', async () => {
    await create('acc-a', question('Очередь'));
    const [last] = await f.t.admin.db
      .select()
      .from(schema.telegramOutbox)
      .where(eq(schema.telegramOutbox.chatId, 7209))
      .limit(1);
    const waiting = Array.from({ length: 20 }, (_, n) => `Ждало в очереди ${n}`);
    await f.t.admin.db.insert(schema.telegramOutbox).values(
      waiting.map((text) => ({
        userId: last!.userId,
        chatId: last!.chatId,
        kind: last!.kind,
        text,
        nextAt: f.deps.clock.now(),
        createdAt: f.deps.clock.now(),
      })),
    );
    const started = performance.now();
    await create('acc-a', question('После очереди'));
    const took = performance.now() - started;
    // Ушли все; с секундой между сообщениями одному чату было бы не меньше двадцати секунд.
    const texts = sent().map((m) => m.text);
    for (const text of waiting) expect(texts).toContain(text);
    expect(took).toBeLessThan(10_000);
  });

  it('предел 20 запросов за час на организацию считает сервер', async () => {
    for (let i = 0; i < 20; i++) await create('acc-b', question(`Вопрос ${i}`));
    const res = await post('owner-b', '/api/requests', question('Лишний'));
    expect(res.status).toBe(429);
    expect(await code(res)).toBe('request_rate');
  });

  it('демо-организация запросы не отправляет — ни новым, ни прежним методом', async () => {
    await f.t.admin.db
      .update(schema.organizations)
      .set({ isDemo: true })
      .where(eq(schema.organizations.id, f.b.orgId));
    try {
      const res = await post('owner-b', '/api/requests', question('Демо'));
      expect(res.status).toBe(400);
      expect(await code(res)).toBe('request_demo');
      // И прежним методом «Попросить добавить» (сайт его больше не зовёт, но он доступен по сети).
      const old = await post('owner-b', '/api/dict-requests', { dict: 'types', what: 'Демо' });
      expect(old.status).toBe(400);
      expect(await code(old)).toBe('request_demo');
    } finally {
      await f.t.admin.db
        .update(schema.organizations)
        .set({ isDemo: false })
        .where(eq(schema.organizations.id, f.b.orgId));
    }
  });

  it('переписка: администратор отвечает, спрашивает, заметка не видна организации; автору — колокольчик и Telegram', async () => {
    const { id, no } = await create('acc-a', question('Переписка'));
    // Администраторам — «Новый запрос» в Telegram.
    expect(
      sent().some((m) => String(m.chatId) === '7209' && m.text.includes(`Запрос № ${no}`)),
    ).toBe(true);

    const taken = AdminRequestCard.parse(
      await (await post('platform-admin', `/api/admin/requests/${id}/take`)).json(),
    );
    expect(taken).toMatchObject({ status: 'in_work', mineLead: true, orgName: 'Организация А' });
    expect(taken.can.take).toBe(false);
    expect((await post('platform-admin', `/api/admin/requests/${id}/take`)).status).toBe(409);

    await post('platform-admin', `/api/admin/requests/${id}/note`, { text: 'Секретная заметка' });
    const asked = await post('platform-admin', `/api/admin/requests/${id}/say`, {
      kind: 'ask',
      text: 'Какой период?',
    });
    expect(asked.status).toBe(200);
    expect(AdminRequestCard.parse(await asked.json()).notes.map((x) => x.text)).toEqual([
      'Секретная заметка',
    ]);

    const org = await get('acc-a', `/api/requests/${id}`);
    const orgText = await org.clone().text();
    expect(orgText).not.toContain('Секретная заметка');
    const card = RequestCard.parse(await org.json());
    expect(card).toMatchObject({ status: 'in_work', wait: true, shown: 'wait_you' });
    expect(
      MyRequestCounts.parse(await (await get('acc-a', '/api/requests/counts')).json()),
    ).toMatchObject({
      wait: 1,
      unread: expect.any(Number),
    });
    expect(
      sent().some((m) => String(m.chatId) === '7201' && m.text.includes('Какой период?')),
    ).toBe(true);
    const bell = await f.t.admin.db
      .select()
      .from(schema.bellNotifications)
      .where(
        and(
          eq(schema.bellNotifications.userId, f.people['acc-a']!.userId),
          eq(schema.bellNotifications.event, 'req_ask'),
        ),
      );
    expect(bell).toHaveLength(1);

    // Ответ автора снимает «Ждёт вашего ответа»; администратору, который ведёт, — в Telegram.
    const replied = await post('acc-a', `/api/requests/${id}/messages`, { text: 'Сентябрь' });
    expect(replied.status).toBe(200);
    expect(RequestCard.parse(await replied.json()).wait).toBe(false);
    expect(sent().some((m) => String(m.chatId) === '7209' && m.text.includes('Сентябрь'))).toBe(
      true,
    );
    await post('acc-a', `/api/requests/${id}/read`);

    // Отказ — только с причиной; после — ответ автора возвращает «В работу».
    expect(
      (await post('platform-admin', `/api/admin/requests/${id}/close`, { to: 'rejected' })).status,
    ).toBe(400);
    const closed = await post('platform-admin', `/api/admin/requests/${id}/close`, {
      to: 'rejected',
      text: 'Дубль',
    });
    expect(AdminRequestCard.parse(await closed.json()).status).toBe('rejected');
    expect(
      sent().some((m) => String(m.chatId) === '7201' && m.text.includes('Причина: Дубль')),
    ).toBe(true);
    const reopened = RequestCard.parse(
      await (await post('acc-a', `/api/requests/${id}/messages`, { text: 'Не дубль' })).json(),
    );
    expect(reopened.status).toBe('in_work');
    expect(
      reopened.feed.some((x) => x.kind === 'st' && x.why === 'ответ автора после закрытия'),
    ).toBe(true);

    // Закрыт больше 30 дней назад по тем же часам, что у API, — 409 `request_closed`, ленты не трогаем
    // (граница 30 / 31 день — тест правила `requestReplyEffect` домена).
    const old = await create('acc-a', question('Давно закрыт'));
    await post('platform-admin', `/api/admin/requests/${old.id}/close`, {
      to: 'rejected',
      text: 'Давно',
    });
    // Триггер организации держит `closed_at` — прошлую дату ставим мимо триггеров.
    await f.t.admin.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx
        .update(schema.dictChangeRequests)
        .set({ closedAt: new Date(f.deps.clock.now().getTime() - 40 * 86_400_000) })
        .where(eq(schema.dictChangeRequests.id, old.id));
    });
    const late = await post('acc-a', `/api/requests/${old.id}/messages`, { text: 'Ещё вопрос' });
    expect(late.status).toBe(409);
    expect(await code(late)).toBe('request_closed');
  });

  it('уведомления автору: о «В работе» — ничего, владельцу о чужом запросе — ничего; «Ответы на мои запросы» выключены — колокольчик без Telegram', async () => {
    await linkTelegram(f.app, c['owner-a']!, 7202, 'owner_a');
    const { id } = await create('acc-a', question('Без Telegram'));
    const to = (from: number, chat: string) =>
      sent()
        .slice(from)
        .some((m) => String(m.chatId) === chat);
    const before = sent().length;
    expect((await post('platform-admin', `/api/admin/requests/${id}/take`)).status).toBe(200);
    expect(to(before, '7201')).toBe(false);

    const settings = (await (await get('acc-a', '/api/telegram/notify')).json()) as {
      version: number;
      mode: string;
    };
    const put = (off: string[], version: number) =>
      apiRequest(f.app, 'PUT', '/api/telegram/notify', c['acc-a'], {
        version,
        mode: settings.mode,
        off,
      });
    const off = await put(['req'], settings.version);
    expect(off.status, await off.clone().text()).toBe(200);
    const mark = sent().length;
    const asked = await post('platform-admin', `/api/admin/requests/${id}/say`, {
      kind: 'ask',
      text: 'Какой месяц?',
    });
    expect(asked.status, await asked.clone().text()).toBe(200);
    expect(to(mark, '7201')).toBe(false);
    // Владелец видит вопрос сотрудника, но сообщений о нём не получает.
    expect(to(before, '7202')).toBe(false);
    const bell = await f.t.admin.db
      .select({ id: schema.bellNotifications.id })
      .from(schema.bellNotifications)
      .where(
        and(
          eq(schema.bellNotifications.userId, f.people['acc-a']!.userId),
          eq(schema.bellNotifications.targetId, id),
        ),
      );
    expect(bell.length).toBeGreaterThan(0);
    const owners = await f.t.admin.db
      .select({ id: schema.bellNotifications.id })
      .from(schema.bellNotifications)
      .where(
        and(
          eq(schema.bellNotifications.userId, f.a.ownerUserId),
          eq(schema.bellNotifications.targetId, id),
        ),
      );
    expect(owners).toHaveLength(0);
    const now = (await (await get('acc-a', '/api/telegram/notify')).json()) as { version: number };
    expect((await put([], now.version)).status).toBe(200);
  });

  it('«Отозвать» — только автор и только «Новый»; в отозванный не пишут', async () => {
    const { id } = await create('acc-a', question('Отозвать'));
    expect((await post('owner-a', `/api/requests/${id}/withdraw`)).status).toBe(409);
    const res = await post('acc-a', `/api/requests/${id}/withdraw`);
    expect(RequestCard.parse(await res.json()).status).toBe('withdrawn');
    const again = await post('acc-a', `/api/requests/${id}/messages`, { text: 'ещё' });
    expect(again.status).toBe(409);
    expect(await code(again)).toBe('request_closed');
    expect(
      (await post('platform-admin', `/api/admin/requests/${id}/say`, { kind: 'msg', text: 'x' }))
        .status,
    ).toBe(409);
  });

  it('«Добавлено» — у «Добавить в справочник» с «Записью»; «Решён» ему не подходит', async () => {
    const { id } = await create('acc-a', {
      kind: 'dict',
      formId: 'organ',
      form: { name: 'Госстрах' },
    });
    expect(
      (await post('platform-admin', `/api/admin/requests/${id}/close`, { to: 'solved' })).status,
    ).toBe(409);
    const res = await post('platform-admin', `/api/admin/requests/${id}/close`, {
      to: 'added',
      link: { dict: 'Органы', code: 'gosstrakh', name: 'Госстрах' },
    });
    expect(res.status).toBe(200);
    const card = RequestCard.parse(await (await get('chief-a', `/api/requests/${id}`)).json());
    expect(card.status).toBe('added');
    expect(card.addedLink).toEqual({ dict: 'Органы', code: 'gosstrakh', name: 'Госстрах' });
    expect(card.feed.some((x) => x.text === 'Добавлено в справочник «Органы»: Госстрах')).toBe(
      true,
    );
    // Ответ автора возвращает запрос в «В работе», «Запись» остаётся (прототип `reqClose`).
    const reply = await post('acc-a', `/api/requests/${id}/messages`, { text: 'Спасибо, а ещё…' });
    expect(reply.status, await reply.clone().text()).toBe(200);
    const back = RequestCard.parse(await (await get('acc-a', `/api/requests/${id}`)).json());
    expect(back.status).toBe('in_work');
    expect(back.addedLink).toEqual({ dict: 'Органы', code: 'gosstrakh', name: 'Госстрах' });
    // Повторное закрытие без окна справочника «Запись» не стирает (прототип `reqClose`: `if(link)`).
    const again = await post('platform-admin', `/api/admin/requests/${id}/close`, {
      to: 'rejected',
      text: 'Уже есть',
    });
    expect(again.status, await again.clone().text()).toBe(200);
    const closed = RequestCard.parse(await (await get('acc-a', `/api/requests/${id}`)).json());
    expect(closed.status).toBe('rejected');
    expect(closed.addedLink).toEqual({ dict: 'Органы', code: 'gosstrakh', name: 'Госстрах' });
  });

  it('«Неточность в календаре»: «Исправить день» закрывает запрос «Решён» с «Записью»; «Добавлено» и «Отклонить» с «Записью» — отказ', async () => {
    const link = { dict: 'Производственный календарь', code: '2026-06-02', name: '02.06.2026' };
    const { id } = await create('acc-a', {
      kind: 'dict',
      formId: 'cal',
      form: { day: '2026-06-02', now: 'Рабочий день', name: 'Это выходной' },
    });
    const close = (body: unknown) =>
      post('platform-admin', `/api/admin/requests/${id}/close`, body);
    expect((await close({ to: 'added', link })).status).toBe(409);
    expect((await close({ to: 'rejected', text: 'Нет', link })).status).toBe(400);
    const res = await close({ to: 'solved', text: 'Календарь исправлен', link });
    expect(res.status, await res.clone().text()).toBe(200);
    const card = RequestCard.parse(await (await get('acc-a', `/api/requests/${id}`)).json());
    expect(card.status).toBe('solved');
    expect(card.addedLink).toEqual(link);
    expect(card.feed.some((x) => x.text === 'Календарь исправлен')).toBe(true);
  });

  it('Админка: списки всех организаций, счётчики, Excel, колокольчик; не администратору — 403 везде', async () => {
    // Запросы организации Б отправлены в тесте предела выше.
    const { id } = MyRequestList.parse(await (await get('acc-b', '/api/requests')).json())
      .items[0]!;
    const all = AdminRequestList.parse(
      await (await get('platform-admin', '/api/admin/requests?tab=all&size=all')).json(),
    );
    const orgs = new Set(all.items.map((x) => x.orgName));
    expect(orgs).toEqual(new Set(['Организация А', 'Организация Б']));
    expect(all.items.map((x) => x.id)).toContain(id);
    AdminRequestCounts.parse(
      await (await get('platform-admin', '/api/admin/requests/counts')).json(),
    );
    const file = await get(
      'platform-admin',
      '/api/admin/requests/export?tab=all&cols=no,org,topic',
    );
    expect(file.status).toBe(200);
    expect(
      unzipTexts(new Uint8Array(await file.arrayBuffer()))['xl/worksheets/sheet1.xml'],
    ).toContain('Организация Б');
    await get('platform-admin', '/api/bell');
    const bell = await f.t.admin.db
      .select()
      .from(schema.bellNotifications)
      .where(eq(schema.bellNotifications.event, 'req_adm_new'));
    expect(bell.length).toBeGreaterThan(0);

    const paths: ['GET' | 'POST', string, unknown?][] = [
      ['GET', '/api/admin/requests'],
      ['GET', '/api/admin/requests/values?col=org'],
      ['GET', '/api/admin/requests/export?cols=no'],
      ['GET', '/api/admin/requests/counts'],
      ['GET', `/api/admin/requests/${id}`],
      ['POST', `/api/admin/requests/${id}/take`, {}],
      ['POST', `/api/admin/requests/${id}/say`, { kind: 'msg', text: 'x' }],
      ['POST', `/api/admin/requests/${id}/note`, { text: 'x' }],
      ['POST', `/api/admin/requests/${id}/close`, { to: 'solved' }],
    ];
    for (const [method, path, body] of paths) {
      const res = await apiRequest(f.app, method, path, c['owner-a'], body);
      expect(res.status, path).toBe(403);
    }
    expect((await apiRequest(f.app, 'GET', '/api/requests')).status).toBe(401);
  });

  it('«Мои запросы» в Excel — по праву «Выгружать в Excel»', async () => {
    const file = await get('owner-a', '/api/requests/export?cols=no,topic');
    expect(file.status).toBe(200);
    expect((await get('senior-a', '/api/requests/export?cols=no,topic')).status).toBe(403);
  });

  it('чужая организация: ни один метод организации не отдаёт и не меняет чужой запрос', async () => {
    const list = MyRequestList.parse(await (await get('owner-a', '/api/requests')).json());
    const own = list.items[0];
    expect(own).toBeDefined();
    const id = own!.id;
    for (const [method, path, body] of [
      ['GET', `/api/requests/${id}`, undefined],
      ['POST', `/api/requests/${id}/messages`, { text: 'чужой' }],
      ['POST', `/api/requests/${id}/withdraw`, undefined],
      ['POST', `/api/requests/${id}/read`, undefined],
    ] as const) {
      const res = method === 'GET' ? await get('owner-b', path) : await post('owner-b', path, body);
      expect(res.status, `${method} ${path}`).toBe(404);
    }
    const other = MyRequestList.parse(await (await get('owner-b', '/api/requests')).json());
    expect(other.items.map((x) => x.id)).not.toContain(id);
    const values = await (await get('owner-b', '/api/requests/values?col=topic')).text();
    expect(values).not.toContain(own!.topic);
    const file = await get('owner-b', '/api/requests/export?cols=no,topic');
    expect(file.status).toBe(200);
    const texts = unzipTexts(new Uint8Array(await file.arrayBuffer()));
    expect(Object.values(texts).join('\n')).not.toContain(own!.topic);
  });

  it('предел 60 сообщений за час на организацию считает сервер', async () => {
    const list = MyRequestList.parse(await (await get('acc-a', '/api/requests?plate=open')).json());
    const id = list.items[0]!.id;
    // Счёт за час уже набран — как после 60 сообщений организации.
    for (let i = 0; i < REQUEST_MESSAGE_RATE_LIMIT.max; i++) {
      await takeRateLimit(f.t.admin.db, REQUEST_MESSAGE_RATE_LIMIT, f.a.orgId);
    }
    const before = RequestCard.parse(await (await get('acc-a', `/api/requests/${id}`)).json());
    const res = await post('acc-a', `/api/requests/${id}/messages`, { text: 'Ещё одно' });
    expect(res.status).toBe(429);
    expect(await code(res)).toBe('request_msg_rate');
    const after = RequestCard.parse(await (await get('acc-a', `/api/requests/${id}`)).json());
    expect(after.feed).toHaveLength(before.feed.length);
  });
});
