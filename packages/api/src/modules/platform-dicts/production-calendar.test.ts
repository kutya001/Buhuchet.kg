import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  AdminCalendarChanged,
  ApiError,
  CalendarDaysList,
  ListValues,
  ProductionCalendarState,
} from '@buhuchet/shared';
import { eq } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

const order = (year: 2026 | 2027) =>
  readFileSync(
    new URL(
      `../../../../domain/src/platform-dicts/__fixtures__/calendar-order-${year}.txt`,
      import.meta.url,
    ),
    'utf8',
  );
const P = '/api/production-calendar';
const FILE = '/api/admin/platform-dicts/calendar/file';

// «Производственный календарь» (доработки 23.12.2026, П2; прототип v215 modules/prod-cal.js): просмотр — всем
// вошедшим, «кто правил» и отметка для загрузки файла — только администратору платформы.
describe.skipIf(!databaseAvailable())('производственный календарь: просмотр и «Файл года»', () => {
  let f: Awaited<ReturnType<typeof createStaffFixture>>;
  let admin: string;
  let owner: string;

  const get = (path: string, cookie = owner) => apiRequest(f.app, 'GET', path, cookie);
  const state = async (cookie = admin) =>
    ProductionCalendarState.parse(await (await get(`${P}/state`, cookie)).json());
  const load = (body: Record<string, unknown>, cookie = admin) =>
    apiRequest(f.app, 'POST', FILE, cookie, {
      fileName: 'Приказ.pdf',
      orderNo: '',
      orderDate: null,
      ...body,
    });
  const failure = async (res: Response) => ApiError.parse(await res.json()).error.code;

  beforeAll(async () => {
    f = await createStaffFixture();
    await seedAllPlatformDictionaries(f.t.admin.db);
    [admin, owner] = await Promise.all([
      signIn(f.app, 'platform-admin', TEST_PASSWORD),
      signIn(f.app, 'owner-a', TEST_PASSWORD),
    ]);
  });

  afterAll(async () => {
    await f?.t.drop();
  });

  it('состояние и «Список» видят все вошедшие, без входа — 401; кто правил — только администратор', async () => {
    const mine = await state(owner);
    expect(mine.years.map((y) => y.year)).toEqual([2026, 2027]);
    expect(mine.admin).toBeNull();
    expect((await state(admin)).admin?.stamp).toMatch(/^[0-9a-f]{64}$/);

    const day = { date: '2026-12-30', kind: 'short', name: 'Перед праздником' };
    const put = await apiRequest(
      f.app,
      'POST',
      '/api/admin/platform-dicts/calendar/day',
      admin,
      day,
    );
    expect(put.status).toBe(200);
    const rowOf = async (cookie: string) =>
      CalendarDaysList.parse(
        await (await get(`${P}/days?year=2026&size=all`, cookie)).json(),
      ).items.find((x) => x.date === day.date)!;
    expect(await rowOf(owner)).toMatchObject({ kind: 'short', updatedBy: null, updatedAt: null });
    expect((await rowOf(admin)).updatedAt).not.toBeNull();

    const kinds = ListValues.parse(await (await get(`${P}/days/values?year=2026&col=kind`)).json());
    expect(kinds.items.length).toBeGreaterThan(1);
    const hidden = await get(`${P}/days/values?year=2026&col=updatedBy`);
    expect(hidden.status).toBe(400);
    const file = await get(`${P}/days/export?year=2026&cols=date,name`);
    expect(file.headers.get('content-type')).toContain('spreadsheetml');
    for (const path of [
      'state',
      'days?year=2026',
      'days/values?year=2026&col=kind',
      'days/export?year=2026&cols=date',
    ])
      expect((await get(`${P}/${path}`, '')).status, path).toBe(401);
    expect((await get(`${P}/days?year=1999`)).status).toBe(400);
  });

  it('«Загрузить файл года»: не приказ, чужой год, устаревшее сравнение — отказ; загрузка и откат в «Загрузках»', async () => {
    const { stamp } = (await state()).admin!;
    const bad = await load({ text: 'Просто текст документа. '.repeat(20), stamp });
    expect([bad.status, await failure(bad)]).toEqual([400, 'calendar_file_not_calendar']);
    const scan = await load({ text: ' ', stamp });
    expect(scan.status).toBe(400);
    const past = await load({ text: order(2026).replaceAll('2026', '2024'), stamp });
    expect(past.status).toBe(400);
    const stale = await load({ text: order(2027), stamp: '0'.repeat(64) });
    expect([stale.status, await failure(stale)]).toEqual([409, 'calendar_file_changed']);
    expect((await load({ text: order(2027), stamp }, owner)).status).toBe(403);
    expect((await load({ text: order(2027), stamp }, '')).status).toBe(401);
    const before = await state();

    const res = await load({ text: order(2026), stamp });
    expect(res.status, await res.clone().text()).toBe(200);
    AdminCalendarChanged.parse(await res.json());
    const after = await state();
    expect(after.years.find((y) => y.year === 2026)).toMatchObject({ fileName: 'Приказ.pdf' });
    // Ручная правка этого года файлом заменена.
    expect(after.years.find((y) => y.year === 2026)!.marks['2026-12-30']).toBeUndefined();

    const [saved] = await f.t.admin.db
      .select({ id: schema.dictLoads.id })
      .from(schema.dictLoads)
      .where(eq(schema.dictLoads.dict, 'calendar'));
    const back = await apiRequest(
      f.app,
      'POST',
      `/api/admin/platform-dict-loads/${saved!.id}/rollback`,
      admin,
    );
    expect(back.status, await back.clone().text()).toBe(200);
    const restored = await state();
    expect([restored.entries, restored.years]).toEqual([before.entries, before.years]);
  });
});
