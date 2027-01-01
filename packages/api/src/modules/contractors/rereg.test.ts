import { fixedClock, type FakeTelegram } from '@buhuchet/adapters';
import { loadReminderData, schema, withOrgContext } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  Contractor,
  ContractorCreated,
  ContractorInfoOut,
  ContractorSeats,
  ContractorUnarchived,
  ReregPreview,
} from '@buhuchet/shared';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';
import { reregJob } from './rereg';

/**
 * «Перерегистрация (новый ИНН)» (доработки 26.12.2026, П6; прототип modules/rereg.js). Сегодня — 18.10.2026
 * (`createTestDeps`): новая карточка по умолчанию с 11.2026, старая — по 10.2026.
 */
describe.skipIf(!databaseAvailable())('Контрагент: перерегистрация', () => {
  let f: Awaited<ReturnType<typeof createStaffFixture>>;
  let owner: string;
  let acc: string;
  let senior: string;
  let ownerB: string;
  let seq = 400;

  const { contractors, contractorTelegramLinks, contractorPages, auditLog } = schema;
  const nextInn = () => `0374409744${String(seq++).padStart(4, '0')}`;
  const call = (method: 'POST' | 'GET' | 'DELETE', path: string, cookie: string, body?: unknown) =>
    apiRequest(f.app, method, `/api/${path}`, cookie, body);
  const okAs = async <T>(res: Response, schemaOf: { parse: (x: unknown) => T }, status = 200) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return schemaOf.parse(await res.json());
  };
  const refused = async (res: Response) => {
    const { code, details } = ApiError.parse(await res.json()).error;
    const field = (details as { field?: string } | undefined)?.field;
    return { status: res.status, code, ...(field ? { field } : {}) };
  };
  const bodyOf = (patch: Record<string, unknown> = {}) => ({
    name: `ИП «Старая ${seq}»`,
    inn: nextInn(),
    phone: '+996505890076',
    contact: 'Айбек',
    kind: 'regular',
    formCode: 'ФС-01',
    regimeCode: 'РЕЖ-01',
    gked: '47.11.0',
    startDate: '2026-01-01',
    responsibleEmployeeId: f.people['acc-a']!.employeeId,
    tariff: { amount: 500_000, period: 'M' },
    reports: [{ code: 'nds' }],
    gkedConfirm: true,
    ...patch,
  });
  const create = (body: Record<string, unknown>, cookie = owner) =>
    call('POST', 'contractors', cookie, body);
  const old = async (patch: Record<string, unknown> = {}) =>
    okAs(await create(bodyOf(patch)), ContractorCreated, 201);
  /** Тело новой карточки: месяц новой и условия закрытия старой. */
  const renewed = (id: string, from: string, till: string, patch: Record<string, unknown> = {}) =>
    bodyOf({
      name: `ОсОО «Новая ${seq}»`,
      startDate: `${from}-01`,
      rereg: { contractorId: id, till, ...(patch.rereg as object) },
      ...Object.fromEntries(Object.entries(patch).filter(([k]) => k !== 'rereg')),
    });
  const rereg = async (...args: Parameters<typeof renewed>) =>
    okAs(await create(renewed(...args)), ContractorCreated, 201);
  const card = async (id: string) =>
    okAs(await call('GET', `contractors/${id}`, owner), Contractor);
  const links = async (id: string, cookie = owner) =>
    (await okAs(await call('GET', `contractors/${id}/info`, cookie), ContractorInfoOut)).rereg;
  const used = async () =>
    (await okAs(await call('GET', 'contractors/seats', owner), ContractorSeats)).seats!.used;
  /** Пакет организации А: `free` мест сверх занятых сейчас. */
  const pack = async (free: number) => {
    const seats = (await used()) + free;
    await f.t.admin.db
      .insert(schema.orgSubscriptions)
      .values({ orgId: f.a.orgId, planId: 'm1', seats, paidUntil: '2027-12-31' })
      .onConflictDoUpdate({
        target: schema.orgSubscriptions.orgId,
        set: { seats, nextSeats: null, nextFrom: null },
      });
  };
  const notes = async (id: string) =>
    (
      await f.t.admin.db
        .select({ reason: auditLog.reason })
        .from(auditLog)
        .where(eq(auditLog.contractorId, id))
        .orderBy(asc(auditLog.id))
    ).flatMap((x) => (x.reason ? [x.reason] : []));
  const job = (at: string) => {
    const clock = fixedClock(at);
    return reregJob.run({ ...f.deps, clock }, clock.now());
  };
  const tg = () => f.deps.telegram as FakeTelegram;
  const chat = async (contractorId: string, chatId: number, name: string) => {
    await f.t.admin.db
      .insert(contractorPages)
      .values({ orgId: f.a.orgId, contractorId, code: '482915', hiddenSections: ['files'] })
      .onConflictDoNothing();
    await f.t.admin.db
      .insert(contractorTelegramLinks)
      .values({ orgId: f.a.orgId, contractorId, chatId, name, status: 'on' });
  };
  const chatsOf = (contractorId: string) =>
    f.t.admin.db
      .select({
        chatId: contractorTelegramLinks.chatId,
        status: contractorTelegramLinks.status,
      })
      .from(contractorTelegramLinks)
      .where(eq(contractorTelegramLinks.contractorId, contractorId));

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    [owner, acc, senior, ownerB] = (await Promise.all(
      ['owner-a', 'acc-a', 'senior-a', 'owner-b'].map((x) => signIn(f.app, x, TEST_PASSWORD)),
    )) as [string, string, string, string];
    await okAs(
      await call('POST', 'org-report-types/connect', owner, {
        connect: ['nds', 'nspm', 'enq'],
        disconnect: [],
      }),
      { parse: (x) => x },
    );
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({
        features: sql`${schema.orgSettings.features} || '{"cppage":true,"telegram":true,"fee":true,"taxpay":true}'::jsonb`,
      })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    await pack(50);
  });
  afterAll(async () => {
    await f?.t.drop();
  });

  it('п. 10: ИП → ОсОО при полном пакете — новая создана, вторая без перерегистрации отказана по местам; ссылки в обе стороны; чат один раз перешёл', async () => {
    const ip = await old();
    await chat(ip.id, 77001, 'Айбек');
    await call('POST', `contractors/${ip.id}/contacts`, owner, {
      name: 'Бухгалтер',
      title: 'Главбух',
      phone: '+996555111222',
      email: 'b@example.com',
      main: false,
    });
    await pack(0);
    const before = await used();
    const sent = tg().sent.length;

    const fresh = await rereg(ip.id, '2027-01', '2026-12');
    expect(fresh.rereg).toEqual({ id: ip.id, name: ip.name, archived: false, till: '2026-12' });
    // До своего первого месяца новая карточка приостановлена, старая работает как обычно.
    expect(fresh.serviceStatus).toBe('paused');
    expect((await card(ip.id)).serviceStatus).toBe('active');
    expect(await used()).toBe(before);
    expect(await refused(await create(bodyOf()))).toEqual({ status: 409, code: 'no_seats' });

    expect(await links(ip.id)).toEqual({
      previous: null,
      next: { id: fresh.id, name: fresh.name, archived: false },
      closingMonth: '2026-12',
    });
    expect(await links(fresh.id)).toEqual({
      previous: { id: ip.id, name: ip.name, archived: false },
      next: null,
      closingMonth: null,
    });
    expect(await notes(fresh.id)).toContain('Перерегистрация: карточка создана вместо старой');
    expect(await notes(ip.id)).toContain(
      'Перерегистрация: создана новая карточка. Последний месяц обслуживания: декабрь 2026',
    );
    // Вторая карточка бывает вне области читающего: её названия и ИНН в истории нет, они — на плашке.
    expect((await notes(ip.id)).join()).not.toContain(fresh.inn);
    // Цепочка из ждущих архива карточек дала бы лишние места пакета.
    expect(await refused(await create(renewed(fresh.id, '2027-02', '2027-01')))).toEqual({
      status: 409,
      code: 'rereg_waiting',
    });

    // Чат: у старой закрыт, у новой подключён, ушло одно сообщение со ссылкой новой страницы.
    expect(await chatsOf(ip.id)).toEqual([{ chatId: 77001, status: 'off' }]);
    expect(await chatsOf(fresh.id)).toEqual([{ chatId: 77001, status: 'on' }]);
    const out = tg().sent.slice(sent);
    expect(out).toHaveLength(1);
    expect(out[0]!.chatId).toBe(77001);
    expect(out[0]!.text).toContain(`Теперь вы ${fresh.name}`);
    expect(out[0]!.text).toContain(`/inn/${fresh.inn}`);
    const [page] = await f.t.admin.db
      .select()
      .from(contractorPages)
      .where(eq(contractorPages.contractorId, fresh.id));
    expect(page).toMatchObject({ enabled: true, hiddenSections: ['files'] });
    // Код страницы в сообщение не попадает.
    expect(out[0]!.text).not.toContain(page!.code);

    // Контакты — списком, у основного имя и телефон новой формы.
    const contacts = await f.t.admin.db
      .select({
        name: schema.contractorContacts.name,
        main: schema.contractorContacts.isMain,
        email: schema.contractorContacts.email,
      })
      .from(schema.contractorContacts)
      .where(eq(schema.contractorContacts.contractorId, fresh.id))
      .orderBy(asc(schema.contractorContacts.name));
    expect(contacts).toEqual([
      { name: 'Айбек', main: true, email: '' },
      { name: 'Бухгалтер', main: false, email: 'b@example.com' },
    ]);

    // Последний месяц ещё идёт — задача ничего не делает; прошёл — в архив, системой; повтор — ничего.
    expect(await job('2026-12-31T06:00:00Z')).toBe(0);
    expect(await job('2026-12-31T18:05:00Z')).toBe(1);
    expect(await job('2027-01-01T00:05:00Z')).toBe(0);
    expect((await card(ip.id)).serviceStatus).toBe('archived');
    expect(await used()).toBe(before);
    expect(tg().sent.slice(sent)).toHaveLength(1);
    expect(await notes(ip.id)).toContain('Перерегистрация');

    // Возврат старой из архива — уже своё место.
    expect(await refused(await call('POST', `contractors/${ip.id}/unarchive`, owner, {}))).toEqual({
      status: 409,
      code: 'no_seats',
    });
    await pack(1);
    const back = await okAs(
      await call('POST', `contractors/${ip.id}/unarchive`, owner, {}),
      ContractorUnarchived,
    );
    expect(back.nextCard).toBe(fresh.name);
    await pack(50);
  });

  it('старая — по идущий месяц: сразу в архив; повторно перерегистрировать и удалить связанную нельзя', async () => {
    const ip = await old({ reports: undefined });
    const fresh = await rereg(ip.id, '2026-11', '2026-10', { reports: undefined });
    expect(fresh.rereg).toMatchObject({ archived: true, till: '2026-10' });
    expect((await card(ip.id)).serviceStatus).toBe('archived');
    expect((await links(ip.id)).closingMonth).toBeNull();
    expect(await refused(await call('DELETE', `contractors/${fresh.id}`, owner))).toEqual({
      status: 409,
      code: 'contractor_in_use',
    });
    await okAs(
      await call('POST', `contractors/${ip.id}/unarchive`, owner, {}),
      ContractorUnarchived,
    );
    expect((await card(ip.id)).reregistered).toBe(true);
    expect(await refused(await create(renewed(ip.id, '2026-11', '2026-10')))).toEqual({
      status: 409,
      code: 'rereg_done',
    });
    expect(await refused(await call('DELETE', `contractors/${ip.id}`, owner))).toEqual({
      status: 409,
      code: 'contractor_in_use',
    });
  });

  it('месяцы: не дальше года, не раньше начала обслуживания, прошлый — с причиной; отказ ничего не создаёт', async () => {
    const ip = await old({ startDate: '2026-06-01' });
    const count = async () =>
      (await f.t.admin.db.select({ id: contractors.id }).from(contractors)).length;
    const before = await count();
    const no = async (from: string, till: string, more = {}) =>
      refused(await create(renewed(ip.id, from, till, more)));
    expect(await no('2027-11', '2026-10')).toEqual({
      status: 400,
      code: 'rereg_too_far',
      field: 'startDate',
    });
    expect(await no('2026-11', '2027-11')).toMatchObject({ code: 'rereg_too_far', field: 'till' });
    expect(await no('2026-05', '2026-10')).toMatchObject({
      code: 'rereg_from_before',
      field: 'startDate',
    });
    expect(await no('2026-11', '2026-05')).toMatchObject({
      code: 'rereg_till_before',
      field: 'till',
    });
    expect(await no('2026-10', '2026-09')).toEqual({
      status: 400,
      code: 'rereg_reason',
      field: 'reregReason',
    });
    // ИНН уже есть в организации — тот же отказ, что у «Нового контрагента».
    expect(await no('2026-11', '2026-10', { inn: ip.inn })).toMatchObject({
      status: 409,
      code: 'inn_duplicate',
    });
    expect(await count()).toBe(before);
    expect((await card(ip.id)).serviceStatus).toBe('active');

    const fresh = await rereg(ip.id, '2026-10', '2026-09', { rereg: { reason: 'Узнали позже' } });
    expect(fresh.rereg).toMatchObject({ archived: true, till: '2026-09' });
    expect(await notes(ip.id)).toContain('Узнали позже');
  });

  it('права и область: без «Создавать…» и архива — 403, чужая организация — 404, ссылка — только тому, кому доступна вторая карточка', async () => {
    const ip = await old();
    for (const cookie of [acc, senior]) {
      expect((await create(renewed(ip.id, '2026-11', '2026-10'), cookie)).status).toBe(403);
      const res = await call('POST', `contractors/${ip.id}/rereg-preview`, cookie, { till: null });
      expect(res.status).toBe(403);
      expect((await call('POST', `contractors/${ip.id}/rereg-keep`, cookie)).status).toBe(403);
    }
    expect(
      (await call('POST', `contractors/${ip.id}/rereg-preview`, ownerB, { till: null })).status,
    ).toBe(404);
    expect((await call('POST', `contractors/${ip.id}/rereg-keep`, ownerB)).status).toBe(404);
    const foreign = renewed(ip.id, '2026-11', '2026-10', {
      responsibleEmployeeId: f.people['acc-b']!.employeeId,
      reports: undefined,
    });
    expect((await create(foreign, ownerB)).status).toBe(404);

    // Новая карточка — у другого ответственного: бухгалтер с областью «Свои» ссылку на неё не видит.
    const fresh = await rereg(ip.id, '2026-12', '2026-11', {
      responsibleEmployeeId: f.people['senior-a']!.employeeId,
    });
    expect(await links(ip.id, acc)).toEqual({
      previous: null,
      next: null,
      closingMonth: '2026-11',
    });
    expect((await links(ip.id)).next?.id).toBe(fresh.id);
  });

  it('«Оставить в работе»: нужно свободное место; архива больше не ждёт', async () => {
    const ip = await old();
    await rereg(ip.id, '2026-12', '2026-11');
    await pack(0);
    const before = await used();
    expect(await refused(await call('POST', `contractors/${ip.id}/rereg-keep`, owner))).toEqual({
      status: 409,
      code: 'no_seats',
    });
    await pack(1);
    const info = await okAs(
      await call('POST', `contractors/${ip.id}/rereg-keep`, owner),
      ContractorInfoOut,
    );
    expect(info.rereg.closingMonth).toBeNull();
    expect(info.rereg.next).not.toBeNull();
    expect(await used()).toBe(before + 1);
    expect(await notes(ip.id)).toContain('Перерегистрация: уход в архив отменён');
    expect(await refused(await call('POST', `contractors/${ip.id}/rereg-keep`, owner))).toEqual({
      status: 409,
      code: 'rereg_not_waiting',
    });
    await job('2026-12-01T00:05:00Z');
    expect((await card(ip.id)).serviceStatus).toBe('active');
    await pack(50);
  });

  it('«Что изменится»: чаты, долг и отчёты старой карточки; без галочки чат остаётся', async () => {
    const ip = await old();
    await chat(ip.id, 77002, 'Нурбек');
    // Плата начисляется с месяца заведения карточки, а часы базы впереди часов теста.
    await f.t.admin.db
      .update(contractors)
      .set({ createdAt: new Date('2026-08-05T06:00:00Z') })
      .where(eq(contractors.id, ip.id));
    const preview = async (till: string | null) =>
      okAs(await call('POST', `contractors/${ip.id}/rereg-preview`, owner, { till }), ReregPreview);
    expect(await preview(null)).toEqual({ start: '2026-01', chats: ['Нурбек'], impact: null });
    const now = (await preview('2026-10')).impact!;
    expect(now.archived).toBe(true);
    expect(now.debt).toBeGreaterThan(0);
    expect(now.service).toMatchObject({ id: ip.id, refusal: null });
    expect(now.reports).toBeGreaterThan(0);
    const later = (await preview('2026-12')).impact!;
    expect(later).toMatchObject({ archived: false, service: null });
    expect((await preview('2025-12')).impact).toBeNull();

    const sent = tg().sent.length;
    const fresh = await rereg(ip.id, '2026-11', '2026-10', { rereg: { moveChat: false } });
    expect(tg().sent).toHaveLength(sent);
    expect(await chatsOf(fresh.id)).toEqual([]);
    expect(await chatsOf(ip.id)).toEqual([{ chatId: 77002, status: 'on' }]);

    // Ответственный и после архива получает напоминания о последних отчётах; у обычного архива их нет.
    const plain = await old();
    await okAs(await call('POST', 'contractors/archive', owner, { ids: [plain.id] }), {
      parse: (x) => x,
    });
    const { reports } = await withOrgContext(f.deps.db, { orgId: f.a.orgId, kind: 'job' }, (tx) =>
      loadReminderData(tx, '2026-10-18'),
    );
    const names = new Set(reports.map((r) => r.contractorName));
    expect(names.has(ip.name)).toBe(true);
    expect(names.has(plain.name)).toBe(false);
  });

  it('чаты переносит функция базы только внутри пары своей организации', async () => {
    const ip = await old();
    await chat(ip.id, 77009, 'Клиент');
    const fresh = await rereg(ip.id, '2026-12', '2026-11', { rereg: { moveChat: false } });
    const stranger = await old();
    const move = (orgId: string, userId: string, from: string, to: string) =>
      withOrgContext(f.deps.db, { orgId, userId }, (tx) =>
        tx.execute(sql`select * from app.contractor_telegram_move(${from}::uuid, ${to}::uuid)`),
      );
    const denied = expect.objectContaining({ cause: expect.objectContaining({ code: '42501' }) });
    await expect(move(f.b.orgId, f.b.ownerUserId, ip.id, fresh.id)).rejects.toEqual(denied);
    await expect(move(f.a.orgId, f.a.ownerUserId, ip.id, stranger.id)).rejects.toEqual(denied);
    await expect(
      f.deps.db.execute(
        sql`select * from app.contractor_telegram_move(${ip.id}::uuid, ${fresh.id}::uuid)`,
      ),
    ).rejects.toEqual(denied);
    expect(await chatsOf(fresh.id)).toEqual([]);
    expect(await chatsOf(ip.id)).toEqual([{ chatId: 77009, status: 'on' }]);
  });

  it('сообщение не ушло из-за Telegram — задача повторяет его один раз', async () => {
    const ip = await old();
    await chat(ip.id, 77003, 'Клиент');
    const fake = tg();
    const send = fake.sendMessage;
    fake.sendMessage = async () => ({ ok: false, errorCode: 500, description: 'сбой' }) as never;
    const fresh = await rereg(ip.id, '2026-11', '2026-10');
    fake.sendMessage = send;
    await f.t.admin.db
      .update(schema.contractorTelegramMessages)
      .set({ createdAt: sql`now() - interval '1 hour'` })
      .where(eq(schema.contractorTelegramMessages.contractorId, fresh.id));
    const sent = fake.sent.length;
    await job('2026-10-18T06:04:00Z');
    await job('2026-10-18T12:04:00Z');
    expect(fake.sent.slice(sent).map((m) => m.chatId)).toEqual([77003]);
  });

  it('ставку, день оплаты и «одной суммой», которых создающий не видит, новая карточка берёт у старой', async () => {
    const mine = { responsibleEmployeeId: f.people['senior-a']!.employeeId };
    const ip = await old({ feeDay: 17, ...mine });
    await f.t.admin.db.update(contractors).set({ oneSum: true }).where(eq(contractors.id, ip.id));
    await f.t.admin.db
      .insert(schema.rolePermissions)
      .values(
        ['createCp', 'cpArchive'].map((permissionId) => ({
          orgId: f.a.orgId,
          roleId: f.roleIds.senior,
          permissionId,
        })),
      )
      .onConflictDoNothing();
    const { tariff: _, ...body } = renewed(ip.id, '2026-11', '2026-10', {
      responsibleEmployeeId: f.people['senior-a']!.employeeId,
    });
    const fresh = await okAs(await create(body, senior), ContractorCreated, 201);
    expect(fresh.tariff).toBeNull();
    expect(await card(fresh.id)).toMatchObject({ feeDay: 17, oneSum: true });
    const [rate] = await f.t.admin.db
      .select()
      .from(schema.contractorTariffs)
      .where(eq(schema.contractorTariffs.contractorId, fresh.id));
    expect(rate).toMatchObject({ amount: 500_000, period: 'M', validFrom: '2026-11-01' });
    // Прошлый месяц — только с правом «Менять журнал тарифов».
    const other = await old({ responsibleEmployeeId: f.people['senior-a']!.employeeId });
    const { tariff: __, ...past } = renewed(other.id, '2026-10', '2026-09', {
      responsibleEmployeeId: f.people['senior-a']!.employeeId,
      rereg: { reason: 'позже' },
    });
    expect(await refused(await create(past, senior))).toMatchObject({
      status: 403,
      code: 'service_past_right',
    });
    expect(
      await f.t.admin.db
        .select({ id: contractors.id })
        .from(contractors)
        .where(and(eq(contractors.id, other.id), ne(contractors.serviceStatus, 'archived'))),
    ).toHaveLength(1);
  });

  it('закрытый месяц «Учёта»: закрыть старую карточку закрытым месяцем нельзя, следующим — можно', async () => {
    const ip = await old();
    const orgId = f.a.orgId;
    const db = f.t.admin.db;
    await db
      .update(schema.orgSettings)
      .set({ features: sql`${schema.orgSettings.features} || '{"mgmt":true}'::jsonb` })
      .where(eq(schema.orgSettings.orgId, orgId));
    await db.insert(schema.firmSettings).values({ orgId, since: '2026-08-01' });
    await db.insert(schema.monthClosings).values({
      orgId,
      month: '2026-09-01',
      status: 'closed',
      closedAt: new Date('2026-10-05T04:00:00Z'),
      closedBy: f.a.ownerUserId,
      totals: {} as never,
    });
    const why = { rereg: { reason: 'Узнали позже' } };
    expect(await refused(await create(renewed(ip.id, '2026-10', '2026-08', why)))).toMatchObject({
      status: 409,
      code: 'mgmt_month_closed',
    });
    expect((await card(ip.id)).serviceStatus).toBe('active');
    await rereg(ip.id, '2026-10', '2026-09', why);
  });
});
