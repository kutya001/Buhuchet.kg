import {
  PROJECT_ACTIVE_STATUSES,
  RecordNotFoundError,
  type HandoverHeld,
  type HandoverPlan,
  type HandoverTotals,
  type IsoDate,
} from '@buhuchet/domain';
import { and, asc, eq, gte, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import {
  assignContractors,
  employeeContractors,
  type EmployeeContractor,
} from '../contractors/contractors';
import { employeeBalance } from '../finance/finance-journal';
import { writeHistory, type HistoryEntry } from '../history';
import {
  moveEmployeeReports,
  unfinishedReportsCount,
  unfinishedReportsOf,
} from '../reports/reports';
import {
  assignments,
  contractors,
  employees,
  orgSettings,
  projectMembers,
  projects,
  projectWorks,
} from '../schema';
import { openSeriesOf } from '../tasks/task-series';
import { moveEmployeeTasks, openTasksOf, openTasksOfContractors } from '../tasks/tasks';

/*
 * «Передать дела» (доработки 26.12.2026, версия 223, П3; прототип modules/handover.js): контрагенты,
 * отдельные отчёты у чужих контрагентов, задачи и проекты сотрудника, у каждой строки — своё «Кому». Тем
 * же подсчётом (`employeeHeld`) сервер проверяет блокировку: пока что-то числится, человека не заблокировать.
 */

/** «(передача дел)» в истории контрагента, отчёта, назначения, задачи и проекта. */
const HANDOVER_MARK = { field: 'handover', to: true } as const;

const touched = {
  updatedAt: sql`now()`,
  updatedBy: sql`app.current_user_id()`,
};

/** Действующее или будущее назначение: не снято и срок «до какого периода» не вышел. */
const liveAssignment = (today: IsoDate) =>
  and(
    or(isNull(assignments.endedOn), gte(assignments.endedOn, today)),
    or(isNull(assignments.untilMonth), gte(assignments.untilMonth, `${today.slice(0, 7)}-01`)),
  )!;

/** Незавершённый проект, где сотрудник — ответственный, главный или исполнитель невыполненной работы. */
const projectsOfEmployee = (employeeId: string): SQL =>
  and(
    inArray(projects.status, [...PROJECT_ACTIVE_STATUSES, 'paused']),
    or(
      eq(projects.leadEmployeeId, employeeId),
      sql`exists (select 1 from ${projectMembers} m where m.project_id = ${projects.id} and m.employee_id = ${employeeId})`,
      sql`exists (select 1 from ${projectWorks} w where w.project_id = ${projects.id} and not w.done and w.executor_employee_id = ${employeeId})`,
    ),
  )!;

/** Что числится за сотрудником: контрагенты поимённо, остальное — числами. */
export interface EmployeeHeld extends HandoverHeld {
  contractors: EmployeeContractor[];
  /** С контрагентами вместе уйдут: незавершённые отчёты, открытые задачи, деньги на налоги (тыйыны). */
  with: { reports: number; tasks: number; money: number };
}

export async function employeeHeld(
  tx: Tx,
  employeeId: string,
  today: IsoDate,
  o: { tasks: boolean },
): Promise<EmployeeHeld> {
  const list = await employeeContractors(tx, employeeId);
  const ids = list.map((c) => c.id);
  const own = ids.length ? inArray(contractors.id, ids) : sql`false`;
  const [ownReports, otherReports, ownTasks, allTasks, series, asg, projectRows, balance] =
    await Promise.all([
      unfinishedReportsCount(tx, ids, employeeId),
      unfinishedReportsOf(tx, employeeId, ids),
      openTasksOfContractors(tx, ids, employeeId),
      openTasksOf(tx, employeeId),
      openSeriesOf(tx, employeeId, ids),
      tx
        .select({ contractorId: assignments.contractorId })
        .from(assignments)
        .where(and(eq(assignments.responsibleEmployeeId, employeeId), liveAssignment(today))),
      tx.select({ id: projects.id }).from(projects).where(projectsOfEmployee(employeeId)),
      tx
        .select({ money: employeeBalance(own) })
        .from(employees)
        .where(eq(employees.id, employeeId)),
    ]);
  const ownIds = new Set(ids);
  return {
    contractors: list,
    reports: otherReports,
    assignments: asg.filter((a) => !ownIds.has(a.contractorId)).length,
    tasks: o.tasks ? allTasks - ownTasks : 0,
    series: o.tasks ? series : 0,
    projects: projectRows.length,
    with: {
      reports: ownReports,
      tasks: o.tasks ? ownTasks : 0,
      money: Number(balance[0]?.money ?? 0),
    },
  };
}

/**
 * Заблокировать сотрудников до конца транзакции в одном порядке: две передачи навстречу друг другу не
 * встанут, а получателя не заблокируют между проверкой и передачей. Отвечает, кто из них действует.
 */
export async function lockEmployees(
  tx: Tx,
  ids: readonly string[],
): Promise<Map<string, { active: boolean; userId: string; shortName: string }>> {
  const rows = await tx
    .select({
      id: employees.id,
      active: employees.active,
      userId: employees.userId,
      shortName: employees.shortName,
    })
    .from(employees)
    .where(inArray(employees.id, [...new Set(ids)]))
    .orderBy(asc(employees.id))
    .for('update');
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * Вся передача одним действием (прототип `handDo`): контрагенты — по правилам «Ответственный» вместе с
 * отчётами, задачами и деньгами, затем остальное. `plan` уже проверен (`handoverProblem`). Отвечает,
 * сколько чего получил каждый.
 */
export async function handOver(
  tx: Tx,
  from: string,
  held: Pick<
    EmployeeHeld,
    'contractors' | 'reports' | 'assignments' | 'tasks' | 'series' | 'projects'
  >,
  plan: HandoverPlan,
  today: IsoDate,
): Promise<Map<string, HandoverTotals>> {
  const totals = new Map<string, HandoverTotals>();
  const add = (to: string, part: Partial<HandoverTotals>) => {
    const t = totals.get(to) ?? { contractors: 0, reports: 0, tasks: 0, projects: 0 };
    for (const [k, n] of Object.entries(part)) t[k as keyof HandoverTotals] += n;
    totals.set(to, t);
  };

  const byPerson = new Map<string, string[]>();
  for (const c of held.contractors) {
    const to = plan.contractors.get(c.id);
    if (!to) throw new RecordNotFoundError('contractor', c.id);
    byPerson.set(to, [...(byPerson.get(to) ?? []), c.id]);
  }
  for (const [to, ids] of byPerson) {
    await assignContractors(tx, ids, to, undefined, { archived: true, handover: true });
    await moveAssignments(tx, from, to, today, inArray(assignments.contractorId, ids));
    add(to, { contractors: ids.length });
  }
  if (plan.reports && held.reports + held.assignments > 0) {
    const n = await moveEmployeeReports(tx, from, plan.reports);
    const asg = await moveAssignments(tx, from, plan.reports, today);
    add(plan.reports, { reports: n || asg });
  }
  if (plan.tasks && held.tasks + held.series > 0) {
    await moveEmployeeTasks(tx, from, plan.tasks);
    add(plan.tasks, { tasks: held.tasks + held.series });
  }
  if (plan.projects && held.projects > 0) {
    add(plan.projects, { projects: await moveProjects(tx, from, plan.projects) });
  }
  return totals;
}

/** Назначения на будущие периоды: новые отчёты по ним создадутся уже за получателем. */
async function moveAssignments(
  tx: Tx,
  from: string,
  to: string,
  today: IsoDate,
  where?: SQL,
): Promise<number> {
  const rows = await tx
    .update(assignments)
    .set({
      responsibleEmployeeId: to,
      version: sql`${assignments.version} + 1`,
      ...touched,
    })
    .where(and(eq(assignments.responsibleEmployeeId, from), liveAssignment(today), where))
    .returning({ id: assignments.id, contractorId: assignments.contractorId });
  await writeHistory(
    tx,
    ...rows.map((r) => ({
      entity: 'assignment' as const,
      entityId: r.id,
      action: 'update' as const,
      contractorId: r.contractorId,
      changes: [{ field: 'responsibleEmployeeId', from, to }, HANDOVER_MARK],
    })),
  );
  return rows.length;
}

/**
 * Проекты: получатель встаёт на место ответственного и главного, невыполненные работы — к нему. Кто уже
 * участвует, дважды не записывается; сделанные работы остаются за тем, кто их сделал.
 */
async function moveProjects(tx: Tx, from: string, to: string): Promise<number> {
  const rows = await tx
    .select({
      id: projects.id,
      contractorId: projects.contractorId,
      lead: projects.leadEmployeeId,
    })
    .from(projects)
    .where(projectsOfEmployee(from))
    .orderBy(asc(projects.id))
    .for('no key update');
  if (!rows.length) return 0;
  const ids = rows.map((r) => r.id);
  const members = await tx
    .select({ projectId: projectMembers.projectId, employeeId: projectMembers.employeeId })
    .from(projectMembers)
    .where(inArray(projectMembers.projectId, ids))
    .orderBy(asc(projectMembers.projectId), asc(projectMembers.position));
  const works = await tx
    .update(projectWorks)
    .set({ executorEmployeeId: to, ...touched })
    .where(
      and(
        inArray(projectWorks.projectId, ids),
        eq(projectWorks.executorEmployeeId, from),
        eq(projectWorks.done, false),
      ),
    )
    .returning({ projectId: projectWorks.projectId });
  await tx.delete(projectMembers).where(inArray(projectMembers.projectId, ids));
  const entries: HistoryEntry[] = [];
  const next: (typeof projectMembers.$inferInsert)[] = [];
  for (const p of rows) {
    const was = members.filter((m) => m.projectId === p.id).map((m) => m.employeeId);
    const now = [...new Set([...was.map((m) => (m === from ? to : m)), to])];
    next.push(...now.map((employeeId, position) => ({ projectId: p.id, employeeId, position })));
    const moved = works.filter((w) => w.projectId === p.id).length;
    entries.push({
      entity: 'project',
      entityId: p.id,
      action: 'update',
      contractorId: p.contractorId,
      changes: [
        { field: 'members', from: was, to: now },
        ...(p.lead === from ? [{ field: 'lead', from, to }] : []),
        ...(moved ? [{ field: 'worksMoved', to: moved }] : []),
        HANDOVER_MARK,
      ],
    });
  }
  await tx.insert(projectMembers).values(next);
  await tx
    .update(projects)
    .set({
      leadEmployeeId: sql`case when ${projects.leadEmployeeId} = ${from} then ${to}::uuid else ${projects.leadEmployeeId} end`,
      version: sql`${projects.version} + 1`,
      ...touched,
    })
    .where(inArray(projects.id, ids));
  await writeHistory(tx, ...entries);
  return rows.length;
}

/** Действующие сотрудники, кроме самого, — «Кому». */
export async function handoverTargets(
  tx: Tx,
  except: string,
): Promise<{ id: string; shortName: string }[]> {
  return tx
    .select({ id: employees.id, shortName: employees.shortName })
    .from(employees)
    .where(and(eq(employees.active, true), sql`${employees.id} <> ${except}`))
    .orderBy(sql`${employees.shortName} collate app.ru_natural`, employees.id);
}

/** Включённые функции учётной политики текущей организации. */
export async function orgFeatures(tx: Tx): Promise<ReadonlySet<string>> {
  const [row] = await tx
    .select({ features: orgSettings.features })
    .from(orgSettings)
    .where(sql`${orgSettings.orgId} = app.current_org_id()`);
  return new Set(
    Object.entries((row?.features ?? {}) as Record<string, unknown>)
      .filter(([, on]) => on === true)
      .map(([key]) => key),
  );
}

/** Что числится за владельцем и перейдёт новому целиком (смена владельца организации, В3): одними числами. */
export interface EmployeeWork {
  contractors: number;
  reports: number;
  tasks: number;
  series: number;
  projects: number;
  /** Деньги его контрагентов на его счёте, тыйыны. */
  money: number;
}

export async function employeeWork(
  tx: Tx,
  employeeId: string,
  today: IsoDate,
): Promise<EmployeeWork> {
  const held = await employeeHeld(tx, employeeId, today, { tasks: true });
  return {
    contractors: held.contractors.length,
    reports: held.with.reports + held.reports,
    tasks: held.with.tasks + held.tasks,
    series: await openSeriesOf(tx, employeeId),
    projects: held.projects,
    money: held.with.money,
  };
}

/** Передать всё одному — по правилам «Передать дела» (смена владельца организации). */
export async function transferEmployeeWork(
  tx: Tx,
  from: string,
  to: string,
  today: IsoDate,
): Promise<void> {
  const held = await employeeHeld(tx, from, today, { tasks: true });
  await handOver(
    tx,
    from,
    held,
    {
      contractors: new Map(held.contractors.map((c) => [c.id, to])),
      reports: to,
      tasks: to,
      projects: to,
    },
    today,
  );
}
