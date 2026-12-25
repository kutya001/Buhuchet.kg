import { describe, expect, it } from 'vitest';
import {
  contractorFees,
  feeCharge,
  feeFirstMonth,
  feeMonths,
  feeReminder,
  feeStartsEarly,
  type FeeContractor,
  type FeePayment,
} from './charges';
import {
  applyFeeChanges,
  feeImpact,
  feeNextPayDay,
  keptMonths,
  lateAfterChange,
  tariffFrom,
  tariffSpan,
} from './impact';

/*
 * Доработки 10.12.2026 (параметры оплаты), блоки 2 и 3: ставка с прошлых месяцев с пересчётом, срок
 * досчитанных сумм, месяц без обслуживания, своя сумма за месяц, галочка «Начислить и за месяцы до
 * заведения в программе»; примеры раздела ТЗ — дословно (блок 2, пункт 10; блок 3, пункт 4). Эталон расчёта —
 * прототип v202 (modules/fee-month.js `feeImpact`, `feeMarkLate`, `feeNextPay`; core/derive.js `feeLeftAt`).
 */

const SOM = 100;
const som = (n: number) => n * SOM;

const base = (over: Partial<FeeContractor> = {}): FeeContractor => ({
  oneOff: false,
  start: '2026-09-01',
  createdOn: '2026-09-01',
  feeDay: 5,
  firstMonth: 'full',
  periods: [{ from: '2026-09', to: null }],
  tariffs: [],
  ...over,
});

/** Оплата за месяцы целиком: { '2026-09': 5000 }. */
const paid = (by: Record<string, number>, extraAdvance = 0): FeePayment[] =>
  Object.entries(by).map(([month, amount], i) => ({
    amount: som(amount) + (i === 0 ? som(extraAdvance) : 0),
    allocation: [{ month, amount: som(amount) }],
  }));

it('«Отменить изменение» ИИ: ставка убирается, начисления и досчитанное возвращаются', () => {
  const was = base({ tariffs: [{ amount: som(5000), period: 'M', from: '2026-09' }] });
  const today = '2026-10-18';
  const up = feeImpact(
    was,
    [{ type: 'tariff', amount: som(7000), period: 'M', from: '2026-10' }],
    paid({ '2026-09': 5000 }),
    today,
  );
  expect(up.debtAfter - up.debtBefore).toBe(som(2000));
  const back = feeImpact(
    up.after,
    [{ type: 'tariffDrop', from: '2026-10' }],
    paid({ '2026-09': 5000 }),
    today,
  );
  expect(back.debtAfter).toBe(up.debtBefore);
  expect(back.after.tariffs).toEqual(was.tariffs);
  expect(back.after.late).toEqual([]);
});

describe('блок 2, пункт 10 — примеры ставки с прошлого месяца', () => {
  // Контрагента завели 12.11.2026 с началом обслуживания 12.11.2026, ставку не указали; 10.12.2026 внесли
  // 5 000 сом в месяц с ноября.
  const c = (firstMonth: FeeContractor['firstMonth']) =>
    base({
      start: '2026-11-12',
      createdOn: '2026-11-12',
      feeDay: 1,
      firstMonth,
      periods: [{ from: '2026-11', to: null }],
    });
  const rate = { type: 'tariff', amount: som(5000), period: 'M', from: '2026-11' } as const;

  it('«Полный месяц»: ноябрь 5 000 и декабрь 5 000, долг 10 000; срок обеих сумм — 01.01.2027', () => {
    const I = feeImpact(c('full'), [rate], [], '2026-12-10');
    expect(I.rows.map((r) => [r.month, r.before, r.after, r.late])).toEqual([
      ['2026-11', 0, som(5000), true],
      ['2026-12', 0, som(5000), true],
    ]);
    expect([I.debtBefore, I.debtAfter]).toEqual([0, som(10000)]);
    expect(I.lateDue).toBe('2027-01-01');
    // До срока сумма видна в долге, но не красная и не в напоминании.
    const f = contractorFees(I.after, [], '2026-12-10');
    expect([f.debt, f.soon]).toEqual([0, som(10000)]);
    expect(f.months.map((m) => [m.over, m.soon, m.soonDue, m.overdue])).toEqual([
      [0, som(5000), '2027-01-01', false],
      [0, som(5000), '2027-01-01', false],
    ]);
    expect(feeReminder(f, 1, '2026-12-10').months).toEqual([]);
    // В день оплаты сумма становится просроченной.
    const due = contractorFees(I.after, [], '2027-01-01');
    expect([due.debt, due.soon]).toEqual([som(10000) + som(5000), 0]);
  });

  it('«Пропорционально дням»: за ноябрь 5 000 × 19 / 30 = 3 167, долг 8 167', () => {
    const I = feeImpact(c('prorate'), [rate], [], '2026-12-10');
    expect(I.rows.map((r) => r.after)).toEqual([som(3167), som(5000)]);
    expect(I.debtAfter).toBe(som(8167));
    expect(I.lateDue).toBe('2027-01-01');
  });

  // Ставка 5 000 с сентября, сентябрь, октябрь и ноябрь оплачены по 5 000; 10.12.2026 внесли новую с октября.
  const paidThree = base({
    tariffs: [{ amount: som(5000), period: 'M', from: '2026-09' }],
  });
  const pays = paid({ '2026-09': 5000, '2026-10': 5000, '2026-11': 5000 });

  it('6 000 с октября: октябрь и ноябрь — частично с долгом по 1 000, декабрь — 6 000; долг 5 000 → 8 000', () => {
    const I = feeImpact(
      paidThree,
      [{ type: 'tariff', amount: som(6000), period: 'M', from: '2026-10' }],
      pays,
      '2026-12-10',
    );
    expect(I.rows.map((r) => [r.month, r.before, r.after, r.paid])).toEqual([
      ['2026-10', som(5000), som(6000), som(5000)],
      ['2026-11', som(5000), som(6000), som(5000)],
      ['2026-12', som(5000), som(6000), 0],
    ]);
    expect([I.debtBefore, I.debtAfter]).toEqual([som(5000), som(8000)]);
    const f = contractorFees(I.after, pays, '2026-12-10');
    expect(f.months.map((m) => [m.month, m.status, m.charge - m.got])).toEqual([
      ['2026-09', 'paid', 0],
      ['2026-10', 'partial', som(1000)],
      ['2026-11', 'partial', som(1000)],
      ['2026-12', 'unpaid', som(6000)],
    ]);
    // Просроченный до изменения долг декабря (5 000) остаётся просроченным; досчитанное — до 05.01.2027.
    expect([f.debt, f.soon]).toEqual([som(5000), som(3000)]);
    expect(I.lateDue).toBe('2027-01-05');
  });

  it('4 000 с октября: излишек 2 000 — аванс, закрывает часть декабря; долг 5 000 → 2 000', () => {
    const I = feeImpact(
      paidThree,
      [{ type: 'tariff', amount: som(4000), period: 'M', from: '2026-10' }],
      pays,
      '2026-12-10',
    );
    expect([I.debtBefore, I.debtAfter]).toEqual([som(5000), som(2000)]);
    expect([I.advanceBefore, I.advanceAfter]).toEqual([0, 0]);
    expect(I.lateDue).toBeNull();
    const f = contractorFees(I.after, pays, '2026-12-10');
    expect(f.months.at(-1)).toMatchObject({ charge: som(4000), fromAdvance: som(2000) });
  });

  it('ставка между двумя ставками действует до месяца следующей; там, где начисление не изменилось, строки нет', () => {
    const c2 = base({
      tariffs: [
        { amount: som(5000), period: 'M', from: '2026-09' },
        { amount: som(7000), period: 'M', from: '2027-01' },
      ],
    });
    expect(tariffSpan(c2.tariffs, '2026-10')).toMatchObject({ from: '2026-10', to: '2026-12' });
    expect(tariffSpan(c2.tariffs, '2027-02')).toMatchObject({ to: null, next: null });
    const I = feeImpact(
      c2,
      [{ type: 'tariff', amount: som(6000), period: 'M', from: '2026-10' }],
      [],
      '2027-02-10',
    );
    expect(I.rows.map((r) => r.month)).toEqual(['2026-10', '2026-11', '2026-12']);
  });

  it('на один месяц — одна ставка: правка на занятый месяц меняет её, а не добавляет вторую', () => {
    const after = applyFeeChanges(paidThree, [
      { type: 'tariff', amount: som(5500), period: 'M', from: '2026-09' },
    ]);
    expect(after.tariffs).toEqual([{ amount: som(5500), period: 'M', from: '2026-09' }]);
    expect(tariffFrom(after.tariffs, '2026-09')?.amount).toBe(som(5500));
    expect(tariffFrom(after.tariffs, '2026-10')).toBeNull();
  });

  it('«Изменить ставку»: запись переносится на другой месяц с новой суммой; прежний месяц освобождается', () => {
    const c2 = base({
      tariffs: [
        { amount: som(5000), period: 'M', from: '2026-09' },
        { amount: som(7000), period: 'M', from: '2026-11' },
      ],
    });
    const edit = {
      type: 'tariffEdit',
      was: '2026-11',
      amount: som(6000),
      period: 'M',
      from: '2026-10',
    } as const;
    expect(applyFeeChanges(c2, [edit]).tariffs).toEqual([
      { amount: som(5000), period: 'M', from: '2026-09' },
      { amount: som(6000), period: 'M', from: '2026-10' },
    ]);
    // Октябрь 5 000 → 6 000, ноябрь и декабрь 7 000 → 6 000; оплат нет: долг 24 000 → 23 000 на 2026-12-10.
    const I = feeImpact(c2, [edit], [], '2026-12-10');
    expect(I.rows.map((r) => [r.month, r.before, r.after])).toEqual([
      ['2026-10', som(5000), som(6000)],
      ['2026-11', som(7000), som(6000)],
      ['2026-12', som(7000), som(6000)],
    ]);
    expect([I.debtBefore, I.debtAfter]).toEqual([som(24000), som(23000)]);
  });
});

describe('блок 2, пункт 6 — срок досчитанных сумм', () => {
  it('ближайший «День оплаты обслуживания» после дня изменения: в сам день оплаты — следующий месяц', () => {
    expect(feeNextPayDay(15, '2026-12-10')).toBe('2026-12-15');
    expect(feeNextPayDay(10, '2026-12-10')).toBe('2027-01-10');
    expect(feeNextPayDay(5, '2026-12-31')).toBe('2027-01-05');
  });

  it('месяц, срок которого ещё не наступил, досчитанной части не получает', () => {
    const c = base({ tariffs: [{ amount: som(5000), period: 'M', from: '2026-09' }], feeDay: 20 });
    const after = applyFeeChanges(c, [
      { type: 'tariff', amount: som(6000), period: 'M', from: '2026-12' },
    ]);
    expect(lateAfterChange(c, after, '2026-12-10')).toEqual([]);
  });

  it('уменьшение сначала уменьшает ещё не наступившую досчитанную часть, рост добавляется к ней', () => {
    const c = base({ tariffs: [{ amount: som(5000), period: 'M', from: '2026-09' }] });
    const up = feeImpact(
      c,
      [{ type: 'tariff', amount: som(6000), period: 'M', from: '2026-10' }],
      [],
      '2026-12-10',
    ).after;
    expect(up.late).toEqual([
      { month: '2026-10', amount: som(1000), due: '2027-01-05' },
      { month: '2026-11', amount: som(1000), due: '2027-01-05' },
      { month: '2026-12', amount: som(1000), due: '2027-01-05' },
    ]);
    const down = feeImpact(
      up,
      [{ type: 'tariff', amount: som(5400), period: 'M', from: '2026-10' }],
      [],
      '2026-12-11',
    ).after;
    expect(down.late?.map((l) => l.amount)).toEqual([som(400), som(400), som(400)]);
    const back = feeImpact(
      down,
      [{ type: 'tariff', amount: som(5000), period: 'M', from: '2026-10' }],
      [],
      '2026-12-12',
    ).after;
    expect(back.late).toEqual([]);
    const more = feeImpact(
      down,
      [{ type: 'tariff', amount: som(5600), period: 'M', from: '2026-10' }],
      [],
      '2026-12-12',
    ).after;
    expect(more.late?.map((l) => l.amount)).toEqual([som(600), som(600), som(600)]);
  });

  it('срок досчитанной части прошёл — она просрочена, новый рост получает новый срок только на свою сумму', () => {
    const c = base({
      tariffs: [{ amount: som(5000), period: 'M', from: '2026-09' }],
      late: [{ month: '2026-10', amount: som(1000), due: '2026-11-05' }],
    });
    const after = feeImpact(
      c,
      [{ type: 'own', month: '2026-10', amount: som(5500) }],
      [],
      '2026-12-10',
    ).after;
    expect(after.late).toEqual([{ month: '2026-10', amount: som(500), due: '2027-01-05' }]);
  });
});

describe('блок 2, пункт 3 — галочка «Начислить и за месяцы до заведения в программе»', () => {
  const c = base({
    start: '2026-09-01',
    createdOn: '2026-11-12',
    feeDay: 10,
    tariffs: [{ amount: som(3000), period: 'M', from: '2026-09' }],
  });

  it('без галочки начисления — с месяца заведения, с ней — с месяца начала обслуживания', () => {
    expect(feeStartsEarly(c)).toBe(true);
    expect(feeStartsEarly({ ...c, oneOff: true })).toBe(false);
    expect(feeFirstMonth(c)).toBe('2026-11');
    expect(feeFirstMonth(c, true)).toBe('2026-09');
    expect(feeMonths(c, '2026-12-10')).toEqual(['2026-11', '2026-12']);
    expect(feeMonths({ ...c, fromStart: true }, '2026-12-10')).toEqual([
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
  });

  it('поставили — сентябрь и октябрь добавляются в долг со сроком ближайшего дня оплаты; сняли — их нет, оплата за них — аванс', () => {
    const on = feeImpact(c, [{ type: 'fromStart', on: true }], [], '2026-12-10');
    expect(on.rows.map((r) => [r.month, r.before, r.after])).toEqual([
      ['2026-09', 0, som(3000)],
      ['2026-10', 0, som(3000)],
    ]);
    expect(on.lateDue).toBe('2027-01-10');
    const pays = paid({ '2026-09': 3000 });
    const off = feeImpact(on.after, [{ type: 'fromStart', on: false }], pays, '2026-12-10');
    expect(off.after.fromStart).toBe(false);
    // Сентябрь и октябрь ушли из начислений; 3 000 за сентябрь — аванс, он закрывает ноябрь
    // (docs/deviations.md п. О-158: расчёт прототипа эту оплату терял).
    expect(off.after.fromStart).toBe(false);
    expect(off.after.late).toEqual([]);
    const f = contractorFees(off.after, pays, '2026-12-10');
    expect(f.months.map((m) => [m.month, m.got, m.fromAdvance])).toEqual([
      ['2026-11', som(3000), som(3000)],
      ['2026-12', 0, 0],
    ]);
    expect([off.debtBefore, off.debtAfter, f.advance]).toEqual([som(9000), som(3000), 0]);
    // Без снятия галочки оплата за сентябрь остаётся в сентябре.
    expect(contractorFees(on.after, pays, '2026-12-10').months[0]).toMatchObject({
      month: '2026-09',
      paid: som(3000),
      status: 'paid',
    });
  });

  it('с окном ставки: галочка вместе со ставкой', () => {
    const x = applyFeeChanges(base({ createdOn: '2026-11-12' }), [
      { type: 'tariff', amount: som(1000), period: 'M', from: '2026-09', fromStart: true },
    ]);
    expect(x.fromStart).toBe(true);
  });
});

describe('блок 3 — месяц без обслуживания и своя сумма', () => {
  const y = base({
    start: '2027-01-01',
    createdOn: '2026-12-20',
    feeDay: 5,
    periods: [{ from: '2027-01', to: null }],
    tariffs: [{ amount: som(5000), period: 'M', from: '2027-01' }],
  });

  it('пример 1: январь–июль, апрель без обслуживания — начислено 30 000 вместо 35 000', () => {
    const x = applyFeeChanges(y, [{ type: 'off', month: '2027-04', on: true }]);
    const f = contractorFees(x, [], '2027-07-31');
    expect(f.months.reduce((a, m) => a + m.charge, 0)).toBe(som(30000));
    expect(f.months.find((m) => m.month === '2027-04')).toMatchObject({
      charge: 0,
      mark: 'off',
      status: 'paid',
    });
  });

  it('пример 2: за апрель записана оплата 5 000, апрелю поставили «Без обслуживания» — 5 000 закрывают май', () => {
    // Январь–март оплачены: иначе излишек апреля засчитался бы в самый старый неоплаченный месяц.
    const pays = paid({ '2027-01': 5000, '2027-02': 5000, '2027-03': 5000, '2027-04': 5000 });
    const before = contractorFees(y, pays, '2027-05-31');
    expect(before.months.find((m) => m.month === '2027-05')?.got).toBe(0);
    const I = feeImpact(y, [{ type: 'off', month: '2027-04', on: true }], pays, '2027-04-20');
    expect(I.rows).toEqual([
      { month: '2027-04', before: som(5000), after: 0, paid: som(5000), late: false },
    ]);
    expect(I.advanceAfter).toBe(som(5000));
    const f = contractorFees(I.after, pays, '2027-05-31');
    expect(f.months.find((m) => m.month === '2027-05')).toMatchObject({
      fromAdvance: som(5000),
      status: 'paid',
    });
  });

  it('пример 3: своя сумма за август 2 500 — начислено 2 500; больше ставки — недоплата долгом со сроком', () => {
    const x = applyFeeChanges(y, [{ type: 'own', month: '2027-08', amount: som(2500) }]);
    expect(feeCharge(x, '2027-08')).toBe(som(2500));
    expect(feeCharge(x, '2027-09')).toBe(som(5000));
    const pays = paid(
      Object.fromEntries(
        ['01', '02', '03', '04', '05', '06', '07', '08'].map((m) => [`2027-${m}`, 5000]),
      ),
    );
    const less = contractorFees(x, pays, '2027-09-10');
    expect(less.months.find((m) => m.month === '2027-08')).toMatchObject({
      mark: 'own',
      status: 'paid',
    });
    expect(less.advance + less.months.find((m) => m.month === '2027-09')!.fromAdvance).toBe(
      som(2500),
    );
    const more = feeImpact(
      y,
      [{ type: 'own', month: '2027-08', amount: som(6000) }],
      pays,
      '2027-09-10',
    );
    expect(more.lateDue).toBe('2027-10-05');
    expect(more.after.late).toEqual([{ month: '2027-08', amount: som(1000), due: '2027-10-05' }]);
  });

  it('сумма 0 — за месяц не платит; «Вернуть сумму по ставке» убирает отметку', () => {
    const zero = applyFeeChanges(y, [{ type: 'own', month: '2027-08', amount: 0 }]);
    expect(feeCharge(zero, '2027-08')).toBe(0);
    const back = applyFeeChanges(zero, [{ type: 'own', month: '2027-08', amount: null }]);
    expect(back.marks).toEqual([]);
    expect(feeCharge(back, '2027-08')).toBe(som(5000));
  });

  it('без обслуживания снимает свою сумму месяца; своя сумма месяцу без обслуживания не ставится', () => {
    const own = applyFeeChanges(y, [{ type: 'own', month: '2027-04', amount: som(100) }]);
    const off = applyFeeChanges(own, [{ type: 'off', month: '2027-04', on: true }]);
    expect(off.marks).toEqual([{ month: '2027-04', kind: 'off' }]);
    expect(applyFeeChanges(off, [{ type: 'own', month: '2027-04', amount: som(1) }]).marks).toEqual(
      off.marks,
    );
    const back = applyFeeChanges(off, [{ type: 'off', month: '2027-04', on: false }]);
    expect(back.marks).toEqual([]);
    // Снять «Без обслуживания» у месяца со своей суммой — своя сумма остаётся (прототип `feeOffApply`).
    expect(applyFeeChanges(own, [{ type: 'off', month: '2027-04', on: false }]).marks).toEqual(
      own.marks,
    );
  });

  it('вернуть обслуживание: начисление по ставке со сроком «ближайший день оплаты»', () => {
    const off = applyFeeChanges(y, [{ type: 'off', month: '2027-04', on: true }]);
    const I = feeImpact(off, [{ type: 'off', month: '2027-04', on: false }], [], '2027-06-01');
    expect(I.rows).toEqual([
      { month: '2027-04', before: 0, after: som(5000), paid: 0, late: true },
    ]);
    expect(I.lateDue).toBe('2027-06-05');
  });

  it('смена ставки месяцы со своей суммой и без обслуживания не пересчитывает', () => {
    const x = applyFeeChanges(y, [
      { type: 'off', month: '2027-03', on: true },
      { type: 'own', month: '2027-05', amount: som(2000) },
    ]);
    const I = feeImpact(
      x,
      [{ type: 'tariff', amount: som(6000), period: 'M', from: '2027-02' }],
      [],
      '2027-06-10',
    );
    expect(I.rows.map((r) => r.month)).toEqual(['2027-02', '2027-04', '2027-06']);
    expect(keptMonths(x, '2027-02', null).map((m) => [m.month, m.kind])).toEqual([
      ['2027-03', 'off'],
      ['2027-05', 'own'],
    ]);
    expect(keptMonths(x, '2027-04', '2027-04')).toEqual([]);
  });

  it('при годовой ставке отметки начисление не меняют', () => {
    const yearly = base({
      start: '2027-01-01',
      createdOn: '2027-01-01',
      periods: [{ from: '2027-01', to: null }],
      tariffs: [{ amount: som(60000), period: 'Y', from: '2027-01' }],
      marks: [
        { month: '2027-01', kind: 'off' },
        { month: '2027-02', kind: 'own', amount: som(1) },
      ],
    });
    expect(feeCharge(yearly, '2027-01')).toBe(som(60000));
    expect(feeCharge(yearly, '2027-02')).toBe(0);
  });

  it('годовая ставка с прошлого месяца: начисление только в месяце «действует с», переплата других месяцев — аванс', () => {
    const c = base({ tariffs: [{ amount: som(5000), period: 'M', from: '2026-09' }] });
    const pays = paid({ '2026-09': 5000, '2026-10': 5000, '2026-11': 5000 });
    const I = feeImpact(
      c,
      [{ type: 'tariff', amount: som(60000), period: 'Y', from: '2026-10' }],
      pays,
      '2026-12-10',
    );
    expect(I.rows).toEqual([
      { month: '2026-10', before: som(5000), after: som(60000), paid: som(5000), late: true },
      { month: '2026-11', before: som(5000), after: 0, paid: som(5000), late: false },
      { month: '2026-12', before: som(5000), after: 0, paid: 0, late: false },
    ]);
    expect(I.lateDue).toBe('2027-01-05');
    const f = contractorFees(I.after, pays, '2026-12-10');
    // Ноябрь оплачен сверх нуля — 5 000 закрывают часть октября; остаток октября досчитан со сроком.
    expect(f.months[1]).toMatchObject({
      month: '2026-10',
      got: som(10000),
      over: 0,
      soon: som(50000),
    });
    expect([f.debt, f.soon, f.advance]).toEqual([0, som(50000), 0]);
    expect([I.debtBefore, I.debtAfter]).toEqual([som(5000), som(50000)]);
    // Напоминание — только о просроченном: досчитанное до своего срока в нём нет.
    expect(feeReminder(f, 5, '2026-12-10').months).toEqual([]);
  });

  it('напоминание: месяц с просроченной и досчитанной частью попадает, сумма — только просроченное', () => {
    const c = base({ tariffs: [{ amount: som(5000), period: 'M', from: '2026-09' }] });
    const I = feeImpact(
      c,
      [{ type: 'tariff', amount: som(6000), period: 'M', from: '2026-10' }],
      paid({ '2026-09': 5000, '2026-10': 4000 }),
      '2026-12-10',
    );
    const f = contractorFees(I.after, paid({ '2026-09': 5000, '2026-10': 4000 }), '2026-12-10');
    expect(f.months.find((m) => m.month === '2026-10')).toMatchObject({
      over: som(1000),
      soon: som(1000),
      overdue: true,
    });
    const r = feeReminder(f, 5, '2026-12-10');
    expect(r.months).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(r.amount).toBe(f.debt);
    expect(f.debt + f.soon).toBe(I.debtAfter);
  });

  it('первый неполный месяц: своя сумма и месяц без обслуживания важнее правила неполного месяца', () => {
    const p = base({
      start: '2027-01-15',
      createdOn: '2027-01-15',
      firstMonth: 'prorate',
      periods: [{ from: '2027-01', to: null }],
      tariffs: [{ amount: som(3100), period: 'M', from: '2027-01' }],
    });
    expect(feeCharge(p, '2027-01')).toBe(som(1700));
    expect(feeCharge(applyFeeChanges(p, [{ type: 'firstMonth', mode: 'next' }]), '2027-01')).toBe(
      0,
    );
    expect(
      feeCharge(
        applyFeeChanges(p, [{ type: 'own', month: '2027-01', amount: som(3100) }]),
        '2027-01',
      ),
    ).toBe(som(3100));
  });
});

describe('блок 2, пункт 7 — дата начала обслуживания раньше', () => {
  it('за добавленные месяцы — начисления по ставке этих месяцев; начало первого периода сдвигается', () => {
    const c = base({
      start: '2026-10-01',
      createdOn: '2026-09-01',
      periods: [{ from: '2026-10', to: null }],
      tariffs: [{ amount: som(5000), period: 'M', from: '2026-09' }],
    });
    const I = feeImpact(c, [{ type: 'start', date: '2026-09-01' }], [], '2026-12-10');
    expect(I.after.periods).toEqual([{ from: '2026-09', to: null }]);
    expect(I.rows).toEqual([
      { month: '2026-09', before: 0, after: som(5000), paid: 0, late: true },
    ]);
    expect([I.debtBefore, I.debtAfter]).toEqual([som(15000), som(20000)]);
  });
});

describe('без отметок и галочки расчёт прежний (обновление само ничего не пересчитывает)', () => {
  it('пустые marks, late и fromStart = как без полей', () => {
    const c = base({ tariffs: [{ amount: som(5000), period: 'M', from: '2026-09' }] });
    const pays = paid({ '2026-09': 5000 }, 700);
    const a = contractorFees(c, pays, '2026-12-10');
    const b = contractorFees({ ...c, marks: [], late: [], fromStart: false }, pays, '2026-12-10');
    expect(b).toEqual(a);
    expect(a.soon).toBe(0);
    expect(a.months.every((m) => m.mark === null && m.soon === 0)).toBe(true);
    expect(feeImpact(c, [], pays, '2026-12-10')).toMatchObject({
      rows: [],
      lateDue: null,
      debtBefore: a.debt,
      debtAfter: a.debt,
    });
  });
});
