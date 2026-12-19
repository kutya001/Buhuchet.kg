import {
  contractorTelegramChats,
  leaveContractorTelegram,
  messageTemplates,
  takeRateLimit,
  telegramBotRich,
  telegramChatBindings,
  withOrgContext,
  type TelegramChatBinding,
} from '@buhuchet/db';
import {
  bindingsBotMessage,
  botKeyboard,
  botPlainText,
  botTemplate,
  formatText,
  type BindingsTexts,
  type BotMessage,
  type TelegramBinding,
} from '@buhuchet/domain';
import type { ApiDeps } from '../../deps';
import { serverTexts } from '../l10n/texts';
import { botText, sendNow } from './bot';
import { botSendOptions } from './outbox';
import { BOT_PRESS_RATE_LIMIT, type BotPress } from './press';
import { BOT_REPLY_ONCE } from './reply';

/*
 * «Мои подключения» (доработки 19.12.2026, П8; прототип v211 tg-chat.js `tgLinksMsg`, `tg-link-off`,
 * tg-menu.js `TG_CMDS` → `links`): все привязки этого Telegram — логины сотрудников, администратор
 * платформы, действующие подключения контрагентов — таблицей «Кто вы / Где»; у подключений контрагента —
 * «Отключить». Команда стоит и в меню сотрудника, и в меню клиента; права не нужны: человек видит только
 * привязки своего чата. Отвечает бот самому чату, мимо очереди.
 *
 * Красная зона (привязки Telegram): «Отключить» отключает только действующее подключение этого же чата —
 * номер подключения из кнопки сверяется со списком подключений чата, из которого нажали; иначе скрытый
 * ответ «Этот Telegram не подключён к контрагенту…» (`tgCpNotLinked`).
 */

/** Команда меню Telegram (`setMyCommands`) и данные действия кнопки «Отключить». */
export const BOT_LINKS_SLASH = 'links';

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Сообщение человека — команда «Мои подключения»: «/links» или подпись кнопки меню (шаблон `tgCmdLinks`). */
export function isLinksCommand(text: string, label: string, reply: boolean): boolean {
  const said = text.trim();
  const slash = /^\/([a-z]+)(?:@[A-Za-z0-9_]+)?$/i.exec(said)?.[1]?.toLowerCase();
  if (slash) return slash === BOT_LINKS_SLASH;
  // Подпись кнопки ответом на просьбу бота — не команда, а ответ (как у остальных команд меню).
  return !reply && said.toLowerCase() === label.trim().toLowerCase();
}

/** Подпись команды из действующих шаблонов: «Мои подключения». */
export async function linksLabel(deps: ApiDeps): Promise<string> {
  const templates = await messageTemplates(deps.db);
  return botTemplate('tgCmdLinks', templates.tgCmdLinks);
}

async function bindingsTexts(deps: ApiDeps): Promise<BindingsTexts> {
  const t = await serverTexts(deps);
  return {
    title: t('telegram.links.title'),
    count: (n) => formatText(t('telegram.links.count'), { n }),
    who: t('telegram.links.who'),
    where: t('telegram.links.where'),
    staff: t('telegram.links.staff'),
    client: t('telegram.links.client'),
    admin: t('telegram.links.admin'),
    platform: t('telegram.links.platform'),
    off: (contractor) => formatText(t('telegram.links.off'), { contractor }),
    offDone: t('telegram.links.off_done'),
    none: t('telegram.links.none'),
  };
}

const bindingOf = (b: TelegramChatBinding): TelegramBinding =>
  b.kind === 'client'
    ? { kind: 'client', contractor: b.contractor, linkId: b.linkId }
    : b.kind === 'staff'
      ? { kind: 'staff', org: b.org, person: b.person }
      : { kind: 'admin' };

/** Ответ «Мои подключения» для чата: привязки сейчас. */
async function linksMessage(deps: ApiDeps, chatId: number): Promise<BotMessage> {
  const binds = await telegramChatBindings(deps.db, chatId);
  return bindingsBotMessage(binds.map(bindingOf), await bindingsTexts(deps));
}

/**
 * Команда «Мои подключения» в личном чате. false — это не она: сообщение разбирают дальше. С одного чата —
 * не чаще общего предела нажатий, одно сообщение принимается один раз (Telegram повторяет доставку).
 */
export async function handleLinksCommand(
  deps: ApiDeps,
  msg: { chatId: number; fromId: number; messageId: number | null; reply: boolean; text: string },
): Promise<boolean> {
  if (!deps.telegram || msg.fromId !== msg.chatId) return false;
  if (!isLinksCommand(msg.text, await linksLabel(deps), msg.reply)) return false;
  const slot = await takeRateLimit(deps.db, BOT_PRESS_RATE_LIMIT, String(msg.chatId));
  if (!slot.ok) {
    await sendNow(deps, msg.chatId, await botText(deps, 'tgActFailed'), 'bot_cmd');
    return true;
  }
  if (msg.messageId !== null) {
    const once = await takeRateLimit(deps.db, BOT_REPLY_ONCE, `${msg.chatId}:${msg.messageId}`);
    if (!once.ok) return true;
  }
  const message = await linksMessage(deps, msg.chatId);
  const plain = !(await telegramBotRich(deps.db));
  await sendNow(
    deps,
    msg.chatId,
    botPlainText(message),
    'bot_cmd',
    botSendOptions(message, { plain }),
  );
  return true;
}

/**
 * «Отключить: <контрагент>» под «Мои подключения» (прототип `tg-link-off`): подключение этого чата,
 * которое ещё действует, отключается так же, как командой клиента «Отключить» (история контрагента — в
 * той же транзакции); нажатая кнопка становится «✓ Отключено», остальные остаются. Чужое или уже
 * отключённое подключение — скрытый отказ `tgCpNotLinked`, ничего не меняется.
 */
export async function linkOffPress(
  deps: ApiDeps,
  press: BotPress,
  arg: string | null,
): Promise<void> {
  const answer = async (text?: string, alert = false) => {
    try {
      await deps.telegram?.answerCallback(press.callbackId, text, { alert });
    } catch (err) {
      deps.logger.warn({ err, purpose: 'tg_links' }, 'Telegram: ответ на нажатие не отправлен');
    }
  };
  const notLinked = async () => answer(await botText(deps, 'tgCpNotLinked'), true);
  if (!deps.telegram || !arg || !ID_RE.test(arg)) return notLinked();
  const slot = await takeRateLimit(deps.db, BOT_PRESS_RATE_LIMIT, String(press.chatId));
  if (!slot.ok) return answer(await botText(deps, 'tgActFailed'), true);
  // Подключение — только из подключений чата, из которого нажали (номер из кнопки ничего не разрешает).
  const link = (await contractorTelegramChats(deps.db, press.chatId)).find((c) => c.linkId === arg);
  if (!link) return notLinked();
  // Порядок кнопок — как в списке до отключения: нажатая становится «✓ Отключено», остальные остаются.
  const before = await telegramChatBindings(deps.db, press.chatId);
  const left = await withOrgContext(deps.db, { orgId: link.orgId, userId: null }, (tx) =>
    leaveContractorTelegram(tx, { linkId: link.linkId, chatId: press.chatId }),
  );
  if (!left) return notLinked();
  await answer(await botText(deps, 'tgCpOff', { контрагент: link.contractor }));
  try {
    const after = bindingsBotMessage(before.map(bindingOf), await bindingsTexts(deps), link.linkId);
    await deps.telegram.editKeyboard(press.chatId, press.messageId, botKeyboard(after));
  } catch (err) {
    deps.logger.warn(
      { err, purpose: 'tg_links' },
      'Telegram: кнопки «Мои подключения» не обновлены',
    );
  }
}
