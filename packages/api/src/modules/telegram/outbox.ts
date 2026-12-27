import {
  claimOutbox,
  claimPlatformOutbox,
  enqueueTelegram,
  expireTelegramOutbox,
  finishOutbox,
  finishPlatformOutbox,
  releaseRateLimit,
  takeRateLimit,
  telegramBotRich,
  telegramOutboxOrgs,
  withOrgContext,
  type ClaimedOutbox,
  type OutboxMessage,
  type OutboxOutcome,
  type Tx,
} from '@buhuchet/db';
import {
  platformFileKey,
  redactBotToken,
  type TelegramPhotoResult,
  type TelegramSendOptions,
  type TelegramSendResult,
} from '@buhuchet/adapters';
import {
  botHasMarkup,
  botKeyboard,
  botPlainText,
  botRichHtml,
  CAST_IMAGES_SECTION,
  castImageName,
  castImageType,
  OUTBOX_BATCH,
  OUTBOX_LEASE_SECONDS,
  OUTBOX_MAX_BATCHES,
  OUTBOX_MAX_TRIES,
  OUTBOX_PARALLEL_CHATS,
  OUTBOX_PAUSE_MS,
  OUTBOX_ROUND_MAX,
  OUTBOX_SEND_BUDGET_MS,
  OUTBOX_SEND_LEASE,
  outboxPacer,
  outboxRetryDelaySeconds,
  outboxTooMany,
  type BotMessage,
  type OutboxPacer,
} from '@buhuchet/domain';
import type { Job, JobContext } from '../../deps';
import { blockedChats, botStateChanged } from './bot-stopped';

/*
 * Очередь Telegram (ТЗ «Уведомления в Telegram», Админка → «Модуль Телеграмм»; прототип
 * admin/telegram.js: «отправляются пачками», «после 5 повторов» — «Ошибка»; задача 2.25,
 * docs/decisions.md, п. Б-5). Напоминания за день и события (новая задача, возврат на доработку и
 * т. п.) ставятся в очередь в той же транзакции, что и действие, и уходят пачками по 25 строк; разные
 * чаты — одновременно в пределах Telegram (аудит 06.12.2026, Н-48, Н-50). Временная ошибка повторяется
 * позже (1, 2, 4, 8 минут), «слишком часто» (429) — через сколько попросил Telegram и без засчитанной
 * попытки; после 5 попыток или при постоянной ошибке (бот заблокирован, чат не найден) — «Ошибка».
 */

/** Пауза между пачками; в тестах — без ожидания. */
export type Pause = (ms: number) => Promise<void>;
const realPause: Pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Текст исключения отправки — для журнала: адрес запроса к Telegram содержит токен бота
 * (`/bot<токен>/`); переходник вычищает его сам, здесь — ещё раз для любого другого `deps.telegram`.
 */
export { redactBotToken };

/** Строка очереди: у сообщения с таблицами и кнопками — ещё описание и «простым текстом» получателя. */
type QueuedRow = Pick<ClaimedOutbox, 'id' | 'chatId' | 'kind' | 'text' | 'tries'> &
  Partial<Pick<ClaimedOutbox, 'message' | 'plain'>>;

/**
 * Как отправить сообщение с описанием (поток Т, задача Т1): кнопки под сообщением — всегда; вид с
 * таблицами — если в сообщении есть выделенный заголовок или таблицы и получателю не нужен простой
 * текст (свой переключатель или выключенные таблицы платформы); код подтверждения — моноширинным.
 */
export function botSendOptions(
  message: BotMessage,
  o: { plain: boolean },
): Pick<TelegramSendOptions, 'keyboard' | 'rich' | 'code'> {
  const keyboard = botKeyboard(message);
  return {
    ...(keyboard.length ? { keyboard } : {}),
    ...(!o.plain && botHasMarkup(message) ? { rich: botRichHtml(message) } : {}),
    ...(message.code !== undefined ? { code: message.code } : {}),
  };
}

/**
 * Номера картинок рассылки у Telegram (поток Т, задача Т6): картинка грузится один раз, остальным
 * получателям уходит по номеру. Только в памяти процесса и не больше `PHOTO_IDS_MAX` — потерянный номер
 * значит лишь ещё одну загрузку.
 */
const photoIds = new Map<string, string>();
/** Картинки, которые сейчас грузятся: другие чаты ждут номер файла, а не грузят её ещё раз. */
const photoUploads = new Map<string, Promise<void>>();
const PHOTO_IDS_MAX = 50;

/** Отказ без обращения к Telegram (картинки нет в хранилище) — как постоянная ошибка Telegram. */
const refusedPhoto = (description: string): Extract<TelegramSendResult, { ok: false }> => ({
  ok: false,
  errorCode: 0,
  description,
  permanent: true,
});

/**
 * Сообщение с картинкой: подпись — заголовок и текст (с разметкой или простым текстом), кнопки — под
 * картинкой. Сначала по номеру файла у Telegram, если картинку уже отправляли; не принял — загрузка.
 */
async function sendPhotoRow(
  ctx: JobContext,
  row: QueuedRow,
  message: BotMessage & { image: string },
  plain: boolean,
): Promise<TelegramPhotoResult> {
  const telegram = ctx.telegram!;
  const o = botSendOptions(message, { plain });
  const options = {
    caption: o.rich ?? botPlainText(message),
    ...(o.rich ? { html: true } : {}),
    ...(o.keyboard ? { keyboard: o.keyboard } : {}),
  };
  // Картинку уже грузят для другого чата (чаты отправляются одновременно) — дождаться её номера, а не
  // грузить ещё раз. Без ожидания между проверкой и началом загрузки: иначе два чата начнут обе.
  for (let p = photoUploads.get(message.image); p; p = photoUploads.get(message.image)) await p;
  const known = photoIds.get(message.image);
  if (known) {
    const res = await telegram.sendPhoto(row.chatId, { fileId: known }, options);
    if (res.ok || !res.permanent) return res;
    photoIds.delete(message.image);
  }
  const upload = (async (): Promise<TelegramPhotoResult> => {
    const bytes = await ctx.storage.get(platformFileKey(CAST_IMAGES_SECTION, message.image));
    if (!bytes) return refusedPhoto('Картинка рассылки не найдена в хранилище');
    const type = castImageType(bytes);
    if (!type) return refusedPhoto('Картинка рассылки — не JPG, PNG и не WebP');
    const res = await telegram.sendPhoto(
      row.chatId,
      { bytes, name: castImageName(type), contentType: type },
      options,
    );
    if (res.ok && res.fileId) {
      if (photoIds.size >= PHOTO_IDS_MAX) photoIds.delete(photoIds.keys().next().value!);
      photoIds.set(message.image, res.fileId);
    }
    return res;
  })();
  const done = upload.then(
    () => undefined,
    () => undefined,
  );
  photoUploads.set(message.image, done);
  try {
    return await upload;
  } finally {
    if (photoUploads.get(message.image) === done) photoUploads.delete(message.image);
  }
}

/** Итог отправки строки и, если Telegram ответил «слишком часто», через сколько секунд можно снова. */
interface SendResult {
  outcome: OutboxOutcome;
  tooMany: number | null;
}

/** Отправить одну строку и решить, что с ней дальше. */
async function sendOne(
  ctx: JobContext,
  row: QueuedRow,
  o: { rich: boolean },
  now: () => Date,
): Promise<SendResult> {
  const fail = (error: string, permanent: boolean, retryAfter?: number): SendResult => ({
    tooMany: null,
    outcome:
      permanent || row.tries >= OUTBOX_MAX_TRIES
        ? { id: row.id, result: 'error', error }
        : {
            id: row.id,
            result: 'retry',
            error,
            at: new Date(now().getTime() + outboxRetryDelaySeconds(row.tries, retryAfter) * 1000),
          },
  });
  const telegram = ctx.telegram;
  if (!telegram) return fail('Telegram-бот не подключён', false);
  try {
    const plain = !o.rich || row.plain === true;
    const message = row.message;
    const res =
      message?.image !== undefined
        ? await sendPhotoRow(ctx, row, { ...message, image: message.image }, plain)
        : await telegram.sendMessage(row.chatId, row.text, {
            disableLinkPreview: true,
            ...(message ? botSendOptions(message, { plain }) : {}),
          });
    if (res.ok) {
      // Номер сообщения нужен только сообщению с кнопками: по нему бот находит его при нажатии.
      return {
        tooMany: null,
        outcome: {
          id: row.id,
          result: 'sent',
          at: now(),
          ...(row.message ? { messageId: res.messageId } : {}),
        },
      };
    }
    // «Слишком часто» (429) — не вина сообщения: попытка не засчитывается, строка ждёт, сколько попросил
    // Telegram (аудит 06.12.2026, Н-48).
    const tooMany = outboxTooMany(res);
    if (tooMany !== null) {
      return {
        tooMany,
        outcome: {
          id: row.id,
          result: 'defer',
          at: new Date(now().getTime() + tooMany * 1000),
          error: `${res.errorCode}: ${res.description}`,
        },
      };
    }
    return fail(`${res.errorCode}: ${res.description}`, res.permanent, res.retryAfterSeconds);
  } catch (err) {
    return fail(redactBotToken(err instanceof Error ? err.message : String(err)), false);
  }
}

/**
 * Отправить взятые строки с учётом пределов Telegram (аудит 06.12.2026, Н-48, Н-50): разные чаты —
 * одновременно (не больше `OUTBOX_PARALLEL_CHATS`), сообщения одного чата — по порядку очереди и не чаще
 * одного в секунду, всего — не чаще `OUTBOX_GAP_MS`. Telegram ответил «слишком часто» — эта строка и все
 * ещё не отправленные откладываются на просьбу Telegram без засчитанной попытки.
 * Итог отправленной строки записывается сразу (`record`), а не после всей пачки: по номеру сообщения в
 * чате бот принимает нажатие кнопки, и кнопка, нажатая через секунду после прихода, не должна отвечать
 * «Кнопка устарела». Отложенные — одной записью в конце. Итоги — в порядке строк.
 */
async function sendRows(
  ctx: JobContext,
  rows: readonly QueuedRow[],
  o: {
    pacer: OutboxPacer;
    pause: Pause;
    rich: () => Promise<boolean>;
    stopAt?: number;
    record: (rows: QueuedRow[], outcomes: OutboxOutcome[]) => Promise<void>;
  },
): Promise<OutboxOutcome[]> {
  const now = () => ctx.clock.now();
  const chats = new Map<number, QueuedRow[]>();
  for (const row of rows) {
    const list = chats.get(row.chatId);
    if (list) list.push(row);
    else chats.set(row.chatId, [row]);
  }
  const results = new Map<string, OutboxOutcome>();
  const deferred: QueuedRow[] = [];
  // «Сообщения с таблицами» платформы читаются раз и только если есть такие сообщения.
  const rich = rows.some((r) => r.message) ? await o.rich() : true;
  const queue = [...chats.values()];
  // Строка с 429 и строки, отложенные после неё, встают по порядку круга, по миллисекунде каждая, и все —
  // не позже момента, который назвал Telegram (строк в круге не больше `rows.length`): сообщения чата уходят
  // по порядку очереди (п. С-1). Момент — по часам приложения (`now`); разность настоящих часов
  // (`Date.now()`) в него не пишется — иначе отложенная строка вставала раньше строки с 429
  // (docs/typical-mistakes.md № 137).
  let heldBase: number | null = null;
  let seq = 0;
  const next = (base: number) => new Date(base + seq++);
  const worker = async () => {
    for (let list = queue.shift(); list; list = queue.shift()) {
      for (const row of list) {
        // Занятие «один отправитель» скоро истечёт: остаток круга ждёт следующего запуска без засчитанной
        // попытки — иначе второй отправитель взял бы те же строки (сообщения ушли бы дважды).
        if (o.stopAt !== undefined && Date.now() >= o.stopAt) {
          // Не позже `now` (стенд с постоянными часами `FIXED_NOW` иначе её не взял бы) и после строки с 429.
          results.set(row.id, {
            id: row.id,
            result: 'defer',
            at: next(heldBase ?? now().getTime() - rows.length),
          });
          deferred.push(row);
          continue;
        }
        if (o.pacer.heldUntil > Date.now()) {
          // Telegram попросил подождать: строка остаётся в очереди, попытка не засчитывается.
          results.set(row.id, {
            id: row.id,
            result: 'defer',
            at: next(heldBase ?? now().getTime() + (o.pacer.heldUntil - Date.now()) - rows.length),
          });
          deferred.push(row);
          continue;
        }
        const at = o.pacer.reserve(row.chatId, Date.now());
        const wait = at - Date.now();
        if (wait > 0) await o.pause(wait);
        const sent = await sendOne(ctx, row, { rich }, now);
        let outcome = sent.outcome;
        if (sent.tooMany !== null) {
          o.pacer.holdUntil(Date.now() + sent.tooMany * 1000);
          heldBase = now().getTime() + sent.tooMany * 1000 - rows.length;
          if (outcome.result === 'defer') outcome = { ...outcome, at: next(heldBase) };
        }
        results.set(row.id, outcome);
        if (outcome.result === 'defer') deferred.push(row);
        else await o.record([row], [outcome]);
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(OUTBOX_PARALLEL_CHATS, queue.length) }, () => worker()),
  );
  if (deferred.length)
    await o.record(
      deferred,
      deferred.map((r) => results.get(r.id)!),
    );
  return rows.map((r) => results.get(r.id)!);
}

/** Откуда берутся строки очереди: организация (`orgId`) или сообщения администраторам платформы. */
interface OutboxSource {
  orgId: string | null;
  claim: (now: Date, limit: number) => Promise<QueuedRow[]>;
  finish: (outcomes: OutboxOutcome[]) => Promise<void>;
}

function orgSource(ctx: JobContext, orgId: string, ids?: readonly string[]): OutboxSource {
  return {
    orgId,
    claim: (now, limit) =>
      withOrgContext(ctx.db, { orgId, kind: 'job' }, (tx) =>
        claimOutbox(tx, {
          now,
          limit,
          leaseSeconds: OUTBOX_LEASE_SECONDS,
          ...(ids ? { ids } : {}),
        }),
      ),
    finish: (outcomes) =>
      withOrgContext(ctx.db, { orgId, kind: 'job' }, (tx) => finishOutbox(tx, outcomes)),
  };
}

/**
 * Строки без организации — сообщения администраторам платформы: заявка с сайта с кнопками (поток Т,
 * задача Т6) и те, что Админка → «Телеграм» снова поставила в очередь «Повторить отправку» (задача
 * 2.41). Под RLS их не видно ни в одной организации, поэтому их берут и отмечают функции базы; у
 * сообщения с кнопками запоминается номер в чате — по нему бот принимает нажатие. Отложенная после 429
 * строка у функции базы — обычный повтор (такие строки редки).
 */
function platformSource(ctx: JobContext): OutboxSource {
  return {
    orgId: null,
    claim: (now, limit) =>
      claimPlatformOutbox(ctx.db, { now, limit, leaseSeconds: OUTBOX_LEASE_SECONDS }),
    finish: (outcomes) =>
      finishPlatformOutbox(
        ctx.db,
        outcomes.map((x) =>
          x.result === 'defer'
            ? { id: x.id, result: 'retry', at: x.at, error: x.error ?? '429' }
            : x,
        ),
      ),
  };
}

/** Записать итоги и предупредить в журнал о неотправленных. Возвращает число отправленных. */
async function finishRows(
  ctx: JobContext,
  source: OutboxSource,
  rows: readonly QueuedRow[],
  outcomes: OutboxOutcome[],
): Promise<number> {
  await source.finish(outcomes);
  // 403 в личный чат — человек заблокировал бота: «Бот остановлен» (П15, аудит Н-46).
  for (const chatId of blockedChats(rows, outcomes)) {
    try {
      await botStateChanged(ctx, chatId, true);
    } catch (err) {
      ctx.logger.error({ err }, 'Telegram: отметка «бот остановлен» не поставлена');
    }
  }
  for (const x of outcomes) {
    if (x.result !== 'sent' && x.result !== 'defer') {
      ctx.logger.warn(
        { job: 'telegram.send', orgId: source.orgId, id: x.id, result: x.result, error: x.error },
        'Telegram: сообщение не отправлено',
      );
    }
  }
  return outcomes.filter((x) => x.result === 'sent').length;
}

/**
 * Разобрать очередь одного источника пачками по 25 строк (сразу после действия — только его строки).
 * Строку сначала берут (попытка засчитана, другой запуск её не возьмёт), отправляют вне транзакции и
 * записывают итог. Возвращает число отправленных.
 */
async function sendSource(
  ctx: JobContext,
  source: OutboxSource,
  o: { pause?: Pause; maxBatches?: number; chatGapMs?: number },
): Promise<number> {
  const pause = o.pause ?? realPause;
  const pacer = outboxPacer(o.chatGapMs !== undefined ? { chatGapMs: o.chatGapMs } : {});
  const rich = () => telegramBotRich(ctx.db);
  let sent = 0;
  for (let batch = 0; batch < (o.maxBatches ?? OUTBOX_MAX_BATCHES); batch++) {
    const rows = await source.claim(ctx.clock.now(), OUTBOX_BATCH);
    if (!rows.length) break;
    // Запись итога не удалась — остальные строки пачки ещё отправятся, ошибка — после них.
    let failed: unknown = null;
    await sendRows(ctx, rows, {
      pacer,
      pause,
      rich,
      record: async (done, outcomes) => {
        try {
          // Сначала дождаться, потом прибавить: `sent += await …` читает `sent` до ожидания, и
          // одновременные записи разных чатов теряли бы счёт.
          const n = await finishRows(ctx, source, done, outcomes);
          sent += n;
        } catch (err) {
          failed ??= err;
        }
      },
    });
    if (failed) throw failed;
    if (rows.length < OUTBOX_BATCH || pacer.heldUntil > Date.now()) break;
  }
  return sent;
}

/**
 * Разобрать очередь организации (`sendSource`). `ids` — только эти строки (сразу после действия).
 * Возвращает число отправленных.
 */
export function sendOrgOutbox(
  ctx: JobContext,
  orgId: string,
  o: { ids?: readonly string[]; pause?: Pause; maxBatches?: number } = {},
): Promise<number> {
  // Сообщения сразу после действия (несколько штук) не ждут секунду между сообщениями одного чата: метод
  // отвечает, когда они ушли. Ответ «слишком часто» по-прежнему откладывает остаток без попытки.
  return sendSource(ctx, orgSource(ctx, orgId, o.ids), o.ids ? { ...o, chatGapMs: 0 } : o);
}

/**
 * Разобрать строки без организации — сообщения администраторам платформы (`platformSource`). `chatGapMs: 0` —
 * сразу после действия человека: он не ждёт по секунде за каждое сообщение, накопленное одному чату.
 */
export function sendPlatformOutbox(
  ctx: JobContext,
  o: { pause?: Pause; maxBatches?: number; chatGapMs?: number } = {},
): Promise<number> {
  return sendSource(ctx, platformSource(ctx), o);
}

/**
 * Разобрать очередь всех организаций и платформы одним отправителем (аудит 06.12.2026, Н-48, Н-50): пока
 * он работает, второй (следующая минута расписания, напоминания за день) не начинает — строки дождутся.
 * По кругам: из каждой организации, у которой есть что отправить, — до 25 строк, всего за круг не больше
 * `OUTBOX_ROUND_MAX`; разные чаты — одновременно. Новый круг не начинается после `OUTBOX_SEND_BUDGET_MS` и
 * после ответа Telegram «слишком часто». Организация, у которой взять или записать не удалось, остальным
 * не мешает. Возвращает число отправленных и организации, очередь которых не разобрана.
 */
/** Позже стольких мс от начала `sendQueue` строки не отправляются: запас до конца занятия отправителя. */
const SEND_STOP_MS = OUTBOX_SEND_LEASE.leaseSeconds * 1000 - 15_000;

export async function sendQueue(
  ctx: JobContext,
  o: { pause?: Pause } = {},
): Promise<{ sent: number; failed: string[]; error?: unknown }> {
  // `error` — первая ошибка разбора: причина сводной ошибки задачи (по ней запуск видит сбой базы, П3).
  const out: { sent: number; failed: string[]; error?: unknown } = { sent: 0, failed: [] };
  const lease = await takeRateLimit(ctx.db, OUTBOX_SEND_LEASE, 'all');
  if (!lease.ok) return out;
  try {
    // Ждавшие дольше суток — «Устарело» и не отправляются (аудит Н-47): без пользователя и организации в
    // контексте, момент — часы приложения (функция базы берёт не позже своих часов). Сбой отправке не мешает.
    try {
      const stale = await expireTelegramOutbox(ctx.db, ctx.clock.now());
      if (stale)
        ctx.logger.warn({ job: 'telegram.send', stale }, 'Telegram: строки очереди устарели');
    } catch (err) {
      ctx.logger.error({ err }, 'Telegram: устаревшие строки очереди не отмечены');
    }
    const pause = o.pause ?? realPause;
    const pacer = outboxPacer();
    let rich: Promise<boolean> | undefined;
    const richOnce = () => (rich ??= telegramBotRich(ctx.db));
    const started = Date.now();
    const failed = new Set<string>();
    const fail = (source: OutboxSource, err: unknown) => {
      failed.add(source.orgId ?? 'platform');
      out.error ??= err;
      ctx.logger.error(
        { job: 'telegram.send', orgId: source.orgId, err },
        source.orgId ? 'очередь организации не разобрана' : 'очередь платформы не разобрана',
      );
    };
    for (let round = 0; Date.now() - started < OUTBOX_SEND_BUDGET_MS; round++) {
      if (round > 0) await pause(OUTBOX_PAUSE_MS);
      const sources = [
        ...(await telegramOutboxOrgs(ctx.db, ctx.clock.now()))
          .filter((id) => !failed.has(id))
          .map((id) => orgSource(ctx, id)),
        ...(failed.has('platform') ? [] : [platformSource(ctx)]),
      ];
      const taken: { source: OutboxSource; rows: QueuedRow[] }[] = [];
      let total = 0;
      for (const source of sources) {
        if (total >= OUTBOX_ROUND_MAX) break;
        try {
          const rows = await source.claim(
            ctx.clock.now(),
            Math.min(OUTBOX_BATCH, OUTBOX_ROUND_MAX - total),
          );
          if (rows.length) taken.push({ source, rows });
          total += rows.length;
        } catch (err) {
          fail(source, err);
        }
      }
      if (!total) break;
      const sourceOf = new Map(
        taken.flatMap(({ source, rows }) => rows.map((r) => [r.id, source] as const)),
      );
      await sendRows(
        ctx,
        taken.flatMap((x) => x.rows),
        {
          pacer,
          pause,
          rich: richOnce,
          stopAt: started + SEND_STOP_MS,
          // Итоги — по источнику строки: у каждой организации своя транзакция.
          record: async (done, outcomes) => {
            for (const source of new Set(done.map((r) => sourceOf.get(r.id)!))) {
              const mine = done.flatMap((r, i) =>
                sourceOf.get(r.id) === source ? [[r, outcomes[i]!] as const] : [],
              );
              try {
                const n = await finishRows(
                  ctx,
                  source,
                  mine.map(([r]) => r),
                  mine.map(([, x]) => x),
                );
                out.sent += n;
              } catch (err) {
                fail(source, err);
              }
            }
          },
        },
      );
      if (pacer.heldUntil > Date.now()) break;
      // Ни один источник не отдал полную пачку — очередь разобрана.
      if (taken.every((x) => x.rows.length < OUTBOX_BATCH) && total < OUTBOX_ROUND_MAX) break;
    }
    out.failed = [...failed];
    return out;
  } finally {
    await releaseRateLimit(ctx.db, OUTBOX_SEND_LEASE, 'all', lease.ticket);
  }
}

/**
 * Отправка очереди каждую минуту: все организации и строки без организации (администраторам платформы)
 * одним отправителем (`sendQueue`).
 */
export function telegramSendJob(pause?: Pause): Job {
  return {
    name: 'telegram.send',
    cron: '* * * * *',
    lookbackMinutes: 1,
    async run(ctx) {
      if (!ctx.telegram) return;
      // Сколько сообщений ушло — в Админку → «Запуски», столбец «Что сделано».
      const { sent, failed, error } = await sendQueue(ctx, pause ? { pause } : {});
      if (failed.length)
        throw new Error(`telegram.send: не разобрана очередь организаций: ${failed.length}`, {
          cause: error,
        });
      return sent;
    },
  };
}

/**
 * Сообщение о событии (новая задача, на подтверждении, подтверждена, на доработку, отменена, отчёт «На
 * исправление») — в очередь в транзакции действия: если действие откатится, сообщения не будет.
 */
export function queueEvents(
  tx: Tx,
  messages: readonly OutboxMessage[],
  now: Date,
): Promise<string[]> {
  return enqueueTelegram(tx, messages, now);
}

/**
 * После действия — сразу отправить его сообщения (ТЗ: «сообщение о новой задаче… приходит сразу»), не
 * дожидаясь очереди. Ошибка не роняет метод: строки остаются в очереди и уйдут с повтором.
 */
export async function flushEvents(
  ctx: JobContext,
  orgId: string,
  ids: readonly string[],
): Promise<void> {
  if (!ids.length || !ctx.telegram) return;
  try {
    await sendOrgOutbox(ctx, orgId, { ids, maxBatches: 1 });
  } catch (err) {
    ctx.logger.warn({ err, orgId }, 'Telegram: сообщения о событии отправит очередь');
  }
}
