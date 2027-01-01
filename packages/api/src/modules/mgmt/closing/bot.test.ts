import {
  createFakeTelegram,
  createMemoryStorage,
  fixedClock,
  type FakeTelegram,
} from '@buhuchet/adapters';
import { createManualReport, schema, withOrgContext } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { monthClosedText, reportBotMessage, type BotMessage } from '@buhuchet/domain';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../app';
import type { ApiDeps } from '../../../deps';
import {
  createStaffFixture,
  createTestDeps,
  linkTelegram,
  sendToBot,
  signIn,
  telegramPress,
  TEST_PASSWORD,
} from '../../../testing';
import { sendBotMessage } from '../../telegram/bot';

/* Кнопка бота в закрытом месяце (правила v229 Н5, Н6): запись не меняется, ответ говорит, что закрыто и кто откроет. */
const CHAT = 7002;
const LABELS = { work: 'В работе', done: 'Сдан', open: 'Открыть' };

describe.skipIf(!databaseAvailable())('Закрытый месяц: кнопки бота', () => {
  let f: Awaited<ReturnType<typeof createStaffFixture>>;
  let tg: FakeTelegram;
  let deps: ApiDeps;
  let app: ReturnType<typeof createApp>;
  let report = '';
  let task = '';

  const give = async (message: BotMessage) => {
    const userId = f.people['acc-a']!.userId;
    expect(await sendBotMessage(deps, { userId, chatId: CHAT }, message, 'reminders', 't')).toBe(
      true,
    );
    return tg.messageIds.at(-1)!;
  };
  const press = async (messageId: number, data: string) => {
    expect((await sendToBot(app, telegramPress(data, CHAT, messageId))).status).toBe(200);
    return tg.answers.at(-1)!.text;
  };
  const shut = (access: Record<string, unknown>) =>
    f.t.admin.db.update(schema.monthClosings).set({ access: access as never });

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    tg = createFakeTelegram();
    const clock = fixedClock('2026-10-19T03:00:00Z');
    deps = createTestDeps({ db: f.t.app.db, telegram: tg, clock, storage: createMemoryStorage() });
    app = createApp(deps);
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({
        features: { telegram: true, tasks: true, files: true, mgmt: true } as never,
        reportConfirm: false,
        inWorkStatus: true,
      })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    await linkTelegram(app, await signIn(app, 'acc-a', TEST_PASSWORD), CHAT);
    const me = f.people['acc-a']!.employeeId;
    const [cp] = await f.t.admin.db
      .insert(schema.contractors)
      .values({
        orgId: f.a.orgId,
        name: 'ОсОО «Ала-Тоо»',
        inn: '03744097401851',
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-01-15',
        responsibleEmployeeId: me,
      })
      .returning({ id: schema.contractors.id });
    report = (
      await withOrgContext(f.t.app.db, { orgId: f.a.orgId, userId: f.a.ownerUserId }, (tx) =>
        createManualReport(
          tx,
          {
            contractorId: cp!.id,
            reportTypeCode: 't1m',
            month: '2026-08-01',
            eventDate: null,
            due: '2026-09-22',
            reasonCode: 'ПРЧ-001',
            reasonName: 'Продление от госоргана',
          },
          { today: '2026-10-19', scope: undefined },
        ),
      )
    ).id;
    const [row] = await f.t.admin.db
      .insert(schema.tasks)
      .values({
        orgId: f.a.orgId,
        title: 'Сверка',
        categoryCode: 'КАТ-001',
        contractorId: cp!.id,
        executorEmployeeId: me,
        authorEmployeeId: me,
        confirm: false,
        dueDate: '2026-09-20',
      } as typeof schema.tasks.$inferInsert)
      .returning({ id: schema.tasks.id });
    task = row!.id;
    await f.t.admin.db.insert(schema.monthClosings).values({
      orgId: f.a.orgId,
      month: '2026-09-01',
      status: 'closed',
      closedAt: new Date('2026-10-05T04:00:00Z'),
      closedBy: f.a.ownerUserId,
      totals: {},
    } as typeof schema.monthClosings.$inferInsert);
  }, 60_000);
  afterAll(() => f?.t.drop());

  it('«В работе» и «Сдан» у отчёта закрытого месяца: статус прежний, в ответе — какой месяц закрыт', async () => {
    const id = await give(
      reportBotMessage(
        { id: report, name: '1-Т', contractor: 'ОсОО «Ала-Тоо»', todo: true },
        'срок 22.09',
        LABELS,
        null,
      ),
    );
    for (const action of ['repWork', 'repDone']) {
      expect(await press(id, `${action}:${report}`)).toBe(monthClosedText('rep', '2026-09'));
      const [row] = await f.t.admin.db
        .select({ status: schema.reports.status })
        .from(schema.reports)
        .where(eq(schema.reports.id, report));
      expect(row!.status).toBe('todo');
    }
  });

  it('задача закрытого месяца — отказ; владелец открыл раздел «Задачи» — кнопка снова работает', async () => {
    const status = async () =>
      (
        await f.t.admin.db
          .select({ status: schema.tasks.status })
          .from(schema.tasks)
          .where(eq(schema.tasks.id, task))
      )[0]!.status;
    const id = await give({
      text: 'Сверка',
      keyboard: [[{ text: 'Взять в работу', data: `taskWork:${task}` }]],
    } as BotMessage);
    expect(await press(id, `taskWork:${task}`)).toBe(monthClosedText('task', '2026-09'));
    expect(await status()).toBe('todo');
    await shut({
      task: { by: f.a.ownerUserId, at: '2026-10-19T03:00:00.000Z', reason: 'Забыли отметить' },
    });
    await press(id, `taskWork:${task}`);
    expect(await status()).toBe('in_progress');
    await shut({});
  });
});
