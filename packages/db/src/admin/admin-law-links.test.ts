import { and, eq, sql } from 'drizzle-orm';
import type { LawLinkValue } from '@buhuchet/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  adminLawActDelete,
  adminLawActMove,
  adminLawActs,
  adminLawActSave,
  recordLawLinks,
  recordLawLinksSave,
} from './admin-law-links';
import { LAW_SECTION_WRITERS } from './admin-law-links-io';
import { withUserContext } from '../auth/auth';
import type { Tx } from '../client';
import { lawActs, lawLinks, organizations, platformAuditLog, users } from '../schema';
import { seedLawLinks } from '../seed/law-links';
import { seedPlatformReference } from '../seed/platform';
import { seedPlatformDicts } from '../seed/platform-dicts';
import { readSpecJson } from '../spec-data';
import { createTestDatabase, databaseAvailable, type TestDatabase } from '../testing';

/*
 * Админка → «Акты и редакции» и окно «Ссылки на закон» (план разработки 01.12.2026, этап 1, П6–П9;
 * docs/decisions.md п. О-80): пишут только функции `app.admin_law_*` и только администратору платформы;
 * версии записей и набора ссылок, перевод на новую редакцию, удаление акта со ссылками, история,
 * наполнение с --update не затирает правки Админки.
 */

const ORG = '1a3e5f70-0000-4000-8000-0000000000c1';
const RLO = String.fromCharCode(0x202e);
const permissionDenied = expect.objectContaining({
  cause: expect.objectContaining({ code: '42501' }),
});
const checkFailed = expect.objectContaining({
  cause: expect.objectContaining({ code: '23514' }),
});

type Ref = Record<string, unknown> & {
  taxes: { code: string; law?: { act: string; ref: string }[] }[];
  lawActs: { key: string }[];
};

describe.skipIf(!databaseAvailable())('Ссылки на закон в Админке: функции записи и правила', () => {
  let db: TestDatabase;
  let refDB: Ref;
  let adminId: string;
  let plainId: string;
  const asAdmin = <T>(fn: (tx: Tx) => Promise<T>) => withUserContext(db.app.db, adminId, fn);
  const asPlain = <T>(fn: (tx: Tx) => Promise<T>) => withUserContext(db.app.db, plainId, fn);
  const history = (entityId: string) =>
    db.admin.db
      .select()
      .from(platformAuditLog)
      .where(eq(platformAuditLog.entityId, entityId))
      .orderBy(platformAuditLog.id);
  const link = (over: Partial<LawLinkValue> = {}): LawLinkValue => ({
    act: 'nk',
    place: 'ст. 1',
    edition: null,
    url: null,
    exact: true,
    opensAt: '',
    verify: false,
    ...over,
  });
  /** Первый вид отчёта со ссылками. */
  const typeCode = async () => {
    const [r] = await db.admin.db
      .select({ code: lawLinks.recordCode })
      .from(lawLinks)
      .where(eq(lawLinks.dict, 'report_types'))
      .orderBy(lawLinks.recordCode)
      .limit(1);
    return r!.code;
  };

  beforeAll(async () => {
    db = await createTestDatabase();
    refDB = await readSpecJson<Ref>('data/refDB.json');
    await seedPlatformDicts(db.admin.db, refDB, { update: false });
    await seedPlatformReference(db.admin.db, refDB, 'test', { update: false });
    await seedLawLinks(db.admin.db, refDB, { update: false });
    await db.admin.db.insert(organizations).values({ id: ORG, slug: 'law-adm', name: 'Орг' });
    const [admin] = await db.admin.db
      .insert(users)
      .values({ login: 'law-adm-1', passwordHash: 'x', isPlatformAdmin: true })
      .returning({ id: users.id });
    const [plain] = await db.admin.db
      .insert(users)
      .values({ login: 'law-plain-1', passwordHash: 'x', orgId: ORG })
      .returning({ id: users.id });
    adminId = admin!.id;
    plainId = plain!.id;
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('роль приложения не пишет в таблицы актов и ссылок напрямую', async () => {
    await expect(
      asAdmin((tx) =>
        tx.insert(lawActs).values({ key: 'zz', name: 'З', shortName: 'З', sortOrder: 99 }),
      ),
    ).rejects.toEqual(permissionDenied);
    await expect(asAdmin((tx) => tx.update(lawLinks).set({ place: 'x' }))).rejects.toEqual(
      permissionDenied,
    );
    await expect(asAdmin((tx) => tx.delete(lawActs))).rejects.toEqual(permissionDenied);
  });

  it('не администратору платформы функции ничего не меняют', async () => {
    const code = await typeCode();
    const before = await asAdmin((tx) => recordLawLinks(tx, 'report_types', code));
    const saved = await asPlain((tx) =>
      adminLawActSave(
        tx,
        {
          key: 'plain',
          name: 'П',
          shortName: 'П',
          edition: null,
          editionLaw: '',
          url: null,
          note: '',
          editions: {},
        },
        null,
      ),
    );
    expect(saved).toEqual({ ok: false, reason: 'changed' });
    const links = await asPlain((tx) =>
      recordLawLinksSave(
        tx,
        'report_types',
        code,
        before.map((l) => ({ id: l.id, version: l.version })),
        [link()],
      ),
    );
    expect(links).toEqual({ ok: false, reason: 'changed' });
    // Без пользователя в контексте — тоже пусто.
    const [r] = await db.app.db.execute<{ v: number | null }>(
      sql`select app.admin_law_links_drop('report_types', ${code}) as v`,
    );
    expect(r!.v).toBeNull();
    expect(await asAdmin((tx) => recordLawLinks(tx, 'report_types', code))).toEqual(before);
    expect(await db.admin.db.select().from(lawActs).where(eq(lawActs.key, 'plain'))).toEqual([]);
  });

  it('каждая функция записи напрямую: без пользователя и не администратору — пусто, данные не меняются; search_path задан, PUBLIC не зовёт', async () => {
    const code = await typeCode();
    const before = await asAdmin((tx) => recordLawLinks(tx, 'report_types', code));
    const first = before[0]!;
    const acts = async () =>
      db.admin.db.select({ key: lawActs.key, version: lawActs.version }).from(lawActs);
    const actsBefore = await acts();
    const nk = actsBefore.find((a) => a.key === 'nk')!;
    const row = JSON.stringify(link({ place: 'Взлом' }));
    const actRow = JSON.stringify({ name: 'Взлом', shortName: 'Взлом', editions: {} });
    const calls = [
      sql`select app.admin_law_act_save('hack', ${actRow}::jsonb, null)::text as v`,
      sql`select app.admin_law_act_save('nk', ${actRow}::jsonb, ${nk.version}::int)::text as v`,
      sql`select app.admin_law_act_delete('nk', ${nk.version}::int)::text as v`,
      sql`select app.admin_law_links_replace('report_types', ${code}, ${JSON.stringify(
        before.map((l) => ({ id: l.id, version: l.version })),
      )}::jsonb, ${`[${row}]`}::jsonb)::text as v`,
      sql`select app.admin_law_link_update(${first.id}::uuid, ${first.version}::int, ${row}::jsonb)::text as v`,
      sql`select app.admin_law_link_append('report_types', ${code}, ${row}::jsonb)::text as v`,
      sql`select app.admin_law_link_delete(${first.id}::uuid, ${first.version}::int)::text as v`,
      sql`select app.admin_law_links_drop('report_types', ${code})::text as v`,
    ];
    for (const call of calls) {
      const [none] = await db.app.db.execute<{ v: string | null }>(call);
      expect(none!.v).toBeNull();
      const [plain] = await asPlain((tx) => tx.execute<{ v: string | null }>(call));
      expect(plain!.v).toBeNull();
    }
    expect(await asAdmin((tx) => recordLawLinks(tx, 'report_types', code))).toEqual(before);
    expect(await acts()).toEqual(actsBefore);

    const fns = await db.admin.db.execute<{
      name: string;
      config: string[] | null;
      definer: boolean;
      pub: boolean;
    }>(sql`
      select p.proname as name, p.proconfig as config, p.prosecdef as definer,
        has_function_privilege('public', p.oid, 'execute') as pub
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.proname like 'admin_law_%'`);
    expect(fns.map((f) => f.name).sort()).toEqual([
      'admin_law_act_delete',
      'admin_law_act_save',
      'admin_law_link_append',
      'admin_law_link_delete',
      'admin_law_link_update',
      'admin_law_links_drop',
      'admin_law_links_replace',
    ]);
    for (const f of fns) {
      expect(f, f.name).toMatchObject({ definer: true, pub: false });
      expect(f.config, f.name).toContain('search_path=pg_catalog, pg_temp');
    }
  });

  it('акт: новый, правка по версии, устаревшая версия и занятый ключ; история раздела', async () => {
    const value = {
      key: 'tk2',
      name: 'Трудовой кодекс',
      shortName: 'ТК',
      edition: null,
      editionLaw: '',
      url: null,
      note: '',
      editions: {},
    };
    const created = await asAdmin((tx) => adminLawActSave(tx, value, null));
    expect(created).toMatchObject({ ok: true, act: { key: 'tk2', version: 1, links: 0 } });
    expect(await asAdmin((tx) => adminLawActSave(tx, value, null))).toEqual({
      ok: false,
      reason: 'taken',
    });
    const updated = await asAdmin((tx) =>
      adminLawActSave(
        tx,
        {
          ...value,
          shortName: 'Трудовой кодекс',
          edition: '2026-08-06',
          url: 'https://cbd.minjust.gov.kg/1505/edition/1700001/ru',
        },
        1,
      ),
    );
    expect(updated).toMatchObject({
      ok: true,
      editionChanged: false,
      act: { version: 2, editions: { '06.08.2026': 1700001 } },
    });
    expect(await asAdmin((tx) => adminLawActSave(tx, value, 1))).toEqual({
      ok: false,
      reason: 'changed',
    });
    const rows = await history('lawacts:tk2');
    expect(rows.map((r) => r.action)).toEqual(['create', 'update']);
    expect(rows[1]!.changes).toEqual(
      expect.arrayContaining([
        { field: 'shortName', from: 'ТК', to: 'Трудовой кодекс' },
        { field: 'edition', from: null, to: '2026-08-06' },
      ]),
    );
  });

  it('база не принимает знак смены направления письма и адрес не https, даже мимо правил домена', async () => {
    const code = await typeCode();
    const before = await asAdmin((tx) => recordLawLinks(tx, 'report_types', code));
    const expectSet = before.map((l) => ({ id: l.id, version: l.version }));
    for (const bad of [
      link({ place: `ст. ${RLO}324` }),
      link({ url: 'javascript:alert(1)' }),
      link({ url: 'http://cbd.minjust.gov.kg/1' }),
      link({ url: `https://x.kg/${RLO}` }),
    ]) {
      await expect(
        asAdmin((tx) => recordLawLinksSave(tx, 'report_types', code, expectSet, [bad])),
      ).rejects.toEqual(checkFailed);
    }
    await expect(
      asAdmin((tx) =>
        adminLawActSave(
          tx,
          {
            key: 'bad',
            name: `Акт${RLO}`,
            shortName: 'А',
            edition: null,
            editionLaw: '',
            url: null,
            note: '',
            editions: {},
          },
          null,
        ),
      ),
    ).rejects.toEqual(checkFailed);
    expect(await asAdmin((tx) => recordLawLinks(tx, 'report_types', code))).toEqual(before);
  });

  it('ссылки записи: набор целиком по версиям, «без изменений», устаревший набор; история записи', async () => {
    const code = await typeCode();
    const before = await asAdmin((tx) => recordLawLinks(tx, 'report_types', code));
    const expectSet = before.map((l) => ({ id: l.id, version: l.version }));
    const next = [
      ...before.map(({ id: _id, ord: _ord, version: _v, ...l }) => l),
      link({ place: 'ст. 2', opensAt: 'глава 1', exact: false }),
    ];
    const saved = await asAdmin((tx) =>
      recordLawLinksSave(tx, 'report_types', code, expectSet, next),
    );
    expect(saved).toMatchObject({ ok: true, changed: true });
    if (!saved.ok) throw new Error('не сохранено');
    expect(saved.links.map((l) => [l.place, l.ord])).toEqual(next.map((l, i) => [l.place, i + 1]));
    const same = await asAdmin((tx) =>
      recordLawLinksSave(
        tx,
        'report_types',
        code,
        saved.links.map((l) => ({ id: l.id, version: l.version })),
        next,
      ),
    );
    expect(same).toMatchObject({ ok: true, changed: false });
    // Окно, открытое до сохранения, — «запись изменена другим пользователем».
    expect(
      await asAdmin((tx) => recordLawLinksSave(tx, 'report_types', code, expectSet, [link()])),
    ).toEqual({ ok: false, reason: 'changed' });
    const rows = await history(`types:${code}`);
    expect(rows.map((r) => r.changes)).toEqual([
      [{ field: 'law', from: before.length, to: before.length + 1 }],
    ]);
  });

  it('перевод ссылок на новую редакцию акта: номер редакции в адресе, история «move»', async () => {
    const [nk] = await asAdmin((tx) => adminLawActs(tx, 'nk'));
    expect(nk!.links).toBeGreaterThan(0);
    const from = nk!.edition;
    const saved = await asAdmin((tx) =>
      adminLawActSave(
        tx,
        {
          ...nk!,
          edition: '2027-01-01',
          url: 'https://cbd.minjust.gov.kg/112340/edition/1999999/ru',
        },
        nk!.version,
      ),
    );
    expect(saved).toMatchObject({ ok: true, editionChanged: true });
    if (!saved.ok) throw new Error('не сохранено');
    const onFrom = saved.act.byEdition.find((b) => b.edition === from)!.n;
    expect(saved.act.old).toBeGreaterThanOrEqual(onFrom);
    // Устаревшая версия акта — отказ, ни одна ссылка не тронута.
    expect(
      await asAdmin((tx) => adminLawActMove(tx, 'nk', nk!.version, from, 'начало акта')),
    ).toEqual({ ok: false, reason: 'changed' });
    // На текущую редакцию переводить нечего.
    expect(
      await asAdmin((tx) =>
        adminLawActMove(tx, 'nk', saved.act.version, '2027-01-01', 'начало акта'),
      ),
    ).toEqual({ ok: false, reason: 'cannot' });
    const moved = await asAdmin((tx) =>
      adminLawActMove(tx, 'nk', saved.act.version, from, 'начало акта'),
    );
    expect(moved).toEqual({ ok: true, n: onFrom });
    const [after] = await asAdmin((tx) => adminLawActs(tx, 'nk'));
    expect(after!.byEdition.find((b) => b.edition === from)).toBeUndefined();
    const sample = await db.admin.db
      .select()
      .from(lawLinks)
      .where(and(eq(lawLinks.actKey, 'nk'), eq(lawLinks.edition, '2027-01-01')))
      .limit(50);
    expect(sample.length).toBeGreaterThan(0);
    for (const l of sample.filter((x) => x.url?.includes('/112340/edition/'))) {
      expect(l.url).toMatch(/\/112340\/edition\/1999999\//);
    }
    const rows = await history('lawacts:nk');
    expect(rows.at(-1)!.changes).toEqual([
      { field: 'move', from: from ? from.split('-').reverse().join('.') : null, to: '01.01.2027' },
      { field: 'n', to: onFrom },
    ]);
  });

  it('акт со ссылками не удаляется; без ссылок — удаляется с записью в историю', async () => {
    const [nk] = await asAdmin((tx) => adminLawActs(tx, 'nk'));
    expect(await asAdmin((tx) => adminLawActDelete(tx, 'nk', nk!.version))).toEqual({
      ok: false,
      reason: 'used',
      n: nk!.links,
    });
    const [tk2] = await asAdmin((tx) => adminLawActs(tx, 'tk2'));
    expect(await asAdmin((tx) => adminLawActDelete(tx, 'tk2', tk2!.version - 1))).toEqual({
      ok: false,
      reason: 'changed',
    });
    expect(await asAdmin((tx) => adminLawActDelete(tx, 'tk2', tk2!.version))).toEqual({ ok: true });
    expect(await asAdmin((tx) => adminLawActs(tx, 'tk2'))).toEqual([]);
    expect((await history('lawacts:tk2')).at(-1)!.action).toBe('delete');
  });

  it('наполнение с --update: правленые в Админке ссылки и удалённый акт не возвращаются; окно, открытое до наполнения, получает «изменено»', async () => {
    // Акт с наименьшим числом ссылок: ссылки на него убираются в окнах записей, затем сам акт.
    const acts = await asAdmin((tx) => adminLawActs(tx));
    const victim = acts.filter((a) => a.links > 0).sort((a, b) => a.links - b.links)[0]!;
    const used = await db.admin.db
      .selectDistinct({ dict: lawLinks.dict, code: lawLinks.recordCode })
      .from(lawLinks)
      .where(eq(lawLinks.actKey, victim.key));
    for (const r of used) {
      const before = await asAdmin((tx) => recordLawLinks(tx, r.dict, r.code));
      const res = await asAdmin((tx) =>
        recordLawLinksSave(
          tx,
          r.dict,
          r.code,
          before.map((l) => ({ id: l.id, version: l.version })),
          before
            .filter((l) => l.act !== victim.key)
            .map(({ id: _i, ord: _o, version: _v, ...l }) => l),
        ),
      );
      expect(res).toMatchObject({ ok: true });
    }
    const [fresh] = await asAdmin((tx) => adminLawActs(tx, victim.key));
    expect(await asAdmin((tx) => adminLawActDelete(tx, victim.key, fresh!.version))).toEqual({
      ok: true,
    });

    // Окно ссылок налога, которого Админка не касалась (ни правки, ни перевода редакции), открыто до
    // выпуска, а наполнение с --update меняет его ссылки.
    const untouched = refDB.taxes.find(
      (t) => t.law?.length && t.law.every((l) => l.act !== 'nk' && l.act !== victim.key),
    )!;
    const tax = untouched.code;
    const opened = await asAdmin((tx) => recordLawLinks(tx, 'taxes', tax));
    const changed = structuredClone(refDB);
    changed.taxes.find((t) => t.code === tax)!.law![0]!.ref = 'ст. 198';
    const report = await seedLawLinks(db.admin.db, changed, { update: true });
    expect(report.acts.inserted).toBe(0);
    expect(await db.admin.db.select().from(lawActs).where(eq(lawActs.key, victim.key))).toEqual([]);
    // Записи, где ссылки правили в Админке, остались без ссылок на удалённый акт.
    for (const r of used) {
      const now = await asAdmin((tx) => recordLawLinks(tx, r.dict, r.code));
      expect(now.some((l) => l.act === victim.key)).toBe(false);
    }
    expect((await asAdmin((tx) => recordLawLinks(tx, 'taxes', tax)))[0]!.place).toBe('ст. 198');
    expect(
      await asAdmin((tx) =>
        recordLawLinksSave(
          tx,
          'taxes',
          tax,
          opened.map((l) => ({ id: l.id, version: l.version })),
          [link()],
        ),
      ),
    ).toEqual({ ok: false, reason: 'changed' });
  });

  it('Excel: строка ссылки «код#номер» правит ссылку по версии, новый номер — в конец, предел 99', async () => {
    const writer = LAW_SECTION_WRITERS.lawlinks;
    const today = '2026-12-01';
    const records = await asAdmin((tx) => writer.records(tx, today));
    const first = records.find((r) => r.code === 'НАЛ-02#1')!;
    expect(first).toMatchObject({ code: 'НАЛ-02#1' });
    const value = (code: string, place: string) => ({
      code,
      name: first.name,
      active: true,
      data: { ...first.data, place },
    });
    const edited = await asAdmin((tx) =>
      writer.save(tx, value('НАЛ-02#1', 'ст. 777'), first, today),
    );
    expect(edited).toMatchObject({ ok: true, record: { code: 'НАЛ-02#1' } });
    const links = await asAdmin((tx) => recordLawLinks(tx, 'taxes', 'НАЛ-02'));
    expect(links[0]!.place).toBe('ст. 777');
    const n = links.length;
    // Версия строки устарела (её только что сохранили) — «изменено».
    expect(
      await asAdmin((tx) => writer.save(tx, value('НАЛ-02#1', 'ст. 779'), first, today)),
    ).toEqual({ ok: false, fail: 'changed' });
    const added = await asAdmin((tx) =>
      writer.save(tx, value(`НАЛ-02#${n + 5}`, 'ст. 778'), undefined, today),
    );
    expect(added).toMatchObject({ ok: true, record: { code: `НАЛ-02#${n + 1}` } });
    expect(
      await asAdmin((tx) => writer.save(tx, value('НЕТ-ТАКОЙ#1', 'ст. 1'), undefined, today)),
    ).toEqual({ ok: false, fail: { key: 'pdicts.law.io.err.code' } });
    const after = await asAdmin((tx) => recordLawLinks(tx, 'taxes', 'НАЛ-02'));
    expect(after.map((l) => l.place).at(-1)).toBe('ст. 778');
    expect(after).toHaveLength(n + 1);
    const rows = await history('taxes:НАЛ-02');
    expect(rows.map((r) => r.changes)).toEqual([
      [{ field: 'lawEdit', to: 1 }],
      [{ field: 'law', from: n, to: n + 1 }],
    ]);
  });
});
