import {
  createFakeTelegram,
  fixedClock,
  type FakeTelegram,
  type FixedClock,
} from '@buhuchet/adapters';
import { enqueueTelegram, schema, setMaintenance, withOrgContext } from '@buhuchet/db';
import { databaseAvailable } from '@buhuchet/db/testing';
import {
  ApiError,
  BellPage,
  Employee,
  EmployeeList,
  listQueryParams,
  MeResponse,
} from '@buhuchet/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { runDueJobs } from '../../jobs/runner';
import type { ApiDeps } from '../../deps';
import { MAINTENANCE_HEADER, maintenanceBlocks } from '../../maintenance';
import {
  apiRequest,
  createStaffFixture,
  createTestDeps,
  linkTelegram,
  sendToBot,
  signIn,
  telegramUpdate,
  TEST_PASSWORD,
} from '../../testing';
import { blockedChats } from './bot-stopped';
import { telegramSendJob } from './outbox';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
type App = ReturnType<typeof createApp>;

const CHAT = { owner: 7300, acc: 7301 } as const;
const noPause = async () => {};

let updateId = 991_000;
/** Человек заблокировал бота (`kicked`) или нажал «Запустить» (`member`) в личном чате. */
const member = (chatId: number, status: 'kicked' | 'member') => ({
  update_id: updateId++,
  my_chat_member: {
    chat: { id: chatId, type: 'private', first_name: 'Тест' },
    from: { id: chatId, is_bot: false, first_name: 'Тест' },
    date: 1_792_972_800,
    old_chat_member: {
      status: status === 'kicked' ? 'member' : 'kicked',
      user: { id: 1, is_bot: true, first_name: 'Бот' },
    },
    new_chat_member: { status, user: { id: 1, is_bot: true, first_name: 'Бот' } },
  },
});

// «Бот остановлен» (ТЗ «Доработки 06.12.2026», П15; аудит Н-46; прототип v196 `tgStopSet`) и режим
// технических работ (П19, Н-69).
describe.skipIf(!databaseAvailable())(
  'Бот остановлен и технические работы (аудит 06.12, этап 1, поток С)',
  () => {
    let f: Fixture;
    let tg: FakeTelegram;
    let clock: FixedClock;
    let deps: ApiDeps;
    let app: App;
    let owner = '';
    let acc = '';

    const me = async (cookie: string) =>
      MeResponse.parse(await (await apiRequest(app, 'GET', '/api/auth/me', cookie)).json());
    const card = async () => {
      const res = await apiRequest(
        app,
        'GET',
        `/api/staff/${f.people['acc-a']!.employeeId}`,
        owner,
      );
      expect(res.status).toBe(200);
      return Employee.parse(await res.json());
    };
    const bell = async (cookie: string) =>
      BellPage.parse(await (await apiRequest(app, 'GET', '/api/bell', cookie)).json()).items;
    const history = () =>
      f.t.admin.db
        .select({ changes: schema.auditLog.changes, userId: schema.auditLog.actorUserId })
        .from(schema.auditLog)
        .where(
          and(
            eq(schema.auditLog.entity, 'user'),
            eq(schema.auditLog.entityId, f.people['acc-a']!.userId),
            eq(schema.auditLog.orgId, f.a.orgId),
          ),
        );
    const botHistory = async () =>
      (await history()).filter((h) =>
        (h.changes as { field: string }[] | null)?.some((c) => c.field === 'botStopped'),
      );

    beforeAll(async () => {
      f = await createStaffFixture();
      tg = createFakeTelegram();
      clock = fixedClock('2026-12-07T04:00:00Z');
      deps = createTestDeps({ db: f.t.app.db, telegram: tg, clock });
      app = createApp(deps);
      await f.t.admin.db
        .update(schema.orgSettings)
        .set({ features: { telegram: true } })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
      [owner, acc] = await Promise.all([
        signIn(app, 'owner-a', TEST_PASSWORD),
        signIn(app, 'acc-a', TEST_PASSWORD),
      ]);
      await linkTelegram(app, owner, CHAT.owner);
      await linkTelegram(app, acc, CHAT.acc);
    });

    afterAll(async () => {
      await f?.t.drop();
    });

    it('заблокировал бота: «Бот остановлен» в профиле и карточке, история, строка колокольчика владельцу; «Запустить» — снова привязан', async () => {
      expect((await me(acc)).telegram).not.toHaveProperty('stopped');

      expect((await sendToBot(app, member(CHAT.acc, 'kicked'))).status).toBe(200);
      expect((await me(acc)).telegram).toMatchObject({ stopped: true });
      expect((await card()).telegram).toMatchObject({ stopped: true });
      expect((await botHistory()).map((h) => h.changes)).toEqual([
        [{ field: 'botStopped', from: false, to: true }],
      ]);
      // Запись — от имени системы, а не владельца или сотрудника.
      expect((await botHistory())[0]!.userId).toBeNull();
      const lines = (await bell(owner)).filter((b) => b.text.includes('остановил бота'));
      expect(lines.map((b) => [b.kind, b.event, b.text])).toEqual([
        ['other', 'bot_stopped', 'acc-a остановил бота Telegram: напоминания не доходят'],
      ]);
      expect(lines[0]!.open).toEqual({
        kind: 'employee',
        id: f.people['acc-a']!.employeeId,
      });
      // Сам сотрудник строки о себе не получает.
      expect((await bell(acc)).some((b) => b.text.includes('остановил бота'))).toBe(false);
      // Список сотрудников: фильтр «Telegram» → «Бот остановлен» находит сотрудника.
      const params = new URLSearchParams(
        listQueryParams({
          sort: undefined,
          page: 1,
          size: 25,
          filters: { telegram: { type: 'enum', vals: ['stopped'] } },
        }),
      );
      const listed = await apiRequest(app, 'GET', `/api/staff?${params}`, owner);
      expect(listed.status).toBe(200);
      expect(EmployeeList.parse(await listed.json()).items.map((e) => e.id)).toEqual([
        f.people['acc-a']!.employeeId,
      ]);
      // Владелец другой организации строки о чужом сотруднике не получает.
      const ownerB = await signIn(app, 'owner-b', TEST_PASSWORD);
      expect((await bell(ownerB)).some((b) => b.text.includes('остановил бота'))).toBe(false);

      // Повтор того же обновления — ни второй записи истории, ни второй строки.
      await sendToBot(app, member(CHAT.acc, 'kicked'));
      expect(await botHistory()).toHaveLength(1);
      expect((await bell(owner)).filter((b) => b.text.includes('остановил бота'))).toHaveLength(1);

      // Сообщения сотруднику в очередь не ставятся.
      const queued = await withOrgContext(f.t.app.db, { orgId: f.a.orgId, kind: 'job' }, (tx) =>
        enqueueTelegram(
          tx,
          [
            {
              userId: f.people['acc-a']!.userId,
              chatId: CHAT.acc,
              kind: 'reminders',
              text: 'Тест',
            },
          ],
          clock.now(),
        ),
      );
      expect(queued).toEqual([]);

      // «Запустить» — Telegram присылает «/start».
      expect((await sendToBot(app, telegramUpdate('/start', CHAT.acc))).status).toBe(200);
      expect((await me(acc)).telegram).not.toHaveProperty('stopped');
      expect((await card()).telegram).not.toHaveProperty('stopped');
      expect((await botHistory()).map((h) => h.changes)).toEqual([
        [{ field: 'botStopped', from: false, to: true }],
        [{ field: 'botStopped', from: true, to: false }],
      ]);
      // Строки колокольчика о запуске нет.
      expect((await bell(owner)).filter((b) => b.text.includes('бот'))).toHaveLength(1);
    });

    it('Telegram ответил на отправку 403 — бот остановлен; my_chat_member «member» — снова работает', async () => {
      const [id] = await withOrgContext(f.t.app.db, { orgId: f.a.orgId, kind: 'job' }, (tx) =>
        enqueueTelegram(
          tx,
          [
            {
              userId: f.people['acc-a']!.userId,
              chatId: CHAT.acc,
              kind: 'reminders',
              text: 'Срок',
            },
          ],
          clock.now(),
        ),
      );
      expect(id).toBeDefined();
      tg.failNext({
        ok: false,
        errorCode: 403,
        description: 'Forbidden: bot was blocked by the user',
        permanent: true,
      });
      const was = (await botHistory()).length;
      const stopLines = async () =>
        (await bell(owner)).filter((b) => b.text.includes('остановил бота')).length;
      // Тот же день, другой час: остановка снова пишется в историю, а строки колокольчика — одна в день.
      clock.advance(60 * 60_000);
      try {
        await telegramSendJob(noPause).run(deps, clock.now());
        expect((await me(acc)).telegram).toMatchObject({ stopped: true });
        expect(await botHistory()).toHaveLength(was + 1);
        expect(await stopLines()).toBe(1);

        await sendToBot(app, member(CHAT.acc, 'member'));
        expect((await me(acc)).telegram).not.toHaveProperty('stopped');
        expect(await botHistory()).toHaveLength(was + 2);

        // На следующий день — новая строка.
        clock.advance(24 * 60 * 60_000);
        await sendToBot(app, member(CHAT.acc, 'kicked'));
        expect(await stopLines()).toBe(2);
        await sendToBot(app, member(CHAT.acc, 'member'));
        expect((await me(acc)).telegram).not.toHaveProperty('stopped');
      } finally {
        clock.set('2026-12-07T04:00:00Z');
      }
    });

    it('403 в общий чат фирмы или с другой ошибкой отметку не ставит', () => {
      const rows = [
        { id: 'a', chatId: 7301 },
        { id: 'b', chatId: -100_500 },
        { id: 'c', chatId: 7302 },
        { id: 'd', chatId: 7301 },
      ];
      expect(
        blockedChats(rows, [
          { id: 'a', result: 'error', error: '403: Forbidden: bot was blocked by the user' },
          { id: 'b', result: 'error', error: '403: Forbidden: bot was kicked from the group chat' },
          { id: 'c', result: 'error', error: '400: Bad Request: chat not found' },
          { id: 'd', result: 'error', error: '403: Forbidden: bot was blocked by the user' },
        ]),
      ).toEqual([7301]);
    });

    it('технические работы: сохранение — 503 с текстом, чтение и вход идут, у ответов — заголовок с концом режима (П19, Н-69)', async () => {
      expect(maintenanceBlocks('GET', '/api/reports')).toBe(false);
      expect(maintenanceBlocks('POST', '/api/reports')).toBe(true);
      expect(maintenanceBlocks('POST', '/api/auth/login')).toBe(false);
      expect(maintenanceBlocks('POST', '/api/telegram/webhook')).toBe(true);
      expect(maintenanceBlocks('GET', '/api/cron/tick')).toBe(true);

      const until = await setMaintenance(f.t.admin.db, 15);
      // Режим читается не чаще раза в 5 с на процесс — новое приложение видит его сразу.
      const on = createApp(deps);
      try {
        const read = await apiRequest(on, 'GET', '/api/auth/me', owner);
        expect(read.status).toBe(200);
        expect(read.headers.get(MAINTENANCE_HEADER)).toBe(until!.toISOString());

        const save = await apiRequest(on, 'PUT', '/api/telegram/plain', owner, { plain: true });
        expect(save.status).toBe(503);
        expect(save.headers.get('retry-after')).toBe('60');
        expect(ApiError.parse(await save.json()).error).toMatchObject({
          code: 'maintenance',
          message: 'Идут технические работы, сохранение недоступно несколько минут',
        });
        // Вход работает: читать можно.
        expect(typeof (await signIn(on, 'acc-a', TEST_PASSWORD))).toBe('string');
        // Задачи по расписанию ждут и без слоя API (worker на VPS зовёт их сам).
        expect(await runDueJobs(deps, [telegramSendJob(noPause)])).toEqual({
          ran: [],
          skipped: [],
        });
      } finally {
        await setMaintenance(f.t.admin.db, 0);
      }
      const off = createApp(deps);
      const res = await apiRequest(off, 'PUT', '/api/telegram/plain', owner, { plain: false });
      expect(res.status).toBe(200);
      expect(res.headers.get(MAINTENANCE_HEADER)).toBeNull();
    });
  },
);
