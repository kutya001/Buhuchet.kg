import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { ApiError, HandoverDone, HandoverPreview } from '@buhuchet/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

const MISSING = '00000000-0000-4000-8000-0000000000ff';

// Сегодня в тестах — 18.10.2026 (`createTestDeps`).
describe.skipIf(!databaseAvailable())('«Передать дела» (версия 223, П3) — методы API', () => {
  let f: Fixture;
  let owner: string;
  let hr: string;
  let acc: string;
  let ownerB: string;
  let inn = 20000000000000;
  let login = 0;

  const chief = () => f.people['chief-a']!.employeeId;
  const senior = () => f.people['acc-a']!.employeeId;
  const call = (method: 'GET' | 'POST', path: string, cookie: string, body?: unknown) =>
    apiRequest(f.app, method, path, cookie, body);
  const ok = async (res: Response, status = 200) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return res.json();
  };
  const refused = async (res: Response, status: number) =>
    ApiError.parse(await ok(res, status)).error;
  const preview = async (id: string) =>
    HandoverPreview.parse(await ok(await call('GET', `/api/staff/${id}/handover`, owner)));
  const db = () => f.t.admin.db;

  interface Leaving {
    id: string;
    version: number;
    own: string;
    archived: string;
    other: string;
    project: string;
    ownTask: string;
    freeTask: string;
  }
  let one: Leaving;

  /** Уходящий сотрудник: два своих контрагента (один в архиве), отчёт у чужого, задачи и проект. */
  async function leaving(): Promise<Leaving> {
    const roles = (await ok(await call('GET', '/api/roles?size=all', owner))) as {
      items: { id: string; name: string }[];
    };
    const hired = (await ok(
      await call('POST', '/api/staff', owner, {
        fullName: `Уходящий Сотрудник${++login}`,
        shortName: `Уходящий ${login}`,
        login: `leaving-${login}`,
        phone: null,
        roleId: roles.items.find((r) => r.name === 'Бухгалтер')!.id,
      }),
      201,
    )) as { employee: { id: string; version: number } };
    const { id, version } = hired.employee;
    const contractor = async (responsible: string, archived = false) => {
      const [row] = await db()
        .insert(schema.contractors)
        .values({
          orgId: f.a.orgId,
          name: `ОсОО «Дела ${++inn}»`,
          inn: String(inn),
          phone: '+996505890076',
          formCode: 'ФС-01',
          regimeCode: 'РЕЖ-01',
          startDate: '2026-07-01',
          feeDay: 15,
          paysTo: 'emp',
          responsibleEmployeeId: responsible,
          ...(archived ? { serviceStatus: 'archived' as const } : {}),
        })
        .returning({ id: schema.contractors.id });
      return row!.id;
    };
    const own = await contractor(id);
    const archived = await contractor(id, true);
    const other = await contractor(chief());
    for (const contractorId of [own, other])
      await ok(
        await call('POST', '/api/assignments', owner, {
          contractorId,
          reportTypeCode: 'nds',
          rate: '12 %',
          fromMonth: '2026-09-01',
          markPast: false,
        }),
        201,
      );
    // У чужого контрагента этот отчёт и следующие ведёт уходящий.
    await db()
      .update(schema.assignments)
      .set({ responsibleEmployeeId: id })
      .where(eq(schema.assignments.contractorId, other));
    await db()
      .update(schema.reports)
      .set({ responsibleEmployeeId: id })
      .where(eq(schema.reports.contractorId, other));
    const task = async (contractorId: string | null, status: 'todo' | 'done' = 'todo') => {
      const [row] = await db()
        .insert(schema.tasks)
        .values({
          orgId: f.a.orgId,
          title: 'Сверка',
          categoryCode: 'КАТ-001',
          contractorId,
          executorEmployeeId: id,
          authorEmployeeId: chief(),
          dueDate: '2026-10-30',
          confirm: false,
          status,
        })
        .returning({ id: schema.tasks.id });
      return row!.id;
    };
    const ownTask = await task(own);
    const freeTask = await task(null);
    const [project] = await db()
      .insert(schema.projects)
      .values({
        orgId: f.a.orgId,
        contractorId: other,
        name: 'Восстановление учёта',
        startsOn: '2026-10-01',
        endsOn: '2026-12-31',
        leadEmployeeId: id,
        status: 'in_progress',
      })
      .returning({ id: schema.projects.id });
    await db()
      .insert(schema.projectMembers)
      .values(
        [id, chief()].map((employeeId, position) => ({
          orgId: f.a.orgId,
          projectId: project!.id,
          employeeId,
          position,
        })),
      );
    await db()
      .insert(schema.projectWorks)
      .values(
        [false, true].map((done, position) => ({
          orgId: f.a.orgId,
          projectId: project!.id,
          name: done ? 'Сделано' : 'Осталось',
          executorEmployeeId: id,
          done,
          position,
        })),
      );
    return { id, version, own, archived, other, project: project!.id, ownTask, freeTask };
  }
  const plan = (x: Leaving, body: Record<string, unknown> = {}) => ({
    version: x.version,
    block: false,
    contractors: [x.own, x.archived].map((id) => ({ id, to: chief() })),
    reports: chief(),
    tasks: chief(),
    projects: chief(),
    ...body,
  });
  const send = (x: Leaving, body: Record<string, unknown> = {}, cookie = owner) =>
    call('POST', `/api/staff/${x.id}/handover`, cookie, plan(x, body));
  const active = async (id: string) =>
    (
      await db()
        .select({ active: schema.employees.active })
        .from(schema.employees)
        .where(eq(schema.employees.id, id))
    )[0]!.active;

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(db());
    await db()
      .update(schema.orgSettings)
      .set({ features: { tasks: true, projects: true, taxpay: true, finops: true } })
      .where(inArray(schema.orgSettings.orgId, [f.a.orgId, f.b.orgId]));
    [owner, hr, acc, ownerB] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'hr-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
      signIn(f.app, 'owner-b', TEST_PASSWORD),
    ]);
    await ok(
      await call('POST', '/api/org-report-types/connect', owner, {
        connect: ['nds'],
        disconnect: [],
      }),
    );
  });
  beforeEach(async () => {
    one = await leaving();
  });
  afterAll(async () => {
    await f?.t.drop();
  });

  it('что числится: контрагенты с архивными, отдельно — отчёты чужих, задачи и проекты; себя в «Кому» нет', async () => {
    const p = await preview(one.id);
    expect(p.contractors.map((c) => [c.id, c.archived]).sort()).toEqual(
      [
        [one.own, false],
        [one.archived, true],
      ].sort(),
    );
    expect(p).toMatchObject({ reports: 3, assignments: 1, tasks: 1, series: 0, projects: 1 });
    expect(p.with).toEqual({ reports: 3, tasks: 1, money: 0 });
    expect(p.to.map((e) => e.id)).toContain(chief());
    expect(p.to.map((e) => e.id)).not.toContain(one.id);
    // Учёт денег на налоги выключен — суммы нет; выключены задачи — о них не спрашивают.
    const features = (on: Record<string, boolean>) =>
      db()
        .update(schema.orgSettings)
        .set({ features: on })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
    await features({ projects: true });
    const off = await preview(one.id);
    await features({ tasks: true, projects: true, taxpay: true, finops: true });
    expect(off).toMatchObject({ tasks: 0, projects: 1, with: { tasks: 0, money: null } });
  });

  it('разным людям одним действием: сделанное остаётся, у каждого получателя — одна строка колокольчика', async () => {
    const res = HandoverDone.parse(
      await ok(
        await send(one, {
          contractors: [
            { id: one.own, to: senior() },
            { id: one.archived, to: chief() },
          ],
          tasks: senior(),
        }),
      ),
    );
    expect(Object.fromEntries(res.to.map(({ id, name: _name, ...n }) => [id, n]))).toEqual({
      [senior()]: { contractors: 1, reports: 0, tasks: 1, projects: 0 },
      [chief()]: { contractors: 1, reports: 3, tasks: 0, projects: 1 },
    });
    const responsible = await db()
      .select({ id: schema.contractors.id, to: schema.contractors.responsibleEmployeeId })
      .from(schema.contractors)
      .where(inArray(schema.contractors.id, [one.own, one.archived]));
    expect(Object.fromEntries(responsible.map((r) => [r.id, r.to]))).toEqual({
      [one.own]: senior(),
      [one.archived]: chief(),
    });
    const reports = await db()
      .select({ cp: schema.reports.contractorId, to: schema.reports.responsibleEmployeeId })
      .from(schema.reports)
      .where(inArray(schema.reports.contractorId, [one.own, one.other]));
    expect(new Set(reports.map((r) => `${r.cp} ${r.to}`))).toEqual(
      new Set([`${one.own} ${senior()}`, `${one.other} ${chief()}`]),
    );
    const [asg] = await db()
      .select({ to: schema.assignments.responsibleEmployeeId })
      .from(schema.assignments)
      .where(eq(schema.assignments.contractorId, one.other));
    expect(asg!.to).toBe(chief());
    const tasks = await db()
      .select({ id: schema.tasks.id, to: schema.tasks.executorEmployeeId })
      .from(schema.tasks)
      .where(inArray(schema.tasks.id, [one.ownTask, one.freeTask]));
    expect(tasks.every((t) => t.to === senior())).toBe(true);
    // Главный бухгалтер уже участвовал в проекте: дважды не записан, теперь он главный.
    const members = await db()
      .select({ id: schema.projectMembers.employeeId })
      .from(schema.projectMembers)
      .where(eq(schema.projectMembers.projectId, one.project));
    expect(members).toEqual([{ id: chief() }]);
    const works = await db()
      .select({ done: schema.projectWorks.done, to: schema.projectWorks.executorEmployeeId })
      .from(schema.projectWorks)
      .where(eq(schema.projectWorks.projectId, one.project))
      .orderBy(asc(schema.projectWorks.position));
    expect(works).toEqual([
      { done: false, to: chief() },
      { done: true, to: one.id },
    ]);
    expect(await preview(one.id)).toMatchObject({
      contractors: [],
      reports: 0,
      assignments: 0,
      tasks: 0,
      projects: 0,
    });
    const bells = await db()
      .select({ userId: schema.bellNotifications.userId, text: schema.bellNotifications.text })
      .from(schema.bellNotifications)
      .where(eq(schema.bellNotifications.event, 'handover'));
    const mine = bells.filter((b) => b.text.includes(`Уходящий ${login}`));
    expect(mine.map((b) => b.userId).sort()).toEqual(
      [f.people['acc-a']!.userId, f.people['chief-a']!.userId].sort(),
    );
    expect(mine.find((b) => b.userId === f.people['chief-a']!.userId)!.text).toBe(
      `Вам переданы дела от Уходящий ${login}: контрагентов 1, отчётов 3, проектов 1`,
    );
    const history = await db()
      .select({ reason: schema.auditLog.reason })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entity, 'employee'), eq(schema.auditLog.entityId, one.id)));
    expect(history.filter((h) => h.reason?.startsWith('Переданы дела: '))).toHaveLength(1);
  });

  it('блокировка: прямой запрос отказан, пока есть дела; вместе с передачей — всё сразу', async () => {
    const direct = await refused(
      await call('POST', `/api/staff/${one.id}/block`, owner, { version: one.version }),
      409,
    );
    expect(direct.code).toBe('handover_needed');
    expect(await active(one.id)).toBe(true);
    await ok(await send(one, { block: true }));
    expect(await active(one.id)).toBe(false);
    expect((await preview(one.id)).contractors).toEqual([]);
  });

  it('серии задач уходят вместе с задачами', async () => {
    const [series] = await db()
      .insert(schema.taskSeries)
      .values({
        orgId: f.a.orgId,
        title: 'Сверка каждый месяц',
        categoryCode: 'КАТ-001',
        executorEmployeeId: one.id,
        authorEmployeeId: chief(),
        confirm: false,
        unit: 'month',
        monthMode: 'date',
        startDate: '2026-10-30',
        nextDate: '2026-10-30',
      })
      .returning({ id: schema.taskSeries.id });
    expect((await preview(one.id)).series).toBe(1);
    const res = HandoverDone.parse(await ok(await send(one, { block: true })));
    // Задача без контрагента и серия; задача своего контрагента ушла вместе с ним.
    expect(res.to.find((x) => x.id === chief())!.tasks).toBe(2);
    const [after] = await db()
      .select({ to: schema.taskSeries.executorEmployeeId, state: schema.taskSeries.state })
      .from(schema.taskSeries)
      .where(eq(schema.taskSeries.id, series!.id));
    expect(after).toEqual({ to: chief(), state: 'active' });
    expect(await active(one.id)).toBe(false);
  });

  it('отказ — и ничего не передано: нет получателя, сам себе, заблокированный, чужой, изменился список', async () => {
    const no = async (body: Record<string, unknown>, status: number, code: string) =>
      expect((await refused(await send(one, { block: true, ...body }), status)).code).toBe(code);
    await no({ reports: null }, 400, 'handover_to');
    await no({ tasks: null }, 400, 'handover_to');
    await no({ projects: null }, 400, 'handover_to');
    await no({ tasks: one.id }, 400, 'transfer_same');
    await no({ tasks: MISSING }, 400, 'employee_not_found');
    await no({ tasks: f.people['acc-b']!.employeeId }, 400, 'employee_not_found');
    await no({ contractors: [{ id: one.own, to: chief() }] }, 409, 'handover_changed');
    await no(
      {
        contractors: [one.own, one.archived, one.other].map((id) => ({ id, to: chief() })),
      },
      409,
      'handover_changed',
    );
    await no({ version: one.version + 1 }, 409, 'record_changed');
    const off = await leaving();
    await ok(await send(off, { block: true }));
    await no({ tasks: off.id }, 400, 'handover_blocked');
    expect(await active(one.id)).toBe(true);
    expect((await preview(one.id)).contractors).toHaveLength(2);
  });

  it('два одновременных нажатия: передано один раз, второе — отказ', async () => {
    const both = await Promise.all([send(one), send(one)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const failed = await refused(
      both.find((r) => r.status === 409)!,
      409,
    );
    expect(failed.code).toBe('handover_empty');
  });

  it('право «Сотрудники и роли» и чужая организация', async () => {
    expect((await call('GET', `/api/staff/${one.id}/handover`, acc)).status).toBe(403);
    expect((await send(one, {}, acc)).status).toBe(403);
    expect((await call('GET', `/api/staff/${one.id}/handover`, ownerB)).status).toBe(404);
    expect((await send(one, {}, ownerB)).status).toBe(404);
    // Кадровик с правом передаёт, но владельца не блокирует и ничего ему не числится.
    await ok(await send(one, {}, hr));
  });
});
