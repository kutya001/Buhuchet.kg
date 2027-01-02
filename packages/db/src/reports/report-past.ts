import {
  OPEN_REPORT_STATUSES,
  PAST_REPORTS_MAX,
  pastReportPlan,
  paymentStatus,
  reportMonth,
  scheduleDues,
  TERM_PERIOD,
  type HistoryChange,
  type IsoDate,
  type ReportRowPeriod,
  type YearMonth,
} from '@buhuchet/domain';
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import { writeHistory, type HistoryEntry } from '../history';
import { monthLock } from '../mgmt/closing/month-lock';
import { syncPaymentState } from '../money/money-tax';
import { contractors, reports, reportTypes } from '../schema';
import { writeStatusChange, type StatusChange } from '../status';
import { titleWithPlace } from './place-title';
import { calendarOf } from './reports';
import { receivedForMany } from './report-submit';

/*
 * «Закрыть прошлые отчёты» (версия 229, правила Р1–Р5; прототип modules/report-past.js): владелец одним действием
 * отмечает просроченные отчёты сданными и оплаченными — без суммы, оплаты, файла и подтверждения — и может это
 * отменить. Кто владелец, проверяет API. Операций с деньгами действие не создаёт: «Оплачено» без операции —
 * `closed_paid` (триггер `reports_closed_paid`), принятые под отчёт деньги остаются свободным остатком
 * контрагента. Отчёты месяца, закрытого в «Учёте», не меняются.
 */

const codes = sql.raw([...OPEN_REPORT_STATUSES].map((s) => `'${s}'`).join(', '));

/**
 * Отчёт, который можно закрыть (`pastReportPlan` домена, условием запроса с контрагентом): у вида с оплатой
 * долями — последняя доля по календарным дням, без переноса с выходного; точно проверяет правило домена.
 */
export function pastCandidate(today: IsoDate, taxpay: boolean): SQL {
  const now = sql.raw(`'${today}'::date`);
  const lastPart = sql`(select make_date(extract(year from ${reports.periodStart})::int, (pt.pay_schedule -> -1 ->> 0)::int, 1) + ((pt.pay_schedule -> -1 ->> 1)::int - 1) from ${reportTypes} pt where pt.code = ${reports.reportTypeCode} and jsonb_typeof(pt.pay_schedule) = 'array' and jsonb_array_length(pt.pay_schedule) > 0)`;
  const pay = taxpay
    ? sql`(${reports.act} <> 'sub' and not ${reports.closedPay} and (${reports.amount} is null or ${reports.paid} < ${reports.amount}) and coalesce(${lastPart}, ${reports.payDue}, ${reports.dueDate}) < ${now})`
    : sql`false`;
  return sql`(not ${reports.superseded} and ${reports.status} <> 'not_required' and ${contractors.serviceStatus} <> 'archived' and ((${reports.act} <> 'pay' and ${reports.status} in (${codes}) and ${reports.dueDate} < ${now}) or ${pay}))`;
}

/** Отчёт окна: контрагент, вид, период и что с ним станет (у закрытого — когда закрыт). */
export interface PastReportRow {
  id: string;
  version: number;
  contractor: { id: string; name: string; inn: string };
  type: string;
  period: ReportRowPeriod;
  periodStart: IsoDate;
  termDays: number | null;
  eventDate: IsoDate | null;
  /** Месяц отчёта — конец его периода (прототип `rmYm`). */
  month: YearMonth;
  due: IsoDate;
  /** Срок в строке: у вида «Уплата» — срок оплаты. */
  shownDue: IsoDate;
  submit: boolean;
  pay: boolean;
  /** Под отчёт приняты деньги контрагента: они останутся его свободным остатком. */
  received: boolean;
  closedAt: Date | null;
}

export interface PastReports {
  close: PastReportRow[];
  undo: PastReportRow[];
  /** Сколько не показано: месяц срока закрыт в «Учёте». */
  closeShut: number;
  undoShut: number;
  /** Сколько не поместилось в окно (`PAST_REPORTS_MAX`): появятся, когда показанные закроют. */
  closeRest: number;
  undoRest: number;
}

type Picked = { r: typeof reports.$inferSelect; archived: boolean; schedule: unknown };

const COLUMNS = {
  r: reports,
  archived: sql<boolean>`${contractors.serviceStatus} = 'archived'`,
  schedule: reportTypes.paySchedule,
};

/** Правило домена для строк базы: что закрыть у каждого. */
async function planner(tx: Tx, today: IsoDate, taxpay: boolean) {
  const calendar = await calendarOf(tx);
  return ({ r, archived, schedule }: Picked) => {
    const base = r.payDue ?? r.dueDate;
    const dues = scheduleDues(
      schedule as readonly (readonly [number, number])[] | null,
      Number(r.periodStart.slice(0, 4)),
      base,
      calendar,
    );
    return pastReportPlan(
      {
        ...r,
        archived,
        lastPayDue: dues.at(-1) ?? base,
        amount: r.amount === null ? null : Number(r.amount),
        paid: Number(r.paid),
      },
      today,
      taxpay,
    );
  };
}

/** Что показать в окне: просроченные отчёты организации и уже закрытые владельцем. */
export async function pastReports(
  tx: Tx,
  o: { today: IsoDate; taxpay: boolean; scope: SQL | undefined },
): Promise<PastReports> {
  const load = (where: SQL) =>
    tx
      .select({
        ...COLUMNS,
        name: contractors.name,
        inn: contractors.inn,
        type: titleWithPlace(reportTypes.shortName),
      })
      .from(reports)
      .innerJoin(contractors, eq(contractors.id, reports.contractorId))
      .innerJoin(reportTypes, eq(reportTypes.code, reports.reportTypeCode))
      .where(and(where, o.scope))
      .orderBy(asc(contractors.name), asc(reports.dueDate), asc(reports.id));
  const open = await load(pastCandidate(o.today, o.taxpay));
  const closed = await load(sql`${reports.closedAt} is not null and not ${reports.superseded}`);
  const planOf = await planner(tx, o.today, o.taxpay);
  const lock = await monthLock(tx);
  const planned = open.flatMap((x) => {
    const plan = planOf(x);
    return plan ? [{ x, plan }] : [];
  });
  const freeAll = planned.filter(({ x }) => !lock.reportShut(x.r));
  const doneAll = closed.filter((x) => !lock.reportShut(x.r));
  const free = freeAll.slice(0, PAST_REPORTS_MAX);
  const done = doneAll.slice(0, PAST_REPORTS_MAX);
  const recv = await receivedForMany(
    tx,
    free.filter(({ plan }) => plan.pay).map(({ x }) => x.r.id),
  );
  const row = (
    { r, name, inn, type }: (typeof open)[number],
    plan: { submit: boolean; pay: boolean },
  ): PastReportRow => ({
    id: r.id,
    version: r.version,
    contractor: { id: r.contractorId, name, inn },
    type,
    period: r.period,
    periodStart: r.periodStart,
    termDays: r.termDays,
    eventDate: r.eventDate,
    month: reportMonth(r),
    due: r.dueDate,
    shownDue: r.act === 'pay' ? (r.payDue ?? r.dueDate) : r.dueDate,
    ...plan,
    received: (recv.get(r.id) ?? 0) > Number(r.paid),
    closedAt: r.closedAt,
  });
  return {
    close: free.map(({ x, plan }) => row(x, plan)),
    undo: done.map((x) => row(x, { submit: x.r.closedSubmit, pay: x.r.closedPay })),
    closeShut: planned.length - freeAll.length,
    undoShut: closed.length - doneAll.length,
    closeRest: freeAll.length - free.length,
    undoRest: doneAll.length - done.length,
  };
}

/** Итог: сколько отчётов закрыто (возвращено) и сколько пропущено — изменены, уже закрыты, закрыт месяц. */
export interface PastReportsResult {
  done: number;
  skipped: number;
}

export interface PastReportsContext {
  today: IsoDate;
  taxpay: boolean;
  /** «Статус «В работе»» учётной политики: выключен — отмена возвращает «К сдаче». */
  inWork: boolean;
  scope: SQL | undefined;
}

/** Отчёты действия под блокировкой, по номеру; изменённые после показа окна и закрытого месяца — пропуск. */
async function lockPast(
  tx: Tx,
  items: readonly { id: string; version: number }[],
  scope: SQL | undefined,
): Promise<Picked[]> {
  if (!items.length) return [];
  const seen = new Map(items.map((x) => [x.id, x.version]));
  const rows = await tx
    .select(COLUMNS)
    .from(reports)
    .innerJoin(contractors, eq(contractors.id, reports.contractorId))
    .innerJoin(reportTypes, eq(reportTypes.code, reports.reportTypeCode))
    .where(and(inArray(reports.id, [...seen.keys()]), scope))
    .orderBy(asc(reports.id))
    .for('update', { of: reports });
  const lock = await monthLock(tx);
  return rows.filter(({ r }) => r.version === seen.get(r.id) && !lock.reportShut(r));
}

const bump = {
  version: sql`${reports.version} + 1`,
  updatedAt: sql`now()`,
  updatedBy: sql`app.current_user_id()`,
};

/** Срок оплаты у графика долями, статус «Уплаты» и следующая строка «По сроку в днях» считаются сами. */
const needsSync = ({ r, schedule }: Picked) =>
  r.act === 'pay' || r.period === TERM_PERIOD || (Array.isArray(schedule) && schedule.length > 1);

const payStatusOf = (r: Picked['r'], paid = Number(r.paid), closedPay = r.closedPay) =>
  paymentStatus({
    act: r.act,
    status: r.status,
    sum: r.amount === null ? null : Number(r.amount),
    paid,
    closedPay,
  });

/** Записать историю пачками: в одном действии до `PAST_REPORTS_STEP` отчётов. */
async function writeAll(tx: Tx, statuses: StatusChange[], history: HistoryEntry[]): Promise<void> {
  for (let i = 0; i < statuses.length; i += 500)
    await writeStatusChange(tx, ...statuses.slice(i, i + 500));
  for (let i = 0; i < history.length; i += 500)
    await writeHistory(tx, ...history.slice(i, i + 500));
}

/** «Закрыть» (Р2, Р3; прототип `rpClose`): что закрыть, решается заново под блокировкой. */
export async function closePastReports(
  tx: Tx,
  items: readonly { id: string; version: number }[],
  why: string,
  ctx: PastReportsContext,
): Promise<PastReportsResult> {
  const planOf = await planner(tx, ctx.today, ctx.taxpay);
  const work = (await lockPast(tx, items, ctx.scope)).flatMap((x) => {
    const plan = planOf(x);
    return plan ? [{ ...x, plan }] : [];
  });
  const mark = {
    closedAt: sql`now()`,
    closedBy: sql`app.current_user_id()`,
    closedWhy: why,
    ...bump,
  };
  const submit = {
    closedSubmit: true,
    closedFrom: sql`${reports.status}`,
    status: 'submitted' as const,
    submittedOn: null,
    submittedAt: sql`now()`,
    submittedBy: sql`app.current_user_id()`,
    confirmedAt: sql`now()`,
    confirmedBy: sql`app.current_user_id()`,
    confirmNote: '',
  };
  for (const [sub, pay] of [
    [true, true],
    [true, false],
    [false, true],
  ]) {
    const ids = work
      .filter(({ plan }) => plan.submit === sub && plan.pay === pay)
      .map(({ r }) => r.id);
    if (!ids.length) continue;
    await tx
      .update(reports)
      .set({ ...mark, ...(sub ? submit : {}), ...(pay ? { closedPay: true } : {}) })
      .where(inArray(reports.id, ids));
  }
  await writeAll(
    tx,
    work
      .filter(({ plan }) => plan.submit)
      .map(({ r }) => ({
        scale: 'report',
        entityId: r.id,
        from: r.status,
        to: 'submitted',
        reason: why,
      })),
    work.map(({ r, plan }) => ({
      entity: 'report',
      entityId: r.id,
      action: 'update',
      changes: [
        ...(plan.submit ? [{ field: 'closeSubmit', from: r.status, to: 'submitted' }] : []),
        ...(plan.pay ? [{ field: 'closePay', from: payStatusOf(r), to: 'paid' }] : []),
      ],
      reason: why,
      contractorId: r.contractorId,
    })),
  );
  for (const x of work) if (x.plan.pay && needsSync(x)) await syncPaymentState(tx, x.r.id);
  return { done: work.length, skipped: items.length - work.length };
}

/**
 * «Отменить закрытие» (Р4; прототип `rpUndo`): статус сдачи — каким был, без даты и подтверждения; из «Оплачено»
 * уходит только часть без операции. Отчёт, сданный после закрытия обычным путём, остаётся сданным.
 */
export async function undoPastReports(
  tx: Tx,
  items: readonly { id: string; version: number }[],
  why: string,
  ctx: PastReportsContext,
): Promise<PastReportsResult> {
  const work = (await lockPast(tx, items, ctx.scope))
    .filter(({ r }) => r.closedAt !== null && !r.superseded)
    .map((x) => {
      const was = x.r.closedFrom ?? 'todo';
      const back = was === 'in_progress' && !ctx.inWork ? 'todo' : was;
      return { ...x, back: x.r.closedSubmit && x.r.status === 'submitted' ? back : null };
    });
  const clear = {
    closedAt: null,
    closedBy: null,
    closedWhy: '',
    closedSubmit: false,
    closedPay: false,
    closedFrom: null,
    paid: sql`case when ${reports.closedPay} then ${reports.paid} - ${reports.closedPaid} else ${reports.paid} end`,
    closedPaid: sql`case when ${reports.closedPay} then 0 else ${reports.closedPaid} end`,
    ...bump,
  };
  for (const back of new Set(work.map((x) => x.back))) {
    await tx
      .update(reports)
      .set({
        ...clear,
        ...(back && {
          status: back,
          submittedOn: null,
          submittedAt: null,
          submittedBy: null,
          confirmedAt: null,
          confirmedBy: null,
          confirmNote: '',
        }),
      })
      .where(
        inArray(
          reports.id,
          work.filter((x) => x.back === back).map((x) => x.r.id),
        ),
      );
  }
  await writeAll(
    tx,
    work.flatMap(({ r, back }) =>
      back
        ? [
            {
              scale: 'report' as const,
              entityId: r.id,
              from: 'submitted',
              to: back,
              rollback: true,
              reason: why,
            },
          ]
        : [],
    ),
    work.map(({ r, back }) => {
      const changes: HistoryChange[] = [];
      if (back) changes.push({ field: 'closeUndoSubmit', from: 'submitted', to: back });
      if (r.closedPay) {
        const to = payStatusOf(r, Number(r.paid) - Number(r.closedPaid), false);
        changes.push({ field: 'closeUndoPay', from: 'paid', to });
      }
      return {
        entity: 'report',
        entityId: r.id,
        action: 'update',
        changes,
        reason: why,
        contractorId: r.contractorId,
      };
    }),
  );
  for (const x of work) if (x.r.closedPay && needsSync(x)) await syncPaymentState(tx, x.r.id);
  return { done: work.length, skipped: items.length - work.length };
}
