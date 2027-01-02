import {
  bishkekDate,
  daysInMonth,
  isWorkingDay,
  payMethodsText,
  payNumber,
  payTimesheetRow,
  type IsoDate,
  type ListQuery,
  type ListSort,
  type PayKind,
  type PayTerm,
  type YearMonth,
} from '@buhuchet/domain';
import { ne, sql } from 'drizzle-orm';
import type { Tx } from '../../client';
import { dateOfMonth } from '../../contractors/service-periods';
import { bonusBalances } from '../../finance/bonuses';
import { contractors, orgSettings, reports } from '../../schema';
import { monthLock } from '../closing/month-lock';
import { PERSON_EXTRA_KEYS, personExtras, type ExtraKey } from '../extra-columns';
import { computedList, extraOf, type ComputedColumn } from '../money/computed-list';
import { monthOfDate, type PayBook, type PayOutInfo, type PaySheetInfo } from './book';
import { payAccounts, sheetOpen, type PayTexts } from './common';
import { sheetRowsNow } from './sheets';
import {
  listPaidOf,
  listStatusOf,
  listSumOf,
  payMonthText,
  payPeriod,
  payTurnOf,
  vacationLeftOf,
} from './views';

/*
 * Пять таблиц вкладки «Зарплата» (прототип mgmt-doc.js `maPayDocs`, mgmt-outs.js `maPayOuts`, mgmt-time.js
 * `maPayTime`, mgmt-card.js `maPayPpl`): одинаковая строка `{ id, cells, meta }`, столбцы — здесь, страницу,
 * фильтры, итоги и Excel делает общий механизм списков.
 */

export const PAY_GRIDS = ['docs', 'pls', 'outs', 'time', 'ppl'] as const;
export type PayGridKind = (typeof PAY_GRIDS)[number];

type Cells = Record<string, string | number | null>;
export interface PayGridRow {
  id: string;
  cells: Cells;
  /** Коды для экрана: состояние, месяц, действия. */
  meta: Record<string, string | number | boolean | null>;
  /** Значения столбцов для фильтра и сортировки, где они не подпись. */
  v: Cells;
  x: Record<string, string>;
}
type Column = ComputedColumn<PayGridRow>;

export interface PayGrid {
  rows: PayGridRow[];
  columns: readonly Column[];
  sort: ListSort;
  title: string;
  plates: Record<string, number>;
}

const total = <T>(list: readonly T[], f: (x: T) => number): number =>
  list.reduce((a, x) => a + f(x), 0);

type Value = string | number | null | undefined;
type Cell = Value | { v: Value; text: string };
const row = (id: string, values: Record<string, Cell>, meta: PayGridRow['meta']): PayGridRow => {
  const v: Cells = {};
  const x: Record<string, string> = {};
  for (const [k, c] of Object.entries(values)) {
    const shown = typeof c === 'object' && c !== null;
    v[k] = (shown ? c.v : c) ?? null;
    if (shown) x[k] = c.text;
  }
  return { id, v, x, meta, cells: {} };
};
const col = (
  key: string,
  type: Column['type'],
  options: { label?: string; text?: true; total?: true } = {},
): Column => ({
  key,
  type,
  label: options.label ?? `pay.c.${key}`,
  val: (r) => r.v[key],
  ...(options.text ? { text: (r: PayGridRow) => r.x[key] ?? String(r.v[key] ?? '') } : {}),
  ...(options.total ? { total: true } : {}),
});
const money = (key: string, label?: string) =>
  col(key, 'money', { total: true, ...(label ? { label } : {}) });
/** Месяц: сортируется и фильтруется как дата, на экране — «Октябрь 2026». */
const monthCell = (m: YearMonth): Cell => ({ v: dateOfMonth(m), text: payMonthText(m) });
const MONTH = col('month', 'date', { text: true });
const STATE = col('state', 'enum', { text: true });

const personColumns = (skip: readonly ExtraKey[] = []): Column[] =>
  PERSON_EXTRA_KEYS.filter((k) => !skip.includes(k)).map((k) =>
    col(k, k === 'e_role' || k === 'e_kind' ? 'enum' : 'text', { label: `mac.${k}` }),
  );

/* ── Документы начисления ── */

const DOCS: readonly Column[] = [
  col('title', 'text'),
  MONTH,
  STATE,
  col('people', 'int'),
  money('gross'),
  money('net'),
  money('left'),
  money('cost'),
  col('accrued', 'date'),
  col('approved', 'date'),
  money('soc'),
  money('tax'),
  money('firm'),
  money('top'),
  money('adv'),
  money('paid'),
  col('approver', 'enum'),
  col('interns', 'int'),
  col('names', 'text'),
];

const outsOf = (book: PayBook, month: YearMonth, kind: PayOutInfo['kind']) =>
  total(
    book.outs.filter((o) => o.month === month && o.kind === kind),
    (o) => o.sum,
  );
const shortName = (name: string) => name.split(' ').slice(0, 2).join(' ');

const sheetStage = (book: PayBook, s: PaySheetInfo | undefined, month: YearMonth) =>
  book.balances.stage(month, !!s?.fix);
const stageCell = (book: PayBook, month: YearMonth, t: PayTexts): Cell => {
  const code = sheetStage(book, book.sheet(month), month);
  return { v: code, text: t(`pay.stage.${code}`) };
};

async function docsGrid(tx: Tx, book: PayBook, t: PayTexts): Promise<PayGrid> {
  const lock = await monthLock(tx);
  const rows = book.sheets.map((s) => {
    const list = sheetRowsNow(s);
    const code = sheetStage(book, s, s.month);
    return row(
      s.id,
      {
        title: t('pay.doc.no', { n: String(s.no) }),
        month: monthCell(s.month),
        state: stageCell(book, s.month, t),
        people: list.length,
        gross: total(list, (r) => r.gross),
        net: total(list, (r) => r.net),
        left: book.balances.sheetLeft(s.month),
        cost: total(list, (r) => r.cost),
        accrued: s.accruedOn,
        approved: s.approvedAt ? bishkekDate(s.approvedAt) : null,
        soc: total(list, (r) => r.soc),
        tax: total(list, (r) => r.tax),
        firm: total(list, (r) => r.firm),
        top: total(list, (r) => r.top),
        adv: outsOf(book, s.month, 'adv'),
        paid: outsOf(book, s.month, 'pay'),
        approver: s.approvedBy ?? '',
        interns: list.filter((r) => r.kind === 'st').length,
        names: list.map((r) => shortName(r.name)).join(', '),
      },
      {
        month: s.month,
        state: code,
        open: sheetOpen(s),
        fixing: !!s.fix,
        shut: lock.shut('pay', s.month),
        hasOuts: book.outs.some((o) => o.month === s.month),
        version: s.version,
      },
    );
  });
  const open = book.sheets.filter(sheetOpen).length;
  return {
    rows,
    columns: DOCS,
    sort: { key: 'month', dir: 'desc' },
    title: 'pay.tab.docs',
    plates: {
      count: rows.length,
      gross: total(rows, (r) => Number(r.v.gross)),
      net: total(rows, (r) => Number(r.v.net)),
      left: total(rows, (r) => Number(r.v.left)),
      open,
    },
  };
}

/* ── Выплаты: по ведомостям и по сотрудникам ── */

const LISTS: readonly Column[] = [
  col('list', 'text'),
  col('date', 'date'),
  col('kind', 'enum', { text: true }),
  MONTH,
  STATE,
  col('people', 'int'),
  col('account', 'enum'),
  money('sum'),
  money('given'),
  money('rest'),
  col('doc', 'enum', { text: true }),
  col('names', 'text'),
];
const OUTS: readonly Column[] = [
  col('date', 'date'),
  col('who', 'text'),
  col('kind', 'enum', { text: true }),
  MONTH,
  col('account', 'enum'),
  money('sum'),
  col('inlist', 'text'),
  ...personColumns(),
  col('dleft', 'money'),
];

async function accountNames(tx: Tx, t: PayTexts) {
  const names = new Map((await payAccounts(tx, t)).map((a) => [a.key, a.label]));
  return (a: { kind: string; id: string | null; label: string }): string =>
    names.get(a.id ?? a.kind) ?? a.label;
}
const kindCell = (kind: PayOutInfo['kind'], t: PayTexts): Cell => ({
  v: kind,
  text: t(`pay.out.${kind}`),
});

function payoutPlates(book: PayBook): Record<string, number> {
  const unfinished = book.lists.filter((l) => listStatusOf(book, l) !== 'paid').length;
  return {
    left: total(book.sheets, (s) => book.balances.sheetLeft(s.month)),
    pay: total(
      book.outs.filter((o) => o.kind === 'pay'),
      (o) => o.sum,
    ),
    adv: total(
      book.outs.filter((o) => o.kind === 'adv'),
      (o) => o.sum,
    ),
    unfinished,
  };
}

async function listsGrid(tx: Tx, book: PayBook, t: PayTexts): Promise<PayGrid> {
  const account = await accountNames(tx, t);
  return {
    rows: book.lists.map((l) => {
      const status = listStatusOf(book, l);
      const sum = listSumOf(book, l);
      const given = listPaidOf(book, l);
      const inside = l.rows.filter(
        (r) => !r.off || book.outs.some((o) => o.listId === l.id && o.personId === r.personId),
      );
      return row(
        l.id,
        {
          list: t('pay.list.no', { n: String(l.no) }),
          date: l.paidOn,
          kind: kindCell(l.kind, t),
          month: monthCell(l.month),
          state: { v: status, text: t(`pay.stage.${status}`) },
          people: inside.length,
          account: account(l.account),
          sum,
          given,
          rest: Math.max(0, sum - given),
          doc: stageCell(book, l.month, t),
          names: inside.map((r) => book.person(r.personId)?.short ?? '').join(', '),
        },
        { month: l.month, kind: l.kind, state: status, version: l.version, hasOuts: given > 0 },
      );
    }),
    columns: LISTS,
    sort: { key: 'date', dir: 'desc' },
    title: 'pay.tab.pays',
    plates: payoutPlates(book),
  };
}

async function outsGrid(tx: Tx, book: PayBook, t: PayTexts): Promise<PayGrid> {
  const account = await accountNames(tx, t);
  const extras = await personExtras(
    tx,
    book.outs.map((o) => o.personId),
    book.today,
    t,
  );
  const no = new Map(book.lists.map((l) => [l.id, l.no]));
  return {
    rows: book.outs.map((o) => {
      const r = book.sheet(o.month)?.rows.find((x) => x.personId === o.personId);
      const n = o.listId ? no.get(o.listId) : undefined;
      return row(
        o.id,
        {
          date: o.date,
          who: book.person(o.personId)?.name ?? '',
          kind: kindCell(o.kind, t),
          month: monthCell(o.month),
          account: account(o.account),
          sum: o.sum,
          inlist: n ? `№ ${n}` : '',
          ...extras.get(o.personId),
          dleft: r ? book.balances.left(r, o.month) : 0,
        },
        { month: o.month, kind: o.kind, listId: o.listId },
      );
    }),
    columns: OUTS,
    sort: { key: 'date', dir: 'desc' },
    title: 'pay.tab.pays',
    plates: payoutPlates(book),
  };
}

/* ── Табель ── */

const TIME: readonly Column[] = [
  col('sheet', 'text'),
  MONTH,
  STATE,
  col('people', 'int'),
  col('days', 'int'),
  col('hours', 'int', { text: true }),
  col('vac', 'int'),
  col('sick', 'int'),
  col('free', 'int'),
  col('norm', 'int'),
  col('normh', 'int'),
  col('fix', 'int'),
  col('doc', 'enum', { text: true }),
  col('names', 'text'),
];

async function timeGrid(tx: Tx, book: PayBook, t: PayTexts): Promise<PayGrid> {
  const lock = await monthLock(tx);
  const rows = book.months.map((m) => {
    const people = book.inMonth(m);
    const sums = people.map((p) => payTimesheetRow(p, book.calendar, m));
    const s = book.sheet(m);
    const state = lock.shut('pay', m) ? 'closed' : s && !sheetOpen(s) ? 'approved' : 'open';
    const norm = Array.from({ length: daysInMonth(m) }, (_, i) =>
      isWorkingDay(book.calendar, `${m}-${String(i + 1).padStart(2, '0')}`),
    ).filter(Boolean).length;
    const hours = total(sums, (x) => x.hours);
    return row(
      m,
      {
        sheet: t('pay.time.no', { month: payMonthText(m).toLowerCase() }),
        month: monthCell(m),
        state: { v: state, text: t(`pay.time.${state}`) },
        people: people.length,
        days: total(sums, (x) => x.days),
        hours: { v: Math.round(hours), text: payNumber(hours) },
        vac: total(sums, (x) => x.absences.vac),
        sick: total(sums, (x) => x.absences.sick),
        free: total(sums, (x) => x.absences.free),
        norm,
        normh: norm * 8,
        fix: total(people, (p) => Object.keys(p.hours).filter((d) => monthOfDate(d) === m).length),
        doc: stageCell(book, m, t),
        names: people.map((p) => p.short).join(', '),
      },
      { month: m, state },
    );
  });
  const now = rows[0]?.v;
  return {
    rows,
    columns: TIME,
    sort: { key: 'month', dir: 'desc' },
    title: 'pay.tab.time',
    plates: {
      people: Number(now?.people ?? 0),
      days: Number(now?.days ?? 0),
      vac: Number(now?.vac ?? 0),
      sick: Number(now?.sick ?? 0),
    },
  };
}

/* ── Сотрудники ── */

const PEOPLE: readonly Column[] = [
  col('name', 'text'),
  money('b0'),
  money('gross'),
  money('held'),
  money('advance'),
  money('salary'),
  money('b1'),
  ...personColumns(),
  col('what', 'text'),
  col('vacleft', 'int', { text: true }),
  col('work', 'enum', { text: true }),
  col('cps', 'int'),
  col('reps', 'int'),
  col('sal', 'money'),
  col('rate', 'text'),
  col('ded', 'money'),
  col('bon', 'money'),
  col('lastp', 'date'),
  col('till', 'date'),
];

/** Сколько отчётов сдал каждый за дни с `from` по `to`: автор отметки, иначе ответственный. */
async function submittedBy(tx: Tx, from: IsoDate, to: IsoDate): Promise<Map<string, number>> {
  const [org] = await tx.select({ confirm: orgSettings.reportConfirm }).from(orgSettings);
  const at = org?.confirm ? reports.confirmedAt : reports.submittedAt;
  const day = sql`coalesce((${at} at time zone 'Asia/Bishkek')::date, ${org?.confirm ? sql`null::date` : reports.submittedOn})`;
  const rows = await tx
    .select({
      who: sql<
        string | null
      >`coalesce((select e.id from employees e where e.user_id = ${reports.submittedBy} limit 1), ${reports.responsibleEmployeeId})`,
      n: sql<number>`count(*)::int`,
    })
    .from(reports)
    .where(
      sql`${reports.status} = 'submitted' and not ${reports.superseded} and not ${reports.closedSubmit} and ${day} between ${from}::date and ${to}::date`,
    )
    .groupBy(sql`1`);
  return new Map(rows.flatMap((r) => (r.who ? [[r.who, r.n] as const] : [])));
}

async function peopleGrid(
  tx: Tx,
  book: PayBook,
  t: PayTexts,
  from: YearMonth,
  to: YearMonth,
): Promise<PayGrid> {
  const turns = new Map(book.people.map((p) => [p.id, payTurnOf(book, p.id, from, to)]));
  const shown = book.people.filter((p) => {
    const x = turns.get(p.id)!;
    return (
      p.terms.length > 0 ||
      p.active ||
      [x.before, x.gross, x.held, x.advance, x.salary, x.after].some(Boolean)
    );
  });
  const ids = shown.map((p) => p.id);
  const end: IsoDate = `${to}-${daysInMonth(to)}`;
  const [extras, balances, contractorRows, done] = await Promise.all([
    personExtras(tx, ids, book.today, t),
    bonusBalances(tx),
    tx
      .select({ id: contractors.responsibleEmployeeId, n: sql<number>`count(*)::int` })
      .from(contractors)
      .where(ne(contractors.serviceStatus, 'archived'))
      .groupBy(contractors.responsibleEmployeeId),
    submittedBy(tx, dateOfMonth(from), end),
  ]);
  const kept = new Map(contractorRows.map((x) => [x.id, x.n]));
  const rows = shown.map((p) => {
    const x = turns.get(p.id)!;
    const term: PayTerm | null = book.termNow(p);
    const work = p.dismissal ? 'fired' : term ? 'works' : 'empty';
    const left = term ? vacationLeftOf(book, p, book.today) : null;
    const last = book.outs
      .filter((o) => o.personId === p.id)
      .map((o) => o.date)
      .sort()
      .at(-1);
    return row(
      p.id,
      {
        name: p.name,
        b0: x.before,
        gross: x.gross,
        held: x.held,
        advance: x.advance,
        salary: x.salary,
        b1: x.after,
        ...extras.get(p.id),
        what: term ? payMethodsText(term.methods, t) : '',
        vacleft: {
          v: left === null ? null : Math.round(left),
          text: left === null ? '' : payNumber(left),
        },
        work: { v: work, text: t(`pay.work.${work}`) },
        cps: kept.get(p.id) ?? 0,
        reps: done.get(p.id) ?? 0,
        sal: term?.methods.salary?.v ?? 0,
        rate: term ? payNumber(term.rate || 1) : '',
        ded: term?.extraDeduction ?? 0,
        bon: p.login ? Math.max(0, balances.get(p.id)?.bal ?? 0) : 0,
        lastp: last ?? null,
        till: term?.trialUntil ?? null,
      },
      {
        login: p.login,
        work,
        kind: (term?.kind ?? null) as PayKind | null,
        terms: p.terms.length > 0,
      },
    );
  });
  const sum = (k: string) => total(rows, (r) => Number(r.v[k]));
  return {
    rows,
    columns: PEOPLE,
    sort: { key: 'name', dir: 'asc' },
    title: 'pay.tab.ppl',
    plates: {
      b0: sum('b0'),
      gross: sum('gross'),
      held: sum('held'),
      advance: sum('advance'),
      salary: sum('salary'),
      b1: sum('b1'),
    },
  };
}

export async function payGrid(
  tx: Tx,
  book: PayBook,
  kind: PayGridKind,
  t: PayTexts,
  period: { from: YearMonth; to: YearMonth },
) {
  const first = monthOfDate(book.start);
  const now = monthOfDate(book.today);
  const from = period.from < first ? first : period.from;
  const to = period.to > now ? now : period.to < from ? from : period.to;
  const grid =
    kind === 'docs'
      ? await docsGrid(tx, book, t)
      : kind === 'pls'
        ? await listsGrid(tx, book, t)
        : kind === 'outs'
          ? await outsGrid(tx, book, t)
          : kind === 'time'
            ? await timeGrid(tx, book, t)
            : await peopleGrid(tx, book, t, from, to);
  const list = computedList(grid.rows, grid.columns, grid.sort);
  return {
    title: grid.title,
    plates: grid.plates,
    /** Месяцы периода без утверждённого документа. */
    missing:
      kind === 'ppl' ? payPeriod(book, from, to).filter((m) => book.sheet(m)?.status !== 'ok') : [],
    list,
    page: async (query: ListQuery) => {
      const page = await list.page(tx, query);
      return {
        ...page,
        rows: page.rows.map((r) => ({ id: r.id, cells: extraOf(r, grid.columns), meta: r.meta })),
      };
    },
  };
}
