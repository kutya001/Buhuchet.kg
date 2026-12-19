import { BOT_TABLE_NAME_MAX, botClip, type BotButton, type BotMessage } from './bot-message';

/*
 * Telegram с несколькими привязками (доработки 19.12.2026, П8; прототип v211 modules/tg-chat.js: `tgBinds`,
 * `tgToSet`, `tgLinksMsg`, `tgAct('tg-link-off')`). Привязка — логин сотрудника (этой или другой
 * организации), администратор платформы, действующее подключение контрагента. У Telegram, к которому
 * привязано больше одного, каждое сообщение бота начинается строкой «кому», а ответ и нажатие кнопки бот
 * подтверждает строкой «от кого отправлено». У остальных ничего не меняется (ответ на вопрос 5 плана).
 *
 * Строки «кому» и подтверждения — постоянный текст (ТЗ: в Админке «Шаблоны» не меняются; в прототипе — в
 * коде `tgToSet`), поэтому здесь, а не в словаре: их ставит `withOrganization`, которую зовут два десятка
 * мест отправки без словаря.
 */

/** Строка «кому» сотруднику: «👤 Вам как сотруднику · <организация>». */
export const TELEGRAM_TO_STAFF = '👤 Вам как сотруднику · ';
/** Строка «кому» клиенту: «🏢 Вам как клиенту · <контрагент>». */
export const TELEGRAM_TO_CLIENT = '🏢 Вам как клиенту · ';
/** Строка «кому» администратору платформы. */
export const TELEGRAM_TO_ADMIN = '🛠 Вам как администратору платформы';

/** Кому сообщение: сотруднику организации, администратору платформы, клиенту — контрагенту. */
export type TelegramRecipient =
  { kind: 'staff'; org: string } | { kind: 'admin' } | { kind: 'client'; contractor: string };

/** Получатель-учётная запись: с организацией — сотрудник, без неё — администратор платформы. */
export const loginRecipient = (orgName: string | null): TelegramRecipient =>
  orgName ? { kind: 'staff', org: orgName } : { kind: 'admin' };

/** Строка «кому» (прототип `tgToSet` → `chat.to`). */
export function recipientLine(to: TelegramRecipient): string {
  if (to.kind === 'staff') return `${TELEGRAM_TO_STAFF}${to.org}`;
  if (to.kind === 'client') return `${TELEGRAM_TO_CLIENT}${to.contractor}`;
  return TELEGRAM_TO_ADMIN;
}

/** Подтверждение «от кого отправлено» (прототип `tgToSet` → `chat.as`). */
export function sentAsLine(to: TelegramRecipient): string {
  if (to.kind === 'staff') return `Ответ отправлен как сотрудник ${to.org}`;
  if (to.kind === 'client') return `Отправлено как клиент ${to.contractor}`;
  return 'Отправлено как администратор платформы';
}

/**
 * Скрытый ответ на нажатие с подтверждением «от кого» (прототип `tgPress`: `eph + ' · ' + chat.as`): без
 * своего ответа — одно подтверждение. `multi` — у Telegram больше одной привязки, иначе ответ как был.
 */
export function withSentAs(
  reply: string | undefined,
  to: TelegramRecipient,
  multi: boolean,
): string | undefined {
  if (!multi) return reply;
  const as = sentAsLine(to);
  return reply ? `${reply} · ${as}` : as;
}

/** Сообщение с таблицами и кнопками — строка «кому» первой: в заголовке, а без него — в тексте. */
export function withRecipientView(view: BotMessage, to: TelegramRecipient): BotMessage {
  const line = recipientLine(to);
  return view.heading
    ? { ...view, heading: `${line}\n${view.heading}` }
    : { ...view, text: view.text ? `${line}\n${view.text}` : line };
}

/** Привязка Telegram в ответе «Мои подключения». */
export type TelegramBinding =
  | { kind: 'staff'; org: string; person: string | null }
  | { kind: 'admin' }
  | { kind: 'client'; contractor: string; linkId: string };

/** «Отключить: <контрагент>» в «Мои подключения» (прототип `tg-link-off`): данные — номер подключения. */
export const TG_LINK_OFF_ACTION = 'tgLinkOff';
/** Подпись кнопки выбора и отключения — не длиннее (прототип: `.slice(0, 40)`). */
export const TG_BINDING_BUTTON_MAX = 40;

/** Подпись кнопки с названием контрагента: одной строкой, не длиннее 40 знаков. */
export const bindingButtonText = (text: string): string =>
  botClip(text.replace(/\s+/g, ' ').trim(), TG_BINDING_BUTTON_MAX);

/** Тексты ответа «Мои подключения» из словаря. */
export interface BindingsTexts {
  title: string;
  /** «К этому Telegram подключено: {n}». */
  count(n: number): string;
  who: string;
  where: string;
  staff: string;
  client: string;
  admin: string;
  platform: string;
  /** «Отключить: {contractor}». */
  off(contractor: string): string;
  /** «✓ Отключено» — нажатая «Отключить» после отключения (прототип `tg-link-off` → `done`). */
  offDone: string;
  none: string;
}

/**
 * Ответ на команду «Мои подключения» (прототип `tgLinksMsg`): таблица «Кто вы / Где» — «Сотрудник ·
 * организация · имя», «Администратор · платформа», «Клиент · контрагент»; у подключений контрагента —
 * «Отключить». Без привязок — одна строка.
 */
export function bindingsBotMessage(
  binds: readonly TelegramBinding[],
  t: BindingsTexts,
  /** Подключение, которое только что отключили этим сообщением: его кнопка — «✓ Отключено», погашена. */
  doneLinkId?: string,
): BotMessage {
  if (!binds.length) return { text: t.none };
  const rows = binds.map((b) =>
    b.kind === 'staff'
      ? [t.staff, botClip(b.person ? `${b.org} · ${b.person}` : b.org, BOT_TABLE_NAME_MAX)]
      : b.kind === 'admin'
        ? [t.admin, t.platform]
        : [t.client, botClip(b.contractor, BOT_TABLE_NAME_MAX)],
  );
  const buttons: BotButton[][] = binds.flatMap((b) =>
    b.kind === 'client'
      ? [
          [
            b.linkId === doneLinkId
              ? { text: t.offDone, action: TG_LINK_OFF_ACTION, arg: b.linkId, off: true }
              : {
                  text: bindingButtonText(t.off(b.contractor)),
                  action: TG_LINK_OFF_ACTION,
                  arg: b.linkId,
                },
          ],
        ]
      : [],
  );
  return {
    heading: t.title,
    sub: t.count(binds.length),
    tables: [{ head: [t.who, t.where], rows }],
    ...(buttons.length ? { buttons } : {}),
  };
}
