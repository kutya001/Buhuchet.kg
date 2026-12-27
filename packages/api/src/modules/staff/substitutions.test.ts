import { loadReminderData, schema, withOrgContext } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { addDays, bishkekDate } from '@buhuchet/domain';
import {
  ApiError,
  ContractorList,
  ContractorSummary,
  EmployeeList,
  MeResponse,
  Substitutions,
  TaskList,
} from '@buhuchet/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';
import { substitutionsJob } from './substitutions-job';

/**
 * Заместитель на время отпуска (доработки 26.12.2026, П4; прототип modules/deputy.js): назначить, предложить,
 * подтвердить, завершить; что видит заместитель и когда перестаёт; блокировка; чужая организация. Доступ
 * считает база по своим часам, окно — часы приложения (18.10.2026), поэтому срок накрывает оба дня.
 */
const FROM = '2026-10-01';
const TO = addDays([bishkekDate(new Date()), '2026-10-18'].sort().at(-1)!, 5);

describe.skipIf(!databaseAvailable())('Заместитель на время отпуска', () => {
  let f: Awaited<ReturnType<typeof createStaffFixture>>;
  let owner: string;
  let acc: string;
  let senior: string;
  let ownerB: string;
  let seq = 100;

  const idOf = (login: string) => f.people[login]!.employeeId;
  const contractor = async (login: string) => {
    const [row] = await f.t.admin.db
      .insert(schema.contractors)
      .values({
        orgId: f.a.orgId,
        name: `ОсОО «Отпуск ${seq}»`,
        inn: `0374409743${String(seq++).padStart(4, '0')}`,
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-01-15',
        responsibleEmployeeId: idOf(login),
      })
      .returning();
    return row!;
  };
  const call = (
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    cookie: string,
    body?: unknown,
  ) => apiRequest(f.app, method, `/api/${path}`, cookie, body);
  const ok = async (res: Response) => {
    expect(res.status, await res.clone().text()).toBe(200);
    return Substitutions.parse(await res.json()).rows;
  };
  const refused = async (res: Response) => {
    const { error } = ApiError.parse(await res.json());
    return { status: res.status, code: error.code, message: error.message };
  };
  const plan = (substitute: string, patch: object = {}) => ({
    substituteId: idOf(substitute),
    from: FROM,
    to: TO,
    note: 'отпуск',
    ...patch,
  });
  const assign = async (absent: string, substitute: string, patch: object = {}) =>
    (
      await ok(
        await call('POST', `staff/${idOf(absent)}/substitutions`, owner, plan(substitute, patch)),
      )
    )[0]!;
  const bells = async (login: string) =>
    (
      await f.t.admin.db
        .select({ text: schema.bellNotifications.text })
        .from(schema.bellNotifications)
        .innerJoin(schema.employees, eq(schema.employees.userId, schema.bellNotifications.userId))
        .where(
          and(eq(schema.employees.id, idOf(login)), eq(schema.bellNotifications.event, 'stand_in')),
        )
        .orderBy(asc(schema.bellNotifications.createdAt), asc(schema.bellNotifications.id))
    ).map((x) => x.text);
  const reasons = async (login: string) =>
    (
      await f.t.admin.db
        .select({ reason: schema.auditLog.reason })
        .from(schema.auditLog)
        .where(
          and(eq(schema.auditLog.entity, 'employee'), eq(schema.auditLog.entityId, idOf(login))),
        )
        .orderBy(asc(schema.auditLog.id))
    ).map((x) => x.reason);

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    [owner, acc, senior, ownerB] = (await Promise.all(
      ['owner-a', 'acc-a', 'senior-a', 'owner-b'].map((x) => signIn(f.app, x, TEST_PASSWORD)),
    )) as [string, string, string, string];
  });
  beforeEach(async () => {
    await f.t.admin.db.delete(schema.employeeSubstitutions);
    await f.t.admin.db.delete(schema.bellNotifications);
  });
  afterAll(async () => {
    await f?.t.drop();
  });

  it('в дни замещения заместитель видит и ведёт чужие дела, после «Завершить» — уже нет', async () => {
    const cp = await contractor('acc-a');
    const own = async () =>
      ContractorList.parse(
        await (await call('GET', 'contractors?tab=mine', senior)).json(),
      ).items.map((r) => r.id);
    expect((await call('GET', `contractors/${cp.id}`, senior)).status).toBe(404);
    expect(await own()).not.toContain(cp.id);

    const row = await assign('acc-a', 'senior-a');
    expect(row).toMatchObject({ from: FROM, to: TO, status: 'active', note: 'отпуск' });
    expect((await call('GET', `contractors/${cp.id}`, senior)).status).toBe(200);
    expect(await own()).toContain(cp.id);
    const me = MeResponse.parse(await (await call('GET', 'auth/me', senior)).json());
    expect(me.employee!.actingFor).toEqual([
      { id: idOf('acc-a'), name: expect.any(String), to: TO },
    ]);
    // Столбец и плашка «Замещаю», строка под именем в списке сотрудников.
    const by = await call(
      'GET',
      `contractors?filters=${encodeURIComponent(JSON.stringify({ acting: { type: 'enum', vals: [idOf('acc-a')] } }))}`,
      senior,
    );
    expect(ContractorList.parse(await by.json()).items.map((r) => r.id)).toEqual([cp.id]);
    const summary = ContractorSummary.parse(
      await (await call('GET', 'contractors/summary', senior)).json(),
    );
    expect(summary.acting).toBe(1);
    const staff = EmployeeList.parse(await (await call('GET', 'staff?size=all', owner)).json());
    const standIn = (login: string) => staff.items.find((e) => e.id === idOf(login))!.standIn;
    expect(standIn('acc-a')).toMatchObject({ kind: 'away', to: TO });
    expect(standIn('senior-a')).toMatchObject({ kind: 'acting', names: [expect.any(String)] });
    // Ответственный в данных не меняется, и сам отсутствующий дела видит.
    const [after] = await f.t.admin.db
      .select()
      .from(schema.contractors)
      .where(eq(schema.contractors.id, cp.id));
    expect(after!.responsibleEmployeeId).toBe(idOf('acc-a'));
    expect((await call('GET', `contractors/${cp.id}`, acc)).status).toBe(200);

    expect((await bells('senior-a'))[0]).toMatch(/замеща/i);
    expect(await bells('acc-a')).toHaveLength(1);
    expect((await reasons('acc-a')).at(-1)).toMatch(/^Назначен заместитель: .+ \(отпуск\)$/);
    expect((await reasons('senior-a')).at(-1)).toMatch(/^Назначен заместитель: /);

    await ok(
      await call('POST', `staff/substitutions/${row.id}/end`, owner, { version: row.version }),
    );
    expect((await call('GET', `contractors/${cp.id}`, senior)).status).toBe(404);
    expect((await bells('senior-a')).join('\n')).toContain('Завершено раньше срока');
  });

  it('срок ещё не начался или уже прошёл — чужих дел не видно; изменили срок — сразу действует', async () => {
    const cp = await contractor('acc-a');
    const seen = async () => (await call('GET', `contractors/${cp.id}`, senior)).status;
    const row = await assign('acc-a', 'senior-a', {
      from: addDays(TO, 1),
      to: addDays(TO, 3),
    });
    expect(await seen()).toBe(404);
    const [changed] = await ok(
      await call('PUT', `staff/substitutions/${row.id}`, owner, {
        from: FROM,
        to: TO,
        note: '',
        version: row.version,
      }),
    );
    expect(await seen()).toBe(200);
    expect(
      await refused(
        await call('PUT', `staff/substitutions/${row.id}`, owner, {
          from: FROM,
          to: TO,
          note: '',
          version: row.version,
        }),
      ),
    ).toMatchObject({ status: 409, code: 'record_changed' });
    expect(changed!.version).toBe(row.version + 1);
    await f.t.admin.db
      .update(schema.employeeSubstitutions)
      .set({ fromDate: '2026-01-01', toDate: '2026-01-31' });
    expect(await seen()).toBe(404);
  });

  it('первый и последний день — видно, накануне и на следующий день — «не найден»', async () => {
    const cp = await contractor('acc-a');
    await assign('acc-a', 'senior-a');
    // «Сегодня» доступа — день базы: двигаем срок, а не часы.
    const today = bishkekDate(new Date());
    const at = async (from: number, to: number) => {
      await f.t.admin.db
        .update(schema.employeeSubstitutions)
        .set({ fromDate: addDays(today, from), toDate: addDays(today, to) });
      return (await call('GET', `contractors/${cp.id}`, senior)).status;
    };
    expect(await at(1, 5)).toBe(404);
    expect(await at(0, 5)).toBe(200);
    expect(await at(-5, 0)).toBe(200);
    expect(await at(-5, -1)).toBe(404);
  });

  it('действует роль заместителя: сумм без права не видно, проектов отсутствующего и клиентов третьего сотрудника — тоже', async () => {
    const [cp, third] = [await contractor('acc-a'), await contractor('chief-a')];
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({
        features: sql`${schema.orgSettings.features} || '{"fee":true,"projects":true}'::jsonb`,
      })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    await f.t.admin.db.insert(schema.contractorTariffs).values({
      orgId: f.a.orgId,
      contractorId: cp.id,
      amount: 700_000,
      period: 'M',
      validFrom: '2026-01-01',
    });
    const [project] = await f.t.admin.db
      .insert(schema.projects)
      .values({
        orgId: f.a.orgId,
        contractorId: cp.id,
        name: 'Проект отпуска',
        startsOn: '2026-10-01',
        endsOn: '2026-12-31',
        leadEmployeeId: idOf('acc-a'),
      })
      .returning();
    await f.t.admin.db.insert(schema.projectMembers).values({
      orgId: f.a.orgId,
      projectId: project!.id,
      employeeId: idOf('acc-a'),
    });
    const hr = await signIn(f.app, 'hr-a', TEST_PASSWORD);
    const status = async (path: string, cookie: string) => (await call('GET', path, cookie)).status;
    const tariff = async (cookie: string) =>
      ((await (await call('GET', `contractors/${cp.id}`, cookie)).json()) as { tariff: unknown })
        .tariff;
    expect(await status(`projects/${project!.id}`, acc)).toBe(200);

    const row = await assign('acc-a', 'senior-a');
    expect(await tariff(owner)).toMatchObject({ amount: 700_000 });
    expect(await tariff(senior)).toBeNull();
    expect(await status(`contractors/${third.id}`, senior)).toBe(404);
    await ok(
      await call('POST', `staff/substitutions/${row.id}/end`, owner, { version: row.version }),
    );

    // Право «Просматривать проекты» у заместителя есть, но проекты в замещение не входят.
    await assign('acc-a', 'hr-a');
    expect(await status(`contractors/${cp.id}`, hr)).toBe(200);
    expect(await status(`projects/${project!.id}`, hr)).toBe(404);
  });

  it('напоминания об отчётах и задачах в дни замещения — заместителю, потом снова ответственному', async () => {
    const cp = await contractor('acc-a');
    const [task] = await f.t.admin.db
      .insert(schema.tasks)
      .values({
        orgId: f.a.orgId,
        title: 'Напомнить в отпуске',
        categoryCode: (await f.t.admin.db.select().from(schema.taskCategories).limit(1))[0]!.code,
        executorEmployeeId: idOf('acc-a'),
        authorEmployeeId: idOf('hr-a'),
        contractorId: cp.id,
        term: 'day',
        confirm: false,
        dueDate: '2026-10-19',
      })
      .returning();
    const [report] = await f.t.admin.db
      .insert(schema.reports)
      .values({
        orgId: f.a.orgId,
        contractorId: cp.id,
        reportTypeCode: 't1m',
        period: 'M',
        act: 'sub',
        periodStart: '2026-09-01',
        dueBase: '2026-10-19',
        dueDate: '2026-10-19',
        responsibleEmployeeId: idOf('acc-a'),
      })
      .returning();
    const doer = async (day: string) => {
      const data = await withOrgContext(f.deps.db, { orgId: f.a.orgId, kind: 'job' }, (tx) =>
        loadReminderData(tx, day),
      );
      const due = data.reports.find((x) => x.id === report!.id)!;
      return [
        data.tasks.find((x) => x.id === task!.id)!.executorId,
        due.responsibleId,
        due.contractorResponsibleId,
      ];
    };
    await assign('acc-a', 'senior-a', { to: '2026-10-18' });
    expect(await doer('2026-10-18')).toEqual(Array(3).fill(idOf('senior-a')));
    expect(await doer('2026-10-19')).toEqual(Array(3).fill(idOf('acc-a')));
  });

  it('задачи отсутствующего: заместитель видит их в «Моих» и отмечает выполненными', async () => {
    const [task] = await f.t.admin.db
      .insert(schema.tasks)
      .values({
        orgId: f.a.orgId,
        title: 'Сверить акт в отпуске',
        categoryCode: (await f.t.admin.db.select().from(schema.taskCategories).limit(1))[0]!.code,
        executorEmployeeId: idOf('acc-a'),
        authorEmployeeId: idOf('hr-a'),
        term: 'day',
        confirm: false,
        dueDate: '2026-10-20',
      })
      .returning();
    const done = () => call('POST', `tasks/${task!.id}/done`, senior, {});
    expect((await done()).status).not.toBe(200);
    await assign('acc-a', 'senior-a');
    const list = TaskList.parse(await (await call('GET', 'tasks?tab=mine', senior)).json());
    expect(list.items.map((r) => r.id)).toContain(task!.id);
    const res = await done();
    expect(res.status, await res.clone().text()).toBe(200);
  });

  it('предложение ждёт подтверждения: дел ещё не видно; подтвердили — видно; отклонить — с причиной', async () => {
    const cp = await contractor('acc-a');
    const [mine] = await ok(
      await call('POST', `staff/${idOf('acc-a')}/substitutions`, acc, {
        ...plan('senior-a'),
        propose: true,
      }),
    );
    expect(mine!.status).toBe('proposed');
    expect((await call('GET', `contractors/${cp.id}`, senior)).status).toBe(404);
    expect(await bells('senior-a')).toEqual([]);
    expect(
      (await call('POST', `staff/substitutions/${mine!.id}/confirm`, acc, { version: 1 })).status,
    ).toBe(403);
    await ok(
      await call('POST', `staff/substitutions/${mine!.id}/confirm`, owner, {
        version: mine!.version,
      }),
    );
    expect((await call('GET', `contractors/${cp.id}`, senior)).status).toBe(200);
    // Подтверждённое сам сотрудник не завершает: это право «Сотрудники и роли».
    expect(
      (
        await call('POST', `staff/substitutions/${mine!.id}/end`, acc, {
          version: mine!.version + 1,
        })
      ).status,
    ).toBe(403);

    await f.t.admin.db.delete(schema.employeeSubstitutions);
    // Дни накрывают сегодня: после отказа доступа всё равно нет.
    const again = { ...plan('senior-a'), propose: true };
    const [second] = await ok(
      await call('POST', `staff/${idOf('acc-a')}/substitutions`, acc, again),
    );
    await ok(
      await call('POST', `staff/substitutions/${second!.id}/decline`, owner, {
        version: second!.version,
        reason: 'он сам в отпуске',
      }),
    );
    expect((await bells('acc-a')).join('\n')).toContain('он сам в отпуске');
    expect((await call('GET', `contractors/${cp.id}`, senior)).status).toBe(404);
    const [third] = await ok(
      await call('POST', `staff/${idOf('acc-a')}/substitutions`, acc, again),
    );
    // Без права — только свой блок: чужие замещения коллеги с примечаниями параметром не получить.
    const other = await assign('hr-a', 'senior-a', { note: 'больничный' }).catch(() => null);
    const end = await call(
      'POST',
      `staff/substitutions/${third!.id}/end?of=${idOf('senior-a')}`,
      acc,
      { version: third!.version },
    );
    expect(await end.clone().text()).not.toContain('больничный');
    expect((await ok(end))[0]!.status).toBe('ended');
    expect(other).not.toBeNull();
  });

  it('один заместитель на дату, без цепочек; чужое без права — отказ; предлагать можно только на себя', async () => {
    await assign('acc-a', 'senior-a');
    const post = (absent: string, substitute: string, cookie = owner, patch: object = {}) =>
      call('POST', `staff/${idOf(absent)}/substitutions`, cookie, plan(substitute, patch));
    expect(await refused(await post('acc-a', 'hr-a'))).toMatchObject({
      status: 400,
      code: 'substitution',
      message: expect.stringMatching(/^На эти дни уже назначен /),
    });
    expect((await refused(await post('hr-a', 'acc-a'))).message).toContain('сам отсутствует');
    expect((await refused(await post('senior-a', 'hr-a'))).message).toContain(
      'сначала завершите то замещение',
    );
    expect((await post('acc-a', 'hr-a', acc)).status).toBe(403);
    expect((await post('senior-a', 'hr-a', acc, { propose: true })).status).toBe(403);
    expect((await call('GET', `staff/${idOf('senior-a')}/substitutions`, acc)).status).toBe(403);
  });

  it('два назначения сразу: второе отказано, а не записано', async () => {
    const res = await Promise.all(
      ['senior-a', 'hr-a'].map((x) =>
        call('POST', `staff/${idOf('acc-a')}/substitutions`, owner, plan(x)),
      ),
    );
    expect(res.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  it('чужая организация замещений не видит и не меняет', async () => {
    const row = await assign('acc-a', 'senior-a');
    expect((await call('GET', `staff/${idOf('acc-a')}/substitutions`, ownerB)).status).toBe(404);
    expect(
      (await call('POST', `staff/substitutions/${row.id}/end`, ownerB, { version: row.version }))
        .status,
    ).toBe(404);
    const body = { version: row.version, from: FROM, to: TO, note: '', reason: 'нет' };
    for (const [method, tail] of [
      ['PUT', ''],
      ['POST', '/confirm'],
      ['POST', '/decline'],
    ] as const) {
      const res = await call(method, `staff/substitutions/${row.id}${tail}`, ownerB, body);
      expect(res.status, tail).toBe(404);
    }
  });

  it('кого замещает сотрудник, роль приложения базу напрямую не спрашивает', async () => {
    const [row] = await f.t.admin.db.execute<{ app: boolean; pub: boolean }>(sql`
      select has_function_privilege('buhuchet_app', 'app.acting_for(uuid)', 'execute') as app,
             has_function_privilege('public', 'app.acting_for(uuid)', 'execute') as pub`);
    expect(row).toEqual({ app: false, pub: false });
  });

  it('заблокировали заместителя — замещение закончено, второй сотрудник узнал', async () => {
    await assign('acc-a', 'hr-a');
    const [hr] = await f.t.admin.db
      .select()
      .from(schema.employees)
      .where(eq(schema.employees.id, idOf('hr-a')));
    const res = await call('POST', `staff/${hr!.id}/block`, owner, { version: hr!.version });
    expect(res.status, await res.clone().text()).toBe(200);
    const [row] = await ok(await call('GET', `staff/${idOf('acc-a')}/substitutions`, owner));
    expect(row).toMatchObject({
      status: 'ended',
      endReason: expect.stringContaining('заблокирован'),
    });
    expect((await bells('acc-a')).join('\n')).toContain('заблокирован');
  });

  it('последний день прошёл: расписание пишет «закончилось», неподтверждённое закрывает; повтор — ничего', async () => {
    const actor = f.a.ownerUserId;
    const values = { orgId: f.a.orgId, createdBy: actor, absentEmployeeId: idOf('acc-a') };
    const rows = await f.t.admin.db
      .insert(schema.employeeSubstitutions)
      .values([
        {
          ...values,
          substituteEmployeeId: idOf('senior-a'),
          fromDate: '2026-09-01',
          toDate: '2026-09-10',
          status: 'active',
          assignedBy: actor,
        },
        {
          ...values,
          substituteEmployeeId: idOf('senior-a'),
          fromDate: '2026-09-12',
          toDate: '2026-09-15',
          status: 'proposed',
        },
      ])
      .returning();
    const deps = f.deps;
    const run = () => substitutionsJob.run(deps, deps.clock.now());
    expect(await run()).toBe(2);
    expect(await run()).toBe(0);
    const after = await f.t.admin.db
      .select()
      .from(schema.employeeSubstitutions)
      .where(
        inArray(
          schema.employeeSubstitutions.id,
          rows.map((r) => r.id),
        ),
      )
      .orderBy(asc(schema.employeeSubstitutions.fromDate));
    expect(after.map((r) => [r.status, r.endReason])).toEqual([
      ['ended', 'Срок закончился'],
      ['declined', 'Не подтвердили до конца срока'],
    ]);
    expect((await reasons('acc-a')).at(-1)).toMatch(/^Замещение закончилось: /);
  });
});
