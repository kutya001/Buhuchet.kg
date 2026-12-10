import { describe, expect, it } from 'vitest';
import { feeImpact } from '../fees/impact';
import type { PermissionId } from '../roles/permissions';
import type { CpFeeSubject } from './bulk-fee-params';
import {
  cpFillCurrentRate,
  cpFillDate,
  cpFillDay,
  cpFillFeeChanges,
  cpFillFromDefault,
  cpFillMissing,
  cpFillMoney,
  cpFillMonth,
  cpFillNo,
  cpFillPeriod,
  cpFillPlan,
  cpFillReasonNeeded,
  cpFillShown,
  type CpFillSubject,
  type CpFillValues,
} from './bulk-fill';

/*
 * «Заполнить по списку» (доработки 10.12.2026, блок 1, пункт 3; прототип v202 `cpFillDlg`): разбор ячеек,
 * права столбцов, что изменится, что неверно, кто пропускается, когда нужна причина, правки для «Деньги».
 */

const today = '2026-12-10';

/** Начало 15.09.2026, заведён 05.10.2026: галочка «за месяцы до заведения» есть. */
const fee = (over: Partial<CpFeeSubject> = {}): CpFeeSubject => ({
  oneOff: false,
  start: '2026-09-15',
  createdOn: '2026-10-05',
  feeDay: 10,
  firstMonth: 'full',
  periods: [{ from: '2026-09', to: null }],
  tariffs: [],
  fromStart: false,
  marks: [],
  late: [],
  ...over,
});

const cp = (over: Partial<CpFillSubject> = {}): CpFillSubject => ({
  id: 'a',
  archived: false,
  oneOff: false,
  start: '2026-09-15',
  phone: '+996555100200',
  head: 'Иванов',
  contact: '',
  note: '',
  contractNo: '12',
  contractDate: '2026-09-01',
  feeDay: 10,
  fee: fee(),
  ...over,
});

const plan = (subjects: CpFillSubject[], rows: Record<string, CpFillValues>, pre = false) =>
  cpFillPlan(subjects, new Map(Object.entries(rows)), { pre, today });

describe('разбор ячеек (прототип `fillMon`, `fillDate`, периодичность, день оплаты)', () => {
  it('месяц: «11.2026», «2026-11», «ноябрь 2026», «мая 2027»; неверное — null', () => {
    expect(cpFillMonth('11.2026')).toBe('2026-11');
    expect(cpFillMonth(' 1/2027 ')).toBe('2027-01');
    expect(cpFillMonth('2026-3')).toBe('2026-03');
    expect(cpFillMonth('Ноябрь 2026')).toBe('2026-11');
    expect(cpFillMonth('мая 2027')).toBe('2027-05');
    expect(cpFillMonth('13.2026')).toBeNull();
    expect(cpFillMonth('ноябрь')).toBeNull();
    expect(cpFillMonth('абв 2026')).toBeNull();
  });

  it('дата: «12.11.2026» и «2026-11-12»; несуществующая — null', () => {
    expect(cpFillDate('12.11.2026')).toBe('2026-11-12');
    expect(cpFillDate('1.2.2026')).toBe('2026-02-01');
    expect(cpFillDate('2026-11-12')).toBe('2026-11-12');
    expect(cpFillDate('31.02.2026')).toBeNull();
    expect(cpFillDate('12.11')).toBeNull();
  });

  it('периодичность «в месяц» / «в год» и день оплаты 1–28', () => {
    expect(cpFillPeriod('в месяц')).toBe('M');
    expect(cpFillPeriod('Мес')).toBe('M');
    expect(cpFillPeriod('в год')).toBe('Y');
    expect(cpFillPeriod('г')).toBe('Y');
    expect(cpFillPeriod('в неделю')).toBeNull();
    expect(cpFillDay('5')).toBe(5);
    expect(cpFillDay('28')).toBe(28);
    expect(cpFillDay('29')).toBeNull();
    expect(cpFillDay('0')).toBeNull();
    expect(cpFillDay('5,5')).toBeNull();
  });
});

describe('столбцы: права и кому не меняются (прототип `perm`, `no`)', () => {
  it('столбцов оплаты нет без «Видеть плату за обслуживание»; права столбца — все нужны', () => {
    expect(cpFillShown('fee', false)).toBe(false);
    expect(cpFillShown('fday', false)).toBe(false);
    expect(cpFillShown('phone', false)).toBe(true);
    const can = (p: PermissionId) => p === 'fee' || p === 'createCp';
    expect(cpFillMissing('fee', can)).toEqual(['tariff']);
    expect(cpFillMissing('fday', can)).toEqual([]);
    expect(cpFillMissing('note', (p) => p === 'fee')).toEqual(['createCp']);
  });

  it('у архивного не меняется ничего, у разового — оплата и дата начала', () => {
    expect(cpFillNo('phone', { archived: true, oneOff: false })).toBe('archived');
    expect(cpFillNo('fee', { archived: false, oneOff: true })).toBe('one_off');
    expect(cpFillNo('start', { archived: false, oneOff: true })).toBe('one_off');
    expect(cpFillNo('phone', { archived: false, oneOff: true })).toBeNull();
  });
});

describe('месяц заранее и текущая ставка (прототип `fillFrom0`, `curTariff`)', () => {
  it('без ставки — первый месяц начислений (с галочкой — месяц начала), со ставкой — текущий', () => {
    expect(cpFillFromDefault(fee(), false, today)).toBe('2026-10');
    expect(cpFillFromDefault(fee(), true, today)).toBe('2026-09');
    const tariffs = [{ amount: 500_000, period: 'M' as const, from: '2026-10' }];
    expect(cpFillFromDefault(fee({ tariffs }), false, today)).toBe('2026-12');
  });

  it('текущая ставка — последняя с месяцем не позже текущего, иначе ближайшая будущая', () => {
    const a = { amount: 1, period: 'M' as const, from: '2026-10' };
    const b = { amount: 2, period: 'M' as const, from: '2027-02' };
    expect(cpFillCurrentRate([b, a], today)).toEqual(a);
    expect(cpFillCurrentRate([b], today)).toEqual(b);
    expect(cpFillCurrentRate([], today)).toBeNull();
  });
});

describe('план окна (прототип `row`, шаг 2)', () => {
  it('у каждого своя ставка; на месяц со ставкой — её правка; равное — не изменение', () => {
    const rate = { amount: 500_000, period: 'M' as const, from: '2026-10' };
    const p = plan([cp({ id: 'a' }), cp({ id: 'b', fee: fee({ tariffs: [rate] }) })], {
      a: { fee: { amount: 300_000, period: 'M', from: '2026-11' } },
      b: { fee: { amount: 600_000, period: 'M', from: '2026-10' } },
    });
    expect(p.errors).toEqual([]);
    expect(p.change.get('a')!.tariff).toEqual({
      amount: 300_000,
      period: 'M',
      from: '2026-11',
      was: null,
      pre: false,
    });
    expect(p.change.get('b')!.tariff!.was).toEqual(rate);
    const same = plan([cp({ fee: fee({ tariffs: [rate] }) })], { a: { fee: { ...rate } } });
    expect(same.change.size).toBe(0);
    expect(same.skipped).toEqual([{ id: 'a', reason: 'same' }]);
  });

  it('месяц раньше первого месяца начислений — ошибка с месяцем; галочка сдвигает к началу', () => {
    const row = { a: { fee: { amount: 300_000, period: 'M' as const, from: '2026-09' } } };
    const p = plan([cp()], row);
    expect(p.errors).toEqual([{ id: 'a', col: 'from', code: 'month_early', month: '2026-10' }]);
    expect(p.change.size).toBe(0);
    expect(p.skipped).toEqual([]);
    const withPre = plan([cp()], row, true);
    expect(withPre.errors).toEqual([]);
    expect(withPre.change.get('a')!.tariff!.pre).toBe(true);
  });

  it('текстовые поля, день оплаты и договор — «было → станет»; дата договора позже сегодня — ошибка', () => {
    const p = plan([cp()], {
      a: { phone: '+996555100201', head: 'Иванов', note: 'По списку', fday: 5, contractNo: '12' },
    });
    expect(p.change.get('a')).toEqual({
      phone: { from: '+996555100200', to: '+996555100201' },
      note: { from: '', to: 'По списку' },
      fday: { from: 10, to: 5 },
    });
    expect(plan([cp()], { a: { contractDate: '2026-12-11' } }).errors).toEqual([
      { id: 'a', col: 'cdate', code: 'future' },
    ]);
    expect(plan([cp()], { a: { contractDate: '2026-12-01' } }).change.get('a')).toEqual({
      contractDate: { from: '2026-09-01', to: '2026-12-01' },
    });
  });

  it('дата начала: позже сегодня, раньше 2000 года и правила изменения даты — ошибки', () => {
    expect(plan([cp()], { a: { start: '2026-12-11' } }).errors[0]).toMatchObject({
      code: 'future',
    });
    expect(plan([cp()], { a: { start: '1999-12-31' } }).errors[0]).toMatchObject({ code: 'year' });
    const facts = {
      today,
      firstPeriodTo: null,
      paidMonth: '2026-09',
      report: { name: 'ЕН за 3 кв.', submittedOn: '2026-10-20' },
    };
    expect(plan([cp({ startFacts: facts })], { a: { start: '2026-10-01' } }).errors).toEqual([
      { id: 'a', col: 'start', code: 'start_paid', month: '2026-09' },
    ]);
    expect(
      plan([cp({ startFacts: { ...facts, paidMonth: null } })], { a: { start: '2026-11-01' } })
        .errors,
    ).toEqual([
      { id: 'a', col: 'start', code: 'start_report', report: 'ЕН за 3 кв.', date: '2026-10-20' },
    ]);
    expect(
      plan([cp({ startFacts: { ...facts, report: null, paidMonth: null } })], {
        a: { start: '2026-09-01' },
      }).change.get('a'),
    ).toEqual({ start: { from: '2026-09-15', to: '2026-09-01' } });
  });

  it('архивный и разовый пропускаются с причиной; у разового текстовые поля меняются', () => {
    const p = plan(
      [cp({ id: 'arc', archived: true }), cp({ id: 'one', oneOff: true }), cp({ id: 'x' })],
      {
        arc: { phone: '+996555100201' },
        one: { fee: { amount: 1, period: 'M', from: '2026-12' }, fday: 3 },
        x: {},
      },
    );
    expect(p.skipped).toEqual([
      { id: 'arc', reason: 'archived' },
      { id: 'one', reason: 'one_off' },
      { id: 'x', reason: 'same' },
    ]);
    expect(plan([cp({ oneOff: true })], { a: { note: 'Новое' } }).change.get('a')).toEqual({
      note: { from: '', to: 'Новое' },
    });
  });

  it('причина пропуска — по включённым столбцам окна (прототип `cols()`): пустые ячейки архивного и разового — их причина, у обычного — «значения уже такие»', () => {
    const subjects = [
      cp({ id: 'arc', archived: true }),
      cp({ id: 'one', oneOff: true }),
      cp({ id: 'x' }),
    ];
    const rows = new Map<string, CpFillValues>();
    const on = { pre: false, today, cols: ['fee', 'from'] as const };
    expect(cpFillPlan(subjects, rows, { ...on, cols: [...on.cols] }).skipped).toEqual([
      { id: 'arc', reason: 'archived' },
      { id: 'one', reason: 'one_off' },
      { id: 'x', reason: 'same' },
    ]);
    // Включён и «Телефон»: у разового он меняется — причина общая, «значения уже такие».
    expect(
      cpFillPlan(subjects, rows, { pre: false, today, cols: ['fee', 'phone'] }).skipped.map(
        (x) => x.reason,
      ),
    ).toEqual(['archived', 'same', 'same']);
  });

  it('та же ставка на тот же месяц с галочкой «до заведения» — не изменение (прототип `row`)', () => {
    const rate = { amount: 500_000, period: 'M' as const, from: '2026-10' };
    const p = plan([cp({ fee: fee({ tariffs: [rate] }) })], { a: { fee: rate } }, true);
    expect(p.change.size).toBe(0);
    expect(p.skipped).toEqual([{ id: 'a', reason: 'same' }]);
  });

  it('без платы в ответе (нет права) ставка и день оплаты не считаются', () => {
    const p = plan([cp({ fee: undefined })], {
      a: { fee: { amount: 1, period: 'M', from: '2026-12' } },
    });
    expect(p.change.size).toBe(0);
  });
});

describe('причина и «Деньги» (прототип `needWhy`, `mut`)', () => {
  it('причина нужна для даты начала, ставки с прошлого или текущего месяца и правки ставки месяца', () => {
    const ch = (c: object) => new Map([['a', c]]);
    const t = { amount: 1, period: 'M' as const, pre: false };
    expect(cpFillReasonNeeded(ch({ tariff: { ...t, from: '2027-01', was: null } }), today)).toBe(
      false,
    );
    expect(cpFillReasonNeeded(ch({ tariff: { ...t, from: '2026-12', was: null } }), today)).toBe(
      true,
    );
    expect(
      cpFillReasonNeeded(
        ch({ tariff: { ...t, from: '2027-01', was: { amount: 2, period: 'M', from: '2027-01' } } }),
        today,
      ),
    ).toBe(true);
    expect(cpFillReasonNeeded(ch({ start: { from: '2026-09-15', to: '2026-09-01' } }), today)).toBe(
      true,
    );
    expect(cpFillReasonNeeded(ch({ phone: { from: '1', to: '2' } }), today)).toBe(false);
  });

  it('ставка 5 000 с прошлого месяца у контрагента без ставки: долг растёт на 10 000', () => {
    const p = plan([cp()], { a: { fee: { amount: 500_000, period: 'M', from: '2026-11' } } });
    const c = p.change.get('a')!;
    expect(cpFillMoney(c)).toBe(true);
    expect(cpFillMoney({ phone: { from: '1', to: '2' } })).toBe(false);
    expect(cpFillFeeChanges(c)).toEqual([
      { type: 'tariff', amount: 500_000, period: 'M', from: '2026-11' },
    ]);
    const imp = feeImpact(cp().fee!, cpFillFeeChanges(c), [], today);
    expect(imp.debtAfter - imp.debtBefore).toBe(1_000_000);
  });

  it('галочка «до заведения» и дата начала — в правках', () => {
    const p = plan(
      [cp()],
      { a: { fee: { amount: 500_000, period: 'M', from: '2026-09' }, start: '2026-09-01' } },
      true,
    );
    expect(cpFillFeeChanges(p.change.get('a')!)).toEqual([
      { type: 'start', date: '2026-09-01' },
      { type: 'tariff', amount: 500_000, period: 'M', from: '2026-09', fromStart: true },
    ]);
  });
});
