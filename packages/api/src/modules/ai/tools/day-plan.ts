import {
  addDays,
  formatDateRu,
  formatSomWithUnit,
  OPEN_REPORT_STATUSES,
  type AiSection,
} from '@buhuchet/domain';
import { ContractorList, ReportList, TaskList } from '@buhuchet/shared';
import { z } from 'zod';
import { refusalOf } from '../run-tool';
import { defineAiTool, type AiToolContext } from '../tool';

/*
 * «Мой план на день» (доработки 25.12.2026, П16; прототип v221 `aiTools.day`): сроки, отчёты без суммы, задачи и
 * долги одним ответом. Закрытый раздел не прячет остальные: его части нет, причина названа.
 */

const DAYS = 7;
/** Строк каждой части в плане; список экрана отдаёт не меньше страницы — берём её начало. */
const MAX = { reports: 15, tasks: 10, debts: 5 };
const PAGE = 25;

/** Строка плана: что, подробно, срок или сумма — и ссылка на карточку. */
interface Item {
  cells: [string, string, string];
  url: string;
}

const enumOf = (vals: readonly string[]) => ({ type: 'enum', vals });

/** Сначала своё: своих строк нет — все доступные (прототип `aiMineFirst`). */
async function mineFirst<T>(me: string, get: (mine: object) => Promise<T[]>): Promise<T[]> {
  const mine = await get({ responsible: enumOf([me]) });
  return mine.length ? mine : get({});
}

async function reportItems(ctx: AiToolContext, me: string, till: string): Promise<Item[]> {
  const { t } = ctx;
  const rows = await mineFirst(me, async (mine) => {
    const { items } = await ctx.get(ReportList, '/reports', {
      tab: 'all',
      sort: 'due.asc',
      size: PAGE,
      filters: JSON.stringify({
        status: enumOf([...OPEN_REPORT_STATUSES]),
        act: enumOf(['sub', 'both']),
        cpService: enumOf(['active', 'paused']),
        due: { type: 'date', to: till },
        ...mine,
      }),
    });
    return items;
  });
  return rows.slice(0, MAX.reports).map((r) => ({
    cells: [
      r.overdue
        ? t('ai.day.late')
        : r.act === 'both' && r.amount === null && !r.closedPay
          ? t('ai.day.no_sum')
          : t('ai.day.submit'),
      `${r.type.shortName || r.type.name}, ${r.contractor.name}`,
      formatDateRu(r.dueDate),
    ],
    url: ctx.link(`/app/reports/all?report=${r.id}`),
  }));
}

async function taskItems(ctx: AiToolContext, till: string): Promise<Item[]> {
  const { items } = await ctx.get(TaskList, '/tasks', {
    tab: 'mine',
    sort: 'date.asc',
    size: PAGE,
    filters: JSON.stringify({ open: enumOf(['yes']), date: { type: 'date', to: till } }),
  });
  return items.slice(0, MAX.tasks).map((r) => ({
    cells: [ctx.t('ai.day.task'), r.title, formatDateRu(r.dueDate)],
    url: ctx.link(`/app/tasks/mine?task=${r.id}`),
  }));
}

async function debtItems(ctx: AiToolContext, me: string): Promise<Item[]> {
  const rows = await mineFirst(me, async (mine) => {
    const { items } = await ctx.get(ContractorList, '/contractors', {
      tab: 'debtors',
      sort: 'debt.desc',
      size: PAGE,
      filters: JSON.stringify(mine),
    });
    return items;
  });
  return rows.slice(0, MAX.debts).map((r) => ({
    cells: [ctx.t('ai.day.debt'), r.name, formatSomWithUnit(r.feeDebt ?? 0)],
    url: ctx.link(`/app/cps/all?contractor=${r.id}`),
  }));
}

export const dayPlanTool = defineAiTool({
  name: 'my_day_plan',
  who: 'staff',
  section: 'day',
  title: 'ai.tool.my_day_plan',
  description:
    'План сотрудника на день одним ответом: отчёты, которые пора сдать на этой неделе или без суммы, его задачи и долги клиентов за обслуживание, со ссылками. Вызывай на «составь мой план на день», «что мне сегодня делать».',
  input: z.strictObject({}),
  describe: (_, t) => t('ai.args.day', { n: DAYS }),
  async run(_, ctx) {
    const { deps, caller, t, today } = ctx;
    const me = caller.access!.subject.employeeId;
    const till = addDays(today, DAYS);
    const parts = [
      {
        section: 'rep',
        read: () => reportItems(ctx, me, till),
        link: { label: t('ai.link.reports'), path: '/app/reports/week' },
      },
      {
        section: 'tasks',
        read: () => taskItems(ctx, till),
        link: { label: t('ai.link.tasks'), path: '/app/tasks/mine' },
      },
      {
        section: 'fee',
        read: () => debtItems(ctx, me),
        link: { label: t('ai.link.debtors'), path: '/app/cps/debtors' },
      },
    ] satisfies { section: AiSection; read: () => Promise<Item[]>; link: object }[];
    const items: Item[] = [];
    const hidden: string[] = [];
    const links: { label: string; url: string }[] = [];
    for (const { section, read, link } of parts) {
      const why = await refusalOf(deps, caller, { who: 'staff', section }, t);
      if (why) {
        const reason = why.charAt(0).toLowerCase() + why.slice(1).replace(/\.$/, '');
        hidden.push(`${t(`ai.day.part.${section}`)}: ${reason}`);
        continue;
      }
      items.push(...(await read()));
      links.push({ label: link.label, url: ctx.link(link.path) });
    }
    return {
      answer: {
        t: items.length
          ? t('ai.day.found', { дата: formatDateRu(today), n: items.length })
          : t('ai.day.none'),
        ...(items.length && {
          head: [t('ai.col.what'), t('ai.day.col.about'), t('ai.day.col.when')],
          rows: items.map((x) => x.cells),
        }),
        ...(hidden.length && { x: t('ai.day.hidden', { что: hidden.join('; ') }) }),
      },
      rows: items.length,
      rowLinks: items.map((x) => x.url),
      links,
    };
  },
});
