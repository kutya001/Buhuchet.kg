import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';
import type { Tx } from '../client';
import { employees } from '../schema';

/*
 * Фото профиля сотрудника (доработки 20.12.2026, П6; прототип v214 modules/profile.js): ключ файла в
 * хранилище — `employees.photo_key`, сам файл кладёт и удаляет API. Всё — в контексте организации (RLS).
 */

/** Сотрудник под блокировкой для смены фото: ключ файла, версия, действует ли. */
export async function lockEmployeePhoto(
  tx: Tx,
  id: string,
): Promise<{ photoKey: string | null; version: number; active: boolean } | null> {
  const [row] = await tx
    .select({ photoKey: employees.photoKey, version: employees.version, active: employees.active })
    .from(employees)
    .where(eq(employees.id, id))
    .for('update');
  return row ?? null;
}

/** Ключ фото сотрудника организации; null — фото нет или сотрудника нет. */
export async function employeePhotoKey(tx: Tx, id: string): Promise<string | null> {
  const [row] = await tx
    .select({ photoKey: employees.photoKey })
    .from(employees)
    .where(eq(employees.id, id));
  return row?.photoKey ?? null;
}

/** Метка версии фото сотрудника (как `EmployeeRecord.photo`): null — фото нет. */
export async function employeePhotoToken(tx: Tx, id: string): Promise<string | null> {
  const [row] = await tx
    .select({ photo: sql<string | null>`left(md5(${employees.photoKey}), 12)` })
    .from(employees)
    .where(eq(employees.id, id));
  return row?.photo ?? null;
}

/**
 * Кого попросить дополнить профиль (прототип `pfAskList`): действующие сотрудники без фото, кроме того,
 * кто просит; по имени.
 */
export async function profileAskList(
  tx: Tx,
  exceptEmployeeId: string,
): Promise<{ employeeId: string; userId: string; shortName: string }[]> {
  return tx
    .select({ employeeId: employees.id, userId: employees.userId, shortName: employees.shortName })
    .from(employees)
    .where(
      and(
        eq(employees.active, true),
        isNull(employees.photoKey),
        ne(employees.id, exceptEmployeeId),
      ),
    )
    .orderBy(asc(employees.shortName), asc(employees.id));
}

/** «Фото профиля есть у N из M сотрудников» (прототип renderStaff, `pf-ask`): среди действующих. */
export async function staffPhotoCounts(tx: Tx): Promise<{ active: number; withPhoto: number }> {
  const [row] = await tx
    .select({
      active: sql<number>`count(*)::int`,
      withPhoto: sql<number>`count(${employees.photoKey})::int`,
    })
    .from(employees)
    .where(eq(employees.active, true));
  return { active: row?.active ?? 0, withPhoto: row?.withPhoto ?? 0 };
}
