import { describe, expect, it } from 'vitest';
import type { PermissionId } from '../roles/permissions';
import {
  cpFeeChanges,
  cpFeeMoney,
  cpFeeParamSkip,
  cpFeeReasonNeeded,
  cpFeeValuesProblem,
  type CpFeeSubject,
  type CpFeeValues,
} from './bulk-fee-params';
import { cpParamMissing, cpParamSkipOf, cpParamsPlan, type CpParamSubject } from './bulk-params';

/*
 * Параметры оплаты в «Изменить параметры» (доработки 10.12.2026, блок 1, пункт 4; прототип v202 `cpFeeDefs`):
 * кто пропускается и почему, проверка значений, когда нужна причина, правки для «Деньги».
 */

const today = '2026-12-10';

/** Начало 15.09.2026, заведён 05.10.2026: галочка «за месяцы до заведения» есть. */
const f = (over: Partial<CpFeeSubject> = {}): CpFeeSubject => ({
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

const fee = (over: Partial<NonNullable<CpFeeValues['fee']>> = {}): CpFeeValues => ({
  fee: { amount: 500_000, period: 'M', from: '2026-12', only: true, fromStart: false, ...over },
});

const rate = { amount: 500_000, period: 'M' as const, from: '2026-10' };

describe('стоимость обслуживания (прототип `fee`)', () => {
  it('«Только тем, у кого ставки нет» — со ставкой пропускается', () => {
    expect(cpFeeParamSkip('fee', fee(), f({ tariffs: [rate] }))).toEqual({ reason: 'has_rate' });
    expect(cpFeeParamSkip('fee', fee({ only: false }), f({ tariffs: [rate] }))).toBeNull();
    expect(cpFeeParamSkip('fee', fee(), f())).toBeNull();
  });

  it('месяц раньше первого месяца начислений — с месяцем; галочка сдвигает его к началу', () => {
    expect(cpFeeParamSkip('fee', fee({ from: '2026-09' }), f())).toEqual({
      reason: 'month_early',
      month: '2026-10',
    });
    expect(cpFeeParamSkip('fee', fee({ from: '2026-09', fromStart: true }), f())).toBeNull();
    // Галочка уже стоит у контрагента — начисления и так с месяца начала.
    expect(cpFeeParamSkip('fee', fee({ from: '2026-09' }), f({ fromStart: true }))).toBeNull();
    expect(cpFeeParamSkip('fee', fee({ from: '2026-08', fromStart: true }), f())).toEqual({
      reason: 'month_early',
      month: '2026-09',
    });
  });

  it('та же ставка с того же месяца — «значение уже такое»; с галочкой — изменение', () => {
    const c = f({ tariffs: [rate] });
    expect(cpFeeParamSkip('fee', fee({ only: false, from: '2026-10' }), c)).toEqual({
      reason: 'same',
    });
    expect(cpFeeParamSkip('fee', fee({ only: false, from: '2026-10', period: 'Y' }), c)).toBeNull();
    expect(
      cpFeeParamSkip('fee', fee({ only: false, from: '2026-10', fromStart: true }), c),
    ).toBeNull();
  });
});

describe('первый неполный месяц и день оплаты (прототип `first`, `fday`)', () => {
  it('начато с 1-го числа, ставка в год — пропуск; то же правило — «значение уже такое»', () => {
    expect(cpFeeParamSkip('first', { first: 'next' }, f({ start: '2026-09-01' }))).toEqual({
      reason: 'first_day',
    });
    const yearly = f({ tariffs: [{ amount: 1, period: 'Y', from: '2026-09' }] });
    expect(cpFeeParamSkip('first', { first: 'next' }, yearly)).toEqual({ reason: 'yearly_rate' });
    expect(cpFeeParamSkip('first', { first: 'full' }, f())).toEqual({ reason: 'same' });
    expect(cpFeeParamSkip('first', { first: 'prorate' }, f())).toBeNull();
  });

  it('день оплаты', () => {
    expect(cpFeeParamSkip('fday', { fday: 10 }, f())).toEqual({ reason: 'same' });
    expect(cpFeeParamSkip('fday', { fday: 15 }, f())).toBeNull();
  });
});

describe('месяц без обслуживания и своя сумма (прототип `off`, `own`)', () => {
  it('поставить: до начала, вне обслуживания, уже стоит; снять — только где стоит', () => {
    const on = (month: string) => ({ off: { month, on: true } });
    expect(cpFeeParamSkip('off', on('2026-08'), f())).toEqual({ reason: 'month_before_start' });
    const paused = f({ periods: [{ from: '2026-09', to: '2026-10' }] });
    expect(cpFeeParamSkip('off', on('2026-11'), paused)).toEqual({ reason: 'month_paused' });
    expect(cpFeeParamSkip('off', on('2026-11'), f())).toBeNull();
    const marked = f({ marks: [{ month: '2026-11', kind: 'off' }] });
    expect(cpFeeParamSkip('off', on('2026-11'), marked)).toEqual({ reason: 'same' });
    const back = { off: { month: '2026-11', on: false } };
    expect(cpFeeParamSkip('off', back, f())).toEqual({ reason: 'same' });
    expect(cpFeeParamSkip('off', back, marked)).toBeNull();
  });

  it('своя сумма: месяц без обслуживания, вне обслуживания, без ставки «в месяц», та же сумма', () => {
    const own = (amount: number | null, month = '2026-11') => ({ own: { month, amount } });
    const c = f({ tariffs: [rate] });
    expect(
      cpFeeParamSkip('own', own(0), f({ ...c, marks: [{ month: '2026-11', kind: 'off' }] })),
    ).toEqual({ reason: 'month_off' });
    expect(cpFeeParamSkip('own', own(0, '2026-08'), c)).toEqual({ reason: 'month_not_served' });
    expect(
      cpFeeParamSkip('own', own(0), f({ ...c, periods: [{ from: '2026-09', to: '2026-10' }] })),
    ).toEqual({ reason: 'month_not_served' });
    expect(cpFeeParamSkip('own', own(0), f({ tariffs: [{ ...rate, period: 'Y' }] }))).toEqual({
      reason: 'no_monthly_rate',
    });
    expect(cpFeeParamSkip('own', own(0), c)).toBeNull();
    const owned = f({ ...c, marks: [{ month: '2026-11', kind: 'own', amount: 0 }] });
    expect(cpFeeParamSkip('own', own(0), owned)).toEqual({ reason: 'same' });
    expect(cpFeeParamSkip('own', own(100), owned)).toBeNull();
    // «Вернуть сумму по ставке» — только там, где своя сумма стоит.
    expect(cpFeeParamSkip('own', own(null), c)).toEqual({ reason: 'same' });
    expect(cpFeeParamSkip('own', own(null), owned)).toBeNull();
  });
});

describe('дата начала обслуживания (прототип `start`, `cpStartWhy`)', () => {
  const facts = { today, firstPeriodTo: null, paidMonth: null, report: null };

  it('та же дата — «значение уже такое»; мешают период, оплата, сданный отчёт', () => {
    expect(cpFeeParamSkip('start', { start: '2026-09-15' }, f())).toEqual({ reason: 'same' });
    expect(
      cpFeeParamSkip(
        'start',
        { start: '2026-11-01' },
        f({ startFacts: { ...facts, firstPeriodTo: '2026-10' } }),
      ),
    ).toEqual({ reason: 'start_period', month: '2026-10' });
    expect(
      cpFeeParamSkip(
        'start',
        { start: '2026-11-01' },
        f({ startFacts: { ...facts, paidMonth: '2026-10' } }),
      ),
    ).toEqual({ reason: 'start_paid', month: '2026-10' });
    const report = { name: 'НДС 09.2026', submittedOn: '2026-10-20' };
    expect(
      cpFeeParamSkip('start', { start: '2026-11-01' }, f({ startFacts: { ...facts, report } })),
    ).toEqual({ reason: 'start_report', report: 'НДС 09.2026', date: '2026-10-20' });
    expect(cpFeeParamSkip('start', { start: '2026-03-01' }, f({ startFacts: facts }))).toBeNull();
  });

  it('дата позже сегодня до плана не доходит — проверка `cpFeeValuesProblem`', () => {
    expect(() =>
      cpFeeParamSkip('start', { start: '2027-01-01' }, f({ startFacts: facts })),
    ).toThrow();
  });
});

describe('проверка значений и причина (прототип `bad`, `needWhy`)', () => {
  it('дата начала не позже сегодня и не раньше 2000 года; месяц — не дальше 12 месяцев', () => {
    expect(cpFeeValuesProblem({ start: '2026-12-11' }, today)).toEqual({
      field: 'start',
      code: 'start_future',
    });
    expect(cpFeeValuesProblem({ start: '1999-12-31' }, today)).toEqual({
      field: 'start',
      code: 'start_year',
    });
    expect(cpFeeValuesProblem({ start: today }, today)).toBeNull();
    expect(cpFeeValuesProblem({ off: { month: '2027-12', on: true } }, today)).toBeNull();
    expect(cpFeeValuesProblem({ off: { month: '2028-01', on: true } }, today)).toEqual({
      field: 'off',
      code: 'month_range',
    });
    expect(cpFeeValuesProblem({ own: { month: '2028-01', amount: 0 } }, today)).toEqual({
      field: 'own',
      code: 'month_range',
    });
  });

  it('причина: дата начала, месяц, своя сумма, ставка задним числом или не только без ставки', () => {
    expect(cpFeeReasonNeeded({ start: '2026-01-01' }, today)).toBe(true);
    expect(cpFeeReasonNeeded({ off: { month: '2026-12', on: true } }, today)).toBe(true);
    expect(cpFeeReasonNeeded({ own: { month: '2026-12', amount: null } }, today)).toBe(true);
    expect(cpFeeReasonNeeded(fee({ from: '2027-01' }), today)).toBe(false);
    expect(cpFeeReasonNeeded(fee({ from: '2026-12' }), today)).toBe(true);
    expect(cpFeeReasonNeeded(fee({ from: '2027-01', only: false }), today)).toBe(true);
    expect(cpFeeReasonNeeded({ first: 'next', fday: 5 }, today)).toBe(false);
  });
});

describe('деньги (прототип `imp`, `grow`, `fall`, `adv`, `nd`)', () => {
  it('правки по изменяемым параметрам, по порядку окна; день оплаты начисления не меняет', () => {
    const values: CpFeeValues = {
      start: '2026-08-01',
      ...fee({ from: '2026-09', fromStart: true }),
      first: 'next',
      fday: 5,
      off: { month: '2026-11', on: true },
      own: { month: '2026-12', amount: 0 },
    };
    expect(cpFeeChanges(['own', 'fday', 'off', 'first', 'fee', 'start'], values, f())).toEqual([
      { type: 'start', date: '2026-08-01' },
      { type: 'tariff', amount: 500_000, period: 'M', from: '2026-09', fromStart: true },
      { type: 'firstMonth', mode: 'next' },
      { type: 'off', month: '2026-11', on: true },
      { type: 'own', month: '2026-12', amount: 0 },
    ]);
    // Начало не раньше заведения — галочки нет.
    expect(cpFeeChanges(['fee'], values, f({ createdOn: '2026-09-01' }))).toEqual([
      { type: 'tariff', amount: 500_000, period: 'M', from: '2026-09' },
    ]);
    expect(cpFeeChanges(['fday'], values, f())).toEqual([]);
  });

  it('итог: рост, уменьшение, аванс, у кого долг появится, досчитанные суммы', () => {
    const x = (debtBefore: number, debtAfter: number, advanceAfter = 0, late = false) => ({
      debtBefore,
      debtAfter,
      advanceBefore: 0,
      advanceAfter,
      lateDue: late ? '2027-01-10' : null,
    });
    expect(cpFeeMoney([x(0, 500), x(300, 100, 50), x(100, 400, 0, true)])).toEqual({
      grow: 800,
      fall: 200,
      advance: 50,
      newDebt: 1,
      late: true,
    });
    expect(cpFeeMoney([])).toEqual({ grow: 0, fall: 0, advance: 0, newDebt: 0, late: false });
  });
});

describe('в окне «Изменить параметры»', () => {
  const only =
    (...ps: PermissionId[]) =>
    (p: PermissionId) =>
      ps.includes(p);
  const cp = (over: Partial<CpParamSubject> = {}): CpParamSubject => ({
    id: 'c1',
    archived: false,
    oneOff: false,
    paysTo: 'emp',
    oneSum: false,
    needReceiptFile: false,
    needPayFile: false,
    pageOn: false,
    periods: [{ from: '2026-09', to: null }],
    responsibleId: 'e1',
    fee: f(),
    ...over,
  });

  it('права параметров оплаты — как в прототипе', () => {
    expect(cpParamMissing('start', only('createCp'))).toEqual([]);
    expect(cpParamMissing('fee', only('fee'))).toEqual(['tariff']);
    expect(cpParamMissing('first', only('fee', 'tariff'))).toEqual([]);
    expect(cpParamMissing('fday', only('createCp'))).toEqual(['fee']);
    expect(cpParamMissing('off', only('fee', 'tariff'))).toEqual(['cpPause']);
    expect(cpParamMissing('own', only('tariff'))).toEqual(['fee']);
  });

  it('в архиве и разовый — пропуск у каждого параметра оплаты; без платы — ошибка вызова', () => {
    expect(cpParamSkipOf('fday', { fday: 5 }, cp({ archived: true }), today)).toEqual({
      reason: 'archived',
    });
    expect(
      cpParamSkipOf('own', { own: { month: '2026-11', amount: 0 } }, cp({ oneOff: true }), today),
    ).toEqual({ reason: 'one_off' });
    expect(() => cpParamSkipOf('fday', { fday: 5 }, cp({ fee: undefined }), today)).toThrow();
  });

  it('план: пропуск с месяцем, остальные меняются', () => {
    const plan = cpParamsPlan(
      [cp({ id: 'a' }), cp({ id: 'b', fee: f({ createdOn: '2026-12-01' }) })],
      fee({ from: '2026-11' }),
      today,
    );
    expect(Object.fromEntries(plan.change)).toEqual({ a: ['fee'] });
    expect(plan.skipped).toEqual([
      { id: 'b', param: 'fee', reason: 'month_early', month: '2026-12' },
    ]);
  });
});
