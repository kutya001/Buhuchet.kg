import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  CalendarData,
  Contractor,
  ContractorPlacePast,
  ContractorPlaceSaved,
  ManualReportOptions,
  ReportMatrix,
} from '@buhuchet/shared';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/**
 * Места учёта контрагента (доработки 11.12.2026, места учёта, П1, П3; прототип v208 `plDlg`): добавить, изменить,
 * закрыть «по месяц»; отчёты места; ошибки окна; право, область и чужая организация. Сегодня — 18.10.2026.
 */
describe.skipIf(!databaseAvailable())('Места учёта контрагента: методы API', () => {
  let f: Fixture;
  let owner: string;
  let acc: string;
  let ownerB: string;
  let innSeq = 100;
  const nextInn = () => `0374409741${String(innSeq++).padStart(4, '0')}`;
  const employee = (login: string) => f.people[login]!.employeeId;
  const failure = async (res: Response) => ApiError.parse(await res.json()).error;

  /** Постоянный контрагент А (УГНС Ленинский) с Соцфондом и НДС с июля 2026. */
  async function contractor(
    responsible = employee('acc-a'),
    patch: Partial<typeof schema.contractors.$inferInsert> = {},
  ) {
    const [row] = await f.t.admin.db
      .insert(schema.contractors)
      .values({
        orgId: f.a.orgId,
        name: `ОсОО «Места ${innSeq}»`,
        inn: nextInn(),
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        gked: '46.34.0',
        taxOfficeCode: 'ugns-bishkek-lenin',
        startDate: '2026-01-15',
        responsibleEmployeeId: responsible,
        ...patch,
      })
      .returning({ id: schema.contractors.id });
    const id = row!.id;
    if ((patch.kind ?? 'regular') === 'regular') {
      for (const code of ['soc', 'nds']) {
        const res = await apiRequest(f.app, 'POST', '/api/assignments', owner, {
          contractorId: id,
          reportTypeCode: code,
          fromMonth: '2026-07-01',
          markPast: false,
        });
        expect(res.status, await res.clone().text()).toBe(201);
      }
    }
    return id;
  }
  const add = (cookie: string, id: string, body: Record<string, unknown>) =>
    apiRequest(f.app, 'POST', `/api/contractors/${id}/places`, cookie, {
      taxOffice: 'ugns-bishkek-perv',
      name: 'Склад',
      from: '2026-10',
      to: null,
      types: ['soc'],
      ...body,
    });
  const edit = (cookie: string, id: string, placeId: string, body: Record<string, unknown>) =>
    apiRequest(f.app, 'PUT', `/api/contractors/${id}/places/${placeId}`, cookie, body);
  const card = async (cookie: string, id: string) => {
    const res = await apiRequest(f.app, 'GET', `/api/contractors/${id}`, cookie);
    expect(res.status, await res.clone().text()).toBe(200);
    return Contractor.parse(await res.json());
  };
  const placeReports = (placeId: string) =>
    f.t.admin.db
      .select({
        type: schema.reports.reportTypeCode,
        start: schema.reports.periodStart,
        status: schema.reports.status,
      })
      .from(schema.reports)
      .where(eq(schema.reports.placeId, placeId))
      .orderBy(asc(schema.reports.periodStart));
  const history = (id: string) =>
    f.t.admin.db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entity, 'contractor'), eq(schema.auditLog.entityId, id)))
      .orderBy(asc(schema.auditLog.at));

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    [owner, acc, ownerB] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
      signIn(f.app, 'owner-b', TEST_PASSWORD),
    ]);
    const res = await apiRequest(f.app, 'POST', '/api/org-report-types/connect', owner, {
      connect: ['soc', 'nds'],
      disconnect: [],
    });
    expect(res.status, await res.clone().text()).toBe(200);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('П1, П3: «Добавить место учёта» → отчёты места, строка «Места учёта», история; повтор — без дублей', async () => {
    const id = await contractor();
    const before = await card(owner, id);
    expect(before.places).toEqual([]);
    // Окно места: только назначенные виды «по месту учёта» (Соцфонд — да, НДС — нет).
    expect(before.placeTypes).toEqual([expect.objectContaining({ code: 'soc', byPlace: 'yes' })]);
    const res = await add(acc, id, {});
    expect(res.status, await res.clone().text()).toBe(200);
    const saved = ContractorPlaceSaved.parse(await res.json());
    expect(saved.created).toBeGreaterThan(0);
    expect(saved.notRequired).toBe(0);
    const after = await card(owner, id);
    expect(after.places).toEqual([
      expect.objectContaining({
        id: saved.placeId,
        taxOffice: { code: 'ugns-bishkek-perv', name: expect.stringContaining('Первомайский') },
        area: expect.stringContaining('Первомайский'),
        name: 'Склад',
        from: '2026-10',
        to: null,
        types: ['soc'],
        typesText: 'Соцфонд',
        closed: false,
        version: 1,
      }),
    ]);
    const reports = await placeReports(saved.placeId);
    expect(reports.length).toBe(saved.created);
    expect(reports.every((r) => r.type === 'soc' && r.status === 'todo')).toBe(true);
    expect(reports.map((r) => r.start)).toContain('2026-10-01');
    const added = (await history(id)).at(-1)!;
    expect(added.changes).toEqual([
      {
        field: 'place',
        to: {
          text: expect.stringMatching(
            /^Добавлено место учёта: .*Первомайский.* · Склад с .*; сдаёт: Соцфонд$/,
          ),
          notRequired: 0,
        },
      },
    ]);
    // Второе действующее место в том же районе и основное УГНС — нельзя.
    const taken = await add(owner, id, {});
    expect(taken.status).toBe(400);
    expect(await failure(taken)).toMatchObject({ code: 'place_office_taken' });
    const main = await add(owner, id, { taxOffice: 'ugns-bishkek-lenin' });
    expect((await failure(main)).code).toBe('place_office_taken');
    // Основное УГНС нельзя сменить на район действующего места.
    const moved = await apiRequest(f.app, 'PATCH', `/api/contractors/${id}`, owner, {
      taxOfficeCode: 'ugns-bishkek-perv',
      version: after.version,
    });
    expect(moved.status, await moved.clone().text()).toBe(400);
    expect(await failure(moved)).toMatchObject({
      code: 'place_office_main',
      details: { field: 'taxOfficeCode' },
    });
  });

  it('П3: «По месяц» закрывает место — несданные отчёты после него «Не требуется»; снятый вид; версия', async () => {
    const id = await contractor();
    const { placeId } = ContractorPlaceSaved.parse(await (await add(owner, id, {})).json());
    const open = await placeReports(placeId);
    expect(open.map((r) => r.start)).toEqual(['2026-10-01', '2026-11-01']);
    const closed = await edit(owner, id, placeId, {
      taxOffice: 'ugns-bishkek-perv',
      name: 'Склад',
      from: '2026-10',
      to: '2026-10',
      types: ['soc'],
      version: 1,
    });
    expect(closed.status, await closed.clone().text()).toBe(200);
    expect(ContractorPlaceSaved.parse(await closed.json())).toMatchObject({
      placeId,
      created: 0,
      notRequired: 1,
    });
    expect((await placeReports(placeId)).map((r) => `${r.start} ${r.status}`)).toEqual([
      '2026-10-01 todo',
      '2026-11-01 not_required',
    ]);
    const [reason] = await f.t.admin.db
      .select({ reason: schema.statusHistory.reason })
      .from(schema.statusHistory)
      .innerJoin(schema.reports, eq(schema.reports.id, schema.statusHistory.entityId))
      .where(
        and(eq(schema.reports.placeId, placeId), eq(schema.statusHistory.toStatus, 'not_required')),
      );
    expect(reason?.reason).toMatch(/^место учёта .*Первомайский.*: вне срока действия$/);
    expect((await history(id)).at(-1)!.changes).toEqual([
      {
        field: 'place',
        to: { text: expect.stringMatching(/^Место учёта .*: по октябрь 2026$/), notRequired: 1 },
      },
    ]);
    // Старая версия — 409; закрытое место не мешает другому месту в том же районе.
    const stale = await edit(owner, id, placeId, {
      taxOffice: 'ugns-bishkek-perv',
      name: '',
      from: '2026-10',
      to: null,
      types: ['soc'],
      version: 1,
    });
    expect(stale.status).toBe(409);
    expect((await failure(stale)).code).toBe('record_changed');
    expect((await card(owner, id)).places?.[0]).toMatchObject({ to: '2026-10', closed: false });
  });

  it('ошибки окна — 400 с полем: нет УГНС, нет вида, вид не по месту учёта, «по» раньше «с»; разовый — 400', async () => {
    const id = await contractor();
    for (const [body, code, field] of [
      [{ taxOffice: '' }, 'place_office_required', 'taxOffice'],
      [{ taxOffice: 'ugns-nope' }, 'place_office_unknown', 'taxOffice'],
      [{ types: [] }, 'place_types_required', 'types'],
      [{ types: ['nds'] }, 'place_type_not_allowed', 'types'],
      [{ to: '2026-09' }, 'place_to_before_from', 'to'],
    ] as const) {
      const res = await add(owner, id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await failure(res)).toMatchObject({ code, details: { field } });
    }
    const bad = await add(owner, id, { from: '2026-13' });
    expect(bad.status).toBe(400);
    const oneoff = await contractor(employee('acc-a'), { kind: 'oneoff' });
    expect((await failure(await add(owner, oneoff, {}))).code).toBe('place_oneoff');
    expect((await card(owner, id)).places).toEqual([]);
  });

  it('П3: «Прошлые периоды» — что создаст галочка; «Сохранить» с галочкой создаёт их у места; повтор — пусто; право и область', async () => {
    const id = await contractor();
    const past = (cookie: string, cp: string, query: string) =>
      apiRequest(f.app, 'GET', `/api/contractors/${cp}/places/past?${query}`, cookie);
    const res = await past(acc, id, 'from=2026-07&types=soc');
    expect(res.status, await res.clone().text()).toBe(200);
    const { items } = ContractorPlacePast.parse(await res.json());
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((x) => x.typeCode === 'soc' && x.typeShort === 'Соцфонд')).toBe(true);
    expect(items[0]).toMatchObject({ period: 'июль 2026', overdue: true });
    // «По месяц» июль — только июль; без видов — пусто.
    const july = ContractorPlacePast.parse(
      await (await past(acc, id, 'from=2026-07&to=2026-07&types=soc')).json(),
    ).items;
    expect(july.map((x) => x.period)).toEqual(['июль 2026']);
    expect(
      ContractorPlacePast.parse(await (await past(acc, id, 'from=2026-07')).json()).items,
    ).toEqual([]);
    // «Сохранить» с галочкой: отчёты места и за прошлые периоды.
    const saved = ContractorPlaceSaved.parse(
      await (await add(acc, id, { from: '2026-07', past: true })).json(),
    );
    const made = await placeReports(saved.placeId);
    expect(made.map((r) => r.start)).toContain('2026-07-01');
    expect(made.length).toBe(saved.created);
    const again = await past(acc, id, `from=2026-07&types=soc&placeId=${saved.placeId}`);
    expect(ContractorPlacePast.parse(await again.json()).items).toEqual([]);
    // Право и область: без «Создавать и изменять контрагентов» — 403; «Свои» — чужой 404; другая организация — 404;
    // место другого контрагента — 404; неверный месяц — 400.
    const senior = await signIn(f.app, 'senior-a', TEST_PASSWORD);
    expect((await past(senior, id, 'from=2026-07&types=soc')).status).toBe(403);
    const chiefs = await contractor(employee('chief-a'));
    expect((await past(acc, chiefs, 'from=2026-07&types=soc')).status).toBe(404);
    expect((await past(ownerB, id, 'from=2026-07&types=soc')).status).toBe(404);
    expect(
      (await past(owner, chiefs, `from=2026-07&types=soc&placeId=${saved.placeId}`)).status,
    ).toBe(404);
    expect((await past(owner, id, 'from=2026-13&types=soc')).status).toBe(400);
    // П4: «Кто что сдаёт» — у Соцфонда строки основного места и места учёта, у НДС — нет.
    const mx = ReportMatrix.parse(
      await (await apiRequest(f.app, 'GET', '/api/reports/matrix', acc)).json(),
    );
    const row = mx.rows.find((r) => r.contractor.id === id)!;
    const cell = (code: string) => row.cells[mx.types.findIndex((x) => x.code === code)]!;
    expect(cell('soc').places?.map((x) => x.placeId)).toEqual([null, saved.placeId]);
    expect(cell('soc').places?.[1]).toMatchObject({
      area: expect.stringContaining('Первомайский'),
      name: 'Склад',
    });
    expect(cell('nds').places).toBeNull();
  });

  it('П3: «Прошлые периоды» — «по» раньше «с» 400; разовый и архивный — пусто; «Сохранить» правки места с галочкой создаёт прошлые отчёты; П4 — в сетке «Своих» и другой организации чужого контрагента с местом нет', async () => {
    const past = (cookie: string, cp: string, query: string) =>
      apiRequest(f.app, 'GET', `/api/contractors/${cp}/places/past?${query}`, cookie);
    const id = await contractor();
    const bad = await past(owner, id, 'from=2026-08&to=2026-07&types=soc');
    expect(bad.status).toBe(400);
    expect(await failure(bad)).toMatchObject({
      code: 'validation_failed',
      details: { field: 'to' },
    });
    const oneoff = await contractor(employee('acc-a'), { kind: 'oneoff' });
    const archived = await contractor();
    await f.t.admin.db
      .update(schema.contractors)
      .set({ serviceStatus: 'archived' })
      .where(eq(schema.contractors.id, archived));
    for (const cp of [oneoff, archived]) {
      const res = await past(owner, cp, 'from=2026-07&types=soc');
      expect(res.status, await res.clone().text()).toBe(200);
      expect(ContractorPlacePast.parse(await res.json()).items).toEqual([]);
    }
    // Правка места: «С месяца» назад и галочка — отчёты места и за прошлые месяцы.
    const placeId = ContractorPlaceSaved.parse(await (await add(acc, id, {})).json()).placeId;
    expect((await placeReports(placeId)).some((r) => r.start < '2026-10-01')).toBe(false);
    const body = { taxOffice: 'ugns-bishkek-perv', name: 'Склад', to: null, types: ['soc'] };
    const res = await edit(acc, id, placeId, { ...body, from: '2026-07', version: 1, past: true });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await placeReports(placeId)).map((r) => r.start)).toEqual(
      expect.arrayContaining(['2026-07-01', '2026-08-01', '2026-09-01']),
    );
    // Без галочки прошлые периоды не создаются.
    const other = await contractor();
    const otherPlace = ContractorPlaceSaved.parse(await (await add(acc, other, {})).json()).placeId;
    const plain = await edit(acc, other, otherPlace, { ...body, from: '2026-07', version: 1 });
    expect(plain.status, await plain.clone().text()).toBe(200);
    expect((await placeReports(otherPlace)).some((r) => r.start === '2026-07-01')).toBe(false);
    // П4: контрагент другого ответственного со своим местом — в сетке «Своих» и другой организации его нет.
    const chiefs = await contractor(employee('chief-a'));
    const chiefsAdded = await add(owner, chiefs, {});
    expect(chiefsAdded.status, await chiefsAdded.clone().text()).toBe(200);
    const ownerMx = ReportMatrix.parse(
      await (await apiRequest(f.app, 'GET', '/api/reports/matrix', owner)).json(),
    );
    const chiefsRow = ownerMx.rows.find((r) => r.contractor.id === chiefs)!;
    expect(chiefsRow.cells[ownerMx.types.findIndex((x) => x.code === 'soc')]!.places?.length).toBe(
      2,
    );
    for (const cookie of [acc, ownerB]) {
      const mx = ReportMatrix.parse(
        await (await apiRequest(f.app, 'GET', '/api/reports/matrix', cookie)).json(),
      );
      expect(mx.rows.some((r) => r.contractor.id === chiefs)).toBe(false);
    }
  });

  it('право и область: «Свои» — чужой контрагент 404; другая организация — 404; архив — 409', async () => {
    const chiefs = await contractor(employee('chief-a'));
    expect((await add(acc, chiefs, {})).status).toBe(404);
    expect((await add(ownerB, chiefs, {})).status).toBe(404);
    const archived = await contractor();
    await f.t.admin.db
      .update(schema.contractors)
      .set({ serviceStatus: 'archived' })
      .where(eq(schema.contractors.id, archived));
    const res = await add(owner, archived, {});
    expect(res.status).toBe(409);
    expect((await failure(res)).code).toBe('contractor_archived');
    expect(
      await f.t.admin.db
        .select()
        .from(schema.contractorPlaces)
        .where(eq(schema.contractorPlaces.contractorId, chiefs)),
    ).toEqual([]);
  });
  it('защита правки: без «Создавать и изменять контрагентов» — 403; без версии — 400; место другого контрагента — 404; «Свои» в «Разовом отчёте» — только свои места', async () => {
    const senior = await signIn(f.app, 'senior-a', TEST_PASSWORD);
    const id = await contractor();
    const placeId = ContractorPlaceSaved.parse(await (await add(owner, id, {})).json()).placeId;
    expect((await add(senior, id, {})).status).toBe(403);
    const body = {
      taxOffice: 'ugns-bishkek-perv',
      name: 'Склад',
      from: '2026-10',
      to: null,
      types: ['soc'],
    };
    expect((await edit(senior, id, placeId, { ...body, version: 1 })).status).toBe(403);
    const noVersion = await edit(owner, id, placeId, body);
    expect(noVersion.status).toBe(400);
    expect(await failure(noVersion)).toMatchObject({ details: { field: 'version' } });
    const other = await contractor();
    const foreign = await edit(owner, other, placeId, { ...body, version: 1 });
    expect(foreign.status).toBe(404);
    // Чужой (другого ответственного) контрагент со своим местом: у «Своих» места в окне нет.
    const chiefs = await contractor(employee('chief-a'));
    const chiefsPlace = ContractorPlaceSaved.parse(
      await (await add(owner, chiefs, { name: '' })).json(),
    ).placeId;
    const mine = ManualReportOptions.parse(
      await (await apiRequest(f.app, 'GET', '/api/reports/manual-options', acc)).json(),
    );
    const seen = (mine.places ?? []).map((p) => p.id);
    expect(seen).toContain(placeId);
    expect(seen).not.toContain(chiefsPlace);
    expect((await card(owner, id)).places?.[0]).toMatchObject({ version: 1 });
  });

  it('П3: «Разовый отчёт» — место учёта у вида по месту учёта; основное и место — разные отчёты; чужое место и вид не по месту — 400', async () => {
    const id = await contractor();
    const placeId = ContractorPlaceSaved.parse(await (await add(owner, id, {})).json()).placeId;
    const other = await contractor();
    const otherPlace = ContractorPlaceSaved.parse(
      await (await add(owner, other, { name: '' })).json(),
    ).placeId;
    const opts = ManualReportOptions.parse(
      await (await apiRequest(f.app, 'GET', '/api/reports/manual-options', owner)).json(),
    );
    expect(opts.types.find((x) => x.code === 'soc')?.byPlace).toBe(true);
    expect(opts.types.find((x) => x.code === 'nds')?.byPlace).toBe(false);
    expect(opts.places).toEqual(
      expect.arrayContaining([
        { id: placeId, contractorId: id, label: expect.stringMatching(/Первомайский.* · Склад$/) },
      ]),
    );
    expect(opts.contractors.find((x) => x.id === id)?.office).toMatch(/Ленинский/);
    const manual = (body: Record<string, unknown>) =>
      apiRequest(f.app, 'POST', '/api/reports', owner, {
        contractorId: id,
        reportTypeCode: 'soc',
        month: '2026-05-01',
        due: '2026-06-20',
        reasonCode: 'ПРЧ-001',
        ...body,
      });
    expect((await manual({})).status).toBe(201);
    const atPlace = await manual({ placeId });
    expect(atPlace.status, await atPlace.clone().text()).toBe(201);
    expect((await placeReports(placeId)).map((r) => `${r.type} ${r.start}`)).toContain(
      'soc 2026-05-01',
    );
    // Календарь: район — отдельным полем для строки дня; название вида — без района (метки месяца, фильтр).
    const cal = CalendarData.parse(
      await (
        await apiRequest(
          f.app,
          'GET',
          '/api/calendar?place=rep&from=2026-06-10&to=2026-06-30',
          owner,
        )
      ).json(),
    );
    const mine = cal.reports.filter(
      (r) => r.contractorId === id && r.typeCode === 'soc' && r.periodLabel === '05.2026',
    );
    expect(mine.map((r) => [r.typeShort, r.place ?? null]).sort()).toEqual([
      ['Соцфонд', null],
      ['Соцфонд', expect.stringMatching(/Первомайский/)],
    ]);
    const again = await manual({ placeId });
    expect(again.status).toBe(409);
    expect(await failure(again)).toMatchObject({ code: 'report_exists' });
    for (const body of [{ placeId: otherPlace }, { placeId, reportTypeCode: 'nds' }]) {
      const res = await manual(body);
      expect(res.status, await res.clone().text()).toBe(400);
      expect(await failure(res)).toMatchObject({
        code: 'place_unknown',
        details: { field: 'placeId' },
      });
    }
  });
});
