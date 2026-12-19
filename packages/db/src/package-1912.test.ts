import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withUserContext } from './auth/auth';
import type { Tx } from './client';
import { withOrgContext } from './context';
import { createOrganization, type CreatedOrganization } from './organizations';
import {
  assignments,
  banks,
  bikCodes,
  contractors,
  fileFolders,
  files,
  orgAccounts,
  reports,
  reportTypes,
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
 * Доработки 19.12.2026, этап 0 — миграция 0203: свои папки файлов (П9: изоляция организаций, папка того же
 * организации, удаление папки возвращает файлы в основную), терпимые функции Админки (П2: код прежнего
 * выпуска не обнуляет новых столбцов справочника), запись «БИК банков» только администратором (П5), период
 * «По сроку в днях» у назначения и отчёта (П6).
 */

/** Отказ базы с кодом ошибки (42501 — права и политика, 23503 — ключ, 23505 — уникальность, 23514 — CHECK). */
const pgError = (code: string, constraint?: string) =>
  expect.objectContaining({
    cause: expect.objectContaining(constraint ? { code, constraint_name: constraint } : { code }),
  });

describe.skipIf(!databaseAvailable())('Миграция 0203: основа доработок 19.12.2026', () => {
  let db: TestDatabase;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  let adminId = '';
  let cpA = '';
  const inA = <T>(fn: (tx: Tx) => Promise<T>) =>
    withOrgContext(db.app.db, { orgId: a.orgId, userId: a.ownerUserId }, fn);
  const inB = <T>(fn: (tx: Tx) => Promise<T>) =>
    withOrgContext(db.app.db, { orgId: b.orgId, userId: b.ownerUserId }, fn);
  const asAdmin = <T>(fn: (tx: Tx) => Promise<T>) => withUserContext(db.app.db, adminId, fn);
  const asPlain = <T>(fn: (tx: Tx) => Promise<T>) => withUserContext(db.app.db, a.ownerUserId, fn);
  const call = async (tx: Tx, query: ReturnType<typeof sql>) => {
    const [row] = await tx.execute<{ v: number | null }>(query);
    return row?.v ?? null;
  };
  /** Начатая загрузка файла организации А (как `startUpload`: строка `pending` от вошедшего). */
  const fileOfA = async () => {
    const id = randomUUID();
    await inA((tx) =>
      tx.insert(files).values({
        id,
        orgId: a.orgId,
        sourceKind: 'manual',
        name: `Акт-${id.slice(0, 4)}.pdf`,
        contentType: 'application/pdf',
        sizeBytes: 100,
        storageKey: `org/${a.orgId}/files/${id}`,
      }),
    );
    return id;
  };
  const folderOf = async (id: string) => {
    const [row] = await db.admin.db
      .select({ folder: files.folderId })
      .from(files)
      .where(eq(files.id, id));
    return row?.folder;
  };

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedAccessReference(db.admin.db);
    await seedAllPlatformDictionaries(db.admin.db);
    const owner = (login: string) => ({ fullName: 'Владелец', login, passwordHash: 'x' });
    a = await createOrganization(db.app.db, {
      name: 'Организация А',
      inn: '01912201910461',
      slug: 'pkg1912-a',
      owner: owner('pkg1912-owner-a'),
    });
    b = await createOrganization(db.app.db, {
      name: 'Организация Б',
      inn: '02912201910462',
      slug: 'pkg1912-b',
      owner: owner('pkg1912-owner-b'),
    });
    const [admin] = await db.admin.db
      .insert(users)
      .values({ login: 'pkg1912-adm', passwordHash: 'x', isPlatformAdmin: true })
      .returning({ id: users.id });
    adminId = admin!.id;
    const [cp] = await db.admin.db
      .insert(contractors)
      .values({
        orgId: a.orgId,
        name: 'ИП Патентов',
        inn: '21912201910463',
        phone: '+996555100111',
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

  describe('П9: свои папки файлов', () => {
    it('чужая организация не видит, не создаёт и не меняет папки; без контекста не видно ничего', async () => {
      const [mine] = await inA((tx) =>
        tx.insert(fileFolders).values({ name: 'Акты сверки' }).returning(),
      );
      expect(mine).toMatchObject({ orgId: a.orgId, createdBy: a.ownerUserId, version: 1 });
      await inB((tx) => tx.insert(fileFolders).values({ name: 'Акты сверки' }));
      expect(
        await inA((tx) => tx.select().from(fileFolders).where(eq(fileFolders.name, 'Акты сверки'))),
      ).toEqual([expect.objectContaining({ id: mine!.id })]);
      expect(
        await inB((tx) => tx.select().from(fileFolders).where(eq(fileFolders.id, mine!.id))),
      ).toEqual([]);
      await expect(
        inB((tx) => tx.insert(fileFolders).values({ orgId: a.orgId, name: 'Чужая' })),
      ).rejects.toThrow(pgError('42501'));
      const changed = await inB((tx) =>
        tx
          .update(fileFolders)
          .set({ name: 'Взлом' })
          .where(eq(fileFolders.id, mine!.id))
          .returning(),
      );
      expect(changed).toEqual([]);
      const removed = await inB((tx) =>
        tx.delete(fileFolders).where(eq(fileFolders.id, mine!.id)).returning(),
      );
      expect(removed).toEqual([]);
      const anon = await db.app.db.transaction((tx) => tx.select().from(fileFolders));
      expect(anon).toEqual([]);
    });

    it('имя — без повторов внутри организации без учёта регистра, без пробелов по краям, до 60 знаков', async () => {
      await inA((tx) => tx.insert(fileFolders).values({ name: 'Договоры' }));
      await expect(
        inA((tx) => tx.insert(fileFolders).values({ name: 'ДОГОВОРЫ' })),
      ).rejects.toThrow(pgError('23505', 'file_folders_name_key'));
      await expect(inA((tx) => tx.insert(fileFolders).values({ name: ' Счета' }))).rejects.toThrow(
        pgError('23514', 'file_folders_name_check'),
      );
      await expect(inA((tx) => tx.insert(fileFolders).values({ name: '' }))).rejects.toThrow(
        pgError('23514', 'file_folders_name_check'),
      );
      await expect(
        inA((tx) => tx.insert(fileFolders).values({ name: 'я'.repeat(61) })),
      ).rejects.toThrow(pgError('23514', 'file_folders_name_check'));
      await inA((tx) => tx.insert(fileFolders).values({ name: 'я'.repeat(60) }));
    });

    it('папку заводят и правят только от своего имени; правится только название', async () => {
      // Второй пользователь той же организации: автор папки — только тот, кто её заводит.
      const [other] = await db.admin.db
        .insert(users)
        .values({ login: 'pkg1912-other-a', passwordHash: 'x', orgId: a.orgId })
        .returning({ id: users.id });
      await expect(
        inA((tx) => tx.insert(fileFolders).values({ name: 'Не моя', createdBy: other!.id })),
      ).rejects.toThrow(pgError('42501'));
      const [folder] = await inA((tx) =>
        tx.insert(fileFolders).values({ name: 'Своя папка' }).returning(),
      );
      await expect(
        inA((tx) =>
          tx
            .update(fileFolders)
            .set({ name: 'Чужое имя', updatedBy: other!.id })
            .where(eq(fileFolders.id, folder!.id)),
        ),
      ).rejects.toThrow(pgError('42501'));
      // Автора, организацию и момент создания не переносят: правка этих столбцов роли приложения не дана.
      await expect(
        inA((tx) =>
          tx
            .update(fileFolders)
            .set({ createdBy: other!.id, updatedBy: a.ownerUserId })
            .where(eq(fileFolders.id, folder!.id)),
        ),
      ).rejects.toThrow(pgError('42501'));
      const [renamed] = await inA((tx) =>
        tx
          .update(fileFolders)
          .set({ name: 'Своя папка 2', updatedBy: a.ownerUserId, version: 2 })
          .where(eq(fileFolders.id, folder!.id))
          .returning(),
      );
      expect(renamed).toMatchObject({ name: 'Своя папка 2', createdBy: a.ownerUserId, version: 2 });
    });

    it('файл кладётся только в папку своей организации; удаление папки возвращает файл в основную', async () => {
      const [folder] = await inA((tx) =>
        tx.insert(fileFolders).values({ name: 'Переместить' }).returning({ id: fileFolders.id }),
      );
      const [foreign] = await inB((tx) =>
        tx.insert(fileFolders).values({ name: 'Папка Б' }).returning({ id: fileFolders.id }),
      );
      const fileId = await fileOfA();
      expect(await folderOf(fileId)).toBeNull();
      await inA((tx) => tx.update(files).set({ folderId: folder!.id }).where(eq(files.id, fileId)));
      expect(await folderOf(fileId)).toBe(folder!.id);
      // Папка другой организации: составной ключ (folder_id, org_id).
      await expect(
        inA((tx) => tx.update(files).set({ folderId: foreign!.id }).where(eq(files.id, fileId))),
      ).rejects.toThrow(pgError('23503', 'files_folder_fk'));
      // Чужая организация файл не переносит.
      const moved = await inB((tx) =>
        tx.update(files).set({ folderId: null }).where(eq(files.id, fileId)).returning(),
      );
      expect(moved).toEqual([]);
      expect(await folderOf(fileId)).toBe(folder!.id);
      await inA((tx) => tx.delete(fileFolders).where(eq(fileFolders.id, folder!.id)));
      const [after] = await db.admin.db.select().from(files).where(eq(files.id, fileId));
      expect(after).toMatchObject({ folderId: null, state: 'pending', name: expect.any(String) });
    });
  });

  describe('П2: функции Админки пишут только присланные поля', () => {
    it('правка вида без новых столбцов (код прежнего выпуска) не обнуляет их', async () => {
      await db.admin.db
        .update(reportTypes)
        .set({ perDays: true })
        .where(eq(reportTypes.code, 'soc'));
      const [before] = await db.admin.db
        .select()
        .from(reportTypes)
        .where(eq(reportTypes.code, 'soc'));
      expect(before).toMatchObject({ byPlace: 'yes', perDays: true });
      const v = await asAdmin((tx) =>
        call(
          tx,
          sql`select app.admin_dict_update('types', 'soc', ${JSON.stringify({ name: 'Отчёт в Соцфонд (правка)' })}::jsonb, ${before!.version}) as v`,
        ),
      );
      expect(v).toBe(before!.version + 1);
      const [after] = await db.admin.db
        .select()
        .from(reportTypes)
        .where(eq(reportTypes.code, 'soc'));
      expect(after).toMatchObject({
        name: 'Отчёт в Соцфонд (правка)',
        byPlace: 'yes',
        perDays: true,
        period: before!.period,
        act: before!.act,
        updatedBy: adminId,
      });
    });

    it('новый вид без «По месту учёта» и «По сроку в днях» (код прошлого выпуска, ночная «Проверка отката») сохраняется', async () => {
      const v = await asAdmin((tx) =>
        call(
          tx,
          sql`select app.admin_dict_insert('types', 'soc-0203', (select to_jsonb(r) - 'by_place' - 'per_days' from report_types r where r.code = 'soc')) as v`,
        ),
      );
      expect(v).toBe(1);
      const [row] = await db.admin.db
        .select()
        .from(reportTypes)
        .where(eq(reportTypes.code, 'soc-0203'));
      expect(row).toMatchObject({ byPlace: '', perDays: false, createdBy: adminId });
    });

    it('новое значение без новых столбцов берёт значения по умолчанию; присланный null пишется', async () => {
      const v = await asAdmin((tx) =>
        call(
          tx,
          sql`select app.admin_dict_insert('banks', 'БНК-Т1', ${JSON.stringify({ name: 'Тест-банк 0203', kind: 'bank' })}::jsonb) as v`,
        ),
      );
      expect(v).toBe(1);
      const [row] = await db.admin.db.select().from(banks).where(eq(banks.code, 'БНК-Т1'));
      expect(row).toMatchObject({
        name: 'Тест-банк 0203',
        kind: 'bank',
        byPhone: false,
        note: '',
        bikCode: null,
        active: true,
      });
      const v2 = await asAdmin((tx) =>
        call(
          tx,
          sql`select app.admin_dict_update('banks', 'БНК-Т1', ${JSON.stringify({ bik_code: '987', note: 'Пояснение' })}::jsonb, 1) as v`,
        ),
      );
      expect(v2).toBe(2);
      const v3 = await asAdmin((tx) =>
        call(
          tx,
          sql`select app.admin_dict_update('banks', 'БНК-Т1', ${JSON.stringify({ bik_code: null })}::jsonb, 2) as v`,
        ),
      );
      expect(v3).toBe(3);
      const [last] = await db.admin.db.select().from(banks).where(eq(banks.code, 'БНК-Т1'));
      expect(last).toMatchObject({ name: 'Тест-банк 0203', note: 'Пояснение', bikCode: null });
      // Не администратор и устаревшая версия — пусто, как раньше.
      expect(
        await asPlain((tx) =>
          call(tx, sql`select app.admin_dict_update('banks', 'БНК-Т1', '{}'::jsonb, 3) as v`),
        ),
      ).toBeNull();
      expect(
        await asAdmin((tx) =>
          call(tx, sql`select app.admin_dict_update('banks', 'БНК-Т1', '{}'::jsonb, 1) as v`),
        ),
      ).toBeNull();
    });
  });

  describe('П5: запись «БИК банков»', () => {
    it('добавить, изменить и закрыть — только администратор платформы и по версии', async () => {
      const save = (tx: Tx, bik: string, row: object, version: number | null) =>
        call(
          tx,
          sql`select app.admin_bik_save(${bik}, ${JSON.stringify(row)}::jsonb, ${version}::integer) as v`,
        );
      expect(
        await asPlain((tx) => save(tx, '990001', { kind: 'Банк', name: 'Чужой' }, null)),
      ).toBeNull();
      expect(
        await asAdmin((tx) =>
          save(
            tx,
            '990001',
            { kind: 'Банк', name: 'ОАО «Тест»', address: 'Бишкек', status: 'Активный' },
            null,
          ),
        ),
      ).toBe(1);
      await expect(
        asAdmin((tx) => save(tx, '990001', { kind: 'Банк', name: 'Повтор' }, null)),
      ).rejects.toThrow(pgError('23505'));
      await expect(
        asAdmin((tx) => save(tx, '990002', { kind: 'Касса', name: 'Не тот вид' }, null)),
      ).rejects.toThrow(pgError('23514', 'bik_codes_kind_check'));
      // «Закрыть БИК»: только статус и преемник — остальные поля не меняются.
      expect(
        await asAdmin((tx) => save(tx, '990001', { status: 'Закрыт', successor: '109001' }, 1)),
      ).toBe(2);
      expect(await asAdmin((tx) => save(tx, '990001', { status: 'Активный' }, 1))).toBeNull();
      const [row] = await db.admin.db.select().from(bikCodes).where(eq(bikCodes.bik, '990001'));
      expect(row).toMatchObject({
        name: 'ОАО «Тест»',
        address: 'Бишкек',
        status: 'Закрыт',
        successor: '109001',
        createdBy: adminId,
        updatedBy: adminId,
        version: 2,
      });
      // Роль приложения справочник только читает.
      await expect(
        asAdmin((tx) =>
          tx.update(bikCodes).set({ name: 'Взлом' }).where(eq(bikCodes.bik, '990001')),
        ),
      ).rejects.toThrow(pgError('42501'));
    });

    it('этап 1 (миграция 0204): счета с этим БИК и откат загрузки — только администратору платформы', async () => {
      const [bank] = await db.admin.db.select({ code: banks.code }).from(banks).limit(1);
      await db.admin.db
        .insert(bikCodes)
        .values({ bik: '990101', kind: 'Банк', name: 'ОАО «Откат»' });
      // Счета двух организаций с одним БИК: администратор видит только число.
      for (const org of [a.orgId, b.orgId]) {
        await db.admin.db.insert(orgAccounts).values({
          orgId: org,
          kind: 'acc',
          bankCode: bank!.code,
          accountNo: `1240000000${org.slice(0, 4)}`,
          bik: '990101',
        });
      }
      const counts = (tx: Tx, bik: string | null) =>
        tx.execute<{ bik: string; n: number }>(
          sql`select bik, n from app.admin_bik_used_counts(${bik}::text)`,
        );
      expect([...(await asAdmin((tx) => counts(tx, '990101')))]).toEqual([{ bik: '990101', n: 2 }]);
      expect(
        [...(await asAdmin((tx) => counts(tx, null)))].find((r) => r.bik === '990101'),
      ).toEqual({ bik: '990101', n: 2 });
      // Не администратору — пусто, в том числе из контекста организации.
      expect([...(await asPlain((tx) => counts(tx, '990101')))]).toEqual([]);
      expect([...(await inA((tx) => counts(tx, null)))]).toEqual([]);
      // Убрать БИК — только администратор и только по версии.
      const del = (tx: Tx, version: number) =>
        tx
          .execute<{ v: boolean | null }>(
            sql`select app.admin_bik_delete(${'990101'}, ${version}::integer) as v`,
          )
          .then((r) => r[0]?.v ?? null);
      expect(await asPlain((tx) => del(tx, 1))).toBeNull();
      expect(await inA((tx) => del(tx, 1))).toBeNull();
      expect(await asAdmin((tx) => del(tx, 2))).toBe(false);
      expect(
        await db.admin.db.select().from(bikCodes).where(eq(bikCodes.bik, '990101')),
      ).toHaveLength(1);
      expect(await asAdmin((tx) => del(tx, 1))).toBe(true);
      expect(await db.admin.db.select().from(bikCodes).where(eq(bikCodes.bik, '990101'))).toEqual(
        [],
      );
    });
  });

  describe('П6: период «По сроку в днях»', () => {
    const report = (patch: Partial<typeof reports.$inferInsert>) =>
      db.admin.db.insert(reports).values({
        orgId: a.orgId,
        contractorId: cpA,
        reportTypeCode: 'pat',
        period: 'M',
        periodStart: '2026-12-01',
        act: 'pay',
        dueBase: '2026-12-19',
        dueDate: '2026-12-19',
        ...patch,
      });

    it('признак «По сроку в днях» наполнение пишет только видам с perDays в refDB.json (патент, полис ИП)', async () => {
      // Прототип v211: perDays у «Патента» и «Полиса ИП»; у остальных видов — выключен (по умолчанию).
      const on = await db.admin.db
        .select({ code: reportTypes.code })
        .from(reportTypes)
        .where(and(eq(reportTypes.perDays, true), sql`${reportTypes.code} <> 'soc'`))
        .orderBy(reportTypes.code);
      expect(on.map((r) => r.code)).toEqual(['pat', 'socip']);
    });

    it('назначение: срок в днях 1–365 только при периоде D, без числа и месяца срока', async () => {
      const assign = (patch: Partial<typeof assignments.$inferInsert>) =>
        db.admin.db.insert(assignments).values({
          orgId: a.orgId,
          contractorId: cpA,
          reportTypeCode: 'pat',
          fromMonth: '2026-12-01',
          ...patch,
        });
      await expect(assign({ ownPeriod: 'D' as never })).rejects.toThrow(
        pgError('23514', 'assignments_own_check'),
      );
      await expect(
        assign({ ownPeriod: 'M', ownDay: 20, ownMonth: 1, ownDays: 30 }),
      ).rejects.toThrow(pgError('23514', 'assignments_own_check'));
      await expect(assign({ ownPeriod: 'D' as never, ownDays: 366 })).rejects.toThrow(
        pgError('23514', 'assignments_own_check'),
      );
      await expect(assign({ ownPeriod: 'D' as never, ownDays: 30, ownDay: 5 })).rejects.toThrow(
        pgError('23514', 'assignments_own_check'),
      );
      await assign({ ownPeriod: 'D' as never, ownDays: 30 });
    });

    it('строка D: «Действует с» — любой день, срок в днях обязателен; у календарных — первое число и без срока', async () => {
      await report({ period: 'D' as never, periodStart: '2026-12-19', termDays: 30 });
      await expect(report({ period: 'D' as never, periodStart: '2026-12-20' })).rejects.toThrow(
        pgError('23514', 'reports_term_check'),
      );
      await expect(
        report({ period: 'D' as never, periodStart: '2026-12-21', termDays: 0 }),
      ).rejects.toThrow(pgError('23514', 'reports_term_check'));
      await expect(report({ periodStart: '2026-12-01', termDays: 30 })).rejects.toThrow(
        pgError('23514', 'reports_term_check'),
      );
      await expect(report({ periodStart: '2026-12-15' })).rejects.toThrow(
        pgError('23514', 'reports_period_start_check'),
      );
      await expect(report({ period: 'W' as never, periodStart: '2026-11-01' })).rejects.toThrow(
        pgError('23514', 'reports_period_check'),
      );
    });
  });
});
