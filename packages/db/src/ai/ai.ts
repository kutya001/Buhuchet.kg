import {
  AI_ACCESS_ALL,
  AI_ACCESS_MINUTES,
  AI_ACTIONS,
  AI_CODE_MINUTES,
  AI_CONNECTIONS_MAX,
  AI_IDLE_DAYS,
  AI_IDLE_DAYS_ADMIN,
  AI_LOG_KEEP_DAYS,
  AI_REFRESH_GRACE_SECONDS,
  type AiAccess,
  type AiActs,
  type AiCloseReason,
  type Feature,
  type PermissionId,
} from '@buhuchet/domain';
import { and, asc, count, desc, eq, inArray, isNull, not, sql } from 'drizzle-orm';
import { employeeAccessOf, type EmployeeAccess, type EmployeeAccessRow } from '../auth/auth';
import type { Db, Tx } from '../client';
import { featureSet } from '../org/org';
import {
  aiConnections,
  aiPlatform,
  employees,
  permissions,
  rolePermissions,
  roles,
  users,
} from '../schema';

/*
 * Подключение ИИ (доработки 25.12.2026; миграция 0213): вход по OAuth, токены и подключения. Ключи сюда
 * приходят только хешами; коды и токены роль приложения не читает — всё через функции базы.
 */

export async function saveAiClient(
  db: Db,
  c: { id: string; kind: 'dcr' | 'cimd'; name: string; redirectUris: readonly string[] },
): Promise<void> {
  const uris = sql.join(
    c.redirectUris.map((u) => sql`${u}`),
    sql`, `,
  );
  await db.execute(
    sql`select app.ai_client_save(${c.id}, ${c.kind}, ${c.name}, array[${uris}]::text[])`,
  );
}

export async function getAiClient(
  db: Db,
  id: string,
): Promise<{ name: string; redirectUris: string[] } | null> {
  const [row] = await db.execute<{ name: string; redirect_uris: string[] }>(
    sql`select * from app.ai_client_get(${id})`,
  );
  return row ? { name: row.name, redirectUris: row.redirect_uris } : null;
}

export interface AiCodeInput {
  hash: string;
  clientId: string;
  /** Название подключения в «Мой ИИ». */
  name: string;
  redirectUri: string;
  host: string;
  challenge: string;
  resource: string;
  /** Сеанс, в котором нажали «Разрешить»: завершён — кода не будет. */
  sessionHash: string;
}

/** Код входа тому, кто нажал «Разрешить»: человек и организация — из контекста транзакции. */
export async function issueAiCode(
  tx: Tx,
  c: AiCodeInput,
): Promise<'ok' | 'forbidden' | 'too_many'> {
  const [row] = await tx.execute<{ r: 'ok' | 'forbidden' | 'too_many' }>(
    sql`select app.ai_code_issue(${c.hash}, ${c.clientId}, ${c.name}, ${c.redirectUri}, ${c.host}, ${c.challenge}, ${c.resource}, ${AI_CODE_MINUTES}, ${AI_CONNECTIONS_MAX}, ${c.sessionHash}) as r`,
  );
  return row!.r;
}

export interface AiTokenPair {
  accessHash: string;
  refreshHash: string;
}

/** Обменять код на токены: создаёт подключение; `null` — код не подошёл (и больше не подойдёт). */
export async function exchangeAiCode(
  db: Db,
  c: {
    hash: string;
    clientId: string;
    redirectUri: string;
    challenge: string;
    resource: string | null;
  } & AiTokenPair,
): Promise<{ connectionId: string; orgId: string | null; name: string } | null> {
  const [row] = await db.execute<{ connection_id: string; org_id: string | null; name: string }>(
    sql`select * from app.ai_code_exchange(${c.hash}, ${c.clientId}, ${c.redirectUri}, ${c.challenge}, ${c.resource}, ${c.accessHash}, ${c.refreshHash}, ${AI_ACCESS_MINUTES}, ${AI_IDLE_DAYS})`,
  );
  return row ? { connectionId: row.connection_id, orgId: row.org_id, name: row.name } : null;
}

/** Продлить: новая пара токенов вместо прежней. */
export async function refreshAiToken(
  db: Db,
  c: { hash: string; clientId: string; resource: string | null } & AiTokenPair,
): Promise<boolean> {
  const [row] = await db.execute<{ ok: boolean }>(
    sql`select app.ai_token_refresh(${c.hash}, ${c.clientId}, ${c.resource}, ${c.accessHash}, ${c.refreshHash}, ${AI_ACCESS_MINUTES}, ${AI_IDLE_DAYS}, ${AI_REFRESH_GRACE_SECONDS}) as ok`,
  );
  return row?.ok === true;
}

/** Кто спрашивает через ИИ и что ему открыто — на каждый запрос заново. */
export interface AiCaller {
  connectionId: string;
  /** «Claude», «Claude, второй». */
  aiName: string;
  userId: string;
  /** Пусто — администратор платформы. */
  orgId: string | null;
  orgName: string | null;
  login: string;
  isPlatformAdmin: boolean;
  access: EmployeeAccess | null;
  subClosed: boolean;
  orgOn: boolean;
  orgAccess: AiAccess;
  /** «Что ИИ может менять»: действие → роли (П13). */
  orgActs: AiActs;
  /** Предел записанных строк на сотрудника в сутки (П16). */
  dayLimit: number;
  /** «Делать сразу»: разрешил владелец и включил сотрудник (у администратора — настройка платформы). */
  fast: boolean;
  features: Record<Feature, boolean>;
  platformOn: boolean;
  /** Доступы ИИ администратора по разделам Админки. */
  platformAccess: Record<string, { r: boolean; w: boolean }>;
}

interface AiAccessRow extends EmployeeAccessRow, Record<string, unknown> {
  connection_id: string;
  connection_name: string;
  user_id: string;
  org_id: string | null;
  org_name: string | null;
  login: string;
  is_platform_admin: boolean;
  sub_closed: boolean;
  ai_enabled: boolean;
  ai_access: AiAccess;
  ai_fast: boolean;
  features: Record<string, boolean>;
  platform_on: boolean;
  platform_access: Record<string, { r: boolean; w: boolean }>;
  platform_fast: boolean;
  ai_acts: AiActs;
  ai_day_limit: number;
}

/** По хешу токена доступа, выданного для адреса `resource`; не действует — null. */
export async function aiCallerByToken(
  db: Db,
  hash: string,
  { resource, today }: { resource: string; today: string },
): Promise<AiCaller | null> {
  const [row] = await db.execute<AiAccessRow>(
    sql`select * from app.ai_access(${hash}, ${resource}, ${today}::date, ${AI_IDLE_DAYS}, ${AI_IDLE_DAYS_ADMIN})`,
  );
  if (!row) return null;
  return {
    connectionId: row.connection_id,
    aiName: row.connection_name,
    userId: row.user_id,
    orgId: row.org_id,
    orgName: row.org_name,
    login: row.login,
    isPlatformAdmin: row.org_id === null && row.is_platform_admin,
    access: row.org_id ? employeeAccessOf(row) : null,
    subClosed: row.sub_closed,
    orgOn: row.ai_enabled,
    orgAccess: row.ai_access,
    orgActs: row.ai_acts,
    dayLimit: row.ai_day_limit,
    fast: row.org_id ? row.ai_fast : row.platform_fast,
    features: featureSet(row.features),
    platformOn: row.platform_on,
    platformAccess: row.platform_access,
  };
}

export interface AiConnectionRow {
  id: string;
  userId: string;
  /** Краткое ФИО; у администратора платформы — пусто. */
  employeeName: string | null;
  name: string;
  host: string;
  createdAt: Date;
  lastAt: Date;
  closedAt: Date | null;
  closedReason: AiCloseReason | null;
}

/**
 * Подключения из контекста транзакции, действующие первыми: свои (`userId`) или всей организации
 * (владелец). Закрытых — не больше последних `closed`.
 */
export async function listAiConnections(
  tx: Tx,
  { userId, live = false }: { userId?: string; live?: boolean } = {},
): Promise<AiConnectionRow[]> {
  return tx
    .select({
      id: aiConnections.id,
      userId: aiConnections.userId,
      employeeName: employees.shortName,
      name: aiConnections.name,
      host: aiConnections.host,
      createdAt: aiConnections.createdAt,
      lastAt: aiConnections.lastAt,
      closedAt: aiConnections.closedAt,
      closedReason: aiConnections.closedReason,
    })
    .from(aiConnections)
    .leftJoin(
      employees,
      and(eq(employees.userId, aiConnections.userId), eq(employees.orgId, aiConnections.orgId)),
    )
    .where(
      and(
        userId ? eq(aiConnections.userId, userId) : undefined,
        live ? isNull(aiConnections.closedAt) : undefined,
      ),
    )
    .orderBy(asc(sql`${aiConnections.closedAt} is not null`), desc(aiConnections.createdAt))
    .limit(500);
}

/** Сколько действующих подключений: своих или всей организации. */
export async function countAiConnections(tx: Tx, userId?: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(aiConnections)
    .where(
      and(isNull(aiConnections.closedAt), userId ? eq(aiConnections.userId, userId) : undefined),
    );
  return row?.n ?? 0;
}

/** «Отключить»: своё, любое своей организации (владелец), любое на платформе (администратор). */
export async function closeAiConnection(tx: Tx, id: string): Promise<boolean> {
  const [row] = await tx.execute<{ ok: boolean }>(
    sql`select app.ai_connection_close(${id}::uuid) as ok`,
  );
  return row?.ok === true;
}

export async function aiPlatformSettings(tx: Tx | Db) {
  const [row] = await tx.select().from(aiPlatform);
  return row!;
}

/** «Очистка журналов»: обращения старше года, сгоревшие ключи, молчащие подключения. */
export async function cleanupAi(db: Db): Promise<number> {
  const [row] = await db.execute<{ n: number }>(
    sql`select app.ai_cleanup(${AI_LOG_KEEP_DAYS}, ${AI_IDLE_DAYS}, ${AI_IDLE_DAYS_ADMIN}) as n`,
  );
  return row?.n ?? 0;
}

/** Название права из каталога: ИИ скажет сотруднику, какого права не хватает. */
export async function aiPermissionName(db: Db | Tx, id: PermissionId): Promise<string> {
  const [row] = await db
    .select({ name: permissions.name })
    .from(permissions)
    .where(eq(permissions.id, id));
  return row?.name ?? id;
}

/** «Что доступно ИИ» без ролей, которых в организации нет. */
export async function liveAiAccess(tx: Tx, access: AiAccess): Promise<AiAccess> {
  const live = new Set((await tx.select({ id: roles.id }).from(roles)).map((r) => r.id));
  return Object.fromEntries(
    Object.entries(access).filter(([key]) => key === AI_ACCESS_ALL || live.has(key)),
  );
}

/** «Что ИИ может менять» без ролей, которых в организации нет; действие без ролей — «Никому». */
export async function liveAiActs(tx: Tx, acts: AiActs): Promise<AiActs> {
  const live = new Set((await tx.select({ id: roles.id }).from(roles)).map((r) => r.id));
  return Object.fromEntries(
    AI_ACTIONS.flatMap((act) => {
      const to = [...new Set(acts[act])].filter((id) => live.has(id)).sort();
      return to.length ? [[act, to]] : [];
    }),
  );
}

/** Кому сказать, что ИИ открыли новое: работающие сотрудники этих ролей, у которых есть подключение. */
export async function aiUsersOfRoles(
  tx: Tx,
  roleIds: readonly string[],
): Promise<{ userId: string; roleId: string }[]> {
  if (!roleIds.length) return [];
  return tx
    .selectDistinct({ userId: employees.userId, roleId: employees.roleId })
    .from(employees)
    .innerJoin(
      aiConnections,
      and(eq(aiConnections.userId, employees.userId), isNull(aiConnections.closedAt)),
    )
    .where(and(employees.active, inArray(employees.roleId, [...roleIds])));
}

/** Роли организации с их правами — окно «Кому открыть действие» (П13); первой — роль владельца. */
export async function aiActRoles(
  tx: Tx,
): Promise<{ id: string; name: string; isOwner: boolean; permissions: PermissionId[] }[]> {
  const list = await tx
    .select({ id: roles.id, name: roles.name, isOwner: roles.isOwner })
    .from(roles)
    .orderBy(desc(roles.isOwner), asc(roles.createdAt), asc(roles.id));
  const perms = await tx
    .select({ roleId: rolePermissions.roleId, id: rolePermissions.permissionId })
    .from(rolePermissions);
  return list.map((r) => ({
    ...r,
    permissions: perms.filter((p) => p.roleId === r.id).map((p) => p.id as PermissionId),
  }));
}

/** Мой режим изменений: включено ли «Делать сразу» у меня и какая у меня версия записи. */
export async function aiFastOf(
  tx: Tx,
  employeeId: string,
): Promise<{ fast: boolean; version: number }> {
  const [row] = await tx
    .select({ fast: employees.aiFast, version: employees.version })
    .from(employees)
    .where(eq(employees.id, employeeId));
  return row ?? { fast: false, version: 0 };
}

/** Владелец запретил «Делать сразу»: режим снимается у всех, после нового разрешения каждый включает сам. */
export async function resetAiFast(tx: Tx): Promise<void> {
  await tx.update(employees).set({ aiFast: false }).where(eq(employees.aiFast, true));
}

/** Работает ли сотрудник сейчас: не заблокирован ни в организации, ни платформой. */
export async function employeeCanSignIn(tx: Tx, employeeId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: employees.id })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(and(eq(employees.id, employeeId), employees.active, not(users.blocked)));
  return !!row;
}
