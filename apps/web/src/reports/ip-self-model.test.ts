import { describe, expect, it } from 'vitest';
import { ipSelfAdd, ipSelfFill, type IpSelfData } from './ip-self-model';

// «Взнос ИП за себя» в окнах «Сумма к уплате» и «Сдан» (доработки 04.12.2026, П3–П4; прототип v192
// modules/kpi-tax.js: `data-ktx-go="ips"`, ipA): что подставляет кнопка и что прибавляется к взносам.

const ok: IpSelfData['result'] = {
  kind: 'ok',
  amount: 173_000,
  groups: [],
  months: 1,
  verify: false,
  old: null,
};
const ips = (patch: Partial<IpSelfData> = {}): IpSelfData => ({
  typeCode: 'soc',
  checked: true,
  polis: false,
  patent: false,
  employees: false,
  incomeKey: 'pay:0',
  contributionsKey: 'pay:1',
  result: ok,
  ...patch,
});

describe('«Подставить в сумму» части «ИП за себя» (П3, П4)', () => {
  it('«Соцфонд» со строками платежей — подоходный налог 0, взнос — в страховые взносы', () => {
    expect(ipSelfFill(ips(), 173_000)).toEqual({
      kind: 'parts',
      parts: [
        { key: 'pay:0', tax: 0 },
        { key: 'pay:1', tax: 173_000 },
      ],
    });
  });

  it('полис и «Соцфонд» без строк платежей — в поле суммы', () => {
    expect(
      ipSelfFill(ips({ typeCode: 'socip', incomeKey: null, contributionsKey: null }), 173_000),
    ).toEqual({
      kind: 'amount',
      amount: 173_000,
    });
    expect(ipSelfFill(ips({ contributionsKey: null }), 173_000)).toEqual({
      kind: 'amount',
      amount: 173_000,
    });
  });
});

describe('прибавка к расчёту по сотрудникам «Соцфонда» (прототип ipA)', () => {
  it('галочка отмечена и взнос посчитан — сумма взноса', () => {
    expect(ipSelfAdd(ips(), true)).toBe(173_000);
  });

  it('галочка снята, взнос не посчитан, полис или строки нет — ничего', () => {
    expect(ipSelfAdd(ips(), false)).toBeNull();
    expect(ipSelfAdd(ips({ result: { kind: 'no_office' } }), true)).toBeNull();
    expect(ipSelfAdd(ips({ typeCode: 'socip' }), true)).toBeNull();
    expect(ipSelfAdd(null, true)).toBeNull();
  });
});
