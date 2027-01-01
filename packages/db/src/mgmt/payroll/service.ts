import { addDays, payTermAt, type IsoDate } from '@buhuchet/domain';
import { and, eq, exists, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import type { Tx } from '../../client';
import { writeHistory } from '../../history';
import {
  employees,
  firmSettings,
  payDismissals,
  payTerms,
  payWorkers,
  rolePermissions,
  roles,
} from '../../schema';
import { monthOfDate } from './book';
import { me } from './common';
import { PayrollError } from './errors';

/** «День выплаты зарплаты»: на это число следующего месяца зарплата встаёт в платёжный календарь. */
export async function savePayDay(tx: Tx, payDay: number): Promise<void> {
  if (!Number.isInteger(payDay) || payDay < 1 || payDay > 31)
    throw new PayrollError('pay_day_invalid', 400, 'payDay');
  const [was] = await tx
    .select({ payDay: firmSettings.payDay, orgId: firmSettings.orgId })
    .from(firmSettings)
    .for('update');
  if (was?.payDay === payDay) return;
  const [row] = await tx
    .insert(firmSettings)
    .values({ payDay, createdBy: me, updatedBy: me })
    .onConflictDoUpdate({
      target: firmSettings.orgId,
      set: {
        payDay,
        updatedAt: sql`now()`,
        updatedBy: me,
        version: sql`${firmSettings.version} + 1`,
      },
    })
    .returning({ orgId: firmSettings.orgId });
  await writeHistory(tx, {
    entity: 'firm_settings',
    entityId: row!.orgId,
    action: 'update',
    changes: [{ field: 'payDay', from: was?.payDay ?? null, to: payDay }],
  });
}

/** За сколько дней напоминают о конце стажировки (П7). */
const INTERN_NOTICE_DAYS = 7;

/** Стажёры, у которых стажировка кончается не позже чем через 7 дней. Звать под `withPayAccess`. */
export async function internshipsEnding(
  tx: Tx,
  today: IsoDate,
): Promise<{ personId: string; short: string; until: IsoDate }[]> {
  const until = addDays(today, INTERN_NOTICE_DAYS);
  const [candidates, all] = await Promise.all([
    tx
      .selectDistinct({
        personId: payTerms.personId,
        short: sql<string>`coalesce(${employees.shortName}, ${payWorkers.name})`,
      })
      .from(payTerms)
      .leftJoin(employees, eq(employees.id, payTerms.employeeId))
      .leftJoin(payWorkers, eq(payWorkers.id, payTerms.workerId))
      .where(
        and(
          isNull(payTerms.deletedAt),
          eq(payTerms.kind, 'st'),
          isNotNull(payTerms.internshipUntil),
          lte(payTerms.internshipUntil, until),
          sql`not exists (select 1 from ${payDismissals} d where d.person_id = ${payTerms.personId} and d.deleted_at is null)`,
        ),
      ),
    tx
      .select({
        personId: payTerms.personId,
        from: payTerms.fromDate,
        kind: payTerms.kind,
        until: payTerms.internshipUntil,
      })
      .from(payTerms)
      .where(isNull(payTerms.deletedAt))
      .orderBy(payTerms.fromDate),
  ]);
  return candidates.flatMap((c) => {
    // Стажёр, которого уже приняли на работу, в напоминание не попадает.
    const now = payTermAt(
      all.filter((x) => x.personId === c.personId),
      monthOfDate(today),
    );
    return now?.kind === 'st' && now.until && now.until <= until
      ? [{ personId: c.personId!, short: c.short, until: now.until }]
      : [];
  });
}

/** Учётные записи тех, кто видит зарплату всех: владелец и роли с правом payView. */
export async function payReaders(tx: Tx): Promise<string[]> {
  const rows = await tx
    .select({ userId: employees.userId })
    .from(employees)
    .innerJoin(roles, eq(roles.id, employees.roleId))
    .where(
      and(
        eq(employees.active, true),
        isNotNull(employees.userId),
        or(
          eq(roles.isOwner, true),
          exists(
            tx
              .select({ one: sql`1` })
              .from(rolePermissions)
              .where(
                and(
                  eq(rolePermissions.roleId, roles.id),
                  eq(rolePermissions.permissionId, 'payView'),
                ),
              ),
          ),
        ),
      ),
    );
  return rows.flatMap((r) => (r.userId ? [r.userId] : []));
}
