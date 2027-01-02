import { addDays, diffDays, formatDateRu, type IsoDate } from '../../common/dates';
import { formatSomWithUnit, type Tyiyn } from '../../common/money';
import { addMonths, lastDayOf, monthLabel, monthOf, type YearMonth } from '../../common/months';
import type { Translate } from '../../l10n/texts';
import {
  expenseIn,
  joinParts,
  paidOf,
  sumOf,
  supplierName,
  type BookLedgerRow,
  type FirmBook,
} from './book';
import { firmDebts, type DebtRef } from './debts';
import { categoryName } from './plan';
import { firmProfit, ledgerGroupName, monthTitle } from './profit';
import { dayInMonth } from './schedule';

/*
 * «Что есть и что должны» и «Баланс» (замечания 02.01.2027, Ц2–Ц8; прототип v229 modules/mgmt-bal.js — `maBsRecs`,
 * `maBs`). Обе картины строит одна функция, поэтому разных цифр быть не может. Начисления берутся по месяцам, как
 * в «Прибыли», оплаты — по дате. Капитал считается отдельно, по своим причинам, а не вычитанием: равенство сторон —
 * настоящая проверка.
 */

/** Что есть у фирмы. */
export const STATE_HAS = [
  'money',
  'noacc',
  'fee',
  'svc',
  'sup_adv',
  'fut',
  'stadv',
  'pay_over',
  'tax_over',
] as const;
/** Что фирма должна. */
export const STATE_OWE = ['sup', 'pay', 'paytax', 'bonus', 'fee_adv', 'loan'] as const;
export type StateKey = (typeof STATE_HAS)[number] | (typeof STATE_OWE)[number];
/** Из чего состоит капитал. */
export const CAPITAL_LINES = ['cap0', 'own+', 'own-', 'was', 'net', 'bon'] as const;
export type CapitalKey = (typeof CAPITAL_LINES)[number];

/** Значок вида у строки (прототип `MA_BL`): тот же код, что у операций. */
export const STATE_GROUP: Readonly<Record<StateKey | CapitalKey, string>> = {
  money: 'money',
  noacc: 'noacc',
  fee: 'fee',
  svc: 'svc',
  sup_adv: 'svc',
  fut: 'fut',
  stadv: 'exp:pay',
  pay_over: 'exp:pay',
  tax_over: 'exp:paytax',
  sup: 'svc',
  pay: 'exp:pay',
  paytax: 'exp:paytax',
  bonus: 'exp:bonus',
  fee_adv: 'fee',
  loan: 'loan+',
  cap0: 'cap0',
  'own+': 'own+',
  'own-': 'own-',
  was: 'net',
  net: 'net',
  bon: 'exp:bonus',
};

/** Счёт фирмы: остаток на дату начала учёта. */
export interface BalanceAccount {
  key: string;
  name: string;
  hint: string;
  opening: Tyiyn;
}

/** Что открыть по нажатию: то же, что у «Долгов», ещё счёт фирмы. */
export type StateRef = DebtRef | { kind: 'account'; id: string } | { kind: 'person'; id: string };

/** Запись баланса: строка отчёта → кто или за что → сама запись. */
export interface StateRecord {
  key: StateKey;
  /** Группа внутри строки: клиент, статья, счёт или месяц. */
  sub: string;
  title: string;
  hint: string;
  due: IsoDate | null;
  /** Дней просрочки; только «на сегодня». */
  late: number;
  sum: Tyiyn;
  ref: StateRef | null;
  /** Строка движения денег — у оплат без счёта. */
  row?: BookLedgerRow;
}

export interface FirmBalance {
  month: YearMonth;
  records: StateRecord[];
  has: { key: (typeof STATE_HAS)[number]; sum: Tyiyn }[];
  owe: { key: (typeof STATE_OWE)[number]; sum: Tyiyn }[];
  capital: { key: CapitalKey; sum: Tyiyn }[];
  /** Активы, обязательства, капитал и разница сторон: у верного учёта — 0. */
  hasTotal: Tyiyn;
  oweTotal: Tyiyn;
  capitalTotal: Tyiyn;
  diff: Tyiyn;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const sideOf = (key: StateKey): 1 | -1 => ((STATE_HAS as readonly string[]).includes(key) ? 1 : -1);
const sumBy = (rows: readonly StateRecord[], key: StateKey) =>
  sumOf(
    rows.filter((x) => x.key === key),
    (x) => x.sum,
  );

/** Балансы фирмы на конец любого месяца; общее (начало учёта, прибыль месяцев) считается один раз. */
export class FirmBalances {
  /** Месяц накануне начала учёта. */
  readonly before: YearMonth;
  private readonly profits = new Map<YearMonth, Tyiyn>();
  private readonly cache = new Map<YearMonth, FirmBalance>();
  private readonly keys: ReadonlySet<string>;
  private start: { capital: Tyiyn; bonus: Tyiyn } | null = null;

  constructor(
    private readonly book: FirmBook,
    private readonly accounts: readonly BalanceAccount[],
    private readonly t: Translate,
  ) {
    this.before = addMonths(monthOf(book.since), -1);
    this.keys = new Set(accounts.map((a) => a.key));
  }

  /** Записи на конец месяца; идущий месяц — на сегодня (прототип `maBsRecs`). */
  records(month: YearMonth): StateRecord[] {
    const { book, t } = this;
    const end = lastDayOf(month);
    const now = month === monthOf(book.today);
    const pre = end < book.since;
    const out: StateRecord[] = [];
    const add = (
      key: StateKey,
      sub: string,
      title: string,
      sum: Tyiyn,
      o: { hint?: string; due?: IsoDate | null; late?: number; ref?: StateRef | null } & Pick<
        StateRecord,
        'row'
      > = {},
    ) => {
      if (!sum) return;
      const due = o.due ?? null;
      out.push({
        key,
        sub,
        title,
        hint: o.hint ?? '',
        due,
        late: o.late ?? (due && now ? Math.max(0, diffDays(book.today, due)) : 0),
        sum,
        ref: o.ref ?? null,
        ...(o.row ? { row: o.row } : {}),
      });
    };

    /* Деньги */
    const flow = pre ? [] : book.ledger.filter((x) => x.date <= end);
    for (const a of this.accounts)
      add(
        'money',
        a.name,
        a.name,
        a.opening +
          sumOf(
            flow.filter((x) => x.account === a.key),
            (x) => x.sum,
          ),
        { hint: a.hint, ref: { kind: 'account', id: a.key } },
      );
    for (const x of flow)
      if (x.account === null || !this.keys.has(x.account))
        add('noacc', ledgerGroupName(book, x.group, t), x.title, x.sum, {
          hint: formatDateRu(x.date),
          row: x,
        });

    /* Обслуживание: всё начисленное по этот месяц минус всё полученное. На сегодня — по месяцам, как в «Долгах» */
    const fees = new Map<string, Tyiyn>();
    const feeAdd = (id: string, sum: Tyiyn) => fees.set(id, (fees.get(id) ?? 0) + sum);
    for (const c of book.contractors)
      for (const f of c.fees) if (f.month <= month) feeAdd(c.id, f.charge);
    for (const p of book.feePays) if (p.date <= end) feeAdd(p.contractorId, -p.sum);
    const today = now
      ? firmDebts(book, t).filter((x) => x.kind === 'fee' || x.kind === 'fee_adv')
      : [];
    for (const [id, left] of fees) {
      const who = book.contractorNames.get(id) ?? '—';
      const ref: StateRef = { kind: 'contractor', id, tab: 'fee' };
      const own = today.filter((x) => x.whoKey === `c:${id}`);
      if (own.length && sumOf(own, (x) => (x.side === 'in' ? x.sum : -x.sum)) === left)
        for (const x of own)
          add(x.kind as 'fee' | 'fee_adv', who, cap(x.note), x.sum, {
            due: x.due,
            late: x.late,
            ref,
          });
      else
        add(
          left > 0 ? 'fee' : 'fee_adv',
          who,
          t(left > 0 ? 'mar.bal.fee' : 'mar.bal.fee_adv'),
          Math.abs(left),
          { ref },
        );
    }
    for (const s of book.services) {
      const left = (s.date <= end ? s.amount : 0) - paidOf(s.pays.filter((p) => p.date <= end));
      add(
        left > 0 ? 'svc' : 'fee_adv',
        book.contractorNames.get(s.contractorId) ?? '—',
        s.name,
        Math.abs(left),
        {
          due: left > 0 ? s.date : null,
          ref: { kind: 'contractor', id: s.contractorId, tab: 'fee' },
        },
      );
    }

    /* Поставщики: счёт появляется с месяца расхода; переплата — аванс; неразложенный остаток — будущие месяцы */
    const none = t('mar.debt.no_supplier');
    const advances = new Map<string | null, Tyiyn>();
    for (const e of book.expenses) {
      const pays = e.pays.filter((p) => p.date <= end);
      const paid = sumOf(pays, (p) => p.sum);
      const has = e.old || e.month <= month || e.date <= end;
      const sum = has ? e.sum : 0;
      const category = categoryName(book, e.categoryId, t);
      const supplier = supplierName(book, e.supplierId);
      const ref: StateRef = { kind: 'expense', id: e.id };
      add('sup', category, supplier || none, Math.max(0, sum - paid), {
        hint: e.old
          ? t('mar.bal.old_debt')
          : joinParts(t('mar.for_month', { month: monthLabel(e.month) }), e.note),
        due: e.due ?? `${e.month}-01`,
        ref,
      });
      advances.set(
        e.supplierId,
        (advances.get(e.supplierId) ?? 0) +
          Math.max(0, paid - sum) -
          sumOf(
            pays.filter((p) => p.advance),
            (p) => p.sum,
          ),
      );
      if (!has || e.old) continue;
      const months = Math.max(1, e.spread);
      let used = 0;
      for (let i = 0, m = e.month; i < months && m <= month; i++, m = addMonths(m, 1))
        used += expenseIn(e, m);
      add('fut', category, joinParts(supplier, e.note) || category, e.sum - used, {
        hint: t('mar.bal.fut_hint', {
          amount: formatSomWithUnit(e.sum),
          months,
          month: monthLabel(e.month),
        }),
        ref,
      });
    }
    for (const [id, sum] of advances)
      add('sup_adv', supplierName(book, id) || none, t('mar.bal.sup_adv'), sum, {
        ref: id ? { kind: 'supplier', id } : null,
      });

    this.payRecords(month, end, add);

    /* Бонусы: накоплено по журналу на этот день */
    const bonus = new Map<string, Tyiyn>();
    for (const b of book.bonusLog)
      if (b.date <= end) bonus.set(b.employeeId, (bonus.get(b.employeeId) ?? 0) + b.sum);
    const owed = [...bonus].filter(([, sum]) => sum > 0);
    const note = t('mar.bal.bonus');
    if (book.payView)
      for (const [id, sum] of owed)
        add('bonus', book.people.get(id) ?? '—', note, sum, { ref: { kind: 'bonus', id } });
    else
      add(
        'bonus',
        t('mar.debt.staff'),
        note,
        sumOf(owed, ([, sum]) => sum),
      );

    /* Займы: вернули больше, чем записано, — значит, часть взяли ещё до начала учёта */
    const loans = book.moves
      .filter((v) => v.kind === 'loan+' || v.kind === 'loan-')
      .map((v) => ({ date: v.date, sum: v.kind === 'loan+' ? v.sum : -v.sum }))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    let run = 0;
    let low = 0;
    for (const v of loans) {
      run += v.sum;
      low = Math.min(low, run);
    }
    add(
      'loan',
      t('mar.state.loan'),
      t(low < 0 ? 'mar.bal.loan_before' : 'mar.bal.loan'),
      sumOf(
        loans.filter((v) => v.date <= end),
        (v) => v.sum,
      ) - low,
      { ref: { kind: 'loans' } },
    );
    return out;
  }

  /** Зарплата, взносы и налог: утверждённое минус выданное и уплаченное. */
  private payRecords(
    month: YearMonth,
    end: IsoDate,
    add: (
      key: StateKey,
      sub: string,
      title: string,
      sum: Tyiyn,
      o?: { hint?: string; due?: IsoDate | null; ref?: StateRef | null },
    ) => void,
  ): void {
    const { book, t } = this;
    const { nets, outs, held, taxes, taxPayments, sheets } = book.payroll;
    const rows = new Map<
      string,
      { id: string; month: YearMonth; net: Tyiyn; got: Tyiyn; ok: boolean }
    >();
    const of = (id: string, m: YearMonth) => {
      const key = `${id}|${m}`;
      const x = rows.get(key) ?? { id, month: m, net: 0, got: 0, ok: false };
      rows.set(key, x);
      return x;
    };
    for (const n of nets)
      if (n.month <= month) {
        const x = of(n.personId, n.month);
        x.net += n.net;
        x.ok = true;
      }
    for (const o of outs) if (o.date <= end) of(o.personId, o.month).got += o.sum;
    for (const h of held)
      if (h.month <= month) {
        of(h.personId, h.month).got += h.sum;
        of(h.personId, h.fromMonth).got -= h.sum;
      }
    const payDue = (m: YearMonth) => dayInMonth(addMonths(m, 1), book.payDay);
    // Без «Видеть зарплату всех» — одной суммой за месяц, без имён.
    const sums = new Map<string, { key: StateKey; month: YearMonth; sum: Tyiyn }>();
    for (const x of rows.values()) {
      const left = x.net - x.got;
      if (!left) continue;
      const key: StateKey = left > 0 ? 'pay' : x.ok ? 'pay_over' : 'stadv';
      if (book.payView) {
        add(key, monthTitle(x.month), book.people.get(x.id) ?? '—', Math.abs(left), {
          hint:
            key === 'stadv' ? t('mar.bal.stadv') : t('mar.bal.pay', { month: monthLabel(x.month) }),
          due: key === 'pay' ? payDue(x.month) : null,
          ref:
            key === 'pay_over'
              ? { kind: 'over', id: x.id, month: x.month }
              : sheets.has(x.month)
                ? { kind: 'sheet', month: x.month }
                : { kind: 'person', id: x.id },
        });
        continue;
      }
      const id = `${key}|${x.month}`;
      const s = sums.get(id) ?? { key, month: x.month, sum: 0 };
      s.sum += Math.abs(left);
      sums.set(id, s);
    }
    for (const s of sums.values())
      add(s.key, monthTitle(s.month), t('mar.debt.staff'), s.sum, {
        due: s.key === 'pay' ? payDue(s.month) : null,
      });

    const tax = new Map<string, Tyiyn>();
    for (const x of taxes)
      if (x.month <= month) {
        tax.set(`soc|${x.month}`, x.soc);
        tax.set(`tax|${x.month}`, x.tax);
      }
    for (const p of taxPayments)
      if (p.date <= end)
        tax.set(`${p.kind}|${p.month}`, (tax.get(`${p.kind}|${p.month}`) ?? 0) - p.sum);
    const now = month === monthOf(book.today);
    for (const [id, left] of tax) {
      const [kind, m] = id.split('|') as ['soc' | 'tax', YearMonth];
      const due = book.payTax.find((x) => x.kind === kind && x.month === m);
      const open = due && due.left > 0 ? due : null;
      // Подоходный налог возникает в день выплаты: остальное — после выдачи зарплаты.
      const wait = now && left > 0 ? left - (open?.left ?? 0) : 0;
      add(
        left > 0 ? 'paytax' : 'tax_over',
        monthTitle(m),
        t(kind === 'soc' ? 'mar.bal.soc' : 'mar.bal.tax'),
        Math.abs(left),
        {
          hint:
            wait > 0
              ? t('mar.bal.tax_wait', { amount: formatSomWithUnit(wait) })
              : t('mar.for_month', { month: monthLabel(m) }),
          due: left > 0 && open ? open.due : null,
          ref:
            left > 0 && open
              ? { kind: 'paytax', tax: kind, month: m, left: open.left }
              : left < 0 && due && due.left < 0
                ? { kind: 'taxover', tax: kind, month: m, sum: due.sum, paid: due.sum - due.left }
                : null,
        },
      );
    }
  }

  private profit(month: YearMonth): Tyiyn {
    const known = this.profits.get(month);
    if (known !== undefined) return known;
    const { net } = firmProfit(this.book, month, this.t);
    this.profits.set(month, net);
    return net;
  }

  /** Сколько было у фирмы и сколько бонусов не выдано накануне начала учёта. */
  private opening() {
    if (!this.start) {
      const rows = this.records(this.before);
      this.start = {
        capital: sumOf(rows, (x) => sideOf(x.key) * x.sum),
        bonus: sumBy(rows, 'bonus'),
      };
    }
    return this.start;
  }

  /** Баланс на конец месяца (прототип `maBs`). */
  at(month: YearMonth): FirmBalance {
    const known = this.cache.get(month);
    if (known) return known;
    const { book } = this;
    const records = this.records(month);
    const has = STATE_HAS.map((key) => ({ key, sum: sumBy(records, key) }));
    const owe = STATE_OWE.map((key) => ({ key, sum: sumBy(records, key) }));
    const start = this.opening();
    const own = (kind: 'own+' | 'own-') =>
      sumOf(
        book.moves.filter((v) => v.kind === kind && v.date <= lastDayOf(month)),
        (v) => v.sum,
      );
    let was = 0;
    for (let m = monthOf(book.since); m < month; m = addMonths(m, 1)) was += this.profit(m);
    const lines: Record<CapitalKey, Tyiyn> = {
      cap0: start.capital,
      'own+': own('own+'),
      'own-': -own('own-') + 0,
      was,
      net: this.profit(month),
      bon: start.bonus - sumBy(records, 'bonus'),
    };
    const capital = CAPITAL_LINES.map((key) => ({ key, sum: lines[key] }));
    const total = (rows: readonly { sum: Tyiyn }[]) => sumOf(rows, (x) => x.sum);
    const hasTotal = total(has);
    const oweTotal = total(owe);
    const capitalTotal = total(capital);
    const out: FirmBalance = {
      month,
      records,
      has,
      owe,
      capital,
      hasTotal,
      oweTotal,
      capitalTotal,
      diff: hasTotal - oweTotal - capitalTotal,
    };
    this.cache.set(month, out);
    return out;
  }
}

/** Счёт внутри «Денег»: сколько было на начало последнего месяца с операциями и за что пришло и ушло. */
export interface AccountMonth {
  month: YearMonth;
  start: Tyiyn;
  /** Перевод между своими счетами — отдельно «пришло» и «ушло». */
  rows: { group: string; dir: 'in' | 'out'; sum: Tyiyn; count: number }[];
}

export function accountMonth(
  book: Pick<FirmBook, 'ledger' | 'today'>,
  a: Pick<BalanceAccount, 'key' | 'opening'>,
): AccountMonth {
  const own = book.ledger.filter((x) => x.account === a.key);
  const last = own.reduce((d, x) => (x.date > d ? x.date : d), '');
  const month = monthOf(last || book.today);
  const before = addDays(`${month}-01`, -1);
  const rows = new Map<string, AccountMonth['rows'][number]>();
  for (const x of own) {
    if (monthOf(x.date) !== month) continue;
    const key = x.group === 'tr' ? `tr${x.sum > 0 ? '+' : '-'}` : x.group;
    const r = rows.get(key) ?? { group: x.group, dir: 'in', sum: 0, count: 0 };
    r.sum += x.sum;
    r.count += 1;
    rows.set(key, r);
  }
  return {
    month,
    start:
      a.opening +
      sumOf(
        own.filter((x) => x.date <= before),
        (x) => x.sum,
      ),
    rows: [...rows.values()]
      .map((r) => ({ ...r, dir: r.sum > 0 ? ('in' as const) : ('out' as const) }))
      .sort((x, y) => y.sum - x.sum),
  };
}
