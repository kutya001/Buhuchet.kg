import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrgContext } from './context';
import { lawActs, lawLinks, organizations, orgReportTypes, users } from './schema';
import { copyRoyToRoyq, lawLinkRows, seedLawLinks } from './seed/law-links';
import { seedPlatformReference } from './seed/platform';
import { seedPlatformDicts } from './seed/platform-dicts';
import { readSpecJson } from './spec-data';
import {
  createTestDatabase,
  createTestDatabaseAt,
  databaseAvailable,
  type TestDatabase,
} from './testing';

/*
 * Ссылки на закон и «Акты и редакции» (план разработки 01.12.2026, этап 0, П2–П3, П5; прототип v181;
 * docs/decisions.md п. О-79): наполнение из refDB.json, только чтение для организаций, проверки адреса в
 * базе, квартальное роялти организациям с роялти.
 */

const ORG_A = '1a3e5f70-0000-4000-8000-00000000000a';
const ORG_B = '1a3e5f70-0000-4000-8000-00000000000b';

const permissionDenied = expect.objectContaining({
  cause: expect.objectContaining({ code: '42501' }),
});
const violates = (constraint: string) =>
  expect.objectContaining({ cause: expect.objectContaining({ constraint_name: constraint }) });

type Ref = Record<string, unknown> & { taxes: { code: string; law?: unknown[] }[] };

describe.skipIf(!databaseAvailable())('Ссылки на закон: наполнение и права', () => {
  let db: TestDatabase;
  let refDB: Ref;
  const links = (code: string) =>
    db.admin.db
      .select()
      .from(lawLinks)
      .where(and(eq(lawLinks.dict, 'taxes'), eq(lawLinks.recordCode, code)))
      .orderBy(lawLinks.ord);

  beforeAll(async () => {
    db = await createTestDatabase();
    refDB = await readSpecJson<Ref>('data/refDB.json');
    await seedPlatformDicts(db.admin.db, refDB, { update: false });
    await seedPlatformReference(db.admin.db, refDB, 'test', { update: false });
    await db.admin.db.insert(organizations).values([
      { id: ORG_A, slug: 'law-a', name: 'Организация А' },
      { id: ORG_B, slug: 'law-b', name: 'Организация Б' },
    ]);
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('первое наполнение: 18 актов и 422 ссылки у 232 записей пяти справочников', async () => {
    const want = lawLinkRows(refDB);
    expect(want.acts).toHaveLength(18);
    expect(want.records.flatMap((r) => r.links)).toHaveLength(422);
    const report = await seedLawLinks(db.admin.db, refDB, { update: false });
    expect(report.acts).toEqual({ inserted: 18, updated: 0, unchanged: 0 });
    expect(report.links.inserted).toBe(232);
    const [n] = await db.admin.db.select({ n: sql<number>`count(*)::int` }).from(lawLinks);
    expect(n!.n).toBe(422);
    const dicts = await db.admin.db
      .select({ dict: lawLinks.dict, n: sql<number>`count(*)::int` })
      .from(lawLinks)
      .groupBy(lawLinks.dict);
    expect(Object.fromEntries(dicts.map((d) => [d.dict, d.n]))).toEqual({
      taxes: 39,
      en_rates: 21,
      report_types: 279,
      regimes: 12,
      benefits: 71,
    });
  });

  it('у «НАЛ-01» — ст. 197 и ст. 200–203 Налогового кодекса, обе «откроется: глава 25 / 26»', async () => {
    expect(
      (await links('НАЛ-01')).map((l) => ({
        act: l.actKey,
        place: l.place,
        edition: l.edition,
        exact: l.exact,
        opensAt: l.opensAt,
        url: l.url,
      })),
    ).toEqual([
      {
        act: 'nk',
        place: 'ст. 197',
        edition: '2026-08-06',
        exact: false,
        opensAt: 'глава 25',
        url: 'https://cbd.minjust.gov.kg/3-39/edition/57656/ru?anchor=g25',
      },
      {
        act: 'nk',
        place: 'ст. 200–203',
        edition: '2026-08-06',
        exact: false,
        opensAt: 'глава 26',
        url: 'https://cbd.minjust.gov.kg/3-39/edition/57656/ru?anchor=g26',
      },
    ]);
    const [nk] = await db.admin.db.select().from(lawActs).where(eq(lawActs.key, 'nk'));
    expect(nk).toMatchObject({
      shortName: 'Налоговый кодекс',
      edition: '2026-08-06',
      editionLaw: 'Закон КР от 6 августа 2026 года № 145',
      url: 'https://cbd.minjust.gov.kg/3-39/edition/57656/ru',
    });
    // Без адреса — Договор о ЕАЭС и решение местного кенеша: «адрес уточняется».
    const noUrl = await db.admin.db
      .select({ key: lawActs.key })
      .from(lawActs)
      .where(sql`${lawActs.url} is null`);
    expect(noUrl.map((a) => a.key).sort()).toEqual(['eaeu', 'local']);
  });

  it('повторное наполнение ничего не дублирует; с --update без изменений — тоже', async () => {
    const again = await seedLawLinks(db.admin.db, refDB, { update: false });
    expect(again.acts.inserted).toBe(0);
    expect(again.links).toEqual({ inserted: 0, updated: 0, unchanged: 232 });
    const update = await seedLawLinks(db.admin.db, refDB, { update: true });
    expect(update.acts).toEqual({ inserted: 0, updated: 0, unchanged: 18 });
    expect(update.links).toEqual({ inserted: 0, updated: 0, unchanged: 232 });
    const [n] = await db.admin.db.select({ n: sql<number>`count(*)::int` }).from(lawLinks);
    expect(n!.n).toBe(422);
  });

  it('с --update изменённые ссылки записи заменяются, а поправленные в Админке — нет', async () => {
    const changed = structuredClone(refDB);
    const tax = (code: string) => changed.taxes.find((t) => t.code === code)!;
    (tax('НАЛ-01').law as { ref: string }[])[0]!.ref = 'ст. 198';
    (tax('НАЛ-02').law as { ref: string }[])[0]!.ref = 'ст. 999';
    // НАЛ-02 поправлен в Админке: ссылки записи наполнение не трогает.
    const [admin] = await db.admin.db
      .insert(users)
      .values({ login: 'law-admin', passwordHash: 'x', isPlatformAdmin: true })
      .returning({ id: users.id });
    const before02 = await links('НАЛ-02');
    await db.admin.db
      .update(lawLinks)
      .set({ updatedBy: admin!.id })
      .where(
        and(eq(lawLinks.dict, 'taxes'), eq(lawLinks.recordCode, 'НАЛ-02'), eq(lawLinks.ord, 1)),
      );
    const report = await seedLawLinks(db.admin.db, changed, { update: true });
    expect(report.links.updated).toBe(1);
    expect((await links('НАЛ-01')).map((l) => l.place)).toEqual(['ст. 198', 'ст. 200–203']);
    expect((await links('НАЛ-02')).map((l) => l.place)).toEqual(before02.map((l) => l.place));
    // Без --update изменения refDB не применяются.
    (tax('НАЛ-01').law as { ref: string }[])[0]!.ref = 'ст. 197';
    await seedLawLinks(db.admin.db, changed, { update: false });
    expect((await links('НАЛ-01'))[0]!.place).toBe('ст. 198');
    await seedLawLinks(db.admin.db, changed, { update: true });
    expect((await links('НАЛ-01'))[0]!.place).toBe('ст. 197');
  });

  it('ссылка на неизвестный акт и адрес не https останавливают наполнение до записи', () => {
    const bad = structuredClone(refDB);
    (bad.taxes[0]!.law as { act: string }[])[0]!.act = 'nope';
    expect(() => lawLinkRows(bad)).toThrow(/акта «nope» нет/);
    const http = structuredClone(refDB);
    (http.taxes[0]!.law as { url: string }[])[0]!.url = 'http://cbd.minjust.gov.kg/3-39';
    expect(() => lawLinkRows(http)).toThrow();
  });

  it('организация видит акты и ссылки, но не меняет их', async () => {
    await withOrgContext(db.app.db, { orgId: ORG_A }, async (tx) => {
      const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(lawLinks);
      expect(n!.n).toBe(422);
    });
    const attempts = [
      (tx: Parameters<Parameters<typeof withOrgContext>[2]>[0]) =>
        tx.update(lawActs).set({ note: 'x' }).where(eq(lawActs.key, 'nk')),
      (tx: Parameters<Parameters<typeof withOrgContext>[2]>[0]) =>
        tx.update(lawLinks).set({ place: 'ст. 1' }).where(eq(lawLinks.recordCode, 'НАЛ-01')),
      (tx: Parameters<Parameters<typeof withOrgContext>[2]>[0]) =>
        tx.delete(lawLinks).where(eq(lawLinks.recordCode, 'НАЛ-01')),
      (tx: Parameters<Parameters<typeof withOrgContext>[2]>[0]) =>
        tx.insert(lawActs).values({ key: 'mine', name: 'Мой', shortName: 'Мой', sortOrder: 99 }),
      (tx: Parameters<Parameters<typeof withOrgContext>[2]>[0]) =>
        tx.insert(lawLinks).values({
          dict: 'taxes',
          recordCode: 'НАЛ-01',
          ord: 9,
          actKey: 'nk',
          place: 'ст. 1',
        }),
    ];
    for (const run of attempts)
      await expect(withOrgContext(db.app.db, { orgId: ORG_A }, run)).rejects.toEqual(
        permissionDenied,
      );
    expect((await links('НАЛ-01')).map((l) => l.place)).toEqual(['ст. 197', 'ст. 200–203']);
  });

  it('база принимает только адрес https: http:// и javascript: — отказ', async () => {
    for (const url of ['http://cbd.minjust.gov.kg/3-39', 'javascript:alert(1)', 'https://a b']) {
      await expect(
        db.admin.db
          .insert(lawActs)
          .values({ key: 'bad', name: 'Акт', shortName: 'Акт', url, sortOrder: 99 }),
      ).rejects.toEqual(violates('law_acts_url_check'));
      await expect(
        db.admin.db.insert(lawLinks).values({
          dict: 'taxes',
          recordCode: 'НАЛ-01',
          ord: 50,
          actKey: 'nk',
          place: 'ст. 1',
          url,
        }),
      ).rejects.toEqual(violates('law_links_url_check'));
    }
    await expect(
      db.admin.db
        .insert(lawActs)
        .values({ key: 'н-1', name: 'Акт', shortName: 'Акт', sortOrder: 99 }),
    ).rejects.toEqual(violates('law_acts_key_check'));
    await expect(
      db.admin.db
        .insert(lawLinks)
        .values({ dict: 'taxes', recordCode: 'НАЛ-01', ord: 51, actKey: 'nk', place: ' ' }),
    ).rejects.toEqual(violates('law_links_place_check'));
  });

  it('квартальное роялти: организации с роялти — с теми же настройками; без роялти и повтор — ничего', async () => {
    await db.admin.db.insert(orgReportTypes).values([
      {
        orgId: ORG_A,
        reportTypeCode: 'roy',
        enabled: true,
        remindDays: [10, 2],
        needFile: true,
        needReceipt: true,
      },
      { orgId: ORG_B, reportTypeCode: 'nds', enabled: true, remindDays: [7, 3] },
    ]);
    expect(await copyRoyToRoyq(db.admin.db)).toBe(1);
    const rows = await db.admin.db.select().from(orgReportTypes);
    expect(rows.filter((r) => r.reportTypeCode === 'royq')).toEqual([
      expect.objectContaining({
        orgId: ORG_A,
        enabled: true,
        remindDays: [10, 2],
        needFile: true,
        needReceipt: true,
      }),
    ]);
    // Повтор ничего не добавляет и не меняет: организация могла отключить квартальный вид.
    await db.admin.db
      .update(orgReportTypes)
      .set({ enabled: false })
      .where(and(eq(orgReportTypes.orgId, ORG_A), eq(orgReportTypes.reportTypeCode, 'royq')));
    expect(await copyRoyToRoyq(db.admin.db)).toBe(0);
    const after = await db.admin.db.select().from(orgReportTypes);
    expect(after.find((r) => r.orgId === ORG_A && r.reportTypeCode === 'royq')!.enabled).toBe(
      false,
    );
    expect(after.filter((r) => r.orgId === ORG_B).map((r) => r.reportTypeCode)).toEqual(['nds']);
  });
});

describe.skipIf(!databaseAvailable())(
  'Миграция 0183 на базе, где вид royq уже есть (стенд)',
  () => {
    let db: Awaited<ReturnType<typeof createTestDatabaseAt>>;

    beforeAll(async () => {
      db = await createTestDatabaseAt('0182_request_shots_platform_key');
      const refDB = await readSpecJson<Ref>('data/refDB.json');
      // Справочники на схеме 0182: наполнение видов отчётов без ссылок на закон (их таблиц ещё нет).
      await seedPlatformDicts(db.admin.db, refDB, { update: false });
      await db.admin.db.execute(sql`
      insert into organizations (id, slug, name) values
        (${ORG_A}::uuid, 'law-mig-a', 'А'), (${ORG_B}::uuid, 'law-mig-b', 'Б')`);
      await db.admin.db.execute(sql`
      insert into org_report_types (org_id, report_type_code, enabled, remind_days, need_file) values
        (${ORG_A}::uuid, 'roy', true, '{5}', true),
        (${ORG_B}::uuid, 'roy', false, '{5}', false)`);
      await db.migrateRest();
    });

    afterAll(async () => {
      await db?.drop();
    });

    it('квартальное роялти подключено той организации, у которой роялти включено', async () => {
      const rows = (await db.admin.db.execute(sql`
      select org_id::text, enabled, remind_days, need_file from org_report_types
      where report_type_code = 'royq' order by org_id`)) as unknown as {
        org_id: string;
        enabled: boolean;
        remind_days: number[];
        need_file: boolean;
      }[];
      expect(rows).toEqual([{ org_id: ORG_A, enabled: true, remind_days: [5], need_file: true }]);
    });
  },
);
