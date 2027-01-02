import {
  formatDateRu,
  formatSomWithUnit,
  OPEN_REPORT_STATUSES,
  REPORT_STATUSES,
} from '@buhuchet/domain';
import { ReportList, type ReportRow } from '@buhuchet/shared';
import { z } from 'zod';
import { defineAiTool, type Tr } from '../tool';
import { pageArg, pageNote } from './common';
import { contractorArg, contractorFilter } from './find-contractor';
import { aiText } from './propose-common';

/*
 * Отчёты (доработки 25.12.2026, П5; прототип v221 `aiTools.nosum`): срок, статус, сумма и чего не хватает до
 * сдачи. Те же строки и правила, что в «Отчетах для сдачи»: список отдаёт метод экрана.
 */

const SHOW = ['open', 'overdue', 'no_sum', 'to_pay', 'all'] as const;
type Show = (typeof SHOW)[number];

/**
 * Отчёт ждёт суммы: оплата не начата, а сверки денег нет — она есть у всех отчётов с суммой больше нуля.
 */
const NO_SUM = {
  act: { type: 'enum', vals: ['both'] },
  paymentStatus: { type: 'enum', vals: ['unpaid'] },
  funds: { type: 'enum', vals: [''] },
};

const OPEN = [...OPEN_REPORT_STATUSES];

const FILTERS: Record<Show, object> = {
  open: { status: { type: 'enum', vals: OPEN } },
  overdue: {},
  no_sum: { status: { type: 'enum', vals: OPEN }, ...NO_SUM },
  to_pay: { paymentStatus: { type: 'enum', vals: ['unpaid', 'partial'] } },
  all: {},
};

/** Чего не хватает до сдачи. */
function missing(r: ReportRow, t: Tr): string {
  if (r.act === 'pay') return r.amount === null && !r.closedPay ? t('ai.due.no_sum') : '';
  if (!OPEN_REPORT_STATUSES.has(r.status)) return '';
  if (r.act === 'both' && r.amount === null && !r.closedPay) return t('ai.due.no_sum');
  return r.needFile && !r.hasFiles ? t('ai.rep.no_file') : t('ai.due.ready');
}

export const reportsTool = defineAiTool({
  name: 'reports',
  who: 'staff',
  section: 'rep',
  title: 'ai.tool.reports',
  description:
    'Налоговые и другие отчёты контрагентов: срок сдачи, статус, сумма к уплате, сколько осталось оплатить и чего не хватает до сдачи. `show`: open — несданные, overdue — просроченные, no_sum — несданные без указанной суммы, to_pay — где налог ещё не оплачен, all — все. Можно сузить по контрагенту, виду, ответственному («только мои») и сроку сдачи.',
  input: z.strictObject({
    show: z.enum(SHOW).default('open').describe('Какие отчёты'),
    contractor: contractorArg.optional(),
    type: aiText(64)
      .min(1)
      .optional()
      .describe('Краткое название вида, как в ответах: «НДС», «ЕН», «Соцфонд»'),
    mine: z.boolean().default(false).describe('Только отчёты, за которые отвечает сам сотрудник'),
    due_from: z.iso.date().optional().describe('Срок сдачи с, ГГГГ-ММ-ДД'),
    due_to: z.iso.date().optional().describe('Срок сдачи по, ГГГГ-ММ-ДД'),
    status: z.enum(REPORT_STATUSES).optional().describe('Точный статус вместо `show`'),
    page: pageArg,
  }),
  describe: (a, t) =>
    [
      a.status ? t(`status.report.${a.status}`) : t(`ai.rep.show.${a.show}`),
      a.contractor,
      a.type,
      a.mine ? t('ai.args.mine') : '',
      a.due_from ? t('ai.args.from', { дата: formatDateRu(a.due_from) }) : '',
      a.due_to ? t('ai.args.to', { дата: formatDateRu(a.due_to) }) : '',
    ]
      .filter(Boolean)
      .join(', '),
  async run(a, ctx) {
    const { t } = ctx;
    const me = ctx.caller.access?.subject.employeeId;
    const found = await ctx.get(ReportList, '/reports', {
      tab: a.show === 'overdue' && !a.status ? 'overdue' : 'all',
      sort: 'due.asc',
      size: 50,
      page: a.page,
      filters: JSON.stringify({
        ...(a.status ? { status: { type: 'enum', vals: [a.status] } } : FILTERS[a.show]),
        // Архивные — только когда спросили о самом контрагенте (прототип `aiNoSum`).
        ...(a.contractor
          ? contractorFilter(a.contractor, 'cp')
          : !a.status && (a.show === 'open' || a.show === 'no_sum')
            ? { cpService: { type: 'enum', vals: ['active', 'paused'] } }
            : {}),
        ...(a.type
          ? { type: { type: 'enum', vals: [], steps: [{ match: a.type, on: true }] } }
          : {}),
        ...(a.mine && me ? { responsible: { type: 'enum', vals: [me] } } : {}),
        ...(a.due_from || a.due_to
          ? { due: { type: 'date', from: a.due_from ?? null, to: a.due_to ?? null } }
          : {}),
      }),
    });
    const links = [{ label: t('ai.link.reports'), url: ctx.link('/app/reports/all') }];
    if (!found.total) return { answer: { t: t('ai.rep.none') }, rows: 0, links };
    return {
      answer: {
        t: t(a.show === 'no_sum' && !a.status ? 'ai.rep.found_no_sum' : 'ai.rep.found', {
          n: found.total,
        }),
        head: ['cp', 'inn', 'report', 'due', 'status', 'sum', 'left', 'missing'].map((k) =>
          t(`ai.col.${k}`),
        ),
        rows: found.items.map((r) => [
          r.contractor.name,
          r.contractor.inn,
          `${r.type.shortName}, ${r.periodFull}`,
          formatDateRu(r.dueDate) + (r.overdue ? ` (${t('ai.due.over')})` : ''),
          r.act === 'pay' ? t(`status.payment.${r.paymentStatus}`) : t(`status.report.${r.status}`),
          r.act === 'sub' || r.amount === null ? '—' : formatSomWithUnit(r.amount),
          r.act === 'sub' || r.amount === null
            ? '—'
            : formatSomWithUnit(Math.max(0, r.amount - r.paid)),
          missing(r, t),
        ]),
        ...pageNote(found, t),
      },
      rows: found.items.length,
      rowLinks: found.items.map((r) => ctx.link(`/app/reports/all?report=${r.id}`)),
      links,
    };
  },
});
