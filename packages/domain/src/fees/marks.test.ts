import { describe, expect, it } from 'vitest';
import { seriesRunStep, type SeriesFacts } from '../tasks/series';
import {
  feeOffMonths,
  feeOffProblem,
  feeOwnProblem,
  periodsWithoutOff,
  reportAfterFeeOff,
  type FeeMarkSubject,
  type FeeOffReport,
} from './marks';

// Доработки 10.12.2026, блок 3 — месяц без обслуживания и своя сумма (прототип v202 modules/fee-month.js).

const TODAY = '2026-12-10';
const som = (n: number) => n * 100;
const cp = (over: Partial<FeeMarkSubject> = {}): FeeMarkSubject => ({
  oneOff: false,
  archived: false,
  start: '2026-09-01',
  periods: [{ from: '2026-09', to: null }],
  tariffs: [{ amount: som(5000), period: 'M', from: '2026-09' }],
  marks: [],
  ...over,
});

describe('периоды для отчётов без месяцев «Без обслуживания» (прототип `pInService`)', () => {
  it('месяц вырезается из периода, периоды и их поля сохраняются; без отметок — как были', () => {
    const p = [
      { from: '2026-01', to: '2026-06', pauseReason: 'каникулы' },
      { from: '2026-09', to: null, pauseReason: '' },
    ];
    expect(periodsWithoutOff(p, [])).toEqual(p);
    expect(periodsWithoutOff(p, ['2026-03', '2026-10', '2026-12', '2026-07'])).toEqual([
      { from: '2026-01', to: '2026-02', pauseReason: 'каникулы' },
      { from: '2026-04', to: '2026-06', pauseReason: 'каникулы' },
      { from: '2026-09', to: '2026-09', pauseReason: '' },
      { from: '2026-11', to: '2026-11', pauseReason: '' },
      { from: '2027-01', to: null, pauseReason: '' },
    ]);
    // Первый и последний месяц периода, месяцы подряд.
    expect(periodsWithoutOff([{ from: '2026-01', to: '2026-03' }], ['2026-01', '2026-03'])).toEqual(
      [{ from: '2026-02', to: '2026-02' }],
    );
    expect(periodsWithoutOff([{ from: '2026-01', to: '2026-02' }], ['2026-02', '2026-01'])).toEqual(
      [],
    );
  });

  it('месяцы «Без обслуживания» контрагента — по порядку, своя сумма не в счёт', () => {
    expect(
      feeOffMonths({
        marks: [
          { month: '2026-11', kind: 'off' },
          { month: '2026-10', kind: 'own', amount: 0 },
          { month: '2026-09', kind: 'off' },
        ],
      }),
    ).toEqual(['2026-09', '2026-11']);
  });
});

describe('какие месяцы можно отметить (прототип `feeOffOk`, `feeOwnOk`)', () => {
  const off = (c: FeeMarkSubject, month: string, on = true, reason = 'каникулы') =>
    feeOffProblem(c, { month, on, reason }, TODAY);

  it('«Без обслуживания»: обслуживаемый месяц с начала обслуживания до 12 месяцев вперёд, причина обязательна', () => {
    expect(off(cp(), '2026-10')).toBeNull();
    expect(off(cp(), '2027-12')).toBeNull();
    expect(off(cp(), '2028-01')).toBe('month_range');
    expect(off(cp(), '2026-08')).toBe('month_range');
    // Приостановлен с ноября по январь: эти месяцы и так без обслуживания.
    const paused = cp({
      periods: [
        { from: '2026-09', to: '2026-10' },
        { from: '2027-02', to: null },
      ],
    });
    expect(off(paused, '2026-12')).toBe('month_range');
    expect(off(paused, '2027-02')).toBeNull();
    expect(off(cp(), '2026-10', true, '  ')).toBe('reason_required');
    expect(off(cp({ oneOff: true }), '2026-10')).toBe('oneoff');
    expect(off(cp({ archived: true }), '2026-10')).toBe('archived');
  });

  it('вернуть обслуживание — только где отметка стоит', () => {
    const marked = cp({ marks: [{ month: '2026-10', kind: 'off' }] });
    expect(off(marked, '2026-10', false)).toBeNull();
    expect(off(marked, '2026-11', false)).toBe('month_range');
    expect(off(marked, '2026-10', false, '')).toBe('reason_required');
  });

  it('своя сумма: ставка «в месяц», не «Без обслуживания», сумма 0 и больше; вернуть по ставке — где своя сумма', () => {
    const own = (c: FeeMarkSubject, month: string, amount: number | null, rate = false) =>
      feeOwnProblem(c, { month, amount, rate, reason: 'договорились' }, TODAY);
    expect(own(cp(), '2026-10', 0)).toBeNull();
    expect(own(cp(), '2026-10', som(3000))).toBeNull();
    expect(own(cp(), '2026-10', null)).toBe('amount_required');
    expect(own(cp(), '2026-10', -1)).toBe('amount_required');
    expect(own(cp({ marks: [{ month: '2026-10', kind: 'off' }] }), '2026-10', 0)).toBe('month_off');
    const yearly = cp({ tariffs: [{ amount: som(60000), period: 'Y', from: '2026-09' }] });
    expect(own(yearly, '2026-10', 0)).toBe('own_tariff');
    expect(own(cp({ tariffs: [] }), '2026-10', 0)).toBe('own_tariff');
    expect(own(cp(), '2026-10', null, true)).toBe('month_range');
    expect(
      own(cp({ marks: [{ month: '2026-10', kind: 'own', amount: 0 }] }), '2026-10', null, true),
    ).toBeNull();
    expect(own(cp({ archived: true }), '2026-10', 0)).toBe('archived');
    // Месяц вне окна: раньше начала обслуживания, дальше 12 месяцев вперёд, внутри приостановки.
    expect(own(cp(), '2026-08', 0)).toBe('month_range');
    expect(own(cp(), '2028-01', 0)).toBe('month_range');
    expect(own(cp(), '2027-12', 0)).toBeNull();
    const paused = cp({
      periods: [
        { from: '2026-09', to: '2026-10' },
        { from: '2027-01', to: null },
      ],
    });
    expect(own(paused, '2026-11', 0)).toBe('month_range');
    expect(own(paused, '2027-01', 0)).toBeNull();
  });
});

describe('отчёты месяца при отметке (прототип `feeOffApply`)', () => {
  const r = (over: Partial<FeeOffReport>): FeeOffReport => ({
    month: '2026-10',
    last: '2026-10',
    status: 'open',
    submitted: false,
    byService: false,
    assigned: true,
    ...over,
  });
  const all = [{ from: '2026-09', to: null }];
  const cut = periodsWithoutOff(all, ['2026-10']);

  it('поставили: открытый несданный отчёт месяца — «Не требуется»; квартальный — если в квартале нет обслуживаемых месяцев', () => {
    expect(reportAfterFeeOff(r({}), '2026-10', true, cut)).toBe('not_required');
    expect(reportAfterFeeOff(r({ submitted: true }), '2026-10', true, cut)).toBeNull();
    expect(reportAfterFeeOff(r({ status: 'other' }), '2026-10', true, cut)).toBeNull();
    // Другой месяц не трогаем.
    expect(reportAfterFeeOff(r({ month: '2026-11', last: '2026-11' }), '2026-10', true, cut)).toBe(
      null,
    );
    // IV квартал: ноябрь и декабрь обслуживаются — отчёт остаётся.
    const q4 = r({ month: '2026-10', last: '2026-12' });
    expect(reportAfterFeeOff(q4, '2026-10', true, cut)).toBeNull();
    const q4off = periodsWithoutOff(all, ['2026-10', '2026-11', '2026-12']);
    expect(reportAfterFeeOff(q4, '2026-12', true, q4off)).toBe('not_required');
  });

  it('сняли: «Не требуется» системы — снова «К сдаче» (и с прошедшим сроком); поставленный человеком и снятый с назначения — нет', () => {
    const was = r({ status: 'not_required', byService: true });
    expect(reportAfterFeeOff(was, '2026-10', false, all)).toBe('to_submit');
    expect(reportAfterFeeOff({ ...was, byService: false }, '2026-10', false, all)).toBeNull();
    expect(reportAfterFeeOff({ ...was, assigned: false }, '2026-10', false, all)).toBeNull();
    expect(reportAfterFeeOff(was, '2026-10', false, cut)).toBeNull();
  });
});

describe('регулярные задачи пропускают месяц «Без обслуживания» (прототип v202 `tsRun`)', () => {
  const facts: SeriesFacts = {
    rule: { every: 1, unit: 'month', monthMode: 'date', end: { kind: 'never' } },
    start: '2026-12-15',
    term: 'day',
    state: 'active',
    lastDate: null,
    made: 0,
  };
  const step = (off: string[]) =>
    seriesRunStep(facts, { stop: null, paused: false, offMonths: new Set(off) }, TODAY);

  it('задача за отмеченный месяц не ставится, следующая — после него', () => {
    expect(step([])).toMatchObject({ kind: 'make', date: '2026-12-15' });
    expect(step(['2026-12'])).toMatchObject({ kind: 'make', date: '2027-01-15' });
    expect(step(['2026-12', '2027-01'])).toMatchObject({ kind: 'make', date: '2027-02-15' });
  });
});
