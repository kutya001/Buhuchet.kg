import {
  accountStatus,
  AI_IDLE_DAYS,
  AI_IDLE_DAYS_ADMIN,
  formatPhone,
  PLATFORM_ADMIN_NAME,
  RecordChangedError,
  type AccountStatus,
  type AiAdminAccess,
  type HistoryChange,
  type ListQuery,
} from '@buhuchet/domain';
import {
  and,
  count,
  countDistinct,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  sql,
  type SQL,
} from 'drizzle-orm';
import { adminOrganizations as orgs } from '../admin/admin-orgs';
import type { Tx } from '../client';
import {
  selectListExport,
  selectListPage,
  selectListValues,
  type ListColumns,
  type ListFrom,
  type ListPageResult,
  type ListTexts,
} from '../list';
import { writePlatformHistory } from '../platform-history';
import {
  aiConnections,
  aiLog,
  aiPlatform,
  contractors,
  dictChangeRequests,
  employees,
  roles,
  telegramLinks,
} from '../schema';
import { phoneCodes } from '../staff/staff';
import { adminUsers } from '../admin/admin-users';
import { textLiteral } from '../sql-text';

/*
 * Админка → «ИИ» (доработки 25.12.2026, П12; прототип v221 `admin/ai-admin.js`): подключения всей платформы и
 * настройка ИИ администратора. Всё — в `withUserContext` администратора без организации: чужие строки
 * открывают политики `ai_connections_admin`, `ai_log_admin` и `ai_platform_admin`, остальным список пуст.
 */

const c = aiConnections;

/** Сколько дней без запросов держится это подключение. */
const IDLE = sql.raw(
  `make_interval(days => case when "ai_connections"."org_id" is null then ${AI_IDLE_DAYS_ADMIN} else ${AI_IDLE_DAYS} end)`,
);

export const AI_CONNECTION_STATES = ['on', 'stopped', 'idle', 'off'] as const;
export type AiConnectionState = (typeof AI_CONNECTION_STATES)[number];

/** Подключение молчит дольше срока: уборка закроет его ночью, а отвечать оно уже перестало. */
const silent = sql`${c.lastAt} <= now() - ${IDLE}`;
/** Действует: не отключено и не замолчало (прототип `aiLive`). */
const live = sql`(${c.closedAt} is null and not (${silent}))`;

const ORG_NAME = (platform: string) =>
  sql<string>`case when ${c.orgId} is null then ${textLiteral(platform)} else coalesce(${orgs.name}, '') end`;
/** Имя — снимком из журнала: первая строка подключения пишется при «Разрешить» (`ai_code_exchange`). */
const PERSON = sql<string>`case when ${c.orgId} is null then ${textLiteral(PLATFORM_ADMIN_NAME)}::text || coalesce(', ' || (select l.user_name from ${aiLog} l where l.connection_id = ${c.id} order by l.id limit 1), '')
  else coalesce((select l.user_name from ${aiLog} l where l.connection_id = ${c.id} order by l.id limit 1), '') end`;
/** Обращения — запросы инструментов, без строк о самом подключении. */
const CALLS = sql<number>`(select count(*)::integer from ${aiLog} l where l.connection_id = ${c.id} and l.tool <> '')`;

const stateOf = (platformOn: boolean) =>
  sql<AiConnectionState>`case when ${live} then ${textLiteral(platformOn ? 'on' : 'stopped')} when ${c.closedAt} is null or ${c.closedReason} = 'idle' then 'idle' else 'off' end`;

export interface AiAdminConnectionRow {
  id: string;
  /** Пусто — администратор платформы. */
  orgId: string | null;
  orgName: string;
  person: string;
  name: string;
  createdAt: Date;
  lastAt: Date;
  calls: number;
  state: AiConnectionState;
}

function columns(t: ListTexts, platformOn: boolean): ListColumns {
  const state = stateOf(platformOn);
  const label = (value: SQL) =>
    sql`case ${value} when 'on' then ${textLiteral(t('ai.adm.st_on'))} when 'stopped' then ${textLiteral(t('ai.adm.st_stopped'))} when 'idle' then ${textLiteral(t('ai.adm.st_idle'))} else ${textLiteral(t('ai.adm.st_off'))} end`;
  return {
    org: { type: 'enum', label: 'ai.adm.col_org', value: ORG_NAME(t('ai.adm.platform')) },
    who: { type: 'text', label: 'ai.adm.col_who', value: PERSON },
    name: { type: 'text', label: 'ai.adm.col_name', value: c.name },
    at: {
      type: 'date',
      label: 'ai.adm.col_at',
      value: sql`(${c.createdAt} at time zone 'Asia/Bishkek')::date`,
    },
    last: { type: 'datetime', label: 'ai.adm.col_last', value: c.lastAt },
    n: { type: 'int', label: 'ai.adm.col_n', value: CALLS },
    st: { type: 'enum', label: 'ai.adm.col_st', value: state, display: label(state) },
  };
}

const NATURAL = [c.createdAt, c.id];

const from =
  (tx: Tx): ListFrom =>
  (f) =>
    tx.select(f).from(c).leftJoin(orgs, eq(orgs.id, c.orgId)).$dynamic();

export interface AiAdminListContext {
  t: ListTexts;
  platformOn: boolean;
}

export async function listAiAdminConnections(
  tx: Tx,
  query: ListQuery,
  { t, platformOn }: AiAdminListContext,
): Promise<ListPageResult<AiAdminConnectionRow>> {
  return selectListPage({
    query,
    columns: columns(t, platformOn),
    natural: NATURAL,
    defaultSort: { key: 'last', dir: 'desc' },
    scope: undefined,
    select: ({ window, where, orderBy, limit, offset }) =>
      tx
        .select({
          id: c.id,
          orgId: c.orgId,
          orgName: ORG_NAME(t('ai.adm.platform')),
          person: PERSON,
          name: c.name,
          createdAt: c.createdAt,
          lastAt: c.lastAt,
          calls: CALLS,
          state: stateOf(platformOn),
          ...window,
        })
        .from(c)
        .leftJoin(orgs, eq(orgs.id, c.orgId))
        .$dynamic()
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset),
    from: from(tx),
  });
}

export function listAiAdminConnectionValues(
  tx: Tx,
  key: string,
  { t, platformOn }: AiAdminListContext,
  q?: string,
) {
  return selectListValues({
    columns: columns(t, platformOn),
    key,
    scope: undefined,
    from: from(tx),
    q,
  });
}

export function exportAiAdminConnections(
  tx: Tx,
  query: ListQuery,
  keys: readonly string[],
  { t, platformOn }: AiAdminListContext,
) {
  return selectListExport({
    query,
    columns: columns(t, platformOn),
    keys,
    natural: NATURAL,
    defaultSort: { key: 'last', dir: 'desc' },
    scope: undefined,
    from: from(tx),
  });
}

/** Плашки вкладки «Подключения» и «Мой Claude»: действующие, организации с ИИ, обращения с `since`. */
export async function aiAdminSummary(tx: Tx, userId: string, since: Date) {
  const [conns] = await tx
    .select({ live: count(), orgs: countDistinct(c.orgId) })
    .from(c)
    .where(live);
  const [calls] = await tx
    .select({
      all: count(),
      refused: sql<number>`(count(*) filter (where ${aiLog.result} = 'refused'))::integer`,
    })
    .from(aiLog)
    .where(gte(aiLog.at, since));
  const mine = await tx
    .select({ id: c.id, name: c.name, createdAt: c.createdAt, lastAt: c.lastAt })
    .from(c)
    .where(and(live, isNull(c.orgId), eq(c.userId, userId)))
    .orderBy(c.createdAt);
  return {
    live: conns?.live ?? 0,
    orgs: conns?.orgs ?? 0,
    callsToday: calls?.all ?? 0,
    refusedToday: calls?.refused ?? 0,
    mine,
  };
}

export interface AiPlatformPatch {
  enabled?: boolean;
  access?: AiAdminAccess;
  fast?: boolean;
  chat?: boolean;
}

/**
 * Сохранить настройку ИИ платформы: `patchOf` получает нынешнюю запись под блокировкой и отвечает, что
 * меняется, со строками истории. Устаревшая `version` — «запись изменена другим пользователем».
 */
export async function updateAiPlatform(
  tx: Tx,
  version: number,
  patchOf: (now: { enabled: boolean; access: AiAdminAccess; fast: boolean; chat: boolean }) => {
    patch: AiPlatformPatch;
    changes: HistoryChange[];
  },
): Promise<void> {
  const [row] = await tx.select().from(aiPlatform).where(eq(aiPlatform.id, 1)).for('update');
  if (!row || row.version !== version) {
    throw new RecordChangedError('ai_platform', '1', row?.version ?? 0);
  }
  const { patch, changes } = patchOf(row);
  if (!changes.length) return;
  await tx
    .update(aiPlatform)
    .set({
      ...patch,
      updatedBy: sql`app.current_user_id()` as unknown as string,
      updatedAt: sql`now()` as unknown as Date,
      version: version + 1,
    })
    .where(eq(aiPlatform.id, 1));
  await writePlatformHistory(tx, {
    entity: 'ai_platform',
    entityId: '1',
    action: 'update',
    changes,
  });
}

/** Подключения администраторов с `since` — для строк колокольчика Админки. */
export function adminAiConnectionsSince(tx: Tx, since: Date) {
  return tx
    .select({ id: c.id, name: c.name, createdAt: c.createdAt })
    .from(c)
    .where(and(isNull(c.orgId), gte(c.createdAt, since)));
}

/**
 * Действие администратора внутри уже открытой транзакции от имени администратора, но в контексте организации:
 * «Принять» ответ на запрос пишет в ленту организации и в журнал ИИ одной транзакцией. Организация — только из
 * `adminRequestOrg`; после действия контекст снова без организации, при отказе его вернёт точка сохранения.
 */
export async function adminInOrg<T>(tx: Tx, orgId: string, fn: () => Promise<T>): Promise<T> {
  await tx.execute(sql`select set_config('app.org_id', ${orgId}, true)`);
  const result = await fn();
  await tx.execute(sql`select set_config('app.org_id', '', true)`);
  return result;
}

export interface AiOrgRow {
  id: string;
  name: string;
  active: boolean;
  contractors: number;
  /** Последний вход любого сотрудника; null — не входил никто. */
  lastLoginAt: Date | null;
  actions: number;
  submitted: number;
}

/**
 * Организации для ИИ администратора (прототип `AIA_TOOLS.orgs`): дольше всех не заходившие сверху. «Активность»
 * Админки считает вход только внутри периода, а вопрос «кто давно не заходил» — про последний вход вообще.
 * Не администратору оба представления и функция отвечают пусто.
 */
export async function listAiOrgs(
  tx: Tx,
  p: { q?: string | undefined; limit: number; offset: number; from: string; to: string },
): Promise<{ total: number; items: AiOrgRow[] }> {
  const last = tx
    .select({
      orgId: adminUsers.orgId,
      at: sql<Date | null>`max(${adminUsers.lastLoginAt})`.mapWith(adminUsers.lastLoginAt).as('at'),
    })
    .from(adminUsers)
    .groupBy(adminUsers.orgId)
    .as('last');
  const where = p.q
    ? sql`strpos(lower(${orgs.name}), lower(${p.q})) > 0 or strpos(coalesce(${orgs.inn}, ''), ${p.q}) > 0`
    : undefined;
  const [all] = await tx.select({ n: count() }).from(orgs).where(where);
  const rows = await tx
    .select({
      id: orgs.id,
      name: orgs.name,
      status: orgs.status,
      contractors: orgs.contractors,
      lastLoginAt: last.at,
      actions: sql<number>`coalesce(a.actions, 0)`,
      submitted: sql<number>`coalesce(a.submitted, 0)`,
    })
    .from(orgs)
    .leftJoin(last, eq(last.orgId, orgs.id))
    .leftJoin(
      sql`app.admin_org_activity(${p.from}::date, ${p.to}::date) a`,
      sql`a.org_id = ${orgs.id}`,
    )
    .where(where)
    .orderBy(sql`${last.at} asc nulls first`, orgs.createdAt, orgs.id)
    .limit(p.limit)
    .offset(p.offset);
  return {
    total: all!.n,
    items: rows.map(({ status, ...r }) => ({ ...r, active: status === 'active' })),
  };
}

export interface AiUserRow {
  id: string;
  orgId: string;
  fullName: string;
  login: string;
  orgName: string;
  role: string;
  lastLoginAt: Date | null;
  telegram: boolean;
  status: AccountStatus;
}
/** Отбор учётных записей: все, без Telegram, заблокированные. */
export const AI_USER_FILTERS = ['all', 'no_telegram', 'blocked'] as const;
export type AiUserFilter = (typeof AI_USER_FILTERS)[number];

/** Учётные записи сотрудников для ИИ администратора (версия 224, П6; прототип `AIA_TOOLS.users`). */
export async function listAiUsers(
  tx: Tx,
  p: {
    q?: string | undefined;
    orgId?: string | undefined;
    filter: AiUserFilter;
    limit: number;
    offset: number;
  },
): Promise<{ total: number; items: AiUserRow[] }> {
  const u = adminUsers;
  const linked = sql<boolean>`exists (select 1 from app.admin_users_telegram() l where l.user_id = ${u.id})`;
  const closed = sql`(${u.blocked} or not ${u.employeeActive})`;
  const where = and(
    isNotNull(u.orgId),
    p.orgId ? eq(u.orgId, p.orgId) : undefined,
    p.filter === 'no_telegram' ? sql`not ${linked}` : undefined,
    p.filter === 'blocked' ? closed : undefined,
    p.q
      ? sql`strpos(lower(concat_ws(' ', ${u.fullName}, ${u.login}, ${u.orgName})), lower(${p.q})) > 0`
      : undefined,
  );
  const [all] = await tx.select({ n: count() }).from(u).where(where);
  const rows = await tx
    .select({
      id: u.id,
      orgId: u.orgId,
      fullName: u.fullName,
      login: u.login,
      orgName: u.orgName,
      role: u.roleName,
      lastLoginAt: u.lastLoginAt,
      telegram: linked,
      blocked: u.blocked,
      employeeActive: u.employeeActive,
    })
    .from(u)
    .where(where)
    .orderBy(u.orgName, u.fullName, u.id)
    .limit(p.limit)
    .offset(p.offset);
  return {
    total: all!.n,
    items: rows.map(({ blocked, employeeActive, ...r }) => ({
      ...r,
      // Без организации — только администраторы платформы, их отбор выше не берёт.
      orgId: r.orgId!,
      fullName: r.fullName ?? '',
      orgName: r.orgName ?? '',
      role: r.role ?? '',
      status: accountStatus({ blocked, employeeActive }),
    })),
  };
}

/** Телефон и имя в Telegram, как в карточке учётной записи. */
export interface AiContact {
  phone: string | null;
  telegram: string | null;
}

const contactFields = {
  userId: employees.userId,
  phone: employees.phone,
  username: telegramLinks.username,
  firstName: telegramLinks.firstName,
  linked: telegramLinks.userId,
};
type ContactRow = {
  phone: string | null;
  username: string | null;
  firstName: string | null;
  linked: string | null;
};
const contactOf = (r: ContactRow, codes: Parameters<typeof formatPhone>[1]): AiContact => ({
  phone: r.phone ? formatPhone(r.phone, codes) : null,
  // «@имя · имя в Telegram», как в карточке учётной записи.
  telegram: r.linked
    ? [r.username && `@${r.username}`, r.firstName].filter(Boolean).join(' · ')
    : null,
});

/**
 * Телефоны и имена в Telegram показанной страницы учётных записей (версия 226, решение заказчика 27.12.2026).
 * Сотрудников чужих организаций администратор без организации не видит, поэтому — по организациям, каждая в
 * своём контексте: у страницы их не больше, чем строк.
 */
export async function aiUserContacts(
  tx: Tx,
  users: readonly { id: string; orgId: string }[],
): Promise<Map<string, AiContact>> {
  const codes = await phoneCodes(tx);
  const out = new Map<string, AiContact>();
  for (const orgId of new Set(users.map((u) => u.orgId))) {
    const ids = users.filter((u) => u.orgId === orgId).map((u) => u.id);
    const rows = await adminInOrg(tx, orgId, () =>
      tx
        .select(contactFields)
        .from(employees)
        .leftJoin(telegramLinks, eq(telegramLinks.userId, employees.userId))
        .where(inArray(employees.userId, ids)),
    );
    for (const r of rows) if (r.userId) out.set(r.userId, contactOf(r, codes));
  }
  return out;
}

/** Автор запроса пользователя: ФИО, роль, телефон и имя в Telegram (версия 226); сотрудника нет — `null`. */
export async function aiRequestAuthor(
  tx: Tx,
  q: { id: string; orgId: string },
): Promise<(AiContact & { fullName: string; role: string }) | null> {
  const codes = await phoneCodes(tx);
  const [row] = await adminInOrg(tx, q.orgId, () =>
    tx
      .select({ ...contactFields, fullName: employees.fullName, role: roles.name })
      .from(dictChangeRequests)
      .innerJoin(employees, eq(employees.userId, dictChangeRequests.createdBy))
      .innerJoin(roles, eq(roles.id, employees.roleId))
      .leftJoin(telegramLinks, eq(telegramLinks.userId, employees.userId))
      .where(eq(dictChangeRequests.id, q.id)),
  );
  return row ? { ...contactOf(row, codes), fullName: row.fullName, role: row.role } : null;
}

/** Подходящих имён в ответе «кого вы имели в виду». */
const NAMED = 10;

/** Контрагенты организации по части названия или ИНН — для параметра отчёта «Витрины» (версия 226). */
export function aiContractorsNamed(
  tx: Tx,
  orgId: string,
  text: string,
): Promise<{ id: string; name: string }[]> {
  return adminInOrg(tx, orgId, () =>
    tx
      .select({ id: contractors.id, name: contractors.name })
      .from(contractors)
      .where(
        sql`strpos(lower(${contractors.name}), lower(${text})) > 0 or ${contractors.inn} = ${text}`,
      )
      .orderBy(contractors.name, contractors.id)
      .limit(NAMED),
  );
}

/** Сотрудники организации по части ФИО (версия 226). */
export function aiEmployeesNamed(
  tx: Tx,
  orgId: string,
  text: string,
): Promise<{ id: string; name: string }[]> {
  return adminInOrg(tx, orgId, () =>
    tx
      .select({ id: employees.id, name: employees.fullName })
      .from(employees)
      .where(sql`strpos(lower(${employees.fullName}), lower(${text})) > 0`)
      .orderBy(employees.fullName, employees.id)
      .limit(NAMED),
  );
}

/** Название организации; `null` — такой нет. */
export async function aiOrgName(tx: Tx, id: string): Promise<string | null> {
  const [row] = await tx.select({ name: orgs.name }).from(orgs).where(eq(orgs.id, id));
  return row?.name ?? null;
}

export interface AiReportMonth {
  month: string;
  total: number;
  done: number;
  overdue: number;
  noSum: number;
}

/** Отчёты по месяцам срока, новые сверху (прототип `AIA_TOOLS.repm`); `orgId` пусто — все организации. */
export async function aiReportMonths(
  tx: Tx,
  p: { orgId: string | null; from: string; to: string; today: string },
): Promise<AiReportMonth[]> {
  const rows = await tx.execute<{
    month: string;
    total: number;
    done: number;
    overdue: number;
    no_sum: number;
  }>(
    sql`select to_char(m.month, 'YYYY-MM') as month, m.total, m.done, m.overdue, m.no_sum
      from app.admin_report_months(${p.orgId}::uuid, ${p.from}::date, ${p.to}::date, ${p.today}::date) m`,
  );
  return [...rows].map(({ no_sum, ...r }) => ({ ...r, noSum: no_sum }));
}

/**
 * Сколько рассылок отправлено через ИИ с начала суток всеми администраторами (версия 224, П6): предложения видит
 * только их автор, поэтому считаются решения в журнале. Блокировка до конца транзакции — две одновременные
 * отправки не проскочат мимо предела.
 */
export async function aiCastsSince(
  tx: Tx,
  from: Date,
  { lock = false }: { lock?: boolean } = {},
): Promise<number> {
  if (lock) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('ai_cast_day', 0))`);
  }
  const [row] = await tx
    .select({ n: count() })
    .from(aiLog)
    .where(
      and(
        isNull(aiLog.orgId),
        eq(aiLog.section, 'cast'),
        inArray(aiLog.result, ['accepted', 'accepted_chat']),
        gte(aiLog.at, from),
      ),
    );
  return row!.n;
}
