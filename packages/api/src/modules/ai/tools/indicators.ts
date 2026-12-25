import { addMonths, indicatorValueText, monthLabel } from '@buhuchet/domain';
import { KpiMonth, KpiPeriodRow, listPageSchema } from '@buhuchet/shared';
import { z } from 'zod';
import { defineAiTool } from '../tool';
import { pageArg, pageNote } from './common';
import { contractorArg, monthArg, oneContractor } from './find-contractor';

const KpiPeriodList = listPageSchema(KpiPeriodRow);

/** «Показатели за месяц» (П5; прототип `aiTools.kpiget`): сколько заполнено и сами значения. */
export const indicatorsTool = defineAiTool({
  name: 'indicators',
  who: 'staff',
  section: 'kpi',
  title: 'ai.tool.indicators',
  description:
    'Показатели контрагентов за месяц (выручка, число сотрудников и другие, какие завела фирма): значения, что не заполнено и сколько контрагентов заполнено. Без месяца — прошлый месяц.',
  input: z.strictObject({
    month: monthArg.optional(),
    contractor: contractorArg.optional(),
    only_empty: z.boolean().default(false).describe('Только незаполненные показатели'),
    page: pageArg,
  }),
  describe: (a, t) =>
    [
      a.month ? monthLabel(a.month) : t('ai.args.last_month'),
      a.contractor,
      a.only_empty ? t('ai.kpi.only_empty') : '',
    ]
      .filter(Boolean)
      .join(', '),
  async run(a, ctx) {
    const { t } = ctx;
    const month = a.month ?? addMonths(ctx.today.slice(0, 7), -1);
    const { stats } = await ctx.get(KpiMonth, '/kpi/month', { month });
    const cp = a.contractor ? await oneContractor(ctx, a.contractor) : null;
    const found = await ctx.get(KpiPeriodList, '/kpi/period', {
      from: month,
      to: month,
      size: 50,
      page: a.page,
      filters: JSON.stringify({
        ...(cp ? { cp: { type: 'text', q: cp.name } } : {}),
        ...(a.only_empty ? { fs: { type: 'enum', vals: ['gaps'] } } : {}),
      }),
    });
    const items = cp ? found.items.filter((r) => r.contractorId === cp.id) : found.items;
    const links = [{ label: t('ai.link.kpi'), url: ctx.link('/app/kpi/month') }];
    const { x } = pageNote(found, t);
    return {
      answer: {
        t: [
          cp
            ? t('ai.kpi.one', { кто: cp.name, месяц: monthLabel(month) })
            : t('ai.kpi.month', {
                месяц: monthLabel(month),
                есть: stats.filled,
                всего: stats.all,
                нет: stats.empty,
              }),
          items.length ? '' : t('ai.kpi.none'),
        ]
          .filter(Boolean)
          .join(' '),
        ...(items.length
          ? {
              head: ['cp', 'indicator', 'value'].map((k) => t(`ai.col.${k}`)),
              rows: items.map((r) => [
                r.contractorName,
                r.indicatorName,
                r.values[0] == null
                  ? t(r.empty[0] ? 'ai.kpi.empty' : 'ai.kpi.no_need')
                  : indicatorValueText(r, r.values[0]),
              ]),
            }
          : {}),
        // Похожее название отсеяли после выборки — «строки X–Y из N» считали бы и его.
        ...(x && items.length === found.items.length ? { x } : {}),
      },
      rows: items.length,
      rowLinks: items.map((r) => ctx.link(`/app/cps/all?contractor=${r.contractorId}`)),
      links: cp
        ? [
            { label: t('ai.link.card'), url: ctx.link(`/app/cps/all?contractor=${cp.id}`) },
            ...links,
          ]
        : links,
    };
  },
});
