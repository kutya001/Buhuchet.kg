import {
  addMonths,
  closingBroken,
  closingBrokenShown,
  closingConditions,
  closingDiff,
  closingLater,
  closingMovedDue,
  closingProgress,
  closingWorkMonth,
  lastDayOf,
  MONTH_SECTIONS,
  RecordChangedError,
  RecordNotFoundError,
  type ClosingBroken,
  type ClosingCondition,
  type IsoDate,
  type MonthAccess,
  type MonthClosingEventKind,
  type MonthClosingStatus,
  type MonthSection,
  type MonthTotals,
  type TaskTerm,
  type YearMonth,
} from '@buhuchet/domain';
import { and, asc, eq, inArray, lte, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../../client';
import type { ListTexts } from '../../list';
import { updateWithHistory, writeHistory } from '../../history';
import { employees, monthClosingEvents, monthClosings, tasks } from '../../schema';
import { lockClosing, monthLock, readClosedMonths } from './month-lock';
import { monthStats, type MonthFeatures, type MonthStats } from './month-stats';
import { accountingSince, monthChecks } from './sources';

/*
 * Документ «Закрытие месяца» (правила v229 Н1–Н10, О1–О5; прототип modules/mgmt-close.js). Право `maClose` и «только
 * владелец» проверяет API; здесь — состояние документа, условия и запись под блокировкой закрытия (`lockClosing`).
 */

export const CLOSING_REFUSALS = {
  closing_not_ready: 'Сначала выполните условия закрытия',
  closing_already: 'Месяц уже закрыт',
  closing_not_closed: 'Месяц не закрыт',
  closing_not_draft: 'Удалить можно только черновик',
  closing_later:
    'Сначала откройте следующий закрытый месяц: целиком месяцы открываются с последнего',
  closing_section_broken: 'Сначала закончите раздел',
  closing_nothing: 'Итоги не изменились',
  closing_move_date: 'Срок раньше, чем можно',
  closing_move_none: 'Отметьте хотя бы одну задачу',
} as const;
export type ClosingRefusal = keyof typeof CLOSING_REFUSALS;

export class ClosingRefusedError extends Error {
  constructor(
    readonly code: ClosingRefusal,
    readonly status: 400 | 409 = 409,
    readonly details?: Record<string, unknown>,
  ) {
    super(CLOSING_REFUSALS[code]);
    this.name = 'ClosingRefusedError';
  }
}

export interface ClosingContext {
  today: IsoDate;
  features: MonthFeatures;
  t: ListTexts;
}

export interface ClosingRecord {
  id: string;
  /** «Закрытие № n»: номер по порядку месяцев. */
  number: number;
  month: YearMonth;
  status: MonthClosingStatus;
  closedAt: Date | null;
  closedBy: string | null;
  access: MonthAccess;
  /** Кто открыл каждый раздел: краткое ФИО. */
  accessBy: Record<string, string>;
  totals: MonthTotals | null;
  movedTaskIds: string[];
  version: number;
  createdAt: Date;
  createdBy: string | null;
  /** Причина последнего открытия месяца или раздела. */
  lastReason: string;
  events: number;
}

const who = (column: 'closed_by' | 'created_by') =>
  sql<
    string | null
  >`(select e.short_name from employees e where e.user_id = month_closings.${sql.raw(column)} and e.org_id = month_closings.org_id limit 1)`;

/** Все документы закрытия, по месяцам. */
export async function listClosings(tx: Tx): Promise<ClosingRecord[]> {
  const rows = await tx
    .select({
      id: monthClosings.id,
      month: sql<string>`to_char(${monthClosings.month}, 'YYYY-MM')`,
      status: monthClosings.status,
      closedAt: monthClosings.closedAt,
      closedBy: who('closed_by'),
      access: monthClosings.access,
      totals: monthClosings.totals,
      movedTaskIds: monthClosings.movedTaskIds,
      version: monthClosings.version,
      createdAt: monthClosings.createdAt,
      createdBy: who('created_by'),
      lastReason: sql<string>`coalesce((select ev.reason from month_closing_events ev where ev.closing_id = month_closings.id and ev.reason <> '' order by ev.created_at desc, ev.id desc limit 1), '')`,
      events: sql<number>`(select count(*) from month_closing_events ev where ev.closing_id = month_closings.id)::int`,
    })
    .from(monthClosings)
    .orderBy(asc(monthClosings.month));
  const ids = [
    ...new Set(rows.flatMap((r) => Object.values(r.access).flatMap((a) => (a?.by ? [a.by] : [])))),
  ];
  const names = new Map(
    ids.length
      ? (
          await tx
            .select({ id: employees.userId, name: employees.shortName })
            .from(employees)
            .where(inArray(employees.userId, ids))
        ).map((e) => [e.id, e.name])
      : [],
  );
  return rows.map((r, i) => ({
    ...r,
    number: i + 1,
    accessBy: Object.fromEntries(
      Object.entries(r.access).map(([k, a]) => [k, (a?.by && names.get(a.by)) || '']),
    ),
  }));
}

export async function getClosing(tx: Tx, id: string): Promise<ClosingRecord> {
  const row = (await listClosings(tx)).find((r) => r.id === id);
  if (!row) throw new RecordNotFoundError('month_closing', id);
  return row;
}

/** Открытые разделы закрытого месяца — по порядку переключателей. */
export const openSections = (c: Pick<ClosingRecord, 'status' | 'access'>): MonthSection[] =>
  c.status === 'closed' ? MONTH_SECTIONS.filter((s) => c.access[s]) : [];

/** Условия месяца и что в нём не закончено. */
export async function closingCheck(
  tx: Tx,
  month: YearMonth,
  stats: MonthStats,
  o: ClosingContext & { since: YearMonth },
): Promise<{ conditions: ClosingCondition[]; broken: ClosingBroken[] }> {
  const checks = await monthChecks(tx, month, o);
  const end = lastDayOf(month);
  const closed = await readClosedMonths(tx);
  const previous = closed.has(addMonths(month, -1));
  const conditions = closingConditions({
    month,
    today: o.today,
    since: o.since,
    previousClosed: previous,
    people: checks.pay.people,
    sheet: checks.pay.sheet,
    reportsOpen: stats.work.reportsOpen,
    reportsWaiting: stats.work.reportsWaiting,
    tasksLeft: stats.work.tasksLeft,
    tasksPending: stats.work.tasksPending,
    unreconciled: checks.reconciled.filter((a) => !a.date || a.date < end).map((a) => a.name),
    withoutAccount: stats.money.noAccount.count,
    kpiEmpty: stats.kpi.need.length - stats.kpi.filled.size,
    plannedDue: checks.plannedDue,
  });
  return { conditions, broken: closingBroken(conditions, stats.work.tasksLeftOwn) };
}
/** Месяц нового документа — самый ранний незакрытый. */
export async function closingMonthNow(tx: Tx, today: IsoDate): Promise<YearMonth> {
  const since = await accountingSince(tx, today);
  return closingWorkMonth(since, new Set((await readClosedMonths(tx)).keys()), today);
}

/** «+ Добавить»: документ за самый ранний незакрытый месяц; уже есть (или создали одновременно) — он же. */
export async function createClosing(
  tx: Tx,
  today: IsoDate,
): Promise<{ id: string; month: YearMonth; created: boolean }> {
  const month = await closingMonthNow(tx, today);
  const [row] = await tx
    .insert(monthClosings)
    .values({
      month: `${month}-01`,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .onConflictDoNothing({ target: [monthClosings.orgId, monthClosings.month] })
    .returning({ id: monthClosings.id });
  if (row) {
    await writeHistory(tx, { entity: 'month_closing', entityId: row.id, action: 'create' });
    return { id: row.id, month, created: true };
  }
  const [old] = await tx
    .select({ id: monthClosings.id })
    .from(monthClosings)
    .where(eq(monthClosings.month, `${month}-01`));
  return { id: old!.id, month, created: false };
}

/** Документ под исключительной блокировкой закрытия: записи месяца в это время не идут. */
async function lockDocument(
  tx: Tx,
  id: string,
  version: number,
): Promise<typeof monthClosings.$inferSelect & { ym: YearMonth }> {
  await lockClosing(tx);
  const [row] = await tx.select().from(monthClosings).where(eq(monthClosings.id, id)).for('update');
  if (!row) throw new RecordNotFoundError('month_closing', id);
  if (row.version !== version) throw new RecordChangedError('month_closing', id, row.version);
  return { ...row, ym: row.month.slice(0, 7) };
}

const save = (tx: Tx, id: string, set: Partial<typeof monthClosings.$inferInsert>) =>
  tx
    .update(monthClosings)
    .set({
      ...set,
      version: sql`${monthClosings.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: sql`app.current_user_id()`,
    })
    .where(eq(monthClosings.id, id));

/** Событие в «Истории документа» и строка в общей истории организации — в той же транзакции. */
async function addEvent(
  tx: Tx,
  closingId: string,
  e: {
    kind: MonthClosingEventKind;
    section?: MonthSection;
    reason?: string;
    totals?: MonthTotals | null;
  },
): Promise<void> {
  await tx.insert(monthClosingEvents).values({
    closingId,
    kind: e.kind,
    section: e.section ?? null,
    reason: e.reason ?? '',
    totals: e.totals ?? null,
    createdBy: sql`app.current_user_id()`,
    // Время — часы базы в момент записи, а не начало транзакции: порядок событий не путается.
    createdAt: sql`clock_timestamp()`,
  });
  await writeHistory(tx, {
    entity: 'month_closing',
    entityId: closingId,
    action: 'update',
    changes: [{ field: e.kind, from: null, to: e.section ?? true }],
    reason: e.reason,
  });
}

async function statsOf(tx: Tx, month: YearMonth, ctx: ClosingContext): Promise<MonthStats> {
  return (await monthStats(tx, [month], ctx)).get(month)!;
}

/** «Закрыть месяц»: условия проверяются заново под блокировкой, итоги запоминаются. */
export async function closeClosing(
  tx: Tx,
  id: string,
  version: number,
  ctx: ClosingContext,
): Promise<{ month: YearMonth; totals: MonthTotals }> {
  const since = await accountingSince(tx, ctx.today);
  const d = await lockDocument(tx, id, version);
  if (d.status === 'closed') throw new ClosingRefusedError('closing_already');
  const stats = await statsOf(tx, d.ym, ctx);
  const { conditions } = await closingCheck(tx, d.ym, stats, { ...ctx, since });
  if (!closingProgress(conditions).ready)
    throw new ClosingRefusedError('closing_not_ready', 409, {
      conditions: conditions.filter((c) => !c.ok && !c.warning).map((c) => c.key),
    });
  await save(tx, id, {
    status: 'closed',
    closedBy: sql`app.current_user_id()` as never,
    closedAt: sql`clock_timestamp()` as never,
    access: {},
    totals: stats.totals,
  });
  await addEvent(tx, id, { kind: 'closed' });
  return { month: d.ym, totals: stats.totals };
}

/** «Открыть месяц заново»: целиком, начиная с последнего закрытого. */
export async function reopenMonth(
  tx: Tx,
  id: string,
  version: number,
  reason: string,
): Promise<{ month: YearMonth }> {
  const d = await lockDocument(tx, id, version);
  if (d.status !== 'closed') throw new ClosingRefusedError('closing_not_closed');
  const later = closingLater(d.ym, (await readClosedMonths(tx)).keys());
  if (later) throw new ClosingRefusedError('closing_later', 409, { month: later });
  await save(tx, id, { status: 'reopened', access: {} });
  await addEvent(tx, id, { kind: 'reopened', reason, totals: d.totals });
  return { month: d.ym };
}

/** Открыть или закрыть доступ к одному разделу закрытого месяца. Уже так — ничего не пишется. */
export async function setClosingSection(
  tx: Tx,
  id: string,
  input: { version: number; section: MonthSection; open: boolean; reason: string },
  ctx: ClosingContext,
): Promise<{ changed: boolean; month: YearMonth }> {
  const since = await accountingSince(tx, ctx.today);
  const d = await lockDocument(tx, id, input.version);
  if (d.status !== 'closed') throw new ClosingRefusedError('closing_not_closed');
  const access: MonthAccess = { ...d.access };
  if (!!access[input.section] === input.open) return { changed: false, month: d.ym };
  if (input.open) {
    const [me] = await tx.execute<{ id: string }>(sql`select app.current_user_id() as id`);
    access[input.section] = { by: me!.id, at: new Date().toISOString(), reason: input.reason };
  } else {
    const { broken } = await closingCheck(tx, d.ym, await statsOf(tx, d.ym, ctx), {
      ...ctx,
      since,
    });
    const bad = broken.find((b) => b.section === input.section);
    if (bad) throw new ClosingRefusedError('closing_section_broken', 409, { broken: bad });
    delete access[input.section];
  }
  await save(tx, id, { access });
  await addEvent(tx, id, {
    kind: input.open ? 'section_open' : 'section_shut',
    section: input.section,
    reason: input.open ? input.reason : '',
  });
  return { changed: true, month: d.ym };
}

/** «Принять новые итоги»: прежние остаются в истории документа. */
export async function acceptClosingTotals(
  tx: Tx,
  id: string,
  version: number,
  ctx: ClosingContext,
): Promise<{ month: YearMonth }> {
  const since = await accountingSince(tx, ctx.today);
  const d = await lockDocument(tx, id, version);
  if (d.status !== 'closed') throw new ClosingRefusedError('closing_not_closed');
  const stats = await statsOf(tx, d.ym, ctx);
  const { broken } = await closingCheck(tx, d.ym, stats, { ...ctx, since });
  const shown = closingBrokenShown(broken, openSections(d));
  if (shown.length)
    throw new ClosingRefusedError('closing_section_broken', 409, { broken: shown[0] });
  if (!closingDiff(d.totals, stats.totals).length) throw new ClosingRefusedError('closing_nothing');
  await save(tx, id, { totals: stats.totals });
  await addEvent(tx, id, { kind: 'totals_accepted', totals: d.totals });
  return { month: d.ym };
}

/** «Удалить черновик»: только ни разу не закрытый. */
export async function deleteClosing(
  tx: Tx,
  id: string,
  version: number,
): Promise<{ month: YearMonth }> {
  const d = await lockDocument(tx, id, version);
  if (d.status !== 'draft') throw new ClosingRefusedError('closing_not_draft');
  await writeHistory(tx, {
    entity: 'month_closing',
    entityId: id,
    action: 'delete',
    changes: [{ field: 'month', from: d.ym, to: null }],
  });
  await tx.delete(monthClosings).where(eq(monthClosings.id, id));
  return { month: d.ym };
}

export interface ClosingEvent {
  id: string;
  at: Date;
  by: string | null;
  kind: MonthClosingEventKind;
  section: MonthSection | null;
  reason: string;
  /** Какими стали итоги: у «Приняты новые итоги» — было → стало. */
  diff: ReturnType<typeof closingDiff>;
}

/** «История документа» по порядку. */
export async function closingEvents(tx: Tx, c: ClosingRecord): Promise<ClosingEvent[]> {
  const rows = await tx
    .select({
      id: monthClosingEvents.id,
      at: monthClosingEvents.createdAt,
      by: sql<
        string | null
      >`(select e.short_name from employees e where e.user_id = month_closing_events.created_by and e.org_id = month_closing_events.org_id limit 1)`,
      kind: monthClosingEvents.kind,
      section: monthClosingEvents.section,
      reason: monthClosingEvents.reason,
      totals: monthClosingEvents.totals,
    })
    .from(monthClosingEvents)
    .where(eq(monthClosingEvents.closingId, c.id))
    .orderBy(asc(monthClosingEvents.createdAt), asc(monthClosingEvents.id));
  return rows.map(({ totals, ...r }, i) => {
    // Стало — прежние итоги следующего события с итогами, а после последнего — нынешние итоги документа.
    const next = rows.slice(i + 1).find((x) => x.totals)?.totals ?? c.totals;
    return { ...r, diff: r.kind === 'totals_accepted' && next ? closingDiff(totals, next) : [] };
  });
}

export interface MovableTask {
  id: string;
  title: string;
  dueDate: IsoDate;
  term: TaskTerm;
  status: string;
  executorId: string;
  executor: string;
  contractorId: string | null;
  version: number;
}

/** Незаконченные задачи со сроком до конца месяца — для окна «Перенести задачи». */
export async function movableTasks(tx: Tx, month: YearMonth, lock = false): Promise<MovableTask[]> {
  const q = tx
    .select({
      id: tasks.id,
      title: tasks.title,
      dueDate: tasks.dueDate,
      term: tasks.term,
      status: tasks.status,
      executorId: tasks.executorEmployeeId,
      executor: employees.shortName,
      contractorId: tasks.contractorId,
      version: tasks.version,
    })
    .from(tasks)
    .innerJoin(employees, eq(employees.id, tasks.executorEmployeeId))
    .where(
      and(
        inArray(tasks.status, ['todo', 'in_progress', 'rework', 'on_confirm']),
        lte(tasks.dueDate, lastDayOf(month)),
      ),
    )
    .orderBy(asc(tasks.dueDate), asc(tasks.id));
  return (await (lock ? q.for('update', { of: tasks }) : q)) as MovableTask[];
}

/**
 * «Перенести задачи»: один новый срок отмеченным. Прежний срок может быть и в уже закрытом месяце — перенос для того
 * и нужен; новый — нет. Кого перенесли — в документе и в истории каждой задачи.
 */
export async function moveClosingTasks(
  tx: Tx,
  id: string,
  input: { ids: readonly string[]; to: IsoDate; min: IsoDate; reason: string },
): Promise<{ month: YearMonth; moved: (MovableTask & { from: IsoDate })[] }> {
  const lock = await monthLock(tx);
  const [d] = await tx.select().from(monthClosings).where(eq(monthClosings.id, id)).for('update');
  if (!d) throw new RecordNotFoundError('month_closing', id);
  if (d.status === 'closed') throw new ClosingRefusedError('closing_already');
  if (input.to < input.min)
    throw new ClosingRefusedError('closing_move_date', 400, { field: 'to', min: input.min });
  const month = d.month.slice(0, 7);
  const wanted = new Set(input.ids);
  const list = (await movableTasks(tx, month, true)).filter((t) => wanted.has(t.id));
  if (!list.length) throw new ClosingRefusedError('closing_move_none', 400, { field: 'ids' });
  const moved: (MovableTask & { from: IsoDate })[] = [];
  for (const t of list) {
    const dueDate = closingMovedDue(t.term, input.to);
    lock.assert('task', dueDate);
    await updateWithHistory(tx, {
      table: tasks,
      entity: 'task',
      id: t.id,
      version: t.version,
      patch: { dueDate },
      reason: input.reason,
      contractorId: t.contractorId,
    });
    moved.push({ ...t, dueDate, from: t.dueDate });
  }
  await save(tx, id, {
    movedTaskIds: [...new Set([...d.movedTaskIds, ...moved.map((t) => t.id)])],
  });
  return { month, moved };
}

/** «Перенесено» в документе: название, прежний и новый срок последнего переноса этого месяца. */
export async function movedTasksOf(
  tx: Tx,
  c: Pick<ClosingRecord, 'movedTaskIds'>,
  reason: string,
  /** Какие задачи видит сотрудник; не задано — все. */
  scope?: SQL,
): Promise<{ id: string; title: string; from: IsoDate | null; to: IsoDate | null }[]> {
  if (!c.movedTaskIds.length) return [];
  return tx.execute<{ id: string; title: string; from: string | null; to: string | null }>(sql`
    select tasks.id, tasks.title, h.from, h.to
    from tasks
    left join lateral (
      select x.c ->> 'from' as from, x.c ->> 'to' as to
      from audit_log a cross join lateral jsonb_array_elements(a.changes) as x(c)
      where a.entity = 'task' and a.entity_id = tasks.id::text and a.reason = ${reason} and x.c ->> 'field' = 'dueDate'
      order by a.at desc, a.id desc limit 1
    ) h on true
    where tasks.id in (${sql.join(
      c.movedTaskIds.map((x) => sql`${x}::uuid`),
      sql`, `,
    )}) ${scope ? sql`and ${scope}` : sql``}
    order by h.from, tasks.id`) as never;
}
