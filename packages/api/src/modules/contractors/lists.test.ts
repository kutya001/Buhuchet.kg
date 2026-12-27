import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { ApiError, ContractorList, ContractorLists, ContractorSummary } from '@buhuchet/shared';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiRequest,
  createStaffFixture,
  createTestDeps,
  signIn,
  TEST_PASSWORD,
} from '../../testing';
import { contractorNoticesJob } from './notices-job';

/**
 * Контакты и договоры контрагента списком (доработки 26.12.2026, П10; прототип modules/cp-lists.js): основной и
 * действующий, зеркало в карточке и списке, поиск, напоминание о конце договора, права и чужая организация.
 * Сегодня — 18.10.2026.
 */
describe.skipIf(!databaseAvailable())('Контакты и договоры контрагента', () => {
  let f: Awaited<ReturnType<typeof createStaffFixture>>;
  let owner: string;
  let acc: string;
  let senior: string;
  let ownerB: string;
  let seq = 100;

  const contractor = async (login = 'acc-a', patch: object = {}) => {
    const [row] = await f.t.admin.db
      .insert(schema.contractors)
      .values({
        orgId: f.a.orgId,
        name: `ОсОО «Список ${seq}»`,
        inn: `0374409742${String(seq++).padStart(4, '0')}`,
        phone: '+996505890076',
        contact: 'Прежний контакт',
        contractNo: '1/26',
        contractDate: '2026-01-10',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-01-15',
        responsibleEmployeeId: f.people[login]!.employeeId,
        ...patch,
      })
      .returning();
    return row!;
  };
  const call = (
    method: 'POST' | 'PUT' | 'DELETE' | 'GET',
    path: string,
    cookie: string,
    body?: unknown,
  ) => apiRequest(f.app, method, `/api/contractors/${path}`, cookie, body);
  const ok = async (res: Response) => {
    expect(res.status, await res.clone().text()).toBe(200);
    return ContractorLists.parse(await res.json());
  };
  const refused = async (res: Response) => ({
    status: res.status,
    code: ApiError.parse(await res.json()).error.code,
  });
  const record = async (id: string) =>
    (await f.t.admin.db.select().from(schema.contractors).where(eq(schema.contractors.id, id)))[0]!;
  const reasons = async (id: string) =>
    (
      await f.t.admin.db
        .select({ reason: schema.auditLog.reason })
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.entity, 'contractor'), eq(schema.auditLog.entityId, id)))
        .orderBy(asc(schema.auditLog.id))
    ).map((x) => x.reason);
  const person = (patch: object = {}) => ({
    name: 'Осмонова Айжан',
    title: 'Директор',
    phone: '+996555100200',
    email: 'aizhan@example.kg',
    main: false,
    ...patch,
  });
  const deal = (patch: object = {}) => ({
    no: '45/26',
    signedOn: '2026-10-01',
    endsOn: '2026-11-10',
    current: true,
    ...patch,
  });

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    [owner, acc, senior, ownerB] = (await Promise.all(
      ['owner-a', 'acc-a', 'senior-a', 'owner-b'].map((x) => signIn(f.app, x, TEST_PASSWORD)),
    )) as [string, string, string, string];
  });
  afterAll(async () => {
    await f?.t.drop();
  });

  it('прежние телефон и договор — первыми строками; второй контакт, смена основного, удаление', async () => {
    const cp = await contractor();
    const first = await ok(await call('GET', `${cp.id}/lists`, acc));
    expect(first.contacts).toEqual([
      expect.objectContaining({ name: 'Прежний контакт', phone: '+996505890076', main: true }),
    ]);
    expect(first.contracts).toEqual([
      expect.objectContaining({ no: '1/26', signedOn: '2026-01-10', endsOn: null, current: true }),
    ]);

    const two = await ok(await call('POST', `${cp.id}/contacts`, acc, person()));
    expect(two.contacts.map((x) => [x.name, x.main])).toEqual([
      ['Прежний контакт', true],
      ['Осмонова Айжан', false],
    ]);
    expect((await record(cp.id)).phone).toBe('+996505890076');
    // Поиск списка находит по телефону любого контакта.
    const found = await apiRequest(f.app, 'GET', '/api/contractors?q=555100200&qcols=phone', acc);
    expect(ContractorList.parse(await found.json()).items.map((x) => x.id)).toContain(cp.id);

    const x = two.contacts[1]!;
    const main = await ok(
      await call(
        'PUT',
        `${cp.id}/contacts/${x.id}`,
        acc,
        person({ main: true, version: x.version }),
      ),
    );
    expect(main.contacts.map((y) => [y.name, y.main])).toEqual([
      ['Осмонова Айжан', true],
      ['Прежний контакт', false],
    ]);
    expect(await record(cp.id)).toMatchObject({
      phone: '+996555100200',
      contact: 'Осмонова Айжан',
    });

    // Снять отметку с основного нельзя: она остаётся; удалить основной раньше других — отказ.
    const now = main.contacts[0]!;
    const kept = await ok(
      await call(
        'PUT',
        `${cp.id}/contacts/${x.id}`,
        acc,
        person({ title: '', version: now.version }),
      ),
    );
    expect(kept.contacts[0]).toMatchObject({ id: x.id, main: true, title: '' });
    const del = (id: string, version: number) =>
      call('DELETE', `${cp.id}/contacts/${id}?version=${version}`, acc);
    expect(await refused(await del(x.id, kept.contacts[0]!.version))).toEqual({
      status: 409,
      code: 'contact_main',
    });
    const old = kept.contacts[1]!;
    expect((await ok(await del(old.id, old.version))).contacts).toHaveLength(1);
    expect(await reasons(cp.id)).toEqual([
      'Добавлен контакт: Осмонова Айжан, Директор, +996 555 100 200, aizhan@example.kg',
      expect.stringContaining('Основной контакт: Прежний контакт'),
      expect.stringContaining('Контакт изменён: Осмонова Айжан, Директор'),
      expect.stringContaining('Удалён контакт: Прежний контакт'),
    ]);
  });

  it('окно контакта: ошибки полей, чужая версия, предел 10', async () => {
    const cp = await contractor();
    const add = (patch: object) => call('POST', `${cp.id}/contacts`, acc, person(patch));
    for (const [patch, code] of [
      [{ name: '' }, 'contact_name'],
      [{ email: 'нет' }, 'contact_email'],
      [{ phone: '+996505890076' }, 'contact_phone_dup'],
      [{ phone: '+99655' }, 'phone_invalid'],
    ] as const) {
      expect(await refused(await add(patch))).toEqual({ status: 400, code });
    }
    for (let i = 0; i < 9; i++) await ok(await add({ phone: `+99655510020${i}` }));
    expect(await refused(await add({ phone: '' }))).toEqual({ status: 409, code: 'list_full' });
    const { contacts } = await ok(await call('GET', `${cp.id}/lists`, acc));
    const x = contacts[1]!;
    const put = (version: number) =>
      call(
        'PUT',
        `${cp.id}/contacts/${x.id}`,
        acc,
        person({ phone: x.phone, title: 'Юрист', version }),
      );
    await ok(await put(x.version));
    expect(await refused(await put(x.version))).toEqual({ status: 409, code: 'record_changed' });
  });

  it('договоры: новый действующий, «Договор до», плашка, файл, напоминание один раз', async () => {
    const cp = await contractor('acc-a');
    const fileId = crypto.randomUUID();
    const [file] = await f.t.admin.db
      .insert(schema.files)
      .values({
        orgId: f.a.orgId,
        name: 'Договор 45.pdf',
        id: fileId,
        sizeBytes: 10,
        contentType: 'application/pdf',
        storageKey: `org/${f.a.orgId}/files/${fileId}`,
        state: 'ready',
        sourceKind: 'contractor',
        contractorId: cp.id,
        sourceId: cp.id,
        createdBy: f.people['acc-a']!.userId,
      })
      .returning({ id: schema.files.id });
    const other = await contractor('acc-a');
    expect(
      await refused(await call('POST', `${other.id}/contracts`, owner, deal({ fileId: file!.id }))),
    ).toEqual({ status: 400, code: 'contract_file' });

    const saved = await ok(
      await call('POST', `${cp.id}/contracts`, owner, deal({ fileId: file!.id })),
    );
    expect(saved.contracts.map((x) => [x.no, x.current, x.file?.name])).toEqual([
      ['45/26', true, 'Договор 45.pdf'],
      ['1/26', false, undefined],
    ]);
    expect(await record(cp.id)).toMatchObject({ contractNo: '45/26', contractDate: '2026-10-01' });
    expect((await reasons(cp.id)).at(-1)).toBe(
      'Добавлен договор: № 45/26 от 01.10.2026, до 10.11.2026, действующий. Прежний № 1/26 от 10.01.2026 больше не действующий',
    );
    const list = await apiRequest(
      f.app,
      'GET',
      `/api/contractors?filters=${encodeURIComponent(JSON.stringify({ contractSoon: { type: 'enum', vals: ['yes'] } }))}`,
      acc,
    );
    expect(ContractorList.parse(await list.json()).items).toEqual([
      expect.objectContaining({ id: cp.id, contractEnds: '2026-11-10', contractSoon: true }),
    ]);
    const summary = await apiRequest(f.app, 'GET', '/api/contractors/summary', acc);
    expect(ContractorSummary.parse(await summary.json()).contractSoon).toBe(1);

    const run = () => contractorNoticesJob.run(f.deps, f.deps.clock.now());
    expect(await run()).toBe(1);
    expect(await run()).toBe(0);
    const [bell] = await f.t.admin.db
      .select()
      .from(schema.bellNotifications)
      .where(eq(schema.bellNotifications.event, 'contract_end'));
    expect(bell).toMatchObject({ userId: f.people['acc-a']!.userId, contractorId: cp.id });
    expect(bell!.text).toContain('№ 45/26 от 01.10.2026');

    // Удалить действующий: договора в карточке больше нет, файл остаётся.
    const x = saved.contracts[0]!;
    const after = await ok(
      await call('DELETE', `${cp.id}/contracts/${x.id}?version=${x.version}`, owner),
    );
    expect(after.contracts.map((y) => y.current)).toEqual([false]);
    expect(await record(cp.id)).toMatchObject({ contractNo: '', contractDate: null });
    const files = await f.t.admin.db
      .select({ state: schema.files.state })
      .from(schema.files)
      .where(eq(schema.files.id, file!.id));
    expect(files).toEqual([{ state: 'ready' }]);
  });

  it('договор меняют и делают действующим; устаревшая версия и чужая организация — отказ; последний день — своё напоминание, пока сотрудника замещают — заместителю', async () => {
    const cp = await contractor('acc-a');
    const { contracts } = await ok(
      await call('POST', `${cp.id}/contracts`, acc, deal({ current: false })),
    );
    const x = contracts.find((y) => y.no === '45/26')!;
    const put = (cookie: string, patch: object = {}) =>
      call(
        'PUT',
        `${cp.id}/contracts/${x.id}`,
        cookie,
        deal({ no: '46/26', endsOn: '2026-10-18', version: x.version, ...patch }),
      );
    expect((await put(ownerB)).status).toBe(404);
    expect((await put(senior)).status).toBe(403);
    const now = (await ok(await put(acc))).contracts;
    expect(now.map((y) => [y.no, y.endsOn, y.current])).toEqual([
      ['46/26', '2026-10-18', true],
      ['1/26', null, false],
    ]);
    expect(await record(cp.id)).toMatchObject({ contractNo: '46/26' });
    expect(await refused(await put(acc))).toEqual({ status: 409, code: 'record_changed' });
    expect(
      (await call('DELETE', `${cp.id}/contracts/${x.id}?version=${now[0]!.version}`, ownerB))
        .status,
    ).toBe(404);

    await f.t.admin.db.insert(schema.employeeSubstitutions).values({
      orgId: f.a.orgId,
      createdBy: f.a.ownerUserId,
      assignedBy: f.a.ownerUserId,
      absentEmployeeId: f.people['acc-a']!.employeeId,
      substituteEmployeeId: f.people['senior-a']!.employeeId,
      fromDate: '2026-10-18',
      toDate: '2026-10-18',
      status: 'active',
    });
    try {
      await contractorNoticesJob.run(f.deps, f.deps.clock.now());
    } finally {
      await f.t.admin.db.delete(schema.employeeSubstitutions);
    }
    const bells = await f.t.admin.db
      .select()
      .from(schema.bellNotifications)
      .where(
        and(
          eq(schema.bellNotifications.event, 'contract_end'),
          eq(schema.bellNotifications.contractorId, cp.id),
        ),
      );
    expect(bells.map((b) => b.userId)).toEqual([f.people['senior-a']!.userId]);
  });

  it('права, область, архив и чужая организация', async () => {
    const cp = await contractor('hr-a');
    const { contacts } = await ok(await call('GET', `${cp.id}/lists`, owner));
    const path = `${cp.id}/contacts/${contacts[0]!.id}`;
    // Бухгалтер со своими контрагентами чужого не видит и не меняет, другая организация — тоже.
    for (const cookie of [acc, ownerB]) {
      expect((await call('GET', `${cp.id}/lists`, cookie)).status).toBe(404);
      expect((await call('POST', `${cp.id}/contacts`, cookie, person())).status).toBe(404);
      expect((await call('DELETE', `${path}?version=1`, cookie)).status).toBe(404);
      expect((await call('POST', `${cp.id}/contracts`, cookie, deal())).status).toBe(404);
    }
    // Старший бухгалтер без права «Создавать и изменять контрагентов» — только просмотр.
    const own = await contractor('senior-a');
    await ok(await call('GET', `${own.id}/lists`, senior));
    expect((await call('POST', `${own.id}/contacts`, senior, person())).status).toBe(403);
    // Строка другого контрагента по чужому адресу — нет такой.
    const mine = await contractor('hr-a');
    expect(
      (await call('DELETE', `${mine.id}/contacts/${contacts[0]!.id}?version=1`, owner)).status,
    ).toBe(404);
    const archived = await contractor('hr-a', { serviceStatus: 'archived' });
    expect(await refused(await call('POST', `${archived.id}/contacts`, owner, person()))).toEqual({
      status: 409,
      code: 'contractor_archived',
    });
  });
});
