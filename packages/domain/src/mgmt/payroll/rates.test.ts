import { describe, expect, it } from 'vitest';
import { payGrossUp, payHold, payRates, type PayRates } from './rates';

/** Бишкек, 2027 год, льготный тариф 12,25 %: «полная» средняя зарплата 54 354 сом. */
const R: PayRates = { firm: 0.0225, emp: 0.1, cap: 849_860_00, avgWage: 54_354_00 };
const none = { avg: 0, base: 0, top: 0 };

describe('взносы, налог и доплата («Правила v229, часть 8»)', () => {
  // Таблица проверки налогового консультанта, январь 2027 года.
  it.each([
    [80_000_00, 8_000_00, 7_100_00, 64_900_00, 1_800_00, 0, 81_800_00],
    [60_000_00, 6_000_00, 5_300_00, 48_700_00, 1_350_00, 135_40, 61_485_40],
    [50_000_00, 5_000_00, 4_400_00, 40_600_00, 1_222_97, 1_035_40, 52_258_37],
    [30_000_00, 3_000_00, 2_600_00, 24_400_00, 1_222_97, 2_835_40, 34_058_37],
  ])('начислено %i', (gross, soc, tax, net, firm, top, cost) => {
    expect(payHold(gross, 'td', R)).toMatchObject({ soc, tax, net, firm, top, cost });
  });

  it('стажёр и ИП: без удержаний и взносов', () => {
    for (const kind of ['st', 'ip'] as const)
      expect(payHold(21_000_00, kind, R)).toEqual({
        wage: 0,
        wageForTax: false,
        deduction: 0,
        base: 0,
        soc: 0,
        tax: 0,
        net: 21_000_00,
        firm: 0,
        top: 0,
        cost: 21_000_00,
      });
  });

  it('совместитель: вычета 1 000 и доплаты нет, взнос фирмы — со средней по доле ставки', () => {
    expect(payHold(12_000_00, 'sov', R, { rate: 0.5 })).toMatchObject({
      wageForTax: false,
      base: 10_800_00,
      tax: 1_080_00,
      firm: 611_48,
      top: 0,
    });
  });

  it('«средняя не применяется» убирает доплату, но не границу взноса фирмы', () => {
    expect(payHold(30_000_00, 'td', R, { noAvg: true })).toMatchObject({
      wageForTax: false,
      top: 0,
      firm: 1_222_97,
    });
  });

  it('договор действовал 14 дней — обычного вычета нет, 15 дней — есть; дополнительный есть всегда', () => {
    const base = (contractDays: number, extraDeduction = 0) =>
      payHold(30_000_00, 'td', R, { contractDays, extraDeduction }).base;
    expect(base(14)).toBe(27_000_00);
    expect(base(15)).toBe(26_000_00);
    expect(base(14, 650_00)).toBe(26_350_00);
  });

  it('больничный — вне налога и взносов, но в сумме на руки и в стоимости', () => {
    const h = payHold(32_000_00, 'td', R, { sick: 2_000_00, share: 0.5 });
    expect(h).toMatchObject({ soc: 3_000_00, base: 26_000_00, tax: 2_600_00, net: 26_400_00 });
    expect(h.wage).toBe(27_177_00);
    expect(h.top).toBe(117_70);
    expect(h.cost).toBe(32_000_00 + h.firm + h.top);
  });

  it('только больничный или ничего не начислено — взноса фирмы и доплаты нет', () => {
    expect(payHold(2_000_00, 'td', R, { sick: 2_000_00 })).toMatchObject({
      firm: 0,
      top: 0,
      net: 2_000_00,
    });
    expect(payHold(0, 'td', R)).toMatchObject({ firm: 0, top: 0, cost: 0 });
  });

  it('доплата — нарастающим итогом с начала года; меньше нуля не бывает', () => {
    const jan = payHold(50_000_00, 'td', R);
    const before = { avg: jan.wage, base: jan.base, top: jan.top };
    // Февраль 70 000: база 62 000 выше средней, итог года меньше уже доплаченного — 0, не минус.
    const feb = payHold(70_000_00, 'td', R, { before });
    expect(feb.top).toBe(0);
    // Март 50 000: средние 163 062, базы 150 000 → 1 306,20, доплачено 1 035,40.
    expect(
      payHold(50_000_00, 'td', R, {
        before: { avg: before.avg * 2, base: before.base + feb.base, top: before.top },
      }).top,
    ).toBe(270_80);
    expect(payHold(50_000_00, 'td', R, { before: none }).top).toBe(1_035_40);
  });

  it('взносы — не выше предельной базы', () => {
    const h = payHold(1_000_000_00, 'td', R);
    expect(h.soc).toBe(84_986_00);
    expect(h.firm).toBe(19_121_85);
  });
});

describe('оклад «на руки»', () => {
  it.each([5_00, 900_00, 1_000_00, 50_000_00, 64_900_00, 500_000_00, 900_000_00])(
    'на руки %i: начисленный даёт ту же сумму',
    (net) => {
      for (const kind of ['td', 'sov', 'st'] as const) {
        const gross = payGrossUp(net, kind, R);
        expect(Math.abs(payHold(gross, kind, R).net - net)).toBeLessThanOrEqual(1);
      }
    },
  );
});

describe('оклад «на руки» при договоре короче 15 дней', () => {
  it('вычета нет ни в оплате, ни в обратном счёте', () => {
    const o = { contractDays: 14 };
    const gross = payGrossUp(50_000_00, 'td', R, o);
    expect(Math.abs(payHold(gross, 'td', R, o).net - 50_000_00)).toBeLessThanOrEqual(1);
    expect(gross).toBeGreaterThan(payGrossUp(50_000_00, 'td', R, { contractDays: 15 }));
  });
});

describe('ставки из справочника', () => {
  const tariff = {
    parts: [
      { payer: 'Работодатель', rate: '2,25 %', note: '' },
      { payer: 'Работник (удерживается из зарплаты)', rate: '10 %', note: '' },
    ],
    caps: [{ base: '849 860 сом', amount: '', since: '01.01.2027' }],
  };
  it('доли, предел с даты, тариф не выбран', () => {
    expect(payRates(tariff, '2027-01', 1)).toEqual({
      firm: 0.0225,
      emp: 0.1,
      cap: 849_860_00,
      avgWage: 1,
    });
    expect(payRates(tariff, '2026-12', 1).cap).toBeNull();
    expect(payRates(null, '2027-01', 0)).toEqual({ firm: 0, emp: 0, cap: null, avgWage: 0 });
  });
});
