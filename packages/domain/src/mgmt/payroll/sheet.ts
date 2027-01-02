import type { IsoDate } from '../../common/dates';
import type { Tyiyn } from '../../common/money';
import { addMonths, type YearMonth } from '../../common/months';
import { nextWorkingDay, type ProductionCalendar } from '../../platform-dicts/calendar';
import type { PayOutKind, PaySheetStatus, PayTaxKind, PayWithholdingReason } from '../constants';
import { payLastDay } from './days';
import { PAY_TAX_DUE_DAY, PAY_WITHHOLD_MONTHS, PAY_WITHHOLD_SHARE, payRound } from './rates';
import type { PayKind, PayRow } from './types';

/* Документ начисления, выплаты, остатки, налог и взносы (ТЗ П8, П9; прототип mgmt-core.js «Ведомость»). */

/** Состояние документа в списке и шапке: с исправлением и выплатами. */
export const PAY_SHEET_STAGES = ['none', 'draft', 'fixing', 'approved', 'partial', 'paid'] as const;
export type PaySheetStage = (typeof PAY_SHEET_STAGES)[number];

type Money = Pick<PayRow, 'personId' | 'net'>;

export interface PaySheetFact<R extends Money = Money> {
  month: YearMonth;
  status: PaySheetStatus;
  rows: readonly R[];
}

/** Выплата одному человеку. */
export interface PayOutFact {
  personId: string;
  month: YearMonth;
  kind: PayOutKind;
  date: IsoDate;
  sum: Tyiyn;
}

/** «Удержать» лишне выданное (правило Т6): за какой месяц выдано лишнее и из какого удержано. */
export interface PayWithholdFact {
  personId: string;
  /** Месяц, за который выдано лишнее. */
  fromMonth: YearMonth;
  /** Месяц, из зарплаты которого удержано. */
  month: YearMonth;
  sum: Tyiyn;
}

/** Остатки по документам и выплатам: один раз раскладывает выплаты по людям и месяцам. */
export class PayBalances<R extends Money = Money> {
  private readonly sheets: Map<YearMonth, PaySheetFact<R>>;
  private readonly got = new Map<string, Tyiyn>();
  private readonly held = new Map<string, Tyiyn>();
  private readonly outs: readonly PayOutFact[];

  constructor(
    sheets: readonly PaySheetFact<R>[],
    outs: readonly PayOutFact[],
    withheld: readonly PayWithholdFact[] = [],
  ) {
    this.sheets = new Map(sheets.map((s) => [s.month, s]));
    this.outs = outs;
    const add = (map: Map<string, Tyiyn>, key: string, sum: Tyiyn) =>
      map.set(key, (map.get(key) ?? 0) + sum);
    for (const o of outs)
      for (const k of [o.kind, 'all']) add(this.got, `${o.personId}|${o.month}|${k}`, o.sum);
    for (const w of withheld) {
      add(this.held, `${w.personId}|${w.month}|in`, w.sum);
      add(this.held, `${w.personId}|${w.fromMonth}|from`, w.sum);
    }
  }

  /** Выдано человеку за месяц (прототип `maGot`). */
  paid(personId: string, month: YearMonth, kind: PayOutKind | 'all' = 'all'): Tyiyn {
    return this.got.get(`${personId}|${month}|${kind}`) ?? 0;
  }

  /** Удержано из зарплаты месяца за лишнее прошлых месяцев. */
  withheld(personId: string, month: YearMonth): Tyiyn {
    return this.held.get(`${personId}|${month}|in`) ?? 0;
  }

  /** Сколько месяца закрыто: выдано и удержано из него, без того, что из выданного уже вернули удержанием. */
  settled(personId: string, month: YearMonth): Tyiyn {
    return (
      this.paid(personId, month) +
      this.withheld(personId, month) -
      (this.held.get(`${personId}|${month}|from`) ?? 0)
    );
  }

  /** Осталось выплатить по строке (прототип `maLeft`). */
  left(row: Money, month: YearMonth): Tyiyn {
    return Math.max(0, row.net - this.settled(row.personId, month));
  }

  /** «Выдано лишнего» за месяц: только по утверждённому документу; само не вычитается (правило Т6). */
  excess(personId: string, month: YearMonth): Tyiyn {
    const s = this.sheets.get(month);
    if (s?.status !== 'ok') return 0;
    const net = s.rows.find((r) => r.personId === personId)?.net ?? 0;
    return Math.max(0, this.settled(personId, month) - net);
  }

  /** Все месяцы, где человеку выдано лишнее, от старых к новым. */
  excessMonths(personId: string): { month: YearMonth; sum: Tyiyn }[] {
    return [...this.sheets.keys()]
      .sort()
      .map((month) => ({ month, sum: this.excess(personId, month) }))
      .filter((x) => x.sum > 0);
  }

  /** «К выплате»: на руки без аванса этого месяца и удержанного. */
  due(row: Money, month: YearMonth): Tyiyn {
    return Math.max(
      0,
      row.net - this.paid(row.personId, month, 'adv') - this.withheld(row.personId, month),
    );
  }

  /** Осталось по всему документу; у черновика — 0. */
  sheetLeft(month: YearMonth): Tyiyn {
    const s = this.sheets.get(month);
    return s?.status === 'ok' ? s.rows.reduce((a, r) => a + this.left(r, month), 0) : 0;
  }

  /** Состояние документа словами шкалы (прототип `maSheetSt`). */
  stage(month: YearMonth, fixing: boolean): PaySheetStage {
    const s = this.sheets.get(month);
    if (!s) return 'none';
    if (fixing) return 'fixing';
    if (s.status !== 'ok') return 'draft';
    if (this.sheetLeft(month) <= 0) return 'paid';
    return this.outs.some((o) => o.month === month && o.kind === 'pay') ? 'partial' : 'approved';
  }

  /** Долг фирмы перед человеком на конец дня (прототип `maEmpBal`); минус — выдано больше. */
  balance(personId: string, day: IsoDate): Tyiyn {
    let sum = 0;
    for (const s of this.sheets.values())
      if (s.status === 'ok' && addMonths(s.month, 1) <= nextMonthOf(day))
        sum += s.rows.find((r) => r.personId === personId)?.net ?? 0;
    for (const o of this.outs) if (o.personId === personId && o.date <= day) sum -= o.sum;
    return sum;
  }
}

/** Месяц, с начала которого день `day` и всё до него уже прошли: конец месяца входит в свой месяц. */
const nextMonthOf = (day: IsoDate): YearMonth => {
  const next = new Date(`${day}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 7);
};

/** Отпечаток расчёта (прототип `maVer`): одобрение относится к показанным числам. */
export function payVersion(rows: readonly PayRow[], advance: (personId: string) => Tyiyn): string {
  const s = JSON.stringify(
    rows.map((r) => [r.personId, r.gross, r.soc, r.tax, r.net, r.firm, r.top, advance(r.personId)]),
  );
  // FNV-1a по двум половинам: 64 бита, чтобы разные документы не совпадали случайно.
  let a = 0x811c9dc5;
  let b = 0xcbf29ce4;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ (c + i), 0x01000193);
  }
  return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36);
}

export type PaySums = Record<'gross' | 'soc' | 'tax' | 'net' | 'firm' | 'top' | 'cost', Tyiyn>;

/** Итоги строк документа. */
export function payTotalsOf(rows: readonly Pick<PayRow, keyof PaySums>[]): PaySums {
  const t: PaySums = { gross: 0, soc: 0, tax: 0, net: 0, firm: 0, top: 0, cost: 0 };
  for (const r of rows) for (const k of Object.keys(t) as (keyof PaySums)[]) t[k] += r[k];
  return t;
}

/** Строка «Что изменится» исправления (прототип `maFixDiff`). */
export interface PayFixChange {
  personId: string;
  name: string;
  was: { gross: Tyiyn; net: Tyiyn };
  now: { gross: Tyiyn; net: Tyiyn };
  paid: Tyiyn;
  /** Больше нуля — доплатить, меньше — выдано лишнего (само не вычитается, правило Т6). */
  more: Tyiyn;
}

export function payFixChanges(
  current: readonly PayRow[],
  fix: readonly PayRow[],
  paid: (personId: string) => Tyiyn,
): PayFixChange[] {
  const none = { gross: 0, net: 0 };
  const names = new Map([...current, ...fix].map((r) => [r.personId, r.name]));
  return [...names]
    .map(([personId, name]) => {
      const a = current.find((r) => r.personId === personId) ?? none;
      const b = fix.find((r) => r.personId === personId) ?? none;
      const got = paid(personId);
      return {
        personId,
        name,
        was: { gross: a.gross, net: a.net },
        now: { gross: b.gross, net: b.net },
        paid: got,
        more: b.net - got,
      };
    })
    .filter((x) => x.was.gross !== x.now.gross || x.was.net !== x.now.net);
}

/** Взносы или налог месяца к уплате. */
export interface PayTaxDue {
  kind: PayTaxKind;
  month: YearMonth;
  sum: Tyiyn;
  /** Осталось уплатить; минус — уплачено лишнее. */
  left: Tyiyn;
  due: IsoDate;
}

/**
 * Налог и взносы с зарплаты (прототип `maPayTax`): взносы — после утверждения, налог — по доле выплаченного
 * (удержанное — тоже выплаченное); срок — 20-е число следующего месяца с переносом с выходного. У налога это
 * месяц выплаты: срок — по самой ранней выплате, налог с которой ещё не уплачен.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#У2-2
export function payTaxDue(
  sheets: readonly PaySheetFact<
    Pick<PayRow, 'personId' | 'net' | 'soc' | 'tax' | 'firm' | 'top'>
  >[],
  outs: readonly PayOutFact[],
  withheld: readonly PayWithholdFact[],
  payments: readonly { month: YearMonth; kind: PayTaxKind; sum: Tyiyn }[],
  calendar: ProductionCalendar,
): PayTaxDue[] {
  const out: PayTaxDue[] = [];
  const balances = new PayBalances(sheets, outs, withheld);
  const dueOf = (m: YearMonth) => nextWorkingDay(calendar, `${addMonths(m, 1)}-${PAY_TAX_DUE_DAY}`);
  for (const s of sheets) {
    if (s.status !== 'ok') continue;
    const done = (kind: PayTaxKind) =>
      payments.filter((p) => p.month === s.month && p.kind === kind).reduce((a, p) => a + p.sum, 0);
    const socDone = done('soc');
    const soc = s.rows.reduce((a, r) => a + r.soc + r.firm, 0);
    if (soc > 0 || socDone > 0)
      out.push({
        kind: 'soc',
        month: s.month,
        sum: soc,
        left: soc - socDone,
        due: dueOf(s.month),
      });
    // Налог к уплате после выплат до каждого месяца включительно — чтобы найти срок неуплаченной части.
    const taxDone = done('tax');
    const months = [
      ...new Set(outs.filter((o) => o.month === s.month).map((o) => o.date.slice(0, 7))),
    ].sort();
    const taxOf = (settled: (personId: string) => Tyiyn) =>
      payRound(
        s.rows.reduce(
          (a, r) =>
            a + (r.tax + r.top) * (r.net > 0 ? Math.min(1, settled(r.personId) / r.net) : 0),
          0,
        ),
      );
    const tax = taxOf((id) => balances.settled(id, s.month));
    const late = months.find(
      (m) =>
        taxOf((id) =>
          outs
            .filter((o) => o.month === s.month && o.personId === id && o.date.slice(0, 7) <= m)
            .reduce((x, o) => x + o.sum, 0),
        ) > taxDone,
    );
    if (tax > 0 || taxDone > 0)
      out.push({
        kind: 'tax',
        month: s.month,
        sum: tax,
        left: tax - taxDone,
        due: dueOf(late ?? months.at(-1) ?? s.month),
      });
  }
  return out;
}

/* ── «Удержать» лишне выданное (правило Т6) ── */

/** Сколько ещё можно удержать из месяца: до 20 % от «на руки», не больше остатка к выплате и лишнего. */
export const payWithholdMax = (x: {
  net: Tyiyn;
  withheld: Tyiyn;
  left: Tyiyn;
  excess: Tyiyn;
}): Tyiyn =>
  Math.max(0, Math.min(Math.floor(x.net * PAY_WITHHOLD_SHARE) - x.withheld, x.left, x.excess));

export function payWithholdProblem(x: {
  /** Счётная ошибка или неотработанный аванс: других оснований закон не даёт (ТК ст. 96). */
  reason: PayWithholdingReason;
  /** День ошибочной выплаты. */
  paidOn: IsoDate | null;
  /** «Сотрудник не оспаривает». */
  agreed: boolean;
  sum: Tyiyn;
  max: Tyiyn;
  today: IsoDate;
}):
  | 'pay_amount_required'
  | 'pay_withhold_over'
  | 'pay_date_required'
  | 'pay_date_future'
  | 'pay_withhold_late'
  | 'pay_withhold_disputed'
  | null {
  if (x.reason === 'error') {
    if (!x.paidOn) return 'pay_date_required';
    if (x.paidOn > x.today) return 'pay_date_future';
    if (x.today > sameDayLater(x.paidOn, PAY_WITHHOLD_MONTHS)) return 'pay_withhold_late';
    if (!x.agreed) return 'pay_withhold_disputed';
  }
  if (x.sum <= 0) return 'pay_amount_required';
  return x.sum > x.max ? 'pay_withhold_over' : null;
}

/** Тот же день через `n` месяцев; нет такого дня — последний день месяца. */
function sameDayLater(date: IsoDate, n: number): IsoDate {
  const month = addMonths(date.slice(0, 7), n);
  const last = payLastDay(month);
  const day = `${month}-${date.slice(8)}`;
  return day > last ? last : day;
}

/* ── Ведомость на выплату ── */

export const PAY_LIST_STATUSES = ['draft', 'partial', 'paid'] as const;
export type PayListStatus = (typeof PAY_LIST_STATUSES)[number];

export interface PayListRowFact {
  personId: string;
  sum: Tyiyn;
  off: boolean;
  paid: boolean;
}

/** Состояние ведомости (прототип `maVdSt`). */
export function payListStatus(
  rows: readonly Pick<PayListRowFact, 'off' | 'paid'>[],
): PayListStatus {
  if (!rows.some((r) => r.paid)) return 'draft';
  return rows.some((r) => !r.off && !r.paid) ? 'partial' : 'paid';
}

/** Аванс: доля оклада до целого сома (прототип `maAdvSum`). */
export const payAdvanceSum = (
  term: { rate: number; methods: { salary?: { v: Tyiyn } } } | null,
  percent: number,
): Tyiyn =>
  term?.methods.salary
    ? Math.round(
        Number(((term.methods.salary.v * (term.rate || 1) * percent) / 10_000).toPrecision(14)),
      ) * 100
    : 0;

/** Единственный получатель: по общей сумме его выплата видна без имён. */
export interface PaySolo {
  kind: 'pay' | 'st';
  name: string;
}

/**
 * Один ли получает зарплату и один ли — стажёрские (прототип v229 `maSolo`): в отчётах эти суммы видны отдельно и
 * без имён. `groups` — кто работает в текущем месяце и строки последнего документа; один человек не повторяется.
 */
export function paySolo(
  groups: readonly (readonly { personId: string; name: string; kind: PayKind }[])[],
): PaySolo[] {
  const found = new Map<string, PaySolo>();
  for (const group of groups)
    for (const kind of ['pay', 'st'] as const) {
      const got = group.filter((p) => (p.kind === 'st') === (kind === 'st'));
      const only = got.length === 1 ? got[0]! : null;
      if (only && !found.has(`${kind}:${only.personId}`))
        found.set(`${kind}:${only.personId}`, { kind, name: only.name });
    }
  return [...found.values()];
}
