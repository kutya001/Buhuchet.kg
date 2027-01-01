import {
  firmNoticeUsers,
  loadFirmBook,
  orgIds,
  orgMenuSettings,
  orgSubscriptionClosed,
  withOrgContext,
  type Tx,
} from '@buhuchet/db';
import {
  addDays,
  bishkekDate,
  firmDue,
  formatDateRu,
  formatSomWithUnit,
  formatText,
  type IsoDate,
  type Translate,
} from '@buhuchet/domain';
import type { Job } from '../../../deps';
import { serverTexts } from '../../l10n/texts';
import { noticeStaff, type StaffNotice } from '../../telegram/staff-notice';

/** За сколько дней напоминают об оплате (прототип `maBell`). */
const DUE_DAYS = 3;

/**
 * «Оплатить до» — счета поставщиков и повторяющиеся расходы: за 3 дня, в день срока и один раз после него. Ключ —
 * платёж, его срок и вид напоминания: срок перенесли — напомнит заново. Взносы и налог с зарплаты сюда не
 * входят, как в прототипе: они видны в календаре.
 */
async function dueNotices(tx: Tx, today: IsoDate, t: Translate): Promise<StaffNotice[]> {
  const users = await firmNoticeUsers(tx, 'maView');
  if (!users.length) return [];
  const book = await loadFirmBook(tx, { today, t, payView: false });
  const rows = firmDue(book, t).filter(
    (x) => x.kind !== 'paytax' && x.due <= addDays(today, DUE_DAYS),
  );
  return rows.flatMap((x) => {
    const when = x.due > today ? 'soon' : x.due === today ? 'day' : 'over';
    const som = formatSomWithUnit(x.sum);
    const sum = !x.sum
      ? t('mar.notice.by_fact')
      : x.estimated
        ? t('mar.notice.about', { sum: som })
        : som;
    return users.map((userId) => ({
      userId,
      kind: 'ma_due' as const,
      template: 'tgMaDue' as const,
      values: { поставщик: x.title, сумма: sum, дата: formatDateRu(x.due) },
      eventKey: `ma_due:${x.key}:${x.due}:${when}`,
      target: { kind: 'ma' as const, id: 'cal' },
      need: 'maView' as const,
    }));
  });
}

/**
 * Утренние напоминания «оплатить до» — раз в день в 9:00 по Бишкеку. Повтор запуска ничего не удваивает: у каждого
 * напоминания свой ключ события. Учёт выключен или доступ закрыт по подписке — напоминаний нет.
 */
export const mgmtDueJob: Job = {
  name: 'mgmt.due',
  cron: '0 3 * * *',
  lookbackMinutes: 12 * 60,
  async run(ctx) {
    const today = bishkekDate(ctx.clock.now());
    const texts = await serverTexts(ctx);
    const t: Translate = (key, params) => formatText(texts(key), params);
    const failed: string[] = [];
    let firstError: unknown;
    let put = 0;
    for (const orgId of await orgIds(ctx.db)) {
      try {
        put += await withOrgContext(ctx.db, { orgId, kind: 'job' }, async (tx) => {
          if (!(await orgMenuSettings(tx, orgId)).features.mgmt) return 0;
          if (await orgSubscriptionClosed(tx, today)) return 0;
          return noticeStaff(ctx, tx, await dueNotices(tx, today, t));
        });
      } catch (err) {
        failed.push(orgId);
        firstError ??= err;
        ctx.logger.error(
          { job: 'mgmt.due', orgId, err },
          'напоминания «Учёта» организации не собраны',
        );
      }
    }
    if (failed.length) {
      throw new Error(`mgmt.due: не собраны организации: ${failed.length}`, {
        cause: firstError,
      });
    }
    return put;
  },
};
