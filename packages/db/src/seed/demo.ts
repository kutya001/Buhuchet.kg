import { createHash } from 'node:crypto';
import { hashPassword, verifyPassword } from '@buhuchet/adapters/password';
import {
  FEATURES,
  defaultOrgPolicy,
  normalizeRemindDays,
  normalizeRolePermissions,
  normalizeScopes,
  OKPO_PATTERN,
  ORG_LEGAL_FORMS,
  SCOPE_GROUPS,
} from '@buhuchet/domain';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../client';
import { seedDemoLoginLocks } from './demo-auth';
import { seedDemoContractorPages } from './demo-contractor-page';
import { seedDemoContractors } from './demo-contractors';
import { seedDemoDictRequests } from './demo-dicts';
import { seedDemoFees } from './demo-fees';
import { seedDemoFileFolders } from './demo-files';
import { seedDemoMgmt } from './demo-mgmt';
import { seedDemoMoney } from './demo-money';
import { seedDemoMoneyTax } from './demo-money-tax';
import { seedDemoKpi } from './demo-kpi';
import { seedDemoLeads } from './demo-leads';
import { seedDemoProjects } from './demo-projects';
import { seedDemoReports } from './demo-reports';
import { seedDemoServices } from './demo-services';
import { seedDemoSite } from './demo-site';
import { seedDemoTasks } from './demo-tasks';
import {
  employees,
  organizations,
  orgReportTypes,
  orgSettings,
  rolePermissions,
  roleScopes,
  roles,
  sessions,
  users,
} from '../schema';

/** Постоянный идентификатор демо-организации «Бухгалтер Плюс» на стенде и в тестах. */
export const DEMO_ORG_ID = '00000000-0000-4000-8000-000000000001';

/** Вид записи демо-организации для постоянного uuid: у каждого модуля — свои. */
export type DemoKind =
  | 'employee'
  | 'user'
  | 'role'
  | 'contractor'
  | 'contractor_telegram'
  | 'tariff'
  | 'assignment'
  | 'place'
  | 'report'
  | 'task'
  | 'task_series'
  | 'task_comment'
  | 'requisite'
  | 'money_operation'
  | 'fee_payment'
  | 'one_off_service'
  | 'one_off_service_payment'
  | 'project'
  | 'project_work'
  | 'project_payment'
  | 'indicator'
  | 'indicator_value'
  | 'indicator_month'
  | 'dict_request'
  | 'lead'
  | 'service_bonus'
  | 'bonus_writeoff'
  | 'file_folder'
  | 'site_version'
  | 'site_appeal'
  | 'site_appeal_message'
  | 'site_complaint'
  | 'firm_category'
  | 'firm_supplier'
  | 'firm_expense'
  | 'firm_expense_payment'
  | 'firm_recurring'
  | 'firm_move'
  | 'firm_reconciliation'
  | 'pay_worker'
  | 'pay_term'
  | 'pay_absence'
  | 'pay_premium'
  | 'pay_sheet'
  | 'pay_sheet_row'
  | 'pay_list'
  | 'pay_list_row'
  | 'pay_out'
  | 'pay_tax_payment'
  | 'month_closing'
  | 'month_closing_event';
export type DemoIdOf = (kind: DemoKind, protoId: string) => string;

/**
 * Постоянный uuid записи демо-организации по её коду в demoDB.json (e3, acc, …): наполнители модулей
 * ссылаются друг на друга так же, как записи прототипа (у контрагента resp: 'e3').
 */
export function demoId(kind: DemoKind, protoId: string): string {
  const h = createHash('sha256').update(`buhuchet-demo:${kind}:${protoId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Хеш-заглушка: такой пароль не подходит никогда (verifyPassword отвечает «нет»). */
const NO_PASSWORD = '!';

const Phone = z.object({ cc: z.string(), digits: z.string() }).nullable().optional();

/** «2025-02-14 11:20» — момент по Бишкеку, как `_ca` и `_ua` записей прототипа. */
const Stamp = z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
const stampOf = (value: string) => new Date(`${value.replace(' ', 'T')}:00+06:00`);

/** Подключённый вид отчёта демо-организации (`organization.types` в demoDB.json). */
const DemoReportType = z.object({
  on: z.boolean(),
  days: z.array(z.number().int()),
  needFile: z.boolean(),
  needReceipt: z.boolean(),
  _cb: z.string(),
  _ca: Stamp,
  _ub: z.string(),
  _ua: Stamp,
});

const DemoFile = z.object({
  organization: z.object({
    name: z.string(),
    inn: z.string().optional(),
    /** «Форма» и ОКПО (прототип v114; доработки 14.11.2026, блок 1, пункт 4). */
    form: z.enum(ORG_LEGAL_FORMS).optional(),
    okpo: z.string().regex(OKPO_PATTERN).optional(),
    address: z.string().optional(),
    phone: Phone,
    head: z.string().optional(),
    /** «Электронная почта» (доработки 20.12.2026, сайт П1; прототип v212 `ORG.email`). */
    email: z.string().optional(),
    /** «На платформе с» — дата подключения организации. */
    created: z.iso.date().optional(),
    slug: z.string(),
    features: z.record(z.string(), z.boolean()).default({}),
    remind: z.array(z.number().int()).optional(),
    overdueRepeat: z.boolean().optional(),
    digest: z.string().optional(),
    waitDays: z.number().int().optional(),
    defaultRole: z.string().optional(),
    taskConfirm: z.boolean().optional(),
    repConfirm: z.boolean().optional(),
    payFirst: z.boolean().optional(),
    // «Статус «В работе» у отчётов» и «Частичная оплата налога» (прототип v195 `ORG.workSt`,
    // `ORG.partPay`; нет в файле — как `core/data.js`: «В работе» включён, если есть такие отчёты).
    workSt: z.boolean().optional(),
    partPay: z.boolean().optional(),
    // «Telegram контрагентов» в настройках организации (прототип v94 ORG.tgCpPay, ORG.tgCpDebt).
    tgCpPay: z.boolean().optional(),
    tgCpDebt: z.boolean().optional(),
    // «Внешний доступ по API» (прототип v155 `ORG.apiOn`): в демо он только показан — токены там не
    // выпускаются, выключатель недоступен.
    apiOn: z.boolean().optional(),
    types: z.record(z.string(), DemoReportType).default({}),
  }),
  // Только для `workSt` по умолчанию: отчёты наполняет `seedDemoReports`.
  reports: z
    .array(z.looseObject({ status: z.string(), superseded: z.boolean().optional() }))
    .default([]),
  roles: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      perms: z.array(z.string()),
      scope: z.record(z.string(), z.string()).optional(),
      locked: z.boolean().optional(),
    }),
  ),
  employees: z.array(
    z.object({
      id: z.string(),
      fio: z.string(),
      short: z.string(),
      login: z.string(),
      phone: Phone,
      role: z.string(),
      active: z.boolean(),
    }),
  ),
});

export interface DemoSeedOptions {
  update: boolean;
  /** Пароль демо-сотрудников (DEMO_PASSWORD). Без него войти демо-сотрудником нельзя. */
  password?: string | null;
}

export interface DemoSeedReport {
  orgId: string;
  created: boolean;
  employees: number;
}

/**
 * Демо-организация из demoDB.json: организация, роли (владелец, «Главный бухгалтер», «Бухгалтер»),
 * сотрудники с учётными записями, учётная политика и подключённые виды отчётов. Повторный запуск досоздаёт только недостающее;
 * с --update и новым паролем — меняет пароль демо-сотрудников и закрывает их сеансы. Модули по мере появления таблиц
 * добавляют сюда свои наполнители (контрагенты, отчёты…) с тем же DEMO_ORG_ID и demoId.
 */
export async function seedDemoOrganization(
  db: Db,
  file: unknown,
  options: DemoSeedOptions = { update: false },
): Promise<DemoSeedReport> {
  const demo = DemoFile.parse(file);
  const org = demo.organization;
  const orgId = DEMO_ORG_ID;
  const profile = {
    legalForm: org.form ?? null,
    okpo: org.okpo ?? null,
    address: org.address ?? null,
    phone: org.phone ? `+${org.phone.digits}` : null,
    head: org.head ?? null,
    email: org.email ?? null,
  };
  const created = await db
    .insert(organizations)
    .values({
      id: orgId,
      slug: org.slug,
      name: org.name,
      inn: org.inn ?? null,
      ...profile,
      isDemo: true,
      // Полночь по Бишкеку: «На платформе с» показывает дату из demoDB.json, а не день наполнения.
      ...(org.created ? { createdAt: new Date(`${org.created}T00:00:00+06:00`) } : {}),
    })
    .onConflictDoNothing()
    .returning({ id: organizations.id });
  if (options.update) {
    // Демо-организация, созданная до «Моя организация» (#8): досоздать пустые поля профиля, не трогая
    // то, что уже изменили на стенде.
    await db
      .update(organizations)
      .set({
        legalForm: sql`coalesce(${organizations.legalForm}, ${profile.legalForm})`,
        okpo: sql`coalesce(${organizations.okpo}, ${profile.okpo})`,
        address: sql`coalesce(${organizations.address}, ${profile.address})`,
        phone: sql`coalesce(${organizations.phone}, ${profile.phone})`,
        head: sql`coalesce(${organizations.head}, ${profile.head})`,
        email: sql`coalesce(${organizations.email}, ${profile.email})`,
      })
      .where(eq(organizations.id, orgId));
  }

  await db
    .insert(roles)
    .values(
      demo.roles.map((r) => ({
        id: demoId('role', r.id),
        orgId,
        name: r.name,
        isOwner: r.locked === true,
        templateCode: r.locked ? null : r.id,
      })),
    )
    .onConflictDoNothing();
  const regular = demo.roles.filter((r) => !r.locked);
  const perms = regular.flatMap((r) =>
    normalizeRolePermissions(r.perms).map((permissionId) => ({
      orgId,
      roleId: demoId('role', r.id),
      permissionId,
    })),
  );
  if (perms.length > 0) await db.insert(rolePermissions).values(perms).onConflictDoNothing();
  await db
    .insert(roleScopes)
    .values(
      demo.roles.flatMap((r) => {
        const scopes = normalizeScopes(r.scope);
        return SCOPE_GROUPS.map((g) => ({
          orgId,
          roleId: demoId('role', r.id),
          permGroup: g,
          scope: scopes[g],
        }));
      }),
    )
    .onConflictDoNothing();

  const passwordHash = options.password ? await hashPassword(options.password) : NO_PASSWORD;
  const userIds = demo.employees.map((e) => demoId('user', e.id));
  await db
    .insert(users)
    .values(
      demo.employees.map((e) => ({
        id: demoId('user', e.id),
        orgId,
        login: e.login,
        passwordHash,
      })),
    )
    .onConflictDoNothing();
  if (options.update && options.password) {
    // Пароль сменился — новый хеш и выход со всех устройств: иначе вошедший со старым паролем так и
    // оставался бы в системе. С тем же паролем ничего не меняется, повторный запуск никого не выкидывает.
    const current = await db
      .select({ id: users.id, passwordHash: users.passwordHash })
      .from(users)
      .where(inArray(users.id, userIds));
    const changed: string[] = [];
    for (const u of current) {
      if (!(await verifyPassword(u.passwordHash, options.password))) changed.push(u.id);
    }
    if (changed.length > 0) {
      await db
        .update(users)
        .set({ passwordHash, version: sql`${users.version} + 1` })
        .where(inArray(users.id, changed));
      await db.delete(sessions).where(inArray(sessions.userId, changed));
    }
  }
  const insertedEmployees = await db
    .insert(employees)
    .values(
      demo.employees.map((e) => ({
        id: demoId('employee', e.id),
        orgId,
        userId: demoId('user', e.id),
        fullName: e.fio,
        shortName: e.short,
        phone: e.phone ? `+${e.phone.digits}` : null,
        roleId: demoId('role', e.role),
        active: e.active,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: employees.id });

  // Вход демо-сотрудника закрыт после 10 неверных паролей подряд (прототип v76).
  await seedDemoLoginLocks(db, file, { orgId, demoId });

  const defaults = defaultOrgPolicy();
  await db
    .insert(orgSettings)
    .values({
      orgId,
      features: Object.fromEntries(FEATURES.map((f) => [f, org.features[f] === true])),
      remindDays: org.remind ?? defaults.remindDays,
      overdueRepeat: org.overdueRepeat ?? defaults.overdueRepeat,
      digestTime: org.digest ?? defaults.digestTime,
      timezone: defaults.timezone,
      confirmWaitDays: org.waitDays ?? defaults.confirmWaitDays,
      defaultRoleId: org.defaultRole ? demoId('role', org.defaultRole) : null,
      taskConfirm: org.taskConfirm ?? defaults.taskConfirm,
      reportConfirm: org.repConfirm ?? defaults.reportConfirm,
      payBeforeSubmit: org.payFirst ?? defaults.payBeforeSubmit,
      inWorkStatus:
        org.workSt ?? demo.reports.some((r) => r.status === 'В работе' && !r.superseded),
      partialPay: org.partPay ?? defaults.partialPay,
      cpTgPay: org.tgCpPay ?? defaults.cpTgPay,
      cpTgDebt: org.tgCpDebt ?? defaults.cpTgDebt,
      extApi: org.apiOn ?? false,
      pageSections: defaults.pageSections,
    })
    .onConflictDoNothing();
  if (options.update) {
    // «Внешний доступ по API» в демо-организации меняет только наполнение (выключатель там только для
    // просмотра, 400 `ext_api_demo`): у демо-организации, наполненной до этапа 3 (стенд), столбец
    // остался выключенным по умолчанию миграции 0165, а в прототипе он включён.
    await db
      .update(orgSettings)
      .set({ extApi: org.apiOn ?? false })
      .where(eq(orgSettings.orgId, orgId));
    // Функция, которой у демо-организации ещё не было («Управленческий учёт», доработки 01.01.2027): как в
    // прототипе. Включённое и выключенное раньше не меняется.
    if (org.features.mgmt === true) {
      await db
        .update(orgSettings)
        .set({ features: sql`${orgSettings.features} || '{"mgmt": true}'::jsonb` })
        .where(and(eq(orgSettings.orgId, orgId), sql`${orgSettings.features} -> 'mgmt' is null`));
    }
  }

  // Виды отчётов демо-организации (модуль «Справочники», задача 2.02): автор — демо-сотрудник.
  const userOf = (protoId: string) =>
    demo.employees.some((e) => e.id === protoId) ? demoId('user', protoId) : null;
  const typeRows = Object.entries(org.types).map(([code, x]) => ({
    orgId,
    reportTypeCode: code,
    enabled: x.on,
    remindDays: normalizeRemindDays(x.days),
    needFile: x.needFile,
    needReceipt: x.needReceipt,
    createdBy: userOf(x._cb),
    updatedBy: userOf(x._ub),
    createdAt: stampOf(x._ca),
    updatedAt: stampOf(x._ua),
  }));
  if (typeRows.length > 0) await db.insert(orgReportTypes).values(typeRows).onConflictDoNothing();
  // Контрагенты (задача 2.05).
  const employeeIds = demo.employees.map((e) => e.id);
  await seedDemoContractors(db, file, { orgId, demoId, employees: employeeIds });
  // Страницы контрагентов по ссылке (задача 2.42).
  await seedDemoContractorPages(db, file, { orgId, demoId, employees: employeeIds });
  // Назначения и отчёты (задача 2.06).
  await seedDemoReports(db, file, { orgId, demoId, employees: employeeIds });
  // Проекты (задача 2.26) — раньше задач: задача ссылается на проект своего контрагента.
  await seedDemoProjects(db, file, { orgId, demoId, employees: employeeIds });
  // Ручные задачи (задача 2.23).
  await seedDemoTasks(db, file, { orgId, demoId, employees: employeeIds });
  await seedDemoDictRequests(db, file, orgId, {
    request: (key) => demoId('dict_request', key),
    user: userOf,
  });

  await seedDemoMoney(db, file, orgId);
  // Деньги по отчётам (задача 2.19).
  await seedDemoMoneyTax(db, file, { orgId, demoId });
  // Плата за обслуживание (задача 2.21).
  await seedDemoFees(db, file, { orgId, demoId, update: options.update });
  // Разовые услуги (задача 2.22).
  await seedDemoServices(db, file, { orgId, demoId, employees: employeeIds });

  await seedDemoKpi(db, file, orgId);
  // Свои папки файлов (доработки 19.12.2026, П9).
  await seedDemoFileFolders(db, file, { orgId, demoId });
  // Сайт-образец и обращения с сайта (доработки 20.12.2026, сайт П10).
  await seedDemoSite(db, file, { orgId, demoId, employees: employeeIds });
  // «Управленческий учёт» (доработки 01.01.2027) — после денег, проектов и услуг: на них он ссылается.
  await seedDemoMgmt(db, file, { orgId, demoId, employees: employeeIds, update: options.update });
  // Заявки с сайта в Админке (задача #165): данные платформы, как запросы в справочники.
  await seedDemoLeads(db, file, demoId);

  return { orgId, created: created.length > 0, employees: insertedEmployees.length };
}
