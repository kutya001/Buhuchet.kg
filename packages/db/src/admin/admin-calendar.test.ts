import {
  calendarView,
  parseCalendarFile,
  UI_TEXTS,
  type CalendarEditKind,
  type CalendarFile,
  type ListQuery,
} from '@buhuchet/domain';
import { eq, sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  adminCalendarCopy,
  adminCalendarCopyPlan,
  adminCalendarHistory,
  adminCalendarPut,
  calendarDayEdits,
  calendarDayListColumns,
  calendarStamp,
  exportCalendarDays,
  listCalendarDaysPage,
  listCalendarDayValues,
  storedCalendar,
} from './admin-calendar';
import { adminCalendarLoadFile } from './admin-calendar-file';
import { rollbackDictLoad } from './admin-dict-io';
import { withUserContext } from '../auth/auth';
import type { Tx } from '../client';
import { withOrgContext } from '../context';
import { createOrganization, type CreatedOrganization } from '../organizations';
import { dictLoads, productionCalendar, productionCalendarYears, users } from '../schema';
import {
  createTestDatabase,
  databaseAvailable,
  seedAccessReference,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from '../testing';

const t = (key: string) => (UI_TEXTS as Record<string, { ru: string }>)[key]?.ru ?? key;
const query = (patch: Partial<ListQuery> = {}): ListQuery =>
  ({ sort: undefined, page: 1, size: 'all', filters: {}, ...patch }) as ListQuery;

const permissionDenied = expect.objectContaining({
  cause: expect.objectContaining({ code: '42501' }),
});

/** Приказ Министерства труда — текст, который браузер достаёт из PDF. */
function order(year: 2026 | 2027): CalendarFile {
  const text = readFileSync(
    new URL(
      `../../../domain/src/platform-dicts/__fixtures__/calendar-order-${year}.txt`,
      import.meta.url,
    ),
    'utf8',
  );
  const parsed = parseCalendarFile(text);
  if (!parsed.ok) throw new Error(parsed.error.code);
  return parsed.file;
}

/** «Сегодня» теста: годы вкладки — 2026 и 2027. */
const TODAY = '2026-10-27';

describe.skipIf(!databaseAvailable())(
  'Админка → «Производственный календарь» (доработки 23.12.2026, П2): правит только администратор платформы',
  () => {
    let db: TestDatabase;
    let org: CreatedOrganization;
    let adminId: string;

    beforeAll(async () => {
      db = await createTestDatabase();
      await seedAccessReference(db.admin.db);
      await seedAllPlatformDictionaries(db.admin.db);
      const [admin] = await db.admin.db
        .insert(users)
        .values({ login: 'platform', passwordHash: '!', isPlatformAdmin: true })
        .returning({ id: users.id });
      adminId = admin!.id;
      org = await createOrganization(db.app.db, {
        name: 'ОсОО «Альфа»',
        inn: '01811201810456',
        slug: 'alfa',
        owner: { fullName: 'Асанов Асан', login: 'asanov', passwordHash: '!' },
      });
    });

    afterAll(async () => {
      await db?.drop();
    });

    const asAdmin = <T>(fn: (tx: Tx) => Promise<T>) => withUserContext(db.app.db, adminId, fn);
    const asOwner = <T>(fn: (tx: Tx) => Promise<T>) =>
      withOrgContext(db.app.db, { orgId: org.orgId, userId: org.ownerUserId }, fn);

    const put = (date: string, kind: CalendarEditKind, name = '') =>
      asAdmin((tx) => adminCalendarPut(tx, { date, kind, name }, TODAY));
    const stateNow = async () => (await storedCalendar(db.app.db)).state;
    const days = (over: Partial<ListQuery> = {}, audit = true, year = 2026) =>
      asAdmin((tx) => listCalendarDaysPage(tx, query(over), { year, t, audit }));

    it('«Список» года: всё, что отличается от обычной недели, по дате; «Изменил» — только администратору', async () => {
      const page = await days();
      const dates = page.rows.map((x) => x.date);
      expect(dates).toEqual([...dates].sort());
      expect(dates.every((d) => d.startsWith('2026-'))).toBe(true);
      expect(page.rows[0]).toMatchObject({ date: '2026-01-01', kind: 'hol', name: 'Новый год' });
      // Срок с 1 января переносится за новогодние дни: 8 января 2026 — четверг.
      expect(page.rows[0]!.moved).toBe('2026-01-08');
      expect(page.rows.find((x) => x.date === '2026-04-30')).toMatchObject({
        kind: 'short',
        moved: null,
      });
      const kinds = await asAdmin((tx) =>
        listCalendarDayValues(tx, 'kind', { year: 2026, t, audit: true }),
      );
      expect(kinds.items.map((x) => x.label)).toContain(t('prodcal.kind.short'));
      const file = await asOwner((tx) =>
        exportCalendarDays(tx, query(), ['date', 'dow', 'name', 'kind'], {
          year: 2026,
          t,
          audit: false,
        }),
      );
      expect(file.rows[0]).toEqual(['01.01.2026', 'четверг', 'Новый год', t('prodcal.kind.hol')]);
      expect(Object.keys(calendarDayListColumns(false))).not.toContain('updatedBy');
      expect(Object.keys(calendarDayListColumns(true))).toContain('updatedBy');
    });

    it('«Изменить день»: проверки — год, суббота, название; ничего не записано', async () => {
      const before = await stateNow();
      const cases = [
        ['2028-01-05', 'hol', 'Праздник', 'date_year'],
        ['', 'hol', 'Праздник', 'date_year'],
        ['2027-03-15', 'work', '', 'not_saturday'],
        ['2027-01-11', 'mov', ' ', 'name_required'],
      ] as const;
      for (const [date, kind, name, problem] of cases)
        expect(await put(date, kind, name), date).toEqual({
          ok: false,
          reason: 'invalid',
          problem,
        });
      expect(await stateNow()).toEqual(before);
    });

    it('«Изменить день»: праздник года, рабочая суббота, сокращённый день, отмена праздника «каждый год» — только на эту дату; прежний вид возвращает всё; история — было → стало', async () => {
      const before = await stateNow();
      expect(await put('2027-01-11', 'mov', 'Новый год')).toEqual({ ok: true, changed: true });
      // Повтор без изменений — нечего сохранять.
      expect(await put('2027-01-11', 'mov', 'Новый год')).toEqual({ ok: true, changed: false });
      expect(await put('2027-02-27', 'work')).toEqual({ ok: true, changed: true });
      expect(await put('2027-02-12', 'short', 'Перед выходным')).toEqual({
        ok: true,
        changed: true,
      });
      expect(await put('2027-05-05', 'std')).toEqual({ ok: true, changed: true });
      const state = await stateNow();
      expect(state.entries).toContainEqual({
        day: '2027-01-11',
        kind: 'transfer',
        name: 'Перенос: Новый год',
      });
      expect(state.entries).toContainEqual({ day: '2027-02-27', kind: 'workday', name: '' });
      // День Конституции отменён только в 2027 году.
      const view = calendarView(state);
      expect([view.kind('2027-05-05'), view.kind('2026-05-05')]).toEqual(['std', 'hol']);
      expect(view.kind('2027-02-12')).toBe('short');

      const history = await asAdmin((tx) => adminCalendarHistory(tx, 12));
      expect(history.total).toBe(4);
      expect(history.items[0]).toMatchObject({ code: '2027-05-05', action: 'update' });
      expect(history.items[0]!.changes).toContainEqual({ field: 'day', from: 'hol', to: 'std' });
      // Не администратору записи истории не видны (политика platform_audit_log).
      expect((await asOwner((tx) => adminCalendarHistory(tx, 12))).total).toBe(0);
      expect((await asOwner((tx) => calendarDayEdits(tx))).length).toBe(0);
      const listed = await days({}, true, 2027);
      expect(listed.rows.find((x) => x.date === '2027-01-11')?.edit?.by).toBeTruthy();

      await put('2027-01-11', 'std');
      await put('2027-02-27', 'std');
      await put('2027-02-12', 'std');
      await put('2027-05-05', 'hol', 'День Конституции');
      expect(await stateNow()).toEqual(before);
    });

    it('«Загрузить файл года»: прошлый год и устаревшее сравнение — отказ; загрузка — весь год и запись в «Загрузках», откат возвращает календарь', async () => {
      const file = {
        ...order(2027),
        holidays: { ...order(2027).holidays, '2027-06-07': 'Праздник из приказа' },
      };
      const load = (f: CalendarFile, stamp: string | null) =>
        asAdmin((tx) =>
          adminCalendarLoadFile(tx, { file: f, fileName: 'Приказ.pdf', stamp }, TODAY),
        );
      const before = await stateNow();
      expect(await load({ ...file, year: 2025 }, null)).toEqual({ ok: false, reason: 'year' });
      expect(await load(file, 'старая отметка')).toEqual({ ok: false, reason: 'changed' });
      expect(await stateNow()).toEqual(before);

      const done = await load(file, calendarStamp(before));
      expect(done).toMatchObject({ ok: true });
      const after = await stateNow();
      expect(calendarView(after).name('2027-06-07')).toBe('Праздник из приказа');
      expect(after.years.find((y) => y.year === 2027)?.fileName).toBe('Приказ.pdf');
      // Другие годы файл не трогает.
      expect(after.years.find((y) => y.year === 2026)).toEqual(
        before.years.find((y) => y.year === 2026),
      );
      const [saved] = await db.admin.db
        .select()
        .from(dictLoads)
        .where(eq(dictLoads.id, (done as { loadId: string }).loadId));
      expect(saved).toMatchObject({ dict: 'calendar' });
      const back = await asAdmin((tx) => rollbackDictLoad(tx, saved!.id));
      expect(back).toMatchObject({ ok: true });
      expect(await stateNow()).toEqual(before);
    });

    it('«Календарь на следующий год копированием»: даты «только в этом году» — на год вперёд, занятые — нет', async () => {
      const plan = await asAdmin((tx) => adminCalendarCopyPlan(tx, TODAY));
      expect(plan.year).toBe(2027);
      expect(plan.items.map((x) => [x.from, x.to, x.kind])).toEqual([
        ['2026-03-20', '2027-03-20', 'holiday'],
        ['2026-05-27', '2027-05-27', 'holiday'],
      ]);
      expect(await asAdmin((tx) => adminCalendarCopy(tx, TODAY))).toEqual({
        ok: true,
        year: 2027,
        copied: 2,
      });
      const [orozo] = await db.admin.db
        .select({ name: productionCalendar.name, by: productionCalendar.createdBy })
        .from(productionCalendar)
        .where(eq(productionCalendar.day, '2027-03-20'));
      expect(orozo).toEqual({ name: 'Орозо айт', by: adminId });
      // Повторно копировать нечего.
      expect(await asAdmin((tx) => adminCalendarCopy(tx, TODAY))).toEqual({
        ok: true,
        year: 2027,
        copied: 0,
      });
    });

    it('не администратору — функции базы ничего не делают, таблицы роль приложения не меняет, а читать может', async () => {
      const before = await stateNow();
      const info = JSON.stringify({ ...before.years[0], fileName: 'Взлом.pdf' });
      const [row] = await asOwner((tx) =>
        tx.execute<Record<string, unknown>>(
          sql`select app.admin_calendar_insert('2027-06-01', 'holiday', 'Взлом') as v,
                     app.admin_calendar_delete('2026-03-20', 1) as d,
                     app.admin_calendar_year_save(2027, ${info}::jsonb, 1) as y,
                     app.admin_calendar_year_delete(2027, 1) as x`,
        ),
      );
      expect(row).toEqual({ v: null, d: null, y: null, x: null });
      await expect(
        asOwner((tx) =>
          adminCalendarPut(tx, { date: '2027-06-01', kind: 'hol', name: 'Взлом' }, TODAY),
        ),
      ).rejects.toThrow();
      for (const run of [
        (tx: Tx) =>
          tx
            .insert(productionCalendar)
            .values({ day: '2027-06-01', kind: 'holiday', name: 'Взлом' }),
        (tx: Tx) => tx.delete(productionCalendarYears),
        (tx: Tx) => tx.update(productionCalendarYears).set({ fileName: 'Взлом' }),
      ])
        await expect(asOwner(run)).rejects.toEqual(permissionDenied);
      expect(await stateNow()).toEqual(before);
    });
  },
);
