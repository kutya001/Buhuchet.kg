import { type IsoDate, type SubstitutionStatus } from '@buhuchet/domain';
import { alias } from 'drizzle-orm/pg-core';
import { and, asc, desc, eq, gte, inArray, lt, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import { employees, employeeSubstitutions, rolePermissions, roles, users } from '../schema';

/*
 * Замещение на время отпуска (доработки 26.12.2026, П4; прототип core/session.js `depFor`, `depWho`, modules/
 * deputy.js). Доступ заместителя считается при каждом запросе по датам и часам базы (Бишкек), а не задачей по
 * расписанию: после последнего дня чужих дел не видно сразу. Ответственный в данных не меняется.
 */

const s = employeeSubstitutions;

/** Сегодня по Бишкеку — по часам базы: одинаково для условий списков и проверки одной записи. */
const TODAY = sql`(now() at time zone 'Asia/Bishkek')::date`;

/** Кого сотрудник замещает сегодня — подзапросом для условий списков; цепочек нет. */
const absentOf = (employeeId: string): SQL =>
  sql`(select dep.absent_employee_id from ${s} dep join ${employees} dep_me on dep_me.id = dep.substitute_employee_id and dep_me.active where dep.substitute_employee_id = ${employeeId} and dep.status = 'active' and ${TODAY} between dep.from_date and dep.to_date)`;

/** Дело сотрудника или того, кого он замещает сегодня (прототип `isMine`): `column` — его ответственный. */
export const mineSql = (column: SQL | { getSQL(): SQL }, employeeId: string): SQL =>
  sql`(${column} = ${employeeId} or ${column} in ${absentOf(employeeId)})`;

/** Дело того, кого сотрудник замещает сегодня (прототип `isDep`). */
export const actingSql = (column: SQL | { getSQL(): SQL }, employeeId: string): SQL =>
  sql`coalesce(${column} in ${absentOf(employeeId)}, false)`;

/**
 * Столбец «Замещаю»: ответственный `column`, если вошедший сегодня его замещает, — номер или имя; иначе пусто
 * (прототип `isDep`, `empName`).
 */
export const actingId = (column: SQL | { getSQL(): SQL }): SQL =>
  actingField(column, sql`dep.absent_employee_id::text`);
export const actingName = (column: SQL | { getSQL(): SQL }): SQL =>
  actingField(column, sql`dep_who.short_name`);
const actingField = (column: SQL | { getSQL(): SQL }, field: SQL): SQL =>
  sql`(select ${field} from ${s} dep join ${employees} dep_me on dep_me.id = dep.substitute_employee_id and dep_me.active and dep_me.user_id = app.current_user_id() join ${employees} dep_who on dep_who.id = dep.absent_employee_id where dep.absent_employee_id = ${column} and dep.status = 'active' and ${TODAY} between dep.from_date and dep.to_date)`;

/** Кого сотрудник замещает сегодня — для проверки одной записи (`AccessSubject.actingFor`). */
export async function actingFor(tx: Tx, employeeId: string): Promise<string[]> {
  const rows = await tx.execute<{ absent_employee_id: string }>(absentOf(employeeId));
  return rows.map((r) => r.absent_employee_id);
}

/** Кого сотрудник замещает сегодня, с именем и последним днём — для меток экрана («замещаю … до ДД.ММ»). */
export async function actingPeople(
  tx: Tx,
  employeeId: string,
): Promise<{ id: string; name: string; to: IsoDate }[]> {
  return tx
    .select({ id: s.absentEmployeeId, name: employees.shortName, to: s.toDate })
    .from(s)
    .innerJoin(employees, eq(employees.id, s.absentEmployeeId))
    .where(
      sql`${s.status} = 'active' and ${s.substituteEmployeeId} = ${employeeId} and ${TODAY} between ${s.fromDate} and ${s.toDate}`,
    )
    .orderBy(asc(s.toDate), asc(employees.shortName));
}

/**
 * Кто сегодня ведёт дела отсутствующих: отсутствующий → заместитель (прототип `depNow`) — кому идут
 * напоминания, колокольчик и сообщения бота. `day` — день запуска задачи.
 */
export async function substitutesOn(tx: Tx, day: IsoDate): Promise<ReadonlyMap<string, string>> {
  const rows = await tx
    .select({ absent: s.absentEmployeeId, substitute: s.substituteEmployeeId })
    .from(s)
    .innerJoin(employees, and(eq(employees.id, s.substituteEmployeeId), employees.active))
    .where(and(eq(s.status, 'active'), lte(s.fromDate, day), gte(s.toDate, day)));
  return new Map(rows.map((r) => [r.absent, r.substitute]));
}

/** Кому сегодня писать о делах сотрудника: заместителю, если он назначен, иначе ему самому. */
export async function standInNow(tx: Tx, employeeId: string): Promise<string> {
  const [row] = await tx
    .select({ id: s.substituteEmployeeId })
    .from(s)
    .innerJoin(employees, and(eq(employees.id, s.substituteEmployeeId), employees.active))
    .where(
      sql`${s.status} = 'active' and ${s.absentEmployeeId} = ${employeeId} and ${TODAY} between ${s.fromDate} and ${s.toDate}`,
    );
  return row?.id ?? employeeId;
}

export interface SubstitutionRow {
  id: string;
  absent: { id: string; shortName: string };
  substitute: { id: string; shortName: string };
  from: IsoDate;
  to: IsoDate;
  status: SubstitutionStatus;
  note: string;
  endReason: string;
  createdBy: string;
  assignedBy: string | null;
  version: number;
}

const absent = alias(employees, 'dep_absent');
const substitute = alias(employees, 'dep_substitute');

function rowsQuery(tx: Tx) {
  return tx
    .select({
      id: s.id,
      absent: { id: absent.id, shortName: absent.shortName },
      substitute: { id: substitute.id, shortName: substitute.shortName },
      from: s.fromDate,
      to: s.toDate,
      status: s.status,
      note: s.note,
      endReason: s.endReason,
      createdBy: s.createdBy,
      assignedBy: s.assignedBy,
      version: s.version,
    })
    .from(s)
    .innerJoin(absent, eq(absent.id, s.absentEmployeeId))
    .innerJoin(substitute, eq(substitute.id, s.substituteEmployeeId))
    .$dynamic();
}

const involves = (ids: readonly string[]) =>
  or(inArray(s.absentEmployeeId, [...ids]), inArray(s.substituteEmployeeId, [...ids]));

/** Замещения сотрудника с обеих сторон, последние — первыми (блок «Замещение»). */
export async function substitutionsOf(tx: Tx, employeeId: string): Promise<SubstitutionRow[]> {
  return rowsQuery(tx)
    .where(involves([employeeId]))
    .orderBy(desc(s.fromDate), desc(s.createdAt));
}

/** Открытые замещения организации — действующие и предложенные, не прошедшие (список сотрудников). */
export async function openSubstitutions(tx: Tx, today: IsoDate): Promise<SubstitutionRow[]> {
  return rowsQuery(tx)
    .where(and(inArray(s.status, ['proposed', 'active']), gte(s.toDate, today)))
    .orderBy(asc(s.fromDate), asc(s.id));
}

/** Открытые замещения этих людей в любые дни — для проверки пересечений; строки под замком. */
export async function overlapCandidates(
  tx: Tx,
  ids: readonly string[],
  except: string | null,
): Promise<SubstitutionRow[]> {
  return rowsQuery(tx)
    .where(
      and(
        inArray(s.status, ['proposed', 'active']),
        involves(ids),
        except ? ne(s.id, except) : undefined,
      ),
    )
    .orderBy(asc(s.fromDate), asc(s.id));
}

export async function getSubstitution(tx: Tx, id: string): Promise<SubstitutionRow | null> {
  const [row] = await rowsQuery(tx).where(eq(s.id, id)).for('update', { of: s });
  return row ?? null;
}

export async function insertSubstitution(
  tx: Tx,
  v: {
    absentId: string;
    substituteId: string;
    from: IsoDate;
    to: IsoDate;
    note: string;
    proposed: boolean;
  },
): Promise<string> {
  const [row] = await tx
    .insert(s)
    .values({
      absentEmployeeId: v.absentId,
      substituteEmployeeId: v.substituteId,
      fromDate: v.from,
      toDate: v.to,
      note: v.note,
      status: v.proposed ? 'proposed' : 'active',
      assignedBy: v.proposed ? null : sql`app.current_user_id()`,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .returning({ id: s.id });
  return row!.id;
}

const bump = {
  version: sql`${s.version} + 1`,
  updatedAt: sql`now()`,
  updatedBy: sql`app.current_user_id()`,
};

export async function changeSubstitution(
  tx: Tx,
  id: string,
  v: { from: IsoDate; to: IsoDate; note: string },
): Promise<void> {
  await tx
    .update(s)
    .set({ fromDate: v.from, toDate: v.to, note: v.note, ...bump })
    .where(eq(s.id, id));
}

export async function confirmSubstitution(tx: Tx, id: string): Promise<void> {
  await tx
    .update(s)
    .set({ status: 'active', assignedBy: sql`app.current_user_id()`, ...bump })
    .where(eq(s.id, id));
}

/** Завершить или отклонить: `endedBy` — вошедший, у задачи расписания — пусто. */
export async function closeSubstitutions(
  tx: Tx,
  ids: readonly string[],
  v: { status: 'ended' | 'declined'; reason: string },
): Promise<void> {
  if (!ids.length) return;
  await tx
    .update(s)
    .set({
      status: v.status,
      endReason: v.reason,
      endedAt: sql`now()`,
      endedBy: sql`app.current_user_id()`,
      ...bump,
    })
    .where(inArray(s.id, [...ids]));
}

/** Последний день прошёл: для записи «Срок закончился» и закрытия неподтверждённых предложений. */
export async function expiredSubstitutions(tx: Tx, today: IsoDate): Promise<SubstitutionRow[]> {
  return rowsQuery(tx)
    .where(and(inArray(s.status, ['proposed', 'active']), lt(s.toDate, today)))
    .orderBy(asc(s.toDate), asc(s.id))
    .for('update', { of: s, skipLocked: true });
}

/** Кто подтверждает предложения: действующие владельцы и сотрудники с правом «Сотрудники и роли». */
export async function substitutionApprovers(tx: Tx): Promise<string[]> {
  const rows = await tx
    .select({ userId: employees.userId })
    .from(employees)
    .innerJoin(users, and(eq(users.id, employees.userId), eq(users.blocked, false)))
    .innerJoin(roles, eq(roles.id, employees.roleId))
    .where(
      and(
        employees.active,
        or(
          roles.isOwner,
          sql`exists (select 1 from ${rolePermissions} p where p.role_id = ${roles.id} and p.permission_id = 'staff')`,
        ),
      ),
    );
  return rows.map((r) => r.userId);
}
