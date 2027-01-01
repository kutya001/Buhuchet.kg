import { and, asc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrgContext, type OrgContext } from '../context';
import { createContractor, type ContractorFields } from '../contractors/contractors';
import { readHistory } from '../history';
import { payReport } from '../money/money-tax';
import { createOrganization, type CreatedOrganization } from '../organizations';
import { assignments, contractorPlaces, reports, statusHistory } from '../schema';
import { getReportCard } from './report-list';
import { readSpecJson } from '../spec-data';
import { seedPermissions, seedRoleTemplates } from '../seed';
import {
  createTestDatabase,
  databaseAvailable,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from '../testing';
import {
  changeReportTerm,
  createAssignment,
  createDueReports,
  createManualReport,
  createMonthReports,
  placePastReports,
  ReportStateError,
  TermLineExistsError,
  updateAssignment,
  type AssignmentInput,
  type AssignmentTexts,
} from './reports';

/*
 * Доработки 19.12.2026, П6 (прототип v211): строки «По сроку в днях» у патента — первая при назначении с
 * «Действует с», следующая сразу после полной оплаты и задачей по расписанию, «изменить срок», смена
 * способа; ИП на ставке ЕН 0 % — отчёт по единому налогу сразу «Не требуется».
 */

const TODAY = '2026-12-19';
const TEXTS: AssignmentTexts = {
  ended: 'Назначение снято',
  restored: 'Назначено снова',
  until: 'Позже «до какого периода»',
  past: 'Создан за прошлый период при назначении',
  pastMarked: 'Создан за прошлый период и отмечен сданным при назначении',
  pastConfirmed: 'Создан за прошлый период и отмечен сданным и подтверждённым при назначении',
  pastConfirmNote: 'Прошлый период отмечен при назначении',
  ownRuleChanged: 'В назначении изменены периодичность или срок — отчёт создан заново',
};
const ctx = { today: TODAY, scope: undefined, markPast: false, confirm: false, texts: TEXTS };

const input = (patch: Partial<AssignmentInput> = {}): AssignmentInput => ({
  fromMonth: '2026-12-01',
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
  ...patch,
});

const fields = (patch: Partial<ContractorFields> = {}): ContractorFields => ({
  name: 'ИП Асанов',
  inn: '20304199000111',
  phone: '+996505890076',
  kind: 'regular',
  formCode: 'ФС-02',
  regimeCode: 'РЕЖ-02',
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
  socfundFlags: {},
  socfundTariff: null,
  ...patch,
});

describe.skipIf(!databaseAvailable())('Строки «По сроку в днях» и ЕН 0 % (П6)', () => {
  let db: TestDatabase;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  const ctxA = (): OrgContext => ({ orgId: a.orgId, userId: a.ownerUserId });
  const inA = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
    withOrgContext(db.app.db, ctxA(), fn);
  const inB = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
    withOrgContext(db.app.db, { orgId: b.orgId, userId: b.ownerUserId }, fn);
  const linesOf = (contractorId: string, typeCode: string) =>
    inA((tx) =>
      tx
        .select()
        .from(reports)
        .where(and(eq(reports.contractorId, contractorId), eq(reports.reportTypeCode, typeCode)))
        .orderBy(asc(reports.periodStart)),
    );
  const pay = (id: string, version: number, amount: number) =>
    inA((tx) =>
      payReport(
        tx,
        id,
        { version, amount, date: TODAY, self: true, files: 0 },
        { today: TODAY, scope: undefined, finScope: undefined, filesOn: false, partPay: true },
      ),
    );

  beforeAll(async () => {
    db = await createTestDatabase();
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    await seedPermissions(db.admin.db, refDB.permissions, { update: false });
    await seedRoleTemplates(db.admin.db, refDB.roleTemplates, { update: false });
    await seedAllPlatformDictionaries(db.admin.db);
    const owner = (login: string) => ({ fullName: 'Владелец', login, passwordHash: 'x' });
    a = await createOrganization(db.app.db, {
      name: 'Организация А',
      inn: '01811201810466',
      slug: 'term-a',
      owner: owner('term-owner-a'),
    });
    b = await createOrganization(db.app.db, {
      name: 'Организация Б',
      inn: '02811201810467',
      slug: 'term-b',
      owner: owner('term-owner-b'),
    });
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('первая строка — с «Действует с», следующая — сразу после полной оплаты, с тем же сроком', async () => {
    const cp = await inA((tx) => createContractor(tx, a.orgId, fields(), null));
    await inA((tx) =>
      createAssignment(
        tx,
        {
          ...input({ ownPeriod: 'D', ownDays: 30, fixedAmount: 150_000 }),
          contractorId: cp,
          reportTypeCode: 'pat',
        },
        { ...ctx, termStart: '2026-12-20' },
      ),
    );
    let lines = await linesOf(cp, 'pat');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      period: 'D',
      periodStart: '2026-12-20',
      termDays: 30,
      dueDate: '2026-12-20',
      payDue: '2026-12-20',
      amount: 150_000,
      status: 'todo',
    });
    // Задача по расписанию календарных строк не добавляет и, пока строка не оплачена, новой не создаёт.
    await inA((tx) => createDueReports(tx, { today: TODAY }));
    expect(await linesOf(cp, 'pat')).toHaveLength(1);

    // Частичная оплата — следующей строки ещё нет.
    await pay(lines[0]!.id, lines[0]!.version, 50_000);
    expect(await linesOf(cp, 'pat')).toHaveLength(1);
    lines = await linesOf(cp, 'pat');
    await pay(lines[0]!.id, lines[0]!.version, 100_000);
    lines = await linesOf(cp, 'pat');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({
      period: 'D',
      periodStart: '2027-01-19',
      termDays: 30,
      dueDate: '2027-01-19',
      amount: 150_000,
    });
    // Повтор задачи дублей не даёт.
    await inA((tx) => createDueReports(tx, { today: TODAY }));
    expect(await linesOf(cp, 'pat')).toHaveLength(2);
  });

  it('«Действует с» 1-го числа: нетронутый отчёт за этот месяц уступает место строке, с движением — отказ', async () => {
    // Отчёт за январь со сроком 31.12 уже просрочен 01.01, поэтому смена способа его не удаляет.
    const newYear = { ...ctx, today: '2027-01-01' };
    const monthly = async (name: string, inn: string) => {
      const cp = await inA((tx) => createContractor(tx, a.orgId, fields({ name, inn }), null));
      const made = await inA((tx) =>
        createAssignment(
          tx,
          {
            ...input({ fromMonth: '2027-01-01', fixedAmount: 150_000 }),
            contractorId: cp,
            reportTypeCode: 'pat',
          },
          newYear,
        ),
      );
      const january = (await linesOf(cp, 'pat')).find((l) => l.periodStart === '2027-01-01')!;
      expect(january).toMatchObject({ period: 'M', dueDate: '2026-12-31', status: 'todo' });
      const toTerm = (termStart: string | null) =>
        inA((tx) =>
          updateAssignment(
            tx,
            made.assignment.id,
            { ownPeriod: 'D', ownDays: 90 },
            { ...newYear, version: made.assignment.version, termStart },
          ),
        );
      return { cp, january, toTerm };
    };

    const clean = await monthly('ИП Январь', '20304199000151');
    await clean.toTerm('2027-01-01');
    const lines = await linesOf(clean.cp, 'pat');
    expect(lines.map((l) => [l.period, l.periodStart, l.termDays, l.status])).toEqual([
      ['D', '2027-01-01', 90, 'todo'],
    ]);
    const history = await inA((tx) => readHistory(tx, 'report', clean.january.id));
    expect(history[0]).toMatchObject({ action: 'delete', reason: TEXTS.ownRuleChanged });

    // Оплаченный январь не удаляется: эта дата занята, с другой датой строка появляется рядом.
    const paid = await monthly('ИП Январь оплачен', '20304199000152');
    await pay(paid.january.id, paid.january.version, 150_000);
    await expect(paid.toTerm('2027-01-01')).rejects.toThrow(TermLineExistsError);
    expect((await linesOf(paid.cp, 'pat')).some((l) => l.period === 'D')).toBe(false);
    // «Действует с» не передали — берётся сегодня, и отказ тот же, а не молчаливый пропуск.
    await expect(paid.toTerm(null)).rejects.toThrow(TermLineExistsError);
    await paid.toTerm('2027-02-01');
    const kept = await linesOf(paid.cp, 'pat');
    expect(kept.find((l) => l.id === paid.january.id)).toMatchObject({
      period: 'M',
      paid: 150_000,
    });
    expect(kept.filter((l) => l.period === 'D').map((l) => l.periodStart)).toEqual(['2027-02-01']);
  });

  /** Календарный отчёт патента за месяц — как созданный по назначению; без `assignmentId` — «Разовый». */
  const monthRow = (
    contractorId: string,
    periodStart: string,
    patch: Partial<typeof reports.$inferInsert>,
  ) =>
    inA(async (tx) => {
      const [row] = await tx
        .insert(reports)
        .values({
          contractorId,
          reportTypeCode: 'pat',
          period: 'M',
          periodStart,
          act: 'pay',
          dueBase: '2026-11-30',
          dueDate: '2026-11-30',
          payDue: '2026-11-30',
          ...patch,
        })
        .returning({ id: reports.id });
      return row!.id;
    });
  const termOf = async (name: string, inn: string, termStart: string, days = 31) => {
    const cp = await inA((tx) => createContractor(tx, a.orgId, fields({ name, inn }), null));
    const made = await inA((tx) =>
      createAssignment(
        tx,
        {
          ...input({ ownPeriod: 'D', ownDays: days, fixedAmount: 150_000 }),
          contractorId: cp,
          reportTypeCode: 'pat',
        },
        { ...ctx, termStart },
      ),
    );
    return { cp, a: made.assignment };
  };
  const shape = async (cp: string) =>
    (await linesOf(cp, 'pat')).map((l) => [l.period, l.periodStart, l.status]);

  it('занятая дата: «Не требуется» прежнего назначения уступает, «Разовый отчёт» — отказ', async () => {
    const cp = await inA((tx) =>
      createContractor(tx, a.orgId, fields({ name: 'ИП Снова', inn: '20304199000153' }), null),
    );
    const assign = (patch: Partial<AssignmentInput>, termStart?: string) =>
      inA((tx) =>
        createAssignment(
          tx,
          { ...input(patch), contractorId: cp, reportTypeCode: 'pat' },
          { ...ctx, termStart },
        ),
      );
    const { assignment } = await assign({});
    await inA(async (tx) => {
      await tx.delete(reports).where(eq(reports.contractorId, cp));
      await tx.update(assignments).set({ endedOn: TODAY }).where(eq(assignments.id, assignment.id));
    });
    await monthRow(cp, '2026-12-01', { assignmentId: assignment.id, status: 'not_required' });
    const byHand = await monthRow(cp, '2026-11-01', {});
    const term = { ownPeriod: 'D' as const, ownDays: 30 };
    await expect(assign(term, '2026-11-01')).rejects.toThrow(TermLineExistsError);
    await assign(term, '2026-12-01');
    expect(await shape(cp)).toEqual([
      ['M', '2026-11-01', 'todo'],
      ['D', '2026-12-01', 'todo'],
    ]);
    expect((await linesOf(cp, 'pat'))[0]!.id).toBe(byHand);
  });

  it('правка примечания или суммы строку «Не требуется» от сегодняшней даты не возвращает', async () => {
    const { cp, a: made } = await termOf('ИП Примечание', '20304199000154', TODAY);
    const [line] = await linesOf(cp, 'pat');
    await inA((tx) =>
      tx.update(reports).set({ status: 'not_required' }).where(eq(reports.id, line!.id)),
    );
    await inA((tx) =>
      updateAssignment(
        tx,
        made.id,
        { note: 'проверить', fixedAmount: 200_000 },
        { ...ctx, version: made.version },
      ),
    );
    const after = await linesOf(cp, 'pat');
    expect(after.map((l) => [l.id, l.status])).toEqual([[line!.id, 'not_required']]);
    // Другое число дней — не смена способа: «Действует с» в окне нет, поэтому и отказа нет.
    await inA((tx) =>
      updateAssignment(tx, made.id, { ownDays: 90 }, { ...ctx, version: made.version + 1 }),
    );
    expect((await linesOf(cp, 'pat')).map((l) => [l.id, l.status])).toEqual([
      [line!.id, 'not_required'],
    ]);
  });

  it('следующая строка после оплаты: нетронутый отчёт на её дату уступает, с движением — строка после его периода', async () => {
    // Строка 01.12–31.12 оплачена, на 01.01 остался календарный отчёт за январь.
    const clean = await termOf('ИП Дальше', '20304199000155', '2026-12-01');
    await monthRow(clean.cp, '2027-01-01', { assignmentId: clean.a.id });
    const [first] = await linesOf(clean.cp, 'pat');
    await pay(first!.id, first!.version, 150_000);
    expect((await shape(clean.cp)).map((l) => l.slice(0, 2))).toEqual([
      ['D', '2026-12-01'],
      ['D', '2027-01-01'],
    ]);

    // То же — задачей по расписанию: строка оплачена, следующую не создали; повтор ничего не меняет.
    await inA((tx) =>
      tx
        .delete(reports)
        .where(and(eq(reports.contractorId, clean.cp), eq(reports.periodStart, '2027-01-01'))),
    );
    const old = await monthRow(clean.cp, '2027-01-01', { assignmentId: clean.a.id });
    await inA((tx) => createDueReports(tx, { today: TODAY }));
    const night = await linesOf(clean.cp, 'pat');
    expect(night.map((l) => [l.period, l.periodStart])).toEqual([
      ['D', '2026-12-01'],
      ['D', '2027-01-01'],
    ]);
    expect((await inA((tx) => readHistory(tx, 'report', old)))[0]).toMatchObject({
      action: 'delete',
    });
    await inA((tx) => createDueReports(tx, { today: TODAY }));
    expect((await linesOf(clean.cp, 'pat')).map((l) => l.id)).toEqual(night.map((l) => l.id));

    const moved = await termOf('ИП Январь сдан', '20304199000156', '2026-12-01');
    await monthRow(moved.cp, '2027-01-01', {
      assignmentId: moved.a.id,
      status: 'submitted',
      submittedOn: TODAY,
    });
    const [line] = await linesOf(moved.cp, 'pat');
    await pay(line!.id, line!.version, 150_000);
    // Задача по расписанию повтора не даёт.
    await inA((tx) => createDueReports(tx, { today: TODAY }));
    expect((await shape(moved.cp)).map((l) => l.slice(0, 2))).toEqual([
      ['D', '2026-12-01'],
      ['M', '2027-01-01'],
      ['D', '2027-02-01'],
    ]);
  });

  it('«изменить срок»: только у неоплаченной строки, без второй строки с той же датой; в истории — было и стало', async () => {
    const cp = await inA((tx) =>
      createContractor(tx, a.orgId, fields({ name: 'ИП Бекова', inn: '20304199000112' }), null),
    );
    await inA((tx) =>
      createAssignment(
        tx,
        {
          ...input({ ownPeriod: 'D', ownDays: 15, fixedAmount: 10_000 }),
          contractorId: cp,
          reportTypeCode: 'pat',
        },
        { ...ctx, termStart: '2026-12-01' },
      ),
    );
    let [line] = await linesOf(cp, 'pat');
    const changed = await inA((tx) =>
      changeReportTerm(
        tx,
        line!.id,
        { start: '2026-12-05', days: 90 },
        { version: line!.version, scope: undefined },
      ),
    );
    expect(changed).toMatchObject({
      periodStart: '2026-12-05',
      termDays: 90,
      dueDate: '2026-12-05',
      payDue: '2026-12-05',
    });
    const history = await inA((tx) => readHistory(tx, 'report', line!.id));
    expect(history[0]!.changes).toEqual([
      {
        field: 'term',
        from: { start: '2026-12-01', days: 15 },
        to: { start: '2026-12-05', days: 90, end: '2027-03-04' },
      },
    ]);
    // Оплаченная строка срок не меняет; следующая строка с той же датой — отказ.
    [line] = await linesOf(cp, 'pat');
    await pay(line!.id, line!.version, 10_000);
    const lines = await linesOf(cp, 'pat');
    expect(lines).toHaveLength(2);
    await expect(
      inA((tx) =>
        changeReportTerm(
          tx,
          lines[0]!.id,
          { start: '2026-12-06', days: 90 },
          { version: lines[0]!.version, scope: undefined },
        ),
      ),
    ).rejects.toThrow(ReportStateError);
    await expect(
      inA((tx) =>
        changeReportTerm(
          tx,
          lines[1]!.id,
          { start: '2026-12-05', days: 30 },
          { version: lines[1]!.version, scope: undefined },
        ),
      ),
    ).rejects.toThrow(TermLineExistsError);
  });

  it('смена срока в назначении меняет срок неоплаченных строк; смена способа убирает неоплаченную строку', async () => {
    const cp = await inA((tx) =>
      createContractor(tx, a.orgId, fields({ name: 'ИП Жумаев', inn: '20304199000113' }), null),
    );
    const { assignment } = await inA((tx) =>
      createAssignment(
        tx,
        { ...input({ ownPeriod: 'D', ownDays: 30 }), contractorId: cp, reportTypeCode: 'pat' },
        { ...ctx, termStart: '2026-12-10' },
      ),
    );
    const { assignment: next } = await inA((tx) =>
      updateAssignment(
        tx,
        assignment.id,
        { ownDays: 180 },
        { ...ctx, version: assignment.version },
      ),
    );
    let lines = await linesOf(cp, 'pat');
    expect(lines.map((l) => [l.periodStart, l.termDays])).toEqual([['2026-12-10', 180]]);
    // По сроку в днях → месяц: неоплаченная строка удаляется, создаются месячные отчёты.
    await inA((tx) =>
      updateAssignment(
        tx,
        next.id,
        { ownPeriod: 'M', ownDays: null, ownDay: 1, ownMonth: 0 },
        { ...ctx, version: next.version },
      ),
    );
    lines = await linesOf(cp, 'pat');
    expect(lines.every((l) => l.period === 'M')).toBe(true);
    expect(lines.length).toBeGreaterThan(0);
  });

  it('ИП на ставке ЕН 0 % — отчёт по единому налогу сразу «Не требуется», у другой ставки — «К сдаче»', async () => {
    const [zero, other] = await inA(async (tx) => [
      await createContractor(
        tx,
        a.orgId,
        fields({ name: 'ИП Ноль', inn: '20304199000114', regimeCode: 'РЕЖ-03' }),
        null,
      ),
      await createContractor(
        tx,
        a.orgId,
        fields({ name: 'ИП Четыре', inn: '20304199000115', regimeCode: 'РЕЖ-03' }),
        null,
      ),
    ]);
    await inA(async (tx) => {
      await createAssignment(
        tx,
        {
          ...input({ enRates: [{ code: 'ЕНС-15', variant: null }] }),
          contractorId: zero,
          reportTypeCode: 'enq',
        },
        ctx,
      );
      await createAssignment(
        tx,
        {
          ...input({ enRates: [{ code: 'ЕНС-04', variant: null }] }),
          contractorId: other,
          reportTypeCode: 'enq',
        },
        ctx,
      );
    });
    const zeroLines = await linesOf(zero, 'enq');
    expect(zeroLines.length).toBeGreaterThan(0);
    expect(zeroLines.every((l) => l.status === 'not_required')).toBe(true);
    const otherLines = await linesOf(other, 'enq');
    expect(otherLines.length).toBeGreaterThan(0);
    expect(otherLines.every((l) => l.status === 'todo')).toBe(true);
    // Карточка поясняет «Не требуется» (прототип v211 naWhy); у другой ставки пояснения нет.
    const t = (key: string) => (key === 'report.na.en0' ? 'ЕН 0 %' : key);
    const cardOf = (id: string) =>
      inA((tx) => getReportCard(tx, id, { t, today: TODAY, scope: undefined }));
    expect((await cardOf(zeroLines[0]!.id))?.naWhy).toBe('ЕН 0 %');
    expect((await cardOf(otherLines[0]!.id))?.naWhy).toBe('');
  });

  it('ЕН 0 %: «Разовый отчёт» — сразу «Не требуется» с пояснением; у другой ставки и у ОсОО — «К сдаче» (О-125)', async () => {
    const t = (key: string) => (key === 'report.na.en0' ? 'ЕН 0 %' : key);
    const manual = async (
      inn: string,
      code: string | null,
      patch: Partial<ContractorFields> = {},
    ) => {
      const made = await inA(async (tx) => {
        const contractorId = await createContractor(
          tx,
          a.orgId,
          fields({ name: `Разовый ${inn}`, inn, regimeCode: 'РЕЖ-03', ...patch }),
          null,
        );
        if (code)
          await createAssignment(
            tx,
            {
              ...input({ enRates: [{ code, variant: null }] }),
              contractorId,
              reportTypeCode: 'enq',
            },
            ctx,
          );
        return createManualReport(
          tx,
          {
            contractorId,
            reportTypeCode: 'enq',
            month: '2025-04-01',
            eventDate: null,
            due: '2025-07-21',
            reasonCode: 'ПРЧ-001',
            reasonName: 'Пропущен',
          },
          { today: TODAY, scope: undefined },
        );
      });
      const steps = await inA((tx) =>
        tx
          .select({ from: statusHistory.fromStatus, to: statusHistory.toStatus })
          .from(statusHistory)
          .where(eq(statusHistory.entityId, made.id)),
      );
      expect(steps).toEqual([{ from: null, to: made.status }]);
      const card = await inA((tx) =>
        getReportCard(tx, made.id, { t, today: TODAY, scope: undefined }),
      );
      return [made.status, card!.naWhy];
    };
    expect(await manual('20304199000131', 'ЕНС-15')).toEqual(['not_required', 'ЕН 0 %']);
    expect(await manual('20304199000132', 'ЕНС-04')).toEqual(['todo', '']);
    expect(await manual('02510199910132', 'ЕНС-15', { formCode: 'ФС-01' })).toEqual(['todo', '']);
    // Вид не назначен: ставки нет — обычный отчёт.
    expect(await manual('20304199000133', null)).toEqual(['todo', '']);
  });

  it('ЕН 0 %: отчёты за прошлые периоды — тоже «Не требуется», а отмеченные при назначении — «Сдан»', async () => {
    const add = (name: string, inn: string, code: string, patch: Partial<ContractorFields> = {}) =>
      inA(async (tx) => {
        const cp = await createContractor(
          tx,
          a.orgId,
          fields({ name, inn, regimeCode: 'РЕЖ-03', ...patch }),
          null,
        );
        return { cp, enRates: [{ code, variant: null }] };
      });
    const assign = (x: Awaited<ReturnType<typeof add>>, markPast: boolean, fromMonth: string) =>
      inA((tx) =>
        createAssignment(
          tx,
          {
            ...input({ enRates: x.enRates, fromMonth }),
            contractorId: x.cp,
            reportTypeCode: 'enq',
          },
          { ...ctx, markPast },
        ),
      );
    const past = async (cp: string) =>
      (await linesOf(cp, 'enq')).filter((l) => l.periodStart < '2026-10-01');
    const statuses = async (cp: string) => [...new Set((await past(cp)).map((l) => l.status))];

    const zero = await add('ИП Ноль с января', '20304199000121', 'ЕНС-15');
    await assign(zero, false, '2026-01-01');
    expect((await past(zero.cp)).length).toBeGreaterThan(1);
    expect(await statuses(zero.cp)).toEqual(['not_required']);
    const history = await inA((tx) =>
      tx
        .select({ to: statusHistory.toStatus })
        .from(statusHistory)
        .where(
          inArray(
            statusHistory.entityId,
            tx.select({ id: reports.id }).from(reports).where(eq(reports.contractorId, zero.cp)),
          ),
        ),
    );
    expect(history.length).toBeGreaterThan(0);
    expect(history.every((h) => h.to === 'not_required')).toBe(true);

    const marked = await add('ИП Ноль сдан', '20304199000122', 'ЕНС-15');
    await assign(marked, true, '2026-01-01');
    expect(await statuses(marked.cp)).toEqual(['submitted']);

    // Другая ставка и та же ставка не у ИП — «К сдаче».
    const other = await add('ИП Четыре с января', '20304199000123', 'ЕНС-04');
    await assign(other, false, '2026-01-01');
    expect(await statuses(other.cp)).toEqual(['todo']);
    const firm = await add('ОсОО Ноль', '02510199910109', 'ЕНС-15', { formCode: 'ФС-01' });
    await assign(firm, false, '2026-01-01');
    expect(await statuses(firm.cp)).toEqual(['todo']);

    // «Возобновить обслуживание» с созданием отчётов за месяцы и новое место учёта — то же правило.
    for (const [x, status] of [
      [zero, 'not_required'],
      [other, 'todo'],
    ] as const) {
      await inA((tx) => tx.delete(reports).where(eq(reports.contractorId, x.cp)));
      await inA((tx) =>
        createMonthReports(tx, { contractorId: x.cp, months: ['2026-04'], today: TODAY }),
      );
      expect((await past(x.cp)).map((l) => l.status)).toEqual([status]);

      const place = { from: '2026-04' as const, to: null, types: ['enq'] };
      const placeId = await inA(async (tx) => {
        const [row] = await tx
          .insert(contractorPlaces)
          .values({
            orgId: a.orgId,
            contractorId: x.cp,
            taxOfficeCode: 'ugns-bishkek-perv',
            fromMonth: '2026-04-01',
            reportTypes: ['enq'],
            createdBy: a.ownerUserId,
          })
          .returning({ id: contractorPlaces.id });
        await placePastReports(tx, {
          contractorId: x.cp,
          placeId: row!.id,
          place,
          today: TODAY,
          create: { placeId: row!.id, reason: 'За прошлый период по месту учёта' },
        });
        return row!.id;
      });
      const byPlace = (await past(x.cp)).filter((l) => l.placeId === placeId);
      expect(byPlace.length).toBeGreaterThan(0);
      expect(byPlace.every((l) => l.status === status)).toBe(true);
    }
  });

  it('чужая организация строку не видит и срок не меняет', async () => {
    const cp = await inA((tx) =>
      createContractor(tx, a.orgId, fields({ name: 'ИП Чужой', inn: '20304199000116' }), null),
    );
    await inA((tx) =>
      createAssignment(
        tx,
        { ...input({ ownPeriod: 'D', ownDays: 30 }), contractorId: cp, reportTypeCode: 'pat' },
        { ...ctx, termStart: '2026-12-15' },
      ),
    );
    const [line] = await linesOf(cp, 'pat');
    expect(await inB((tx) => tx.select().from(reports).where(eq(reports.id, line!.id)))).toEqual(
      [],
    );
    await expect(
      inB((tx) =>
        changeReportTerm(
          tx,
          line!.id,
          { start: '2026-12-16', days: 30 },
          { version: line!.version, scope: undefined },
        ),
      ),
    ).rejects.toThrow();
  });
});
