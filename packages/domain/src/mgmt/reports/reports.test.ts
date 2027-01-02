import { describe, expect, it } from 'vitest';
import { monthOf } from '../../common/months';
import { formatText, UI_TEXTS, type Translate } from '../../l10n/texts';
import { firmIcon } from '../icons';
import fixture from './__fixtures__/reports.json';
import {
  accountMonth,
  contractorProfit,
  debtGroups,
  debtSide,
  firmCash,
  firmCashDays,
  firmCashGap,
  FirmBalances,
  firmDebts,
  firmDue,
  firmForecast,
  firmPlan,
  firmProfit,
  incomeGroup,
  planFactSide,
  planOfMonth,
  planStatus,
  planSum,
  planYear,
  recurProblems,
  recurTimes,
  unplannedRows,
  type BookLedgerRow,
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
  payroll: { ...fixture.book.payroll, sheets: new Set(fixture.book.payroll.sheets) },
  people: new Map(fixture.book.people as [string, string][]),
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
      in: {
        sum: planSum(jan, 1, 'sum'),
        fact: planSum(jan, 1, 'fact'),
        left: planSum(jan, 1, 'left'),
        estimated: true,
      },
      out: {
        sum: planSum(jan, -1, 'sum'),
        fact: planSum(jan, -1, 'fact'),
        left: planSum(jan, -1, 'left'),
        estimated: true,
      },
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

describe('«Что есть и что должны» и «Баланс»', () => {
  const KEY: Record<string, string> = {
    supadv: 'sup_adv',
    over: 'pay_over',
    taxover: 'tax_over',
    tax: 'paytax',
    feeadv: 'fee_adv',
  };
  const balances = new FirmBalances(book, fixture.accounts, t);

  it('стороны, капитал и записи каждого месяца — как в прототипе', () => {
    for (const w of want.balance) {
      const b = balances.at(w.month);
      expect(b.diff, w.month).toBe(0);
      expect(w.diff, w.month).toBe(0);
      expect(
        b.has.map((x) => x.sum),
        w.month,
      ).toEqual(w.has);
      expect(
        b.owe.map((x) => x.sum),
        w.month,
      ).toEqual(w.owe);
      expect(
        b.capital.map((x) => x.sum),
        w.month,
      ).toEqual(w.capital);
      const row = (x: (typeof w.records)[number]) => JSON.stringify(x);
      expect(
        b.records
          .filter((x) => x.key !== 'bonus')
          .map(({ key, sub, title, hint, due, late, sum }) =>
            row({ key, sub, title, hint, due, late, sum }),
          )
          .sort(),
        w.month,
      ).toEqual(
        w.records
          .filter((x) => x.key !== 'bonus')
          .map((x) => row({ ...x, key: KEY[x.key] ?? x.key }))
          .sort(),
      );
    }
  });

  it('«Что есть и что должны» и «Долги» на сегодня — одни цифры, кроме налога до выдачи зарплаты', () => {
    const b = balances.at(monthOf(book.today));
    const debts = firmDebts(book, t);
    for (const kind of ['fee', 'svc', 'sup_adv', 'pay_over', 'sup', 'pay', 'bonus'] as const)
      expect([...b.has, ...b.owe].find((x) => x.key === kind)!.sum, kind).toBe(
        debts.filter((x) => x.kind === kind).reduce((a, x) => a + x.sum, 0),
      );
    expect(b.has.find((x) => x.key === 'money')!.sum).toBe(want.money);
  });

  /* Равенство сторон держится после каждой операции (правило Ц3, приёмка «После каждого действия»). */
  const rent = book.expenses.find((e) => e.id === 'x1')!;
  const row = (over: Partial<BookLedgerRow>): BookLedgerRow => ({
    date: '2026-12-20',
    account: 'cash',
    sum: -100_000,
    group: 'exp:rent',
    title: 'x',
    ref: { kind: 'expense', id: 'n1' },
    ...over,
  });
  const expense = (over: Partial<FirmBook['expenses'][number]>) => ({
    ...rent,
    id: 'n1',
    sum: 100_000,
    spread: 1,
    old: false,
    month: '2026-12',
    date: '2026-12-20',
    pays: [{ date: '2026-12-20', sum: 100_000, advance: false }],
    ...over,
  });
  const plus = <K extends 'expenses' | 'ledger' | 'moves' | 'feePays' | 'bonusLog' | 'services'>(
    key: K,
    ...rows: FirmBook[K][number][]
  ) => ({ [key]: [...book[key], ...rows] }) as unknown as Pick<FirmBook, K>;
  const move = (kind: 'own+' | 'own-' | 'loan+' | 'loan-' | 'inc', sum: number, date: string) => ({
    ...plus('moves', {
      id: 'm1',
      kind,
      date,
      sum: Math.abs(sum),
      fee: 0,
      note: '',
      recurringId: null,
      recurringKey: null,
      plannedSum: null,
    }),
    ...plus('ledger', row({ date, sum, group: kind, ref: { kind: 'move', id: 'm1' } })),
  });
  const client = book.contractors[0]!.id;
  const person = book.payroll.nets[0]!.personId;
  const service = book.services[0]!;
  const payroll = (over: Partial<FirmBook['payroll']>) => ({
    payroll: { ...book.payroll, ...over },
  });
  const cases: [string, Partial<FirmBook>][] = [
    [
      'расход на три месяца, оплачен сразу',
      { ...plus('expenses', expense({ spread: 3 })), ...plus('ledger', row({})) },
    ],
    [
      'оплата раньше месяца расхода',
      { ...plus('expenses', expense({ month: '2027-03', spread: 2 })), ...plus('ledger', row({})) },
    ],
    [
      'аванс поставщику и его зачёт',
      {
        ...plus(
          'expenses',
          expense({ sum: 40_000 }),
          expense({
            id: 'n2',
            sum: 60_000,
            date: '2027-01-05',
            month: '2027-01',
            pays: [{ date: '2027-01-05', sum: 60_000, advance: true }],
          }),
        ),
        ...plus('ledger', row({})),
      },
    ],
    [
      'старый долг поставщику и его оплата',
      {
        ...plus('expenses', expense({ old: true, month: '2026-09', date: '2026-09-01' })),
        ...plus('ledger', row({})),
      },
    ],
    ['займ получен', move('loan+', 500_000, '2026-12-03')],
    ['займ до начала учёта возвращён', move('loan-', -9_000_000, '2026-11-02')],
    ['вложение владельца', move('own+', 700_000, '2026-12-03')],
    ['изъятие владельца', move('own-', -700_000, '2027-01-03')],
    ['прочий доход', move('inc', 12_345, '2027-01-03')],
    [
      'аванс клиента и возврат',
      {
        ...plus(
          'feePays',
          { contractorId: client, date: '2026-12-20', sum: 9_000_000 },
          { contractorId: client, date: '2027-01-04', sum: -1_000 },
        ),
        ...plus(
          'ledger',
          row({
            sum: 9_000_000,
            group: 'fee',
            ref: { kind: 'fee', id: 'f', contractorId: client },
          }),
          row({
            date: '2027-01-04',
            sum: -1_000,
            group: 'fee',
            ref: { kind: 'fee', id: 'f2', contractorId: client },
          }),
        ),
      },
    ],
    [
      'услуга без счёта оплаты',
      {
        ...plus('services', {
          ...service,
          id: 'sv',
          date: '2026-12-10',
          amount: 50_000,
          pays: [{ date: '2026-12-12', amount: 70_000, back: false }],
        }),
        ...plus(
          'ledger',
          row({
            account: null,
            sum: 70_000,
            group: 'svc',
            ref: { kind: 'service', id: 'sv', contractorId: client },
          }),
        ),
      },
    ],
    [
      'оплата проекта',
      plus(
        'ledger',
        row({
          sum: 250_000,
          group: 'proj',
          ref: { kind: 'project', id: 'p', contractorId: client },
        }),
      ),
    ],
    [
      'переплата налога',
      {
        ...payroll({
          taxPayments: [
            ...book.payroll.taxPayments,
            { kind: 'tax', month: '2026-11', date: '2026-12-20', sum: 9_999_999 },
          ],
        }),
        ...plus('ledger', row({ sum: -9_999_999, ref: { kind: 'paytax', id: 't' } })),
      },
    ],
    [
      'лишняя выплата и удержание',
      {
        ...payroll({
          outs: [
            ...book.payroll.outs,
            { personId: person, month: '2026-11', date: '2026-12-20', sum: 8_000_000 },
          ],
          held: [
            ...book.payroll.held,
            { personId: person, month: '2026-12', fromMonth: '2026-11', sum: 123_456 },
          ],
        }),
        ...plus('ledger', row({ sum: -8_000_000, ref: { kind: 'pay', id: 'o' } })),
      },
    ],
    [
      'выплата бонуса',
      {
        ...plus('bonusLog', { employeeId: person, date: '2026-12-20', sum: 300_000 }),
        ...plus(
          'ledger',
          row({ sum: -100_000, group: 'exp:bonus', ref: { kind: 'bonus', id: person } }),
        ),
        bonusLog: [
          ...book.bonusLog,
          { employeeId: person, date: '2026-12-20', sum: 300_000 },
          { employeeId: person, date: '2026-12-20', sum: -100_000 },
        ],
      },
    ],
    [
      'бонус списан без выдачи денег',
      {
        bonusLog: [
          ...book.bonusLog,
          { employeeId: person, date: '2026-12-10', sum: 300_000 },
          { employeeId: person, date: '2027-01-02', sum: -300_000 },
        ],
      },
    ],
  ];
  it.each(cases)('стороны равны: %s', (_, over) => {
    const own = new FirmBalances({ ...book, ...over }, fixture.accounts, t);
    for (const w of want.balance) {
      const b = own.at(w.month);
      expect(b.diff, w.month).toBe(0);
    }
    // Операция видна в балансе, а не потерялась: записи хотя бы одного месяца изменились.
    const all = (x: FirmBalances) => want.balance.map((w) => x.at(w.month).records);
    expect(all(own)).not.toEqual(all(balances));
  });

  it('без права видеть зарплату — одна сумма без имён, стороны те же', () => {
    const closed = new FirmBalances(
      { ...book, payView: false, people: new Map() },
      fixture.accounts,
      t,
    );
    const names = [...book.people.values()];
    for (const w of want.balance) {
      const [mine, all] = [closed.at(w.month), balances.at(w.month)];
      expect(mine.has).toEqual(all.has);
      expect(mine.owe).toEqual(all.owe);
      expect(mine.diff).toBe(0);
      const pay = mine.records.filter((x) => /^(pay|pay_over|stadv|bonus)$/.test(x.key));
      expect(pay.length, w.month).toBeGreaterThan(0);
      for (const x of pay) {
        expect(x.ref).toBeNull();
        expect(names.some((n) => `${x.sub} ${x.title} ${x.hint}`.includes(n))).toBe(false);
      }
    }
  });

  it('счёт внутри «Денег»: начало месяца и движения дают остаток', () => {
    const now = balances.at(monthOf(book.today));
    for (const a of fixture.accounts) {
      const x = accountMonth(book, a);
      const sum =
        now.records.find((r) => r.ref?.kind === 'account' && r.ref.id === a.key)?.sum ?? 0;
      expect(x.start + x.rows.reduce((s, r) => s + r.sum, 0), a.name).toBe(sum);
    }
  });
});

describe('«Движение денег» по дням', () => {
  const keys = new Set(fixture.accounts.map((a) => a.key));
  const opening = fixture.accounts.reduce((a, x) => a + x.opening, 0);

  it('дни складываются в месяц, будущих дней нет', () => {
    for (const [month, count] of [
      ['2026-12', 31],
      ['2027-01', 15],
    ] as const) {
      const days = firmCashDays(book, month, keys, opening);
      const [m] = firmCash(book, [month], keys, opening);
      expect(days).toHaveLength(count);
      expect(days[0]!.start).toBe(m!.start);
      expect(days.at(-1)!.end).toBe(m!.end);
      for (const [g, sum] of m!.groups)
        expect(
          days.reduce((a, d) => a + (d.groups.get(g) ?? 0), 0),
          g,
        ).toBe(sum);
      for (const [i, d] of days.entries()) if (i) expect(d.start).toBe(days[i - 1]!.end);
    }
  });

  it('возврат клиенту остаётся в «Пришло»: сторону задаёт вид, а не знак', () => {
    expect(['fee', 'svc', 'proj', 'inc', 'own+', 'loan+'].every(incomeGroup)).toBe(true);
    expect(['exp:rent', 'own-', 'loan-'].some(incomeGroup)).toBe(false);
  });
});

describe('значок вида денег (Х4)', () => {
  const list = [
    { id: '1', code: 'pay', name: 'Зарплата' },
    { id: '2', code: null, name: 'Аренда' },
    { id: '3', code: null, name: 'Подарки' },
  ];
  it('служебная статья — по коду, готовая — по названию, своя — общий', () => {
    expect(['exp:1', 'cat:2', 'exp:3', 'exp:нет'].map((g) => firmIcon(list, g))).toEqual([
      'exp:pay',
      'exp:rent',
      'exp:',
      'exp:',
    ]);
  });
  it('движение календаря — своим видом, остальное — как есть', () => {
    expect(['mv:own+', 'tr', 'fee'].map((g) => firmIcon(list, g))).toEqual(['own+', 'tr', 'fee']);
  });
});
