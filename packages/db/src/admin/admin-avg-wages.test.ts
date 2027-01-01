import { randomUUID } from 'node:crypto';
import type { AvgWageValue, IpSelfRateValue } from '@buhuchet/domain';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  adminAvgWageDelete,
  adminAvgWages,
  adminAvgWageSave,
  adminIpSelfRateDelete,
  adminIpSelfRateSave,
  ipSelfDict,
} from './admin-avg-wages';
import { smzWriter } from './admin-avg-wages-io';
import { adminSectionHistory } from './admin-io-sections';
import { withUserContext } from '../auth/auth';
import type { Tx } from '../client';
import { createOrganization } from '../organizations';
import { avgWages, contractors, ipSelfRates, platformAuditLog, users } from '../schema';
import { avgWageRows, seedAvgWages } from '../seed/avg-wages';
import { readSpecJson } from '../spec-data';
import {
  createTestDatabase,
  databaseAvailable,
  seedAccessReference,
  seedIpSelfDictionary,
  seedPlatformDictionaries,
  type TestDatabase,
} from '../testing';

/*
 * «Среднемесячная зарплата» в Админке и справочник строки «Взнос ИП за себя» (доработки 04.12.2026, П5;
 * миграция 0185): наполнение из refDB.json, пишут только функции `app.admin_avg_wage_*` и
 * `app.admin_ip_self_rate_*` и только администратору платформы, версии, «та же дата с общим УГНС»,
 * последнюю ставку не удалить, история раздела `smz`, Excel и столбец «ИП».
 */

const permissionDenied = expect.objectContaining({
  cause: expect.objectContaining({ code: '42501' }),
});
const TODAY = '2026-12-04';

describe.skipIf(!databaseAvailable())('Среднемесячная зарплата: справочник и Админка', () => {
  let db: TestDatabase;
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
  const wage = (over: Partial<AvgWageValue> = {}): AvgWageValue => ({
    key: `smz-t-${randomUUID().slice(0, 8)}`,
    place: 'Тестовый район',
    region: 'Тестовая обл.',
    offices: ['ugns-osh'],
    from: '2030-01-01',
    amount: 3_000_000,
    source: '',
    note: '',
    verify: false,
    active: true,
    ...over,
  });
  const rate = (over: Partial<IpSelfRateValue> = {}): IpSelfRateValue => ({
    key: `ip-self-t-${randomUUID().slice(0, 8)}`,
    from: '2031-01-01',
    rate: 7.5,
    basis: 'ст. 6',
    note: '',
    verify: false,
    ...over,
  });

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedAccessReference(db.admin.db);
    await seedPlatformDictionaries(db.admin.db);
    await seedIpSelfDictionary(db.admin.db);
    const [admin] = await db.admin.db
      .insert(users)
      .values({ login: 'smz-adm-1', passwordHash: 'x', isPlatformAdmin: true })
      .returning({ id: users.id });
    adminId = admin!.id;
    const org = await createOrganization(db.app.db, {
      name: 'Организация СМЗ',
      inn: '02412202610001',
      slug: 'smz-org',
      owner: { fullName: 'Зарплатов Тест Тестович', login: 'smz-owner', passwordHash: 'x' },
    });
    plainId = org.ownerUserId;
    // ИП с УГНС Бишкека и ОсОО там же: столбец «ИП» считает только ИП.
    for (const [inn, form] of [
      ['01234567890111', 'ФС-02'],
      ['01234567890112', 'ФС-01'],
    ] as const) {
      await db.admin.db.insert(contractors).values({
        orgId: org.orgId,
        name: `Контрагент ${inn}`,
        inn,
        phone: '+996555100111',
        kind: 'regular',
        formCode: form,
        regimeCode: 'РЕЖ-01',
        startDate: '2026-01-01',
        taxOfficeCode: 'ugns-bishkek-lenin',
        responsibleEmployeeId: org.ownerEmployeeId,
      });
    }
    // Вторая организация: ещё один ИП с тем же УГНС (столбец «ИП» считает по всей платформе) и ИП в архиве.
    const other = await createOrganization(db.app.db, {
      name: 'Организация СМЗ 2',
      inn: '02412202610002',
      slug: 'smz-org-2',
      owner: { fullName: 'Зарплатов Второй Тестович', login: 'smz-owner-2', passwordHash: 'x' },
    });
    for (const [inn, status] of [
      ['01234567890113', 'active'],
      ['01234567890114', 'archived'],
    ] as const) {
      await db.admin.db.insert(contractors).values({
        orgId: other.orgId,
        name: `Контрагент ${inn}`,
        inn,
        phone: '+996555100112',
        kind: 'regular',
        formCode: 'ФС-02',
        regimeCode: 'РЕЖ-01',
        startDate: '2026-01-01',
        taxOfficeCode: 'ugns-bishkek-lenin',
        serviceStatus: status,
        responsibleEmployeeId: other.ownerEmployeeId,
      });
    }
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('наполнение: все записи refDB.json и ставка 6 %, повтор ничего не добавляет', async () => {
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    const rows = avgWageRows(refDB);
    // Число записей — из refDB.json: его меняет `pnpm spec:sync` (№ 43).
    const total = (refDB.avgWages as unknown[]).length;
    expect(total).toBeGreaterThan(0);
    expect(rows.wages).toHaveLength(total);
    expect(rows.rates).toEqual([
      expect.objectContaining({ key: 'ip-self', validFrom: '2026-01-01', rate: 6 }),
    ]);
    const again = await seedAvgWages(db.admin.db, refDB, { update: false });
    expect(again.wages.inserted).toBe(0);
    expect(again.rates.inserted).toBe(0);
    const dict = await asPlain((tx) => ipSelfDict(tx));
    expect(dict.wages).toHaveLength(total);
    expect(dict.rates).toEqual([{ from: '2026-01-01', rate: 6 }]);
    const bishkek = dict.wages.find((w) => w.key === 'smz-bishkek');
    expect(bishkek).toMatchObject({ amount: 2_882_900, from: '2026-01-01' });
  });

  it('наполнение с --update не переносит свою запись на дату и УГНС записи из Админки', async () => {
    const own = wage({ offices: ['ugns-bishkek-lenin'], from: '2035-01-01' });
    expect(await asAdmin((tx) => adminAvgWageSave(tx, own, null))).toMatchObject({ ok: true });
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    const moved = {
      ...refDB,
      avgWages: (refDB.avgWages as { id: string }[]).map((w) =>
        w.id === 'smz-bishkek' ? { ...w, from: '2035-01-01' } : w,
      ),
    };
    await seedAvgWages(db.admin.db, moved, { update: true });
    const [bishkek] = await db.admin.db
      .select({ from: avgWages.validFrom })
      .from(avgWages)
      .where(eq(avgWages.key, 'smz-bishkek'));
    expect(bishkek!.from).toBe('2026-01-01');
    expect(await asAdmin((tx) => adminAvgWageDelete(tx, own.key, 1))).toEqual({ ok: true });
  });

  it('наполнение останавливается на повторе «дата + УГНС» и на повторе ставки', () => {
    const w = { place: 'А', ugns: ['u1'], from: '2026-01-01', sum: 1 };
    expect(() =>
      avgWageRows({
        avgWages: [
          { id: 'a', ...w },
          { id: 'b', ...w },
        ],
        ipSelfRates: [],
      }),
    ).toThrow(/с одной даты и общим УГНС/);
    const r = { rate: 6, from: '2026-01-01' };
    expect(() =>
      avgWageRows({
        avgWages: [],
        ipSelfRates: [
          { id: 'a', ...r },
          { id: 'b', ...r },
        ],
      }),
    ).toThrow(/повторяется/);
  });

  it('роль приложения не пишет в таблицы напрямую; не администратору функции ничего не меняют', async () => {
    await expect(
      asAdmin((tx) =>
        tx.update(avgWages).set({ place: 'x' }).where(eq(avgWages.key, 'smz-bishkek')),
      ),
    ).rejects.toEqual(permissionDenied);
    await expect(asAdmin((tx) => tx.delete(ipSelfRates))).rejects.toEqual(permissionDenied);
    await expect(
      asAdmin((tx) => tx.execute(sql`insert into public.avg_wages (key) values ('smz-direct')`)),
    ).rejects.toEqual(permissionDenied);
    const w = wage();
    expect(await asPlain((tx) => adminAvgWageSave(tx, w, null))).toEqual({
      ok: false,
      reason: 'changed',
    });
    expect(await asPlain((tx) => adminIpSelfRateSave(tx, rate(), null))).toEqual({
      ok: false,
      reason: 'changed',
    });
    const counts = await asPlain((tx) =>
      tx.execute<{ key: string }>(sql`select key from app.admin_avg_wage_ip_counts()`),
    );
    expect(counts).toHaveLength(0);
    const [n] = await db.admin.db
      .select({ n: sql<number>`count(*)::int` })
      .from(avgWages)
      .where(eq(avgWages.key, w.key));
    expect(n!.n).toBe(0);
    // Правка, удаление записи и ставки не администратором — отказ, строки как были.
    const [bishkek] = await db.admin.db
      .select()
      .from(avgWages)
      .where(eq(avgWages.key, 'smz-bishkek'));
    expect(
      await asPlain((tx) =>
        adminAvgWageSave(
          tx,
          {
            key: bishkek!.key,
            place: 'Чужая правка',
            region: bishkek!.region,
            offices: bishkek!.offices,
            from: bishkek!.validFrom,
            amount: 1_000_000,
            source: '',
            note: '',
            verify: false,
            active: true,
          },
          bishkek!.version,
        ),
      ),
    ).toEqual({ ok: false, reason: 'changed' });
    expect(await asPlain((tx) => adminAvgWageDelete(tx, bishkek!.key, bishkek!.version))).toEqual({
      ok: false,
    });
    const [ipSelf] = await db.admin.db.select().from(ipSelfRates);
    expect(
      await asPlain((tx) => adminIpSelfRateDelete(tx, ipSelf!.key, ipSelf!.version)),
    ).toMatchObject({ ok: false });
    const [after] = await db.admin.db
      .select()
      .from(avgWages)
      .where(eq(avgWages.key, 'smz-bishkek'));
    expect(after).toEqual(bishkek);
    expect(await db.admin.db.select().from(ipSelfRates)).toEqual([ipSelf]);
  });

  it('УГНС записи — только из справочника', async () => {
    expect(
      await asAdmin((tx) => adminAvgWageSave(tx, wage({ offices: ['ugns-no-such'] }), null)),
    ).toEqual({ ok: false, reason: 'office' });
  });

  it('столбец «ИП»: только ИП не в архиве с УГНС записи, по всем организациям', async () => {
    const { items } = await asAdmin((tx) => adminAvgWages(tx));
    expect(items.find((x) => x.key === 'smz-bishkek')?.ips).toBe(2);
    const counted = items.filter((x) => x.ips > 0);
    expect(counted.length).toBeGreaterThan(0);
    for (const x of counted) {
      expect(x.offices).toContain('ugns-bishkek-lenin');
      expect(x.ips).toBe(2);
    }
    const one = await asAdmin((tx) =>
      tx.execute<{ key: string; n: number }>(
        sql`select key, n from app.admin_avg_wage_ip_counts('smz-bishkek')`,
      ),
    );
    expect([...one]).toEqual([{ key: 'smz-bishkek', n: 2 }]);
  });

  it('запись: новая, правка по версии, устаревшая версия, та же дата с общим УГНС; история `smz:<ключ>`', async () => {
    const w = wage();
    const created = await asAdmin((tx) => adminAvgWageSave(tx, w, null));
    expect(created).toMatchObject({ ok: true, item: { key: w.key, version: 1, ips: 0 } });
    // Тот же ключ ещё раз — занят.
    expect(await asAdmin((tx) => adminAvgWageSave(tx, w, null))).toMatchObject({ ok: false });
    // Другая запись с той же датой и хоть одним общим УГНС.
    const clash = wage({ place: 'Другой', offices: ['ugns-osh', 'ugns-bishkek-lenin'] });
    expect(await asAdmin((tx) => adminAvgWageSave(tx, clash, null))).toEqual({
      ok: false,
      reason: 'dup',
      place: 'Тестовый район',
    });
    // Та же дата без общего УГНС и без УГНС — можно.
    expect(
      await asAdmin((tx) => adminAvgWageSave(tx, wage({ offices: ['ugns-bishkek-okt'] }), null)),
    ).toMatchObject({ ok: true });
    expect(await asAdmin((tx) => adminAvgWageSave(tx, wage({ offices: [] }), null))).toMatchObject({
      ok: true,
    });
    const updated = await asAdmin((tx) =>
      adminAvgWageSave(tx, { ...w, amount: 3_100_000, verify: true }, 1),
    );
    expect(updated).toMatchObject({ ok: true, item: { amount: 3_100_000, version: 2 } });
    expect(await asAdmin((tx) => adminAvgWageSave(tx, { ...w, amount: 1_000_000 }, 1))).toEqual({
      ok: false,
      reason: 'changed',
    });
    const rows = await history(`smz:${w.key}`);
    expect(rows.map((r) => r.action)).toEqual(['create', 'update']);
    expect(rows[1]!.changes).toEqual(
      expect.arrayContaining([
        { field: 'amount', from: 3_000_000, to: 3_100_000 },
        { field: 'verify', from: false, to: true },
      ]),
    );
  });

  it('удаление записи по версии; удалённую наполнение заново не заводит', async () => {
    const { items } = await asAdmin((tx) => adminAvgWages(tx));
    const target = items.find((x) => x.key === 'smz-talas-manas-2027')!;
    expect(target).toBeDefined();
    expect(await asAdmin((tx) => adminAvgWageDelete(tx, target.key, target.version + 1))).toEqual({
      ok: false,
    });
    expect(await asAdmin((tx) => adminAvgWageDelete(tx, target.key, target.version))).toEqual({
      ok: true,
    });
    expect((await history(`smz:${target.key}`)).map((r) => r.action)).toEqual(['delete']);
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    await seedAvgWages(db.admin.db, refDB, { update: true });
    const after = await asAdmin((tx) => adminAvgWages(tx));
    expect(after.items.some((x) => x.key === target.key)).toBe(false);
  });

  it('«полная средняя» (v229): наполнение дополняет пустую у правленой записи один раз; очищенная в Админке остаётся пустой', async () => {
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    const key = 'smz-bishkek-2027';
    const now = async () =>
      (await asAdmin((tx) => adminAvgWages(tx))).items.find((x) => x.key === key)!;
    const full = (await now()).fullAmount;
    expect(full).toBeGreaterThan(0);
    // Запись поправили в Админке до миграции 0223: «полной» ещё нет, в истории о ней ничего.
    await db.admin.db
      .update(avgWages)
      .set({ fullAmount: null, updatedBy: sql`(select id from users limit 1)` })
      .where(eq(avgWages.key, key));
    await seedAvgWages(db.admin.db, refDB, { update: true });
    expect((await now()).fullAmount).toBe(full);

    const { version, ips: _ips, ...value } = await now();
    expect(
      await asAdmin((tx) => adminAvgWageSave(tx, { ...value, fullAmount: null }, version)),
    ).toMatchObject({ ok: true, item: { fullAmount: null } });
    await seedAvgWages(db.admin.db, refDB, { update: true });
    expect((await now()).fullAmount).toBeNull();
  });

  it('ставка: одна на дату, правка по версии, последнюю не удалить; история `smz:rate:<ключ>`', async () => {
    const r = rate();
    const created = await asAdmin((tx) => adminIpSelfRateSave(tx, r, null));
    expect(created).toMatchObject({ ok: true, rate: { rate: 7.5, version: 1 } });
    expect(await asAdmin((tx) => adminIpSelfRateSave(tx, rate({ from: r.from }), null))).toEqual({
      ok: false,
      reason: 'dup',
    });
    expect(await asAdmin((tx) => adminIpSelfRateSave(tx, { ...r, rate: 8 }, 1))).toMatchObject({
      ok: true,
      rate: { rate: 8, version: 2 },
    });
    expect(await asAdmin((tx) => adminIpSelfRateSave(tx, { ...r, rate: 9 }, 1))).toEqual({
      ok: false,
      reason: 'changed',
    });
    expect(await asAdmin((tx) => adminIpSelfRateDelete(tx, r.key, 2))).toEqual({ ok: true });
    const { rates } = await asAdmin((tx) => adminAvgWages(tx));
    expect(rates).toHaveLength(1);
    expect(
      await asAdmin((tx) => adminIpSelfRateDelete(tx, rates[0]!.key, rates[0]!.version)),
    ).toEqual({ ok: false, reason: 'last' });
    expect((await history(`smz:rate:${r.key}`)).map((x) => x.action)).toEqual([
      'create',
      'update',
      'delete',
    ]);
    const section = await asAdmin((tx) => adminSectionHistory(tx, ['smz'], 100, TODAY));
    expect(section.items.some((x) => x.code === `rate:${r.key}`)).toBe(true);
  });

  it('Excel: запись по ключу, повтор даты с общим УГНС и неизвестный УГНС — отказ с названием столбца', async () => {
    const records = await asAdmin((tx) => smzWriter.records(tx, TODAY));
    const base = records.find((x) => x.code === 'smz-bishkek')!;
    expect(base).toMatchObject({ name: 'г. Бишкек', data: { amount: 2_882_900 } });
    const saved = await asAdmin((tx) =>
      smzWriter.save(tx, { ...base, data: { ...base.data, note: 'из файла' } }, base, TODAY),
    );
    expect(saved).toMatchObject({ ok: true, record: { data: { note: 'из файла' } } });
    const fresh = {
      code: 'smz-file-new',
      name: 'Новый район',
      active: true,
      data: { ...base.data, offices: ['ugns-bishkek-lenin'] },
    };
    expect(await asAdmin((tx) => smzWriter.save(tx, fresh, undefined, TODAY))).toEqual({
      ok: false,
      fail: {
        key: 'pdicts.smz.io.err.dup',
        col: 'pdicts.smz.col.from',
        params: { date: '01.01.2026' },
      },
    });
    expect(
      await asAdmin((tx) =>
        smzWriter.save(
          tx,
          { ...fresh, data: { ...fresh.data, offices: ['ugns-nope'] } },
          undefined,
          TODAY,
        ),
      ),
    ).toEqual({ ok: false, fail: { key: 'pdicts.smz.err.office', col: 'pdicts.smz.col.ugns' } });
    const ok = { ...fresh, data: { ...fresh.data, from: '2031-01-01', amount: null } };
    const added = await asAdmin((tx) => smzWriter.save(tx, ok, undefined, TODAY));
    expect(added).toMatchObject({ ok: true, record: { code: 'smz-file-new' } });
    const record = (added as { record: typeof base }).record;
    expect(await asAdmin((tx) => smzWriter.remove(tx, record, TODAY))).toEqual({ ok: true });
    expect(await asAdmin((tx) => smzWriter.remove(tx, record, TODAY))).toEqual({ ok: true });
  });
});
