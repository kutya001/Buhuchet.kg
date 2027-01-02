import { describe, expect, it } from 'vitest';
import { productionCalendar } from '../../platform-dicts/calendar';
import {
  PayBalances,
  payAdvanceSum,
  payFixChanges,
  payListStatus,
  paySolo,
  payTaxDue,
  payTotalsOf,
  payVersion,
  payWithholdMax,
  payWithholdProblem,
  type PayOutFact,
  type PaySheetFact,
} from './sheet';
import type { PayRow } from './types';

const A = 'a';
const row = (net: number, extra: Partial<PayRow> = {}): PayRow => ({
  personId: A,
  name: 'Айгуль',
  kind: 'td',
  post: '',
  lines: [],
  gross: net,
  sick: 0,
  wage: 0,
  wageForTax: false,
  deduction: 0,
  base: 0,
  soc: 0,
  tax: 0,
  net,
  firm: 0,
  top: 0,
  cost: net,
  reports: [],
  noContract: false,
  ...extra,
});
const sheet = (
  month: string,
  net: number,
  status: 'draft' | 'ok' = 'ok',
): PaySheetFact<PayRow> => ({
  month,
  status,
  rows: [row(net)],
});
const out = (
  month: string,
  sum: number,
  date: string,
  kind: 'adv' | 'pay' = 'pay',
): PayOutFact => ({
  personId: A,
  month,
  kind,
  date,
  sum,
});

describe('остатки по выплатам', () => {
  it('выдано лишнего: само из следующего месяца не вычитается', () => {
    const b = new PayBalances(
      [sheet('2027-01', 400_00), sheet('2027-02', 500_00)],
      [out('2027-01', 450_00, '2027-01-20')],
    );
    expect(b.excess(A, '2027-01')).toBe(50_00);
    expect(b.excessMonths(A)).toEqual([{ month: '2027-01', sum: 50_00 }]);
    expect(b.left(row(500_00), '2027-02')).toBe(500_00);
  });

  it('удержание закрывает лишнее старого месяца и уменьшает остаток нового', () => {
    const b = new PayBalances(
      [sheet('2027-01', 400_00), sheet('2027-02', 500_00)],
      [out('2027-01', 450_00, '2027-01-20')],
      [{ personId: A, fromMonth: '2027-01', month: '2027-02', sum: 30_00 }],
    );
    expect(b.excess(A, '2027-01')).toBe(20_00);
    expect(b.left(row(500_00), '2027-02')).toBe(470_00);
    expect(b.due(row(500_00), '2027-02')).toBe(470_00);
  });

  it('аванс своего месяца вычитается полностью; у черновика лишнего нет', () => {
    const b = new PayBalances(
      [sheet('2027-01', 400_00, 'draft')],
      [out('2027-01', 450_00, '2027-01-20', 'adv')],
    );
    expect(b.due(row(400_00), '2027-01')).toBe(0);
    expect(b.excess(A, '2027-01')).toBe(0);
    expect(b.sheetLeft('2027-01')).toBe(0);
  });

  it('состояние документа', () => {
    const stage = (outs: PayOutFact[], fixing = false, status: 'draft' | 'ok' = 'ok') =>
      new PayBalances([sheet('2027-01', 400_00, status)], outs).stage('2027-01', fixing);
    expect(stage([])).toBe('approved');
    expect(stage([out('2027-01', 100_00, '2027-02-01', 'adv')])).toBe('approved');
    expect(stage([out('2027-01', 100_00, '2027-02-01')])).toBe('partial');
    expect(stage([out('2027-01', 400_00, '2027-02-01')])).toBe('paid');
    expect(stage([], true)).toBe('fixing');
    expect(stage([], false, 'draft')).toBe('draft');
    expect(new PayBalances([], []).stage('2027-01', false)).toBe('none');
  });
});

describe('«Удержать» лишне выданное', () => {
  it('не больше 20 % от «на руки», остатка и самого лишнего', () => {
    const x = { net: 1_000_00, withheld: 0, left: 1_000_00, excess: 900_00 };
    expect(payWithholdMax(x)).toBe(200_00);
    expect(payWithholdMax({ ...x, withheld: 150_00 })).toBe(50_00);
    expect(payWithholdMax({ ...x, excess: 30_00 })).toBe(30_00);
    expect(payWithholdMax({ ...x, left: 10_00 })).toBe(10_00);
    expect(payWithholdMax({ ...x, withheld: 300_00 })).toBe(0);
  });

  const ok = {
    reason: 'error' as const,
    paidOn: '2027-01-31',
    agreed: true,
    sum: 100,
    max: 100,
    today: '2027-02-28',
  };
  it('счётная ошибка: не позже месяца со дня выплаты и без спора', () => {
    expect(payWithholdProblem(ok)).toBeNull();
    expect(payWithholdProblem({ ...ok, today: '2027-03-01' })).toBe('pay_withhold_late');
    expect(payWithholdProblem({ ...ok, agreed: false })).toBe('pay_withhold_disputed');
    expect(payWithholdProblem({ ...ok, paidOn: null })).toBe('pay_date_required');
    expect(payWithholdProblem({ ...ok, paidOn: '2027-03-05' })).toBe('pay_date_future');
  });
  it('неотработанный аванс: срока нет, предел есть', () => {
    const adv = { ...ok, reason: 'advance' as const, paidOn: null, agreed: false };
    expect(payWithholdProblem({ ...adv, today: '2028-01-01' })).toBeNull();
    expect(payWithholdProblem({ ...adv, sum: 101 })).toBe('pay_withhold_over');
    expect(payWithholdProblem({ ...adv, sum: 0 })).toBe('pay_amount_required');
  });
});

describe('налог по месяцам выплаты', () => {
  const calendar = productionCalendar([]);
  const sheets = [
    { month: '2027-01', status: 'ok' as const, rows: [row(1_000_00, { tax: 100_00 })] },
  ];
  const due = (outs: PayOutFact[], paid = 0) =>
    payTaxDue(
      sheets,
      outs,
      [],
      paid ? [{ month: '2027-01', kind: 'tax', sum: paid }] : [],
      calendar,
    ).find((x) => x.kind === 'tax');

  it('не выплачено — налога к уплате нет', () => expect(due([])).toBeUndefined());
  it('срок — по самой ранней выплате, налог с которой не уплачен', () => {
    const outs = [
      out('2027-01', 500_00, '2027-01-25', 'adv'),
      out('2027-01', 500_00, '2027-02-05'),
    ];
    expect(due(outs)).toMatchObject({ sum: 100_00, left: 100_00, due: '2027-02-22' });
    expect(due(outs, 50_00)).toMatchObject({ left: 50_00, due: '2027-03-22' });
  });
  it('удержанное из зарплаты — тоже выплаченное', () => {
    const [tax] = payTaxDue(
      sheets,
      [out('2027-01', 800_00, '2027-02-05')],
      [{ personId: A, fromMonth: '2026-12', month: '2027-01', sum: 200_00 }],
      [],
      calendar,
    );
    expect(tax).toMatchObject({ kind: 'tax', sum: 100_00 });
  });
});

describe('документ и ведомость', () => {
  it('отпечаток меняется вместе с числами и авансом', () => {
    const none = () => 0;
    expect(payVersion([row(1)], none)).toBe(payVersion([row(1)], none));
    expect(payVersion([row(1)], none)).not.toBe(payVersion([row(2)], none));
    expect(payVersion([row(1)], none)).not.toBe(payVersion([row(1)], () => 1));
  });
  it('итоги и что изменит исправление', () => {
    expect(payTotalsOf([row(5), row(7)])).toMatchObject({ gross: 12, net: 12, cost: 12 });
    expect(payFixChanges([row(500)], [row(400)], () => 450)).toEqual([
      {
        personId: A,
        name: 'Айгуль',
        was: { gross: 500, net: 500 },
        now: { gross: 400, net: 400 },
        paid: 450,
        more: -50,
      },
    ]);
    expect(payFixChanges([row(500)], [row(500)], () => 0)).toEqual([]);
    expect(payFixChanges([], [row(500)], () => 0)).toHaveLength(1);
  });
  it('состояние ведомости', () => {
    expect(payListStatus([{ off: false, paid: false }])).toBe('draft');
    expect(
      payListStatus([
        { off: false, paid: false },
        { off: false, paid: true },
      ]),
    ).toBe('partial');
    expect(
      payListStatus([
        { off: true, paid: false },
        { off: false, paid: true },
      ]),
    ).toBe('paid');
  });
  it('аванс — целые сомы от оклада по ставке', () => {
    const term = { rate: 0.5, methods: { salary: { v: 30_333_00 } } };
    expect(payAdvanceSum(term, 40)).toBe(6_067_00);
    expect(payAdvanceSum({ rate: 1, methods: {} }, 40)).toBe(0);
    expect(payAdvanceSum(null, 40)).toBe(0);
  });
});

describe('paySolo — один получатель (О-256, прототип v229 `maSolo`)', () => {
  const p = (personId: string, kind: 'td' | 'ip' | 'st' = 'td') => ({
    personId,
    name: `Имя ${personId}`,
    kind,
  });
  it('один в штате и один стажёр — оба; двое — никто; пусто — никто', () => {
    expect(paySolo([[p('a'), p('s', 'st')]])).toEqual([
      { kind: 'pay', name: 'Имя a' },
      { kind: 'st', name: 'Имя s' },
    ]);
    expect(paySolo([[p('a'), p('b', 'ip')]])).toEqual([]);
    expect(paySolo([[], []])).toEqual([]);
  });
  it('сейчас двое, а в последнем документе один — предупреждаем; тот же человек — один раз', () => {
    expect(paySolo([[p('a'), p('b')], [p('a')]])).toEqual([{ kind: 'pay', name: 'Имя a' }]);
    expect(paySolo([[p('a')], [p('a')]])).toHaveLength(1);
    expect(paySolo([[p('a')], [p('b')]])).toHaveLength(2);
  });
});
