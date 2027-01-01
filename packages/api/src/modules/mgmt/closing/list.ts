import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  accountingSince,
  closingCheck,
  closingMonthNow,
  computedList,
  listClosings,
  monthStats,
  orgMenuSettings,
  readClosedMonths,
  withOrgContext,
  type ComputedColumn,
  type ListTexts,
} from '@buhuchet/db';
import {
  closingProgress,
  formatText,
  monthLabel,
  type AccessSubject,
  type ListSort,
  type MonthSection,
} from '@buhuchet/domain';
import {
  MgmtClosedMonths,
  ClosingList,
  ClosingSummary,
  ListExportParams,
  ListQueryParams,
  ListValues,
  ListValuesQuery,
  type ClosingRow,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../../deps';
import type { AppEnv } from '../../../env';
import { listQueryOf, listQueryResponses } from '../../../errors';
import {
  exportRateResponses,
  withExportSlot,
  xlsxContent,
  xlsxResponse,
} from '../../../lists/export';
import { orgContextOf, requirePermission } from '../../../middleware/access';
import { serverTexts } from '../../l10n/texts';
import {
  clientMoneySeen,
  error,
  inClosing,
  json,
  off,
  rowOf,
  statsOf,
  subjectOf,
  unauthorized,
  VIEW,
  type ClosingScope,
} from './common';

/* Таблица «Закрытие месяца» (прототип v229 `renderMaClose`; правила Н1, О6–О8): строка на месяц, цифры — сейчас. */

const SORT: ListSort = { key: 'month', dir: 'desc' };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Столбцы таблицы: без «Просматривать финансовые операции» денег клиентов в ней нет. */
export function closingColumns(t: ListTexts, clients: boolean): ComputedColumn<ClosingRow>[] {
  const fill = (key: Parameters<ListTexts>[0], p: Record<string, string>) => formatText(t(key), p);
  const section = (s: MonthSection) => t(`mac.sec.${s}`);
  const money = (
    key: string,
    label: string,
    val: (r: ClosingRow) => number | null,
  ): ComputedColumn<ClosingRow> => ({ key, label, type: 'money', val, total: true });
  const count = (
    key: string,
    label: string,
    val: (r: ClosingRow) => number,
  ): ComputedColumn<ClosingRow> => ({ key, label, type: 'int', val });
  const of = (n: number, total: number) => fill('mac.of', { n: String(n), total: String(total) });
  return [
    {
      key: 'doc',
      label: 'mac.col.doc',
      type: 'text',
      val: (r) => fill('mac.doc', { n: String(r.number) }),
    },
    {
      key: 'month',
      label: 'mac.col.month',
      type: 'enum',
      val: (r) => r.month,
      text: (r) => cap(monthLabel(r.month)),
    },
    {
      key: 'state',
      label: 'mac.col.state',
      type: 'enum',
      val: (r) => r.state,
      text: (r) => t(`mac.state.${r.state}`),
    },
    {
      key: 'conditions',
      label: 'mac.col.conditions',
      type: 'text',
      val: (r) => (r.status === 'closed' ? t('mac.met') : of(r.progress.done, r.progress.total)),
    },
    money('in', 'mac.col.in', (r) => r.figures.in),
    money('out', 'mac.col.out', (r) => r.figures.out),
    money('net', 'mac.col.net', (r) => r.figures.net),
    {
      key: 'reports',
      label: 'mac.col.reports',
      type: 'text',
      val: (r) => of(r.figures.reportsDone, r.figures.reportsDone + r.figures.reportsOpen),
    },
    count('tasks', 'mac.col.tasks', (r) => r.figures.tasksDone),
    count('contractors', 'mac.col.contractors', (r) => r.figures.contractors),
    {
      key: 'open',
      label: 'mac.col.open',
      type: 'text',
      val: (r) => r.open.map(section).join(', '),
    },
    { key: 'closedOn', label: 'mac.col.closed_on', type: 'date', val: (r) => r.closedOn },
    { key: 'closedBy', label: 'mac.col.closed_by', type: 'enum', val: (r) => r.closedBy },
    money('inc', 'mac.col.inc', (r) => r.figures.inc),
    money('exp', 'mac.col.exp', (r) => r.figures.exp),
    { ...money('b0', 'mac.col.b0', (r) => r.figures.b0), total: false },
    { ...money('b1', 'mac.col.b1', (r) => r.figures.b1), total: false },
    count('reportsLeft', 'mac.col.reports_left', (r) => r.figures.reportsOpen),
    count('tasksLeft', 'mac.col.tasks_left', (r) => r.figures.tasksLeft),
    count('moved', 'mac.col.moved', (r) => r.moved),
    count('contractorsNew', 'mac.col.contractors_new', (r) => r.figures.contractorsNew),
    ...(clients
      ? [
          money('clIn', 'mac.col.client_in', (r) => r.figures.clIn),
          money('clPay', 'mac.col.client_pay', (r) => r.figures.clPay),
        ]
      : []),
    {
      key: 'drift',
      label: 'mac.col.drift',
      type: 'enum',
      val: (r) => (r.drift ? 'yes' : 'no'),
      text: (r) => t(r.drift ? 'mac.yes' : 'mac.no'),
    },
    { key: 'reason', label: 'mac.col.reason', type: 'text', val: (r) => r.reason },
    count('events', 'mac.col.events', (r) => r.events),
  ];
}

async function listOf(s: ClosingScope, subject: AccessSubject) {
  const all = await listClosings(s.tx);
  const stats = await statsOf(s, all);
  const rows: ClosingRow[] = [];
  for (const c of all) {
    const {
      conditions: _c,
      broken: _b,
      ...row
    } = await rowOf(s, c, all, stats.get(c.month)!, subject);
    rows.push(row);
  }
  return computedList(rows, closingColumns(s.ctx.t, clientMoneySeen(subject, s.features)), SORT);
}

export const listClosingsRoute = createRoute({
  method: 'get',
  path: '/mgmt/closings',
  tags: ['mgmt'],
  summary: 'Документы закрытия месяца',
  middleware: [requirePermission('maView')] as const,
  request: { query: ListQueryParams },
  responses: {
    200: { description: 'Страница списка: по документу на месяц', content: json(ClosingList) },
    ...listQueryResponses,
    401: unauthorized,
    403: VIEW,
  },
});
export function listClosingsHandler(deps: ApiDeps): RouteHandler<typeof listClosingsRoute, AppEnv> {
  return async (c) => {
    const query = listQueryOf(c.req.valid('query'));
    const page = await inClosing(deps, c, async (s) =>
      (await listOf(s, subjectOf(c))).page(s.tx, query),
    );
    c.header('Cache-Control', 'no-store');
    return c.json(
      {
        items: page.rows,
        total: page.total,
        page: page.page,
        size: page.size,
        totals: page.totals,
        ...(page.groups ? { groups: page.groups, rowGroups: page.rowGroups } : {}),
      },
      200,
    );
  };
}

export const closingValuesRoute = createRoute({
  method: 'get',
  path: '/mgmt/closings/values',
  tags: ['mgmt'],
  summary: 'Значения столбца документов закрытия для фильтра',
  middleware: [requirePermission('maView')] as const,
  request: { query: ListValuesQuery },
  responses: {
    200: { description: 'Значения столбца', content: json(ListValues) },
    ...listQueryResponses,
    401: unauthorized,
    403: VIEW,
  },
});
export function closingValuesHandler(
  deps: ApiDeps,
): RouteHandler<typeof closingValuesRoute, AppEnv> {
  return async (c) => {
    const { col, q } = c.req.valid('query');
    const out = await inClosing(deps, c, async (s) =>
      (await listOf(s, subjectOf(c))).values(s.tx, col, q),
    );
    return c.json(out, 200);
  };
}

export const exportClosingsRoute = createRoute({
  method: 'get',
  path: '/mgmt/closings/export',
  tags: ['mgmt'],
  summary: 'Документы закрытия в Excel',
  middleware: [requirePermission('maView'), requirePermission('export')] as const,
  request: { query: ListExportParams },
  responses: {
    200: { description: 'Файл Excel', content: xlsxContent },
    ...listQueryResponses,
    ...exportRateResponses,
    401: unauthorized,
    403: off('«Видеть деньги и отчёты фирмы» или «Выгружать в Excel»'),
  },
});
export function exportClosingsHandler(
  deps: ApiDeps,
): RouteHandler<typeof exportClosingsRoute, AppEnv> {
  return async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const keys = [...new Set(params.cols.split(','))];
    const t = await serverTexts(deps);
    return withExportSlot(deps, c.get('session')!.userId, async () => {
      const out = await inClosing(
        deps,
        c,
        async (s) => (await listOf(s, subjectOf(c))).export(s.tx, query, keys),
        'export',
      );
      return xlsxResponse(c, { title: t('tab.ma.close'), today: deps.clock.now(), t, ...out });
    });
  };
}

export const closedMonthsRoute = createRoute({
  method: 'get',
  path: '/mgmt/closings/months',
  tags: ['mgmt'],
  summary:
    'Какие месяцы закрыты и какие разделы в них открыты: причина у кнопок отчётов, задач и показателей',
  responses: {
    200: {
      description: 'Без цифр, любому сотруднику; «Управленческий учёт» выключен — пусто',
      content: json(MgmtClosedMonths),
    },
    401: unauthorized,
    403: { description: 'Не сотрудник организации', content: error },
  },
});
export function closedMonthsHandler(deps: ApiDeps): RouteHandler<typeof closedMonthsRoute, AppEnv> {
  return async (c) => {
    const org = orgContextOf(c);
    const months = await withOrgContext(deps.db, org, async (tx) => {
      const { features } = await orgMenuSettings(tx, org.orgId);
      return features.mgmt ? [...(await readClosedMonths(tx)).values()] : [];
    });
    c.header('Cache-Control', 'no-store');
    return c.json(
      {
        months: months
          .map((m) => ({ month: m.month, open: [...m.open] }))
          .sort((a, b) => a.month.localeCompare(b.month)),
      },
      200,
    );
  };
}

export const closingSummaryRoute = createRoute({
  method: 'get',
  path: '/mgmt/closings/summary',
  tags: ['mgmt'],
  summary: 'Какой месяц закрывают сейчас и что уже закрыто',
  middleware: [requirePermission('maView')] as const,
  responses: {
    200: {
      description: 'Плашки «Закрытия месяца» и строка «Закрыть месяц» на «Главном»',
      content: json(ClosingSummary),
    },
    401: unauthorized,
    403: VIEW,
  },
});
export function closingSummaryHandler(
  deps: ApiDeps,
): RouteHandler<typeof closingSummaryRoute, AppEnv> {
  return async (c) => {
    const out = await inClosing(deps, c, async ({ tx, ctx }) => {
      const all = await listClosings(tx);
      const done = all.filter((x) => x.status === 'closed');
      const month = await closingMonthNow(tx, ctx.today);
      const stats = await monthStats(tx, [month, ...done.map((x) => x.month)], ctx);
      const since = await accountingSince(tx, ctx.today);
      const { conditions } = await closingCheck(tx, month, stats.get(month)!, { ...ctx, since });
      const sum = (f: 'net' | 'rep') => done.reduce((a, x) => a + stats.get(x.month)!.totals[f], 0);
      return {
        month,
        closingId: all.find((x) => x.month === month)?.id ?? null,
        conditions,
        progress: closingProgress(conditions),
        closed: done.length,
        lastClosed: done.at(-1)?.month ?? null,
        net: sum('net'),
        reports: sum('rep'),
      };
    });
    c.header('Cache-Control', 'no-store');
    return c.json(out, 200);
  };
}
