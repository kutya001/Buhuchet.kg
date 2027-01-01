import { diffDays, type IsoDate } from '../../common/dates';
import type { Tyiyn } from '../../common/money';
import { addMonths, monthLabel, monthOf, type YearMonth } from '../../common/months';
import { projectLeft } from '../../projects/projects';
import type { Translate } from '../../l10n/texts';
import { expenseLeft, paidOf, sumOf, supplierAdvance, supplierName, type FirmBook } from './book';
import { categoryName, payTaxName } from './plan';
import { dayInMonth } from './schedule';

/*
 * «Долги»: кто кому должен, за что и как давно (доработки 01.01.2027, И5; прототип v229
 * modules/mgmt-main.js — `maDebts`, `MA_AGE`, `renderMaDebt`). Деньги клиентов на налоги сюда не входят.
 */

export const DEBT_KINDS = [
  'fee',
  'svc',
  'proj',
  'sup_adv',
  'tax_over',
  'pay_over',
  'sup',
  'pay',
  'paytax',
  'bonus',
  'fee_adv',
  'loan',
] as const;
export type DebtKind = (typeof DEBT_KINDS)[number];

/** Что открыть по нажатию. */
export type DebtRef =
  | { kind: 'contractor'; id: string; tab: 'fee' | 'projects' }
  | { kind: 'expense'; id: string }
  | { kind: 'supplier'; id: string }
  | { kind: 'sheet'; month: YearMonth }
  | { kind: 'paytax'; tax: 'soc' | 'tax'; month: YearMonth; left: Tyiyn }
  /** «Уплачено больше, чем начислено»: начислено после исправления и уплачено. */
  | { kind: 'taxover'; tax: 'soc' | 'tax'; month: YearMonth; sum: Tyiyn; paid: Tyiyn }
  | { kind: 'over'; id: string; month: YearMonth }
  | { kind: 'bonus'; id: string }
  | { kind: 'loans' };

export interface DebtRow {
  /** in — должны вам, out — должны вы. */
  side: 'in' | 'out';
  kind: DebtKind;
  /** Кто: ключ для группировки и имя. */
  whoKey: string;
  who: string;
  /** За что именно: месяц, услуга, статья. */
  note: string;
  due: IsoDate | null;
  sum: Tyiyn;
  /** Дней просрочки. */
  late: number;
  ref: DebtRef | null;
}

export function firmDebts(book: FirmBook, t: Translate): DebtRow[] {
  const out: DebtRow[] = [];
  const add = (x: Omit<DebtRow, 'late'>) => {
    if (x.sum > 0) out.push({ ...x, late: x.due ? Math.max(0, diffDays(book.today, x.due)) : 0 });
  };
  const person = (id: string) => book.contractorNames.get(id) ?? '—';
  const cur = monthOf(book.today);
  const all = { whoKey: 'staff', who: t('mar.debt.staff') };

  for (const c of book.contractors) {
    const who = { whoKey: `c:${c.id}`, who: c.name };
    const ref: DebtRef = { kind: 'contractor', id: c.id, tab: 'fee' };
    for (const f of c.fees)
      if (f.month <= cur)
        add({
          side: 'in',
          kind: 'fee',
          ...who,
          note: t('mar.for_month', { month: monthLabel(f.month) }),
          due: f.soonDue ?? f.due,
          sum: f.charge - f.got,
          ref,
        });
    add({
      side: 'out',
      kind: 'fee_adv',
      ...who,
      note: t('mar.debt.fee_adv_note'),
      due: null,
      sum: c.advance,
      ref,
    });
  }

  for (const s of book.services)
    add({
      side: 'in',
      kind: 'svc',
      whoKey: `c:${s.contractorId}`,
      who: person(s.contractorId),
      note: s.name,
      due: s.date,
      sum: s.amount - paidOf(s.pays),
      ref: { kind: 'contractor', id: s.contractorId, tab: 'fee' },
    });

  // Остаток стоимости проекта виден как долг, но в доход попадёт, когда деньги придут.
  for (const p of book.projects)
    if (p.plan && !p.cancelled)
      add({
        side: 'in',
        kind: 'proj',
        whoKey: `c:${p.contractorId}`,
        who: person(p.contractorId),
        note: p.name,
        due: p.endsOn,
        sum: projectLeft(p.plan, paidOf(p.pays)),
        ref: { kind: 'contractor', id: p.contractorId, tab: 'projects' },
      });

  for (const e of book.expenses)
    add({
      side: 'out',
      kind: 'sup',
      whoKey: `s:${e.supplierId ?? ''}`,
      who: supplierName(book, e.supplierId) || t('mar.debt.no_supplier'),
      note: t('mar.debt.expense_note', {
        category: categoryName(book, e.categoryId, t),
        month: e.old ? t('mar.debt.before_start') : monthLabel(e.month),
      }),
      due: e.due ?? `${e.month}-01`,
      sum: expenseLeft(e),
      ref: { kind: 'expense', id: e.id },
    });

  for (const s of book.suppliers)
    add({
      side: 'in',
      kind: 'sup_adv',
      whoKey: `s:${s.id}`,
      who: s.name,
      note: t('mar.debt.sup_adv_note'),
      due: null,
      sum: supplierAdvance(book, s.id),
      ref: { kind: 'supplier', id: s.id },
    });

  const approved = book.pay.filter((p) => p.approved);
  for (const p of approved) {
    const note = t('mar.for_month', { month: monthLabel(p.month) });
    const due = dayInMonth(addMonths(p.month, 1), book.payDay);
    const ref: DebtRef = { kind: 'sheet', month: p.month };
    if (book.payView && p.rows)
      for (const r of p.rows)
        add({
          side: 'out',
          kind: 'pay',
          whoKey: `e:${r.id}`,
          who: r.name,
          note,
          due,
          sum: r.left,
          ref,
        });
    else add({ side: 'out', kind: 'pay', ...all, note, due, sum: p.left, ref: null });
  }

  for (const x of book.payTax) {
    const who = {
      whoKey: x.kind,
      who: t(x.kind === 'soc' ? 'mar.debt.socfund' : 'mar.debt.tax_office'),
      note: payTaxName(t, x.kind, x.month),
    };
    const tax = { tax: x.kind, month: x.month };
    add({
      side: 'in',
      kind: 'tax_over',
      ...who,
      due: null,
      sum: -x.left,
      ref: { kind: 'taxover', ...tax, sum: x.sum, paid: x.sum - x.left },
    });
    add({
      side: 'out',
      kind: 'paytax',
      ...who,
      due: x.due,
      sum: x.left,
      ref: { kind: 'paytax', ...tax, left: x.left },
    });
  }

  // Выдано больше, чем вышло по закону: само из зарплаты не вычитается, удержать можно отдельным действием (Т6).
  for (const p of approved) {
    const note = t('mar.debt.pay_over_note', { month: monthLabel(p.month) });
    if (book.payView && p.rows)
      for (const r of p.rows)
        add({
          side: 'in',
          kind: 'pay_over',
          whoKey: `e:${r.id}`,
          who: r.name,
          note,
          due: null,
          sum: r.over,
          ref: { kind: 'over', id: r.id, month: p.month },
        });
    else add({ side: 'in', kind: 'pay_over', ...all, note, due: null, sum: p.over, ref: null });
  }

  const bonusNote = t('mar.debt.bonus_note');
  if (book.payView)
    for (const b of book.bonuses)
      add({
        side: 'out',
        kind: 'bonus',
        whoKey: `e:${b.employeeId}`,
        who: b.name,
        note: bonusNote,
        due: null,
        sum: b.balance,
        ref: { kind: 'bonus', id: b.employeeId },
      });
  else
    add({
      side: 'out',
      kind: 'bonus',
      ...all,
      note: bonusNote,
      due: null,
      sum: sumOf(book.bonuses, (b) => Math.max(0, b.balance)),
      ref: null,
    });

  add({
    side: 'out',
    kind: 'loan',
    whoKey: 'loan',
    who: t('mar.debt.k.loan'),
    note: t('mar.debt.loan_note'),
    due: null,
    sum: sumOf(book.moves, (v) => (v.kind === 'loan+' ? v.sum : v.kind === 'loan-' ? -v.sum : 0)),
    ref: { kind: 'loans' },
  });
  return out.sort((a, b) => b.sum - a.sum);
}

/** Анализ по срокам: срок не наступил, до 30 дней, 31–60, больше 60 (прототип `MA_AGE`). */
export const DEBT_AGES = ['a0', 'a1', 'a2', 'a3'] as const;
export type DebtAge = (typeof DEBT_AGES)[number];

export const debtAge = (late: number): DebtAge =>
  late <= 0 ? 'a0' : late <= 30 ? 'a1' : late <= 60 ? 'a2' : 'a3';

export interface DebtSide {
  sum: Tyiyn;
  overdue: Tyiyn;
  ages: Record<DebtAge, Tyiyn>;
  kinds: { kind: DebtKind; sum: Tyiyn }[];
}

/** Карточка «Должны вам» или «Должны вы» (прототип `renderMaDebt` → `side`). */
export function debtSide(rows: readonly DebtRow[], side: 'in' | 'out'): DebtSide {
  const own = rows.filter((x) => x.side === side);
  const ages: Record<DebtAge, Tyiyn> = { a0: 0, a1: 0, a2: 0, a3: 0 };
  const kinds = new Map<DebtKind, Tyiyn>();
  for (const x of own) {
    ages[debtAge(x.late)] += x.sum;
    kinds.set(x.kind, (kinds.get(x.kind) ?? 0) + x.sum);
  }
  return {
    sum: sumOf(own, (x) => x.sum),
    overdue: sumOf(
      own.filter((x) => x.late > 0),
      (x) => x.sum,
    ),
    ages,
    kinds: [...kinds].map(([kind, sum]) => ({ kind, sum })),
  };
}

/** Строка таблицы: один должник за одно основание, внутри — счета и месяцы. */
export interface DebtGroup {
  id: string;
  side: 'in' | 'out';
  kind: DebtKind;
  who: string;
  sum: Tyiyn;
  late: number;
  ages: Record<DebtAge, Tyiyn>;
  items: DebtRow[];
}

export function debtGroups(rows: readonly DebtRow[]): DebtGroup[] {
  const out = new Map<string, DebtGroup>();
  for (const x of rows) {
    const id = `${x.side}|${x.kind}|${x.whoKey}`;
    const g = out.get(id) ?? {
      id,
      side: x.side,
      kind: x.kind,
      who: x.who,
      sum: 0,
      late: 0,
      ages: { a0: 0, a1: 0, a2: 0, a3: 0 },
      items: [],
    };
    g.sum += x.sum;
    g.late = Math.max(g.late, x.late);
    g.ages[debtAge(x.late)] += x.sum;
    g.items.push(x);
    out.set(id, g);
  }
  return [...out.values()];
}
