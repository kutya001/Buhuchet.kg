import {
  auditActorName,
  bishkekDate,
  formatPhone,
  initialPeriods,
  officeBenefitChanges,
  RecordNotFoundError,
  serviceState,
  type BizSize,
  type ContractorGkedConfirmation,
  type ContractorKind,
  type ContractorRegistration,
  type ContractorUsage,
  type FirstMonthMode,
  type GkedDicts,
  type GkedRule,
  type HistoryChange,
  type IsoDate,
  type ListQuery,
  type ReportKind,
  type ServiceStatus,
  type SingleTaxSubject,
  type SocfundChoice,
  type SocfundFlags,
  type SocfundTariffId,
  type TariffPeriod,
  type YearMonth,
  feeImpact,
} from '@buhuchet/domain';
import { and, asc, count, eq, inArray, ne, sql, type SQL, isNotNull, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Tx } from '../client';
import { monthLock } from '../mgmt/closing/month-lock';
import { flushInfoLog } from './contractor-info';
import { gkedIndexOf } from '../platform-dicts/gked';
import { FEE_DEBT, feeDebtTable, feeSubject, saveFeeLate } from '../fees/fees';
import { shiftFirstPeriod } from './contractor-start';
import { contractorHasMoney, syncMoneyHolders } from '../money/money-tax';
import { SOCFUND_LIST, socfundListTable } from '../money/socfund';
import { updateWithHistory, writeHistory } from '../history';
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
  contractorBases,
  contractorBenefits,
  contractorGkedExtra,
  contractorPages,
  contractors,
  contractorTelegramLinks,
  contractorTariffs,
  employees,
  files,
  gkedItems,
  moneyAllocations,
  moneyOperations,
  oneOffServices,
  ownershipForms,
  platformReference,
  projects,
  assignments,
  reportBases,
  reports,
  reportTypeRegimes,
  reportTypes,
  singleTaxRates,
  statusHistory,
  taxBenefitOffices,
  taxBenefits,
  taxOffices,
  taxRegimes,
  tasks,
} from '../schema';
import {
  contractorReportCount,
  moveUnfinishedReports,
  redueContractorReports,
  statusRulesByPeriod,
  type RedueTexts,
} from '../reports/reports';
import { dateLiteral, textLiteral } from '../sql-text';
import { ALL_PHONES, CONTACT_EMAIL, contractEndsSoon, CONTRACT_ENDS } from './contractor-lists';
import { phoneCodes, type AuditRecord } from '../staff/staff';
import { moveContractorTasks } from '../tasks/tasks';
import { actingId, actingName, mineSql } from '../staff/substitutions';

/**
 * Модуль «Контрагенты»: контрагенты организации из контекста `withOrgContext` (RLS) с дополнительными
 * ГКЭД, льготами, основаниями и первой записью журнала тарифов. Область «Свои контрагенты» приходит
 * условием `scope` (`contractorScope`): контрагент вне неё — «не найден», как чужой организации.
 * История — в `audit_log` (entity `contractor`, `contractor_id`), закрепление — изменением поля
 * `responsibleEmployeeId` (docs/decisions.md).
 */

/** Значения полей контрагента, которые задаёт форма (создание и «Изменить»). */
export interface ContractorFields {
  name: string;
  inn: string;
  phone: string;
  kind: ContractorKind;
  formCode: string;
  regimeCode: string | null;
  regime2Code: string | null;
  gked: string | null;
  gkedExtra: string[];
  taxOfficeCode: string | null;
  bizSize: BizSize;
  benefits: { code: string; validFrom: IsoDate | null; validTo: IsoDate | null }[];
  bases: string[];
  responsibleEmployeeId: string | null;
  head: string;
  contact: string;
  contractNo: string;
  contractDate: IsoDate | null;
  note: string;
  registration: ContractorRegistration;
  startDate: IsoDate;
  firstMonthMode: FirstMonthMode;
  feeDay: number;
  paysTo: 'emp' | 'org';
  gkedConfirmation: ContractorGkedConfirmation | null;
  /**
   * Признаки для тарифа Соцфонда и выбранный тариф (docs/decisions.md п. А-3); не переданы — признаки
   * не указаны и тарифа нет (так создают контрагентов тесты модулей, которым тариф не нужен).
   */
  socfundFlags?: SocfundFlags;
  socfundTariff?: SocfundChoice | null;
}

/** Первая запись журнала тарифов: сумма в тыйынах, периодичность и месяц (первое число). */
export interface ContractorTariffInput {
  amount: number;
  period: TariffPeriod;
  validFrom: IsoDate;
  note: string;
}

export interface ContractorRecord {
  id: string;
  name: string;
  inn: string;
  phone: string;
  phoneText: string;
  kind: ContractorKind;
  /** С какого месяца разовый, если переведён из постоянных (доработки 25.12.2026, часть 2, П2); иначе null. */
  oneOffSince: YearMonth | null;
  form: { code: string; name: string; declarationFor: 'org' | 'ip' };
  regime: { code: string; name: string } | null;
  regime2: { code: string; name: string } | null;
  gked: { code: string; name: string } | null;
  gkedExtra: { code: string; name: string }[];
  taxOffice: { code: string; name: string } | null;
  bizSize: BizSize;
  /** `byOffice` — статус ставит УГНС контрагента (метка «по УГНС» в окне «Льготы и особые статусы»). */
  benefits: {
    code: string;
    name: string;
    validFrom: IsoDate | null;
    validTo: IsoDate | null;
    byOffice: boolean;
  }[];
  bases: { code: string; name: string }[];
  responsible: { id: string; shortName: string; active: boolean } | null;
  head: string;
  contact: string;
  contractNo: string;
  contractDate: IsoDate | null;
  note: string;
  registration: ContractorRegistration;
  startDate: IsoDate;
  firstMonthMode: FirstMonthMode;
  feeDay: number;
  paysTo: 'emp' | 'org';
  needReceiptFile: boolean;
  /** «Файл при оплате налога: обязательно требовать» (доработки 05.12.2026). */
  needPayFile: boolean;
  /**
   * Создан из свидетельства и выписки с документами (прототип `c.regFiles`): у блока «Регистрационные
   * данные» карточки подпись «из свидетельства и выписки». Удаление документов её не снимает — в
   * прототипе `regFiles` тоже остаётся (удалённый файл остаётся записью в `files`).
   */
  regdocs: boolean;
  /** «Платит одной суммой»: налоги и обслуживание вместе (задача 2.21). */
  oneSum: boolean;
  serviceStatus: ServiceStatus;
  /** Действующая ставка обслуживания (последняя с месяцем не позже текущего); null — нет. */
  tariff: { amount: number; period: TariffPeriod; validFrom: IsoDate } | null;
  gkedConfirmation: (ContractorGkedConfirmation & { by: string }) | null;
  socfundFlags: SocfundFlags;
  socfundTariff: SocfundChoice | null;
  /** Просроченных отчётов (у приостановленного — 0): «просрочено отчётов: N» и счётчик вкладки. */
  overdue: number;
  /** Есть отчёты: «Удалить» недоступно, только «В архив». */
  hasReports: boolean;
  /** Уже перерегистрирован: есть новая карточка (версия 223, П6). */
  reregistered: boolean;
  audit: AuditRecord;
  version: number;
}

/** Строка списка контрагентов. */
export interface ContractorRow {
  id: string;
  name: string;
  inn: string;
  phone: string;
  phoneText: string;
  kind: ContractorKind;
  form: string;
  regime: string | null;
  /** Код режима — окно «Перевести в постоянное обслуживание» подставляет его. */
  regimeCode: string | null;
  regime2: string | null;
  benefits: string | null;
  gked: { code: string; name: string } | null;
  gkedExtra: string | null;
  taxOffice: string | null;
  serviceStatus: ServiceStatus;
  responsible: { id: string; shortName: string } | null;
  startDate: IsoDate;
  contractNo: string;
  contractDate: IsoDate | null;
  head: string;
  /** «Договор до» и «Договор заканчивается» действующего договора, почта основного контакта (П10). */
  contractEnds: IsoDate | null;
  contractSoon: boolean;
  contactEmail: string;
  contact: string;
  /** «Примечание» — скрытый столбец (доработки 20.12.2026, П5; прототип v214 cpCols `note`). */
  note: string;
  /** Ставка: действующая, а без неё — ближайшая будущая (`from` — её месяц); null — ставки нет. */
  tariff: { amount: number; period: TariffPeriod; from: YearMonth } | null;
  /**
   * Долг за обслуживание (прототип derive: `c.feeDebt`); null — плата не видна (нет права или функция
   * выключена) — его в запросе нет.
   */
  feeDebt: number | null;
  /** Досчитано задним числом, срок впереди: в столбце долга, не красное; null — плата не видна. */
  feeSoon: number | null;
  /** Есть начисление больше 0 (прототип `feeAccOk`); null — плата не видна. */
  feeCharged: boolean | null;
  /** Аванс за обслуживание (версия 223, П8); null — плата не видна. */
  feeAdvance: number | null;
  /** «Свободный остаток» (Н-98); null — столбца нет или контрагент вне области денег. */
  free: number | null;
  /** Неоплаченные налоги архивного (версия 223, П1); null — не архивный или вне области денег. */
  taxOwed: number | null;
  /** «Платит одной суммой»: налоги и обслуживание вместе (задача 2.21). */
  oneSum: boolean;
  /** «Файл при поступлении обязателен» (задача 2.19). */
  needReceiptFile: boolean;
  /** «Файл к оплате налога обязателен» (доработки 05.12.2026). */
  needPayFile: boolean;
  /**
   * Тариф Соцфонда (прототип cpCols, «Тариф Соцфонда» и «Тариф под вопросом»): выбранный (`id` null —
   * не определён) и «под вопросом»; null — тариф контрагенту не нужен.
   */
  socfund: { id: SocfundTariffId | null; short: string; total: string; ask: boolean } | null;
  /** Просроченных отчётов (прототип c.overdue): у приостановленного — 0. */
  overdue: number;
  /** Незавершённых отчётов: ещё не сданы и не «Не требуется» (карточка сотрудника, «Несданных»). */
  openReports: number;
  /** Видов отчётов: действующие назначения (прототип nrep). */
  reportTypes: number;
  /** Аудит полей (доработки 20.12.2026, П5): размер бизнеса и счётчики; null — столбца нет у сотрудника. */
  bizSize: BizSize;
  reportsAll: number;
  reportsDone: number;
  nextDue: IsoDate | null;
  tasksOpen: number | null;
  projectsCount: number | null;
  filesCount: number | null;
  pageOn: boolean | null;
  telegramOn: boolean | null;
  /** Есть отчёты: контрагента можно только отправить в архив, не удалить. */
  hasReports: boolean;
  /** Уже перерегистрирован: есть новая карточка (доработки 26.12.2026, П6). */
  reregistered: boolean;
  /**
   * Когда и кто поставил нынешний статус обслуживания (дата под шкалой в столбце): последняя смена
   * статуса, без смен — создание контрагента (прототип statusHist('svc'), «Начало обслуживания»).
   */
  serviceSince: { at: Date; by: string | null };
  audit: AuditRecord;
  version: number;
}

const regime1 = alias(taxRegimes, 'regime1');
const regime2 = alias(taxRegimes, 'regime2');
const responsible = alias(employees, 'responsible');
const creator = alias(employees, 'cp_creator');
const updater = alias(employees, 'cp_updater');

/**
 * Область «Свои контрагенты»: только закреплённые за сотрудником; null — «Все контрагенты» (вся
 * организация, её отсекает RLS). Вместе с контрагентами того, кого сотрудник сегодня замещает (версия 223, П4).
 */
export function contractorScope(ownEmployeeId: string | null): SQL | undefined {
  return ownEmployeeId ? mineSql(contractors.responsibleEmployeeId, ownEmployeeId) : undefined;
}

/** Область «Свои контрагенты» группы «Проекты»: заместителю проекты не переходят (версия 223, П4). */
export function projectContractorScope(ownEmployeeId: string | null): SQL | undefined {
  return ownEmployeeId ? eq(contractors.responsibleEmployeeId, ownEmployeeId) : undefined;
}

/**
 * Ставка: действующая — последняя запись журнала с месяцем не позже месяца `today`. С `next` — для строки
 * списка (прототип `cpCols`, столбец «Стоимость обслуживания»: `curTariff(c)` или первая будущая): без
 * действующей — ближайшая будущая («5 000 / мес с января 2027»). Сортировка и фильтр столбца — по
 * действующей (`val` прототипа).
 */
function tariffOf(today: IsoDate, field: 'amount' | 'period' | 'from', next = false) {
  const column =
    field === 'amount'
      ? contractorTariffs.amount
      : field === 'period'
        ? contractorTariffs.period
        : contractorTariffs.validFrom;
  const month = sql`date_trunc('month', ${today}::date)::date`;
  if (!next)
    return sql`(select ${column} from ${contractorTariffs} where ${contractorTariffs.contractorId} = ${contractors.id} and ${contractorTariffs.validFrom} <= ${month} order by ${contractorTariffs.validFrom} desc, ${contractorTariffs.createdAt} desc limit 1)`;
  return sql`(select ${column} from ${contractorTariffs} where ${contractorTariffs.contractorId} = ${contractors.id} order by (${contractorTariffs.validFrom} > ${month}), abs(${contractorTariffs.validFrom} - ${month}), ${contractorTariffs.createdAt} desc limit 1)`;
}

/** У контрагента в журнале тарифов нет ни одной ставки (плашка «Без стоимости обслуживания»). */
const NO_TARIFF = sql`not exists (select 1 from ${contractorTariffs} where ${contractorTariffs.contractorId} = ${contractors.id})`;

const BENEFIT_NAMES = sql<
  string | null
>`(select string_agg(${taxBenefits.name}, ', ' order by ${taxBenefits.sortOrder}) from ${contractorBenefits} join ${taxBenefits} on ${taxBenefits.code} = ${contractorBenefits.benefitCode} where ${contractorBenefits.contractorId} = ${contractors.id})`;

const GKED_EXTRA_CODES = sql<
  string | null
>`(select string_agg(${contractorGkedExtra.gked}, ', ' order by ${contractorGkedExtra.sortOrder}) from ${contractorGkedExtra} where ${contractorGkedExtra.contractorId} = ${contractors.id})`;

/** «001 · Октябрьский» — код ГНС и краткое название (прототип ugnsLabel). */
const TAX_OFFICE_LABEL = sql<
  string | null
>`case when ${taxOffices.code} is null then null else coalesce(${taxOffices.gnsCode} || ' · ', '') || ${taxOffices.shortName} end`;

const OPEN_STATUSES = sql.join(['todo', 'in_progress', 'needs_fix'].map(textLiteral), sql`, `);

/**
 * Просроченных отчётов (прототип derive: c.overdue, как вкладка «Просрочено»): несданные со сдачей, срок
 * прошёл; у приостановленного контрагента просрочки нет. Значение — литералами: столбец входит и в
 * группировку списка.
 */
function overdueCount(today: IsoDate): SQL<number> {
  return sql<number>`(case when ${contractors.serviceStatus} = 'paused' then 0 else (select count(*)::int from ${reports} where ${reports.contractorId} = ${contractors.id} and not ${reports.superseded} and ${reports.act} <> 'pay' and ${reports.status} in (${OPEN_STATUSES}) and ${reports.dueDate} < ${dateLiteral(today)}) end)`;
}

/**
 * «Свободный остаток» (аудит 06.12, Н-98; прототип derive: `c.free`) — то же, что `contractorMoney(…).free`
 * (@buhuchet/domain, money/tax.ts) одним выражением для списка: деньги на счетах (`availableOf`) минус
 * неоплаченные налоги (сумма больше 0, не «Сдача», не «Не требуется», без прежних версий). Распределение
 * по отчётам в `contractorMoney` расходует деньги до нуля, поэтому итог — разность, но не меньше 0; без
 * долгов по налогам — сами деньги (даже ниже 0). Совпадение с `contractorMoney` проверяет тест.
 */
const FREE_AVAILABLE = sql`(select coalesce(sum(case when ${moneyOperations.kind} in ('in', 'back', 'corr') then ${moneyOperations.amount} else -${moneyOperations.amount} end) filter (where ${moneyOperations.kind} <> 'xfer' and not ${moneyOperations.self}), 0) from ${moneyOperations} where ${moneyOperations.orgId} = ${contractors.orgId} and ${moneyOperations.contractorId} = ${contractors.id} and ${moneyOperations.cancelledAt} is null)`;
const FREE_NEEDS = sql`(select coalesce(sum(greatest(0, ${reports.amount} - ${reports.paid})), 0) from ${reports} where ${reports.orgId} = ${contractors.orgId} and ${reports.contractorId} = ${contractors.id} and not ${reports.superseded} and ${reports.act} <> 'sub' and ${reports.status} <> 'not_required' and ${reports.amount} > 0)`;
export const CONTRACTOR_FREE = sql<number>`(select case when n.needs = 0 then n.avail else greatest(0, n.avail - n.needs) end from (select ${FREE_AVAILABLE} as avail, ${FREE_NEEDS} as needs) n)`;

/**
 * Неоплаченные налоги, которые ещё не получены (версия 223, П1): то же, что сумма `taxLeftOf` (money/money-tax.ts)
 * по отчётам контрагента, одним выражением для списка. Совпадение проверяет тест.
 */
const ARCHIVED_TAX_OWED = sql<number>`(select coalesce(sum(greatest(0, r.amount - greatest(r.paid, coalesce((select sum(a.amount) from ${moneyAllocations} a join ${moneyOperations} o on o.id = a.operation_id where a.report_id = r.id and o.kind = 'in' and o.cancelled_at is null), 0)))), 0) from ${reports} r where r.org_id = ${contractors.orgId} and r.contractor_id = ${contractors.id} and not r.superseded and r.act <> 'sub' and r.status <> 'not_required' and r.amount > 0)`;

/** Незавершённых отчётов (как при передаче дел): ещё не «Сдан» и не «Не требуется». */
const OPEN_REPORTS = sql<number>`(select count(*)::int from ${reports} where ${reports.contractorId} = ${contractors.id} and not ${reports.superseded} and ${reports.status} not in ('submitted', 'not_required'))`;

/** Видов отчётов: действующие (не снятые) назначения. */
const REPORT_TYPES = sql<number>`(select count(*)::int from ${assignments} where ${assignments.contractorId} = ${contractors.id} and ${assignments.endedOn} is null)`;

/*
 * Аудит полей списка (доработки 20.12.2026, П5; прототип v214 cpCols `rall`, `rwork`, `rdone`, `rnext`,
 * `ctask`, `cproj`, `cfile`, `pgon`, `tgcp`, `size`): счётчики считает сервер подзапросом в той же странице.
 */
/** «Отчётов всего»: созданные отчёты контрагента, кроме «Не требуется» и прежних версий. */
const REPORTS_ALL = sql<number>`(select count(*)::int from ${reports} where ${reports.contractorId} = ${contractors.id} and not ${reports.superseded} and ${reports.status} <> 'not_required')`;

/** «Сдано в этом месяце»: дата «Сдан» в текущем месяце по Бишкеку (литералом — столбец входит в группировку). */
function reportsDoneMonth(today: IsoDate): SQL<number> {
  const from = dateLiteral(`${today.slice(0, 7)}-01`);
  return sql<number>`(select count(*)::int from ${reports} where ${reports.contractorId} = ${contractors.id} and not ${reports.superseded} and ${reports.submittedOn} >= ${from} and ${reports.submittedOn} < (${from} + interval '1 month')::date)`;
}

/** «Ближайший срок сдачи»: самый ранний срок несданного отчёта (прототип `next` — среди «К сдаче» и «В работе»). */
const NEXT_DUE = sql<
  string | null
>`(select min(${reports.dueDate}) from ${reports} where ${reports.contractorId} = ${contractors.id} and not ${reports.superseded} and ${reports.status} in (${OPEN_STATUSES}))`;

/** «Задач открыто»: «К выполнению», «В работе», «На доработке» (`taskOpen`); кто видит контрагента, видит и его задачи. */
const TASKS_OPEN = sql<number>`(select count(*)::int from ${tasks} where ${tasks.contractorId} = ${contractors.id} and ${tasks.status} in ('todo', 'in_progress', 'rework'))`;

/** «Проектов» у контрагента, которые видит сотрудник (`visible` — условие модуля «Проекты»). */
const projectsCount = (visible: SQL | undefined) =>
  sql<number>`(select count(*)::int from ${projects} where ${projects.contractorId} = ${contractors.id}${visible ? sql` and ${visible}` : sql``})`;

/** «Страница контрагента»: страница по ссылке включена. */
const PAGE_ON = sql<boolean>`exists (select 1 from ${contractorPages} where ${contractorPages.contractorId} = ${contractors.id} and ${contractorPages.enabled})`;

/** «Telegram»: хотя бы один клиент контрагента привязал Telegram. */
const TELEGRAM_ON = sql<boolean>`exists (select 1 from ${contractorTelegramLinks} where ${contractorTelegramLinks.contractorId} = ${contractors.id} and ${contractorTelegramLinks.status} = 'on')`;

/** «Файлов»: файлы контрагента, которые видит сотрудник (`visible` — условие файлового менеджера). */
const filesCount = (visible: SQL) =>
  sql<number>`(select count(*)::int from ${files} where ${files.contractorId} = ${contractors.id} and ${visible})`;

/** Какие счётчики аудита полей есть в списке: по функциям организации и правам сотрудника. */
export interface ContractorAuditOptions {
  /** Условие видимых файлов (файловый менеджер); null — функция «Файлы» выключена или нет права. */
  files: SQL | null;
  /** Модуль «Задачи» включён. */
  tasks: boolean;
  /**
   * «Проекты контрагентов» включены и есть право «Просматривать проекты»: условие видимых проектов (над
   * `projects` и контрагентом; undefined — все); null — столбца нет.
   */
  projects: { visible: SQL | undefined } | null;
  /** «Страница контрагента по ссылке» включена: столбцы «Страница контрагента» и «Telegram». */
  page: boolean;
}

/** Поля строки для счётчиков аудита полей (П5): без опции — только всегда доступные. */
function auditRowFields(today: IsoDate, audit: ContractorAuditOptions | null | undefined) {
  return {
    bizSize: contractors.bizSize,
    reportsAll: REPORTS_ALL,
    reportsDone: reportsDoneMonth(today),
    nextDue: NEXT_DUE,
    ...(audit?.tasks ? { tasksOpen: TASKS_OPEN } : {}),
    ...(audit?.projects ? { projectsCount: projectsCount(audit.projects.visible) } : {}),
    ...(audit?.files ? { filesCount: filesCount(audit.files) } : {}),
    ...(audit?.page ? { pageOn: PAGE_ON, telegramOn: TELEGRAM_ON } : {}),
  };
}

/** Контрагент среди `ids` (литералами — столбец входит в группировку); пусто — ни один. */
function idIn(ids: readonly string[]): SQL {
  return ids.length
    ? sql`${contractors.id} in (${sql.join(
        ids.map((id) => sql`${textLiteral(id)}::uuid`),
        sql`, `,
      )})`
    : sql`false`;
}

/** Последняя смена статуса обслуживания: поле записи «Истории статусов». */
const lastServiceStatus = (field: SQL) =>
  sql`(select ${field} from ${statusHistory} where ${statusHistory.orgId} = ${contractors.orgId} and ${statusHistory.scale} = 'service' and ${statusHistory.entityId} = ${contractors.id} order by ${statusHistory.at} desc, ${statusHistory.id} desc limit 1)`;
const SERVICE_AT = lastServiceStatus(sql`${statusHistory.at}`);
const SERVICE_USER = lastServiceStatus(sql`${statusHistory.actorUserId}`);
const SERVICE_USER_NAME = lastServiceStatus(
  sql`(select e.short_name from ${employees} e where e.user_id = ${statusHistory.actorUserId})`,
);

function rowFields(today: IsoDate) {
  return {
    id: contractors.id,
    name: contractors.name,
    inn: contractors.inn,
    phone: contractors.phone,
    kind: contractors.kind,
    form: ownershipForms.name,
    regime: regime1.name,
    regimeCode: contractors.regimeCode,
    regime2: regime2.name,
    benefits: BENEFIT_NAMES,
    gked: contractors.gked,
    gkedName: gkedItems.name,
    gkedExtra: GKED_EXTRA_CODES,
    taxOffice: TAX_OFFICE_LABEL,
    serviceStatus: contractors.serviceStatus,
    responsibleId: contractors.responsibleEmployeeId,
    responsibleName: responsible.shortName,
    startDate: contractors.startDate,
    contractNo: contractors.contractNo,
    contractDate: contractors.contractDate,
    contractEnds: CONTRACT_ENDS,
    contractSoon: contractEndsSoon(today),
    contactEmail: CONTACT_EMAIL,
    head: contractors.head,
    contact: contractors.contact,
    note: contractors.note,
    oneSum: contractors.oneSum,
    needReceiptFile: contractors.needReceiptFile,
    needPayFile: contractors.needPayFile,
    tariffAmount: sql<number | null>`${tariffOf(today, 'amount', true)}`.mapWith((v) =>
      v == null ? null : Number(v),
    ),
    tariffPeriod: sql<TariffPeriod | null>`${tariffOf(today, 'period', true)}`,
    tariffFrom: sql<string | null>`${tariffOf(today, 'from', true)}`,
    overdue: overdueCount(today),
    openReports: OPEN_REPORTS,
    reportTypes: REPORT_TYPES,
    hasReports: sql<boolean>`exists (select 1 from ${reports} where ${reports.contractorId} = ${contractors.id})`,
    reregistered: sql<boolean>`exists (select 1 from contractors rn where rn.previous_contractor_id = "contractors"."id")`,
    serviceAt: SERVICE_AT,
    serviceUser: SERVICE_USER,
    serviceUserName: SERVICE_USER_NAME,
    createdAt: contractors.createdAt,
    createdBy: contractors.createdBy,
    createdByName: creator.shortName,
    updatedAt: contractors.updatedAt,
    updatedBy: contractors.updatedBy,
    updatedByName: updater.shortName,
    version: contractors.version,
  };
}

/**
 * Контрагенты со справочными названиями, ответственным и именами «Создал» и «Изменил»; `sf` — тариф
 * Соцфонда, `fd` — долг за обслуживание (`feeDebtTable`), если плата видна.
 */
function fromContractors(tx: Tx, fields: object, sf?: SQL, fd?: SQL | null) {
  const q = tx
    .select(fields as Record<string, SQL>)
    .from(contractors)
    .innerJoin(ownershipForms, eq(ownershipForms.code, contractors.formCode))
    .leftJoin(regime1, eq(regime1.code, contractors.regimeCode))
    .leftJoin(regime2, eq(regime2.code, contractors.regime2Code))
    .leftJoin(gkedItems, eq(gkedItems.code, contractors.gked))
    .leftJoin(taxOffices, eq(taxOffices.code, contractors.taxOfficeCode))
    .leftJoin(responsible, eq(responsible.id, contractors.responsibleEmployeeId))
    .leftJoin(creator, eq(creator.userId, contractors.createdBy))
    .leftJoin(updater, eq(updater.userId, contractors.updatedBy))
    .$dynamic();
  const withSf = sf ? q.leftJoin(sf, sql`${SOCFUND_LIST.id} = ${contractors.id}`) : q;
  return fd ? withSf.leftJoin(fd, sql`${FEE_DEBT.id} = ${contractors.id}`) : withSf;
}

/**
 * Долг за обслуживание строки: 0, если долга нет (контрагента нет в таблице `fd`). У архивного — всё
 * неоплаченное, и со сроком впереди: новых сроков у него не будет (версия 223, П1; прототип `cpOwed`).
 */
const FEE_DEBT_VALUE = sql<number>`coalesce(case when ${contractors.serviceStatus} = 'archived' then ${FEE_DEBT.owed} else ${FEE_DEBT.debt} end, 0)`;
/** Досчитано задним числом со сроком впереди (доработки 10.12.2026, блок 2, пункт 6). */
const FEE_SOON_VALUE = sql<number>`case when ${contractors.serviceStatus} = 'archived' then 0 else coalesce(${FEE_DEBT.soon}, 0) end`;
/**
 * Столбец «Долг за обслуживание» — просроченный и досчитанный вместе (прототип v202: `feeDebt + feeSoon`);
 * красным — только просроченный, «Должники» — по нему же.
 */
const FEE_SHOWN_VALUE = sql<number>`(${FEE_DEBT_VALUE} + ${FEE_SOON_VALUE})`;
/** Есть начисления за обслуживание: строка в таблице `fd` с `charged`. */
const FEE_CHARGED_VALUE = sql<boolean>`coalesce(${FEE_DEBT.charged}, false)`;

/** Таблицы списка: тариф Соцфонда (`socfundListTable`) и, если плата видна, долг за обслуживание. */
interface ListTables {
  sf: SQL;
  fd: SQL | null;
}

async function listTables(
  tx: Tx,
  o: Pick<ContractorListOptions, 't' | 'today' | 'fee'>,
): Promise<ListTables> {
  const [sf, fd] = await Promise.all([
    socfundListTable(tx, o.t),
    o.fee ? feeDebtTable(tx, o.today) : null,
  ]);
  return { sf, fd };
}

const contractorListFrom =
  (tx: Tx, tables: ListTables): ListFrom =>
  (fields) =>
    fromContractors(tx, fields, tables.sf, tables.fd);

/** Поля тарифа Соцфонда строки списка. */
const SOCFUND_ROW = {
  sfTariff: SOCFUND_LIST.tariff,
  sfName: SOCFUND_LIST.name,
  sfTotal: SOCFUND_LIST.total,
  sfAsk: SOCFUND_LIST.ask,
};

function socfundOfRow(r: Record<string, unknown>): ContractorRow['socfund'] {
  if (r.sfTariff == null) return null;
  return {
    id: r.sfTariff === 'none' ? null : (r.sfTariff as SocfundTariffId),
    short: r.sfName as string,
    total: r.sfTotal as string,
    ask: r.sfAsk === 'yes',
  };
}

type RowData = Record<keyof ReturnType<typeof rowFields>, unknown> & {
  feeDebt?: unknown;
  feeSoon?: unknown;
  feeCharged?: unknown;
  feeAdvance?: unknown;
  free?: unknown;
  taxOwed?: unknown;
} & Partial<Record<keyof ReturnType<typeof auditRowFields>, unknown>>;

type PhoneCodes = Awaited<ReturnType<typeof phoneCodes>>;

function auditOf(r: RowData): AuditRecord {
  return {
    createdAt: r.createdAt as Date,
    createdBy: auditActorName(r.createdBy as string | null, r.createdByName as string | null),
    updatedAt: r.updatedAt as Date,
    updatedBy: auditActorName(r.updatedBy as string | null, r.updatedByName as string | null),
  };
}

function toRow(r: RowData, codes: PhoneCodes): Omit<ContractorRow, 'socfund'> {
  const gked = r.gked as string | null;
  const responsibleId = r.responsibleId as string | null;
  return {
    id: r.id as string,
    name: r.name as string,
    inn: r.inn as string,
    phone: r.phone as string,
    phoneText: formatPhone(r.phone as string, codes),
    kind: r.kind as ContractorKind,
    form: r.form as string,
    regime: r.regime as string | null,
    regimeCode: r.regimeCode as string | null,
    regime2: r.regime2 as string | null,
    benefits: r.benefits as string | null,
    gked: gked ? { code: gked, name: (r.gkedName as string | null) ?? '' } : null,
    gkedExtra: r.gkedExtra as string | null,
    taxOffice: r.taxOffice as string | null,
    serviceStatus: r.serviceStatus as ServiceStatus,
    responsible: responsibleId
      ? { id: responsibleId, shortName: (r.responsibleName as string | null) ?? '' }
      : null,
    startDate: r.startDate as IsoDate,
    contractNo: r.contractNo as string,
    contractDate: r.contractDate as IsoDate | null,
    contractEnds: (r.contractEnds as IsoDate | null | undefined) ?? null,
    contractSoon: Boolean(r.contractSoon),
    contactEmail: (r.contactEmail as string | undefined) ?? '',
    head: r.head as string,
    contact: r.contact as string,
    note: r.note as string,
    feeDebt: r.feeDebt == null ? null : Number(r.feeDebt),
    feeSoon: r.feeSoon == null ? null : Number(r.feeSoon),
    feeCharged: r.feeCharged == null ? null : Boolean(r.feeCharged),
    feeAdvance: r.feeAdvance == null ? null : Number(r.feeAdvance),
    free: r.free == null ? null : Number(r.free),
    taxOwed: r.taxOwed == null ? null : Number(r.taxOwed),
    oneSum: Boolean(r.oneSum),
    needReceiptFile: Boolean(r.needReceiptFile),
    needPayFile: Boolean(r.needPayFile),
    tariff:
      r.tariffAmount == null
        ? null
        : {
            amount: Number(r.tariffAmount),
            period: r.tariffPeriod as TariffPeriod,
            from: String(r.tariffFrom).slice(0, 7),
          },
    overdue: Number(r.overdue ?? 0),
    openReports: Number(r.openReports ?? 0),
    reportTypes: Number(r.reportTypes ?? 0),
    bizSize: (r.bizSize as BizSize | undefined) ?? 'small',
    reportsAll: Number(r.reportsAll ?? 0),
    reportsDone: Number(r.reportsDone ?? 0),
    nextDue: (r.nextDue as IsoDate | null | undefined) ?? null,
    tasksOpen: r.tasksOpen == null ? null : Number(r.tasksOpen),
    projectsCount: r.projectsCount == null ? null : Number(r.projectsCount),
    filesCount: r.filesCount == null ? null : Number(r.filesCount),
    pageOn: r.pageOn == null ? null : Boolean(r.pageOn),
    telegramOn: r.telegramOn == null ? null : Boolean(r.telegramOn),
    hasReports: Boolean(r.hasReports),
    reregistered: Boolean(r.reregistered),
    serviceSince: r.serviceAt
      ? {
          at: new Date(r.serviceAt as string | Date),
          by: auditActorName(r.serviceUser as string | null, r.serviceUserName as string | null),
        }
      : { at: r.createdAt as Date, by: auditOf(r).createdBy },
    audit: auditOf(r),
    version: r.version as number,
  };
}

/** Порядок статусов обслуживания в сортировке: по шагам шкалы. */
const SERVICE_ORDER = sql`case ${contractors.serviceStatus} when 'active' then 0 when 'paused' then 1 else 2 end`;

const CREATED_BY = auditActorValue(contractors.createdBy, creator.shortName);

/** Договор, как на экране: «№ 160/24 от 16.07.2024», «Без номера от …» или только номер. */
function contractText(t: ListTexts): SQL {
  const date = sql`to_char(${contractors.contractDate}, 'DD.MM.YYYY')`;
  return sql`case when ${contractors.contractNo} = '' and ${contractors.contractDate} is null then null when ${contractors.contractDate} is null then '№ ' || ${contractors.contractNo} when ${contractors.contractNo} = '' then replace(${t('cp.contract.no_number')}, '{date}', ${date}) else replace(replace(${t('cp.contract')}, '{no}', ${contractors.contractNo}), '{date}', ${date}) end`;
}

/**
 * Столбцы списка контрагентов на сервере (ТЗ «Список контрагентов»; прототип modules/contractors.js,
 * cpCols): ключи — как у столбцов экрана. Справочные значения фильтруются по коду, а сортируются и
 * ищутся по названию; ответственный — по сотруднику. «Стоимость обслуживания» — только с правом «Видеть
 * плату за обслуживание» (`fee`). Тариф Соцфонда — из таблицы `sf` (`socfundListTable`). «Не заполнены
 * показатели» — только когда передан список контрагентов с незаполненными месяцами (`kpiMissing`).
 * «Долг за обслуживание» — с правом на плату, из таблицы `fd` (`feeDebtTable`), с итогом. «Свободный
 * остаток» — при `free` (Н-98): у контрагента вне `freeScope` — пусто.
 */
export function contractorListColumns(
  t: ListTexts,
  options: {
    today: IsoDate;
    fee: boolean;
    kpiMissing?: readonly string[] | null;
    free?: { scope: SQL | undefined } | null;
    regimeWarn?: readonly string[];
    audit?: ContractorAuditOptions | null;
  },
): ListColumns {
  const columns: Record<string, ListColumns[string]> = {
    name: { type: 'text', label: 'cp.col.name', value: contractors.name },
    inn: { type: 'text', label: 'cp.col.inn', value: contractors.inn, compact: true },
    phone: {
      type: 'text',
      label: 'cp.col.phone',
      value: contractors.phone,
      compact: true,
      // Поиск — по телефону любого контакта (доработки 26.12.2026, П10; прототип `cplPhones`).
      searchDisplay: ALL_PHONES,
    },
    form: {
      type: 'enum',
      label: 'cp.col.form',
      value: contractors.formCode,
      display: ownershipForms.name,
      sort: { value: ownershipForms.name, text: true },
    },
    regime: {
      type: 'enum',
      label: 'cp.col.regime',
      value: contractors.regimeCode,
      display: regime1.name,
      sort: { value: regime1.name, text: true },
    },
    regime2: {
      type: 'enum',
      label: 'cp.col.regime2',
      value: contractors.regime2Code,
      display: regime2.name,
      sort: { value: regime2.name, text: true },
    },
    benefits: { type: 'text', label: 'cp.col.benefits', value: BENEFIT_NAMES },
    gked: {
      type: 'text',
      label: 'cp.col.gked',
      value: sql`case when ${contractors.gked} is null then null else ${contractors.gked} || ' ' || coalesce(${gkedItems.name}, '') end`,
    },
    gkedExtra: { type: 'text', label: 'cp.col.gked_extra', value: GKED_EXTRA_CODES },
    gkedSet: {
      type: 'enum',
      label: 'cp.col.gked_set',
      value: sql`case when ${contractors.gked} is null then 'no' else 'yes' end`,
      display: sql`case when ${contractors.gked} is null then ${t('cp.no')} else ${t('cp.yes')} end`,
    },
    socfund: {
      type: 'enum',
      label: 'cp.col.socfund',
      value: SOCFUND_LIST.tariff,
      display: SOCFUND_LIST.name,
      sort: { value: SOCFUND_LIST.name, text: true },
    },
    socfundAsk: {
      type: 'enum',
      label: 'cp.col.socfund_ask',
      value: sql`coalesce(${SOCFUND_LIST.ask}, 'no')`,
      display: sql`case when ${SOCFUND_LIST.ask} = 'yes' then ${t('cp.yes')} else ${t('cp.no')} end`,
    },
    taxOffice: {
      type: 'enum',
      label: 'cp.col.tax_office',
      value: contractors.taxOfficeCode,
      display: TAX_OFFICE_LABEL,
      sort: { value: TAX_OFFICE_LABEL, text: true },
    },
    kind: {
      type: 'enum',
      label: 'cp.col.kind',
      value: contractors.kind,
      display: sql`case when ${contractors.kind} = 'oneoff' then ${t('cp.kind.oneoff')} else ${t('cp.kind.regular')} end`,
    },
    service: {
      type: 'enum',
      label: 'cp.col.service',
      value: contractors.serviceStatus,
      display: sql`case ${contractors.serviceStatus} when 'active' then ${t('status.service.active')} when 'paused' then ${t('status.service.paused')} else ${t('status.service.archived')} end`,
      sort: { value: SERVICE_ORDER, text: false },
    },
    responsible: {
      type: 'enum',
      label: 'cp.col.responsible',
      value: contractors.responsibleEmployeeId,
      display: responsible.shortName,
      sort: { value: responsible.shortName, text: true },
    },
    start: { type: 'date', label: 'cp.col.start', value: contractors.startDate },
    oneSum: {
      type: 'enum',
      label: 'cp.col.one_sum',
      value: sql`case when ${contractors.oneSum} then 'yes' else 'no' end`,
      display: sql`case when ${contractors.oneSum} then ${t('cp.yes')} else ${t('cp.no')} end`,
    },
    needReceiptFile: {
      type: 'enum',
      label: 'cp.col.need_file',
      value: sql`case when ${contractors.needReceiptFile} then 'yes' else 'no' end`,
      display: sql`case when ${contractors.needReceiptFile} then ${t('cp.yes')} else ${t('cp.no')} end`,
    },
    needPayFile: {
      type: 'enum',
      label: 'cp.col.need_pay_file',
      value: sql`case when ${contractors.needPayFile} then 'yes' else 'no' end`,
      display: sql`case when ${contractors.needPayFile} then ${t('cp.yes')} else ${t('cp.no')} end`,
    },
    contract: {
      type: 'text',
      label: 'cp.col.contract',
      value: contractText(t),
    },
    // «Замещаю» — чьи это дела у заместителя (доработки 26.12.2026, П4).
    acting: {
      type: 'enum',
      label: 'staff.dep.col',
      value: actingId(contractors.responsibleEmployeeId),
      display: actingName(contractors.responsibleEmployeeId),
    },
    // Договоры и контакты списком (доработки 26.12.2026, П10; прототип v223 cpCols `ctill`, `cend`, `cmail`).
    contractEnds: { type: 'date', label: 'cp.col.contract_ends', value: CONTRACT_ENDS },
    contractSoon: {
      type: 'enum',
      label: 'cp.col.contract_soon',
      value: sql`case when ${contractEndsSoon(options.today)} then 'yes' else 'no' end`,
      display: sql`case when ${contractEndsSoon(options.today)} then ${t('cp.yes')} else ${t('cp.no')} end`,
    },
    contactEmail: { type: 'text', label: 'cp.col.contact_email', value: CONTACT_EMAIL },
    head: { type: 'text', label: 'cp.col.head', value: contractors.head },
    contact: { type: 'text', label: 'cp.col.contact', value: contractors.contact },
    note: { type: 'text', label: 'cp.col.note', value: contractors.note },
    reportTypes: { type: 'int', label: 'cp.col.report_types', value: REPORT_TYPES },
    // Аудит полей (доработки 20.12.2026, П5; прототип v214 cpCols).
    bizSize: {
      type: 'enum',
      label: 'cp.col.biz_size',
      value: contractors.bizSize,
      display: sql`case ${contractors.bizSize} when 'medium' then ${t('cp.biz.medium')} when 'large' then ${t('cp.biz.large')} else ${t('cp.biz.small')} end`,
      sort: {
        value: sql`case ${contractors.bizSize} when 'small' then 0 when 'medium' then 1 else 2 end`,
        text: false,
      },
    },
    reportsAll: { type: 'int', label: 'cp.col.reports_all', value: REPORTS_ALL },
    openReports: { type: 'int', label: 'cp.col.reports_open', value: OPEN_REPORTS },
    reportsDone: {
      type: 'int',
      label: 'cp.col.reports_done',
      value: reportsDoneMonth(options.today),
    },
    nextDue: { type: 'date', label: 'cp.col.next_due', value: NEXT_DUE },
    overdue: { type: 'int', label: 'cp.col.overdue', value: overdueCount(options.today) },
    createdAt: { type: 'datetime', label: 'grid.col.created_at', value: contractors.createdAt },
    updatedAt: { type: 'datetime', label: 'grid.col.updated_at', value: contractors.updatedAt },
    createdBy: { type: 'enum', label: 'grid.col.created_by', value: CREATED_BY },
    updatedBy: {
      type: 'enum',
      label: 'grid.col.updated_by',
      value: sql`coalesce(${auditActorValue(contractors.updatedBy, updater.shortName)}, ${CREATED_BY})`,
    },
  };
  if (options.kpiMissing) {
    const missing = idIn(options.kpiMissing);
    columns.kpiMissing = {
      type: 'enum',
      label: 'cp.col.kpi_missing',
      value: sql`case when ${missing} then 'yes' else 'no' end`,
      display: sql`case when ${missing} then ${t('cp.yes')} else ${t('cp.no')} end`,
    };
  }
  // «Режим не подходит импортёру или экспортёру» (доработки 19.12.2026, П10; прототип v211 cpCols `rwarn`):
  // контрагенты, которым правило `regimeWarning` дало предупреждение (`regimeWarningSubjects`).
  const warned = idIn(options.regimeWarn ?? []);
  columns.regimeWarn = {
    type: 'enum',
    label: 'cp.col.regime_warn',
    value: sql`case when ${warned} then 'yes' else 'no' end`,
    display: sql`case when ${warned} then ${t('cp.yes')} else ${t('cp.no')} end`,
  };
  const audit = options.audit;
  if (audit?.tasks)
    columns.tasksOpen = { type: 'int', label: 'cp.col.tasks_open', value: TASKS_OPEN };
  if (audit?.projects)
    columns.projectsCount = {
      type: 'int',
      label: 'cp.col.projects',
      value: projectsCount(audit.projects.visible),
    };
  if (audit?.files)
    columns.filesCount = { type: 'int', label: 'cp.col.files', value: filesCount(audit.files) };
  if (audit?.page) {
    columns.pageOn = {
      type: 'enum',
      label: 'cp.col.page_on',
      value: sql`case when ${PAGE_ON} then 'yes' else 'no' end`,
      display: sql`case when ${PAGE_ON} then ${t('cp.page_on.yes')} else ${t('cp.page_on.no')} end`,
    };
    columns.telegramOn = {
      type: 'enum',
      label: 'cp.col.telegram',
      value: sql`case when ${TELEGRAM_ON} then 'yes' else 'no' end`,
      display: sql`case when ${TELEGRAM_ON} then ${t('cp.tg_on.yes')} else ${t('cp.no')} end`,
    };
  }
  if (options.fee) {
    columns.fee = {
      type: 'money',
      label: 'cp.col.fee',
      value: tariffOf(options.today, 'amount'),
    };
    columns.debt = { type: 'money', label: 'cp.col.debt', value: FEE_SHOWN_VALUE, total: true };
    // «Ставка указана» (прототип `cpCols`, `nofee`): фильтр плашки «Без стоимости обслуживания».
    columns.feeSet = {
      type: 'enum',
      label: 'cp.col.fee_set',
      value: sql`case when ${contractors.kind} = 'oneoff' then 'oneoff' when ${NO_TARIFF} then 'no' else 'yes' end`,
      display: sql`case when ${contractors.kind} = 'oneoff' then ${t('cp.fee_set.oneoff')} when ${NO_TARIFF} then ${t('cp.no')} else ${t('cp.yes')} end`,
    };
  }
  if (options.free)
    columns.free = { type: 'money', label: 'cp.col.free', value: freeOf(options.free) };
  return columns;
}

/** «Свободный остаток» в области «Финансовых операций» того, кто смотрит; вне её — null. */
function freeOf(free: { scope: SQL | undefined }): SQL<number | null> {
  return free.scope
    ? sql<number | null>`case when ${free.scope} then ${CONTRACTOR_FREE} end`
    : sql<number | null>`${CONTRACTOR_FREE}`;
}

/** Неоплаченные налоги архивного (`ARCHIVED_TAX_OWED`) в той же области, что «Свободный остаток». */
const taxOwedOf = (free: { scope: SQL | undefined }): SQL<number | null> =>
  sql<
    number | null
  >`case when ${and(sql`${contractors.serviceStatus} = 'archived'`, free.scope)} then ${ARCHIVED_TAX_OWED} end`;

/**
 * Вкладки модуля (прототип cpsTabs): все контрагенты в области, закреплённые за собой и «Должники» —
 * с долгом за обслуживание (только тем, кто видит плату).
 */
export const CONTRACTOR_TABS = ['all', 'mine', 'debtors'] as const;
export type ContractorTab = (typeof CONTRACTOR_TABS)[number];

export interface ContractorListOptions {
  t: ListTexts;
  today: IsoDate;
  /**
   * Плата за обслуживание видна (функция и право «Видеть плату»): столбцы «Стоимость обслуживания» и
   * «Долг за обслуживание», вкладка «Должники».
   */
  fee: boolean;
  /** Область «Свои контрагенты» (`contractorScope`). */
  scope: SQL | undefined;
  tab: ContractorTab;
  /** Сотрудник, который смотрит: вкладка «Мои контрагенты». */
  employeeId: string;
  /**
   * Контрагенты с незаполненными показателями (индикатор «Показателей контрагентов»): столбец «Не
   * заполнены показатели»; null — столбца нет (функция выключена, нет права или он не нужен запросу).
   */
  kpiMissing?: readonly string[] | null;
  /**
   * «Свободный остаток» (аудит 06.12, Н-98; прототип cpCols `free`: при «Учёте оплаты налогов» и праве
   * «Деньги контрагентов»): `scope` — область «Финансовых операций»; null — столбца нет.
   */
  free?: { scope: SQL | undefined } | null;
  /**
   * Контрагенты, у которых режим не подходит импортёру или экспортёру (доработки 19.12.2026, П10): столбец
   * и плашка «Режим не подходит»; не передан — ни у кого.
   */
  regimeWarn?: readonly string[];
  /** Счётчики аудита полей (доработки 20.12.2026, П5); не передан — только всегда доступные. */
  audit?: ContractorAuditOptions | null;
  /**
   * Архивные видны и без фильтра «Статус обслуживания»: «Контрагенты» карточки организации в Админке
   * (прототип v150 ocGrids: все контрагенты, «В архиве» — в «Состоянии»).
   */
  archived?: boolean;
}

/**
 * Условие списка: область, вкладка и архив. Архивные в списке не видны, пока фильтр «Статус
 * обслуживания» их не покажет (прототип renderCps: плашка «В архиве» ставит этот фильтр).
 */
function listScope(query: Pick<ListQuery, 'filters'>, o: ContractorListOptions): SQL | undefined {
  const parts: (SQL | undefined)[] = [o.scope];
  if (o.tab === 'mine') parts.push(mineSql(contractors.responsibleEmployeeId, o.employeeId));
  if (o.tab === 'debtors') parts.push(o.fee ? sql`${FEE_DEBT_VALUE} > 0` : sql`false`);
  // Архивный с долгом виден на вкладке «Должники» (версия 223, П1).
  if (!o.archived && o.tab !== 'debtors' && !Object.hasOwn(query.filters, 'service'))
    parts.push(ne(contractors.serviceStatus, 'archived'));
  return and(...parts);
}

const CONTRACTOR_NATURAL = [contractors.createdAt, contractors.id];
const DEFAULT_SORT = { key: 'name', dir: 'asc' } as const;

/**
 * Страница списка контрагентов: сортировка, страница, фильтры, поиск и группы — на сервере; по
 * умолчанию — по названию (прототип: sort name).
 */
export async function listContractorsPage(
  tx: Tx,
  query: ListQuery,
  o: ContractorListOptions,
): Promise<ListPageResult<ContractorRow>> {
  const tables = await listTables(tx, o);
  const fields = {
    ...rowFields(o.today),
    ...auditRowFields(o.today, o.audit),
    ...SOCFUND_ROW,
    ...(tables.fd
      ? {
          feeDebt: FEE_DEBT_VALUE,
          feeSoon: FEE_SOON_VALUE,
          feeCharged: FEE_CHARGED_VALUE,
          feeAdvance: sql<number>`coalesce(${FEE_DEBT.advance}, 0)`,
        }
      : {}),
    ...(o.free ? { free: freeOf(o.free), taxOwed: taxOwedOf(o.free) } : {}),
  };
  const page = await selectListPage({
    query,
    columns: contractorListColumns(o.t, o),
    natural: CONTRACTOR_NATURAL,
    defaultSort: DEFAULT_SORT,
    scope: listScope(query, o),
    select: ({ window, where, orderBy, limit, offset }) =>
      fromContractors(
        tx,
        { ...fields, ...window } as typeof fields & ListWindowFields,
        tables.sf,
        tables.fd,
      )
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset) as unknown as Promise<
        (RowData & {
          listTotal: number;
          listTotals: Record<string, number> | null;
          listGroups: string[] | null;
        })[]
      >,
    from: contractorListFrom(tx, tables),
  });
  const codes = await phoneCodes(tx);
  return {
    ...page,
    rows: page.rows.map((r) => ({ ...toRow(r as RowData, codes), socfund: socfundOfRow(r) })),
  };
}

/** Значения столбца для фильтра-галочек — в той же области и вкладке. */
export async function listContractorValues(
  tx: Tx,
  key: string,
  o: ContractorListOptions,
  query: Pick<ListQuery, 'filters'>,
  q?: string,
) {
  return selectListValues({
    columns: contractorListColumns(o.t, o),
    key,
    scope: listScope(query, o),
    from: contractorListFrom(tx, await listTables(tx, o)),
    q,
  });
}

/** Контрагенты для выгрузки в Excel: все под поиском и фильтрами; телефон — по маске, как на экране. */
export async function exportContractors(
  tx: Tx,
  query: ListQuery,
  keys: readonly string[],
  o: ContractorListOptions,
) {
  const result = await selectListExport({
    query,
    columns: contractorListColumns(o.t, o),
    keys,
    natural: CONTRACTOR_NATURAL,
    defaultSort: DEFAULT_SORT,
    scope: listScope(query, o),
    from: contractorListFrom(tx, await listTables(tx, o)),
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

/**
 * Счётчики вкладок (прототип cpsTabs): «Все» — в области, «Мои контрагенты» — свои, «Должники» — в
 * области с долгом за обслуживание, и архивные (null — плата не видна: `fee` не передан); «Все» и «Мои» — без
 * архива.
 */
export async function contractorTabCounts(
  tx: Tx,
  scope: SQL | undefined,
  employeeId: string,
  fee?: { today: IsoDate },
): Promise<{ all: number; mine: number; debtors: number | null }> {
  const live = ne(contractors.serviceStatus, 'archived');
  const [all] = await tx.select({ n: count() }).from(contractors).where(and(live, scope));
  const [mine] = await tx
    .select({ n: count() })
    .from(contractors)
    .where(and(live, mineSql(contractors.responsibleEmployeeId, employeeId)));
  let debtors: number | null = null;
  if (fee) {
    const fd = await feeDebtTable(tx, fee.today);
    const [row] = await tx
      .select({ n: count() })
      .from(contractors)
      .innerJoin(fd, sql`${FEE_DEBT.id} = ${contractors.id}`)
      .where(and(scope, sql`${FEE_DEBT_VALUE} > 0`));
    debtors = Number(row?.n ?? 0);
  }
  return { all: Number(all?.n ?? 0), mine: Number(mine?.n ?? 0), debtors };
}

/** Итоги плашек списка контрагентов (прототип renderCps) в области сотрудника. */
export interface ContractorSummary {
  /** На обслуживании: все, кроме архивных. */
  active: number;
  noResponsible: number;
  withOverdue: number;
  noGked: number;
  socfundAsk: number;
  /** «Режим не подходит» импортёру или экспортёру (доработки 19.12.2026, П10). */
  regimeWarn: number;
  /** С незаполненными показателями; null — плашки нет (функция выключена или нет права). */
  kpiMissing: number | null;
  /**
   * «Должники» (прототип renderCps, плашка `deb`): сколько контрагентов с долгом за обслуживание и
   * сумма долгов; null — плата не видна.
   */
  debtors: { count: number; sum: number } | null;
  /** «В архиве с долгом» (версия 223, П1): сколько и сумма; null — плата не видна. */
  archivedDebtors: { count: number; sum: number } | null;
  /**
   * «Без стоимости обслуживания» (доработки 10.12.2026, блок 1, пункт 2): постоянные не в архиве без ставок
   * в журнале тарифов; null — плата не видна.
   */
  noFee: number | null;
  /** «Договор заканчивается» (П10): действующий договор — в ближайшие 30 дней или уже закончился. */
  contractSoon: number;
  /** Контрагенты того, кого вошедший сегодня замещает (П4). */
  acting: number;
  paused: number;
  oneoff: number;
  archived: number;
}

/**
 * Итоги плашек (прототип renderCps): кроме «В архиве» — без архивных; «Не заполнены показатели» — среди
 * контрагентов из `kpiMissing`.
 */
export async function contractorSummary(
  tx: Tx,
  o: Pick<ContractorListOptions, 't' | 'today' | 'scope' | 'kpiMissing' | 'fee' | 'regimeWarn'>,
): Promise<ContractorSummary> {
  const { sf, fd } = await listTables(tx, o);
  const live = sql`${contractors.serviceStatus} <> 'archived'`;
  const n = (cond: SQL) => sql<number>`coalesce(sum(case when ${cond} then 1 else 0 end), 0)::int`;
  const debt = fd ? FEE_DEBT_VALUE : sql`0`;
  const base = tx
    .select({
      active: n(live),
      noResponsible: n(sql`${live} and ${contractors.responsibleEmployeeId} is null`),
      withOverdue: n(sql`${live} and ${overdueCount(o.today)} > 0`),
      noGked: n(sql`${live} and ${contractors.gked} is null`),
      socfundAsk: n(sql`${live} and ${SOCFUND_LIST.ask} = 'yes'`),
      kpiMissing: n(sql`${live} and ${idIn(o.kpiMissing ?? [])}`),
      regimeWarn: n(sql`${live} and ${idIn(o.regimeWarn ?? [])}`),
      contractSoon: n(contractEndsSoon(o.today)),
      acting: n(sql`${live} and ${actingId(contractors.responsibleEmployeeId)} is not null`),
      paused: n(sql`${contractors.serviceStatus} = 'paused'`),
      oneoff: n(sql`${live} and ${contractors.kind} = 'oneoff'`),
      archived: n(sql`${contractors.serviceStatus} = 'archived'`),
      debtors: n(sql`${debt} > 0`),
      arcDebtors: n(sql`not ${live} and ${debt} > 0`),
      arcDebtSum:
        sql<number>`coalesce(sum(case when ${live} then 0 else ${debt} end), 0)::bigint`.mapWith(
          Number,
        ),
      noFee: n(sql`${live} and ${contractors.kind} = 'regular' and ${NO_TARIFF}`),
      debtSum: sql<number>`coalesce(sum(${debt}), 0)::bigint`.mapWith(Number),
    })
    .from(contractors)
    .leftJoin(sf, sql`${SOCFUND_LIST.id} = ${contractors.id}`)
    .$dynamic();
  const [row] = await (
    fd ? base.leftJoin(fd, sql`${FEE_DEBT.id} = ${contractors.id}`) : base
  ).where(o.scope);
  const r = row!;
  return {
    active: r.active,
    noResponsible: r.noResponsible,
    withOverdue: r.withOverdue,
    noGked: r.noGked,
    socfundAsk: r.socfundAsk,
    regimeWarn: r.regimeWarn,
    kpiMissing: o.kpiMissing ? r.kpiMissing : null,
    contractSoon: r.contractSoon,
    acting: r.acting,
    paused: r.paused,
    oneoff: r.oneoff,
    archived: r.archived,
    debtors: fd ? { count: r.debtors, sum: r.debtSum } : null,
    archivedDebtors: fd ? { count: r.arcDebtors, sum: r.arcDebtSum } : null,
    noFee: o.fee ? r.noFee : null,
  };
}

/**
 * В организации ещё нет ни одного контрагента, с архивом и без области сотрудника (прототип
 * ui/empty.js `firstEmpty`: `!CPS.length`): список показывает «Здесь будут ваши клиенты».
 */
export async function contractorsOrgEmpty(tx: Tx): Promise<boolean> {
  const [row] = await tx.select({ id: contractors.id }).from(contractors).limit(1);
  return !row;
}

/** Карточка контрагента; null — нет такого в организации или он вне области. */
export async function getContractor(
  tx: Tx,
  id: string,
  options: { scope: SQL | undefined; today: IsoDate },
): Promise<ContractorRecord | null> {
  if (!UUID_RE.test(id)) return null;
  const [row] = await fromContractors(tx, {
    ...rowFields(options.today),
    formCode: contractors.formCode,
    declarationFor: ownershipForms.declarationFor,
    regimeCode: contractors.regimeCode,
    regime2Code: contractors.regime2Code,
    taxOfficeCode: contractors.taxOfficeCode,
    bizSize: contractors.bizSize,
    responsibleActive: responsible.active,
    note: contractors.note,
    registration: contractors.registration,
    firstMonthMode: contractors.firstMonthMode,
    feeDay: contractors.feeDay,
    paysTo: contractors.paysTo,
    needReceiptFile: contractors.needReceiptFile,
    needPayFile: contractors.needPayFile,
    regdocs: sql<boolean>`exists (select 1 from ${files} where ${files.contractorId} = ${contractors.id} and ${files.sourceKind} = 'contractor')`,
    gkedConfirmation: contractors.gkedConfirmation,
    oneOffSince: sql<
      string | null
    >`case when ${contractors.kind} = 'oneoff' then (select to_char(max(sp.to_month) + interval '1 month', 'YYYY-MM') from contractor_service_periods sp where sp.contractor_id = ${contractors.id}) end`,
    socfundFlags: contractors.socfundFlags,
    socfundTariff: contractors.socfundTariff,
    tariffFrom: sql<
      string | null
    >`(select ${contractorTariffs.validFrom}::text from ${contractorTariffs} where ${contractorTariffs.contractorId} = ${contractors.id} and ${contractorTariffs.validFrom} <= date_trunc('month', ${options.today}::date)::date order by ${contractorTariffs.validFrom} desc, ${contractorTariffs.createdAt} desc limit 1)`,
  }).where(and(eq(contractors.id, id), options.scope));
  if (!row) return null;
  const r = row as RowData & Record<string, unknown>;
  const [extra, benefits, bases, codes] = await Promise.all([
    tx
      .select({ code: contractorGkedExtra.gked, name: gkedItems.name })
      .from(contractorGkedExtra)
      .innerJoin(gkedItems, eq(gkedItems.code, contractorGkedExtra.gked))
      .where(eq(contractorGkedExtra.contractorId, id))
      .orderBy(asc(contractorGkedExtra.sortOrder)),
    tx
      .select({
        code: contractorBenefits.benefitCode,
        name: taxBenefits.name,
        validFrom: contractorBenefits.validFrom,
        validTo: contractorBenefits.validTo,
        byOffice: sql<boolean>`exists (select 1 from ${taxBenefitOffices} where ${taxBenefitOffices.benefitCode} = ${contractorBenefits.benefitCode} and ${taxBenefitOffices.taxOfficeCode} = ${(r.taxOfficeCode as string | null) ?? null})`,
      })
      .from(contractorBenefits)
      .innerJoin(taxBenefits, eq(taxBenefits.code, contractorBenefits.benefitCode))
      .where(eq(contractorBenefits.contractorId, id))
      .orderBy(asc(taxBenefits.sortOrder)),
    tx
      .select({ code: contractorBases.baseCode, name: reportBases.name })
      .from(contractorBases)
      .innerJoin(reportBases, eq(reportBases.code, contractorBases.baseCode))
      .where(eq(contractorBases.contractorId, id))
      .orderBy(asc(reportBases.sortOrder)),
    phoneCodes(tx),
  ]);
  const confirmation = r.gkedConfirmation as ContractorGkedConfirmation | null;
  let by = '';
  if (confirmation) {
    const [who] = await tx
      .select({ shortName: employees.shortName })
      .from(employees)
      .where(eq(employees.id, confirmation.employeeId));
    by = who?.shortName ?? '';
  }
  const base = toRow(r, codes);
  return {
    id: base.id,
    name: base.name,
    inn: base.inn,
    phone: base.phone,
    phoneText: base.phoneText,
    kind: base.kind,
    oneOffSince: r.oneOffSince as YearMonth | null,
    form: {
      code: r.formCode as string,
      name: base.form,
      declarationFor: r.declarationFor as 'org' | 'ip',
    },
    regime: r.regimeCode ? { code: r.regimeCode as string, name: base.regime ?? '' } : null,
    regime2: r.regime2Code ? { code: r.regime2Code as string, name: base.regime2 ?? '' } : null,
    gked: base.gked,
    gkedExtra: extra,
    taxOffice: r.taxOfficeCode
      ? { code: r.taxOfficeCode as string, name: base.taxOffice ?? '' }
      : null,
    bizSize: r.bizSize as BizSize,
    benefits,
    bases,
    responsible: base.responsible && {
      ...base.responsible,
      active: (r.responsibleActive as boolean | null) ?? false,
    },
    head: base.head,
    contact: base.contact,
    contractNo: base.contractNo,
    contractDate: base.contractDate,
    note: r.note as string,
    registration: r.registration as ContractorRegistration,
    startDate: base.startDate,
    firstMonthMode: r.firstMonthMode as FirstMonthMode,
    feeDay: r.feeDay as number,
    paysTo: r.paysTo as 'emp' | 'org',
    needReceiptFile: r.needReceiptFile as boolean,
    needPayFile: r.needPayFile as boolean,
    regdocs: r.regdocs as boolean,
    oneSum: base.oneSum,
    serviceStatus: base.serviceStatus,
    // Карточка — только действующая ставка (у строки списка без неё — ближайшая будущая).
    tariff:
      base.tariff && r.tariffFrom
        ? {
            amount: base.tariff.amount,
            period: base.tariff.period,
            validFrom: r.tariffFrom as IsoDate,
          }
        : null,
    gkedConfirmation: confirmation && { ...confirmation, by },
    socfundFlags: r.socfundFlags as SocfundFlags,
    socfundTariff: r.socfundTariff as SocfundChoice | null,
    overdue: base.overdue,
    hasReports: base.hasReports,
    reregistered: base.reregistered,
    audit: base.audit,
    version: base.version,
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Контрагент с тем же ИНН среди всех контрагентов организации, включая разовых, приостановленных и
 * архивных (ТЗ «Регистрация контрагентов»); `exceptId` — сам изменяемый. Область не учитывается:
 * дубль ищется по всей организации.
 */
export async function findContractorByInn(
  tx: Tx,
  inn: string,
  exceptId?: string,
): Promise<{
  id: string;
  name: string;
  archived: boolean;
  responsibleEmployeeId: string | null;
} | null> {
  const [row] = await tx
    .select({
      id: contractors.id,
      name: contractors.name,
      status: contractors.serviceStatus,
      responsibleEmployeeId: contractors.responsibleEmployeeId,
    })
    .from(contractors)
    .where(and(eq(contractors.inn, inn), exceptId ? ne(contractors.id, exceptId) : undefined));
  return row
    ? {
        id: row.id,
        name: row.name,
        archived: row.status === 'archived',
        responsibleEmployeeId: row.responsibleEmployeeId,
      }
    : null;
}

/** Строка контрагента для решения о правке; блокируется до конца транзакции. */
export async function lockContractor(
  tx: Tx,
  id: string,
  scope: SQL | undefined,
): Promise<typeof contractors.$inferSelect | null> {
  if (!UUID_RE.test(id)) return null;
  const [row] = await tx
    .select()
    .from(contractors)
    .where(and(eq(contractors.id, id), scope))
    .for('update');
  return row ?? null;
}

/** Набор дочерних записей формы. */
async function childrenOf(tx: Tx, id: string) {
  const [extra, benefits, bases] = await Promise.all([
    tx
      .select({ gked: contractorGkedExtra.gked })
      .from(contractorGkedExtra)
      .where(eq(contractorGkedExtra.contractorId, id))
      .orderBy(asc(contractorGkedExtra.sortOrder)),
    tx
      .select({
        code: contractorBenefits.benefitCode,
        validFrom: contractorBenefits.validFrom,
        validTo: contractorBenefits.validTo,
      })
      .from(contractorBenefits)
      .where(eq(contractorBenefits.contractorId, id))
      .orderBy(asc(contractorBenefits.benefitCode)),
    tx
      .select({ code: contractorBases.baseCode })
      .from(contractorBases)
      .where(eq(contractorBases.contractorId, id))
      .orderBy(asc(contractorBases.baseCode)),
  ]);
  return {
    gkedExtra: extra.map((x) => x.gked),
    benefits,
    bases: bases.map((x) => x.code),
  };
}

/** Сохранённые поля контрагента с дочерними записями — для проверки правки и истории. */
export async function readContractorFields(
  tx: Tx,
  row: typeof contractors.$inferSelect,
): Promise<ContractorFields> {
  const children = await childrenOf(tx, row.id);
  return {
    name: row.name,
    inn: row.inn,
    phone: row.phone,
    kind: row.kind,
    formCode: row.formCode,
    regimeCode: row.regimeCode,
    regime2Code: row.regime2Code,
    gked: row.gked,
    gkedExtra: children.gkedExtra,
    taxOfficeCode: row.taxOfficeCode,
    bizSize: row.bizSize,
    benefits: children.benefits,
    bases: children.bases,
    responsibleEmployeeId: row.responsibleEmployeeId,
    head: row.head,
    contact: row.contact,
    contractNo: row.contractNo,
    contractDate: row.contractDate,
    note: row.note,
    registration: row.registration,
    startDate: row.startDate,
    firstMonthMode: row.firstMonthMode,
    feeDay: row.feeDay,
    paysTo: row.paysTo,
    gkedConfirmation: row.gkedConfirmation,
    socfundFlags: row.socfundFlags,
    socfundTariff: row.socfundTariff,
  };
}

const sortedBenefits = (list: ContractorFields['benefits']) =>
  [...list]
    .sort((a, b) => (a.code < b.code ? -1 : 1))
    .map((b) => ({ code: b.code, validFrom: b.validFrom, validTo: b.validTo }));

async function insertChildren(
  tx: Tx,
  orgId: string,
  id: string,
  values: Partial<Pick<ContractorFields, 'gkedExtra' | 'benefits' | 'bases'>>,
) {
  if (values.gkedExtra?.length) {
    await tx
      .insert(contractorGkedExtra)
      .values(
        values.gkedExtra.map((gked, i) => ({ orgId, contractorId: id, gked, sortOrder: i + 1 })),
      );
  }
  if (values.benefits?.length) {
    await tx.insert(contractorBenefits).values(
      values.benefits.map((b) => ({
        orgId,
        contractorId: id,
        benefitCode: b.code,
        validFrom: b.validFrom,
        validTo: b.validTo,
      })),
    );
  }
  if (values.bases?.length) {
    await tx
      .insert(contractorBases)
      .values(values.bases.map((baseCode) => ({ orgId, contractorId: id, baseCode })));
  }
}

const CONTRACTOR_COLUMNS = [
  'name',
  'inn',
  'phone',
  'kind',
  'formCode',
  'regimeCode',
  'regime2Code',
  'gked',
  'taxOfficeCode',
  'bizSize',
  'responsibleEmployeeId',
  'head',
  'contact',
  'contractNo',
  'contractDate',
  'note',
  'registration',
  'startDate',
  'firstMonthMode',
  'feeDay',
  'paysTo',
  'gkedConfirmation',
  'socfundFlags',
  'socfundTariff',
] as const;

/**
 * Создать контрагента одним целым (ТЗ «Сохранение контрагента — одно целое действие»): контрагент,
 * дополнительные ГКЭД, льготы, основания, первая запись журнала тарифов и история — в одной
 * транзакции; назначения и отчёты добавят задачи 2.06 и 2.07 в эту же транзакцию. Сбой любой вставки
 * откатывает всё.
 */
export async function createContractor(
  tx: Tx,
  orgId: string,
  input: ContractorFields,
  tariff: ContractorTariffInput | null,
  options: {
    today?: IsoDate;
    /** Причина в истории: «Создан загрузкой из Excel». */
    reason?: string;
    /**
     * «Файл при поступлении» и «Файл при оплате налога» из формы создания (прототип addCpDlg `nc-needf`,
     * v194 `nc-needpf`); можно ли их ставить, решает вызывающий.
     */
    needFiles?: { needReceiptFile: boolean; needPayFile: boolean };
  } = {},
): Promise<string> {
  const values = Object.fromEntries(CONTRACTOR_COLUMNS.map((k) => [k, input[k]])) as Pick<
    ContractorFields,
    (typeof CONTRACTOR_COLUMNS)[number]
  >;
  // Обслуживание — с месяца начала (прототип addCpDlg: periods; первый период постоянному ставит база,
  // миграция `contractor_service_init`); начало в будущем — «Приостановлен» до него, как cpStatus прототипа.
  const oneOff = input.kind === 'oneoff';
  const periods = initialPeriods(oneOff, input.startDate);
  const month = (options.today ?? bishkekDate(new Date())).slice(0, 7);
  const [row] = await tx
    .insert(contractors)
    .values({
      ...values,
      ...options.needFiles,
      orgId,
      serviceStatus: serviceState({ archived: false, oneOff, periods }, month),
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .returning({ id: contractors.id });
  const id = row!.id;
  await insertChildren(tx, orgId, id, input);
  if (tariff) {
    await tx.insert(contractorTariffs).values({
      orgId,
      contractorId: id,
      amount: tariff.amount,
      period: tariff.period,
      validFrom: tariff.validFrom,
      note: tariff.note,
      createdBy: sql`app.current_user_id()`,
    });
  }
  const changes: HistoryChange[] = [
    ...CONTRACTOR_COLUMNS.filter((k) => k !== 'gkedConfirmation').map((field) => ({
      field,
      to: values[field] as HistoryChange['to'],
    })),
    { field: 'gkedExtra', to: input.gkedExtra },
    { field: 'benefits', to: sortedBenefits(input.benefits) },
    { field: 'bases', to: [...input.bases].sort() },
  ];
  if (tariff) changes.push({ field: 'tariff', to: { ...tariff } });
  for (const [field, on] of Object.entries(options.needFiles ?? {}))
    if (on) changes.push({ field, to: true });
  if (input.gkedConfirmation) {
    changes.push({ field: 'gkedConfirmation', to: { ...input.gkedConfirmation } });
  }
  await writeHistory(tx, {
    entity: 'contractor',
    entityId: id,
    action: 'create',
    contractorId: id,
    changes: changes.filter((c) => c.to !== '' && c.to !== null && !isEmptyList(c.to)),
    reason: options.reason,
  });
  return id;
}

const isEmptyList = (v: unknown) =>
  (Array.isArray(v) && v.length === 0) ||
  (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === 0);

/**
 * Контрагент для строк ЕНС по умолчанию (прототип enAuto, enPlace): ГКЭД, статусы и место деятельности —
 * город УГНС и юридический адрес. Контрагента уже проверили на область.
 */
export async function singleTaxSubject(tx: Tx, contractorId: string): Promise<SingleTaxSubject> {
  const [[row], extra, benefits] = await Promise.all([
    tx
      .select({
        gked: contractors.gked,
        region: taxOffices.region,
        registration: contractors.registration,
      })
      .from(contractors)
      .leftJoin(taxOffices, eq(taxOffices.code, contractors.taxOfficeCode))
      .where(eq(contractors.id, contractorId)),
    tx
      .select({ code: contractorGkedExtra.gked })
      .from(contractorGkedExtra)
      .where(eq(contractorGkedExtra.contractorId, contractorId))
      .orderBy(asc(contractorGkedExtra.sortOrder)),
    tx
      .select({ code: contractorBenefits.benefitCode })
      .from(contractorBenefits)
      .where(eq(contractorBenefits.contractorId, contractorId)),
  ]);
  if (!row) throw new RecordNotFoundError('contractor', contractorId);
  const address = (row.registration as ContractorRegistration).address ?? '';
  return {
    gked: row.gked,
    gkedExtra: extra.map((x) => x.code),
    benefits: benefits.map((b) => b.code),
    place: [row.region, address].filter(Boolean).join(' '),
  };
}

/** Статусы, которые ставит УГНС («Ставится по УГНС», прототип ugBens): действующие. */
export async function officeBenefits(
  tx: Tx,
  officeCode: string | null,
): Promise<{ code: string; name: string }[]> {
  if (!officeCode) return [];
  return tx
    .select({ code: taxBenefits.code, name: taxBenefits.name })
    .from(taxBenefitOffices)
    .innerJoin(taxBenefits, eq(taxBenefits.code, taxBenefitOffices.benefitCode))
    .where(and(eq(taxBenefitOffices.taxOfficeCode, officeCode), eq(taxBenefits.active, true)))
    .orderBy(asc(taxBenefits.code));
}

/** Уведомления «по УГНС»: шаблоны с `{name}` — название статуса. */
export interface OfficeBenefitTexts {
  marked: string;
  dropped: string;
}

/**
 * Статусы «Ставится по УГНС» при выборе или смене УГНС (ТЗ «Окно «Льготы и особые статусы»»; прототип
 * ugAuto, ugDrop, ugMsg): льготы и статусы контрагента после смены и уведомления «Отмечен статус «…» по
 * УГНС», «Снят статус «…» по УГНС». Новый статус — без дат действия. УГНС не менялось — без изменений.
 * `chosen` — список, который прислала форма: статусы по УГНС она ставит и снимает сама, а снятый
 * вручную статус не возвращается (ТЗ: «можно поставить и снять вручную»). Тогда список остаётся как
 * прислан, а уведомления — только об изменениях, которые в нём оставили (прототип: st.ugAdd, st.ugDrop
 * при сохранении формы).
 */
export async function withOfficeBenefits(
  tx: Tx,
  benefits: ContractorFields['benefits'],
  offices: { from: string | null; to: string | null },
  texts: OfficeBenefitTexts,
  chosen?: ContractorFields['benefits'],
): Promise<{ benefits: ContractorFields['benefits']; notes: string[] }> {
  if (offices.from === offices.to) return { benefits: chosen ?? benefits, notes: [] };
  const [byOld, byNew] = await Promise.all([
    officeBenefits(tx, offices.from),
    officeBenefits(tx, offices.to),
  ]);
  const { add, drop } = officeBenefitChanges(
    benefits.map((b) => b.code),
    byOld.map((b) => b.code),
    byNew.map((b) => b.code),
  );
  const names = new Map([...byOld, ...byNew].map((b) => [b.code, b.name]));
  const note = (template: string, code: string) => template.replace('{name}', names.get(code)!);
  if (chosen) {
    const kept = new Set(chosen.map((b) => b.code));
    return {
      benefits: chosen,
      notes: [
        ...add.filter((code) => kept.has(code)).map((code) => note(texts.marked, code)),
        ...drop.filter((code) => !kept.has(code)).map((code) => note(texts.dropped, code)),
      ],
    };
  }
  return {
    benefits: [
      ...benefits.filter((b) => !drop.includes(b.code)),
      ...add.map((code) => ({ code, validFrom: null, validTo: null })),
    ],
    notes: [
      ...add.map((code) => note(texts.marked, code)),
      ...drop.map((code) => note(texts.dropped, code)),
    ],
  };
}

/** Уведомления «по УГНС» — отдельными записями истории контрагента (прототип log у ugApply). */
export async function writeContractorNotes(
  tx: Tx,
  contractorId: string,
  notes: readonly string[],
): Promise<void> {
  await writeHistory(
    tx,
    ...notes.map((reason) => ({
      entity: 'contractor' as const,
      entityId: contractorId,
      action: 'update' as const,
      reason,
      contractorId,
    })),
  );
}

/**
 * Изменить контрагента («Изменить» в карточке): поля, дополнительные ГКЭД, льготы и основания — с
 * защитой от одновременной правки и историей «было → стало» в той же транзакции. Устаревшая версия —
 * `RecordChangedError`, вне области — `RecordNotFoundError`. С `redue` сменившиеся статусы пересчитывают
 * сроки несданных отчётов; `redued` — у скольких отчётов изменился срок. Новая дата начала (`startDate`
 * с причиной `startReason`; можно ли её поставить, решает вызывающий — `startDateFacts`) сдвигает
 * начало первого периода обслуживания, причина — в той же записи истории.
 */
export async function updateContractor(
  tx: Tx,
  orgId: string,
  id: string,
  version: number,
  patch: Partial<ContractorFields> & { startReason?: string },
  scope: SQL | undefined,
  redue?: { today: IsoDate; texts: RedueTexts },
  /** Сегодня — для срока сумм, досчитанных сдвигом даты начала раньше (доработки 10.12.2026, блок 2, п. 7). */
  feeToday?: IsoDate,
  /** `bulk` — из окна «Изменить параметры» у выбранных: в истории — «массовое изменение». */
  options: { bulk?: boolean; changes?: readonly HistoryChange[] } = {},
): Promise<{ redued: number }> {
  const current = await lockContractor(tx, id, scope);
  if (!current) throw new RecordNotFoundError('contractor', id);
  const fields = Object.fromEntries(
    CONTRACTOR_COLUMNS.filter((k) => patch[k] !== undefined).map((k) => [k, patch[k]]),
  );
  const changes: HistoryChange[] = [];
  // Статусы со своим сроком до правки: от них в историю отчёта — «снят статус «…»».
  const was = redue && patch.benefits ? await statusRulesByPeriod(tx, [id], redue.today) : null;
  if (current.version === version) {
    const before = await childrenOf(tx, id);
    const replace: Partial<Pick<ContractorFields, 'gkedExtra' | 'benefits' | 'bases'>> = {};
    if (patch.gkedExtra && !sameJson(before.gkedExtra, patch.gkedExtra)) {
      changes.push({ field: 'gkedExtra', from: before.gkedExtra, to: patch.gkedExtra });
      await tx.delete(contractorGkedExtra).where(eq(contractorGkedExtra.contractorId, id));
      replace.gkedExtra = patch.gkedExtra;
    }
    const benefits = patch.benefits && sortedBenefits(patch.benefits);
    if (benefits && !sameJson(before.benefits, benefits)) {
      changes.push({ field: 'benefits', from: before.benefits, to: benefits });
      await tx.delete(contractorBenefits).where(eq(contractorBenefits.contractorId, id));
      replace.benefits = benefits;
    }
    const bases = patch.bases && [...patch.bases].sort();
    if (bases && !sameJson(before.bases, bases)) {
      changes.push({ field: 'bases', from: before.bases, to: bases });
      await tx.delete(contractorBases).where(eq(contractorBases.contractorId, id));
      replace.bases = bases;
    }
    await insertChildren(tx, orgId, id, replace);
    // Дата начала: первый период обслуживания идёт за ней (прототип cpSetStart), причина — в историю.
    if (patch.startDate !== undefined && patch.startDate !== current.startDate) {
      // Дата сдвинута раньше — за добавленные месяцы начисления по ставке этих месяцев; досчитанное за
      // месяцы, чей срок оплаты прошёл, получает срок «ближайший день оплаты», в истории — долг «было →
      // стало» (доработки 10.12.2026, блок 2, пункты 6–8; прототип v202 `cpSetStart` + `feeMarkLate`).
      // Закрытый месяц «Учёта» внутри сдвига: его начисления изменились бы.
      (await monthLock(tx)).assertBetween('cp', current.startDate, patch.startDate);
      const fee = feeToday ? await feeSubject(tx, id, scope) : null;
      await shiftFirstPeriod(tx, id, current.startDate, patch.startDate);
      changes.push({ field: 'startReason', to: patch.startReason ?? '' });
      if (fee && feeToday) {
        const impact = feeImpact(
          fee.subject,
          [{ type: 'start', date: patch.startDate }],
          fee.payments,
          feeToday,
        );
        await saveFeeLate(tx, id, fee.subject.late ?? [], impact.after.late ?? []);
        if (impact.debtAfter !== impact.debtBefore)
          changes.push({ field: 'feeDebt', from: impact.debtBefore, to: impact.debtAfter });
      }
      // У разового это «Дата первого обращения»: история называет дату так, как она звалась при правке.
      if (current.kind === 'oneoff') changes.push({ field: 'startKind', to: 'oneoff' });
    }
    if (options.bulk) changes.push({ field: 'bulk', to: true });
    changes.push(...(options.changes ?? []));
  }
  await updateWithHistory(tx, {
    table: contractors,
    entity: 'contractor',
    id,
    version,
    patch: fields,
    changes,
    where: scope,
    contractorId: id,
  });
  // Сменился ответственный — к новому переходят незавершённые отчёты (прототип transferCp).
  const to = patch.responsibleEmployeeId;
  if (to && to !== current.responsibleEmployeeId) {
    await moveUnfinishedReports(tx, [
      { contractorId: id, from: current.responsibleEmployeeId, to },
    ]);
  }
  // Деньги контрагента — на счёт, куда он теперь переводит (задача 2.19, прототип transferCp).
  // Меняет только операции, у которых счёт другой.
  if (patch.paysTo !== undefined || patch.responsibleEmployeeId !== undefined)
    await syncMoneyHolders(
      tx,
      [id],
      patch.paysTo !== undefined && patch.paysTo !== current.paysTo ? 'paysTo' : 'responsible',
    );
  // Статусы со своим сроком поменялись — сроки несданных пересчитываются (прототип cpRedue).
  if (redue && was && changes.some((c) => c.field === 'benefits')) {
    // Журнал льгот пишется в конце транзакции, а срокам он нужен уже сейчас.
    await flushInfoLog(tx);
    return {
      redued: await redueContractorReports(tx, id, redue.today, {
        was: was.at,
        texts: redue.texts,
      }),
    };
  }
  return { redued: 0 };
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Назначить ответственного контрагентам (ТЗ «Массовое закрепление»; прототип respDlg и transferCp):
 * каждому — запись истории «Ответственный: было → стало». Тот же ответственный — без изменений. Все
 * контрагенты должны быть в области и не в архиве. Незавершённые отчёты, открытые задачи и деньги
 * переходят вместе с контрагентом в этой же транзакции. `bulk` — из окна «Изменить параметры» у
 * выбранных: в истории — пометка «массовое изменение» полем `bulk`. `handover` — из «Передать дела»:
 * пометка «передача дел», а с `archived` переходят и архивные (версия 223, П3).
 */
export async function assignContractors(
  tx: Tx,
  ids: readonly string[],
  employeeId: string,
  scope: SQL | undefined,
  options: { bulk?: boolean; handover?: boolean; archived?: boolean } = {},
): Promise<{ changed: number; archived: string[] }> {
  const wanted = [...new Set(ids)];
  const bad = wanted.find((id) => !UUID_RE.test(id));
  if (bad) throw new RecordNotFoundError('contractor', bad);
  if (wanted.length === 0) return { changed: 0, archived: [] };
  // Все строки — одним запросом и в одном порядке: одновременные назначения не встанут друг другу
  // поперёк.
  const locked = await tx
    .select({
      id: contractors.id,
      responsibleEmployeeId: contractors.responsibleEmployeeId,
      serviceStatus: contractors.serviceStatus,
    })
    .from(contractors)
    .where(and(inArray(contractors.id, wanted), scope))
    .orderBy(asc(contractors.id))
    .for('update');
  if (locked.length !== wanted.length) {
    const found = new Set(locked.map((r) => r.id));
    throw new RecordNotFoundError(
      'contractor',
      wanted.find((id) => !found.has(id))!,
    );
  }
  const archived = options.archived
    ? []
    : locked.filter((r) => r.serviceStatus === 'archived').map((r) => r.id);
  if (archived.length) return { changed: 0, archived };
  const moving = locked.filter((r) => r.responsibleEmployeeId !== employeeId);
  if (moving.length === 0) return { changed: 0, archived: [] };
  await tx
    .update(contractors)
    .set({
      responsibleEmployeeId: employeeId,
      version: sql`${contractors.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(
      inArray(
        contractors.id,
        moving.map((r) => r.id),
      ),
    );
  await writeHistory(
    tx,
    ...moving.map((r) => ({
      entity: 'contractor' as const,
      entityId: r.id,
      action: 'update' as const,
      changes: [
        { field: 'responsibleEmployeeId', from: r.responsibleEmployeeId, to: employeeId },
        ...(options.bulk ? [{ field: 'bulk', to: true }] : []),
        ...(options.handover ? [{ field: 'handover', to: true }] : []),
      ],
      contractorId: r.id,
    })),
  );
  await moveUnfinishedReports(
    tx,
    moving.map((r) => ({ contractorId: r.id, from: r.responsibleEmployeeId, to: employeeId })),
  );
  // Открытые задачи по контрагенту у прежнего ответственного переходят к новому (прототип `transferCp`).
  await moveContractorTasks(
    tx,
    moving.map((r) => ({ contractorId: r.id, from: r.responsibleEmployeeId })),
    employeeId,
  );
  // Деньги контрагентов, которые переводят на кошелёк ответственного, — на счёт нового (задача 2.19).
  await syncMoneyHolders(
    tx,
    moving.map((r) => r.id),
    'responsible',
  );
  return { changed: moving.length, archived: [] };
}

export interface EmployeeContractor {
  id: string;
  name: string;
  archived: boolean;
}

/** Контрагенты сотрудника, в том числе архивные, — для «Передать дела». */
export async function employeeContractors(
  tx: Tx,
  employeeId: string,
): Promise<EmployeeContractor[]> {
  return tx
    .select({
      id: contractors.id,
      name: contractors.name,
      archived: sql<boolean>`${contractors.serviceStatus} = 'archived'`,
    })
    .from(contractors)
    .where(eq(contractors.responsibleEmployeeId, employeeId))
    .orderBy(sql`${contractors.name} collate app.ru_natural`, contractors.id);
}

/**
 * Что есть по контрагенту — отчёты, деньги, проекты и услуги: без них его можно удалить (ТЗ
 * «Контрагента нельзя удалить, если по нему есть отчёты»). Деньги — операции по контрагенту (задача
 * 2.19); разовые услуги, в том числе удалённые (прототип cpActions: `SERVICES.some(s=>s.cp===c.id)`),
 * — задача 2.22; проекты (прототип: `PROJECTS.some(p=>p.cp===c.id)`) — задача 2.26.
 */
export async function contractorUsage(tx: Tx, id: string): Promise<ContractorUsage> {
  const [reportCount, money, services, projectRows, linked] = await Promise.all([
    contractorReportCount(tx, id),
    contractorHasMoney(tx, id),
    tx.select({ n: count() }).from(oneOffServices).where(eq(oneOffServices.contractorId, id)),
    tx.select({ n: count() }).from(projects).where(eq(projects.contractorId, id)),
    tx
      .select({ n: count() })
      .from(contractors)
      .where(
        or(
          eq(contractors.previousContractorId, id),
          and(eq(contractors.id, id), isNotNull(contractors.previousContractorId)),
        ),
      ),
  ]);
  return {
    linked: (linked[0]?.n ?? 0) > 0,
    reports: reportCount,
    money: money ? 1 : 0,
    projects: (services[0]?.n ?? 0) + (projectRows[0]?.n ?? 0),
  };
}

/**
 * Удалить контрагента вместе с дочерними записями (каскад); история остаётся с записью «удалён»
 * (название и ИНН). Проверку «нет отчётов, денег и проектов» делает вызывающий (`contractorUsage`).
 */
export async function deleteContractor(
  tx: Tx,
  row: Pick<typeof contractors.$inferSelect, 'id' | 'name' | 'inn'>,
): Promise<void> {
  await writeHistory(tx, {
    entity: 'contractor',
    entityId: row.id,
    action: 'delete',
    contractorId: row.id,
    changes: [
      { field: 'name', from: row.name },
      { field: 'inn', from: row.inn },
    ],
  });
  await tx.delete(contractors).where(eq(contractors.id, row.id));
}

/** Сотрудник организации для поля «Ответственный»: активен ли; null — нет такого. */
export async function employeeActive(tx: Tx, id: string): Promise<boolean | null> {
  if (!UUID_RE.test(id)) return null;
  const [row] = await tx
    .select({ active: employees.active })
    .from(employees)
    .where(eq(employees.id, id))
    // Назначение и «Заблокировать» одновременно: одно ждёт другого, дела не остаются за заблокированным.
    .for('share');
  return row ? row.active : null;
}

/** Действующие сотрудники для поля «Ответственный бухгалтер» формы контрагента: по имени. */
export async function responsibleOptions(tx: Tx): Promise<{ id: string; shortName: string }[]> {
  return tx
    .select({ id: employees.id, shortName: employees.shortName })
    .from(employees)
    .where(eq(employees.active, true))
    .orderBy(sql`${employees.shortName} collate app.ru_natural`, employees.id);
}

/** Значения справочников платформы, на которые ссылается контрагент: есть ли и действует ли. */
export interface ContractorDictValues {
  forms: Map<string, { active: boolean; declarationFor: 'org' | 'ip' }>;
  regimes: Map<string, boolean>;
  benefits: Map<string, boolean>;
  bases: Map<string, boolean>;
  taxOffices: Map<string, boolean>;
  gked: Map<string, { active: boolean; level: string }>;
}

/** Прочитать значения справочников по кодам (для проверки «есть и действует» перед сохранением). */
export async function contractorDictValues(
  tx: Tx,
  codes: {
    forms: string[];
    regimes: string[];
    benefits: string[];
    bases: string[];
    taxOffices: string[];
    gked: string[];
  },
): Promise<ContractorDictValues> {
  const none = (list: string[]) => (list.length ? list : ['']);
  const [forms, regimes, benefits, bases, offices, gked] = await Promise.all([
    tx
      .select({
        code: ownershipForms.code,
        active: ownershipForms.active,
        declarationFor: ownershipForms.declarationFor,
      })
      .from(ownershipForms)
      .where(inArray(ownershipForms.code, none(codes.forms))),
    tx
      .select({ code: taxRegimes.code, active: taxRegimes.active })
      .from(taxRegimes)
      .where(inArray(taxRegimes.code, none(codes.regimes))),
    tx
      .select({ code: taxBenefits.code, active: taxBenefits.active })
      .from(taxBenefits)
      .where(inArray(taxBenefits.code, none(codes.benefits))),
    tx
      .select({ code: reportBases.code, active: reportBases.active })
      .from(reportBases)
      .where(inArray(reportBases.code, none(codes.bases))),
    tx
      .select({ code: taxOffices.code, active: taxOffices.active })
      .from(taxOffices)
      .where(inArray(taxOffices.code, none(codes.taxOffices))),
    tx
      .select({ code: gkedItems.code, active: gkedItems.active, level: gkedItems.level })
      .from(gkedItems)
      .where(inArray(gkedItems.code, none(codes.gked))),
  ]);
  return {
    forms: new Map(
      forms.map((f) => [f.code, { active: f.active, declarationFor: f.declarationFor }]),
    ),
    regimes: new Map(regimes.map((x) => [x.code, x.active])),
    benefits: new Map(benefits.map((x) => [x.code, x.active])),
    bases: new Map(bases.map((x) => [x.code, x.active])),
    taxOffices: new Map(offices.map((x) => [x.code, x.active])),
    gked: new Map(gked.map((x) => [x.code, { active: x.active, level: x.level }])),
  };
}

/**
 * Справочники для сверки с ГКЭД (`gkedCheck`): коды контрагента с их предками (для правил «секция
 * буквой»), режимы, льготы, ставки единого налога, группы кодов и — если переданы — назначенные виды
 * отчётов с их режимами.
 */
export async function contractorGkedDicts(
  tx: Tx,
  codes: readonly string[],
  typeCodes: readonly string[] = [],
): Promise<GkedDicts> {
  const [index, regimes, benefits, rates, groupsRow, types, typeRegimes] = await Promise.all([
    gkedIndexOf(tx, codes),
    tx
      .select({
        code: taxRegimes.code,
        name: taxRegimes.name,
        article: taxRegimes.article,
        gked: taxRegimes.gked,
      })
      .from(taxRegimes),
    tx
      .select({ code: taxBenefits.code, name: taxBenefits.name, gked: taxBenefits.gked })
      .from(taxBenefits),
    tx
      .select({
        code: singleTaxRates.code,
        rate: singleTaxRates.rate,
        activity: singleTaxRates.activity,
        gked: singleTaxRates.gked,
      })
      .from(singleTaxRates)
      .where(eq(singleTaxRates.active, true))
      .orderBy(asc(singleTaxRates.sortOrder)),
    tx
      .select({ payload: platformReference.payload })
      .from(platformReference)
      .where(eq(platformReference.key, 'gkedGroups')),
    typeCodes.length
      ? tx
          .select({
            code: reportTypes.code,
            shortName: reportTypes.shortName,
            kind: reportTypes.kind,
            gked: reportTypes.gked,
          })
          .from(reportTypes)
          .where(inArray(reportTypes.code, [...typeCodes]))
      : Promise.resolve([]),
    typeCodes.length
      ? tx
          .select({ type: reportTypeRegimes.reportTypeCode, regime: reportTypeRegimes.regimeCode })
          .from(reportTypeRegimes)
          .where(
            and(
              inArray(reportTypeRegimes.reportTypeCode, [...typeCodes]),
              eq(reportTypeRegimes.relation, 'applies'),
            ),
          )
      : Promise.resolve([]),
  ]);
  const groups = Object.entries(
    (groupsRow[0]?.payload ?? {}) as Record<
      string,
      { name?: string; codes?: string[]; ask?: string }
    >,
  ).map(([id, g]) => ({ id, name: g.name ?? '', codes: g.codes ?? [], ask: g.ask ?? '' }));
  return {
    index,
    regimes: regimes.map((r) => ({ ...r, gked: r.gked as GkedRule | null })),
    benefits: benefits.map((b) => ({ ...b, gked: b.gked as GkedRule | null })),
    rates: rates.map((x) => ({ ...x, gked: x.gked as GkedRule | null })),
    types: types.map((x) => ({
      code: x.code,
      shortName: x.shortName,
      kind: x.kind as ReportKind,
      gked: x.gked as GkedRule | null,
      regimes: typeRegimes.filter((r) => r.type === x.code).map((r) => r.regime),
    })),
    groups,
  };
}
