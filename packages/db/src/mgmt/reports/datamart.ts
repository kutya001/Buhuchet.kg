import {
  addDays,
  addMonths,
  cashGroupIn,
  firmDebts,
  firmOpKind,
  firmOpRows,
  firmPlan,
  lastDayOf,
  monthOf,
  planPending,
  planStatus,
  planLastMonth,
  sumOf,
  type BookLedgerRow,
  type FirmBook,
  type IsoDate,
  type Translate,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import type { Tx } from '../../client';
import { ensureFirmBooks } from '../money/books';
import { ledger } from '../money/ledger';
import { firmMain } from '../money/views';
import { loadPayBook, payReportPeople, payTurnOf } from '../payroll';
import { loadFirmMoney } from './accounts';
import { loadFirmBook } from './book';
import { firmMainPlan } from './calendar';
import {
  contractorRowsOf,
  firmPlanReport,
  firmProfitReport,
  firmReportInfo,
  firmStateReport,
} from './reports';
import { listTexts } from './texts';

/*
 * Строки готовых шаблонов «Учёта» для «Витрины» (план «Учёта», п. 2.16). Роль «Витрины» таблиц фирмы и
 * зарплаты не читает и не будет: запрос такого шаблона — пустой образец столбцов, а суммы считают те же
 * функции, что и сам модуль, поэтому в «Витрине» они всегда те же. Кто просит без сотрудника организации
 * (Админка, токен, ссылка, проверка шаблонов), получает образец — ни одной строки.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#У4-3

/** Что видит сотрудник: решает вызывающий по его правам, здесь проверяется ещё раз. */
export interface MgmtDmView {
  /** «Видеть деньги и отчёты фирмы» (`maView`). */
  maView: boolean;
  /** «Видеть зарплату всех» (`payView`). */
  payView: boolean;
}

export interface MgmtDmOptions extends MgmtDmView {
  today: IsoDate;
  t: Translate;
  year: string;
  /** «01»–«12»; нет — весь год. */
  month?: string;
}

export type MgmtDmRow = Readonly<Record<string, string | number | null>>;

const within = (o: MgmtDmOptions, months: readonly YearMonth[]) =>
  months.filter((m) => m.startsWith(o.year) && (!o.month || m.slice(5) === o.month));
const periodOf = (o: MgmtDmOptions) => ({
  from: `${o.year}-${o.month ?? '01'}-01`,
  to: lastDayOf(`${o.year}-${o.month ?? '12'}`),
});
/** Приход и расход двумя столбцами: сумма со знаком. */
const split = (sum: Tyiyn) => ({ in: sum > 0 ? sum : 0, out: sum < 0 ? -sum : 0 });

/** «Учёт: главное»: четыре карточки «сейчас», месяцы года и остатки счетов. */
async function mainRows(tx: Tx, o: MgmtDmOptions): Promise<MgmtDmRow[]> {
  const first = `${o.year}-01`;
  const cur = monthOf(o.today);
  const back = (Number(cur.slice(0, 4)) - Number(o.year)) * 12 + Number(cur.slice(5));
  const main = await firmMain(tx, { ...o, t: listTexts(o.t), months: Math.max(1, back) });
  const plan = await firmMainPlan(tx, o);
  return [
    {
      money: main.money,
      wait: plan.wait,
      must: plan.must,
      clients: main.clients.org + main.clients.staff,
    },
    ...main.months
      .filter((m) => m.month >= first && m.month.startsWith(o.year))
      .map((m) => ({ month: m.month, in: m.income, out: m.expense })),
    ...main.accounts.map((a) => ({ account: a.name, balance: a.balance })),
  ];
}

/** «Операции фирмы»: строки вкладки «Операции»; перевод между своими счетами в суммы не входит. */
async function opsRows(tx: Tx, o: MgmtDmOptions): Promise<MgmtDmRow[]> {
  const texts = listTexts(o.t);
  const rows = firmOpRows(await ledger(tx, { ...o, ...periodOf(o), t: texts }));
  return rows.map((x) => {
    const kind = firmOpKind(x);
    const flow = kind === 'tr' ? { in: 0, out: 0 } : split(x.sum);
    return {
      date: x.date,
      kind: texts(`ma.op.${kind}`),
      item: x.groupName,
      title: x.title,
      who: x.party || null,
      account: x.otherAccountName ? `${x.accountName} → ${x.otherAccountName}` : x.accountName,
      ...flow,
      net: flow.in - flow.out,
    };
  });
}

/** «Зарплата: итоги»: по утверждённым документам, одной суммой на месяц, без имён. */
async function payTotalRows(tx: Tx, o: MgmtDmOptions): Promise<MgmtDmRow[]> {
  const book = await loadFirmBook(tx, { ...o, payView: false });
  const pay = new Map(book.pay.map((p) => [p.month, p]));
  return within(o, (await firmReportInfo(tx, o)).months)
    .sort()
    .map((month) => {
      const p = pay.get(month);
      const ok = p?.approved ? p : null;
      const gross = ok ? ok.gross + ok.internGross : 0;
      const firm = ok ? ok.firm + ok.top : 0;
      return {
        month,
        gross,
        held: ok ? ok.soc + ok.tax : 0,
        paid: sumOf(
          book.ledger.filter((x) => x.ref.kind === 'pay' && monthOf(x.date) === month),
          (x) => -x.sum,
        ),
        firm,
        cost: gross + firm,
      };
    });
}

/** «Зарплата по сотрудникам»: обороты человека за период, как в отчёте «Свод» вкладки «Зарплата». */
async function payPeopleRows(tx: Tx, o: MgmtDmOptions): Promise<MgmtDmRow[]> {
  const months = within(o, (await firmReportInfo(tx, o)).months).sort();
  const [from, to] = [months[0], months.at(-1)];
  if (!from || !to) return [];
  const book = await loadPayBook(tx, o.today);
  return payReportPeople(book)
    .map((p) => ({ name: p.name, x: payTurnOf(book, p.id, from, to) }))
    .filter(({ x }) => x.has || x.before || x.paid || x.after)
    .map(({ name, x }) => ({
      name,
      before: x.before,
      gross: x.gross,
      held: x.held,
      advance: x.advance,
      salary: x.salary,
      after: x.after,
    }));
}

/** Остаток денег на конец каждого дня: прошедшие — по операциям, дальше — с учётом ожидаемого. */
function dayBalances(
  o: MgmtDmOptions,
  book: FirmBook,
  money: { keys: ReadonlySet<string>; opening: Tyiyn; total: Tyiyn },
  waits: readonly { date: IsoDate; sum: Tyiyn }[],
): MgmtDmRow[] {
  const { from, to } = periodOf(o);
  const moved = book.ledger.filter((x) => x.account !== null && money.keys.has(x.account));
  // Накопленным итогом: дней до 365, а строк плана бывает десятки тысяч.
  const running = (rows: readonly { date: IsoDate; sum: Tyiyn }[]) => {
    const list = [...rows].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    let [i, acc] = [0, 0];
    return (day: IsoDate) => {
      for (; i < list.length && list[i]!.date <= day; i++) acc += list[i]!.sum;
      return acc;
    };
  };
  const [done, ahead] = [running(moved), running(waits)];
  const out: MgmtDmRow[] = [];
  for (let d = from > book.since ? from : book.since; d <= to; d = addDays(d, 1))
    out.push({
      date: d,
      balance: d < o.today ? money.opening + done(d) : money.total + ahead(d),
    });
  return out;
}

/** «Платежи по датам»: строки «Платёжного календаря» и остаток на конец каждого дня. */
async function paymentRows(tx: Tx, o: MgmtDmOptions): Promise<MgmtDmRow[]> {
  const { from, to } = periodOf(o);
  // Год приходит из запроса: дальше предела самого календаря план не строится.
  if (monthOf(to) > planLastMonth(o.today)) return [];
  const until = monthOf(to) > monthOf(o.today) ? monthOf(to) : monthOf(o.today);
  const book = await loadFirmBook(tx, { ...o, until });
  const money = await loadFirmMoney(tx, book, o.t);
  const plan = firmPlan(book, book.since, lastDayOf(until), o.t).filter((x) => !x.skipped);
  const waits = plan.map((x) => ({ date: x.date, sum: x.dir * x.left }));
  return [
    ...plan
      .filter((x) => x.date >= from && x.date <= to)
      .map((x) => {
        const side = x.dir > 0 ? 'in' : 'out';
        const late = planStatus(x, o.today) === 'overdue' && planPending(x) ? x.left : 0;
        return {
          date: x.date,
          title: x.title,
          kind: x.groupName,
          [side]: x.sum,
          [`${side}_left`]: x.left,
          [`${side}_late`]: late,
        };
      }),
    ...dayBalances(o, book, money, waits),
  ];
}

/** «Кто кому должен»: строки вкладки «Долги» на сегодня. */
async function debtRows(tx: Tx, o: MgmtDmOptions): Promise<MgmtDmRow[]> {
  const book = await loadFirmBook(tx, o);
  return firmDebts(book, o.t)
    .sort((a, b) => b.late - a.late || b.sum - a.sum)
    .map((x) => ({
      who: x.who,
      kind: o.t(`mar.debt.k.${x.kind}`),
      note: x.note,
      due: x.due,
      days: x.late,
      [x.side]: x.sum,
      [`${x.side}_late`]: x.late > 0 ? x.sum : 0,
    }));
}

/** «Прибыль»: строки отчёта по месяцам. */
async function profitRows(tx: Tx, o: MgmtDmOptions): Promise<MgmtDmRow[]> {
  const rep = await firmProfitReport(tx, o);
  const months = new Set(within(o, rep.months));
  return rep.months.flatMap((month, i) =>
    months.has(month)
      ? [
          ...rep.income.map((x) => ({
            month,
            income_item: x.name,
            in: x.values[i]!,
            net: x.values[i]!,
          })),
          ...rep.expenses.map((x) => ({
            month,
            item: x.name,
            out: x.values[i]!,
            net: -x.values[i]! + 0,
          })),
        ].filter((x) => x.net)
      : [],
  );
}

/** «Движение денег»: по счёту за весь период и по счетам каждого месяца; переводы — отдельным столбцом. */
async function cashRows(tx: Tx, o: MgmtDmOptions): Promise<MgmtDmRow[]> {
  const book = await loadFirmBook(tx, o);
  const money = await loadFirmMoney(tx, book, o.t);
  const months = within(o, (await firmReportInfo(tx, o)).months).sort();
  const [first, last] = [months[0], months.at(-1)];
  if (!first || !last) return [];
  const inn = new Set(
    [...new Set(book.ledger.map((x) => x.group))].filter((g) => cashGroupIn(book, g, money.keys)),
  );
  return money.accounts.flatMap((a) => {
    const own = book.ledger.filter((x) => x.account === a.key);
    const opening = a.sum - sumOf(own, (x) => x.sum);
    const at = (before: IsoDate) =>
      opening +
      sumOf(
        own.filter((x) => x.date < before),
        (x) => x.sum,
      );
    const after = (m: YearMonth) => at(`${addMonths(m, 1)}-01`);
    // Возврат по услуге уменьшает приход, как в отчёте: сторона — по виду строки, а не по знаку.
    const side = (m: YearMonth, test: (x: BookLedgerRow) => boolean, sign: 1 | -1) =>
      sign *
        sumOf(
          own.filter((x) => monthOf(x.date) === m && test(x)),
          (x) => x.sum,
        ) +
      0;
    return [
      { account: a.name, start: at(`${first}-01`), end: after(last) },
      ...months.map((m) => ({
        month: m,
        account: a.name,
        in: side(m, (x) => x.group !== 'tr' && inn.has(x.group), 1),
        out: side(m, (x) => x.group !== 'tr' && !inn.has(x.group), -1),
        moved: side(m, (x) => x.group === 'tr', 1),
        balance: after(m),
      })),
    ];
  });
}

/** «Что есть и что должны» на сегодня. */
async function stateRows(tx: Tx, o: MgmtDmOptions): Promise<MgmtDmRow[]> {
  const s = await firmStateReport(tx, o);
  return [
    ...s.has.map((x) => ({ item: o.t(`mar.state.${x.key}`), has: x.sum, net: x.sum })),
    ...s.owe.map((x) => ({ item: o.t(`mar.state.${x.key}`), owe: x.sum, net: -x.sum + 0 })),
  ].filter((x) => x.net);
}

/** «Прибыль по контрагентам»: расход и прибыль — только с «Видеть зарплату всех». */
async function contractorDmRows(tx: Tx, o: MgmtDmOptions): Promise<MgmtDmRow[]> {
  const rows = await contractorRowsOf(tx, o);
  return rows.map((x) => ({
    name: x.name,
    responsible: x.responsible || null,
    income: x.income,
    ...(o.payView ? { work: x.work, net: x.net, percent: x.percent } : {}),
  }));
}

/** «План расходов»: план и факт по статьям. */
async function budgetRows(tx: Tx, o: MgmtDmOptions): Promise<MgmtDmRow[]> {
  const rep = await firmPlanReport(tx, { ...o, canEdit: false });
  return rep.rows
    .filter((x) => x.plan || x.fact)
    .map((x) => ({
      item: x.name,
      plan: x.plan,
      fact: x.fact,
      left: Math.max(0, x.plan - x.fact),
      over: Math.max(0, x.fact - x.plan),
    }));
}

const ROWS: Readonly<
  Record<string, { pay?: true; rows: (tx: Tx, o: MgmtDmOptions) => Promise<MgmtDmRow[]> }>
> = {
  'ma-main': { rows: mainRows },
  'ma-operations': { rows: opsRows },
  'ma-payroll': { rows: payTotalRows },
  'ma-payroll-people': { pay: true, rows: payPeopleRows },
  'ma-payments': { rows: paymentRows },
  'ma-debts': { rows: debtRows },
  'ma-profit': { rows: profitRows },
  'ma-cash': { rows: cashRows },
  'ma-state': { rows: stateRows },
  'ma-contractors': { rows: contractorDmRows },
  'ma-budget': { rows: budgetRows },
};

/** Готовый шаблон «Учёта», строки которого считает модуль, а не запрос. */
export const isMgmtDmTemplate = (t: { code: string; module: string | null }): boolean =>
  t.module === 'ma' && Object.hasOwn(ROWS, t.code);

/** Столбцы, которых без «Видеть зарплату всех» у шаблона нет совсем: по ним видна зарплата человека. */
export const MGMT_DM_PAY_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  'ma-contractors': ['work', 'net', 'percent'],
};

/**
 * Строки шаблона «Учёта» в контексте организации сотрудника. Право проверяется и здесь: поимённая зарплата —
 * только с `payView`, остальное — только с `maView`; нет права — ни одной строки.
 */
export async function mgmtDmRows(tx: Tx, code: string, o: MgmtDmOptions): Promise<MgmtDmRow[]> {
  const entry = Object.hasOwn(ROWS, code) ? ROWS[code]! : null;
  if (!entry || !(entry.pay ? o.payView : o.maView)) return [];
  await ensureFirmBooks(tx, o.today);
  return entry.rows(tx, o);
}
