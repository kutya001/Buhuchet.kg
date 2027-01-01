import { randomUUID } from 'node:crypto';
import type { PayWorkKind, Tyiyn, YearMonth } from '@buhuchet/domain';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withOrgContext } from '../../context';
import { createOrganization, type CreatedOrganization } from '../../organizations';
import { orgSettings } from '../../schema';
import { readSpecJson } from '../../spec-data';
import { seedPermissions, seedRoleTemplates } from '../../seed';
import {
  createTestDatabase,
  databaseAvailable,
  seedAllPlatformDictionaries,
  seedIpSelfDictionary,
  type TestDatabase,
} from '../../testing';
import { loadPayBook } from './book';
import { payMonths, payMonthState, payTaxDue } from './facts';
import {
  cancelPayOut,
  cancelPayrollTax,
  cancelWithhold,
  createPayList,
  deletePayList,
  editPayList,
  payPayList,
  payPayrollTax,
  withholdOverpaid,
} from './outs';
import {
  addPayAbsence,
  addPayPremium,
  deletePayAbsence,
  deletePayPremium,
  dismissPayPerson,
  extendInternship,
  markTimesheet,
  payTermsStamp,
  savePayOpening,
  savePayTerms,
  savePayWorker,
  setSickAmounts,
} from './people';
import {
  approvePaySheet,
  cancelPayFix,
  createPaySheet,
  deletePaySheet,
  editPaySheet,
  recalcPaySheet,
  sheetPrint,
  sheetRowsNow,
  startPayFix,
} from './sheets';
import { payHistoryOf } from './service';
import { payRows, payTotals } from './totals';
import { payHowOf, paySheetView } from './views';

/* Зарплата фирмы в базе: люди и условия, документ начисления, ведомость, налог, удержание (правила П5–П11, К3–К7, часть 8). */

const TODAY = '2026-12-20';
const CTX = { today: TODAY };
const NAMES = (key: string) => key;
const code = (c: string) => expect.objectContaining({ name: 'PayrollError', code: c });
const changed = expect.objectContaining({ name: 'RecordChangedError' });

describe.skipIf(!databaseAvailable())('Зарплата фирмы', () => {
  let db: TestDatabase;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  type Fn<T> = Parameters<typeof withOrgContext<T>>[2];
  const inA = <T>(fn: Fn<T>) =>
    withOrgContext(db.app.db, { orgId: a.orgId, userId: a.ownerUserId }, fn);
  const inB = <T>(fn: Fn<T>) =>
    withOrgContext(db.app.db, { orgId: b.orgId, userId: b.ownerUserId }, fn);
  const book = () => inA((tx) => loadPayBook(tx, TODAY));
  const person = async (id: string) => (await book()).person(id)!;

  const terms = async (
    id: string,
    o: { salary?: Tyiyn; kind?: PayWorkKind; from?: string | null; hire?: boolean } = {},
  ) => {
    const p = await person(id);
    return inA((tx) =>
      savePayTerms(tx, CTX, id, {
        kind: o.kind ?? 'td',
        post: 'Бухгалтер',
        hired: '2026-01-10',
        from: o.from ?? null,
        rate: 1,
        extraDeduction: 0,
        noAvg: false,
        methods: { salary: { v: o.salary ?? 50_000_00 }, prem: {} },
        trialUntil: o.kind === 'st' ? '2027-02-01' : null,
        contractNumber: '',
        contractDate: null,
        hire: o.hire ?? false,
        seen: payTermsStamp(p),
      }),
    );
  };
  const worker = async (name: string, o: Parameters<typeof terms>[1] = {}) => {
    const { id } = await inA((tx) => savePayWorker(tx, CTX, null, { name, requisites: '' }));
    await terms(id, o);
    return id;
  };
  const sheet = async (month: YearMonth) => (await book()).sheet(month)!;
  const approve = async (month: YearMonth) => {
    const bk = await book();
    const s = bk.sheet(month)!;
    return inA((tx) =>
      approvePaySheet(tx, CTX, s.id, {
        version: s.version,
        print: sheetPrint(bk, month, sheetRowsNow(s)),
      }),
    );
  };
  const make = async (month?: YearMonth) => {
    const s = await inA((tx) => createPaySheet(tx, CTX, month));
    await approve(s.month);
    return s;
  };
  const pay = async (
    rows: { personId: string; amount: Tyiyn }[],
    o: { kind?: 'pay' | 'adv'; month?: YearMonth; key?: string; paidOn?: string } = {},
  ) => {
    const l = await inA((tx) => createPayList(tx, CTX, NAMES, { kind: o.kind, month: o.month }));
    const v = (await book()).lists.find((x) => x.id === l.id)!.version;
    const res = await inA((tx) =>
      payPayList(tx, CTX, NAMES, l.id, {
        version: v,
        account: 'cash',
        paidOn: o.paidOn ?? TODAY,
        rows,
        requestKey: o.key ?? randomUUID(),
      }),
    );
    return { ...res, listId: l.id, version: v };
  };

  beforeAll(async () => {
    db = await createTestDatabase();
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    await seedPermissions(db.admin.db, refDB.permissions, { update: false });
    await seedRoleTemplates(db.admin.db, refDB.roleTemplates, { update: false });
    await seedAllPlatformDictionaries(db.admin.db);
    await seedIpSelfDictionary(db.admin.db);
    const owner = (login: string) => ({ fullName: 'Владелец', login, passwordHash: 'x' });
    a = await createOrganization(db.app.db, {
      name: 'Организация А',
      inn: '01811201810466',
      slug: 'pay-a',
      owner: owner('pay-owner-a'),
    });
    b = await createOrganization(db.app.db, {
      name: 'Организация Б',
      inn: '02811201810467',
      slug: 'pay-b',
      owner: owner('pay-owner-b'),
    });
    for (const o of [a, b])
      await db.admin.db
        .update(orgSettings)
        .set({ features: { mgmt: true } as never })
        .where(eq(orgSettings.orgId, o.orgId));
  });
  beforeEach(async () => {
    await db.admin.db.execute(
      sql`truncate month_closing_events, month_closings, firm_settings, pay_withholdings, pay_tax_payments, pay_outs, pay_list_rows, pay_lists, pay_sheet_reports, pay_sheet_rows, pay_sheets, pay_timesheet_days, pay_premiums, pay_absences, pay_dismissals, pay_openings, pay_terms, pay_workers cascade`,
    );
    for (const o of [a, b])
      await db.admin.db.execute(
        sql`insert into firm_settings (org_id, since) values (${o.orgId}::uuid, '2026-10-01')`,
      );
  });
  afterAll(() => db?.drop());

  it('документ: самый ранний месяц, утверждение только показанного, повторно нельзя; чужая организация не видит', async () => {
    const id = await worker('Асанова Айгуль');
    const s = await inA((tx) => createPaySheet(tx, CTX));
    expect(s.month).toBe('2026-10');
    await expect(inA((tx) => createPaySheet(tx, CTX, '2026-10'))).rejects.toEqual(
      code('pay_sheet_exists'),
    );
    await expect(inA((tx) => createPaySheet(tx, CTX, '2026-09'))).rejects.toEqual(
      code('pay_before_start'),
    );
    await expect(inA((tx) => createPaySheet(tx, CTX, '2027-01'))).rejects.toEqual(
      code('pay_month_future'),
    );
    await expect(
      inA((tx) => approvePaySheet(tx, CTX, s.id, { version: 1, print: 'старое' })),
    ).rejects.toEqual(code('pay_sheet_stale'));
    await approve('2026-10');
    const done = await sheet('2026-10');
    expect(done.status).toBe('ok');
    const [r] = done.rows;
    expect(r).toMatchObject({ personId: id, gross: 50_000_00 });
    expect(r!.net).toBe(r!.gross - r!.soc - r!.tax);
    expect(r!.wageForTax).toBe(true);
    await expect(inA((tx) => recalcPaySheet(tx, CTX, s.id))).rejects.toEqual(
      code('pay_sheet_not_draft'),
    );
    await expect(approve('2026-10')).rejects.toEqual(code('pay_sheet_not_draft'));

    const other = await inB((tx) => loadPayBook(tx, TODAY));
    expect([other.sheets, other.people.filter((p) => !p.login)]).toEqual([[], []]);
    await expect(inB((tx) => startPayFix(tx, CTX, s.id, 2, 'x'))).rejects.toMatchObject({
      name: 'RecordNotFoundError',
    });
    expect(await inB((tx) => payRows(tx, '2026-10', TODAY))).toEqual([]);
  });

  it('двое создают документ одновременно — он один', async () => {
    await worker('Асанова Айгуль');
    const res = await Promise.allSettled(
      [0, 1].map(() => inA((tx) => createPaySheet(tx, CTX, '2026-10'))),
    );
    expect(res.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(res.find((x) => x.status === 'rejected')).toMatchObject({
      reason: { code: 'pay_sheet_exists' },
    });
    expect((await book()).sheets).toHaveLength(1);
  });

  it('премия, корректировка и табель пересчитывают черновик; утверждённый месяц закрыт для правок', async () => {
    const id = await worker('Асанова Айгуль');
    await inA((tx) => createPaySheet(tx, CTX, '2026-11'));
    const gross = async () => (await sheet('2026-11')).rows[0]!.gross;
    const premium = (amount: number, way: '+' | '-' = '+', everyMonth = false) =>
      inA((tx) =>
        addPayPremium(tx, CTX, {
          personId: id,
          month: '2026-11',
          amount,
          reason: 'За сдачу отчётов',
          requestKey: null,
          kind: 'premium',
          way,
          everyMonth,
        }),
      );
    const x = await premium(5_000_00);
    expect(await gross()).toBe(55_000_00);
    await expect(premium(6_000_00, '-')).rejects.toEqual(code('pay_premium_over'));
    await inA((tx) => deletePayPremium(tx, CTX, x.id, 'Ошибка'));
    expect(await gross()).toBe(50_000_00);
    const corr = (way: '=' | '-', amount: number) =>
      inA((tx) =>
        addPayPremium(tx, CTX, {
          personId: id,
          month: '2026-11',
          amount,
          reason: 'Сверка',
          requestKey: null,
          kind: 'correction',
          way,
        }),
      );
    await expect(corr('=', 50_000_00)).rejects.toEqual(code('pay_correction_zero'));
    await expect(corr('-', 50_000_01)).rejects.toEqual(code('pay_correction_over'));
    await corr('=', 52_000_00);
    expect(await gross()).toBe(52_000_00);

    const abs = await inA((tx) =>
      addPayAbsence(tx, CTX, {
        personId: id,
        kind: 'free',
        from: '2026-11-02',
        to: '2026-11-03',
        amount: null,
      }),
    );
    expect(await gross()).toBeLessThan(52_000_00);
    await expect(
      inA((tx) =>
        addPayAbsence(tx, CTX, {
          personId: id,
          kind: 'vac',
          from: '2026-11-03',
          to: '2026-11-05',
          amount: null,
        }),
      ),
    ).rejects.toEqual(code('pay_absence_overlap'));
    await inA((tx) => deletePayAbsence(tx, CTX, abs.id, 'Ошибка'));
    expect(await gross()).toBe(52_000_00);
    await inA((tx) =>
      markTimesheet(tx, CTX, '2026-11', [
        { personId: id, day: '2026-11-02', mark: 0 },
        { personId: id, day: '2026-11-03', mark: 'free' },
      ]),
    );
    const p = await person(id);
    expect(p.hours).toEqual({ '2026-11-02': 0 });
    expect(p.absences).toMatchObject([{ kind: 'free', from: '2026-11-03', to: '2026-11-03' }]);

    await approve('2026-11');
    await expect(premium(1_00)).rejects.toEqual(code('pay_sheet_locked'));
    await expect(
      inA((tx) =>
        markTimesheet(tx, CTX, '2026-11', [{ personId: id, day: '2026-11-04', mark: 4 }]),
      ),
    ).rejects.toEqual(code('pay_sheet_locked'));
  });

  it('новые условия — с даты, старые остаются; чужая правка не затирается; стажёр без налога принят на работу', async () => {
    const id = await worker('Бекова Нурай', { kind: 'st', salary: 15_000_00 });
    await make('2026-10');
    expect((await sheet('2026-10')).rows[0]).toMatchObject({
      kind: 'st',
      gross: 15_000_00,
      net: 15_000_00,
      soc: 0,
      tax: 0,
      firm: 0,
    });
    const old = await person(id);
    await terms(id, { kind: 'td', salary: 40_000_00, from: '2026-11-01', hire: true });
    await expect(
      inA((tx) =>
        savePayTerms(tx, CTX, id, {
          kind: 'td',
          post: '',
          hired: '2026-01-10',
          from: '2026-12-01',
          rate: 1,
          extraDeduction: 0,
          noAvg: false,
          methods: { salary: { v: 1_00 } },
          trialUntil: null,
          contractNumber: '',
          contractDate: null,
          hire: false,
          seen: payTermsStamp(old),
        }),
      ),
    ).rejects.toEqual(changed);
    const now = await person(id);
    expect(now.terms.map((t) => [t.from, t.kind])).toEqual([
      [old.terms[0]!.from, 'st'],
      ['2026-11-01', 'td'],
    ]);
    expect((await sheet('2026-10')).rows[0]!.kind).toBe('st');
  });

  it('ведомость: зарплата не больше остатка, повтор запроса второй раз не платит, отмена возвращает остаток', async () => {
    const [x, y] = [await worker('Асанова Айгуль'), await worker('Бекова Нурай')];
    await expect(inA((tx) => createPayList(tx, CTX, NAMES, { kind: 'pay' }))).rejects.toEqual(
      code('pay_list_nothing'),
    );
    await make('2026-10');
    const net = (await sheet('2026-10')).rows[0]!.net;
    await expect(pay([{ personId: x, amount: net + 1 }])).rejects.toEqual(code('pay_list_over'));
    const key = randomUUID();
    const first = await pay([{ personId: x, amount: net }], { key });
    expect(first).toMatchObject({ count: 1, total: net });
    const again = await inA((tx) =>
      payPayList(tx, CTX, NAMES, first.listId, {
        version: first.version,
        account: 'cash',
        paidOn: TODAY,
        rows: [{ personId: x, amount: net }],
        requestKey: key,
      }),
    );
    expect(again).toEqual({ count: 1, total: net });
    // Тот же ключ с другими данными — не «уже записано», а отказ.
    const same = { version: first.version, account: 'cash', paidOn: TODAY, requestKey: key };
    const conflict = expect.objectContaining({ name: 'RequestKeyConflictError' });
    for (const other of [
      { ...same, rows: [{ personId: x, amount: net - 1 }] },
      {
        ...same,
        rows: [
          { personId: x, amount: net },
          { personId: y, amount: net },
        ],
      },
      { ...same, paidOn: '2026-12-19', rows: [{ personId: x, amount: net }] },
      { ...same, account: 'owner', rows: [{ personId: x, amount: net }] },
    ])
      await expect(inA((tx) => payPayList(tx, CTX, NAMES, first.listId, other))).rejects.toEqual(
        conflict,
      );
    let bk = await book();
    expect(bk.outs).toHaveLength(1);
    expect(bk.balances.sheetLeft('2026-10')).toBe(net);
    expect(bk.balances.stage('2026-10', false)).toBe('partial');
    // Непогашенный сотрудник остаётся в той же ведомости невыплаченным, дальше ему платят оттуда же.
    expect(bk.lists[0]!.rows.find((r) => r.personId === y)?.off).toBe(true);
    await expect(
      inA((tx) => deletePayList(tx, CTX, first.listId, bk.lists[0]!.version)),
    ).rejects.toEqual(code('pay_list_paid'));
    await expect(inA((tx) => cancelPayOut(tx, CTX, bk.outs[0]!.id, ' '))).rejects.toEqual(
      code('pay_reason_required'),
    );
    await inA((tx) => cancelPayOut(tx, CTX, bk.outs[0]!.id, 'Не тому'));
    bk = await book();
    expect(bk.outs).toEqual([]);
    expect(bk.balances.sheetLeft('2026-10')).toBe(2 * net);
    await inA((tx) => deletePayList(tx, CTX, first.listId, bk.lists[0]!.version));
    expect((await book()).lists).toEqual([]);
  });

  it('двое платят одну ведомость сразу — второй получает отказ', async () => {
    const x = await worker('Асанова Айгуль');
    await make('2026-10');
    const net = (await sheet('2026-10')).rows[0]!.net;
    const l = await inA((tx) => createPayList(tx, CTX, NAMES));
    const res = await Promise.allSettled(
      [0, 1].map(() =>
        inA((tx) =>
          payPayList(tx, CTX, NAMES, l.id, {
            version: 1,
            account: 'cash',
            paidOn: TODAY,
            rows: [{ personId: x, amount: net }],
            requestKey: randomUUID(),
          }),
        ),
      ),
    );
    expect(res.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(res.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { name: 'RecordChangedError' },
    });
    expect((await book()).outs).toHaveLength(1);
  });

  it('аванс: 40 % по умолчанию, процент меняется внутри, после утверждения документа не выдаётся', async () => {
    const x = await worker('Асанова Айгуль');
    const l = await inA((tx) => createPayList(tx, CTX, NAMES));
    let list = (await book()).lists[0]!;
    expect(list).toMatchObject({ kind: 'adv', month: '2026-12', percent: 40 });
    expect(list.rows).toEqual([{ personId: x, amount: 20_000_00, off: false }]);
    // Повторное «Добавить» открывает тот же черновик.
    expect(await inA((tx) => createPayList(tx, CTX, NAMES))).toEqual({ id: l.id, created: false });
    await inA((tx) => editPayList(tx, CTX, NAMES, l.id, list.version, { percent: 50 }));
    list = (await book()).lists[0]!;
    expect(list.rows[0]!.amount).toBe(25_000_00);
    const log = await inA((tx) => payHistoryOf(tx, 'pay_list', l.id, NAMES));
    expect(log).toHaveLength(2);
    // Правка без изменений в историю не попадает.
    await inA((tx) => editPayList(tx, CTX, NAMES, l.id, list.version, { percent: 50 }));
    expect(await inA((tx) => payHistoryOf(tx, 'pay_list', l.id, NAMES))).toHaveLength(2);
    list = (await book()).lists[0]!;
    await expect(
      inA((tx) => editPayList(tx, CTX, NAMES, l.id, 1, { percent: 30 })),
    ).rejects.toEqual(changed);
    await expect(
      inA((tx) => editPayList(tx, CTX, NAMES, l.id, list.version, { paidOn: '2026-12-21' })),
    ).rejects.toEqual(code('pay_date_future'));
    await make('2026-12');
    await expect(
      pay([{ personId: x, amount: 1_00 }], { kind: 'adv', month: '2026-12' }),
    ).rejects.toEqual(code('pay_list_no_advance'));
    await expect(
      inA((tx) =>
        payPayList(tx, CTX, NAMES, l.id, {
          version: list.version,
          account: 'cash',
          paidOn: TODAY,
          rows: [{ personId: x, amount: 1_00 }],
          requestKey: randomUUID(),
        }),
      ),
    ).rejects.toEqual(code('pay_list_approved'));
  });

  it('исправление: действует прежний расчёт, после записи лишнее само не вычитается; удержать — до 20 %, удержание отменяется', async () => {
    const x = await worker('Асанова Айгуль');
    await make('2026-10');
    const was = (await sheet('2026-10')).rows[0]!.net;
    await pay([{ personId: x, amount: was }], { month: '2026-10' });
    const s = await sheet('2026-10');
    await expect(inA((tx) => startPayFix(tx, CTX, s.id, s.version, ''))).rejects.toEqual(
      code('pay_reason_required'),
    );
    await inA((tx) => startPayFix(tx, CTX, s.id, s.version, 'Завышен оклад'));
    await inA((tx) => cancelPayFix(tx, CTX, s.id, s.version + 1));
    expect((await sheet('2026-10')).fixRows).toEqual([]);
    await inA((tx) => startPayFix(tx, CTX, s.id, s.version + 2, 'Завышен оклад'));
    await inA((tx) =>
      addPayPremium(tx, CTX, {
        personId: x,
        month: '2026-10',
        amount: 30_000_00,
        reason: 'Завышен оклад',
        requestKey: null,
        kind: 'correction',
        way: '=',
      }),
    );
    let d = await sheet('2026-10');
    expect([d.rows[0]!.net, d.fixRows[0]!.gross]).toEqual([was, 30_000_00]);
    // «Обзор» и отчёты показывают утверждённое, сам документ — исправление.
    const how = async (fix: boolean) =>
      (await inA(async (tx) =>
        payHowOf(tx, await loadPayBook(tx, TODAY), x, '2026-10', NAMES, { fix }),
      ))!;
    expect([(await how(false)).net, (await how(true)).gross]).toEqual([was, 30_000_00]);
    const notice = await approve('2026-10');
    expect(notice).toMatchObject({ fixed: true, userIds: [] });
    d = await sheet('2026-10');
    expect([d.fix, d.fixCount, d.rows[0]!.gross]).toEqual([null, 1, 30_000_00]);

    await make('2026-11');
    let bk = await book();
    const over = was - d.rows[0]!.net;
    expect(bk.balances.excess(x, '2026-10')).toBe(over);
    const nov = bk.sheet('2026-11')!.rows[0]!;
    expect(bk.balances.left(nov, '2026-11')).toBe(nov.net);
    const max = Math.min(over, Math.floor(nov.net * 0.2));
    const hold = (amount: number, o: { agreed?: boolean; paidOn?: string; key?: string } = {}) =>
      inA((tx) =>
        withholdOverpaid(tx, CTX, {
          personId: x,
          overpaidMonth: '2026-10',
          month: '2026-11',
          reason: 'error',
          amount,
          paidOn: o.paidOn ?? TODAY,
          agreed: o.agreed ?? true,
          requestKey: o.key ?? randomUUID(),
        }),
      );
    await expect(hold(max + 1)).rejects.toEqual(code('pay_withhold_over'));
    await expect(hold(max, { agreed: false })).rejects.toEqual(code('pay_withhold_disputed'));
    await expect(hold(max, { paidOn: '2026-11-19' })).rejects.toEqual(code('pay_withhold_late'));
    const key = randomUUID();
    const h = await hold(max, { key });
    expect(await hold(max, { key })).toMatchObject({ id: h.id });
    bk = await book();
    expect(bk.withheld).toHaveLength(1);
    expect(bk.balances.left(nov, '2026-11')).toBe(nov.net - max);
    expect(bk.balances.excess(x, '2026-10')).toBe(over - max);
    // На экране удержанное стоит в «Авансе»: «На руки» − «Аванс» = «К выплате».
    const [shown] = (
      await inA(async (tx) => {
        const b2 = await loadPayBook(tx, TODAY);
        return paySheetView(tx, b2, b2.sheet('2026-11')!.id, NAMES);
      })
    ).rows;
    expect([shown!.advance, shown!.due, shown!.paid]).toEqual([max, nov.net - max, 0]);
    // В закрытом месяце удержание не отменить.
    await db.admin.db.execute(
      sql`insert into month_closings (org_id, month, status, closed_at, closed_by, totals) values (${a.orgId}::uuid, '2026-11-01', 'closed', now(), ${a.ownerUserId}::uuid, '{}'::jsonb)`,
    );
    await expect(inA((tx) => cancelWithhold(tx, CTX, h.id))).rejects.toMatchObject({
      name: 'MonthClosedError',
    });
    await db.admin.db.execute(sql`delete from month_closings`);
    await inA((tx) => cancelWithhold(tx, CTX, h.id));
    bk = await book();
    expect([bk.withheld.length, bk.balances.excess(x, '2026-10')]).toEqual([0, over]);
  });

  it('налог и взносы: налог — от выплат, взносы — от начисленного; оплата не больше остатка', async () => {
    const x = await worker('Асанова Айгуль');
    await make('2026-10');
    let due = await inA((tx) => payTaxDue(tx, TODAY));
    expect(due.map((d) => d.kind)).toEqual(['soc']);
    const r = (await sheet('2026-10')).rows[0]!;
    await pay([{ personId: x, amount: r.net }], { month: '2026-10' });
    due = await inA((tx) => payTaxDue(tx, TODAY));
    expect(due.find((d) => d.kind === 'tax')).toMatchObject({
      sum: r.tax + r.top,
      month: '2026-10',
    });
    expect(due.find((d) => d.kind === 'soc')!.sum).toBe(r.soc + r.firm);
    const tax = (amount: number, key = randomUUID()) =>
      inA((tx) =>
        payPayrollTax(tx, CTX, NAMES, {
          month: '2026-10',
          kind: 'soc',
          amount,
          paidOn: TODAY,
          account: 'cash',
          note: '',
          requestKey: key,
        }),
      );
    await expect(tax(r.soc + r.firm + 1)).rejects.toEqual(code('pay_tax_over'));
    const key = randomUUID();
    const one = await tax(r.soc + r.firm, key);
    expect(await tax(r.soc + r.firm, key)).toMatchObject({ id: one.id });
    await expect(tax(1)).rejects.toEqual(code('pay_tax_nothing'));
    expect(await inA((tx) => payTotals(tx, '2026-10', TODAY))).toEqual({
      month: '2026-10',
      gross: r.gross,
      intern: 0,
      cost: r.cost,
      due: 0,
      soc: { due: r.soc + r.firm, paid: r.soc + r.firm },
      tax: { due: r.tax + r.top, paid: 0 },
    });
    await inA((tx) => cancelPayrollTax(tx, CTX, one.id, 'Ошибка'));
    expect((await book()).taxPayments).toEqual([]);
  });

  it('закрытый месяц: зарплата не пишется, пока владелец не открыл раздел', async () => {
    const x = await worker('Асанова Айгуль');
    await inA((tx) => createPaySheet(tx, CTX, '2026-11'));
    const s = await sheet('2026-11');
    await db.admin.db.execute(
      sql`insert into month_closings (org_id, month, status, closed_at, closed_by, totals) values (${a.orgId}::uuid, '2026-11-01', 'closed', now(), ${a.ownerUserId}::uuid, '{}'::jsonb)`,
    );
    const shut = expect.objectContaining({ name: 'MonthClosedError', section: 'pay' });
    await expect(inA((tx) => recalcPaySheet(tx, CTX, s.id))).rejects.toEqual(shut);
    await expect(approve('2026-11')).rejects.toEqual(shut);
    await expect(
      inA((tx) => markTimesheet(tx, CTX, '2026-11', [{ personId: x, day: '2026-11-04', mark: 4 }])),
    ).rejects.toEqual(shut);
    // Деньги датой закрытого месяца не записать и не отменить.
    await expect(
      pay([{ personId: x, amount: 1_00 }], { month: '2026-12', kind: 'adv', paidOn: '2026-11-20' }),
    ).rejects.toEqual(shut);
    await expect(
      inA((tx) =>
        addPayPremium(tx, CTX, {
          personId: x,
          month: '2026-11',
          amount: 1_00,
          reason: 'x',
          requestKey: null,
          kind: 'correction',
          way: '+',
        }),
      ),
    ).rejects.toEqual(shut);
    // Открытый месяц рядом работает.
    await expect(inA((tx) => createPaySheet(tx, CTX, '2026-10'))).resolves.toMatchObject({
      month: '2026-10',
    });
  });

  it('закрытый месяц: выплату, налог и исправление не отменить', async () => {
    const x = await worker('Асанова Айгуль');
    await make('2026-10');
    const net = (await sheet('2026-10')).rows[0]!.net;
    await pay([{ personId: x, amount: net }], { paidOn: '2026-11-05' });
    const tax = await inA((tx) =>
      payPayrollTax(tx, CTX, NAMES, {
        month: '2026-10',
        kind: 'soc',
        amount: 1_00,
        paidOn: '2026-11-10',
        account: 'cash',
        note: '',
        requestKey: randomUUID(),
      }),
    );
    await inA((tx) => createPaySheet(tx, CTX, '2026-11'));
    await approve('2026-11');
    const s = await sheet('2026-11');
    await inA((tx) => startPayFix(tx, CTX, s.id, s.version, 'Проверка'));
    await db.admin.db.execute(
      sql`insert into month_closings (org_id, month, status, closed_at, closed_by, totals) values (${a.orgId}::uuid, '2026-11-01', 'closed', now(), ${a.ownerUserId}::uuid, '{}'::jsonb)`,
    );
    const shut = expect.objectContaining({ name: 'MonthClosedError', section: 'pay' });
    const out = (await book()).outs[0]!;
    await expect(inA((tx) => cancelPayOut(tx, CTX, out.id, 'x'))).rejects.toEqual(shut);
    await expect(inA((tx) => cancelPayrollTax(tx, CTX, tax.id, 'x'))).rejects.toEqual(shut);
    await expect(
      inA((tx) =>
        payPayrollTax(tx, CTX, NAMES, {
          month: '2026-10',
          kind: 'soc',
          amount: 1_00,
          paidOn: '2026-11-30',
          account: 'cash',
          note: '',
          requestKey: randomUUID(),
        }),
      ),
    ).rejects.toEqual(shut);
    await expect(
      inA(async (tx) =>
        cancelPayFix(tx, CTX, s.id, (await loadPayBook(tx, TODAY)).sheet('2026-11')!.version),
      ),
    ).rejects.toEqual(shut);
  });

  it('премия «каждый месяц»: повторяется, после утверждения не стирается, а заканчивается', async () => {
    const id = await worker('Асанова Айгуль');
    const input = {
      personId: id,
      month: '2026-10',
      amount: 5_000_00,
      reason: 'За наставничество',
      requestKey: randomUUID(),
      kind: 'premium',
      way: '+',
      everyMonth: true,
    } as const;
    const x = await inA((tx) => addPayPremium(tx, CTX, input));
    expect(await inA((tx) => addPayPremium(tx, CTX, input))).toMatchObject({ id: x.id });
    for (const other of [{ amount: 1_00 }, { everyMonth: false }, { way: '-' as const }])
      await expect(inA((tx) => addPayPremium(tx, CTX, { ...input, ...other }))).rejects.toEqual(
        expect.objectContaining({ name: 'RequestKeyConflictError' }),
      );
    await make('2026-10');
    await inA((tx) => createPaySheet(tx, CTX, '2026-11'));
    const gross = async (m: YearMonth) => (await sheet(m)).rows[0]!.gross;
    expect([await gross('2026-10'), await gross('2026-11')]).toEqual([55_000_00, 55_000_00]);
    await inA((tx) => deletePayPremium(tx, CTX, x.id, 'Больше не ведёт'));
    expect([await gross('2026-10'), await gross('2026-11')]).toEqual([55_000_00, 50_000_00]);
    expect((await person(id)).premiums).toMatchObject([{ until: '2026-10' }]);
    await expect(inA((tx) => deletePayPremium(tx, CTX, x.id, 'x'))).rejects.toEqual(
      code('pay_sheet_locked'),
    );
  });

  it('больничный: сумму вводит бухгалтер, она вне налога; устаревшая версия и чужой вид — отказ', async () => {
    const id = await worker('Асанова Айгуль');
    // Отметка в табеле заводит больничный без суммы: её вводят отдельно.
    await inA((tx) =>
      markTimesheet(tx, CTX, '2026-10', [
        { personId: id, day: '2026-10-05', mark: 'sick' },
        { personId: id, day: '2026-10-12', mark: 'free' },
      ]),
    );
    const list = (await person(id)).absences;
    const sick = list.find((a) => a.kind === 'sick')!;
    const free = list.find((a) => a.kind === 'free')!;
    expect(sick.sum).toBeNull();
    await inA((tx) => createPaySheet(tx, CTX, '2026-10'));
    const row = async () => (await sheet('2026-10')).rows[0]!;
    const before = await row();
    const set = (x: string, amount: number, version = 1) =>
      inA((tx) => setSickAmounts(tx, CTX, [{ id: x, amount, version }]));
    await expect(set(sick.id, 1_00, 7)).rejects.toEqual(changed);
    await expect(set(free.id, 1_00)).rejects.toEqual(code('pay_sick_sum'));
    await set(sick.id, 3_000_00);
    const after = await row();
    expect([after.sick, after.gross, after.soc, after.tax]).toEqual([
      3_000_00,
      before.gross + 3_000_00,
      before.soc,
      before.tax,
    ]);
    await approve('2026-10');
    await expect(set(sick.id, 1_00, 2)).rejects.toEqual(code('pay_sheet_locked'));
  });

  it('начальные данные: средний заработок входит в отпускные, «с начала года» — в листок; версия', async () => {
    const id = await worker('Асанова Айгуль');
    const save = (version: number | null, input: Parameters<typeof savePayOpening>[4]) =>
      inA((tx) => savePayOpening(tx, CTX, id, version, input));
    await save(null, { vacationLeft: 12, averageEarnings: 88_800_00 });
    await save(1, { ytdGross: 450_000_00, ytdSocial: 45_000_00, ytdTax: 39_600_00 });
    await expect(save(1, { vacationLeft: 1, averageEarnings: 0 })).rejects.toEqual(changed);
    expect((await person(id)).opening).toMatchObject({
      vacationLeft: 12,
      averageEarnings: 88_800_00,
      ytdGross: 450_000_00,
    });
    await inA((tx) =>
      addPayAbsence(tx, CTX, {
        personId: id,
        kind: 'vac',
        from: '2026-10-05',
        to: '2026-10-06',
        amount: null,
      }),
    );
    await make('2026-10');
    // Средний день = средний заработок ÷ 29,6.
    expect((await sheet('2026-10')).rows[0]!.lines.find((l) => l.k === 'vac')?.sum).toBe(
      2 * 3_000_00,
    );
    const how = (await inA(async (tx) =>
      payHowOf(tx, await loadPayBook(tx, TODAY), id, '2026-10', NAMES),
    ))!;
    expect(how.year?.gross).toBe(450_000_00 + how.gross);
  });

  it('стажировка продлевается только вперёд и только у стажёра; увольнение считает компенсацию и не повторяется', async () => {
    const id = await worker('Бекова Нурай', { kind: 'st', salary: 15_000_00 });
    const extend = async (who: string, until: string, seen?: string) => {
      const stamp = seen ?? payTermsStamp(await person(who));
      return inA((tx) => extendInternship(tx, CTX, who, until, stamp));
    };
    await expect(extend(id, TODAY)).rejects.toEqual(code('pay_until_past'));
    await expect(extend(id, '2027-03-01', 'старое')).rejects.toEqual(changed);
    await extend(id, '2027-03-01');
    expect((await person(id)).terms[0]!.trialUntil).toBe('2027-03-01');

    const x = await worker('Асанова Айгуль');
    await expect(extend(x, '2027-03-01')).rejects.toEqual(code('pay_not_intern'));
    await inA((tx) =>
      savePayOpening(tx, CTX, x, null, { vacationLeft: 5, averageEarnings: 88_800_00 }),
    );
    const fire = async (date: string) => {
      const seen = payTermsStamp(await person(x));
      return inA((tx) => dismissPayPerson(tx, CTX, x, { date, days: 5, seen }));
    };
    await expect(fire('2026-01-09')).rejects.toEqual(code('pay_dismiss_before'));
    await fire('2026-12-18');
    await expect(fire('2026-12-18')).rejects.toEqual(code('pay_dismissed'));
    await inA((tx) => createPaySheet(tx, CTX, '2026-12'));
    const row = (await sheet('2026-12')).rows.find((r) => r.personId === x)!;
    expect(row.lines.find((l) => l.k === 'comp')?.sum).toBe(5 * 3_000_00);
  });

  it('черновик: «Настроить», смена месяца, удаление; увольнение считает компенсацию; итоги по месяцам', async () => {
    const [x, y] = [await worker('Асанова Айгуль'), await worker('Бекова Нурай')];
    const { id } = await inA((tx) => createPaySheet(tx, CTX, '2026-11'));
    let s = await sheet('2026-11');
    await expect(
      inA((tx) => editPaySheet(tx, CTX, id, s.version, { config: { off: [x, y] } })),
    ).rejects.toEqual(code('pay_sheet_nobody'));
    await inA((tx) => editPaySheet(tx, CTX, id, s.version, { config: { off: [x] } }));
    s = await sheet('2026-11');
    expect(s.rows.map((r) => r.personId)).toEqual([y]);
    await expect(
      inA((tx) => editPaySheet(tx, CTX, id, s.version, { accruedOn: '2026-10-30' })),
    ).rejects.toEqual(code('pay_sheet_date'));
    await inA((tx) => editPaySheet(tx, CTX, id, s.version, { month: '2026-10' }));
    s = await sheet('2026-10');
    expect(s.rows).toHaveLength(2);
    expect(await inA((tx) => payMonthState(tx, '2026-10', TODAY))).toEqual({
      people: 2,
      sheet: 'draft',
    });
    await inA((tx) => deletePaySheet(tx, CTX, id, s.version));
    expect(await inA((tx) => payMonthState(tx, '2026-10', TODAY))).toMatchObject({ sheet: 'none' });

    await inA(async (tx) => {
      const p = (await loadPayBook(tx, TODAY)).person(x)!;
      await dismissPayPerson(tx, CTX, x, {
        date: '2026-12-10',
        days: 5,
        seen: payTermsStamp(p),
      } as never);
    });
    const list = await inA((tx) =>
      payMonths(tx, { from: '2026-10', to: '2026-12', today: TODAY, names: true }),
    );
    expect(list.map((m) => [m.month, m.state, m.people])).toEqual([
      ['2026-10', 'calc', 2],
      ['2026-11', 'calc', 2],
      ['2026-12', 'calc', 2],
    ]);
    const closed = await inA((tx) =>
      payMonths(tx, { from: '2026-10', to: '2026-10', today: TODAY, names: false }),
    );
    expect(closed[0]!.rows).toBeNull();
  });
});
