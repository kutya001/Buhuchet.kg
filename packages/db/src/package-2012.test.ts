import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from './client';
import { withOrgContext } from './context';
import { createOrganization, type CreatedOrganization } from './organizations';
import {
  contractors,
  employees,
  fileFolders,
  organizations,
  orgSitePhotos,
  orgSites,
  orgSiteVersions,
  orgSlugHistory,
  siteAppealMessages,
  siteAppeals,
  siteComplaints,
  siteTemplates,
  siteViews,
  users,
} from './schema';
import {
  createTestDatabase,
  databaseAvailable,
  seedAccessReference,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from './testing';

/**
 * Доработки 20.12.2026, этап 0 плана стенда v212–v214 — миграция 0206: таблицы сайта организации (изоляция
 * организаций, правка от своего имени, что вписал посетитель — не меняется, жалобы и просмотры роли приложения
 * закрыты, шаблоны — только чтение), «Электронная почта» организации, фото профиля, папки деревом (мини П1–П2:
 * название уникально внутри папки, папка той же организации, значок из набора).
 */

/** Отказ базы с кодом ошибки (42501 — права и политика, 23503 — ключ, 23505 — уникальность, 23514 — CHECK). */
const pgError = (code: string, constraint?: string) =>
  expect.objectContaining({
    cause: expect.objectContaining(constraint ? { code, constraint_name: constraint } : { code }),
  });

const SNAP = { tpl: 'std', theme: { mode: 'light' }, blocks: [] };

describe.skipIf(!databaseAvailable())(
  'Миграция 0206: основа сайта организации и мини-доработок 20.12.2026',
  () => {
    let db: TestDatabase;
    let a: CreatedOrganization;
    let b: CreatedOrganization;
    let cpA = '';
    const inA = <T>(fn: (tx: Tx) => Promise<T>) =>
      withOrgContext(db.app.db, { orgId: a.orgId, userId: a.ownerUserId }, fn);
    const inB = <T>(fn: (tx: Tx) => Promise<T>) =>
      withOrgContext(db.app.db, { orgId: b.orgId, userId: b.ownerUserId }, fn);

    beforeAll(async () => {
      db = await createTestDatabase();
      await seedAccessReference(db.admin.db);
      await seedAllPlatformDictionaries(db.admin.db);
      const owner = (login: string) => ({ fullName: 'Владелец', login, passwordHash: 'x' });
      a = await createOrganization(db.app.db, {
        name: 'Организация А',
        inn: '01912202010461',
        slug: 'pkg2012-a',
        owner: owner('pkg2012-owner-a'),
      });
      b = await createOrganization(db.app.db, {
        name: 'Организация Б',
        inn: '02912202010462',
        slug: 'pkg2012-b',
        owner: owner('pkg2012-owner-b'),
      });
      const [cp] = await db.admin.db
        .insert(contractors)
        .values({
          orgId: a.orgId,
          name: 'ИП Сайтов',
          inn: '21912202010463',
          phone: '+996555100112',
          kind: 'regular',
          formCode: 'ФС-02',
          regimeCode: 'РЕЖ-01',
          startDate: '2026-01-01',
          taxOfficeCode: 'ugns-bishkek-lenin',
          responsibleEmployeeId: a.ownerEmployeeId,
        })
        .returning({ id: contractors.id });
      cpA = cp!.id;
    }, 120_000);

    afterAll(async () => {
      await db?.drop();
    });

    describe('Сайт организации: таблицы организации', () => {
      it('сайт, версии, фото, прежние адреса: чужая организация не видит и не меняет, без контекста не видно ничего', async () => {
        await inA((tx) => tx.insert(orgSites).values({ draft: SNAP, createdBy: a.ownerUserId }));
        await inA((tx) => tx.insert(orgSiteVersions).values({ snapshot: SNAP }));
        const photoId = randomUUID();
        await inA((tx) =>
          tx.insert(orgSitePhotos).values({
            id: photoId,
            storageKey: `org/${a.orgId}/site/${photoId}`,
            shape: 'wide',
            width: 1920,
            height: 1080,
            bytes: 200_000,
          }),
        );
        await inA((tx) =>
          tx.insert(orgSlugHistory).values({ slug: 'pkg2012-old', until: '2027-03-20' }),
        );
        for (const table of [orgSites, orgSiteVersions, orgSitePhotos, orgSlugHistory]) {
          expect(await inB((tx) => tx.select().from(table))).toEqual([]);
          expect(await inA((tx) => tx.select().from(table))).toHaveLength(1);
          expect(await db.app.db.transaction((tx) => tx.select().from(table))).toEqual([]);
        }
        // Чужая организация не заводит строк в организации А.
        await expect(
          inB((tx) => tx.insert(orgSiteVersions).values({ orgId: a.orgId, snapshot: SNAP })),
        ).rejects.toThrow(pgError('42501'));
        const changed = await inB((tx) =>
          tx
            .update(orgSites)
            .set({ searchOn: false, updatedBy: b.ownerUserId })
            .where(eq(orgSites.orgId, a.orgId))
            .returning(),
        );
        expect(changed).toEqual([]);
      });

      it('сайт правят только от своего имени; снятие с публикации и «Формы выключены» роли приложения не даны', async () => {
        await inB((tx) => tx.insert(orgSites).values({ draft: SNAP }));
        const [other] = await db.admin.db
          .insert(users)
          .values({ login: 'pkg2012-other-b', passwordHash: 'x', orgId: b.orgId })
          .returning({ id: users.id });
        await expect(
          inB((tx) => tx.update(orgSites).set({ searchOn: false, updatedBy: other!.id })),
        ).rejects.toThrow(pgError('42501'));
        await expect(
          inB((tx) =>
            tx
              .update(orgSites)
              .set({ offReason: 'сам себе', offAt: new Date(), updatedBy: b.ownerUserId }),
          ),
        ).rejects.toThrow(pgError('42501'));
        await expect(
          inB((tx) => tx.update(orgSites).set({ writesOff: true, updatedBy: b.ownerUserId })),
        ).rejects.toThrow(pgError('42501'));
        const [saved] = await inB((tx) =>
          tx
            .update(orgSites)
            .set({
              published: SNAP,
              publishedAt: new Date(),
              publishedBy: b.ownerUserId,
              updatedBy: b.ownerUserId,
              version: 2,
            })
            .returning(),
        );
        expect(saved).toMatchObject({ version: 2, searchOn: true });
        // Опубликованная копия — только вместе с моментом публикации.
        await expect(
          inB((tx) => tx.update(orgSites).set({ publishedAt: null, updatedBy: b.ownerUserId })),
        ).rejects.toThrow(pgError('23514', 'org_sites_published_at_check'));
      });

      it('опубликованные версии и фото не правятся; просмотры роль приложения только читает', async () => {
        await expect(inA((tx) => tx.update(orgSiteVersions).set({ snapshot: {} }))).rejects.toThrow(
          pgError('42501'),
        );
        await expect(inA((tx) => tx.update(orgSitePhotos).set({ width: 10 }))).rejects.toThrow(
          pgError('42501'),
        );
        await expect(
          inA((tx) => tx.insert(siteViews).values({ day: '2026-12-20', views: 5 })),
        ).rejects.toThrow(pgError('42501'));
        await db.admin.db.insert(siteViews).values({ orgId: a.orgId, day: '2026-12-20', views: 7 });
        expect(await inA((tx) => tx.select().from(siteViews))).toEqual([
          { orgId: a.orgId, day: '2026-12-20', views: 7 },
        ]);
        expect(await inB((tx) => tx.select().from(siteViews))).toEqual([]);
      });

      it('прежний адрес — один на всю платформу без учёта регистра', async () => {
        await expect(
          inB((tx) =>
            tx.insert(orgSlugHistory).values({ slug: 'PKG2012-OLD', until: '2027-03-20' }),
          ),
        ).rejects.toThrow(pgError('23505', 'org_slug_history_slug_key'));
      });
    });

    describe('Обращения с сайта', () => {
      it('обращение видит только своя организация; что вписал посетитель, сотрудник не меняет', async () => {
        // Обращение пишет функция страницы без входа (этап 2); здесь — владелец таблиц.
        const [appeal] = await db.admin.db
          .insert(siteAppeals)
          .values({
            orgId: a.orgId,
            kind: 'lead',
            name: 'Айбек',
            phone: '+996700112233',
            body: 'Нужен бухгалтер',
          })
          .returning();
        expect(await inB((tx) => tx.select().from(siteAppeals))).toEqual([]);
        expect(await inA((tx) => tx.select().from(siteAppeals))).toHaveLength(1);
        await expect(
          inA((tx) =>
            tx
              .update(siteAppeals)
              .set({ body: 'Подменённый текст', updatedBy: a.ownerUserId })
              .where(eq(siteAppeals.id, appeal!.id)),
          ),
        ).rejects.toThrow(pgError('42501'));
        const [taken] = await inA((tx) =>
          tx
            .update(siteAppeals)
            .set({
              status: 'work',
              responsibleId: a.ownerUserId,
              updatedBy: a.ownerUserId,
              version: 2,
            })
            .where(eq(siteAppeals.id, appeal!.id))
            .returning(),
        );
        expect(taken).toMatchObject({ status: 'work', body: 'Нужен бухгалтер' });
        // «Закрыто» — только с моментом закрытия.
        await expect(
          inA((tx) =>
            tx
              .update(siteAppeals)
              .set({ status: 'done', updatedBy: a.ownerUserId })
              .where(eq(siteAppeals.id, appeal!.id)),
          ),
        ).rejects.toThrow(pgError('23514', 'site_appeals_closed_check'));
        const done = await inB((tx) =>
          tx
            .update(siteAppeals)
            .set({ status: 'work', updatedBy: b.ownerUserId })
            .where(eq(siteAppeals.id, appeal!.id))
            .returning(),
        );
        expect(done).toEqual([]);
      });

      it('сообщение контрагента — только с контрагентом своей организации; ответ сотрудника — от своего имени', async () => {
        await expect(
          db.admin.db.insert(siteAppeals).values({ orgId: a.orgId, kind: 'cp', name: 'Клиент' }),
        ).rejects.toThrow(pgError('23514', 'site_appeals_cp_check'));
        const [cpB] = await db.admin.db
          .insert(contractors)
          .values({
            orgId: b.orgId,
            name: 'ИП Чужой',
            inn: '21912202010464',
            phone: '+996555100113',
            kind: 'regular',
            formCode: 'ФС-02',
            regimeCode: 'РЕЖ-01',
            startDate: '2026-01-01',
            taxOfficeCode: 'ugns-bishkek-lenin',
            responsibleEmployeeId: b.ownerEmployeeId,
          })
          .returning({ id: contractors.id });
        await expect(
          db.admin.db
            .insert(siteAppeals)
            .values({ orgId: a.orgId, kind: 'cp', name: 'Клиент', contractorId: cpB!.id }),
        ).rejects.toThrow(pgError('23503', 'site_appeals_contractor_fk'));
        const [appeal] = await db.admin.db
          .insert(siteAppeals)
          .values({
            orgId: a.orgId,
            kind: 'cp',
            name: 'ИП Сайтов',
            contractorId: cpA,
            body: 'Когда отчёт?',
          })
          .returning();
        // Сообщение «от клиента» роль приложения не пишет: его пишет функция страницы контрагента.
        await expect(
          inA((tx) =>
            tx
              .insert(siteAppealMessages)
              .values({ appealId: appeal!.id, author: 'client', body: 'Подделка' }),
          ),
        ).rejects.toThrow(pgError('42501'));
        const [other] = await db.admin.db
          .insert(users)
          .values({ login: 'pkg2012-other-a', passwordHash: 'x', orgId: a.orgId })
          .returning({ id: users.id });
        await expect(
          inA((tx) =>
            tx
              .insert(siteAppealMessages)
              .values({
                appealId: appeal!.id,
                author: 'staff',
                userId: other!.id,
                body: 'Не от себя',
              }),
          ),
        ).rejects.toThrow(pgError('42501'));
        await inA((tx) =>
          tx
            .insert(siteAppealMessages)
            .values({
              appealId: appeal!.id,
              author: 'staff',
              userId: a.ownerUserId,
              body: 'Сдадим до 25-го',
            }),
        );
        expect(await inB((tx) => tx.select().from(siteAppealMessages))).toEqual([]);
        await expect(
          inA((tx) => tx.update(siteAppealMessages).set({ body: 'Правка' })),
        ).rejects.toThrow(pgError('42501'));
      });
    });

    describe('Жалобы и шаблоны — данные платформы', () => {
      it('жалобы роль приложения не видит и не пишет — ни в организации, ни без неё', async () => {
        await db.admin.db
          .insert(siteComplaints)
          .values({
            targetOrgId: a.orgId,
            slug: 'pkg2012-a',
            reason: 'other',
            body: 'Не отвечают',
          });
        await expect(inA((tx) => tx.select().from(siteComplaints))).rejects.toThrow(
          pgError('42501'),
        );
        await expect(
          db.app.db
            .insert(siteComplaints)
            .values({ targetOrgId: a.orgId, slug: 'x', reason: 'other' }),
        ).rejects.toThrow(pgError('42501'));
      });

      it('шаблоны сайта роль приложения только читает', async () => {
        await db.admin.db
          .insert(siteTemplates)
          .values({
            code: 'pkgtest',
            name: 'Тест',
            style: 'std',
            theme: { mode: 'light' },
            blocks: ['head'],
          })
          .onConflictDoNothing();
        const rows = await inA((tx) =>
          tx.select().from(siteTemplates).where(eq(siteTemplates.code, 'pkgtest')),
        );
        expect(rows).toHaveLength(1);
        await expect(
          inA((tx) =>
            tx
              .update(siteTemplates)
              .set({ name: 'Взлом' })
              .where(eq(siteTemplates.code, 'pkgtest')),
          ),
        ).rejects.toThrow(pgError('42501'));
      });
    });

    describe('«Электронная почта» организации и фото профиля', () => {
      it('почту владелец меняет в своей организации; до 80 знаков', async () => {
        const [row] = await inA((tx) =>
          tx
            .update(organizations)
            .set({ email: 'info@buhgalter.kg', updatedBy: a.ownerUserId })
            .where(eq(organizations.id, a.orgId))
            .returning({ email: organizations.email }),
        );
        expect(row?.email).toBe('info@buhgalter.kg');
        await expect(
          inA((tx) =>
            tx
              .update(organizations)
              .set({ email: `${'a'.repeat(76)}@x.kg`, updatedBy: a.ownerUserId })
              .where(eq(organizations.id, a.orgId)),
          ),
        ).rejects.toThrow(pgError('23514', 'organizations_email_check'));
        const foreign = await inB((tx) =>
          tx
            .update(organizations)
            .set({ email: 'x@y.kg' })
            .where(eq(organizations.id, a.orgId))
            .returning(),
        );
        expect(foreign).toEqual([]);
      });

      it('фото профиля — ключ у сотрудника своей организации', async () => {
        const key = `org/${a.orgId}/photo/${randomUUID()}`;
        await inA((tx) =>
          tx.update(employees).set({ photoKey: key }).where(eq(employees.id, a.ownerEmployeeId)),
        );
        const [emp] = await db.admin.db
          .select({ photoKey: employees.photoKey })
          .from(employees)
          .where(eq(employees.id, a.ownerEmployeeId));
        expect(emp?.photoKey).toBe(key);
        const foreign = await inB((tx) =>
          tx
            .update(employees)
            .set({ photoKey: null })
            .where(eq(employees.id, a.ownerEmployeeId))
            .returning(),
        );
        expect(foreign).toEqual([]);
      });
    });

    describe('Мини П1–П2: папки деревом', () => {
      it('название уникально внутри одной папки; в разных папках одинаковые допустимы', async () => {
        const [top] = await inA((tx) =>
          tx.insert(fileFolders).values({ name: 'Договоры' }).returning(),
        );
        const [arch] = await inA((tx) =>
          tx.insert(fileFolders).values({ name: 'Архив' }).returning(),
        );
        await inA((tx) => tx.insert(fileFolders).values({ name: '2026', parentId: top!.id }));
        await inA((tx) => tx.insert(fileFolders).values({ name: '2026', parentId: arch!.id }));
        await expect(
          inA((tx) => tx.insert(fileFolders).values({ name: '2026', parentId: top!.id })),
        ).rejects.toThrow(pgError('23505', 'file_folders_name_key'));
        // Верхний уровень — тоже одна «папка»: повтор там по-прежнему не принимается.
        await expect(
          inA((tx) => tx.insert(fileFolders).values({ name: 'договоры' })),
        ).rejects.toThrow(pgError('23505', 'file_folders_name_key'));
        // Имя подпапки может совпасть с папкой верхнего уровня.
        await inA((tx) => tx.insert(fileFolders).values({ name: 'Архив', parentId: top!.id }));
      });

      it('родитель — папка той же организации, не сама папка; значок — из набора; переносят от своего имени', async () => {
        const [mine] = await inA((tx) =>
          tx.insert(fileFolders).values({ name: 'Акты' }).returning(),
        );
        const [foreign] = await inB((tx) =>
          tx.insert(fileFolders).values({ name: 'Папка Б' }).returning(),
        );
        await expect(
          inA((tx) =>
            tx.insert(fileFolders).values({ name: 'Внутрь чужой', parentId: foreign!.id }),
          ),
        ).rejects.toThrow(pgError('23503', 'file_folders_parent_fk'));
        await expect(
          inA((tx) =>
            tx
              .update(fileFolders)
              .set({ parentId: mine!.id, updatedBy: a.ownerUserId })
              .where(eq(fileFolders.id, mine!.id)),
          ),
        ).rejects.toThrow(pgError('23514', 'file_folders_parent_check'));
        await expect(
          inA((tx) => tx.insert(fileFolders).values({ name: 'Значок', icon: 'rocket' })),
        ).rejects.toThrow(pgError('23514', 'file_folders_icon_check'));
        const [parent] = await inA((tx) =>
          tx.insert(fileFolders).values({ name: 'Документы 2026', icon: 'star' }).returning(),
        );
        const [moved] = await inA((tx) =>
          tx
            .update(fileFolders)
            .set({ parentId: parent!.id, icon: 'key', updatedBy: a.ownerUserId, version: 2 })
            .where(eq(fileFolders.id, mine!.id))
            .returning(),
        );
        expect(moved).toMatchObject({ parentId: parent!.id, icon: 'key', version: 2 });
        // Папку с подпапками напрямую не удалить: подпапки сначала переносит API (на уровень выше).
        await expect(
          inA((tx) => tx.delete(fileFolders).where(eq(fileFolders.id, parent!.id))),
        ).rejects.toThrow(pgError('23503', 'file_folders_parent_fk'));
      });
    });

    it('«Витрина данных»: ключи хранилища и отпечатки адресов закрыты, жалобы не видны', async () => {
      const [r] = await db.admin.db.execute<Record<string, boolean>>(sql`
      select
        has_column_privilege('buhuchet_dm_org', 'public.employees', 'photo_key', 'SELECT') as photo,
        has_column_privilege('buhuchet_dm_org', 'public.org_site_photos', 'storage_key', 'SELECT') as site_photo,
        has_column_privilege('buhuchet_dm_org', 'public.site_appeals', 'ip_hash', 'SELECT') as ip,
        has_table_privilege('buhuchet_dm_admin', 'public.site_complaints', 'SELECT') as complaints,
        has_column_privilege('buhuchet_dm_org', 'public.file_folders', 'parent_id', 'SELECT') as parent`);
      expect(r).toEqual({
        photo: false,
        site_photo: false,
        ip: false,
        complaints: false,
        parent: true,
      });
    });
  },
);
