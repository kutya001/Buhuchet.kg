import { createHash, randomUUID } from 'node:crypto';
import type { FakeTelegram } from '@buhuchet/adapters';
import {
  insertDmLink,
  insertDmToken,
  ownerChangeOrg,
  schema,
  withOrgContext,
  type Tx,
} from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import type { IsoDate } from '@buhuchet/domain';
import {
  AdminOrgCard,
  ApiError,
  MeResponse,
  OwnerChanged,
  OwnerChangeInfo,
  type OwnerChangeRequest,
} from '@buhuchet/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  apiRequest,
  createRaceApp,
  createStaffFixture,
  linkTelegram,
  signIn,
  TEST_PASSWORD,
} from '../../testing';

/*
 * «Сменить владельца» (доработки 25.12.2026, В1–В11; прототип admin/owner-change.js). У каждой проверки
 * своя база: смена владельца меняет самое основное в организации.
 */

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;
const hash = (s: string) => createHash('sha256').update(s).digest('hex');

describe.skipIf(!databaseAvailable())('Админка → «Сменить владельца»', () => {
  let f: Fixture;
  let admin: string;
  let owner: string;
  const db = () => f.t.admin.db;

  beforeEach(async () => {
    f = await createStaffFixture();
    admin = await signIn(f.app, 'platform-admin', TEST_PASSWORD);
    owner = await signIn(f.app, 'owner-a', TEST_PASSWORD);
  });
  afterEach(async () => {
    await f?.t.drop();
  });

  const path = (orgId = f.a.orgId) => `/api/admin/organizations/${orgId}/owner`;
  const info = async (orgId = f.a.orgId) => {
    const res = await apiRequest(f.app, 'GET', path(orgId), admin);
    expect(res.status, await res.clone().text()).toBe(200);
    return OwnerChangeInfo.parse(await res.json());
  };
  const change = (body: unknown, cookie = admin, orgId = f.a.orgId, app: Fixture['app'] = f.app) =>
    apiRequest(app, 'POST', path(orgId), cookie, body);
  const codeOf = async (res: Response) => [res.status, ApiError.parse(await res.json()).error.code];
  const ownerId = async (orgId = f.a.orgId) => {
    const [row] = await db()
      .select({ id: schema.employees.id })
      .from(schema.employees)
      .innerJoin(schema.roles, eq(schema.roles.id, schema.employees.roleId))
      .where(and(eq(schema.employees.orgId, orgId), eq(schema.roles.isOwner, true)));
    return row!.id;
  };
  const ownersCount = async () =>
    (
      await db()
        .select({ login: schema.users.login })
        .from(schema.employees)
        .innerJoin(schema.roles, eq(schema.roles.id, schema.employees.roleId))
        .innerJoin(schema.users, eq(schema.users.id, schema.employees.userId))
        .where(and(eq(schema.employees.orgId, f.a.orgId), eq(schema.roles.isOwner, true)))
    ).map((r) => r.login);
  const employee = async (id: string) =>
    (await db().select().from(schema.employees).where(eq(schema.employees.id, id)))[0]!;
  const asOwner = <T>(fn: (tx: Tx) => Promise<T>) =>
    withOrgContext(f.t.app.db, { orgId: f.a.orgId, userId: f.a.ownerUserId }, fn);

  /** Тело запроса по тому, что окно только что прочитало. */
  const bodyOf = async (over: Partial<OwnerChangeRequest> = {}): Promise<OwnerChangeRequest> => {
    const i = await info();
    const chief = i.staff.find((s) => s.login === 'chief-a')!;
    return {
      orgVersion: i.org.version,
      owner: { employeeId: i.owner.employeeId, version: i.owner.version },
      next: { kind: 'employee', employeeId: chief.employeeId, version: chief.version },
      previous: { mode: 'keep', roleId: f.templateRole(f.a, 'acc') },
      revokeIssued: false,
      issued: i.issued,
      setHead: true,
      reason: 'Приказ № 5 от 20.12.2026',
      ...over,
    };
  };

  /** Дела владельца: контрагенты, отчёты, задачи, серии, деньги и по чужому контрагенту тоже. */
  const giveWork = async () => {
    await seedAllPlatformDictionaries(db());
    const mine = await ownerId();
    const other = f.people['acc-a']!.employeeId;
    const contractor = async (name: string, inn: string, over: object = {}) =>
      (
        await db()
          .insert(schema.contractors)
          .values({
            orgId: f.a.orgId,
            name,
            inn,
            phone: '+996505890076',
            formCode: 'ФС-01',
            regimeCode: 'РЕЖ-01',
            startDate: '2026-01-15',
            responsibleEmployeeId: mine,
            ...over,
          })
          .returning({ id: schema.contractors.id })
      )[0]!.id;
    const cp = await contractor('ОсОО «Свой»', '03744097401851');
    const foreign = await contractor('ОсОО «Коллеги»', '03744097401852', {
      responsibleEmployeeId: other,
    });
    const report = (contractorId: string, periodStart: string, over: object = {}) => ({
      orgId: f.a.orgId,
      contractorId,
      responsibleEmployeeId: mine as string | null,
      reportTypeCode: 't1m',
      period: 'M' as const,
      act: 'sub' as const,
      periodStart,
      dueBase: '2026-10-20',
      dueDate: '2026-10-20',
      ...over,
    });
    await db()
      .insert(schema.reports)
      .values([
        report(cp, '2026-08-01'),
        report(cp, '2026-07-01', { status: 'submitted', submittedOn: '2026-08-10' }),
        report(foreign, '2026-08-01'),
        // Без ответственного у коллеги — не дело владельца: остаётся без ответственного.
        report(foreign, '2026-09-01', { responsibleEmployeeId: null }),
      ]);
    const task = (title: string, over: object = {}) => ({
      orgId: f.a.orgId,
      title,
      categoryCode: 'КАТ-001',
      executorEmployeeId: mine,
      authorEmployeeId: mine,
      dueDate: '2026-10-20',
      confirm: false,
      ...over,
    });
    await db()
      .insert(schema.tasks)
      .values([
        task('По контрагенту', { contractorId: cp }),
        task('Без контрагента'),
        task('Закрытая', { status: 'done' }),
      ]);
    const series = (title: string, over: object = {}) => ({
      orgId: f.a.orgId,
      title,
      categoryCode: 'КАТ-001',
      executorEmployeeId: mine,
      authorEmployeeId: mine,
      confirm: false,
      unit: 'day' as const,
      startDate: '2026-10-01',
      ...over,
    });
    await db()
      .insert(schema.taskSeries)
      .values([series('Каждый день'), series('По контрагенту', { contractorId: cp })]);
    await db().insert(schema.moneyOperations).values({
      orgId: f.a.orgId,
      contractorId: cp,
      kind: 'in',
      amount: 500_000,
      total: 500_000,
      opDate: '2026-10-01',
      holderKind: 'employee',
      holderEmployeeId: mine,
    });
    return { mine, cp, foreign };
  };

  /** Открытые двери владельца: ИИ, предложения, код и ссылка пароля, API-токен, ссылка на дашборд. */
  const giveAccess = async (userId = f.a.ownerUserId) => {
    const [client] = await db()
      .insert(schema.aiClients)
      .values({
        id: `client-${randomUUID()}`,
        kind: 'dcr',
        name: 'Claude',
        redirectUris: ['https://claude.ai/x'],
      })
      .returning({ id: schema.aiClients.id });
    const at = new Date();
    const later = new Date(at.getTime() + 86_400_000);
    await db().insert(schema.aiConnections).values({
      orgId: f.a.orgId,
      userId,
      clientId: client!.id,
      name: 'Claude',
      host: 'claude.ai',
      createdAt: at,
      lastAt: at,
    });
    await db()
      .insert(schema.aiCodes)
      .values({
        hash: hash(randomUUID()),
        orgId: f.a.orgId,
        userId,
        clientId: client!.id,
        clientName: 'Claude',
        redirectUri: 'https://claude.ai/x',
        host: 'claude.ai',
        challenge: 'c',
        resource: 'r',
        createdAt: at,
        expiresAt: later,
      });
    const proposal = async (lines: ('wait' | 'accepted')[]) => {
      const [p] = await db()
        .insert(schema.aiProposals)
        .values({
          orgId: f.a.orgId,
          userId,
          kind: 'cp_fee',
          title: 'Предложение',
          expiresAt: later,
        })
        .returning({ id: schema.aiProposals.id });
      await db()
        .insert(schema.aiProposalLines)
        .values(
          lines.map((state, i) => ({
            proposalId: p!.id,
            orgId: f.a.orgId,
            userId,
            ord: i + 1,
            entity: 'contractor',
            title: 'Строка',
            after: {},
            state,
          })),
        );
      return p!.id;
    };
    const waiting = await proposal(['wait', 'wait']);
    const partly = await proposal(['accepted', 'wait']);
    await db()
      .insert(schema.passwordResetCodes)
      .values({ orgId: f.a.orgId, userId, codeHash: 'x', expiresAt: later });
    await db()
      .insert(schema.passwordSetupTokens)
      .values({ orgId: f.a.orgId, userId, tokenHash: hash(randomUUID()), expiresAt: later });
    return { waiting, partly };
  };

  const issue = async () => {
    const [tpl] = await db()
      .insert(schema.dmTemplates)
      .values({ code: 'ow-tpl', name: 'Шаблон', module: 'reports', state: 'published' })
      .returning({ id: schema.dmTemplates.id });
    return asOwner(async (tx) => {
      const token = await insertDmToken(tx, {
        templateId: tpl!.id,
        name: 'Выгрузка',
        tokenHash: hash('bk_owner'),
        prefix: 'bk_owner1',
        termDays: 30,
      });
      const link = await insertDmLink(tx, {
        templateId: tpl!.id,
        name: 'Для банка',
        term: 30,
        till: '2099-01-10' as IsoDate,
        contractorId: null,
        params: null,
        notify: false,
        slugHash: hash('slug'),
        slugEnc: 'v1.x',
        codeHash: hash('code'),
        codeEnc: 'v1.y',
      });
      return { token: token.id, link: link.id };
    });
  };
  const revokedAt = async () => {
    const [t] = await db().select().from(schema.dmTokens);
    const [l] = await db().select().from(schema.dmLinks);
    return [t!.revokedAt !== null, l!.revokedAt !== null];
  };

  it('только администратор платформы: владельцу и сотруднику — 403, без входа — 401; чужой организации и демо — отказ', async () => {
    const body = await bodyOf();
    const hr = await signIn(f.app, 'hr-a', TEST_PASSWORD);
    for (const cookie of [owner, hr]) {
      expect((await apiRequest(f.app, 'GET', path(), cookie)).status).toBe(403);
      expect((await change(body, cookie)).status).toBe(403);
    }
    expect((await apiRequest(f.app, 'GET', path(), '')).status).toBe(401);
    expect((await change(body, '')).status).toBe(401);
    expect((await change(body, admin, randomUUID())).status).toBe(404);
    // Тело организации А в адресе организации Б: её сотрудников там нет.
    const b = await info(f.b.orgId);
    expect((await change({ ...body, orgVersion: b.org.version }, admin, f.b.orgId)).status).toBe(
      404,
    );
    await db()
      .update(schema.organizations)
      .set({ isDemo: true })
      .where(eq(schema.organizations.id, f.a.orgId));
    expect(await codeOf(await change(body))).toEqual([409, 'owner_demo_org']);
    expect(await codeOf(await apiRequest(f.app, 'GET', path(), admin))).toEqual([
      409,
      'owner_demo_org',
    ]);
    expect(await ownersCount()).toEqual(['owner-a']);
  });

  it('неверные данные: без основания, без роли, роль владельца или чужая, логин занят или неверен — ничего не меняется', async () => {
    const body = await bodyOf();
    const fresh = {
      kind: 'new' as const,
      fullName: 'Новая Нурзат',
      login: 'n.novaya',
      phone: null,
    };
    const [ownerRole] = await db()
      .select({ id: schema.roles.id })
      .from(schema.roles)
      .where(and(eq(schema.roles.orgId, f.a.orgId), eq(schema.roles.isOwner, true)));
    const cases: [object, [number, string]][] = [
      [{ reason: '   ' }, [400, 'validation_failed']],
      [{ reason: 'х'.repeat(301) }, [400, 'validation_failed']],
      [{ previous: { mode: 'off', roleId: ownerRole!.id } }, [400, 'role_not_found']],
      [{ previous: { mode: 'off', roleId: f.templateRole(f.b, 'acc') } }, [400, 'role_not_found']],
      [{ next: { ...fresh, fullName: '  ' } }, [400, 'validation_failed']],
      [{ next: { ...fresh, login: 'а б' } }, [400, 'invalid_login']],
      [{ next: { ...fresh, login: 'ACC-B' } }, [400, 'login_taken']],
      [{ next: { ...fresh, phone: '+99650' } }, [400, 'invalid_phone']],
      // Новым владельцем не станет нынешний и отключённый администратором платформы.
      [{ next: { kind: 'employee', ...body.owner } }, [409, 'record_changed']],
    ];
    for (const [over, expected] of cases) {
      expect(await codeOf(await change({ ...body, ...over })), JSON.stringify(over)).toEqual(
        expected,
      );
    }
    await db().update(schema.users).set({ blocked: true }).where(eq(schema.users.login, 'chief-a'));
    expect((await info()).staff.map((s) => s.login)).not.toContain('chief-a');
    expect(await codeOf(await change(body))).toEqual([409, 'record_changed']);
    expect(await ownersCount()).toEqual(['owner-a']);
    // Отказ ничего не закрыл: прежний владелец работает.
    expect((await apiRequest(f.app, 'GET', '/api/auth/me', owner)).status).toBe(200);
  });

  it('сотрудник вместо владельца, прежний отключён: дела, деньги, доступы, история и сообщения', async () => {
    const { mine, cp, foreign } = await giveWork();
    const { waiting, partly } = await giveAccess();
    await giveAccess(f.people['chief-a']!.userId);
    const issued = await issue();
    await linkTelegram(f.app, owner, 7001);
    const chief = await signIn(f.app, 'chief-a', TEST_PASSWORD);
    await linkTelegram(f.app, chief, 7002);
    const acc = await signIn(f.app, 'acc-a', TEST_PASSWORD);

    const i = await info();
    expect(i.held).toEqual({
      contractors: 1,
      reports: 2,
      tasks: 2,
      series: 2,
      projects: 0,
      money: 500_000,
    });
    expect(i.issued).toEqual({ tokens: 1, links: 1 });
    expect(i.owner).toMatchObject({ login: 'owner-a', telegram: true, ai: 1, sessions: 1 });
    expect(i.roles.map((r) => r.name)).not.toContain('Владелец организации');

    const body = await bodyOf({
      previous: { mode: 'off', roleId: f.templateRole(f.a, 'acc') },
      revokeIssued: true,
    });
    const tg = f.deps.telegram as FakeTelegram;
    tg.sent.length = 0;
    const res = await change(body);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(OwnerChanged.parse(await res.json())).toEqual({
      fullName: 'Сотрудник chief-a',
      login: 'chief-a',
      temporaryPassword: null,
    });

    const next = f.people['chief-a']!.employeeId;
    expect(await ownersCount()).toEqual(['chief-a']);
    expect(await employee(mine)).toMatchObject({
      active: false,
      roleId: f.templateRole(f.a, 'acc'),
    });
    // Дела — у нового; сданный отчёт и закрытая задача — как были, чужое без ответственного не тронуто.
    const cps = await db().select().from(schema.contractors);
    expect(cps.find((c) => c.id === cp)!.responsibleEmployeeId).toBe(next);
    expect(cps.find((c) => c.id === foreign)!.responsibleEmployeeId).toBe(
      f.people['acc-a']!.employeeId,
    );
    const reps = await db().select().from(schema.reports);
    expect(
      reps.map((r) => [r.contractorId === cp, r.periodStart, r.responsibleEmployeeId]).sort(),
    ).toEqual(
      [
        [true, '2026-08-01', next],
        [true, '2026-07-01', mine],
        [false, '2026-08-01', next],
        [false, '2026-09-01', null],
      ].sort(),
    );
    const tasks = await db().select().from(schema.tasks);
    expect(Object.fromEntries(tasks.map((x) => [x.title, x.executorEmployeeId]))).toEqual({
      'По контрагенту': next,
      'Без контрагента': next,
      Закрытая: mine,
    });
    const series = await db().select().from(schema.taskSeries);
    expect(series.map((s) => s.executorEmployeeId)).toEqual([next, next]);
    const [money] = await db().select().from(schema.moneyOperations);
    expect(money!.holderEmployeeId).toBe(next);
    expect((await info()).held).toMatchObject({ contractors: 1, tasks: 2, money: 500_000 });

    // Доступы обоих закрыты, у остальных — нет.
    expect((await apiRequest(f.app, 'GET', '/api/auth/me', owner)).status).toBe(401);
    expect((await apiRequest(f.app, 'GET', '/api/auth/me', chief)).status).toBe(401);
    expect((await apiRequest(f.app, 'GET', '/api/auth/me', acc)).status).toBe(200);
    const login = await apiRequest(f.app, 'POST', '/api/auth/login', undefined, {
      login: 'owner-a',
      password: TEST_PASSWORD,
    });
    expect(login.status).toBe(403);
    const conns = await db().select().from(schema.aiConnections);
    expect(conns.map((c) => c.closedReason)).toEqual(['owner_changed', 'owner_changed']);
    expect((await db().select().from(schema.aiCodes)).every((x) => x.usedAt)).toBe(true);
    const props = await db()
      .select({ id: schema.aiProposals.id, state: schema.aiProposals.state })
      .from(schema.aiProposals)
      .where(inArray(schema.aiProposals.id, [waiting, partly]));
    expect(Object.fromEntries(props.map((p) => [p.id, p.state]))).toEqual({
      [waiting]: 'rejected',
      [partly]: 'done',
    });
    const lines = await db()
      .select({ state: schema.aiProposalLines.state })
      .from(schema.aiProposalLines)
      .where(eq(schema.aiProposalLines.proposalId, partly))
      .orderBy(schema.aiProposalLines.ord);
    expect(lines.map((l) => l.state)).toEqual(['accepted', 'rejected']);
    expect((await db().select().from(schema.passwordResetCodes)).every((x) => x.usedAt)).toBe(true);
    const setups = await db().select().from(schema.passwordSetupTokens);
    expect(setups.every((x) => x.expiresAt.getTime() <= Date.now())).toBe(true);
    expect(await revokedAt()).toEqual([true, true]);
    const ended = await db()
      .select({ reason: schema.sessionLog.endReason })
      .from(schema.sessionLog)
      .where(eq(schema.sessionLog.userId, f.a.ownerUserId));
    expect(ended).toEqual([{ reason: 'owner_changed' }]);

    // Реквизиты и история: организация и оба сотрудника, токен и ссылка.
    const card = AdminOrgCard.parse(
      await (
        await apiRequest(f.app, 'GET', `/api/admin/organizations/${f.a.orgId}/card`, admin)
      ).json(),
    );
    expect(card.profile.head).toBe('Сотрудник chief-a');
    expect(card.owner?.login).toBe('chief-a');
    const text = card.history.find((h) => h.reason?.startsWith('Владелец организации'))!.reason!;
    expect(text.replaceAll('\u00a0', ' ')).toBe(
      'Владелец организации сменён: Владелец owner-a (owner-a) → Сотрудник chief-a (chief-a). ' +
        'Основание: Приказ № 5 от 20.12.2026. Прежний владелец: отключён, роль «Бухгалтер»; новому ' +
        'владельцу переданы контрагенты — 1, незавершённые отчёты — 2, открытые задачи — 2, серии задач — 2, проекты — 0, ' +
        'остаток на налоги — 5 000 сом. Закрыто сеансов — 2, подключений ИИ — 2, отменено предложений ИИ — 4, ' +
        'отозвано токенов — 1, ссылок — 1',
    );
    const logs = await db()
      .select({ entity: schema.auditLog.entity, id: schema.auditLog.entityId })
      .from(schema.auditLog)
      .where(
        sql`${schema.auditLog.reason} like 'Владелец организации сменён%' or ${schema.auditLog.reason} like 'Отозван при%'`,
      );
    expect(logs.map((l) => `${l.entity}:${l.id}`).sort()).toEqual(
      [
        `organization:${f.a.orgId}`,
        `employee:${mine}`,
        `employee:${next}`,
        `dm_token:${issued.token}`,
        `dm_link:${issued.link}`,
      ].sort(),
    );

    // Сообщения: прежнему и новому — в Telegram и в колокольчик.
    expect(tg.sent.map((m) => [m.chatId, m.text])).toEqual([
      [
        7001,
        'Владелец организации Организация А изменён администратором платформы. Новый владелец: Сотрудник chief-a. Если вы не согласны, свяжитесь с поддержкой.',
      ],
      [7002, 'Вы теперь владелец организации Организация А. Войдите заново.'],
    ]);
    const bell = await db()
      .select({ userId: schema.bellNotifications.userId })
      .from(schema.bellNotifications)
      .where(eq(schema.bellNotifications.event, 'owner_changed'));
    expect(bell.map((x) => x.userId).sort()).toEqual(
      [f.a.ownerUserId, f.people['chief-a']!.userId].sort(),
    );

    // Повтор того же запроса второй раз ничего не делает.
    expect(await codeOf(await change(body))).toEqual([409, 'record_changed']);
    expect(await ownersCount()).toEqual(['chief-a']);
    // Новый владелец входит прежним паролем и разблокирует прежнего.
    const fresh = await signIn(f.app, 'chief-a', TEST_PASSWORD);
    const unblock = await apiRequest(f.app, 'POST', `/api/staff/${mine}/unblock`, fresh, {
      version: (await employee(mine)).version,
    });
    expect(unblock.status, await unblock.clone().text()).toBe(200);
  });

  it('новый человек, прежний остаётся сотрудником: временный пароль, дела и токены на месте, реквизиты без флажка не меняются', async () => {
    const { mine, cp } = await giveWork();
    await issue();
    const res = await change(
      await bodyOf({
        next: {
          kind: 'new',
          fullName: '  Новая   Нурзат ',
          login: ' N.Novaya ',
          phone: '+996555100200',
        },
        setHead: false,
      }),
    );
    expect(res.status, await res.clone().text()).toBe(200);
    const done = OwnerChanged.parse(await res.json());
    expect(done).toMatchObject({ fullName: 'Новая Нурзат', login: 'n.novaya' });
    expect(await ownersCount()).toEqual(['n.novaya']);
    expect(await employee(mine)).toMatchObject({
      active: true,
      roleId: f.templateRole(f.a, 'acc'),
    });
    const [c] = await db().select().from(schema.contractors).where(eq(schema.contractors.id, cp));
    expect(c!.responsibleEmployeeId).toBe(mine);
    expect(await revokedAt()).toEqual([false, false]);
    const [org] = await db()
      .select()
      .from(schema.organizations)
      .where(eq(schema.organizations.id, f.a.orgId));
    expect(org!.head).toBeNull();

    const login = await apiRequest(f.app, 'POST', '/api/auth/login', undefined, {
      login: 'n.novaya',
      password: done.temporaryPassword,
    });
    expect(login.status).toBe(200);
    expect(MeResponse.parse(await login.json()).user.mustChangePassword).toBe(true);
    // Прежний входит своим паролем, но уже без прав владельца.
    expect((await apiRequest(f.app, 'GET', '/api/auth/me', owner)).status).toBe(401);
    const back = await signIn(f.app, 'owner-a', TEST_PASSWORD);
    expect((await apiRequest(f.app, 'GET', '/api/roles', back)).status).toBe(403);
  });

  it('новый человек вместо отключённого: дела и деньги переходят ему; без Telegram прежнему приходит колокольчик', async () => {
    const { mine, cp } = await giveWork();
    const res = await change(
      await bodyOf({
        next: { kind: 'new', fullName: 'Новая Нурзат', login: 'n.novaya', phone: null },
        previous: { mode: 'off', roleId: f.templateRole(f.a, 'acc') },
      }),
    );
    expect(res.status, await res.clone().text()).toBe(200);
    const next = await ownerId();
    expect(next).not.toBe(mine);
    expect((await employee(mine)).active).toBe(false);
    const [c] = await db().select().from(schema.contractors).where(eq(schema.contractors.id, cp));
    expect(c!.responsibleEmployeeId).toBe(next);
    expect((await info()).held).toEqual({
      contractors: 1,
      reports: 2,
      tasks: 2,
      series: 2,
      projects: 0,
      money: 500_000,
    });
    const bell = await db()
      .select({ userId: schema.bellNotifications.userId })
      .from(schema.bellNotifications)
      .where(eq(schema.bellNotifications.event, 'owner_changed'));
    expect(bell).toEqual([{ userId: f.a.ownerUserId }]);
  });

  it('сотрудник вместо владельца, прежний остаётся: роли поменялись, дела и деньги у каждого свои', async () => {
    const { mine, cp } = await giveWork();
    const chief = f.people['chief-a']!.employeeId;
    await db().insert(schema.moneyOperations).values({
      orgId: f.a.orgId,
      contractorId: cp,
      kind: 'in',
      amount: 70_000,
      total: 70_000,
      opDate: '2026-10-02',
      holderKind: 'employee',
      holderEmployeeId: chief,
    });
    expect((await change(await bodyOf())).status).toBe(200);
    expect(await ownersCount()).toEqual(['chief-a']);
    expect(await employee(mine)).toMatchObject({
      active: true,
      roleId: f.templateRole(f.a, 'acc'),
    });
    const [c] = await db().select().from(schema.contractors).where(eq(schema.contractors.id, cp));
    expect(c!.responsibleEmployeeId).toBe(mine);
    const holders = await db()
      .select({ who: schema.moneyOperations.holderEmployeeId, total: schema.moneyOperations.total })
      .from(schema.moneyOperations)
      .orderBy(schema.moneyOperations.opDate);
    expect(holders.map((h) => [h.who, Number(h.total)])).toEqual([
      [mine, 500_000],
      [chief, 70_000],
    ]);
    const fresh = await signIn(f.app, 'chief-a', TEST_PASSWORD);
    expect((await apiRequest(f.app, 'GET', '/api/roles', fresh)).status).toBe(200);
  });

  it('у сотрудника временный пароль, который знает прежний владелец: пароль меняется, новый видит администратор', async () => {
    const chief = f.people['chief-a']!;
    const before = await info();
    expect(before.staff.find((s) => s.login === 'chief-a')!.temporaryPassword).toBe(false);
    // Сбросили при открытом окне: версия сотрудника не меняется, решает сама смена.
    const body = await bodyOf();
    await db()
      .update(schema.users)
      .set({ mustChangePassword: true })
      .where(eq(schema.users.id, chief.userId));
    expect((await info()).staff.find((s) => s.login === 'chief-a')!.temporaryPassword).toBe(true);
    const res = await change(body);
    expect(res.status, await res.clone().text()).toBe(200);
    const done = OwnerChanged.parse(await res.json());
    expect(done.temporaryPassword).toBeTruthy();
    const login = (password: string) =>
      apiRequest(f.app, 'POST', '/api/auth/login', undefined, { login: 'chief-a', password });
    expect((await login(TEST_PASSWORD)).status).toBe(401);
    const entered = await login(done.temporaryPassword!);
    expect(entered.status).toBe(200);
    expect(MeResponse.parse(await entered.json()).user.mustChangePassword).toBe(true);
  });

  it('токен выпустили, пока окно открыто, — «запись изменена», ничего не меняется', async () => {
    const body = await bodyOf({ previous: { mode: 'off', roleId: f.templateRole(f.a, 'acc') } });
    await issue();
    expect(await codeOf(await change(body))).toEqual([409, 'record_changed']);
    expect(await ownersCount()).toEqual(['owner-a']);
    expect((await apiRequest(f.app, 'GET', '/api/auth/me', owner)).status).toBe(200);
  });

  it('смена не держит чужие записи в историю организации: строка организации взята без ключа', async () => {
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const ready = new Promise<void>((r) => (locked = r));
    const holder = f.t.admin.db.transaction(async (tx) => {
      await ownerChangeOrg(tx, f.a.orgId, { lock: true });
      locked();
      await hold;
    });
    await ready;
    try {
      await f.t.app.db.transaction(async (tx) => {
        await tx.execute(sql`set local lock_timeout = '2s'`);
        await tx.execute(sql`select set_config('app.org_id', ${f.a.orgId}, true),
          set_config('app.user_id', ${f.a.ownerUserId}, true)`);
        await tx.insert(schema.auditLog).values({
          orgId: f.a.orgId,
          entity: 'organization',
          entityId: f.a.orgId,
          action: 'update',
          actorUserId: f.a.ownerUserId,
        });
      });
    } finally {
      release();
      await holder;
    }
  });

  it('у заблокированной организации владельца сменить можно; сбой Telegram смену не отменяет', async () => {
    await linkTelegram(f.app, owner, 7003);
    await db()
      .update(schema.organizations)
      .set({ status: 'blocked' })
      .where(eq(schema.organizations.id, f.a.orgId));
    const tg = f.deps.telegram!;
    f.deps.telegram = { ...tg, sendMessage: () => Promise.reject(new Error('нет связи')) };
    expect((await change(await bodyOf())).status).toBe(200);
    expect(await ownersCount()).toEqual(['chief-a']);
    const [row] = await db()
      .select({ status: schema.telegramOutbox.status })
      .from(schema.telegramOutbox)
      .where(eq(schema.telegramOutbox.kind, 'owner_changed'));
    expect(row!.status).toBe('error');
  });

  it('две смены сразу: проходит одна, владелец один', async () => {
    const body = await bodyOf();
    const i = await info();
    const hr = i.staff.find((s) => s.login === 'hr-a')!;
    const other = {
      ...body,
      next: { kind: 'employee' as const, employeeId: hr.employeeId, version: hr.version },
    };
    const race = createRaceApp(f.t.appUrl, f.deps);
    try {
      const results = await Promise.all([
        change(body, admin, f.a.orgId, race.app),
        change(other, admin, f.a.orgId, race.app),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await ownersCount()).toHaveLength(1);
    } finally {
      await race.close();
    }
  });

  it('функция базы закрывает доступы только администратору платформы и только сотруднику его контекста', async () => {
    const run = (ctx: { orgId: string; userId: string }, userId: string) =>
      withOrgContext(f.t.app.db, ctx, (tx) =>
        tx.execute(sql`select * from app.owner_access_close(${userId}::uuid)`),
      );
    const [platform] = await db()
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.login, 'platform-admin'));
    const denied = expect.objectContaining({ cause: expect.objectContaining({ code: '42501' }) });
    await expect(
      run({ orgId: f.a.orgId, userId: f.a.ownerUserId }, f.a.ownerUserId),
    ).rejects.toEqual(denied);
    await expect(run({ orgId: f.a.orgId, userId: platform!.id }, f.b.ownerUserId)).rejects.toEqual(
      denied,
    );
    await expect(
      run({ orgId: f.a.orgId, userId: platform!.id }, f.a.ownerUserId),
    ).resolves.toHaveLength(1);
  });
});
