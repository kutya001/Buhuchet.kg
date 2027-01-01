import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminReportTypeCounts } from './admin/admin-platform-dicts';
import { withUserContext } from './auth/auth';
import { withOrgContext } from './context';
import { createOrganization, type CreatedOrganization } from './organizations';
import { moneyOperations, projectPayments, projects, users } from './schema';
import { activeAssignmentCounts } from './reports/reports';
import { typeReportCountsOfOrg } from './reports/reports-redue';
import { createEmployee } from './staff/staff';
import {
  createTestDatabaseAt,
  databaseAvailable,
  seedAccessReference,
  seedPlatformDictionaries,
} from './testing';

/*
 * Общая основа пакета «Исправления по аудиту 06.12.2026» (этап 0; миграция 0188). Рабочая база выпуска —
 * на 0187: тест вставляет данные «как на стенде» (списания в бонус до получателя, история смены
 * ответственного, стоимость проекта 0), применяет 0188 как выпуск и проверяет заполнение, затем —
 * правила новой схемы: триггеры для прежнего кода, ключи повтора, устаревшие сообщения очереди,
 * счётчики видов отчётов Админки одним запросом.
 */

const violates = (constraint: string) =>
  expect.objectContaining({ cause: expect.objectContaining({ constraint_name: constraint }) });

describe.skipIf(!databaseAvailable())('Пакет 06.12.2026, этап 0: миграция 0188', () => {
  let db: Awaited<ReturnType<typeof createTestDatabaseAt>>;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  let adminId = '';
  const notices: string[] = [];
  /** Сотрудники организации А: прежний ответственный, нынешний, сотрудник счёта. */
  const emp = { old: '', now: '', holder: '' };
  /** Контрагенты А; у `none` нет ответственного. */
  const cp = { moved: '', stable: '', none: '', fromNone: '', bare: '' };
  /** Списания в бонус «до выпуска». */
  const op = {
    beforeMove: '',
    afterMove: '',
    stable: '',
    holder: '',
    fromNone: '',
    lost: '',
    in: '',
  };
  const project = { zero: '', plan: '' };

  /** Запросы владельцем базы: данные «до выпуска» в столбцах схемы 0187. */
  const raw = () => db.admin.sql;

  /** Запросы «было — станет» для заказчика (`src/audit/*.sql`) владельцем схемы, как в SQL-редакторе. */
  const auditQuery = <T extends Record<string, unknown>>(file: string) =>
    db.admin.db.execute<T>(
      sql.raw(readFileSync(new URL(`./audit/${file}`, import.meta.url), 'utf8')),
    );
  /** Строки Н-80 запроса денег: ИНН контрагента, чей бонус сейчас, чей станет. */
  const bonusPreview = async () =>
    (
      await auditQuery<{
        inn: string;
        finding: string;
        who_was: string | null;
        who_becomes: string | null;
      }>('money-preview-06-12.sql')
    )
      .filter((r) => r.finding === 'Н-80')
      .map((r) => [r.inn, r.who_was, r.who_becomes].join(' | '))
      .sort();
  let bonusPreviewBefore: string[] = [];

  const asOwner = <T>(org: CreatedOrganization, fn: Parameters<typeof withOrgContext<T>>[2]) =>
    withOrgContext(db.app.db, { orgId: org.orgId, userId: org.ownerUserId }, fn);

  async function newEmployee(org: CreatedOrganization, login: string, fullName: string) {
    const role = org.roles.find((r) => r.templateCode === 'acc')!;
    return asOwner(org, (tx) =>
      createEmployee(tx, {
        fullName,
        shortName: fullName.split(' ')[0]!,
        login,
        passwordHash: 'x',
        phone: null,
        role,
      }),
    );
  }

  /** Контрагент в столбцах схемы 0187. */
  async function newContractor(org: CreatedOrganization, inn: string, responsible: string | null) {
    const [row] = await raw()<{ id: string }[]>`
      insert into contractors (org_id, name, inn, phone, form_code, start_date, responsible_employee_id,
        created_at)
      values (${org.orgId}, ${`ОсОО «${inn}»`}, ${inn}, '+996505890076', 'ФС-01', '2026-01-01',
        ${responsible}, '2026-01-01T00:00:00Z')
      returning id`;
    return row!.id;
  }

  /** «Списание в бонус» до выпуска (без получателя: столбца ещё нет). */
  async function oldBonus(contractorId: string, at: string, holder: string | null, kind = 'bonus') {
    const [row] = await raw()<{ id: string }[]>`
      insert into money_operations (org_id, contractor_id, kind, amount, total, op_date, holder_kind,
        holder_employee_id, created_at)
      values (${a.orgId}, ${contractorId}, ${kind}, 50000, ${kind === 'in' ? 50000 : null},
        ${at.slice(0, 10)}, ${holder ? 'employee' : 'org'}, ${holder}, ${at})
      returning id`;
    return row!.id;
  }

  /** Строка истории контрагента «Ответственный: было → стало». */
  async function responsibleChange(contractorId: string, at: string, from: unknown, to: unknown) {
    await raw()`
      insert into audit_log (org_id, entity, entity_id, contractor_id, action, changes, at)
      values (${a.orgId}, 'contractor', ${contractorId}, ${contractorId}, 'update',
        ${JSON.stringify([{ field: 'responsibleEmployeeId', from, to }])}::jsonb, ${at})`;
  }

  beforeAll(async () => {
    db = await createTestDatabaseAt('0187_policy_in_work_partial_pay');
    await seedAccessReference(db.admin.db);
    // Организации создаёт нынешний код: он пишет все столбцы организации, её настроек и владельца, а на 0187
    // столбцов из миграций после неё ещё нет — на время создания записей они добавляются и убираются перед migrateRest,
    // который добавит их сам (`dash_links` — 0198; `email` и `photo_key` — 0206;
    // `ai_…` — 0213, 0214, 0219; docs/typical-mistakes.md № 127).
    const laterColumns = [
      ['org_settings', 'dash_links', 'boolean not null default false'],
      ['organizations', 'email', 'text'],
      ['employees', 'photo_key', 'text'],
      ['org_settings', 'ai_enabled', 'boolean not null default false'],
      ['org_settings', 'ai_access', "jsonb not null default '{}'"],
      ['org_settings', 'ai_fast', 'boolean not null default false'],
      ['org_settings', 'ai_acts', "jsonb not null default '{}'"],
      ['org_settings', 'ai_day_limit', 'integer not null default 200'],
      ['employees', 'ai_fast', 'boolean not null default false'],
      ['org_settings', 'ai_chat', 'boolean not null default true'],
    ] as const;
    for (const [table, column, type] of laterColumns) {
      await raw().unsafe(`alter table ${table} add column ${column} ${type}`);
    }
    await raw()`
      insert into ownership_forms (code, name, sort_order) values ('ФС-01', 'ОсОО', 1)
      on conflict (code) do nothing`;
    a = await createOrganization(db.app.db, {
      name: 'ОсОО «Альфа 0612»',
      inn: '01206201810451',
      slug: 'p0612-a',
      owner: { fullName: 'Асанов Асан', login: 'p0612-owner-a', passwordHash: 'x' },
    });
    b = await createOrganization(db.app.db, {
      name: 'ОсОО «Бета 0612»',
      inn: '01206201810452',
      slug: 'p0612-b',
      owner: { fullName: 'Бекова Бермет', login: 'p0612-owner-b', passwordHash: 'x' },
    });
    const [admin] = await db.admin.db
      .insert(users)
      .values({ login: 'p0612-admin', passwordHash: 'x', isPlatformAdmin: true })
      .returning({ id: users.id });
    adminId = admin!.id;
    emp.old = await newEmployee(a, 'p0612-old', 'Прежний Сотрудник');
    emp.now = await newEmployee(a, 'p0612-now', 'Нынешний Сотрудник');
    emp.holder = await newEmployee(a, 'p0612-holder', 'Кассир Сотрудник');

    cp.moved = await newContractor(a, '01206201800001', emp.now);
    cp.stable = await newContractor(a, '01206201800002', emp.now);
    cp.none = await newContractor(a, '01206201800003', null);
    cp.fromNone = await newContractor(a, '01206201800004', emp.now);
    cp.bare = await newContractor(a, '01206201800005', null);

    // «moved»: списание 10.10, 20.10 ответственный сменился с прежнего на нынешнего, ещё списание 25.10.
    op.beforeMove = await oldBonus(cp.moved, '2026-10-10T06:00:00Z', null);
    await responsibleChange(cp.moved, '2026-10-20T06:00:00Z', emp.old, emp.now);
    await responsibleChange(cp.moved, '2026-10-22T06:00:00Z', emp.now, emp.old);
    await responsibleChange(cp.moved, '2026-10-23T06:00:00Z', emp.old, emp.now);
    op.afterMove = await oldBonus(cp.moved, '2026-10-25T06:00:00Z', null);
    // Смен ответственного не было — нынешний.
    op.stable = await oldBonus(cp.stable, '2026-10-10T06:00:00Z', emp.holder);
    // Ответственного нет — сотрудник счёта.
    op.holder = await oldBonus(cp.none, '2026-10-10T06:00:00Z', emp.holder);
    // В момент списания ответственного не было (было «пусто») — сотрудник счёта, а не нынешний.
    op.fromNone = await oldBonus(cp.fromNone, '2026-10-10T06:00:00Z', emp.holder);
    await responsibleChange(cp.fromNone, '2026-10-20T06:00:00Z', null, emp.now);
    // Ни ответственного, ни сотрудника счёта — получателя нет (журнал выпуска называет число).
    op.lost = await oldBonus(cp.bare, '2026-10-10T06:00:00Z', null);
    // Не бонус — не трогается.
    op.in = await oldBonus(cp.moved, '2026-10-10T06:00:00Z', null, 'in');

    const [zero] = await raw()<{ id: string }[]>`
      insert into projects (org_id, contractor_id, name, starts_on, ends_on, lead_employee_id, plan)
      values (${a.orgId}, ${cp.stable}, 'Проект без стоимости', '2026-10-01', '2026-10-31',
        ${emp.now}, 0)
      returning id`;
    const [plan] = await raw()<{ id: string }[]>`
      insert into projects (org_id, contractor_id, name, starts_on, ends_on, lead_employee_id, plan)
      values (${a.orgId}, ${cp.stable}, 'Проект со стоимостью', '2026-10-01', '2026-10-31',
        ${emp.now}, 500000)
      returning id`;
    project.zero = zero!.id;
    project.plan = plan!.id;

    // Списки «было — станет» заказчик смотрит на рабочей базе до выпуска — она на 0187, без 0188.
    bonusPreviewBefore = await bonusPreview();
    expect(await auditQuery('pay-due-preview-06-12.sql')).toEqual([]);

    // Столбцы из поздних миграций — убрать: их добавит migrateRest.
    for (const [table, column] of laterColumns) {
      await raw().unsafe(`alter table ${table} drop column ${column}`);
    }
    await db.migrateRest((line) => notices.push(line));
    // Справочники платформы — наполнением нынешнего кода, то есть после всех миграций: оно пишет и
    // столбцы, которых на 0187 ещё нет (`banks.bik_code`, миграция 0194; аудит 06.12, Н-73).
    await seedPlatformDictionaries(db.admin.db);
  }, 240_000);

  afterAll(async () => {
    await db?.drop();
  });

  const recipientOf = async (id: string) => {
    const [row] = await raw()<{ bonus_employee_id: string | null }[]>`
      select bonus_employee_id from money_operations where id = ${id}`;
    return row!.bonus_employee_id;
  };

  describe('выпуск на базе 0187', () => {
    it('запросы «было — станет» идут и на базе до выпуска; получатели Н-80 — те же, что ставит 0188', async () => {
      expect(bonusPreviewBefore).toEqual([
        '01206201800001 | счёт организации | Нынешний',
        '01206201800001 | счёт организации | Прежний',
        '01206201800002 | Кассир | Нынешний',
        '01206201800005 | счёт организации | —',
      ]);
      expect(await bonusPreview()).toEqual(bonusPreviewBefore);
    });

    it('получатель прежних списаний — ответственный в момент списания по истории', async () => {
      // Первая смена после списания — «было» прежний: он и отвечал 10.10.
      expect(await recipientOf(op.beforeMove)).toBe(emp.old);
      // После последней смены — нынешний ответственный.
      expect(await recipientOf(op.afterMove)).toBe(emp.now);
      expect(await recipientOf(op.stable)).toBe(emp.now);
      expect(await recipientOf(op.holder)).toBe(emp.holder);
      expect(await recipientOf(op.fromNone)).toBe(emp.holder);
      expect(await recipientOf(op.lost)).toBeNull();
      expect(await recipientOf(op.in)).toBeNull();
    });

    it('журнал выпуска называет только число списаний без получателя', () => {
      expect(notices).toContain('NOTICE: Списания в бонус без получателя после заполнения: 1');
    });

    it('стоимость проекта 0 стала пустой, версия выросла; заданная не изменилась', async () => {
      const rows = await raw()<{ id: string; plan: string | null; version: number }[]>`
        select id, plan::text, version from projects where id in (${project.zero}, ${project.plan})`;
      const of = (id: string) => rows.find((r) => r.id === id);
      expect(of(project.zero)).toMatchObject({ plan: null, version: 2 });
      expect(of(project.plan)).toMatchObject({ plan: '500000', version: 1 });
    });
  });

  describe('новая схема', () => {
    const bonus = (
      contractorId: string,
      patch: Partial<typeof moneyOperations.$inferInsert> = {},
    ) =>
      asOwner(a, async (tx) => {
        const [row] = await tx
          .insert(moneyOperations)
          .values({
            orgId: a.orgId,
            contractorId,
            kind: 'bonus',
            amount: 10_000,
            opDate: '2026-12-06',
            holderKind: 'org',
            ...patch,
          })
          .returning({ id: moneyOperations.id, to: moneyOperations.bonusEmployeeId });
        return row!;
      });

    it('списание без получателя (прежний код): ответственный сейчас, без него — сотрудник счёта', async () => {
      expect((await bonus(cp.moved)).to).toBe(emp.now);
      expect(
        (await bonus(cp.none, { holderKind: 'employee', holderEmployeeId: emp.holder })).to,
      ).toBe(emp.holder);
      expect((await bonus(cp.bare)).to).toBeNull();
      // Получатель, переданный кодом, не меняется.
      expect((await bonus(cp.moved, { bonusEmployeeId: emp.old })).to).toBe(emp.old);
    });

    it('получатель — только у списания в бонус и только сотрудник своей организации', async () => {
      await expect(
        asOwner(a, (tx) =>
          tx.insert(moneyOperations).values({
            orgId: a.orgId,
            contractorId: cp.moved,
            kind: 'refund',
            amount: 10_000,
            opDate: '2026-12-06',
            holderKind: 'org',
            bonusEmployeeId: emp.now,
          }),
        ),
      ).rejects.toEqual(violates('money_operations_bonus_employee_check'));
      await expect(bonus(cp.moved, { bonusEmployeeId: b.ownerEmployeeId })).rejects.toEqual(
        violates('money_operations_bonus_employee_fk'),
      );
    });

    it('чужая организация не видит списаний с получателем', async () => {
      const own = await bonus(cp.moved);
      const seen = await asOwner(b, (tx) =>
        tx
          .select({ id: moneyOperations.id })
          .from(moneyOperations)
          .where(eq(moneyOperations.id, own.id)),
      );
      expect(seen).toEqual([]);
    });

    it('прежний код со стоимостью проекта 0 сохраняет «не задана»; отрицательная — нельзя', async () => {
      const [made] = await asOwner(a, (tx) =>
        tx
          .insert(projects)
          .values({
            orgId: a.orgId,
            contractorId: cp.stable,
            name: 'Новый проект',
            startsOn: '2026-12-01',
            endsOn: '2026-12-31',
            leadEmployeeId: emp.now,
            plan: 0,
          })
          .returning({ id: projects.id, plan: projects.plan }),
      );
      expect(made!.plan).toBeNull();
      const [edited] = await asOwner(a, (tx) =>
        tx
          .update(projects)
          .set({ plan: 0 })
          .where(eq(projects.id, project.plan))
          .returning({ plan: projects.plan }),
      );
      expect(edited!.plan).toBeNull();
      await expect(
        asOwner(a, (tx) =>
          tx.update(projects).set({ plan: -100 }).where(eq(projects.id, project.plan)),
        ),
      ).rejects.toEqual(violates('projects_plan_check'));
    });

    it('ключ повтора: второй раз с тем же ключом в организации — нельзя, в другой — можно', async () => {
      const key = randomUUID();
      await bonus(cp.moved, { requestKey: key });
      await expect(bonus(cp.moved, { requestKey: key })).rejects.toEqual(
        violates('money_operations_request_key'),
      );
      const [bCp] = await raw()<{ id: string }[]>`
        insert into contractors (org_id, name, inn, phone, form_code, start_date)
        values (${b.orgId}, 'ОсОО «Бета-клиент»', '01206201800009', '+996505890076', 'ФС-01',
          '2026-01-01')
        returning id`;
      await asOwner(b, (tx) =>
        tx.insert(moneyOperations).values({
          orgId: b.orgId,
          contractorId: bCp!.id,
          kind: 'bonus',
          amount: 10_000,
          opDate: '2026-12-06',
          holderKind: 'org',
          requestKey: key,
        }),
      );
      // Оплата проекта: та же защита; «возврат» по умолчанию — нет.
      const pay = (requestKey: string) =>
        asOwner(a, (tx) =>
          tx
            .insert(projectPayments)
            .values({
              orgId: a.orgId,
              projectId: project.plan,
              amount: 1_000,
              paidOn: '2026-12-06',
              requestKey,
            })
            .returning({ back: projectPayments.back }),
        );
      const projectKey = randomUUID();
      expect((await pay(projectKey))[0]!.back).toBe(false);
      await expect(pay(projectKey)).rejects.toEqual(violates('project_payments_request_key'));
      // Остальные оплаты — тот же частичный уникальный индекс по организации и ключу.
      const indexes = await raw()<{ indexname: string; indexdef: string }[]>`
        select indexname, indexdef from pg_indexes
        where schemaname = 'public' and indexname like '%request_key'
          -- Таблицы «Учёта» (миграция 0223) — того же вида, их сверяет цикл ниже.
          order by indexname`;
      expect(indexes.map((i) => i.indexname).filter((n) => !/^(firm|pay)_/.test(n))).toEqual([
        'fee_payments_request_key',
        'money_operations_request_key',
        'one_off_service_payments_request_key',
        'project_payments_request_key',
      ]);
      for (const i of indexes) {
        expect(i.indexdef).toMatch(
          /UNIQUE INDEX .* \(org_id, request_key\) WHERE \(request_key IS NOT NULL\)/,
        );
      }
    });

    it('очередь Telegram: ждавшие дольше суток — «устарело», остальные не тронуты', async () => {
      const add = async (status: string, hoursAgo: number) => {
        const [row] = await raw()<{ id: string }[]>`
          insert into telegram_outbox (org_id, user_id, chat_id, kind, text, status, created_at)
          values (${a.orgId}, ${a.ownerUserId}, 777000222, 'broadcast', 'Сообщение', ${status},
            now() - make_interval(hours => ${hoursAgo}))
          returning id`;
        return row!.id;
      };
      const stale = await add('pending', 30);
      const fresh = await add('pending', 2);
      const sent = await add('sent', 30);
      // Зовёт задача отправки — роль приложения без организации в контексте.
      const [res] = await db.app.sql<
        { n: number }[]
      >`select app.telegram_outbox_expire(now()) as n`;
      expect(res!.n).toBe(1);
      const rows = await raw()<{ id: string; status: string; last_error: string | null }[]>`
        select id, status, last_error from telegram_outbox where id in (${stale}, ${fresh}, ${sent})`;
      const of = (id: string) => rows.find((r) => r.id === id);
      expect(of(stale)).toMatchObject({ status: 'stale', last_error: 'stale' });
      expect(of(fresh)?.status).toBe('pending');
      expect(of(sent)?.status).toBe('sent');
      // Повтор ничего не меняет.
      const [again] = await db.app.sql<
        { n: number }[]
      >`select app.telegram_outbox_expire(now()) as n`;
      expect(again!.n).toBe(0);
      // Будущая дата — не позже часов базы: ждавшая 2 часа строка остаётся.
      const [future] = await db.app.sql<
        { n: number }[]
      >`select app.telegram_outbox_expire(now() + interval '30 days') as n`;
      expect(future!.n).toBe(0);
      // Из контекста запроса (организация, пользователь) — 0 и ничего не меняется.
      await add('pending', 30);
      const inOrg = await asOwner(a, (tx) =>
        tx.execute<{ n: number }>(sql`select app.telegram_outbox_expire(now()) as n`),
      );
      expect([...inOrg][0]?.n).toBe(0);
      const asUser = await withUserContext(db.app.db, adminId, (tx) =>
        tx.execute<{ n: number }>(sql`select app.telegram_outbox_expire(now()) as n`),
      );
      expect([...asUser][0]?.n).toBe(0);
      const [later] = await db.app.sql<
        { n: number }[]
      >`select app.telegram_outbox_expire(now()) as n`;
      expect(later!.n).toBe(1);
      expect(
        (await raw()`select 1 from telegram_outbox where id = ${fresh} and status = 'pending'`)
          .length,
      ).toBe(1);
    });

    it('счётчики видов отчётов Админки одним запросом совпадают с прежними по организациям', async () => {
      const [code1, code2] = (
        await raw()<{ code: string }[]>`select code from report_types order by code limit 2`
      ).map((r) => r.code);
      const assign = (
        org: CreatedOrganization,
        contractorId: string,
        code: string,
        ended = false,
      ) =>
        raw()`
          insert into assignments (org_id, contractor_id, report_type_code, from_month, ended_on)
          values (${org.orgId}, ${contractorId}, ${code!}, '2026-01-01',
            ${ended ? '2026-06-30' : null})`;
      const report = (
        org: CreatedOrganization,
        contractorId: string,
        code: string,
        status: string,
        start: string,
        superseded = false,
      ) =>
        raw()`
          insert into reports (org_id, contractor_id, report_type_code, period, period_start, act,
            due_base, due_date, status, superseded)
          values (${org.orgId}, ${contractorId}, ${code!}, 'M', ${start}, 'sub', '2026-12-25',
            '2026-12-25', ${status}, ${superseded})`;
      const [bCp] = await raw()<{ id: string }[]>`
        insert into contractors (org_id, name, inn, phone, form_code, start_date, service_status)
        values (${b.orgId}, 'ОсОО «Бета-архив»', '01206201800010', '+996505890076', 'ФС-01',
          '2026-01-01', 'archived')
        returning id`;
      await assign(a, cp.moved, code1!);
      await assign(a, cp.stable, code1!, true);
      await assign(a, cp.none, code2!);
      await assign(b, bCp!.id, code1!);
      await report(a, cp.moved, code1!, 'todo', '2026-10-01');
      await report(a, cp.moved, code1!, 'submitted', '2026-09-01');
      await report(a, cp.stable, code1!, 'needs_fix', '2026-10-01', true);
      await report(b, bCp!.id, code1!, 'in_progress', '2026-10-01');
      await report(b, bCp!.id, code2!, 'not_required', '2026-10-01');

      // Прежний подсчёт — по организации своей транзакцией; функция базы должна давать то же.
      const assigned = new Map<string, number>();
      const reportCounts = new Map<string, { total: number; open: number; orgs: number }>();
      for (const org of [a, b]) {
        const ctx = { orgId: org.orgId };
        for (const [code, n] of await withOrgContext(db.app.db, ctx, activeAssignmentCounts)) {
          assigned.set(code, (assigned.get(code) ?? 0) + n);
        }
        for (const [code, n] of await withOrgContext(db.app.db, ctx, typeReportCountsOfOrg)) {
          const x = reportCounts.get(code) ?? { total: 0, open: 0, orgs: 0 };
          reportCounts.set(code, {
            total: x.total + n.total,
            open: x.open + n.open,
            orgs: x.orgs + (n.open > 0 ? 1 : 0),
          });
        }
      }
      const one = await withUserContext(db.app.db, adminId, (tx) =>
        tx.execute<{ code: string; assigned: number; total: number; open: number; orgs: number }>(
          sql`select * from app.admin_report_type_counts() order by code`,
        ),
      );
      const codes = [...new Set([...assigned.keys(), ...reportCounts.keys()])].sort();
      const expected = codes.map((code) => ({
        code,
        assigned: assigned.get(code) ?? 0,
        ...(reportCounts.get(code) ?? { total: 0, open: 0, orgs: 0 }),
      }));
      expect([...one].sort((x, y) => x.code.localeCompare(y.code))).toEqual(
        expected.sort((x, y) => x.code.localeCompare(y.code)),
      );
      expect(expected.find((x) => x.code === code1)).toEqual({
        code: code1,
        assigned: 1,
        total: 4,
        open: 2,
        orgs: 2,
      });
      // Обёртка для Админки (Н-37): одним запросом — «Назначен» и отчёты; пустые виды не попадают.
      const counts = await adminReportTypeCounts(db.app.db, adminId);
      expect(counts.assigned.get(code1!)).toBe(1);
      expect(counts.reports.get(code1!)).toEqual({ total: 4, open: 2, orgs: 2 });
      expect([...counts.assigned.values()].every((n) => n > 0)).toBe(true);
      expect([...counts.reports.values()].every((r) => r.total > 0)).toBe(true);

      // Не администратору платформы — пусто.
      const owner = await asOwner(a, (tx) =>
        tx.execute(sql`select * from app.admin_report_type_counts()`),
      );
      expect([...owner]).toEqual([]);
      const ownerNoOrg = await withUserContext(db.app.db, a.ownerUserId, (tx) =>
        tx.execute(sql`select * from app.admin_report_type_counts()`),
      );
      expect([...ownerNoOrg]).toEqual([]);
      // Администратор платформы в контексте организации (карточка организации) — тоже пусто.
      const adminInOrg = await withOrgContext(
        db.app.db,
        { orgId: a.orgId, userId: adminId },
        (tx) => tx.execute(sql`select * from app.admin_report_type_counts()`),
      );
      expect([...adminInOrg]).toEqual([]);
    });
  });
});
