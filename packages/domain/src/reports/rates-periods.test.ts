import { describe, expect, it } from 'vitest';
import {
  singleTaxPeriodLabel,
  singleTaxPeriodOn,
  singleTaxPeriodsText,
  singleTaxRateOn,
  singleTaxRateParts,
  singleTaxVariants,
  type SingleTaxRateText,
} from '../dicts/value-guide';
import { formatText, UI_TEXTS, type Translate } from '../l10n/texts';
import { singleTaxVariantCount } from './assignment';
import { assignmentRateOther, assignmentRateText, rateOtherText, rateText } from './rates';
import { reportRateLines, reportRatesChanged } from './submit';

/*
 * «Ставки по датам» (доработки 20.12.2026, налоги, Д1 п. 3; прототип v213 core/tax-lines.js: rtPers, rtPerOf,
 * rtRateTxt, rtVars, rtParts, rtOtherTxt, aRateOther). Данные — запись ЕНС-12 «Общепит» прототипа v213.
 */
const t: Translate = (key, params) => formatText(UI_TEXTS[key].ru, params);

const EN12: SingleTaxRateText = {
  code: 'ЕНС-12',
  rate: 'Бишкек и Ош — 5 %, остальная территория — 3 %',
  rateCashless: '',
  rateCash: '',
  // Периоды нарочно не по порядку: прототип сортирует их (rtPers).
  periods: [
    {
      from: '2027-01-01',
      vars: [
        { n: 'Бишкек и Ош', rate: '5 %' },
        { n: 'остальная территория', rate: '3 %' },
      ],
      art: 'ст. 423 ч. 5 в ред. Закона № 145',
    },
    {
      to: '2026-12-31',
      vars: [
        { n: 'Бишкек и Ош', rateCash: '6 %', rateCashless: '4 %' },
        { n: 'остальная территория', rateCash: '4 %', rateCashless: '2 %' },
      ],
      art: 'ст. 423 ч. 5 в ред. 31.12.2025',
    },
  ],
};
const PLAIN: SingleTaxRateText = { code: 'ЕНС-01', rate: '0,5 %', rateCashless: '', rateCash: '' };
const rates = [EN12, PLAIN];

describe('Период ставки на дату (прототип rtPerOf)', () => {
  it('период, который содержит дату; раньше всех — первый; без «Ставок по датам» — нет', () => {
    expect(singleTaxPeriodOn(EN12, '2026-10-01')?.to).toBe('2026-12-31');
    expect(singleTaxPeriodOn(EN12, '2026-12-31')?.to).toBe('2026-12-31');
    expect(singleTaxPeriodOn(EN12, '2027-01-01')?.from).toBe('2027-01-01');
    expect(singleTaxPeriodOn(PLAIN, '2027-01-01')).toBeNull();
    expect(singleTaxPeriodOn({ periods: [] }, '2027-01-01')).toBeNull();
  });

  it('дата между периодами — прошлый период; раньше первого — первый', () => {
    const gap = {
      periods: [
        { from: '2026-01-01', to: '2026-06-30', rate: '1 %' },
        { from: '2027-01-01', rate: '2 %' },
      ],
    };
    expect(singleTaxPeriodOn(gap, '2026-09-01')?.rate).toBe('1 %');
    expect(singleTaxPeriodOn(gap, '2025-05-01')?.rate).toBe('1 %');
    expect(singleTaxPeriodOn(gap, '2027-03-01')?.rate).toBe('2 %');
  });
});

describe('Ставка, варианты и строки суммы по периоду', () => {
  it('ставка текстом на дату (rtRateTxt): у Админки и окна «Когда применяется»', () => {
    expect(singleTaxRateOn(EN12, '2026-12-20', t)).toBe(
      'Бишкек и Ош — 4 % безнал + 6 % нал, остальная территория — 2 % безнал + 4 % нал',
    );
    expect(singleTaxRateOn(EN12, '2027-01-05', t)).toBe(
      'Бишкек и Ош — 5 %, остальная территория — 3 %',
    );
    expect(singleTaxRateOn(PLAIN, '2027-01-05', t)).toBe('0,5 %');
  });

  it('варианты по месту одни во всех периодах — номер варианта назначения сохраняется (rtVars)', () => {
    expect(singleTaxVariants(EN12, '2026-12-20', t)).toEqual([
      { name: 'Бишкек и Ош', pct: '4 % безнал + 6 % нал' },
      { name: 'остальная территория', pct: '2 % безнал + 4 % нал' },
    ]);
    expect(singleTaxVariants(EN12, '2027-01-05', t).map((v) => v.name)).toEqual([
      'Бишкек и Ош',
      'остальная территория',
    ]);
    expect(singleTaxVariantCount('ЕНС-12', rates)).toBe(2);
  });

  it('строки суммы (rtParts): до 31.12.2026 — пара «безнал + нал», с 01.01.2027 — одна строка', () => {
    expect(singleTaxRateParts(EN12, rates, '2026-10-01', t, 0)).toEqual([
      { name: 'Безналичная выручка', pct: '4 %' },
      { name: 'Наличная выручка', pct: '6 %' },
    ]);
    expect(singleTaxRateParts(EN12, rates, '2026-10-01', t, 1).map((p) => p.pct)).toEqual([
      '2 %',
      '4 %',
    ]);
    expect(singleTaxRateParts(EN12, rates, '2027-01-01', t, 0)).toEqual([
      { name: 'Выручка', pct: '5 %' },
    ]);
  });

  it('ставка назначения (aRateTxt): на сегодня, с вариантом места', () => {
    const a = {
      reportTypeCode: 'enq',
      rate: null,
      enRates: [{ code: 'ЕНС-12', variant: 0 }],
      rateAdditions: [],
    };
    expect(rateText(EN12, rates, { date: '2026-12-20', variant: 0 }, t)).toBe(
      '4 % безнал + 6 % нал (Бишкек и Ош)',
    );
    expect(assignmentRateText(a, { rateAdditions: [] }, rates, { date: '2027-01-05' }, t)).toBe(
      'ЕНС-12 · 5 % (Бишкек и Ош)',
    );
    expect(rateText(EN12, rates, { date: '2026-12-20', variant: 1, short: true }, t)).toBe(
      '2 / 4 %',
    );
  });
});

describe('Подсказка с другим периодом (прототип rtOtherTxt, aRateOther)', () => {
  it('до 01.01.2027 — следующий период, после — прошлый; у строки без периодов — пусто', () => {
    expect(rateOtherText(EN12, rates, { today: '2026-12-20', variant: 0 }, t)).toBe(
      'с 01.01.2027 — 5 % (Бишкек и Ош)',
    );
    expect(rateOtherText(EN12, rates, { today: '2027-01-05', variant: 1 }, t)).toBe(
      'до 31.12.2026 — 2 % безнал + 4 % нал (остальная территория)',
    );
    expect(rateOtherText(PLAIN, rates, { today: '2027-01-05' }, t)).toBe('');
  });

  it('строка назначения: только у единого налога, по каждой строке ЕНС с периодами', () => {
    const a = {
      reportTypeCode: 'enq',
      enRates: [
        { code: 'ЕНС-12', variant: 0 },
        { code: 'ЕНС-01', variant: null },
      ],
    };
    expect(assignmentRateOther(a, rates, '2026-12-20', t)).toBe(
      'ЕНС-12: с 01.01.2027 — 5 % (Бишкек и Ош)',
    );
    expect(assignmentRateOther({ ...a, reportTypeCode: 'nds' }, rates, '2026-12-20', t)).toBe('');
  });
});

describe('Строки окна суммы по периоду отчёта (Д1 п. 3)', () => {
  const assignment = {
    rate: null,
    enRates: [{ code: 'ЕНС-12', variant: 0 }],
    rateAdditions: [],
  };
  const lines = (date: string, stored = []) =>
    reportRateLines(
      { typeCode: 'enq', act: 'both', assignment, typeAdditions: [], rates, date, stored },
      t,
    );

  it('IV квартал 2026 — «Безналичная выручка, 4 %» и «Наличная выручка, 6 %»; I квартал 2027 — «Выручка, 5 %»', () => {
    expect(lines('2026-10-01').map((d) => [d.label, d.cash])).toEqual([
      ['Безналичная выручка, 4 %', false],
      ['Наличная выручка, 6 %', true],
    ]);
    expect(lines('2027-01-01').map((d) => d.label)).toEqual(['Выручка, 5 %']);
  });

  it('прежняя строка с суммой остаётся прежней (`old`), новые — пустые', () => {
    const was = lines('2027-01-01')[0]!;
    const stored = [
      {
        kind: 'rate',
        key: was.key,
        label: was.label,
        pct: was.pct,
        cash: null,
        revenue: null,
        tax: 500,
      },
    ] as never;
    const now = lines('2026-10-01', stored);
    expect(now.map((d) => d.old)).toEqual([false, false, true]);
    expect(now[2]!.label).toBe('Выручка, 5 %');
  });

  it('пометка «Ставки за этот период изменены»: только у несданного отчёта с прежней строкой (прототип linesFld `chg`)', () => {
    const was = lines('2027-01-01')[0]!;
    const stored = [
      {
        kind: 'rate',
        key: was.key,
        label: was.label,
        pct: was.pct,
        cash: null,
        revenue: null,
        tax: 500,
      },
    ];
    const now = lines('2026-10-01', stored as never);
    expect(reportRatesChanged('todo', now, stored)).toBe(true);
    expect(reportRatesChanged('needs_fix', now, stored)).toBe(true);
    expect(reportRatesChanged('submitted', now, stored)).toBe(false);
    // Строки совпали со ставками периода — прежних нет, пометки нет.
    expect(reportRatesChanged('todo', lines('2027-01-01', stored as never), stored)).toBe(false);
    // Строка платежа — не строка по ставке.
    expect(
      reportRatesChanged(
        'todo',
        [{ kind: 'payment', key: 'pay:0', old: true }],
        [{ key: 'pay:0' }],
      ),
    ).toBe(false);
  });
});

describe('«Ставки по датам» текстом (прототип erPerTxt, enRateViewDlg)', () => {
  it('подпись периода и все периоды по порядку; со статьёй — в окне, без — в выгрузке и истории', () => {
    expect(singleTaxPeriodLabel({ from: '2027-01-01', to: '2027-12-31' }, t)).toBe(
      'с 01.01.2027 по 31.12.2027',
    );
    expect(singleTaxPeriodsText(EN12, t, { art: false })).toBe(
      'по 31.12.2026: Бишкек и Ош — 4 % безнал + 6 % нал, остальная территория — 2 % безнал + 4 % нал; с 01.01.2027: Бишкек и Ош — 5 %, остальная территория — 3 %',
    );
    expect(singleTaxPeriodsText(EN12, t)).toContain(
      'остальная территория — 3 % (ст. 423 ч. 5 в ред. Закона № 145)',
    );
    expect(singleTaxPeriodsText(PLAIN, t)).toBe('');
    expect(singleTaxPeriodsText({ periods: [{ from: '2027-01-01', rate: '5 %' }] }, t)).toBe(
      'с 01.01.2027: 5 %',
    );
  });
});
