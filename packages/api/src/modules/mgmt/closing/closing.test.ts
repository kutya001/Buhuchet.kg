import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  ClosingCard,
  ClosingCreated,
  ClosingHistory,
  ClosingList,
  ClosingMoved,
  ClosingMoveForm,
  ClosingSummary,
  ClosingTab,
  MgmtClosedMonths,
} from '@buhuchet/shared';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  apiRequest,
  createStaffFixture,
  signIn,
  TEST_PASSWORD,
  unzipTexts,
  withRoleScopes,
} from '../../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/* Методы API закрытия месяца (правила v229 Н1–Н10, О1–О5). Сегодня в тестах — 18.10.2026, закрывают сентябрь. */
const URL = '/api/mgmt/closings';
const NOBODY = '00000000-0000-4000-8000-000000000000';

describe.skipIf(!databaseAvailable())('Закрытие месяца: методы API', () => {
  let f: Fixture;
  let owner = '';
  /** «Главный бухгалтер» с `maView` и `maClose`: закрывает, но не открывает. */
  let chief = '';
  let acc = '';
  let ownerB = '';
  let cp = '';

  const call = (method: Method, path: string, cookie: string, body?: unknown) =>
    apiRequest(f.app, method as 'GET', `${URL}${path}`, cookie, body);
  const read = async <T>(
    schemaOf: { parse: (x: unknown) => T },
    res: Response | Promise<Response>,
    status = 200,
  ): Promise<T> => {
    const r = await res;
    expect(r.status, await r.clone().text()).toBe(status);
    return schemaOf.parse(await r.json());
  };
  const refused = async (res: Response | Promise<Response>, status: number, code: string) => {
    const r = await res;
    expect(r.status, await r.clone().text()).toBe(status);
    expect(ApiError.parse(await r.json()).error.code).toBe(code);
  };
  const ok = async (res: Response | Promise<Response>) => {
    const r = await res;
    expect(r.status, await r.clone().text()).toBe(200);
  };
  const features = (orgId: string, on: Record<string, boolean>) =>
    f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: on as never, reportConfirm: false })
      .where(eq(schema.orgSettings.orgId, orgId));
  const grant = async (templateCode: string, rights: string[]) => {
    await f.t.admin.db
      .insert(schema.rolePermissions)
      .values(
        rights.map((permissionId) => ({
          orgId: f.a.orgId,
          roleId: f.templateRole(f.a, templateCode),
          permissionId,
        })),
      )
      .onConflictDoNothing();
  };
  const ON = { tasks: true, mgmt: true, taxpay: true, files: true };
  const create = (cookie = owner) => call('POST', '', cookie);
  const card = (id: string, cookie = owner) => read(ClosingCard, call('GET', `/${id}`, cookie));
  const task = async (title: string, dueDate: string, login = 'acc-a') => {
    const [row] = await f.t.admin.db
      .insert(schema.tasks)
      .values({
        orgId: f.a.orgId,
        title,
        categoryCode: 'КАТ-001',
        contractorId: cp,
        executorEmployeeId: f.people[login]!.employeeId,
        authorEmployeeId: f.people[login]!.employeeId,
        confirm: false,
        dueDate,
      } as typeof schema.tasks.$inferInsert)
      .returning({ id: schema.tasks.id });
    return row!.id;
  };
  /** Закрытый сентябрь. */
  const closed = async () => {
    const { id } = await read(ClosingCreated, create(), 201);
    await ok(call('POST', `/${id}/close`, owner, { version: 1 }));
    return card(id);
  };

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    await features(f.a.orgId, ON);
    await features(f.b.orgId, ON);
    await grant('chief', ['maView', 'maClose', 'export']);
    for (const orgId of [f.a.orgId, f.b.orgId])
      await f.t.admin.db.execute(
        sql`insert into firm_settings (org_id, since) values (${orgId}::uuid, '2026-09-01')`,
      );
    const [row] = await f.t.admin.db
      .insert(schema.contractors)
      .values({
        orgId: f.a.orgId,
        name: 'ОсОО «Ала-Тоо»',
        inn: '03744097401851',
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-07-01',
        feeDay: 15,
        responsibleEmployeeId: f.people['acc-a']!.employeeId,
        createdAt: new Date('2026-06-20T10:00:00+06:00'),
      })
      .returning({ id: schema.contractors.id });
    cp = row!.id;
    [owner, chief, acc, ownerB] = (await Promise.all(
      ['owner-a', 'chief-a', 'acc-a', 'owner-b'].map((l) => signIn(f.app, l, TEST_PASSWORD)),
    )) as [string, string, string, string];
  }, 60_000);
  beforeEach(async () => {
    await f.t.admin.db.execute(
      sql`truncate month_closing_events, month_closings, tasks, bell_notifications cascade`,
    );
  });
  afterAll(() => f?.t.drop());

  it('создать: новый — 201, второй раз — тот же документ; список, сводка и карточка', async () => {
    const made = await read(ClosingCreated, create(chief), 201);
    expect(made).toMatchObject({ month: '2026-09', created: true });
    expect(await read(ClosingCreated, create())).toEqual({ ...made, created: false });
    const list = await read(ClosingList, call('GET', '', chief));
    expect(list.items).toMatchObject([{ id: made.id, number: 1, month: '2026-09', version: 1 }]);
    const sum = await read(ClosingSummary, call('GET', '/summary', chief));
    expect(sum).toMatchObject({ month: '2026-09', closingId: made.id, closed: 0 });
    const d = await card(made.id, chief);
    expect(d.progress).toEqual(sum.progress);
    expect(d.can).toMatchObject({ close: true, open: false, pay: false });
    expect((await card(made.id)).can).toMatchObject({ close: true, open: true });
    expect(d.access).toEqual([]);
  });

  it('права: без входа 401, без «Видеть деньги и отчёты фирмы» 403, без «Закрывать период» — только смотреть', async () => {
    const { id } = await read(ClosingCreated, create(), 201);
    const views = [
      '',
      '/summary',
      '/values?col=state',
      `/${id}`,
      `/${id}/tabs/rep`,
      `/${id}/history`,
    ];
    for (const path of views) {
      expect((await call('GET', path, '')).status, path).toBe(401);
      expect((await call('GET', path, acc)).status, path).toBe(403);
    }
    for (const path of ['/export?cols=month,state', `/${id}/export`, `/${id}/move`])
      expect((await call('GET', path, acc)).status, path).toBe(403);
    await grant('acc', ['maView']);
    try {
      for (const path of views) expect((await call('GET', path, acc)).status, path).toBe(200);
      for (const [method, path, body] of [
        ['POST', '', undefined],
        ['POST', `/${id}/close`, { version: 1 }],
        ['DELETE', `/${id}`, { version: 1 }],
        ['GET', `/${id}/move`, undefined],
        ['POST', `/${id}/move`, { to: '2026-10-20', ids: [NOBODY] }],
      ] as [Method, string, unknown][])
        expect((await call(method, path, acc, body)).status, path).toBe(403);
    } finally {
      await f.t.admin.db
        .delete(schema.rolePermissions)
        .where(
          and(
            eq(schema.rolePermissions.roleId, f.templateRole(f.a, 'acc')),
            eq(schema.rolePermissions.permissionId, 'maView'),
          ),
        );
    }
  });

  it('открыть месяц, доступ к разделу и новые итоги — только владелец', async () => {
    const d = await closed();
    const v = d.version;
    const tries: [Method, string, unknown][] = [
      ['POST', 'reopen', { version: v, reason: 'Ошибка' }],
      ['PUT', 'access', { version: v, section: 'task', open: true, reason: 'Ошибка' }],
      ['POST', 'accept', { version: v }],
    ];
    for (const [method, path, body] of tries)
      await refused(call(method, `/${d.id}/${path}`, chief, body), 403, 'closing_owner_only');
    expect((await card(d.id)).version).toBe(v);
  });

  it('«Учёт» выключен — 403; чужой документ — 404, в чужом списке его нет', async () => {
    const d = await closed();
    expect((await read(ClosingList, call('GET', '', ownerB))).items).toEqual([]);
    const all: [Method, string, unknown][] = [
      ['GET', '', undefined],
      ['GET', '/tabs/cp', undefined],
      ['GET', '/history', undefined],
      ['GET', '/export', undefined],
      ['GET', '/move', undefined],
      ['POST', '/move', { to: '2026-10-20', ids: [NOBODY] }],
      ['POST', '/close', { version: d.version }],
      ['POST', '/reopen', { version: d.version, reason: 'Чужой' }],
      ['PUT', '/access', { version: d.version, section: 'task', open: true, reason: 'Чужой' }],
      ['POST', '/accept', { version: d.version }],
      ['DELETE', '', { version: d.version }],
    ];
    for (const [method, path, body] of all)
      expect((await call(method, `/${d.id}${path}`, ownerB, body)).status, path).toBe(404);
    await features(f.a.orgId, { ...ON, mgmt: false });
    try {
      for (const [method, path, body] of all)
        await refused(call(method, `/${d.id}${path}`, owner, body), 403, 'mgmt_off');
      for (const path of ['', '/summary', '/values?col=state', '/export?cols=month,state'])
        await refused(call('GET', path, owner), 403, 'mgmt_off');
      await refused(create(), 403, 'mgmt_off');
    } finally {
      await features(f.a.orgId, ON);
    }
    expect((await card(d.id)).version).toBe(d.version);
  });

  it('неверные данные — 400, устаревшая версия — 409, условия не выполнены — 409 со списком', async () => {
    const { id } = await read(ClosingCreated, create(), 201);
    for (const [method, path, body] of [
      ['POST', 'close', {}],
      ['POST', 'reopen', { version: 1, reason: '  ' }],
      ['PUT', 'access', { version: 1, section: 'task', open: true }],
      ['PUT', 'access', { version: 1, section: 'all', open: true, reason: 'x' }],
      ['POST', 'move', { to: 'завтра', ids: [NOBODY] }],
      ['POST', 'move', { to: '2026-10-20', ids: [] }],
    ] as [Method, string, unknown][])
      expect((await call(method, `/${id}/${path}`, owner, body)).status, path).toBe(400);
    expect((await call('GET', '/не-номер', owner)).status).toBe(400);
    await refused(call('POST', `/${id}/close`, owner, { version: 7 }), 409, 'record_changed');
    await task('Сверка', '2026-09-20');
    const res = await call('POST', `/${id}/close`, owner, { version: 1 });
    expect(res.status).toBe(409);
    expect(ApiError.parse(await res.json()).error).toMatchObject({
      code: 'closing_not_ready',
      details: { conditions: ['task'] },
    });
  });

  it('двое закрывают сразу — один документ, второй получает отказ; закрытый месяц не пускает запись', async () => {
    const both = await Promise.all([create(), create(chief)]);
    const ids = await Promise.all(both.map(async (r) => ClosingCreated.parse(await r.json()).id));
    expect(ids[0]).toBe(ids[1]);
    const id = ids[0]!;
    const res = await Promise.all(
      [owner, chief].map((who) => call('POST', `/${id}/close`, who, { version: 1 })),
    );
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    const d = await card(id);
    expect(d).toMatchObject({ status: 'closed', events: 1, diff: [] });
    expect(d.access.map((a) => a.section)).toContain('task');
    const late = await apiRequest(f.app, 'POST', '/api/tasks', owner, {
      title: 'Поздняя',
      description: '',
      categoryCode: 'КАТ-001',
      contractorId: cp,
      projectId: null,
      executorEmployeeId: f.people['acc-a']!.employeeId,
      term: 'day',
      dueDate: '2026-09-25',
      needFile: false,
      confirm: false,
    });
    await refused(late, 409, 'mgmt_month_closed');
  });

  it('доступ к разделу, «Принять новые итоги», история документа', async () => {
    const d = await closed();
    const set = async (open: boolean, reason = '') =>
      call('PUT', `/${d.id}/access`, owner, {
        version: (await card(d.id)).version,
        section: 'task',
        open,
        reason,
      });
    await ok(set(true, 'Забыли задачу'));
    const opened = await card(d.id);
    expect(opened.open).toEqual(['task']);
    expect(opened.access.find((a) => a.section === 'task')!.open).toMatchObject({
      reason: 'Забыли задачу',
    });
    const id = await task('Сверка', '2026-09-20');
    await refused(set(false), 409, 'closing_section_broken');
    expect((await card(d.id)).broken).toMatchObject([{ section: 'task' }]);
    await f.t.admin.db.update(schema.tasks).set({ status: 'done' }).where(eq(schema.tasks.id, id));
    await ok(set(false));
    const changed = await card(d.id);
    expect(changed).toMatchObject({ drift: true, diff: [{ key: 'task', from: 0, to: 1 }] });
    await ok(call('POST', `/${d.id}/accept`, owner, { version: changed.version }));
    expect(await card(d.id)).toMatchObject({ drift: false, diff: [] });
    await refused(
      call('POST', `/${d.id}/accept`, owner, { version: changed.version + 1 }),
      409,
      'closing_nothing',
    );
    await ok(
      call('POST', `/${d.id}/reopen`, owner, {
        version: changed.version + 1,
        reason: 'Не записали расход',
      }),
    );
    const h = await read(ClosingHistory, call('GET', `/${d.id}/history`, chief));
    expect(h.items.map((x) => x.kind)).toEqual([
      'created',
      'closed',
      'section_open',
      'section_shut',
      'totals_accepted',
      'reopened',
    ]);
    expect(h.items[4]!.diff).toEqual([{ key: 'task', from: 0, to: 1 }]);
    // Те же события — и в общей истории организации.
    const audit = await f.t.admin.db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entity, 'month_closing'), eq(schema.auditLog.entityId, d.id)));
    expect(audit).toHaveLength(6);
  });

  it('перенос задач: окно, новый срок, уведомление исполнителю, строка в документе', async () => {
    const one = await task('Сверка', '2026-09-10');
    const two = await task('Архив', '2026-09-20', 'hr-a');
    const { id } = await read(ClosingCreated, create(), 201);
    const form = await read(ClosingMoveForm, call('GET', `/${id}/move`, chief));
    expect(form.tasks.map((x) => x.id).sort()).toEqual([one, two].sort());
    await refused(
      call('POST', `/${id}/move`, chief, { to: '2026-09-30', ids: [one] }),
      400,
      'closing_move_date',
    );
    const moved = await read(
      ClosingMoved,
      call('POST', `/${id}/move`, chief, { to: form.by, ids: [one, two] }),
    );
    expect(moved.moved).toBe(2);
    const bells = await f.t.admin.db
      .select({ userId: schema.bellNotifications.userId, text: schema.bellNotifications.text })
      .from(schema.bellNotifications);
    expect(bells.map((b) => b.userId).sort()).toEqual(
      [f.people['acc-a']!.userId, f.people['hr-a']!.userId].sort(),
    );
    expect(bells.some((b) => b.text.includes('Сверка'))).toBe(true);
    const tab = await read(ClosingTab, call('GET', `/${id}/tabs/task`, owner));
    expect(tab.tab === 'task' && tab.moved.map((m) => m.to)).toEqual([form.by, form.by]);
    await ok(call('DELETE', `/${id}`, chief, { version: (await card(id)).version }));
    expect((await call('GET', `/${id}`, owner)).status).toBe(404);
  });

  it('строки разделов — по правам модулей, итог — по всей организации', async () => {
    await task('Моя', '2026-09-10', 'chief-a');
    await task('Чужая', '2026-09-20', 'hr-a');
    const { id } = await read(ClosingCreated, create(), 201);
    for (const tab of ['exp', 'ops', 'rep', 'task', 'kpi', 'cp']) {
      const x = await read(ClosingTab, call('GET', `/${id}/tabs/${tab}?all=1`, owner));
      expect(x.tab).toBe(tab);
    }
    const own = await read(ClosingTab, call('GET', `/${id}/tabs/task`, owner));
    expect(own.tab === 'task' && own.left.rows).toHaveLength(2);
    const allTasks = and(
      eq(schema.rolePermissions.roleId, f.templateRole(f.a, 'chief')),
      eq(schema.rolePermissions.permissionId, 'tasksAll'),
    );
    await f.t.admin.db.delete(schema.rolePermissions).where(allTasks);
    await withRoleScopes(
      f.t.admin.db,
      f.people['chief-a']!.employeeId,
      { cps: 'own' },
      async () => {
        const x = await read(ClosingTab, call('GET', `/${id}/tabs/task`, chief));
        expect(x.tab === 'task' && x.left.rows.map((r) => r.title)).toEqual(['Моя']);
        expect(x.tab === 'task' && x.left.hidden).toBe(1);
        const c = await read(ClosingTab, call('GET', `/${id}/tabs/cp`, chief));
        expect(c.tab === 'cp' && c.contractors).toMatchObject({ rows: [], hidden: 1 });
        expect((await card(id, chief)).figures).toMatchObject({ tasksLeft: 2, contractors: 1 });
      },
    );
    await grant('chief', ['tasksAll']);
  });

  it('деньги клиентов в итогах — только с «Просматривать финансовые операции»', async () => {
    const { id } = await read(ClosingCreated, create(), 201);
    expect((await card(id)).figures.clIn).toBe(0);
    const finView = and(
      eq(schema.rolePermissions.roleId, f.templateRole(f.a, 'chief')),
      eq(schema.rolePermissions.permissionId, 'finView'),
    );
    const had = await f.t.admin.db.delete(schema.rolePermissions).where(finView).returning();
    try {
      expect((await card(id, chief)).figures).toMatchObject({ clIn: null, clPay: null });
      const list = await read(ClosingList, call('GET', '', chief));
      expect(list.items[0]!.figures.clIn).toBeNull();
    } finally {
      if (had.length) await grant('chief', ['finView']);
    }
  });

  it('Excel: список и документ; без «Выгружать в Excel» — 403', async () => {
    const d = await closed();
    for (const path of ['/export?cols=month,state', `/${d.id}/export`]) {
      const res = await call('GET', path, owner);
      expect(res.status, await res.clone().text()).toBe(200);
      const texts = Object.values(unzipTexts(new Uint8Array(await res.arrayBuffer()))).join('');
      expect(texts).toContain('Закрыт');
    }
    await f.t.admin.db
      .delete(schema.rolePermissions)
      .where(
        and(
          eq(schema.rolePermissions.roleId, f.templateRole(f.a, 'chief')),
          eq(schema.rolePermissions.permissionId, 'export'),
        ),
      );
    try {
      for (const path of ['/export?cols=month,state', `/${d.id}/export`])
        expect((await call('GET', path, chief)).status).toBe(403);
    } finally {
      await grant('chief', ['export']);
    }
  });

  it('закрытые месяцы для кнопок других экранов: любому сотруднику, без цифр, только своей организации', async () => {
    const months = async (cookie: string) =>
      (await read(MgmtClosedMonths, call('GET', '/months', cookie))).months;
    expect((await apiRequest(f.app, 'GET', '/api/mgmt/closings/months')).status).toBe(401);
    expect(await months(acc)).toEqual([]);
    const d = await closed();
    expect(await months(acc)).toEqual([{ month: '2026-09', open: [] }]);
    await ok(
      call('PUT', `/${d.id}/access`, owner, {
        version: d.version,
        section: 'task',
        open: true,
        reason: 'Забыли задачу',
      }),
    );
    expect(await months(acc)).toEqual([{ month: '2026-09', open: ['task'] }]);
    expect(await months(ownerB)).toEqual([]);
    await features(f.a.orgId, { ...ON, mgmt: false });
    try {
      expect(await months(owner)).toEqual([]);
    } finally {
      await features(f.a.orgId, ON);
    }
  });
});
