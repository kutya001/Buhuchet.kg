import { formatText, UI_TEXTS } from '@buhuchet/domain';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withOrgContext, type OrgContext } from '../../context';
import { createContractor, type ContractorFields } from '../../contractors/contractors';
import { createOneOffService } from '../../contractors/one-off-services';
import { addTariff, markFeeOff } from '../../fees/fees';
import type { ListTexts } from '../../list';
import { lockOperation, deleteOperation } from '../../finance/finance';
import { createReceipt } from '../../money/money-tax';
import { createOrganization, type CreatedOrganization } from '../../organizations';
import { orgSettings } from '../../schema';
import { readSpecJson } from '../../spec-data';
import { seedPermissions, seedRoleTemplates } from '../../seed';
import { createTask, cancelOffMonthTasks, changeTaskStatus } from '../../tasks/tasks';
import {
  createTestDatabase,
  databaseAvailable,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from '../../testing';
import {
  acceptClosingTotals,
  closeClosing,
  closingEvents,
  createClosing,
  deleteClosing,
  getClosing,
  listClosings,
  moveClosingTasks,
  movedTasksOf,
  openSections,
  reopenMonth,
  setClosingSection,
} from './documents';
import { ClosingBusyError, lockClosing, monthLock } from './month-lock';
import { monthStats } from './month-stats';

/* Закрытый месяц «Учёта»: документ закрытия, доступ по разделам и отказ в записях других модулей (правила v229 Н1–Н10, О1–О5). */

const TODAY = '2026-12-10';
// Тексты соседних потоков подключает основа: чего в словаре ещё нет — ключ.
const t = ((key: keyof typeof UI_TEXTS, params?: Record<string, string>) =>
  formatText(UI_TEXTS[key]?.ru ?? key, params ?? {})) as ListTexts;
const CTX = {
  today: TODAY,
  features: { tasks: true, indicators: false, reportConfirm: false },
  t,
};
const closed = (section: string, month = '2026-11') =>
  expect.objectContaining({ name: 'MonthClosedError', code: 'mgmt_month_closed', section, month });
const refused = (code: string) => expect.objectContaining({ name: 'ClosingRefusedError', code });

const fields = (patch: Partial<ContractorFields> = {}): ContractorFields => ({
  name: 'ОсОО «Ала-Тоо Трейд»',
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
  socfundFlags: {},
  socfundTariff: null,
  ...patch,
});

describe.skipIf(!databaseAvailable())('Закрытие месяца', () => {
  let db: TestDatabase;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  let cp = '';
  let owner = '';
  type Fn<T> = Parameters<typeof withOrgContext<T>>[2];
  const inA = <T>(fn: Fn<T>) =>
    withOrgContext(db.app.db, { orgId: a.orgId, userId: a.ownerUserId }, fn);
  const inB = <T>(fn: Fn<T>) =>
    withOrgContext(db.app.db, { orgId: b.orgId, userId: b.ownerUserId } as OrgContext, fn);
  const task = (dueDate: string, title = 'Сверка') =>
    inA((tx) =>
      createTask(
        tx,
        {
          title,
          description: '',
          categoryCode: 'КАТ-001',
          contractorId: cp,
          projectId: null,
          executorEmployeeId: owner,
          term: 'day',
          dueDate,
          needFile: false,
          confirm: false,
        } as Parameters<typeof createTask>[1],
        owner,
      ),
    );
  const receipt = (date: string) =>
    inA((tx) =>
      createReceipt(
        tx,
        cp,
        { total: 100_00, date, rows: [], files: 0 },
        { today: TODAY, scope: undefined, filesOn: false, t },
      ),
    );
  const service = (date: string, paidNow = false) =>
    inA((tx) =>
      createOneOffService(
        tx,
        {
          contractorId: cp,
          name: 'Восстановление учёта',
          description: '',
          date,
          amount: 500_00,
          performerEmployeeId: null,
          paidNow,
        } as Parameters<typeof createOneOffService>[1],
        { today: TODAY, scope: undefined },
      ),
    );
  /** Закрыть ноябрь. */
  const closeNovember = async () => {
    const { id } = await inA((tx) => createClosing(tx, TODAY));
    const d = await inA((tx) => getClosing(tx, id));
    await inA((tx) => closeClosing(tx, id, d.version, CTX));
    return id;
  };
  const doc = (id: string) => inA((tx) => getClosing(tx, id));

  beforeAll(async () => {
    db = await createTestDatabase();
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    await seedPermissions(db.admin.db, refDB.permissions, { update: false });
    await seedRoleTemplates(db.admin.db, refDB.roleTemplates, { update: false });
    await seedAllPlatformDictionaries(db.admin.db);
    const person = (login: string) => ({ fullName: 'Владелец', login, passwordHash: 'x' });
    a = await createOrganization(db.app.db, {
      name: 'Организация А',
      inn: '01811201810466',
      slug: 'close-a',
      owner: person('close-owner-a'),
    });
    b = await createOrganization(db.app.db, {
      name: 'Организация Б',
      inn: '02811201810467',
      slug: 'close-b',
      owner: person('close-owner-b'),
    });
    for (const o of [a, b]) {
      await db.admin.db
        .update(orgSettings)
        .set({ features: { tasks: true, mgmt: true } as never })
        .where(eq(orgSettings.orgId, o.orgId));
      await db.admin.db.execute(
        sql`insert into firm_settings (org_id, since) values (${o.orgId}::uuid, '2026-11-01')`,
      );
    }
    [{ id: owner }] = (await inA((tx) =>
      tx.execute<{ id: string }>(sql`select id from employees limit 1`),
    )) as unknown as [{ id: string }];
    cp = await inA((tx) => createContractor(tx, a.orgId, fields(), null));
  });
  beforeEach(async () => {
    await db.admin.db.execute(
      sql`truncate month_closing_events, month_closings, tasks, money_operations, one_off_services cascade`,
    );
  });
  afterAll(() => db?.drop());

  it('новый документ — за самый ранний незакрытый месяц, второй раз — тот же; чужая организация его не видит', async () => {
    const [x, y] = await Promise.all([
      inA((tx) => createClosing(tx, TODAY)),
      inA((tx) => createClosing(tx, TODAY)),
    ]);
    expect(x.id).toBe(y.id);
    expect([x.created, y.created].sort()).toEqual([false, true]);
    expect(x.month).toBe('2026-11');
    expect(await inB((tx) => listClosings(tx))).toEqual([]);
    await expect(inB((tx) => getClosing(tx, x.id))).rejects.toMatchObject({
      name: 'RecordNotFoundError',
    });
    await expect(inB((tx) => closeClosing(tx, x.id, 1, CTX))).rejects.toMatchObject({
      name: 'RecordNotFoundError',
    });
    await inA((tx) => deleteClosing(tx, x.id, 1));
    expect(await inA((tx) => listClosings(tx))).toEqual([]);
  });

  it('условия не выполнены — отказ с их списком; выполнены — закрыт, двое сразу закрывают один раз', async () => {
    const id = await task('2026-11-20');
    const made = await inA((tx) => createClosing(tx, TODAY));
    await expect(inA((tx) => closeClosing(tx, made.id, 1, CTX))).rejects.toMatchObject({
      code: 'closing_not_ready',
      details: { conditions: ['task'] },
    });
    await inA((tx) => changeTaskStatus(tx, id, { from: 'todo', to: 'done' }));
    const both = await Promise.allSettled([
      inA((tx) => closeClosing(tx, made.id, 1, CTX)),
      inA((tx) => closeClosing(tx, made.id, 1, CTX)),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const d = await doc(made.id);
    expect(d).toMatchObject({ status: 'closed', number: 1, version: 2, events: 1 });
    expect(d.totals).toMatchObject({ task: 1, cp: 1 });
    // Ещё не закончившийся месяц не закрыть.
    const next = await inA((tx) => createClosing(tx, TODAY));
    expect(next.month).toBe('2026-12');
    await expect(inA((tx) => closeClosing(tx, next.id, 1, CTX))).rejects.toMatchObject({
      details: { conditions: ['end'] },
    });
    await expect(inA((tx) => deleteClosing(tx, made.id, 2))).rejects.toEqual(
      refused('closing_not_draft'),
    );
  });

  it('закрытый месяц: задачи, деньги клиента, услуги и обслуживание отказывают, другой месяц — нет', async () => {
    const done = await task('2026-11-20');
    await inA((tx) => changeTaskStatus(tx, done, { from: 'todo', to: 'done' }));
    const money = await receipt('2026-11-05');
    await closeNovember();
    await expect(task('2026-11-25')).rejects.toEqual(closed('task'));
    await expect(
      inA((tx) => changeTaskStatus(tx, done, { from: 'done', to: 'todo' })),
    ).rejects.toEqual(closed('task'));
    await expect(receipt('2026-11-30')).rejects.toEqual(closed('fin'));
    await expect(
      inA(async (tx) =>
        deleteOperation(tx, await lockOperation(tx, money.id, undefined), 'Ошибка', {
          scope: undefined,
          t,
          today: TODAY,
        }),
      ),
    ).rejects.toEqual(closed('fin'));
    await expect(service('2026-11-15')).rejects.toEqual(closed('fee'));
    await expect(
      inA((tx) =>
        addTariff(
          tx,
          cp,
          {
            amount: 1000_00,
            period: 'month',
            from: '2026-11',
            reason: 'Новая',
            fromStart: false,
          } as never,
          { today: TODAY, scope: undefined },
        ),
      ),
    ).rejects.toEqual(closed('fee'));
    await task('2026-12-01');
    await receipt('2026-12-01');
    await service('2026-12-01', true);
  });

  it('системное правило закрытый месяц пропускает, «Учёт» выключен — запрета нет', async () => {
    const id = await closeNovember();
    await inA(async (tx) => {
      const lock = await monthLock(tx);
      expect(lock.shutMonths('rep')).toEqual(['2026-11']);
      expect(lock.from('cp')).toBe('2026-12');
      expect(await cancelOffMonthTasks(tx, cp, ['2026-11'], () => 'Без обслуживания')).toBe(0);
    });
    await db.admin.db
      .update(orgSettings)
      .set({ features: { tasks: true } as never })
      .where(eq(orgSettings.orgId, a.orgId));
    try {
      await task('2026-11-25');
    } finally {
      await db.admin.db
        .update(orgSettings)
        .set({ features: { tasks: true, mgmt: true } as never })
        .where(eq(orgSettings.orgId, a.orgId));
    }
    expect((await doc(id)).status).toBe('closed');
  });

  it('доступ к разделу: открыт — пишется только он; закрыть можно, когда всё закончено; «Принять новые итоги» хранит прежние', async () => {
    const id = await closeNovember();
    const set = async (section: 'task' | 'fin', open: boolean, reason = 'Забыли внести') =>
      inA(async (tx) =>
        setClosingSection(
          tx,
          id,
          { version: (await getClosing(tx, id)).version, section, open, reason },
          CTX,
        ),
      );
    await set('task', true);
    expect(openSections(await doc(id))).toEqual(['task']);
    expect((await doc(id)).lastReason).toBe('Забыли внести');
    const left = await task('2026-11-25');
    await expect(receipt('2026-11-30')).rejects.toEqual(closed('fin'));
    await expect(set('task', false)).rejects.toEqual(refused('closing_section_broken'));
    await expect(
      inA(async (tx) => acceptClosingTotals(tx, id, (await getClosing(tx, id)).version, CTX)),
    ).rejects.toEqual(refused('closing_section_broken'));
    await inA((tx) => changeTaskStatus(tx, left, { from: 'todo', to: 'done' }));
    await set('task', false);
    await set('fin', true);
    await receipt('2026-11-30');
    await inA(async (tx) => acceptClosingTotals(tx, id, (await getClosing(tx, id)).version, CTX));
    const d = await doc(id);
    const events = await inA((tx) => closingEvents(tx, d));
    expect(events.map((e) => [e.kind, e.section])).toEqual([
      ['closed', null],
      ['section_open', 'task'],
      ['section_shut', 'task'],
      ['section_open', 'fin'],
      ['totals_accepted', null],
    ]);
    expect(events.at(-1)!.diff).toEqual([
      { key: 'clIn', from: 0, to: 100_00 },
      { key: 'task', from: 0, to: 1 },
    ]);
    await expect(inA(async (tx) => acceptClosingTotals(tx, id, d.version, CTX))).rejects.toEqual(
      refused('closing_nothing'),
    );
  });

  it('открыть целиком — с последнего закрытого и с причиной; после открытия записи снова меняются', async () => {
    await db.admin.db.execute(
      sql`update firm_settings set since = '2026-10-01' where org_id = ${a.orgId}::uuid`,
    );
    try {
      const october = await closeNovember();
      const november = await closeNovember();
      expect((await inA((tx) => listClosings(tx))).map((d) => [d.number, d.month])).toEqual([
        [1, '2026-10'],
        [2, '2026-11'],
      ]);
      await expect(inA((tx) => reopenMonth(tx, october, 2, 'Ошибка'))).rejects.toMatchObject({
        code: 'closing_later',
        details: { month: '2026-11' },
      });
      await expect(inA((tx) => reopenMonth(tx, november, 1, 'Ошибка'))).rejects.toMatchObject({
        name: 'RecordChangedError',
      });
      await inA((tx) => reopenMonth(tx, november, 2, 'Не записали расход'));
      await receipt('2026-11-30');
      await expect(receipt('2026-10-30')).rejects.toEqual(closed('fin', '2026-10'));
      // Закрыть снова можно тот же документ.
      const d = await doc(november);
      expect(d.status).toBe('reopened');
      await inA((tx) => closeClosing(tx, november, d.version, CTX));
      expect((await doc(november)).totals).toMatchObject({ clIn: 100_00 });
    } finally {
      await db.admin.db.execute(
        sql`update firm_settings set since = '2026-11-01' where org_id = ${a.orgId}::uuid`,
      );
    }
  });

  it('перенос задач: новый срок отмеченным, раньше нельзя; перенесённые видны в документе', async () => {
    const one = await task('2026-11-10', 'Первая');
    const two = await task('2026-10-31', 'Вторая');
    const { id } = await inA((tx) => createClosing(tx, TODAY));
    const reason = 'Перенесена при закрытии: ноябрь 2026';
    const move = (to: string, ids = [one, two]) =>
      inA((tx) => moveClosingTasks(tx, id, { ids, to, min: TODAY, reason }));
    await expect(move('2026-12-09')).rejects.toEqual(refused('closing_move_date'));
    await expect(move('2026-12-17', [])).rejects.toEqual(refused('closing_move_none'));
    expect((await move('2026-12-17')).moved).toHaveLength(2);
    const d = await doc(id);
    expect(await inA((tx) => movedTasksOf(tx, d, reason))).toEqual([
      { id: two, title: 'Вторая', from: '2026-10-31', to: '2026-12-17' },
      { id: one, title: 'Первая', from: '2026-11-10', to: '2026-12-17' },
    ]);
    await inA((tx) => closeClosing(tx, id, d.version, CTX));
  });

  it('закрытие ждёт начатую запись и не ждёт вечно', async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    let started = () => {};
    const ready = new Promise<void>((r) => (started = r));
    const writer = inA(async (tx) => {
      await monthLock(tx);
      started();
      await gate;
    });
    await ready;
    try {
      await expect(inA((tx) => lockClosing(tx, 2))).rejects.toBeInstanceOf(ClosingBusyError);
      // Другая организация не ждёт.
      await inB((tx) => lockClosing(tx, 1));
    } finally {
      release();
      await writer;
    }
    await inA((tx) => lockClosing(tx, 2));
  });

  it('месяц без обслуживания и цифры нескольких месяцев сразу', async () => {
    await closeNovember();
    await expect(
      inA((tx) =>
        markFeeOff(
          tx,
          cp,
          { months: [{ month: '2026-11', on: true }], reason: 'Отпуск' },
          { today: TODAY, scope: undefined, texts: {} as never, preview: true },
        ),
      ),
    ).rejects.toEqual(closed('fee'));
    const stats = await inA((tx) => monthStats(tx, ['2026-11', '2026-12'], CTX));
    expect(
      [...stats.values()].map((s) => [s.month, s.work.contractors, s.work.contractorsNew]),
    ).toEqual([
      ['2026-11', 1, 0],
      ['2026-12', 1, 0],
    ]);
  });
});
