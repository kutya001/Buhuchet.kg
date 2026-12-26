import { orgIds, syncServiceStatuses, withOrgContext } from '@buhuchet/db';
import { bishkekDate, formatText } from '@buhuchet/domain';
import type { Job } from '../../deps';
import { serverTexts } from '../l10n/texts';
import { serviceTextsOf } from './service';

/**
 * Статус обслуживания по периодам (задача 2.12): наступил месяц запланированной приостановки или
 * возобновления — статус контрагента меняется системой с записью «Истории статусов». Раньше
 * создания отчётов по расписанию (`reports.create-due` в :05); повтор ничего не меняет. Организация,
 * у которой запуск упал, не мешает остальным; ошибка — в журнал задачи.
 */
export const syncServiceStatusesJob: Job = {
  name: 'contractors.sync-service-status',
  cron: '2 0,6,12,18 * * *',
  lookbackMinutes: 6 * 60,
  async run(ctx) {
    const today = bishkekDate(ctx.clock.now());
    // Причины — словами словаря, как у методов API (с правками «Локализации»): общий словарь в памяти,
    // а не новое чтение всех текстов из базы (около 1,2 МБ) на каждый запуск (трафик базы стенда,
    // 20.12.2026, № 154).
    const dict = await serverTexts(ctx);
    const texts = serviceTextsOf((key, params) => formatText(dict(key), params));
    const failed: string[] = [];
    // Первая причина — в `cause` итоговой ошибки: по ней запуск отличает сбой базы (П3, 19.12.2026).
    let firstError: unknown;
    let changed = 0;
    for (const orgId of await orgIds(ctx.db)) {
      try {
        const r = await withOrgContext(ctx.db, { orgId, kind: 'job' }, (tx) =>
          syncServiceStatuses(tx, { today, texts }),
        );
        changed += r.paused + r.resumed;
      } catch (err) {
        failed.push(orgId);
        firstError ??= err;
        ctx.logger.error(
          { job: 'contractors.sync-service-status', orgId, err },
          'статусы обслуживания организации не сверены',
        );
      }
    }
    ctx.logger.info(
      { job: 'contractors.sync-service-status', today, changed },
      'статусы обслуживания сверены',
    );
    if (failed.length) {
      throw new Error(`contractors.sync-service-status: не сверены организации: ${failed.length}`, {
        cause: firstError,
      });
    }
    // Сколько статусов сменилось — в Админку → «Запуски», столбец «Что сделано».
    return changed;
  },
};
