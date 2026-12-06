import {
  bellEmployeeOfUser,
  bellOwnerUsers,
  setTelegramBotState,
  withOrgContext,
  writeHistory,
} from '@buhuchet/db';
import { formatText } from '@buhuchet/domain';
import type { JobContext } from '../../deps';
import { serverTexts } from '../l10n/texts';
import { putBell } from './bell';

/**
 * «Бот остановлен» (ТЗ «Доработки 06.12.2026», П15; аудит Н-46; прототип v196 `tgStopSet`): человек
 * заблокировал бота — Telegram ответил на отправку 403 или прислал `my_chat_member` «kicked»; нажал в боте
 * «Запустить» — пришло «/start» или `my_chat_member` «member». Отметка ставится у всех привязок чата
 * (`setTelegramBotState`), дальше — по каждой привязке, у которой она сменилась, в организации привязки:
 * запись истории учётной записи («Бот остановлен: напоминания в Telegram не доходят» / «Бот запущен снова:
 * Telegram привязан»), а при остановке — строка колокольчика остальным владельцам организации (одна в день
 * на сотрудника). Пока бот
 * остановлен, сообщения этому человеку в очередь не ставятся (`enqueueTelegram`), а уже стоящие не уходят
 * (`claimOutbox`). Зовут вебхук и отправка очереди — без транзакции и без пользователя в контексте. Сбой
 * записи истории или колокольчика не роняет ни вебхук, ни отправку: отметка уже стоит.
 */
export async function botStateChanged(
  ctx: JobContext,
  chatId: number,
  stopped: boolean,
): Promise<void> {
  const changed = await setTelegramBotState(ctx.db, chatId, stopped);
  const inOrgs = changed.filter((x) => x.orgId !== null);
  if (!inOrgs.length) return;
  const t = stopped ? await serverTexts(ctx) : null;
  const now = ctx.clock.now();
  const day = ctx.clock.today();
  for (const { userId, orgId } of inOrgs) {
    try {
      await withOrgContext(ctx.db, { orgId: orgId!, kind: 'job' }, async (tx) => {
        await writeHistory(tx, {
          entity: 'user',
          entityId: userId,
          action: 'update',
          changes: [{ field: 'botStopped', from: !stopped, to: stopped }],
        });
        if (!t) return;
        const employee = await bellEmployeeOfUser(tx, userId);
        if (!employee) return;
        const owners = await bellOwnerUsers(tx, orgId!, userId);
        await putBell(
          tx,
          owners.map((owner) => ({
            userId: owner,
            kind: 'other' as const,
            event: 'bot_stopped',
            target: { kind: 'employee' as const, id: employee.id },
            text: formatText(t('bell.line.bot_stopped'), { name: employee.name }),
            // Одна строка в день на сотрудника: остановку и запуск можно повторять по кругу
            // (docs/deviations.md п. С-5).
            eventKey: `bot_stopped:${userId}:${day}`,
          })),
          now,
        );
      });
    } catch (err) {
      ctx.logger.error(
        { err, orgId, stopped },
        'Telegram: история или колокольчик «бот остановлен» не записаны',
      );
    }
  }
}

/** Чаты строк, которым Telegram ответил 403 (бот заблокирован): у личного чата номер больше нуля. */
export function blockedChats(
  rows: readonly { id: string; chatId: number }[],
  outcomes: readonly { id: string; result: string; error?: string }[],
): number[] {
  const chatOf = new Map(rows.map((r) => [r.id, r.chatId]));
  const chats = new Set<number>();
  for (const x of outcomes) {
    const chat = chatOf.get(x.id);
    if (x.result === 'error' && x.error?.startsWith('403:') && chat !== undefined && chat > 0) {
      chats.add(chat);
    }
  }
  return [...chats];
}
