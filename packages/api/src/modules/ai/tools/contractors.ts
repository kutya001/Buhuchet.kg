import {
  addMonths,
  formatDateRu,
  formatSomWithUnit,
  hasPermission,
  monthLabel,
} from '@buhuchet/domain';
import {
  AssignmentList,
  Contractor,
  ContractorList,
  ContractorMoney,
  ContractorMonthPay,
  ContractorSummary,
} from '@buhuchet/shared';
import { z } from 'zod';
import { AiRefusal, defineAiTool, type AiToolContext, type Tr } from '../tool';
import { pageArg, pageNote } from './common';
import { contractorArg, contractorFilter, monthArg, oneContractor } from './find-contractor';

/*
 * Контрагенты и их деньги (доработки 25.12.2026, П5; прототип v221 `aiTools.cp`, `pay`, `fin`, `debt`).
 * Разделы доступов у них разные — владелец закрывает деньги, не закрывая поиск, — поэтому и инструменты
 * отдельные.
 */

const cardPath = (id: string) => `/app/cps/all?contractor=${id}`;
const cardLink = (ctx: AiToolContext, id: string) => [
  { label: ctx.t('ai.link.card'), url: ctx.link(cardPath(id)) },
];
const person = (r: { shortName: string } | null, t: Tr) => r?.shortName ?? t('ai.cp.no_resp');
const heads = (t: Tr, ...keys: string[]) => keys.map((k) => t(`ai.col.${k}`));

export const contractorsTool = defineAiTool({
  name: 'contractors',
  who: 'staff',
  section: 'cps',
  title: 'ai.tool.contractors',
  description:
    'Поиск контрагентов (клиентов фирмы) по названию или ИНН и список: режим, льготы, ответственный, ближайший срок, сколько отчётов просрочено. Без `contractor` — все доступные. Одного контрагента подробно, с назначенными отчётами, показывает `contractor_card`.',
  input: z.strictObject({
    contractor: contractorArg.optional(),
    mine: z.boolean().default(false).describe('Только закреплённые за самим сотрудником'),
    archived: z.boolean().default(false).describe('Искать и среди архивных'),
    page: pageArg,
  }),
  describe: (a, t) =>
    [
      a.contractor ? t('ai.args.cp', { что: a.contractor }) : t('ai.args.cps_all'),
      a.mine ? t('ai.args.mine') : '',
      a.archived ? t('ai.args.archived') : '',
    ]
      .filter(Boolean)
      .join(', '),
  async run(a, ctx) {
    const { t } = ctx;
    const found = await ctx.get(ContractorList, '/contractors', {
      tab: a.mine ? 'mine' : 'all',
      size: 50,
      page: a.page,
      filters: JSON.stringify({
        ...(a.contractor ? contractorFilter(a.contractor, 'name') : {}),
        ...(a.archived
          ? { service: { type: 'enum', vals: ['active', 'paused', 'archived'] } }
          : {}),
      }),
    });
    const links = [{ label: t('ai.link.cps'), url: ctx.link('/app/cps/all') }];
    if (!found.total) {
      const none = a.contractor ? t('ai.cp.none', { что: a.contractor }) : t('ai.cp.empty');
      return { answer: { t: none }, rows: 0, links };
    }
    return {
      answer: {
        t: t('ai.cp.found', { n: found.total }),
        head: heads(t, 'cp', 'inn', 'regime', 'benefits', 'resp', 'service', 'next_due', 'late'),
        rows: found.items.map((r) => [
          r.name,
          r.inn,
          [r.regime, r.regime2].filter(Boolean).join(', ') || '—',
          r.benefits || '—',
          person(r.responsible, t),
          t(`status.service.${r.serviceStatus}`),
          r.nextDue ? formatDateRu(r.nextDue) : '—',
          String(r.overdue),
        ]),
        ...pageNote(found, t),
      },
      rows: found.items.length,
      rowLinks: found.items.map((r) => ctx.link(cardPath(r.id))),
      links,
    };
  },
});

export const contractorCardTool = defineAiTool({
  name: 'contractor_card',
  who: 'staff',
  section: 'cps',
  title: 'ai.tool.contractor_card',
  description:
    'Один контрагент: ИНН, форма, режим, льготы и статусы, вид деятельности, налоговый орган, ответственный, статус обслуживания и назначенные отчёты со сроками и ставками. Вызывай на вопросы «какие отчёты сдаёт …», «какой режим у …».',
  input: z.strictObject({ contractor: contractorArg }),
  describe: (a, t) => t('ai.args.cp', { что: a.contractor }),
  async run({ contractor }, ctx) {
    const { t } = ctx;
    const { id } = await oneContractor(ctx, contractor);
    const path = `/contractors/${encodeURIComponent(id)}`;
    const cp = await ctx.get(Contractor, path);
    const { items } = await ctx.get(AssignmentList, `${path}/assignments`);
    const list = items.filter((r) => !r.endedOn || r.endedOn > ctx.today);
    const about: [string, string | null | undefined][] = [
      ['inn', cp.inn],
      ['form', cp.form.name],
      ['regime', [cp.regime?.name, cp.regime2?.name].filter(Boolean).join(', ')],
      ['benefits', cp.benefits.map((b) => b.name).join(', ')],
      ['biz', t(`cp.biz.${cp.bizSize}`)],
      ['gked', [cp.gked, ...cp.gkedExtra].flatMap((g) => (g ? [g.name] : [])).join('; ')],
      ['office', cp.taxOffice?.name],
      ['resp', person(cp.responsible, t)],
      ['service', t(`status.service.${cp.serviceStatus}`)],
      ['late', String(cp.overdue)],
      ['warn', cp.regimeWarning],
    ];
    return {
      answer: {
        t: [
          `${cp.name}.`,
          ...about.flatMap(([k, v]) => (v ? [`${t(`ai.col.${k}`)}: ${v}.`] : [])),
          t(list.length ? 'ai.cp.assigned' : 'ai.cp.no_assigned', { n: list.length }),
        ].join(' '),
        ...(list.length
          ? {
              head: heads(t, 'report', 'due', 'rate', 'authority', 'resp'),
              rows: list.map((r) => [
                r.reportTypeShort,
                r.dueText,
                r.rateText || r.rate || '—',
                r.authority || '—',
                r.responsible?.shortName ?? person(cp.responsible, t),
              ]),
            }
          : {}),
        x: t('ai.note.data'),
      },
      rows: 1,
      links: cardLink(ctx, id),
    };
  },
});

/** Без месяца — ближайший, за который есть что платить: этот, прошлый, следующий, позапрошлый (`aiPayOf`). */
const PAY_MONTHS = [0, -1, 1, -2];

export const clientPaymentsTool = defineAiTool({
  name: 'client_tax_payments',
  who: 'staff',
  section: 'pay',
  title: 'ai.tool.client_tax_payments',
  description:
    '«К оплате клиенту»: какие налоги, сколько и до какого срока осталось заплатить одному контрагенту за месяц. Без месяца — ближайший месяц, за который есть что платить.',
  input: z.strictObject({ contractor: contractorArg, month: monthArg.optional() }),
  describe: (a, t) =>
    [t('ai.args.cp', { что: a.contractor }), a.month ? monthLabel(a.month) : '']
      .filter(Boolean)
      .join(', '),
  async run({ contractor, month }, ctx) {
    const { t, today } = ctx;
    const cp = await oneContractor(ctx, contractor);
    const read = (m: string) =>
      ctx.get(ContractorMonthPay, `/contractors/${encodeURIComponent(cp.id)}/month-pay`, {
        month: m,
      });
    let pay = await read(month ?? today.slice(0, 7));
    if (!month) {
      for (const n of PAY_MONTHS.slice(1)) {
        if (pay.rows.length) break;
        const next = await read(addMonths(today.slice(0, 7), n));
        if (next.rows.length) pay = next;
      }
    }
    const noSum = pay.noAmount ? t('ai.pay.no_sum', { n: pay.noAmount }) : '';
    const links = cardLink(ctx, cp.id);
    if (!pay.rows.length) {
      const none = month
        ? t('ai.pay.none_month', { кто: cp.name, месяц: monthLabel(pay.month) })
        : t('ai.pay.none', { кто: cp.name });
      return { answer: { t: none, ...(noSum ? { x: noSum } : {}) }, rows: 0, links };
    }
    return {
      answer: {
        t: t('ai.pay.found', {
          кто: cp.name,
          месяц: monthLabel(pay.month),
          сумма: formatSomWithUnit(pay.total),
          дата: pay.due ? formatDateRu(pay.due) : '—',
        }),
        head: heads(t, 'tax', 'sum', 'due'),
        rows: pay.rows.map((r) => [r.name, formatSomWithUnit(r.left), formatDateRu(r.due)]),
        // Готовый текст клиенту не отдаём: в нём бывает личный реквизит сотрудника (ТЗ, П5).
        ...(noSum ? { x: noSum } : {}),
      },
      rows: pay.rows.length,
      rowLinks: pay.rows.map((r) => ctx.link(`/app/reports/all?report=${r.reportId}`)),
      links,
    };
  },
});

export const taxMoneyTool = defineAiTool({
  name: 'client_tax_money',
  who: 'staff',
  section: 'fin',
  title: 'ai.tool.client_tax_money',
  description:
    'Деньги клиентов на налоги. С `contractor` — остаток одного контрагента: сколько принято, оплачено, осталось и хватает ли на налоги до конца месяца. Без него — у кого есть свободный остаток, от большего к меньшему.',
  input: z.strictObject({ contractor: contractorArg.optional(), page: pageArg }),
  describe: (a, t) =>
    a.contractor ? t('ai.args.cp', { что: a.contractor }) : t('ai.args.money_all'),
  async run({ contractor, page }, ctx) {
    const { t } = ctx;
    if (contractor) {
      const cp = await oneContractor(ctx, contractor);
      const m = await ctx.get(ContractorMoney, `/contractors/${encodeURIComponent(cp.id)}/money`);
      const rows: [string, number][] = [
        ['received', m.balance.received],
        ['paid', m.balance.paid],
        ['available', m.balance.available],
        ['need', m.needSum],
        ['free', m.free],
      ];
      return {
        answer: {
          t: t('ai.fin.one', {
            кто: cp.name,
            сумма: formatSomWithUnit(m.balance.available),
          }),
          head: heads(t, 'what', 'sum'),
          rows: rows.map(([k, v]) => [t(`ai.fin.${k}`), formatSomWithUnit(v)]),
        },
        rows: 1,
        links: cardLink(ctx, cp.id),
      };
    }
    // Остатки всех сразу экран показывает столбцом «Свободный остаток» — под правом «Деньги контрагентов».
    if (!ctx.caller.access || !hasPermission(ctx.caller.access.subject, 'money')) {
      throw new AiRefusal(t('ai.fin.no_list'));
    }
    const found = await ctx.get(ContractorList, '/contractors', {
      tab: 'all',
      sort: 'free.desc',
      size: 50,
      page,
      filters: JSON.stringify({ free: { type: 'num', from: 1 } }),
    });
    const links = [{ label: t('ai.link.fin'), url: ctx.link('/app/fin/all') }];
    if (!found.total) return { answer: { t: t('ai.fin.none') }, rows: 0, links };
    return {
      answer: {
        t: t('ai.fin.found', { n: found.total }),
        head: heads(t, 'cp', 'inn', 'free'),
        rows: found.items.map((r) => [r.name, r.inn, formatSomWithUnit(r.free ?? 0)]),
        ...pageNote(found, t),
      },
      rows: found.items.length,
      rowLinks: found.items.map((r) => ctx.link(cardPath(r.id))),
      links,
    };
  },
});

export const serviceDebtsTool = defineAiTool({
  name: 'service_debts',
  who: 'staff',
  section: 'fee',
  title: 'ai.tool.service_debts',
  description:
    'Плата за обслуживание: кто из контрагентов сколько должен фирме, от большего долга к меньшему, и сколько всего. С `contractor` — тариф и долг одного контрагента. Вызывай на вопросы «кто мне должен», «какой тариф у …».',
  input: z.strictObject({ contractor: contractorArg.optional(), page: pageArg }),
  describe: (a, t) => (a.contractor ? t('ai.args.cp', { что: a.contractor }) : t('ai.args.debts')),
  async run({ contractor, page }, ctx) {
    const { t } = ctx;
    if (contractor) {
      const cp = await oneContractor(ctx, contractor);
      const debt = cp.feeDebt ?? 0;
      return {
        answer: {
          t: [
            cp.tariff
              ? t('ai.fee.tariff', {
                  кто: cp.name,
                  сумма: formatSomWithUnit(cp.tariff.amount),
                  период: t(cp.tariff.period === 'Y' ? 'ai.fee.y' : 'ai.fee.m'),
                })
              : t('ai.fee.no_tariff', { кто: cp.name }),
            debt > 0 ? t('ai.fee.debt', { сумма: formatSomWithUnit(debt) }) : t('ai.fee.no_debt'),
          ].join(' '),
        },
        rows: 1,
        links: cardLink(ctx, cp.id),
      };
    }
    const found = await ctx.get(ContractorList, '/contractors', {
      tab: 'debtors',
      sort: 'debt.desc',
      size: 50,
      page,
    });
    const links = [{ label: t('ai.link.debtors'), url: ctx.link('/app/cps/debtors') }];
    if (!found.total) return { answer: { t: t('ai.fee.none') }, rows: 0, links };
    const { debtors } = await ctx.get(ContractorSummary, '/contractors/summary');
    return {
      answer: {
        t: t('ai.fee.found', {
          n: found.total,
          сумма: formatSomWithUnit(debtors?.sum ?? 0),
        }),
        head: heads(t, 'cp', 'inn', 'debt', 'resp'),
        rows: found.items.map((r) => [
          r.name,
          r.inn,
          formatSomWithUnit(r.feeDebt ?? 0),
          person(r.responsible, t),
        ]),
        ...pageNote(found, t),
      },
      rows: found.items.length,
      rowLinks: found.items.map((r) => ctx.link(cardPath(r.id))),
      links,
    };
  },
});
