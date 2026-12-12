import { fixedClock } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  ContractorFees,
  ContractorHistory,
  ContractorService,
  FeeOffSaved,
  FeeOwnSaved,
  Task,
} from '@buhuchet/shared';
import { and, asc, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';
import { createDueReportsJob } from '../reports/job';
import { taskSeriesJob } from '../tasks/series-job';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/** Сомы в тыйынах. */
const som = (n: number) => n * 100;

/*
 * Месяц без обслуживания и своя сумма за месяц (доработки 10.12.2026, параметры оплаты, блок 3; прототип v202
 * modules/fee-month.js `feeOffDlg`, `feeOffListDlg`, `feeOwnDlg`). Сегодня в тестах — 18.10.2026
 * (`createTestDeps`). Соцфонд — ежемесячный, срок — 20-е следующего месяца.
 */
describe.skipIf(!databaseAvailable())('Плата: месяц без обслуживания и своя сумма (блок 3)', () => {
  let f: Fixture;
  let owner: string;
  let acc: string;
  let ownerB: string;
  let innSeq = 700;

  const nextInn = () => `0374409740${String(innSeq++).padStart(4, '0')}`;
  const call = (method: 'GET' | 'POST', path: string, cookie: string, body?: unknown) =>
    apiRequest(f.app, method, path, cookie, body);
  const failure = async (res: Response) => ApiError.parse(await res.json()).error;
  const expectStatus = async (res: Response, status: number) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return res;
  };
  const fees = async (cookie: string, id: string) =>
    ContractorFees.parse(
      await (
        await expectStatus(await call('GET', `/api/contractors/${id}/fees`, cookie), 200)
      ).json(),
    );
  const off = (cookie: string, id: string, body: Record<string, unknown>) =>
    call('POST', `/api/contractors/${id}/fee-off`, cookie, body);
  const own = (cookie: string, id: string, body: Record<string, unknown>) =>
    call('POST', `/api/contractors/${id}/fee-own`, cookie, body);
  const offSaved = async (res: Response) =>
    FeeOffSaved.parse(await (await expectStatus(res, 200)).json());
  const ownSaved = async (res: Response) =>
    FeeOwnSaved.parse(await (await expectStatus(res, 200)).json());
  const month = (v: ContractorFees, m: string) => v.months.find((x) => x.month === m)!;
  /** Отметки месяцев контрагента в базе: «месяц вид сумма». */
  const marks = async (id: string) =>
    (
      await f.t.admin.db
        .select({
          month: schema.contractorFeeMonths.month,
          kind: schema.contractorFeeMonths.kind,
          amount: schema.contractorFeeMonths.amount,
        })
        .from(schema.contractorFeeMonths)
        .where(eq(schema.contractorFeeMonths.contractorId, id))
        .orderBy(asc(schema.contractorFeeMonths.month))
    ).map((r) => `${r.month.slice(0, 7)} ${r.kind}${r.amount === null ? '' : ` ${r.amount}`}`);
  /** Отчёты Соцфонда контрагента: «период статус». */
  const socOf = async (id: string) =>
    (
      await f.t.admin.db
        .select({ period: schema.reports.periodStart, status: schema.reports.status })
        .from(schema.reports)
        .where(and(eq(schema.reports.contractorId, id), eq(schema.reports.superseded, false)))
        .orderBy(asc(schema.reports.periodStart))
    ).map((r) => `${r.period.slice(0, 7)} ${r.status}`);
  const historyCount = async (id: string) =>
    (
      await f.t.admin.db
        .select({ id: schema.auditLog.id })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.contractorId, id))
    ).length;
  const lastHistory = async (id: string) => {
    const [row] = await f.t.admin.db
      .select({ changes: schema.auditLog.changes, reason: schema.auditLog.reason })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entity, 'contractor'), eq(schema.auditLog.entityId, id)))
      .orderBy(desc(schema.auditLog.id))
      .limit(1);
    return row!;
  };

  /** Постоянный контрагент с 10.07.2026: ставка 30 000 в месяц с июля, оплата до 15-го, Соцфонд с июля. */
  async function contractor(
    patch: Partial<typeof schema.contractors.$inferInsert> = {},
    period: 'M' | 'Y' = 'M',
    assignSoc = true,
  ) {
    const [row] = await f.t.admin.db
      .insert(schema.contractors)
      .values({
        orgId: f.a.orgId,
        name: `ОсОО «Каникулы ${innSeq}»`,
        inn: nextInn(),
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        gked: '46.34.0',
        startDate: '2026-07-10',
        feeDay: 15,
        firstMonthMode: 'full',
        paysTo: 'org',
        createdAt: new Date('2026-06-20T10:00:00+06:00'),
        ...patch,
      })
      .returning({ id: schema.contractors.id });
    const id = row!.id;
    await f.t.admin.db.insert(schema.contractorTariffs).values({
      orgId: f.a.orgId,
      contractorId: id,
      amount: som(30_000),
      period,
      validFrom: '2026-07-01',
    });
    if (assignSoc && (patch.kind ?? 'regular') === 'regular' && !patch.serviceStatus) {
      const res = await call('POST', '/api/assignments', owner, {
        contractorId: id,
        reportTypeCode: 'soc',
        fromMonth: '2026-07-01',
        markPast: false,
      });
      await expectStatus(res, 201);
    }
    return id;
  }

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    for (const orgId of [f.a.orgId, f.b.orgId]) {
      await f.t.admin.db
        .update(schema.orgSettings)
        .set({ features: { fee: true, tasks: true } })
        .where(eq(schema.orgSettings.orgId, orgId));
    }
    [owner, acc, ownerB] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
      signIn(f.app, 'owner-b', TEST_PASSWORD),
    ]);
    await expectStatus(
      await call('POST', '/api/org-report-types/connect', owner, {
        connect: ['soc'],
        disconnect: [],
      }),
      200,
    );
  }, 120_000);

  afterAll(async () => {
    await f?.t.drop();
  });

  it('«Без обслуживания в этом месяце»: расчёт до «Сохранить» ничего не пишет; отметка — без начисления, отчёт «Не требуется», долг, история; снять — всё обратно', async () => {
    const cp = await contractor();
    const before = await fees(owner, cp);
    expect(before).toMatchObject({ canOff: true, canOwn: true, monthMenu: true });
    expect(before.offList!.map((x) => x.month)).toContain('2027-10');
    expect(before.offList!.map((x) => x.month)).not.toContain('2027-11');
    expect(before.offList!.at(-1)!.month).toBe('2026-07');
    expect(month(before, '2026-09')).toMatchObject({ charge: som(30_000), mark: null });
    const socBefore = await socOf(cp);
    expect(socBefore).toContain('2026-09 todo');
    const historyBefore = await historyCount(cp);

    // Окно до «Сохранить»: сколько отчётов станут «Не требуется» и какие — без записи и без причины.
    const preview = await offSaved(
      await off(owner, cp, { months: [{ month: '2026-09', on: true }], preview: true }),
    );
    expect(preview).toMatchObject({ changed: 1, notRequired: 1, cancelled: 0 });
    expect(preview.reports).toHaveLength(1);
    expect(preview.reports[0]).toMatch(/09\.2026$/);
    expect(await marks(cp)).toEqual([]);
    expect(await socOf(cp)).toEqual(socBefore);
    expect(await historyCount(cp)).toBe(historyBefore);
    expect((await fees(owner, cp)).debt).toBe(before.debt);

    // Без причины — отказ у поля «Причина».
    const noReason = await failure(
      await expectStatus(await off(owner, cp, { months: [{ month: '2026-09', on: true }] }), 400),
    );
    expect(noReason).toMatchObject({
      code: 'fee_mark_reason_required',
      details: { field: 'reason' },
    });

    const saved = await offSaved(
      await off(owner, cp, {
        months: [{ month: '2026-09', on: true }],
        reason: 'клиент не работал в сентябре',
      }),
    );
    // Сентябрь просрочен (срок 15.10): долг уменьшается на начисление месяца.
    expect(saved).toEqual({
      changed: 1,
      notRequired: 1,
      cancelled: 0,
      restored: 0,
      debtDelta: -som(30_000),
      reports: preview.reports,
      deleted: 0,
      deletedReports: [],
      droppable: 1,
    });
    expect(await marks(cp)).toEqual(['2026-09 off']);
    expect(await socOf(cp)).toContain('2026-09 not_required');
    const [sh] = await f.t.admin.db
      .select({ reason: schema.statusHistory.reason, cause: schema.statusHistory.cause })
      .from(schema.statusHistory)
      .innerJoin(schema.reports, eq(schema.reports.id, schema.statusHistory.entityId))
      .where(
        and(
          eq(schema.reports.contractorId, cp),
          eq(schema.reports.periodStart, '2026-09-01'),
          eq(schema.statusHistory.scale, 'report'),
        ),
      )
      .orderBy(desc(schema.statusHistory.at), desc(schema.statusHistory.id))
      .limit(1);
    expect(sh).toEqual({ reason: 'сентябрь 2026 без обслуживания', cause: 'service' });
    const after = await fees(owner, cp);
    expect(after.debt).toBe(before.debt - som(30_000));
    expect(month(after, '2026-09')).toMatchObject({
      charge: 0,
      mark: 'off',
      ownOk: false,
      markInfo: { reason: 'клиент не работал в сентябре', rate: null },
    });
    expect(after.offList!.find((x) => x.month === '2026-09')).toEqual({
      month: '2026-09',
      off: true,
      own: false,
    });
    // Статус контрагента — «Обслуживается», в периодах — «без обслуживания: 09.2026».
    const service = ContractorService.parse(
      await (
        await expectStatus(await call('GET', `/api/contractors/${cp}/service`, owner), 200)
      ).json(),
    );
    expect(service).toMatchObject({ status: 'active', offMonths: ['2026-09'] });
    const hist = await lastHistory(cp);
    expect(hist.reason).toBe('клиент не работал в сентябре');
    expect(hist.changes).toEqual([
      {
        field: 'feeOff',
        to: { on: ['2026-09'], off: [], notRequired: 1, cancelled: 0, restored: 0 },
      },
      { field: 'feeDebt', from: before.debt, to: before.debt - som(30_000) },
    ]);

    // Повторное «Сохранить» с тем же — ничего не меняет.
    const historyNow = await historyCount(cp);
    expect(
      await offSaved(
        await off(owner, cp, { months: [{ month: '2026-09', on: true }], reason: 'ещё раз' }),
      ),
    ).toMatchObject({ changed: 0, notRequired: 0, debtDelta: 0 });
    expect(await historyCount(cp)).toBe(historyNow);

    // Снять: отчёт снова «К сдаче» (срок прошёл — всё равно), долг как был.
    const back = await offSaved(
      await off(owner, cp, {
        months: [{ month: '2026-09', on: false }],
        reason: 'отметку поставили по ошибке',
      }),
    );
    expect(back).toMatchObject({ changed: 1, notRequired: 0, restored: 1, debtDelta: som(30_000) });
    expect(await marks(cp)).toEqual([]);
    expect(await socOf(cp)).toEqual(socBefore);
    // Вернувшееся начисление — досчитанное задним числом: срок — ближайший день оплаты (блок 2, пункт 6).
    const restored = await fees(owner, cp);
    expect(restored.debt + restored.soon).toBe(before.debt + before.soon);
    expect(month(restored, '2026-09')).toMatchObject({
      charge: som(30_000),
      mark: null,
      soon: som(30_000),
      soonDue: '2026-11-15',
    });
  });

  it('«Месяцы без обслуживания»: несколько месяцев сразу, в том числе будущий; будущий не дальше 12 месяцев', async () => {
    const cp = await contractor();
    const before = await fees(owner, cp);
    const saved = await offSaved(
      await off(owner, cp, {
        months: [
          { month: '2026-08', on: true },
          { month: '2027-01', on: true },
        ],
        reason: 'каникулы',
      }),
    );
    expect(saved).toMatchObject({ changed: 2, notRequired: 1, debtDelta: -som(30_000) });
    expect(await marks(cp)).toEqual(['2026-08 off', '2027-01 off']);
    const after = await fees(owner, cp);
    expect(after.offList!.filter((x) => x.off).map((x) => x.month)).toEqual(['2027-01', '2026-08']);
    expect(after.debt).toBe(before.debt - som(30_000));
    // Дальше 12 месяцев и раньше начала обслуживания — нельзя.
    for (const m of ['2027-11', '2026-06']) {
      const err = await failure(
        await expectStatus(
          await off(owner, cp, { months: [{ month: m, on: true }], reason: 'нет' }),
          400,
        ),
      );
      expect(err).toMatchObject({ code: 'fee_mark_month_range', details: { field: 'month' } });
    }
    // Снять там, где отметки нет, — месяц уже в нужном состоянии: ничего не меняется.
    expect(
      await offSaved(
        await off(owner, cp, { months: [{ month: '2026-10', on: false }], reason: 'нет' }),
      ),
    ).toMatchObject({ changed: 0 });
    // Месяцев в одном запросе — не больше 48: месяц уже в нужном состоянии (без предела — 200 «ничего не
    // изменилось»), отказ даёт только предел схемы.
    const same = (n: number) => Array.from({ length: n }, () => ({ month: '2026-10', on: false }));
    expect(
      (
        await failure(
          await expectStatus(await off(owner, cp, { months: same(49), reason: 'нет' }), 400),
        )
      ).code,
    ).toBe('validation_failed');
    expect(await offSaved(await off(owner, cp, { months: same(48), reason: 'нет' }))).toMatchObject(
      { changed: 0 },
    );
    expect(await marks(cp)).toEqual(['2026-08 off', '2027-01 off']);
  });

  it('«Своя сумма за этот месяц»: начисление равно сумме, 0 — можно; правка по версии; «Вернуть сумму по ставке»; «Без обслуживания» её заменяет', async () => {
    const cp = await contractor();
    const before = await fees(owner, cp);
    const set = await ownSaved(
      await own(owner, cp, { month: '2026-08', amount: som(10_000), reason: 'скидка за август' }),
    );
    expect(set).toEqual({ changed: true, debtDelta: -som(20_000) });
    let v = await fees(owner, cp);
    expect(month(v, '2026-08')).toMatchObject({
      charge: som(10_000),
      mark: 'own',
      byRate: som(30_000),
      ownOk: true,
      markInfo: { reason: 'скидка за август', rate: som(30_000), version: 1 },
    });
    expect(v.debt).toBe(before.debt - som(20_000));
    expect((await lastHistory(cp)).changes).toEqual([
      {
        field: 'feeOwn',
        from: null,
        to: { month: '2026-08', amount: som(10_000), rate: som(30_000) },
      },
      { field: 'feeDebt', from: before.debt, to: before.debt - som(20_000) },
    ]);

    // Окно открыто до чужой правки (версия не та) — «запись изменена другим пользователем».
    const stale = await failure(
      await expectStatus(
        await own(owner, cp, { month: '2026-08', amount: som(12_000), reason: 'ещё скидка' }),
        409,
      ),
    );
    expect(stale.code).toBe('record_changed');
    expect(
      await ownSaved(
        await own(owner, cp, {
          month: '2026-08',
          amount: som(12_000),
          reason: 'ещё скидка',
          version: 1,
        }),
      ),
    ).toEqual({ changed: true, debtDelta: som(2_000) });
    // Та же сумма — ничего не меняется.
    expect(
      await ownSaved(
        await own(owner, cp, {
          month: '2026-08',
          amount: som(12_000),
          reason: 'то же',
          version: 2,
        }),
      ),
    ).toEqual({ changed: false, debtDelta: 0 });
    // 0 — за месяц не платит, а отчёты сдаём.
    await ownSaved(
      await own(owner, cp, { month: '2026-08', amount: 0, reason: 'бесплатно', version: 2 }),
    );
    v = await fees(owner, cp);
    expect(month(v, '2026-08')).toMatchObject({ charge: 0, mark: 'own' });
    expect(await socOf(cp)).toContain('2026-08 todo');
    // Вернуть сумму по ставке.
    expect(
      await ownSaved(
        await own(owner, cp, { month: '2026-08', amount: null, reason: 'по ставке', version: 3 }),
      ),
    ).toEqual({ changed: true, debtDelta: som(30_000) });
    expect(await marks(cp)).toEqual([]);
    // Досчитанное задним числом (было 0, стало 30 000) — со сроком «ближайший день оплаты» (блок 2, пункт 6).
    const rated = await fees(owner, cp);
    expect(rated.debt + rated.soon).toBe(before.debt + before.soon);
    expect(month(rated, '2026-08')).toMatchObject({ soon: som(30_000), soonDue: '2026-11-15' });
    // «Вернуть по ставке» без своей суммы — нельзя.
    expect(
      (
        await failure(
          await expectStatus(
            await own(owner, cp, { month: '2026-08', amount: null, reason: 'нет' }),
            400,
          ),
        )
      ).code,
    ).toBe('fee_mark_month_range');

    // «Без обслуживания» заменяет свою сумму; на месяц без обслуживания своей суммы нет.
    await ownSaved(
      await own(owner, cp, { month: '2026-09', amount: som(5_000), reason: 'скидка' }),
    );
    await offSaved(
      await off(owner, cp, { months: [{ month: '2026-09', on: true }], reason: 'не работал' }),
    );
    expect(await marks(cp)).toEqual(['2026-09 off']);
    expect(
      await failure(
        await expectStatus(
          await own(owner, cp, { month: '2026-09', amount: som(5_000), reason: 'скидка' }),
          400,
        ),
      ),
    ).toMatchObject({ code: 'fee_mark_month_off' });
    // Без суммы и без причины — отказ у своего поля.
    expect(
      await failure(
        await expectStatus(
          await own(owner, cp, { month: '2026-10', amount: som(5_000), reason: ' ' }),
          400,
        ),
      ),
    ).toMatchObject({ code: 'fee_mark_reason_required', details: { field: 'reason' } });
    await expectStatus(
      await own(owner, cp, { month: '2026-10', amount: -1, reason: 'скидка' }),
      400,
    );
  });

  it('отказы: разовый, архивный, годовая ставка; чужая организация, без права на плату, без «Приостанавливать контрагентов», область «Свои»; история скрыта без права на плату', async () => {
    const cpOne = await contractor({ kind: 'oneoff' });
    const cpArchived = await contractor({ serviceStatus: 'archived' });
    const cpYear = await contractor({}, 'Y');
    const body = { months: [{ month: '2026-09', on: true }], reason: 'нет' };
    const ownBody = { month: '2026-09', amount: som(1_000), reason: 'нет' };
    for (const [id, code] of [
      [cpOne, 'fee_mark_oneoff'],
      [cpArchived, 'fee_mark_archived'],
    ] as const) {
      expect((await failure(await expectStatus(await off(owner, id, body), 409))).code).toBe(code);
      expect((await failure(await expectStatus(await own(owner, id, ownBody), 409))).code).toBe(
        code,
      );
      expect(await fees(owner, id)).toMatchObject({
        canOff: false,
        canOwn: false,
        monthMenu: false,
        offList: null,
      });
    }
    // Годовая ставка: своей суммы за месяц нет, а месяц без обслуживания — можно (начисление не меняется).
    expect((await failure(await expectStatus(await own(owner, cpYear, ownBody), 400))).code).toBe(
      'fee_mark_own_tariff',
    );
    const yearBefore = await fees(owner, cpYear);
    expect(month(yearBefore, '2026-07').ownOk).toBe(false);
    expect(
      await offSaved(
        await off(owner, cpYear, { ...body, months: [{ month: '2026-08', on: true }] }),
      ),
    ).toMatchObject({ changed: 1, debtDelta: 0 });
    const yearAfter = await fees(owner, cpYear);
    expect(yearAfter.months.map((m) => [m.month, m.charge])).toEqual(
      yearBefore.months.map((m) => [m.month, m.charge]),
    );
    expect(month(yearAfter, '2026-08').mark).toBe('off');

    const cp = await contractor();
    await expectStatus(await off(ownerB, cp, body), 404);
    await expectStatus(await own(ownerB, cp, ownBody), 404);
    await expectStatus(await off(acc, cp, body), 403);
    await expectStatus(await own(acc, cp, ownBody), 403);

    // Кадры: «Видеть плату» и «Менять журнал тарифов» без «Приостанавливать контрагентов», область «Свои».
    const hr = f.people['hr-a']!.employeeId;
    const [role] = await f.t.admin.db
      .select({ id: schema.employees.roleId })
      .from(schema.employees)
      .where(eq(schema.employees.id, hr));
    await f.t.admin.db.insert(schema.rolePermissions).values(
      ['fee', 'tariff'].map((permissionId) => ({
        orgId: f.a.orgId,
        roleId: role!.id,
        permissionId,
      })),
    );
    const mine = await contractor({ responsibleEmployeeId: hr });
    const hrCookie = await signIn(f.app, 'hr-a', TEST_PASSWORD);
    expect(await fees(hrCookie, mine)).toMatchObject({
      canOff: false,
      canOwn: true,
      monthMenu: true,
      offList: null,
    });
    await expectStatus(await off(hrCookie, mine, body), 403);
    await expectStatus(await off(hrCookie, mine, { months: body.months, preview: true }), 403);
    await ownSaved(await own(hrCookie, mine, ownBody));
    await expectStatus(await own(hrCookie, cp, ownBody), 404);
    expect(await marks(cp)).toEqual([]);

    // С «Приостанавливать контрагентов»: свой контрагент — можно, названия отчётов — свои (область «Свои»
    // отчётов); без «Просматривать отчёты» названий нет, число — есть; чужой контрагент — 404, и для расчёта.
    await f.t.admin.db
      .insert(schema.rolePermissions)
      .values({ orgId: f.a.orgId, roleId: role!.id, permissionId: 'cpPause' });
    const dropPermission = (permissionId: string) =>
      f.t.admin.db
        .delete(schema.rolePermissions)
        .where(
          and(
            eq(schema.rolePermissions.roleId, role!.id),
            eq(schema.rolePermissions.permissionId, permissionId),
          ),
        );
    const octoberPreview = { months: [{ month: '2026-10', on: true }], preview: true };
    expect(await offSaved(await off(hrCookie, mine, octoberPreview))).toMatchObject({
      changed: 1,
      notRequired: 1,
      reports: ['Соцфонд 10.2026'],
    });
    await dropPermission('repView');
    expect(await offSaved(await off(hrCookie, mine, octoberPreview))).toMatchObject({
      changed: 1,
      notRequired: 1,
      reports: [],
    });
    await expectStatus(await off(hrCookie, cp, body), 404);
    await expectStatus(await off(hrCookie, cp, { months: body.months, preview: true }), 404);
    expect(await marks(cp)).toEqual([]);
    // Без «Менять журнал тарифов» — 403 у обоих методов.
    await dropPermission('tariff');
    await expectStatus(await off(hrCookie, mine, body), 403);
    await expectStatus(await own(hrCookie, mine, { ...ownBody, month: '2026-10' }), 403);

    // Ответственный бухгалтер без права на плату не видит отметки и их причины в истории.
    await offSaved(await off(owner, mine, { ...body, months: [{ month: '2026-08', on: true }] }));
    await f.t.admin.db
      .update(schema.contractors)
      .set({ responsibleEmployeeId: f.people['acc-a']!.employeeId })
      .where(eq(schema.contractors.id, mine));
    const history = async (cookie: string) =>
      ContractorHistory.parse(
        await (
          await expectStatus(await call('GET', `/api/contractors/${mine}/history`, cookie), 200)
        ).json(),
      ).items.flatMap((h) => h.changes.map((x) => x.field));
    expect(await history(owner)).toEqual(expect.arrayContaining(['feeOff', 'feeOwn']));
    const seen = await history(acc);
    expect(seen).not.toContain('feeOff');
    expect(seen).not.toContain('feeOwn');
    expect(seen).not.toContain('feeDebt');
  });

  it('регулярные задачи: задача месяца без обслуживания отменяется системой и после снятия отметки остаётся отменённой, разовая задача месяца не трогается, следующая серия пропускает месяц', async () => {
    const cp = await contractor();
    const newTask = async (body: Record<string, unknown>) =>
      Task.parse(
        await (
          await expectStatus(
            await call('POST', '/api/tasks', owner, {
              title: 'Выписка банка',
              description: '',
              categoryCode: 'КАТ-001',
              contractorId: cp,
              executorEmployeeId: f.people['acc-a']!.employeeId,
              term: 'day',
              dueDate: '2026-10-25',
              needFile: false,
              confirm: false,
              ...body,
            }),
            201,
          )
        ).json(),
      );
    const task = await newTask({
      repeat: { every: 1, unit: 'month', monthMode: 'date', end: { kind: 'never' } },
    });
    const manual = await newTask({ title: 'Сверка за ноябрь', dueDate: '2026-11-10' });
    const sid = task.series!.id;
    const preview = await offSaved(
      await off(owner, cp, {
        months: [
          { month: '2026-10', on: true },
          { month: '2026-11', on: true },
        ],
        preview: true,
      }),
    );
    expect(preview.cancelled).toBe(1);
    expect(
      (
        await f.t.admin.db
          .select({ status: schema.tasks.status })
          .from(schema.tasks)
          .where(eq(schema.tasks.id, task.id))
      )[0]!.status,
    ).toBe(task.status);
    // Ноябрь — без обслуживания; октябрьская задача серии — тоже месяц без обслуживания.
    const saved = await offSaved(
      await off(owner, cp, {
        months: [
          { month: '2026-10', on: true },
          { month: '2026-11', on: true },
        ],
        reason: 'клиент закрыт на два месяца',
      }),
    );
    expect(saved.cancelled).toBe(1);
    const [cancelled] = await f.t.admin.db
      .select({ status: schema.tasks.status })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, task.id));
    expect(cancelled!.status).toBe('cancelled');
    const [reason] = await f.t.admin.db
      .select({ reason: schema.statusHistory.reason })
      .from(schema.statusHistory)
      .where(
        and(eq(schema.statusHistory.scale, 'task'), eq(schema.statusHistory.entityId, task.id)),
      )
      .orderBy(desc(schema.statusHistory.id))
      .limit(1);
    expect(reason!.reason).toBe('октябрь 2026 без обслуживания');
    const taskStatus = async (id: string) =>
      (
        await f.t.admin.db
          .select({ status: schema.tasks.status })
          .from(schema.tasks)
          .where(eq(schema.tasks.id, id))
      )[0]!.status;
    // Разовая задача (не повтор) месяца без обслуживания остаётся как была.
    expect(await taskStatus(manual.id)).toBe(manual.status);
    // Снятая отметка отменённую задачу не возвращает (прототип: «отменённые задачи сами не восстанавливаются»).
    await offSaved(
      await off(owner, cp, { months: [{ month: '2026-10', on: false }], reason: 'передумали' }),
    );
    expect(await taskStatus(task.id)).toBe('cancelled');
    // Ночной запуск 26.10: следующая по правилу — 25.11 (ноябрь без обслуживания), ставится 25.12.
    const night = fixedClock('2026-10-26T00:10:00+06:00');
    await taskSeriesJob.run({ ...f.deps, clock: night }, night.now());
    const dates = (
      await f.t.admin.db
        .select({ date: schema.tasks.seriesDate })
        .from(schema.tasks)
        .where(eq(schema.tasks.seriesId, sid))
        .orderBy(asc(schema.tasks.seriesDate))
    ).map((r) => r.date);
    expect(dates).toEqual(['2026-10-25', '2026-12-25']);
  });

  it('отчёты: за месяц без обслуживания новые не создаются (ночное создание, новое назначение); снятая отметка досоздаёт отчёт месяца', async () => {
    // Ночное создание («текущий и один вперёд»): декабрь отмечен заранее — 05.11 и 05.12 его отчёта нет,
    // январь создан.
    const cp = await contractor();
    await offSaved(
      await off(owner, cp, { months: [{ month: '2026-12', on: true }], reason: 'каникулы' }),
    );
    for (const at of ['2026-11-05T00:05:00+06:00', '2026-12-05T00:05:00+06:00']) {
      const clock = fixedClock(at);
      await createDueReportsJob.run({ ...f.deps, clock }, clock.now());
    }
    const soc = await socOf(cp);
    expect(soc).toEqual(expect.arrayContaining(['2026-11 todo', '2027-01 todo']));
    expect(soc.filter((x) => x.startsWith('2026-12'))).toEqual([]);

    // Новое назначение с текущего месяца: октябрь отмечен до назначения — создан только отчёт «на один
    // вперёд» (ноябрь); снять отметку — отчёт за октябрь досоздан «К сдаче». Прошлые периоды, которые
    // назначение создаёт по «с какого периода», — как в прототипе (`asgDlg`): по просьбе, без отбора.
    const cp2 = await contractor({}, 'M', false);
    await offSaved(
      await off(owner, cp2, { months: [{ month: '2026-10', on: true }], reason: 'не работал' }),
    );
    await expectStatus(
      await call('POST', '/api/assignments', owner, {
        contractorId: cp2,
        reportTypeCode: 'soc',
        fromMonth: '2026-10-01',
        markPast: false,
      }),
      201,
    );
    expect(await socOf(cp2)).toEqual(['2026-11 todo']);
    const back = await offSaved(
      await off(owner, cp2, { months: [{ month: '2026-10', on: false }], reason: 'по ошибке' }),
    );
    expect(back).toMatchObject({ changed: 1, restored: 1 });
    expect(await socOf(cp2)).toEqual(['2026-10 todo', '2026-11 todo']);
  });
  it('галочки «Отчёты этого месяца» (доработки 11.12.2026, П1–П3): снятая «Не создавать» — отчёты месяца остаются и создаются; «Удалить уже созданные» — без движения удаляются, с движением «Не требуется»; снять отметку — отчёт создаётся заново', async () => {
    // Снята «Не создавать отчёты за этот месяц»: отчёт сентября остаётся «К сдаче», отметка — «с отчётами»,
    // ночное создание делает отчёт декабря с такой же отметкой.
    const cp = await contractor();
    const kept = await offSaved(
      await off(owner, cp, {
        months: [
          { month: '2026-09', on: true },
          { month: '2026-12', on: true },
        ],
        reason: 'нет начисления, отчёты сдаём',
        reports: false,
        drop: true,
      }),
    );
    expect(kept).toMatchObject({ changed: 2, notRequired: 0, deleted: 0 });
    expect(await marks(cp)).toEqual(['2026-09 off', '2026-12 off']);
    const flags = await f.t.admin.db
      .select({ w: schema.contractorFeeMonths.withReports })
      .from(schema.contractorFeeMonths)
      .where(eq(schema.contractorFeeMonths.contractorId, cp));
    expect(flags.map((x) => x.w)).toEqual([true, true]);
    expect(await socOf(cp)).toContain('2026-09 todo');
    expect((await lastHistory(cp)).changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'feeOff',
          to: expect.objectContaining({ withReports: true, notRequired: 0 }),
        }),
      ]),
    );
    const clock = fixedClock('2026-11-05T00:05:00+06:00');
    await createDueReportsJob.run({ ...f.deps, clock }, clock.now());
    expect(await socOf(cp)).toContain('2026-12 todo');

    // «Удалить уже созданные»: август «В работе» (не «К сдаче») — «Не требуется», сентябрь «К сдаче» — удаляется.
    const cp2 = await contractor();
    await f.t.admin.db
      .update(schema.reports)
      .set({ status: 'in_progress' })
      .where(
        and(eq(schema.reports.contractorId, cp2), eq(schema.reports.periodStart, '2026-08-01')),
      );
    const both = [
      { month: '2026-08', on: true },
      { month: '2026-09', on: true },
    ];
    const preview = await offSaved(
      await off(owner, cp2, { months: both, preview: true, reports: true, drop: true }),
    );
    expect(preview).toMatchObject({ notRequired: 1, deleted: 1, droppable: 1 });
    expect(preview.reports[0]).toMatch(/08\.2026$/);
    expect(preview.deletedReports).toHaveLength(1);
    expect(preview.deletedReports![0]).toMatch(/09\.2026$/);
    expect(await socOf(cp2)).toEqual(
      expect.arrayContaining(['2026-08 in_progress', '2026-09 todo']),
    );
    const [sep] = await f.t.admin.db
      .select({ id: schema.reports.id })
      .from(schema.reports)
      .where(
        and(eq(schema.reports.contractorId, cp2), eq(schema.reports.periodStart, '2026-09-01')),
      );

    const dropped = await offSaved(
      await off(owner, cp2, { months: both, reason: 'не работал', reports: true, drop: true }),
    );
    expect(dropped).toMatchObject({ changed: 2, notRequired: 1, deleted: 1, deletedReports: [] });
    const soc = await socOf(cp2);
    expect(soc).toContain('2026-08 not_required');
    expect(soc.filter((x) => x.startsWith('2026-09'))).toEqual([]);
    const [gone] = await f.t.admin.db
      .select({ action: schema.auditLog.action, reason: schema.auditLog.reason })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entity, 'report'), eq(schema.auditLog.entityId, sep!.id)));
    expect(gone).toEqual({ action: 'delete', reason: 'сентябрь 2026 без обслуживания' });
    expect((await lastHistory(cp2)).changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'feeOff',
          to: expect.objectContaining({ deleted: 1, notRequired: 1 }),
        }),
      ]),
    );

    // Снять отметку сентября — отчёт создаётся заново «К сдаче», пустым.
    const back = await offSaved(
      await off(owner, cp2, { months: [{ month: '2026-09', on: false }], reason: 'по ошибке' }),
    );
    expect(back.restored).toBeGreaterThanOrEqual(1);
    expect(await socOf(cp2)).toContain('2026-09 todo');

    // Без «Не создавать» галочка «Удалить» не действует: отчёт остаётся.
    const cp3 = await contractor();
    const none = await offSaved(
      await off(owner, cp3, {
        months: [{ month: '2026-09', on: true }],
        reason: 'отчёты сдаём',
        reports: false,
        drop: true,
      }),
    );
    expect(none).toMatchObject({ deleted: 0, notRequired: 0 });
    expect(await socOf(cp3)).toContain('2026-09 todo');
  });
});
