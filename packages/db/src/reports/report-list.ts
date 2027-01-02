import {
  CLOSED_MONTH_MARK,
  addDays,
  assignmentRateText,
  auditActorName,
  formatText,
  OPEN_REPORT_STATUSES,
  rateText,
  singleTaxVariantCount,
  enZeroIp,
  REPORT_MONTH_SHIFT,
  reportWeek,
  SINGLE_TAX_TYPES,
  TERM_PERIOD,
  termEnd,
  type AssignmentRate,
  type CalSliceList,
  type IsoDate,
  type ListQuery,
  type MonthOverviewReport,
  type MonthPlanReport,
  type ReportAct,
  type ReportRowPeriod,
  type PaymentStatus,
  type ReportFunds,
  type ReportStatus,
  type ServiceStatus,
  type Translate,
  type YearMonth,
} from '@buhuchet/domain';
import { and, asc, desc, eq, ne, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Tx } from '../client';
import { placeAreaOf, titleWithPlace } from './place-title';
import {
  auditActorValue,
  listWhere,
  selectListExport,
  selectListPage,
  selectListValues,
  somUnitText,
  type ListColumns,
  type ListFrom,
  type ListPageResult,
  type ListTexts,
  type ListWindowFields,
} from '../list';
import {
  assignments,
  authorities,
  contractors,
  dueChangeReasons,
  employees,
  files,
  moneyAllocations,
  moneyOperations,
  contractorPlaces,
  orgReportTypes,
  reportDueChanges,
  orgSettings,
  ownershipForms,
  productionCalendar,
  reports,
  reportTypes,
  singleTaxRates,
  statusHistory,
  taxOffices,
  taxRegimes,
} from '../schema';
import type { FileListPart } from '../files/files';
import {
  FUNDS_STATE,
  NO_REPORT_MONEY,
  PAYMENT_STATUS,
  RECEIVED,
  reportMoney,
  rmField,
} from '../money/money-tax';
import { dateLiteral, dictLiteral, monthLiteral, textLiteral } from '../sql-text';
import type { AuditRecord } from '../staff/staff';
import { readStatusHistory, type StatusHistoryItem } from '../status';
import { actingId, actingName, mineSql } from '../staff/substitutions';
import { pastCandidate } from './report-past';

/*
 * Список «Отчеты для сдачи» на сервере (ТЗ «Отчеты для сдачи» → список; прототип modules/reports.js,
 * reportCols): столбцы, вкладки «В этом месяце» (до прототипа v186 — «На неделе»), «Просрочено», «Ожидают
 * подтверждения», «Все отчёты» и быстрый фильтр «Все / Сдать / Уплатить» (задача 2.13). Прежние версии уточнённых отчётов в списке не
 * видны (прототип visReports). Тексты, которые видны в ячейках (подписи периодов, «Что сделать», ставки
 * словами), приходят одной записью `lt` в FROM запроса: так у столбцов нет параметров и по ним работают
 * фильтр, сортировка и группы. Деньги и оплата (задача 2.19): «Оплачено в бюджет», «Получено от
 * контрагента», статус оплаты и сверка «Деньги» — из подзапроса `rm` (`REPORT_MONEY`), при включённом
 * «Учёте оплаты налогов»; просрочка оплаты — во вкладках «Просрочено» и «В этом месяце».
 */

const responsible = alias(employees, 'report_responsible');
const submitter = alias(employees, 'report_submitter');
const confirmer = alias(employees, 'report_confirmer');
const creator = alias(employees, 'report_creator');
const updater = alias(employees, 'report_updater');
const regime = alias(taxRegimes, 'report_regime');

const translate =
  (t: ListTexts): Translate =>
  (key, params) =>
    formatText(t(key), params);

/** Столбец записи текстов `lt`. */
const lt = (name: string) => sql.raw(`"lt"."${name}"`);

const TEXT_FIELDS = [
  'q_short',
  'h_short',
  'm_full',
  'q_full',
  'h_full',
  'y_full',
  'event_full',
  'event_default',
  'd_full',
  'days_one',
  'days_few',
  'days_many',
  'act_sub',
  'act_pay',
  'act_both',
  'version_primary',
  'version_revision',
  'overdue_sub',
  'mark_waiting',
  'mark_confirmed',
  'mark_confirmed_by',
  'mark_closed',
] as const;

/**
 * Запись текстов `lt` для запроса списка: подписи из словаря, названия месяцев и ставки словами на
 * сегодня — строки ЕНС с вариантами (`код:вариант`) и добавляемые строки видов (`вид:ключ`).
 */
async function listTexts(tx: Tx, t: ListTexts, today: IsoDate): Promise<SQL> {
  const tr = translate(t);
  const [rates, types] = await Promise.all([
    tx
      .select({
        code: singleTaxRates.code,
        rate: singleTaxRates.rate,
        rateCashless: singleTaxRates.rateCashless,
        rateCash: singleTaxRates.rateCash,
        periods: singleTaxRates.periods,
      })
      .from(singleTaxRates),
    tx
      .select({ code: reportTypes.code, rateAdditions: reportTypes.rateAdditions })
      .from(reportTypes)
      .where(sql`jsonb_array_length(${reportTypes.rateAdditions}) > 0`),
  ]);
  const en: Record<string, string> = {};
  // «Ставки по датам» (доработки 20.12.2026, налоги, Д1 п. 3; прототип v213 rateOf: ставка — по периоду отчёта):
  // даты, где у какой-то строки меняется период, и тексты строки с каждой из них (`enp`); отчёт берёт последний
  // кусок, начавшийся не позже первого дня его периода. Без «Ставок по датам» — ставка на сегодня (`en`).
  const breaks = [
    ...new Set(
      rates.flatMap((x) => x.periods.flatMap((p) => [p.from, p.to ? addDays(p.to, 1) : undefined])),
    ),
  ]
    .filter((d): d is string => !!d)
    .sort();
  const enp: Record<string, { s: string; t: string }[]> = {};
  for (const x of rates) {
    const count = Math.max(1, singleTaxVariantCount(x.code, rates));
    for (let v = 0; v < count; v++) {
      const line = (date: string) =>
        tr('report.rate.en_line', {
          code: x.code,
          rate: rateText(x, rates, { date, variant: v, short: true }, tr),
        });
      en[`${x.code}:${v}`] = line(today);
      if (!breaks.length) continue;
      const parts = ['0000-01-01', ...breaks].map((s) => ({ s, t: line(s) }));
      if (parts.some((p) => p.t !== parts[0]!.t)) enp[`${x.code}:${v}`] = parts;
    }
  }
  const adds: Record<string, string> = {};
  for (const type of types) {
    for (const x of type.rateAdditions) {
      adds[`${type.code}:${x.k}`] = rateText(x, rates, { date: today, short: true }, tr);
    }
  }
  const record = {
    q_short: t('report.period.q_short'),
    h_short: t('report.period.h_short'),
    m_full: t('report.period.m_full'),
    q_full: t('report.period.q_full'),
    h_full: t('report.period.h_full'),
    y_full: t('report.period.y_full'),
    event_full: t('report.period.event_full'),
    event_default: t('report.event.default'),
    d_full: t('report.period.d_full'),
    days_one: t('report.period.days.one'),
    days_few: t('report.period.days.few'),
    days_many: t('report.period.days.many'),
    act_sub: t('report.act.sub'),
    act_pay: t('report.act.pay'),
    act_both: t('report.act.both'),
    version_primary: t('report.version.primary'),
    version_revision: t('report.version.revision'),
    overdue_sub: t('report.overdue.sub'),
    mark_waiting: t('status.report.waiting'),
    mark_confirmed: t('status.report.confirmed'),
    mark_confirmed_by: t('status.mark_confirmed_by'),
    mark_closed: t('report.past.mark'),
    months: Array.from({ length: 12 }, (_, i) => t(`report.month.${i + 1}`)),
    en,
    enp,
    adds,
  };
  const fields = [
    ...TEXT_FIELDS.map((f) => `${f} text`),
    'months text[]',
    'en jsonb',
    'enp jsonb',
    'adds jsonb',
  ];
  return sql`jsonb_to_record(${JSON.stringify(record)}::jsonb) as lt(${sql.raw(fields.join(', '))})`;
}

/** Отчёты со справочными названиями, назначением и ответственным — без денег и текстов. */
function joinReports(tx: Tx, fields: object) {
  return (
    tx
      .select(fields as Record<string, SQL>)
      .from(reports)
      .innerJoin(contractors, eq(contractors.id, reports.contractorId))
      .innerJoin(reportTypes, eq(reportTypes.code, reports.reportTypeCode))
      .innerJoin(authorities, eq(authorities.code, reportTypes.authorityCode))
      .innerJoin(ownershipForms, eq(ownershipForms.code, contractors.formCode))
      .leftJoin(regime, eq(regime.code, contractors.regimeCode))
      // УГНС отчёта — его места учёта, у основного места — контрагента (доработки 11.12.2026, места учёта, П4).
      .leftJoin(contractorPlaces, eq(contractorPlaces.id, reports.placeId))
      .leftJoin(taxOffices, eq(taxOffices.code, REPORT_OFFICE_CODE))
      .leftJoin(assignments, eq(assignments.id, reports.assignmentId))
      .leftJoin(responsible, eq(responsible.id, reports.responsibleEmployeeId))
      .leftJoin(submitter, eq(submitter.userId, reports.submittedBy))
      .leftJoin(confirmer, eq(confirmer.userId, reports.confirmedBy))
      .leftJoin(creator, eq(creator.userId, reports.createdBy))
      .leftJoin(updater, eq(updater.userId, reports.updatedBy))
      .$dynamic()
  );
}

/**
 * Сверка денег `rm` для отчётов, отобранных `where` (аудит 06.12, Н-11): только по их контрагентам,
 * а без «Учёта оплаты налогов» — пустая (денежных столбцов на экране нет). Раньше каждый запрос считал
 * резерв по всем отчётам и операциям организации.
 */
function moneyFor(tx: Tx, where: SQL | undefined, taxpay: boolean): SQL {
  if (!taxpay) return NO_REPORT_MONEY;
  return reportMoney(
    joinReports(tx, { id: reports.contractorId })
      .where(where)
      .groupBy(reports.contractorId)
      .getSQL(),
  );
}

/** Отчёты со справочными названиями, назначением, ответственным, сверкой денег `money` и текстами `lt`. */
function fromReports(tx: Tx, fields: object, texts: SQL, money: SQL) {
  return joinReports(tx, fields)
    .leftJoin(money, sql`${rmField('id')} = ${reports.id}`)
    .innerJoin(texts, sql`true`);
}

/** Месяц срока сдачи `YYYY-MM`. */
const DUE_MONTH = sql`to_char(${reports.dueDate}, 'YYYY-MM')`;

/**
 * Кого замещает вошедший по этому отчёту (прототип `depRep`): ответственного за отчёт, а если отчёт не его
 * собственный — ответственного контрагента.
 */
const ownReport = sql`exists (select 1 from ${employees} own_e where own_e.id = ${reports.responsibleEmployeeId} and own_e.user_id = app.current_user_id())`;
const actingOf = (of: typeof actingId) =>
  sql`(case when ${ownReport} then null else coalesce(${of(reports.responsibleEmployeeId)}, ${of(contractors.responsibleEmployeeId)}) end)`;
const ACTING_ID = actingOf(actingId);
const ACTING_NAME = actingOf(actingName);

const statusIn = (statuses: Iterable<string>) =>
  sql`${reports.status} in (${sql.join([...statuses].map(textLiteral), sql`, `)})`;
const OPEN = statusIn(OPEN_REPORT_STATUSES);
const DONE = statusIn(['submitted', 'not_required']);

/**
 * Просрочена сдача (прототип derive: r.overdue): несданный отчёт со сдачей, срок прошёл, контрагент не
 * приостановлен. У архивного несданные за месяцы обслуживания остаются просроченными (ТЗ «Архив»).
 */
const overdueOf = (today: IsoDate) =>
  sql`(${contractors.serviceStatus} <> 'paused' and ${reports.act} <> 'pay' and ${OPEN} and ${reports.dueDate} < ${dateLiteral(today)})`;

/** Загруженные файлы отчёта (столбец «Файлов», аудит 06.12, Н-99). */
const REPORT_FILES = sql<number>`(select count(*)::int from ${files} where ${files.orgId} = ${reports.orgId} and ${files.sourceKind} = 'report' and ${files.sourceId} = ${reports.id} and ${files.state} = 'ready')`;

/** Налог не оплачен полностью: сумма больше 0, «Не оплачено» или «Оплачено частично». */
const UNPAID = sql`(${reports.act} <> 'sub' and ${reports.status} <> 'not_required' and ${reports.amount} > 0 and ${reports.paid} < ${reports.amount})`;

/**
 * «Уплата» без суммы (извещение по налогу ещё не пришло): после срока оплаты — тоже «Оплата
 * просрочена» (аудит 06.12, Н-9; ТЗ «Доработки 06.12.2026», П5; прототип v196 `derive`).
 */
const NO_SUM = sql`(${reports.act} = 'pay' and ${reports.status} <> 'not_required' and ${reports.amount} is null and not ${reports.closedPay})`;

/**
 * Просрочена оплата (прототип derive: r.payOverdue): при «Учёте оплаты налогов» — налог не оплачен
 * полностью (или у «Уплаты» нет суммы), срок оплаты прошёл, контрагент не приостановлен (прежних версий
 * в списке нет).
 */
const payOverdueOf = (today: IsoDate, taxpay: boolean) =>
  taxpay
    ? // Без срока оплаты — не просрочена (а не NULL: ответ календаря и списков ждёт true или false).
      sql`coalesce(${contractors.serviceStatus} <> 'paused' and not ${reports.superseded} and (${UNPAID} or ${NO_SUM}) and ${reports.payDue} < ${dateLiteral(today)}, false)`
    : sql`false`;

/**
 * Сдача ждёт подтверждения (прототип repWait): сдан, у вида есть сдача, подтверждения нет — только при
 * включённой в учётной политике «Сдача отчётов требует подтверждения».
 */
const waitingOf = (confirm: boolean) =>
  confirm
    ? sql`(${reports.status} = 'submitted' and ${reports.act} <> 'pay' and ${reports.confirmedAt} is null)`
    : sql`false`;

/** День сдачи по Бишкеку (прототип repWaitDays: `subAt || subDate`). */
const SUBMITTED_DAY = sql`coalesce((${reports.submittedAt} at time zone 'Asia/Bishkek')::date, ${reports.submittedOn})`;

/** Быстрый фильтр над списком (ТЗ «Метка «Что нужно сделать»» → «Все / Сдать / Уплатить»). */
export const REPORT_QUICK = ['all', 'sub', 'pay'] as const;
export type ReportQuick = (typeof REPORT_QUICK)[number];

/**
 * «Сдать» — отчёты со сдачей, которые ещё не сданы; «Уплатить» — отчёты с уплатой, где сумма не указана
 * или налог ещё не оплачен полностью (прототип actQ); «Не требуется» — ни там ни там.
 */
function quickOf(q: ReportQuick): SQL | undefined {
  if (q === 'sub') return sql`(${reports.act} <> 'pay' and ${OPEN})`;
  if (q === 'pay') {
    return sql`(${reports.act} <> 'sub' and ${reports.status} <> 'not_required' and not ${reports.closedPay} and (${reports.amount} is null or (${reports.amount} > 0 and ${reports.paid} < ${reports.amount})))`;
  }
  return undefined;
}

/** УГНС отчёта: места учёта или основное контрагента (прототип `repUgns`). */
const REPORT_OFFICE_CODE = sql<
  string | null
>`coalesce(${contractorPlaces.taxOfficeCode}, ${contractors.taxOfficeCode})`;

/** Район места учёта для метки отчёта (прототип `plArea`): у отчёта основного места — null. */
const PLACE_AREA = sql<
  string | null
>`case when ${reports.placeId} is null then null else regexp_replace(coalesce(nullif(${taxOffices.shortName}, ''), ${taxOffices.name}, ''), ',\\s*[^,]*$', '') end`;

/** «001 · Октябрьский» — код ГНС и краткое название (прототип ugnsLabel). */
const TAX_OFFICE_LABEL = sql<
  string | null
>`case when ${taxOffices.code} is null then null else coalesce(${taxOffices.gnsCode} || ' · ', '') || ${taxOffices.shortName} end`;

const year = sql`extract(year from ${reports.periodStart})::int::text`;
const month = sql`extract(month from ${reports.periodStart})::int`;
const romanQ = sql`(array['I','II','III','IV'])[extract(quarter from ${reports.periodStart})::int]`;
const romanH = sql`(array['I','II'])[case when ${month} <= 6 then 1 else 2 end]`;
const sub2 = (template: SQL, a: [string, SQL], b: [string, SQL]) =>
  sql`replace(replace(${template}, ${textLiteral(`{${a[0]}}`)}, ${a[1]}), ${textLiteral(`{${b[0]}}`)}, ${b[1]})`;

/**
 * Подпись периода (прототип plabel): «10.2026», «III кв. 2026», «I пол. 2026», «2026», «11.2026 · 05.11».
 * `q`, `h` — шаблоны «{n} кв. {y}» и «{n} пол. {y}» из словаря.
 */
const TERM_END = sql`(${reports.periodStart} + ${reports.termDays} - 1)`;
const periodLabel = (q: SQL, h: SQL) => sql<string>`case
  when ${reports.eventDate} is not null then to_char(${reports.eventDate}, 'MM.YYYY') || ' · ' || to_char(${reports.eventDate}, 'DD.MM')
  when ${reports.period} = 'D' then to_char(${reports.periodStart}, 'DD.MM') || '–' || to_char(${TERM_END}, 'DD.MM.YYYY')
  when ${reports.period} = 'M' then to_char(${reports.periodStart}, 'MM.YYYY')
  when ${reports.period} = 'Q' then ${sub2(q, ['n', romanQ], ['y', year])}
  when ${reports.period} = 'H' then ${sub2(h, ['n', romanH], ['y', year])}
  else ${year} end`;
const PERIOD_LABEL = periodLabel(lt('q_short'), lt('h_short'));

/**
 * Период полностью (прототип phuman): «Октябрь 2026», «III квартал 2026», «2026 год», «… · дата ввоза 05.11.2026»;
 * у строки «По сроку в днях» — «с 01.12.2026 по 30.12.2026 (30 дней)» (доработки 19.12.2026, П6).
 */
const monthName = sql`${lt('months')}[${month}]`;
// Форма слова «день» после числа — как `pluralForm` домена.
const DAYS_WORD = sql`case when ${reports.termDays} % 100 between 11 and 14 then ${lt('days_many')} when ${reports.termDays} % 10 = 1 then ${lt('days_one')} when ${reports.termDays} % 10 between 2 and 4 then ${lt('days_few')} else ${lt('days_many')} end`;
const TERM_FULL = sql`replace(replace(replace(replace(${lt('d_full')}, '{from}', to_char(${reports.periodStart}, 'DD.MM.YYYY')), '{to}', to_char(${TERM_END}, 'DD.MM.YYYY')), '{n}', ${reports.termDays}::text), '{days}', ${DAYS_WORD})`;
const PERIOD_FULL = sql<string>`case
  when ${reports.period} = 'D' then ${TERM_FULL}
  when ${reports.eventDate} is not null then replace(replace(replace(${lt('event_full')}, '{period}', ${sub2(lt('m_full'), ['month', monthName], ['y', year])}), '{event}', lower(left(coalesce(nullif(${reportTypes.eventLabel}, ''), ${lt('event_default')}), 1)) || substr(coalesce(nullif(${reportTypes.eventLabel}, ''), ${lt('event_default')}), 2)), '{date}', to_char(${reports.eventDate}, 'DD.MM.YYYY'))
  when ${reports.period} = 'M' then ${sub2(lt('m_full'), ['month', monthName], ['y', year])}
  when ${reports.period} = 'Q' then ${sub2(lt('q_full'), ['n', romanQ], ['y', year])}
  when ${reports.period} = 'H' then ${sub2(lt('h_full'), ['n', romanH], ['y', year])}
  else replace(${lt('y_full')}, '{y}', ${year}) end`;

/** Ключ периода для фильтра и сортировки: первое число и дата события. */
const PERIOD_KEY = sql<string>`${reports.periodStart}::text || coalesce(' ' || ${reports.eventDate}::text, '')`;

/** Ставка назначения коротко (прототип aRateTxt, short): «ЕНС-04 · 4 / 6 %», «12 %; 1 / 2 %». */
// В скобках: `->>` связывает сильнее `||`, без них искался бы ключ «ЕНС-04», а не «ЕНС-04:0».
const enKey = sql`((e.x ->> 'code') || ':' || coalesce(e.x ->> 'variant', '0'))`;
/** Строка ЕНС по периоду отчёта: кусок «Ставок по датам» (`enp`), иначе — на сегодня (`en`). */
const enLine = sql`coalesce((select p.x ->> 't' from jsonb_array_elements(${lt('enp')} -> ${enKey}) p(x) where p.x ->> 's' <= ${reports.periodStart}::text order by p.x ->> 's' desc limit 1), ${lt('en')} ->> ${enKey})`;
const RATE = sql<string | null>`case
  when ${assignments.reportTypeCode} in (${sql.join(SINGLE_TAX_TYPES.map(textLiteral), sql`, `)})
    then (select string_agg(${enLine}, '; ' order by e.ord) from jsonb_array_elements(${assignments.enRates}) with ordinality e(x, ord) where ${lt('en')} ->> ${enKey} is not null)
  else concat_ws('; ', ${assignments.rate}, (select string_agg(${lt('adds')} ->> (${assignments.reportTypeCode} || ':' || u.k), '; ' order by u.o) from unnest(${assignments.rateAdditions}) with ordinality u(k, o) where ${lt('adds')} ->> (${assignments.reportTypeCode} || ':' || u.k) is not null)) end`;

/** Что уплачивается (прототип paysTxt): платежи вида, орган — если платежей несколько или он другой. */
const PAYS = sql<string>`case when ${reports.act} = 'sub' then '' else coalesce((select string_agg(p.x ->> 'name' || case when coalesce(p.x ->> 'authority', '') <> '' and (jsonb_array_length(${reportTypes.payments}) > 1 or p.x ->> 'authority' <> ${reportTypes.authorityCode}) then ' (' || coalesce((select a.name from ${authorities} a where a.code = p.x ->> 'authority'), p.x ->> 'authority') || ')' else '' end, '; ' order by p.ord) from jsonb_array_elements(${reportTypes.payments}) with ordinality p(x, ord)), '') end`;

/*
 * Аудит полей списка (доработки 20.12.2026, П5; прототип v214 reportCols `cpresp`, `cpsvc`, `how`, `fixw`,
 * `subat`): ответственный и статус обслуживания контрагента, как создан, причина исправления, когда отмечен «Сдан».
 */
/** Ответственный за контрагента отчёта — краткое имя. */
const CP_RESPONSIBLE_NAME = sql<
  string | null
>`(select e.short_name from ${employees} e where e.id = ${contractors.responsibleEmployeeId})`;

/**
 * «Как создан»: по назначению вида (`auto`) или разовым отчётом «+ Добавить» → «Разовый отчёт» без назначения
 * (`manual`, в истории — «Создан вручную»).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-201 — в прототипе v214 `how` берёт признак повторяющейся суммы `r.auto`.
const CREATED_HOW = sql<string>`case when ${reports.assignmentId} is null then 'manual' else 'auto' end`;

/**
 * «Причина исправления»: у отчёта в статусе «Требует исправления» — причина последнего возврата из «Истории
 * статусов» (прототип `fixWhy` очищается сменой статуса).
 */
const FIX_REASON = sql<
  string | null
>`case when ${reports.status} = 'needs_fix' then (select nullif(${statusHistory.reason}, ${sql.raw(`'${CLOSED_MONTH_MARK}'`)}) from ${statusHistory} where ${statusHistory.orgId} = ${reports.orgId} and ${statusHistory.scale} = 'report' and ${statusHistory.entityId} = ${reports.id} and ${statusHistory.toStatus} = 'needs_fix' and not ${statusHistory.isRollback} order by ${statusHistory.at} desc, ${statusHistory.id} desc limit 1) end`;

const STATUS_ORDER = sql`case ${reports.status} when 'todo' then 0 when 'in_progress' then 1 when 'needs_fix' then 2 when 'submitted' then 3 else 4 end`;
const CREATED_BY = auditActorValue(reports.createdBy, creator.shortName);

/**
 * Столбцы списка отчётов (прототип reportCols): ключи — как у столбцов экрана. У вида «Уплата» нет
 * статуса сдачи и даты сдачи, у вида «Сдача» — суммы и срока оплаты (в ячейке «—»).
 */
export function reportListColumns(
  t: ListTexts,
  options: { today: IsoDate; confirm: boolean; taxpay: boolean },
): ListColumns {
  const statusText = sql`case ${reports.status} ${sql.join(
    ['todo', 'in_progress', 'submitted', 'needs_fix', 'not_required'].map(
      (s) => sql`when ${textLiteral(s)} then ${t(`status.report.${s}`)}`,
    ),
    sql` `,
  )} end`;
  const overdue = overdueOf(options.today);
  const payOverdue = payOverdueOf(options.today, options.taxpay);
  const paymentText = sql`case ${PAYMENT_STATUS} ${sql.join(
    ['unpaid', 'partial', 'paid', 'not_required'].map(
      (s) => sql`when ${textLiteral(s)} then ${t(`status.payment.${s}`)}`,
    ),
    sql` `,
  )} end`;
  const fundsText = sql`case ${FUNDS_STATE} ${sql.join(
    ['paid', 'enough', 'short'].map(
      (s) => sql`when ${textLiteral(s)} then ${t(`report.funds.${s}`)}`,
    ),
    sql` `,
  )} end`;
  const waiting = waitingOf(options.confirm);
  const marked = options.confirm
    ? sql`(${reports.status} = 'submitted' and ${reports.act} <> 'pay')`
    : sql`false`;
  return {
    cp: { type: 'text', label: 'report.col.cp', value: contractors.name },
    inn: { type: 'text', label: 'report.col.inn', value: contractors.inn, compact: true },
    taxOffice: {
      type: 'enum',
      label: 'report.col.tax_office',
      value: REPORT_OFFICE_CODE,
      display: TAX_OFFICE_LABEL,
      sort: { value: TAX_OFFICE_LABEL, text: true },
    },
    // Значение — краткое название, как в прототипе (`val: T[r.t].short`): «1-Т» месячный и годовой —
    // одно значение фильтра и одна группа.
    type: {
      type: 'enum',
      label: 'report.col.type',
      value: reportTypes.shortName,
      sort: { value: reportTypes.shortName, text: true },
    },
    act: {
      type: 'enum',
      label: 'report.col.act',
      value: reports.act,
      display: sql`case ${reports.act} when 'sub' then ${lt('act_sub')} when 'pay' then ${lt('act_pay')} else ${lt('act_both')} end`,
      sort: {
        value: sql`case ${reports.act} when 'sub' then 1 when 'both' then 2 else 3 end`,
        text: false,
      },
    },
    rate: { type: 'enum', label: 'report.col.rate', value: RATE },
    organ: {
      type: 'enum',
      label: 'report.col.organ',
      value: reportTypes.authorityCode,
      display: authorities.name,
      sort: { value: authorities.name, text: true },
    },
    period: {
      type: 'enum',
      label: 'report.col.period',
      value: PERIOD_KEY,
      display: PERIOD_LABEL,
      sort: { value: PERIOD_KEY, text: false },
    },
    due: { type: 'date', label: 'report.col.due', value: reports.dueDate },
    // «Месяц срока» — группировка списка отчётов организации в Админке (доработки 20.11.2026, пакет 2,
    // блок 1, пункт 2; прототип v150 OC_REPCOLS `m`).
    dueMonth: {
      type: 'enum',
      label: 'report.col.due_month',
      value: DUE_MONTH,
      // Как на экране (`monthLabel`, прототип fmtMon): «ноябрь 2026».
      display: sql`lower(${lt('months')}[extract(month from ${reports.dueDate})::int] collate app.ru_natural) || ' ' || extract(year from ${reports.dueDate})::int::text`,
      sort: { value: DUE_MONTH, text: false },
    },
    days: {
      type: 'int',
      label: 'report.col.days',
      value: sql`case when ${DONE} then null else ${reports.dueDate} - ${dateLiteral(options.today)} end`,
    },
    status: {
      type: 'enum',
      label: 'report.col.status',
      value: sql`case when ${reports.act} = 'pay' then null else ${reports.status} end`,
      display: sql`case when ${reports.act} = 'pay' then null else ${statusText} end`,
      sort: { value: STATUS_ORDER, text: false },
    },
    // «Ждёт, дней» и «Сдал» — во вкладке «Ожидают подтверждения» (прототип reportCols, o.waiting).
    wait: {
      type: 'int',
      label: 'report.col.wait',
      value: sql`case when ${waiting} then ${dateLiteral(options.today)} - ${SUBMITTED_DAY} end`,
    },
    submittedBy: {
      type: 'enum',
      label: 'report.col.submitted_by',
      value: sql`coalesce(${submitter.id}, ${reports.responsibleEmployeeId})`,
      display: sql`coalesce(${submitter.shortName}, ${responsible.shortName})`,
      sort: { value: sql`coalesce(${submitter.shortName}, ${responsible.shortName})`, text: true },
    },
    submitted: {
      type: 'date',
      label: 'report.col.submitted',
      value: sql`case when ${reports.act} = 'pay' then null else ${reports.submittedOn} end`,
    },
    amount: {
      type: 'money',
      label: 'report.col.amount',
      value: sql`case when ${reports.act} = 'sub' then null else ${reports.amount} end`,
      total: true,
    },
    // Деньги по отчёту (задача 2.19; прототип reportCols): «Получено от контрагента», «Оплачено в
    // бюджет», «Осталось оплатить», «Статус оплаты» и сверка «Деньги».
    received: {
      type: 'money',
      label: 'report.col.received',
      value: sql`case when ${reports.act} <> 'sub' and ${reports.amount} > 0 then ${RECEIVED} end`,
      total: true,
    },
    paid: {
      type: 'money',
      label: 'report.col.paid',
      value: sql`case when ${reports.act} <> 'sub' then ${reports.paid} end`,
      total: true,
    },
    left: {
      type: 'money',
      label: 'report.col.left',
      value: sql`case when ${reports.act} <> 'sub' and ${reports.amount} > 0 then greatest(0, ${reports.amount} - ${reports.paid}) end`,
      total: true,
    },
    payDue: {
      type: 'date',
      label: 'report.col.pay_due',
      value: sql`case when ${reports.act} = 'sub' then null else ${reports.payDue} end`,
    },
    paymentStatus: {
      type: 'enum',
      label: 'report.col.payment_status',
      value: sql`case when ${reports.act} = 'sub' then null else ${PAYMENT_STATUS} end`,
      display: sql`case when ${reports.act} = 'sub' then null else ${paymentText} end`,
      sort: {
        value: sql`case ${PAYMENT_STATUS} when 'unpaid' then 0 when 'partial' then 1 when 'paid' then 2 else 3 end`,
        text: false,
      },
    },
    funds: {
      type: 'enum',
      label: 'report.col.funds',
      value: FUNDS_STATE,
      display: fundsText,
      sort: {
        value: sql`case ${FUNDS_STATE} when 'short' then 0 when 'enough' then 1 when 'paid' then 2 end`,
        text: false,
      },
    },
    overdue: {
      type: 'enum',
      label: 'report.col.overdue',
      value: sql`case when ${overdue} and ${payOverdue} then 'both' when ${overdue} then 'sub' when ${payOverdue} then 'pay' end`,
      display: sql`case when ${overdue} and ${payOverdue} then ${t('report.overdue.both')} when ${overdue} then ${lt('overdue_sub')} when ${payOverdue} then ${t('report.overdue.pay')} end`,
    },
    pays: { type: 'text', label: 'report.col.pays', value: PAYS },
    responsible: {
      type: 'enum',
      label: 'report.col.responsible',
      value: reports.responsibleEmployeeId,
      display: responsible.shortName,
      sort: { value: responsible.shortName, text: true },
    },
    formCode: { type: 'text', label: 'report.col.form_code', value: reportTypes.formCode },
    // Текстом, как в прототипе (`type: 'text'`): фильтр — по части слова, «III квартал».
    periodFull: {
      type: 'text',
      label: 'report.col.period_full',
      value: PERIOD_FULL,
      sort: { value: PERIOD_KEY, text: false },
    },
    dueBase: { type: 'date', label: 'report.col.due_base', value: reports.dueBase },
    // «Подтверждение» и «Дата подтверждения» — при подтверждении сдачи в учётной политике.
    confirm: {
      type: 'enum',
      label: 'report.col.confirm',
      // «Ждёт подтверждения» или «Подтвердил <кто>» (прототип repConfTxt): у каждого подтвердившего — своё значение.
      value: sql`case when ${marked} then case when ${reports.closedSubmit} then 'closed' when ${reports.confirmedAt} is null then 'waiting' else coalesce(${confirmer.id}::text, 'confirmed') end end`,
      display: sql`case when ${marked} then case when ${reports.closedSubmit} then ${lt('mark_closed')} when ${reports.confirmedAt} is null then ${lt('mark_waiting')} when ${confirmer.id} is null then ${lt('mark_confirmed')} else replace(${lt('mark_confirmed_by')}, '{who}', ${confirmer.shortName}) end end`,
    },
    confirmedOn: {
      type: 'date',
      label: 'report.col.confirmed_on',
      value: sql`case when ${marked} then (${reports.confirmedAt} at time zone 'Asia/Bishkek')::date end`,
    },
    // Аудит 06.12, Н-99 (прототип `rfiles`): «Файлов» — сколько файлов загружено к отчёту.
    rfiles: { type: 'int', label: 'report.col.files', value: REPORT_FILES },
    version: {
      type: 'enum',
      label: 'report.col.version',
      value: sql`${reports.revision}::text`,
      display: sql`case when ${reports.revision} = 0 then ${lt('version_primary')} else replace(${lt('version_revision')}, '{n}', ${reports.revision}::text) end`,
      sort: { value: reports.revision, text: false },
    },
    ownership: {
      type: 'enum',
      label: 'report.col.ownership',
      value: contractors.formCode,
      display: ownershipForms.name,
      sort: { value: ownershipForms.name, text: true },
    },
    regime: {
      type: 'enum',
      label: 'report.col.regime',
      value: contractors.regimeCode,
      display: regime.name,
      sort: { value: regime.name, text: true },
    },
    // Аудит полей (доработки 20.12.2026, П5; прототип v214 reportCols).
    cpResponsible: {
      type: 'enum',
      label: 'report.col.cp_responsible',
      value: contractors.responsibleEmployeeId,
      display: CP_RESPONSIBLE_NAME,
      sort: { value: CP_RESPONSIBLE_NAME, text: true },
    },
    // «Замещаю» — чьи это дела у заместителя (доработки 26.12.2026, П4).
    acting: {
      type: 'enum',
      label: 'staff.dep.col',
      value: ACTING_ID,
      display: ACTING_NAME,
    },
    cpService: {
      type: 'enum',
      label: 'report.col.cp_service',
      value: contractors.serviceStatus,
      display: sql`case ${contractors.serviceStatus} when 'active' then ${t('status.service.active')} when 'paused' then ${t('status.service.paused')} else ${t('status.service.archived')} end`,
      sort: {
        value: sql`case ${contractors.serviceStatus} when 'active' then 0 when 'paused' then 1 else 2 end`,
        text: false,
      },
    },
    createdHow: {
      type: 'enum',
      label: 'report.col.created_how',
      value: CREATED_HOW,
      display: sql`case when ${reports.assignmentId} is null then ${t('report.how.manual')} else ${t('report.how.auto')} end`,
    },
    fixReason: { type: 'text', label: 'report.col.fix_reason', value: FIX_REASON },
    submittedAt: {
      type: 'datetime',
      label: 'report.col.submitted_at',
      value: reports.submittedAt,
    },
    createdAt: { type: 'datetime', label: 'grid.col.created_at', value: reports.createdAt },
    updatedAt: { type: 'datetime', label: 'grid.col.updated_at', value: reports.updatedAt },
    createdBy: { type: 'enum', label: 'grid.col.created_by', value: CREATED_BY },
    updatedBy: {
      type: 'enum',
      label: 'grid.col.updated_by',
      value: sql`coalesce(${auditActorValue(reports.updatedBy, updater.shortName)}, ${CREATED_BY})`,
    },
  };
}

/**
 * Вкладки списка (прототип repTabs); «Календарь» — отчёты выбранного дня (прототип `S.calSel`), «По
 * месяцам» — отчёты выбранного месяца (прототип v90 `S.rmM`).
 */
export const REPORT_TABS = ['week', 'overdue', 'waiting', 'all', 'calendar', 'months'] as const;
export type ReportTab = (typeof REPORT_TABS)[number];

/**
 * Кто что видит во вкладке «Ожидают подтверждения» (прототип repWaitList): включено ли подтверждение
 * сдачи и чьи отчёты — у сотрудника без права «Подтверждать сдачу отчётов» только те, где он
 * ответственный (`own` — его номер), иначе все в области.
 */
export interface ReportWaitingView {
  confirm: boolean;
  own: string | null;
}

export interface ReportListOptions {
  t: ListTexts;
  today: IsoDate;
  /** Область «Свои контрагенты» (`reportScope`). */
  scope: SQL | undefined;
  tab: ReportTab;
  /** Быстрый фильтр «Все / Сдать / Уплатить». */
  quick: ReportQuick;
  waiting: ReportWaitingView;
  /** Только отчёты контрагента: вкладка «Отчёты к сдаче» его карточки. */
  contractorId?: string | null;
  /**
   * Вкладка «Календарь»: таблица среза — период и «Фильтры» календаря (`calSliceRead` домена) и сам
   * сотрудник для «Только моё».
   */
  cal?: CalSliceList & { me: string | null };
  /** Вкладка «По месяцам»: месяц отчётов (`reportMonth` домена). */
  month?: YearMonth;
  /** «Учёт оплаты налогов» включён: просрочка оплаты во вкладках «Просрочено» и «В этом месяце». */
  taxpay: boolean;
  /** Вкладка `week`: весь месяц (по умолчанию), с нажатой плашкой «На этой неделе» или только неделя. */
  week?: ReportWeekView;
  /**
   * Только эти статусы сдачи: плитки-фильтры «К сдаче», «В работе», «Сдано» списка отчётов организации в
   * Админке (`REPORT_PLATE_STATUSES`).
   */
  statuses?: readonly ReportStatus[];
}

/**
 * Область «Свои» в отчётах (решение заказчика 27.10.2026, docs/deviations.md п. А-2, вариант В): отчёты
 * контрагентов, за которыми закреплён сотрудник, и отчёты, где он сам ответственный (Соцфонд ведёт
 * другой бухгалтер). Условие — над отчётами вместе с контрагентом.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#А-2 — в ТЗ «свои» — только контрагенты сотрудника, в прототипе (visReports) — только отчёты, где он ответственный.
export function reportScope(ownEmployeeId: string | null): SQL | undefined {
  return ownEmployeeId
    ? or(
        mineSql(contractors.responsibleEmployeeId, ownEmployeeId),
        mineSql(reports.responsibleEmployeeId, ownEmployeeId),
      )
    : undefined;
}

/** Вид отчёта коротко с местом учёта и подпись периода — для строк отчёта вне его списка. */
export const reportTitleText = sql<string>`${titleWithPlace(reportTypes.shortName)}`;
export const reportPeriodText = (t: ListTexts): SQL<string> =>
  periodLabel(
    sql`${dictLiteral(t('report.period.q_short'))}::text`,
    sql`${dictLiteral(t('report.period.h_short'))}::text`,
  );

/**
 * Файлы отчётов в Файловом менеджере (задача 2.14, прототип allFiles): виден отчёт в области `scope`
 * (`reportScope`, над отчётом и его контрагентом); источник — «НДС · 09.2026» (вид коротко и период).
 */
export function reportFilesPart(scope: SQL | undefined, t: ListTexts): FileListPart {
  const label = sql`${reportTitleText} || ' · ' || ${reportPeriodText(t)}`;
  return {
    visible: sql`exists (select 1 from ${reports} join ${contractors} on ${contractors.id} = ${reports.contractorId} where ${reports.id} = ${files.sourceId} and ${scope ?? sql`true`})`,
    source: sql`(select ${label} from ${reports} join ${reportTypes} on ${reportTypes.code} = ${reports.reportTypeCode} where ${reports.id} = ${files.sourceId})`,
  };
}

/**
 * Файлы поступлений и оплат налога в Файловом менеджере (задача 2.19, прототип allFiles): операция
 * контрагента в области `scope` группы «Финансовые операции» (над `contractors`), отменённая оплата —
 * нет; источник — «Поступление 15 000 сом от 05.10.2026», «Оплата НДС 09.2026 — 3 000 сом от 20.10.2026».
 * Плата за обслуживание (задача 2.21): `feeScope` — где сотрудник видит плату (область группы
 * «Контрагенты» над `contractors`; null — нигде). Там у поступления — вся сумма, иначе — только часть на
 * налоги, а поступление только за обслуживание (часть на налоги 0) не видно (docs/deviations.md п. В-19).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#В-19
export function moneyFilesPart(
  kind: 'receipt' | 'tax_payment',
  scope: SQL | undefined,
  t: ListTexts,
  feeScope: { scope: SQL | undefined } | null = null,
): FileListPart {
  const feeSeen = feeScope ? (feeScope.scope ?? sql`true`) : sql`false`;
  const receiptOnly =
    kind === 'receipt' ? sql` and (${moneyOperations.amount} > 0 or ${feeSeen})` : sql``;
  const op = sql`(select ${moneyOperations.id} from ${moneyOperations} join ${contractors} on ${contractors.id} = ${moneyOperations.contractorId} where ${moneyOperations.id} = ${files.sourceId} and ${moneyOperations.kind} = ${textLiteral(kind === 'receipt' ? 'in' : 'pay')} and ${moneyOperations.cancelledAt} is null and ${scope ?? sql`true`}${receiptOnly})`;
  const date = sql`to_char(${moneyOperations.opDate}, 'DD.MM.YYYY')`;
  if (kind === 'receipt') {
    const amount = sql`case when ${feeSeen} then coalesce(${moneyOperations.total}, ${moneyOperations.amount}) else ${moneyOperations.amount} end`;
    const label = sql`replace(replace(${dictLiteral(t('files.src.receipt'))}::text, '{amount}', ${somUnitText(amount)}), '{date}', ${date})`;
    return {
      visible: sql`exists ${op}`,
      source: sql`(select ${label} from ${moneyOperations} join ${contractors} on ${contractors.id} = ${moneyOperations.contractorId} where ${moneyOperations.id} = ${files.sourceId})`,
    };
  }
  const report = sql`${titleWithPlace(reportTypes.shortName)} || ' ' || ${periodLabel(
    sql`${dictLiteral(t('report.period.q_short'))}::text`,
    sql`${dictLiteral(t('report.period.h_short'))}::text`,
  )}`;
  const label = sql`replace(replace(replace(${dictLiteral(t('files.src.tax_payment'))}::text, '{report}', ${report}), '{amount}', ${somUnitText(moneyOperations.amount)}), '{date}', ${date})`;
  return {
    visible: sql`exists ${op}`,
    source: sql`(select ${label} from ${moneyOperations} join ${reports} on ${reports.id} = ${moneyOperations.reportId} join ${reportTypes} on ${reportTypes.code} = ${reports.reportTypeCode} where ${moneyOperations.id} = ${files.sourceId})`,
  };
}

/**
 * «На этой неделе» (прототип inWeek): контрагент не приостановлен; несданные со сдачей со сроком на
 * неделе, а при «Учёте оплаты налогов» — и неоплаченные со сроком оплаты на неделе.
 */
function weekCondition(today: IsoDate, taxpay: boolean): SQL {
  const { from, to } = reportWeek(today);
  const pay = taxpay
    ? sql` or (${UNPAID} and ${reports.payDue} between ${dateLiteral(from)} and ${dateLiteral(to)})`
    : sql``;
  return sql`(${contractors.serviceStatus} <> 'paused' and ((${reports.act} <> 'pay' and ${OPEN} and ${reports.dueDate} between ${dateLiteral(from)} and ${dateLiteral(to)})${pay}))`;
}

/**
 * Последний день периода отчёта (прототип `pend`): у отчёта по событию — день события, иначе — конец
 * месяца, квартала, полугодия или года, с которого начинается период.
 */
const PERIOD_END = sql`coalesce(${reports.eventDate}, ((${reports.periodStart} + (case ${reports.period} ${sql.join(
  Object.entries(REPORT_MONTH_SHIFT).map(
    ([period, shift]) => sql`when ${textLiteral(period)} then ${sql.raw(String(shift + 1))}`,
  ),
  sql` `,
)} else 1 end) * interval '1 month')::date - 1))`;

/**
 * Вкладка «В этом месяце» (доработки 03.12.2026, блок 1; прототип v186 `inMonth`): контрагент не
 * приостановлен; несданные со сдачей и, при «Учёте оплаты налогов», неоплаченные — если период отчёта
 * закончился (за ноябрь — с 1 декабря, за IV квартал и год — с 1 января) или срок сдачи (оплаты) в этом
 * месяце или уже прошёл. Срок «в этом месяце или раньше» — то же, что «не позже конца месяца»: сегодня
 * всегда внутри месяца. Отчёт идущего периода со сроком в следующем месяце ждёт.
 */
function monthNowCondition(today: IsoDate, taxpay: boolean): SQL {
  const end = dateLiteral(monthEnd(today));
  const ended = sql`${PERIOD_END} < ${dateLiteral(today)}`;
  const pay = taxpay ? sql` or (${UNPAID} and (${ended} or ${reports.payDue} <= ${end}))` : sql``;
  return sql`(${contractors.serviceStatus} <> 'paused' and ((${reports.act} <> 'pay' and ${OPEN} and (${ended} or ${reports.dueDate} <= ${end}))${pay}))`;
}

/** Последний день месяца даты `YYYY-MM-DD`. */
function monthEnd(day: IsoDate): IsoDate {
  const [y, m] = day.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${day.slice(0, 7)}-${String(last).padStart(2, '0')}`;
}

/**
 * Что показывает вкладка `week`: `month` — «В этом месяце» (по умолчанию), `plate` — она же с нажатой
 * плашкой «На этой неделе» (прототип `S.repWk`: сроки этой недели среди отчётов месяца), `week` — только
 * сроки этой недели, как плашки «Сдать» и «Оплатить на этой неделе» «Главной» (прототип `wkSub`, `wkPay`).
 */
export type ReportWeekView = 'month' | 'plate' | 'week';

/** «Ожидают подтверждения» в области сотрудника (прототип repWaitList). */
function waitingCondition(w: ReportWaitingView): SQL {
  const own = w.own ? mineSql(reports.responsibleEmployeeId, w.own) : undefined;
  return and(waitingOf(w.confirm), own)!;
}

/**
 * Отчёты дня календаря (прототип renderCalendar, `cal-grid`): срок сдачи в этот день, а при учёте оплаты
 * налогов — и неоплаченная сумма со сроком оплаты в этот день.
 */
/**
 * Отчёты среза календаря «Отчетов для сдачи» (прототип `calMount` → `repGrid('rep-cal')`: строки тех же
 * событий, что в клетках) — правила `calEvents` и `calOverdue` домена условием SQL: к сдаче и сдано со
 * сроком сдачи в периоде, оплаты со сроком оплаты в периоде; у среза с сегодняшним днём — и просроченное
 * раньше периода. Как в календаре: без «Не требуется» и приостановленных контрагентов.
 */
function calCondition(
  o: Pick<ReportListOptions, 'today' | 'taxpay'>,
  c: NonNullable<ReportListOptions['cal']>,
): SQL {
  const between = (col: typeof reports.dueDate | typeof reports.payDue) =>
    sql`${col} between ${dateLiteral(c.from)} and ${dateLiteral(c.to)}`;
  const overdue = overdueOf(o.today);
  const payOverdue = payOverdueOf(o.today, o.taxpay);
  const withToday = c.from <= o.today && o.today <= c.to;
  const submits = sql`${reports.act} <> 'pay'`;
  const parts: SQL[] = [];
  if (c.kinds.has('due'))
    parts.push(and(submits, OPEN, between(reports.dueDate), c.over ? overdue : undefined)!);
  if (c.kinds.has('done') && !c.over)
    parts.push(and(submits, sql`not ${OPEN}`, between(reports.dueDate))!);
  if (c.kinds.has('pay') && o.taxpay)
    parts.push(and(UNPAID, between(reports.payDue), c.over ? payOverdue : undefined)!);
  if (withToday && c.kinds.has('due'))
    parts.push(and(overdue, sql`${reports.dueDate} < ${dateLiteral(c.from)}`)!);
  if (withToday && c.kinds.has('pay') && o.taxpay)
    parts.push(and(payOverdue, sql`${reports.payDue} < ${dateLiteral(c.from)}`)!);
  const mine = c.who === 'mine' ? (c.me ?? '') : null;
  return and(
    ne(reports.status, 'not_required'),
    ne(contractors.serviceStatus, 'paused'),
    mine ? mineSql(reports.responsibleEmployeeId, mine) : mine === '' ? sql`false` : undefined,
    c.emp ? eq(reports.responsibleEmployeeId, c.emp) : undefined,
    c.cp ? eq(reports.contractorId, c.cp) : undefined,
    c.rt ? eq(reports.reportTypeCode, c.rt) : undefined,
    parts.length ? or(...parts) : sql`false`,
  )!;
}

/**
 * Месяц отчёта `YYYY-MM` (правило `reportMonth` домена, прототип v90 `rmYm`): месяц, которым
 * заканчивается период; у отчёта по событию — месяц события.
 */
const REPORT_MONTH = sql`to_char(coalesce(${reports.eventDate}, (${reports.periodStart} + (case ${reports.period} ${sql.join(
  Object.entries(REPORT_MONTH_SHIFT).map(
    ([period, shift]) => sql`when ${textLiteral(period)} then ${sql.raw(String(shift))}`,
  ),
  sql` `,
)} else 0 end) * interval '1 month')::date), 'YYYY-MM')`;

/**
 * Отчёты месяца «По месяцам» (прототип v90 `rmRender`, `rmPlan`): месяц отчёта — выбранный, без «Не
 * требуется» (прежних версий в списке нет).
 */
function monthCondition(month: YearMonth): SQL {
  return sql`(${reports.status} <> 'not_required' and ${REPORT_MONTH} = ${monthLiteral(month)})`;
}

function tabCondition(
  o: Pick<ReportListOptions, 'tab' | 'today' | 'waiting' | 'cal' | 'month' | 'taxpay' | 'week'>,
): SQL | undefined {
  if (o.tab === 'week') {
    if (o.week === 'week') return weekCondition(o.today, o.taxpay);
    const month = monthNowCondition(o.today, o.taxpay);
    return o.week === 'plate' ? and(month, weekCondition(o.today, o.taxpay)) : month;
  }
  if (o.tab === 'overdue')
    return sql`(${overdueOf(o.today)} or ${payOverdueOf(o.today, o.taxpay)})`;
  if (o.tab === 'waiting') return waitingCondition(o.waiting);
  if (o.tab === 'calendar') return o.cal ? calCondition(o, o.cal) : sql`false`;
  if (o.tab === 'months') return o.month ? monthCondition(o.month) : sql`false`;
  return undefined;
}

function listScope(
  o: Pick<
    ReportListOptions,
    | 'scope'
    | 'tab'
    | 'today'
    | 'quick'
    | 'waiting'
    | 'contractorId'
    | 'cal'
    | 'month'
    | 'taxpay'
    | 'week'
    | 'statuses'
  >,
): SQL | undefined {
  return and(
    eq(reports.superseded, false),
    o.scope,
    o.contractorId ? eq(reports.contractorId, o.contractorId) : undefined,
    tabCondition(o),
    quickOf(o.quick),
    o.statuses ? statusIn(o.statuses) : undefined,
  );
}

/**
 * Плитки-фильтры списка отчётов организации в Админке (доработки 20.11.2026, пакет 2, блок 1, пункт 2;
 * прототип v150 OC_RF): «К сдаче» — все несданные, «В работе» — в работе и на исправлении, «Сдано»,
 * «Просрочено» — как у самой фирмы на вкладке «Просроченные», «Все».
 */
export const REPORT_PLATES = ['due', 'work', 'done', 'over', 'all'] as const;
export type ReportPlate = (typeof REPORT_PLATES)[number];

export const REPORT_PLATE_STATUSES: Readonly<
  Record<Exclude<ReportPlate, 'over' | 'all'>, readonly ReportStatus[]>
> = {
  due: [...OPEN_REPORT_STATUSES],
  work: ['in_progress', 'needs_fix'],
  done: ['submitted'],
};

/** Вкладка и статусы списка для плитки: «Просрочено» — вкладка `overdue`, остальные — `all`. */
export function reportPlateOptions(
  plate: ReportPlate,
): Pick<ReportListOptions, 'tab' | 'statuses'> {
  if (plate === 'over') return { tab: 'overdue' };
  if (plate === 'all') return { tab: 'all' };
  return { tab: 'all', statuses: REPORT_PLATE_STATUSES[plate] };
}

/** Числа плиток и «Сводки» карточки организации: `dueMonth` — несданные со сроком до конца месяца. */
export interface ReportPlateCounts extends Record<ReportPlate, number> {
  dueMonth: number;
  dueLater: number;
}

/**
 * Числа плиток-фильтров и плитки «Отчёты» «Сводки» карточки организации (прототип v150 orgSum, ocRep):
 * все живые отчёты организации одним проходом; несданные — «в этом месяце» (срок до конца текущего
 * месяца, вместе с просроченными прошлых месяцев) и «позже».
 */
export async function reportPlateCounts(
  tx: Tx,
  o: { today: IsoDate; taxpay: boolean },
): Promise<ReportPlateCounts> {
  const count = (where: SQL | undefined) =>
    sql<number>`count(*) filter (where ${where ?? sql`true`})`.mapWith(Number);
  const open = statusIn(REPORT_PLATE_STATUSES.due);
  const monthEnd = sql`(date_trunc('month', ${dateLiteral(o.today)}::date) + interval '1 month' - interval '1 day')::date`;
  const [row] = await tx
    .select({
      due: count(open),
      dueMonth: count(sql`${open} and ${reports.dueDate} <= ${monthEnd}`),
      dueLater: count(sql`${open} and ${reports.dueDate} > ${monthEnd}`),
      work: count(statusIn(REPORT_PLATE_STATUSES.work)),
      done: count(statusIn(REPORT_PLATE_STATUSES.done)),
      over: count(tabCondition({ ...o, tab: 'overdue', waiting: { confirm: false, own: null } })),
      all: count(undefined),
    })
    .from(reports)
    .innerJoin(contractors, eq(contractors.id, reports.contractorId))
    .where(eq(reports.superseded, false));
  return row ?? { due: 0, dueMonth: 0, dueLater: 0, work: 0, done: 0, over: 0, all: 0 };
}

/** Строка списка отчётов. */
export interface ReportRow {
  id: string;
  /**
   * `archived` — контрагент в архиве: «Принять» у отчёта не показывается (прототип canRecv);
   * `responsibleId` — ответственный за контрагента (область «Свои» «Финансовых операций»).
   */
  contractor: {
    id: string;
    name: string;
    inn: string;
    archived: boolean;
    responsibleId: string | null;
  };
  taxOffice: string | null;
  /** Место учёта отчёта дополнительного места (доработки 11.12.2026, места учёта, П4); основное — null. */
  place: { id: string; area: string; name: string } | null;
  type: { code: string; name: string; shortName: string };
  act: ReportAct;
  rate: string | null;
  organ: string;
  period: ReportRowPeriod;
  periodStart: IsoDate;
  /** Срок строки «По сроку в днях» (доработки 19.12.2026, П6); у календарных — пусто. */
  termDays: number | null;
  eventDate: IsoDate | null;
  periodLabel: string;
  periodFull: string;
  revision: number;
  dueDate: IsoDate;
  dueBase: IsoDate;
  dueManual: boolean;
  /**
   * Срок перенесён с нерабочего дня (не вручную): название праздника срока по закону, у выходного —
   * пустая строка (прототип dueHtml, holidayName); без переноса — null.
   */
  dueHoliday: string | null;
  /** Дней до срока; у сданных и «Не требуется» — пусто. */
  days: number | null;
  overdue: boolean;
  status: ReportStatus;
  submittedOn: IsoDate | null;
  /** Когда и кто отметил «Сдан»; у отмеченных при назначении момента и сотрудника нет. */
  submittedAt: Date | null;
  submittedBy: { id: string; shortName: string } | null;
  /** Сколько дней сдача ждёт подтверждения (прототип repWaitDays); подтверждённый и несданный — пусто. */
  waitDays: number | null;
  /** Подтверждение сдачи старшим бухгалтером (отметка на шаге «Сдан», задача 2.14). */
  confirmedAt: Date | null;
  confirmedBy: { id: string; shortName: string } | null;
  /**
   * «Закрыть прошлые отчёты» (версия 229): `closed` — владелец закрыл отчёт (можно «Отменить закрытие»),
   * `closedSubmit` — «Сдан» поставлен так, `closedPay` — «Оплачено». Поля есть только у закрытых.
   */
  closed?: boolean;
  closedSubmit?: boolean;
  closedPay?: boolean;
  /** Последняя смена статуса из «Истории статусов»: под шкалой в строке — когда и кем. */
  lastStatus: { at: Date; by: string | null } | null;
  amount: number | null;
  amountAuto: boolean;
  /** «Оплачено в бюджет», в том числе «Оплатил контрагент сам» (`selfPaid`). */
  paid: number;
  selfPaid: number;
  /** «Получено от контрагента» (прототип r.got): его деньги, оплаченные по отчёту и отложенные под него. */
  received: number;
  /** Принято под отчёт детализацией поступлений (прототип r.recv): «Принять» в строке — пока меньше суммы. */
  receivedFor: number;
  /** Действующие оплаты и поступления по отчёту (прототип v195 `repOps`): сумма ссылкой, пока они есть. */
  payOps: number;
  inOps: number;
  paymentStatus: PaymentStatus;
  /** Просрочена оплата — при «Учёте оплаты налогов» (прототип r.payOverdue). */
  payOverdue: boolean;
  /** Сверка «Деньги» (прототип r.money): только у отчёта, который ждёт денег. */
  funds: ReportFunds | null;
  payDue: IsoDate | null;
  pays: string;
  /**
   * Настройки вида в организации: «Файл при сдаче обязателен», «Квитанция о приёме обязательна»;
   * `hasFiles` — у отчёта есть загруженные файлы (массовая сдача и подтверждение помечают такие строки).
   */
  needFile: boolean;
  needReceipt: boolean;
  hasFiles: boolean;
  fileCount: number;
  responsible: { id: string; shortName: string } | null;
  formCode: string;
  ownershipForm: string;
  regime: string | null;
  /** Аудит полей (доработки 20.12.2026, П5): ответственный и статус обслуживания контрагента. */
  cpResponsible: string | null;
  /** Кого сегодня замещает вошедший по этому отчёту (П4). */
  acting: string | null;
  cpService: ServiceStatus;
  /** «Как создан»: по назначению вида или разовым отчётом без назначения. */
  createdHow: 'auto' | 'manual';
  /** Причина возврата на исправление — у отчёта в статусе «Требует исправления». */
  fixReason: string | null;
  audit: AuditRecord;
  version: number;
}

/** Праздник или перенос выходного на дату срока по закону — на эту дату или «каждый год» (прототип holidayName). */
const DUE_HOLIDAY = sql<
  string | null
>`case when ${reports.dueDate} <> ${reports.dueBase} and not ${reports.dueManual} then coalesce((select h.name from ${productionCalendar} h where h.kind in ('holiday', 'transfer') and h.day in (${reports.dueBase}::text, to_char(${reports.dueBase}, 'MM-DD')) order by length(h.day) desc limit 1), '') end`;

/** Последняя смена статуса отчёта: поле записи «Истории статусов». */
const lastStatus = (field: SQL) =>
  sql`(select ${field} from ${statusHistory} where ${statusHistory.orgId} = ${reports.orgId} and ${statusHistory.scale} = 'report' and ${statusHistory.entityId} = ${reports.id} order by ${statusHistory.at} desc, ${statusHistory.id} desc limit 1)`;
const LAST_STATUS_AT = lastStatus(sql`${statusHistory.at}`);
const LAST_STATUS_USER = lastStatus(sql`${statusHistory.actorUserId}`);
const LAST_STATUS_NAME = lastStatus(
  sql`(select e.short_name from ${employees} e where e.user_id = ${statusHistory.actorUserId})`,
);

function rowFields(today: IsoDate, taxpay: boolean) {
  return {
    id: reports.id,
    contractorId: reports.contractorId,
    contractorName: contractors.name,
    inn: contractors.inn,
    contractorArchived: sql<boolean>`${contractors.serviceStatus} = 'archived'`,
    contractorResponsibleId: contractors.responsibleEmployeeId,
    taxOffice: TAX_OFFICE_LABEL,
    placeId: reports.placeId,
    placeArea: PLACE_AREA,
    placeName: contractorPlaces.name,
    typeCode: reports.reportTypeCode,
    typeName: reportTypes.name,
    typeShort: reportTypes.shortName,
    act: reports.act,
    rate: RATE,
    organ: authorities.name,
    period: reports.period,
    periodStart: reports.periodStart,
    termDays: reports.termDays,
    eventDate: reports.eventDate,
    periodLabel: PERIOD_LABEL,
    periodFull: PERIOD_FULL,
    revision: reports.revision,
    dueDate: reports.dueDate,
    dueBase: reports.dueBase,
    dueManual: reports.dueManual,
    dueHoliday: DUE_HOLIDAY,
    days: sql<
      number | null
    >`case when ${DONE} then null else ${reports.dueDate} - ${dateLiteral(today)} end`,
    overdue: sql<boolean>`${overdueOf(today)}`,
    status: reports.status,
    submittedOn: reports.submittedOn,
    submittedAt: reports.submittedAt,
    submitterId: submitter.id,
    submitterName: submitter.shortName,
    waitDays: sql<
      number | null
    >`case when ${reports.status} = 'submitted' and ${reports.act} <> 'pay' and ${reports.confirmedAt} is null then ${dateLiteral(today)} - ${SUBMITTED_DAY} end`,
    confirmedAt: reports.confirmedAt,
    confirmerId: confirmer.id,
    confirmerName: confirmer.shortName,
    closed: sql<boolean>`${reports.closedAt} is not null`,
    closedSubmit: sql<boolean>`(${reports.closedSubmit} and ${reports.status} = 'submitted')`,
    closedPay: reports.closedPay,
    statusAt: LAST_STATUS_AT,
    statusUser: LAST_STATUS_USER,
    statusName: LAST_STATUS_NAME,
    amount: reports.amount,
    amountAuto: reports.amountAuto,
    paid: reports.paid,
    selfPaid: sql<number>`coalesce(${rmField('self_paid')}, 0)`,
    received: RECEIVED,
    receivedFor: sql<number>`coalesce(${rmField('recv')}, 0)`,
    payOps: sql<number>`(select count(*)::int from ${moneyOperations} o where o.org_id = ${reports.orgId} and o.report_id = ${reports.id} and o.kind = 'pay' and o.cancelled_at is null)`,
    inOps: sql<number>`(select count(distinct a.operation_id)::int from ${moneyAllocations} a join ${moneyOperations} o on o.id = a.operation_id and o.org_id = a.org_id where a.org_id = ${reports.orgId} and a.report_id = ${reports.id} and o.kind = 'in' and o.cancelled_at is null)`,
    paymentStatus: PAYMENT_STATUS,
    payOverdue: sql<boolean>`${payOverdueOf(today, taxpay)}`,
    fundsState: FUNDS_STATE,
    fundsNeed: rmField('need'),
    fundsShort: rmField('short'),
    payDue: reports.payDue,
    pays: PAYS,
    needFile: sql<boolean>`coalesce((select ${orgReportTypes.needFile} from ${orgReportTypes} where ${orgReportTypes.orgId} = ${reports.orgId} and ${orgReportTypes.reportTypeCode} = ${reports.reportTypeCode} limit 1), false)`,
    needReceipt: sql<boolean>`coalesce((select ${orgReportTypes.needReceipt} from ${orgReportTypes} where ${orgReportTypes.orgId} = ${reports.orgId} and ${orgReportTypes.reportTypeCode} = ${reports.reportTypeCode} limit 1), false)`,
    hasFiles: sql<boolean>`exists (select 1 from ${files} where ${files.orgId} = ${reports.orgId} and ${files.sourceKind} = 'report' and ${files.sourceId} = ${reports.id} and ${files.state} = 'ready')`,
    fileCount: REPORT_FILES,
    responsibleId: reports.responsibleEmployeeId,
    responsibleName: responsible.shortName,
    formCode: reportTypes.formCode,
    ownershipForm: ownershipForms.name,
    regime: regime.name,
    cpResponsible: CP_RESPONSIBLE_NAME,
    acting: ACTING_NAME,
    cpService: contractors.serviceStatus,
    createdHow: CREATED_HOW,
    fixReason: FIX_REASON,
    createdAt: reports.createdAt,
    createdBy: reports.createdBy,
    createdByName: creator.shortName,
    updatedAt: reports.updatedAt,
    updatedBy: reports.updatedBy,
    updatedByName: updater.shortName,
    version: reports.version,
  };
}

type RowData = Record<keyof ReturnType<typeof rowFields>, unknown>;

/** Момент из строки запроса: в подзапросе `sql` он приходит строкой, а не `Date`. */
const momentOf = (v: unknown): Date | null => (v == null ? null : new Date(v as string | Date));

const personOf = (id: unknown, name: unknown) =>
  id ? { id: id as string, shortName: (name as string | null) ?? '' } : null;

/** Сверка по отчёту из полей строки. */
function fundsOf(r: RowData): ReportFunds | null {
  const state = r.fundsState as string | null;
  if (state === 'paid') return { state: 'paid' };
  if (state === 'enough') return { state, need: Number(r.fundsNeed) };
  if (state === 'short') {
    return { state, need: Number(r.fundsNeed), short: Number(r.fundsShort) };
  }
  return null;
}

function toRow(r: RowData): ReportRow {
  const responsibleId = r.responsibleId as string | null;
  const amount = r.amount as number | string | null;
  return {
    id: r.id as string,
    contractor: {
      id: r.contractorId as string,
      name: r.contractorName as string,
      inn: r.inn as string,
      archived: r.contractorArchived as boolean,
      responsibleId: (r.contractorResponsibleId as string | null) ?? null,
    },
    taxOffice: r.taxOffice as string | null,
    place: r.placeId
      ? {
          id: r.placeId as string,
          area: (r.placeArea as string | null) ?? '',
          name: (r.placeName as string | null) ?? '',
        }
      : null,
    type: {
      code: r.typeCode as string,
      name: r.typeName as string,
      shortName: r.typeShort as string,
    },
    act: r.act as ReportAct,
    rate: (r.rate as string | null) || null,
    organ: r.organ as string,
    period: r.period as ReportRowPeriod,
    periodStart: r.periodStart as IsoDate,
    termDays: r.termDays == null ? null : Number(r.termDays),
    eventDate: r.eventDate as IsoDate | null,
    periodLabel: r.periodLabel as string,
    periodFull: r.periodFull as string,
    revision: Number(r.revision),
    dueDate: r.dueDate as IsoDate,
    dueBase: r.dueBase as IsoDate,
    dueManual: Boolean(r.dueManual),
    dueHoliday: (r.dueHoliday as string | null) ?? null,
    days: r.days == null ? null : Number(r.days),
    overdue: Boolean(r.overdue),
    status: r.status as ReportStatus,
    submittedOn: r.submittedOn as IsoDate | null,
    submittedAt: momentOf(r.submittedAt),
    submittedBy: personOf(r.submitterId, r.submitterName),
    waitDays: r.waitDays == null ? null : Number(r.waitDays),
    confirmedAt: momentOf(r.confirmedAt),
    confirmedBy: personOf(r.confirmerId, r.confirmerName),
    ...(r.closed ? { closed: true } : {}),
    ...(r.closedSubmit ? { closedSubmit: true } : {}),
    ...(r.closedPay ? { closedPay: true } : {}),
    lastStatus: r.statusAt
      ? {
          at: momentOf(r.statusAt)!,
          by: auditActorName(r.statusUser as string | null, r.statusName as string | null),
        }
      : null,
    amount: amount == null ? null : Number(amount),
    amountAuto: Boolean(r.amountAuto),
    paid: Number(r.paid),
    selfPaid: Number(r.selfPaid),
    received: Number(r.received),
    receivedFor: Number(r.receivedFor),
    payOps: Number(r.payOps),
    inOps: Number(r.inOps),
    paymentStatus: r.paymentStatus as PaymentStatus,
    payOverdue: Boolean(r.payOverdue),
    funds: fundsOf(r),
    payDue: r.payDue as IsoDate | null,
    pays: (r.pays as string | null) ?? '',
    needFile: Boolean(r.needFile),
    needReceipt: Boolean(r.needReceipt),
    hasFiles: Boolean(r.hasFiles),
    fileCount: Number(r.fileCount),
    responsible: responsibleId
      ? { id: responsibleId, shortName: (r.responsibleName as string | null) ?? '' }
      : null,
    formCode: r.formCode as string,
    ownershipForm: r.ownershipForm as string,
    regime: r.regime as string | null,
    cpResponsible: (r.cpResponsible as string | null) ?? null,
    acting: (r.acting as string | null) ?? null,
    cpService: r.cpService as ServiceStatus,
    createdHow: r.createdHow === 'auto' ? 'auto' : 'manual',
    fixReason: (r.fixReason as string | null) || null,
    audit: {
      createdAt: r.createdAt as Date,
      createdBy: auditActorName(r.createdBy as string | null, r.createdByName as string | null),
      updatedAt: r.updatedAt as Date,
      updatedBy: auditActorName(r.updatedBy as string | null, r.updatedByName as string | null),
    },
    version: r.version as number,
  };
}

const REPORT_NATURAL = [reports.dueDate, reports.id];

const columnsOf = (o: ReportListOptions) =>
  reportListColumns(o.t, { today: o.today, confirm: o.waiting.confirm, taxpay: o.taxpay });
/** Как на экране (ТЗ «Списки записей», прототип defSort): от новых к старым по «Создано». */
const DEFAULT_SORT = { key: 'createdAt', dir: 'desc' } as const;

const listFrom =
  (tx: Tx, texts: SQL, money: SQL): ListFrom =>
  (fields) =>
    fromReports(tx, fields, texts, money);

/** Страница списка отчётов: по умолчанию — по сроку сдачи (прототип repGrid: sort due). */
export async function listReportsPage(
  tx: Tx,
  query: ListQuery,
  o: ReportListOptions,
): Promise<ListPageResult<ReportRow>> {
  const texts = await listTexts(tx, o.t, o.today);
  const fields = rowFields(o.today, o.taxpay);
  const scope = listScope(o);
  const money = moneyFor(tx, scope, o.taxpay);
  const page = await selectListPage({
    query,
    columns: columnsOf(o),
    natural: REPORT_NATURAL,
    defaultSort: DEFAULT_SORT,
    scope,
    select: ({ window, where, orderBy, limit, offset }) =>
      fromReports(tx, { ...fields, ...window } as typeof fields & ListWindowFields, texts, money)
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
    from: listFrom(tx, texts, money),
  });
  return { ...page, rows: page.rows.map((r) => toRow(r as RowData)) };
}

/** Плашка «Сводки» «Главной»: фильтры столбцов списка и его вкладка, область, «Учёт оплаты налогов». */
export interface ReportCountPlate {
  filters: ListQuery['filters'];
  options: ReportListOptions;
}

/**
 * Числа плашек «Сводки» «Главной» одним запросом (аудит 06.12, Н-21): сколько отчётов и «Осталось
 * оплатить» — те же условия, что у списка вкладки плашки (`listScope` и фильтры столбцов `listWhere`),
 * но `count(*) filter (…)` по отчётам с контрагентом, без остальных соединений, итогов и сортировки
 * списка; раньше на каждую плашку шёл полный запрос страницы списка.
 */
export async function reportPlateTotals<K extends string>(
  tx: Tx,
  plates: Readonly<Partial<Record<K, ReportCountPlate>>>,
): Promise<Partial<Record<K, { count: number; left: number }>>> {
  const list = (Object.entries(plates) as [K, ReportCountPlate | undefined][]).filter(
    (x): x is [K, ReportCountPlate] => x[1] !== undefined,
  );
  if (list.length === 0) return {};
  const fields: Record<string, SQL> = {};
  list.forEach(([, { filters, options }], i) => {
    const columns = columnsOf(options);
    const where = and(listScope(options), listWhere(columns, filters)) ?? sql`true`;
    fields[`c${i}`] = sql`count(*) filter (where ${where})`;
    fields[`l${i}`] = sql`coalesce(sum(${columns.left!.value}) filter (where ${where}), 0)`;
  });
  const [row] = await tx
    .select(fields)
    .from(reports)
    .innerJoin(contractors, eq(contractors.id, reports.contractorId));
  return Object.fromEntries(
    list.map(([key], i) => [
      key,
      { count: Number(row?.[`c${i}`] ?? 0), left: Number(row?.[`l${i}`] ?? 0) },
    ]),
  ) as Partial<Record<K, { count: number; left: number }>>;
}

/** Значения столбца для фильтра-галочек — в той же области и вкладке. */
export async function listReportValues(tx: Tx, key: string, o: ReportListOptions, q?: string) {
  const texts = await listTexts(tx, o.t, o.today);
  const scope = listScope(o);
  return selectListValues({
    columns: columnsOf(o),
    key,
    scope,
    from: listFrom(tx, texts, moneyFor(tx, scope, o.taxpay && MONEY_KEYS.has(key))),
    q,
  });
}

/** Отчёты для выгрузки в Excel: все под поиском и фильтрами. */
export async function exportReports(
  tx: Tx,
  query: ListQuery,
  keys: readonly string[],
  o: ReportListOptions,
) {
  const texts = await listTexts(tx, o.t, o.today);
  const scope = listScope(o);
  return selectListExport({
    query,
    columns: columnsOf(o),
    keys,
    natural: REPORT_NATURAL,
    defaultSort: DEFAULT_SORT,
    scope,
    from: listFrom(tx, texts, moneyFor(tx, scope, o.taxpay && exportNeedsMoney(query, keys))),
  });
}

/** Столбцы списка, которым нужна сверка `rm`: «Получено от контрагента» и «Деньги (сверка)». */
const MONEY_KEYS: ReadonlySet<string> = new Set(['received', 'funds']);

/**
 * Выгрузке нужна сверка, только если денежный столбец выгружается или участвует в поиске, фильтре,
 * сортировке, группах или итогах (Н-11). Поиск без списка столбцов идёт по всем — нужна.
 */
export function exportNeedsMoney(query: ListQuery, keys: readonly string[]): boolean {
  const used = [
    ...keys,
    ...Object.keys(query.filters),
    ...(query.sort ? [query.sort.key] : []),
    ...(query.group ?? []),
    ...Object.keys(query.agg ?? {}),
    ...(query.search ? query.search.keys : []),
  ];
  return (
    (query.search !== undefined && query.search.keys.length === 0) ||
    used.some((k) => MONEY_KEYS.has(k))
  );
}

/**
 * Подтверждение сдачи в учётной политике: включено ли (вкладка «Ожидают подтверждения», отметки на
 * шаге «Сдан») и через сколько дней ожидания напоминать старшим бухгалтерам.
 */
export async function reportConfirmPolicy(
  tx: Tx,
  orgId: string,
): Promise<{ confirm: boolean; waitDays: number }> {
  const [r] = await tx
    .select({ confirm: orgSettings.reportConfirm, waitDays: orgSettings.confirmWaitDays })
    .from(orgSettings)
    .where(eq(orgSettings.orgId, orgId));
  return { confirm: r?.confirm ?? false, waitDays: r?.waitDays ?? 3 };
}

/** Числа быстрого фильтра «Все / Сдать / Уплатить» одной вкладки. */
export interface ReportQuickCounts {
  all: number;
  sub: number;
  pay: number;
}

/**
 * Вкладки с быстрым фильтром и счётчиком (у «Календаря» их нет) и `wk` — вкладка «В этом месяце» с
 * нажатой плашкой «На этой неделе» (прототип v186: числа «Все / Сдать / Уплатить» — по строкам списка).
 */
const SUMMARY_TABS = ['week', 'wk', 'overdue', 'waiting', 'all'] as const;
type ReportSummaryTab = (typeof SUMMARY_TABS)[number];

/** Счётчики вкладок, плашек и быстрого фильтра (прототип counts, renderReports). */
export interface ReportSummary {
  overdue: number;
  /** Плашка «На этой неделе» (прототип `c.week`, `inWeek`): сроки сдачи или оплаты этой недели. */
  week: number;
  /** Число у вкладки «В этом месяце» (прототип v186 `c.month`, `inMonth`). */
  thisMonth: number;
  waiting: number;
  /** Несданные отчёты тех, кого вошедший сегодня замещает (П4). */
  acting: number;
  /** «Сдано в этом месяце»: сданные со сдачей, дата сдачи — в текущем месяце. */
  submittedMonth: number;
  /** «К уплате за <месяц>»: суммы больше нуля со сроком оплаты в текущем месяце, тыйыны. */
  toPayMonth: number;
  /** «оплачено …» под «К уплате за <месяц>»: оплачено по тем же отчётам, тыйыны. */
  paidMonth: number;
  /** Быстрый фильтр каждой вкладки — без фильтров и поиска списка (прототип: `base()`). */
  quick: Record<ReportSummaryTab, ReportQuickCounts>;
  /** В организации ещё нет ни одного отчёта (прототип ui/empty.js, `firstEmpty`). */
  empty: boolean;
  /** Владельцу есть что закрыть или отменить в окне «Закрыть прошлые отчёты» (прототип `rpBtn`). */
  past: boolean;
}

/**
 * Счётчики вкладок и плашек в области сотрудника (прототип counts, renderReports): просрочено, на этой
 * неделе, в этом месяце, ожидают подтверждения, «Сдано в этом месяце», «К уплате за <месяц>» и числа
 * быстрого фильтра на каждой вкладке — одним проходом по отчётам.
 */
export async function reportSummary(
  tx: Tx,
  o: {
    scope: SQL | undefined;
    today: IsoDate;
    waiting: ReportWaitingView;
    taxpay: boolean;
    /** Владелец: есть ли что закрыть или отменить в окне «Закрыть прошлые отчёты». */
    past?: boolean;
  },
): Promise<ReportSummary> {
  const month = o.today.slice(0, 7);
  const from = dateLiteral(`${month}-01`);
  const to = sql`(${from} + interval '1 month' - interval '1 day')::date`;
  const count = (where: SQL | undefined) =>
    sql<number>`count(*) filter (where ${where ?? sql`true`})`.mapWith(Number);
  const tabs = Object.fromEntries(
    SUMMARY_TABS.flatMap((tab) => {
      const base = tabCondition({
        tab: tab === 'wk' ? 'week' : tab,
        week: tab === 'wk' ? 'plate' : 'month',
        today: o.today,
        waiting: o.waiting,
        taxpay: o.taxpay,
      });
      return REPORT_QUICK.map((q) => [`${tab}_${q}`, count(and(base, quickOf(q)))]);
    }),
  );
  const [row] = await tx
    .select({
      ...tabs,
      weekPlate: count(weekCondition(o.today, o.taxpay)),
      acting: count(sql`${OPEN} and ${ACTING_ID} is not null`),
      submitted: count(
        sql`${reports.status} = 'submitted' and ${reports.act} <> 'pay' and ${reports.submittedOn} between ${from} and ${to}`,
      ),
      toPay:
        sql<number>`coalesce(sum(${reports.amount}) filter (where ${reports.act} <> 'sub' and ${reports.amount} > 0 and ${reports.payDue} between ${from} and ${to}), 0)`.mapWith(
          Number,
        ),
      paidMonth:
        sql<number>`coalesce(sum(${reports.paid}) filter (where ${reports.act} <> 'sub' and ${reports.amount} > 0 and ${reports.payDue} between ${from} and ${to}), 0)`.mapWith(
          Number,
        ),
      empty: sql<boolean>`not exists (select 1 from ${reports})`,
      past: o.past
        ? sql<boolean>`coalesce(bool_or(${reports.closedAt} is not null or ${pastCandidate(o.today, o.taxpay)}), false)`
        : sql<boolean>`false`,
    })
    .from(reports)
    .innerJoin(contractors, eq(contractors.id, reports.contractorId))
    .where(and(eq(reports.superseded, false), o.scope));
  const r = (row ?? {}) as Record<string, unknown>;
  const n = (key: string) => Number(r[key] ?? 0);
  const quick = Object.fromEntries(
    SUMMARY_TABS.map((tab) => [
      tab,
      { all: n(`${tab}_all`), sub: n(`${tab}_sub`), pay: n(`${tab}_pay`) },
    ]),
  ) as Record<ReportSummaryTab, ReportQuickCounts>;
  return {
    overdue: quick.overdue.all,
    week: n('weekPlate'),
    thisMonth: quick.week.all,
    waiting: quick.waiting.all,
    acting: n('acting'),
    submittedMonth: n('submitted'),
    toPayMonth: n('toPay'),
    paidMonth: n('paidMonth'),
    quick,
    empty: Boolean(r.empty),
    past: Boolean(r.past),
  };
}

/**
 * Отчёт месяца для правила «По месяцам» (`monthPlanItem` домена), его контрагент и короткое название
 * вида. Строки идут в порядке создания отчётов (прототип `rmToPay`: при равном сроке — по номеру отчёта).
 */
export type ReportMonthPlanRow = MonthPlanReport & { contractorId: string; typeShort: string };

/**
 * Отчёты месяца в области сотрудника — только то, что нужно правилу «к сдаче и к оплате по месяцам»
 * (`monthPlanGroup`, `monthPlanQuick` домена; прототип v90 `rmRender`: итог месяца и числа «Все / Сдать
 * / Уплатить»). Те же отчёты, что в списке вкладки «По месяцам»: без прежних версий и «Не требуется».
 * `contractorId` — только отчёты одного контрагента («К оплате клиенту» в его карточке).
 */
export async function reportMonthPlanRows(
  tx: Tx,
  o: {
    scope: SQL | undefined;
    today: IsoDate;
    taxpay: boolean;
    month: YearMonth;
    contractorId?: string;
  },
): Promise<ReportMonthPlanRow[]> {
  return tx
    .select({
      id: reports.id,
      contractorId: reports.contractorId,
      act: reports.act,
      status: reports.status,
      period: reports.period,
      periodStart: reports.periodStart,
      eventDate: reports.eventDate,
      dueDate: reports.dueDate,
      payDue: reports.payDue,
      amount: reports.amount,
      paid: reports.paid,
      closedPay: reports.closedPay,
      overdue: sql<boolean>`${overdueOf(o.today)}`,
      payOverdue: sql<boolean>`${payOverdueOf(o.today, o.taxpay)}`,
      typeShort: reportTypes.shortName,
    })
    .from(reports)
    .innerJoin(contractors, eq(contractors.id, reports.contractorId))
    .innerJoin(reportTypes, eq(reportTypes.code, reports.reportTypeCode))
    .where(
      and(
        eq(reports.superseded, false),
        o.scope,
        monthCondition(o.month),
        o.contractorId ? eq(reports.contractorId, o.contractorId) : undefined,
      ),
    )
    .orderBy(asc(reports.createdAt), asc(reports.id));
}

export type ReportMonthOverviewRow = MonthOverviewReport;

/**
 * Отчёты месяцев с `from` по `to` в области сотрудника для обзора «Какие отчёты в каком месяце»
 * (доработки 29.11.2026, «Отчеты для сдачи», п. 3; прототип v176 `rmOvHtml`): только поля правила
 * `monthOverview` домена, вид — код, краткое и полное название, место в каталоге. Те же отчёты, что в
 * вкладке «По месяцам»: без прежних версий и «Не требуется»; месяц — тот же `REPORT_MONTH`.
 */
export async function reportMonthOverviewRows(
  tx: Tx,
  o: { scope: SQL | undefined; today: IsoDate; taxpay: boolean; from: YearMonth; to: YearMonth },
): Promise<ReportMonthOverviewRow[]> {
  return tx
    .select({
      id: reports.id,
      act: reports.act,
      status: reports.status,
      period: reports.period,
      periodStart: reports.periodStart,
      eventDate: reports.eventDate,
      dueDate: reports.dueDate,
      payDue: reports.payDue,
      amount: reports.amount,
      paid: reports.paid,
      closedPay: reports.closedPay,
      overdue: sql<boolean>`${overdueOf(o.today)}`,
      payOverdue: sql<boolean>`${payOverdueOf(o.today, o.taxpay)}`,
      typeCode: reportTypes.code,
      typeShort: reportTypes.shortName,
      typeName: reportTypes.name,
      typeOrder: reportTypes.sortOrder,
    })
    .from(reports)
    .innerJoin(contractors, eq(contractors.id, reports.contractorId))
    .innerJoin(reportTypes, eq(reportTypes.code, reports.reportTypeCode))
    .where(
      and(
        eq(reports.superseded, false),
        o.scope,
        sql`${reports.status} <> 'not_required'`,
        sql`${REPORT_MONTH} between ${monthLiteral(o.from)} and ${monthLiteral(o.to)}`,
      ),
    );
}

/** Отчёт для календаря событий (доработки 29.11.2026; прототип v172 `calReps`). */
export interface CalendarReportRow {
  id: string;
  contractorId: string;
  contractorName: string;
  typeCode: string;
  typeShort: string;
  /** Район дополнительного места учёта («Первомайский р-н»); у основного места — null. */
  place: string | null;
  act: ReportAct;
  status: ReportStatus;
  confirmed: boolean;
  period: ReportRowPeriod;
  periodStart: IsoDate;
  /** Срок строки «По сроку в днях» (доработки 19.12.2026, П6). */
  termDays: number | null;
  eventDate: IsoDate | null;
  due: IsoDate;
  payDue: IsoDate | null;
  amount: number;
  paid: number;
  overdue: boolean;
  payOverdue: boolean;
  /** Срок сдачи перенесён с нерабочего дня, а не назначен вручную. */
  dueMoved: boolean;
  responsibleId: string | null;
  responsibleName: string | null;
}

/**
 * Отчёты для календаря в области сотрудника (прототип `calReps`): как в списке отчётов — без прежних
 * версий и «Не требуется», без приостановленных контрагентов; со сроком сдачи или оплаты в днях с
 * `from` по `to` и просроченные (для «Просрочено» среза с сегодняшним днём). Какой отчёт в каком дне —
 * правила `calEvents` и `calOverdue` домена.
 */
export async function calendarReportRows(
  tx: Tx,
  o: { scope: SQL | undefined; today: IsoDate; taxpay: boolean; from: IsoDate; to: IsoDate },
): Promise<CalendarReportRow[]> {
  const between = (col: typeof reports.dueDate | typeof reports.payDue) =>
    sql`${col} between ${dateLiteral(o.from)} and ${dateLiteral(o.to)}`;
  const rows = await tx
    .select({
      id: reports.id,
      contractorId: reports.contractorId,
      contractorName: contractors.name,
      typeCode: reportTypes.code,
      typeShort: reportTypes.shortName,
      // Район места учёта — только для строки дня (прототип `repTitle` в `calSecRows`); метки месяца, группы
      // и фильтр «Вид отчёта» берут название вида по коду — без района.
      place: placeAreaOf(),
      act: reports.act,
      status: reports.status,
      confirmed: sql<boolean>`${reports.confirmedAt} is not null`,
      period: reports.period,
      periodStart: reports.periodStart,
      termDays: reports.termDays,
      eventDate: reports.eventDate,
      due: reports.dueDate,
      payDue: reports.payDue,
      amount: reports.amount,
      paid: reports.paid,
      overdue: sql<boolean>`${overdueOf(o.today)}`,
      payOverdue: sql<boolean>`${payOverdueOf(o.today, o.taxpay)}`,
      dueMoved: sql<boolean>`${reports.dueDate} <> ${reports.dueBase} and not ${reports.dueManual}`,
      responsibleId: reports.responsibleEmployeeId,
      responsibleName: employees.shortName,
    })
    .from(reports)
    .innerJoin(contractors, eq(contractors.id, reports.contractorId))
    .innerJoin(reportTypes, eq(reportTypes.code, reports.reportTypeCode))
    .leftJoin(employees, eq(employees.id, reports.responsibleEmployeeId))
    .where(
      and(
        eq(reports.superseded, false),
        ne(reports.status, 'not_required'),
        ne(contractors.serviceStatus, 'paused'),
        o.scope,
        or(
          between(reports.dueDate),
          between(reports.payDue),
          overdueOf(o.today),
          payOverdueOf(o.today, o.taxpay),
        ),
      ),
    )
    .orderBy(asc(reports.dueDate), asc(contractors.name), asc(reports.id));
  return rows.map((r) => ({
    ...r,
    amount: Number(r.amount),
    paid: Number(r.paid),
  })) as CalendarReportRow[];
}

/**
 * Месяцы отчётов контрагента, у которых срок оплаты (а без него — срок сдачи) попадает в дни с `from`
 * по `to`: для «К оплате» клиенту за 5 дней до срока. Месяц отчёта и его срок оплаты могут далеко
 * расходиться (годовой отчёт — декабрь, а платить в апреле), поэтому месяцы ищутся по срокам, а не
 * отсчётом от сегодняшнего. Что из месяца ещё не оплачено, считает правило `monthToPay`.
 */
export async function reportPayDueMonths(
  tx: Tx,
  o: { contractorId: string; from: IsoDate; to: IsoDate },
): Promise<YearMonth[]> {
  const rows = await tx
    .selectDistinct({ month: sql<YearMonth>`${REPORT_MONTH}` })
    .from(reports)
    .where(
      and(
        eq(reports.superseded, false),
        eq(reports.contractorId, o.contractorId),
        sql`${reports.status} <> 'not_required'`,
        sql`coalesce(${reports.payDue}, ${reports.dueDate}) between ${o.from}::date and ${o.to}::date`,
      ),
    );
  return rows.map((r) => r.month).sort();
}

/**
 * «Ближайшие сроки сдачи» на «Главной» (задача 2.34; прототип renderHome, `upcoming`): несданные отчёты со
 * сдачей в области сотрудника, срок — сегодня или позже, контрагент не приостановлен; по сроку, первые
 * `limit`. Строки — как в списке отчётов (карточка открывается по строке).
 */
export async function upcomingReports(
  tx: Tx,
  o: { t: ListTexts; today: IsoDate; scope: SQL | undefined; taxpay: boolean; limit: number },
): Promise<ReportRow[]> {
  const texts = await listTexts(tx, o.t, o.today);
  const where = and(
    eq(reports.superseded, false),
    o.scope,
    sql`${contractors.serviceStatus} <> 'paused' and ${reports.act} <> 'pay' and ${OPEN} and ${reports.dueDate} >= ${dateLiteral(o.today)}`,
  );
  const rows = await fromReports(
    tx,
    rowFields(o.today, o.taxpay),
    texts,
    moneyFor(tx, where, o.taxpay),
  )
    .where(where)
    .orderBy(asc(reports.dueDate), asc(reports.createdAt), asc(reports.id))
    .limit(o.limit);
  return rows.map((r) => toRow(r as RowData));
}

/** Числа дня календаря: отчётов к сдаче, сданных (и остальных со сроком в этот день) и оплат. */
export interface ReportCalendarCounts {
  todo: number;
  done: number;
  pay: number;
}

/**
 * Числа дней календаря в области сотрудника (прототип renderCalendar): по сроку сдачи — «к сдаче»
 * (несданные со сдачей) и «сдано» (остальные со сроком в этот день, как `list.length - todo`), без «Не
 * требуется» и прежних версий; при учёте оплаты налогов — «оплат» по сроку оплаты у неоплаченных
 * полностью сумм больше нуля.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#Б-8
export async function reportCalendarCounts(
  tx: Tx,
  o: { from: IsoDate; to: IsoDate; scope: SQL | undefined; taxpay: boolean },
): Promise<Map<IsoDate, ReportCalendarCounts>> {
  const base = and(eq(reports.superseded, false), ne(reports.status, 'not_required'), o.scope);
  const between = (col: typeof reports.dueDate | typeof reports.payDue) =>
    sql`${col} between ${dateLiteral(o.from)} and ${dateLiteral(o.to)}`;
  const [due, pay] = await Promise.all([
    tx
      .select({
        day: reports.dueDate,
        todo: sql<number>`count(*) filter (where ${reports.act} <> 'pay' and ${OPEN})`.mapWith(
          Number,
        ),
        all: sql<number>`count(*)`.mapWith(Number),
      })
      .from(reports)
      .innerJoin(contractors, eq(contractors.id, reports.contractorId))
      .where(and(base, between(reports.dueDate)))
      .groupBy(reports.dueDate),
    o.taxpay
      ? tx
          .select({
            day: sql<IsoDate>`${reports.payDue}`,
            n: sql<number>`count(*)`.mapWith(Number),
          })
          .from(reports)
          .innerJoin(contractors, eq(contractors.id, reports.contractorId))
          .where(
            and(
              base,
              sql`${reports.amount} > 0 and ${reports.paid} < ${reports.amount}`,
              between(reports.payDue),
            ),
          )
          .groupBy(reports.payDue)
      : Promise.resolve([]),
  ]);
  const out = new Map<IsoDate, ReportCalendarCounts>();
  const at = (day: IsoDate) => {
    const x = out.get(day) ?? { todo: 0, done: 0, pay: 0 };
    out.set(day, x);
    return x;
  };
  for (const r of due) Object.assign(at(r.day), { todo: r.todo, done: r.all - r.todo });
  for (const r of pay) at(r.day).pay = r.n;
  return out;
}

/** Одна строка списка по id (карточка берёт поля строки и добавляет своё); null — нет или вне области. */
export async function getReportRow(
  tx: Tx,
  id: string,
  o: { t: ListTexts; today: IsoDate; scope: SQL | undefined; taxpay?: boolean },
): Promise<ReportRow | null> {
  const texts = await listTexts(tx, o.t, o.today);
  const where = and(eq(reports.id, id), o.scope);
  const [row] = await fromReports(
    tx,
    rowFields(o.today, o.taxpay ?? false),
    texts,
    moneyFor(tx, where, true),
  ).where(where);
  return row ? toRow(row as RowData) : null;
}

/** Изменение срока в карточке: было → стало, причина из справочника, комментарий, кто и когда. */
export interface ReportDueChange {
  at: Date;
  fromDue: IsoDate | null;
  toDue: IsoDate;
  reason: string;
  comment: string;
  actor: string | null;
}

/** Карточка отчёта: поля строки, назначение, изменения срока, «История статусов» и версии периода. */
export interface ReportCard extends ReportRow {
  assignment: {
    id: string;
    rateText: string;
    fixedAmount: number | null;
    note: string;
    endedOn: IsoDate | null;
  } | null;
  dueChanges: ReportDueChange[];
  statusHistory: StatusHistoryItem[];
  /** Все версии того же периода (первичный и уточнённые), сначала последняя. */
  versions: {
    id: string;
    revision: number;
    status: ReportStatus;
    dueDate: IsoDate;
    superseded: boolean;
    /** Сдача подтверждена — в «Версиях» метка «Подтверждено» (прототип repStKey). */
    confirmed: boolean;
    amount: number | null;
  }[];
  superseded: boolean;
  /**
   * Строка «По сроку в днях» (доработки 19.12.2026, П6; прототип v211 dTermKv): «Действует по» и создана ли
   * она после оплаты прошлой (прошлая строка кончается накануне и оплачена полностью); null — календарный.
   */
  term: { end: IsoDate; afterPaid: boolean } | null;
  /** «Оплачено» без операции с деньгами: в «Получено» не входит. */
  closedPaid: number;
  /** «Закрыл владелец без проверки» (версия 229): когда, кто, почему. */
  closing: { at: Date; by: string | null; why: string } | null;
  /** Почему «Не требуется» (прототип v211 naWhy): ИП на ставке ЕН 0 % — «ЕН 0 %: …»; '' — пояснения нет. */
  naWhy: string;
}

const dueActor = alias(employees, 'due_actor');

/**
 * «Действует по» строки «По сроку в днях» и создана ли она после оплаты прошлой (прототип v211 `prevLine`):
 * прошлая строка того же вида и места кончается накануне «Действует с» и оплачена полностью.
 */
async function termOfLine(
  tx: Tx,
  base: Pick<ReportRow, 'contractor' | 'type' | 'periodStart' | 'termDays'>,
  placeId: string | null,
): Promise<{ end: IsoDate; afterPaid: boolean }> {
  const [prev] = await tx
    .select({ id: reports.id })
    .from(reports)
    .where(
      and(
        eq(reports.contractorId, base.contractor.id),
        eq(reports.reportTypeCode, base.type.code),
        eq(reports.period, TERM_PERIOD),
        eq(reports.superseded, false),
        sql`${reports.placeId} is not distinct from ${placeId}`,
        sql`${reports.periodStart} + ${reports.termDays} = ${base.periodStart}::date`,
        sql`${reports.amount} > 0 and ${reports.paid} >= ${reports.amount}`,
      ),
    )
    .limit(1);
  return { end: termEnd(base.periodStart, base.termDays), afterPaid: Boolean(prev) };
}

/**
 * Карточка отчёта (прототип modules/report-card.js): всё из строки списка, ставка назначения
 * полностью, журнал изменений срока, «История статусов» и версии периода; null — нет или вне области.
 * Прежние версии уточнённых открываются по ссылке из карточки.
 */
export async function getReportCard(
  tx: Tx,
  id: string,
  o: { t: ListTexts; today: IsoDate; scope: SQL | undefined; taxpay?: boolean },
): Promise<ReportCard | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const texts = await listTexts(tx, o.t, o.today);
  const [row] = await fromReports(
    tx,
    {
      ...rowFields(o.today, o.taxpay ?? false),
      superseded: reports.superseded,
      closedPaid: reports.closedPaid,
      closedAt: reports.closedAt,
      closedWhy: reports.closedWhy,
      closedBy: reports.closedBy,
      closedName: sql<
        string | null
      >`(select e.short_name from ${employees} e where e.user_id = ${reports.closedBy})`,
      assignmentId: assignments.id,
      assignmentType: assignments.reportTypeCode,
      assignmentRate: assignments.rate,
      assignmentEnRates: assignments.enRates,
      assignmentAdditions: assignments.rateAdditions,
      assignmentFixed: assignments.fixedAmount,
      assignmentNote: assignments.note,
      assignmentEnded: assignments.endedOn,
      placeId: reports.placeId,
      // Ставки для «Почему не требуется»: у «Разового отчёта» назначения нет — берётся действующее того же вида.
      naEnRates: sql<
        AssignmentRate['enRates']
      >`coalesce(${assignments.enRates}, (select a0.en_rates from assignments a0 where ${reports.assignmentId} is null and a0.contractor_id = ${reports.contractorId} and a0.report_type_code = ${reports.reportTypeCode} and a0.ended_on is null))`,
      ip: sql<boolean>`exists (select 1 from ${ownershipForms} f where f.code = ${contractors.formCode} and f.declaration_for = 'ip')`,
    },
    texts,
    // Одна карточка — сверка по одному контрагенту, при любом «Учёте оплаты» (поля строки как раньше).
    moneyFor(tx, and(eq(reports.id, id), o.scope), true),
  ).where(and(eq(reports.id, id), o.scope));
  if (!row) return null;
  const base = toRow(row as RowData);
  const [dueChanges, statusHistory, versions, rates, [type]] = await Promise.all([
    tx
      .select({
        at: reportDueChanges.createdAt,
        fromDue: reportDueChanges.fromDue,
        toDue: reportDueChanges.toDue,
        reason: dueChangeReasons.name,
        comment: reportDueChanges.comment,
        actorUserId: reportDueChanges.createdBy,
        actorName: dueActor.shortName,
      })
      .from(reportDueChanges)
      .innerJoin(dueChangeReasons, eq(dueChangeReasons.code, reportDueChanges.reasonCode))
      .leftJoin(dueActor, eq(dueActor.userId, reportDueChanges.createdBy))
      .where(eq(reportDueChanges.reportId, id))
      .orderBy(asc(reportDueChanges.createdAt), asc(reportDueChanges.id)),
    readStatusHistory(tx, 'report', id),
    tx
      .select({
        id: reports.id,
        revision: reports.revision,
        status: reports.status,
        dueDate: reports.dueDate,
        superseded: reports.superseded,
        confirmedAt: reports.confirmedAt,
        amount: reports.amount,
      })
      .from(reports)
      // Версии — в той же области: прежнюю версию видит ответственный за неё, новую уже могли передать.
      .innerJoin(contractors, eq(contractors.id, reports.contractorId))
      .where(
        and(
          o.scope,
          eq(reports.contractorId, base.contractor.id),
          eq(reports.reportTypeCode, base.type.code),
          eq(reports.periodStart, base.periodStart),
          base.eventDate
            ? eq(reports.eventDate, base.eventDate)
            : sql`${reports.eventDate} is null`,
          // Версии одного места учёта (прототип `samePl`, доработки 11.12.2026, места учёта, П3).
          sql`${reports.placeId} is not distinct from (select r0.place_id from reports r0 where r0.id = ${id})`,
        ),
      )
      .orderBy(desc(reports.revision)),
    tx
      .select({
        code: singleTaxRates.code,
        rate: singleTaxRates.rate,
        rateCashless: singleTaxRates.rateCashless,
        rateCash: singleTaxRates.rateCash,
        periods: singleTaxRates.periods,
      })
      .from(singleTaxRates),
    tx
      .select({ rateAdditions: reportTypes.rateAdditions })
      .from(reportTypes)
      .where(eq(reportTypes.code, base.type.code)),
  ]);
  const r = row as Record<string, unknown>;
  const assignmentId = r.assignmentId as string | null;
  const term =
    base.period === TERM_PERIOD ? await termOfLine(tx, base, r.placeId as string | null) : null;
  const naWhy =
    base.status === 'not_required' &&
    enZeroIp({
      typeCode: base.type.code,
      ip: Boolean(r.ip),
      enRates: (r.naEnRates as AssignmentRate['enRates']) ?? [],
    })
      ? translate(o.t)('report.na.en0')
      : '';
  return {
    ...base,
    superseded: Boolean(r.superseded),
    closedPaid: Number(r.closedPaid),
    closing: r.closedAt
      ? {
          at: momentOf(r.closedAt)!,
          by: auditActorName(r.closedBy as string | null, r.closedName as string | null),
          why: r.closedWhy as string,
        }
      : null,
    term,
    naWhy,
    assignment: assignmentId
      ? {
          id: assignmentId,
          // Ставка по датам — та, что действует на начало периода (прототип rateOf: r.pkey).
          rateText: assignmentRateText(
            {
              reportTypeCode: r.assignmentType as string,
              rate: r.assignmentRate as string | null,
              enRates: (r.assignmentEnRates as AssignmentRate['enRates']) ?? [],
              rateAdditions: (r.assignmentAdditions as string[]) ?? [],
            },
            { rateAdditions: type?.rateAdditions ?? [] },
            rates,
            { date: base.periodStart },
            translate(o.t),
          ),
          fixedAmount: r.assignmentFixed == null ? null : Number(r.assignmentFixed),
          note: (r.assignmentNote as string) ?? '',
          endedOn: r.assignmentEnded as IsoDate | null,
        }
      : null,
    dueChanges: dueChanges.map(({ actorUserId, actorName, ...c }) => ({
      ...c,
      actor: auditActorName(actorUserId, actorName),
    })),
    statusHistory,
    versions: versions.map(({ confirmedAt, amount, ...v }) => ({
      ...v,
      confirmed: confirmedAt !== null,
      amount: amount === null ? null : Number(amount),
    })),
  };
}
