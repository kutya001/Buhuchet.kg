import { createNextTermLine, schema, withOrgContext } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { ReportCard, ReportList } from '@buhuchet/shared';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiRequest,
  createStaffFixture,
  signIn,
  TEST_PASSWORD,
  withRoleScopes,
} from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

// «изменить срок» строки «По сроку в днях» и поля карточки (доработки 19.12.2026, П6; прототип v211 dTermOk,
// dTermKv, dTermDlg). Сегодня в тестах — 18.10.2026.
describe.skipIf(!databaseAvailable())(
  'Строки «По сроку в днях»: карточка и «изменить срок» (П6)',
  () => {
    let f: Fixture;
    let owner: string;
    let acc: string;
    let ownerB: string;

    const call = (method: 'GET' | 'POST' | 'PATCH', path: string, cookie: string, body?: unknown) =>
      apiRequest(f.app, method, path, cookie, body);

    async function contractor(name: string, inn: string, regimeCode = 'РЕЖ-02') {
      const [row] = await f.t.admin.db
        .insert(schema.contractors)
        .values({
          orgId: f.a.orgId,
          name,
          inn,
          phone: '+996505890076',
          formCode: 'ФС-02',
          regimeCode,
          taxOfficeCode: 'ugns-bishkek-lenin',
          startDate: '2026-01-15',
          responsibleEmployeeId: f.people['acc-a']!.employeeId,
        })
        .returning({ id: schema.contractors.id });
      return row!.id;
    }

    /** Патент «По сроку в днях»: первая строка — с `start`, срок `days`. */
    async function patent(name: string, inn: string, start: string, days = 30) {
      const cp = await contractor(name, inn);
      const res = await call('POST', '/api/assignments', owner, {
        contractorId: cp,
        reportTypeCode: 'pat',
        fromMonth: '2026-10-01',
        ownPeriod: 'D',
        ownDays: days,
        fixedAmount: 150_000,
        termStart: start,
        markPast: false,
      });
      expect(res.status, await res.clone().text()).toBe(201);
      return cp;
    }

    const lines = (cp: string) =>
      f.t.admin.db
        .select()
        .from(schema.reports)
        .where(and(eq(schema.reports.contractorId, cp), eq(schema.reports.reportTypeCode, 'pat')))
        .orderBy(asc(schema.reports.periodStart));

    const card = async (id: string, cookie = owner) => {
      const res = await call('GET', `/api/reports/${id}`, cookie);
      expect(res.status, await res.clone().text()).toBe(200);
      return ReportCard.parse(await res.json());
    };

    const term = (id: string, body: unknown, cookie = owner) =>
      call('PATCH', `/api/reports/${id}/term`, cookie, body);

    beforeAll(async () => {
      f = await createStaffFixture();
      await seedAllPlatformDictionaries(f.t.admin.db);
      [owner, acc, ownerB] = await Promise.all([
        signIn(f.app, 'owner-a', TEST_PASSWORD),
        signIn(f.app, 'acc-a', TEST_PASSWORD),
        signIn(f.app, 'owner-b', TEST_PASSWORD),
      ]);
      const connect = await call('POST', '/api/org-report-types/connect', owner, {
        connect: ['pat', 'nds'],
        disconnect: [],
      });
      expect(connect.status, await connect.clone().text()).toBe(200);
    });

    afterAll(async () => {
      await f?.t.drop();
    });

    it('карточка: «Действует по», «изменить срок» — владельцу, без права «Назначать отчёты» — нет', async () => {
      const cp = await patent('ИП Патентный', '20101199000301', '2026-10-20');
      const [line] = await lines(cp);
      expect(line).toMatchObject({ period: 'D', periodStart: '2026-10-20', termDays: 30 });
      const own = await card(line!.id);
      expect(own.term).toEqual({ end: '2026-11-18', afterPaid: false, canChange: true });
      expect(own.periodLabel).toBe('20.10–18.11.2026');
      expect(own.dueDate).toBe('2026-10-20');
      expect((await card(line!.id, acc)).term).toMatchObject({ canChange: false });
    });

    it('«изменить срок»: дата и срок меняются, в истории — было и стало; права, версия, чужая организация', async () => {
      const cp = await patent('ИП Сроков', '20101199000302', '2026-10-21');
      const [line] = await lines(cp);
      // Без права «Назначать отчёты контрагентам» — 403.
      expect(
        (await term(line!.id, { start: '2026-10-25', days: 90, version: line!.version }, acc))
          .status,
      ).toBe(403);
      // Чужая организация отчёта не видит.
      expect(
        (await term(line!.id, { start: '2026-10-25', days: 90, version: line!.version }, ownerB))
          .status,
      ).toBe(404);
      // Срок вне 1–365 — 400.
      expect(
        (await term(line!.id, { start: '2026-10-25', days: 400, version: line!.version })).status,
      ).toBe(400);

      const ok = await term(line!.id, { start: '2026-10-25', days: 90, version: line!.version });
      expect(ok.status, await ok.clone().text()).toBe(200);
      const [after] = await lines(cp);
      expect(after).toMatchObject({
        periodStart: '2026-10-25',
        termDays: 90,
        dueDate: '2026-10-25',
        payDue: '2026-10-25',
      });
      const c = await card(line!.id);
      expect(c.term).toMatchObject({ end: '2027-01-22' });
      expect(c.history.some((h) => h.changes.some((x) => x.field === 'term'))).toBe(true);

      // Старая версия — «запись изменена другим пользователем».
      const stale = await term(line!.id, { start: '2026-10-26', days: 90, version: line!.version });
      expect(stale.status).toBe(409);
    });

    it('оплаченную строку, календарный отчёт и строку у архивного контрагента не меняют; дата второй строки — 409', async () => {
      const cp = await patent('ИП Оплативший', '20101199000303', '2026-10-01');
      const [first] = await lines(cp);
      // Полная оплата: следующая строка — с 31.10.2026, «создана после оплаты прошлой».
      await f.t.admin.db
        .update(schema.reports)
        .set({ paid: 150_000 })
        .where(eq(schema.reports.id, first!.id));
      await withOrgContext(f.t.app.db, { orgId: f.a.orgId, userId: f.a.ownerUserId }, (tx) =>
        createNextTermLine(tx, first!.id),
      );
      const [paid, next] = await lines(cp);
      expect(next).toMatchObject({ periodStart: '2026-10-31', termDays: 30 });
      expect((await card(next!.id)).term).toEqual({
        end: '2026-11-29',
        afterPaid: true,
        canChange: true,
      });
      expect((await card(paid!.id)).term).toMatchObject({ canChange: false });

      const locked = await term(paid!.id, {
        start: '2026-10-02',
        days: 30,
        version: paid!.version,
      });
      expect(locked.status).toBe(409);
      expect(await locked.json()).toMatchObject({ error: { code: 'term_locked' } });

      const dup = await term(next!.id, { start: '2026-10-01', days: 30, version: next!.version });
      expect(dup.status).toBe(409);
      expect(await dup.json()).toMatchObject({ error: { code: 'term_exists' } });

      await f.t.admin.db
        .update(schema.contractors)
        .set({ serviceStatus: 'archived' })
        .where(eq(schema.contractors.id, cp));
      const archived = await term(next!.id, {
        start: '2026-11-01',
        days: 30,
        version: next!.version,
      });
      expect(archived.status).toBe(409);
      expect(await archived.json()).toMatchObject({ error: { code: 'contractor_archived' } });
      expect((await card(next!.id)).term).toMatchObject({ canChange: false });
    });

    it('у календарного отчёта «изменить срок» строки нет: 409 term_not_line, в карточке term — null', async () => {
      const cp = await contractor('ИП Обычный', '20101199000304');
      const res0 = await call('POST', '/api/assignments', owner, {
        contractorId: cp,
        reportTypeCode: 'pat',
        fromMonth: '2026-10-01',
        fixedAmount: 150_000,
        markPast: false,
      });
      expect(res0.status, await res0.clone().text()).toBe(201);
      const all = ReportList.parse(
        await (await call('GET', '/api/reports?tab=all&size=all', owner)).json(),
      ).items;
      const m = all.find((r) => r.contractor.id === cp)!;
      expect(m).toBeDefined();
      expect((await card(m.id)).term ?? null).toBeNull();
      const res = await term(m.id, { start: '2026-10-25', days: 30, version: m.version });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ error: { code: 'term_not_line' } });
    });

    it('«Действует с» на дату отчёта, с которым работали, — 409 term_exists, назначение не меняется', async () => {
      const cp = await contractor('ИП Дата занята', '20101199000309');
      const made = await call('POST', '/api/assignments', owner, {
        contractorId: cp,
        reportTypeCode: 'pat',
        fromMonth: '2026-10-01',
        fixedAmount: 150_000,
        markPast: false,
      });
      expect(made.status, await made.clone().text()).toBe(201);
      const saved = (await made.json()) as { id: string; version: number };
      const [row] = await lines(cp);
      await f.t.admin.db
        .update(schema.reports)
        .set({ status: 'submitted', submittedOn: '2026-10-05' })
        .where(eq(schema.reports.id, row!.id));
      const res = await call('PATCH', `/api/assignments/${saved.id}`, owner, {
        version: saved.version,
        ownPeriod: 'D',
        ownDays: 30,
        termStart: row!.periodStart,
      });
      expect(res.status, await res.clone().text()).toBe(409);
      expect(await res.json()).toMatchObject({ error: { code: 'term_exists' } });
      expect((await lines(cp)).every((l) => l.period === 'M')).toBe(true);
    });

    it('назначение «По сроку в днях»: срок вне 1–365 и вид без признака — 400 с кодом поля', async () => {
      const cp = await contractor('ИП Без срока', '20101199000305');
      const assign = (body: Record<string, unknown>) =>
        call('POST', '/api/assignments', owner, {
          contractorId: cp,
          fromMonth: '2026-10-01',
          ownPeriod: 'D',
          termStart: '2026-10-20',
          markPast: false,
          ...body,
        });
      const code = async (res: Response) => [
        res.status,
        ((await res.json()) as { error: { code: string } }).error.code,
      ];
      // Вне 1–365 — отказ схемы; без срока — проверка назначения.
      for (const days of [0, 366, 15.5]) {
        expect(await code(await assign({ reportTypeCode: 'pat', ownDays: days }))).toEqual([
          400,
          'validation_failed',
        ]);
      }
      expect(await code(await assign({ reportTypeCode: 'pat' }))).toEqual([400, 'term_invalid']);
      expect(await code(await assign({ reportTypeCode: 'pat', ownDays: 30, ownDay: 5 }))).toEqual([
        400,
        'own_invalid',
      ]);
      // НДС — у общего режима; признака «По сроку в днях» у него нет.
      const onr = await contractor('ОсОО Общий режим', '20101199000307', 'РЕЖ-01');
      const nds = await call('POST', '/api/assignments', owner, {
        contractorId: onr,
        reportTypeCode: 'nds',
        fromMonth: '2026-10-01',
        ownPeriod: 'D',
        ownDays: 30,
        termStart: '2026-10-20',
        markPast: false,
      });
      expect(await code(nds)).toEqual([400, 'term_not_allowed']);
      expect(await lines(cp)).toEqual([]);
    });

    it('область «Свои»: строку контрагента другого ответственного не видно и срок не меняется — 404', async () => {
      const cp = await patent('ИП Чужой ответственный', '20101199000306', '2026-10-22');
      const [line] = await lines(cp);
      const chief = await signIn(f.app, 'chief-a', TEST_PASSWORD);
      await withRoleScopes(
        f.t.admin.db,
        f.people['chief-a']!.employeeId,
        { reports: 'own' },
        async () => {
          const res = await term(
            line!.id,
            { start: '2026-10-25', days: 60, version: line!.version },
            chief,
          );
          expect(res.status).toBe(404);
        },
      );
      const [after] = await lines(cp);
      expect(after).toMatchObject({
        periodStart: '2026-10-22',
        termDays: 30,
        version: line!.version,
      });
      // С областью «Все» тот же сотрудник срок меняет.
      const ok = await term(
        line!.id,
        { start: '2026-10-25', days: 60, version: line!.version },
        chief,
      );
      expect(ok.status, await ok.clone().text()).toBe(200);
    });
  },
);
