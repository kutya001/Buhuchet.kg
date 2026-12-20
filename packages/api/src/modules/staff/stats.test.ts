import { eq } from 'drizzle-orm';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { EmployeeList, listQueryParams, type ListQuery } from '@buhuchet/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/**
 * «Сотрудники»: столбцы «Контрагентов», «Просрочено», «Несданных» (аудит 06.12, Н-97; прототип
 * modules/staff.js `empStats`) — считает сервер, по всей организации и без чужой.
 */
describe.skipIf(!databaseAvailable())('Сотрудники: нагрузка в списке (Н-97)', () => {
  let f: Fixture;
  let owner: string;
  // «Сегодня» тестов API (fixedClock в src/testing.ts).
  const past = '2026-10-10';
  const later = '2026-10-25';

  const list = async (query: Partial<ListQuery>) => {
    const params = new URLSearchParams(
      listQueryParams({ sort: undefined, page: 1, size: 25, filters: {}, ...query }),
    );
    const res = await apiRequest(f.app, 'GET', `/api/staff?${params}`, owner);
    expect(res.status, await res.clone().text()).toBe(200);
    return EmployeeList.parse(await res.json());
  };

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    owner = await signIn(f.app, 'owner-a', TEST_PASSWORD);
    const acc = f.people['acc-a']!.employeeId;
    let inn = 3744097401000;
    const contractor = async (
      orgId: string,
      values: Partial<typeof schema.contractors.$inferInsert> = {},
    ) => {
      inn += 1;
      const [row] = await f.t.admin.db
        .insert(schema.contractors)
        .values({
          orgId,
          name: `ОсОО «Нагрузка ${inn}»`,
          inn: `0${inn}`,
          phone: '+996505890076',
          formCode: 'ФС-01',
          regimeCode: 'РЕЖ-01',
          startDate: '2026-01-15',
          ...values,
        })
        .returning({ id: schema.contractors.id });
      return row!.id;
    };
    const cp = await contractor(f.a.orgId, { responsibleEmployeeId: acc });
    const paused = await contractor(f.a.orgId, {
      responsibleEmployeeId: acc,
      serviceStatus: 'paused',
    });
    // Архивный в «Контрагентов» не входит.
    await contractor(f.a.orgId, { responsibleEmployeeId: acc, serviceStatus: 'archived' });
    let month = 0;
    const report = (values: Partial<typeof schema.reports.$inferInsert>) => {
      month += 1;
      return {
        orgId: f.a.orgId,
        contractorId: cp,
        responsibleEmployeeId: acc,
        reportTypeCode: 't1m',
        period: 'M' as const,
        act: 'sub' as const,
        periodStart: `2025-${String(month).padStart(2, '0')}-01`,
        dueBase: past,
        dueDate: past,
        ...values,
      };
    };
    await f.t.admin.db.insert(schema.reports).values([
      // Просрочен и не сдан.
      report({}),
      report({ status: 'needs_fix' }),
      // Не сдан, срок впереди.
      report({ dueBase: later, dueDate: later }),
      // Не сдан, срок прошёл, но контрагент приостановлен — не просрочен.
      report({ contractorId: paused }),
      // «Уплата» без сдачи — просрочки сдачи нет, но отчёт несданный.
      report({ act: 'pay' }),
      // Сдан, «Не требуется», прежняя версия уточнённого — не считаются.
      report({ status: 'submitted' }),
      report({ status: 'not_required' }),
      report({ superseded: true }),
      // Доработки 20.12.2026, П5, «Сдано в этом месяце»: без отметки сотрудника — ответственному,
      // с отметкой — тому, кто отметил; прошлый месяц не считается.
      report({ status: 'submitted', submittedOn: '2026-10-05' }),
      report({
        status: 'submitted',
        submittedOn: '2026-10-06',
        submittedBy: f.people['chief-a']!.userId,
      }),
      report({ status: 'submitted', submittedOn: '2026-09-30' }),
    ]);
    // «Задач открыто»: открытые задачи, где сотрудник исполнитель.
    const task = (status: 'todo' | 'in_progress' | 'done') => ({
      orgId: f.a.orgId,
      title: `Задача ${status}`,
      categoryCode: 'КАТ-001',
      executorEmployeeId: acc,
      authorEmployeeId: acc,
      dueDate: later,
      confirm: false,
      status,
    });
    await f.t.admin.db
      .insert(schema.tasks)
      .values([task('todo'), task('in_progress'), task('done')]);
    // «Фото профиля»: есть у бухгалтера.
    await f.t.admin.db
      .update(schema.employees)
      .set({ photoKey: `org/${f.a.orgId}/employees/${acc}/photo/1.webp` })
      .where(eq(schema.employees.id, acc));
    // Чужая организация: контрагент и просроченный отчёт на сотрудника Б не влияют на А.
    const foreign = await contractor(f.b.orgId, {
      responsibleEmployeeId: f.people['acc-b']!.employeeId,
    });
    await f.t.admin.db.insert(schema.reports).values(
      report({
        orgId: f.b.orgId,
        contractorId: foreign,
        responsibleEmployeeId: f.people['acc-b']!.employeeId,
      }),
    );
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('у каждого сотрудника — контрагенты без архивных, просроченные и несданные отчёты', async () => {
    const page = await list({});
    const acc = page.items.find((e) => e.id === f.people['acc-a']!.employeeId)!;
    expect(acc.stats).toEqual({ cps: 2, overdue: 2, open: 5, tasks: 2, done: 1 });
    expect(acc.photo).toMatch(/^[0-9a-f]{12}$/);
    const own = page.items.find((e) => e.fullName === 'Владелец owner-a')!;
    expect(own.stats).toEqual({ cps: 0, overdue: 0, open: 0, tasks: 0, done: 0 });
    expect(own.photo).toBeNull();
    // Отметил «Сдан» главный бухгалтер — отчёт в его «Сдано в этом месяце», а не у ответственного.
    const chief = page.items.find((e) => e.id === f.people['chief-a']!.employeeId)!;
    expect(chief.stats).toMatchObject({ done: 1 });
  });

  it('по столбцам сортирует и фильтрует сервер', async () => {
    const top = await list({ sort: { key: 'overdue', dir: 'desc' } });
    expect(top.items[0]!.id).toBe(f.people['acc-a']!.employeeId);
    const filtered = await list({ filters: { cps: { type: 'num', from: 1 } } });
    expect(filtered.items.map((e) => e.id)).toEqual([f.people['acc-a']!.employeeId]);
    const withPhoto = await list({ filters: { photo: { type: 'enum', vals: ['yes'] } } });
    expect(withPhoto.items.map((e) => e.id)).toEqual([f.people['acc-a']!.employeeId]);
    const busy = await list({ filters: { tasks: { type: 'num', from: 1 } } });
    expect(busy.items.map((e) => e.id)).toEqual([f.people['acc-a']!.employeeId]);
  });
});
