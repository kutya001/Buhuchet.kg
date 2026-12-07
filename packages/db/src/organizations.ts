import { randomUUID } from 'node:crypto';
import {
  addDays,
  bishkekDate,
  DEFAULT_INDICATORS,
  defaultOrgPolicy,
  isValidLogin,
  isValidOrgInn,
  normalizeLogin,
  ORG_PROFILE_MESSAGES,
  rolesForNewOrganization,
  SCOPE_GROUPS,
  monthOf,
  shortName,
  SLUG_MESSAGES,
  slugProblem,
  SUBSCRIPTION_LAUNCH_DAYS,
  SUBSCRIPTION_NEW_ORG_FREE_REASON,
  type IsoDate,
  type OrgLegalForm,
} from '@buhuchet/domain';
import { asc, eq, sql } from 'drizzle-orm';
import type { Db, Tx } from './client';
import { withOrgContext } from './context';
import { uniqueViolation } from './errors';
import { writeHistory } from './history';
import { connectLeadToOrganization } from './leads/leads';
import { startOnboarding } from './leads/onboarding';
import {
  employees,
  indicators,
  organizations,
  orgSettings,
  rolePermissions,
  roleScopes,
  roles,
  roleTemplates,
  users,
} from './schema';
import { startOrgSubscription, type NewOrgSubscription } from './subscriptions/subscriptions';

export interface CreateOrganizationInput {
  /** Номер новой организации: «Одобрить» копирует файлы заявки под её ключ до транзакции. Нет — новый. */
  id?: string;
  name: string;
  /** 14 цифр. */
  inn: string;
  /** Адрес страницы организации. */
  slug: string;
  owner: {
    fullName: string;
    login: string;
    /** Хеш временного пароля (`hashPassword` из @buhuchet/adapters/password). */
    passwordHash: string;
    phone?: string | null;
    /**
     * «Одобрить» по заявке с документами (доработки 14.11.2026, блок 1): пароля владелец не знает (хеш
     * случайного), задаёт его по ссылке из Telegram — смены при первом входе не просит.
     */
    passwordless?: boolean;
  };
  /** Данные из документов заявки: форма, ОКПО, юридический адрес, руководитель. */
  profile?: {
    legalForm: OrgLegalForm | null;
    okpo: string | null;
    address: string | null;
    head: string | null;
  } | null;
  /** Администратор платформы, который создаёт организацию. */
  createdBy?: string | null;
  /**
   * Сегодня по Бишкеку — «Вести с» показателей-примеров и начало бесплатного периода; без него — по
   * часам сервера.
   */
  today?: IsoDate;
  /**
   * Подписка (доработки 20.11.2026, блок 4, пункт 5; блок 6, пункт 4): объект — что поставил
   * администратор платформы в блоке «Подписка» окна «Новая организация»; null — «Нет подписки»
   * (Админка без блока и «Одобрить» заявки, как в прототипе: владелец сначала видит экран оплаты); без
   * поля — бесплатный период на 30 дней с пакетом по шагу (служебная команда `pnpm db:create-org`).
   */
  subscription?: NewOrgSubscription | null;
  /**
   * «Создать организацию» по заявке с сайта (прототип addOrgDlg с `lead`): в той же транзакции заявка
   * получает «Подключена» и ссылку на организацию; заявки нет или по ней уже создана организация —
   * `LeadLinkError`, и организация не создаётся. `docs` — «Одобрить» заявки с документами: запись
   * истории организации «создана по заявке с сайта» с логином владельца (прототип v114 ldApproveDlg).
   */
  lead?: { id: string; now: Date; version?: number; docs?: boolean } | null;
  /**
   * Что сделать в той же транзакции после создания (заявка уже «Подключена»): у «Одобрить» — привязать
   * Telegram заявителя к владельцу и перенести документы заявки в файлы организации. Только `tx`.
   */
  within?: (tx: Tx, created: CreatedOrganization) => Promise<void>;
}

export interface CreatedOrganization {
  orgId: string;
  ownerUserId: string;
  ownerEmployeeId: string;
  roles: { id: string; name: string; isOwner: boolean; templateCode: string | null }[];
}

/** Неверные данные новой организации; field — какое поле исправить. */
export class OrganizationInputError extends Error {
  constructor(
    readonly field: 'name' | 'inn' | 'slug' | 'ownerFullName' | 'ownerLogin' | 'templates',
    message: string,
  ) {
    super(message);
    this.name = 'OrganizationInputError';
  }
}

const UNIQUE_FIELDS: Record<string, [OrganizationInputError['field'], string]> = {
  organizations_inn_unique: ['inn', ORG_PROFILE_MESSAGES.inn_taken],
  organizations_slug_unique: ['slug', SLUG_MESSAGES.slug_taken],
  users_login_unique: ['ownerLogin', 'Логин уже занят'],
};

/**
 * Организация и её владелец (ТЗ «Админка» → «Модуль организаций»): копии шаблонов ролей платформы,
 * учётная политика по умолчанию, владелец с временным паролем, который при входе нужно сменить.
 * Всё в одной транзакции от имени новой организации, поэтому работает и ролью приложения под RLS.
 */
export async function createOrganization(
  db: Db,
  input: CreateOrganizationInput,
): Promise<CreatedOrganization> {
  const name = input.name.trim();
  const fullName = input.owner.fullName.trim();
  const login = normalizeLogin(input.owner.login);
  if (!name) throw new OrganizationInputError('name', ORG_PROFILE_MESSAGES.name_required);
  if (!isValidOrgInn(input.inn)) {
    throw new OrganizationInputError('inn', ORG_PROFILE_MESSAGES.inn_invalid);
  }
  // Адрес — как в «Моя организация»: формат и занятые слова программы (прототип v58, slugErr).
  const slug = slugProblem(input.slug);
  if (slug) throw new OrganizationInputError('slug', SLUG_MESSAGES[slug]);
  if (!fullName) throw new OrganizationInputError('ownerFullName', 'Введите ФИО владельца');
  if (!isValidLogin(login)) {
    throw new OrganizationInputError(
      'ownerLogin',
      'Логин: латиница, цифры, точка, дефис; от 3 символов',
    );
  }

  const orgId = input.id ?? randomUUID();
  try {
    return await withOrgContext(db, { orgId, userId: input.createdBy ?? null }, (tx) =>
      insertOrganization(tx, orgId, { ...input, name, owner: { ...input.owner, fullName, login } }),
    );
  } catch (error) {
    const known = UNIQUE_FIELDS[uniqueViolation(error) ?? ''];
    if (known) throw new OrganizationInputError(known[0], known[1]);
    throw error;
  }
}

async function insertOrganization(
  tx: Tx,
  orgId: string,
  input: CreateOrganizationInput,
): Promise<CreatedOrganization> {
  const templates = await tx
    .select()
    .from(roleTemplates)
    .where(eq(roleTemplates.active, true))
    .orderBy(asc(roleTemplates.sortOrder));
  if (templates.length === 0) {
    throw new OrganizationInputError(
      'templates',
      'Шаблоны ролей платформы не загружены: сначала pnpm db:seed',
    );
  }
  const createdBy = input.createdBy ?? null;

  const profile = input.profile ?? null;
  await tx.insert(organizations).values({
    id: orgId,
    slug: input.slug,
    name: input.name,
    inn: input.inn,
    legalForm: profile?.legalForm ?? null,
    okpo: profile?.okpo ?? null,
    address: profile?.address ?? null,
    head: profile?.head ?? null,
    createdBy,
  });

  const created: CreatedOrganization['roles'] = [];
  for (const role of rolesForNewOrganization(templates)) {
    const [row] = await tx
      .insert(roles)
      .values({
        orgId,
        name: role.name,
        isOwner: role.isOwner,
        templateCode: role.templateCode,
        createdBy,
        updatedBy: createdBy,
      })
      .returning({ id: roles.id });
    const roleId = row!.id;
    if (role.permissions.length > 0) {
      await tx
        .insert(rolePermissions)
        .values(role.permissions.map((permissionId) => ({ orgId, roleId, permissionId })));
    }
    await tx
      .insert(roleScopes)
      .values(SCOPE_GROUPS.map((g) => ({ orgId, roleId, permGroup: g, scope: role.scopes[g] })));
    created.push({
      id: roleId,
      name: role.name,
      isOwner: role.isOwner,
      templateCode: role.templateCode,
    });
  }
  const ownerRole = created.find((r) => r.isOwner)!;

  const [user] = await tx
    .insert(users)
    .values({
      orgId,
      login: input.owner.login,
      passwordHash: input.owner.passwordHash,
      mustChangePassword: !input.owner.passwordless,
    })
    .returning({ id: users.id });
  const [employee] = await tx
    .insert(employees)
    .values({
      orgId,
      userId: user!.id,
      fullName: input.owner.fullName,
      shortName: shortName(input.owner.fullName),
      phone: input.owner.phone ?? null,
      roleId: ownerRole.id,
      createdBy,
      updatedBy: createdBy,
    })
    .returning({ id: employees.id });

  const policy = defaultOrgPolicy();
  await tx.insert(orgSettings).values({
    orgId,
    features: policy.features,
    remindDays: policy.remindDays,
    overdueRepeat: policy.overdueRepeat,
    telegramActions: policy.telegramActions,
    cpTgPay: policy.cpTgPay,
    cpTgDebt: policy.cpTgDebt,
    cpFilesUpload: policy.cpFilesUpload,
    digestTime: policy.digestTime,
    timezone: policy.timezone,
    confirmWaitDays: policy.confirmWaitDays,
    // Роль новых сотрудников — «Бухгалтер», как defaultRole в TemDB.json прототипа.
    defaultRoleId: created.find((r) => r.templateCode === 'acc')?.id ?? null,
    taskConfirm: policy.taskConfirm,
    reportConfirm: policy.reportConfirm,
    payBeforeSubmit: policy.payBeforeSubmit,
    inWorkStatus: policy.inWorkStatus,
    partialPay: policy.partialPay,
    pageSections: policy.pageSections,
    createdBy,
    updatedBy: createdBy,
  });
  // Показатели по умолчанию (ТЗ «Показатели контрагентов»): «Вести с» — месяц создания организации.
  const today = input.today ?? bishkekDate(new Date());
  const start = monthOf(today);
  const samples = await tx
    .insert(indicators)
    .values(
      DEFAULT_INDICATORS.map((i, n) => ({
        orgId,
        name: i.name,
        unit: i.unit,
        type: i.type,
        total: i.total,
        description: i.description,
        required: i.required,
        dueDay: i.dueDay,
        startMonth: start,
        scope: i.scope,
        autoNew: i.autoNew,
        taxRole: i.taxRole,
        sortOrder: n + 1,
        createdBy,
        updatedBy: createdBy,
      })),
    )
    .returning({ id: indicators.id, name: indicators.name });
  // Новая организация получает приветствие с опросником (задача 2.33, docs/decisions.md п. Г-4).
  await startOnboarding(tx, orgId);
  // Кто создал организацию и что появилось вместе с ней; учётная политика — запись с ключом org_id.
  await writeHistory(
    tx,
    {
      entity: 'organization',
      entityId: orgId,
      action: 'create',
      ...(input.lead?.docs ? { changes: [{ field: 'fromLead', to: input.owner.login }] } : {}),
    },
    ...created.map((r) => ({ entity: 'role' as const, entityId: r.id, action: 'create' as const })),
    { entity: 'user', entityId: user!.id, action: 'create' },
    { entity: 'employee', entityId: employee!.id, action: 'create' },
    { entity: 'org_settings', entityId: orgId, action: 'create' },
    ...samples.map((i) => ({
      entity: 'indicator' as const,
      entityId: i.id,
      action: 'create' as const,
      changes: [{ field: 'name', to: i.name }],
    })),
  );
  // Подписка — после записи «создана организация»: в истории она идёт следом.
  // ОТКЛОНЕНИЕ: docs/deviations.md#О-89
  const subscription =
    input.subscription === undefined
      ? {
          paidUntil: addDays(today, SUBSCRIPTION_LAUNCH_DAYS),
          free: true,
          reason: SUBSCRIPTION_NEW_ORG_FREE_REASON,
        }
      : input.subscription;
  if (subscription) await startOrgSubscription(tx, orgId, subscription);

  if (input.lead) {
    await connectLeadToOrganization(tx, { ...input.lead, orgId, orgName: input.name });
  }

  const result = { orgId, ownerUserId: user!.id, ownerEmployeeId: employee!.id, roles: created };
  if (input.within) await input.within(tx, result);
  return result;
}

/**
 * Номера всех организаций (функция app.org_ids, SECURITY DEFINER) для задач по расписанию и сводок
 * администратора платформы («Назначен» у видов отчётов): их обходят по одной, каждую — в своей
 * транзакции withOrgContext.
 */
export async function orgIds(db: Db): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(sql`select id from app.org_ids() as id`);
  return rows.map((r) => r.id);
}
