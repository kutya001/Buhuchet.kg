import { diffDays, type IsoDate } from '../../common/dates';
import type { Tyiyn } from '../../common/money';
import { addMonths, type YearMonth } from '../../common/months';
import { isWorkingDay, type ProductionCalendar } from '../../platform-dicts/calendar';
import {
  payAbsenceDays,
  payDayHours,
  payDays,
  payEmployedOn,
  payInMonth,
  payTermAt,
} from './days';
import {
  PAY_AVG_DAYS,
  PAY_AVG_MONTHS,
  PAY_VACATION_DAYS,
  payFree,
  payGrossUp,
  payHold,
  payRound,
  type PayRates,
} from './rates';
import { PAY_METHODS, type PayMethod, type PaySheetConfig } from '../constants';
import type {
  PayAvgSource,
  PayPerson,
  PayReportItem,
  PayRow,
  PayRowLine,
  PayTerm,
} from './types';

/* Расчёт месяца (ТЗ П5–П8; прототип mgmt-core.js `maCalc`, `maBuild`). */

/** Запись журнала ответственных: с этой даты за контрагента отвечает `personId`; `was` — кто был до неё. */
export interface PayRespEntry {
  from: IsoDate;
  personId: string | null;
  was: string | null;
}

/** Ответственный за контрагента: нынешний и журнал. */
export interface PayResponsible {
  current: string | null;
  log: readonly PayRespEntry[];
}

/** Кто отвечал за контрагента в этот день (прототип `maRespAt`): до первой записи — прежний или нынешний. */
export function payResponsibleAt(r: PayResponsible, day: IsoDate): string | null {
  if (!r.log.length) return r.current;
  let first = r.log[0]!;
  let found: PayRespEntry | null = null;
  for (const x of r.log) {
    if (x.from < first.from) first = x;
    if (x.from <= day && (!found || x.from >= found.from)) found = x;
  }
  return found ? found.personId : (first.was ?? r.current);
}

/** Всё, от чего зависит расчёт месяца; загружает сервер. */
export interface PayFacts {
  month: YearMonth;
  /** «Вести учёт с». */
  start: IsoDate;
  calendar: ProductionCalendar;
  rates: PayRates;
  people: readonly PayPerson[];
  config: PaySheetConfig;
  /** Ответственные по контрагентам. */
  responsible: ReadonlyMap<string, PayResponsible>;
  /** Контрагенты, которых обслуживали в этом месяце: без паузы и «Месяца без обслуживания». */
  served: readonly string[];
  /** Оплаты за обслуживание этого месяца; `amount` у возврата — положительная. */
  feePayments: readonly {
    contractorId: string;
    date: IsoDate;
    amount: Tyiyn;
    back: boolean;
  }[];
  /** Отчёты, сданные (при подтверждении — подтверждённые) в этом месяце, кроме заменённых уточнёнными. */
  reports: readonly { id: string; type: string; personId: string | null; doneOn: IsoDate }[];
  /** Своя сумма за вид отчёта. */
  reportSums: Readonly<Record<string, Tyiyn>>;
  /** Отчёты, оплаченные в утверждённых документах прошлых месяцев и не возвращённые. */
  paidReports: readonly {
    reportId: string;
    personId: string;
    value: Tyiyn;
    /** Отчёт и сейчас «Сдан». */
    stillDone: boolean;
  }[];
}

/** Сумма оклада на полной ставке по условиям. */
const fullSalary = (t: PayTerm): Tyiyn => t.methods.salary?.v ?? 0;

/**
 * Средний заработок в день (прототип `maAvgDay`): начислено за 3 прошлых месяца / 3 / 29,6; нет трёх
 * утверждённых месяцев — введённый вручную, иначе оклад.
 */
export function payAvgDay(
  p: Pick<PayPerson, 'terms' | 'approvedGross' | 'avgManual'>,
  month: YearMonth,
): { perDay: Tyiyn; avg: PayAvgSource } {
  const past = Array.from(
    { length: PAY_AVG_MONTHS },
    (_, i) => p.approvedGross[addMonths(month, -i - 1)],
  );
  if (past.every((x) => x !== undefined)) {
    const total = past.reduce<number>((a, x) => a + (x ?? 0), 0);
    return {
      perDay: payRound(total / PAY_AVG_MONTHS / PAY_AVG_DAYS),
      avg: { src: 'months', total },
    };
  }
  if (p.avgManual > 0)
    return {
      perDay: payRound(p.avgManual / PAY_AVG_DAYS),
      avg: { src: 'manual', avg: p.avgManual },
    };
  const t = payTermAt(p.terms, month);
  return {
    perDay: payRound((t ? fullSalary(t) * (t.rate || 1) : 0) / PAY_AVG_DAYS),
    avg: { src: 'salary' },
  };
}

/** Остаток отпуска на дату (прототип `maVacLeft`); null — отпускные не считаются. */
export function payVacationLeft(
  p: Pick<PayPerson, 'terms' | 'absences'>,
  opening: number,
  start: IsoDate,
  till: IsoDate,
): number | null {
  const first = [...p.terms].sort((a, b) => (a.from < b.from ? -1 : 1))[0];
  const now = payTermAt(p.terms, till.slice(0, 7)) ?? first;
  if (!first || !now || payFree(now.kind)) return null;
  const from = first.hired > start ? first.hired : start;
  const days = Math.max(0, diffDays(till, from) + 1);
  const used = p.absences
    .filter((a) => a.kind === 'vac')
    .reduce((s, a) => s + diffDays(a.to, a.from) + 1, 0);
  return Math.max(0, Math.round(opening + (days * PAY_VACATION_DAYS) / 365 - used));
}

const hundredths = (n: number): number => payRound(n * 100) / 100;

/** Расчёт одного человека; его условия в месяце обязаны быть (`payInMonth`). */
export function payRow(f: PayFacts, p: PayPerson): PayRow {
  const { month } = f;
  const t = payTermAt(p.terms, month);
  if (!t) throw new RangeError(`Нет условий оплаты на ${month}`);
  const lines: PayRowLine[] = [];
  let reports: PayReportItem[] = [];
  const skip = new Set<PayMethod>(f.config.met?.[p.id] ?? []);
  const days = payDays(month);
  const workdays = days.filter((d) => isWorkingDay(f.calendar, d));
  const absences = p.absences.filter((a) => payAbsenceDays(a, month).length > 0);
  const away = new Set(absences.flatMap((a) => payAbsenceDays(a, month)));
  const employed = (d: IsoDate) => payEmployedOn(t, p.dismissal, d);
  const on = <K extends keyof PayTerm['methods']>(k: K) => (skip.has(k) ? undefined : t.methods[k]);

  const part = (d: IsoDate) => {
    const own = p.hours[d];
    return own === undefined ? 1 : Math.min(1, own / payDayHours(t));
  };
  const worked = hundredths(
    workdays.filter((d) => employed(d) && !away.has(d)).reduce((a, d) => a + part(d), 0),
  );

  const salary = on('salary');
  if (salary) {
    const base = salary.net
      ? payGrossUp(salary.v, t.kind, f.rates, t.extraDeduction)
      : salary.v;
    lines.push({
      k: 'salary',
      sum: workdays.length
        ? payRound((base * (t.rate || 1) * worked) / workdays.length)
        : 0,
      base,
      net: salary.net ? salary.v : null,
      rate: t.rate || 1,
      worked,
      workdays: workdays.length,
      intern: t.kind === 'st',
    });
  }

  const fee = on('fee');
  if (fee) {
    const mine = f.feePayments.filter((x) => {
      const r = f.responsible.get(x.contractorId);
      return x.date >= f.start && !!r && payResponsibleAt(r, x.date) === p.id;
    });
    const base = mine.reduce((a, x) => a + (x.back ? -x.amount : x.amount), 0);
    lines.push({
      k: 'fee',
      sum: payRound((Math.max(0, base) * fee.v) / 100),
      percent: fee.v,
      base,
      count: mine.length,
    });
  }

  const cp = on('cp');
  if (cp) {
    let count = 0;
    let part = 0;
    for (const id of f.served) {
      const r = f.responsible.get(id);
      if (!r) continue;
      const n = days.filter((d) => employed(d) && payResponsibleAt(r, d) === p.id).length;
      if (!n) continue;
      count++;
      part += n / days.length;
    }
    lines.push({ k: 'cp', sum: payRound(cp.v * part), each: cp.v, count, part: hundredths(part) });
  }

  const rep = on('rep');
  if (rep) {
    const had = new Set(f.paidReports.map((x) => x.reportId));
    const mine = f.reports.filter(
      (r) => r.personId === p.id && r.doneOn >= f.start && !had.has(r.id),
    );
    const value = (type: string) => f.reportSums[type] ?? rep.v;
    reports = mine.map((r) => ({ reportId: r.id, value: value(r.type), back: false }));
    lines.push({
      k: 'rep',
      sum: reports.reduce((a, r) => a + r.value, 0),
      each: rep.v,
      count: mine.length,
      mixed: reports.some((r) => r.value !== rep.v),
    });
    const back = f.paidReports.filter((x) => x.personId === p.id && !x.stillDone);
    if (back.length) {
      reports.push(...back.map((x) => ({ reportId: x.reportId, value: -x.value, back: true })));
      lines.push({
        k: 'repBack',
        sum: -back.reduce((a, x) => a + x.value, 0),
        count: back.length,
      });
    }
  }

  for (const x of p.premiums)
    if (x.correction && x.month === month)
      lines.push({ k: 'corr', sum: x.sum, reason: x.reason });
  const premiums = skip.has('prem') ? [] : p.premiums.filter((x) => payPremiumIn(x, month));
  for (const x of premiums) lines.push({ k: 'prem', sum: x.sum, reason: x.reason });
  const premium = premiums.reduce((a, x) => a + x.sum, 0);
  if (premium < 0) lines.push({ k: 'premFloor', sum: -premium });

  if (!payFree(t.kind)) {
    for (const a of absences)
      if (a.kind === 'vac') {
        const n = payAbsenceDays(a, month).length;
        const v = payAvgDay(p, a.from.slice(0, 7));
        lines.push({ k: 'vac', sum: n * v.perDay, days: n, ...v });
      }
    for (const a of absences)
      if (a.kind === 'sick' && a.sum && a.from.slice(0, 7) === month)
        lines.push({ k: 'sick', sum: a.sum, from: a.from, to: a.to });
    const d = p.dismissal;
    if (d && d.date.slice(0, 7) === month && d.days > 0) {
      const v = payAvgDay(p, month);
      lines.push({ k: 'comp', sum: d.days * v.perDay, days: d.days, ...v });
    }
  }

  // Больничный — вне налога и взносов (правило Т5): корректировка «минус» его не уменьшает.
  const sick = lines.reduce((a, x) => a + (x.k === 'sick' ? x.sum : 0), 0);
  const gross = sick + Math.max(0, lines.reduce((a, x) => a + x.sum, 0) - sick);
  return {
    personId: p.id,
    name: p.name,
    kind: t.kind,
    post: t.post,
    lines,
    gross,
    sick,
    ...payHold(gross, t.kind, f.rates, {
      sick,
      extraDeduction: t.extraDeduction,
      rate: t.rate || 1,
      share: workdays.length ? worked / workdays.length : 1,
      contractDays: days.filter(employed).length,
      noAvg: t.noAvg,
      before: p.yearBefore,
    }),
    reports,
    extraDeduction: t.extraDeduction,
    noContract: t.kind === 'st' && !t.hasContract,
  };
}

/** Действует ли премия в месяце (корректировка — не премия). */
export const payPremiumIn = (
  x: PayPerson['premiums'][number],
  month: YearMonth,
): boolean =>
  !x.correction &&
  (x.month === month ||
    (x.monthly && x.month <= month && (x.until === null || month <= x.until)));

/** Все строки документа месяца (прототип `maBuild`). */
export const payBuild = (f: PayFacts): PayRow[] =>
  f.people
    .filter((p) => payInMonth(p, f.month) && !f.config.off?.includes(p.id))
    .map((p) => payRow(f, p));

/** Условия оплаты «за полный месяц» для карточки (прототип `maFull`): сданные отчёты не считаются. */
export function payFullMonth(
  t: Pick<PayTerm, 'kind' | 'rate' | 'extraDeduction' | 'methods' | 'noAvg'>,
  rates: PayRates,
  mine: { feeCharge: Tyiyn; contractors: number },
) {
  const m = t.methods;
  const salary = m.salary
    ? (m.salary.net ? payGrossUp(m.salary.v, t.kind, rates, t.extraDeduction) : m.salary.v) *
      (t.rate || 1)
    : 0;
  const gross = payRound(
    salary +
      (m.fee ? (mine.feeCharge * m.fee.v) / 100 : 0) +
      (m.cp ? m.cp.v * mine.contractors : 0),
  );
  return {
    gross,
    ...payHold(gross, t.kind, rates, {
      extraDeduction: t.extraDeduction,
      rate: t.rate || 1,
      noAvg: t.noAvg,
    }),
  };
}

/** Методы, которые есть у человека в документе: для окна «Настроить». */
export function payMethodsIn(p: PayPerson, month: YearMonth): PayMethod[] {
  const t = payTermAt(p.terms, month);
  return PAY_METHODS.filter((k) =>
    k === 'prem' ? p.premiums.some((x) => payPremiumIn(x, month)) : !!t?.methods[k],
  );
}


