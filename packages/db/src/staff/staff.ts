import {
  auditActorName,
  formatPhone,
  isPermissionId,
  normalizeScopes,
  PERMISSION_IDS,
  SCOPE_GROUPS,
  type ListQuery,
  OPEN_REPORT_STATUSES,
  type IsoDate,
  type PermissionId,
  type RoleRights,
  type Scope,
  type ScopeGroupId,
} from '@buhuchet/domain';
import { and, asc, count, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db, Tx } from '../client';
import { markSessionEnd } from '../auth/auth';
import { employeeBalance } from '../finance/finance-journal';
import { writeHistory } from '../history';
import { dateLiteral, textLiteral } from '../sql-text';
import {
  auditActorValue,
  selectListExport,
  selectListPage,
  selectListValues,
  type ExportCell,
  type ListColumns,
  type ListFrom,
  type ListPageResult,
  type ListTexts,
  type ListWindowFields,
} from '../list';
import {
  contractors,
  countryPhoneCodes,
  employees,
  reports,
  rolePermissions,
  roleScopes,
  roles,
  sessions,
  tasks,
  telegramLinks,
  users,
} from '../schema';

/**
 * Модуль «Сотрудники»: сотрудники организации из контекста `withOrgContext` (RLS) вместе с учётной
 * записью, ролью и привязкой Telegram. Хеш пароля отсюда не читается.
 */

/** «Создал» и «Изменил»: момент и имя (null — система). */
export interface AuditRecord {
  createdAt: Date;
  createdBy: string | null;
  updatedAt: Date;
  updatedBy: string | null;
}

export interface EmployeeRecord {
  id: string;
  userId: string;
  fullName: string;
  shortName: string;
  login: string;
  phone: string | null;
  /** Телефон для показа по маске справочника «Коды телефонов»: «+996 555 100 200». */
  phoneText: string | null;
  role: { id: string; name: string; isOwner: boolean };
  active: boolean;
  telegram: {
    username: string | null;
    firstName: string | null;
    linkedAt: Date;
    /** Бот остановлен (П15, аудит Н-46). */
    stopped: boolean;
  } | null;
  lastLoginAt: Date | null;
  /** «Баланс счёта» в списке (задача 2.22); null — столбца нет или это не список. */
  balance: number | null;
  audit: AuditRecord;
  version: number;
  /** Уровень знаний в списке — только у того, кто видит уровни сотрудников; иначе null. */
  kb: { level: number; name: string; pct: number; of: number } | null;
  /** Нагрузка в списке (Н-97; доработки 20.12.2026, П5 — задач открыто, сдано в этом месяце); null — не список. */
  stats: { cps: number; overdue: number; open: number; tasks: number; done: number } | null;
  /**
   * Фото профиля (доработки 20.12.2026, П6): метка версии для адреса картинки (меняется с новым фото);
   * null — фото нет.
   */
  photo: string | null;
}

/**
 * Нагрузка сотрудника для столбцов «Контрагентов», «Просрочено», «Несданных» (аудит 06.12, Н-97;
 * прототип modules/staff.js `empStats`): по всей организации (её отсекает RLS) — у сотрудников нет
 * области «Свои», и прототип считает так же; отчёты — без прежних версий уточнённых.
 */
function employeeStatsSql(today: IsoDate) {
  const own = sql`${reports.orgId} = ${employees.orgId} and ${reports.responsibleEmployeeId} = ${employees.id} and not ${reports.superseded}`;
  const open = sql`${reports.status} in (${sql.join([...OPEN_REPORT_STATUSES].map(textLiteral), sql`, `)})`;
  // Просрочена сдача — как `overdueOf` списка отчётов (прототип derive: `r.overdue`): со сдачей, срок
  // прошёл, контрагент не приостановлен.
  const overdue = sql`${contractors.serviceStatus} <> 'paused' and ${reports.act} <> 'pay' and ${open} and ${reports.dueDate} < ${dateLiteral(today)}`;
  return {
    cps: sql<number>`(select count(*)::int from ${contractors} where ${contractors.orgId} = ${employees.orgId} and ${contractors.responsibleEmployeeId} = ${employees.id} and ${contractors.serviceStatus} <> 'archived')`,
    overdue: sql<number>`(select count(*)::int from ${reports} inner join ${contractors} on ${contractors.id} = ${reports.contractorId} and ${contractors.orgId} = ${reports.orgId} where ${own} and ${overdue})`,
    open: sql<number>`(select count(*)::int from ${reports} where ${own} and ${open})`,
    // Доработки 20.12.2026, П5 (прототип v214 `empStats().tasks`, столбец `done`): открытые задачи, где он
    // исполнитель; отчёты, отмеченные «Сдан» в этом месяце им (без отметки сотрудника — ответственным).
    tasks: sql<number>`(select count(*)::int from ${tasks} where ${tasks.orgId} = ${employees.orgId} and ${tasks.executorEmployeeId} = ${employees.id} and ${tasks.status} in ('todo', 'in_progress', 'rework'))`,
    done: sql<number>`(select count(*)::int from ${reports} where ${reports.orgId} = ${employees.orgId} and not ${reports.superseded} and (${reports.submittedBy} = ${employees.userId} or (${reports.submittedBy} is null and ${reports.responsibleEmployeeId} = ${employees.id})) and ${reports.submittedOn} >= ${dateLiteral(`${today.slice(0, 7)}-01`)} and ${reports.submittedOn} < (${dateLiteral(`${today.slice(0, 7)}-01`)} + interval '1 month')::date)`,
  };
}

/**
 * Уровни знаний сотрудников для столбца «Уровень знаний» списка (прототип modules/staff.js, столбец
 * `kb`): их считает «База знаний» (`kbTeam`), сюда они приходят одним параметром запроса.
 */
/**
 * «Баланс счёта» в списке сотрудников (задача 2.22; прототип renderStaff, столбец `bal`): виден тому, кто
 * видит вкладку «Счёт»; `scope` — деньги только контрагентов его области «Финансовых операций».
 */
export interface EmployeeBalanceView {
  scope: SQL | undefined;
}

export interface EmployeeKbLevels {
  rows: readonly { employeeId: string; level: number; name: string; pct: number }[];
  /** Уровней всего: «Уровень знаний N из M». */
  of: number;
}

/** Уровни знаний как таблица запроса `kb`; без них — пустая (столбца в списке нет). */
function kbSource(kb: EmployeeKbLevels | undefined): SQL {
  const rows = (kb?.rows ?? []).map((r) => ({
    employee_id: r.employeeId,
    level: r.level,
    name: r.name,
    pct: r.pct,
  }));
  return sql`jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as kb(employee_id uuid, level integer, name text, pct integer)`;
}

const KB_ON = sql`"kb"."employee_id" = ${employees.id}`;

const creator = alias(employees, 'creator');
const updater = alias(employees, 'updater');

const employeeFields = {
  id: employees.id,
  userId: employees.userId,
  fullName: employees.fullName,
  shortName: employees.shortName,
  login: users.login,
  phone: employees.phone,
  roleId: roles.id,
  roleName: roles.name,
  roleIsOwner: roles.isOwner,
  active: employees.active,
  tgUsername: telegramLinks.username,
  tgFirstName: telegramLinks.firstName,
  tgLinkedAt: telegramLinks.linkedAt,
  tgStoppedAt: telegramLinks.botStoppedAt,
  lastLoginAt: users.lastLoginAt,
  createdAt: employees.createdAt,
  createdBy: employees.createdBy,
  createdByName: creator.shortName,
  updatedAt: employees.updatedAt,
  updatedBy: employees.updatedBy,
  updatedByName: updater.shortName,
  version: employees.version,
  photo: sql<
    string | null
  >`case when ${employees.photoKey} is null then null else left(md5(${employees.photoKey}), 12) end`,
};

/** Сотрудники с учётной записью, ролью, Telegram и именами «Создал» и «Изменил». */
function selectEmployees(tx: Tx) {
  return tx
    .select(employeeFields)
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .innerJoin(roles, eq(roles.id, employees.roleId))
    .leftJoin(telegramLinks, eq(telegramLinks.userId, employees.userId))
    .leftJoin(creator, eq(creator.userId, employees.createdBy))
    .leftJoin(updater, eq(updater.userId, employees.updatedBy));
}

/** То же для страницы списка — с числом записей, итогами и группами (`selectListPage`). */
function selectEmployeePage(
  tx: Tx,
  window: ListWindowFields,
  kb: EmployeeKbLevels | undefined,
  balance: EmployeeBalanceView | undefined,
  today: IsoDate | undefined,
) {
  const stats = today && employeeStatsSql(today);
  return tx
    .select({
      ...employeeFields,
      kbLevel: sql<number | null>`"kb"."level"`,
      kbName: sql<string | null>`"kb"."name"`,
      kbPct: sql<number | null>`"kb"."pct"`,
      balance: balance ? employeeBalance(balance.scope) : sql<number | null>`null::bigint`,
      statCps: stats ? stats.cps : sql<number | null>`null::int`,
      statOverdue: stats ? stats.overdue : sql<number | null>`null::int`,
      statOpen: stats ? stats.open : sql<number | null>`null::int`,
      statTasks: stats ? stats.tasks : sql<number | null>`null::int`,
      statDone: stats ? stats.done : sql<number | null>`null::int`,
      ...window,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .innerJoin(roles, eq(roles.id, employees.roleId))
    .leftJoin(telegramLinks, eq(telegramLinks.userId, employees.userId))
    .leftJoin(creator, eq(creator.userId, employees.createdBy))
    .leftJoin(updater, eq(updater.userId, employees.updatedBy))
    .leftJoin(kbSource(kb), KB_ON);
}

/** Те же таблицы с любыми полями — для групп, значений фильтра и выгрузки (`ListFrom`). */
function employeeListFrom(tx: Tx, kb: EmployeeKbLevels | undefined): ListFrom {
  return (fields) =>
    tx
      .select(fields)
      .from(employees)
      .innerJoin(users, eq(users.id, employees.userId))
      .innerJoin(roles, eq(roles.id, employees.roleId))
      .leftJoin(telegramLinks, eq(telegramLinks.userId, employees.userId))
      .leftJoin(creator, eq(creator.userId, employees.createdBy))
      .leftJoin(updater, eq(updater.userId, employees.updatedBy))
      .leftJoin(kbSource(kb), KB_ON)
      .$dynamic();
}

type EmployeeRow = Awaited<ReturnType<typeof selectEmployees>>[number];

type PhoneCodes = Awaited<ReturnType<typeof phoneCodes>>;

type KbFields = {
  kbLevel?: number | null;
  kbName?: string | null;
  kbPct?: number | null;
  balance?: number | string | null;
  statCps?: number | null;
  statOverdue?: number | null;
  statOpen?: number | null;
  statTasks?: number | null;
  statDone?: number | null;
};

function toEmployee(r: EmployeeRow & KbFields, codes: PhoneCodes, kbOf = 0): EmployeeRecord {
  return {
    id: r.id,
    userId: r.userId,
    fullName: r.fullName,
    shortName: r.shortName,
    login: r.login,
    phone: r.phone,
    phoneText: r.phone && formatPhone(r.phone, codes),
    role: { id: r.roleId, name: r.roleName, isOwner: r.roleIsOwner },
    active: r.active,
    telegram: r.tgLinkedAt
      ? {
          username: r.tgUsername,
          firstName: r.tgFirstName,
          linkedAt: r.tgLinkedAt,
          stopped: r.tgStoppedAt !== null,
        }
      : null,
    lastLoginAt: r.lastLoginAt,
    balance: r.balance === null || r.balance === undefined ? null : Number(r.balance),
    audit: {
      createdAt: r.createdAt,
      createdBy: auditActorName(r.createdBy, r.createdByName),
      updatedAt: r.updatedAt,
      updatedBy: auditActorName(r.updatedBy, r.updatedByName),
    },
    version: r.version,
    kb:
      r.kbLevel !== null && r.kbLevel !== undefined && r.kbName !== null && r.kbName !== undefined
        ? { level: r.kbLevel, name: r.kbName, pct: r.kbPct ?? 0, of: kbOf }
        : null,
    stats:
      r.statCps === null || r.statCps === undefined
        ? null
        : {
            cps: r.statCps,
            overdue: r.statOverdue ?? 0,
            open: r.statOpen ?? 0,
            tasks: r.statTasks ?? 0,
            done: r.statDone ?? 0,
          },
    photo: r.photo ?? null,
  };
}

/**
 * Столбцы списка сотрудников на сервере (ТЗ «Сотрудники» → список; прототип modules/staff.js,
 * renderStaff): ключи — как у столбцов экрана. Роль фильтруется по номеру роли, а сортируется и
 * ищется по названию; статус и Telegram — коды `active`/`blocked`, `linked`/`none`, а сортируются и
 * ищутся как подписи на экране («Активен» выше «Заблокирован», «Не привязан» выше «Привязан»;
 * подписи — из словаря `t`). «Создал» и «Изменил» — как на экране; «Изменил» у записи без правок —
 * тот, кто создал. «Баланс счёта» — с `balance`; «Контрагентов», «Просрочено», «Несданных» — с `today`
 * (Н-97).
 */
const CREATED_BY = auditActorValue(employees.createdBy, creator.shortName);

export function employeeListColumns(
  t: ListTexts,
  kb?: EmployeeKbLevels,
  balance?: EmployeeBalanceView,
  today?: IsoDate,
): ListColumns {
  const stats = today && employeeStatsSql(today);
  return {
    ...(kb && {
      kb: {
        type: 'enum',
        label: 'staff.col.kb',
        value: sql`"kb"."name"`,
        // По номеру уровня (как группы и значения фильтра — по названию уровня).
        sort: { value: sql`"kb"."level"`, text: false },
      },
    }),
    fullName: { type: 'text', label: 'staff.col.full_name', value: employees.fullName },
    login: { type: 'text', label: 'staff.col.login', value: users.login },
    phone: { type: 'text', label: 'staff.col.phone', value: employees.phone, compact: true },
    role: {
      type: 'enum',
      label: 'staff.col.role',
      value: roles.id,
      display: roles.name,
      sort: { value: roles.name, text: true },
    },
    telegram: {
      type: 'enum',
      label: 'staff.col.telegram',
      // «Бот остановлен» (П15, аудит Н-46; прототип v196 staff.js) — третье значение столбца.
      value: sql`case when ${telegramLinks.linkedAt} is null then 'none' when ${telegramLinks.botStoppedAt} is not null then 'stopped' else 'linked' end`,
      display: sql`case when ${telegramLinks.linkedAt} is null then ${t('staff.telegram.none')} when ${telegramLinks.botStoppedAt} is not null then ${t('staff.telegram.stopped')} else ${t('staff.telegram.linked')} end`,
      sort: {
        value: sql`case when ${telegramLinks.linkedAt} is null then 0 when ${telegramLinks.botStoppedAt} is not null then 1 else 2 end`,
        text: false,
      },
    },
    ...(balance && {
      balance: {
        type: 'money',
        label: 'staff.col.balance',
        value: employeeBalance(balance.scope),
        total: true,
      },
    }),
    ...(stats && {
      cps: { type: 'int', label: 'staff.col.cps', value: stats.cps },
      overdue: { type: 'int', label: 'staff.col.overdue', value: stats.overdue },
      open: { type: 'int', label: 'staff.col.open', value: stats.open },
      // Доработки 20.12.2026, П5 (прототип v214 staff `tasks`, `done`).
      tasks: { type: 'int', label: 'staff.col.tasks', value: stats.tasks },
      done: { type: 'int', label: 'staff.col.done', value: stats.done },
    }),
    // Доработки 20.12.2026, П5 (прототип v214 staff `photo`): «Есть» / «Нет».
    photo: {
      type: 'enum',
      label: 'staff.col.photo',
      value: sql`case when ${employees.photoKey} is null then 'no' else 'yes' end`,
      display: sql`case when ${employees.photoKey} is null then ${t('staff.photo.no')} else ${t('staff.photo.yes')} end`,
    },
    lastLoginAt: { type: 'datetime', label: 'staff.col.last_login', value: users.lastLoginAt },
    active: {
      type: 'enum',
      label: 'staff.col.active',
      value: sql`case when ${employees.active} then 'active' else 'blocked' end`,
      display: sql`case when ${employees.active} then ${t('staff.active')} else ${t('staff.blocked')} end`,
      sort: { value: sql`case when ${employees.active} then 0 else 1 end`, text: false },
    },
    createdAt: { type: 'datetime', label: 'grid.col.created_at', value: employees.createdAt },
    updatedAt: { type: 'datetime', label: 'grid.col.updated_at', value: employees.updatedAt },
    createdBy: { type: 'enum', label: 'grid.col.created_by', value: CREATED_BY },
    updatedBy: {
      type: 'enum',
      label: 'grid.col.updated_by',
      value: sql`coalesce(${auditActorValue(employees.updatedBy, updater.shortName)}, ${CREATED_BY})`,
    },
  };
}

const EMPLOYEE_NATURAL = [employees.createdAt, employees.id];

/**
 * Страница списка сотрудников: сортировка, страница, фильтры, поиск и группы — на сервере, в ответе
 * только текущая страница; по умолчанию — от новых к старым по «Создано». Неизвестный столбец —
 * `ListQueryError`. `t` — тексты словаря для поиска по подписям статуса и Telegram.
 */
export async function listEmployeesPage(
  tx: Tx,
  query: ListQuery,
  t: ListTexts,
  kb?: EmployeeKbLevels,
  balance?: EmployeeBalanceView,
  today?: IsoDate,
): Promise<ListPageResult<EmployeeRecord>> {
  const page = await selectListPage({
    query,
    columns: employeeListColumns(t, kb, balance, today),
    natural: EMPLOYEE_NATURAL,
    // У сотрудников нет области «Свои»: список — вся организация (её отсекает RLS).
    scope: undefined,
    select: ({ window, where, orderBy, limit, offset }) =>
      selectEmployeePage(tx, window, kb, balance, today)
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset),
    from: employeeListFrom(tx, kb),
  });
  const codes = await phoneCodes(tx);
  return { ...page, rows: page.rows.map((r) => toEmployee(r, codes, kb?.of)) };
}

/**
 * Счётчики вкладок модуля «Сотрудники» (прототип staffTabs): активных сотрудников и ролей
 * организации (её отсекает RLS).
 */
export async function staffTabCounts(tx: Tx): Promise<{ active: number; roles: number }> {
  const [active] = await tx
    .select({ n: count() })
    .from(employees)
    .where(eq(employees.active, true));
  const [all] = await tx.select({ n: count() }).from(roles);
  return { active: Number(active?.n ?? 0), roles: Number(all?.n ?? 0) };
}

/**
 * Значения столбца списка сотрудников для фильтра-галочек (роль — названия ролей, статус — подписи);
 * `q` — «Найти значение» по всем значениям столбца.
 */
export function listEmployeeValues(
  tx: Tx,
  key: string,
  t: ListTexts,
  q?: string,
  kb?: EmployeeKbLevels,
  balance?: EmployeeBalanceView,
  today?: IsoDate,
) {
  return selectListValues({
    columns: employeeListColumns(t, kb, balance, today),
    key,
    scope: undefined,
    from: employeeListFrom(tx, kb),
    q,
  });
}

/**
 * Сотрудники для выгрузки в Excel: все под поиском и фильтрами, столбцы `keys` по порядку экрана;
 * телефон — по маске справочника, как на экране.
 */
export async function exportEmployees(
  tx: Tx,
  query: ListQuery,
  keys: readonly string[],
  t: ListTexts,
  kb?: EmployeeKbLevels,
  balance?: EmployeeBalanceView,
  today?: IsoDate,
) {
  const result = await selectListExport({
    query,
    columns: employeeListColumns(t, kb, balance, today),
    keys,
    natural: EMPLOYEE_NATURAL,
    scope: undefined,
    from: employeeListFrom(tx, kb),
  });
  const phone = keys.indexOf('phone');
  if (phone < 0) return result;
  const codes = await phoneCodes(tx);
  const rows = result.rows.map((row): ExportCell[] =>
    row.map((cell, i) =>
      i === phone && typeof cell === 'string' ? formatPhone(cell, codes) : cell,
    ),
  );
  return { ...result, rows };
}

/** Карточка сотрудника; null — нет такого в организации. */
export async function getEmployee(tx: Tx, id: string): Promise<EmployeeRecord | null> {
  const [row] = await selectEmployees(tx).where(eq(employees.id, id));
  return row ? toEmployee(row, await phoneCodes(tx)) : null;
}

/** Заблокировать запись сотрудника до конца транзакции, перед проверкой правил и правкой. */
export async function lockEmployee(tx: Tx, id: string): Promise<boolean> {
  const rows = await tx
    .select({ id: employees.id })
    .from(employees)
    .where(eq(employees.id, id))
    .for('update');
  return rows.length > 0;
}

/**
 * Чьё это отображаемое имя: ФИО активного сотрудника организации с тем же именем без учёта регистра
 * (решение заказчика 06.11.2026, прототип v74 shortErr), кроме `exceptId`; null — имя свободно.
 */
export async function displayNameOwner(
  tx: Tx,
  name: string,
  exceptId: string | null,
): Promise<string | null> {
  const [row] = await tx
    .select({ fullName: employees.fullName })
    .from(employees)
    .where(
      and(
        eq(employees.active, true),
        sql`lower(btrim(${employees.shortName})) = lower(btrim(${name}))`,
        exceptId ? ne(employees.id, exceptId) : undefined,
      ),
    )
    .orderBy(asc(employees.fullName))
    .limit(1);
  return row?.fullName ?? null;
}

/** Роль организации, её права и область (у роли владельца права не перечисляются, область — «Все»). */
export interface RoleAccess {
  id: string;
  name: string;
  isOwner: boolean;
  permissions: PermissionId[];
  scopes: Record<ScopeGroupId, Scope>;
}

/**
 * Роль с правами и областью для решения о сотруднике; null — нет такой роли в организации. Строка
 * роли блокируется на чтение до конца транзакции (FOR SHARE): правка роли (`lockRole`, FOR UPDATE)
 * дождётся решения, а решение — уже сохранённой правки, и права читаются отдельным запросом после
 * блокировки, то есть свежие.
 */
export async function roleAccess(tx: Tx, roleId: string): Promise<RoleAccess | null> {
  const [role] = await tx
    .select({ id: roles.id, name: roles.name, isOwner: roles.isOwner })
    .from(roles)
    .where(eq(roles.id, roleId))
    .for('share');
  if (!role) return null;
  if (role.isOwner) {
    const all = normalizeScopes(Object.fromEntries(SCOPE_GROUPS.map((g) => [g, 'all'])));
    return { ...role, permissions: [], scopes: all };
  }
  return {
    ...role,
    permissions: await rolePermissionIds(tx, roleId),
    scopes: await roleScopeMap(tx, roleId),
  };
}

/** Область групп роли, как сохранена; недостающие группы — «Свои». */
export async function roleScopeMap(tx: Tx, roleId: string): Promise<Record<ScopeGroupId, Scope>> {
  const rows = await tx
    .select({ group: roleScopes.permGroup, scope: roleScopes.scope })
    .from(roleScopes)
    .where(eq(roleScopes.roleId, roleId));
  return normalizeScopes(Object.fromEntries(rows.map((r) => [r.group, r.scope])));
}

/** Права роли в порядке каталога. */
export async function rolePermissionIds(tx: Tx, roleId: string): Promise<PermissionId[]> {
  const rows = await tx
    .select({ id: rolePermissions.permissionId })
    .from(rolePermissions)
    .where(eq(rolePermissions.roleId, roleId));
  const ids = new Set(rows.map((r) => r.id).filter(isPermissionId));
  return PERMISSION_IDS.filter((p) => ids.has(p));
}

/**
 * Права и область нескольких ролей сразу — для признаков строк списков (какие роли только для чтения,
 * каких сотрудников можно вести). Без блокировки: решение при самом действии принимает `roleAccess`.
 * У роли владельца права не перечисляются, область — «Все»; роли не из организации в ответ не попадают.
 */
export async function roleRightsMap(
  tx: Tx,
  roleIds: Iterable<string>,
): Promise<Map<string, RoleRights>> {
  const ids = [...new Set(roleIds)];
  const result = new Map<string, RoleRights>();
  if (ids.length === 0) return result;
  const found = await tx
    .select({ id: roles.id, isOwner: roles.isOwner })
    .from(roles)
    .where(inArray(roles.id, ids));
  const perms = await tx
    .select({ roleId: rolePermissions.roleId, id: rolePermissions.permissionId })
    .from(rolePermissions)
    .where(inArray(rolePermissions.roleId, ids));
  const scopes = await tx
    .select({ roleId: roleScopes.roleId, group: roleScopes.permGroup, scope: roleScopes.scope })
    .from(roleScopes)
    .where(inArray(roleScopes.roleId, ids));
  const all = normalizeScopes(Object.fromEntries(SCOPE_GROUPS.map((g) => [g, 'all'])));
  for (const role of found) {
    if (role.isOwner) {
      result.set(role.id, { isOwner: true, permissions: [], scopes: all });
      continue;
    }
    const own = new Set(perms.filter((p) => p.roleId === role.id).map((p) => p.id));
    result.set(role.id, {
      isOwner: false,
      permissions: PERMISSION_IDS.filter((p) => own.has(p)),
      scopes: normalizeScopes(
        Object.fromEntries(
          scopes.filter((r) => r.roleId === role.id).map((r) => [r.group, r.scope]),
        ),
      ),
    });
  }
  return result;
}

export interface NewEmployee {
  fullName: string;
  shortName: string;
  /** Уже после normalizeLogin. */
  login: string;
  /** Хеш временного пароля: при первом входе его нужно сменить. */
  passwordHash: string;
  phone: string | null;
  role: { id: string; name: string };
}

/**
 * Новый сотрудник организации из контекста: учётная запись с временным паролем и сотрудник с ролью,
 * обе записи — в историю. Занятый на платформе логин — ошибка уникальности `users_login_unique`
 * (`uniqueViolation`), транзакция откатывается.
 */
export async function createEmployee(tx: Tx, input: NewEmployee): Promise<string> {
  const [user] = await tx
    .insert(users)
    .values({
      orgId: sql`app.current_org_id()`,
      login: input.login,
      passwordHash: input.passwordHash,
      mustChangePassword: true,
    })
    .returning({ id: users.id });
  const [employee] = await tx
    .insert(employees)
    .values({
      orgId: sql`app.current_org_id()`,
      userId: user!.id,
      fullName: input.fullName,
      shortName: input.shortName,
      phone: input.phone,
      roleId: input.role.id,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .returning({ id: employees.id });
  await writeHistory(
    tx,
    {
      entity: 'user',
      entityId: user!.id,
      action: 'create',
      changes: [{ field: 'login', to: input.login }],
    },
    {
      entity: 'employee',
      entityId: employee!.id,
      action: 'create',
      changes: [
        { field: 'fullName', to: input.fullName },
        { field: 'phone', to: input.phone },
        { field: 'roleId', to: input.role.id },
        { field: 'roleName', to: input.role.name },
      ],
    },
  );
  return employee!.id;
}

/**
 * Заблокированный сотрудник: все его сеансы закрываются сразу. `reason` — подпись в журнале сеансов
 * (`admin` — «Завершить все сеансы» в карточке пользователя Админки). Возвращает, сколько сеансов
 * ещё действовало.
 */
export async function endUserSessions(
  tx: Tx,
  userId: string,
  reason: 'blocked' | 'admin' | 'owner_changed' = 'blocked',
): Promise<number> {
  await markSessionEnd(tx, reason);
  const ended = await tx
    .delete(sessions)
    .where(eq(sessions.userId, userId))
    .returning({ open: sql<boolean>`${sessions.expiresAt} > now()` });
  return ended.filter((s) => s.open).length;
}

/** Строка справочника «Коды телефонов» для поля ввода телефона. */
export interface PhoneCodeRecord {
  /** Страна: KG, KZ… */
  cc: string;
  flag: string;
  name: string;
  code: string;
  mask: string;
  /** Выключенный код в поле ввода не предлагается, но номер с ним по-прежнему читается. */
  active: boolean;
}

/** Справочник платформы «Коды стран телефонов» (таблица phone_codes) по порядку справочника. */
export async function phoneCodeList(db: Db | Tx): Promise<PhoneCodeRecord[]> {
  return db
    .select({
      cc: countryPhoneCodes.code,
      flag: countryPhoneCodes.flag,
      name: countryPhoneCodes.name,
      code: countryPhoneCodes.dialCode,
      mask: countryPhoneCodes.mask,
      active: countryPhoneCodes.active,
    })
    .from(countryPhoneCodes)
    .orderBy(asc(countryPhoneCodes.sortOrder), asc(countryPhoneCodes.code));
}

/** Справочник платформы «Коды стран телефонов»: код страны и маска номера. */
export async function phoneCodes(db: Db | Tx): Promise<{ code: string; mask: string }[]> {
  return (await phoneCodeList(db)).map(({ code, mask }) => ({ code, mask }));
}
