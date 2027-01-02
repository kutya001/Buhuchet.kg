import {
  addMonths,
  archivePeriodsAt,
  cancelPlannedPause,
  changedMonths,
  contractorFees,
  feeImpactBetween,
  formatText,
  inService,
  lateAfterChange,
  monthLabel,
  monthLabelGen,
  neverServed,
  notRequiredOnArchive,
  periodEnd,
  OPEN_REPORT_STATUSES,
  pause,
  periodsText,
  periodsWithoutOff,
  reportAfterFeeOff,
  RecordChangedError,
  RecordNotFoundError,
  reportAfterPastChange,
  reportAfterServiceChange,
  restoredOnFill,
  resume,
  restorePeriods,
  rollbackPause,
  serviceState,
  tariffAt,
  toOneoffPeriods,
  toRegularPeriods,
  unarchivePeriodsAt,
  type ContractorGkedConfirmation,
  type ContractorInfoValues,
  type FeeImpact,
  type HistoryChange,
  type HistoryValue,
  type InfoNames,
  type IsoDate,
  type ReportStatus,
  type ServicePeriod,
  type ServiceRefusal,
  type ServiceState,
  type TariffPeriod,
  type YearMonth,
} from '@buhuchet/domain';
import { and, asc, eq, gt, inArray, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import { feeSubject, saveFeeLate } from '../fees/fees';
import { writeHistory } from '../history';
import { monthLock } from '../mgmt/closing/month-lock';
import {
  ContractorArchivedError,
  ContractorOneOffError,
  createDueReports,
  createMonthReports,
  deleteDroppableReports,
  droppableReportIds,
} from '../reports/reports';
import { assignments, contractors, contractorTariffs, reports, reportTypes } from '../schema';
import {
  dateOfMonth,
  feeOffMonthsOf,
  reportPeriodsOf,
  servicePeriodsOf,
  writeServicePeriods,
  type ServicePeriodRow,
} from './service-periods';
import {
  decidePlanned,
  infoNames,
  plannedChanges,
  plannedMonth,
  setPlannedReports,
  writeInfoNote,
} from './contractor-info';
import { readStatusHistory, writeStatusChange, type StatusHistoryItem } from '../status';

/*
 * Обслуживание контрагента (задача 2.12; ТЗ «Остановка и возобновление обслуживания», «Непостоянные
 * контрагенты»): «Приостановить», «Возобновить» и «Изменить возобновление», «Отменить приостановку»,
 * откат приостановки, «В архив», «Вернуть из архива», «Перевести в постоянное обслуживание». Периоды
 * собирают правила `@buhuchet/domain` (contractors/service.ts); здесь — одна транзакция: периоды,
 * статус и версия контрагента, «История статусов» контрагента и его отчётов, история изменений и
 * отчёты, которые теперь нужны.
 */

/** Действие правила обслуживания отказало (код — `ServiceRefusal`). */
export class ServiceRefusedError extends Error {
  constructor(readonly code: ServiceRefusal) {
    super(`contractor service: ${code}`);
    this.name = 'ServiceRefusedError';
  }
}

/** «Вернуть из архива» у контрагента не в архиве. */
export class ContractorNotArchivedError extends Error {
  constructor(readonly contractorId: string) {
    super(`contractors: ${contractorId} не в архиве`);
    this.name = 'ContractorNotArchivedError';
  }
}

/** «Перевести в постоянное обслуживание» у постоянного. */
export class ContractorRegularError extends Error {
  constructor(readonly contractorId: string) {
    super(`contractors: ${contractorId} уже на постоянном обслуживании`);
    this.name = 'ContractorRegularError';
  }
}

/**
 * Действие с обслуживанием. Месяцы — «2026-11». Прошлый месяц (версия 223, П2) — только с `past` у приостановки и
 * возобновления и с явным `end`/`from` у архива и возврата: право «Менять журнал тарифов» и причину проверяет тот,
 * кто зовёт; без них правило отказывает, поэтому массовое окно и ИИ прошлое не меняют.
 */
export type ServiceAction =
  | { kind: 'pause'; from: YearMonth; resume: YearMonth | null; reason: string; past?: boolean }
  | { kind: 'resume'; from: YearMonth; reason?: string; past?: boolean }
  | { kind: 'cancel_pause'; reason?: string }
  | { kind: 'rollback'; reason: string; fill: readonly YearMonth[] }
  /** Возобновление через ИИ отменили (доработки 25.12.2026, П16): периоды — прежние. */
  | { kind: 'restore'; reason: string; periods: readonly ServicePeriodRow[] }
  /** `end` — последний месяц обслуживания; нет — идущий. */
  | { kind: 'archive'; end?: YearMonth; reason?: string }
  /** «Перевести в разовые» с месяца (доработки 25.12.2026, часть 2, П2). */
  | { kind: 'to_oneoff'; from: YearMonth; reason: string }
  /** `from` — обслуживать с месяца; нет — с идущего. */
  | { kind: 'unarchive'; from?: YearMonth; reason?: string }
  | {
      kind: 'to_regular';
      from: YearMonth;
      /** undefined — режим не меняется. */
      regimeCode?: string | null;
      /** Подтверждение права на режим по ГКЭД после проверки; undefined — не меняется. */
      gkedConfirmation?: ContractorGkedConfirmation | null;
      /** Ставка с месяца начала; null — без ставки (нет права «Видеть плату за обслуживание»). */
      tariff: { amount: number; period: TariffPeriod; note: string } | null;
    };

/** Тексты, которые система пишет причиной в «Историю статусов». */
export interface ServiceTexts {
  /** Контрагента: «С {month}», «С {month}, возобновление с {resume}». */
  pausedFrom: string;
  pausedFromResume: string;
  /** «Причина: {reason}» — после текста приостановки. */
  pauseReason: string;
  /** Контрагента: «Возобновление с {month}». */
  resumedFrom: string;
  /** Контрагента: «Постоянное обслуживание с {month}». */
  regularFrom: string;
  /** Контрагента: «Разовый с {month}». */
  oneoffFrom: string;
  /** Отчёта: «Не требуется» от перевода в разовые. */
  reportOneoff: string;
  /** Отчёта: «Не требуется» от приостановки и от архива, «К сдаче» после возобновления. */
  reportPaused: string;
  reportArchived: string;
  reportResumed: string;
  /** Отчёта, досозданного или возвращённого при откате приостановки за отмеченный месяц. */
  reportFilled: string;
  /** «Отменено запланированное с …: … Контрагент в архиве» (версия 223, П5). */
  planCancelled: (month: string, fields: ContractorInfoValues, names: InfoNames) => string;
}

/** Что действие сделало с отчётами. */
export interface ServiceEffect {
  /** Стали «Не требуется». */
  notRequired: number;
  /** Вернулись в «К сдаче». */
  restored: number;
  /** Созданы (на сегодня и за отмеченные месяцы). */
  created: number;
  /** Открытых отчётов у контрагента после действия (прототип unarchiveCp: «открытых отчётов: N»). */
  open: number;
}

/** Действие меняет прошедшие месяцы (версия 223, П2). */
export function changesPast(action: ServiceAction, month: YearMonth): boolean {
  switch (action.kind) {
    case 'pause':
    case 'resume':
      return action.from < month;
    case 'archive':
      return action.end !== undefined && action.end < month;
    case 'unarchive':
      return action.from !== undefined && action.from < month;
    default:
      return false;
  }
}

const fill = (text: string, params: Record<string, string>) => formatText(text, params);

/** Контрагент для действия: в области, заблокирован до конца транзакции, с периодами. */
async function lockSubject(tx: Tx, id: string, scope: SQL | undefined) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new RecordNotFoundError('contractor', id);
  }
  const [row] = await tx
    .select({
      id: contractors.id,
      orgId: contractors.orgId,
      kind: contractors.kind,
      serviceStatus: contractors.serviceStatus,
      startDate: contractors.startDate,
      regimeCode: contractors.regimeCode,
      gkedConfirmation: contractors.gkedConfirmation,
      oneSum: contractors.oneSum,
      version: contractors.version,
    })
    .from(contractors)
    .where(and(eq(contractors.id, id), scope))
    .for('update');
  if (!row) throw new RecordNotFoundError('contractor', id);
  const periods = (await servicePeriodsOf(tx, [id])).get(id)!;
  return { ...row, periods };
}

type Subject = Awaited<ReturnType<typeof lockSubject>>;

/** Периоды из правила с причинами приостановки прежних периодов (по месяцу начала). */
const withReasons = (
  next: readonly ServicePeriod[],
  before: readonly ServicePeriodRow[],
): ServicePeriodRow[] =>
  next.map((p) => ({
    ...p,
    pauseReason:
      (p.to && before.find((b) => b.from === p.from && b.to === p.to)?.pauseReason) || '',
  }));

const unwrap = (
  r: { ok: true; periods: ServicePeriod[] } | { ok: false; code: ServiceRefusal },
) => {
  if (!r.ok) throw new ServiceRefusedError(r.code);
  return r.periods;
};

/** Новые периоды и что ещё меняется у контрагента. */
function plan(
  cp: Subject,
  action: ServiceAction,
  month: YearMonth,
  paid: boolean,
): {
  periods: ServicePeriodRow[];
  archived: boolean;
  oneOff: boolean;
  set: Partial<typeof contractors.$inferInsert>;
} {
  const archived = cp.serviceStatus === 'archived';
  const oneOff = cp.kind === 'oneoff';
  const native = neverServed(cp);
  if (action.kind === 'unarchive') {
    if (!archived) throw new ContractorNotArchivedError(cp.id);
    return {
      periods: withReasons(
        unwrap(
          unarchivePeriodsAt(
            cp.periods,
            oneOff,
            action.from ?? month,
            month,
            cp.startDate.slice(0, 7),
          ),
        ),
        cp.periods,
      ),
      archived: false,
      oneOff,
      // Возвращённая карточка снова своя: «в паре с новой» она больше не считается (миграция 0217).
      set: { closingMonth: null },
    };
  }
  if (archived) throw new ContractorArchivedError(cp.id);
  if (action.kind === 'archive') {
    return {
      periods: native
        ? cp.periods
        : withReasons(unwrap(archivePeriodsAt(cp.periods, action.end ?? month, month)), cp.periods),
      archived: true,
      oneOff,
      // Архив наступил: старая карточка перерегистрации его больше не ждёт.
      set: { closingMonth: null },
    };
  }
  if (action.kind === 'to_regular') {
    if (!oneOff) throw new ContractorRegularError(cp.id);
    const start = `${action.from}-01`;
    return {
      periods: withReasons(
        unwrap(toRegularPeriods(native ? [] : cp.periods, action.from, month)),
        cp.periods,
      ),
      archived: false,
      oneOff: false,
      set: {
        kind: 'regular',
        // Прототип toRegularDlg: «if(c.start.slice(0,7)<f)c.start=f+'-01'»; у бывшего постоянного дата начала
        // остаётся: к ней относятся прежние начисления (прототип v222 `toRegularDo`).
        ...(native && cp.startDate < start ? { startDate: start } : {}),
        ...(action.regimeCode !== undefined ? { regimeCode: action.regimeCode } : {}),
        ...(action.gkedConfirmation !== undefined
          ? { gkedConfirmation: action.gkedConfirmation }
          : {}),
      },
    };
  }
  if (action.kind === 'to_oneoff') {
    if (oneOff) throw new ServiceRefusedError('service_already_oneoff');
    return {
      periods: withReasons(
        unwrap(toOneoffPeriods(cp.periods, action.from, month, paid)),
        cp.periods,
      ),
      archived: false,
      oneOff: true,
      // «Платит одной суммой» — только у постоянного (прототип v222 `toOneoffDo`).
      set: { kind: 'oneoff', oneSum: false },
    };
  }
  if (oneOff) throw new ContractorOneOffError(cp.id);
  const subject = { archived: false, periods: cp.periods };
  switch (action.kind) {
    case 'pause': {
      const next = withReasons(
        unwrap(pause(cp.periods, action.from, action.resume, month, action.past)),
        cp.periods,
      );
      // Причина — у периода, который закончился перед приостановкой.
      const ended = next.find(
        (p) =>
          p.to !== null &&
          p.to < action.from &&
          !cp.periods.some((b) => b.from === p.from && b.to === p.to),
      );
      if (ended) ended.pauseReason = action.reason;
      return { periods: next, archived: false, oneOff, set: {} };
    }
    case 'resume':
      return {
        periods: withReasons(
          unwrap(
            resume(cp.periods, action.from, month, action.past ? cp.startDate.slice(0, 7) : null),
          ),
          cp.periods,
        ),
        archived: false,
        oneOff,
        set: {},
      };
    case 'cancel_pause':
      return {
        periods: withReasons(unwrap(cancelPlannedPause(subject, month)), cp.periods),
        archived: false,
        oneOff,
        set: {},
      };
    case 'restore':
      return {
        periods: withReasons(
          unwrap(restorePeriods(cp.periods, action.periods, month)),
          action.periods,
        ),
        archived: false,
        oneOff,
        set: {},
      };
    case 'rollback':
      return {
        periods: withReasons(unwrap(rollbackPause(cp.periods, month, action.fill)), cp.periods),
        archived: false,
        oneOff,
        set: {},
      };
  }
}

/** Отчёт контрагента глазами правил обслуживания (последние версии, не сданные и «Не требуется»). */
async function lockServiceReports(tx: Tx, contractorId: string | readonly string[], lock = true) {
  const query = tx
    .select({
      id: reports.id,
      contractorId: reports.contractorId,
      status: reports.status,
      period: reports.period,
      periodStart: reports.periodStart,
      eventDate: reports.eventDate,
      dueDate: reports.dueDate,
      submittedOn: reports.submittedOn,
      // Столбцы отчёта — с именем таблицы: в подзапросах есть свои id и contractor_id.
      assigned: sql<boolean>`exists (select 1 from ${assignments} a where a.contractor_id = "reports"."contractor_id" and a.report_type_code = "reports"."report_type_code" and a.ended_on is null and (a.until_month is null or "reports"."period_start" <= a.until_month))`,
      // «Не требуется» поставила приостановка или архив: последняя смена статуса отчёта — с этой причиной.
      byService: sql<boolean>`coalesce((select sh.cause = 'service' from status_history sh where sh.scale = 'report' and sh.entity_id = "reports"."id" order by sh.at desc, sh.id desc limit 1), false)`,
    })
    .from(reports)
    .where(
      and(
        typeof contractorId === 'string'
          ? eq(reports.contractorId, contractorId)
          : inArray(reports.contractorId, [...contractorId]),
        eq(reports.superseded, false),
        inArray(reports.status, ['todo', 'in_progress', 'needs_fix', 'not_required']),
        // Отчёты закрытого месяца действия с обслуживанием не меняют (прототип v229, Н6).
        (await monthLock(tx)).openSql('rep', reports.dueDate),
      ),
    )
    .orderBy(reports.periodStart, reports.id);
  return lock ? query.for('update', { of: [reports] }) : query;
}

type ServiceReportRow = Awaited<ReturnType<typeof lockServiceReports>>[number];

/**
 * Какие отчёты задевает правка месяцев без обслуживания: `off` — станут «Не требуется» (или удалятся), `on` —
 * вернутся к сдаче; у каждого — первый месяц правки, который его задевает.
 */
function feeOffHits(
  rows: readonly ServiceReportRow[],
  list: readonly { month: YearMonth; on: boolean }[],
  periods: Parameters<typeof reportAfterFeeOff>[3],
) {
  type Hit = { r: ServiceReportRow; month: YearMonth };
  const off: Hit[] = [];
  const on: Hit[] = [];
  for (const r of rows) {
    const report = serviceReport(r);
    // Первый месяц правки, который задевает отчёт: причина «<месяц> без обслуживания» — с ним.
    for (const ch of list) {
      const next = reportAfterFeeOff(report, ch.month, ch.on, periods);
      if (next === 'not_required') off.push({ r, month: ch.month });
      else if (next === 'to_submit') on.push({ r, month: ch.month });
      if (next) break;
    }
  }
  return { off, on };
}

/**
 * Строки контрагентов массового «Месяц без обслуживания» (доработки 19.12.2026, П1, долг docs/deviations.md п. О-191;
 * прототип v209 `cpFeeDefs.off.txt` и `feeOffSplit`): сколько отчётов месяца у каждого удалится и сколько получат
 * «Не требуется». Те же отчёты и то же правило удаления, что у `applyFeeOffToReports` при «Применить», но без
 * блокировки и записи — только счёт; в момент «Применить» удаление проверяется заново. Запросы — на всех
 * контрагентов шага проверки сразу, а не по строке.
 */
export async function feeOffReportSplits(
  tx: Tx,
  contractorIds: readonly string[],
  month: YearMonth,
  drop: boolean,
): Promise<Map<string, { drop: number; na: number }>> {
  const out = new Map<string, { drop: number; na: number }>();
  if (!contractorIds.length) return out;
  const periodsOf = await reportPeriodsOf(tx, contractorIds);
  const byContractor = new Map<string, ServiceReportRow[]>();
  for (const row of await lockServiceReports(tx, contractorIds, false)) {
    const list = byContractor.get(row.contractorId) ?? [];
    list.push(row);
    byContractor.set(row.contractorId, list);
  }
  const hits = new Map<string, string[]>();
  for (const id of contractorIds) {
    // Отметки месяца ещё нет: периоды обслуживания — уже без него, как после записи отметки при «Применить».
    const periods = periodsWithoutOff(periodsOf.get(id) ?? [], [month]);
    hits.set(
      id,
      feeOffHits(byContractor.get(id) ?? [], [{ month, on: true }], periods).off.map((x) => x.r.id),
    );
  }
  const canDrop = drop
    ? await droppableReportIds(tx, [...hits.values()].flat())
    : new Set<string>();
  for (const [id, ids] of hits) {
    const dropped = ids.filter((x) => canDrop.has(x)).length;
    out.set(id, { drop: dropped, na: ids.length - dropped });
  }
  return out;
}

/** Сменить статус отчётов системой с записью «Истории статусов». */
export async function setReportStatuses(
  tx: Tx,
  rows: readonly { id: string; status: ReportStatus }[],
  to: ReportStatus,
  reason: string,
  cause: 'service' | null,
): Promise<void> {
  if (rows.length === 0) return;
  await tx
    .update(reports)
    .set({
      status: to,
      version: sql`${reports.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(
      inArray(
        reports.id,
        rows.map((r) => r.id),
      ),
    );
  await writeStatusChange(
    tx,
    ...rows.map((r) => ({
      scale: 'report' as const,
      entityId: r.id,
      from: r.status,
      to,
      reason,
      cause,
    })),
  );
}

/** Отчёты после изменения периодов (прототип applyService и archiveDlg). */
async function applyToReports(
  tx: Tx,
  cp: {
    id: string;
    archived: boolean;
    periods: readonly ServicePeriod[];
    /** Периоды до действия прошлым месяцем: задетые им отчёты меняются с любым сроком (версия 223, П2). */
    before?: readonly ServicePeriod[];
  },
  context: { action: ServiceAction; today: IsoDate; texts: ServiceTexts },
): Promise<Pick<ServiceEffect, 'notRequired' | 'restored'>> {
  const { action, today, texts } = context;
  const rows = await lockServiceReports(tx, cp.id);
  const off: typeof rows = [];
  const on: typeof rows = [];
  const filled: typeof rows = [];
  for (const r of rows) {
    const report = serviceReport(r);
    const past = cp.before ? reportAfterPastChange(report, cp.before, cp) : null;
    if (past) {
      (past === 'not_required' ? off : on).push(r);
      continue;
    }
    if (action.kind === 'archive') {
      if (notRequiredOnArchive(report, cp.periods, today)) off.push(r);
      continue;
    }
    if (action.kind === 'rollback' && restoredOnFill(report, action.fill)) {
      filled.push(r);
      continue;
    }
    const next = reportAfterServiceChange(report, cp, today);
    if (next === 'not_required') off.push(r);
    else if (next === 'to_submit') on.push(r);
  }
  await setReportStatuses(
    tx,
    off,
    'not_required',
    action.kind === 'archive'
      ? texts.reportArchived
      : action.kind === 'to_oneoff'
        ? texts.reportOneoff
        : texts.reportPaused,
    'service',
  );
  await setReportStatuses(tx, on, 'todo', texts.reportResumed, null);
  await setReportStatuses(tx, filled, 'todo', texts.reportFilled, null);
  return { notRequired: off.length, restored: on.length + filled.length };
}

/** Что отметка «Без обслуживания» сделала с отчётами месяцев. */
export interface FeeOffReportsEffect {
  /** Стали «Не требуется». */
  notRequired: number;
  /** Вернулись в «К сдаче» или досозданы. */
  restored: number;
  /** Какие отчёты стали «Не требуется», по порядку периодов. */
  offIds: string[];
  /** Удалённые отчёты «К сдаче» без движения (галочка «Удалить уже созданные отчёты»). */
  deletedIds?: string[];
  /** Сколько отчётов месяца можно было бы удалить (для окна до «Сохранить»). */
  droppable?: number;
}

/**
 * Отчёты месяцев, которые отметили «Без обслуживания» или сняли отметку (доработки 10.12.2026, блок 3, пункт 1;
 * прототип v202 `feeOffApply`): по периодам без таких месяцев (`reportPeriodsOf`, отметки уже записаны)
 * открытые несданные отчёты, у периода которых не осталось обслуживаемых месяцев, получают «Не требуется»
 * от системы; при снятии такие «Не требуется» снова «К сдаче», в том числе с прошедшим сроком, а недостающие
 * отчёты месяца досоздаются (прототип `fillServiceMonths`). Квартальный и годовой остаются, если в периоде
 * есть месяц с обслуживанием. Вызывать под блокировкой контрагента.
 */
export async function applyFeeOffToReports(
  tx: Tx,
  contractorId: string,
  changes: readonly { month: YearMonth; on: boolean }[],
  context: {
    today: IsoDate;
    texts: { off: string; back: string };
    /**
     * Галочки окна (доработки 11.12.2026, отчёты месяца без обслуживания, П1–П3): `reports: false` — отчёты
     * отмеченных месяцев не трогаются; `drop` — без движения удаляются (правило `pkDropOk` в момент сохранения).
     */
    reports?: boolean;
    drop?: boolean;
  },
): Promise<FeeOffReportsEffect> {
  // Снята «Не создавать отчёты за этот месяц» — отчёты новых отметок не трогаются, снятие отметки — как раньше.
  const list = context.reports === false ? changes.filter((c) => !c.on) : changes;
  if (list.length === 0) return { notRequired: 0, restored: 0, offIds: [], deletedIds: [] };
  const periods = (await reportPeriodsOf(tx, [contractorId])).get(contractorId) ?? [];
  const rows = await lockServiceReports(tx, contractorId);
  const { off, on } = feeOffHits(rows, list, periods);
  const reason = (text: string, month: YearMonth) => formatText(text, { month: monthLabel(month) });
  // Удаление проверяется в момент сохранения (строки уже взяты FOR UPDATE): с движением — «Не требуется».
  const canDrop = await droppableReportIds(
    tx,
    off.map((x) => x.r.id),
  );
  const deletedIds = context.drop
    ? await deleteDroppableReports(
        tx,
        off.filter((x) => canDrop.has(x.r.id)).map((x) => x.r.id),
      )
    : [];
  // Удалённый отчёт — в историю контрагента с причиной «<месяц> без обслуживания», как снятие вида (v193).
  const offMonth = new Map(off.map((x) => [x.r.id, x.month]));
  if (deletedIds.length)
    await writeHistory(
      tx,
      ...deletedIds.map((id) => ({
        entity: 'report' as const,
        entityId: id,
        action: 'delete' as const,
        reason: reason(context.texts.off, offMonth.get(id)!),
        contractorId,
      })),
    );
  const deleted = new Set(deletedIds);
  off.splice(0, off.length, ...off.filter((x) => !deleted.has(x.r.id)));
  for (const x of off)
    await setReportStatuses(
      tx,
      [x.r],
      'not_required',
      reason(context.texts.off, x.month),
      'service',
    );
  for (const x of on)
    await setReportStatuses(tx, [x.r], 'todo', reason(context.texts.back, x.month), null);
  const back = list.filter((c) => !c.on).map((c) => c.month);
  const created = back.length
    ? (await createMonthReports(tx, { contractorId, months: back, today: context.today })) +
      (await createDueReports(tx, { today: context.today, contractorIds: [contractorId] }))
    : 0;
  return {
    notRequired: off.length,
    restored: on.length + created,
    offIds: off.map((x) => x.r.id),
    deletedIds,
    droppable: canDrop.size,
  };
}

/**
 * Назначения при смене вида обслуживания (доработки 25.12.2026, часть 2, П2; прототип v222 `toOneoffDo`,
 * `toRegularDo`). В разовые: «до какого периода» — последний обслуженный месяц (назначенное на потом и все, если
 * обслуженных месяцев нет, снимаются). Обратно в постоянные: граница, поставленная переводом, убирается.
 */
async function applyKindToAssignments(
  tx: Tx,
  contractorId: string,
  to: 'regular' | 'oneoff',
  periods: readonly ServicePeriod[],
): Promise<void> {
  const last = periods.at(-1)?.to ?? null;
  const live = and(eq(assignments.contractorId, contractorId), isNull(assignments.endedOn));
  const touched = {
    version: sql`${assignments.version} + 1`,
    updatedAt: sql`now()`,
    updatedBy: sql`app.current_user_id()`,
  };
  if (to === 'regular') {
    if (last)
      await tx
        .update(assignments)
        .set({ untilMonth: null, ...touched })
        .where(and(live, eq(assignments.untilMonth, dateOfMonth(last))));
    return;
  }
  await tx
    .update(assignments)
    .set({ endedOn: sql`(now() at time zone 'Asia/Bishkek')::date`, ...touched })
    .where(last ? and(live, gt(assignments.fromMonth, dateOfMonth(last))) : live);
  if (last)
    await tx
      .update(assignments)
      .set({ untilMonth: dateOfMonth(last), ...touched })
      .where(
        and(
          live,
          sql`(${assignments.untilMonth} is null or ${assignments.untilMonth} > ${dateOfMonth(last)}::date)`,
        ),
      );
}

/**
 * Ставка с месяца перевода в постоянные: на этот месяц ставка уже есть — она правится, вторая не добавляется; та же
 * ставка действует и так — журнал не меняется (прототип v222 `toRegularDo`). Возвращает, изменился ли журнал.
 */
async function saveRegularTariff(
  tx: Tx,
  cp: Subject,
  from: YearMonth,
  tariff: { amount: number; period: TariffPeriod; note: string },
): Promise<boolean> {
  const journal = await tx
    .select({
      id: contractorTariffs.id,
      amount: contractorTariffs.amount,
      period: contractorTariffs.period,
      validFrom: contractorTariffs.validFrom,
    })
    .from(contractorTariffs)
    .where(eq(contractorTariffs.contractorId, cp.id))
    .orderBy(asc(contractorTariffs.validFrom), asc(contractorTariffs.createdAt));
  const now = tariffAt(
    journal.map((x) => ({
      amount: x.amount,
      period: x.period as TariffPeriod,
      from: x.validFrom.slice(0, 7),
    })),
    from,
  );
  if (now?.amount === tariff.amount && now.period === tariff.period) return false;
  const same = journal.filter((x) => x.validFrom === dateOfMonth(from)).at(-1);
  if (same)
    await tx
      .update(contractorTariffs)
      .set({
        amount: tariff.amount,
        period: tariff.period,
        editedBy: sql`app.current_user_id()`,
        editedAt: sql`now()`,
        editReason: tariff.note,
        version: sql`${contractorTariffs.version} + 1`,
      })
      .where(eq(contractorTariffs.id, same.id));
  else
    await tx.insert(contractorTariffs).values({
      orgId: cp.orgId,
      contractorId: cp.id,
      amount: tariff.amount,
      period: tariff.period,
      validFrom: dateOfMonth(from),
      note: tariff.note,
      createdBy: sql`app.current_user_id()`,
    });
  return true;
}

/** Причина смены статуса контрагента в «Истории статусов». */
function statusReason(action: ServiceAction, to: ServiceState, texts: ServiceTexts): string | null {
  switch (action.kind) {
    case 'pause': {
      const base = action.resume
        ? fill(texts.pausedFromResume, {
            month: monthLabelGen(action.from),
            resume: monthLabelGen(action.resume),
          })
        : fill(texts.pausedFrom, { month: monthLabelGen(action.from) });
      return action.reason
        ? `${base}. ${fill(texts.pauseReason, { reason: action.reason })}`
        : base;
    }
    case 'resume':
      return fill(texts.resumedFrom, { month: monthLabelGen(action.from) });
    case 'rollback':
    case 'restore':
      return action.reason;
    case 'to_oneoff':
      return fill(texts.oneoffFrom, { month: monthLabelGen(action.from) });
    case 'to_regular':
      return to === 'paused'
        ? fill(texts.regularFrom, { month: monthLabelGen(action.from) })
        : null;
    case 'archive':
    case 'unarchive':
      return action.reason || null;
    default:
      return null;
  }
}

/**
 * Выполнить действие с обслуживанием контрагента в области `scope` (вне области — «не найден»):
 * `version` — версия, с которой открыто окно (устарела — «изменено другим пользователем»); у «В архив»
 * из списка — без версии. Правило отказало — `ServiceRefusedError`, архивного не меняет —
 * `ContractorArchivedError`, разовому нет приостановки — `ContractorOneOffError`. `bulk` — из окна
 * «Изменить параметры» у выбранных: в истории — пометка «массовое изменение» полем `bulk`.
 */
export async function changeService(
  tx: Tx,
  contractorId: string,
  action: ServiceAction,
  context: {
    today: IsoDate;
    scope: SQL | undefined;
    version: number | null;
    texts: ServiceTexts;
    bulk?: boolean;
  },
): Promise<ServiceEffect> {
  const { today, texts } = context;
  const month = today.slice(0, 7);
  const cp = await lockSubject(tx, contractorId, context.scope);
  if (context.version !== null && context.version !== cp.version) {
    throw new RecordChangedError('contractor', contractorId, cp.version);
  }
  const kindChange = action.kind === 'to_oneoff' || action.kind === 'to_regular';
  const past = changesPast(action, month);
  // Плата до смены вида или правки прошлого: сумма, начисленная задним числом, получит свой срок, а оплата не
  // останется без месяца.
  const fee = kindChange || past ? await feeSubject(tx, contractorId, undefined) : null;
  const next = plan(cp, action, month, kindChange && !!fee?.payments.length);
  // Закрытый месяц «Учёта»: приостановка, архив, возврат и новый ИНН — с первого открытого (прототип `mcMin('cp')`).
  const moved = changedMonths(cp.periods, next.periods, month);
  (await monthLock(tx)).assertFrom('cp', [...moved.added, ...moved.removed].sort()[0]);
  // Статус в базе (его сверяет с периодами задача по расписанию) — «было» в истории статусов.
  const before = cp.serviceStatus as ServiceState;
  const after = serviceState(next, month);

  await writeServicePeriods(tx, cp.orgId, contractorId, next.periods);
  await tx
    .update(contractors)
    .set({
      ...next.set,
      serviceStatus: after,
      version: sql`${contractors.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(eq(contractors.id, contractorId));
  const tariffSaved =
    action.kind === 'to_regular' && action.tariff
      ? await saveRegularTariff(tx, cp, action.from, action.tariff)
      : false;
  if (action.kind === 'to_regular')
    await applyKindToAssignments(tx, contractorId, 'regular', cp.periods);
  if (action.kind === 'to_oneoff')
    await applyKindToAssignments(tx, contractorId, 'oneoff', next.periods);
  if (fee) {
    const now = await feeSubject(tx, contractorId, undefined);
    await saveFeeLate(
      tx,
      contractorId,
      fee.subject.late ?? [],
      lateAfterChange(fee.subject, now!.subject, today),
    );
  }
  if (next.archived) await cancelPlanned(tx, contractorId, texts);
  if (after !== before) {
    await writeStatusChange(tx, {
      scale: 'service',
      entityId: contractorId,
      from: before,
      to: after,
      reason: statusReason(action, after, texts),
      rollback: action.kind === 'rollback',
    });
  }
  await writeHistory(tx, {
    entity: 'contractor',
    entityId: contractorId,
    action: 'update',
    contractorId,
    changes: [
      ...historyChanges(cp, next, action, before, after, tariffSaved),
      ...(context.bulk ? [{ field: 'bulk', to: true }] : []),
    ],
    reason: 'reason' in action ? action.reason || null : null,
  });

  const offMonths =
    (await feeOffMonthsOf(tx, [contractorId], { forReports: true })).get(contractorId) ?? [];
  // У разового отчёты заводят вручную: действия с обслуживанием их не меняют; перевод в разовые — меняет.
  const reportsEffect =
    next.oneOff && action.kind !== 'to_oneoff'
      ? { notRequired: 0, restored: 0 }
      : await applyToReports(
          tx,
          {
            id: contractorId,
            archived: next.archived,
            // Месяцы «Без обслуживания» остаются без отчётов и после возобновления (доработки 10.12.2026, блок 3).
            periods: periodsWithoutOff(next.periods, offMonths),
            ...(past ? { before: periodsWithoutOff(cp.periods, offMonths) } : {}),
          },
          { action, today, texts },
        );
  let created = 0;
  // У переведённого в разовые досоздаются отчёты последних месяцев обслуживания, которых ещё нет.
  if (!next.archived && (!next.oneOff || action.kind === 'to_oneoff')) {
    created += await createDueReports(tx, { today, contractorIds: [contractorId] });
    if (action.kind === 'rollback' && action.fill.length) {
      const fresh = await createMonthReports(tx, {
        contractorId,
        months: action.fill,
        today,
      });
      created += fresh;
    }
    // Возврат и возобновление прошлым месяцем: недостающие отчёты этих месяцев — и с прошедшим сроком (версия 223, П2).
    if (past) {
      const { added } = changedMonths(cp.periods, next.periods, month);
      created += await createMonthReports(tx, {
        contractorId,
        months: added.filter((m) => !offMonths.includes(m)),
        today,
      });
    }
  }
  const [{ open }] = (await tx
    .select({ open: sql<number>`count(*)::int` })
    .from(reports)
    .where(
      and(
        eq(reports.contractorId, contractorId),
        eq(reports.superseded, false),
        inArray(reports.status, [...OPEN_REPORT_STATUSES]),
      ),
    )) as [{ open: number }];
  return { ...reportsEffect, created, open };
}

/** «Что изменится» от действия с обслуживанием (версия 223, П2). */
export interface ServiceImpact {
  /** Начисления по месяцам, долг и аванс до и после. */
  fee: Omit<FeeImpact, 'after'>;
  reports: Pick<ServiceEffect, 'notRequired' | 'restored' | 'created'> & {
    /** Из вернувшихся и созданных — со сроком в прошлом. */
    overdue: number;
  };
  /** Сданные отчёты месяцев, которые перестанут обслуживаться: останутся сданными. */
  submitted: {
    id: string;
    type: string;
    period: (typeof reports.$inferSelect)['period'];
    periodStart: IsoDate;
    eventDate: IsoDate | null;
  }[];
}

/** Контрагент ушёл в архив: запланированные перемены отменяются сразу, с записью (версия 223, П5). */
async function cancelPlanned(tx: Tx, contractorId: string, texts: ServiceTexts): Promise<void> {
  const plans = await plannedChanges(tx, contractorId);
  if (!plans.length) return;
  const live = plans.filter((p) => p.status === 'waiting');
  const names = await infoNames(
    tx,
    live.map((p) => p.fields),
  );
  await setPlannedReports(tx, { appliedOf: contractorId }, { add: [], remove: [] });
  await decidePlanned(
    tx,
    live.map((p) => p.id),
    'cancelled',
  );
  for (const p of live) {
    await writeInfoNote(tx, contractorId, texts.planCancelled(plannedMonth(p), p.fields, names));
  }
}

/** Прерывает транзакцию пробы: всё записанное в ней отменяется. */
class ImpactReady extends Error {
  constructor(readonly impact: ServiceImpact) {
    super('service impact');
  }
}

/**
 * «Что изменится» до сохранения (версия 223, П2): выполняет то же `changeService` во вложенной транзакции и отменяет
 * её — окно не может разойтись с сохранением. Отказы правил — те же ошибки.
 */
export async function serviceImpact(
  tx: Tx,
  contractorId: string,
  action: ServiceAction,
  context: { today: IsoDate; scope: SQL | undefined; texts: ServiceTexts },
): Promise<ServiceImpact> {
  const month = context.today.slice(0, 7);
  const openOf = async (q: Tx) =>
    q
      .select({ id: reports.id, due: reports.dueDate })
      .from(reports)
      .where(
        and(
          eq(reports.contractorId, contractorId),
          eq(reports.superseded, false),
          inArray(reports.status, [...OPEN_REPORT_STATUSES]),
        ),
      );
  try {
    await tx.transaction(async (probe) => {
      const before = await feeSubject(probe, contractorId, context.scope);
      if (!before) throw new RecordNotFoundError('contractor', contractorId);
      const was = new Set((await openOf(probe)).map((x) => x.id));
      const effect = await changeService(probe, contractorId, action, {
        ...context,
        version: null,
      });
      const after = (await feeSubject(probe, contractorId, undefined))!;
      const { after: _after, ...fee } = feeImpactBetween(
        before.subject,
        { ...after.subject, late: before.subject.late },
        before.payments,
        context.today,
      );
      const overdue = (await openOf(probe)).filter((x) => !was.has(x.id) && x.due < context.today);
      const { removed } = changedMonths(before.subject.periods, after.subject.periods, month);
      const submitted = removed.length ? await submittedOf(probe, contractorId) : [];
      throw new ImpactReady({
        fee,
        reports: {
          notRequired: effect.notRequired,
          restored: effect.restored,
          created: effect.created,
          overdue: overdue.length,
        },
        submitted: submitted.filter((r) => {
          const last = periodEnd({
            period: r.period,
            start: r.periodStart,
            event: r.eventDate,
          }).slice(0, 7);
          return removed.some((m) => r.periodStart.slice(0, 7) <= m && m <= last);
        }),
      });
    });
  } catch (err) {
    if (err instanceof ImpactReady) return err.impact;
    throw err;
  }
  throw new Error('serviceImpact: проба не прервана');
}

/** Сданные отчёты контрагента (последние версии) по порядку периодов. */
async function submittedOf(tx: Tx, contractorId: string): Promise<ServiceImpact['submitted']> {
  return tx
    .select({
      id: reports.id,
      type: reportTypes.shortName,
      period: reports.period,
      periodStart: reports.periodStart,
      eventDate: reports.eventDate,
    })
    .from(reports)
    .innerJoin(reportTypes, eq(reportTypes.code, reports.reportTypeCode))
    .where(
      and(
        eq(reports.contractorId, contractorId),
        eq(reports.superseded, false),
        // У закрытого владельцем («Закрыть прошлые отчёты») даты сдачи нет.
        or(isNotNull(reports.submittedOn), isNotNull(reports.closedAt)),
      ),
    )
    .orderBy(reports.periodStart, reportTypes.shortName);
}

/** Отчёт глазами правил обслуживания (`ServiceReport` домена). */
const serviceReport = (r: ServiceReportRow) => ({
  month: r.periodStart.slice(0, 7),
  last: periodEnd({ period: r.period, start: r.periodStart, event: r.eventDate }).slice(0, 7),
  due: r.dueDate,
  status: OPEN_REPORT_STATUSES.has(r.status)
    ? ('open' as const)
    : r.status === 'not_required'
      ? ('not_required' as const)
      : ('other' as const),
  submitted: r.submittedOn !== null,
  assigned: r.assigned,
  byService: r.byService,
});

/** «Что изменится» в окне «Перевести в разовые» для одного месяца. */
export interface ToOneoffImpact {
  from: YearMonth;
  /** Отчётов «К сдаче» за месяцы обслуживания останется. */
  left: number;
  /** Отчётов за следующие периоды станет «Не требуется». */
  notRequired: number;
  /** Обслуженных месяцев не остаётся, а оплата за обслуживание есть: перевести с этого месяца нельзя. */
  blocked: boolean;
}

/**
 * «Что изменится», если перевести в разовые с идущего и со следующего месяца (прототип v222 `onceImpact`): тем же
 * правилом, что применит `changeService`, без записи. null — нет такого, вне области, в архиве или уже разовый.
 */
export async function toOneoffImpact(
  tx: Tx,
  id: string,
  options: { today: IsoDate; scope: SQL | undefined },
): Promise<{ options: ToOneoffImpact[]; debt: number } | null> {
  const fee = await feeSubject(tx, id, options.scope);
  if (!fee || fee.subject.archived || fee.subject.oneOff) return null;
  const month = options.today.slice(0, 7);
  const [rows, off] = await Promise.all([
    lockServiceReports(tx, id, false),
    feeOffMonthsOf(tx, [id], { forReports: true }),
  ]);
  const open = rows.map(serviceReport).filter((r) => r.status === 'open');
  const paid = fee.payments.length > 0;
  return {
    options: [addMonths(month, 1), month].map((from) => {
      const next = toOneoffPeriods(fee.subject.periods, from, month, paid);
      const periods = periodsWithoutOff(next.ok ? next.periods : [], off.get(id) ?? []);
      const notRequired = open.filter(
        (r) =>
          reportAfterServiceChange(r, { archived: false, periods }, options.today) ===
          'not_required',
      ).length;
      return { from, left: open.length - notRequired, notRequired, blocked: !next.ok };
    }),
    debt: contractorFees(fee.subject, fee.payments, options.today).debt,
  };
}

/** Что пишется в историю контрагента: периоды словами, статус и поля перевода в постоянное. */
function historyChanges(
  cp: Subject,
  next: ReturnType<typeof plan>,
  action: ServiceAction,
  before: ServiceState,
  after: ServiceState,
  tariffSaved: boolean,
): HistoryChange[] {
  const out: HistoryChange[] = [];
  const was = periodsText(cp.periods);
  const now = periodsText(next.periods);
  if (was !== now) out.push({ field: 'servicePeriods', from: was || null, to: now || null });
  if (before !== after) out.push({ field: 'serviceStatus', from: before, to: after });
  if (action.kind === 'pause') {
    out.push({ field: 'pause', to: { from: action.from, resume: action.resume } });
  }
  if (action.kind === 'rollback' && action.fill.length) {
    out.push({ field: 'serviceFill', to: [...action.fill] });
  }
  for (const [field, value] of Object.entries(next.set)) {
    const from = (cp as Record<string, unknown>)[field] ?? null;
    if (JSON.stringify(from) === JSON.stringify(value ?? null)) continue;
    out.push({ field, from: from as HistoryValue, to: (value ?? null) as HistoryValue });
  }
  if (action.kind === 'to_oneoff') out.push({ field: 'oneoffFrom', to: action.from });
  if (action.kind === 'to_regular' && action.tariff && tariffSaved) {
    out.push({
      field: 'tariff',
      to: {
        amount: action.tariff.amount,
        period: action.tariff.period,
        validFrom: `${action.from}-01`,
      },
    });
  }
  // «Отменить приостановку» — запись «Приостановка отменена» (ТЗ: «в истории остаётся запись»).
  if (action.kind === 'cancel_pause') out.push({ field: 'pauseCancelled', to: true });
  return out;
}

/** Сколько контрагентов сменили статус при сверке статусов с периодами. */
export interface ServiceSyncResult {
  paused: number;
  resumed: number;
}

/**
 * Статус обслуживания по периодам в идущем месяце (задача по расписанию): наступил месяц
 * запланированной приостановки или возобновления — статус меняется системой с записью «Истории
 * статусов» (причина приостановки — та, что ввели в окне). Архивные и разовые не меняются; повтор
 * ничего не меняет. С `ids` — только эти контрагенты: сразу после правки, которая сдвинула период
 * (исправление даты начала обслуживания).
 */
export async function syncServiceStatuses(
  tx: Tx,
  options: {
    today: IsoDate;
    texts: Pick<ServiceTexts, 'pausedFrom' | 'pausedFromResume' | 'pauseReason' | 'resumedFrom'>;
    ids?: readonly string[];
  },
): Promise<ServiceSyncResult> {
  const month = options.today.slice(0, 7);
  const rows = await tx
    .select({
      id: contractors.id,
      status: contractors.serviceStatus,
      version: contractors.version,
    })
    .from(contractors)
    .where(
      and(
        ne(contractors.serviceStatus, 'archived'),
        eq(contractors.kind, 'regular'),
        options.ids ? inArray(contractors.id, [...options.ids]) : undefined,
      ),
    );
  const periods = await servicePeriodsOf(
    tx,
    rows.map((r) => r.id),
  );
  const result: ServiceSyncResult = { paused: 0, resumed: 0 };
  for (const r of rows) {
    const ps = periods.get(r.id)!;
    const now: ServiceState = inService(ps, month) ? 'active' : 'paused';
    if (now === r.status) continue;
    // Только у тех, кого не изменили одновременно: действие с обслуживанием меняет версию, и периоды,
    // прочитанные задачей, были бы устаревшими (следующий запуск сверит по свежим).
    const changed = await tx
      .update(contractors)
      .set({
        serviceStatus: now,
        version: sql`${contractors.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(contractors.id, r.id), eq(contractors.version, r.version)))
      .returning({ id: contractors.id });
    if (changed.length === 0) continue;
    let reason: string;
    if (now === 'paused') {
      const ended = ps.filter((p) => p.to !== null && p.to < month).at(-1);
      const start = ended ? addMonths(ended.to!, 1) : month;
      const next = ps.find((p) => p.from > month);
      reason = next
        ? fill(options.texts.pausedFromResume, {
            month: monthLabelGen(start),
            resume: monthLabelGen(next.from),
          })
        : fill(options.texts.pausedFrom, { month: monthLabelGen(start) });
      if (ended?.pauseReason) {
        reason += `. ${fill(options.texts.pauseReason, { reason: ended.pauseReason })}`;
      }
      result.paused++;
    } else {
      reason = fill(options.texts.resumedFrom, { month: monthLabelGen(month) });
      result.resumed++;
    }
    await writeStatusChange(tx, {
      scale: 'service',
      entityId: r.id,
      from: r.status,
      to: now,
      reason,
    });
  }
  return result;
}

/** Обслуживание контрагента для карточки: статус, периоды, версия и «История статусов» шкалы. */
export interface ContractorServiceRecord {
  id: string;
  kind: 'regular' | 'oneoff';
  status: ServiceState;
  periods: ServicePeriod[];
  /** Месяцы «Без обслуживания» по порядку (доработки 10.12.2026, блок 3; прототип v202 `periodsText`). */
  offMonths: YearMonth[];
  version: number;
  history: StatusHistoryItem[];
}

/** Обслуживание контрагента в области `scope`; null — нет или вне области. */
export async function getContractorService(
  tx: Tx,
  id: string,
  scope: SQL | undefined,
): Promise<ContractorServiceRecord | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const [row] = await tx
    .select({
      id: contractors.id,
      kind: contractors.kind,
      status: contractors.serviceStatus,
      version: contractors.version,
    })
    .from(contractors)
    .where(and(eq(contractors.id, id), scope));
  if (!row) return null;
  const [periods, history, off] = await Promise.all([
    servicePeriodsOf(tx, [id]),
    readStatusHistory(tx, 'service', id),
    feeOffMonthsOf(tx, [id]),
  ]);
  return {
    ...row,
    status: row.status as ServiceState,
    periods: periods.get(id)!.map(({ from, to }) => ({ from, to })),
    offMonths: off.get(id) ?? [],
    history,
  };
}
