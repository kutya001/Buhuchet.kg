import {
  addPayAbsence,
  addPayPremium,
  approvePaySheet,
  assertMonthEditable,
  createPayList,
  createPaySheet,
  deletePayAbsence,
  deletePayPremium,
  loadPayBook,
  openPayroll,
  payAccounts,
  payListFill,
  payMonthRows,
  payPayList,
  recalcPaySheet,
  sheetPrint,
  sheetRefusal,
  sheetRowsNow,
  monthLock,
  type AiProposalLineInput,
  type PayBook,
  type PayPersonInfo,
  type PaySheetInfo,
  type Tx,
} from '@buhuchet/db';
import {
  formatDateRu,
  monthClosedText,
  monthLabel,
  OP_REASON_MAX,
  type IsoDate,
  type PayRow,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import { z } from 'zod';
import { apiFail } from '../../../../errors';
import { noticeSlips } from '../../../mgmt/payroll/notices';
import {
  inCallerContext,
  propose,
  type AiChatText,
  type AiKindContext,
  type AiProposalKind,
  type AiProposalExtra,
} from '../../proposals';
import { AiRefusal, AiToolError, defineAiTool, type Tr } from '../../tool';
import { monthArg } from '../find-contractor';
import { aiText, sameName } from '../propose-common';
import {
  accountArg,
  accountOf,
  actOpen,
  inBooks,
  maLink,
  som,
  somArg,
  tyiynOf,
  whyNot,
} from './common';

/*
 * Зарплата фирмы через ИИ (П14): «Рассчитай» считает черновик и показывает ведомость в чате, и только потом
 * появляется кнопка. Одобрение действует на ту ведомость, которую человек видел: изменилась — записи нет, в чате
 * её показывают заново (`seal`), на сайте просят посмотреть заново.
 */

const openPay = () => ({ k: 'nav', id: 'ma/pay' }) as const;
const SHEET_HEAD = ['person', 'gross', 'held', 'advance', 'to_pay'];
const sumOf = <T>(rows: readonly T[], of: (r: T) => number) => rows.reduce((a, r) => a + of(r), 0);

/** Суммы строки ведомости: удержано — с удержанием «лишнего» за этот месяц. */
const sheetSums = (book: PayBook, month: YearMonth, r: PayRow) => {
  const advance = book.balances.paid(r.personId, month, 'adv');
  const withheld = book.balances.withheld(r.personId, month);
  return {
    gross: r.gross,
    held: r.soc + r.tax + withheld,
    advance,
    toPay: Math.max(0, r.net - withheld - advance),
  };
};
const personName = (r: Pick<PayRow, 'kind' | 'name'>, t: Tr) =>
  r.kind === 'st' ? t('ai.ma.intern', { кто: r.name }) : r.name;

/** Ведомость таблицей с итогом и подсказкой «сколько стоит фирме» (прототип `maAiRows`, `maAiCost`). */
function sheetTable(book: PayBook, month: YearMonth, rows: readonly PayRow[], t: Tr) {
  const lines = rows.map((r) => ({ name: personName(r, t), ...sheetSums(book, month, r) }));
  const total = {
    name: t('ai.ma.row.total'),
    gross: sumOf(lines, (l) => l.gross),
    held: sumOf(lines, (l) => l.held),
    advance: sumOf(lines, (l) => l.advance),
    toPay: sumOf(lines, (l) => l.toPay),
  };
  const top = sumOf(rows, (r) => r.top);
  const noContract = rows.filter((r) => r.noContract).map((r) => r.name);
  return {
    head: SHEET_HEAD.map((k) => t(`ai.ma.col.${k}`)),
    rows: [...lines, total].map((l) => [
      l.name,
      som(l.gross),
      som(l.held),
      som(l.advance),
      som(l.toPay),
    ]),
    note: [
      t(top ? 'ai.ma.sheet_cost_top' : 'ai.ma.sheet_cost', {
        сумма: som(sumOf(rows, (r) => r.cost)),
        взносы: som(sumOf(rows, (r) => r.firm)),
        доплата: som(top),
      }),
      noContract.length ? t('ai.ma.sheet_no_contract', { кто: noContract.join(', ') }) : '',
    ]
      .filter(Boolean)
      .join(' '),
  };
}
/** Та же таблица строками: окну в чате таблицы не показать. */
const tableText = (x: { head: string[]; rows: string[][]; note: string }) =>
  [
    ...x.rows.map(
      (r) =>
        `${r[0]}: ${r
          .slice(1)
          .map((v, i) => `${x.head[i + 1]!.toLowerCase()} ${v}`)
          .join(', ')}`,
    ),
    '',
    x.note,
  ].join('\n');

/* ── Утвердить ведомость ── */

interface SheetData {
  month: YearMonth;
  print: string;
}
const sheetData = (l: { after: Record<string, unknown> }) => l.after as unknown as SheetData;

/** Черновик месяца и его сегодняшний расчёт; причина, по которой утвердить нельзя вовсе. */
async function draftOf(
  { tx, t }: Pick<AiKindContext, 'tx' | 't'>,
  book: PayBook,
  month: YearMonth,
): Promise<{ sheet: PaySheetInfo; rows: PayRow[]; print: string } | string> {
  const sheet = book.sheet(month);
  if (!sheet) return t('ai.ma.sheet_gone');
  if (sheet.fix) return t('ai.ma.sheet_fix', { месяц: monthLabel(month) });
  if (sheet.status === 'ok') return t('ai.ma.sheet_was_ok');
  const why = await monthWhy(tx, book, month, t);
  if (why) return why;
  const rows = await payMonthRows(tx, book, month, sheet.config);
  return { sheet, rows, print: sheetPrint(book, month, rows) };
}

async function monthWhy(tx: Tx, book: PayBook, month: YearMonth, t: Tr): Promise<string | null> {
  const code = await sheetRefusal(tx, book, month);
  if (!code) return null;
  return code === 'mgmt_month_closed'
    ? monthClosedText('pay', month)
    : t(`err.${code}`, { date: formatDateRu(book.start) });
}

const sheetCells = (month: YearMonth, rows: readonly PayRow[]) => [
  monthLabel(month),
  String(rows.length),
  som(sumOf(rows, (r) => r.net)),
];
const waitingLine = (p: { state: string; lines: readonly { state: string }[] }) =>
  p.state === 'wait' ? p.lines.findIndex((l) => l.state === 'wait') : -1;

export const paySheetKind: AiProposalKind = {
  code: 'ma_ok',
  who: 'staff',
  act: 'ma_ok',
  section: 'ma_p',
  bell: 'other',
  head: ['sheet', 'people', 'net'].map((k) => `ai.ma.col.${k}`),
  async check(ctx, lines) {
    const book = await loadPayBook(ctx.tx, ctx.today);
    const out = [];
    for (const l of lines) {
      const d = sheetData(l);
      const now = await draftOf(ctx, book, d.month);
      if (typeof now === 'string') out.push({ why: now });
      else if (now.print !== d.print && !ctx.chat && ctx.seal === undefined)
        out.push({ why: ctx.t('ai.ma.sheet_changed'), changed: true });
      else out.push({ why: null });
    }
    return out;
  },
  async apply(ctx, line) {
    const { deps, tx, caller, t, today } = ctx;
    const { month, print } = sheetData(line);
    const seen = ctx.seal ?? print;
    return inBooks(t, async () => {
      let now = await draftOf(ctx, await openPayroll(tx, { today }), month);
      if (typeof now === 'string') return apiFail(409, 'ai_sheet', now);
      if (now.print !== seen) return apiFail(409, 'ai_sheet', t('ai.ma.sheet_changed'));
      // Черновик на экране мог отстать от данных: сохраняется тот же расчёт, который показан.
      await recalcPaySheet(tx, { today }, now.sheet.id);
      now = await draftOf(ctx, await loadPayBook(tx, today), month);
      if (typeof now === 'string') return apiFail(409, 'ai_sheet', now);
      const notice = await approvePaySheet(tx, { today }, now.sheet.id, {
        version: now.sheet.version,
        print: seen,
      });
      await noticeSlips(
        tx,
        {
          today,
          t,
          subject: caller.access!.subject,
          book: () => loadPayBook(tx, today),
          deps,
          orgId: caller.orgId!,
        },
        notice,
      );
      return { resultId: now.sheet.id, cells: sheetCells(month, now.rows) };
    });
  },
  async chatText(ctx, line): Promise<AiChatText> {
    const { month } = sheetData(line);
    const book = await loadPayBook(ctx.tx, ctx.today);
    const now = await draftOf(ctx, book, month);
    return typeof now === 'string'
      ? { text: now }
      : { seal: now.print, text: tableText(sheetTable(book, month, now.rows, ctx.t)) };
  },
  async extra(ctx, p): Promise<AiProposalExtra> {
    const at = waitingLine(p);
    if (at < 0) return {};
    const { month } = sheetData(p.lines[at]!);
    const book = await loadPayBook(ctx.tx, ctx.today);
    const now = await draftOf(ctx, book, month);
    return typeof now === 'string' ? {} : { table: sheetTable(book, month, now.rows, ctx.t) };
  },
  open: openPay,
};

export const calculatePayrollTool = defineAiTool({
  name: 'calculate_payroll',
  who: 'staff',
  section: 'ma_p',
  act: 'ma_calc',
  title: 'ai.tool.calculate_payroll',
  description:
    'Рассчитать зарплату сотрудников фирмы за месяц: все числа считает платформа и сохраняет черновик ведомости. Ответ — ведомость таблицей: покажи человеку её целиком, с итогом, до одобрения. Утверждает ведомость только его кнопка. Без месяца — самый ранний незавершённый.',
  input: z.strictObject({ month: monthArg.optional() }),
  describe: (a, t) => (a.month ? monthLabel(a.month) : t('ai.args.ma_earliest')),
  async run(a, ctx) {
    const { deps, caller, t, today } = ctx;
    const done = await inCallerContext(
      deps,
      caller,
      async (tx) => {
        let book = await openPayroll(tx, { today });
        const month = a.month ?? (await workMonth(tx, book));
        const was = book.sheet(month);
        if (was?.fix) throw new AiRefusal(t('ai.ma.sheet_fix', { месяц: monthLabel(month) }));
        if (was?.status !== 'ok') {
          const why = await monthWhy(tx, book, month, t);
          if (why) throw new AiRefusal(why);
          const failed = await whyNot(t, () =>
            was ? recalcPaySheet(tx, { today }, was.id) : createPaySheet(tx, { today }, month),
          );
          if (failed) throw new AiRefusal(failed);
          book = await loadPayBook(tx, today);
        }
        const sheet = book.sheet(month)!;
        const rows = sheetRowsNow(sheet);
        return {
          month,
          ok: sheet.status === 'ok',
          id: sheet.id,
          rows,
          print: sheetPrint(book, month, rows),
          table: sheetTable(book, month, rows, t),
        };
      },
      { via: true },
    );
    const named = { месяц: monthLabel(done.month) };
    const { note, ...table } = done.table;
    const shown = (text: string) => ({ t: text, ...table, x: note });
    if (done.ok || !(await actOpen(deps, caller, 'ma_ok', t))) {
      return {
        answer: shown(t(done.ok ? 'ai.ma.sheet_ok' : 'ai.ma.sheet_site', named)),
        rows: done.rows.length,
        links: maLink(ctx, 'pay'),
        open: openPay(),
      };
    }
    const data: SheetData = { month: done.month, print: done.print };
    const made = await propose(ctx, paySheetKind, {
      title: t('ai.ma.title.sheet', named),
      lines: [
        {
          entity: 'pay_sheet',
          entityId: done.id,
          cells: sheetCells(done.month, done.rows),
          after: { ...data },
        },
      ],
    });
    // Ведомость видна в ответе целиком раньше, чем появится кнопка.
    const must = made.answer.x ? `\n${made.answer.x}` : '';
    return {
      ...made,
      answer: { ...shown(t('ai.ma.sheet_ask', named)), x: note + must },
      rows: done.rows.length,
    };
  },
});

/** Самый ранний месяц, который ещё не утверждён и не закрыт; все готовы — текущий. */
async function workMonth(tx: Tx, book: PayBook): Promise<YearMonth> {
  const lock = await monthLock(tx);
  const wait = [...book.months]
    .reverse()
    .find((m) => book.sheet(m)?.status !== 'ok' && !lock.shut('pay', m) && book.inMonth(m).length);
  return wait ?? book.months[0]!;
}

/* ── Отметить выплату ── */

interface PayoutData {
  month: YearMonth;
  account: string;
  accountName: string;
  date: IsoDate;
  items: { personId: string; amount: Tyiyn }[];
}
const payoutData = (l: { after: Record<string, unknown> }) => l.after as unknown as PayoutData;
const payoutPrint = (items: readonly { personId: string; amount: Tyiyn }[]) =>
  JSON.stringify(items.map((i) => [i.personId, i.amount]).sort());

async function payoutNow(
  ctx: AiKindContext,
  book: PayBook,
  d: PayoutData,
): Promise<PayoutData['items'] | string> {
  const { tx, t, today } = ctx;
  if (book.sheet(d.month)?.status !== 'ok')
    return t('ai.ma.out_wait', { месяц: monthLabel(d.month) });
  const items = payListFill(book, 'pay', d.month, 0).map(({ personId, amount }) => ({
    personId,
    amount,
  }));
  if (!items.length) return t('ai.ma.out_done', { месяц: monthLabel(d.month) });
  if (d.date > today) return t('err.pay_date_future');
  const date = d.date.slice(0, 7);
  return (await monthLock(tx)).shut('pay', date) ? monthClosedText('pay', date) : items;
}

function payoutTable(book: PayBook, d: PayoutData, items: PayoutData['items'], t: Tr) {
  return {
    head: [t('ai.ma.col.person'), t('ai.ma.col.to_pay')],
    rows: [
      ...items.map((i) => [book.person(i.personId)?.name ?? '—', som(i.amount)]),
      [t('ai.ma.row.total'), som(sumOf(items, (i) => i.amount))],
    ],
    note: t('ai.ma.out_note', { счёт: d.accountName, дата: formatDateRu(d.date) }),
  };
}
const payoutCells = (d: PayoutData, items: PayoutData['items'], t: Tr) => [
  monthLabel(d.month),
  t('ai.ma.out_people', { n: items.length }),
  som(sumOf(items, (i) => i.amount)),
  d.accountName,
  formatDateRu(d.date),
];

export const payoutKind: AiProposalKind = {
  code: 'ma_out',
  who: 'staff',
  act: 'ma_out',
  section: 'ma_p',
  bell: 'other',
  head: ['payout', 'whom', 'sum', 'account', 'date'].map((k) => `ai.ma.col.${k}`),
  async check(ctx, lines) {
    const book = await loadPayBook(ctx.tx, ctx.today);
    const out = [];
    for (const l of lines) {
      const d = payoutData(l);
      const now = await payoutNow(ctx, book, d);
      if (typeof now === 'string') out.push({ why: now });
      else if (payoutPrint(now) !== payoutPrint(d.items) && !ctx.chat && ctx.seal === undefined)
        out.push({ why: ctx.t('ai.ma.out_changed'), changed: true });
      else out.push({ why: null });
    }
    return out;
  },
  async apply(ctx, line) {
    const { tx, t, today } = ctx;
    const d = payoutData(line);
    return inBooks(t, async () => {
      const now = await payoutNow(ctx, await openPayroll(tx, { today }), d);
      if (typeof now === 'string') return apiFail(409, 'ai_payout', now);
      if (payoutPrint(now) !== (ctx.seal ?? payoutPrint(d.items)))
        return apiFail(409, 'ai_payout', t('ai.ma.out_changed'));
      const { id } = await createPayList(tx, { today }, t, { kind: 'pay', month: d.month });
      const { version } = (await loadPayBook(tx, today)).lists.find((l) => l.id === id)!;
      await payPayList(tx, { today }, t, id, {
        version,
        account: d.account,
        paidOn: d.date,
        rows: now,
        requestKey: line.id,
      });
      return { resultId: id, cells: payoutCells(d, now, t) };
    });
  },
  async chatText(ctx, line): Promise<AiChatText> {
    const d = payoutData(line);
    const book = await loadPayBook(ctx.tx, ctx.today);
    const now = await payoutNow(ctx, book, d);
    return typeof now === 'string'
      ? { text: now }
      : { seal: payoutPrint(now), text: tableText(payoutTable(book, d, now, ctx.t)) };
  },
  async extra(ctx, p): Promise<AiProposalExtra> {
    const at = waitingLine(p);
    if (at < 0) return {};
    const d = payoutData(p.lines[at]!);
    const book = await loadPayBook(ctx.tx, ctx.today);
    const now = await payoutNow(ctx, book, d);
    return typeof now === 'string' ? {} : { table: payoutTable(book, d, now, ctx.t) };
  },
  open: openPay,
};

export const proposePayoutTool = defineAiTool({
  name: 'propose_payout',
  who: 'staff',
  section: 'ma_p',
  act: 'ma_out',
  title: 'ai.tool.propose_payout',
  description:
    'Предложить отметку о выплате зарплаты по утверждённой ведомости: всем, кому осталось выплатить. Деньги не переводит: отмечают после перевода в банке. Ответ — кому и сколько: покажи человеку таблицу целиком. Без месяца — самый ранний с остатком.',
  input: z.strictObject({
    month: monthArg.optional(),
    account: accountArg.optional(),
    paid_on: z.iso.date().optional().describe('Дата выплаты, ГГГГ-ММ-ДД; без неё — сегодня'),
  }),
  describe: (a, t) => (a.month ? monthLabel(a.month) : t('ai.args.ma_earliest')),
  async run(a, ctx) {
    const { deps, caller, t, today } = ctx;
    const draft = await inCallerContext(deps, caller, async (tx) => {
      const book = await loadPayBook(tx, today);
      const month =
        a.month ??
        [...book.months]
          .reverse()
          .find((m) => book.sheet(m)?.status === 'ok' && payListFill(book, 'pay', m, 0).length);
      if (!month) throw new AiToolError(t('ai.ma.out_none'));
      const list = (await payAccounts(tx, t)).map((x) => ({ key: x.key, name: x.label }));
      const account = accountOf(list, a.account, t);
      if (typeof account === 'string') throw new AiToolError(account);
      const d: PayoutData = {
        month,
        account: account.key,
        accountName: account.name,
        date: a.paid_on ?? today,
        items: [],
      };
      const items = await payoutNow({ deps, tx, caller, t, today }, book, d);
      if (typeof items === 'string') throw new AiRefusal(items);
      return { d: { ...d, items }, table: payoutTable(book, d, items, t) };
    });
    const { d, table } = draft;
    const made = await propose(ctx, payoutKind, {
      title: t('ai.ma.title.out', { месяц: monthLabel(d.month) }),
      lines: [
        {
          entity: 'pay_list',
          entityId: null,
          cells: payoutCells(d, d.items, t),
          after: { ...d },
        },
      ],
    });
    const more = [table.note, made.answer.x].filter(Boolean).join('\n');
    return {
      ...made,
      answer: { t: made.answer.t, head: table.head, rows: table.rows, x: more },
      rows: d.items.length,
    };
  },
});

/* ── Премия и отсутствие ── */

const personArg = aiText(200).min(1).describe('Сотрудник: ФИО или фамилия, как на платформе');

/** Сотрудник по имени: полное или краткое ФИО, одно слово — если подходит одному. */
function findPerson(book: PayBook, name: string, t: Tr): PayPersonInfo {
  const all = book.people.filter((p) => p.terms.length);
  const same = all.filter((p) => sameName(p.name, name) || sameName(p.short, name));
  const word = (s: string) => s.toLowerCase().replaceAll('ё', 'е').split(/\s+/);
  const found = same.length
    ? same
    : all.filter((p) => word(name).every((w) => word(p.name).includes(w)));
  if (found.length === 1) return found[0]!;
  throw new AiToolError(
    t(found.length ? 'ai.ma.many_people' : 'ai.ma.no_person', {
      кто: name,
      список: (found.length ? found : all).map((p) => p.name).join(', '),
    }),
  );
}

/** Можно ли менять зарплату этого месяца: он открыт, ведомость не утверждена. */
function openMonthWhy(tx: Tx, book: PayBook, month: YearMonth, t: Tr): Promise<string | null> {
  return whyNot(t, () => assertMonthEditable(tx, book, month));
}
const undoCells = (_l: unknown, t: Tr): [string, string] => [
  t('ai.ma.undo_now'),
  t('ai.ma.undo_back'),
];
const undoBook = ({ tx, today }: AiKindContext) => loadPayBook(tx, today);

interface PremiumData {
  personId: string;
  month: YearMonth;
  amount: Tyiyn;
  reason: string;
}
const premiumData = (l: { after: Record<string, unknown> }) => l.after as unknown as PremiumData;
const premiumState = (book: PayBook, id: string | null) => {
  const x = book.people.flatMap((p) => p.premiums).find((y) => y.id === id);
  return x ? { sum: x.sum, month: x.month, until: x.until ?? null, monthly: x.monthly } : null;
};

export const premiumKind: AiProposalKind = {
  code: 'ma_prem',
  who: 'staff',
  act: 'ma_prem',
  section: 'ma_p',
  bell: 'other',
  head: ['person', 'how_much', 'month', 'reason'].map((k) => `ai.ma.col.${k}`),
  async check({ tx, t, today }, lines) {
    const book = await loadPayBook(tx, today);
    const out = [];
    for (const l of lines) out.push({ why: await openMonthWhy(tx, book, premiumData(l).month, t) });
    return out;
  },
  async apply(ctx, line) {
    const { tx, t, today } = ctx;
    const { id } = await inBooks(t, () =>
      addPayPremium(
        tx,
        { today },
        {
          ...premiumData(line),
          kind: 'premium',
          way: '+',
          everyMonth: false,
          requestKey: line.id,
        },
      ),
    );
    return { resultId: id, undo: { from: {}, to: premiumState(await undoBook(ctx), id)! } };
  },
  hints: ({ t }) => Promise.resolve([t('ai.ma.prem_hint')]),
  undo: {
    now: async (ctx, lines) => {
      const book = await undoBook(ctx);
      return lines.map((l) => premiumState(book, l.resultId));
    },
    revert: ({ tx, t, today }, line) =>
      inBooks(t, () => deletePayPremium(tx, { today }, line.resultId!, t('ai.ma.undo'))),
    cells: undoCells,
  },
  open: openPay,
};

export const proposePremiumTool = defineAiTool({
  name: 'propose_premium',
  who: 'staff',
  section: 'ma_p',
  act: 'ma_prem',
  title: 'ai.tool.propose_premium',
  description:
    'Предложить разовую премию сотруднику фирмы: сумма, за какой месяц и за что. Причина обязательна — спроси её. Сотрудник одобрит сам, потом ведомость месяца рассчитывают заново.',
  input: z.strictObject({
    person: personArg,
    amount: somArg('Премия'),
    reason: aiText(OP_REASON_MAX).min(1).describe('За что премия'),
    month: monthArg.optional().describe('За какой месяц, ГГГГ-ММ; без него — незавершённый месяц'),
  }),
  describe: (a) => `${a.person}, ${som(tyiynOf(a.amount))}`,
  async run(a, ctx) {
    const { deps, caller, t, today } = ctx;
    const line = await inCallerContext(deps, caller, async (tx): Promise<AiProposalLineInput> => {
      const book = await loadPayBook(tx, today);
      const p = findPerson(book, a.person, t);
      const month = a.month ?? (await workMonth(tx, book));
      const why = await openMonthWhy(tx, book, month, t);
      if (why) throw new AiRefusal(why);
      if (!book.inMonth(month).some((x) => x.id === p.id))
        throw new AiRefusal(t('err.pay_term_missing'));
      const data: PremiumData = {
        personId: p.id,
        month,
        amount: tyiynOf(a.amount),
        reason: a.reason,
      };
      return {
        entity: 'pay_terms',
        entityId: null,
        cells: [p.name, som(data.amount), monthLabel(month), a.reason],
        after: { ...data },
      };
    });
    return propose(ctx, premiumKind, {
      title: t('ai.ma.title.prem', { кто: line.cells[0]!, сумма: line.cells[1]! }),
      lines: [line],
    });
  },
});

interface AbsenceData {
  personId: string;
  kind: 'vac' | 'sick' | 'free';
  from: IsoDate;
  to: IsoDate;
  amount: Tyiyn | null;
}
const absenceData = (l: { after: Record<string, unknown> }) => l.after as unknown as AbsenceData;
const absenceState = (book: PayBook, id: string | null) => {
  const a = book.people.flatMap((p) => p.absences).find((x) => x.id === id);
  return a ? { kind: a.kind, from: a.from, to: a.to, sum: a.sum ?? null } : null;
};
async function absenceWhy(tx: Tx, book: PayBook, d: AbsenceData, t: Tr): Promise<string | null> {
  const p = book.person(d.personId);
  if (!p) return t('err.pay_person_unknown');
  if (p.absences.some((a) => a.from <= d.to && a.to >= d.from)) return t('err.pay_absence_overlap');
  return (
    (await openMonthWhy(tx, book, d.from.slice(0, 7), t)) ??
    (await openMonthWhy(tx, book, d.to.slice(0, 7), t))
  );
}

export const absenceKind: AiProposalKind = {
  code: 'ma_abs',
  who: 'staff',
  act: 'ma_prem',
  section: 'ma_p',
  bell: 'other',
  head: ['person', 'absence', 'dates', 'sick'].map((k) => `ai.ma.col.${k}`),
  async check({ tx, t, today }, lines) {
    const book = await loadPayBook(tx, today);
    const out = [];
    for (const l of lines) out.push({ why: await absenceWhy(tx, book, absenceData(l), t) });
    return out;
  },
  async apply(ctx, line) {
    const { tx, t, today } = ctx;
    const { id } = await inBooks(t, () => addPayAbsence(tx, { today }, absenceData(line)));
    return { resultId: id, undo: { from: {}, to: absenceState(await undoBook(ctx), id)! } };
  },
  hints: ({ t }) => Promise.resolve([t('ai.ma.abs_hint')]),
  undo: {
    now: async (ctx, lines) => {
      const book = await undoBook(ctx);
      return lines.map((l) => absenceState(book, l.resultId));
    },
    revert: ({ tx, t, today }, line) =>
      inBooks(t, () => deletePayAbsence(tx, { today }, line.resultId!, t('ai.ma.undo'))),
    cells: undoCells,
  },
  open: openPay,
};

const ABSENCE = { vacation: 'vac', sick: 'sick', unpaid: 'free' } as const;

export const proposeAbsenceTool = defineAiTool({
  name: 'propose_absence',
  who: 'staff',
  section: 'ma_p',
  act: 'ma_prem',
  title: 'ai.tool.propose_absence',
  description:
    'Предложить отпуск, больничный или дни без содержания сотрудника фирмы. Отпускные платформа считает сама; сумму больничного называет бухгалтер — спроси её, можно 0. Сотрудник одобрит сам.',
  input: z
    .strictObject({
      person: personArg,
      kind: z.enum(['vacation', 'sick', 'unpaid']),
      from: z.iso.date().describe('Первый день, ГГГГ-ММ-ДД'),
      to: z.iso.date().describe('Последний день, ГГГГ-ММ-ДД'),
      sick_amount: somArg('Сумма больничного', 0).optional(),
    })
    .refine((v) => v.to >= v.from, 'Конец раньше начала')
    .refine((v) => (v.kind === 'sick') === (v.sick_amount !== undefined), {
      message: 'Сумма больничного нужна у больничного и только у него',
      path: ['sick_amount'],
    }),
  describe: (a) => `${a.person}, ${formatDateRu(a.from)}–${formatDateRu(a.to)}`,
  async run(a, ctx) {
    const { deps, caller, t, today } = ctx;
    const kind = ABSENCE[a.kind];
    const line = await inCallerContext(deps, caller, async (tx): Promise<AiProposalLineInput> => {
      const book = await loadPayBook(tx, today);
      const p = findPerson(book, a.person, t);
      const data: AbsenceData = {
        personId: p.id,
        kind,
        from: a.from,
        to: a.to,
        amount: a.sick_amount === undefined ? null : tyiynOf(a.sick_amount),
      };
      const why = await absenceWhy(tx, book, data, t);
      if (why) throw new AiRefusal(why);
      return {
        entity: 'pay_terms',
        entityId: null,
        cells: [
          p.name,
          t(`ai.ma.abs.${kind}`),
          `${formatDateRu(a.from)}–${formatDateRu(a.to)}`,
          data.amount === null ? '—' : som(data.amount),
        ],
        after: { ...data },
      };
    });
    return propose(ctx, absenceKind, {
      title: t('ai.ma.title.abs', { что: line.cells[1]!, кто: line.cells[0]! }),
      lines: [line],
    });
  },
});
