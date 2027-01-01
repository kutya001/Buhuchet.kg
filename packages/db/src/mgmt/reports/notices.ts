import { addDays, firmDue, type DueRow, type PermissionId } from '@buhuchet/domain';
import { and, asc, eq, exists, or } from 'drizzle-orm';
import type { Tx } from '../../client';
import { employees, rolePermissions, roles, users } from '../../schema';
import { loadFirmBook, type FirmBookOptions } from './book';

/** Действующие сотрудники с правом `permission` (владелец — всегда): кому напоминания «Учёта». */
export async function firmNoticeUsers(tx: Tx, permission: PermissionId): Promise<string[]> {
  const rows = await tx
    .select({ userId: employees.userId })
    .from(employees)
    .innerJoin(roles, eq(roles.id, employees.roleId))
    .innerJoin(users, eq(users.id, employees.userId))
    .where(
      and(
        eq(employees.active, true),
        eq(users.blocked, false),
        or(
          eq(roles.isOwner, true),
          exists(
            tx
              .select({ id: rolePermissions.permissionId })
              .from(rolePermissions)
              .where(
                and(
                  eq(rolePermissions.roleId, roles.id),
                  eq(rolePermissions.permissionId, permission),
                ),
              ),
          ),
        ),
      ),
    )
    .orderBy(asc(employees.createdAt), asc(employees.id));
  return rows.map((r) => r.userId);
}

/** Красное число у «Платёжного календаря»: сколько к оплате уже просрочено (прототип `maTabs`, `maDue`). */
export async function firmLateCount(
  tx: Tx,
  o: Omit<FirmBookOptions, 'payView' | 'until'>,
): Promise<number> {
  const book = await loadFirmBook(tx, { ...o, payView: false });
  return firmDue(book, o.t).filter((x) => x.due < o.today).length;
}

/**
 * Что напоминать «оплатить до»: счета поставщиков и повторяющиеся расходы со сроком через `days` дней и раньше
 * (прототип `maBell`). Взносы и налог с зарплаты сюда не входят: они видны в календаре.
 */
export async function firmDueSoon(
  tx: Tx,
  o: Omit<FirmBookOptions, 'payView' | 'until'>,
  days: number,
): Promise<DueRow[]> {
  const book = await loadFirmBook(tx, { ...o, payView: false });
  const last = addDays(o.today, days);
  return firmDue(book, o.t).filter((x) => x.kind !== 'paytax' && x.due <= last);
}
