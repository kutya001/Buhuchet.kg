import { MonthClosedError } from '@buhuchet/domain';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withUserContext } from '../auth/auth';
import type { Tx } from '../client';
import { withOrgContext } from '../context';
import { DM_CLOSED_TABLES } from '../datamart/datamart-roles';
import { runDmAdmin } from '../datamart/datamart-run';
import { writeHistory } from '../history';
import { createOrganization, type CreatedOrganization } from '../organizations';
import { createEmployee } from '../staff/staff';
import {
  createTestDatabaseAt,
  databaseAvailable,
  seedAccessReference,
  seedPlatformDictionaries,
} from '../testing';
import { assertMonthOpen, lockClosing } from './closing';
import { withPayAccess } from './payroll';
import { responsibleAt } from './responsible';

/*
 * Миграция 0223 («Управленческий учёт», доработки 01.01.2027): прежние суммы не изменились; чужая организация не
 * видит ни одной новой таблицы; зарплату видят владелец, payView и payRun, сотрудник — только свой утверждённый
 * листок; смену ответственного журналирует база; закрытый месяц не принимает записи.
 */

const PAY_TABLES = [
  'pay_absences',
  'pay_dismissals',
  'pay_list_rows',
  'pay_lists',
  'pay_openings',
  'pay_outs',
  'pay_premiums',
  'pay_sheet_reports',
  'pay_sheet_rows',
  'pay_sheets',
  'pay_tax_payments',
  'pay_terms',
  'pay_timesheet_days',
  'pay_withholdings',
  'pay_workers',
] as const;
const ORG_TABLES = [
  'contractor_responsible_log',
  'firm_account_openings',
  'firm_categories',
  'firm_expense_payments',
  'firm_expenses',
  'firm_moves',
  'firm_plan',
  'firm_reconciliations',
  'firm_recurring',
  'firm_settings',
  'firm_suppliers',
  'month_closing_events',
  'month_closings',
] as const;
const TABLES = [...ORG_TABLES, ...PAY_TABLES];

const pgCode = (code: string) =>
  expect.objectContaining({ cause: expect.objectContaining({ code }) });
const denied = pgCode('42501');

describe.skipIf(!databaseAvailable())('Миграция 0223: «Управленческий учёт»', () => {
  let db: Awaited<ReturnType<typeof createTestDatabaseAt>>;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  const emp = { acc: '', pay: '', run: '' };
  const userOf: Record<string, string> = {};
  let cp = '';
  let before: unknown[] = [];

  const raw = () => db.admin.sql;
  const asUser = <T>(orgId: string, userId: string, fn: (tx: Tx) => Promise<T>) =>
    withOrgContext(db.app.db, { orgId, userId }, fn);
  const as = <T>(o: CreatedOrganization, fn: (tx: Tx) => Promise<T>) =>
    asUser(o.orgId, o.ownerUserId, fn);
  const rows = async (tx: Tx, q: SQL) => [...(await tx.execute<Record<string, unknown>>(q))];
  const count = async (tx: Tx, table: string) =>
    Number((await rows(tx, sql`select count(*)::int as n from ${sql.identifier(table)}`))[0]!.n);

  const totals = async () => [
    ...(await raw()`
      select o.id,
        (select coalesce(sum(p.amount), 0)::bigint from fee_payments p where p.org_id = o.id and p.deleted_at is null) as fee,
        (select coalesce(sum(p.amount), 0)::bigint from one_off_service_payments p where p.org_id = o.id and p.deleted_at is null) as services,
        (select coalesce(sum(case when p.back then -p.amount else p.amount end), 0)::bigint from project_payments p where p.org_id = o.id and p.deleted_at is null) as projects,
        (select coalesce(sum(w.amount), 0)::bigint from bonus_writeoffs w where w.org_id = o.id) as bonuses,
        (select coalesce(sum(m.amount), 0)::bigint from money_operations m where m.org_id = o.id and m.cancelled_at is null) as ops
      from organizations o order by o.id`),
  ];

  /** По одной записи в каждой таблице «Учёта»: документ ноября утверждён, декабря — черновик. */
  const fill = (o: CreatedOrganization, employeeId: string, otherId: string, reportId: string) =>
    as(o, async (tx) => {
      const id = async (q: SQL) => (await rows(tx, q))[0]!.id as string;
      const run = (q: SQL) => tx.execute(q);
      await run(sql`insert into firm_settings (since) values ('2026-11-01')`);
      await run(
        sql`insert into firm_account_openings (account_kind, balance) values ('cash', 100000)`,
      );
      const cat = await id(sql`insert into firm_categories (name) values ('Аренда') returning id`);
      const sup = await id(
        sql`insert into firm_suppliers (name) values ('Бизнес-центр') returning id`,
      );
      const exp = await id(
        sql`insert into firm_expenses (expense_date, category_id, supplier_id, month, amount) values ('2026-11-05', ${cat}, ${sup}, '2026-11-01', 3000000) returning id`,
      );
      await run(
        sql`insert into firm_expense_payments (expense_id, paid_on, amount, account_kind) values (${exp}, '2026-11-06', 1000000, 'cash')`,
      );
      await run(
        sql`insert into firm_recurring (direction, frequency, amount, category_id, name, from_month, day) values ('out', 'm', 3000000, ${cat}, 'Аренда', '2026-11-01', 5)`,
      );
      await run(
        sql`insert into firm_moves (kind, moved_on, account_kind, amount) values ('own+', '2026-11-02', 'cash', 5000000)`,
      );
      await run(
        sql`insert into firm_reconciliations (account_kind, on_date, bank_balance, difference) values ('cash', '2026-11-30', 100, 0)`,
      );
      await run(
        sql`insert into firm_plan (month, category_id, amount) values ('2026-11-01', ${cat}, 3000000)`,
      );
      await run(sql`insert into pay_workers (name) values ('Уборка')`);
      await run(
        sql`insert into pay_terms (employee_id, from_date, kind, hired_on, methods) values (${employeeId}, '2026-11-01', 'td', '2026-11-01', '{"salary":{"v":4000000}}')`,
      );
      await run(sql`insert into pay_openings (employee_id) values (${employeeId})`);
      await run(
        sql`insert into pay_absences (employee_id, kind, from_date, to_date) values (${employeeId}, 'vac', '2026-11-10', '2026-11-12')`,
      );
      await run(
        sql`insert into pay_premiums (employee_id, month, amount, reason) values (${employeeId}, '2026-11-01', 100000, 'За работу')`,
      );
      await run(
        sql`insert into pay_timesheet_days (employee_id, day, hours) values (${employeeId}, '2026-11-03', 8)`,
      );
      for (const [month, ok] of [
        ['2026-11-01', true],
        ['2026-12-01', false],
      ] as const) {
        const sheet = await id(
          sql`insert into pay_sheets (month, status, approved_at, approved_by) values (${month}, ${ok ? 'ok' : 'draft'}, ${ok ? sql`now()` : null}, ${ok ? o.ownerUserId : null}) returning id`,
        );
        await run(
          sql`insert into pay_sheet_rows (sheet_id, employee_id, person_name, kind, lines, gross, social, tax, net, firm_social, tax_top_up, cost, deduction) values (${sheet}, ${employeeId}, 'Асанова А.', 'td', '[]', 4000000, 400000, 350000, 3250000, 90000, 0, 4090000, 100000)`,
        );
        // Второй человек документа и прежняя редакция строки («fix»): самому сотруднику они не видны.
        await run(
          sql`insert into pay_sheet_rows (sheet_id, employee_id, person_name, kind, lines, gross, social, tax, net, firm_social, tax_top_up, cost, deduction) values (${sheet}, ${otherId}, 'Другой Д.', 'td', '[]', 9000000, 900000, 800000, 7300000, 200000, 0, 9200000, 100000)`,
        );
        await run(
          sql`insert into pay_sheet_rows (sheet_id, variant, employee_id, person_name, kind, lines, gross, social, tax, net, firm_social, tax_top_up, cost, deduction) values (${sheet}, 'fix', ${employeeId}, 'Асанова А.', 'td', '[]', 1, 0, 0, 1, 0, 0, 1, 0)`,
        );
        await run(
          sql`insert into pay_sheet_reports (sheet_id, employee_id, report_id, amount) values (${sheet}, ${employeeId}, ${reportId}, 1000)`,
        );
      }
      const list = await id(
        sql`insert into pay_lists (month, kind, account_kind, paid_on) values ('2026-11-01', 'pay', 'cash', '2026-12-05') returning id`,
      );
      await run(
        sql`insert into pay_list_rows (list_id, employee_id, amount) values (${list}, ${employeeId}, 3250000)`,
      );
      await run(
        sql`insert into pay_outs (month, kind, employee_id, amount, paid_on, account_kind, list_id) values ('2026-11-01', 'pay', ${employeeId}, 3250000, '2026-12-05', 'cash', ${list})`,
      );
      await run(
        sql`insert into pay_outs (month, kind, employee_id, amount, paid_on, account_kind) values ('2026-11-01', 'pay', ${otherId}, 7300000, '2026-12-05', 'cash')`,
      );
      await run(
        sql`insert into pay_outs (month, kind, employee_id, amount, paid_on, account_kind, deleted_at, deleted_by, delete_reason) values ('2026-11-01', 'adv', ${employeeId}, 100, '2026-11-20', 'cash', now(), ${o.ownerUserId}, 'Ошибка')`,
      );
      await run(
        sql`insert into pay_tax_payments (month, kind, amount, paid_on, account_kind) values ('2026-11-01', 'tax', 350000, '2026-12-15', 'cash')`,
      );
      await run(
        sql`insert into pay_withholdings (employee_id, overpaid_month, month, reason, amount) values (${employeeId}, '2026-11-01', '2026-12-01', 'advance', 1000)`,
      );
      await run(
        sql`insert into pay_dismissals (employee_id, dismissed_on) values (${employeeId}, '2026-12-31')`,
      );
      const closing = await id(
        sql`insert into month_closings (month) values ('2026-10-01') returning id`,
      );
      await run(
        sql`insert into month_closing_events (closing_id, kind) values (${closing}, 'closed')`,
      );
    });

  beforeAll(async () => {
    db = await createTestDatabaseAt('0222_en0_ip_reports');
    await seedAccessReference(db.admin.db);
    await seedPlatformDictionaries(db.admin.db);
    const org = (n: string, inn: string) =>
      createOrganization(db.app.db, {
        name: `Организация ${n}`,
        inn,
        slug: `pkg0101-${n}`,
        owner: { fullName: 'Владелец', login: `pkg0101-${n}`, passwordHash: 'x' },
      });
    a = await org('a', '01012702710461');
    b = await org('b', '01012702710462');
    for (const k of ['acc', 'pay', 'run'] as const) {
      emp[k] = await as(a, (tx) =>
        createEmployee(tx, {
          fullName: `Сотрудник ${k}`,
          shortName: k,
          login: `pkg0101-${k}`,
          passwordHash: 'x',
          phone: null,
          role: a.roles.find((r) => r.templateCode === 'acc')!,
        }),
      );
      const [u] = await raw()<
        { user_id: string }[]
      >`select user_id from employees where id = ${emp[k]}`;
      userOf[k] = u!.user_id;
    }
    const [c] = await raw()<{ id: string }[]>`
      insert into contractors (org_id, name, inn, phone, form_code, regime_code, start_date, responsible_employee_id)
      values (${a.orgId}, 'ОсОО Тест', '01012702710001', '+996505890076', 'ФС-01', 'РЕЖ-01', '2026-02-10', ${emp.acc})
      returning id`;
    cp = c!.id;
    await raw()`insert into fee_payments (org_id, contractor_id, amount, paid_on, to_kind) values (${a.orgId}, ${cp}, 500000, '2026-03-01', 'org')`;
    before = await totals();
    await db.migrateRest();
    for (const [k, perm] of [
      ['pay', 'payView'],
      ['run', 'payRun'],
    ] as const) {
      const [r] = await raw()<{ id: string }[]>`
        insert into roles (org_id, name) values (${a.orgId}, ${`Роль ${k}`}) returning id`;
      await raw()`insert into role_permissions (org_id, role_id, permission_id) values (${a.orgId}, ${r!.id}, ${perm})`;
      await raw()`update employees set role_id = ${r!.id} where id = ${emp[k]}`;
    }
    const [ownerB] = await raw()<
      { id: string }[]
    >`select id from employees where org_id = ${b.orgId}`;
    const reportOf = async (o: CreatedOrganization, contractorId: string) => {
      const [r] = await raw()<{ id: string }[]>`
        insert into reports (org_id, contractor_id, report_type_code, period, period_start, act, due_base, due_date, status)
        values (${o.orgId}, ${contractorId}, 'nds', 'M', '2026-10-01', 'both', '2026-11-20', '2026-11-20', 'todo')
        returning id`;
      return r!.id;
    };
    const [cpB] = await raw()<{ id: string }[]>`
      insert into contractors (org_id, name, inn, phone, form_code, regime_code, start_date, responsible_employee_id)
      values (${b.orgId}, 'ОсОО Чужой', '01012702710002', '+996505890076', 'ФС-01', 'РЕЖ-01', '2026-02-10', ${ownerB!.id})
      returning id`;
    const extraB = await as(b, (tx) =>
      createEmployee(tx, {
        fullName: 'Второй Б',
        shortName: 'Второй',
        login: 'pkg0101-b2',
        passwordHash: 'x',
        phone: null,
        role: b.roles.find((r) => r.templateCode === 'acc')!,
      }),
    );
    await fill(a, emp.acc, emp.pay, await reportOf(a, cp));
    await fill(b, ownerB!.id, extraB, await reportOf(b, cpB!.id));
  }, 180_000);
  afterAll(() => db?.drop());

  it('суммы прежних оплат не изменились, счёт у них пуст', async () => {
    expect(await totals()).toEqual(before);
  });

  it('список таблиц полный: новая таблица «Учёта» — в этот тест и в закрытые для «Витрины»', async () => {
    const found = await raw()<{ t: string }[]>`
      select tablename as t from pg_tables where schemaname = 'public'
        and (tablename ~ '^(firm_|pay_|month_closing)' or tablename = 'contractor_responsible_log') order by 1`;
    expect(found.map((x) => x.t)).toEqual([...TABLES].sort());
    for (const t of TABLES) expect(DM_CLOSED_TABLES).toContain(t);
  });

  it.each(TABLES)('%s: чужая организация не видна и не пишется', async (table) => {
    const mine = await as(a, (tx) => count(tx, table));
    const theirs = await as(b, (tx) => count(tx, table));
    const [all] = await raw()<{ a: number; b: number }[]>`
      select (count(*) filter (where org_id = ${a.orgId}))::int as a, (count(*) filter (where org_id = ${b.orgId}))::int as b from ${raw()(table)}`;
    expect({ mine, theirs }).toEqual({ mine: all!.a, theirs: all!.b });
    expect(theirs).toBeGreaterThan(0);
    expect(mine).toBeGreaterThan(0);
    // Переписать свою строку чужой организации нельзя. Журнал закрытий только дописывается: он правку не видит.
    const steal = as(a, (tx) =>
      rows(tx, sql`update ${sql.identifier(table)} set org_id = ${b.orgId} returning 1`),
    );
    if (table === 'month_closing_events') expect(await steal).toEqual([]);
    else await expect(steal).rejects.toEqual(denied);
  });

  it.each(PAY_TABLES)('%s: без права на зарплату строк нет, с правом — есть', async (table) => {
    const see = (k: 'acc' | 'pay' | 'run') => asUser(a.orgId, userOf[k]!, (tx) => count(tx, table));
    const all = await as(a, (tx) => count(tx, table));
    expect(await see('pay')).toBe(all);
    // Сотрудник видит своё: документ и строку ноября (утверждён), выплату; черновика декабря нет.
    const own: Partial<Record<(typeof PAY_TABLES)[number], number>> = {
      pay_sheets: 1,
      pay_sheet_rows: 1,
      pay_outs: 1,
    };
    expect(await see('acc')).toBe(own[table] ?? 0);
    // «Рассчитывать и выплачивать зарплату» без «Видеть зарплату всех» ничего не открывает.
    expect(await see('run')).toBe(0);
  });

  it('без права зарплату не записать; withPayAccess открывает её только на время итога', async () => {
    await expect(
      asUser(a.orgId, userOf.acc!, (tx) =>
        tx.execute(sql`insert into pay_workers (name) values ('Чужой')`),
      ),
    ).rejects.toEqual(denied);
    await asUser(a.orgId, userOf.acc!, async (tx) => {
      const inside = await withPayAccess(tx, async (t) => {
        await withPayAccess(t, (n) => count(n, 'pay_terms'));
        return count(t, 'pay_terms');
      });
      expect(inside).toBe(1);
      expect(await count(tx, 'pay_terms')).toBe(0);
      await expect(withPayAccess(tx, () => Promise.reject(new Error('стоп')))).rejects.toThrow(
        'стоп',
      );
      expect(await count(tx, 'pay_terms')).toBe(0);
    });
  });

  it('сотрудник видит свой листок и свою выплату, чужих не видит и своих не меняет', async () => {
    await asUser(a.orgId, userOf.acc!, async (tx) => {
      expect(
        await rows(tx, sql`select employee_id, variant, net::int as net from pay_sheet_rows`),
      ).toEqual([{ employee_id: emp.acc, variant: 'current', net: 3250000 }]);
      expect(await rows(tx, sql`select employee_id, amount::int as amount from pay_outs`)).toEqual([
        { employee_id: emp.acc, amount: 3250000 },
      ]);
      expect(await rows(tx, sql`update pay_sheet_rows set net = 1 returning 1`)).toEqual([]);
      expect(await rows(tx, sql`update pay_outs set amount = 1 returning 1`)).toEqual([]);
      expect(await rows(tx, sql`delete from pay_sheet_rows returning 1`)).toEqual([]);
    });
  });

  it('уволенный и отключённый сотрудник листка не видит', async () => {
    await raw()`update employees set active = false where id = ${emp.acc}`;
    try {
      expect(await asUser(a.orgId, userOf.acc!, (tx) => count(tx, 'pay_sheet_rows'))).toBe(0);
    } finally {
      await raw()`update employees set active = true where id = ${emp.acc}`;
    }
  });

  it('история зарплаты закрыта тем же правом, остальная видна', async () => {
    await as(a, async (tx) => {
      for (const entity of ['pay_sheet', 'pay_list', 'pay_terms', 'firm_expense'] as const) {
        await writeHistory(tx, { entity, entityId: cp, action: 'create', changes: [] });
      }
    });
    const seen = (userId: string) =>
      asUser(a.orgId, userId, async (tx) =>
        (
          await rows(
            tx,
            sql`select entity from audit_log where entity ~ '^(pay_|firm_)' order by 1`,
          )
        ).map((r) => r.entity),
      );
    expect(await seen(userOf.acc!)).toEqual(['firm_expense']);
    expect(await seen(userOf.pay!)).toEqual(['firm_expense', 'pay_list', 'pay_sheet', 'pay_terms']);
  });

  it('«Витрина» организации и администратора не видит файлов расходов и договоров', async () => {
    const sees = await raw()<{ kind: string; ok: boolean }[]>`
      select k as kind, pg_get_expr(p.polqual, p.polrelid) is not null and not p.polpermissive as ok
      from pg_policy p, unnest(array['firm_expense', 'pay_terms']) k
      where p.polname in ('dm_org_no_mgmt_files', 'dm_admin_no_mgmt_files', 'dm_admin_no_mgmt_trash') and pg_get_expr(p.polqual, p.polrelid) like '%' || k || '%'`;
    expect(sees.map((x) => x.ok)).toEqual(Array(6).fill(true));
  });

  it('администратор платформы: сообщений и файлов «Учёта» нет ни в «Витрине», ни в журнале Telegram', async () => {
    const [admin] = await raw()<{ id: string }[]>`
      insert into users (login, password_hash, is_platform_admin) values ('ma-platform', 'x', true) returning id`;
    for (const kind of ['ma_due', 'reminders'])
      await raw()`insert into telegram_outbox (user_id, org_id, chat_id, kind, text, dedupe_key)
        values (${a.ownerUserId}, ${a.orgId}, 77, ${kind}, ${`Аренда ${kind}: 35 000 сом`}, ${`ma-t:${kind}`})`;
    for (const event of ['ma_due', 'news'])
      await raw()`insert into bell_notifications (org_id, user_id, kind, event, text, event_key)
        values (${a.orgId}, ${a.ownerUserId}, 'other', ${event}, ${`Аренда ${event}`}, ${`ma-t:${event}`})`;
    for (const kind of ['firm_expense', 'manual']) {
      const id = crypto.randomUUID();
      const key = `org/${a.orgId}/files/${id}`;
      await raw()`insert into files (id, org_id, source_kind, source_id, storage_key, name, content_type, size_bytes, state, created_by)
        values (${id}, ${a.orgId}, ${kind}, ${kind === 'manual' ? null : id}, ${key}, ${`ma-t ${kind}`}, 'application/pdf', 7, 'ready', ${a.ownerUserId})`;
      await raw()`insert into file_trash (org_id, storage_key, name, source, why, size_bytes)
        values (${a.orgId}, ${`${key}-t`}, ${`ma-t ${kind}`}, ${kind}, 'extra', 7)`;
    }
    const dm = await runDmAdmin(db.app.db, admin!.id, {
      text: `select text as x from telegram_outbox where text like 'Аренда %'
        union all select text from bell_notifications where text like 'Аренда %'
        union all select name from files where name like 'ma-t %'
        union all select 'trash ' || name from file_trash where name like 'ma-t %' order by 1`,
      params: [],
      maxRows: 100,
    });
    expect(dm.rows.flat().sort()).toEqual([
      'ma-t manual',
      'trash ma-t manual',
      'Аренда news',
      'Аренда reminders: 35 000 сом',
    ]);
    const log = await withUserContext(db.app.db, admin!.id, (tx) =>
      tx.execute<{ kind: string; text: string | null; hide: string | null }>(
        sql`select kind, text, hide from app.admin_telegram_journal where chat_id = 77 order by kind`,
      ),
    );
    expect([...log]).toEqual([
      { kind: 'ma_due', text: null, hide: 'mgmt' },
      { kind: 'reminders', text: 'Аренда reminders: 35 000 сом', hide: null },
    ]);
  });

  it('журнал ответственных ведёт база: начальная строка, последняя смена дня, руками не пишется', async () => {
    const at = (date: string) =>
      as(a, async (tx) => (await responsibleAt(tx, [cp], date)).get(cp) ?? null);
    const [today] = await raw()<{ d: string }[]>`
      select (now() at time zone 'Asia/Bishkek')::date::text as d`;
    expect(await at(today!.d)).toBe(emp.acc);
    for (const next of [emp.pay, emp.run]) {
      await as(a, (tx) =>
        tx.execute(sql`update contractors set responsible_employee_id = ${next} where id = ${cp}`),
      );
    }
    expect(await at('9999-12-31')).toBe(emp.run);
    // Дата раньше журнала — первая известная запись; между сменами — кто отвечал тогда.
    await raw()`insert into contractor_responsible_log (org_id, contractor_id, from_date, employee_id)
      values (${a.orgId}, ${cp}, '2026-03-01', ${emp.acc}), (${a.orgId}, ${cp}, '2026-05-01', ${emp.pay})`;
    expect(await at('2020-01-01')).toBe(emp.acc);
    expect(await at('2026-04-30')).toBe(emp.acc);
    expect(await at('2026-05-01')).toBe(emp.pay);
    await expect(
      as(a, (tx) => tx.execute(sql`delete from contractor_responsible_log`)),
    ).rejects.toEqual(denied);
  });

  describe('закрытый месяц', () => {
    const close = (access = '{}') =>
      raw()`insert into month_closings (org_id, month, status, closed_at, closed_by, totals, access)
        values (${a.orgId}, '2026-09-01', 'closed', now(), ${a.ownerUserId}, '{}', ${access}::jsonb)
        on conflict (org_id, month) do update set status = 'closed', access = excluded.access`;
    const feature = (on: boolean) =>
      raw()`update org_settings set features = features || ${on ? '{"mgmt":true}' : '{"mgmt":false}'}::jsonb where org_id = ${a.orgId}`;
    const write = (section: 'ops' | 'fee' | 'fin', ...dates: string[]) =>
      as(a, (tx) => assertMonthOpen(tx, { section, dates }));

    it('отказ всем разделам, кроме открытого владельцем; «Учёт» выключен — запрета нет', async () => {
      await feature(true);
      await close('{"fee":{"by":null,"at":"2026-10-02T00:00:00Z","reason":"Забыли оплату"}}');
      await expect(write('ops', '2026-09-30')).rejects.toBeInstanceOf(MonthClosedError);
      // Перенос из открытого месяца в закрытый — тоже отказ.
      await expect(write('ops', '2026-11-01', '2026-09-01')).rejects.toMatchObject({
        section: 'ops',
        month: '2026-09',
      });
      await expect(write('fee', '2026-09-30')).resolves.toBeUndefined();
      await expect(write('ops', '2026-10-01')).resolves.toBeUndefined();
      await raw()`update month_closings set status = 'reopened' where org_id = ${a.orgId} and month = '2026-09-01'`;
      await expect(write('ops', '2026-09-30')).resolves.toBeUndefined();
      await close();
      await feature(false);
      await expect(write('ops', '2026-09-30')).resolves.toBeUndefined();
    });

    it('прежнее «Закрыть месяц» проверяют сами списания: документу закрытия оно не родня', async () => {
      await feature(true);
      await raw()`insert into closed_months (org_id, month, closed_by) values (${a.orgId}, '2026-08-01', ${a.ownerUserId})`;
      await expect(write('fin', '2026-08-15')).resolves.toBeUndefined();
      await expect(write('ops', '2026-08-15')).resolves.toBeUndefined();
    });

    it('запись держит месяц общей блокировкой, закрытие — исключительной с тем же ключом', async () => {
      await feature(true);
      // Без параллельных соединений: пул тестов бывает из одного, а журнал блокировок читает администратор.
      const held = (o: CreatedOrganization, take: (tx: Tx) => Promise<unknown>) =>
        as(o, async (tx) => {
          const [me] = await rows(tx, sql`select pg_backend_pid() as pid`);
          await take(tx);
          const [lock] = await raw()<{ mode: string; key: string }[]>`
            select mode, classid || ':' || objid as key from pg_locks
            where locktype = 'advisory' and granted and pid = ${me!.pid as number}`;
          return lock!;
        });
      const writing = await held(a, (tx) =>
        assertMonthOpen(tx, { section: 'ops', month: '2026-07' }),
      );
      const closing = await held(a, (tx) => lockClosing(tx));
      const other = await held(b, (tx) => lockClosing(tx));
      expect([writing.mode, closing.mode]).toEqual(['ShareLock', 'ExclusiveLock']);
      expect(closing.key).toBe(writing.key);
      expect(other.key).not.toBe(closing.key);
    });
  });
});
