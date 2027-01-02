import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  PastReports,
  ReportBulkResult,
  ReportCard,
  ReportList,
  ReportTabCounts,
} from '@buhuchet/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

/* «Закрыть прошлые отчёты» (версия 229, Р1–Р5; прототип modules/report-past.js). Сегодня — 18.10.2026. */
const WHY = 'Сдали до подключения к платформе';

describe.skipIf(!databaseAvailable())('«Закрыть прошлые отчёты»: методы API', () => {
  let f: Awaited<ReturnType<typeof createStaffFixture>>;
  let owner: string;
  let chief: string;
  let ownerB: string;
  let cp = '';
  const ids: Record<string, string> = {};

  const call = (method: 'GET' | 'POST' | 'PATCH', path: string, cookie: string, body?: unknown) =>
    apiRequest(f.app, method, path, cookie, body);
  const ok = async (res: Response) => {
    expect(res.status, await res.clone().text()).toBe(200);
    return res.json();
  };
  const past = async (cookie = owner) =>
    PastReports.parse(await ok(await call('GET', '/api/reports/past', cookie)));
  const act = async (
    what: 'close' | 'undo',
    items: { id: string; version: number }[],
    reason = WHY,
  ) =>
    ReportBulkResult.parse(
      await ok(
        await call('POST', `/api/reports/past/${what}`, owner, {
          reason,
          items: items.map(({ id, version }) => ({ id, version })),
        }),
      ),
    );
  const row = async (id: string) =>
    (await f.t.admin.db.select().from(schema.reports).where(eq(schema.reports.id, id)))[0]!;
  const card = async (id: string) =>
    ReportCard.parse(await ok(await call('GET', `/api/reports/${id}`, owner)));
  const closeOne = async (id: string) => {
    const item = (await past()).close.find((r) => r.id === id)!;
    expect(item).toBeDefined();
    expect(await act('close', [item])).toEqual({ done: 1, skipped: 0 });
  };

  async function report(values: Partial<typeof schema.reports.$inferInsert>) {
    const [r] = await f.t.admin.db
      .insert(schema.reports)
      .values({
        orgId: f.a.orgId,
        contractorId: cp,
        period: 'M',
        dueBase: values.dueDate!,
        payDue: values.act === 'sub' ? null : values.dueDate,
        ...values,
      } as typeof schema.reports.$inferInsert)
      .returning({ id: schema.reports.id });
    return r!.id;
  }

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    [owner, chief, ownerB] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'chief-a', TEST_PASSWORD),
      signIn(f.app, 'owner-b', TEST_PASSWORD),
    ]);
    const [c] = await f.t.admin.db
      .insert(schema.contractors)
      .values({
        orgId: f.a.orgId,
        name: 'ОсОО «Ала-Тоо Трейд»',
        inn: '03744097401851',
        phone: '+996505890076',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-01-15',
        responsibleEmployeeId: f.people['acc-a']!.employeeId,
      })
      .returning({ id: schema.contractors.id });
    cp = c!.id;
  });

  beforeEach(async () => {
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({
        features: { taxpay: true, mgmt: true, files: true } as never,
        reportConfirm: true,
        inWorkStatus: true,
      })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    await f.t.admin.db.delete(schema.monthClosings);
    await f.t.admin.db.delete(schema.moneyOperations);
    await f.t.admin.db.delete(schema.reports).where(eq(schema.reports.orgId, f.a.orgId));
    ids.both = await report({
      reportTypeCode: 'nds',
      act: 'both',
      periodStart: '2026-08-01',
      dueDate: '2026-09-25',
      status: 'in_progress',
    });
    ids.part = await report({
      reportTypeCode: 'nds',
      act: 'both',
      periodStart: '2026-07-01',
      dueDate: '2026-08-25',
      amount: 50_000,
      paid: 20_000,
      status: 'submitted',
    });
    ids.sub = await report({
      reportTypeCode: 't1m',
      act: 'sub',
      periodStart: '2026-08-01',
      dueDate: '2026-09-22',
    });
    ids.future = await report({
      reportTypeCode: 'nds',
      act: 'both',
      periodStart: '2026-09-01',
      dueDate: '2026-10-26',
    });
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('только владелец: бухгалтеру с правами — 403, чужая организация отчётов не видит и не меняет', async () => {
    const item = { id: ids.both!, version: 1 };
    for (const res of [
      await call('GET', '/api/reports/past', chief),
      await call('POST', '/api/reports/past/close', chief, { reason: WHY, items: [item] }),
      await call('POST', '/api/reports/past/undo', chief, { reason: WHY, items: [item] }),
    ]) {
      expect(res.status).toBe(403);
      expect(ApiError.parse(await res.json()).error.code).toBe('past_owner_only');
    }
    expect((await call('GET', '/api/reports/past', '')).status).toBe(401);
    expect(await past(ownerB)).toMatchObject({ close: [], undo: [] });
    const foreign = await call('POST', '/api/reports/past/close', ownerB, {
      reason: WHY,
      items: [item],
    });
    expect(await ok(foreign)).toEqual({ done: 0, skipped: 1 });
    expect((await row(ids.both!)).status).toBe('in_progress');
    await closeOne(ids.sub!);
    const shut = { id: ids.sub!, version: (await row(ids.sub!)).version };
    const undo = { reason: WHY, items: [shut] };
    expect(await ok(await call('POST', '/api/reports/past/undo', ownerB, undo))).toEqual({
      done: 0,
      skipped: 1,
    });
    expect((await row(ids.sub!)).status).toBe('submitted');
    // Кнопка — только у владельца.
    const counts = async (cookie: string) =>
      ReportTabCounts.parse(await ok(await call('GET', '/api/reports/tab-counts', cookie)));
    expect((await counts(owner)).past).toBe(true);
    expect((await counts(chief)).past).toBe(false);
  });

  it('причина обязательна, пустой список и лишние поля — 400', async () => {
    const items = [{ id: ids.both!, version: 1 }];
    for (const body of [
      { reason: '  ', items },
      { reason: 'а'.repeat(201), items },
      { reason: WHY, items: [] },
      { reason: WHY, items, status: 'submitted' },
    ])
      expect((await call('POST', '/api/reports/past/close', owner, body)).status).toBe(400);
  });

  it('список: просроченные — что закроется у каждого; будущий срок не показан', async () => {
    const list = await past();
    expect(Object.fromEntries(list.close.map((r) => [r.id, [r.submit, r.pay, r.month]]))).toEqual({
      [ids.both!]: [true, true, '2026-08'],
      [ids.part!]: [false, true, '2026-07'],
      [ids.sub!]: [true, false, '2026-08'],
    });
    expect(list.close.find((r) => r.id === ids.both)).toMatchObject({
      period: '08.2026',
      contractor: { inn: '03744097401851' },
    });
    // Без «Учёта оплаты налогов» оплата не закрывается (Р2).
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: { taxpay: false } as never })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    expect((await past()).close.map((r) => r.id).sort()).toEqual([ids.both, ids.sub].sort());
  });

  it('закрытие: «Сдан» без даты и «Оплачено» без суммы и операции; отмена возвращает всё как было', async () => {
    const list = await past();
    expect(await act('close', list.close)).toEqual({ done: 3, skipped: 0 });
    const both = await row(ids.both!);
    expect(both).toMatchObject({
      status: 'submitted',
      submittedOn: null,
      amount: null,
      paid: 0,
      closedPay: true,
      closedSubmit: true,
      closedFrom: 'in_progress',
      closedWhy: WHY,
    });
    expect(both.confirmedAt).not.toBeNull();
    expect(await row(ids.part!)).toMatchObject({ paid: 50_000, closedPaid: 30_000 });
    expect(await f.t.admin.db.select().from(schema.moneyOperations)).toEqual([]);
    const c = await card(ids.both!);
    expect(c).toMatchObject({
      closed: true,
      paymentStatus: 'paid',
      overdue: false,
      closing: { why: WHY },
    });
    expect(c.history.flatMap((h) => h.changes.map((x) => x.field))).toEqual(
      expect.arrayContaining(['closeSubmit', 'closePay']),
    );
    const overdue = ReportList.parse(
      await ok(await call('GET', '/api/reports?size=all&tab=overdue', owner)),
    );
    expect(overdue.total).toBe(0);
    // Обычный откат у закрытого закрыт: только «Отменить закрытие».
    const back = await call('POST', `/api/reports/${ids.sub}/rollback`, owner, {
      version: (await row(ids.sub!)).version,
      to: 'todo',
      reason: 'x',
    });
    expect(back.status).toBe(409);
    expect(ApiError.parse(await back.json()).error.code).toBe('report_rollback_closed');

    const after = await past();
    expect(after.close).toEqual([]);
    expect(after.undo).toHaveLength(3);
    expect(await act('undo', after.undo, 'Ошиблись')).toEqual({ done: 3, skipped: 0 });
    expect(await row(ids.both!)).toMatchObject({
      status: 'in_progress',
      closedAt: null,
      closedPay: false,
      confirmedAt: null,
      submittedAt: null,
      paid: 0,
    });
    expect(await row(ids.part!)).toMatchObject({
      status: 'submitted',
      paid: 20_000,
      closedPaid: 0,
    });
    expect((await past()).close).toHaveLength(3);
  });

  it('сумма, указанная после закрытия, остаётся оплаченной; без операции — и отмена её открывает', async () => {
    await closeOne(ids.both!);
    const set = await call('POST', `/api/reports/${ids.both}/amount`, owner, {
      version: (await row(ids.both!)).version,
      amount: 70_000,
    });
    await ok(set);
    expect(await row(ids.both!)).toMatchObject({
      amount: 70_000,
      paid: 70_000,
      closedPaid: 70_000,
    });
    expect((await card(ids.both!)).received).toBe(0);
    const undo = (await past()).undo;
    await act('undo', undo);
    expect(await row(ids.both!)).toMatchObject({ amount: 70_000, paid: 0, closedPaid: 0 });
  });

  it('уточнённый отчёт: «без операции» переходит и не превышает «Оплачено», когда оплату снимают', async () => {
    await closeOne(ids.part!);
    const old = await row(ids.part!);
    const made = await call('POST', `/api/reports/${ids.part}/revision`, owner, {
      version: old.version,
    });
    expect(made.status, await made.clone().text()).toBeLessThan(300);
    const [next] = await f.t.admin.db
      .select()
      .from(schema.reports)
      .where(and(eq(schema.reports.orgId, f.a.orgId), eq(schema.reports.revision, 1)));
    expect(next).toMatchObject({ paid: 50_000, closedPaid: 30_000, closedPay: false });
    // Сдали с меньшей суммой: контрагенту возвращается только то, что оплачено деньгами (20 000), не «без операции».
    await ok(
      await call('POST', `/api/reports/${next!.id}/submit`, owner, {
        version: next!.version,
        date: '2026-10-18',
        amount: 20_000,
      }),
    );
    expect(await row(next!.id)).toMatchObject({ paid: 20_000, closedPaid: 20_000 });
    const ops = await f.t.admin.db
      .select()
      .from(schema.moneyOperations)
      .where(eq(schema.moneyOperations.reportId, next!.id));
    expect(ops.map((o) => [o.kind, Number(o.amount)])).toEqual([['back', 20_000]]);
    await f.t.admin.db
      .update(schema.reports)
      .set({ paid: 10_000 })
      .where(eq(schema.reports.id, next!.id));
    expect(await row(next!.id)).toMatchObject({ paid: 10_000, closedPaid: 10_000 });
  });

  it('обычную отмену оплаты закрытый отчёт не даёт; в ответе карточки нет служебных полей', async () => {
    await closeOne(ids.part!);
    const res = await call('POST', `/api/reports/${ids.part}/payments/rollback`, owner, {
      version: (await row(ids.part!)).version,
      reason: 'x',
    });
    expect(ApiError.parse(await res.json()).error.code).toBe('payment_closed');
    const body = (await ok(await call('GET', `/api/reports/${ids.part}`, owner))) as object;
    expect(body).not.toHaveProperty('closedPaid');
  });

  it('отмена при выключенном «В работе» возвращает «К сдаче»', async () => {
    await closeOne(ids.both!);
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ inWorkStatus: false })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    await act('undo', (await past()).undo);
    expect((await row(ids.both!)).status).toBe('todo');
  });

  it('устаревшая версия и повтор — пропуск, остальные закрываются', async () => {
    const { close } = await past();
    const stale = close.map((r) => (r.id === ids.sub ? { ...r, version: r.version + 1 } : r));
    expect(await act('close', stale)).toEqual({ done: 2, skipped: 1 });
    expect(await act('close', close)).toEqual({ done: 1, skipped: 2 });
    const closed = await f.t.admin.db
      .select({ id: schema.auditLog.id })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.reason, WHY), inArray(schema.auditLog.entityId, [ids.both!])));
    expect(closed).toHaveLength(1);
  });

  it('месяц срока закрыт в «Учёте» — отчёт скрыт, посчитан и не меняется ни закрытием, ни отменой', async () => {
    const items = (await past()).close;
    const shut = () =>
      f.t.admin.db.insert(schema.monthClosings).values({
        orgId: f.a.orgId,
        month: '2026-09-01',
        status: 'closed',
        closedAt: new Date('2026-10-05T04:00:00Z'),
        closedBy: f.a.ownerUserId,
        totals: {},
      } as typeof schema.monthClosings.$inferInsert);
    await shut();
    const list = await past();
    expect(list.close.map((r) => r.id)).toEqual([ids.part]);
    expect(list.closeShut).toBe(2);
    expect(await act('close', items)).toEqual({ done: 1, skipped: 2 });
    expect((await row(ids.both!)).status).toBe('in_progress');
    await f.t.admin.db.delete(schema.monthClosings);
    await closeOne(ids.both!);
    const undo = (await past()).undo;
    await shut();
    expect(await past()).toMatchObject({ undoShut: 1 });
    expect(await act('undo', undo)).toEqual({ done: 1, skipped: 1 });
    expect((await row(ids.both!)).status).toBe('submitted');
  });
});
