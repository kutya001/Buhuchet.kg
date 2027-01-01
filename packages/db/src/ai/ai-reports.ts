import {
  OPEN_REPORT_STATUSES,
  REPORT_STATUSES,
  type HistoryChange,
  type IsoDate,
  type ReportStatus,
  type Tyiyn,
} from '@buhuchet/domain';
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import { writeHistory } from '../history';
import { monthLock } from '../mgmt/closing/month-lock';
import { ReportRefusedError } from '../reports/report-submit';
import { lockReport, ReportChangedError, ReportStateError } from '../reports/reports';
import {
  contractorPlaces,
  contractors,
  employees,
  reportDueChanges,
  reports,
  reportTypes,
  taxOffices,
} from '../schema';
import { writeStatusChange } from '../status';

/*
 * Отчёты в действиях ИИ (доработки 25.12.2026, П14–П16): найти отчёт по контрагенту и вернуть то, что изменил
 * ИИ. Сами изменения пишут функции экрана (`setReportStep`, `submitReport`, `changeReportDue`…).
 */

type ReportRecord = typeof reports.$inferSelect;

/** Отчёт, который назвал ИИ, с тем, что нужно строке «Было / Станет». */
export interface AiReport {
  record: ReportRecord;
  typeName: string;
  typeShort: string;
  contractor: { id: string; name: string; archived: boolean };
  /** Район места учёта: без него два отчёта одного вида и месяца не различить. */
  place: string | null;
  responsible: string | null;
  amount: Tyiyn | null;
}

/** Отчёты по номерам или действующие версии отчётов контрагентов в нужных статусах; область — `scope`. */
export async function aiFindReports(
  tx: Tx,
  where:
    | { ids: readonly string[] }
    | { contractorIds: readonly string[]; statuses: readonly ReportStatus[] },
  scope: SQL | undefined,
): Promise<AiReport[]> {
  const ids = 'ids' in where ? where.ids : where.contractorIds;
  if (!ids.length) return [];
  const rows = await tx
    .select({
      record: reports,
      typeName: reportTypes.name,
      typeShort: reportTypes.shortName,
      contractor: {
        id: contractors.id,
        name: contractors.name,
        archived: sql<boolean>`${contractors.serviceStatus} = 'archived'`,
      },
      place: sql<
        string | null
      >`case when ${contractorPlaces.id} is null then null else coalesce(nullif(${taxOffices.shortName}, ''), ${taxOffices.name}) end`,
      responsible: employees.shortName,
    })
    .from(reports)
    .innerJoin(contractors, eq(contractors.id, reports.contractorId))
    .innerJoin(reportTypes, eq(reportTypes.code, reports.reportTypeCode))
    .leftJoin(contractorPlaces, eq(contractorPlaces.id, reports.placeId))
    .leftJoin(taxOffices, eq(taxOffices.code, contractorPlaces.taxOfficeCode))
    .leftJoin(employees, eq(employees.id, reports.responsibleEmployeeId))
    .where(
      and(
        'ids' in where
          ? inArray(reports.id, [...ids])
          : and(
              inArray(reports.contractorId, [...ids]),
              inArray(reports.status, [...where.statuses]),
              eq(reports.superseded, false),
            ),
        scope,
      ),
    )
    .orderBy(asc(reports.dueDate), asc(reports.id));
  return rows.map((r) => ({
    ...r,
    amount: r.record.amount === null ? null : Number(r.record.amount),
  }));
}

/** Статус со сдачей и подтверждением: что вернёт «Отменить изменение». Моменты — строками, как в jsonb. */
export interface ReportStatusValues extends Record<string, unknown> {
  status: ReportStatus;
  submittedOn: IsoDate | null;
  submittedAt: string | null;
  submittedBy: string | null;
  confirmedAt: string | null;
  confirmedBy: string | null;
  confirmNote: string;
}

export const reportStatusValues = (r: ReportRecord): ReportStatusValues => ({
  status: r.status,
  submittedOn: r.submittedOn,
  submittedAt: r.submittedAt?.toISOString() ?? null,
  submittedBy: r.submittedBy,
  confirmedAt: r.confirmedAt?.toISOString() ?? null,
  confirmedBy: r.confirmedBy,
  confirmNote: r.confirmNote,
});

/** Срок и ответственный отчёта: что вернёт «Отменить изменение». */
export interface ReportFieldValues extends Record<string, unknown> {
  dueDate?: IsoDate;
  payDue?: IsoDate | null;
  dueManual?: boolean;
  responsibleEmployeeId?: string | null;
}

/** Поля, которые человек видит в истории; остальные возвращаются молча вместе с ними. */
const SHOWN = ['dueDate', 'payDue', 'responsibleEmployeeId'] as const;

export const reportFieldValues = <K extends keyof ReportFieldValues & string>(
  r: ReportRecord,
  keys: readonly K[],
): ReportFieldValues => Object.fromEntries(keys.map((k) => [k, r[k as keyof ReportRecord]]));

const bump = () => ({
  version: sql`${reports.version} + 1`,
  updatedAt: sql`now()`,
  updatedBy: sql`app.current_user_id()`,
});

const same = (now: Record<string, unknown>, was: Record<string, unknown>) =>
  Object.keys(was).every((k) => (now[k] ?? null) === (was[k] ?? null));

/** Отчёт под блокировкой: действующая версия, и в нём всё ещё то, что записал ИИ. */
async function lockUndone(
  tx: Tx,
  id: string,
  written: Record<string, unknown>,
  now: (r: ReportRecord) => Record<string, unknown>,
  scope: SQL | undefined,
): Promise<ReportRecord> {
  const r = await lockReport(tx, id, scope);
  if (r.superseded) throw new ReportStateError(id, 'superseded');
  if (!same(now(r), written)) throw new ReportChangedError(id, r.version);
  return r;
}

const date = (s: string | null) => (s === null ? null : new Date(s));

/**
 * Вернуть статус, который был до изменения ИИ: вместе с датой сдачи и подтверждением, файлы остаются. В «Истории
 * статусов» — откат с причиной. «В работе» с тех пор выключили в учётной политике — возвращается «К сдаче».
 */
export async function restoreReportStatus(
  tx: Tx,
  id: string,
  undo: { from: ReportStatusValues; to: ReportStatusValues },
  ctx: { scope: SQL | undefined; inWork: boolean; reason: string },
): Promise<void> {
  const r = await lockUndone(tx, id, undo.to, reportStatusValues, ctx.scope);
  (await monthLock(tx)).assertReport(r);
  const { from } = undo;
  if (!REPORT_STATUSES.includes(from.status))
    throw new ReportRefusedError(id, 'report_step_invalid');
  const status = from.status === 'in_progress' && !ctx.inWork ? 'todo' : from.status;
  await tx
    .update(reports)
    .set({
      ...from,
      status,
      submittedAt: date(from.submittedAt),
      confirmedAt: date(from.confirmedAt),
      ...bump(),
    })
    .where(eq(reports.id, id));
  await writeStatusChange(tx, {
    scale: 'report',
    entityId: id,
    from: r.status,
    to: status,
    rollback: true,
    reason: ctx.reason,
  });
}

/** Вернуть срок или ответственного, которые были до изменения ИИ; отметку в историю ставит транзакция отмены. */
export async function restoreReportFields(
  tx: Tx,
  id: string,
  undo: { from: ReportFieldValues; to: ReportFieldValues },
  scope: SQL | undefined,
): Promise<void> {
  const keys = Object.keys(undo.to) as (keyof ReportFieldValues & string)[];
  const r = await lockUndone(tx, id, undo.to, (x) => reportFieldValues(x, keys), scope);
  const { from } = undo;
  if (from.dueDate !== undefined) {
    const lock = await monthLock(tx);
    lock.assertReport(r);
    lock.assert('rep', from.dueDate);
  }
  if (from.dueDate !== undefined && !OPEN_REPORT_STATUSES.has(r.status)) {
    throw new ReportStateError(id, 'not_open');
  }
  await tx
    .update(reports)
    .set({ ...from, ...bump() })
    .where(eq(reports.id, id));
  if (from.dueDate !== undefined) {
    // Причина в «Изменениях срока» обязательна: остаётся та, с которой срок меняли.
    const [last] = await tx
      .select({ code: reportDueChanges.reasonCode })
      .from(reportDueChanges)
      .where(eq(reportDueChanges.reportId, id))
      .orderBy(desc(reportDueChanges.createdAt))
      .limit(1);
    if (last) {
      await tx.insert(reportDueChanges).values({
        reportId: id,
        fromDue: r.dueDate,
        toDue: from.dueDate,
        reasonCode: last.code,
      });
    }
  }
  const now = reportFieldValues(r, keys);
  await writeHistory(tx, {
    entity: 'report',
    entityId: id,
    action: 'update',
    changes: SHOWN.filter((k) => k in from && from[k] !== now[k]).map((k): HistoryChange => ({
      field: k,
      from: now[k] ?? null,
      to: from[k] ?? null,
    })),
    contractorId: r.contractorId,
  });
}
