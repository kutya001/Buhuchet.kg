import {
  contextOrgName,
  enqueueTelegram,
  internshipsEnding,
  orgIds,
  orgMenuSettings,
  orgSubscriptionClosed,
  payReaders,
  telegramChat,
  telegramFeatureOn,
  withOrgContext,
  withPayAccess,
  type PaySheetNotice,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  formatDateRu,
  formatText,
  monthLabel,
  withOrganization,
} from '@buhuchet/domain';
import type { Job } from '../../../deps';
import { serverTexts } from '../../l10n/texts';
import { putBell } from '../../telegram/bell';
import { botText } from '../../telegram/bot';
import type { PayReq } from './common';

/*
 * Сообщения о зарплате (П10, П7): «расчётный листок готов» — сотруднику, конец стажировки — тем, кто видит
 * зарплату. Сумм в тексте нет: колокольчик и Telegram видны на заблокированном экране.
 */

/** Листок появился или исправлен — в транзакции утверждения (прототип `maApprove`, `maFixDone`). */
export async function noticeSlips(tx: Tx, req: PayReq, notice: PaySheetNotice): Promise<void> {
  if (!notice.userIds.length) return;
  const now = req.deps.clock.now();
  const month = monthLabel(notice.month);
  const text = notice.fixed
    ? req.t('pay.notice.slip_fixed', { month })
    : await botText(req.deps, 'tgMaSlip', { месяц: month }, tx);
  await putBell(
    tx,
    notice.userIds.map((userId) => ({
      userId,
      kind: 'other',
      event: 'ma_slip',
      target: { kind: 'profile', id: userId },
      text,
      eventKey: notice.key,
    })),
    now,
  );
  // Об исправлении — только колокольчик, как в прототипе.
  if (notice.fixed || !req.deps.telegram || !(await telegramFeatureOn(tx))) return;
  const org = await contextOrgName(tx);
  for (const userId of notice.userIds) {
    const chat = await telegramChat(tx, userId);
    if (!chat) continue;
    await enqueueTelegram(
      tx,
      [
        {
          userId,
          chatId: chat.chatId,
          kind: 'ma_slip',
          text: withOrganization(text, org, chat.shared),
          dedupeKey: `${notice.key}:${userId}`,
        },
      ],
      now,
    );
  }
}

/**
 * Конец стажировки — за 7 дней, раз в день в 9:00 по Бишкеку (прототип `maBell`). Ключ — человек и дата: продлили
 * стажировку — напоминание придёт заново.
 */
export const internshipEndJob: Job = {
  name: 'mgmt.internship-end',
  cron: '0 3 * * *',
  lookbackMinutes: 12 * 60,
  async run(ctx) {
    const today = bishkekDate(ctx.clock.now());
    const texts = await serverTexts(ctx);
    let put = 0;
    const failed: unknown[] = [];
    for (const orgId of await orgIds(ctx.db)) {
      try {
        put += await withOrgContext(ctx.db, { orgId, kind: 'job' }, async (tx) => {
          const { features } = await orgMenuSettings(tx, orgId);
          if (!features.mgmt || (await orgSubscriptionClosed(tx, today))) return 0;
          const ending = await withPayAccess(tx, () => internshipsEnding(tx, today));
          if (!ending.length) return 0;
          const users = await payReaders(tx);
          return putBell(
            tx,
            ending.flatMap((p) =>
              users.map((userId) => ({
                userId,
                kind: 'other' as const,
                event: 'ma_intern',
                target: { kind: 'ma' as const, id: 'pay' },
                need: 'payView' as const,
                text: formatText(texts('pay.notice.intern'), {
                  date: formatDateRu(p.until),
                  name: p.short,
                }),
                eventKey: `ma_intern:${p.personId}:${p.until}`,
              })),
            ),
            ctx.clock.now(),
          );
        });
      } catch (err) {
        failed.push(err);
        ctx.logger.error(
          { job: 'mgmt.internship-end', orgId, err },
          'напоминания о стажировке организации не собраны',
        );
      }
    }
    if (failed.length)
      throw new Error(`mgmt.internship-end: не собраны организации: ${failed.length}`, {
        cause: failed[0],
      });
    return put;
  },
};
