import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from './client';
import { withOrgContext } from './context';
import { createOrganization, type CreatedOrganization } from './organizations';
import { employees } from './schema';
import { createEmployee } from './staff/staff';
import {
  createTestDatabaseAt,
  databaseAvailable,
  seedAccessReference,
  seedPlatformDictionaries,
} from './testing';

/*
 * Миграция 0217 (доработки 26.12.2026, П1–П10): прежние данные — в списки контактов и договоров и начальной
 * строкой журнала, суммы не изменились; дальше — правила новых таблиц: списки идут за столбцами карточки,
 * журнал пишет только база, одно замещение на день, пара перерегистрации занимает одно место, чужая
 * организация новых строк не видит.
 */

const NEW_TABLES = [
  'employee_substitutions',
  'contractor_contacts',
  'contractor_contracts',
  'contractor_info_months',
  'contractor_planned_changes',
] as const;

const violates = (constraint: string) =>
  expect.objectContaining({ cause: expect.objectContaining({ constraint_name: constraint }) });
const denied = expect.objectContaining({ cause: expect.objectContaining({ code: '42501' }) });

describe.skipIf(!databaseAvailable())('Миграция 0217: обычные перемены', () => {
  let db: Awaited<ReturnType<typeof createTestDatabaseAt>>;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  let empA = '';
  let empB = '';
  const cp = { full: '', phoneOnly: '' };

  const raw = () => db.admin.sql;
  const as = <T>(o: CreatedOrganization, fn: (tx: Tx) => Promise<T>) =>
    withOrgContext(db.app.db, { orgId: o.orgId, userId: o.ownerUserId }, fn);
  const run = <T extends Record<string, unknown>>(
    o: CreatedOrganization,
    q: ReturnType<typeof sql>,
  ) => as(o, async (tx) => [...(await tx.execute<T>(q))]);

  /** Сверка «до и после» из описания PR: суммы оплат каждой организации. */
  const totals = async () => [
    ...(await raw()`
      select o.id,
        (select coalesce(sum(p.amount), 0)::bigint from fee_payments p where p.org_id = o.id and p.deleted_at is null) as fee,
        (select coalesce(sum(p.amount), 0)::bigint from one_off_service_payments p where p.org_id = o.id and p.deleted_at is null) as services,
        (select coalesce(sum(case when p.back then -p.amount else p.amount end), 0)::bigint from project_payments p where p.org_id = o.id and p.deleted_at is null) as projects,
        (select coalesce(sum(m.amount), 0)::bigint from money_operations m where m.org_id = o.id and m.cancelled_at is null) as ops
      from organizations o order by o.id`),
  ];
  let before: unknown[] = [];

  const newContractor = async (
    o: CreatedOrganization,
    inn: string,
    more: { contact?: string; no?: string; date?: string } = {},
  ) => {
    const [row] = await raw()<{ id: string }[]>`
      insert into contractors (org_id, name, inn, phone, contact, contract_no, contract_date, form_code, regime_code, start_date)
      values (${o.orgId}, ${`ОсОО ${inn}`}, ${inn}, '+996505890076', ${more.contact ?? ''}, ${more.no ?? ''},
        ${more.date ?? null}, 'ФС-01', 'РЕЖ-01', '2026-02-10')
      returning id`;
    return row!.id;
  };

  beforeAll(async () => {
    db = await createTestDatabaseAt('0216_owner_change');
    await seedAccessReference(db.admin.db);
    await seedPlatformDictionaries(db.admin.db);
    // Нынешний код пишет и столбец из 0219: на время создания организаций он есть, 0219 добавит его сама
    // (docs/typical-mistakes.md № 127).
    await raw()`alter table org_settings add column ai_chat boolean not null default true`;
    const org = (n: string, inn: string) =>
      createOrganization(db.app.db, {
        name: `Организация ${n}`,
        inn,
        slug: `pkg2612-${n}`,
        owner: { fullName: 'Владелец', login: `pkg2612-${n}`, passwordHash: 'x' },
      });
    a = await org('a', '02612202610461');
    b = await org('b', '02612202610462');
    await raw()`alter table org_settings drop column ai_chat`;
    const emp = (o: CreatedOrganization, login: string) =>
      as(o, (tx) =>
        createEmployee(tx, {
          fullName: 'Асанова Айгүл',
          shortName: 'Асанова А.',
          login,
          passwordHash: 'x',
          phone: null,
          role: o.roles.find((r) => r.templateCode === 'acc')!,
        }),
      );
    empA = await emp(a, 'pkg2612-emp-a');
    empB = await emp(b, 'pkg2612-emp-b');
    cp.full = await newContractor(a, '02612202610001', {
      contact: 'Бакыт',
      no: '12-А',
      date: '2026-02-01',
    });
    cp.phoneOnly = await newContractor(a, '02612202610002');
    const [benefit] = await raw()<{ code: string }[]>`select code from tax_benefits limit 1`;
    await raw()`insert into contractor_benefits (org_id, contractor_id, benefit_code) values (${a.orgId}, ${cp.full}, ${benefit!.code})`;
    await raw()`insert into fee_payments (org_id, contractor_id, amount, paid_on, to_kind) values (${a.orgId}, ${cp.full}, 500000, '2026-03-01', 'org')`;
    before = await totals();
    await db.migrateRest();
  }, 180_000);
  afterAll(() => db?.drop());

  const ownerEmployee = async (o: CreatedOrganization) =>
    (
      await run<{ id: string }>(
        o,
        sql`select id from ${employees} where user_id = ${o.ownerUserId}`,
      )
    )[0]!.id;
  const substitution = (absent: string, substitute: string, from: string, to: string, by: string) =>
    sql`insert into employee_substitutions (absent_employee_id, substitute_employee_id, from_date, to_date, status, assigned_by)
      values (${absent}, ${substitute}, ${from}, ${to}, 'active', ${by}) returning id`;

  it('суммы не изменились, прежние данные — первыми строками', async () => {
    expect(await totals()).toEqual(before);
    expect(
      await run(
        a,
        sql`select contractor_id, name, phone, is_main from contractor_contacts order by name`,
      ),
    ).toEqual([
      { contractor_id: cp.phoneOnly, name: '', phone: '+996505890076', is_main: true },
      { contractor_id: cp.full, name: 'Бакыт', phone: '+996505890076', is_main: true },
    ]);
    expect(
      await run(
        a,
        sql`select contractor_id, no, signed_on::text, is_current from contractor_contracts`,
      ),
    ).toEqual([{ contractor_id: cp.full, no: '12-А', signed_on: '2026-02-01', is_current: true }]);
    const info = await run<{ from_month: string; fields: Record<string, unknown> }>(
      a,
      sql`select from_month::text, fields from contractor_info_months where contractor_id = ${cp.full}`,
    );
    expect(info).toHaveLength(1);
    expect(info[0]!.from_month).toBe('2026-02-01');
    expect(info[0]!.fields).toMatchObject({ regimeCode: 'РЕЖ-01', formCode: 'ФС-01' });
    expect(info[0]!.fields.benefits).toHaveLength(1);
  });

  it('столбцы карточки меняют основной контакт и действующий договор, совпавшие — ничего', async () => {
    const id = await newContractor(a, '02612202610003', { contact: 'Айдай', no: '7' });
    const lists = () =>
      run<{ k: string; v: string; version: number }>(
        a,
        sql`select 'c' as k, name || phone as v, version from contractor_contacts where contractor_id = ${id}
          union all select 'd', no || case when is_current then '*' else '' end, version from contractor_contracts where contractor_id = ${id} order by 1`,
      );
    expect(await lists()).toEqual([
      { k: 'c', v: 'Айдай+996505890076', version: 1 },
      { k: 'd', v: '7*', version: 1 },
    ]);
    await run(a, sql`update contractors set note = 'х', phone = phone where id = ${id}`);
    expect((await lists()).map((r) => r.version)).toEqual([1, 1]);
    await run(
      a,
      sql`update contractors set phone = '+996700111222', contract_no = '8' where id = ${id}`,
    );
    expect(await lists()).toEqual([
      { k: 'c', v: 'Айдай+996700111222', version: 2 },
      { k: 'd', v: '8*', version: 2 },
    ]);
    // Другой контакт сделан основным: столбцы — следом, лишних строк нет.
    await as(a, async (tx) => {
      await tx.execute(
        sql`update contractor_contacts set is_main = false where contractor_id = ${id}`,
      );
      await tx.execute(
        sql`insert into contractor_contacts (contractor_id, name, phone, is_main) values (${id}, 'Нурлан', '+996555000111', true)`,
      );
      await tx.execute(
        sql`update contractors set contact = 'Нурлан', phone = '+996555000111' where id = ${id}`,
      );
    });
    expect((await lists()).filter((r) => r.k === 'c')).toHaveLength(2);
    await run(a, sql`update contractors set contract_no = '' where id = ${id}`);
    expect((await lists()).filter((r) => r.k === 'd')).toEqual([]);
    await expect(
      run(
        a,
        sql`insert into contractor_contacts (contractor_id, name, is_main) values (${id}, 'Ещё', true)`,
      ),
    ).rejects.toThrow(violates('contractor_contacts_main_key'));
  });

  it('журнал: только изменённые поля, месяц — из «Действует с»; приложение в него не пишет', async () => {
    const id = await newContractor(a, '02612202610004');
    await as(a, async (tx) => {
      await tx.execute(sql`select set_config('app.info_from', '2026-05-01', true)`);
      await tx.execute(sql`update contractors set biz_size = 'medium' where id = ${id}`);
    });
    await run(a, sql`update contractors set biz_size = 'medium' where id = ${id}`);
    const rows = await run<{ m: string; fields: unknown }>(
      a,
      sql`select from_month::text as m, fields from contractor_info_months where contractor_id = ${id} order by id`,
    );
    expect(rows).toHaveLength(2);
    expect(rows[1]).toEqual({ m: '2026-05-01', fields: { bizSize: 'medium' } });
    // Первая льгота позже заведения карточки: «нет» с начала обслуживания и строка с её месяца; стёрли и
    // вставили те же — строк нет.
    const [benefit] = await raw()<{ code: string }[]>`select code from tax_benefits limit 1`;
    const put = (n: number) =>
      as(a, async (tx) => {
        await tx.execute(sql`select set_config('app.info_from', '2026-05-01', true)`);
        for (let i = 0; i < n; i += 1) {
          await tx.execute(sql`delete from contractor_benefits where contractor_id = ${id}`);
          await tx.execute(
            sql`insert into contractor_benefits (org_id, contractor_id, benefit_code) values (${a.orgId}, ${id}, ${benefit!.code})`,
          );
        }
      });
    await put(2);
    await put(1);
    const benefits = await run<{ m: string }>(
      a,
      sql`select from_month::text as m from contractor_info_months where contractor_id = ${id} and fields ? 'benefits' order by id`,
    );
    expect(benefits).toEqual([{ m: '2026-02-01' }, { m: '2026-05-01' }]);
    await expect(
      run(
        a,
        sql`insert into contractor_info_months (contractor_id, from_month, fields) values (${id}, '2026-05-01', '{"bizSize":"small"}')`,
      ),
    ).rejects.toThrow(denied);
    // Удаление контрагента уносит списки, журнал и отложенная сверка льгот его не ищет.
    await run(a, sql`delete from contractors where id = ${id}`);
    expect(
      await run(a, sql`select 1 from contractor_info_months where contractor_id = ${id}`),
    ).toEqual([]);
  });

  it('одно поле — одна ждущая перемена', async () => {
    const add = (fields: string) =>
      run(
        a,
        sql`insert into contractor_planned_changes (contractor_id, month, fields, created_by)
          values (${cp.full}, '2027-01-01', ${fields}::jsonb, ${a.ownerUserId})`,
      );
    await add('{"regimeCode":"РЕЖ-02"}');
    await add('{"bizSize":"medium"}');
    await expect(add('{"regimeCode":null,"formCode":"ФС-02"}')).rejects.toThrow(
      violates('contractor_planned_changes_regime_code_key'),
    );
    await expect(add('{"name":"х"}')).rejects.toThrow(
      violates('contractor_planned_changes_fields_check'),
    );
  });

  it('замещение: на один день — один заместитель, и при двух одновременных назначениях', async () => {
    const owner = await ownerEmployee(a);
    const at = (from: string, to: string) =>
      run<{ id: string }>(a, substitution(empA, owner, from, to, a.ownerUserId));
    const both = await Promise.allSettled([
      at('2027-01-10', '2027-01-20'),
      at('2027-01-20', '2027-01-25'),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const lost = both.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason).toEqual(violates('employee_substitutions_overlap'));
    await at('2027-02-01', '2027-02-05');
    await expect(at('2027-02-05', '2027-02-06')).rejects.toThrow(
      violates('employee_substitutions_overlap'),
    );
    await run(
      a,
      sql`update employee_substitutions set status = 'ended', ended_at = now() where from_date = '2027-02-01'`,
    );
    await at('2027-02-05', '2027-02-06');
    // Чужой сотрудник заместителем не станет.
    await expect(
      run(a, substitution(empA, empB, '2027-03-01', '2027-03-02', a.ownerUserId)),
    ).rejects.toThrow(violates('employee_substitutions_substitute_fk'));
  });

  it('место в пакете: пара одна, пока прежняя карточка ждёт архива', async () => {
    const used = async () =>
      (
        await run<{ n: number }>(
          a,
          sql`select seats_used as n from app.org_usage(current_date, false)`,
        )
      )[0]!.n;
    const start = await used();
    const old = await newContractor(a, '02612202610005');
    await run(a, sql`update contractors set closing_month = '2026-12-01' where id = ${old}`);
    const next = await newContractor(a, '02612202610006');
    expect(await used()).toBe(start + 2);
    await run(a, sql`update contractors set previous_contractor_id = ${old} where id = ${next}`);
    expect(await used()).toBe(start + 1);
    await run(a, sql`update contractors set service_status = 'archived' where id = ${old}`);
    expect(await used()).toBe(start + 1);
    // Вернули из архива (месяц закрытия стёрт) — второе место.
    await run(
      a,
      sql`update contractors set service_status = 'active', closing_month = null where id = ${old}`,
    );
    expect(await used()).toBe(start + 2);
    await run(a, sql`delete from contractors where id = ${old}`);
    expect(await used()).toBe(start + 1);
  });

  it('контрагент проекта сменился — задачи и серии перешли вместе; пауза — только с причиной', async () => {
    const owner = await ownerEmployee(a);
    const [p] = await run<{ id: string }>(
      a,
      sql`insert into projects (contractor_id, name, starts_on, ends_on, lead_employee_id)
        values (${cp.full}, 'Проверка', '2026-12-01', '2027-02-01', ${owner}) returning id`,
    );
    await run(
      a,
      sql`insert into tasks (org_id, title, category_code, contractor_id, project_id, executor_employee_id, author_employee_id, due_date, confirm, created_by)
        select ${a.orgId}, 'Задача', c.code, ${cp.full}, ${p!.id}, ${owner}, ${owner}, '2026-12-31', false, ${a.ownerUserId} from task_categories c limit 1`,
    );
    await run(a, sql`update projects set contractor_id = ${cp.phoneOnly} where id = ${p!.id}`);
    expect(await run(a, sql`select contractor_id from tasks where project_id = ${p!.id}`)).toEqual([
      { contractor_id: cp.phoneOnly },
    ]);
    await run(
      a,
      sql`insert into project_payments (project_id, amount, paid_on) values (${p!.id}, 100, '2026-12-20')`,
    );
    await expect(
      run(a, sql`update projects set contractor_id = ${cp.full} where id = ${p!.id}`),
    ).rejects.toThrow(violates('contractor_change_paid'));
    await expect(
      run(a, sql`update projects set status = 'paused' where id = ${p!.id}`),
    ).rejects.toThrow(violates('projects_pause_check'));
    await run(
      a,
      sql`update projects set status = 'paused', paused_from = 'planned', paused_on = '2026-12-26', pause_reason = 'Ждём документы' where id = ${p!.id}`,
    );
  });

  it('контрагент услуги с оплатой не меняется и прямым запросом, без оплат — меняется', async () => {
    const [s] = await run<{ id: string }>(
      a,
      sql`insert into one_off_services (contractor_id, name, service_date, amount)
        values (${cp.full}, 'Справка', '2026-12-10', 500) returning id`,
    );
    const move = (to: string) =>
      run(a, sql`update one_off_services set contractor_id = ${to} where id = ${s!.id}`);
    await move(cp.phoneOnly);
    await run(
      a,
      sql`insert into one_off_service_payments (service_id, amount, paid_on) values (${s!.id}, 100, '2026-12-20')`,
    );
    await expect(move(cp.full)).rejects.toThrow(violates('contractor_change_paid'));
  });

  it('перенесённая запись — только удалённая; возврат — не часть общего поступления', async () => {
    const [x] = await run<{ id: string }>(
      a,
      sql`insert into fee_payments (contractor_id, amount, paid_on, to_kind) values (${cp.full}, 100, '2026-12-01', 'org') returning id`,
    );
    const [y] = await run<{ id: string }>(
      a,
      sql`insert into fee_payments (contractor_id, amount, paid_on, to_kind, moved_from_id) values (${cp.phoneOnly}, 100, '2026-12-01', 'org', ${x!.id}) returning id`,
    );
    await expect(
      run(a, sql`update fee_payments set moved_to_id = ${y!.id} where id = ${x!.id}`),
    ).rejects.toThrow(violates('fee_payments_moved_check'));
    await expect(
      run(
        a,
        sql`insert into fee_payments (contractor_id, amount, paid_on, to_kind, moved_from_id) values (${cp.phoneOnly}, 100, '2026-12-01', 'org', ${x!.id})`,
      ),
    ).rejects.toThrow(violates('fee_payments_moved_from_key'));
  });

  it('чек переходит только к перенесённой операции, к другой записи — отказ', async () => {
    const rows = await raw()<{ id: string }[]>`
      insert into fee_payments (org_id, contractor_id, amount, paid_on, to_kind)
      select ${a.orgId}, ${cp.full}, 100, '2026-12-20', 'org' from generate_series(1, 2) returning id`;
    const id = randomUUID();
    await raw()`
      insert into files (id, org_id, contractor_id, source_kind, source_id, name, content_type, size_bytes, storage_key, state, created_by)
      values (${id}, ${a.orgId}, ${cp.full}, 'fee_payment', ${rows[0]!.id}, 'чек.pdf', 'application/pdf', 5,
        ${`org/${a.orgId}/files/${id}`}, 'ready', ${a.ownerUserId})`;
    await expect(
      run(a, sql`update files set source_id = ${rows[1]!.id} where id = ${id}`),
    ).rejects.toThrow(denied);
  });

  it('чужая организация новых строк не видит и к своим чужое не привязывает', async () => {
    await raw()`insert into contractor_planned_changes (org_id, contractor_id, month, fields) select ${a.orgId}, ${cp.phoneOnly}, '2027-01-01', '{"bizSize":"medium"}'`;
    for (const table of NEW_TABLES) {
      const t = sql.identifier(table);
      expect((await run(a, sql`select 1 from ${t}`)).length, table).toBeGreaterThan(0);
      expect(await run(b, sql`select 1 from ${t}`), table).toEqual([]);
      // И не меняет: строк чужой организации для неё нет; журнал не меняет никто.
      const touch = [
        sql`delete from ${t} where org_id = ${a.orgId} returning 1`,
        sql`update ${t} set version = version where org_id = ${a.orgId} returning 1`,
      ];
      for (const q of table === 'contractor_info_months' ? touch.slice(0, 1) : touch) {
        const rows = await run(b, q).catch((e: { cause?: { code?: string } }) => {
          // Нет права на столбец или на удаление — тоже «не меняет».
          expect(e.cause?.code, table).toBe('42501');
          return [];
        });
        expect(rows, table).toEqual([]);
      }
    }
    await expect(
      run(b, sql`insert into contractor_contacts (contractor_id, name) values (${cp.full}, 'х')`),
    ).rejects.toThrow(violates('contractor_contacts_contractor_fk'));
    await expect(
      run(
        b,
        sql`insert into contractor_contacts (org_id, contractor_id, name) values (${a.orgId}, ${cp.full}, 'х')`,
      ),
    ).rejects.toThrow(denied);
    const [own] = await run<{ id: string }>(
      b,
      sql`insert into contractors (org_id, name, inn, phone, form_code, start_date) values (${b.orgId}, 'ОсОО', '02612202610009', '+996505890076', 'ФС-01', '2026-02-10') returning id`,
    );
    await expect(
      run(b, sql`update contractors set previous_contractor_id = ${cp.full} where id = ${own!.id}`),
    ).rejects.toThrow(violates('contractors_previous_fk'));
  });
});
