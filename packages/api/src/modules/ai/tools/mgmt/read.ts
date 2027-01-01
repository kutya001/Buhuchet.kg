import {
  addMonths,
  formatDateRu,
  monthLabel,
  type DebtKind,
  type YearMonth,
} from '@buhuchet/domain';
import {
  FirmMain,
  MgmtContractorList,
  MgmtDebtList,
  MgmtProfitReport,
  MgmtReportInfo,
  PayOptions,
  PayOverview,
} from '@buhuchet/shared';
import { z } from 'zod';
import { AiToolError, defineAiTool, type AiToolContext } from '../../tool';
import { monthArg } from '../find-contractor';
import { maLink, payOpen, som } from './common';

/* Чтение «Учёта» через ИИ: те же методы API, что у экранов, — права и область проверяют они. */

const NoArgs = z.strictObject({});
const MonthArgs = z.strictObject({ month: monthArg.optional() });

/** Месяц вопроса: названный или последний законченный; раньше начала учёта — отказ со сроком. */
async function askedMonth(ctx: AiToolContext, month?: YearMonth): Promise<YearMonth> {
  const { months, today } = await ctx.get(MgmtReportInfo, '/mgmt/reports/info');
  const sorted = [...months].sort();
  const last = addMonths(today.slice(0, 7), -1);
  const m = month ?? (sorted.includes(last) ? last : sorted.at(-1)!);
  if (!sorted.includes(m)) {
    throw new AiToolError(
      ctx.t('ai.ma.out_month', { месяц: monthLabel(m), дата: formatDateRu(`${sorted[0]!}-01`) }),
    );
  }
  return m;
}
const describeMonth = (a: { month?: string | undefined }, t: AiToolContext['t']) =>
  a.month ? monthLabel(a.month) : t('ai.args.last_month');

export const firmMoneyTool = defineAiTool({
  name: 'firm_money',
  who: 'staff',
  section: 'ma_m',
  title: 'ai.tool.firm_money',
  description:
    'Деньги самой бухгалтерской фирмы на сегодня: остаток каждого счёта, кассы и денег у владельца. Деньги клиентов на налоги — отдельно, они фирме не принадлежат.',
  input: NoArgs,
  describe: (_a, t) => t('ai.args.ma_today'),
  async run(_a, ctx) {
    const { t } = ctx;
    const main = await ctx.get(FirmMain, '/mgmt/money/main', { months: 1 });
    return {
      answer: {
        t: t('ai.ma.money', { сумма: som(main.money) }),
        head: [t('ai.ma.col.account'), t('ai.ma.col.balance')],
        rows: main.accounts.map((a) => [a.name, som(a.balance)]),
        x: t('ai.ma.money_clients', { сумма: som(main.clients.org + main.clients.staff) }),
      },
      rows: main.accounts.length,
      links: maLink(ctx, 'main'),
    };
  },
});

/** Долги, по которым видно зарплату: только с открытым разделом «Учёт фирмы: зарплата». */
const PAY_KINDS: ReadonlySet<DebtKind> = new Set(['pay', 'paytax', 'bonus']);

export const firmDebtsTool = defineAiTool({
  name: 'firm_debts',
  who: 'staff',
  section: 'ma_m',
  title: 'ai.tool.firm_debts',
  description:
    'Кому и сколько должна заплатить сама фирма: счета поставщиков, займы, зарплата, налог и взносы; срок и что просрочено.',
  input: NoArgs,
  describe: (_a, t) => t('ai.args.ma_debts'),
  async run(_a, ctx) {
    const { t } = ctx;
    const pay = await payOpen(ctx);
    const page = await ctx.get(MgmtDebtList, '/mgmt/debts', { side: 'out', size: 50, page: 1 });
    const shown = page.items.flatMap((r) => r.items).filter((i) => pay || !PAY_KINDS.has(i.kind));
    const sum = shown.reduce((a, i) => a + i.sum, 0);
    const late = shown.filter((i) => i.late > 0).reduce((a, i) => a + i.sum, 0);
    return {
      answer: {
        t: shown.length
          ? [
              t('ai.ma.debts', { сумма: som(sum) }),
              late ? t('ai.ma.debts_late', { сумма: som(late) }) : '',
            ]
              .filter(Boolean)
              .join(' ')
          : t('ai.ma.debts_none'),
        ...(shown.length
          ? {
              head: ['whom', 'what', 'sum', 'due'].map((k) => t(`ai.ma.col.${k}`)),
              rows: shown.map((i) => [
                i.who,
                [i.kindName, i.note].filter(Boolean).join(', '),
                som(i.sum),
                i.due ? formatDateRu(i.due) + (i.late > 0 ? ` (${t('ai.due.over')})` : '') : '—',
              ]),
            }
          : {}),
        x: [
          page.total > page.items.length
            ? t('ai.ma.debts_more', { n: page.items.length, всего: page.total })
            : '',
          pay ? '' : t('ai.ma.debts_pay'),
        ]
          .filter(Boolean)
          .join(' '),
      },
      rows: shown.length,
      links: maLink(ctx, 'debt'),
    };
  },
});

/** Отчёт «Прибыль» года и место месяца в нём. */
async function profitOf(ctx: AiToolContext, month: YearMonth) {
  const report = await ctx.get(MgmtProfitReport, '/mgmt/reports/profit', {
    year: month.slice(0, 4),
  });
  return { report, i: report.months.indexOf(month) };
}

export const firmProfitTool = defineAiTool({
  name: 'firm_profit',
  who: 'staff',
  section: 'ma_r',
  title: 'ai.tool.firm_profit',
  description:
    'Прибыль фирмы за месяц: доходы, расходы и почему прибыль не равна изменению денег на счетах. Без месяца — прошлый месяц.',
  input: MonthArgs,
  describe: describeMonth,
  async run(a, ctx) {
    const { t } = ctx;
    const month = await askedMonth(ctx, a.month);
    const { report, i } = await profitOf(ctx, month);
    const at = (list: readonly number[]) => list[i] ?? 0;
    const signed = (v: number) => (v > 0 ? '+' : '') + som(v);
    const rows = [
      [t('ai.ma.row.inc'), som(at(report.inc))],
      [t('ai.ma.row.exp'), som(at(report.exp))],
      [t('ai.ma.row.net'), som(at(report.net))],
      ...report.gap
        .filter((g) => at(g.values))
        .map((g) => [t(`mar.rep.gap.${g.reason}`), signed(at(g.values))]),
      [t('ai.ma.row.cash'), signed(at(report.cash))],
    ];
    return {
      answer: {
        t: t('ai.ma.profit', { месяц: monthLabel(month), сумма: som(at(report.net)) }),
        head: [t('ai.ma.col.line'), t('ai.ma.col.sum')],
        rows,
        ...(report.noPay.includes(month) ? { x: t('ai.ma.no_pay') } : {}),
      },
      rows: rows.length,
      links: maLink(ctx, 'rep'),
    };
  },
});

export const firmExpensesTool = defineAiTool({
  name: 'firm_expenses',
  who: 'staff',
  section: 'ma_r',
  title: 'ai.tool.firm_expenses',
  description:
    'Расходы фирмы по статьям за месяц и месяцем раньше — для сравнения. Без месяца — прошлый месяц.',
  input: MonthArgs,
  describe: describeMonth,
  async run(a, ctx) {
    const { t } = ctx;
    const month = await askedMonth(ctx, a.month);
    const before = addMonths(month, -1);
    const now = await profitOf(ctx, month);
    const was = before.startsWith(month.slice(0, 4))
      ? { report: now.report, i: now.report.months.indexOf(before) }
      : await profitOf(ctx, before);
    const old = new Map(was.report.expenses.map((e) => [e.key, e.values[was.i] ?? 0]));
    const rows = now.report.expenses
      .map((e) => ({ name: e.name, sum: e.values[now.i] ?? 0, was: old.get(e.key) ?? 0 }))
      .filter((e) => e.sum || e.was)
      .sort((x, y) => y.sum - x.sum);
    const total = now.report.exp[now.i] ?? 0;
    return {
      answer: {
        t: rows.length
          ? t('ai.ma.expenses', { месяц: monthLabel(month), сумма: som(total) })
          : t('ai.ma.expenses_none', { месяц: monthLabel(month) }),
        ...(rows.length
          ? {
              head: ['category', 'sum', 'before'].map((k) => t(`ai.ma.col.${k}`)),
              rows: rows.map((r) => [r.name, som(r.sum), som(r.was)]),
            }
          : {}),
        ...(now.report.noPay.includes(month) ? { x: t('ai.ma.no_pay') } : {}),
      },
      rows: rows.length,
      links: maLink(ctx, 'rep'),
    };
  },
});

export const firmContractorsTool = defineAiTool({
  name: 'firm_contractors',
  who: 'staff',
  section: 'ma_r',
  title: 'ai.tool.firm_contractors',
  description:
    'Какие контрагенты приносят фирме меньше, чем стоит работа сотрудников над ними: доход, стоимость работы и остаток за месяц. Нужен открытый раздел «Учёт фирмы: зарплата».',
  input: MonthArgs,
  describe: describeMonth,
  async run(a, ctx) {
    const { t } = ctx;
    if (!(await payOpen(ctx))) return { answer: { t: t('ai.ma.contractors_sec') }, rows: 0 };
    const month = await askedMonth(ctx, a.month);
    const page = await ctx.get(MgmtContractorList, '/mgmt/reports/contractors', {
      year: month.slice(0, 4),
      month: month.slice(5),
      size: 50,
      page: 1,
      sort: 'net.asc',
    });
    const loss = page.items.filter((r) => r.net !== null && r.net < 0);
    const named = { месяц: monthLabel(month) };
    return {
      answer: {
        t: loss.length
          ? t('ai.ma.contractors', { ...named, n: loss.length })
          : t('ai.ma.contractors_ok', named),
        ...(loss.length
          ? {
              head: [t('ai.col.cp'), ...['income', 'work', 'rest'].map((k) => t(`ai.ma.col.${k}`))],
              rows: loss.map((r) => [r.name, som(r.income), som(r.work ?? 0), som(r.net ?? 0)]),
            }
          : {}),
      },
      rows: loss.length,
      links: maLink(ctx, 'rep'),
    };
  },
});

export const firmStaffCostTool = defineAiTool({
  name: 'firm_staff_cost',
  who: 'staff',
  section: 'ma_p',
  title: 'ai.tool.firm_staff_cost',
  description:
    'Сколько стоит фирме каждый сотрудник за месяц: начислено, на руки, вместе со взносами фирмы. Без месяца — самый ранний незавершённый.',
  input: MonthArgs,
  describe: (a, t) => (a.month ? monthLabel(a.month) : t('ai.args.ma_earliest')),
  async run(a, ctx) {
    const { t } = ctx;
    const options = await ctx.get(PayOptions, '/mgmt/pay/options');
    const month = a.month ?? options.workMonth;
    if (!options.months.some((m) => m.month === month)) {
      throw new AiToolError(
        t('ai.ma.out_month', { месяц: monthLabel(month), дата: formatDateRu(options.start) }),
      );
    }
    const o = await ctx.get(PayOverview, '/mgmt/pay/overview', { month });
    const total = o.rows.reduce((s, r) => s + r.cost, 0);
    return {
      answer: {
        t: o.rows.length
          ? t(['none', 'draft'].includes(o.stage) ? 'ai.ma.cost_draft' : 'ai.ma.cost', {
              месяц: monthLabel(month),
              сумма: som(total),
            })
          : t('ai.ma.cost_none'),
        ...(o.rows.length
          ? {
              head: ['person', 'gross', 'net', 'cost'].map((k) => t(`ai.ma.col.${k}`)),
              rows: o.rows.map((r) => [r.name, som(r.gross), som(r.net), som(r.cost)]),
            }
          : {}),
      },
      rows: o.rows.length,
      links: maLink(ctx, 'pay'),
    };
  },
});
