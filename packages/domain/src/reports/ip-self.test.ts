import { describe, expect, it } from 'vitest';
import {
  ipSelfCalc,
  ipSelfCheckedByDefault,
  ipSelfFillMode,
  ipSelfShown,
  type AvgWageEntry,
} from './ip-self';

// Значения — как в справочнике прототипа v192 (refDB avgWages, ipSelfRates): г. Бишкек 28 829 сом с
// 01.01.2026 и 33 727 сом с 01.01.2027, ставка 6 % с 01.01.2026.
const BISHKEK = ['ugns-bishkek-lenin', 'ugns-bishkek-okt'];
const wage = (over: Partial<AvgWageEntry>): AvgWageEntry => ({
  key: 'smz-bishkek',
  place: 'г. Бишкек',
  offices: BISHKEK,
  from: '2026-01-01',
  amount: 2_882_900,
  verify: false,
  active: true,
  ...over,
});
const WAGES = [wage({}), wage({ key: 'smz-bishkek-2027', from: '2027-01-01', amount: 3_372_700 })];
const RATES = [{ from: '2026-01-01', rate: 6 }];
const LENIN = { code: 'ugns-bishkek-lenin', shortName: 'Ленинский р-н, Бишкек' };
const calc = (months: string[], over: Partial<Parameters<typeof ipSelfCalc>[0]> = {}) =>
  ipSelfCalc({ months, office: LENIN, resident: false, wages: WAGES, rates: RATES, ...over });

describe('строка «Взнос ИП за себя» (П1)', () => {
  const base = {
    typeCode: 'soc',
    ip: true,
    months: ['2026-11'],
    status: 'todo' as const,
    superseded: false,
  };
  it('у ИП — у «Соцфонда» и полиса', () => {
    expect(ipSelfShown(base)).toBe(true);
    expect(ipSelfShown({ ...base, typeCode: 'socip' })).toBe(true);
  });
  it('у других форм, видов, «Не требуется», заменённого и без месяцев — нет', () => {
    expect(ipSelfShown({ ...base, ip: false })).toBe(false);
    expect(ipSelfShown({ ...base, typeCode: 'nds' })).toBe(false);
    expect(ipSelfShown({ ...base, status: 'not_required' })).toBe(false);
    expect(ipSelfShown({ ...base, superseded: true })).toBe(false);
    expect(ipSelfShown({ ...base, months: [] })).toBe(false);
  });
});

describe('расчёт (П2)', () => {
  it('месяц: 6 % от 28 829 сом ≈ 1 730 сом', () => {
    expect(calc(['2026-11'])).toEqual({
      kind: 'ok',
      amount: 173_000,
      groups: [{ rate: 6, wage: 2_882_900, place: 'г. Бишкек', from: '2026-01-01', months: 1 }],
      months: 1,
      verify: false,
      old: null,
    });
  });

  it('с 01.01.2027 — 6 % от 33 727 сом ≈ 2 024 сом', () => {
    const r = calc(['2027-01']);
    expect(r.kind === 'ok' && r.amount).toBe(202_400);
  });

  it('квартал: сумма месяцев округляется один раз, «× 3 мес.»', () => {
    const r = calc(['2026-10', '2026-11', '2026-12']);
    // 1 729,74 × 3 = 5 189,22 → 5 189 сом (округление до сома после суммы, как в прототипе).
    expect(r).toMatchObject({ kind: 'ok', amount: 518_900, months: 3 });
    expect(r.kind === 'ok' && r.groups).toEqual([
      { rate: 6, wage: 2_882_900, place: 'г. Бишкек', from: '2026-01-01', months: 3 },
    ]);
  });

  it('период через новый год — две части с датами действия', () => {
    const r = calc(['2026-12', '2027-01']);
    expect(r.kind === 'ok' && r.groups.map((g) => [g.from, g.months])).toEqual([
      ['2026-01-01', 1],
      ['2027-01-01', 1],
    ]);
    expect(r.kind === 'ok' && r.amount).toBe(Math.round(1729.74 + 2023.62) * 100);
  });

  it('значения на год отчёта нет — прошлогоднее с пометкой', () => {
    const r = calc(['2028-02'], { wages: [WAGES[0]!] });
    expect(r).toMatchObject({ kind: 'ok', amount: 173_000, old: { year: '2028', from: '2026' } });
  });

  it('дата части — поздняя из дат значения и ставки', () => {
    const r = calc(['2026-11'], { rates: [{ from: '2026-06-01', rate: 6.5 }] });
    expect(r.kind === 'ok' && r.groups[0]).toMatchObject({ rate: 6.5, from: '2026-06-01' });
    // 28 829 × 6,5 % = 1 873,885 → 1 874 сом.
    expect(r.kind === 'ok' && r.amount).toBe(187_400);
  });

  it('пометка «сверить» у значения — verify', () => {
    const r = calc(['2026-11'], { wages: [wage({ verify: true })] });
    expect(r.kind === 'ok' && r.verify).toBe(true);
  });

  it('резидент ПВТ или ПКИ — расчёта нет', () => {
    expect(calc(['2026-11'], { resident: true })).toEqual({ kind: 'resident' });
  });

  it('УГНС не указан', () => {
    expect(calc(['2026-11'], { office: null })).toEqual({ kind: 'no_office' });
  });

  it('нет записи для УГНС — место из УГНС; запись без суммы — место из записи', () => {
    expect(calc(['2026-11'], { office: { code: 'ugns-osh', shortName: 'г. Ош' } })).toEqual({
      kind: 'no_wage',
      place: 'г. Ош',
      month: '2026-11',
    });
    expect(calc(['2026-11'], { wages: [wage({ amount: null })] })).toEqual({
      kind: 'no_wage',
      place: 'г. Бишкек',
      month: '2026-11',
    });
  });

  it('месяц раньше первой записи — нет значения', () => {
    expect(calc(['2025-12'])).toMatchObject({ kind: 'no_wage', month: '2025-12' });
  });

  it('неактивная запись не берётся', () => {
    expect(calc(['2026-11'], { wages: [wage({ active: false })] })).toMatchObject({
      kind: 'no_wage',
    });
  });

  it('нет ставки на месяц', () => {
    expect(calc(['2026-11'], { rates: [] })).toEqual({ kind: 'no_rate', month: '2026-11' });
    expect(calc(['2026-11'], { rates: [{ from: '2027-01-01', rate: 6 }] })).toEqual({
      kind: 'no_rate',
      month: '2026-11',
    });
  });

  it('при равных датах берётся первая запись списка', () => {
    const r = calc(['2026-11'], {
      wages: [wage({ key: 'a', place: 'А' }), wage({ key: 'b', place: 'Б', amount: 100 })],
    });
    expect(r.kind === 'ok' && r.groups[0]!.place).toBe('А');
  });
});

describe('галочка и кнопка (П3, П4)', () => {
  it('галочка отмечена, пока полис не назначен; у полиса — всегда', () => {
    expect(ipSelfCheckedByDefault('soc', false)).toBe(true);
    expect(ipSelfCheckedByDefault('soc', true)).toBe(false);
    expect(ipSelfCheckedByDefault('socip', true)).toBe(true);
  });

  it('кнопка «Подставить в сумму» в части «ИП за себя»', () => {
    const soc = { typeCode: 'soc', checked: true, employeesCalc: false, employees: false };
    expect(ipSelfFillMode({ ...soc, typeCode: 'socip', checked: false })).toBe('fill');
    expect(ipSelfFillMode(soc)).toBe('fill');
    expect(ipSelfFillMode({ ...soc, employees: true })).toBe('tip');
    expect(ipSelfFillMode({ ...soc, employeesCalc: true })).toBe('none');
    expect(ipSelfFillMode({ ...soc, checked: false })).toBe('none');
  });
});
