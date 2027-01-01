import type { MemoryStorage } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { FileItem, FileUploadTicket } from '@buhuchet/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD, unzipTexts } from '../../testing';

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

  const call = (method: 'GET' | 'POST' | 'DELETE', path: string, cookie: string, body?: unknown) =>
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

  it.each(['firm_expense', 'pay_terms'] as const)(
    'администратор платформы не видит имени файла учёта и не открывает его: %s',
    async (kind) => {
      const secret = `Оклад-${kind}.pdf`;
      const note = `Примечание-${kind}`;
      const admin = await signIn(f.app, 'platform-admin', TEST_PASSWORD);
      const db = f.t.admin.db;
      const fileId = crypto.randomUUID();
      const key = `org/${f.a.orgId}/files/${fileId}`;
      const [file] = await db.execute<{ id: string }>(
        sql`insert into files (id, org_id, source_kind, source_id, storage_key, name, note, content_type, size_bytes, state, created_by)
          values (${fileId}, ${f.a.orgId}, ${kind}, ${ids[kind]}, ${key}, ${secret}, ${note}, 'application/pdf', 7, 'ready', ${f.a.ownerUserId}) returning id`,
      );
      const [run] = await db.execute<{ id: string }>(
        sql`insert into storage_check_runs (state, finished_at) values ('done', now()) returning id`,
      );
      await db.execute(
        sql`insert into storage_check_items (kind, key, key_org_id, first_run_id, last_run_id) values ('missing', ${key}, ${f.a.orgId}, ${run!.id}, ${run!.id})`,
      );
      // Список, поиск по имени, значения фильтра, Excel, «Проверка хранилища», категории карточки организации.
      const clean = async (path: string) => {
        const res = await call('GET', path, admin);
        expect(res.status, path).toBe(200);
        const bytes = new Uint8Array(await res.arrayBuffer());
        const text = path.includes('/export')
          ? Object.values(unzipTexts(bytes)).join('')
          : new TextDecoder().decode(bytes);
        for (const x of [secret, note, kind, key]) expect(text, `${path}: ${x}`).not.toContain(x);
        return text;
      };
      const list = await clean(`/api/admin/files?org=${f.a.orgId}&size=all`);
      const row = (JSON.parse(list) as { items: { id: string }[] }).items.find(
        (x) => x.id === file!.id,
      );
      expect(row).toMatchObject({
        name: 'Файл учёта фирмы, скрыто',
        src: 'mgmt',
        srcText: 'Учёт фирмы',
        note: null,
        contentType: null,
        sizeBytes: 7,
      });
      const found = await clean(
        `/api/admin/files?org=${f.a.orgId}&q=${encodeURIComponent('Оклад')}`,
      );
      expect((JSON.parse(found) as { total: number }).total).toBe(0);
      for (const col of ['name', 'org', 'src', 'by', 'type', 'st'])
        await clean(`/api/admin/files/values?org=${f.a.orgId}&col=${col}`);
      await clean(`/api/admin/files/export?org=${f.a.orgId}&cols=name,src,type,note`);
      expect(await clean('/api/admin/files/check')).toContain('Файл учёта фирмы, скрыто');
      await clean(`/api/admin/organizations/${f.a.orgId}/files`);
      // Карточка организации (её же строки читает ИИ администратора): имени и вида файла нет.
      const card = JSON.parse(await clean(`/api/admin/organizations/${f.a.orgId}/card`)) as {
        files: { byKind: { kind: string }[]; recent: { id: string; name: string; kind: string }[] };
      };
      expect(card.files.byKind.map((x) => x.kind)).toContain('mgmt');
      expect(card.files.recent.find((x) => x.id === file!.id)).toMatchObject({
        name: 'Файл учёта фирмы, скрыто',
        kind: 'mgmt',
      });
      const shut = async (what: string, id: string) => {
        for (const tail of ['link', 'link?download=1', 'download'])
          expect((await call('GET', `/api/admin/files/${what}/${id}/${tail}`, admin)).status).toBe(
            404,
          );
      };
      await shut('file', file!.id);

      // Удалённый: имени и файла по-прежнему нет, «Вернуть» работает и имени в историю платформы не пишет.
      expect((await call('DELETE', `/api/files/${file!.id}?version=1`, owner)).status).toBe(200);
      const trash = await clean(`/api/admin/files/trash?org=${f.a.orgId}`);
      const gone = (JSON.parse(trash) as { items: { id: string; name: string; src: string }[] })
        .items;
      const mine = gone.find((x) => x.src === 'mgmt')!;
      expect(mine.name).toBe('Файл учёта фирмы, скрыто');
      await clean(`/api/admin/files?org=${f.a.orgId}&size=all`);
      await shut('trash', mine.id);
      const back = await call('POST', `/api/admin/files/trash/${mine.id}/restore`, admin);
      expect(back.status, await back.clone().text()).toBe(200);
      const [log] = await db.execute<{ c: string }>(
        sql`select changes::text as c from platform_audit_log where entity_id = ${mine.id}`,
      );
      expect(log!.c).toContain('Файл учёта фирмы, скрыто');
      expect(log!.c).not.toContain(secret);
      await shut('file', file!.id);
      // Сама фирма свой файл открывает, как прежде.
      expect((await call('GET', `/api/files/${file!.id}/link`, owner)).status).toBe(200);
    },
  );

  it('удалённые условия оплаты: договор больше не открыть и новый не приложить', async () => {
    await f.t.admin.db
      .update(schema.payTerms)
      .set({ deletedAt: new Date(), deletedBy: f.a.ownerUserId, deleteReason: 'Ошибка' })
      .where(eq(schema.payTerms.id, ids.pay_terms));
    expect((await listed('pay_terms', ids.pay_terms, owner)).status).toBe(404);
    expect((await start('pay_terms', ids.pay_terms, owner)).status).toBe(404);
  });
});
