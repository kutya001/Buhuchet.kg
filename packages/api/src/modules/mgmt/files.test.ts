import type { MemoryStorage } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { FileItem, FileUploadTicket } from '@buhuchet/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

/*
 * Файлы «Управленческого учёта» (доработки 01.01.2027, О-254): счёт расхода — с правом «Видеть деньги и отчёты
 * фирмы», договор работника — «Видеть зарплату всех»; правка — с правом ввода; чужая организация их не видит; в
 * «Файловом менеджере» их нет.
 */
describe.skipIf(!databaseAvailable())('Файлы «Учёта»: API', () => {
  let f: Awaited<ReturnType<typeof createStaffFixture>>;
  let owner: string;
  let acc: string;
  let accB: string;
  let accRole = '';
  const ids = { firm_expense: '', pay_terms: '' };

  const call = (method: 'GET' | 'POST', path: string, cookie: string, body?: unknown) =>
    apiRequest(f.app, method, path, cookie, body);
  const listed = (kind: string, id: string, cookie: string) =>
    call('GET', `/api/files?kind=${kind}&id=${id}`, cookie);
  const start = (kind: string, id: string, cookie: string) =>
    call('POST', '/api/files/uploads', cookie, { source: { kind, id }, name: 'счёт.pdf', size: 5 });
  const grant = (...permissions: string[]) =>
    f.t.admin.db.transaction(async (tx) => {
      await tx.execute(
        sql`delete from role_permissions where role_id = ${accRole} and permission_id ~ '^(ma|pay)[A-Z]'`,
      );
      for (const p of permissions) {
        await tx.execute(
          sql`insert into role_permissions (org_id, role_id, permission_id) values (${f.a.orgId}, ${accRole}, ${p})`,
        );
      }
    });

  beforeAll(async () => {
    f = await createStaffFixture();
    const db = f.t.admin.db;
    await seedAllPlatformDictionaries(db);
    const one = async (q: ReturnType<typeof sql>) => (await db.execute<{ id: string }>(q))[0]!.id;
    const cat = await one(
      sql`insert into firm_categories (org_id, name) values (${f.a.orgId}, 'Аренда') returning id`,
    );
    ids.firm_expense = await one(
      sql`insert into firm_expenses (org_id, expense_date, category_id, month, amount) values (${f.a.orgId}, '2026-11-05', ${cat}, '2026-11-01', 3000000) returning id`,
    );
    const person = await db.execute<{ id: string; role_id: string }>(
      sql`select e.id, e.role_id from employees e join users u on u.id = e.user_id where u.login = 'acc-a'`,
    );
    accRole = person[0]!.role_id;
    ids.pay_terms = await one(
      sql`insert into pay_terms (org_id, employee_id, from_date, kind, hired_on, methods) values (${f.a.orgId}, ${person[0]!.id}, '2026-11-01', 'td', '2026-11-01', '{}') returning id`,
    );
    [owner, acc, accB] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
      signIn(f.app, 'acc-b', TEST_PASSWORD),
    ]);
  });
  afterAll(async () => {
    await f?.t.drop();
  });

  it.each([
    ['firm_expense', 'maView', 'maEdit'],
    ['pay_terms', 'payView', 'payRun'],
  ] as const)('%s: без права — 404, видеть — %s, прикладывать — %s', async (kind, view, edit) => {
    const id = ids[kind];
    await grant();
    expect((await listed(kind, id, acc)).status).toBe(404);
    expect((await start(kind, id, acc)).status).toBe(404);
    expect((await listed(kind, id, accB)).status).toBe(404);
    await grant(view);
    expect((await listed(kind, id, acc)).status).toBe(200);
    expect((await start(kind, id, acc)).status).toBe(403);
    await grant(view, edit);
    const started = await start(kind, id, acc);
    expect(started.status, await started.clone().text()).toBe(201);
    const ticket = FileUploadTicket.parse(await started.json());
    const url = new URL(ticket.upload.url);
    await (f.deps.storage as MemoryStorage).put(url.host + url.pathname, new Uint8Array(5), {
      contentType: ticket.upload.headers['content-type']!,
    });
    const done = await call('POST', `/api/files/${ticket.id}/complete`, acc);
    expect(done.status).toBe(200);
    const file = FileItem.parse(await done.json());

    expect((await call('GET', `/api/files/${file.id}/link`, acc)).status).toBe(200);
    expect((await call('GET', `/api/files/${file.id}/link`, accB)).status).toBe(404);
    await grant();
    expect((await call('GET', `/api/files/${file.id}/link`, acc)).status).toBe(404);
    // «Файловый менеджер» не показывает их и владельцу.
    const manager = await call('GET', '/api/files/manager', owner);
    expect(manager.status).toBe(200);
    expect(await manager.text()).not.toContain(file.id);
  });

  it('удалённые условия оплаты: договор больше не открыть и новый не приложить', async () => {
    await f.t.admin.db
      .update(schema.payTerms)
      .set({ deletedAt: new Date(), deletedBy: f.a.ownerUserId, deleteReason: 'Ошибка' })
      .where(eq(schema.payTerms.id, ids.pay_terms));
    expect((await listed('pay_terms', ids.pay_terms, owner)).status).toBe(404);
    expect((await start('pay_terms', ids.pay_terms, owner)).status).toBe(404);
  });
});
