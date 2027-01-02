import { addDays, formatDateRu, reportWeek } from '@buhuchet/domain';
import { ReportList } from '@buhuchet/shared';
import { z } from 'zod';
import { defineAiTool } from '../tool';
import { pageArg, pageNote } from './common';

/** «Мои сроки» (П5; прототип `aiTools.due`): что сдать до конца недели, вместе с просроченным. */
export const deadlinesTool = defineAiTool({
  name: 'my_deadlines',
  who: 'staff',
  section: 'rep',
  title: 'ai.tool.my_deadlines',
  description:
    'Отчёты, которые сотруднику нужно сдать до конца этой недели или до даты `until`, вместе с просроченными: контрагент, отчёт, срок и чего не хватает. Сначала показывает отчёты, за которые отвечает сам сотрудник; если у него своих нет — все доступные ему. Вызывай на вопросы «что мне сдавать», «какие сроки», «что просрочено».',
  input: z.strictObject({
    until: z.iso
      .date()
      .optional()
      .describe(
        'По какую дату включительно, ГГГГ-ММ-ДД. Без неё — по воскресенье этой недели, а в выходные — следующей',
      ),
    page: pageArg,
  }),
  describe: (a, t) =>
    a.until ? t('ai.args.due', { дата: formatDateRu(a.until) }) : t('ai.args.due_week'),
  async run({ until, page }, ctx) {
    const { t, today, caller } = ctx;
    const to = until ?? reportWeek(today).to;
    const me = caller.access?.subject.employeeId;
    const list = (mine: boolean, overdue = false) =>
      ctx.get(ReportList, '/reports', {
        tab: 'all',
        quick: 'sub',
        sort: 'due.asc',
        size: overdue ? 25 : 50,
        page: overdue ? 1 : page,
        filters: JSON.stringify({
          due: { type: 'date', to: overdue && addDays(today, -1) < to ? addDays(today, -1) : to },
          cpService: { type: 'enum', vals: ['active', 'paused'] },
          ...(mine && me ? { responsible: { type: 'enum', vals: [me] } } : {}),
        }),
      });
    let mine = true;
    let found = await list(true);
    if (!found.total) {
      mine = false;
      found = await list(false);
    }
    const date = formatDateRu(to);
    const links = [{ label: t('ai.link.reports'), url: ctx.link('/app/reports/all') }];
    if (!found.total) return { answer: { t: t('ai.due.none', { дата: date }) }, rows: 0, links };
    const late = (await list(mine, true)).total;
    return {
      answer: {
        t:
          t(mine ? 'ai.due.found' : 'ai.due.found_all', { дата: date, n: found.total }) +
          (late ? ` ${t('ai.due.late', { n: late })}` : ''),
        head: [t('ai.col.cp'), t('ai.col.report'), t('ai.col.due'), t('ai.col.missing')],
        rows: found.items.map((r) => [
          r.contractor.name,
          `${r.type.shortName}, ${r.periodFull}`,
          formatDateRu(r.dueDate) + (r.overdue ? ` (${t('ai.due.over')})` : ''),
          r.act === 'both' && r.amount === null && !r.closedPay
            ? t('ai.due.no_sum')
            : t('ai.due.ready'),
        ]),
        ...pageNote(found, t),
      },
      rows: found.items.length,
      rowLinks: found.items.map((r) => ctx.link(`/app/reports/all?report=${r.id}`)),
      links,
    };
  },
});
