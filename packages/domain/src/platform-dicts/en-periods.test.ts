import { describe, expect, it } from 'vitest';
import { formatText, UI_TEXTS, type Translate } from '../l10n/texts';
import {
  enRatePct,
  enRatePeriodBlank,
  enRatePeriodDraft,
  enRatePeriodsOut,
  enRatePeriodsProblem,
  type EnRatePeriodDraft,
} from './en-periods';
import { ioRow, IO_COLUMNS } from './io';

/*
 * «Ставки по датам» в окне ставки единого налога (доработки 20.12.2026, налоги, Д1 п. 3; прототип v213
 * admin/gked-admin.js: erPct, erPerUi, erPerCheck, erPerOut; admin/platform-dicts-io.js `_periods`).
 */
const t: Translate = (key, params) => formatText(UI_TEXTS[key].ru, params);

const v = (n: string, rate = '', cl = '', ca = '') => ({ n, rate, cl, ca });
const period = (patch: Partial<EnRatePeriodDraft>): EnRatePeriodDraft => ({
  from: '',
  to: '',
  art: '',
  vars: [v('', '5')],
  ...patch,
});

describe('Ставка процентом (прототип erPct)', () => {
  it.each([
    ['4', '4 %'],
    ['4.5', '4,5 %'],
    [' 6% ', '6 %'],
    ['6 %', '6 %'],
    ['0,25', '0,25 %'],
    ['по месту', 'по месту'],
    ['', ''],
  ])('%j → %j', (input, out) => {
    expect(enRatePct(input)).toBe(out);
  });
});

describe('Проверка периодов (прототип erPerCheck)', () => {
  it('верные периоды ЕНС-12 — без ошибки; пустой список — тоже', () => {
    const ok = [
      period({
        to: '2026-12-31',
        vars: [v('Бишкек и Ош', '', '4', '6'), v('регионы', '', '2', '4')],
      }),
      period({ from: '2027-01-01', vars: [v('Бишкек и Ош', '5'), v('регионы', '3')] }),
    ];
    expect(enRatePeriodsProblem(ok, t)).toBe('');
    expect(enRatePeriodsProblem([], t)).toBe('');
  });

  it.each([
    [[period({})], 'У периода 1 укажите хотя бы одну дату'],
    [
      [period({ from: '2027-02-01', to: '2027-01-01' })],
      'Период 1: «Действует с» позже «Действует по»',
    ],
    [[period({ from: '01.01.2027' })], 'Период 1: дата в формате ДД.ММ.ГГГГ'],
    [
      [period({ from: '2027-01-01', vars: [v('', '', '4', '')] })],
      'Период 1: у варианта укажите ставку или пару «безнал + нал»',
    ],
    [
      [period({ from: '2027-01-01', vars: [v('Бишкек и Ош')] })],
      'Период 1: у варианта «Бишкек и Ош» укажите ставку или пару «безнал + нал»',
    ],
    [
      [period({ from: '2027-01-01', vars: [v('Бишкек и Ош', '5'), v('', '3')] })],
      'Период 1: у каждого варианта нужно название',
    ],
    [
      [period({ to: '2027-01-31' }), period({ from: '2027-01-01' })],
      'Периоды пересекаются: по 31.01.2027 и с 01.01.2027',
    ],
    [
      [period({ from: '2026-01-01' }), period({ from: '2027-01-01' })],
      'Периоды пересекаются: с 01.01.2026 и с 01.01.2027',
    ],
    [
      [
        period({ to: '2026-12-31', vars: [v('Бишкек и Ош', '6'), v('регионы', '4')] }),
        period({ from: '2027-01-01', vars: [v('Бишкек и Ош', '5')] }),
      ],
      'Варианты должны совпадать во всех периодах',
    ],
  ])('%#: %s', (periods, message) => {
    expect(enRatePeriodsProblem(periods, t)).toBe(message);
  });

  it('периоды встык не пересекаются', () => {
    expect(
      enRatePeriodsProblem(
        [period({ from: '2026-01-01', to: '2026-12-31' }), period({ from: '2027-01-01' })],
        t,
      ),
    ).toBe('');
  });
});

describe('Окно ↔ справочник (прототип erPerUi, erPerOut)', () => {
  it('один вариант без названия — ставка периода; варианты — списком; ставки процентом; пустое не пишется', () => {
    expect(
      enRatePeriodsOut([
        period({ to: '2026-12-31', vars: [v('', '', '4', '6')], art: 'ст. 423' }),
        period({ from: '2027-01-01', vars: [v('Бишкек и Ош', '5'), v('регионы', '3.5')] }),
      ]),
    ).toEqual([
      { to: '2026-12-31', rateCashless: '4 %', rateCash: '6 %', art: 'ст. 423' },
      {
        from: '2027-01-01',
        vars: [
          { n: 'Бишкек и Ош', rate: '5 %' },
          { n: 'регионы', rate: '3,5 %' },
        ],
      },
    ]);
  });

  it('туда и обратно — то же значение', () => {
    const stored = [
      { to: '2026-12-31', vars: [{ n: 'Бишкек и Ош', rateCashless: '4 %', rateCash: '6 %' }] },
      { from: '2027-01-01', rate: '5 %', art: 'ст. 423 ч. 5' },
    ];
    expect(enRatePeriodsOut(stored.map(enRatePeriodDraft))).toEqual(stored);
  });

  it('«Добавить период» — названия вариантов последнего периода, ставки пустые', () => {
    expect(enRatePeriodBlank([])).toEqual(period({ vars: [v('')] }));
    const last = period({ from: '2027-01-01', vars: [v('Бишкек и Ош', '5'), v('регионы', '3')] });
    expect(enRatePeriodBlank([last]).vars).toEqual([v('Бишкек и Ош'), v('регионы')]);
  });
});

describe('Выгрузка «Ставок единого налога» в Excel: «Ставки по датам» (прототип `_periods`)', () => {
  const ctx = {
    t,
    refs: {
      organs: [],
      regimes: [],
      bases: [],
      types: [],
      ugns: [],
      kbgroups: [],
      perms: [],
      lawacts: [],
      banks: [],
    },
  };
  const col = IO_COLUMNS.enrates.find((c) => c.key === 'periods')!;

  it('столбец только для выгрузки — загрузка его не читает', () => {
    expect(col.readonly).toBe(true);
    expect(t(col.title)).toBe('Ставки по датам');
  });

  it('периоды текстом, без статьи; нет периодов — пусто', () => {
    const x = (periods: unknown) => ({
      code: 'ЕНС-12',
      name: 'Общепит',
      active: true,
      data: { rate: '5 %', periods },
    });
    const at = IO_COLUMNS.enrates.indexOf(col);
    expect(
      ioRow(
        'enrates',
        x([
          { to: '2026-12-31', rateCashless: '4 %', rateCash: '6 %', art: 'ст. 423' },
          { from: '2027-01-01', rate: '5 %' },
        ]),
        ctx,
      )[at],
    ).toBe('по 31.12.2026: 4 % безнал + 6 % нал; с 01.01.2027: 5 %');
    expect(ioRow('enrates', x([]), ctx)[at]).toBe('');
  });
});
