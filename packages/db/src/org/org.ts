import {
  type AiAccess,
  type AiActs,
  auditActorName,
  FEATURES,
  PAGE_SECTIONS,
  type Feature,
  type HistoryAction,
  type HistoryChange,
  type OrgLegalForm,
  type OrgPolicy,
  type PageSection,
  type WeekDay,
  weekDayOf,
} from '@buhuchet/domain';
import { and, desc, eq, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Tx } from '../client';
import {
  auditLog,
  employees,
  organizations,
  orgSettings,
  orgTelegramNotices,
  roles,
} from '../schema';
import { cpNoticeSettingsOf } from '../contractor-page/contractor-telegram-notices';
import { STAFF_WEEK_NOTICE } from '../telegram/telegram-notices';
import type { AuditRecord } from '../staff/staff';

/**
 * Модуль «Моя организация»: «Основное» (таблица organizations) и учётная политика с настройками
 * (org_settings) организации из контекста `withOrgContext` (RLS). Меняются через `updateWithHistory`.
 */

export interface OrgProfileRecord {
  id: string;
  name: string;
  inn: string | null;
  /** «Форма» (ОсОО или ИП) и «ОКПО» — доработки 14.11.2026, блок 1, пункт 4; форму и ИНН меняет только администратор платформы. */
  legalForm: OrgLegalForm | null;
  okpo: string | null;
  address: string | null;
  phone: string | null;
  head: string | null;
  /** «Электронная почта» (доработки 20.12.2026, сайт П1). */
  email: string | null;
  slug: string;
  /** Ключ логотипа в хранилище; наружу отдельным полем не отдаётся — только внутри подписанной ссылки. */
  logoKey: string | null;
  audit: AuditRecord;
  version: number;
}

export interface OrgPolicyRecord extends OrgPolicy {
  /** День недельной сводки (строка `staff_week` блока «Telegram-уведомления»; нет — понедельник). */
  weekDay: WeekDay;
  /**
   * Строки «К оплате» и «Оплата за обслуживание» (поток К, этап 2): дни до срока, время, день
   * напоминания о долге; нет строк — «за 5 дней» в 10:00, по понедельникам.
   */
  cpPayDays: number[];
  cpPayAt: string;
  cpFeeDays: number[];
  cpFeeAt: string;
  cpDebtWeekDay: WeekDay;
  /** «Внешний доступ по API» (`org_settings.ext_api`, «Витрина данных», блок 5, пункт 9). */
  extApi: boolean;
  /**
   * «Дашборды по ссылке» (`org_settings.dash_links`; доработки 11.12.2026: дашборды в Витрине данных и
   * просмотр по ссылке, блок 5, пункт 10): сначала выключены, меняет только владелец.
   */
  dashLinks: boolean;
  /** «Подключение ИИ», «Что доступно ИИ» и «Делать сразу» (доработки 25.12.2026, П1). */
  aiEnabled: boolean;
  aiAccess: AiAccess;
  aiFast: boolean;
  aiActs: AiActs;
  aiDayLimit: number;
  /** «Одобрять изменения прямо в чате» (версия 224, П1). */
  aiChat: boolean;
  /** Роль по умолчанию для новых сотрудников; null — не выбрана. */
  defaultRoleId: string | null;
  defaultRoleName: string | null;
  audit: AuditRecord;
  version: number;
}

const creator = alias(employees, 'creator');
const updater = alias(employees, 'updater');

/** «Основное» организации; null — организации нет или она чужая. */
export async function getOrgProfile(tx: Tx, orgId: string): Promise<OrgProfileRecord | null> {
  const [r] = await tx
    .select({
      id: organizations.id,
      name: organizations.name,
      inn: organizations.inn,
      legalForm: organizations.legalForm,
      okpo: organizations.okpo,
      address: organizations.address,
      phone: organizations.phone,
      head: organizations.head,
      email: organizations.email,
      slug: organizations.slug,
      logoKey: organizations.logoKey,
      createdAt: organizations.createdAt,
      createdBy: organizations.createdBy,
      createdByName: creator.shortName,
      updatedAt: organizations.updatedAt,
      updatedBy: organizations.updatedBy,
      updatedByName: updater.shortName,
      version: organizations.version,
    })
    .from(organizations)
    .leftJoin(creator, eq(creator.userId, organizations.createdBy))
    .leftJoin(updater, eq(updater.userId, organizations.updatedBy))
    .where(eq(organizations.id, orgId));
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    inn: r.inn,
    legalForm: r.legalForm,
    okpo: r.okpo,
    address: r.address,
    phone: r.phone,
    head: r.head,
    email: r.email,
    slug: r.slug,
    logoKey: r.logoKey,
    audit: {
      createdAt: r.createdAt,
      createdBy: auditActorName(r.createdBy, r.createdByName),
      updatedAt: r.updatedAt,
      updatedBy: auditActorName(r.updatedBy, r.updatedByName),
    },
    version: r.version,
  };
}

/**
 * Ключ логотипа из заблокированной до конца транзакции строки организации: прежний файл, который
 * удалят после замены, — тот, что был в базе в момент правки. null — логотипа нет или организация чужая.
 */
export async function lockOrgLogoKey(
  tx: Tx,
  orgId: string,
): Promise<{ logoKey: string | null } | null> {
  const [row] = await tx
    .select({ logoKey: organizations.logoKey })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .for('update');
  return row ?? null;
}

/** Набор функций: каждая из `FEATURES`, чего нет в записи — выключено. */
export function featureSet(stored: Readonly<Record<string, boolean>>): Record<Feature, boolean> {
  return Object.fromEntries(FEATURES.map((f) => [f, stored[f] === true])) as Record<
    Feature,
    boolean
  >;
}

/** Учётная политика и настройки организации; null — записи нет (организация чужая). */
export async function getOrgPolicy(tx: Tx, orgId: string): Promise<OrgPolicyRecord | null> {
  const [r] = await tx
    .select({
      settings: orgSettings,
      weekDay: orgTelegramNotices.weekday,
      defaultRoleName: roles.name,
      createdByName: creator.shortName,
      updatedByName: updater.shortName,
    })
    .from(orgSettings)
    .leftJoin(
      orgTelegramNotices,
      and(
        eq(orgTelegramNotices.orgId, orgSettings.orgId),
        eq(orgTelegramNotices.code, STAFF_WEEK_NOTICE),
      ),
    )
    .leftJoin(roles, eq(roles.id, orgSettings.defaultRoleId))
    .leftJoin(creator, eq(creator.userId, orgSettings.createdBy))
    .leftJoin(updater, eq(updater.userId, orgSettings.updatedBy))
    .where(eq(orgSettings.orgId, orgId));
  if (!r) return null;
  const s = r.settings;
  const cp = await cpNoticeSettingsOf(tx, orgId);
  return {
    features: featureSet(s.features),
    remindDays: s.remindDays,
    overdueRepeat: s.overdueRepeat,
    telegramActions: s.telegramActions,
    cpTgPay: s.cpTgPay,
    cpTgDebt: s.cpTgDebt,
    cpFilesUpload: s.cpFilesUpload,
    extApi: s.extApi,
    dashLinks: s.dashLinks,
    aiEnabled: s.aiEnabled,
    aiAccess: s.aiAccess,
    aiFast: s.aiFast,
    aiActs: s.aiActs,
    aiDayLimit: s.aiDayLimit,
    aiChat: s.aiChat,
    // В базе — time «09:00:00», в интерфейсе — «09:00».
    digestTime: s.digestTime.slice(0, 5),
    weekDay: weekDayOf(r.weekDay),
    cpPayDays: cp.payDays,
    cpPayAt: cp.payAt,
    cpFeeDays: cp.feeDays,
    cpFeeAt: cp.feeAt,
    cpDebtWeekDay: cp.debtWeekDay,
    timezone: s.timezone,
    confirmWaitDays: s.confirmWaitDays,
    taskConfirm: s.taskConfirm,
    reportConfirm: s.reportConfirm,
    payBeforeSubmit: s.payBeforeSubmit,
    inWorkStatus: s.inWorkStatus,
    partialPay: s.partialPay,
    pageSections: PAGE_SECTIONS.filter((p) => s.pageSections.includes(p)) as PageSection[],
    defaultRoleId: s.defaultRoleId,
    defaultRoleName: r.defaultRoleName,
    audit: {
      createdAt: s.createdAt,
      createdBy: auditActorName(s.createdBy, r.createdByName),
      updatedAt: s.updatedAt,
      updatedBy: auditActorName(s.updatedBy, r.updatedByName),
    },
    version: s.version,
  };
}

/**
 * Демо-организация из контекста (`organizations.is_demo`): она открыта всем, поэтому «Внешний доступ по
 * API» в ней не меняется, а токены «Витрины данных» не выпускаются (прототип v155 `dmDemo`).
 */
export async function orgIsDemo(tx: Tx, orgId: string): Promise<boolean> {
  const [r] = await tx
    .select({ demo: organizations.isDemo })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  return r?.demo ?? false;
}

/**
 * Роли для поля «Роль по умолчанию для новых сотрудников» (прототип modules/org.js, st-role: роли без
 * владельца): все роли организации из контекста, кроме роли владельца, по названию — как выбор роли в
 * форме сотрудника (шаблонные роли создаются одним запросом, порядка создания у них нет).
 */
export function orgRoleOptions(tx: Tx): Promise<{ id: string; name: string }[]> {
  return tx
    .select({ id: roles.id, name: roles.name })
    .from(roles)
    .where(eq(roles.isOwner, false))
    .orderBy(roles.name, roles.id);
}

/**
 * Учётная политика для меню в «кто я»: включённые функции (модули) и «Сдача отчётов требует
 * подтверждения» (вкладка «Ожидают подтверждения»), «Сдача отчёта только после оплаты», «Статус «В
 * работе» у отчётов» и «Частичная оплата налога» (шкалы сдачи и оплаты). Чужая организация не видна
 * (RLS) — всё выключено.
 *
 * `lock` — для действий с отчётами и деньгами: строка читается FOR KEY SHARE в начале транзакции, до
 * блокировки отчёта. Сохранение политики берёт её FOR UPDATE раньше сброса отчётов «В работе»
 * (`lockOrgSettings`), поэтому «Взять в работу» или оплата частями, начатые в момент выключения, либо
 * закончатся до сброса, либо прочитают уже выключенный переключатель (docs/deviations.md п. О-148).
 */
export async function orgMenuSettings(
  tx: Tx,
  orgId: string,
  { lock = false }: { lock?: boolean } = {},
): Promise<{
  features: Record<Feature, boolean>;
  reportConfirm: boolean;
  payFirst: boolean;
  inWork: boolean;
  partPay: boolean;
}> {
  const q = tx
    .select({
      features: orgSettings.features,
      reportConfirm: orgSettings.reportConfirm,
      payBeforeSubmit: orgSettings.payBeforeSubmit,
      inWorkStatus: orgSettings.inWorkStatus,
      partialPay: orgSettings.partialPay,
    })
    .from(orgSettings)
    .where(eq(orgSettings.orgId, orgId));
  const [r] = lock ? await q.for('key share') : await q;
  const features = featureSet(r?.features ?? {});
  return {
    features,
    reportConfirm: r?.reportConfirm ?? false,
    // «Сдача отчёта только после оплаты» действует при включённом «Учёт оплаты налогов» (прототип payFirstOn).
    payFirst: features.taxpay && (r?.payBeforeSubmit ?? true),
    // Доработки 05.12.2026, П3: прототип v195 `repWorkOn`, `partPayOn` — `ORG.workSt === true`.
    inWork: r?.inWorkStatus ?? false,
    partPay: r?.partialPay ?? false,
  };
}

export interface HistoryItem {
  at: Date;
  /** Кто: короткое имя сотрудника, «Администратор платформы» или null — система. */
  actor: string | null;
  action: HistoryAction;
  changes: HistoryChange[];
  reason: string | null;
}

const actor = alias(employees, 'actor');

/**
 * Сохранение учётной политики блокирует её строку FOR UPDATE в начале транзакции — раньше, чем
 * выключение подтверждает ждущие отчёты или сбрасывает отчёты «В работе», и в том же порядке (сначала
 * политика, потом отчёты), что действия с отчётами и деньгами (`orgMenuSettings` с `lock`).
 */
export async function lockOrgSettings(tx: Tx, orgId: string): Promise<void> {
  await tx
    .select({ orgId: orgSettings.orgId })
    .from(orgSettings)
    .where(eq(orgSettings.orgId, orgId))
    .for('update');
}

/**
 * Поля учётной политики (вкладка «Учётная политика»); изменения вкладки «Настройки» (часовой пояс,
 * сводка, повтор при просрочке, роль по умолчанию) в её историю не входят — как в прототипе, где они
 * пишутся отдельно (modules/org.js: log('org', 'settings')).
 */
export const ORG_POLICY_FIELDS = [
  // Отметка опросника «по опроснику» (задача 2.33, `ONBOARDING_HISTORY_FIELD`).
  'quiz',
  'features',
  'taskConfirm',
  'reportConfirm',
  // Сколько ждущих отчётов подтвердило выключение «Сдача отчётов требует подтверждения» (задача 2.14).
  'confirmedReports',
  'confirmWaitDays',
  'payBeforeSubmit',
  // Доработки 05.12.2026, П3 (прототип v195 polDiff).
  'inWorkStatus',
  'partialPay',
  // Сколько отчётов «В работе» стали «К сдаче» при выключении «Статуса «В работе»».
  'inWorkReports',
  'remindDays',
  'pageSections',
] as const;

/**
 * «История изменений учётной политики» (ТЗ: что изменено, было → стало, кто, когда): создание и
 * правки учётной политики организации, сначала новые; в правке — только поля учётной политики.
 * total — сколько всего таких записей (заголовок «История … · N»), items — последние `limit`.
 */
export async function orgPolicyHistory(
  tx: Tx,
  orgId: string,
  limit = 100,
): Promise<{ total: number; items: HistoryItem[] }> {
  const fields = sql.join(
    ORG_POLICY_FIELDS.map((f) => sql`${f}`),
    sql`, `,
  );
  const match = and(
    eq(auditLog.entity, 'org_settings'),
    eq(auditLog.entityId, orgId),
    or(
      eq(auditLog.action, 'create'),
      sql`exists (select 1 from jsonb_array_elements(${auditLog.changes}) as c where c->>'field' in (${fields}))`,
    ),
  );
  const [count] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(auditLog)
    .where(match);
  const rows = await tx
    .select({
      at: auditLog.at,
      actorUserId: auditLog.actorUserId,
      actorName: actor.shortName,
      action: auditLog.action,
      changes: auditLog.changes,
      reason: auditLog.reason,
    })
    .from(auditLog)
    .leftJoin(actor, eq(actor.userId, auditLog.actorUserId))
    .where(match)
    .orderBy(desc(auditLog.at), desc(auditLog.id))
    .limit(limit);
  const policyField = (field: string) => (ORG_POLICY_FIELDS as readonly string[]).includes(field);
  return {
    total: Number(count?.total ?? 0),
    items: rows.map((r) => ({
      at: r.at,
      actor: auditActorName(r.actorUserId, r.actorName),
      action: r.action as HistoryAction,
      changes: r.changes.filter((c) => policyField(c.field)),
      reason: r.reason,
    })),
  };
}
