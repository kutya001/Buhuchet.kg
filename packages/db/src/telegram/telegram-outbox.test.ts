import { createHash, randomBytes } from 'node:crypto';
import { OUTBOX_BOT_STOPPED, OUTBOX_UNDELIVERABLE, RecordChangedError } from '@buhuchet/domain';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrgContext } from '../context';
import { readHistory } from '../history';
import { createOrganization, type CreatedOrganization } from '../organizations';
import {
  auditLog,
  orgSettings,
  orgTelegramNotices,
  telegramDigestDays,
  telegramNotifySettings,
  telegramOutbox,
  users,
} from '../schema';
import {
  createTelegramLinkToken,
  setTelegramBotState,
  telegramChat,
  telegramChatsFor,
  useTelegramLink,
} from './telegram';
import {
  claimOutbox,
  cleanupTelegramOutbox,
  enqueueTelegram,
  expireTelegramOutbox,
  finishOutbox,
  getNotifySettings,
  jobOrgTimes,
  listOutbox,
  logTelegram,
  markDigestDay,
  saveNotifySettings,
  telegramDigestOrgs,
  telegramOutboxOrgs,
} from './telegram-outbox';
import { notifyTarget } from './telegram-reminders';
import {
  createTestDatabase,
  databaseAvailable,
  seedAccessReference,
  type TestDatabase,
} from '../testing';

const permissionDenied = expect.objectContaining({
  cause: expect.objectContaining({ message: expect.stringMatching(/permission denied/) }),
});

describe.skipIf(!databaseAvailable())('Журнал отправок и очередь Telegram (задача 2.25)', () => {
  let t: TestDatabase;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  const ctxA = () => ({ orgId: a.orgId, userId: a.ownerUserId });
  const ctxB = () => ({ orgId: b.orgId, userId: b.ownerUserId });
  // 29.10.2026, 10:00 по Бишкеку.
  const NOW = new Date('2026-10-29T04:00:00Z');

  beforeAll(async () => {
    t = await createTestDatabase();
    await seedAccessReference(t.admin.db);
    a = await createOrganization(t.app.db, {
      name: 'Организация А',
      inn: '01811201810456',
      slug: 'org-a',
      owner: { fullName: 'Токтомаматов Бекзат', login: 'owner-a', passwordHash: 'hash-a' },
    });
    b = await createOrganization(t.app.db, {
      name: 'Организация Б',
      inn: '02811201810457',
      slug: 'org-b',
      owner: { fullName: 'Абдыкадырова Айгуль', login: 'owner-b', passwordHash: 'hash-b' },
    });
    // Владельцы уже сменили временный пароль: с ним ссылку привязки не создать (миграция 0103).
    await t.admin.db.update(users).set({ mustChangePassword: false });
  });

  afterAll(async () => {
    await t?.drop();
  });

  it('очередь: ключ не даёт дубля, попытка засчитывается сразу, итоги — отправлено, повтор, ошибка', async () => {
    const token = createHash('sha256').update(randomBytes(32)).digest('hex');
    await withOrgContext(t.app.db, ctxA(), (tx) => createTelegramLinkToken(tx, token));
    await withOrgContext(t.app.db, ctxA(), (tx) =>
      useTelegramLink(tx, { tokenHash: token, chatId: 5001, username: 'owner', firstName: null }),
    );
    const message = { userId: a.ownerUserId, chatId: 5001, kind: 'reminders' as const };
    const ids = await withOrgContext(t.app.db, ctxA(), (tx) =>
      enqueueTelegram(tx, [
        { ...message, text: 'Первое', dedupeKey: 'reminders:test:1' },
        { ...message, text: 'Второе' },
      ]),
    );
    expect(ids).toHaveLength(2);
    const again = await withOrgContext(t.app.db, ctxA(), (tx) =>
      enqueueTelegram(tx, [{ ...message, text: 'Повтор', dedupeKey: 'reminders:test:1' }]),
    );
    expect(again).toEqual([]);
    expect(await telegramOutboxOrgs(t.app.db, new Date())).toEqual([a.orgId]);
    // Заблокированной организации сообщения не отправляются.
    await t.admin.db.execute(
      sql`update organizations set status = 'blocked' where id = ${a.orgId}`,
    );
    expect(await telegramOutboxOrgs(t.app.db, new Date())).toEqual([]);
    await t.admin.db.execute(sql`update organizations set status = 'active' where id = ${a.orgId}`);

    const now = new Date();
    const claimed = await withOrgContext(t.app.db, ctxA(), (tx) =>
      claimOutbox(tx, { now, limit: 10, leaseSeconds: 120 }),
    );
    expect(claimed.map((c) => c.tries)).toEqual([1, 1]);
    // Взятые строки до конца аренды не достаются другому запуску.
    expect(
      await withOrgContext(t.app.db, ctxA(), (tx) =>
        claimOutbox(tx, { now, limit: 10, leaseSeconds: 120 }),
      ),
    ).toEqual([]);
    const later = new Date(now.getTime() + 60_000);
    await withOrgContext(t.app.db, ctxA(), (tx) =>
      finishOutbox(tx, [
        { id: ids[0]!, result: 'sent', at: now },
        { id: ids[1]!, result: 'retry', at: later, error: '429: Too Many Requests' },
      ]),
    );
    const retry = await withOrgContext(t.app.db, ctxA(), (tx) =>
      claimOutbox(tx, { now: later, limit: 10, leaseSeconds: 120 }),
    );
    expect(retry).toEqual([
      {
        id: ids[1],
        chatId: 5001,
        kind: 'reminders',
        text: 'Второе',
        tries: 2,
        message: null,
        plain: false,
      },
    ]);
    await withOrgContext(t.app.db, ctxA(), (tx) =>
      finishOutbox(tx, [
        { id: ids[1]!, result: 'error', error: '403: bot was blocked by the user' },
      ]),
    );
    const rows = await withOrgContext(t.app.db, ctxA(), (tx) => listOutbox(tx));
    // Обе строки записаны в одной транзакции (одно время) — порядок между ними не важен.
    rows.sort((x, y) => (x.text ?? '').localeCompare(y.text ?? ''));
    expect(rows.map((r) => [r.text, r.status, r.tries, r.lastError])).toEqual([
      ['Второе', 'error', 2, '403: bot was blocked by the user'],
      ['Первое', 'sent', 1, null],
    ]);
    // Чат, который уже не привязан к получателю (отвязал или сменил Telegram), — не отправляется.
    const [stale] = await withOrgContext(t.app.db, ctxA(), (tx) =>
      enqueueTelegram(tx, [{ ...message, chatId: 5002, text: 'В прежний чат' }], now),
    );
    expect(
      await withOrgContext(t.app.db, ctxA(), (tx) =>
        claimOutbox(tx, { now: later, limit: 10, leaseSeconds: 120 }),
      ),
    ).toEqual([]);
    expect(
      (await withOrgContext(t.app.db, ctxA(), (tx) => listOutbox(tx))).find((r) => r.id === stale),
    ).toMatchObject({ status: 'error', tries: 0, lastError: OUTBOX_UNDELIVERABLE });
  });

  it('строки журнала не удаляются, текст и получатель не меняются', async () => {
    await expect(
      withOrgContext(t.app.db, ctxA(), (tx) => tx.delete(telegramOutbox)),
    ).rejects.toEqual(permissionDenied);
    await expect(
      withOrgContext(t.app.db, ctxA(), (tx) => tx.update(telegramOutbox).set({ text: 'Подмена' })),
    ).rejects.toEqual(permissionDenied);
    await expect(
      withOrgContext(t.app.db, ctxA(), (tx) => tx.delete(telegramDigestDays)),
    ).rejects.toEqual(permissionDenied);
  });

  it('сообщение бота пишется в журнал после отправки; у кода текста нет', async () => {
    await logTelegram(t.app.db, {
      userId: b.ownerUserId,
      chatId: 7001,
      kind: 'code',
      text: 'Код для восстановления пароля: 482913',
      ok: true,
    });
    await logTelegram(t.app.db, {
      userId: b.ownerUserId,
      chatId: 7001,
      kind: 'unlinked',
      text: 'Telegram отвязан',
      ok: false,
      error: '400: chat not found',
    });
    const rows = await withOrgContext(t.app.db, ctxB(), (tx) => listOutbox(tx));
    expect(rows.map((r) => [r.kind, r.text, r.status, r.lastError])).toEqual([
      ['unlinked', 'Telegram отвязан', 'error', '400: chat not found'],
      ['code', null, 'sent', null],
    ]);
    // Код без текста — и прямой записью в таблицу тоже нельзя.
    await expect(
      withOrgContext(t.app.db, ctxB(), (tx) =>
        tx.insert(telegramOutbox).values({
          orgId: b.orgId,
          userId: b.ownerUserId,
          chatId: 7001,
          kind: 'code',
          text: '482913',
        }),
      ),
    ).rejects.toThrow();
    // Ответ бота сразу (не служебный вид) тоже пишется в журнал — без описания и номера сообщения
    // (поток Т, задача Т9: прежний вариант функции такие записи терял).
    await logTelegram(t.app.db, {
      userId: b.ownerUserId,
      chatId: 7001,
      kind: 'bot_cmd',
      text: 'Неделя',
      ok: true,
    });
    const [reply] = await withOrgContext(t.app.db, ctxB(), (tx) =>
      tx.select().from(telegramOutbox).where(eq(telegramOutbox.kind, 'bot_cmd')),
    );
    expect(reply).toMatchObject({ text: 'Неделя', status: 'sent', payload: null, messageId: null });
  });

  it('чужая организация не видна: журнал, настройки уведомлений и отметки дня', async () => {
    await withOrgContext(t.app.db, ctxB(), async (tx) => {
      await markDigestDay(tx, '2026-10-01');
      const target = await notifyTarget(tx, b.ownerEmployeeId);
      await saveNotifySettings(tx, {
        userId: b.ownerUserId,
        employeeId: target!.employeeId,
        version: 0,
        mode: 'digest',
        off: [],
        from: 'Уведомления: Все',
        to: 'Уведомления: Только просрочки и сводка',
      });
    });
    await withOrgContext(t.app.db, ctxA(), async (tx) => {
      expect((await listOutbox(tx)).every((r) => r.userId === a.ownerUserId)).toBe(true);
      expect(await tx.select().from(telegramNotifySettings)).toEqual([]);
      expect(await tx.select().from(telegramDigestDays)).toEqual([]);
    });
    // Чужую отметку дня, строку журнала и настройки не создать: строка с чужой организацией не проходит RLS.
    await expect(
      withOrgContext(t.app.db, ctxA(), (tx) =>
        tx.insert(telegramDigestDays).values({ orgId: b.orgId, day: '2026-10-02' }),
      ),
    ).rejects.toThrow();
    await expect(
      withOrgContext(t.app.db, ctxA(), (tx) =>
        tx.insert(telegramOutbox).values({
          orgId: b.orgId,
          userId: b.ownerUserId,
          chatId: 7001,
          kind: 'reminders',
          text: 'Чужое',
        }),
      ),
    ).rejects.toThrow();
    await expect(
      withOrgContext(t.app.db, ctxA(), (tx) =>
        tx.insert(telegramNotifySettings).values({
          orgId: b.orgId,
          userId: b.ownerUserId,
          mode: 'manual',
          off: [],
        }),
      ),
    ).rejects.toThrow();
    // Чужие строки не меняются: их не видно — 0 строк.
    const changed = await withOrgContext(t.app.db, ctxA(), async (tx) => [
      ...(await tx
        .update(telegramOutbox)
        .set({ status: 'error' })
        .where(eq(telegramOutbox.userId, b.ownerUserId))
        .returning({ id: telegramOutbox.id })),
      ...(await tx
        .update(telegramNotifySettings)
        .set({ mode: 'manual' })
        .where(eq(telegramNotifySettings.userId, b.ownerUserId))
        .returning({ id: telegramNotifySettings.userId })),
    ]);
    expect(changed).toEqual([]);
    expect(
      await withOrgContext(t.app.db, ctxB(), (tx) => getNotifySettings(tx, b.ownerUserId)),
    ).toMatchObject({ mode: 'digest' });
  });

  it('настройки уведомлений: первая запись, правка по версии, устаревшая — «изменена другим пользователем», история', async () => {
    const target = await withOrgContext(t.app.db, ctxA(), (tx) =>
      notifyTarget(tx, a.ownerEmployeeId),
    );
    expect(target).toMatchObject({ boss: true, settings: { mode: 'all', off: [] } });
    const save = (version: number, mode: 'all' | 'digest' | 'manual', off: ('week' | 'over')[]) =>
      withOrgContext(t.app.db, ctxA(), (tx) =>
        saveNotifySettings(tx, {
          userId: a.ownerUserId,
          employeeId: a.ownerEmployeeId,
          version,
          mode,
          off,
          from: 'было',
          to: 'стало',
        }),
      );
    expect(
      await withOrgContext(t.app.db, ctxA(), (tx) => getNotifySettings(tx, a.ownerUserId)),
    ).toEqual({
      mode: 'all',
      off: [],
      version: 0,
    });
    expect(await save(0, 'all', ['week'])).toEqual({ mode: 'all', off: ['week'], version: 1 });
    expect(await save(1, 'digest', [])).toEqual({ mode: 'digest', off: [], version: 2 });
    await expect(save(1, 'manual', [])).rejects.toBeInstanceOf(RecordChangedError);
    const history = await withOrgContext(t.app.db, ctxA(), (tx) =>
      readHistory(tx, 'employee', a.ownerEmployeeId),
    );
    expect(history.filter((h) => h.changes.some((c) => c.field === 'notify'))).toHaveLength(2);
  });

  it('кому пора собрать напоминания: «Напоминания в Telegram» включены, есть привязка, время наступило, за день ещё нет', async () => {
    // «Напоминания в Telegram» выключены — не собираются, хотя Telegram владельца А привязан.
    await t.admin.db
      .update(orgSettings)
      .set({ features: sql`${orgSettings.features} || '{"telegram": false}'::jsonb` });
    expect(await telegramDigestOrgs(t.app.db, NOW)).toEqual([]);
    await t.admin.db
      .update(orgSettings)
      .set({ features: sql`${orgSettings.features} || '{"telegram": true}'::jsonb` });
    // В организации Б Telegram не привязан ни у кого — некому писать.
    expect(await telegramDigestOrgs(t.app.db, NOW)).toEqual([
      { orgId: a.orgId, day: '2026-10-29' },
    ]);
    // До времени сводки (09:00 по Бишкеку) — рано.
    expect(await telegramDigestOrgs(t.app.db, new Date('2026-10-29T02:30:00Z'))).toEqual([]);
    // Отметка дня — один раз: второй запуск ничего не собирает.
    expect(await withOrgContext(t.app.db, ctxA(), (tx) => markDigestDay(tx, '2026-10-29'))).toBe(
      true,
    );
    expect(await withOrgContext(t.app.db, ctxA(), (tx) => markDigestDay(tx, '2026-10-29'))).toBe(
      false,
    );
    expect(await telegramDigestOrgs(t.app.db, NOW)).toEqual([]);
    // Следующий день — снова только организация А.
    expect(
      (await telegramDigestOrgs(t.app.db, new Date('2026-10-30T04:00:00Z'))).map((r) => r.orgId),
    ).toEqual([a.orgId]);
  });

  it('отложенная после 429 строка: попытка не засчитывается, строка ждёт срок (аудит 06.12.2026, Н-48)', async () => {
    const message = { userId: a.ownerUserId, chatId: 5001, kind: 'reminders' as const };
    const now = new Date();
    const [id] = await withOrgContext(t.app.db, ctxA(), (tx) =>
      enqueueTelegram(tx, [{ ...message, text: 'Отложить' }], now),
    );
    const [claimed] = await withOrgContext(t.app.db, ctxA(), (tx) =>
      claimOutbox(tx, { now, limit: 10, leaseSeconds: 120, ids: [id!] }),
    );
    expect(claimed!.tries).toBe(1);
    const later = new Date(now.getTime() + 30_000);
    await withOrgContext(t.app.db, ctxA(), (tx) =>
      finishOutbox(tx, [{ id: id!, result: 'defer', at: later, error: '429: Too Many Requests' }]),
    );
    const row = async () =>
      (await withOrgContext(t.app.db, ctxA(), (tx) => listOutbox(tx))).find((r) => r.id === id);
    expect(await row()).toMatchObject({
      status: 'pending',
      tries: 0,
      lastError: '429: Too Many Requests',
    });
    // До срока строку не взять, после — снова первая попытка.
    expect(
      await withOrgContext(t.app.db, ctxA(), (tx) =>
        claimOutbox(tx, { now, limit: 10, leaseSeconds: 120, ids: [id!] }),
      ),
    ).toEqual([]);
    const [again] = await withOrgContext(t.app.db, ctxA(), (tx) =>
      claimOutbox(tx, { now: later, limit: 10, leaseSeconds: 120, ids: [id!] }),
    );
    expect(again!.tries).toBe(1);
    // Отложенная без ошибки (не успели отправить после 429) — прежняя ошибка остаётся.
    await withOrgContext(t.app.db, ctxA(), (tx) =>
      finishOutbox(tx, [{ id: id!, result: 'defer', at: later }]),
    );
    expect(await row()).toMatchObject({ status: 'pending', tries: 0 });
    await withOrgContext(t.app.db, ctxA(), (tx) =>
      finishOutbox(tx, [{ id: id!, result: 'sent', at: later }]),
    );
  });

  it('чистка журнала: отправленные, ошибки и устаревшие старше срока удаляются всех организаций, ждущие и свежие — нет (Н-49)', async () => {
    const now = new Date();
    const old = new Date(now.getTime() - 91 * 86_400_000);
    const put = (ctx: { orgId: string; userId: string }, userId: string, text: string) =>
      withOrgContext(t.app.db, ctx, (tx) =>
        enqueueTelegram(tx, [{ userId, chatId: 7001, kind: 'reminders', text }], now),
      );
    const [oldSent] = await put(ctxA(), a.ownerUserId, 'Старое отправлено');
    const [oldError] = await put(ctxA(), a.ownerUserId, 'Старая ошибка');
    const [oldPending] = await put(ctxA(), a.ownerUserId, 'Старое ждёт');
    const [freshSent] = await put(ctxA(), a.ownerUserId, 'Свежее отправлено');
    const [oldSentB] = await put(ctxB(), b.ownerUserId, 'Старое отправлено Б');
    const set = (id: string, status: 'sent' | 'error', created: Date) =>
      t.admin.db
        .update(telegramOutbox)
        .set({ status, createdAt: created })
        .where(eq(telegramOutbox.id, id));
    await set(oldSent!, 'sent', old);
    await set(oldError!, 'error', old);
    await set(freshSent!, 'sent', now);
    await set(oldSentB!, 'sent', old);
    await t.admin.db
      .update(telegramOutbox)
      .set({ createdAt: old })
      .where(eq(telegramOutbox.id, oldPending!));
    const before = new Date(now.getTime() - 90 * 86_400_000);
    // Из контекста организации функция ничего не удаляет (журнал чужих организаций цел).
    expect(
      await withOrgContext(t.app.db, ctxA(), (tx) =>
        tx.execute<{ n: number }>(
          sql`select app.telegram_outbox_cleanup(${before.toISOString()}::timestamptz) as n`,
        ),
      ),
    ).toEqual([{ n: 0 }]);
    // Срок позже «30 дней назад» по часам базы не удаляет свежие строки — нужны кнопкам.
    await cleanupTelegramOutbox(t.app.db, new Date(now.getTime() + 86_400_000));
    expect(
      (await t.admin.db.select({ id: telegramOutbox.id }).from(telegramOutbox)).some(
        (r) => r.id === freshSent,
      ),
    ).toBe(true);
    expect(await cleanupTelegramOutbox(t.app.db, before)).toBe(0);
    const left = new Set(
      (await t.admin.db.select({ id: telegramOutbox.id }).from(telegramOutbox)).map((r) => r.id),
    );
    expect([oldSent, oldError, oldSentB].filter((id) => left.has(id!))).toEqual([]);
    expect(left.has(oldPending!)).toBe(true);
    expect(left.has(freshSent!)).toBe(true);
  });

  it('времена задач «каждые 5 минут» всех организаций одним запросом (Н-51)', async () => {
    const since = new Date('2026-10-28T18:00:00Z');
    await t.admin.db
      .update(orgSettings)
      .set({ digestTime: '08:30' })
      .where(eq(orgSettings.orgId, a.orgId));
    await t.admin.db.insert(orgTelegramNotices).values([
      { orgId: a.orgId, code: 'cp_pay', atTime: '11:15' },
      { orgId: b.orgId, code: 'cp_fee', atTime: '16:05' },
    ]);
    await t.admin.db.insert(auditLog).values({
      orgId: b.orgId,
      entity: 'task',
      entityId: 'series-test',
      action: 'series_make',
      at: new Date('2026-10-29T03:00:00Z'),
    });
    const times = await jobOrgTimes(t.app.db, since);
    expect(times.find((x) => x.orgId === a.orgId)).toEqual({
      orgId: a.orgId,
      digestAt: '08:30',
      payAt: '11:15',
      feeAt: null,
      series: false,
    });
    expect(times.find((x) => x.orgId === b.orgId)).toMatchObject({
      payAt: null,
      feeAt: '16:05',
      series: true,
    });
    // Из контекста организации — пусто: номера других организаций не видны.
    expect(
      await withOrgContext(t.app.db, ctxA(), (tx) =>
        tx.execute<{ n: number }>(
          sql`select count(*)::int as n from app.job_org_times(${since.toISOString()}::timestamptz)`,
        ),
      ),
    ).toEqual([{ n: 0 }]);
    // События раньше `since` не в счёт.
    expect(
      (await jobOrgTimes(t.app.db, new Date('2026-10-29T05:00:00Z'))).find(
        (x) => x.orgId === b.orgId,
      )?.series,
    ).toBe(false);
  });

  it('привязанные Telegram нескольких пользователей одним запросом; «привязан ещё к другим логинам» (Н-52)', async () => {
    expect(await telegramChatsFor(t.app.db, [])).toEqual(new Map());
    const one = await withOrgContext(t.app.db, ctxA(), (tx) =>
      telegramChatsFor(tx, [a.ownerUserId, b.ownerUserId]),
    );
    expect([...one.keys()]).toEqual([a.ownerUserId]);
    expect(one.get(a.ownerUserId)).toMatchObject({ chatId: 5001, shared: false });
    // Тот же Telegram привязан ко второму логину — у обоих «привязан ещё к другим».
    const token = createHash('sha256').update(randomBytes(32)).digest('hex');
    await withOrgContext(t.app.db, ctxB(), (tx) => createTelegramLinkToken(tx, token));
    await withOrgContext(t.app.db, ctxB(), (tx) =>
      useTelegramLink(tx, { tokenHash: token, chatId: 5001, username: 'owner', firstName: null }),
    );
    const both = await telegramChatsFor(t.app.db, [a.ownerUserId, b.ownerUserId, a.ownerUserId]);
    expect(both.get(a.ownerUserId)).toMatchObject({ chatId: 5001, shared: true });
    expect(both.get(b.ownerUserId)).toMatchObject({ chatId: 5001, shared: true });
  });

  it('бот остановлен: отметка у всех привязок чата, в очередь не ставится, стоящее не уходит; «Запустить» снимает (П15, Н-46)', async () => {
    // После прошлого теста чат 5001 привязан к владельцам А и Б.
    const queued = await withOrgContext(t.app.db, ctxA(), (tx) =>
      enqueueTelegram(
        tx,
        [{ userId: a.ownerUserId, chatId: 5001, kind: 'reminders', text: 'До остановки' }],
        NOW,
      ),
    );
    expect(queued).toHaveLength(1);
    // Из контекста организации или пользователя функция ничего не меняет.
    expect(
      await withOrgContext(t.app.db, ctxA(), (tx) =>
        tx.execute(sql`select * from app.telegram_bot_state(5001, true)`),
      ),
    ).toHaveLength(0);
    const stopped = await setTelegramBotState(t.app.db, 5001, true);
    expect(stopped.map((x) => x.orgId).sort()).toEqual([a.orgId, b.orgId].sort());
    // Повтор ничего не меняет — истории и колокольчика второй раз не будет.
    expect(await setTelegramBotState(t.app.db, 5001, true)).toEqual([]);
    expect(await telegramChat(t.app.db, a.ownerUserId)).toMatchObject({ stopped: true });
    expect((await telegramChatsFor(t.app.db, [b.ownerUserId])).get(b.ownerUserId)).toMatchObject({
      stopped: true,
    });
    // Хвост проверки сборки этапа 1: из контекста организации — только пользователь этой организации.
    expect(
      await withOrgContext(t.app.db, ctxA(), (tx) => telegramChat(tx, a.ownerUserId)),
    ).toMatchObject({ chatId: 5001 });
    expect(
      await withOrgContext(t.app.db, ctxA(), (tx) => telegramChat(tx, b.ownerUserId)),
    ).toBeNull();
    expect(
      await withOrgContext(t.app.db, ctxA(), (tx) =>
        telegramChatsFor(tx, [a.ownerUserId, b.ownerUserId]),
      ),
    ).toEqual(new Map([[a.ownerUserId, expect.objectContaining({ chatId: 5001 })]]));

    // Новое сообщение не ставится; сообщение в общий чат фирмы — ставится (группа не та же отметка).
    const after = await withOrgContext(t.app.db, ctxA(), (tx) =>
      enqueueTelegram(
        tx,
        [
          { userId: a.ownerUserId, chatId: 5001, kind: 'reminders', text: 'После остановки' },
          { userId: a.ownerUserId, chatId: -9001, kind: 'group', text: 'В группу' },
        ],
        NOW,
      ),
    );
    expect(after).toHaveLength(1);
    // Стоявшее до остановки — «Ошибка: получатель недоступен», а не отправка в заблокированный чат.
    const claimed = await withOrgContext(t.app.db, ctxA(), (tx) =>
      claimOutbox(tx, { now: NOW, limit: 10, leaseSeconds: 60, ids: queued }),
    );
    expect(claimed).toEqual([]);
    const [row] = await t.admin.db
      .select({ status: telegramOutbox.status, error: telegramOutbox.lastError })
      .from(telegramOutbox)
      .where(eq(telegramOutbox.id, queued[0]!));
    expect(row).toEqual({ status: 'error', error: OUTBOX_BOT_STOPPED });

    const started = await setTelegramBotState(t.app.db, 5001, false);
    expect(started).toHaveLength(2);
    expect(await telegramChat(t.app.db, a.ownerUserId)).toMatchObject({ stopped: false });
    expect(
      await withOrgContext(t.app.db, ctxA(), (tx) =>
        enqueueTelegram(
          tx,
          [{ userId: a.ownerUserId, chatId: 5001, kind: 'reminders', text: 'Снова' }],
          NOW,
        ),
      ),
    ).toHaveLength(1);
  });

  it('«Устарело»: ждавшие дольше суток — только без контекста, момент — не позже часов базы (Н-47)', async () => {
    const [old, fresh] = await withOrgContext(t.app.db, ctxA(), (tx) =>
      enqueueTelegram(
        tx,
        [
          { userId: a.ownerUserId, chatId: 5001, kind: 'reminders', text: 'Давнее' },
          { userId: a.ownerUserId, chatId: 5001, kind: 'reminders', text: 'Свежее' },
        ],
        NOW,
      ),
    );
    await t.admin.db
      .update(telegramOutbox)
      .set({ createdAt: sql`now() - interval '2 days'` })
      .where(eq(telegramOutbox.id, old!));
    // Часы приложения далеко впереди — функция берёт часы базы: свежая строка не устаревает.
    // Из контекста организации — ничего (стоящие с прошлых тестов давние строки тоже ждут).
    expect(
      await withOrgContext(t.app.db, ctxA(), (tx) =>
        tx.execute<{ n: number }>(sql`select app.telegram_outbox_expire(now()) as n`),
      ),
    ).toEqual([{ n: 0 }]);
    expect(await expireTelegramOutbox(t.app.db, new Date('2099-01-01T00:00:00Z'))).toBeGreaterThan(
      0,
    );
    const status = async (id: string) =>
      (
        await t.admin.db
          .select({ status: telegramOutbox.status })
          .from(telegramOutbox)
          .where(eq(telegramOutbox.id, id))
      )[0]?.status;
    expect(await status(old!)).toBe('stale');
    expect(await status(fresh!)).toBe('pending');
  });
});
