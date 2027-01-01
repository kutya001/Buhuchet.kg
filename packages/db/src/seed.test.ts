import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { withOrgContext } from './context';
import { hashPassword, verifyPassword } from '@buhuchet/adapters/password';
import { eq, inArray } from 'drizzle-orm';
import {
  auditLog,
  banks,
  bikCodes,
  dictChangeRequests,
  requestMessages,
  employees,
  fileFolders,
  gkedItems,
  loginAttempts,
  messageTemplateTexts,
  news,
  organizations,
  orgSettings,
  orgSites,
  passwordResetCodes,
  platformReference,
  reportTypes,
  roles,
  sessions,
  taskCategories,
  telegramLinks,
  siteAppealMessages,
  siteAppeals,
  siteComplaints,
  telegramOutbox,
  uiTexts,
  users,
} from './schema';
import {
  checksumOf,
  DEMO_ORG_ID,
  demoId,
  newsSeedRows,
  referenceSections,
  RETIRED,
  seedAll,
  seedPermissions,
  seedPlatformReference,
  seedRemoveRetired,
  TABLE_SECTIONS,
} from './seed';
import { readSpecJson } from './spec-data';
import { createTestDatabase, databaseAvailable, type TestDatabase } from './testing';

describe('checksumOf', () => {
  it('не зависит от порядка ключей', () => {
    expect(checksumOf({ a: 1, b: [1, { c: 2, d: 3 }] })).toBe(
      checksumOf({ b: [1, { d: 3, c: 2 }], a: 1 }),
    );
    expect(checksumOf({ a: 1 })).not.toBe(checksumOf({ a: 2 }));
  });
});

describe.skipIf(!databaseAvailable())('начальное наполнение из spec/data', () => {
  let t: TestDatabase;

  beforeAll(async () => {
    t = await createTestDatabase();
  });

  afterAll(async () => {
    await t?.drop();
  });

  it('заливает справочники платформы, ГКЭД и демо-организацию', async () => {
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    const gked = await readSpecJson<{ items: unknown[] }>('data/gkedDB.json');
    const result = await seedAll(t.admin.db, { update: false, demo: true });
    expect(result.platformReference.inserted).toBe(Object.keys(referenceSections(refDB)).length);
    expect(result.platformDicts.reportTypes.inserted).toBe((refDB.reportTypes as unknown[]).length);
    expect(result.gked.inserted).toBe(gked.items.length);
    expect(result.demo).toEqual({ orgId: DEMO_ORG_ID, created: true, employees: 7 });
    expect(result.permissions.inserted).toBe(53);
    expect(result.roleTemplates.inserted).toBe(2);
    expect(result.uiTexts.inserted).toBeGreaterThan(0);

    // Разделы со своими таблицами в platform_reference не копируются; у `dictionaries` справочников без
    // своей таблицы не осталось (категории задач — с задачи 2.23, «БИК банков» прототипа v107 — с аудита
    // 06.12.2026, Н-73: таблица `bik_codes`).
    const keys = (await t.admin.db.select().from(platformReference)).map((r) => r.key);
    for (const key of TABLE_SECTIONS) expect(keys).not.toContain(key);
    // Подписки и «Витрина данных» (прототип v151, v155): реквизиты платформы и SQL шаблонов в общий
    // справочник, который читает любая организация, не попадают (docs/deviations.md п. О-86).
    for (const key of ['subKinds', 'subPrices', 'dmTemplates']) {
      expect(Object.keys(refDB), key).toContain(key);
      expect(keys, key).not.toContain(key);
    }
    // Демо-видео прототипа у шагов уроков не приходят: ручной выбор важнее видео, у которого шаг
    // отмечен в разделе (24.12.2026, docs/deviations.md п. О-235). С прототипа v221 их нет и в нём.
    const steps = refDB.kbSteps as { id: string; video?: string }[];
    const [kbSteps] = await t.admin.db
      .select()
      .from(platformReference)
      .where(sql`${platformReference.key} = 'kbSteps'`);
    expect(kbSteps!.payload).toEqual(steps.map(({ video: _video, ...step }) => step));
    const [dictionaries] = await t.admin.db
      .select()
      .from(platformReference)
      .where(sql`${platformReference.key} = 'dictionaries'`);
    expect(Object.keys(dictionaries!.payload as object).sort()).toEqual([]);
    expect(await t.admin.db.$count(reportTypes)).toBe((refDB.reportTypes as unknown[]).length);
    expect(await t.admin.db.$count(banks)).toBe(
      (refDB.dictionaries as { banks: { items: unknown[] } }).banks.items.length,
    );
    // «БИК банков» (аудит 06.12.2026, Н-73): все коды справочника НБКР, у провайдеров — «Код банка в БИК».
    expect(await t.admin.db.$count(bikCodes)).toBe(
      (refDB.dictionaries as { bik: { items: unknown[] } }).bik.items.length,
    );
    expect(await t.admin.db.$count(banks, sql`${banks.bikCode} is not null`)).toBeGreaterThan(20);
    expect(await t.admin.db.$count(taskCategories)).toBe(
      (refDB.dictionaries as { cats: { items: unknown[] } }).cats.items.length,
    );
    expect(
      await t.admin.db.$count(gkedItems, sql`${gkedItems.level} = 'subclass'`),
    ).toBeGreaterThan(0);

    // Статистика всех таблиц собрана сразу после наполнения (п. О-52): у таблицы, которую ещё ни разу
    // не анализировали, reltuples = -1, и планировщик гадает о её размере.
    const unanalyzed = await t.admin.db.execute<{ relname: string }>(
      sql`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.reltuples < 0 order by 1`,
    );
    expect(unanalyzed.map((r) => r.relname)).toEqual([]);
  });

  it('повторный запуск ничего не дублирует и не меняет', async () => {
    const result = await seedAll(t.admin.db, { update: true, demo: true });
    expect(result.platformReference).toMatchObject({ inserted: 0, updated: 0, removed: 0 });
    for (const report of Object.values(result.platformDicts))
      expect(report).toMatchObject({ inserted: 0, updated: 0 });
    expect(result.gked).toMatchObject({ inserted: 0, updated: 0 });
    expect(result.lawLinks.acts).toMatchObject({ inserted: 0, updated: 0 });
    expect(result.lawLinks.links).toMatchObject({ inserted: 0, updated: 0 });
    expect(result.royq).toBe(0);
    // Готовые шаблоны сайта (доработки 20.12.2026, сайт П5): все 16 из refDB.json, повтор их не трогает.
    expect(result.siteTemplates).toEqual({
      inserted: 0,
      updated: 0,
      unchanged: (
        (await readSpecJson<Record<string, unknown>>('data/refDB.json')).siteTemplates as unknown[]
      ).length,
    });
    expect(result.permissions).toEqual({ inserted: 0, updated: 0, unchanged: 53 });
    expect(result.roleTemplates).toEqual({ inserted: 0, updated: 0, unchanged: 2 });
    expect(result.uiTexts).toMatchObject({ inserted: 0, updated: 0 });
    expect(result.demo).toMatchObject({ created: false, employees: 0 });
  });

  it('«Учёт», деньги фирмы в демо: 14 статей, остатки, расходы с оплатами, переводы — повтор ничего не добавил', async () => {
    const { rows } = {
      rows: await t.admin.db.execute(sql`
      select
        (select count(*)::int from firm_categories where org_id = ${DEMO_ORG_ID}) as categories,
        (select count(*)::int from firm_account_openings where org_id = ${DEMO_ORG_ID}) as openings,
        (select count(*)::int from firm_expenses where org_id = ${DEMO_ORG_ID}) as expenses,
        (select count(*)::int from firm_expense_payments where org_id = ${DEMO_ORG_ID}) as payments,
        (select count(*)::int from firm_moves where org_id = ${DEMO_ORG_ID}) as moves`),
    };
    expect(rows[0]).toEqual({ categories: 14, openings: 4, expenses: 13, payments: 11, moves: 4 });
  });

  it('изменённый раздел обновляется только с --update и повышает версию', async () => {
    const changed = { taxRates: { nds: ['12 %'] } };
    const quiet = await seedPlatformReference(t.admin.db, changed, 'test', { update: false });
    expect(quiet).toEqual({ inserted: 0, updated: 0, unchanged: 1, removed: 0 });
    const loud = await seedPlatformReference(t.admin.db, changed, 'test', { update: true });
    expect(loud.updated).toBe(1);
    const [row] = await t.admin.db
      .select()
      .from(platformReference)
      .where(sql`${platformReference.key} = 'taxRates'`);
    expect(row?.version).toBe(2);
    expect(row?.source).toBe('test');
  });

  it('(доработки 24.12.2026, П6) статьи, которые администратор менял в Админке, --update не затирает', async () => {
    const old = { kbArticles: [{ id: 'a7', html: 'Прежний текст' }] };
    await seedPlatformReference(t.admin.db, old, 'test', { update: true });
    const [admin] = await t.admin.db
      .insert(users)
      .values({ login: 'v217-admin', passwordHash: 'x', isPlatformAdmin: true })
      .returning();
    const key = eq(platformReference.key, 'kbArticles');
    const own = [{ id: 'a7', html: 'Текст администратора' }];
    await t.admin.db
      .update(platformReference)
      .set({ payload: own, updatedBy: admin!.id })
      .where(key);
    const next = { kbArticles: [{ id: 'a7', html: 'Новый текст версии' }] };
    const seeded = await seedPlatformReference(t.admin.db, next, 'test', { update: true });
    expect(seeded.updated).toBe(0);
    const [kept] = await t.admin.db.select().from(platformReference).where(key);
    expect(kept?.payload).toEqual(own);
    // Раздел без правок администратора обновляется.
    await t.admin.db.update(platformReference).set({ updatedBy: null }).where(key);
    await seedPlatformReference(t.admin.db, next, 'test', { update: true });
    const [fresh] = await t.admin.db.select().from(platformReference).where(key);
    expect(fresh?.payload).toEqual(next.kbArticles);
  });

  it('с --update удаляются копии разделов, переехавших в свои таблицы (наполнение этапа 0)', async () => {
    await t.admin.db
      .insert(platformReference)
      .values({ key: 'reportTypes', payload: [], checksum: 'x', source: 'этап 0' });
    const quiet = await seedPlatformReference(t.admin.db, {}, 'test', { update: false });
    expect(quiet.removed).toBe(0);
    const loud = await seedPlatformReference(t.admin.db, {}, 'test', { update: true });
    expect(loud.removed).toBe(1);
    expect(
      await t.admin.db.$count(platformReference, sql`${platformReference.key} = 'reportTypes'`),
    ).toBe(0);
  });

  it('с --update из наполнения этапа 1 уходят копии ставок ЕН, форм собственности и причин (задача 2.01)', async () => {
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    const dicts = refDB.dictionaries as Record<string, unknown>;
    // Как на стенде до 2.01: ставки ЕН — своим разделом, формы, причины и банки (до 2.18) — внутри
    // `dictionaries`.
    await t.admin.db
      .insert(platformReference)
      .values({ key: 'enRates', payload: refDB.enRates, checksum: 'x', source: 'этап 1' });
    await t.admin.db
      .update(platformReference)
      .set({
        payload: {
          banks: dicts.banks,
          cats: dicts.cats,
          forms: dicts.forms,
          reasons: dicts.reasons,
        },
        checksum: 'x',
      })
      .where(sql`${platformReference.key} = 'dictionaries'`);
    const report = await seedPlatformReference(t.admin.db, refDB, 'test', { update: true });
    expect(report.removed).toBe(1);
    const keys = (await t.admin.db.select().from(platformReference)).map((r) => r.key);
    expect(keys).not.toContain('enRates');
    const [dictionaries] = await t.admin.db
      .select()
      .from(platformReference)
      .where(sql`${platformReference.key} = 'dictionaries'`);
    expect(Object.keys(dictionaries!.payload as object).sort()).toEqual([]);
  });

  it('с --update уходит то, что прототип убрал: новость «Версия 104», шаблоны и тексты тем в чате с ботом (п. Т-10), прежние кнопки реквизитов (v110)', async () => {
    const db = t.admin.db;
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    const [sample] = newsSeedRows(refDB.news);
    await db
      .insert(news)
      .values({ ...sample!, id: 'v104', title: 'Версия 104: темы в чате с ботом' });
    await db
      .insert(messageTemplateTexts)
      .values(
        RETIRED.messageTemplates.map((key, i) => ({ key, text: 'Отчёты', sortOrder: 900 + i })),
      );
    await db
      .insert(uiTexts)
      .values(RETIRED.uiTexts.map((key) => ({ key, text: 'Темы', section: 'Телеграм' })));
    const count = async () =>
      (await db.$count(news, sql`${news.id} = 'v104'`)) +
      (await db.$count(
        messageTemplateTexts,
        inArray(messageTemplateTexts.key, [...RETIRED.messageTemplates]),
      )) +
      (await db.$count(uiTexts, inArray(uiTexts.key, [...RETIRED.uiTexts])));
    const total = 1 + RETIRED.messageTemplates.length + RETIRED.uiTexts.length;
    expect(await count()).toBe(total);
    // Без --update ничего не удаляется.
    expect(await seedRemoveRetired(db, { update: false })).toEqual({ removed: 0 });
    expect(await count()).toBe(total);
    // Новость, которую правил администратор платформы, остаётся — это уже его запись.
    const [admin] = await db.select({ id: users.id }).from(users).limit(1);
    await db.update(news).set({ updatedBy: admin!.id }).where(eq(news.id, 'v104'));
    expect(await seedRemoveRetired(db, { update: true })).toEqual({ removed: total - 1 });
    expect(await count()).toBe(1);
    await db.update(news).set({ updatedBy: null }).where(eq(news.id, 'v104'));
    const again = await seedAll(db, { update: true, demo: false });
    expect(again.retired).toEqual({ removed: 1 });
    expect(await count()).toBe(0);
  });

  it('справочники платформы читаются ролью приложения, демо-организация — только в своём контексте', async () => {
    expect(await t.app.db.$count(platformReference)).toBeGreaterThan(0);
    expect(await t.app.db.$count(gkedItems)).toBeGreaterThan(1000);
    const own = await withOrgContext(t.app.db, { orgId: DEMO_ORG_ID }, (tx) =>
      tx.select().from(organizations),
    );
    expect(own[0]).toMatchObject({
      slug: 'buhgalter-plyus',
      address: 'г. Бишкек, ул. Киевская, 95, офис 12',
      phone: '+996312901234',
      head: 'Садыков Эркин Маратович',
      // Форма и ОКПО — из demoDB.json (прототип v114, доработки 14.11.2026, блок 1, пункт 4).
      legalForm: 'osoo',
      okpo: '29876543',
      createdAt: new Date('2025-02-13T18:00:00Z'),
    });
  });

  it('--update досоздаёт пустые поля профиля демо-организации и не трогает изменённые', async () => {
    await t.admin.db
      .update(organizations)
      .set({ address: null, head: 'Новый руководитель', legalForm: null, okpo: '11112222' })
      .where(eq(organizations.id, DEMO_ORG_ID));
    await seedAll(t.admin.db, { update: true, demo: true });
    const [org] = await t.admin.db
      .select()
      .from(organizations)
      .where(eq(organizations.id, DEMO_ORG_ID));
    expect(org).toMatchObject({
      address: 'г. Бишкек, ул. Киевская, 95, офис 12',
      head: 'Новый руководитель',
      legalForm: 'osoo',
      okpo: '11112222',
    });
  });

  it('сайт-образец демо-организации (сайт П10): опубликован на шаблоне «Градиент», обращения всех видов, жалоба; повтор ничего не меняет', async () => {
    const db = t.admin.db;
    const [site] = await db.select().from(orgSites).where(eq(orgSites.orgId, DEMO_ORG_ID));
    expect(site).toMatchObject({ rulesOk: true, searchOn: true, offReason: null });
    expect(site!.published).toMatchObject({ tpl: 'grad' });
    const blocks = (site!.published as { blocks: { k: string; hide: boolean }[] }).blocks;
    expect(blocks.filter((b) => b.hide).map((b) => b.k)).toEqual(['map']);
    // Картинок у демо-фото нет: ссылок на полку в снимке не остаётся.
    expect(JSON.stringify(site!.published)).not.toMatch(/"(photo|img|logo)":"/);
    const [settings] = await db
      .select()
      .from(orgSettings)
      .where(eq(orgSettings.orgId, DEMO_ORG_ID));
    expect((settings!.features as Record<string, boolean>).site).toBe(true);
    const appeals = await db.select().from(siteAppeals).where(eq(siteAppeals.orgId, DEMO_ORG_ID));
    expect(appeals.map((a) => `${a.kind} ${a.status} ${a.result ?? '-'}`).sort()).toEqual([
      'cp work -',
      'lead done answered',
      'lead new -',
      'q work -',
    ]);
    const messages = await db.select().from(siteAppealMessages);
    expect(messages.map((m) => m.author).sort()).toEqual(['client', 'staff']);
    const history = await db.select().from(auditLog).where(eq(auditLog.entity, 'site_appeal'));
    // Каждая строка истории demoDB.json узнана: 1 + 2 + 2 + 3.
    expect(history).toHaveLength(8);
    expect(await db.select().from(siteComplaints)).toMatchObject([
      { targetOrgId: DEMO_ORG_ID, reason: 'other', status: 'new' },
    ]);

    // Правки стенда наполнение не возвращает: снятая с публикации копия и закрытое обращение остаются.
    await db.update(orgSites).set({ searchOn: false }).where(eq(orgSites.orgId, DEMO_ORG_ID));
    await seedAll(db, { update: true, demo: true });
    const [again] = await db.select().from(orgSites).where(eq(orgSites.orgId, DEMO_ORG_ID));
    expect(again!.searchOn).toBe(false);
    expect(await db.select().from(siteAppeals)).toHaveLength(4);
    expect(await db.select().from(auditLog).where(eq(auditLog.entity, 'site_appeal'))).toHaveLength(
      8,
    );
  });

  it('демо-папки файлов из demoDB.json (прототип v214): значки и подпапки «Договоров»; повтор созданную папку не трогает, а подпапки папки, чьё название занято своей, не создаёт', async () => {
    const folders = () =>
      withOrgContext(t.app.db, { orgId: DEMO_ORG_ID }, (tx) =>
        tx
          .select({
            id: fileFolders.id,
            name: fileFolders.name,
            parentId: fileFolders.parentId,
            icon: fileFolders.icon,
          })
          .from(fileFolders)
          .orderBy(fileFolders.name),
      );
    const contracts = demoId('file_folder', 'fd1');
    const signed = demoId('file_folder', 'fd4');
    const archive = demoId('file_folder', 'fd5');
    expect(await folders()).toEqual([
      { id: archive, name: 'Архив 2025', parentId: contracts, icon: 'archive' },
      { id: contracts, name: 'Договоры', parentId: null, icon: 'briefcase' },
      { id: signed, name: 'Подписанные 2026', parentId: contracts, icon: 'star' },
      {
        id: demoId('file_folder', 'fd3'),
        name: 'Учредительные документы',
        parentId: null,
        icon: 'landmark',
      },
      { id: demoId('file_folder', 'fd2'), name: 'Шаблоны', parentId: null, icon: 'file' },
    ]);

    // На стенде сняли значок «Шаблонам», удалили «Договоры» с подпапками и завели свою папку «Договоры»:
    // повтор значок не возвращает, демо-«Договоры» не создаёт (название занято), их подпапки пропускает.
    await t.admin.db
      .update(fileFolders)
      .set({ icon: null })
      .where(eq(fileFolders.id, demoId('file_folder', 'fd2')));
    await t.admin.db.delete(fileFolders).where(inArray(fileFolders.id, [signed, archive]));
    await t.admin.db.delete(fileFolders).where(eq(fileFolders.id, contracts));
    const [own] = await t.admin.db
      .insert(fileFolders)
      .values({ orgId: DEMO_ORG_ID, name: 'Договоры', createdBy: demoId('user', 'e1') })
      .returning({ id: fileFolders.id });
    await seedAll(t.admin.db, { update: true, demo: true });
    expect(await folders()).toEqual([
      { id: own!.id, name: 'Договоры', parentId: null, icon: null },
      {
        id: demoId('file_folder', 'fd3'),
        name: 'Учредительные документы',
        parentId: null,
        icon: 'landmark',
      },
      { id: demoId('file_folder', 'fd2'), name: 'Шаблоны', parentId: null, icon: null },
    ]);
  });

  it('запросы администратору демо-организации из demoDB.json: все виды и статусы, номер, ответ, переписка; повтор не дублирует', async () => {
    const rows = await withOrgContext(t.app.db, { orgId: DEMO_ORG_ID }, (tx) =>
      tx
        .select({
          id: dictChangeRequests.id,
          no: dictChangeRequests.no,
          kind: dictChangeRequests.kind,
          dict: dictChangeRequests.dict,
          topic: dictChangeRequests.topic,
          status: dictChangeRequests.status,
          wait: dictChangeRequests.wait,
          answer: dictChangeRequests.answer,
          readAuthor: dictChangeRequests.readAuthor,
          where: dictChangeRequests.whereInfo,
          closed: dictChangeRequests.closedAt,
          comment: dictChangeRequests.comment,
          by: users.login,
          decided: dictChangeRequests.decidedAt,
        })
        .from(dictChangeRequests)
        .innerJoin(users, eq(users.id, dictChangeRequests.createdBy))
        .orderBy(dictChangeRequests.no),
    );
    // Запрос другой организации из demoDB.json в демо-организацию не попадает; seedAll уже запускался дважды.
    expect(rows.map((r) => [r.no, r.kind, r.dict, r.status])).toEqual([
      [1201, 'dict', 'types', 'rejected'],
      [1202, 'dict', 'banks', 'added'],
      [1203, 'dict', 'cats', 'new'],
      [1204, 'dict', 'dm', 'withdrawn'],
      [1205, 'bug', null, 'in_work'],
      [1206, 'q', null, 'solved'],
      [1207, 'typo', null, 'new'],
      [1208, 'bug', null, 'in_work'],
    ]);
    expect(rows[0]!.topic).toBe('Форма 1-ИП (Нацстатком)');
    expect(rows[0]!.answer).toContain('В каталоге уже есть формы Нацстаткома для ИП');
    expect(rows[0]!.decided).toEqual(new Date('2026-10-07T04:20:00Z'));
    expect(rows[2]).toMatchObject({ answer: '', decided: null, closed: null });
    // Комментарий — из `form.note` прототипа v169 (прежнее `note`).
    expect(rows[0]!.comment).toBe('Сдаём за двух клиентов-ИП');
    expect(rows[3]).toMatchObject({ decided: null, closed: new Date('2026-11-10T04:02:00Z') });
    expect(rows[4]).toMatchObject({ wait: true, closed: null });
    expect(rows[4]!.where).toMatchObject({ hash: '#fin.in', ver: 'v168' });
    expect(rows[5]!.readAuthor).toBe(0);

    const feed = await withOrgContext(t.app.db, { orgId: DEMO_ORG_ID }, (tx) =>
      tx
        .select({
          n: requestMessages.n,
          kind: requestMessages.kind,
          byAdmin: requestMessages.byAdmin,
          by: requestMessages.authorUserId,
          from: requestMessages.fromStatus,
          to: requestMessages.toStatus,
          why: requestMessages.why,
        })
        .from(requestMessages)
        .where(eq(requestMessages.requestId, rows[7]!.id))
        .orderBy(requestMessages.n),
    );
    // «В работе» и вопрос администратора — без автора, ответ сотрудника — от него.
    expect(feed.map((m) => [m.n, m.kind, m.byAdmin, m.to])).toEqual([
      [1, 'st', true, 'in_work'],
      [2, 'ask', true, null],
      [3, 'msg', false, null],
    ]);
    expect(feed[0]!.by).toBeNull();
    expect(feed[2]!.by).not.toBeNull();
    // «Заметка» администратора (k: 'note') в ленту не попадает.
    const bug = await withOrgContext(t.app.db, { orgId: DEMO_ORG_ID }, (tx) =>
      tx
        .select({ n: requestMessages.n })
        .from(requestMessages)
        .where(eq(requestMessages.requestId, rows[4]!.id))
        .orderBy(requestMessages.n),
    );
    expect(bug.map((m) => m.n)).toEqual([1, 2]);
  });

  it('демо-сотрудники: роли из demoDB.json, вход паролем DEMO_PASSWORD только после --update с паролем', async () => {
    const staff = await withOrgContext(t.app.db, { orgId: DEMO_ORG_ID }, (tx) =>
      tx
        .select({
          login: users.login,
          role: roles.name,
          isOwner: roles.isOwner,
          active: employees.active,
        })
        .from(employees)
        .innerJoin(users, eq(users.id, employees.userId))
        .innerJoin(roles, eq(roles.id, employees.roleId))
        .orderBy(users.login),
    );
    expect(staff).toHaveLength(7);
    expect(staff.find((e) => e.login === 'erkin')).toMatchObject({ isOwner: true });
    expect(staff.find((e) => e.login === 'meerim')?.role).toBe('Главный бухгалтер');
    expect(staff.find((e) => e.login === 'bakyt')).toMatchObject({
      role: 'Бухгалтер',
      active: false,
    });

    const hashOf = async () =>
      (
        await t.admin.db
          .select()
          .from(users)
          .where(eq(users.id, demoId('user', 'e3')))
      )[0]!.passwordHash;
    expect(await verifyPassword(await hashOf(), 'demo')).toBe(false);
    await seedAll(t.admin.db, { update: true, demo: true, demoPassword: 'demo' });
    expect(await verifyPassword(await hashOf(), 'demo')).toBe(true);

    // Тот же пароль — хеш и сеансы не меняются; новый пароль — старые сеансы закрываются.
    const userId = demoId('user', 'e3');
    await t.admin.db.insert(sessions).values({
      userId,
      orgId: DEMO_ORG_ID,
      tokenHash: 'seed-test-session',
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    const sessionsOf = () => t.admin.db.select().from(sessions).where(eq(sessions.userId, userId));
    const before = await hashOf();
    await seedAll(t.admin.db, { update: true, demo: true, demoPassword: 'demo' });
    expect(await hashOf()).toBe(before);
    expect(await sessionsOf()).toHaveLength(1);
    await seedAll(t.admin.db, { update: true, demo: true, demoPassword: 'demo-2026-new' });
    expect(await verifyPassword(await hashOf(), 'demo-2026-new')).toBe(true);
    expect(await sessionsOf()).toHaveLength(0);
    await seedAll(t.admin.db, { update: true, demo: true, demoPassword: 'demo' });
  });

  it('администратор платформы: создаётся с временным паролем, повторное наполнение пароль не меняет', async () => {
    const result = await seedAll(t.admin.db, {
      update: true,
      demo: false,
      platformAdmin: { login: ' KutmanAmin ', password: '12345678' },
    });
    expect(result.platformAdmin).toEqual({ login: 'kutmanamin', created: true });
    const adminOf = async () =>
      (await t.admin.db.select().from(users).where(eq(users.login, 'kutmanamin')))[0]!;
    const admin = await adminOf();
    expect(admin).toMatchObject({ isPlatformAdmin: true, mustChangePassword: true, orgId: null });
    expect(await verifyPassword(admin.passwordHash, '12345678')).toBe(true);
    // Пароль в отчёте наполнения не печатается.
    expect(JSON.stringify(result)).not.toContain('12345678');

    const again = await seedAll(t.admin.db, {
      update: true,
      demo: false,
      platformAdmin: { login: 'kutmanamin', password: 'другой-пароль' },
    });
    expect(again.platformAdmin).toEqual({ login: 'kutmanamin', created: false });
    expect((await adminOf()).passwordHash).toBe(admin.passwordHash);

    await expect(
      seedAll(t.admin.db, {
        update: false,
        demo: false,
        platformAdmin: { login: 'ERKIN', password: '12345678' },
      }),
    ).rejects.toThrow(/занят сотрудником организации/);
  });

  it('администратор платформы: забытый пароль сбрасывается только явной отметкой — временный пароль, сеансы завершены, блокировка входа снята', async () => {
    await seedAll(t.admin.db, {
      update: true,
      demo: false,
      platformAdmin: { login: 'resetadmin', password: '12345678' },
    });
    const adminOf = async () =>
      (await t.admin.db.select().from(users).where(eq(users.login, 'resetadmin')))[0]!;
    // Администратор сменил временный пароль, вошёл и потом пять раз ошибся паролем.
    const { id } = await adminOf();
    await t.admin.db
      .update(users)
      .set({ passwordHash: await hashPassword('мой-пароль-1'), mustChangePassword: false })
      .where(eq(users.id, id));
    await t.admin.db.insert(sessions).values({
      userId: id,
      tokenHash: 'reset-admin-session',
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    await t.admin.db
      .insert(loginAttempts)
      .values({ login: 'resetadmin', failures: 5, lockedUntil: new Date(Date.now() + 900_000) });
    // У администратора привязан Telegram и есть действующий код «Забыли пароль?».
    await t.admin.db.insert(telegramLinks).values({ userId: id, chatId: 777_001 });
    await t.admin.db.insert(passwordResetCodes).values({
      userId: id,
      codeHash: 'reset-admin-code',
      expiresAt: new Date(Date.now() + 600_000),
    });
    const before = await adminOf();
    const sessionsOf = async () =>
      (await t.admin.db.select().from(sessions).where(eq(sessions.userId, id))).length;
    const attemptsOf = async () =>
      (await t.admin.db.select().from(loginAttempts).where(eq(loginAttempts.login, 'resetadmin')))
        .length;

    // Без отметки — ничего не меняется.
    const plain = await seedAll(t.admin.db, {
      update: true,
      demo: false,
      platformAdmin: { login: 'resetadmin', password: 'новый-временный' },
    });
    expect(plain.platformAdmin).toEqual({ login: 'resetadmin', created: false });
    expect(await adminOf()).toMatchObject({
      passwordHash: before.passwordHash,
      version: before.version,
    });
    expect(await sessionsOf()).toBe(1);
    expect(
      await t.admin.db.select().from(telegramOutbox).where(eq(telegramOutbox.userId, id)),
    ).toEqual([]);

    // С отметкой — пароль снова временный из настроек, сеансов нет, вход открыт.
    const reset = await seedAll(t.admin.db, {
      update: true,
      demo: false,
      platformAdmin: { login: ' ResetAdmin ', password: 'новый-временный', resetPassword: true },
    });
    expect(reset.platformAdmin).toEqual({ login: 'resetadmin', created: false, reset: true });
    expect(JSON.stringify(reset)).not.toContain('новый-временный');
    const after = await adminOf();
    expect(after).toMatchObject({ isPlatformAdmin: true, mustChangePassword: true, orgId: null });
    expect(after.version).toBe(before.version + 1);
    expect(await verifyPassword(after.passwordHash, 'новый-временный')).toBe(true);
    expect(await verifyPassword(after.passwordHash, 'мой-пароль-1')).toBe(false);
    expect(await sessionsOf()).toBe(0);
    expect(await attemptsOf()).toBe(0);
    const [code] = await t.admin.db
      .select()
      .from(passwordResetCodes)
      .where(eq(passwordResetCodes.userId, id));
    expect(code!.expiresAt.getTime()).toBeLessThanOrEqual(Date.now());
    // Бот сообщит о сбросе: сообщение в очереди отправки администратору (без организации).
    const queued = await t.admin.db
      .select()
      .from(telegramOutbox)
      .where(eq(telegramOutbox.userId, id));
    expect(queued).toEqual([
      expect.objectContaining({
        orgId: null,
        chatId: 777_001,
        kind: 'pass_reset',
        status: 'pending',
        text: expect.stringMatching(
          /^🔑 Пароль учётной записи resetadmin сброшен: .*Сбросил: ручной запуск «Migrate test» в GitHub\.$/,
        ),
      }),
    ]);
    expect(queued[0]!.text).not.toContain('новый-временный');

    // Пароль сотрудника организации отметка не сбрасывает.
    const [erkin] = await t.admin.db.select().from(users).where(eq(users.login, 'erkin'));
    await expect(
      seedAll(t.admin.db, {
        update: false,
        demo: false,
        platformAdmin: { login: 'erkin', password: '12345678', resetPassword: true },
      }),
    ).rejects.toThrow(/занят сотрудником организации/);
    const [erkinAfter] = await t.admin.db.select().from(users).where(eq(users.login, 'erkin'));
    expect(erkinAfter?.passwordHash).toBe(erkin?.passwordHash);
  });

  it('каталог прав из refDB.json должен совпадать с системным', async () => {
    const refDB = await readSpecJson<{ permissions: { id: string }[] }>('data/refDB.json');
    const extra = [...refDB.permissions, { id: 'newRight', group: 'cps', name: 'Новое', desc: '' }];
    await expect(seedPermissions(t.admin.db, extra, { update: true })).rejects.toThrow(
      /расходится/,
    );
  });
});
