import { readFileSync } from 'node:fs';
import { formatText, UI_TEXTS } from '@buhuchet/domain';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from '../client';
import { withOrgContext } from '../context';
import { createContractor, type ContractorFields } from '../contractors/contractors';
import { readHistory } from '../history';
import { syncPaymentState } from '../money/money-tax';
import { createOrganization, type CreatedOrganization } from '../organizations';
import {
  createAssignment,
  redueContractorReports,
  updateAssignment,
  type AssignmentTexts,
} from './reports';
import { redueAllOrgs, type CatalogRedueTexts } from './reports-redue';
import {
  claimDuesRecalc,
  cleanupDuesRecalcs,
  ensureScheduleRecalc,
  finishDuesRecalc,
} from './dues-recalcs';
import { assignments, duesRecalcs, reports } from '../schema';
import { seedPermissions, seedRoleTemplates } from '../seed';
import { readSpecJson } from '../spec-data';
import {
  createTestDatabase,
  databaseAvailable,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from '../testing';

/*
 * Аудит 06.12, Н-7: пересчёт сроков (календарь, правило вида, статус, назначение) у налога, который
 * платят долями («Имущество нежил.», график 20.03, 20.06, 20.09, 20.12), не возвращает срок оплаты к
 * первому платежу после оплаты первой доли — иначе ложная «Оплата просрочена» и напоминание.
 */

const CREATED = '2026-02-10';
const LATER = '2026-04-01';
const t = (key: string) => formatText((UI_TEXTS as Record<string, { ru: string }>)[key]!.ru);
const TEXTS: CatalogRedueTexts = {
  byType: t('pdicts.dues.reason.type'),
  byCalendar: t('pdicts.dues.reason.calendar'),
  bySchedule: t('pdicts.dues.reason.schedule'),
  byStatus: t('report.reason.due_status'),
  byStatusDropped: t('report.reason.due_catalog_dropped'),
  byCatalog: t('report.reason.due_catalog'),
};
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
  name: 'ОсОО «Имущество»',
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

describe.skipIf(!databaseAvailable())('Пересчёт сроков у налога долями (аудит 06.12, Н-7)', () => {
  let db: TestDatabase;
  let org: CreatedOrganization;
  let cp = '';
  let reportId = '';

  const inOrg = <T>(fn: (tx: Tx) => Promise<T>) =>
    withOrgContext(db.app.db, { orgId: org.orgId, userId: org.ownerUserId }, fn);
  const report = async () => {
    const [r] = await inOrg((tx) => tx.select().from(reports).where(eq(reports.id, reportId)));
    return r!;
  };
  /** Запрос «было — станет» для заказчика до выпуска (`audit/pay-due-preview-06-12.sql`), владельцем схемы. */
  const preview = async () => {
    const text = readFileSync(
      new URL('../audit/pay-due-preview-06-12.sql', import.meta.url),
      'utf8',
    );
    const rows = await db.admin.db.execute<{
      contractor: string;
      report_type: string;
      period: string;
      sum_som: string;
      paid_som: string;
      pay_due_was: string;
      pay_due_becomes: string;
    }>(sql.raw(text));
    return rows
      .filter((r) => r.contractor === fields.name)
      .map((r) =>
        [r.report_type, r.period, r.sum_som, r.paid_som, r.pay_due_was, r.pay_due_becomes].join(
          ' | ',
        ),
      );
  };

  beforeAll(async () => {
    db = await createTestDatabase();
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    await seedPermissions(db.admin.db, refDB.permissions, { update: false });
    await seedRoleTemplates(db.admin.db, refDB.roleTemplates, { update: false });
    await seedAllPlatformDictionaries(db.admin.db);
    org = await createOrganization(db.app.db, {
      name: 'Организация Н-7',
      inn: '01811201810456',
      slug: 'redue-inst',
      owner: { fullName: 'Владелец', login: 'redue-inst-owner', passwordHash: 'x' },
    });
    cp = await inOrg((tx) => createContractor(tx, org.orgId, fields, null));
    await inOrg((tx) =>
      createAssignment(
        tx,
        {
          contractorId: cp,
          reportTypeCode: 'imn',
          fromMonth: '2026-01-01',
          untilMonth: null,
          responsibleEmployeeId: null,
          rate: null,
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
          today: CREATED,
          scope: undefined,
          markPast: false,
          confirm: false,
          texts: ASSIGNMENT_TEXTS,
        },
      ),
    );
    const [r] = await inOrg((tx) =>
      tx
        .select()
        .from(reports)
        .where(and(eq(reports.contractorId, cp), eq(reports.reportTypeCode, 'imn'))),
    );
    reportId = r!.id;
    expect(r!.payDue).toBe('2026-03-23');
    // Сумма 40 000 сом, первая доля 10 000 оплачена: срок — второго платежа.
    await db.admin.db
      .update(reports)
      .set({ amount: 4000000, paid: 1000000 })
      .where(eq(reports.id, reportId));
    await inOrg((tx) => syncPaymentState(tx, reportId));
    expect((await report()).payDue).toBe('2026-06-22');
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('правка календаря, правила вида и статусов не возвращают срок к первому платежу', async () => {
    for (const scope of [
      { kind: 'calendar' as const },
      { kind: 'types' as const, codes: ['imn'] },
    ]) {
      const summary = await redueAllOrgs(db.app.db, scope, LATER, { write: true, texts: TEXTS });
      expect(summary.reports).toBe(0);
      expect((await report()).payDue).toBe('2026-06-22');
    }
    const history = await inOrg((tx) => readHistory(tx, 'report', reportId));
    expect(history.flatMap((x) => x.changes ?? []).filter((x) => x.field === 'payDue')).toEqual([]);
  });

  it('пересчёт по статусам контрагента и правка назначения не возвращают срок к первому платежу', async () => {
    await inOrg((tx) => syncPaymentState(tx, reportId));
    expect((await report()).payDue).toBe('2026-06-22');
    expect(
      await inOrg((tx) =>
        redueContractorReports(tx, cp, LATER, {
          was: () => null,
          texts: {
            byStatus: TEXTS.byStatus,
            byCatalog: TEXTS.byCatalog,
            byCatalogDropped: TEXTS.byStatusDropped,
          },
        }),
      ),
    ).toBe(0);
    expect((await report()).payDue).toBe('2026-06-22');
    const [a] = await inOrg((tx) =>
      tx.select().from(assignments).where(eq(assignments.contractorId, cp)),
    );
    await inOrg((tx) =>
      updateAssignment(
        tx,
        a!.id,
        { note: 'правка' },
        {
          version: a!.version,
          today: LATER,
          scope: undefined,
          markPast: false,
          confirm: false,
          texts: ASSIGNMENT_TEXTS,
        },
      ),
    );
    expect((await report()).payDue).toBe('2026-06-22');
  });
  it('исправление уже записанных: строку очереди «schedule» ставит задача один раз навсегда, она возвращает срок неоплаченного платежа с причиной', async () => {
    // Строку ставит новый код (не миграция: прежний код прочёл бы её как пересчёт всего по правилу).
    await db.admin.db.delete(duesRecalcs).where(eq(duesRecalcs.kind, 'schedule'));
    await ensureScheduleRecalc(db.app.db);
    await ensureScheduleRecalc(db.app.db);
    const rows = await db.admin.db
      .select()
      .from(duesRecalcs)
      .where(eq(duesRecalcs.kind, 'schedule'));
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row).toMatchObject({ doneAt: null, codes: [] });
    const task = await claimDuesRecalc(db.app.db, { id: row!.id, leaseSeconds: 60 });
    expect(task?.scope).toEqual({ kind: 'schedule' });

    // Срок верный — в списке «было — станет» отчёта нет.
    expect(await preview()).toEqual([]);
    // Как после старого пересчёта: срок оплаты — первого платежа.
    await db.admin.db.update(reports).set({ payDue: '2026-03-23' }).where(eq(reports.id, reportId));
    // Список «было — станет» до выпуска называет тот же срок, что поставит задача (20.06 — суббота).
    expect(await preview()).toEqual([
      'Имущество нежил. | 01.2026 | 40000.00 | 10000.00 | 23.03.2026 | 22.06.2026',
    ]);
    const fixed = await redueAllOrgs(db.app.db, { kind: 'schedule' }, LATER, {
      write: true,
      texts: TEXTS,
    });
    expect(fixed.reports).toBe(1);
    const r = await report();
    expect([r.dueDate, r.payDue]).toEqual(['2026-03-23', '2026-06-22']);
    expect(await preview()).toEqual([]);
    const history = await inOrg((tx) => readHistory(tx, 'report', reportId));
    expect(history.at(-1)).toMatchObject({
      reason: 'Срок оплаты по графику платежей (исправление по аудиту 06.12)',
      changes: [{ field: 'payDue', from: '2026-03-23', to: '2026-06-22' }],
    });
    // Повтор ничего не меняет.
    expect(
      (await redueAllOrgs(db.app.db, { kind: 'schedule' }, LATER, { write: true, texts: TEXTS }))
        .reports,
    ).toBe(0);
    // Выполненная строка остаётся признаком и после очистки очереди: второй раз не ставится.
    await finishDuesRecalc(db.app.db, task!, { done: true, reports: 1, orgs: 1, error: null });
    await db.admin.db
      .update(duesRecalcs)
      .set({ doneAt: sql`now() - interval '40 days'` })
      .where(eq(duesRecalcs.id, row!.id));
    await cleanupDuesRecalcs(db.app.db, 30);
    await ensureScheduleRecalc(db.app.db);
    expect(
      await db.admin.db.select().from(duesRecalcs).where(eq(duesRecalcs.kind, 'schedule')),
    ).toMatchObject([{ id: row!.id }]);
    await db.admin.db.delete(duesRecalcs).where(eq(duesRecalcs.kind, 'schedule'));
  });
});
