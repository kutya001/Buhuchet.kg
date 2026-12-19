import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import { shownErrorMessage } from '@buhuchet/adapters/logger';
import { hashPassword, verifyPassword } from '@buhuchet/adapters/password';
import { isValidWebhookSecret } from '@buhuchet/adapters/telegram';
import { hashSessionToken, isSessionTokenShape, newResetCode } from '@buhuchet/adapters/tokens';
import {
  beginTelegramInbox,
  finishTelegramInbox,
  peekTelegramLink,
  requestTelegramRelink,
  reserveTelegramRelinkAttempt,
  telegramChatMulti,
  useTelegramLink,
  useTelegramRelink,
  withOrgContext,
  withUserContext,
  writeHistory,
  type TelegramLinkResult,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  codeWithOrganization,
  CP_TG_START_PREFIX,
  cpTgStartToken,
  formatDateRu,
  formatText,
  GROUP_MINE,
  INBOX_ERROR_MAX,
  incomingEntry,
  isLeadTgStart,
  leadTgStartToken,
  loginDenial,
  parseBotPress,
  parseStartCommand,
  relinkCodeOf,
  TELEGRAM_RELINK_CODE_TTL_MINUTES,
  telegramName,
  telegramRelinkNeedsCode,
  withOrganization,
  type InboxStatus,
} from '@buhuchet/domain';
import { ApiError, OkResponse } from '@buhuchet/shared';
import { createMiddleware } from 'hono/factory';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiError } from '../../errors';
import { serverTexts } from '../l10n/texts';
import { botText, sendCodeMessage, sendNow, sendSecurityNotice } from './bot';
import { botStateChanged } from './bot-stopped';
import { clientStart, clientText } from './client';
import { leadTgStart } from './lead-link';
import { clientCodeCommand } from './client/code';
import { clientDebtOn } from './client/debt';
import { clientPress, clientQuestion } from './client/pay';
import { clientFile } from './client/receipt';
import { botMenu, handleBotCommand, sendBotHint } from './commands';
import { handleGroupPress, handleGroupUpdate } from './group';
import { handleLinksCommand } from './links';
import { handleBotPress } from './press';
import { handleBotReply, type BotIncoming } from './reply';
import { handleWidgetQuery } from './widget';

const error = { 'application/json': { schema: ApiError } };

/**
 * Обновление от Telegram. Принимается любое (сообщения, правки, участники чата), чтобы Telegram не
 * повторял доставку; бот отвечает только на текст в личном чате.
 */
const TelegramUpdate = z.looseObject({ update_id: z.number().int() });

/** Файл в сообщении: номер файла у Telegram, имя (у документа) и размер со слов Telegram. */
const IncomingFile = z.object({
  file_id: z.string().min(1).max(256),
  file_name: z.string().max(1024).optional(),
  file_size: z.number().int().nonnegative().optional(),
});

/** Человек заблокировал бота или запустил снова (`my_chat_member` личного чата; аудит Н-46). */
const PrivateMember = z.object({
  chat: z.object({ id: z.number().int().positive(), type: z.literal('private') }),
  new_chat_member: z.object({ status: z.string().max(32) }),
});

/**
 * Сообщение человека в личном чате: текст (ссылка привязки, код замены, ответ на просьбу бота) или файл
 * — документ либо фото с подписью (ответ на просьбу бота прислать файл, задача Т2).
 */
const PrivateMessage = z.object({
  message_id: z.number().int().optional(),
  text: z.string().max(4096).optional(),
  caption: z.string().max(4096).optional(),
  document: IncomingFile.optional(),
  photo: z.array(IncomingFile).max(20).optional(),
  reply_to_message: z.looseObject({ message_id: z.number().int() }).optional(),
  chat: z.object({ id: z.number().int(), type: z.literal('private') }),
  from: z
    .object({
      id: z.number().int().optional(),
      is_bot: z.boolean().optional(),
      username: z.string().max(64).optional(),
      first_name: z.string().max(256).optional(),
    })
    .optional(),
});

/** Нажатие кнопки под сообщением бота (`callback_query`): данные кнопки — до 64 байт. */
const ButtonPress = z.object({
  id: z.string().min(1).max(128),
  from: z.object({ id: z.number().int(), is_bot: z.boolean().optional() }),
  data: z.string().max(64).optional(),
  message: z
    .object({
      message_id: z.number().int(),
      chat: z.object({ id: z.number().int(), type: z.string().max(32) }),
    })
    .optional(),
});

/** Запрос виджета к боту (поток Т, задача Т9; Bot API 10.4 `widget_query`). */
const WidgetQuery = z.object({
  id: z.string().min(1).max(128),
  from: z.object({ id: z.number().int(), is_bot: z.boolean().optional() }),
  chat: z.object({ id: z.number().int(), type: z.string().max(32) }),
  message_id: z.number().int(),
  data: z.string().max(256),
});

export const webhookRoute = createRoute({
  method: 'post',
  path: '/telegram/webhook',
  tags: ['telegram'],
  summary:
    'Вебхук бота: привязка Telegram по ссылке /start <токен>, код замены из прежнего чата, нажатия кнопок под сообщениями, ответ на просьбу бота (файл или текст), общий чат фирмы, запросы виджета «Мои отчёты на неделю»',
  request: {
    body: { required: true, content: { 'application/json': { schema: TelegramUpdate } } },
  },
  responses: {
    200: {
      description: 'Обновление принято',
      content: { 'application/json': { schema: OkResponse } },
    },
    401: { description: 'Неверный секрет вебхука', content: error },
    404: { description: 'Бот не подключён', content: error },
  },
});

/**
 * Вебхук принимается только с секретом (TELEGRAM_WEBHOOK_SECRET в заголовке
 * X-Telegram-Bot-Api-Secret-Token) — до разбора тела; без бота метода как будто нет.
 */
export function webhookGuard(deps: ApiDeps) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const secret = deps.config.TELEGRAM_WEBHOOK_SECRET;
    if (!deps.telegram || !secret) return c.json(apiError('not_found', 'Метод не найден'), 404);
    if (!isValidWebhookSecret(c.req.header('x-telegram-bot-api-secret-token'), secret)) {
      return c.json(apiError('unauthorized', 'Неверный секрет вебхука'), 401);
    }
    return next();
  });
}

/** Чат и имя в Telegram того, кто открыл ссылку или прислал код. */
interface LinkChat {
  chatId: number;
  username: string | null;
  firstName: string | null;
}

/** Учётная запись, к которой привязывается чат. */
interface LinkAccount {
  userId: string;
  orgId: string | null;
  login: string;
  orgName: string | null;
}

/** Транзакция от имени пользователя: сотрудник — в своей организации, администратор — без неё. */
function asAccount<T>(deps: ApiDeps, account: LinkAccount, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return account.orgId
    ? withOrgContext(deps.db, { orgId: account.orgId, userId: account.userId }, fn)
    : withUserContext(deps.db, account.userId, fn);
}

/**
 * Чат привязан (по ссылке или по коду из прежнего чата): запись в истории в той же транзакции, о
 * замене — в прежний чат (привязанный или отвязанный последним), подтверждение — в новый.
 */
async function linked(
  deps: ApiDeps,
  account: LinkAccount,
  link: LinkChat,
  use: (tx: Tx) => Promise<TelegramLinkResult | null>,
  /** Привязка без кода из прежнего чата — по разрешению после сброса пароля. */
  free = false,
): Promise<boolean> {
  const result = await asAccount(deps, account, async (tx) => {
    const done = await use(tx);
    // История администратора платформы — в Админке (#18); у его записи нет организации.
    if (done && account.orgId) {
      await writeHistory(tx, {
        entity: 'user',
        entityId: account.userId,
        action: 'update',
        changes: [
          {
            field: 'telegram',
            from: done.previous ? telegramName(done.previous) : null,
            to: telegramName(link),
          },
        ],
      });
    }
    return done;
  });
  if (!result) return false;
  const before =
    result.previous && result.previous.chatId !== link.chatId
      ? result.previous
      : (result.unlinked ?? null);
  if (before) {
    // Имя нового Telegram задаёт его владелец — одной строкой и коротко, как в коде замены.
    // В прежний чат — с кнопкой «Это не я» (поток Т, задача Т4). Привязка по разрешению после сброса
    // пароля — кнопка ничего не закрывает: прежний чат мог остаться у постороннего.
    await sendSecurityNotice(
      deps,
      {
        userId: account.userId,
        chatId: before.chatId,
        shared: before.shared || (await telegramChatMulti(deps.db, before.chatId)),
        orgName: account.orgName,
      },
      'relink',
      { логин: account.login, телеграм: relinkName(link) },
      'telegram_relinked',
      { inert: free },
    );
  }
  await sendNow(
    deps,
    link.chatId,
    withOrganization(
      await botText(deps, 'tgLinked', { логин: account.login }),
      account.orgName,
      result.shared || (await telegramChatMulti(deps.db, link.chatId)),
    ),
    'bot_reply',
    // С подтверждением привязки приходят кнопки меню команд под полем ввода (задача Т5).
    { menu: await botMenu(deps) },
    { userId: account.userId, kind: 'linked' },
  );
  return true;
}

/**
 * Имя нового Telegram в сообщениях о замене в прежний чат (код замены, «привязан другой Telegram»): его
 * выбирает владелец нового чата, поэтому — одной строкой, без невидимых и управляющих знаков (смена
 * направления текста) и не длиннее 32 знаков (не выдать за текст бота). Режется по знакам, а не по
 * половинкам UTF-16: обрезанный эмодзи Telegram не примет, и сообщение не дошло бы.
 */
const RELINK_NAME_MAX = 32;
function relinkName(link: LinkChat): string {
  const chars = [
    ...telegramName(link)
      // Соединитель эмодзи (U+200D) остаётся, иначе составной эмодзи распался бы на части.
      .replace(/(?!\u200d)[\p{Cc}\p{Cf}]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  ];
  if (chars.length === 0) return 'Telegram';
  return chars.length > RELINK_NAME_MAX
    ? `${chars.slice(0, RELINK_NAME_MAX - 1).join('')}…`
    : chars.join('');
}

/**
 * Ссылку открыли в другом чате, а прежний есть (решение заказчика 07.11.2026, Р-13 Б): бот
 * присылает код в прежний чат и просит прислать его сюда. Хеш кода считается до транзакции; ссылка
 * использована, только когда код записан. Код не дошёл (бот заблокирован в прежнем чате) — пароль
 * сбрасывает владелец, после этого сутки Telegram привязывается без кода.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-20
async function askRelinkCode(
  deps: ApiDeps,
  account: LinkAccount,
  tokenHash: string,
  link: LinkChat,
  reply: (body: string) => Promise<unknown>,
): Promise<'asked' | 'not_needed'> {
  const code = newResetCode();
  const codeHash = await hashPassword(code);
  const request = await asAccount(deps, account, (tx) =>
    requestTelegramRelink(tx, { tokenHash, ...link, codeHash }),
  );
  if (request.status === 'not_needed') return 'not_needed';
  if (request.status === 'invalid') {
    await reply(await botText(deps, 'tgLinkInvalid'));
    return 'asked';
  }
  if (request.status !== 'sent') {
    await reply(await botText(deps, 'tgRelinkLimited'));
    return 'asked';
  }
  const minutes = TELEGRAM_RELINK_CODE_TTL_MINUTES;
  const sent = await sendCodeMessage(
    deps,
    request.chatId,
    // Организация — второй строкой: код остаётся первым в строке уведомления (п. Т-2).
    codeWithOrganization(
      await botText(deps, 'tgRelinkCode', {
        логин: account.login,
        телеграм: relinkName(link),
        код: code,
        минут: minutes,
      }),
      account.orgName,
      request.shared || (await telegramChatMulti(deps.db, request.chatId)),
    ),
    code,
    'relink_code',
    {},
    { userId: account.userId, kind: 'relink_code' },
  );
  await reply(
    sent
      ? await botText(deps, 'tgRelinkAsk', { логин: account.login, минут: minutes })
      : await botText(deps, 'tgRelinkNoSend'),
  );
  return 'asked';
}

/**
 * Сообщение с кодом в новом чате: попытка занимается до проверки (5 на код, 10 неверных за сутки),
 * верный код привязывает чат. false — кода для этого чата бот не ждёт: сообщение разбирается дальше
 * (ответ на просьбу бота или обычная подсказка).
 */
async function confirmRelink(
  deps: ApiDeps,
  chatId: number,
  code: string,
  reply: (body: string) => Promise<unknown>,
): Promise<boolean> {
  const attempt = await reserveTelegramRelinkAttempt(deps.db, chatId);
  if (attempt.status === 'none') return false;
  if (attempt.status === 'spent' || loginDenial(attempt)) {
    await reply(await botText(deps, 'tgRelinkFailed'));
    return true;
  }
  if (!(await verifyPassword(attempt.codeHash, code))) {
    await reply(
      attempt.triesLeft > 0
        ? await botText(deps, 'tgRelinkWrong', { попыток: attempt.triesLeft })
        : await botText(deps, 'tgRelinkFailed'),
    );
    return true;
  }
  // Имя в Telegram — из сообщения со ссылкой: его записал запрос кода.
  const link = { chatId, username: attempt.username, firstName: attempt.firstName };
  const done = await linked(deps, attempt, link, (tx) => useTelegramRelink(tx, attempt.codeId));
  if (!done) await reply(await botText(deps, 'tgRelinkFailed'));
  return true;
}

/**
 * Файл из сообщения: документ — со своим именем, фото — самый большой размер с именем «Фото из
 * Telegram <дата>.jpg» (у фото в Telegram имени нет).
 */
async function incomingFile(
  deps: ApiDeps,
  message: z.infer<typeof PrivateMessage>,
): Promise<BotIncoming['file']> {
  const date = formatDateRu(bishkekDate(deps.clock.now()));
  const texts = await serverTexts(deps);
  const { document, photo } = message;
  if (document) {
    return {
      fileId: document.file_id,
      name: document.file_name?.trim() || formatText(texts('telegram.file_name'), { date }),
      size: document.file_size ?? 0,
    };
  }
  const best = [...(photo ?? [])].sort((a, b) => (b.file_size ?? 0) - (a.file_size ?? 0))[0];
  if (!best) return null;
  return {
    fileId: best.file_id,
    name: formatText(texts('telegram.photo_name'), { date }),
    size: best.file_size ?? 0,
  };
}

/**
 * Вебхук бота (ТЗ «Телеграм бот для любых уведомлений»): ссылка t.me/бот?start=токен приходит как
 * «/start токен». Бот проверяет токен (одноразовый, 15 минут), привязывает чат к профилю и присылает
 * подтверждение. Другой чат вместо прежнего (привязанного или отвязанного последним) — только кодом
 * из прежнего (решение заказчика 07.11.2026, Р-13 Б): бот присылает код туда, его присылают сюда;
 * о замене бот пишет в прежний чат. На всё остальное отвечает 200, чтобы Telegram не повторял
 * доставку.
 */
export function webhookHandler(deps: ApiDeps): RouteHandler<typeof webhookRoute, AppEnv> {
  return async (c) => {
    const ok = c.json({ ok: true as const }, 200);
    const update = c.req.valid('json') as {
      message?: unknown;
      callback_query?: unknown;
      my_chat_member?: unknown;
      widget_query?: unknown;
    };
    // Журнал переписки (решение заказчика 17.11.2026): полученное пишется до разбора, итог — после.
    const track: InboxTrack = { status: 'done', command: false, error: null };
    const inboxId = await inboxBegin(deps, update);
    try {
      return await handleUpdate(deps, update, ok, track);
    } catch (err) {
      track.status = 'error';
      track.error = inboxError(err);
      throw err;
    } finally {
      await inboxFinish(deps, inboxId, track);
    }
  };
}

/** Итог разбора полученного сообщения для журнала переписки. */
interface InboxTrack {
  status: Exclude<InboxStatus, 'new'>;
  /** Бот узнал в тексте команду меню. */
  command: boolean;
  error: string | null;
}

/** Текст ошибки для журнала переписки: без значений параметров запроса к базе и без токена бота. */
function inboxError(err: unknown): string {
  return shownErrorMessage(err, INBOX_ERROR_MAX);
}

/** Сбой разбора: в журнал сервера и в итог полученного сообщения. */
function failed(deps: ApiDeps, track: InboxTrack, err: unknown, message: string): void {
  deps.logger.error({ err }, message);
  track.status = 'error';
  track.error = inboxError(err);
}

/**
 * Записать полученное в журнал переписки (Админка → «Телеграм» → «Журнал»): код и ссылка привязки —
 * без текста. Сбой журнала разбору не мешает: обновление всё равно обрабатывается.
 */
async function inboxBegin(deps: ApiDeps, update: unknown): Promise<string | null> {
  try {
    const entry = incomingEntry(update);
    return entry ? await beginTelegramInbox(deps.db, entry, deps.clock.now()) : null;
  } catch (err) {
    deps.logger.error({ err }, 'Telegram: полученное сообщение не записано в журнал');
    return null;
  }
}

async function inboxFinish(deps: ApiDeps, id: string | null, track: InboxTrack): Promise<void> {
  if (!id) return;
  try {
    await finishTelegramInbox(deps.db, id, track);
  } catch (err) {
    deps.logger.error({ err }, 'Telegram: итог полученного сообщения не записан в журнал');
  }
}

/** Разбор обновления; `track` — что записать итогом в журнал переписки. */
async function handleUpdate<R>(
  deps: ApiDeps,
  update: {
    message?: unknown;
    callback_query?: unknown;
    my_chat_member?: unknown;
    widget_query?: unknown;
  },
  ok: R,
  track: InboxTrack,
): Promise<R> {
  // Галочка и «Обновить» в виджете «Мои отчёты на неделю» (задача Т9). Сбой не роняет вебхук.
  const widgetQuery = WidgetQuery.safeParse(update.widget_query);
  if (widgetQuery.success) {
    const q = widgetQuery.data;
    try {
      await handleWidgetQuery(deps, {
        id: q.id,
        fromId: q.from.is_bot ? 0 : q.from.id,
        chatId: q.chat.id,
        chatType: q.chat.type,
        messageId: q.message_id,
        data: q.data,
      });
    } catch (err) {
      failed(deps, track, err, 'Telegram: запрос виджета не обработан');
    }
    return ok;
  }
  // Нажатие кнопки под сообщением (поток Т, задача Т1). Сбой не роняет вебхук: иначе Telegram
  // повторял бы доставку нажатия, а действие могло уже выполниться.
  const press = ButtonPress.safeParse(update.callback_query);
  if (press.success) {
    const q = press.data;
    try {
      // «Мои» под сводкой в общем чате фирмы (поток Т, задача Т8) — своё правило, не ядро нажатий;
      // любое другое нажатие в группе ядро по-прежнему молча отклоняет.
      const type = q.message?.chat.type;
      if (
        q.message &&
        !q.from.is_bot &&
        (type === 'group' || type === 'supergroup') &&
        parseBotPress(q.data ?? '')?.action === GROUP_MINE
      ) {
        await handleGroupPress(deps, {
          callbackId: q.id,
          fromId: q.from.id,
          chatId: q.message.chat.id,
          data: q.data ?? '',
        });
        return ok;
      }
      const pressed = {
        callbackId: q.id,
        fromId: q.from.id,
        chatId: q.message?.chat.id ?? 0,
        chatType: q.from.is_bot ? '' : (q.message?.chat.type ?? ''),
        messageId: q.message?.message_id ?? 0,
        data: q.data ?? '',
      };
      // Telegram контрагента (поток К): кнопки под сообщением клиенту — «Оплатил», «Вопрос бухгалтеру».
      if (await clientPress(deps, pressed)) return ok;
      await handleBotPress(deps, pressed);
    } catch (err) {
      failed(deps, track, err, 'Telegram: нажатие кнопки не обработано');
    }
    return ok;
  }
  // Общий чат фирмы (поток Т, задача Т8): подключение по ссылке, «бота удалили», новый номер группы.
  try {
    if (await handleGroupUpdate(deps, update)) return ok;
  } catch (err) {
    failed(deps, track, err, 'Telegram: обновление из группы не обработано');
    return ok;
  }
  // Человек заблокировал бота или нажал «Запустить» (личный чат, `my_chat_member`): «Бот остановлен»
  // (П15, аудит Н-46). Сбой не роняет вебхук.
  const member = PrivateMember.safeParse(update.my_chat_member);
  if (member.success) {
    const status = member.data.new_chat_member.status;
    if (status === 'kicked' || status === 'member') {
      try {
        await botStateChanged(deps, member.data.chat.id, status === 'kicked');
      } catch (err) {
        failed(deps, track, err, 'Telegram: отметка «бот остановлен» не изменена');
      }
    }
    return ok;
  }
  const message = PrivateMessage.safeParse(update.message);
  if (!message.success || message.data.from?.is_bot) return ok;
  const data = message.data;
  const { chat, from } = data;
  const text = data.text ?? null;
  const reply = async (body: string) => {
    await sendNow(deps, chat.id, body, 'bot_reply');
    return ok;
  };

  const command = text === null ? null : parseStartCommand(text);
  // «/start» — «Запустить» в боте: бот снова работает у всех привязок этого чата (П15, аудит Н-46).
  if (command) {
    try {
      await botStateChanged(deps, chat.id, false);
    } catch (err) {
      failed(deps, track, err, 'Telegram: отметка «бот остановлен» не снята');
    }
  }
  if (!command) {
    if (text !== null) {
      // «Мои подключения» (доработки 19.12.2026, П8): в меню и сотрудника, и клиента — раньше обоих.
      try {
        const links = await handleLinksCommand(deps, {
          chatId: chat.id,
          fromId: from?.id ?? 0,
          messageId: data.message_id ?? null,
          reply: data.reply_to_message != null,
          text,
        });
        if (links) {
          track.command = true;
          return ok;
        }
      } catch (err) {
        failed(deps, track, err, 'Telegram: команда «Мои подключения» не обработана');
        return ok;
      }
      // Telegram контрагента (поток К): «Отключить» от клиента, подключившего чат к контрагенту.
      if (await clientText(deps, chat.id, text)) return ok;
      // «Напоминать» — клиент снова включает напоминания о долге (поток К, задача К5).
      if (await clientDebtOn(deps, chat.id, text)) return ok;
      // «Код от страницы» — код страницы контрагента в подключённый чат (поток К, доработки
      // 14.11.2026, блок 6).
      if (
        await clientCodeCommand(deps, {
          chatId: chat.id,
          fromId: from?.id ?? 0,
          messageId: data.message_id ?? null,
          reply: data.reply_to_message != null,
          text,
        })
      ) {
        return ok;
      }
      // Вопрос клиента бухгалтеру — ответом на просьбу бота (поток К, задача К4).
      if (await clientQuestion(deps, update.message)) return ok;
    }
    // Код замены Telegram, если бот ждёт его в этом чате, — раньше ответа на просьбу: шесть цифр не
    // должны уйти причиной возврата отчёта.
    const code = text === null ? null : relinkCodeOf(text);
    if (code && (await confirmRelink(deps, chat.id, code, reply))) return ok;
    // Команда меню бота: «/today» или подпись кнопки под полем ввода (поток Т, задача Т5) — раньше
    // ответа на просьбу: «Сегодня» не должно уйти запросом поиска контрагента. Сбой не роняет вебхук.
    if (text !== null) {
      try {
        const handled = await handleBotCommand(deps, {
          chatId: chat.id,
          fromId: from?.id ?? 0,
          messageId: data.message_id ?? null,
          reply: data.reply_to_message != null,
          text,
        });
        if (handled) {
          track.command = true;
          return ok;
        }
      } catch (err) {
        failed(deps, track, err, 'Telegram: команда меню бота не обработана');
        return ok;
      }
    }
    const incoming = {
      chatId: chat.id,
      fromId: from?.id ?? 0,
      messageId: data.message_id ?? null,
      replyTo: data.reply_to_message?.message_id ?? null,
      text,
      file: await incomingFile(deps, data),
      caption: data.caption ?? null,
    };
    // Чек ответом на «Пришлите чек» и файл без просьбы от клиента (поток К, доработки 14.11.2026,
    // этап 2). Сбой не роняет вебхук.
    try {
      if (await clientFile(deps, incoming)) return ok;
    } catch (err) {
      failed(deps, track, err, 'Telegram: файл контрагента не обработан');
      return ok;
    }
    // Ответ на просьбу бота: файл или текст (поток Т, задача Т2). Сбой не роняет вебхук: иначе
    // Telegram повторял бы доставку, а действие могло уже выполниться.
    try {
      const handled = await handleBotReply(deps, incoming);
      if (handled) return ok;
    } catch (err) {
      failed(deps, track, err, 'Telegram: ответ на просьбу бота не обработан');
      return ok;
    }
    // Файл, которого бот не ждал, остаётся без ответа — как раньше; на текст — подсказка. В журнале
    // переписки такое сообщение — «Не распознано».
    track.status = 'unknown';
    if (text !== null) await sendBotHint(deps, chat.id);
    return ok;
  }
  if (!command.token) {
    track.status = 'unknown';
    await sendBotHint(deps, chat.id);
    return ok;
  }
  // Telegram контрагента (поток К): ссылка со страницы контрагента — «/start cp_<токен>».
  // Испорченная ссылка страницы (ключ не той длины) — тоже клиенту: «ссылка не подходит».
  if (command.token.startsWith(CP_TG_START_PREFIX)) {
    await clientStart(
      deps,
      {
        chatId: chat.id,
        username: from?.username ?? null,
        firstName: from?.first_name ?? null,
      },
      cpTgStartToken(command.token),
    );
    return ok;
  }
  // Telegram заявителя (доработки 14.11.2026, блок 1): ссылка после заявки — «/start l_<ключ>».
  // Испорченная ссылка заявителя (ключ не той длины) — тоже заявителю: «Ссылка устарела».
  if (isLeadTgStart(command.token)) {
    try {
      await leadTgStart(
        deps,
        {
          chatId: chat.id,
          username: from?.username ?? null,
          firstName: from?.first_name ?? null,
        },
        leadTgStartToken(command.token),
      );
    } catch (err) {
      failed(deps, track, err, 'Telegram: «Старт» заявителя не обработан');
    }
    return ok;
  }
  if (!isSessionTokenShape(command.token)) return reply(await botText(deps, 'tgLinkInvalid'));
  const tokenHash = hashSessionToken(command.token);
  const target = await peekTelegramLink(deps.db, tokenHash);
  if (!target) return reply(await botText(deps, 'tgLinkInvalid'));
  // Telegram повторил то же сообщение после привязки или запроса кода — второй раз не отвечаем.
  if (target.used && (target.linkedChatId === chat.id || target.relinkChatId === chat.id)) {
    return ok;
  }
  if (target.used || target.expired || loginDenial(target)) {
    return reply(await botText(deps, 'tgLinkInvalid'));
  }

  const link: LinkChat = {
    chatId: chat.id,
    username: from?.username ?? null,
    firstName: from?.first_name ?? null,
  };
  if (telegramRelinkNeedsCode(target, chat.id)) {
    const asked = await askRelinkCode(deps, target, tokenHash, link, reply);
    if (asked === 'asked') return ok;
  }
  const done = await linked(
    deps,
    target,
    link,
    (tx) => useTelegramLink(tx, { tokenHash, ...link }),
    target.relinkFree,
  );
  if (!done) return reply(await botText(deps, 'tgLinkInvalid'));
  return ok;
}
