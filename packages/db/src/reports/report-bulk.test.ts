import { homePlateTarget, RecordNotFoundError, type HomePlate } from '@buhuchet/domain';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from '../client';
import { withOrgContext } from '../context';
import { createContractor, type ContractorFields } from '../contractors/contractors';
import { readHistory } from '../history';
import { createOrganization, type CreatedOrganization } from '../organizations';
import {
  listReportsPage,
  reportPlateTotals,
  type ReportCountPlate,
  type ReportListOptions,
} from './report-list';
import { changeReportsResponsible, markReportsNotRequired } from './report-submit';
import { createAssignment, ReportChangedError, type AssignmentTexts } from './reports';
import { loadReminderData } from '../telegram/telegram-reminders';
import {
  contractors,
  employees,
  files,
  moneyAllocations,
  moneyOperations,
  reports,
  statusHistory,
} from '../schema';
import { seedPermissions, seedRoleTemplates } from '../seed';
import { readSpecJson } from '../spec-data';
import {
  createTestDatabase,
  databaseAvailable,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from '../testing';

/*
 * Аудит 06.12, Н-13: массовые «Не требуется» и «Сменить ответственного» — одна блокировка всех
 * отчётов, одно изменение и пакетная запись истории, а не 4–5 запросов на каждый отчёт. Число
 * обращений к таблице отчётов в транзакции не растёт с числом отчётов (статистика транзакции
 * `pg_stat_xact_user_tables`).
 */

const TODAY = '2026-10-27';
const N = 24;
const ASSIGNMENT_TEXTS: AssignmentTexts = {
  ended: 'Назначение снято',
  restored: 'Назначено снова',
  until: 'Позже «до какого периода»',
  past: 'Создан за прошлый период при назначении',
  pastMarked: 'Создан за прошлый период и отмечен сданным при назначении',
  pastConfirmed: 'Создан за прошлый период и отмечен сданным и подтверждённым при назначении',
  pastConfirmNote: 'Прошлый период отмечен при назначении',
  ownRuleChanged: 'В назначении изменены периодичность или срок — отчёт создан заново',
};

const fields: ContractorFields = {
  name: 'ОсОО «Много отчётов»',
  inn: '03744097401851',
  phone: '+996505890076',
  kind: 'regular',
  formCode: 'ФС-01',
  regimeCode: 'РЕЖ-01',
  regime2Code: null,
  gked: '46.34.0',
  gkedExtra: [],
  taxOfficeCode: null,
  bizSize: 'small',
  benefits: [],
  bases: [],
  responsibleEmployeeId: null,
  head: '',
  contact: '',
  contractNo: '',
  contractDate: null,
  note: '',
  registration: {},
  startDate: '2024-07-16',
  firstMonthMode: 'full',
  feeDay: 15,
  paysTo: 'emp',
  gkedConfirmation: null,
};

describe.skipIf(!databaseAvailable())(
  'Массовые действия с отчётами одним запросом (аудит 06.12, Н-13)',
  () => {
    let db: TestDatabase;
    let org: CreatedOrganization;
    let cp = '';
    let ownerEmployee = '';

    const inOrg = <T>(fn: (tx: Tx) => Promise<T>) =>
      withOrgContext(db.app.db, { orgId: org.orgId, userId: org.ownerUserId }, fn);
    /** Обращения к таблице отчётов в этой транзакции: просмотры по индексу и полные. */
    const scans = async (tx: Tx) => {
      const [row] = await tx.execute<{ n: number }>(
        sql`select (coalesce(idx_scan, 0) + coalesce(seq_scan, 0))::int as n
            from pg_stat_xact_user_tables where relname = 'reports'`,
      );
      return Number(row?.n ?? 0);
    };
    const items = async () => {
      const rows = await inOrg((tx) =>
        tx
          .select({ id: reports.id, version: reports.version })
          .from(reports)
          .where(and(eq(reports.contractorId, cp), eq(reports.reportTypeCode, 'nds'))),
      );
      return rows;
    };

    beforeAll(async () => {
      db = await createTestDatabase();
      const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
      await seedPermissions(db.admin.db, refDB.permissions, { update: false });
      await seedRoleTemplates(db.admin.db, refDB.roleTemplates, { update: false });
      await seedAllPlatformDictionaries(db.admin.db);
      org = await createOrganization(db.app.db, {
        name: 'Организация Н-13',
        inn: '01811201810456',
        slug: 'bulk-n13',
        owner: { fullName: 'Владелец', login: 'bulk-n13-owner', passwordHash: 'x' },
      });
      ownerEmployee = org.ownerEmployeeId;
      cp = await inOrg((tx) => createContractor(tx, org.orgId, fields, null));
      await inOrg((tx) =>
        createAssignment(
          tx,
          {
            contractorId: cp,
            reportTypeCode: 'nds',
            fromMonth: '2026-10-01',
            untilMonth: null,
            responsibleEmployeeId: null,
            rate: '12 %',
            enRates: [],
            rateAdditions: [],
            dueDay: null,
            ownPeriod: null,
            ownDay: null,
            ownMonth: null,
            fixedAmount: null,
            note: '',
          },
          {
            today: TODAY,
            scope: undefined,
            markPast: false,
            confirm: false,
            texts: ASSIGNMENT_TEXTS,
          },
        ),
      );
      // Ещё отчёты за прошлые месяцы — копии октябрьского с другим периодом.
      const [oct] = await db.admin.db
        .select()
        .from(reports)
        .where(and(eq(reports.contractorId, cp), eq(reports.periodStart, '2026-10-01')));
      const { id: _id, ...base } = oct!;
      const have = (await items()).length;
      await db.admin.db.insert(reports).values(
        Array.from({ length: N - have }, (_, i) => {
          const month = `${2024 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01`;
          return { ...base, periodStart: month };
        }),
      );
      expect((await items()).length).toBe(N);
    });

    afterAll(async () => {
      await db?.drop();
    });

    it('Н-21: числа плашек «Сводки» одним запросом равны числам их списков', async () => {
      const options = (tab: ReportListOptions['tab']): ReportListOptions => ({
        t: (key) => key,
        today: '2027-03-01',
        scope: undefined,
        tab,
        quick: 'all',
        week: 'week',
        waiting: { confirm: true, own: null },
        taxpay: true,
      });
      // Плашки «Главной» — с теми же фильтрами и вкладками, что в `reportParts` (home/summary.ts).
      const ctx = {
        week: { from: '2027-03-01', to: '2027-03-07' },
        today: '2027-03-01',
        tasksAll: true,
      };
      const plate = (p: HomePlate): ReportCountPlate => {
        const target = homePlateTarget(p, ctx);
        return {
          filters: target.filters,
          options: options(target.tab as ReportListOptions['tab']),
        };
      };
      const keys = ['ovr', 'ovp', 'wks', 'wkp', 'wait', 'all'] as const;
      const plates: Record<(typeof keys)[number], ReportCountPlate> = {
        ovr: plate('ovr'),
        ovp: plate('ovp'),
        wks: plate('wks'),
        wkp: plate('wkp'),
        wait: plate('wait'),
        all: { filters: {}, options: options('all') },
      };
      const { totals, n } = await inOrg(async (tx) => {
        const before = await scans(tx);
        const totals = await reportPlateTotals(tx, plates);
        return { totals, n: (await scans(tx)) - before };
      });
      expect(n).toBe(1);
      for (const key of keys) {
        const page = await inOrg((tx) =>
          listReportsPage(
            tx,
            { sort: undefined, page: 1, size: 25, filters: plates[key].filters },
            plates[key].options,
          ),
        );
        expect(totals[key]).toEqual({ count: page.total, left: page.totals.left ?? 0 });
      }
      expect(totals.ovr!.count).toBe(N);
    });

    it('Н-9: «Уплата» без суммы после срока оплаты — «Оплата просрочена», и в выборке напоминаний', async () => {
      const [one] = await items();
      const [was] = await db.admin.db.select().from(reports).where(eq(reports.id, one!.id));
      await db.admin.db
        .update(reports)
        .set({ act: 'pay', amount: null, payDue: '2026-11-20' })
        .where(eq(reports.id, one!.id));
      try {
        const options: ReportListOptions = {
          t: (key) => key,
          today: '2026-11-21',
          scope: undefined,
          tab: 'all',
          quick: 'all',
          waiting: { confirm: true, own: null },
          taxpay: true,
        };
        const row = async (today: string, taxpay = true) =>
          (
            await inOrg((tx) =>
              listReportsPage(
                tx,
                { sort: undefined, page: 1, size: 100, filters: {} },
                {
                  ...options,
                  today,
                  taxpay,
                },
              ),
            )
          ).rows.find((r) => r.id === one!.id);
        expect((await row('2026-11-21'))?.payOverdue).toBe(true);
        expect((await row('2026-11-20'))?.payOverdue).toBe(false);
        expect((await row('2026-11-21', false))?.payOverdue).toBe(false);
        // Напоминание «Укажите сумму к уплате»: отчёт попадает в выборку за неделю до срока и после.
        for (const day of ['2026-11-13', '2026-12-10']) {
          const data = await inOrg((tx) => loadReminderData(tx, day));
          expect(data.reports.map((r) => r.id)).toContain(one!.id);
        }
      } finally {
        await db.admin.db
          .update(reports)
          .set({ act: was!.act, amount: was!.amount, payDue: was!.payDue })
          .where(eq(reports.id, one!.id));
      }
    });

    it('Н-13: пачка проверяется целиком — чужой, вне области, не тот номер, устаревшая версия или повтор номера отменяют всё', async () => {
      const list = await items();
      const [a, b] = list;
      // Отчёт другой организации: RLS его не показывает — «не найден».
      const other = await createOrganization(db.app.db, {
        name: 'Организация Н-13, чужая',
        inn: '01811201810457',
        slug: 'bulk-n13-other',
        owner: { fullName: 'Владелец', login: 'bulk-n13-other', passwordHash: 'x' },
      });
      const cpOther = await withOrgContext(
        db.app.db,
        { orgId: other.orgId, userId: other.ownerUserId },
        (tx) => createContractor(tx, other.orgId, fields, null),
      );
      const [base] = await db.admin.db.select().from(reports).where(eq(reports.id, a!.id));
      const { id: _id, ...copy } = base!;
      const [foreign] = await db.admin.db
        .insert(reports)
        .values({
          ...copy,
          orgId: other.orgId,
          contractorId: cpOther,
          assignmentId: null,
          responsibleEmployeeId: null,
        })
        .returning({ id: reports.id, version: reports.version });
      const cases: [string, { id: string; version: number }[], unknown, object?][] = [
        ['чужая организация', [a!, foreign!], RecordNotFoundError],
        ['нет такого', [a!, { id: randomUUID(), version: 1 }], RecordNotFoundError],
        ['не номер', [a!, { id: 'x', version: 1 }], RecordNotFoundError],
        ['устаревшая версия', [a!, { id: b!.id, version: b!.version + 1 }], ReportChangedError],
        ['повтор номера', [a!, a!], ReportChangedError],
        // Область «Свои»: отчёт другого ответственного — «не найден».
        [
          'вне области',
          [a!],
          RecordNotFoundError,
          { scope: eq(reports.responsibleEmployeeId, randomUUID()) },
        ],
      ];
      for (const [name, batch, error, extra] of cases) {
        const scope = (extra as { scope?: never } | undefined)?.scope;
        await expect(
          inOrg((tx) => markReportsNotRequired(tx, batch, { scope, confirmOn: true })),
          name,
        ).rejects.toBeInstanceOf(error);
        await expect(
          inOrg((tx) => changeReportsResponsible(tx, batch, ownerEmployee, { scope })),
          name,
        ).rejects.toBeInstanceOf(error);
      }
      // Ничего не изменилось: версии те же, шагов «Не требуется» нет.
      expect(await items()).toEqual(list);
      expect(
        await db.admin.db
          .select()
          .from(statusHistory)
          .where(
            and(
              eq(statusHistory.toStatus, 'not_required'),
              inArray(
                statusHistory.entityId,
                list.map((x) => x.id),
              ),
            ),
          ),
      ).toHaveLength(0);
    });

    it('Н-99: столбец «Файлов» — число готовых файлов отчёта, отбор и сортировка по нему', async () => {
      const [one] = await items();
      const file = (state: 'ready' | 'pending', sourceKind = 'report') => ({
        id: randomUUID(),
        orgId: org.orgId,
        sourceKind,
        sourceId: one!.id,
        contractorId: cp,
        name: `н99-${state}.pdf`,
        contentType: 'application/pdf',
        sizeBytes: 10,
        storageKey: `org/${org.orgId}/files/${randomUUID()}`,
        state,
        createdBy: org.ownerUserId,
      });
      const rows = [file('ready'), file('ready'), file('pending'), file('ready', 'contractor')];
      await db.admin.db.insert(files).values(rows);
      try {
        const page = (query: Parameters<typeof listReportsPage>[1]) =>
          inOrg((tx) =>
            listReportsPage(tx, query, {
              t: (key) => key,
              today: TODAY,
              scope: undefined,
              tab: 'all',
              quick: 'all',
              waiting: { confirm: true, own: null },
              taxpay: true,
            }),
          );
        const all = await page({
          sort: { key: 'rfiles', dir: 'desc' },
          page: 1,
          size: 100,
          filters: {},
        });
        expect(all.rows[0]).toMatchObject({ id: one!.id, fileCount: 2 });
        expect(all.rows.slice(1).every((r) => r.fileCount === 0)).toBe(true);
        const two = await page({
          sort: undefined,
          page: 1,
          size: 100,
          filters: { rfiles: { type: 'num', from: 1, to: null } },
        });
        expect(two.rows.map((r) => r.id)).toEqual([one!.id]);
      } finally {
        await db.admin.db.delete(files).where(eq(files.sourceId, one!.id));
      }
    });

    it('«Сменить ответственного» у N отчётов — обращений к отчётам не больше пяти, история у каждого', async () => {
      const list = await items();
      const { result, n } = await inOrg(async (tx) => {
        const before = await scans(tx);
        const result = await changeReportsResponsible(tx, list, ownerEmployee, {
          scope: undefined,
        });
        return { result, n: (await scans(tx)) - before };
      });
      expect(result).toEqual({ done: N, skipped: 0 });
      expect(n).toBeLessThanOrEqual(5);
      const history = await inOrg((tx) => readHistory(tx, 'report', list[0]!.id));
      expect(history.at(-1)).toMatchObject({
        changes: [
          { field: 'responsibleEmployeeId', from: null, to: ownerEmployee },
          { field: 'bulk', to: true },
        ],
      });
    });

    it('Н-8: «Не требуется» массово пропускает отчёт с оплатой или разнесённым поступлением', async () => {
      const list = await items();
      const [paid, alloc] = list;
      await db.admin.db.update(reports).set({ paid: 100_00 }).where(eq(reports.id, paid!.id));
      const [op] = await db.admin.db
        .insert(moneyOperations)
        .values({
          orgId: org.orgId,
          contractorId: cp,
          kind: 'in',
          amount: 500_00,
          total: 500_00,
          opDate: TODAY,
          holderKind: 'org',
        })
        .returning();
      await db.admin.db.insert(moneyAllocations).values({
        orgId: org.orgId,
        operationId: op!.id,
        reportId: alloc!.id,
        amount: 500_00,
      });
      try {
        const fresh = (await items()).filter((x) => x.id === paid!.id || x.id === alloc!.id);
        const out = await inOrg((tx) =>
          markReportsNotRequired(tx, fresh, { scope: undefined, confirmOn: true }),
        );
        expect(out).toEqual({ done: 0, skipped: 2 });
      } finally {
        // Вернуть как было для теста ниже: поступление убрано, оплата снята.
        await db.admin.db.delete(moneyAllocations).where(eq(moneyAllocations.operationId, op!.id));
        await db.admin.db.delete(moneyOperations).where(eq(moneyOperations.id, op!.id));
        await db.admin.db.update(reports).set({ paid: 0 }).where(eq(reports.id, paid!.id));
      }
    });

    it('«Не требуется» у N отчётов — обращений к отчётам не больше пяти, история статусов у каждого', async () => {
      const list = await items();
      const { result, n } = await inOrg(async (tx) => {
        const before = await scans(tx);
        const result = await markReportsNotRequired(tx, list, {
          scope: undefined,
          confirmOn: true,
        });
        return { result, n: (await scans(tx)) - before };
      });
      expect(result).toEqual({ done: N, skipped: 0 });
      expect(n).toBeLessThanOrEqual(5);
      const steps = await db.admin.db
        .select()
        .from(statusHistory)
        .where(eq(statusHistory.toStatus, 'not_required'));
      expect(steps.length).toBe(N);
      // Повтор: всё уже «Не требуется» — пропущено, ничего не пишется.
      const again = await items();
      expect(
        await inOrg((tx) =>
          markReportsNotRequired(tx, again, { scope: undefined, confirmOn: true }),
        ),
      ).toEqual({ done: 0, skipped: N });
    });

    it('аудит полей (доработки 20.12.2026, П5): ответственный и обслуживание контрагента, как создан, причина исправления, отмечен сданным', async () => {
      const [oct] = await db.admin.db
        .select()
        .from(reports)
        .where(and(eq(reports.contractorId, cp), eq(reports.periodStart, '2026-10-01')));
      const { id: _id, ...base } = oct!;
      const at = new Date('2026-10-20T05:30:00Z');
      const [fix, manual] = await db.admin.db
        .insert(reports)
        .values([
          { ...base, periodStart: '2023-01-01', status: 'needs_fix' },
          {
            ...base,
            periodStart: '2023-02-01',
            assignmentId: null,
            status: 'submitted',
            submittedOn: '2026-10-20',
            submittedAt: at,
          },
        ])
        .returning({ id: reports.id });
      // Причина — последнего возврата на исправление.
      const back = (reason: string, when: string) => ({
        orgId: org.orgId,
        scale: 'report' as const,
        entityId: fix!.id,
        fromStatus: 'submitted',
        toStatus: 'needs_fix',
        reason,
        at: new Date(when),
      });
      await db.admin.db
        .insert(statusHistory)
        .values([
          back('Старая причина', '2026-10-01T03:00:00Z'),
          back('Неверная сумма НДС', '2026-10-21T03:00:00Z'),
        ]);
      await db.admin.db
        .update(contractors)
        .set({ responsibleEmployeeId: ownerEmployee, serviceStatus: 'paused' })
        .where(eq(contractors.id, cp));
      const page = (query: Parameters<typeof listReportsPage>[1]) =>
        inOrg((tx) =>
          listReportsPage(tx, query, {
            t: (key) => key,
            today: TODAY,
            scope: undefined,
            tab: 'all',
            quick: 'all',
            waiting: { confirm: true, own: null },
            taxpay: true,
          }),
        );
      const [owner] = await db.admin.db
        .select({ name: employees.shortName })
        .from(employees)
        .where(eq(employees.id, ownerEmployee));
      const fixed = await page({
        sort: undefined,
        page: 1,
        size: 100,
        filters: { fixReason: { type: 'text', q: 'НДС' } },
      });
      expect(fixed.rows).toHaveLength(1);
      expect(fixed.rows[0]).toMatchObject({
        id: fix!.id,
        fixReason: 'Неверная сумма НДС',
        createdHow: 'auto',
        cpResponsible: owner!.name,
        cpService: 'paused',
      });
      const byHand = await page({
        sort: { key: 'submittedAt', dir: 'desc' },
        page: 1,
        size: 100,
        filters: { createdHow: { type: 'enum', vals: ['manual'] } },
      });
      expect(byHand.rows.map((r) => [r.id, r.createdHow, r.fixReason])).toEqual([
        [manual!.id, 'manual', null],
      ]);
      expect(byHand.rows[0]!.submittedAt).toEqual(at);
    });
  },
);
