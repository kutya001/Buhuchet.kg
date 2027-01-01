import { describe, expect, it } from 'vitest';
import { formatText, UI_TEXTS, type Translate } from '../../l10n/texts';
import fixture from './__fixtures__/reports.json';
import {
  contractorProfit,
  debtGroups,
  debtSide,
  firmCash,
  firmCashGap,
  firmDebts,
  firmDue,
  firmForecast,
  firmPlan,
  firmProfit,
  firmState,
  planFactSide,
  planOfMonth,
  planStatus,
  planSum,
  planYear,
  recurProblems,
  recurTimes,
  unplannedRows,
  type FirmBook,
  type RecurFields,
  type ServedContractor,
} from './index';

/*
 * Сверка с прототипом: scripts/oracle-mgmt-reports.mjs, день 15.01.2027. Суммы — в тыйынах.
 */
const t: Translate = (key, params) => formatText(UI_TEXTS[key].ru, params);
const shifts = fixture.shifts as Record<string, string>;
const book = {
  ...fixture.book,
  closed: new Set(fixture.book.closed),
  contractorNames: new Map(fixture.book.contractorNames as [string, string][]),
  nextWorkingDay: (d: string) => shifts[d] ?? d,
} as unknown as FirmBook;
const want = fixture.want;
const END = '2027-05-31';
const STATUS: Record<string, string> = {
  skipped: 'Пропущено',
  received: 'Получено',
  paid: 'Оплачено',
  partial: 'Частично',
  overdue: 'Просрочено',
  wait: 'Ждём',
  to_pay: 'К оплате',
};

describe('расписание повторов', () => {
  it('даты совпадают с прототипом: 31-е число, квартал, год, неделя, день, один раз', () => {
    for (const w of want.times) {
      const r = book.recurring.find((x) => x.id === w.id)!;
      expect(
        recurTimes(r, '2026-12-05', '2028-03-15').map((x) => [x.key, x.due]),
        w.id,
      ).toEqual(w.rows);
    }
  });

  it('високосный февраль: 29-е и 31-е — последний день месяца', () => {
    const r = { freq: 'm' as const, fromMonth: '2028-01', day: 31, startDate: null, until: null };
    expect(recurTimes(r, '2028-01-01', '2028-04-30').map((x) => x.due)).toEqual([
      '2028-01-31',
      '2028-02-29',
      '2028-03-31',
      '2028-04-30',
    ]);
    expect(
      recurTimes(
        { ...r, freq: 'y', fromMonth: '2028-02', day: 29 },
        '2028-01-01',
        '2029-12-31',
      ).map((x) => x.due),
    ).toEqual(['2028-02-29', '2029-02-28']);
  });

  const good: RecurFields = {
    dir: 'out',
    amount: 100,
    estimated: false,
    categoryId: 'rent',
    move: null,
    freq: 'm',
    fromMonth: '2026-12',
    day: 31,
    startDate: null,
    until: null,
  };
  it.each([
    [{}, []],
    [{ amount: 0 }, ['amount_required']],
    [{ amount: 0, estimated: true }, []],
    [{ categoryId: null }, ['what_required']],
    [{ categoryId: null, move: 'loan+' as const }, ['what_required']],
    [{ categoryId: null, move: 'loan-' as const }, []],
    [{ dir: 'in' as const }, ['what_required']],
    [{ day: 32 }, ['day_range']],
    [{ fromMonth: '2026-10' }, ['before_start']],
    [{ freq: 'w' as const }, ['date_required']],
    [{ freq: 'once' as const, startDate: '2026-10-31' }, ['before_start']],
    [{ until: '2026-12-30' }, ['until_before']],
    [{ fromMonth: '2031-12' }, []],
    [{ fromMonth: '9999-12' }, ['too_far']],
    [{ freq: 'd' as const, startDate: '9999-12-31' }, ['too_far']],
    [{ until: '9999-12-31' }, ['too_far']],
  ])('проверка окна %j', (patch, problems) => {
    expect(
      recurProblems({ ...good, ...patch }, '2026-11-01', '2026-12-10').map((x) => x.problem),
    ).toEqual(problems);
  });
});

describe('платёжный календарь', () => {
  const plan = firmPlan(book, book.since, END, t);

  it('строки плана совпадают с прототипом', () => {
    const mine = new Map(
      plan.map((x) => [
        x.key,
        {
          key: x.key,
          date: x.date,
          dir: x.dir,
          group: x.groupName,
          title: x.title,
          note: x.note,
          sum: x.sum,
          fact: x.fact,
          left: x.left,
          estimated: x.estimated,
          skipped: x.skipped,
          status: STATUS[planStatus(x, book.today)],
        },
      ]),
    );
    for (const w of want.plan) {
      const m = mine.get(w.key);
      expect(m, w.key).toEqual(w);
    }
    expect(mine.size).toBe(want.plan.length);
  });

  it('движение без плана', () => {
    expect(unplannedRows(book).map((x) => [x.date, x.sum])).toEqual(
      want.unplanned.map((x) => [x[0], x[1]]),
    );
  });

  it('к оплате сейчас', () => {
    expect(firmDue(book, t).map((x) => [x.due, x.sum])).toEqual(want.due);
  });

  it('год и «План и факт» складываются из тех же строк', () => {
    const year = planYear(book, '2027', plan, want.money);
    const jan = planOfMonth(plan, '2027-01');
    expect(year[0]).toMatchObject({
      off: false,
      in: planSum(jan, 1, 'sum'),
      out: planSum(jan, -1, 'sum'),
    });
    expect(planYear(book, '2026', plan, want.money)[9]).toMatchObject({ off: true, end: null });
    const left = (to: string) =>
      plan
        .filter((x) => !x.skipped && x.date <= to)
        .reduce((a, x) => a + x.dir * x.left, want.money);
    expect(year[1]!.end).toBe(left('2027-02-28'));
    const side = planFactSide(jan, unplannedRows(book), -1);
    expect(side.groups.reduce((a, g) => a + g.plan, 0)).toBe(side.plan);
    expect(side.plan).toBe(planSum(jan, -1, 'sum'));
    expect(side.percent).toBeLessThanOrEqual(100);
  });
});

describe('долги', () => {
  const debts = firmDebts(book, t);
  const row = (x: (typeof debts)[number]) =>
    JSON.stringify([x.side, x.who, t(`mar.debt.k.${x.kind}`), x.due, x.sum, x.late]);

  it('кто кому должен, за что, срок и просрочка — как в прототипе', () => {
    expect(debts.map(row).sort()).toEqual(want.debts.map((x) => JSON.stringify(x)).sort());
  });

  it('карточки и таблица дают одну сумму', () => {
    const groups = debtGroups(debts);
    for (const side of ['in', 'out'] as const) {
      const card = debtSide(debts, side);
      const own = groups.filter((g) => g.side === side);
      expect(own.reduce((a, g) => a + g.sum, 0)).toBe(card.sum);
      expect(Object.values(card.ages).reduce((a, x) => a + x, 0)).toBe(card.sum);
      expect(card.ages.a1 + card.ages.a2 + card.ages.a3).toBe(card.overdue);
    }
  });

  it('без права видеть зарплату — одна сумма без имён', () => {
    const pay = book.pay.map((p) => ({ ...p, approved: true, left: 500, over: 0 }));
    const closed = firmDebts({ ...book, pay, payView: false }, t);
    const names = new Set([
      ...book.pay.flatMap((p) => (p.rows ?? []).map((r) => r.name)),
      ...book.bonuses.map((b) => b.name),
    ]);
    expect(names.size).toBeGreaterThan(0);
    expect(closed.some((x) => names.has(x.who))).toBe(false);
    expect(closed.filter((x) => x.kind === 'pay').map((x) => x.sum)).toEqual(pay.map(() => 500));
    const bonus = (rows: typeof closed) =>
      rows.filter((x) => x.kind === 'bonus').reduce((a, x) => a + x.sum, 0);
    expect(bonus(closed)).toBe(bonus(debts));
  });
});

describe('отчёты', () => {
  it('прибыль по месяцам', () => {
    const name: Record<string, string> = {
      fee: 'Обслуживание',
      svc: 'Разовые услуги',
      proj: 'Проекты, по оплатам',
      inc: 'Прочий доход',
    };
    for (const w of want.profit) {
      const p = firmProfit(book, w.month, t);
      const income: Record<string, number> = {};
      for (const x of p.income) income[name[x.group]!] = (income[name[x.group]!] ?? 0) + x.sum;
      expect(
        {
          month: p.month,
          inc: p.inc,
          exp: p.exp,
          net: p.net,
          noPay: p.noPay,
          income,
          expenses: Object.fromEntries(
            [...p.expenses].map(([k, v]) => [k, v.reduce((a, x) => a + x.sum, 0)]),
          ),
        },
        w.month,
      ).toEqual(w);
    }
  });

  it('почему прибыль не равна деньгам: причины сходятся до тыйына', () => {
    for (const w of want.why) {
      const p = firmProfit(book, w.month, t);
      const gap = firmCashGap(book, p);
      expect(gap.cash).toBe(w.cash);
      expect(gap.reasons.map((x) => x.sum || 0)).toEqual(w.rows);
      expect(p.net + gap.reasons.reduce((a, x) => a + x.sum, 0)).toBe(gap.cash);
    }
  });

  it('что есть и что должны', () => {
    const s = firmState(firmDebts(book, t), want.money);
    expect({
      has: s.has.map((x) => x.sum),
      owe: s.owe.map((x) => x.sum),
      hasTotal: s.hasTotal,
      oweTotal: s.oweTotal,
    }).toEqual(want.state);
    expect(s.net).toBe(s.hasTotal - s.oweTotal);
  });

  it('по контрагентам: работа сотрудника делится поровну; без права — не видна', () => {
    for (const w of want.byContractor) {
      const p = firmProfit(book, w.month, t);
      const served = w.served as unknown as ServedContractor[];
      const mine = contractorProfit(book, p, served, new Map());
      expect(new Map(mine.map((x) => [x.contractorId, [x.inc, x.work, x.responsibleId]]))).toEqual(
        new Map(w.rows.map((r) => [r[0], [r[1], r[2], r[3]]])),
      );
      const hidden = contractorProfit({ ...book, payView: false }, p, served, new Map());
      expect(hidden.every((x) => x.work === null && x.net === null)).toBe(true);
    }
  });

  it('прогноз на конец месяца', () => {
    const f = firmForecast(book, want.money, t);
    expect({ now: f.now, exp: f.expected, due: f.due, pay: f.pay, end: f.end }).toEqual(
      want.forecast,
    );
  });

  it('движение денег: конец месяца — начало следующего, переводы не в счёт', () => {
    const accounts = new Set(book.ledger.flatMap((x) => (x.account ? [x.account] : [])));
    const m = firmCash(book, ['2026-11', '2026-12', '2027-01'], accounts, 1000);
    expect(m[1]!.start).toBe(m[0]!.end);
    expect(m[2]!.start).toBe(m[1]!.end);
    expect(m.some((x) => x.groups.has('tr'))).toBe(false);
    const total = book.ledger.filter((x) => x.account).reduce((a, x) => a + x.sum, 0);
    expect(m[2]!.end).toBe(1000 + total);
  });
});
