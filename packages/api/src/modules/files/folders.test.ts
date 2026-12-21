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
    expect(await del.json()).toEqual({ files: 3, folders: 0 });
    expect((await folders(owner)).items).toEqual([]);
    expect((await rowOf(owner, ids.cpAcc!))!.folder).toEqual({ main: 'doc', own: null });
    expect((await rowOf(owner, ids.cpOther!))!.folder).toEqual({ main: 'doc', own: null });
  });

  /*
   * Дерево папок (доработки 20.12.2026, мини П1–П2; прототип v214 `fdEditDlg`, `fdMoveDlg`, `fdDel`,
   * `fdWhereErr`, `fdFree`): подпапки до 5 уровней, значок, повтор названия — только в одной папке,
   * перенос не в свою подпапку, удаление поднимает подпапки и файлы на уровень выше.
   */
  it('Дерево папок: подпапки, значок, повторы в одной папке, глубина 5, перенос и удаление с подпапками', async () => {
    const add = async (name: string, parentId: string | null = null, icon?: string) => {
      const res = await call('POST', '/api/files/folders', owner, { name, parentId, icon });
      expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
      return FileFolder.parse(await res.json());
    };
    const put = (id: string, body: Record<string, unknown>) =>
      call('PUT', `/api/files/folders/${id}`, owner, body);
    const a = await add('Клиенты', null, 'star');
    expect(a).toMatchObject({ parentId: null, icon: 'star' });
    const b = await add('Архив', a.id);
    expect(b).toMatchObject({ parentId: a.id, icon: 'folder' });
    // Имя основной папки внутри своей — можно (повтор с основными только на верхнем уровне).
    await add('Задачи', a.id);
    const here = await call('POST', '/api/files/folders', owner, { name: 'архив', parentId: a.id });
    expect(await failure(here)).toMatchObject({ code: 'folder_name_taken_here' });
    const top = await add('Архив');
    // Значок не из набора — 400 схемы.
    expect(
      (await call('POST', '/api/files/folders', owner, { name: 'Значок', icon: 'skull' })).status,
    ).toBe(400);
    // Папка-родитель чужой организации — «папки нет», поле «Внутри папки».
    const [folderB] = (await folders(ownerB)).items;
    const foreign = await call('POST', '/api/files/folders', owner, {
      name: 'Чужая',
      parentId: folderB!.id,
    });
    expect(await failure(foreign)).toMatchObject({
      code: 'folder_not_found',
      details: { field: 'parentId' },
    });
    // Глубина: Клиенты / Архив / 3 / 4 / 5 — шестой уровень нельзя.
    const l3 = await add('Уровень 3', b.id);
    const l4 = await add('Уровень 4', l3.id);
    const l5 = await add('Уровень 5', l4.id);
    const deep = await call('POST', '/api/files/folders', owner, {
      name: 'Уровень 6',
      parentId: l5.id,
    });
    expect(await failure(deep)).toMatchObject({
      code: 'folder_depth',
      details: { field: 'parentId' },
    });
    // Перенос в саму себя и в свою подпапку — нельзя; глубже 5 вместе с поддеревом — нельзя.
    const self = await put(a.id, { name: a.name, parentId: l3.id, version: a.version });
    expect(await failure(self)).toMatchObject({ code: 'folder_move_self' });
    const tooDeep = await put(top.id, { name: 'Архив 2', parentId: l5.id, version: top.version });
    expect(await failure(tooDeep)).toMatchObject({ code: 'folder_depth' });
    // Верхний «Архив» в «Клиенты» — там уже есть «Архив».
    const dup = await put(top.id, { name: top.name, parentId: a.id, version: top.version });
    expect(await failure(dup)).toMatchObject({ code: 'folder_name_taken_here' });
    // Значок сменить, место не передано — осталось прежним.
    const iconed = await put(l3.id, { name: l3.name, icon: 'archive', version: l3.version });
    expect(iconed.status, JSON.stringify(await iconed.clone().json())).toBe(200);
    expect(FileFolder.parse(await iconed.json())).toMatchObject({
      parentId: b.id,
      icon: 'archive',
      version: l3.version + 1,
    });
    // Файл в «Клиенты» и в «Уровень 3»; в истории переноса — путь папки.
    const inA = await upload(acc, {
      source: MANUAL,
      name: 'Список клиентов.pdf',
      contractorId: cpAcc.id,
      folderId: a.id,
    });
    const inL3 = await upload(acc, {
      source: MANUAL,
      name: 'Старый договор.pdf',
      contractorId: cpAcc.id,
      folderId: a.id,
    });
    expect((await move(acc, [inL3], l3.id)).status).toBe(200);
    const [moved] = await f.t.admin.db
      .select({ changes: schema.auditLog.changes })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, 'file_edit'), like(schema.auditLog.entityId, inL3)));
    expect(moved!.changes).toContainEqual({
      field: 'folder',
      from: 'Клиенты',
      to: 'Клиенты / Архив / Уровень 3',
    });
    // Открытая папка «Клиенты» без поиска — только её файлы; с поиском — и во вложенных (прототип v214).
    const fold = (key: string, q = '') =>
      rows(
        owner,
        `filters=${encodeURIComponent(JSON.stringify({ fold: { type: 'enum', vals: [key] } }))}${q ? `&q=${encodeURIComponent(q)}` : ''}`,
      );
    expect((await fold(`f:${a.id}`)).map((r) => r.id)).toEqual([inA]);
    expect((await fold(`f:${a.id}`, 'договор')).map((r) => r.id)).toEqual([inL3]);
    expect((await fold(`f:${l4.id}`, 'договор')).map((r) => r.id)).toEqual([]);
    // Удалить «Уровень 3»: «Уровень 4» и файл — в «Архив».
    const l3now = (await folders(owner)).items.find((x) => x.id === l3.id)!;
    const delL3 = await call(
      'DELETE',
      `/api/files/folders/${l3.id}?version=${l3now.version}`,
      owner,
    );
    expect(await delL3.json()).toEqual({ files: 1, folders: 1 });
    expect((await folders(owner)).items.find((x) => x.id === l4.id)!.parentId).toBe(b.id);
    // Своя папка файла — путём (столбец «Папка», прототип v214 `fdKeyName`).
    expect((await rowOf(owner, inL3))!.folder.own).toEqual({ id: b.id, name: 'Клиенты / Архив' });
    // Удалить «Клиенты» (верхний уровень): «Архив» поднимается и становится «Архив (2)» — верхний
    // «Архив» уже есть; «Задачи» — «Задачи (2)» (основная папка); файл — в основную папку.
    const delA = await call('DELETE', `/api/files/folders/${a.id}?version=${a.version}`, owner);
    expect(delA.status, JSON.stringify(await delA.clone().json())).toBe(200);
    expect(await delA.json()).toEqual({ files: 1, folders: 2 });
    const after = (await folders(owner)).items;
    expect(after.find((x) => x.id === b.id)).toMatchObject({ name: 'Архив (2)', parentId: null });
    expect(after.find((x) => x.name === 'Задачи (2)')).toMatchObject({ parentId: null });
    expect((await rowOf(owner, inA))!.folder).toEqual({ main: 'doc', own: null });
    expect((await rowOf(owner, inL3))!.folder.own).toEqual({ id: b.id, name: 'Архив (2)' });
  });

  it('папки — по названию (прототип v214 `fdKids`), числа — по значению: «Папка 2» перед «Папка 10»', async () => {
    const top = await created('Порядок папок');
    for (const name of ['Яблоки', 'Папка 10', 'Акты', 'Папка 2']) {
      const res = await call('POST', '/api/files/folders', owner, { name, parentId: top.id });
      expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    }
    const kids = (await folders(owner)).items.filter((x) => x.parentId === top.id);
    expect(kids.map((x) => x.name)).toEqual(['Акты', 'Папка 2', 'Папка 10', 'Яблоки']);
  });
});
