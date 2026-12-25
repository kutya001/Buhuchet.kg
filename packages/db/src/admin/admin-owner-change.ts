import type { IsoDate } from '@buhuchet/domain';
import { asc, eq, sql } from 'drizzle-orm';
import type { Tx } from '../client';
import { EMPLOYEE_BALANCE } from '../finance/finance-journal';
import {
  aiConnections,
  employees,
  organizations,
  roles,
  sessions,
  telegramLinks,
  users,
} from '../schema';

/*
 * Смена владельца организации администратором платформы (доработки 25.12.2026, В1–В11; прототип
 * admin/owner-change.js). Всё — в контексте организации от имени администратора (`withOrgContext`).
 */

/** Организация и её нынешний владелец; `lock` — до конца транзакции, перед сменой. */
export interface OwnerChangeOrg {
  name: string;
  isDemo: boolean;
  head: string | null;
  version: number;
}

export async function ownerChangeOrg(
  tx: Tx,
  orgId: string,
  { lock = false }: { lock?: boolean } = {},
): Promise<OwnerChangeOrg | null> {
  const q = tx
    .select({
      name: organizations.name,
      isDemo: organizations.isDemo,
      head: organizations.head,
      version: organizations.version,
    })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  const [row] = lock ? await q.for('update') : await q;
  return row ?? null;
}

/** Человек в окне: нынешний владелец или сотрудник, который может им стать. */
export interface OwnerChangePerson {
  employeeId: string;
  userId: string;
  fullName: string;
  login: string;
  role: string;
  roleId: string;
  isOwner: boolean;
  /** Работает: не отключён и не заблокирован администратором платформы. */
  active: boolean;
  version: number;
  /** «Баланс счёта» сотрудника, тыйыны. */
  balance: number;
  sessions: number;
  ai: number;
  telegram: boolean;
}

/** Все сотрудники организации по ФИО, владелец — среди них. */
export async function ownerChangePeople(tx: Tx): Promise<OwnerChangePerson[]> {
  const rows = await tx
    .select({
      employeeId: employees.id,
      userId: users.id,
      fullName: employees.fullName,
      login: sql<string>`${users.login}::text`,
      role: roles.name,
      roleId: roles.id,
      isOwner: roles.isOwner,
      active: sql<boolean>`${employees.active} and not ${users.blocked}`,
      version: employees.version,
      balance: EMPLOYEE_BALANCE,
      sessions: sql<number>`(select count(*)::int from ${sessions} s where s.user_id = ${users.id} and s.expires_at > now())`,
      ai: sql<number>`(select count(*)::int from ${aiConnections} a where a.user_id = ${users.id} and a.closed_at is null)`,
      telegram: sql<boolean>`exists (select 1 from ${telegramLinks} k where k.user_id = ${users.id})`,
    })
    .from(employees)
    .innerJoin(roles, eq(roles.id, employees.roleId))
    .innerJoin(users, eq(users.id, employees.userId))
    .orderBy(sql`${employees.fullName} collate app.ru_natural`, asc(employees.id));
  return rows.map((r) => ({ ...r, balance: Number(r.balance) }));
}

export interface OwnerIssued {
  tokens: { id: string; name: string; prefix: string }[];
  links: { id: string; name: string; contractorId: string | null }[];
}

/** Действующие API-токены «Витрины данных» и ссылки на дашборды, которые выдал человек. */
export async function ownerIssued(
  tx: Tx,
  userId: string,
  { now, today }: { now: Date; today: IsoDate },
): Promise<OwnerIssued> {
  const at = now.toISOString();
  const tokens = await tx.execute<{ id: string; name: string; prefix: string }>(sql`
    select id, name, prefix from public.dm_tokens
    where created_by = ${userId}::uuid and revoked_at is null and expires_at > ${at}::timestamptz
      and (grace_until is null or grace_until > ${at}::timestamptz)
    order by id`);
  const links = await tx.execute<{ id: string; name: string; contractor_id: string | null }>(sql`
    select id, name, contractor_id from public.dm_links
    where created_by = ${userId}::uuid and revoked_at is null and closed_at is null
      and till >= ${today}::date
    order by id`);
  return {
    tokens: tokens.map(({ id, name, prefix }) => ({ id, name, prefix })),
    links: links.map((r) => ({ id: r.id, name: r.name, contractorId: r.contractor_id })),
  };
}

/**
 * Закрыть доступы человека при смене владельца (В4, В5): подключения и коды ИИ, ждущие предложения ИИ, коды
 * восстановления пароля и ссылки «Задать пароль». Сеансы — отдельно, `endUserSessions`.
 */
export async function closeOwnerAccess(
  tx: Tx,
  userId: string,
): Promise<{ ai: number; proposals: number }> {
  const [row] = await tx.execute<{ connections: number; proposals: number }>(
    sql`select connections, proposals from app.owner_access_close(${userId}::uuid)`,
  );
  return { ai: row?.connections ?? 0, proposals: row?.proposals ?? 0 };
}
