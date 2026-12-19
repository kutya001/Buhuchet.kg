import type { MemoryStorage } from '@buhuchet/adapters';
import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  ApiError,
  Contractor,
  FileFolder,
  FileFolders,
  FileManagerList,
  FileMoved,
  FileUploadTicket,
  Task,
} from '@buhuchet/shared';
import { and, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/*
 * Папки файлов (доработки 19.12.2026, П9; прототип v211 `fdEditDlg`, `fdDel`, `fMoveDlg`): основные
 * папки по источнику, свои папки — право «Управлять папками», перенос — «Загружать файлы» и доступ к
 * файлу; папка не открывает чужого.
 */
describe.skipIf(!databaseAvailable())('Папки файлов: методы API', () => {
  let f: Fixture;
  let owner: string;
  let acc: string;
  let senior: string;
  let ownerB: string;
  let cpAcc: Contractor;
  let cpOther: Contractor;
  const ids: Record<string, string> = {};
  const MANUAL = { kind: 'manual', id: null };

  const employee = (login: string) => f.people[login]!.employeeId;
  const call = (
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    cookie: string,
    body?: unknown,
  ) => apiRequest(f.app, method, path, cookie, body);
  const failure = async (res: Response) => ApiError.parse(await res.json()).error;
  const contractor = async (name: string, inn: string, responsible: string) => {
    const res = await call('POST', '/api/contractors', owner, {
      name,
      inn,
      phone: '+996505890076',
      kind: 'regular',
      formCode: 'ФС-01',
      regimeCode: 'РЕЖ-01',
      gked: '46.34.0',
      gkedExtra: [],
      bases: [],
      startDate: '2024-07-16',
      responsibleEmployeeId: responsible,
    });
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
    return Contractor.parse(await res.json());
  };
  const upload = async (cookie: string, body: Record<string, unknown>) => {
    const started = await call('POST', '/api/files/uploads', cookie, {
      name: 'файл.pdf',
      size: 5,
      ...body,
    });
    expect(started.status, JSON.stringify(await started.clone().json())).toBe(201);
    const ticket = FileUploadTicket.parse(await started.json());
    const [row] = await f.t.admin.db
      .select({ key: schema.files.storageKey, type: schema.files.contentType })
      .from(schema.files)
      .where(eq(schema.files.id, ticket.id));
    await (f.deps.storage as MemoryStorage).put(row!.key, new Uint8Array(5), {
      contentType: row!.type,
    });
    const done = await call('POST', `/api/files/${ticket.id}/complete`, cookie);
    expect(done.status, JSON.stringify(await done.clone().json())).toBe(200);
    return ticket.id;
  };
  const folders = async (cookie: string, cp?: string) => {
    const res = await call('GET', `/api/files/folders${cp ? `?cp=${cp}` : ''}`, cookie);
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    return FileFolders.parse(await res.json());
  };
  const create = (cookie: string, name: string) =>
    call('POST', '/api/files/folders', cookie, { name });
  const created = async (name: string) => {
    const res = await create(owner, name);
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    return FileFolder.parse(await res.json());
  };
  const move = (cookie: string, list: string[], folderId: string | null) =>
    call('POST', '/api/files/move', cookie, { ids: list, folderId });
  const rows = async (cookie: string, query = '') => {
    const res = await call('GET', `/api/files/manager?size=all&${query}`, cookie);
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    return FileManagerList.parse(await res.json()).items;
  };
  const rowOf = async (cookie: string, id: string) => (await rows(cookie)).find((r) => r.id === id);
  const inFolder = async (cookie: string, key: string) =>
    (
      await rows(
        cookie,
        `filters=${encodeURIComponent(JSON.stringify({ fold: { type: 'enum', vals: [key] } }))}`,
      )
    )
      .map((r) => r.name)
      .sort();

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    await f.t.admin.db
      .update(schema.orgSettings)
      .set({ features: { tasks: true, files: true } })
      .where(eq(schema.orgSettings.orgId, f.a.orgId));
    [owner, acc, senior, ownerB] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'acc-a', TEST_PASSWORD),
      signIn(f.app, 'senior-a', TEST_PASSWORD),
      signIn(f.app, 'owner-b', TEST_PASSWORD),
    ]);
    cpAcc = await contractor('ОсОО «Ала-Тоо Трейд»', '03744097401851', employee('acc-a'));
    cpOther = await contractor('ИП Садыков', '03744097401852', employee('chief-a'));
    ids.general = await upload(owner, { source: MANUAL, name: 'Устав.pdf' });
    ids.cpAcc = await upload(owner, {
      source: MANUAL,
      name: 'Договор Ала-Тоо.pdf',
      contractorId: cpAcc.id,
    });
    ids.cpOther = await upload(owner, {
      source: MANUAL,
      name: 'Договор Садыкова.pdf',
      contractorId: cpOther.id,
    });
    const res = await call('POST', '/api/tasks', owner, {
      title: 'Сверка с Садыковым',
      description: '',
      categoryCode: 'КАТ-001',
      contractorId: cpOther.id,
      executorEmployeeId: employee('chief-a'),
      term: 'day',
      dueDate: '2026-10-25',
      needFile: false,
      confirm: true,
    });
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
    const task = Task.parse(await res.json());
    const chief = await signIn(f.app, 'chief-a', TEST_PASSWORD);
    ids.task = await upload(chief, { source: { kind: 'task', id: task.id }, name: 'Акт.pdf' });
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('основные папки — по источнику: файл контрагента — «Документы компании», общий — «Прочие», задачи — «Задачи»', async () => {
    const all = await rows(owner);
    const main = (id: string) => all.find((r) => r.id === id)!.folder;
    expect(main(ids.cpAcc!)).toEqual({ main: 'doc', own: null });
    expect(main(ids.general!)).toEqual({ main: 'oth', own: null });
    expect(main(ids.task!)).toEqual({ main: 'task', own: null });
    const panel = await folders(owner);
    expect(panel).toMatchObject({ items: [], total: 4, canManage: true });
    expect(panel.counts).toEqual({ doc: 2, oth: 1, task: 1 });
    // У бухгалтера без права «Управлять папками» — панель без «+ Папка».
    expect((await folders(acc)).canManage).toBe(false);
  });

  it('«Новая папка»: право «Управлять папками»; название без повторов своих и основных папок, до 60 знаков', async () => {
    const res = await create(acc, 'Договоры');
    expect(res.status).toBe(403);
    expect((await create(senior, 'Договоры')).status).toBe(403);
    const folder = await created('  Договоры \n ');
    expect(folder).toMatchObject({ name: 'Договоры', version: 1 });
    for (const [name, code] of [
      ['договоры', 'folder_name_taken'],
      ['ОТЧЁТЫ', 'folder_name_taken'],
      ['Прочие', 'folder_name_taken'],
      ['   ', 'folder_name_empty'],
      ['я'.repeat(61), 'folder_name_long'],
    ] as const) {
      const bad = await create(owner, name);
      expect(bad.status, name).toBe(400);
      expect(await failure(bad)).toMatchObject({
        code,
        message: expect.any(String),
        details: { field: 'name' },
      });
    }
    expect((await folders(owner)).items.map((x) => x.name)).toEqual(['Договоры']);
    // Чужая организация папок организации А не видит.
    expect((await folders(ownerB)).items).toEqual([]);
    const [hist] = await f.t.admin.db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.entity, 'file_folder'), eq(schema.auditLog.entityId, folder.id)),
      );
    expect(hist).toMatchObject({ action: 'create' });
  });

  it('не больше 50 своих папок', async () => {
    const [ownerUser] = await f.t.admin.db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.login, 'owner-a'));
    const existing = (await folders(owner)).items.length;
    await f.t.admin.db.insert(schema.fileFolders).values(
      Array.from({ length: 50 - existing }, (_, i) => ({
        orgId: f.a.orgId,
        name: `Пачка ${i}`,
        createdBy: ownerUser!.id,
      })),
    );
    const over = await create(owner, 'Пятьдесят первая');
    expect(over.status).toBe(400);
    expect((await failure(over)).code).toBe('folders_max');
    await f.t.admin.db
      .delete(schema.fileFolders)
      .where(
        and(eq(schema.fileFolders.orgId, f.a.orgId), like(schema.fileFolders.name, 'Пачка %')),
      );
  });

  it('перенос: «Загружать файлы»; файл виден в папке, в карточке контрагента и в числе папки; запись в истории', async () => {
    const folder = (await folders(owner)).items.find((x) => x.name === 'Договоры')!;
    const key = `f:${folder.id}`;
    // Без права «Загружать файлы» — 403.
    expect((await move(senior, [ids.cpAcc!], folder.id)).status).toBe(403);
    const res = await move(acc, [ids.cpAcc!], folder.id);
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    expect(FileMoved.parse(await res.json())).toEqual({ moved: 1 });
    // Повтор — файл уже в этой папке.
    expect(FileMoved.parse(await (await move(acc, [ids.cpAcc!], folder.id)).json())).toEqual({
      moved: 0,
    });
    expect((await rowOf(owner, ids.cpAcc!))!.folder).toEqual({
      main: 'doc',
      own: { id: folder.id, name: 'Договоры' },
    });
    expect(await inFolder(owner, key)).toEqual(['Договор Ала-Тоо.pdf']);
    // Вкладка «Файлы» карточки: те же папки, только файлы этого контрагента.
    expect((await folders(owner, cpAcc.id)).counts).toEqual({ [key]: 1 });
    expect((await folders(owner, cpOther.id)).counts).toEqual({ doc: 1, task: 1 });
    const hist = await f.t.admin.db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.action, 'file_edit'), eq(schema.auditLog.entityId, ids.cpAcc!)),
      );
    expect(hist.map((h) => h.changes)).toContainEqual([
      { field: 'file', to: 'Договор Ала-Тоо.pdf' },
      { field: 'folder', from: 'Документы компании', to: 'Договоры' },
    ]);
  });

  it('файл чужого контрагента не переносится: ни один файл из списка, папка не меняется', async () => {
    const folder = (await folders(owner)).items.find((x) => x.name === 'Договоры')!;
    const denied = await move(acc, [ids.general!, ids.cpOther!], folder.id);
    expect(denied.status).toBe(404);
    expect((await rowOf(owner, ids.cpOther!))!.folder.own).toBeNull();
    expect((await rowOf(owner, ids.general!))!.folder.own).toBeNull();
    // Чужая организация: ни файла, ни папки.
    expect((await move(ownerB, [ids.cpAcc!], null)).status).toBe(404);
    // Папки другой организации нет — 404 «folder_not_found».
    const own = await call('POST', '/api/files/folders', ownerB, { name: 'Своя Б' });
    const folderB = FileFolder.parse(await own.json());
    const foreign = await move(owner, [ids.general!], folderB.id);
    expect(foreign.status).toBe(404);
    expect((await failure(foreign)).code).toBe('folder_not_found');
  });

  it('папка не открывает чужого: файл чужого контрагента и чужой задачи в папке бухгалтеру не виден ни в списке, ни в числе', async () => {
    const folder = (await folders(owner)).items.find((x) => x.name === 'Договоры')!;
    const key = `f:${folder.id}`;
    const res = await move(owner, [ids.cpOther!, ids.task!], folder.id);
    expect(FileMoved.parse(await res.json())).toEqual({ moved: 2 });
    expect(await inFolder(owner, key)).toEqual([
      'Акт.pdf',
      'Договор Ала-Тоо.pdf',
      'Договор Садыкова.pdf',
    ]);
    expect((await folders(owner)).counts[key]).toBe(3);
    expect(await inFolder(acc, key)).toEqual(['Договор Ала-Тоо.pdf']);
    expect((await folders(acc)).counts[key]).toBe(1);
    // Вернуть в основные папки (`folderId` пусто).
    expect(FileMoved.parse(await (await move(owner, [ids.task!], null)).json())).toEqual({
      moved: 1,
    });
    expect((await rowOf(owner, ids.task!))!.folder).toEqual({ main: 'task', own: null });
  });

  it('папка не открывает чужого: файл оплаты за обслуживание в своей папке бухгалтер без права на плату не видит, число его не считает', async () => {
    const setFeatures = (features: Record<string, boolean>) =>
      f.t.admin.db
        .update(schema.orgSettings)
        .set({ features })
        .where(eq(schema.orgSettings.orgId, f.a.orgId));
    await setFeatures({ tasks: true, files: true, fee: true });
    try {
      const [pay] = await f.t.admin.db
        .insert(schema.feePayments)
        .values({
          orgId: f.a.orgId,
          contractorId: cpAcc.id,
          amount: 50_000,
          paidOn: '2026-11-11',
          toKind: 'org',
        })
        .returning({ id: schema.feePayments.id });
      const check = await upload(owner, {
        source: { kind: 'fee_payment', id: pay!.id },
        name: 'Чек за обслуживание.pdf',
      });
      const folder = await created('Оплаты клиентов');
      const key = `f:${folder.id}`;
      expect(FileMoved.parse(await (await move(owner, [check], folder.id)).json())).toEqual({
        moved: 1,
      });
      expect(await inFolder(owner, key)).toEqual(['Чек за обслуживание.pdf']);
      expect((await folders(owner)).counts[key]).toBe(1);
      // Контрагент бухгалтера, но права на плату за обслуживание нет: ни в папке, ни в числе.
      expect(await inFolder(acc, key)).toEqual([]);
      expect((await folders(acc)).counts[key] ?? 0).toBe(0);
      // И перенести такой файл он не может.
      expect((await move(acc, [check], null)).status).toBe(404);
      expect((await rowOf(owner, check))!.folder.own).toEqual({
        id: folder.id,
        name: 'Оплаты клиентов',
      });
      // Папка этого теста не нужна дальше: удаление вернёт чек в «Оплату за обслуживание».
      const del = await call(
        'DELETE',
        `/api/files/folders/${folder.id}?version=${folder.version}`,
        owner,
      );
      expect(del.status, JSON.stringify(await del.clone().json())).toBe(200);
      expect((await rowOf(owner, check))!.folder).toEqual({ main: 'fee', own: null });
    } finally {
      await setFeatures({ tasks: true, files: true });
    }
  });

  it('«Загрузить файл» с полем «Папка»: файл сразу в своей папке; чужая папка — 404', async () => {
    const folder = (await folders(owner)).items.find((x) => x.name === 'Договоры')!;
    const id = await upload(acc, {
      source: MANUAL,
      name: 'Доверенность.pdf',
      contractorId: cpAcc.id,
      folderId: folder.id,
    });
    expect((await rowOf(acc, id))!.folder.own).toEqual({ id: folder.id, name: 'Договоры' });
    const [folderB] = (await folders(ownerB)).items;
    const bad = await call('POST', '/api/files/uploads', owner, {
      source: MANUAL,
      name: 'Чужая.pdf',
      size: 5,
      folderId: folderB!.id,
    });
    expect(bad.status).toBe(404);
    // Папка — только у ручной загрузки.
    const task = await call('POST', '/api/files/uploads', owner, {
      source: { kind: 'task', id: ids.task },
      name: 'x.pdf',
      size: 5,
      folderId: folder.id,
    });
    expect(task.status).toBe(400);
  });

  it('«Переименовать»: по версии, без повторов; «Удалить»: файлы — в основные папки, сами не удаляются', async () => {
    const folder = (await folders(owner)).items.find((x) => x.name === 'Договоры')!;
    expect(
      (await call('PUT', `/api/files/folders/${folder.id}`, acc, { name: 'Акты', version: 1 }))
        .status,
    ).toBe(403);
    const taken = await call('PUT', `/api/files/folders/${folder.id}`, owner, {
      name: 'Задачи',
      version: folder.version,
    });
    expect((await failure(taken)).code).toBe('folder_name_taken');
    const ok = await call('PUT', `/api/files/folders/${folder.id}`, owner, {
      name: 'Договоры и акты',
      version: folder.version,
    });
    expect(ok.status).toBe(200);
    const renamed = FileFolder.parse(await ok.json());
    expect(renamed).toMatchObject({ name: 'Договоры и акты', version: folder.version + 1 });
    const stale = await call('PUT', `/api/files/folders/${folder.id}`, owner, {
      name: 'Ещё',
      version: folder.version,
    });
    expect(stale.status).toBe(409);
    // Чужая организация папку не меняет и не удаляет.
    expect(
      (
        await call('PUT', `/api/files/folders/${folder.id}`, ownerB, {
          name: 'Взлом',
          version: renamed.version,
        })
      ).status,
    ).toBe(404);
    expect(
      (await call('DELETE', `/api/files/folders/${folder.id}?version=${renamed.version}`, ownerB))
        .status,
    ).toBe(404);
    expect(
      (await call('DELETE', `/api/files/folders/${folder.id}?version=${folder.version}`, owner))
        .status,
    ).toBe(409);
    const del = await call(
      'DELETE',
      `/api/files/folders/${folder.id}?version=${renamed.version}`,
      owner,
    );
    expect(del.status, JSON.stringify(await del.clone().json())).toBe(200);
    expect(await del.json()).toEqual({ files: 3 });
    expect((await folders(owner)).items).toEqual([]);
    expect((await rowOf(owner, ids.cpAcc!))!.folder).toEqual({ main: 'doc', own: null });
    expect((await rowOf(owner, ids.cpOther!))!.folder).toEqual({ main: 'doc', own: null });
  });
});
