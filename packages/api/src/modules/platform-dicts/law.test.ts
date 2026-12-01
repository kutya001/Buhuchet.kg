import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { lawHttps } from '@buhuchet/domain';
import { LawCatalog } from '@buhuchet/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

// Ссылки на закон глазами организации (план разработки 01.12.2026, этап 2, П10–П11, П13; docs/decisions.md
// п. О-81): `GET /api/dicts/law` — все акты и все ссылки пяти справочников одним ответом.

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

const PATH = '/api/dicts/law';

describe.skipIf(!databaseAvailable())('Ссылки на закон для организаций', () => {
  let f: Fixture;

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  const read = async (cookie: string) => {
    const res = await apiRequest(f.app, 'GET', PATH, cookie);
    expect(res.status, await res.clone().text()).toBe(200);
    return LawCatalog.parse(await res.json());
  };

  it('без входа — 401', async () => {
    expect((await apiRequest(f.app, 'GET', PATH)).status).toBe(401);
  });

  it('акты и ссылки из наполнения: все акты справочника, у ссылок — акт из справочника, только служебных полей нет', async () => {
    const cookie = await signIn(f.app, 'acc-a', TEST_PASSWORD);
    const res = await apiRequest(f.app, 'GET', PATH, cookie);
    const raw = (await res.json()) as { acts: object[]; links: object[] };
    // Ровно поля схемы: версии, авторы, порядок и номера редакций наружу не уходят.
    for (const a of raw.acts)
      expect(Object.keys(a).sort()).toEqual(
        Object.keys(LawCatalog.shape.acts.element.shape).sort(),
      );
    for (const l of raw.links)
      expect(Object.keys(l).sort()).toEqual(
        Object.keys(LawCatalog.shape.links.element.shape).sort(),
      );
    const body = LawCatalog.parse(raw);
    // Сколько актов положило наполнение из refDB.json (18 в прототипе v181), а не числом в тесте.
    const [{ refActs }] = (await f.t.admin.db.execute<{ refActs: number }>(
      sql`select count(*)::int as "refActs" from law_acts`,
    )) as unknown as [{ refActs: number }];
    expect(refActs).toBeGreaterThan(0);
    expect(body.acts).toHaveLength(refActs);
    const keys = new Set(body.acts.map((a) => a.key));
    expect(body.links.length).toBeGreaterThan(100);
    for (const l of body.links) expect(keys.has(l.act), l.act).toBe(true);
    // У налога НАЛ-01 — две ссылки по порядку, у единого налога — ст. 423 Налогового кодекса.
    const nal = body.links.filter((l) => l.dict === 'taxes' && l.code === 'НАЛ-01');
    expect(nal.length).toBeGreaterThanOrEqual(2);
    expect(body.links.some((l) => l.place.startsWith('ст. 423') && l.act === 'nk')).toBe(true);
    // Адрес в наполнении — только https (проверка базы), остальное — пусто.
    for (const l of body.links) if (l.url !== null) expect(lawHttps(l.url)).toBe(l.url);
  });

  it('справочник платформы: у двух организаций и у администратора платформы ответ один и тот же', async () => {
    const [a, b, admin] = await Promise.all([
      signIn(f.app, 'owner-a', TEST_PASSWORD),
      signIn(f.app, 'acc-b', TEST_PASSWORD),
      signIn(f.app, 'platform-admin', TEST_PASSWORD),
    ]);
    const first = await read(a);
    expect(await read(b)).toEqual(first);
    expect(await read(admin)).toEqual(first);
  });

  it('метод только читает: изменяющих методов по адресу нет, таблицы не меняются', async () => {
    const cookie = await signIn(f.app, 'owner-a', TEST_PASSWORD);
    const count = async () =>
      (
        await f.t.admin.db.execute<{ acts: number; links: number }>(
          sql`select (select count(*)::int from law_acts) as acts, (select count(*)::int from law_links) as links`,
        )
      )[0];
    const before = await count();
    for (const method of ['POST', 'PUT', 'DELETE'] as const) {
      const res = await apiRequest(f.app, method, PATH, cookie, { acts: [], links: [] });
      expect([404, 405], method).toContain(res.status);
    }
    expect(await count()).toEqual(before);
  });
});
