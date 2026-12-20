import { describe, expect, it } from 'vitest';
import { AdminEnRateGkedForm, ReportTypeValueForm } from './admin-dicts';
import { EnRatePeriod } from './platform-dicts';

/*
 * Схемы Админки для срочных налоговых доработок 20.12.2026: окно вида отчёта с месяцем −1 (Д2, прототип v213
 * typeNumErrs) и «Ставки по датам» ставки единого налога (Д1 п. 3, прототип v213 `periods`).
 */

const messages = (input: unknown) => {
  const res = ReportTypeValueForm.safeParse(input);
  return res.success ? [] : res.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('окно вида отчёта: месяц −1 (Д2)', () => {
  const ok = {
    name: 'Патент',
    shortName: 'Патент',
    authorityCode: 'ГНС',
    period: 'M',
    kind: 'regime',
    act: 'pay',
    oneOff: false,
    regimes: ['patent'],
    payments: [{ name: 'Патент', authority: 'ГНС', kbk: '' }],
    dueFrom: 'start',
    dueDay: '31',
    dueAfter: '-1',
    dueMonth: '',
    paySame: false,
    payDay: '31',
    payAfter: '−1',
    payMonth: '',
    paySchedule: '',
    rates: '',
    notForEnRates: '',
  };

  it('«от начала периода»: −1 можно, и знаком «−» тоже', () => {
    expect(messages(ok)).toEqual([]);
  });

  it('«от начала периода»: ниже −1 — «от −1 до 6»', () => {
    expect(messages({ ...ok, dueAfter: '-2', payAfter: '7' })).toEqual([
      'dueAfter: pdicts.err.after_start',
      'payAfter: pdicts.err.after_start',
    ]);
  });

  it('«после периода»: −1 нельзя — «от 0 до 6»', () => {
    expect(messages({ ...ok, dueFrom: 'end' })).toEqual([
      'dueAfter: pdicts.err.after',
      'payAfter: pdicts.err.after',
    ]);
    expect(messages({ ...ok, dueFrom: 'end', dueAfter: '0', payAfter: '6' })).toEqual([]);
  });

  it('годовой: месяц после периода скрыт и не проверяется, проверяется месяц года', () => {
    expect(messages({ ...ok, period: 'Y', dueFrom: 'end', dueMonth: '3', payMonth: '3' })).toEqual(
      [],
    );
    expect(messages({ ...ok, period: 'Y', dueMonth: '13', payMonth: '' })).toEqual([
      'dueMonth: pdicts.err.day',
      'payMonth: pdicts.err.day',
    ]);
  });
});

describe('«Ставки по датам» (Д1 п. 3)', () => {
  const periods = [
    {
      to: '2026-12-31',
      vars: [
        { n: 'Бишкек и Ош', rateCashless: '4 %', rateCash: '6 %' },
        { n: 'остальная территория', rateCashless: '2 %', rateCash: '4 %' },
      ],
    },
    { from: '2027-01-01', rate: '5 %', art: 'ст. 340 НК КР' },
  ];

  it('период: даты ISO, ставки, варианты и статья; лишнее поле — отказ', () => {
    expect(periods.every((p) => EnRatePeriod.safeParse(p).success)).toBe(true);
    expect(EnRatePeriod.safeParse({ from: '01.01.2027' }).success).toBe(false);
    expect(EnRatePeriod.safeParse({ from: '2027-01-01', note: 'x' }).success).toBe(false);
    expect(EnRatePeriod.safeParse({ vars: [{ n: 'Бишкек', rate: '5 %', extra: 1 }] }).success).toBe(
      false,
    );
    expect(EnRatePeriod.safeParse({ rate: 'x'.repeat(41) }).success).toBe(false);
    expect(EnRatePeriod.safeParse({ art: 'x'.repeat(201) }).success).toBe(false);
    expect(
      EnRatePeriod.safeParse({ vars: Array.from({ length: 11 }, () => ({ n: 'a', rate: '1' })) })
        .success,
    ).toBe(false);
  });

  it('форма окна: без `periods` — периоды не меняются; не больше 20 периодов', () => {
    const base = { gked: { in: [], ex: [] }, version: 1 };
    expect(AdminEnRateGkedForm.parse(base)).not.toHaveProperty('periods');
    expect(AdminEnRateGkedForm.parse({ ...base, periods }).periods).toEqual(periods);
    expect(
      AdminEnRateGkedForm.safeParse({
        ...base,
        periods: Array.from({ length: 21 }, () => ({ rate: '1' })),
      }).success,
    ).toBe(false);
  });
});
