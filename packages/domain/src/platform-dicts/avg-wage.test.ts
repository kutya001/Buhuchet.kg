import { describe, expect, it } from 'vitest';
import {
  avgWageDateValid,
  avgWageDuplicate,
  avgWageProblems,
  avgWageWarnings,
  ipSelfRateCurrent,
  ipSelfRateProblems,
  ipSelfRateRound,
  ipSelfRateText,
  type AvgWageValue,
  type IpSelfRateValue,
} from './avg-wage';
import { ioCodeValid, parseIoCell, IO_COLUMNS, type IoContext } from './io';

// Прототип v192 admin/avg-wage.js: awDlg, awRateDlg, renderAvgWage, DX.smz.
const wage = (over: Partial<AvgWageValue> = {}): AvgWageValue => ({
  key: 'smz-bishkek',
  place: 'г. Бишкек',
  region: '',
  offices: ['ugns-bishkek-lenin'],
  from: '2026-01-01',
  amount: 2_882_900,
  source: 'ГНС',
  note: '',
  verify: false,
  active: true,
  ...over,
});
const ctx = (all: AvgWageValue[] = []) => ({
  all,
  offices: new Set(['ugns-bishkek-lenin', 'ugns-bishkek-okt', 'ugns-osh']),
});

describe('запись среднемесячной зарплаты (П5, awDlg)', () => {
  it('без замечаний', () => {
    expect(avgWageProblems(wage(), ctx())).toEqual({});
  });

  it('район или город и дата обязательны, дата — настоящая', () => {
    expect(avgWageProblems(wage({ place: '  ', from: '' }), ctx())).toEqual({
      place: 'required',
      from: 'required',
    });
    expect(avgWageProblems(wage({ from: '2026-02-30' }), ctx())).toEqual({ from: 'date' });
    expect(avgWageDateValid('2026-12-31')).toBe(true);
    expect(avgWageDateValid('31.12.2026')).toBe(false);
  });

  it('та же дата и общий УГНС у другой записи — dup; своя запись и без УГНС — нет', () => {
    const other = wage({ key: 'smz-other', place: 'Ленинский р-н' });
    expect(avgWageProblems(wage(), ctx([other]))).toEqual({ from: 'dup' });
    expect(avgWageDuplicate(wage(), [other])?.place).toBe('Ленинский р-н');
    expect(avgWageProblems(wage(), ctx([wage()]))).toEqual({});
    expect(avgWageProblems(wage({ offices: [] }), ctx([other]))).toEqual({});
    expect(avgWageProblems(wage({ from: '2027-01-01' }), ctx([other]))).toEqual({});
  });

  it('сумма — целые сомы больше 0 или пусто', () => {
    expect(avgWageProblems(wage({ amount: null }), ctx())).toEqual({});
    expect(avgWageProblems(wage({ amount: 0 }), ctx())).toEqual({ amount: 'amount' });
    expect(avgWageProblems(wage({ amount: 150 }), ctx())).toEqual({ amount: 'amount' });
    expect(avgWageProblems(wage({ amount: 100_000_000_000 }), ctx())).toEqual({
      amount: 'amount',
    });
  });

  it('управляющие знаки, длина и УГНС не из справочника', () => {
    expect(avgWageProblems(wage({ place: 'Ош‮' }), ctx())).toEqual({ place: 'chars' });
    expect(avgWageProblems(wage({ note: 'строка\nвторая' }), ctx())).toEqual({});
    expect(avgWageProblems(wage({ region: 'а'.repeat(201) }), ctx())).toEqual({
      region: 'long',
    });
    expect(avgWageProblems(wage({ offices: ['ugns-unknown'] }), ctx())).toEqual({
      offices: 'office',
    });
    expect(
      avgWageProblems(wage({ offices: Array.from({ length: 51 }, (_, i) => `u${i}`) }), {
        all: [],
        offices: new Set(Array.from({ length: 51 }, (_, i) => `u${i}`)),
      }),
    ).toEqual({ offices: 'long' });
  });
});

describe('ставка взноса ИП за себя (awRateDlg)', () => {
  const rate = (over: Partial<IpSelfRateValue> = {}): IpSelfRateValue => ({
    key: 'ip-self',
    from: '2026-01-01',
    rate: 6,
    basis: 'ст. 6 п. 1',
    note: '',
    verify: false,
    ...over,
  });

  it('одна ставка на дату, ставка от 0 до 100', () => {
    expect(ipSelfRateProblems(rate(), [])).toEqual({});
    expect(ipSelfRateProblems(rate(), [rate({ key: 'other' })])).toEqual({ from: 'dup' });
    expect(ipSelfRateProblems(rate(), [rate()])).toEqual({});
    expect(ipSelfRateProblems(rate({ rate: 0 }), [])).toEqual({ rate: 'rate' });
    expect(ipSelfRateProblems(rate({ rate: 100.5 }), [])).toEqual({ rate: 'rate' });
    expect(ipSelfRateProblems(rate({ rate: Number.NaN, from: '' }), [])).toEqual({
      from: 'required',
      rate: 'rate',
    });
    expect(ipSelfRateProblems(rate({ basis: 'x'.repeat(501) }), [])).toEqual({ basis: 'long' });
  });

  it('округление до сотых и запись словами', () => {
    expect(ipSelfRateRound(6.125)).toBe(6.13);
    expect(ipSelfRateText(6)).toBe('6');
    expect(ipSelfRateText(6.5)).toBe('6,5');
  });

  it('действующая — последняя с «Действует с» не позже сегодня', () => {
    const rates = [{ from: '2026-01-01' }, { from: '2027-01-01' }, { from: '2025-01-01' }];
    expect(ipSelfRateCurrent(rates, '2026-12-04')?.from).toBe('2026-01-01');
    expect(ipSelfRateCurrent(rates, '2027-01-01')?.from).toBe('2027-01-01');
    expect(ipSelfRateCurrent(rates, '2024-12-31')).toBeUndefined();
  });
});

describe('предупреждения вкладки (renderAvgWage)', () => {
  const items = [
    { from: '2026-01-01', amount: 100, active: true },
    { from: '2026-01-01', amount: null, active: true },
    { from: '2026-01-01', amount: null, active: false },
  ];
  it('действующие без суммы считаются; записи на новый год ищутся с 1 ноября', () => {
    expect(avgWageWarnings(items, '2026-10-31')).toEqual({ empty: 1, nextYear: null });
    expect(avgWageWarnings(items, '2026-11-01')).toEqual({ empty: 1, nextYear: '2027-01-01' });
    expect(
      avgWageWarnings([...items, { from: '2027-01-01', amount: 1, active: true }], '2026-12-04'),
    ).toEqual({ empty: 1, nextYear: null });
  });
});

describe('Excel (DX.smz)', () => {
  const t = ((k: string) => k) as IoContext['t'];
  const io: IoContext = { t, refs: { ugns: [] } } as unknown as IoContext;
  const column = (key: string) => IO_COLUMNS.smz.find((c) => c.key === key)!;

  it('ключ — латиница, цифры и дефис', () => {
    expect(ioCodeValid('smz', 'smz-bishkek-2027')).toBe(true);
    expect(ioCodeValid('smz', 'Smz_1')).toBe(false);
  });

  it('пустая сумма — нет значения, дробная округляется до сома', () => {
    expect(parseIoCell(column('amount'), '', io)).toEqual({ value: null });
    expect(parseIoCell(column('amount'), '28 829,60', io)).toEqual({ value: 2_883_000 });
  });
});
