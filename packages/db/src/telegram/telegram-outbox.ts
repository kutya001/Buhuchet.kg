import {
  asBotMessage,
  CODE_KINDS,
  OUTBOX_ERROR_MAX,
  OUTBOX_BOT_STOPPED,
  OUTBOX_UNDELIVERABLE,
  RecordChangedError,
  type NotifyKind,
  type NotifyMode,
  type NotifySettings,
  type OutboxKind,
  type OutboxStatus,
  type BotMessage,
} from '@buhuchet/domain';
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { Db, Tx } from '../client';
import {
  telegramDigestDays,
  telegramGroups,
  telegramLinks,
  telegramNotifySettings,
  telegramOutbox,
  users,
} from '../schema';
import { writeHistory } from '../history';

/*
 * Журнал отправок и очередь Telegram (задача 2.25, docs/decisions.md, п. Б-5; миграции 0078–0079):
 * постановка в очередь, разбор очереди пачками с повторами, запись служебных сообщений бота и отметка
 * «напоминания за день собраны». Всё, кроме `logTelegram`, `telegramOutboxOrgs` и `telegramDigestOrgs`,
 * — в контексте организации `withOrgContext` (RLS).
 */

const asDate = (v: Date | string): Date => (v instanceof Date ? v : new Date(v));

/** Сообщение в очередь: кому, в какой чат, что и о чём. */
export interface OutboxMessage {
  userId: string;
  chatId: number;
  kind: OutboxKind;
  text: string;
  /** Одно такое сообщение: повтор с тем же ключом ничего не добавляет. */
  dedupeKey?: string | null;
  /**
   * Описание сообщения с таблицами и кнопками (поток Т, задача Т1): из него при отправке строятся оба
   * вида сообщения, по нему принимаются нажатия. `text` при этом — его простой текст (`botPlainText`).
   */
  message?: BotMessage | null;
}

/**
 * Поставить в очередь организации из контекста; повтор с тем же ключом пропускается. Номера новых строк.
 * `now` — часы приложения: с этого момента строку можно отправлять (в тестах и на демо-стенде часы стоят
 * на месте, поэтому время базы не годится). Сообщения одного вызова уходят в порядке списка.
 */
export async function enqueueTelegram(
  tx: Tx,
  messages: readonly OutboxMessage[],
  now?: Date,
): Promise<string[]> {
  if (!messages.length) return [];
  // Бот остановлен (ТЗ «Доработки 06.12.2026», П15; аудит Н-46): сотруднику, заблокировавшему бота, в
  // очередь не ставится — до «Запустить». Сообщения в общий чат фирмы (`group`) это не касается.
  const personal = [...new Set(messages.filter((m) => m.kind !== 'group').map((m) => m.userId))];
  const stopped = personal.length
    ? new Set(
        (
          await tx
            .select({ userId: telegramLinks.userId, chatId: telegramLinks.chatId })
            .from(telegramLinks)
            .where(
              and(
                inArray(telegramLinks.userId, personal),
                sql`${telegramLinks.botStoppedAt} is not null`,
              ),
            )
        ).map((r) => `${r.userId} ${r.chatId}`),
      )
    : new Set<string>();
  const queued = messages.filter(
    (m) => m.kind === 'group' || !stopped.has(`${m.userId} ${m.chatId}`),
  );
  if (!queued.length) return [];
  const rows = await tx
    .insert(telegramOutbox)
    .values(
      queued.map((m, i) => ({
        orgId: sql`app.current_org_id()`,
        userId: m.userId,
        chatId: m.chatId,
        kind: m.kind,
        text: m.text,
        dedupeKey: m.dedupeKey ?? null,
        payload: m.message ?? null,
        // Порядок отправки — порядок списка: каждое следующее сообщение на миллисекунду позже, последнее — `now`.
        ...(now ? { nextAt: new Date(now.getTime() - (queued.length - 1 - i)) } : {}),
      })),
    )
    .onConflictDoNothing({ target: telegramOutbox.dedupeKey })
    .returning({ id: telegramOutbox.id });
  return rows.map((r) => r.id);
}

/** Строка очереди, взятая на отправку. */
export interface ClaimedOutbox {
  id: string;
  chatId: number;
  kind: OutboxKind;
  text: string;
  /** Номер этой попытки (с 1). */
  tries: number;
  /** Описание сообщения с таблицами и кнопками; пусто — обычный текст. */
  message: BotMessage | null;
  /** Получатель включил «Сообщения простым текстом». */
  plain: boolean;
}

/**
 * Взять на отправку до `limit` строк, которым пора (`next_at` наступил): попытка засчитывается сразу, а
 * строка до `leaseSeconds` не достаётся другому запуску (`for update skip locked`). `ids` — только эти
 * строки (отправить сразу после действия).
 */
export async function claimOutbox(
  tx: Tx,
  o: { now: Date; limit: number; leaseSeconds: number; ids?: readonly string[] },
): Promise<ClaimedOutbox[]> {
  if (o.ids && !o.ids.length) return [];
  // Получатель отвязал или сменил Telegram, его заблокировали, он остановил бота (Н-46) — строка не уходит
  // в прежний чат. Строка в
  // общий чат фирмы (вид `group`, задача Т8) уходит, пока группа подключена к организации и бот в ней.
  await tx
    .update(telegramOutbox)
    .set({
      status: 'error',
      // Остановил бота — своя подпись в журнале (Н-46), иначе «отвязал, сменил или заблокирован».
      lastError: sql`case when ${telegramOutbox.kind} <> 'group' and exists (select 1 from ${telegramLinks} where ${telegramLinks.userId} = ${telegramOutbox.userId} and ${telegramLinks.chatId} = ${telegramOutbox.chatId} and ${telegramLinks.botStoppedAt} is not null) then ${OUTBOX_BOT_STOPPED} else ${OUTBOX_UNDELIVERABLE} end`,
    })
    .where(
      and(
        eq(telegramOutbox.status, 'pending'),
        lte(telegramOutbox.nextAt, o.now),
        o.ids ? inArray(telegramOutbox.id, [...o.ids]) : undefined,
        sql`case when ${telegramOutbox.kind} = 'group' then not exists (select 1 from ${telegramGroups} where ${telegramGroups.orgId} = ${telegramOutbox.orgId} and ${telegramGroups.chatId} = ${telegramOutbox.chatId} and ${telegramGroups.goneAt} is null) else not exists (select 1 from ${telegramLinks} inner join ${users} on ${users.id} = ${telegramLinks.userId} where ${telegramLinks.userId} = ${telegramOutbox.userId} and ${telegramLinks.chatId} = ${telegramOutbox.chatId} and ${telegramLinks.botStoppedAt} is null and not ${users.blocked}) end`,
      ),
    );
  // Сначала — по порядку очереди: строки блокируются здесь, порядок отправки — этот же (сообщения одного
  // напоминания идут друг за другом: сообщение дня, потом сообщения с кнопками).
  const due = (
    await tx
      .select({ id: telegramOutbox.id })
      .from(telegramOutbox)
      .where(
        and(
          eq(telegramOutbox.status, 'pending'),
          lte(telegramOutbox.nextAt, o.now),
          o.ids ? inArray(telegramOutbox.id, [...o.ids]) : undefined,
        ),
      )
      .orderBy(asc(telegramOutbox.nextAt), asc(telegramOutbox.createdAt), asc(telegramOutbox.id))
      .limit(o.limit)
      .for('update', { skipLocked: true })
  ).map((r) => r.id);
  if (!due.length) return [];
  const order = new Map(due.map((id, i) => [id, i]));
  const lease = new Date(o.now.getTime() + o.leaseSeconds * 1000);
  const rows = await tx
    .update(telegramOutbox)
    .set({ tries: sql`${telegramOutbox.tries} + 1`, nextAt: lease })
    .where(inArray(telegramOutbox.id, due))
    .returning({
      id: telegramOutbox.id,
      chatId: telegramOutbox.chatId,
      kind: telegramOutbox.kind,
      text: telegramOutbox.text,
      tries: telegramOutbox.tries,
      userId: telegramOutbox.userId,
      payload: telegramOutbox.payload,
    });
  // «Сообщения простым текстом» получателей — только у строк с описанием сообщения; у строки в общий чат
  // фирмы получатель — группа, а не владелец, который её подключил.
  const rich = [
    ...new Set(rows.filter((r) => r.payload && r.kind !== 'group').map((r) => r.userId)),
  ];
  const plain = new Set(
    rich.length
      ? (
          await tx
            .select({ userId: users.id })
            .from(users)
            .where(and(inArray(users.id, rich), eq(users.telegramPlain, true)))
        ).map((r) => r.userId)
      : [],
  );
  return rows
    .sort((a, b) => order.get(a.id)! - order.get(b.id)!)
    .map((r) => ({
      id: r.id,
      chatId: r.chatId,
      kind: r.kind,
      text: r.text ?? '',
      tries: r.tries,
      message: asBotMessage(r.payload),
      plain: r.kind !== 'group' && plain.has(r.userId),
    }));
}

/**
 * Итог попытки: отправлено, повторить в такой момент, окончательная ошибка или «отложено» — Telegram
 * попросил подождать (429) или строку не успели отправить после такой просьбы: попытка не засчитывается
 * (аудит 06.12.2026, Н-48).
 */
export type OutboxOutcome =
  | { id: string; result: 'sent'; at: Date; messageId?: number }
  | { id: string; result: 'retry'; at: Date; error: string }
  | { id: string; result: 'defer'; at: Date; error?: string }
  | { id: string; result: 'error'; error: string };

/** Записать итоги попыток. */
export async function finishOutbox(tx: Tx, outcomes: readonly OutboxOutcome[]): Promise<void> {
  for (const o of outcomes) {
    const set =
      o.result === 'sent'
        ? {
            status: 'sent' as const,
            sentAt: o.at,
            lastError: null,
            ...(o.messageId !== undefined ? { messageId: o.messageId } : {}),
          }
        : o.result === 'retry'
          ? {
              status: 'pending' as const,
              nextAt: o.at,
              lastError: o.error.slice(0, OUTBOX_ERROR_MAX),
            }
          : o.result === 'defer'
            ? {
                status: 'pending' as const,
                nextAt: o.at,
                // Попытку засчитал `claimOutbox` — здесь она возвращается.
                tries: sql`greatest(${telegramOutbox.tries} - 1, 0)`,
                ...(o.error !== undefined ? { lastError: o.error.slice(0, OUTBOX_ERROR_MAX) } : {}),
              }
            : { status: 'error' as const, lastError: o.error.slice(0, OUTBOX_ERROR_MAX) };
    await tx.update(telegramOutbox).set(set).where(eq(telegramOutbox.id, o.id));
  }
}

/**
 * Сообщение бота, отправленное сразу, — в журнал (функция `app.telegram_log`, работает и без организации;
 * без описания и номера сообщения — их пишет `logBotMessage`). У кода восстановления текст не пишется.
 * Прежний вариант функции с шестью параметрами принимал только служебные виды — ответы бота (`bot_cmd`,
 * `bot_reply`, сообщения общего чата) в журнал не попадали.
 */
const isCodeKind = (kind: OutboxKind) => (CODE_KINDS as readonly OutboxKind[]).includes(kind);

export async function logTelegram(
  db: Db | Tx,
  entry: {
    userId: string;
    chatId: number;
    kind: OutboxKind;
    text: string;
    ok: boolean;
    error?: string;
  },
): Promise<void> {
  await db.execute(
    // Текст кода в базу не передаётся вовсе (его не пишет и функция): не попадёт и в журнал PostgreSQL.
    sql`select app.telegram_log(${entry.userId}, ${entry.chatId}, ${entry.kind}, ${isCodeKind(entry.kind) ? null : entry.text}, ${entry.ok}, ${entry.error ?? null}, null::jsonb, null::bigint)`,
  );
}

/** Организации, у которых в очереди есть что отправить сейчас. */
export async function telegramOutboxOrgs(db: Db, now: Date): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(
    sql`select f.id from app.telegram_outbox_orgs(${now.toISOString()}::timestamptz) as f(id)`,
  );
  return rows.map((r) => r.id);
}

/** Организации, которым пора собрать напоминания за день, и этот день по их часовому поясу. */
export async function telegramDigestOrgs(
  db: Db,
  now: Date,
): Promise<{ orgId: string; day: string }[]> {
  const rows = await db.execute<{ org_id: string; day: string | Date }>(
    sql`select org_id, day::text as day from app.telegram_digest_orgs(${now.toISOString()}::timestamptz)`,
  );
  return rows.map((r) => ({ orgId: r.org_id, day: String(r.day).slice(0, 10) }));
}

/**
 * Отметить, что напоминания организации за день собраны. false — уже собраны (другой запуск успел):
 * тогда собирать не нужно. Отметка — в той же транзакции, что и очередь: упавший сбор её не оставит.
 */
export async function markDigestDay(tx: Tx, day: string): Promise<boolean> {
  const rows = await tx
    .insert(telegramDigestDays)
    .values({ orgId: sql`app.current_org_id()`, day })
    .onConflictDoNothing()
    .returning({ day: telegramDigestDays.day });
  return rows.length > 0;
}

/** Привязанные Telegram пользователей организации из контекста. */
export async function telegramChatsOf(
  tx: Tx,
  userIds: readonly string[],
): Promise<Map<string, number>> {
  if (!userIds.length) return new Map();
  const rows = await tx
    .select({ userId: telegramLinks.userId, chatId: telegramLinks.chatId })
    .from(telegramLinks)
    .where(inArray(telegramLinks.userId, [...userIds]));
  return new Map(rows.map((r) => [r.userId, r.chatId]));
}

/** Строка журнала (для проверок и экрана журнала Админки). */
export interface OutboxRow {
  id: string;
  userId: string;
  chatId: number;
  kind: OutboxKind;
  text: string | null;
  status: OutboxStatus;
  tries: number;
  nextAt: Date;
  lastError: string | null;
  sentAt: Date | null;
  dedupeKey: string | null;
  createdAt: Date;
}

/** Журнал организации из контекста, сначала новые (до `limit` строк). */
export async function listOutbox(tx: Tx, limit = 200): Promise<OutboxRow[]> {
  const rows = await tx
    .select()
    .from(telegramOutbox)
    .orderBy(sql`${telegramOutbox.createdAt} desc`, sql`${telegramOutbox.id} desc`)
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    userId: r.userId,
    chatId: r.chatId,
    kind: r.kind,
    text: r.text,
    status: r.status,
    tries: r.tries,
    nextAt: asDate(r.nextAt),
    lastError: r.lastError,
    sentAt: r.sentAt ? asDate(r.sentAt) : null,
    dedupeKey: r.dedupeKey,
    createdAt: asDate(r.createdAt),
  }));
}

/** Настройки уведомлений пользователя организации из контекста (нет строки — «Все», всё включено). */
export interface StoredNotifySettings extends NotifySettings {
  version: number;
}

export async function getNotifySettings(tx: Tx, userId: string): Promise<StoredNotifySettings> {
  const [row] = await tx
    .select({
      mode: telegramNotifySettings.mode,
      off: telegramNotifySettings.off,
      version: telegramNotifySettings.version,
    })
    .from(telegramNotifySettings)
    .where(eq(telegramNotifySettings.userId, userId));
  return row
    ? { mode: row.mode, off: row.off as NotifyKind[], version: row.version }
    : { mode: 'all', off: [], version: 0 };
}

/** Настройки уведомлений всех сотрудников организации из контекста. */
export async function notifySettingsOf(tx: Tx): Promise<Map<string, NotifySettings>> {
  const rows = await tx
    .select({
      userId: telegramNotifySettings.userId,
      mode: telegramNotifySettings.mode,
      off: telegramNotifySettings.off,
    })
    .from(telegramNotifySettings);
  return new Map(rows.map((r) => [r.userId, { mode: r.mode, off: r.off as NotifyKind[] }]));
}

/**
 * Сохранить режим и переключатели своего профиля: версия 0 — строки ещё нет (создаётся), иначе — правка
 * с проверкой версии (устаревшая — «запись изменена другим пользователем»). В историю сотрудника —
 * «Уведомления: было → стало» (прототип `bindNotify`), в той же транзакции.
 */
export async function saveNotifySettings(
  tx: Tx,
  input: {
    userId: string;
    employeeId: string;
    version: number;
    mode: NotifyMode;
    off: readonly NotifyKind[];
    /** Подпись «было» и «стало» для истории: «Все», «Только ручные задачи», «… отключено». */
    from: string;
    to: string;
  },
): Promise<StoredNotifySettings> {
  const rows =
    input.version === 0
      ? await tx
          .insert(telegramNotifySettings)
          .values({
            userId: input.userId,
            orgId: sql`app.current_org_id()`,
            mode: input.mode,
            off: [...input.off],
            updatedBy: sql`app.current_user_id()`,
          })
          .onConflictDoNothing()
          .returning({ version: telegramNotifySettings.version })
      : await tx
          .update(telegramNotifySettings)
          .set({
            mode: input.mode,
            off: [...input.off],
            version: sql`${telegramNotifySettings.version} + 1`,
            updatedAt: sql`now()`,
            updatedBy: sql`app.current_user_id()`,
          })
          .where(
            and(
              eq(telegramNotifySettings.userId, input.userId),
              eq(telegramNotifySettings.version, input.version),
            ),
          )
          .returning({ version: telegramNotifySettings.version });
  if (!rows.length) {
    const now = await getNotifySettings(tx, input.userId);
    throw new RecordChangedError('telegram_notify_settings', input.userId, now.version);
  }
  await writeHistory(tx, {
    entity: 'employee',
    entityId: input.employeeId,
    action: 'update',
    changes: [{ field: 'notify', from: input.from, to: input.to }],
  });
  return getNotifySettings(tx, input.userId);
}

/**
 * Журнал отправок: удалить отправленные, ошибки и устаревшие строки, записанные раньше `before`
 * (аудит 06.12.2026, Н-49; функция `app.telegram_outbox_cleanup`, строки всех организаций и платформы).
 * Возвращает, сколько удалено.
 */
export async function cleanupTelegramOutbox(db: Db, before: Date): Promise<number> {
  const [row] = await db.execute<{ n: number }>(
    sql`select app.telegram_outbox_cleanup(${before.toISOString()}::timestamptz) as n`,
  );
  return Number(row?.n ?? 0);
}

/**
 * «Устарело» (аудит 06.12.2026, Н-47; функция этапа 0 `app.telegram_outbox_expire`): строки «Ожидает»,
 * ждавшие дольше суток (организация заблокирована, бот отключён), больше не отправляются. Только без
 * пользователя и организации в контексте — из контекста функция ничего не меняет; момент — не позже часов
 * базы (функция берёт меньший). Возвращает, сколько строк устарело.
 */
export async function expireTelegramOutbox(db: Db, now: Date): Promise<number> {
  const [row] = await db.execute<{ n: number }>(
    sql`select app.telegram_outbox_expire(${now.toISOString()}::timestamptz) as n`,
  );
  return Number(row?.n ?? 0);
}

/** Времена задач «каждые 5 минут» одной организации (`jobOrgTimes`). */
export interface JobOrgTimes {
  orgId: string;
  /** «Час напоминаний» «ЧЧ:ММ»; пусто — нет строки настроек (по умолчанию 09:00). */
  digestAt: string | null;
  /** Время строк «К оплате» и «Оплата за обслуживание» «ЧЧ:ММ»; пусто — по умолчанию. */
  payAt: string | null;
  feeAt: string | null;
  /** С `seriesSince` были события повторов задач (поставлена, закончилась, остановлена). */
  series: boolean;
}

/**
 * Все организации с временами задач «каждые 5 минут» одним запросом (аудит 06.12.2026, Н-51; функция
 * `app.job_org_times`): задача открывает транзакцию только тем, кому пора.
 */
export async function jobOrgTimes(db: Db, seriesSince: Date): Promise<JobOrgTimes[]> {
  const rows = await db.execute<{
    org_id: string;
    digest_at: string | null;
    pay_at: string | null;
    fee_at: string | null;
    series: boolean;
  }>(sql`select * from app.job_org_times(${seriesSince.toISOString()}::timestamptz)`);
  return rows.map((r) => ({
    orgId: r.org_id,
    digestAt: r.digest_at,
    payAt: r.pay_at,
    feeAt: r.fee_at,
    series: r.series,
  }));
}
