import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { ApiError, CpBulkParamsResult } from '@buhuchet/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';
import { CP_PARAMS_RATE_LIMIT } from './bulk-params';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/*
 * «Изменить параметры» у выбранных контрагентов (доработки 03.12.2026, часть Б, П2; прототип v189
 * `cpParamsDlg`): право «Массово изменять параметры контрагентов», право каждого параметра, область
 * «Свои», чужая организация, «Что изменится» без записи и запись одной транзакцией с пометкой
 * «массовое изменение» в истории. Сегодня в тестах — 18.10.2026: идущий месяц — октябрь 2026.
 */
describe.skipIf(!databaseAvailable())('Контрагенты: «Изменить параметры» у выбранных', () => {
  let f: Fixture;
  let owner: string;
  let chief: string;
  let acc: string;
  let ownerB: string;
  let innSeq = 700;

  const employee = (login: string) => f.people[login]!.employeeId;
  const nextInn = () => `0374409741${String(innSeq++).padStart(4, '0')}`;
  const failure = async (res: Response) => ApiError.parse(await res.json()).error;
  const post = (cookie: string, body: unknown) =>
    apiRequest(f.app, 'POST', '/api/contractors/bulk-params', cookie, body);
  const ok = async (res: Response) => {
    expect(res.status, await res.clone().text()).toBe(200);
    return CpBulkParamsResult.parse(await res.json());
  };

  async function contractor(
    responsible = employee('acc-a'),
    patch: Partial<typeof schema.contractors.$inferInsert> = {},
  ) {
    const [row] = await f.t.admin.db
      .insert(schema.contractors)
      .values({
        orgId: f.a.orgId,
        name: `ОсОО «Параметры ${innSeq}»`,
        inn: nextInn(),
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        gked: '46.34.0',
        startDate: '2026-01-15',
        responsibleEmployeeId: responsible,
        ...patch,
      })
      .returning({ id: schema.contractors.id });
    return row!.id;
  }

  const rowsOf = (ids: string[]) =>
    f.t.admin.db
      .select({
        id: schema.contractors.id,
        paysTo: schema.contractors.paysTo,
        oneSum: schema.contractors.oneSum,
        needReceiptFile: schema.contractors.needReceiptFile,
        needPayFile: schema.contractors.needPayFile,
        responsible: schema.contractors.responsibleEmployeeId,
        status: schema.contractors.serviceStatus,
        version: schema.contractors.version,
      })
      .from(schema.contractors)
      .where(inArray(schema.contractors.id, ids))
      .orderBy(asc(schema.contractors.id));

  const historyOf = (id: string) =>
    f.t.admin.db
      .select({
        entity: schema.auditLog.entity,
        action: schema.auditLog.action,
        changes: schema.auditLog.changes,
      })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.contractorId, id))
      .orderBy(asc(schema.auditLog.id));

  const periodsOf = async (id: string) =>
    (
      await f.t.admin.db
        .select({
          from: schema.contractorServicePeriods.fromMonth,
          to: schema.contractorServicePeriods.toMonth,
        })
        .from(schema.contractorServicePeriods)
        .where(eq(schema.contractorServicePeriods.contractorId, id))
        .orderBy(asc(schema.contractorServicePeriods.fromMonth))
    ).map((p) => `${p.from.slice(0, 7)}–${p.to ? p.to.slice(0, 7) : '…'}`);

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: { fee: true, taxpay: true, cppage: true } })
      .where(inArray(schema.orgSettings.orgId, [f.a.orgId, f.b.orgId]));
    // Бухгалтеру (область «Свои», права «Видеть контрагентов» и «Создавать и изменять») — новое право.
    await f.t.admin.db.insert(schema.rolePermissions).values({
      orgId: f.a.orgId,
      roleId: f.templateRole(f.a, 'acc'),
      permissionId: 'cpBulk',
    });
    [owner, chief, acc, ownerB] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'chief-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
      signIn(f.app, 'owner-b', TEST_PASSWORD),
    ]);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('без права «Массово изменять параметры контрагентов» — 403, даже со всеми правами параметров', async () => {
    const id = await contractor();
    const res = await post(chief, { ids: [id], values: { pays: 'org' }, apply: true });
    expect(res.status).toBe(403);
    expect((await rowsOf([id]))[0]!.paysTo).toBe('emp');
  });

  it('параметр без своего права — 403 целиком, ничего не меняется', async () => {
    const id = await contractor();
    for (const values of [
      { svc: 'pause' },
      { page: 'on' },
      { one: true },
      { resp: employee('chief-a') },
    ]) {
      const res = await post(acc, {
        ids: [id],
        values: { pays: 'org', ...values },
        month: '2026-11',
        apply: true,
      });
      // «Ответственный» — хватит «Создавать и изменять контрагентов»: у бухгалтера оно есть.
      if ('resp' in values) {
        const out = await ok(res);
        expect(out.applied).toBe(true);
        continue;
      }
      expect(res.status, JSON.stringify(values)).toBe(403);
      expect((await failure(res)).code).toBe('forbidden');
    }
    // До последнего запроса (с ответственным) ничего не менялось: история — только его.
    const writes = (await historyOf(id)).filter((h) => h.changes.some((c) => c.field === 'bulk'));
    expect(writes.map((h) => h.changes.map((c) => c.field).sort())).toEqual([
      ['bulk', 'paysTo'],
      ['bulk', 'responsibleEmployeeId'],
    ]);
  });

  it('«Свои»: чужой контрагент среди выбранных — 404, не меняется ни один', async () => {
    const mine = await contractor();
    const other = await contractor(employee('chief-a'));
    const res = await post(acc, { ids: [mine, other], values: { needf: true }, apply: true });
    expect(res.status).toBe(404);
    expect((await failure(res)).code).toBe('contractor_not_found');
    expect((await rowsOf([mine, other])).map((r) => r.needReceiptFile)).toEqual([false, false]);
    // И «Что изменится» не показывает чужого.
    expect((await post(acc, { ids: [other], values: { needf: true }, apply: false })).status).toBe(
      404,
    );
  });

  it('чужая организация: контрагенты А для владельца Б — 404, ничего не меняется', async () => {
    const id = await contractor();
    const before = await rowsOf([id]);
    const res = await post(ownerB, {
      ids: [id],
      values: { pays: 'org', needf: true },
      apply: true,
    });
    expect(res.status).toBe(404);
    expect(await rowsOf([id])).toEqual(before);
    expect(await historyOf(id)).toEqual([]);
    // Свой контрагент Б вместе с контрагентом А — отказ целиком, свой тоже не меняется.
    const own = await contractor(employee('acc-b'), { orgId: f.b.orgId });
    const mixed = await post(ownerB, { ids: [own, id], values: { needf: true }, apply: true });
    expect(mixed.status).toBe(404);
    expect((await rowsOf([own, id])).map((r) => r.needReceiptFile)).toEqual([false, false]);
    expect(await historyOf(own)).toEqual([]);
    // Ответственный — сотрудник другой организации: как несуществующий, ничего не меняется.
    const alien = await post(owner, {
      ids: [id],
      values: { needf: true, resp: employee('acc-b') },
      apply: true,
    });
    expect(alien.status).toBe(400);
    expect(await failure(alien)).toMatchObject({
      code: 'validation_failed',
      details: { field: 'resp' },
    });
    expect(await rowsOf([id])).toEqual(before);
  });

  it('«Что изменится» ничего не пишет; «Применить» — одной записью истории на параметр с пометкой', async () => {
    const a = await contractor();
    const same = await contractor(employee('acc-a'), { paysTo: 'org' });
    const archived = await contractor(employee('acc-a'), { serviceStatus: 'archived' });
    const oneOff = await contractor(employee('acc-a'), { kind: 'oneoff' });
    const ids = [a, same, archived, oneOff];
    const values = { pays: 'org', one: true, resp: employee('chief-a') };

    const preview = await ok(await post(owner, { ids, values, apply: false }));
    expect(preview).toMatchObject({ selected: 4, changed: 3, applied: false });
    expect(preview.counts).toEqual([
      { param: 'pays', n: 2 },
      { param: 'one', n: 2 },
      { param: 'resp', n: 3 },
    ]);
    const skip = (id: string) =>
      preview.skipped.filter((s) => s.id === id).map((s) => `${s.param}:${s.reason}`);
    expect(skip(a)).toEqual([]);
    expect(skip(same)).toEqual(['pays:same']);
    expect(skip(archived)).toEqual(['pays:archived', 'one:archived', 'resp:archived']);
    expect(skip(oneOff)).toEqual(['one:one_off']);
    expect(preview.skipped[0]!.name).toMatch(/^ОсОО «Параметры/);
    expect((await rowsOf(ids)).every((r) => r.responsible === employee('acc-a'))).toBe(true);
    expect(await historyOf(a)).toEqual([]);

    const done = await ok(await post(owner, { ids, values, apply: true }));
    expect(done).toMatchObject({ selected: 4, changed: 3, applied: true });
    const after = new Map((await rowsOf(ids)).map((r) => [r.id, r]));
    expect(after.get(a)).toMatchObject({
      paysTo: 'org',
      oneSum: true,
      responsible: employee('chief-a'),
    });
    expect(after.get(archived)).toMatchObject({ paysTo: 'emp', responsible: employee('acc-a') });
    expect(after.get(oneOff)).toMatchObject({ paysTo: 'org', oneSum: false });
    const entries = (await historyOf(a)).filter((h) => h.entity === 'contractor');
    expect(entries.map((h) => h.changes.map((c) => c.field).sort())).toEqual([
      ['bulk', 'oneSum', 'paysTo'],
      ['bulk', 'responsibleEmployeeId'],
    ]);
    expect(await historyOf(archived)).toEqual([]);
    // Повтор: всё уже так — меняться некому.
    const again = await ok(await post(owner, { ids, values, apply: true }));
    expect(again.changed).toBe(0);
  });

  it('страница: у каждого свой код; выключение — с пометкой; архивному не включается', async () => {
    const a = await contractor();
    const b = await contractor();
    const archived = await contractor(employee('acc-a'), { serviceStatus: 'archived' });
    const on = await ok(
      await post(owner, { ids: [a, b, archived], values: { page: 'on' }, apply: true }),
    );
    expect(on.changed).toBe(2);
    expect(on.skipped).toEqual([
      expect.objectContaining({ id: archived, param: 'page', reason: 'archived' }),
    ]);
    const pages = await f.t.admin.db
      .select({ id: schema.contractorPages.contractorId, code: schema.contractorPages.code })
      .from(schema.contractorPages)
      .where(inArray(schema.contractorPages.contractorId, [a, b, archived]));
    expect(pages).toHaveLength(2);
    expect(pages.every((p) => /^\d{6}$/.test(p.code))).toBe(true);
    expect(new Set(pages.map((p) => p.code)).size).toBe(2);
    const off = await ok(await post(owner, { ids: [a], values: { page: 'off' }, apply: true }));
    expect(off.changed).toBe(1);
    const page = (await historyOf(a)).filter((h) => h.entity === 'contractor_page');
    expect(page.map((h) => [h.action, h.changes.some((c) => c.field === 'bulk')])).toEqual([
      ['page_on', true],
      ['page_off', true],
    ]);
  });

  it('обслуживание: приостановить с месяца и возобновить; запланированное и обслуживаемое — пропуск', async () => {
    const a = await contractor();
    const b = await contractor();
    const paused = await ok(
      await post(owner, { ids: [a, b], values: { svc: 'pause' }, month: '2026-12', apply: true }),
    );
    expect(paused.changed).toBe(2);
    expect(await periodsOf(a)).toEqual(['2026-01–2026-11']);
    // Приостановка уже запланирована — второй раз пропуск; «Возобновить» — тоже: обслуживается.
    const twice = await ok(
      await post(owner, { ids: [a], values: { svc: 'pause' }, month: '2026-12', apply: false }),
    );
    expect(twice.skipped.map((s) => s.reason)).toEqual(['pause_planned']);
    const resume = await ok(
      await post(owner, { ids: [a], values: { svc: 'resume' }, apply: false }),
    );
    expect(resume.skipped.map((s) => s.reason)).toEqual(['serving']);

    // Приостановлен с идущего месяца — возобновление со следующего (хотя бы месяц паузы).
    const c = await contractor();
    await ok(
      await post(owner, { ids: [c], values: { svc: 'pause' }, month: '2026-10', apply: true }),
    );
    expect(await periodsOf(c)).toEqual(['2026-01–2026-09']);
    expect((await rowsOf([c]))[0]!.status).toBe('paused');
    await ok(await post(owner, { ids: [c], values: { svc: 'resume' }, apply: true }));
    expect(await periodsOf(c)).toEqual(['2026-01–2026-09', '2026-11–…']);
    const svc = (await historyOf(c)).filter((h) =>
      h.changes.some((x) => x.field === 'servicePeriods'),
    );
    expect(svc).toHaveLength(2);
    expect(svc.every((h) => h.changes.some((x) => x.field === 'bulk' && x.to === true))).toBe(true);
  });

  it('функция параметра выключена — 403 с её кодом', async () => {
    const id = await contractor();
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: { fee: false, taxpay: false, cppage: false } })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    try {
      for (const [values, code] of [
        [{ pays: 'org' }, 'taxpay_off'],
        [{ needf: true }, 'taxpay_off'],
        [{ page: 'on' }, 'cppage_off'],
      ] as const) {
        const res = await post(owner, { ids: [id], values, apply: true });
        expect(res.status).toBe(403);
        expect((await failure(res)).code).toBe(code);
      }
      // «Платит одной суммой» при включённой «Деньги на налоги», но выключенной «Обслуживание».
      await f.t.admin.db
        .update(schema.orgSettings)
        .set({ features: { fee: false, taxpay: true, cppage: true } })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
      const res = await post(owner, { ids: [id], values: { one: true }, apply: true });
      expect(res.status).toBe(403);
      expect((await failure(res)).code).toBe('fee_off');
      expect((await rowsOf([id]))[0]!.oneSum).toBe(false);
    } finally {
      await f.t.admin.db
        .update(schema.orgSettings)
        .set({ features: { fee: true, taxpay: true, cppage: true } })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
    }
  });

  it('«Файл при оплате налога» (прототип v194): нужны «Учёт оплаты налогов» и «Файлы в карточках»', async () => {
    const a = await contractor();
    const archived = await contractor(employee('acc-a'), { serviceStatus: 'archived' });
    const features = (files: boolean) =>
      f.t.admin.db
        .update(schema.orgSettings)
        .set({ features: { fee: true, taxpay: true, cppage: true, files } })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
    // «Файлы в карточках» выключены — 403 с её кодом, ничего не меняется.
    const off = await post(owner, { ids: [a], values: { needpf: true }, apply: true });
    expect(off.status).toBe(403);
    expect((await failure(off)).code).toBe('files_off');
    expect((await rowsOf([a]))[0]!.needPayFile).toBe(false);
    await features(true);
    try {
      const done = await ok(
        await post(owner, { ids: [a, archived], values: { needpf: true }, apply: true }),
      );
      expect(done).toMatchObject({ selected: 2, changed: 1, applied: true });
      expect(done.counts).toEqual([{ param: 'needpf', n: 1 }]);
      expect(done.skipped).toEqual([
        expect.objectContaining({ id: archived, param: 'needpf', reason: 'archived' }),
      ]);
      const rows = new Map((await rowsOf([a, archived])).map((r) => [r.id, r.needPayFile]));
      expect(rows.get(a)).toBe(true);
      expect(rows.get(archived)).toBe(false);
      const entries = (await historyOf(a)).filter((h) => h.entity === 'contractor');
      expect(entries.map((h) => h.changes.map((c) => c.field).sort())).toEqual([
        ['bulk', 'needPayFile'],
      ]);
      // Повтор: уже требуется — меняться некому.
      const again = await ok(
        await post(owner, { ids: [a], values: { needpf: true }, apply: false }),
      );
      expect(again.skipped.map((x) => x.reason)).toEqual(['same']);
    } finally {
      await features(false);
    }
  });

  it('заблокированный ответственный — 400, остальные параметры не записываются', async () => {
    const id = await contractor();
    await f.t.admin.db
      .update(schema.employees)
      .set({ active: false })
      .where(eq(schema.employees.id, employee('hr-a')));
    try {
      const res = await post(owner, {
        ids: [id],
        values: { pays: 'org', needf: true, resp: employee('hr-a') },
        apply: true,
      });
      expect(res.status).toBe(400);
      expect((await failure(res)).code).toBe('responsible_inactive');
      expect((await rowsOf([id]))[0]).toMatchObject({ paysTo: 'emp', needReceiptFile: false });
    } finally {
      await f.t.admin.db
        .update(schema.employees)
        .set({ active: true })
        .where(eq(schema.employees.id, employee('hr-a')));
    }
  });

  it('неверные данные — 400', async () => {
    const id = await contractor();
    for (const body of [
      { ids: [], values: { pays: 'org' }, apply: false },
      { ids: [id, id], values: { pays: 'org' }, apply: false },
      { ids: [id], values: {}, apply: false },
      { ids: [id], values: { pays: 'all' }, apply: false },
      { ids: [id], values: { svc: 'pause' }, apply: false },
      { ids: [id], values: { svc: 'pause' }, month: '2026-09', apply: false },
      { ids: [id], values: { name: 'x' }, apply: false },
      { ids: Array.from({ length: 501 }, () => id), values: { pays: 'org' }, apply: false },
      // 501 разный номер — предел сам по себе, без повторов.
      {
        ids: Array.from({ length: 501 }, () => crypto.randomUUID()),
        values: { pays: 'org' },
        apply: false,
      },
    ]) {
      const res = await post(owner, body);
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(400);
    }
    const res = await post(owner, { ids: [id], values: { resp: id }, apply: false });
    expect(res.status).toBe(400);
    expect(await failure(res)).toMatchObject({
      code: 'validation_failed',
      details: { field: 'resp' },
    });
  });

  it('«Применить» по очереди: идёт прежнее — 429 «ещё идёт», за час уже 60 — 429; «Далее» без слота', async () => {
    const { userId } = f.people['acc-a']!;
    const mine = and(
      eq(schema.rateLimits.kind, CP_PARAMS_RATE_LIMIT.kind),
      eq(schema.rateLimits.subject, userId),
    );
    const id = await contractor();
    const body = { ids: [id], values: { pays: 'org' } };
    await f.t.admin.db.delete(schema.rateLimits).where(mine);
    await f.t.admin.db.insert(schema.rateLimits).values({
      kind: CP_PARAMS_RATE_LIMIT.kind,
      subject: userId,
      busyUntil: new Date(Date.now() + 60_000),
    });
    const busy = await post(acc, { ...body, apply: true });
    expect(busy.status).toBe(429);
    expect((await failure(busy)).code).toBe('cp_params_busy');
    expect((await ok(await post(acc, { ...body, apply: false }))).changed).toBe(1);
    expect((await rowsOf([id]))[0]!.paysTo).toBe('emp');
    // Другой сотрудник в это время применяет своё.
    expect((await ok(await post(owner, { ...body, apply: true }))).changed).toBe(1);
    await f.t.admin.db.update(schema.rateLimits).set({ busyUntil: null }).where(mine);
    await f.t.admin.db.insert(schema.rateLimits).values(
      Array.from({ length: CP_PARAMS_RATE_LIMIT.max - 1 }, () => ({
        kind: CP_PARAMS_RATE_LIMIT.kind,
        subject: userId,
        at: new Date(Date.now() - 30 * 60_000),
      })),
    );
    const limited = await post(acc, { ...body, values: { needf: true }, apply: true });
    expect(limited.status).toBe(429);
    expect((await failure(limited)).code).toBe('cp_params_limit');
    expect((await rowsOf([id]))[0]!.needReceiptFile).toBe(false);
    await f.t.admin.db.delete(schema.rateLimits).where(mine);
  });

  it('без входа — 401', async () => {
    const res = await apiRequest(f.app, 'POST', '/api/contractors/bulk-params', undefined, {
      ids: [],
      values: {},
      apply: false,
    });
    expect(res.status).toBe(401);
  });
});
