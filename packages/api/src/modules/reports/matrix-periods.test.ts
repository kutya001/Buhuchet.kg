import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import {
  AssignmentPeriods,
  AssignmentSaved,
  ContractorHistory,
  ReportList,
  ReportMatrix,
} from '@buhuchet/shared';
import { and, eq, or } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

// Сегодня в тестах — 18.10.2026 (`createTestDeps`). Окно «С какого периода создавать отчёты?» галочки
// «Кто что сдаёт» (доработки 03.12.2026; прототип v184 mxAsgDlg).
describe.skipIf(!databaseAvailable())(
  '«Кто что сдаёт»: окно «С какого периода создавать отчёты?»',
  () => {
    let f: Fixture;
    let owner: string;
    let hr: string;
    let senior: string;
    let ownerB: string;
    let cpA = '';
    let cpPause = '';
    let cpNew = '';
    let cpB = '';

    const employee = (login: string) => f.people[login]!.employeeId;
    const periods = (cookie: string, cp: string, type: string, fromMonth?: string) =>
      apiRequest(
        f.app,
        'GET',
        `/api/assignments/periods?contractorId=${cp}&reportTypeCode=${type}${fromMonth ? `&fromMonth=${fromMonth}` : ''}`,
        cookie,
      );
    const read = async (res: Response) => {
      expect(res.status, await res.clone().text()).toBe(200);
      return AssignmentPeriods.parse(await res.json());
    };
    const assign = (cookie: string, body: Record<string, unknown>) =>
      apiRequest(f.app, 'POST', '/api/assignments', cookie, body);
    const reportsOf = async (cp: string, type: string) => {
      const res = await apiRequest(f.app, 'GET', '/api/reports?size=all', owner);
      return ReportList.parse(await res.json())
        .items.filter((r) => r.contractor.id === cp && r.type.code === type)
        .map((r) => [r.periodStart, r.status])
        .sort((a, b) => a[0]!.localeCompare(b[0]!));
    };

    /** Поле `past` записей истории «Назначен отчёт» контрагента. */
    const pastChanges = async (cp: string) => {
      const history = await apiRequest(f.app, 'GET', `/api/contractors/${cp}/history`, owner);
      expect(history.status).toBe(200);
      return ContractorHistory.parse(await history.json())
        .items.filter((e) => e.entity === 'assignment' && e.action === 'create')
        .map((e) => e.changes.find((c) => c.field === 'past')?.to);
    };

    async function contractor(orgId: string, name: string, inn: string, startDate: string) {
      const [row] = await f.t.admin.db
        .insert(schema.contractors)
        .values({
          orgId,
          name,
          inn,
          phone: '+996505890076',
          formCode: 'ФС-01',
          regimeCode: 'РЕЖ-01',
          startDate,
          responsibleEmployeeId: employee(orgId === f.a.orgId ? 'acc-a' : 'acc-b'),
        })
        .returning({ id: schema.contractors.id });
      return row!.id;
    }

    beforeAll(async () => {
      f = await createStaffFixture();
      await seedAllPlatformDictionaries(f.t.admin.db);
      // «Кадры» (область «Свои») получают право назначать отчёты — для проверки области.
      await f.t.admin.db
        .insert(schema.rolePermissions)
        .values({ orgId: f.a.orgId, roleId: f.roleIds.hr, permissionId: 'assign' });
      [owner, hr, senior, ownerB] = await Promise.all([
        signIn(f.app, 'owner-a', TEST_PASSWORD),
        signIn(f.app, 'hr-a', TEST_PASSWORD),
        signIn(f.app, 'senior-a', TEST_PASSWORD),
        signIn(f.app, 'owner-b', TEST_PASSWORD),
      ]);
      for (const [cookie, codes] of [
        [owner, ['soc', 'nspq', 'utli', 'opu', 'pat']],
        [ownerB, ['soc']],
      ] as const) {
        const res = await apiRequest(f.app, 'POST', '/api/org-report-types/connect', cookie, {
          connect: codes,
          disconnect: [],
        });
        expect(res.status, await res.clone().text()).toBe(200);
      }
      cpA = await contractor(f.a.orgId, 'ОсОО «Ала-Тоо Трейд»', '03744097401851', '2026-01-15');
      cpPause = await contractor(f.a.orgId, 'ОсОО «Пауза»', '03744097401853', '2026-01-15');
      cpNew = await contractor(f.a.orgId, 'ОсОО «Новый»', '03744097401854', '2026-10-05');
      cpB = await contractor(f.b.orgId, 'ОсОО «Бишкек»', '03744097401852', '2026-01-15');
      // «Пауза» не обслуживалась в апреле и мае: обслуживание январь — март, с июня — дальше.
      await f.t.admin.db
        .update(schema.contractorServicePeriods)
        .set({ toMonth: '2026-03-01' })
        .where(eq(schema.contractorServicePeriods.contractorId, cpPause));
      await f.t.admin.db.insert(schema.contractorServicePeriods).values({
        orgId: f.a.orgId,
        contractorId: cpPause,
        fromMonth: '2026-06-01',
      });
    });

    afterAll(async () => {
      await f?.t.drop();
    });

    it('сетка: разовый вид, внутренняя отчётность и вид с периодом у назначения — сразу, остальные — через окно', async () => {
      const res = await apiRequest(f.app, 'GET', '/api/reports/matrix', owner);
      expect(res.status, await res.clone().text()).toBe(200);
      const direct = Object.fromEntries(
        ReportMatrix.parse(await res.json()).types.map((x) => [x.code, x.direct]),
      );
      expect(direct).toMatchObject({ soc: false, nspq: false, utli: true, opu: true, pat: true });
    });

    it('прошлые периоды: 12 месяцев, не раньше начала обслуживания; что будет создано и сроки', async () => {
      const cur = await read(await periods(owner, cpA, 'soc'));
      expect(cur.current).toEqual({ periodStart: '2026-10-01', label: 'октябрь 2026' });
      // Обслуживание с 15.01.2026: январь — последний прошлый месяц, декабрь 2025 уже не предлагается.
      expect(cur.past.map((p) => p.periodStart)).toEqual([
        '2026-09-01',
        '2026-08-01',
        '2026-07-01',
        '2026-06-01',
        '2026-05-01',
        '2026-04-01',
        '2026-03-01',
        '2026-02-01',
        '2026-01-01',
      ]);
      expect(cur.past[0]!.label).toBe('сентябрь 2026');
      expect(cur.since).toBe('2026-01-15');

      const old = await read(await periods(owner, cpA, 'soc', '2026-08-01'));
      expect(old.past).toEqual(cur.past);
      expect(old.created.slice(0, 2)).toEqual([
        expect.objectContaining({ periodStart: '2026-08-01', label: 'август 2026', late: true }),
        // Срок за сентябрь — 20.10.2026: ещё не прошёл, не «просрочен», и окно об этом подсказывает.
        expect.objectContaining({ periodStart: '2026-09-01', due: '2026-10-20', late: false }),
      ]);
      expect(cur.nearDue).toBe('2026-10-20');
      expect(old.created.slice(2).every((r) => r.periodStart >= '2026-10-01' && !r.late)).toBe(
        true,
      );
      // С текущего — то, что создаёт галочка до доработки: без прошлых месяцев.
      expect(cur.created.every((r) => r.periodStart >= '2026-10-01')).toBe(true);
    });

    it('квартал: срок отчёта за ближайший прошлый ещё не прошёл — подсказка; «Назначить» делает его прошлым', async () => {
      const view = await read(await periods(owner, cpA, 'nspq'));
      expect(view.current.label).toBe('IV квартал 2026');
      expect(view.past.map((p) => [p.periodStart, p.label])).toEqual([
        ['2026-07-01', 'III квартал 2026'],
        ['2026-04-01', 'II квартал 2026'],
        ['2026-01-01', 'I квартал 2026'],
      ]);
      // Срок за III квартал — 20.10.2026, ещё не прошёл.
      expect(view.nearDue).toBe('2026-10-20');

      const res = await assign(owner, {
        contractorId: cpA,
        reportTypeCode: 'nspq',
        fromMonth: '2026-07-01',
        markPast: true,
        matrix: true,
      });
      expect(res.status, await res.clone().text()).toBe(201);
      expect(AssignmentSaved.parse(await res.json())).toMatchObject({ past: 1 });
      // III квартал отмечен сданным, хотя срок ещё не наступил, — как в прототипе.
      expect((await reportsOf(cpA, 'nspq'))[0]).toEqual(['2026-07-01', 'submitted']);
      // В истории — «с периода «III квартал 2026»; отчётов за прошлые периоды: 1 (отмечены сданными)».
      expect(await pastChanges(cpA)).toContainEqual({ n: 1, period: 'Q', marked: true });
    });

    it('«Назначить» с прошлого месяца: прошлые «К сдаче», в истории — с какого месяца и сколько', async () => {
      const res = await assign(owner, {
        contractorId: cpA,
        reportTypeCode: 'soc',
        fromMonth: '2026-08-01',
        markPast: false,
        matrix: true,
      });
      expect(res.status, await res.clone().text()).toBe(201);
      expect(AssignmentSaved.parse(await res.json())).toMatchObject({ past: 2 });
      const rows = await reportsOf(cpA, 'soc');
      expect(rows.slice(0, 2)).toEqual([
        ['2026-08-01', 'todo'],
        ['2026-09-01', 'todo'],
      ]);

      expect(await pastChanges(cpA)).toContainEqual({ n: 2, period: 'M', marked: false });

      // Вид уже назначен — 409, окно показывает ошибку.
      const again = await assign(owner, {
        contractorId: cpA,
        reportTypeCode: 'soc',
        fromMonth: '2026-08-01',
        matrix: true,
      });
      expect(again.status).toBe(409);
    });

    it('периоды без обслуживания не создаются; прошлых периодов нет — «С прошлого» нечего выбрать', async () => {
      const view = await read(await periods(owner, cpPause, 'soc', '2026-03-01'));
      expect(view.created.map((r) => r.periodStart).filter((s) => s < '2026-10-01')).toEqual([
        '2026-03-01',
        '2026-06-01',
        '2026-07-01',
        '2026-08-01',
        '2026-09-01',
      ]);
      const res = await assign(owner, {
        contractorId: cpPause,
        reportTypeCode: 'soc',
        fromMonth: '2026-03-01',
        markPast: false,
        matrix: true,
      });
      expect(AssignmentSaved.parse(await res.json())).toMatchObject({ past: 5 });
      expect((await reportsOf(cpPause, 'soc')).map((r) => r[0]).slice(0, 5)).toEqual([
        '2026-03-01',
        '2026-06-01',
        '2026-07-01',
        '2026-08-01',
        '2026-09-01',
      ]);

      // Обслуживание с 05.10.2026: сентябрь закончился раньше — прошлых периодов нет.
      const fresh = await read(await periods(owner, cpNew, 'soc'));
      expect(fresh.past).toEqual([]);
      expect(fresh.nearDue).toBeNull();
      expect(fresh.since).toBe('2026-10-05');
    });

    it('неверные данные: период не из окна, вид без окна, «Назначить» окна без периода — 400', async () => {
      expect((await periods(owner, cpNew, 'soc', '2026-09-01')).status).toBe(400);
      expect((await periods(owner, cpA, 'soc', '2025-12-01')).status).toBe(400);
      expect((await periods(owner, cpA, 'soc', '2026-09-15')).status).toBe(400);
      expect((await periods(owner, cpA, 'utli')).status).toBe(400);
      expect((await periods(owner, cpA, 'opu')).status).toBe(400);
      expect((await periods(owner, cpA, 'pat')).status).toBe(400);
      expect((await periods(owner, 'нет', 'soc')).status).toBe(400);
      for (const fromMonth of [null, '2025-12-01']) {
        const res = await assign(owner, {
          contractorId: cpNew,
          reportTypeCode: 'soc',
          fromMonth,
          matrix: true,
        });
        expect(res.status, await res.clone().text()).toBe(400);
      }
      for (const reportTypeCode of ['utli', 'pat']) {
        const direct = await assign(owner, {
          contractorId: cpNew,
          reportTypeCode,
          fromMonth: '2026-09-01',
          matrix: true,
        });
        expect(direct.status, reportTypeCode).toBe(400);
      }
      // Прошлые кварталы у «Паузы» есть (I–III), но этих в окне нет: до начала обслуживания и не начало
      // квартала.
      for (const fromMonth of ['2025-10-01', '2026-08-01']) {
        const res = await assign(owner, {
          contractorId: cpPause,
          reportTypeCode: 'nspq',
          fromMonth,
          matrix: true,
        });
        expect(res.status, fromMonth).toBe(400);
      }
      // Отказ ничего не назначил.
      const left = await f.t.admin.db
        .select({ id: schema.assignments.id })
        .from(schema.assignments)
        .where(
          or(
            eq(schema.assignments.contractorId, cpNew),
            and(
              eq(schema.assignments.contractorId, cpPause),
              eq(schema.assignments.reportTypeCode, 'nspq'),
            ),
          ),
        );
      expect(left).toEqual([]);
    });

    it('вид не подключён, контрагент в архиве или разовый — 409', async () => {
      expect((await periods(owner, cpA, 'nds')).status).toBe(409);
      const cpArch = await contractor(f.a.orgId, 'ОсОО «Архив»', '03744097401855', '2026-01-15');
      const cpOnce = await contractor(f.a.orgId, 'ОсОО «Разовый»', '03744097401856', '2026-01-15');
      await f.t.admin.db
        .update(schema.contractors)
        .set({ serviceStatus: 'archived' })
        .where(eq(schema.contractors.id, cpArch));
      await f.t.admin.db
        .update(schema.contractors)
        .set({ kind: 'oneoff' })
        .where(eq(schema.contractors.id, cpOnce));
      for (const [cp, code] of [
        [cpArch, 'contractor_archived'],
        [cpOnce, 'contractor_oneoff'],
      ] as const) {
        const res = await periods(owner, cp, 'soc');
        expect(res.status).toBe(409);
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe(code);
        const post = await assign(owner, {
          contractorId: cp,
          reportTypeCode: 'soc',
          fromMonth: '2026-09-01',
          matrix: true,
        });
        expect(post.status).toBe(409);
      }
    });

    it('право, область «Свои» и чужая организация', async () => {
      // У старшего бухгалтера нет права «Назначать отчёты контрагентам».
      expect((await periods(senior, cpA, 'soc')).status).toBe(403);
      // У «Кадров» область «Свои»: контрагент бухгалтера для них чужой.
      expect((await periods(hr, cpA, 'soc')).status).toBe(404);
      // Контрагент другой организации не виден.
      expect((await periods(ownerB, cpA, 'soc')).status).toBe(404);
      expect((await periods(owner, cpB, 'soc')).status).toBe(404);
      const res = await assign(ownerB, {
        contractorId: cpA,
        reportTypeCode: 'soc',
        fromMonth: '2026-09-01',
        matrix: true,
      });
      expect(res.status).toBe(404);
      expect((await apiRequest(f.app, 'GET', '/api/assignments/periods')).status).toBe(401);
    });
  },
);
