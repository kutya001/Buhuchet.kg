import { createHash } from 'node:crypto';
import {
  calendarOf,
  endingContracts,
  infoNames,
  plansToTell,
  orgIds,
  orgSubscriptionClosed,
  schema,
  substitutesOn,
  withOrgContext,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  contractReminder,
  formatDateRu,
  formatText,
  infoWhatText,
  monthLabel,
  monthOf,
  planReminderFrom,
  type IsoDate,
  type Translate,
} from '@buhuchet/domain';
import { inArray } from 'drizzle-orm';
import type { Job } from '../../deps';
import { serverTexts } from '../l10n/texts';
import { noticeStaff, type StaffNotice } from '../telegram/staff-notice';
import { contractTitle } from './lists';

/** Логины действующих сотрудников: кому положить строку и сообщение. */
export async function noticeUsers(
  tx: Tx,
  employeeIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(employeeIds)];
  if (!ids.length) return new Map();
  const { employees } = schema;
  const rows = await tx
    .select({ id: employees.id, userId: employees.userId, active: employees.active })
    .from(employees)
    .where(inArray(employees.id, ids));
  return new Map(rows.flatMap((r) => (r.active && r.userId ? [[r.id, r.userId] as const] : [])));
}

/**
 * «Договор заканчивается» (доработки 26.12.2026, П10; прототип modules/cp-lists.js `cplTick`): ответственному —
 * за 30 дней и в последний день действующего договора, вместо отсутствующего — его заместителю. Ключ — договор,
 * его срок и вид напоминания: изменили срок — напоминания пойдут заново.
 */
async function contractEndNotices(tx: Tx, today: IsoDate, t: Translate): Promise<StaffNotice[]> {
  const rows = await endingContracts(tx, today);
  if (!rows.length) return [];
  const substitutes = await substitutesOn(tx, today);
  const to = (id: string) => substitutes.get(id) ?? id;
  const users = await noticeUsers(
    tx,
    rows.map((r) => to(r.responsibleId)),
  );
  return rows.flatMap((r) => {
    const kind = contractReminder(r.endsOn, today);
    const userId = users.get(to(r.responsibleId));
    if (!kind || !userId) return [];
    return [
      {
        userId,
        kind: 'contract_end' as const,
        template: 'tgContrEnd' as const,
        values: {
          договор: contractTitle(t, r),
          контрагент: r.contractor,
          дата: formatDateRu(r.endsOn),
        },
        eventKey: `contract_end:${r.contractorId}:${r.id}:${r.endsOn}:${kind}`,
        target: { kind: 'contractor' as const, id: r.contractorId },
        contractorId: r.contractorId,
      },
    ];
  });
}

/** Сколько дней после применения ещё сообщают: запуск в 9:00 мог сорваться накануне. */
const APPLIED_NOTICE_DAYS = 2;

/**
 * «Действует с» (доработки 26.12.2026, П5; прототип modules/cp-plan.js `cpPlanTick`): ответственному, вместо
 * отсутствующего — заместителю: за три рабочих дня до перемены, когда она применилась и когда не вышло.
 * Меняет сведения задача `contractors.planned-changes` ночью, сообщают — утром.
 */
async function infoChangeNotices(tx: Tx, today: IsoDate, t: Translate): Promise<StaffNotice[]> {
  const rows = await plansToTell(tx, today, APPLIED_NOTICE_DAYS);
  if (!rows.length) return [];
  const calendar = await calendarOf(tx);
  const substitutes = await substitutesOn(tx, today);
  const to = (id: string | null) => (id ? (substitutes.get(id) ?? id) : '');
  const users = await noticeUsers(
    tx,
    rows.map((r) => to(r.responsibleId)).filter(Boolean),
  );
  const names = await infoNames(
    tx,
    rows.map((r) => r.fields),
  );
  return rows.flatMap((r): StaffNotice[] => {
    const userId = users.get(to(r.responsibleId));
    if (!userId) return [];
    const month = monthOf(r.month);
    const base = {
      userId,
      kind: 'info_change' as const,
      target: { kind: 'contractor' as const, id: r.contractorId },
      contractorId: r.contractorId,
    };
    const values = {
      контрагент: r.contractor,
      что: infoWhatText(r.fields, names, t),
      месяц: monthLabel(month),
    };
    const key = `${r.contractorId}:${r.id}`;
    if (r.status === 'applied')
      return [
        { ...base, template: 'tgPlanDone' as const, values, eventKey: `plan_done:${key}:${month}` },
      ];
    if (r.reason) {
      const why = createHash('sha256').update(r.reason).digest('hex').slice(0, 16);
      return [
        {
          ...base,
          template: 'tgPlanBad' as const,
          values: { ...values, причина: r.reason.replace(/\.$/, '') },
          eventKey: `plan_bad:${key}:${why}`,
        },
      ];
    }
    if (month <= monthOf(today) || today < planReminderFrom(calendar, month)) return [];
    return [
      {
        ...base,
        template: 'tgPlanSoon' as const,
        values: { ...values, отчёты: r.reports || r.oneOff ? '' : t('since.soon.no_reports') },
        eventKey: `plan_soon:${key}:${month}`,
      },
    ];
  });
}

/**
 * Утренние напоминания о контрагентах — раз в день в 9:00 по Бишкеку. Повтор запуска ничего не удваивает:
 * у каждого напоминания свой ключ события. Организация с закрытым доступом по подписке их не получает.
 */
export const contractorNoticesJob: Job = {
  name: 'contractors.notices',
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
          if (await orgSubscriptionClosed(tx, today)) return 0;
          return noticeStaff(ctx, tx, [
            ...(await contractEndNotices(tx, today, t)),
            ...(await infoChangeNotices(tx, today, t)),
          ]);
        });
      } catch (err) {
        failed.push(orgId);
        firstError ??= err;
        ctx.logger.error(
          { job: 'contractors.notices', orgId, err },
          'напоминания о контрагентах организации не собраны',
        );
      }
    }
    if (failed.length) {
      throw new Error(`contractors.notices: не собраны организации: ${failed.length}`, {
        cause: firstError,
      });
    }
    return put;
  },
};
