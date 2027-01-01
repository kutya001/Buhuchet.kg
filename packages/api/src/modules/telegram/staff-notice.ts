import {
  contextOrgName,
  enqueueTelegram,
  telegramChat,
  telegramFeatureOn,
  type Tx,
} from '@buhuchet/db';
import { withOrganization, type PermissionId, type TelegramTemplateKey } from '@buhuchet/domain';
import type { JobContext } from '../../deps';
import { putBell, type BellPut } from './bell';
import { botText } from './bot';

/** Виды сообщений сотруднику из версий 223 и 229 («Учёт») — «Вид» в журнале отправок. */
type StaffNoticeKind = 'handover' | 'stand_in' | 'info_change' | 'contract_end' | 'ma_due';

export interface StaffNotice {
  userId: string;
  kind: StaffNoticeKind;
  template: TelegramTemplateKey;
  values: Readonly<Record<string, string | number>>;
  /** Ключ события: повтор ни строки колокольчика, ни сообщения не удваивает. */
  eventKey: string;
  target?: BellPut['target'];
  contractorId?: string | null;
  /** Право, без которого строку колокольчика не видно. */
  need?: PermissionId | null;
}

/**
 * Сообщение сотруднику о событии (версия 223: «Передать дела», заместитель, «Действует с», конец договора):
 * строка колокольчика «Прочее» и сообщение бота тем же текстом, если Telegram включён и привязан. В
 * транзакции действия, только через `tx`. Бот отправляет из очереди. Возвращает, сколько строк добавлено.
 */
export async function noticeStaff(
  deps: Pick<JobContext, 'db' | 'telegram' | 'clock'>,
  tx: Tx,
  notices: readonly StaffNotice[],
): Promise<number> {
  if (!notices.length) return 0;
  const now = deps.clock.now();
  const telegram = !!deps.telegram && (await telegramFeatureOn(tx));
  const orgName = telegram ? await contextOrgName(tx) : null;
  let put = 0;
  for (const n of notices) {
    const text = await botText(deps, n.template, n.values, tx);
    const added = await putBell(
      tx,
      [
        {
          userId: n.userId,
          kind: 'other',
          event: n.kind,
          text,
          eventKey: n.eventKey,
          target: n.target ?? null,
          need: n.need ?? null,
          contractorId: n.contractorId ?? null,
        },
      ],
      now,
    );
    put += added;
    // Строка уже была — сообщение ушло вместе с ней.
    const chat = added && telegram ? await telegramChat(tx, n.userId) : null;
    if (!chat) continue;
    await enqueueTelegram(
      tx,
      [
        {
          userId: n.userId,
          chatId: chat.chatId,
          kind: n.kind,
          text: withOrganization(text, orgName, chat.shared),
          dedupeKey: `${n.eventKey}:${n.userId}`,
        },
      ],
      now,
    );
  }
  return put;
}
