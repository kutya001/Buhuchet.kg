import {
  orgSubscriptionClosed,
  productionCalendarEntries,
  bellDigestTime,
  siteAppealRepeatMark,
  siteAppealRepeatOrgs,
  siteAppealsToRepeat,
  siteCleanup,
  withOrgContext,
} from '@buhuchet/db';
import {
  bishkekDate,
  cpNoticeDay,
  productionCalendar,
  siteAppealRepeatDue,
} from '@buhuchet/domain';
import type { Job } from '../../deps';
import { DIGEST_AT_DEFAULT, dueOrgIds } from '../../jobs/due-orgs';
import { flushEvents } from '../telegram/outbox';
import { appealNoticeTexts, queueAppealNotice } from './appeal-notice';

/*
 * Задачи обращений с сайта (доработки 20.12.2026, сайт П8): одно повторное уведомление о «Новом»
 * дольше рабочего дня и уборка закрытых обращений, счётчиков просмотров и прежних адресов.
 */

/**
 * «Обращение с сайта ждёт ответа больше рабочего дня» (прототип `sapRepeatTick`) — в час напоминаний
 * организации, один раз на обращение: отметка `repeat_at` ставится в той же транзакции.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-219
export const siteAppealRepeatJob = (baseUrl: string): Job => ({
  name: 'site.appeal-repeat',
  cron: '*/5 * * * *',
  lookbackMinutes: 60,
  async run(ctx, slot) {
    const due = await dueOrgIds(ctx, (o) => !!cpNoticeDay(o.digestAt ?? DIGEST_AT_DEFAULT, slot));
    if (!due.length) return 0;
    // Только организации, где есть «Новое» без повтора старше суток: остальным транзакция не нужна.
    const waiting = new Set(
      await siteAppealRepeatOrgs(ctx.db, new Date(ctx.clock.now().getTime() - 24 * 3_600_000)),
    );
    const orgs = due.filter((id) => waiting.has(id));
    if (!orgs.length) return 0;
    const texts = await appealNoticeTexts(ctx);
    const site = { clock: ctx.clock, telegram: ctx.telegram, config: { APP_BASE_URL: baseUrl } };
    const failed: string[] = [];
    let firstError: unknown;
    let sent = 0;
    for (const orgId of orgs) {
      try {
        const queued = await withOrgContext(ctx.db, { orgId, kind: 'job' }, async (tx) => {
          const day = cpNoticeDay(await bellDigestTime(tx), slot);
          if (!day || (await orgSubscriptionClosed(tx, day))) return [];
          const calendar = productionCalendar(await productionCalendarEntries(tx));
          const ids: string[] = [];
          for (const a of await siteAppealsToRepeat(tx)) {
            if (!siteAppealRepeatDue(calendar, bishkekDate(a.createdAt), day)) continue;
            if (!(await siteAppealRepeatMark(tx, a.id))) continue;
            ids.push(...(await queueAppealNotice(site, tx, a, texts, true)));
            sent += 1;
          }
          return ids;
        });
        await flushEvents(ctx, orgId, queued);
      } catch (err) {
        failed.push(orgId);
        firstError ??= err;
        ctx.logger.error({ job: 'site.appeal-repeat', orgId, err }, 'повтор уведомления не ушёл');
      }
    }
    if (failed.length) {
      throw new Error(`site.appeal-repeat: не обработаны организации: ${failed.length}`, {
        cause: firstError,
      });
    }
    return sent;
  },
});

/** Уборка раз в сутки (`app.site_cleanup`): закрытые обращения — 12 месяцев, просмотры и прежние адреса. */
export const siteCleanupJob: Job = {
  name: 'site.cleanup',
  cron: '55 3 * * *',
  lookbackMinutes: 24 * 60,
  async run(ctx) {
    const removed = await siteCleanup(ctx.db);
    if (removed) ctx.logger.info({ job: 'site.cleanup', removed }, 'обращения с сайта: уборка');
    return removed;
  },
};
