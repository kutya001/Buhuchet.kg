import {
  ACCOUNT_CARD_STATES,
  ACTIVITY_KINDS,
  ACCOUNT_STATUSES,
  FULL_NAME_MAX_LENGTH,
  isValidLogin,
  isValidOrgInn,
  LEAD_DOC_KINDS,
  LOGIN_MAX_LENGTH,
  normalizeLogin,
  ORG_LEGAL_FORMS,
  ORG_NAME_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  SESSION_END_REASONS,
  PASSWORD_MIN_LENGTH,
  type UiTextKey,
} from '@buhuchet/domain';
import { z } from 'zod';
import { NewOrgSubscriptionRequest } from './admin-subscriptions';
import { IsoDate, RecordAudit, RecordVersion, Uuid } from './common';
import { ContractorRow } from './contractors';
import { KbProgress } from './kb';
import { listPageSchema } from './list';
import { ReportRow } from './reports';
import { StatusHistoryEntry } from './status';

/**
 * Организация в Админке → «Организации» (ТЗ «Админка» → «Модуль организаций»; прототип
 * admin/accounts-orgs.js, renderOrgs): название, ИНН, логин владельца, адрес страницы, контрагентов и
 * активных сотрудников, статус. Дата регистрации — `audit.createdAt`.
 */
export const AdminOrganization = z.object({
  id: Uuid,
  name: z.string(),
  inn: z.string().nullable(),
  /** ОсОО или ИП (доработки 14.11.2026, блок 1); null — не указана. */
  legalForm: z.enum(ORG_LEGAL_FORMS).nullable(),
  slug: z.string(),
  /** null — у организации ещё нет владельца (не бывает у созданной Админкой). */
  ownerLogin: z.string().nullable(),
  /** Контрагентов не в архиве (как `cps` прототипа). */
  contractors: z.number().int().nonnegative(),
  /** Активных сотрудников. */
  employees: z.number().int().nonnegative(),
  /** Нет — заблокирована: сотрудники не входят, данные сохраняются. */
  active: z.boolean(),
  /** Пометка администратора у заблокированной. */
  blockedReason: z.string().nullable(),
  /** Демо-организация стенда: её не блокируют. */
  isDemo: z.boolean(),
  audit: RecordAudit,
  version: RecordVersion,
});
export type AdminOrganization = z.infer<typeof AdminOrganization>;

/** Страница списка организаций платформы: сортировка, страницы и фильтры — на сервере. */
export const AdminOrganizationList = listPageSchema(AdminOrganization);
export type AdminOrganizationList = z.infer<typeof AdminOrganizationList>;

/*
 * Админка → «Организации» → «Активность» (прототип v84, modules/activity.js — `renderOrgAct`): числа
 * организаций за день, неделю, месяц или год. Период — `ActivityPeriodParam` «Главной».
 */
const ActivityCount = z.number().int().nonnegative();

/** Строка списка: организация и её числа за период. */
export const OrgActivityRow = z.object({
  id: Uuid,
  name: z.string(),
  /** false — «Заблокирована». */
  active: z.boolean(),
  /** Последняя активность в периоде, «ГГГГ-ММ-ДД ЧЧ:ММ» по Бишкеку; null — «не было». */
  last: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
    .nullable(),
  /** Работали, пользователей. */
  users: ActivityCount,
  /** Действующих сотрудников. */
  staff: ActivityCount,
  days: ActivityCount,
  in: ActivityCount,
  n: ActivityCount,
  sub: ActivityCount,
  cps: ActivityCount,
});
export type OrgActivityRow = z.infer<typeof OrgActivityRow>;

export const OrgActivityList = listPageSchema(OrgActivityRow);

/** Плашки и столбики «Активности» организаций (прототип renderOrgAct). */
export const OrgActivityOverview = z.object({
  k: z.enum(ACTIVITY_KINDS),
  off: z.number().int(),
  from: IsoDate,
  to: IsoDate,
  today: IsoDate,
  /** Организаций всего и из них с активностью. */
  orgs: ActivityCount,
  active: ActivityCount,
  users: ActivityCount,
  in: ActivityCount,
  n: ActivityCount,
  sub: ActivityCount,
  cps: ActivityCount,
  /** Столбики «Действия по дням» (за год — по месяцам); за день — пусто. */
  buckets: z.array(z.object({ key: z.string(), value: ActivityCount })),
});
export type OrgActivityOverview = z.infer<typeof OrgActivityOverview>;

/**
 * Плашки над списком организаций (прототип renderOrgs): активных организаций, контрагентов на
 * платформе, учётных записей организаций, запросов на добавление в справочники.
 */
export const AdminOrgSummary = z.object({
  active: z.number().int().nonnegative(),
  contractors: z.number().int().nonnegative(),
  users: z.number().int().nonnegative(),
  requests: z.number().int().nonnegative(),
});
export type AdminOrgSummary = z.infer<typeof AdminOrgSummary>;

/**
 * Новая организация с владельцем (ТЗ: название, ИНН, ФИО владельца, логин владельца, временный
 * пароль — все обязательные). Адрес страницы подбирает сервер по названию.
 */
export const CreateOrganizationRequest = z.object({
  name: z.string().trim().min(1).max(ORG_NAME_MAX_LENGTH),
  inn: z.string().trim().max(20),
  ownerFullName: z.string().trim().min(1).max(FULL_NAME_MAX_LENGTH),
  ownerLogin: z.string().trim().min(1).max(LOGIN_MAX_LENGTH),
  // Не короче 8 символов, как у временного пароля сотрудника (docs/deviations.md, п. 17).
  temporaryPassword: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
  /** «Создать организацию» по заявке с сайта: заявка получит «Подключена» и ссылку (задача #165). */
  leadId: Uuid.optional(),
  /**
   * Блок «Подписка» (доработки 20.11.2026, блок 6, пункт 4): без него у организации «Нет подписки» —
   * владелец сначала увидит экран оплаты, сотрудники не войдут.
   */
  subscription: NewOrgSubscriptionRequest.optional(),
});
export type CreateOrganizationRequest = z.infer<typeof CreateOrganizationRequest>;

/** Организация создана. */
export const CreatedOrganization = z.object({ organization: AdminOrganization });
export type CreatedOrganization = z.infer<typeof CreatedOrganization>;

/** Заблокировать или разблокировать организацию: версия, которую видел администратор. */
export const OrganizationVersionRequest = z.object({ version: RecordVersion });
export type OrganizationVersionRequest = z.infer<typeof OrganizationVersionRequest>;

/**
 * Учётная запись в Админке → «Учётные записи» (ТЗ «Админка» → «Модуль учётных записей»; прототип
 * admin/accounts-orgs.js, renderAccounts): логин, ФИО, организация, роль, последний вход, статус. У
 * администратора платформы ФИО и роль — «Администратор платформы», организация — «Платформа».
 */
export const AdminUser = z.object({
  id: Uuid,
  login: z.string(),
  fullName: z.string(),
  /** null — администратор платформы. */
  orgId: Uuid.nullable(),
  orgName: z.string(),
  role: z.string(),
  isPlatformAdmin: z.boolean(),
  lastLoginAt: z.iso.datetime().nullable(),
  /** Заблокирована администратором платформы. */
  blocked: z.boolean(),
  /**
   * `blocked` — администратором платформы, `owner_blocked` — сотрудника заблокировал владелец
   * организации (docs/deviations.md, п. 49).
   */
  status: z.enum(ACCOUNT_STATUSES),
  audit: RecordAudit,
  version: RecordVersion,
});
export type AdminUser = z.infer<typeof AdminUser>;

/**
 * Карточка пользователя в Админке (ТЗ «Админка» → «Карточка пользователя», решение заказчика
 * 09.11.2026; прототип admin/admin-cards.js, accCard): всё по одной учётной записи одним ответом,
 * только для просмотра. Списки — первые 200 строк, `count` — настоящее число записей. Адреса IP,
 * токенов сеансов, паролей и текста сообщений бота в ответе нет.
 */
const cardList = <T extends z.ZodType>(row: T) =>
  z.object({ count: z.number().int(), rows: z.array(row) });

const AdminCardReport = z.object({
  id: Uuid,
  contractor: z.string(),
  type: z.string(),
  /** Вид периода (M, Q, Y…) и его начало: подпись периода собирает экран. */
  period: z.string(),
  periodStart: IsoDate,
  /** Дата события разового отчёта. */
  eventDate: IsoDate.nullable(),
  dueDate: IsoDate,
  status: z.string(),
});

export const AdminSession = z.object({
  id: Uuid,
  startedAt: z.iso.datetime(),
  /** Открыт — последнее обращение, закрыт — когда закрыт. */
  lastAt: z.iso.datetime(),
  /** «Действует до» — только у открытого сеанса. */
  till: z.iso.datetime().nullable(),
  /** «Браузер и система» по заголовку браузера; null — не узнаны. */
  device: z.string().nullable(),
  open: z.boolean(),
  endReason: z.enum(SESSION_END_REASONS).nullable(),
});
export type AdminSession = z.infer<typeof AdminSession>;

export const AdminUserCard = z.object({
  user: AdminUser,
  /** Состояния цветными метками: может быть несколько. */
  states: z.array(z.enum(ACCOUNT_CARD_STATES)),
  /** null — администратор платформы: у него только «Основное», «Сеансы» и «История». */
  employee: z
    .object({
      id: Uuid,
      shortName: z.string(),
      phone: z.string().nullable(),
      /** Телефон по маске страны; null — телефона нет. */
      phoneText: z.string().nullable(),
      isOwner: z.boolean(),
      loginFailures: z.number().int(),
      /** Предел неверных паролей подряд, после которого вход закрывается. */
      loginFailuresMax: z.number().int(),
      createdAt: z.iso.datetime(),
      telegram: z.object({ name: z.string(), linkedAt: z.iso.datetime() }).nullable(),
      /** Права роли по группам формы роли; `scope` — только у групп с областью. */
      roleGroups: z.array(
        z.object({
          group: z.string(),
          scope: z.enum(['all', 'own']).nullable(),
          permissions: z.array(z.string()),
        }),
      ),
    })
    .nullable(),
  work: z
    .object({
      contractors: cardList(
        z.object({
          id: Uuid,
          name: z.string(),
          inn: z.string().nullable(),
          regime: z.string().nullable(),
          serviceStatus: z.string(),
        }),
      ),
      due: cardList(AdminCardReport),
      inWork: cardList(AdminCardReport),
      overdue: cardList(AdminCardReport),
      done: cardList(AdminCardReport),
      tasks: cardList(
        z.object({
          id: Uuid,
          title: z.string(),
          contractor: z.string().nullable(),
          dueDate: IsoDate.nullable(),
          status: z.string(),
        }),
      ),
      kpi: cardList(
        z.object({
          id: Uuid,
          contractor: z.string(),
          indicator: z.string(),
          /** Значение с единицей, как на экране «Показателей». */
          value: z.string(),
          at: z.iso.datetime(),
        }),
      ),
      /** Месяц показателей (прошлый): «2026-10». */
      kpiMonth: z.string(),
    })
    .nullable(),
  sessions: z.object({
    open: z.number().int(),
    total: z.number().int(),
    /** Карточка своей учётной записи: «Завершить все сеансы» закрыта. */
    self: z.boolean(),
    rows: z.array(AdminSession),
  }),
  kb: z
    .object({
      /** Блок «Уровень знаний» с прогрессом по модулям; null — программы у сотрудника нет. */
      progress: KbProgress.nullable(),
      articles: cardList(
        z.object({
          id: z.string(),
          title: z.string(),
          section: z.string(),
          readAt: z.iso.datetime(),
        }),
      ),
      videos: cardList(
        z.object({
          id: z.string(),
          title: z.string(),
          secs: z.number(),
          pct: z.number(),
          lastAt: z.iso.datetime().nullable(),
          status: z.string(),
        }),
      ),
    })
    .nullable(),
  telegram: cardList(
    z.object({
      id: z.string(),
      at: z.iso.datetime(),
      kind: z.string(),
      status: z.string(),
      error: z.string().nullable(),
    }),
  ).nullable(),
  history: z.array(
    z.object({
      id: z.string(),
      at: z.iso.datetime(),
      /** Кто: сотрудник организации; null — система или администратор платформы (`actorAdmin`). */
      actor: z.string().nullable(),
      actorAdmin: z.boolean(),
      entity: z.string(),
      action: z.string(),
      /** Что изменено; «было → стало» — у полей, значения которых показывает «История». */
      changes: z.array(
        z.object({
          field: z.string(),
          from: z.union([z.string(), z.boolean()]).nullable(),
          to: z.union([z.string(), z.boolean()]).nullable(),
        }),
      ),
      reason: z.string().nullable(),
    }),
  ),
});
export type AdminUserCard = z.infer<typeof AdminUserCard>;

/** «Завершить все сеансы»: сколько сеансов ещё действовало. */
export const AdminSessionsEnded = z.object({ ended: z.number().int() });
export type AdminSessionsEnded = z.infer<typeof AdminSessionsEnded>;

/** Учётная запись по логину — для ссылки #accounts/<логин>. */
export const AdminUserLookup = z.object({ id: Uuid });
export type AdminUserLookup = z.infer<typeof AdminUserLookup>;

const Count = z.number().int().nonnegative();
const Money = z.number().int();
const Month = z.string().regex(/^\d{4}-\d{2}$/);

/**
 * Карточка организации в Админке (ТЗ «Админка» → «Карточка организации»; прототип
 * admin/admin-cards.js, orgCard): всё по одной организации-клиенту одним ответом, только просмотр.
 * Списки — первые 200 строк и настоящее число записей.
 */
/** Запись «Истории» карточки организации: организация, её настройки и роли. */
const OrgCardHistoryEntry = z.object({
  id: z.string(),
  at: z.iso.datetime(),
  actor: z.string().nullable(),
  actorAdmin: z.boolean(),
  entity: z.string(),
  action: z.string(),
  /** Название роли у записи о роли; у остальных — null. */
  subject: z.string().nullable(),
  changes: z.array(
    z.object({ field: z.string(), from: z.unknown().optional(), to: z.unknown().optional() }),
  ),
  reason: z.string().nullable(),
});

export const AdminOrgCard = z.object({
  org: AdminOrganization,
  profile: z.object({
    /** Форма и ОКПО (доработки 14.11.2026, блок 1): форму и ИНН меняет только администратор платформы. */
    legalForm: z.enum(ORG_LEGAL_FORMS).nullable(),
    okpo: z.string().nullable(),
    address: z.string().nullable(),
    /** Телефон по маске страны. */
    phone: z.string().nullable(),
    head: z.string().nullable(),
    /** Электронная почта организации (доработки 20.12.2026). */
    email: z.string().nullable(),
    hasLogo: z.boolean(),
    /** Счета организации строкой. */
    accounts: z.array(z.string()),
  }),
  /**
   * `passwordUnset` — владелец ещё не задал пароль по ссылке из Telegram (доработки 14.11.2026, блок 1);
   * `telegram` — у него привязан Telegram: «Отправить новую ссылку для пароля» доступна.
   */
  owner: z
    .object({
      userId: Uuid,
      login: z.string(),
      fullName: z.string(),
      passwordUnset: z.boolean(),
      telegram: z.boolean(),
    })
    .nullable(),
  /** Заявка с сайта, по которой создана организация; null — создана без заявки. */
  lead: z.object({ id: Uuid, title: z.string(), at: z.iso.datetime() }).nullable(),
  /** Документы заявки, по которой организацию одобрили (прототип v114 ocFiles); иначе пусто. */
  leadFiles: z.array(
    z.object({
      kind: z.enum(LEAD_DOC_KINDS),
      name: z.string(),
      bytes: Count,
      at: z.iso.datetime(),
    }),
  ),
  summary: z.object({
    staff: Count,
    staffBlocked: Count,
    contractors: z.object({ regular: Count, oneoff: Count, paused: Count, archived: Count }),
    /** Текущий месяц по Бишкеку. */
    month: Month,
    /**
     * Плитки «Отчёты» и «Просрочено» (доработки 20.11.2026, пакет 2, блок 1, пункт 4): все несданные —
     * «в этом месяце» и «позже», все просроченные на сегодня.
     */
    reports: z.object({ open: Count, month: Count, later: Count, overdue: Count }),
    tasks: Count,
    files: z.object({ count: Count, bytes: Count }),
    telegram: Count,
    logins30: Count,
  }),
  reports: z.object({
    /** Числа плиток-фильтров списка: «К сдаче», «В работе», «Сдано», «Просрочено», «Все». */
    plates: z.object({ due: Count, work: Count, done: Count, over: Count, all: Count }),
    /** Пустая вкладка: контрагентов без архива и у скольких есть действующее назначение. */
    contractors: Count,
    assigned: Count,
    taxpay: z.boolean(),
    confirm: z.boolean(),
    /** «Статус «В работе» у отчётов» и «Частичная оплата налога» организации: шкалы из трёх шагов. */
    inWork: z.boolean(),
    partPay: z.boolean(),
  }),
  money: z.object({
    feeMonth: z.object({ charged: Money, paid: Money }),
    feeYear: z.object({ charged: Money, paid: Money }),
    taxes: z.array(z.object({ month: Month, sum: Money, paid: Money })),
  }),
  /** null — у организации нет записи настроек (не бывает у созданной Админкой). */
  settings: z
    .object({
      reportConfirm: z.boolean(),
      confirmWaitDays: z.number().int(),
      taskConfirm: z.boolean(),
      payBeforeSubmit: z.boolean(),
      timezone: z.string(),
      features: z.record(z.string(), z.boolean()),
      reportTypes: z.array(z.string()),
      roles: z.array(
        z.object({
          id: Uuid,
          name: z.string(),
          isOwner: z.boolean(),
          permissions: Count,
          employees: Count,
        }),
      ),
      remindDays: z.array(z.number().int()),
      /** «Час напоминаний», ЧЧ:ММ. */
      digestTime: z.string(),
      /** День недельной сводки: 1 — понедельник … 7 — воскресенье. */
      weekDay: z.number().int(),
      overdueRepeat: z.boolean(),
    })
    .nullable(),
  files: z.object({
    byKind: z.array(z.object({ kind: z.string(), count: Count, bytes: Count })),
    recent: z.array(
      z.object({
        id: Uuid,
        name: z.string(),
        kind: z.string(),
        contractor: z.string().nullable(),
        by: z.string().nullable(),
        at: z.iso.datetime(),
        bytes: Count,
      }),
    ),
  }),
  history: z.array(OrgCardHistoryEntry),
  /** Блокировки и разблокировки организации — для «Блокировок с причинами» вкладки «Основное». */
  blocks: z.array(OrgCardHistoryEntry),
});
export type AdminOrgCard = z.infer<typeof AdminOrgCard>;

/** Организация по адресу страницы — для ссылки #orgs/<адрес>. */
export const AdminOrgLookup = z.object({ id: Uuid });
export type AdminOrgLookup = z.infer<typeof AdminOrgLookup>;

/** Страница списка учётных записей платформы: сортировка, страницы и фильтры — на сервере. */
export const AdminUserList = listPageSchema(AdminUser);
export type AdminUserList = z.infer<typeof AdminUserList>;

/** Заблокировать или разблокировать учётную запись: версия, которую видел администратор. */
export const AdminUserVersionRequest = z.object({ version: RecordVersion });
export type AdminUserVersionRequest = z.infer<typeof AdminUserVersionRequest>;

const message = (key: UiTextKey) => ({ message: key });

/**
 * Форма «Новая организация» (прототип admin/accounts-orgs.js, addOrgDlg; React Hook Form): «Введите
 * название», «ИНН — 14 цифр», «Введите ФИО», логин — латиница, цифры, точка, дефис, от 3 символов,
 * временный пароль — не короче `PASSWORD_MIN_LENGTH`. Сообщения — ключи словаря.
 */
export const NewOrganizationForm = z.object({
  name: z
    .string()
    .trim()
    .min(1, message('err.name_required'))
    .max(ORG_NAME_MAX_LENGTH, message('form.too_long')),
  inn: z.string().trim().refine(isValidOrgInn, message('err.inn_invalid')),
  ownerFullName: z
    .string()
    .trim()
    .min(1, message('err.owner_fio_required'))
    .max(FULL_NAME_MAX_LENGTH, message('form.too_long')),
  ownerLogin: z
    .string()
    .max(LOGIN_MAX_LENGTH, message('form.too_long'))
    .transform(normalizeLogin)
    .refine(isValidLogin, message('staff.err.login')),
  temporaryPassword: z
    .string()
    .min(PASSWORD_MIN_LENGTH, message('staff.err.password'))
    .max(PASSWORD_MAX_LENGTH, message('form.too_long')),
});
export type NewOrganizationFormInput = z.input<typeof NewOrganizationForm>;
export type NewOrganizationForm = z.output<typeof NewOrganizationForm>;

/** Строка «Сотрудников» карточки организации (доработки 20.11.2026, пакет 2, блок 1, пункт 5). */
export const AdminOrgStaffRow = z.object({
  userId: Uuid,
  fullName: z.string(),
  login: z.string(),
  role: z.string(),
  telegram: z.boolean(),
  lastLoginAt: z.iso.datetime().nullable(),
  states: z.array(z.enum(ACCOUNT_CARD_STATES)),
});
export type AdminOrgStaffRow = z.infer<typeof AdminOrgStaffRow>;
export const AdminOrgStaffList = listPageSchema(AdminOrgStaffRow);

/**
 * Столбцы «Контрагентов» карточки организации (прототип v150 ocGrids, oc-cps) — ключи общего списка
 * контрагентов. Фильтр, поиск, сортировка, группировка и «В Excel» — только по ним: телефоны, договоры
 * и контактные лица клиентов фирмы из Админки не читаются.
 */
export const ADMIN_ORG_CONTRACTOR_COLUMNS = [
  'name',
  'inn',
  'form',
  'regime',
  'responsible',
  'kind',
  'fee',
  'service',
] as const;

/** Строка «Контрагентов» карточки организации — только поля столбцов `ADMIN_ORG_CONTRACTOR_COLUMNS`. */
export const AdminOrgContractorRow = ContractorRow.pick({
  id: true,
  name: true,
  inn: true,
  form: true,
  regime: true,
  responsible: true,
  kind: true,
  tariff: true,
  serviceStatus: true,
  serviceSince: true,
});
export type AdminOrgContractorRow = z.infer<typeof AdminOrgContractorRow>;
export const AdminOrgContractorList = listPageSchema(AdminOrgContractorRow);

/**
 * Строка «По месяцам и видам отчётов» карточки организации (прототип v150 ocGrids, oc-rep): месяц срока,
 * вид отчёта, всего, сдано, просрочено.
 */
export const AdminOrgRepMonthRow = z.object({
  m: Month,
  t: z.string(),
  n: Count,
  done: Count,
  over: Count,
});
export type AdminOrgRepMonthRow = z.infer<typeof AdminOrgRepMonthRow>;
export const AdminOrgRepMonthList = listPageSchema(AdminOrgRepMonthRow);

/** Плитка-фильтр списка «Отчёты» карточки организации. */
export const AdminOrgReportPlate = z.object({
  plate: z.enum(['due', 'work', 'done', 'over', 'all']).default('due'),
});
export type AdminOrgReportPlate = z.infer<typeof AdminOrgReportPlate>;

/**
 * Окно «Отчёт» карточки организации — только просмотр (доработки 20.11.2026, пакет 2, блок 1, пункт 3;
 * прототип v150 ocRepWin): строка списка, «История статусов» и файлы отчёта (без ключей хранилища).
 */
export const AdminOrgReport = ReportRow.extend({
  statusHistory: z.array(StatusHistoryEntry),
  files: z.array(
    z.object({
      id: Uuid,
      name: z.string(),
      bytes: Count,
      contentType: z.string(),
      by: z.string().nullable(),
      at: z.iso.datetime(),
    }),
  ),
});
export type AdminOrgReport = z.infer<typeof AdminOrgReport>;
