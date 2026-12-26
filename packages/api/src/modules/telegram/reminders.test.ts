import {
  createFakeTelegram,
  fixedClock,
  type FakeTelegram,
  type FixedClock,
} from '@buhuchet/adapters';
import {
  createManualReport,
  enqueueTelegram,
  listOutbox,
  releaseRateLimit,
  schema,
  setTelegramBotState,
  takeRateLimit,
  withOrgContext,
} from '@buhuchet/db';
import { OUTBOX_SEND_LEASE } from '@buhuchet/domain';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { ApiError, NotifySettingsResponse, Task, TaskList, TaskSummary } from '@buhuchet/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import type { ApiDeps } from '../../deps';
import {
  apiRequest,
  createStaffFixture,
  createTestDeps,
  linkTelegram,
  signIn,
  TEST_PASSWORD,
} from '../../testing';
import { sendQueue, telegramSendJob } from './outbox';
import { telegramRemindersJob } from './reminders';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
type App = ReturnType<typeof createApp>;

const BASE = 'http://localhost:3000';
const noPause = async () => {};
const CHAT = { owner: 6000, acc: 6001 } as const;

// Понедельник, 19.10.2026, 09:00 по Бишкеку — время сводки по умолчанию; срок «за 3 дня» — четверг 22.10.
describe.skipIf(!databaseAvailable())('Напоминания и сообщения в Telegram (задача 2.25)', () => {
  let f: Fixture;
  let tg: FakeTelegram;
  let clock: FixedClock;
  let deps: ApiDeps;
  let app: App;
  let owner: string;
  let chief: string;
  let acc: string;
  let cpAcc = '';
  let cpChief = '';

  const employee = (login: string) => f.people[login]!.employeeId;
  const call = (method: 'GET' | 'POST' | 'PUT', path: string, cookie: string, body?: unknown) =>
    apiRequest(app, method, path, cookie, body);
  const failure = async (res: Response) => ApiError.parse(await res.json()).error;
  const to = (chatId: number) => tg.sent.filter((m) => m.chatId === chatId).map((m) => m.text);
  const inA = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
    withOrgContext(f.t.app.db, { orgId: f.a.orgId, userId: f.a.ownerUserId }, fn);
  const manual = (contractorId: string, reportTypeCode: string, month: string, due: string) =>
    inA((tx) =>
      createManualReport(
        tx,
        {
          contractorId,
          reportTypeCode,
          month,
          eventDate: null,
          due,
          reasonCode: 'ПРЧ-001',
          reasonName: 'Продление от госоргана',
        },
        { today: clock.today(), scope: undefined },
      ),
    );
  async function contractor(name: string, inn: string, responsible: string) {
    const [row] = await f.t.admin.db
      .insert(schema.contractors)
      .values({
        orgId: f.a.orgId,
        name,
        inn,
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-01-15',
        responsibleEmployeeId: responsible,
      })
      .returning({ id: schema.contractors.id });
    return row!.id;
  }
  const notify = async (cookie: string) => {
    const res = await call('GET', '/api/telegram/notify', cookie);
    expect(res.status, await res.clone().text()).toBe(200);
    return NotifySettingsResponse.parse(await res.json());
  };

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    tg = createFakeTelegram();
    clock = fixedClock('2026-10-19T03:00:00Z');
    deps = createTestDeps({ db: f.t.app.db, telegram: tg, clock });
    app = createApp(deps);
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: { telegram: true, tasks: true }, remindDays: [3], reportConfirm: true })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    [owner, chief, acc] = await Promise.all([
      signIn(app, 'owner-a', TEST_PASSWORD),
      signIn(app, 'chief-a', TEST_PASSWORD),
      signIn(app, 'acc-a', TEST_PASSWORD),
    ]);
    // Привязан Telegram у владельца и бухгалтера; у главного бухгалтера — нет.
    await linkTelegram(app, owner, CHAT.owner);
    await linkTelegram(app, acc, CHAT.acc);
    cpAcc = await contractor('ОсОО «Ала-Тоо Трейд»', '03744097401851', employee('acc-a'));
    cpChief = await contractor('ИП Садыков', '20101199000123', employee('chief-a'));
    await manual(cpAcc, 't1m', '2026-09-01', '2026-10-22');
    await manual(cpAcc, 'nds', '2026-09-01', '2026-10-22');
    await manual(cpChief, 't1m', '2026-09-01', '2026-10-22');
    tg.sent.length = 0;
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('п. 8: одно сообщение за 3 дня до срока со всеми своими отчётами, в понедельник — сводка на неделю; повтор — без дублей', async () => {
    await telegramRemindersJob(BASE, noPause).run(deps, clock.now());
    // Сообщение дня и следом — по сообщению с кнопками на каждый свой отчёт (поток Т, задача Т2).
    const mine = to(CHAT.acc);
    expect(mine).toHaveLength(3);
    const text = mine[0]!;
    expect(text).toContain('⏰ Через 3 дн. срок сдачи: ');
    expect(text).toContain('1-Т за Сентябрь 2026 — ОсОО «Ала-Тоо Трейд»');
    expect(text).toContain('НДС за Сентябрь 2026 — ОсОО «Ала-Тоо Трейд»');
    expect(text).toContain('🗓 Неделя ');
    expect(text).not.toContain('ИП Садыков');
    expect(text).toMatch(/Открыть в Buhuchet\.kg: http:\/\/localhost:3000\/app\/reports\/week$/);
    // Ответственный без Telegram: его отчёт приходит владельцу с пометкой.
    const boss = to(CHAT.owner);
    expect(boss).toHaveLength(2);
    expect(boss[0]).toContain('ИП Садыков (chief-a: не привязан Telegram)');
    expect(boss[0]).not.toContain('🗓 Неделя ');
    // Владельцу сводка недели — отдельным сообщением с таблицей по сотрудникам (поток Т, задача Т3).
    expect(boss[1]).toBe(
      [
        '🗓 Неделя 19.10–25.10',
        'Сдать 3 · оплатить 0 · просрочено 0',
        '• acc-a — Сдать 2 — Просроч. 0 — Ждут 0',
        '• chief-a — Сдать 1 — Просроч. 0 — Ждут 0',
      ].join('\n'),
    );
    // Повтор в тот же день (и через минуту) ничего не добавляет.
    await telegramRemindersJob(BASE, noPause).run(deps, clock.now());
    clock.advance(60_000);
    await telegramRemindersJob(BASE, noPause).run(deps, clock.now());
    expect(tg.sent).toHaveLength(5);
    clock.set('2026-10-19T03:00:00Z');
  });

  it('«Задачи» — только задачи: отчёты месяца не попадают ни в список, ни в счётчики, ни на вкладку контрагента (решение заказчика 17.11.2026)', async () => {
    for (const tab of ['mine', 'all', 'overdue'] as const) {
      const res = await call('GET', `/api/tasks?tab=${tab}&size=all`, owner);
      expect(res.status, await res.clone().text()).toBe(200);
      const items = TaskList.parse(await res.json()).items;
      expect(items.every((r) => r.kind === 'manual')).toBe(true);
      expect(items.some((r) => r.title.includes('1-Т за Сентябрь 2026'))).toBe(false);
    }
    // Сырой ответ: `parse` отбросил бы лишнее поле, а «Отчётов за месяц» в ответе быть не должно.
    const raw: unknown = await (await call('GET', '/api/tasks/summary', acc)).json();
    expect(TaskSummary.parse(raw)).toMatchObject({ mine: 0, overdue: 0 });
    expect(raw).not.toHaveProperty('progress');
    const tab = await call('GET', `/api/contractors/${cpAcc}/tasks`, acc);
    expect(tab.status, await tab.clone().text()).toBe(200);
    expect(await tab.json()).toMatchObject({ items: [], total: 0, open: 0 });
  });

  it('п. 41: исполнитель получает в Telegram новую задачу и возврат на доработку с причиной; выключил «Ручные задачи» — не получает', async () => {
    // Название в несколько строк не выдаёт себя за текст бота: в сообщении оно одной строкой.
    const lines = await call('POST', '/api/tasks', chief, {
      title: 'Сверка\nс банком\u202e',
      description: '',
      categoryCode: 'КАТ-001',
      contractorId: null,
      executorEmployeeId: employee('acc-a'),
      term: 'day',
      dueDate: '2026-10-25',
      needFile: false,
      confirm: false,
    });
    expect(lines.status, await lines.clone().text()).toBe(201);
    expect(to(CHAT.acc).at(-1)).toContain(
      'Сверка с банком\nНовая задача от chief-a · срок 25.10.2026',
    );
    const created = await call('POST', '/api/tasks', chief, {
      title: 'Собрать первичку за октябрь',
      description: '',
      categoryCode: 'КАТ-001',
      contractorId: null,
      executorEmployeeId: employee('acc-a'),
      term: 'day',
      dueDate: '2026-10-25',
      needFile: false,
      confirm: true,
    });
    expect(created.status, await created.clone().text()).toBe(201);
    const task = Task.parse(await created.json());
    expect(to(CHAT.acc).at(-1)).toContain(
      'Собрать первичку за октябрь\nНовая задача от chief-a · срок 25.10.2026',
    );
    expect((await call('POST', `/api/tasks/${task.id}/done`, acc, {})).status).toBe(200);
    const back = await call('POST', `/api/tasks/${task.id}/rework`, chief, {
      reason: 'Нет сентября',
    });
    expect(back.status, await back.clone().text()).toBe(200);
    expect(to(CHAT.acc).at(-1)).toContain(
      '↩️ Задача возвращена на доработку: Собрать первичку за октябрь. Причина: Нет сентября. Вернул: chief-a',
    );
    // «Ручные задачи» выключены в профиле — сообщений о задачах нет.
    const before = tg.sent.length;
    const settings = await notify(acc);
    const off = await call('PUT', '/api/telegram/notify', acc, {
      version: settings.version,
      mode: settings.mode,
      off: ['tasks'],
    });
    expect(off.status, await off.clone().text()).toBe(200);
    expect((await call('POST', `/api/tasks/${task.id}/done`, acc, {})).status).toBe(200);
    expect(
      (await call('POST', `/api/tasks/${task.id}/rework`, chief, { reason: 'Ещё раз' })).status,
    ).toBe(200);
    expect(tg.sent.length).toBe(before);
  });

  it('«Уведомления в Telegram»: режим — только у владельца и главного бухгалтера; устаревшая версия — 409', async () => {
    expect((await apiRequest(app, 'GET', '/api/telegram/notify')).status).toBe(401);
    const mine = await notify(acc);
    expect(mine).toMatchObject({ boss: false, mode: 'all', off: ['tasks'] });
    const body = { version: mine.version, mode: mine.mode, off: mine.off };
    const mode = await call('PUT', '/api/telegram/notify', acc, { ...body, mode: 'digest' });
    expect(mode.status).toBe(403);
    expect((await failure(mode)).code).toBe('notify_boss_only');
    const before = await call('PUT', '/api/telegram/notify', acc, { ...body, off: ['before'] });
    expect(before.status).toBe(403);
    const stale = await call('PUT', '/api/telegram/notify', acc, {
      version: mine.version - 1,
      mode: 'all',
      off: [],
    });
    expect(stale.status).toBe(409);
    expect(
      (
        await call('PUT', '/api/telegram/notify', acc, {
          version: mine.version,
          mode: 'all',
          off: [],
        })
      ).status,
    ).toBe(200);
    expect(await notify(acc)).toMatchObject({ off: [], version: mine.version + 1 });
    const boss = await notify(owner);
    expect(boss).toMatchObject({ boss: true, mode: 'all' });
    const saved = await call('PUT', '/api/telegram/notify', owner, {
      version: boss.version,
      mode: 'digest',
      off: [],
    });
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect(NotifySettingsResponse.parse(await saved.json())).toMatchObject({ mode: 'digest' });
    // Лишнее поле в теле — 400.
    expect(
      (await call('PUT', '/api/telegram/notify', owner, { version: 1, mode: 'all', off: [], x: 1 }))
        .status,
    ).toBe(400);
  });

  it('очередь разбирает один отправитель: занят — строки ждут; разные чаты — одновременно, в чате — по порядку (Н-48, Н-50)', async () => {
    const queue = (rows: [number, string][]) =>
      withOrgContext(f.t.app.db, { orgId: f.a.orgId, kind: 'job' }, (tx) =>
        enqueueTelegram(
          tx,
          rows.map(([chatId, text]) => ({
            userId: chatId === CHAT.owner ? f.a.ownerUserId : f.people['acc-a']!.userId,
            chatId,
            kind: 'reminders' as const,
            text,
          })),
          clock.now(),
        ),
      );
    const [first] = await queue([
      [CHAT.owner, 'Владельцу 1'],
      [CHAT.owner, 'Владельцу 2'],
      [CHAT.acc, 'Бухгалтеру 1'],
      [CHAT.owner, 'Владельцу 3'],
    ]);
    // Другой отправитель (следующая минута расписания) ещё работает — этот ничего не берёт.
    const lease = await takeRateLimit(f.t.app.db, OUTBOX_SEND_LEASE, 'all');
    if (!lease.ok) throw new Error('отправитель занят');
    try {
      const before = tg.sent.length;
      expect(await sendQueue(deps, { pause: noPause })).toEqual({ sent: 0, failed: [] });
      expect(tg.sent.length).toBe(before);
    } finally {
      await releaseRateLimit(f.t.app.db, OUTBOX_SEND_LEASE, 'all', lease.ticket);
    }

    // Пауза ждёт, пока не начнётся отправка в другой чат: значит, чаты идут одновременно.
    const waits: number[] = [];
    // Пока чат ждёт секунду до следующего сообщения, итог предыдущего уже записан: по номеру сообщения
    // бот принимает нажатие кнопки сразу после прихода («Кнопка устарела» не отвечает).
    const firstAtPause: string[] = [];
    expect(
      await sendQueue(deps, {
        pause: async (ms) => {
          waits.push(ms);
          if (ms > 500) {
            const row = (await inA((tx) => listOutbox(tx))).find((r) => r.id === first);
            firstAtPause.push(row!.status);
          }
        },
      }),
    ).toEqual({ sent: 4, failed: [] });
    expect(firstAtPause[0]).toBe('sent');
    expect(to(CHAT.owner).slice(-3)).toEqual(['Владельцу 1', 'Владельцу 2', 'Владельцу 3']);
    expect(to(CHAT.acc).at(-1)).toBe('Бухгалтеру 1');
    const last = tg.sent.slice(-4).map((m) => m.chatId);
    // Бухгалтер получает сообщение раньше третьего сообщения владельцу.
    expect(last.indexOf(CHAT.acc)).toBeLessThan(last.lastIndexOf(CHAT.owner));
    // Сообщения одного чата — с паузой около секунды.
    expect(waits.some((ms) => ms > 500)).toBe(true);
    // Отправитель отпустил: следующий запуск снова может взять.
    const next = await takeRateLimit(f.t.app.db, OUTBOX_SEND_LEASE, 'all');
    expect(next.ok).toBe(true);
    if (next.ok) await releaseRateLimit(f.t.app.db, OUTBOX_SEND_LEASE, 'all', next.ticket);
  });

  it('очередь: 429 — повтор через паузу Telegram без засчитанной попытки (Н-48), постоянная ошибка — сразу «Ошибка», после 5 попыток — «Ошибка»', async () => {
    const job = telegramSendJob(noPause);
    const queue = (text: string) =>
      withOrgContext(f.t.app.db, { orgId: f.a.orgId, kind: 'job' }, (tx) =>
        enqueueTelegram(
          tx,
          [{ userId: f.a.ownerUserId, chatId: CHAT.owner, kind: 'reminders', text }],
          clock.now(),
        ),
      );
    const row = async (id: string) => (await inA((tx) => listOutbox(tx))).find((r) => r.id === id)!;

    const [slow] = await queue('Пауза от Telegram');
    // Следующая строка того же чата после 429 не отправляется и попытку не тратит (аудит 06.12.2026, Н-48).
    const [next] = await queue('После паузы');
    tg.failNext({
      ok: false,
      errorCode: 429,
      description: 'Too Many Requests',
      retryAfterSeconds: 30,
      permanent: false,
    });
    const before = tg.sent.length;
    await job.run(deps, clock.now());
    expect(tg.sent.length).toBe(before);
    expect(await row(slow!)).toMatchObject({
      status: 'pending',
      tries: 0,
      lastError: '429: Too Many Requests',
    });
    expect(await row(next!)).toMatchObject({ status: 'pending', tries: 0 });
    await job.run(deps, clock.now());
    expect((await row(slow!)).tries).toBe(0);
    clock.advance(30_000);
    await job.run(deps, clock.now());
    expect(await row(slow!)).toMatchObject({ status: 'sent', tries: 1 });
    expect(await row(next!)).toMatchObject({ status: 'sent', tries: 1 });
    expect(to(CHAT.owner).slice(-2)).toEqual(['Пауза от Telegram', 'После паузы']);

    const [blocked] = await queue('Бот заблокирован');
    tg.failNext({
      ok: false,
      errorCode: 403,
      description: 'Forbidden: bot was blocked by the user',
      permanent: true,
    });
    await job.run(deps, clock.now());
    expect(await row(blocked!)).toMatchObject({ status: 'error', tries: 1 });
    // 403 — человек заблокировал бота: «Бот остановлен» (П15, аудит Н-46), в очередь ему больше не
    // ставится. Он нажал «Запустить» — дальше как обычно.
    try {
      expect(await queue('Пока бот остановлен')).toEqual([]);
    } finally {
      await setTelegramBotState(f.t.app.db, CHAT.owner, false);
    }

    const [flaky] = await queue('Сбой сети');
    for (let n = 1; n <= 5; n++) {
      tg.failNext({ ok: false, errorCode: 502, description: 'Bad Gateway', permanent: false });
      await job.run(deps, clock.now());
      expect((await row(flaky!)).tries).toBe(n);
      clock.advance(10 * 60_000);
    }
    expect(await row(flaky!)).toMatchObject({
      status: 'error',
      tries: 5,
      lastError: '502: Bad Gateway',
    });
    await job.run(deps, clock.now());
    expect(to(CHAT.owner)).not.toContain('Сбой сети');
  });
  /** Три сообщения владельцу одним вызовом (у них один `created_at`): номера строк в порядке очереди. */
  const queueThree = (texts: readonly string[]) =>
    withOrgContext(f.t.app.db, { orgId: f.a.orgId, kind: 'job' }, (tx) =>
      enqueueTelegram(
        tx,
        texts.map((text) => ({
          userId: f.a.ownerUserId,
          chatId: CHAT.owner,
          kind: 'reminders' as const,
          text,
        })),
        clock.now(),
      ),
    );
  const outboxRows = async (ids: readonly string[]) => {
    const all = await inA((tx) => listOutbox(tx));
    return ids.map((id) => all.find((r) => r.id === id)!);
  };

  it('после 429 сообщения чата уходят по порядку очереди, даже когда настоящие часы идут во время круга (docs/typical-mistakes.md № 137)', async () => {
    const job = telegramSendJob(noPause);
    const texts = ['Первое после 429', 'Второе после 429', 'Третье после 429'];
    const ids = await queueThree(texts);
    const before = to(CHAT.owner).length;
    tg.failNext({
      ok: false,
      errorCode: 429,
      description: 'Too Many Requests',
      retryAfterSeconds: 30,
      permanent: false,
    });
    // Каждый вызов `Date.now()` — на миллисекунду позже: так на загруженной машине идут настоящие часы.
    let real = Date.now();
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => (real += 1));
    try {
      await job.run(deps, clock.now());
    } finally {
      spy.mockRestore();
    }
    // 429 пришёл на первое сообщение этого теста: ничего не ушло, попытки не засчитаны.
    expect(to(CHAT.owner).length).toBe(before);
    expect((await outboxRows(ids)).map((r) => [r.status, r.tries])).toEqual([
      ['pending', 0],
      ['pending', 0],
      ['pending', 0],
    ]);
    clock.advance(30_000);
    await job.run(deps, clock.now());
    expect(to(CHAT.owner).slice(before)).toEqual(texts);
    expect((await outboxRows(ids)).map((r) => [r.status, r.tries])).toEqual([
      ['sent', 1],
      ['sent', 1],
      ['sent', 1],
    ]);
  });

  it('занятие отправителя кончается посреди круга: остаток уходит следующим запуском с теми же часами и по порядку (№ 137)', async () => {
    const job = telegramSendJob(noPause);
    const texts = ['Стоп 1', 'Стоп 2', 'Стоп 3'];
    const ids = await queueThree(texts);
    const before = to(CHAT.owner).length;
    // После первой отправки настоящие часы перескакивают за конец занятия «один отправитель».
    const start = Date.now();
    const spy = vi
      .spyOn(Date, 'now')
      .mockImplementation(() => start + (to(CHAT.owner).length > before ? 3_600_000 : 0));
    try {
      await job.run(deps, clock.now());
    } finally {
      spy.mockRestore();
    }
    expect(to(CHAT.owner).slice(before)).toEqual(['Стоп 1']);
    expect((await outboxRows(ids)).map((r) => [r.status, r.tries])).toEqual([
      ['sent', 1],
      ['pending', 0],
      ['pending', 0],
    ]);
    // Часы приложения стоят (как на стенде с `FIXED_NOW`): остаток всё равно уходит.
    await job.run(deps, clock.now());
    expect(to(CHAT.owner).slice(before)).toEqual(texts);
  });

  it('аудит 06.12, П5: «Уплата» без суммы — «Укажите сумму к уплате» ответственному отдельным сообщением перед сообщением дня', async () => {
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: { telegram: true, tasks: true, taxpay: true } })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    // Патент («только оплата») без суммы, срок оплаты прошёл.
    const { id } = await manual(cpAcc, 'pat', '2026-09-01', '2026-10-01');
    clock.set('2026-11-02T03:00:00Z');
    const before = to(CHAT.acc).length;
    try {
      await telegramRemindersJob(BASE, noPause).run(deps, clock.now());
      await telegramSendJob(noPause).run(deps, clock.now());
      const fresh = to(CHAT.acc).slice(before);
      expect(fresh[0]).toMatch(/^📝 Укажите сумму к уплате \(срок оплаты подошёл или прошёл\): /);
      expect(fresh[0]).toContain('ОсОО «Ала-Тоо Трейд»');
      expect(fresh.slice(1).join('\n')).not.toContain('Укажите сумму к уплате');
      // Отчёт другого ответственного — не ему.
      expect(to(CHAT.owner).join('\n')).not.toContain('Укажите сумму к уплате');
    } finally {
      await f.t.admin.db.delete(schema.reports).where(eq(schema.reports.id, id));
      await f.t.admin.db
        .update(schema.orgSettings)
        .set({ features: { telegram: true, tasks: true } })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
      clock.set('2026-10-19T03:00:00Z');
    }
  });

  it('проект на паузе (версия 223, П9) о своих задачах не напоминает, снятый с паузы — снова', async () => {
    const [project] = await f.t.admin.db
      .insert(schema.projects)
      .values({
        orgId: f.a.orgId,
        contractorId: cpAcc,
        name: 'Восстановление учёта',
        startsOn: '2026-10-01',
        endsOn: '2027-12-31',
        leadEmployeeId: employee('acc-a'),
        status: 'in_progress',
      })
      .returning({ id: schema.projects.id });
    await f.t.admin.db.insert(schema.tasks).values({
      orgId: f.a.orgId,
      title: 'Задача проекта на паузе',
      categoryCode: 'КАТ-001',
      contractorId: cpAcc,
      projectId: project!.id,
      executorEmployeeId: employee('acc-a'),
      authorEmployeeId: employee('chief-a'),
      dueDate: '2026-11-16',
      confirm: false,
    });
    const run = async (day: string) => {
      clock.set(`${day}T03:00:00Z`);
      const before = to(CHAT.acc).length;
      await telegramRemindersJob(BASE, noPause).run(deps, clock.now());
      await telegramSendJob(noPause).run(deps, clock.now());
      return to(CHAT.acc).slice(before).join('\n');
    };
    const pause = (values: Partial<typeof schema.projects.$inferInsert>) =>
      f.t.admin.db.update(schema.projects).set(values).where(eq(schema.projects.id, project!.id));
    try {
      await pause({
        status: 'paused',
        pausedFrom: 'in_progress',
        pausedOn: '2026-11-18',
        pauseReason: 'Ждём документы',
      });
      expect(await run('2026-11-19')).not.toContain('Задача проекта на паузе');
      await pause({ status: 'in_progress', pausedFrom: null, pausedOn: null, pauseReason: null });
      expect(await run('2026-11-20')).toContain('Задача проекта на паузе');
    } finally {
      clock.set('2026-10-19T03:00:00Z');
    }
  });
});
