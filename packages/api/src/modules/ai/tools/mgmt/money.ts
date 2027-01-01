import {
  checkFirmDate,
  createFirmExpense,
  createFirmMove,
  deleteFirmExpense,
  deleteFirmMove,
  ensureFirmBooks,
  firmAccounts,
  firmExpenseCard,
  firmExpenseFacts,
  firmFormData,
  firmMoveCard,
  monthLock,
  openExpenses,
  payFirmExpense,
  type AiProposalLineInput,
  type Tx,
} from '@buhuchet/db';
import {
  firmExpenseLeft,
  FIRM_NAME_MAX,
  FIRM_NOTE_MAX,
  formatDateRu,
  monthLabel,
  monthOf,
  RecordNotFoundError,
  type IsoDate,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import { z } from 'zod';
import { inCallerContext, propose, type AiKindContext, type AiProposalKind } from '../../proposals';
import { AiRefusal, AiToolError, defineAiTool, type Tr } from '../../tool';
import { monthArg } from '../find-contractor';
import { aiText } from '../propose-common';
import { accountArg, accountOf, inBooks, sameFirm, som, somArg, tyiynOf, whyNot } from './common';

/* Деньги фирмы через ИИ (П14): расход или счёт поставщика, оплата счёта, перевод и прочий доход. */

const openCal = () => ({ k: 'nav', id: 'ma/cal' }) as const;
const openOps = () => ({ k: 'nav', id: 'ma/ops' }) as const;
const note = aiText(FIRM_NOTE_MAX).default('');
const day = (what: string) => z.iso.date().describe(`${what}, ГГГГ-ММ-ДД`);

/** Дата денег: не позже сегодняшней, не раньше начала учёта, месяц открыт. */
async function dateWhy({ tx, t, today }: AiKindContext, date: IsoDate) {
  return whyNot(t, async () => {
    const { startsOn } = await ensureFirmBooks(tx, today);
    checkFirmDate(date, { today, startsOn });
    (await monthLock(tx)).assert('ops', date);
  });
}
const nothing = async <T>(read: Promise<T>): Promise<T | null> =>
  read.catch((e: unknown) => {
    if (e instanceof RecordNotFoundError) return null;
    throw e;
  });
const undoCells = (_l: unknown, t: Tr): [string, string] => [
  t('ai.ma.undo_now'),
  t('ai.ma.undo_back'),
];

/** «Остаток станет меньше нуля» — подсказкой: записать всё равно можно, как на сайте. */
async function shortHint(
  { tx, t, today }: AiKindContext,
  pays: readonly { account: string; amount: Tyiyn }[],
): Promise<string[]> {
  if (!pays.length) return [];
  const { accounts } = await firmFormData(tx, { today, t });
  return accounts.flatMap((a) => {
    const sum = pays.filter((p) => p.account === a.key).reduce((s, p) => s + p.amount, 0);
    return sum && a.balance < sum
      ? [t('ai.ma.short', { счёт: a.name, остаток: som(a.balance) })]
      : [];
  });
}

/* ── Расход или счёт поставщика ── */

interface ExpenseData {
  amount: Tyiyn;
  categoryId: string;
  month: YearMonth;
  supplierId: string | null;
  supplierName: string | null;
  note: string;
  account: string | null;
  date: IsoDate | null;
  dueOn: IsoDate | null;
}
const expenseOf = (l: { after: Record<string, unknown> }) => l.after as unknown as ExpenseData;

async function expenseWhy(ctx: AiKindContext, d: ExpenseData): Promise<string | null> {
  const first = `${d.month}-01`;
  const month = await whyNot(ctx.t, async () => {
    const { startsOn } = await ensureFirmBooks(ctx.tx, ctx.today);
    if (d.month < monthOf(startsOn)) checkFirmDate(first, { today: ctx.today, startsOn });
    (await monthLock(ctx.tx)).assert('ops', first);
  });
  return month ?? (d.date ? dateWhy(ctx, d.date) : null);
}

const expenseState = async (tx: Tx, id: string, t: Tr) => {
  const c = await nothing(firmExpenseCard(tx, id, { t }));
  return c && !c.deleted
    ? {
        amount: c.amount,
        category: c.category.id,
        month: c.month,
        supplier: c.supplier?.id ?? null,
        dueOn: c.dueOn,
        spread: c.spread,
        note: c.note,
        payments: c.payments.map((p) => [p.amount, p.accountKey, p.date]),
      }
    : null;
};

export const firmExpenseKind: AiProposalKind = {
  code: 'ma_exp',
  who: 'staff',
  act: 'ma_exp',
  section: 'ma_m',
  bell: 'other',
  head: ['expense', 'sum', 'supplier', 'payment', 'month', 'note'].map((k) => `ai.ma.col.${k}`),
  async check(ctx, lines) {
    const out = [];
    for (const l of lines) out.push({ why: await expenseWhy(ctx, expenseOf(l)) });
    return out;
  },
  async apply({ tx, t, today }, line) {
    const d = expenseOf(line);
    const { id } = await inBooks(t, () =>
      createFirmExpense(
        tx,
        {
          amount: d.amount,
          categoryId: d.categoryId,
          month: d.month,
          supplierId: d.supplierId,
          ...(d.supplierName ? { supplierName: d.supplierName } : {}),
          note: d.note,
          spread: 1,
          ...(d.dueOn ? { dueOn: d.dueOn } : { pay: { account: d.account!, date: d.date! } }),
          beforeStart: false,
          repeatOk: false,
          requestKey: line.id,
        },
        { today, t },
      ),
    );
    return { resultId: id, undo: { from: {}, to: (await expenseState(tx, id, t))! } };
  },
  hints: (ctx, lines) =>
    shortHint(
      ctx,
      lines
        .map(expenseOf)
        .flatMap((d) => (d.account ? [{ account: d.account, amount: d.amount }] : [])),
    ),
  undo: {
    now: async ({ tx, t }, lines) => {
      const out = [];
      for (const l of lines) out.push(l.resultId ? await expenseState(tx, l.resultId, t) : null);
      return out;
    },
    async revert({ tx, t, today }, line) {
      const id = line.resultId!;
      const { version } = await firmExpenseCard(tx, id, { t });
      await inBooks(t, () =>
        deleteFirmExpense(tx, id, { version, reason: t('ai.ma.undo') }, { today, t }),
      );
    },
    cells: undoCells,
  },
  open: openCal,
};

export const proposeFirmExpenseTool = defineAiTool({
  name: 'propose_firm_expense',
  who: 'staff',
  section: 'ma_m',
  act: 'ma_exp',
  title: 'ai.tool.propose_firm_expense',
  description:
    'Предложить запись расхода самой фирмы (аренда, связь, программы) или неоплаченного счёта поставщика. Деньги не переводит: это запись в учёте. Оплачен — назови счёт и дату; не оплачен — назови срок due и поставщика. Сотрудник одобрит сам.',
  input: z
    .strictObject({
      amount: somArg('Сумма'),
      category: aiText(200).min(1).describe('Статья расходов, как в фирме: «Аренда», «Связь»'),
      month: monthArg
        .optional()
        .describe('За какой месяц расход, ГГГГ-ММ; без него — месяц оплаты'),
      supplier: aiText(FIRM_NAME_MAX).min(1).optional().describe('Поставщик'),
      paid_on: day('Дата оплаты').optional(),
      account: accountArg.optional(),
      due: day('Срок оплаты неоплаченного счёта').optional(),
      note,
    })
    .refine((v) => !v.due || !(v.paid_on || v.account), 'Или оплачен, или срок оплаты')
    .refine((v) => !v.due || v.supplier, 'У неоплаченного счёта нужен поставщик'),
  describe: (a) => `${a.category}, ${som(tyiynOf(a.amount))}`,
  async run(a, ctx) {
    const { deps, caller, t, today } = ctx;
    const amount = tyiynOf(a.amount);
    const line = await inCallerContext(deps, caller, async (tx) => {
      await ensureFirmBooks(tx, today);
      const form = await firmFormData(tx, { today, t });
      const open = form.categories.filter((c) => !c.hidden);
      const near = open.filter((c) => sameFirm(c.name, a.category));
      const category = near[0];
      if (!category) {
        throw new AiToolError(
          t('ai.ma.no_category', {
            статья: a.category,
            список: open.map((c) => c.name).join(', '),
          }),
        );
      }
      const supplier = a.supplier
        ? form.suppliers.find((s) => sameFirm(s.name, a.supplier!))
        : undefined;
      const account = a.due ? null : accountOf(form.accounts, a.account, t);
      if (typeof account === 'string') throw new AiToolError(account);
      const date = a.due ? null : (a.paid_on ?? today);
      const data: ExpenseData = {
        amount,
        categoryId: category.id,
        month: a.month ?? (date ?? today).slice(0, 7),
        supplierId: supplier?.id ?? null,
        supplierName: a.supplier && !supplier ? a.supplier : null,
        note: a.note,
        account: account?.key ?? null,
        date,
        dueOn: a.due ?? null,
      };
      const why = await expenseWhy({ deps, tx, caller, t, today }, data);
      if (why) throw new AiRefusal(why);
      const cells = [
        category.name,
        som(amount),
        supplier?.name ?? (a.supplier ? t('ai.ma.new_supplier', { кто: a.supplier }) : '—'),
        date
          ? t('ai.ma.paid_on', { дата: formatDateRu(date), счёт: account!.name })
          : t('ai.ma.unpaid', { дата: formatDateRu(a.due!) }),
        monthLabel(data.month),
        a.note || '—',
      ];
      return { entity: 'firm_expense', entityId: null, cells, after: { ...data } };
    });
    return propose(ctx, firmExpenseKind, {
      title: t(a.due ? 'ai.ma.title.bill' : 'ai.ma.title.exp', {
        статья: line.cells[0]!,
        сумма: som(amount),
      }),
      lines: [line],
    });
  },
});

/* ── Оплата счёта поставщика ── */

interface PaymentData {
  left: Tyiyn;
  amount: Tyiyn;
  account: string;
  date: IsoDate;
}
const paymentOf = (l: { after: Record<string, unknown> }) => l.after as unknown as PaymentData;

async function paymentWhy(ctx: AiKindContext, id: string, d: PaymentData): Promise<string | null> {
  const [e] = await firmExpenseFacts(ctx.tx, { ids: [id] });
  if (!e) return ctx.t('ai.ma.bill_gone');
  const left = firmExpenseLeft(e);
  return left === d.left ? dateWhy(ctx, d.date) : ctx.t('ai.ma.bill_changed', { сумма: som(left) });
}

export const firmPaymentKind: AiProposalKind = {
  code: 'ma_pay',
  who: 'staff',
  act: 'ma_pay',
  section: 'ma_m',
  bell: 'other',
  head: ['supplier', 'paying', 'left_after', 'account', 'date'].map((k) => `ai.ma.col.${k}`),
  async check(ctx, lines) {
    const out = [];
    for (const l of lines) out.push({ why: await paymentWhy(ctx, l.entityId!, paymentOf(l)) });
    return out;
  },
  async apply(ctx, line) {
    const { tx, t, today } = ctx;
    const d = paymentOf(line);
    // Остаток сверяется под блокировкой записи: версия счёта меняется с каждой оплатой.
    const { version, left } = await firmExpenseCard(tx, line.entityId!, { t });
    if (left !== d.left) throw new AiRefusal(t('ai.ma.bill_changed', { сумма: som(left) }));
    await inBooks(t, () =>
      payFirmExpense(
        tx,
        line.entityId!,
        { version, amount: d.amount, date: d.date, account: d.account, requestKey: line.id },
        { today, t },
      ),
    );
    return { resultId: line.entityId };
  },
  hints: (ctx, lines) => shortHint(ctx, lines.map(paymentOf)),
  open: openCal,
};

export const proposeFirmPaymentTool = defineAiTool({
  name: 'propose_firm_payment',
  who: 'staff',
  section: 'ma_m',
  act: 'ma_pay',
  title: 'ai.tool.propose_firm_payment',
  description:
    'Предложить отметку об оплате неоплаченного счёта поставщика фирмы: целиком или частью. Деньги не переводит: отмечают после перевода в банке. Сотрудник одобрит сам.',
  input: z.strictObject({
    supplier: aiText(FIRM_NAME_MAX).min(1).describe('Поставщик'),
    due: day('Срок оплаты счёта, если счетов несколько').optional(),
    amount: somArg('Сколько заплатили; без суммы — весь остаток').optional(),
    paid_on: day('Дата оплаты; без неё — сегодня').optional(),
    account: accountArg.optional(),
  }),
  describe: (a) => a.supplier,
  async run(a, ctx) {
    const { deps, caller, t, today } = ctx;
    const line = await inCallerContext(deps, caller, async (tx): Promise<AiProposalLineInput> => {
      const names = new Map(
        (await firmFormData(tx, { today, t })).suppliers.map((s) => [s.id, s.name]),
      );
      const open = openExpenses(await firmExpenseFacts(tx))
        .filter((e) => e.supplierId)
        .sort((x, y) => (x.dueOn ?? '').localeCompare(y.dueOn ?? ''));
      if (!open.length) throw new AiToolError(t('ai.ma.no_bills'));
      const nameOf = (e: (typeof open)[number]) => names.get(e.supplierId!) ?? '—';
      const list = (rows: typeof open) =>
        rows
          .slice(0, 20)
          .map((e) =>
            t('ai.ma.bill_row', {
              кто: nameOf(e),
              сумма: som(firmExpenseLeft(e)),
              дата: e.dueOn ? formatDateRu(e.dueOn) : '—',
            }),
          )
          .join('; ');
      const mine = open.filter(
        (e) => sameFirm(nameOf(e), a.supplier) && (!a.due || e.dueOn === a.due),
      );
      if (mine.length !== 1) {
        throw new AiToolError(
          t(mine.length ? 'ai.ma.many_bills' : 'ai.ma.no_bill', {
            кто: a.supplier,
            список: list(mine.length ? mine : open),
          }),
        );
      }
      const e = mine[0]!;
      const left = firmExpenseLeft(e);
      const amount = a.amount === undefined ? left : tyiynOf(a.amount);
      if (amount > left) throw new AiToolError(t('ai.ma.over', { сумма: som(left) }));
      const account = accountOf(await firmAccounts(tx, t), a.account, t);
      if (typeof account === 'string') throw new AiToolError(account);
      const data: PaymentData = { left, amount, account: account.key, date: a.paid_on ?? today };
      const why = await paymentWhy({ deps, tx, caller, t, today }, e.id, data);
      if (why) throw new AiRefusal(why);
      return {
        entity: 'firm_expense',
        entityId: e.id,
        cells: [nameOf(e), som(amount), som(left - amount), account.name, formatDateRu(data.date)],
        after: { ...data },
      };
    });
    return propose(ctx, firmPaymentKind, {
      title: t('ai.ma.title.pay', { кто: line.cells[0]! }),
      lines: [line],
    });
  },
});

/* ── Перевод и прочий доход ── */

interface MoveData {
  kind: 'tr' | 'inc';
  account: string;
  toAccount: string | null;
  amount: Tyiyn;
  date: IsoDate;
  note: string;
}
const moveOf = (l: { after: Record<string, unknown> }) => l.after as unknown as MoveData;

const moveState = async (tx: Tx, id: string, t: Tr) => {
  const c = await nothing(firmMoveCard(tx, id, t));
  return c && !c.deleted
    ? {
        kind: c.kind,
        amount: c.amount,
        fee: c.fee,
        account: c.accountKey,
        to: c.toAccount,
        date: c.date,
        note: c.note,
      }
    : null;
};

export const firmMoveKind: AiProposalKind = {
  code: 'ma_move',
  who: 'staff',
  act: 'ma_move',
  section: 'ma_m',
  bell: 'other',
  head: ['operation', 'sum', 'from', 'to', 'date', 'note'].map((k) => `ai.ma.col.${k}`),
  async check(ctx, lines) {
    const out = [];
    for (const l of lines) out.push({ why: await dateWhy(ctx, moveOf(l).date) });
    return out;
  },
  async apply({ tx, t, today }, line) {
    const { toAccount, ...d } = moveOf(line);
    const { id } = await inBooks(t, () =>
      createFirmMove(
        tx,
        { ...d, ...(toAccount ? { toAccount } : {}), fee: 0, requestKey: line.id },
        { today, t },
      ),
    );
    return { resultId: id, undo: { from: {}, to: (await moveState(tx, id, t))! } };
  },
  hints: (ctx, lines) =>
    shortHint(
      ctx,
      lines.map(moveOf).filter((d) => d.kind === 'tr'),
    ),
  undo: {
    now: async ({ tx, t }, lines) => {
      const out = [];
      for (const l of lines) out.push(l.resultId ? await moveState(tx, l.resultId, t) : null);
      return out;
    },
    async revert({ tx, t, today }, line) {
      const id = line.resultId!;
      const { version } = await firmMoveCard(tx, id, t);
      await inBooks(t, () =>
        deleteFirmMove(tx, id, { version, reason: t('ai.ma.undo') }, { today, t }),
      );
    },
    cells: undoCells,
  },
  open: openOps,
};

export const proposeFirmMoveTool = defineAiTool({
  name: 'propose_firm_move',
  who: 'staff',
  section: 'ma_m',
  act: 'ma_move',
  title: 'ai.tool.propose_firm_move',
  description:
    'Предложить запись о движении денег фирмы: transfer — перевод между своими счетами, кассой и владельцем; income — прочий доход, не от контрагентов. Деньги не переводит: это запись в учёте. Сотрудник одобрит сам.',
  input: z
    .strictObject({
      kind: z.enum(['transfer', 'income']),
      amount: somArg('Сумма'),
      from: accountArg.optional().describe('Откуда перевод: счёт, «Наличные», «У владельца»'),
      to: accountArg.optional().describe('Куда поступили деньги: счёт, «Наличные», «У владельца»'),
      date: day('Дата; без неё — сегодня').optional(),
      note: note.describe('Примечание; у прочего дохода — откуда он'),
    })
    .refine((v) => v.kind === 'income' || !!v.to, 'Назови, куда переводим')
    .refine((v) => v.kind === 'transfer' || !v.from, 'У дохода нет счёта «откуда»'),
  describe: (a, t) =>
    `${t(a.kind === 'income' ? 'ai.ma.op.inc' : 'ai.ma.op.tr')}, ${som(tyiynOf(a.amount))}`,
  async run(a, ctx) {
    const { deps, caller, t, today } = ctx;
    const amount = tyiynOf(a.amount);
    const income = a.kind === 'income';
    const line = await inCallerContext(deps, caller, async (tx): Promise<AiProposalLineInput> => {
      const accounts = await firmAccounts(tx, t);
      const account = accountOf(accounts, income ? a.to : a.from, t);
      if (typeof account === 'string') throw new AiToolError(account);
      const to = income ? null : accountOf(accounts, a.to, t);
      if (typeof to === 'string') throw new AiToolError(to);
      if (to?.key === account.key) throw new AiToolError(t('err.firm_same_account'));
      const data: MoveData = {
        kind: income ? 'inc' : 'tr',
        account: account.key,
        toAccount: to?.key ?? null,
        amount,
        date: a.date ?? today,
        note: a.note || (income ? t('ai.ma.op.inc') : ''),
      };
      const why = await dateWhy({ deps, tx, caller, t, today }, data.date);
      if (why) throw new AiRefusal(why);
      return {
        entity: 'firm_move',
        entityId: null,
        cells: [
          t(income ? 'ai.ma.op.inc' : 'ai.ma.op.tr'),
          som(amount),
          income ? '—' : account.name,
          to?.name ?? account.name,
          formatDateRu(data.date),
          data.note || '—',
        ],
        after: { ...data },
      };
    });
    return propose(ctx, firmMoveKind, {
      title: t(income ? 'ai.ma.title.income' : 'ai.ma.title.transfer', { сумма: som(amount) }),
      lines: [line],
    });
  },
});
