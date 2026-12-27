import { closeSubstitutions, expiredSubstitutions, orgIds, withOrgContext } from '@buhuchet/db';
import {
  bishkekDate,
  SUBSTITUTION_EXPIRED,
  SUBSTITUTION_NOT_CONFIRMED,
  substitutionHistory,
} from '@buhuchet/domain';
import type { Job } from '../../deps';
import { substitutionLog } from './substitutions';

/**
 * Последний день замещения прошёл (версия 223, П4; прототип `depTick`): «Срок закончился» — в историю
 * обоих, предложение, которое не успели подтвердить, закрывается. Доступ от этого не зависит: его решают
 * даты при каждом запросе. Раз в день в 0:05 по Бишкеку; повтор ничего не находит.
 */
export const substitutionsJob: Job = {
  name: 'staff.substitutions',
  cron: '5 18 * * *',
  lookbackMinutes: 24 * 60,
  async run(ctx) {
    const today = bishkekDate(ctx.clock.now());
    let closed = 0;
    let failed = 0;
    let firstError: unknown;
    for (const orgId of await orgIds(ctx.db)) {
      try {
        closed += await withOrgContext(ctx.db, { orgId, kind: 'job' }, async (tx) => {
          const rows = await expiredSubstitutions(tx, today);
          const active = rows.filter((x) => x.status === 'active');
          const waiting = rows.filter((x) => x.status === 'proposed');
          const ids = (list: typeof rows) => list.map((x) => x.id);
          await closeSubstitutions(tx, ids(active), {
            status: 'ended',
            reason: SUBSTITUTION_EXPIRED,
          });
          await closeSubstitutions(tx, ids(waiting), {
            status: 'declined',
            reason: SUBSTITUTION_NOT_CONFIRMED,
          });
          for (const x of active) await substitutionLog(tx, x, substitutionHistory('expired', x));
          return rows.length;
        });
      } catch (err) {
        failed += 1;
        firstError ??= err;
        ctx.logger.error({ job: 'staff.substitutions', orgId, err }, 'замещения не закрыты');
      }
    }
    if (failed) {
      throw new Error(`staff.substitutions: не закрыты организации: ${failed}`, {
        cause: firstError,
      });
    }
    return closed;
  },
};
