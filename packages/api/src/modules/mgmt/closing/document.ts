import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  closingContractors,
  closingEvents,
  closingKpi,
  closingOps,
  closingReports,
  closingTasks,
  getClosing,
  listClosings,
  movedTasksOf,
  openSections,
} from '@buhuchet/db';
import {
  closingBrokenShown,
  formatText,
  hasPermission,
  MONTH_SECTIONS,
  monthLabel,
  RecordNotFoundError,
  type MonthSection,
  type YearMonth,
} from '@buhuchet/domain';
import {
  ClosingCard,
  ClosingHistory,
  ClosingIdParam,
  ClosingTab,
  ClosingTabParam,
  ClosingTabQuery,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../../deps';
import type { AppEnv } from '../../../env';
import { exportRateResponses, withExportSlot, xlsxContent } from '../../../lists/export';
import { buildXlsx, XLSX_TYPE, type XlsxCell } from '../../../lists/xlsx';
import { requirePermission } from '../../../middleware/access';
import { scopeSqlOf } from '../../contractors/common';
import { kpiScopeOf } from '../../kpi/common';
import { serverTexts } from '../../l10n/texts';
import { reportScopeOf } from '../../reports/common';
import { taskAccessOf } from '../../tasks/common';
import {
  clientMoneySeen,
  diffOf,
  inClosing,
  json,
  notFound,
  off,
  rowOf,
  statsOf,
  subjectOf,
  unauthorized,
  VIEW,
  type ClosingScope,
  type Features,
} from './common';

/*
 * Документ закрытия (прототип v229 `mcDlg`, `mcSec`, `mcHistDlg`, `mcXls`; правила Н2, Н3, Н5, О1–О4). Цифры — по
 * всей организации, строки за ними — только те, что сотрудник видит в самих модулях.
 */

/** Какие переключатели есть у организации: раздел выключенной функции не показывается. */
const sectionsOf = (f: Features): MonthSection[] =>
  MONTH_SECTIONS.filter((s) =>
    s === 'task' ? f.tasks : s === 'kpi' ? f.indicators : s === 'fin' ? f.taxpay : true,
  );

/** Причина переноса: по ней перенос виден в истории задачи и в документе. */
export const moveReason = (t: (key: 'mac.move.reason') => string, month: YearMonth): string =>
  formatText(t('mac.move.reason'), { month: monthLabel(month) });

async function load(s: ClosingScope, id: string) {
  const all = await listClosings(s.tx);
  const c = all.find((x) => x.id === id);
  if (!c) throw new RecordNotFoundError('month_closing', id);
  const stats = (await statsOf(s, [c])).get(c.month)!;
  return { all, c, stats };
}

export const closingCardRoute = createRoute({
  method: 'get',
  path: '/mgmt/closings/{id}',
  tags: ['mgmt'],
  summary: 'Документ закрытия месяца',
  middleware: [requirePermission('maView')] as const,
  request: { params: ClosingIdParam },
  responses: {
    200: {
      description: 'Условия, итоги, доступ по разделам, что изменилось',
      content: json(ClosingCard),
    },
    401: unauthorized,
    403: VIEW,
    404: notFound,
  },
});
export function closingCardHandler(deps: ApiDeps): RouteHandler<typeof closingCardRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const subject = subjectOf(c);
    const out = await inClosing(deps, c, async (s) => {
      const { all, c: d, stats } = await load(s, id);
      const { broken, conditions, ...row } = await rowOf(s, d, all, stats, subject);
      const closed = d.status === 'closed';
      const w = stats.work;
      const clients = clientMoneySeen(subject, s.features);
      return {
        ...row,
        closedAt: closed ? (d.closedAt?.toISOString() ?? null) : null,
        conditions,
        broken: closed ? closingBrokenShown(broken, openSections(d)) : [],
        diff: diffOf(d, stats, clients),
        access: closed
          ? sectionsOf(s.features).map((section) => {
              const a = d.access[section];
              return {
                section,
                open: a ? { by: d.accessBy[section] ?? '', at: a.at, reason: a.reason } : null,
              };
            })
          : [],
        counts: {
          ops: stats.ledger.length,
          reports: w.reportsDone + w.reportsOpen + w.reportsNotRequired,
          tasks: w.tasksLeft + w.tasksDone,
          contractors: w.contractors,
        },
        payMissing: conditions.some((x) => x.key === 'pay' && !x.ok),
        can: {
          close: hasPermission(subject, 'maClose'),
          open: subject.isOwner,
          edit: hasPermission(subject, 'maEdit'),
          pay: hasPermission(subject, 'payView'),
          clients,
          tasks: s.features.tasks,
          kpi: s.features.indicators,
        },
      };
    });
    c.header('Cache-Control', 'no-store');
    return c.json(out, 200);
  };
}

export const closingTabRoute = createRoute({
  method: 'get',
  path: '/mgmt/closings/{id}/tabs/{tab}',
  tags: ['mgmt'],
  summary: 'Строки раздела документа закрытия',
  middleware: [requirePermission('maView')] as const,
  request: { params: ClosingTabParam, query: ClosingTabQuery },
  responses: {
    200: {
      description:
        'Первые 40 строк или все; видны по правам самих модулей, остальные — только числом',
      content: json(ClosingTab),
    },
    401: unauthorized,
    403: VIEW,
    404: notFound,
  },
});
export function closingTabHandler(deps: ApiDeps): RouteHandler<typeof closingTabRoute, AppEnv> {
  return async (c) => {
    const { id, tab } = c.req.valid('param');
    const all = c.req.valid('query').all === '1';
    const subject = subjectOf(c);
    const t = await serverTexts(deps);
    const out = await inClosing(deps, c, async (s): Promise<ClosingTab> => {
      const { c: d, stats } = await load(s, id);
      const w = stats.work;
      switch (tab) {
        case 'exp':
          return {
            tab,
            expenses: stats.profit.expenses,
            income: stats.profit.groups,
            expense: stats.totals.exp,
            earned: stats.totals.inc,
          };
        case 'ops':
          return {
            tab,
            ops: closingOps(stats.ledger, all),
            in: stats.totals.in,
            out: stats.totals.out,
          };
        case 'rep': {
          const scope = hasPermission(subject, 'repView') ? reportScopeOf(subject) : null;
          const lists = await closingReports(
            s.tx,
            d.month,
            { scope, features: s.ctx.features, all, t },
            stats,
          );
          return {
            tab,
            ...lists,
            submitted: w.reportsDone - w.reportsWaiting,
            notRequired: w.reportsNotRequired,
          };
        }
        case 'task': {
          // Функция выключена — задач в документе нет, как нет их в условиях и итогах.
          const scope = s.features.tasks ? taskAccessOf(subject) : null;
          const lists = await closingTasks(s.tx, d.month, { scope, all }, stats);
          const moved = s.features.tasks
            ? await movedTasksOf(s.tx, d, moveReason(t, d.month), scope ?? undefined)
            : [];
          return { tab, ...lists, moved };
        }
        case 'kpi': {
          const scope = hasPermission(subject, 'kpiView') ? kpiScopeOf(subject) : null;
          return {
            tab,
            kpi: await closingKpi(s.tx, d.month, stats.kpi, { scope, all }),
            filled: stats.kpi.filled.size,
            need: stats.kpi.need.length,
          };
        }
        case 'cp': {
          const scope = hasPermission(subject, 'cpView') ? scopeSqlOf(subject) : null;
          const { gone, ...contractors } = await closingContractors(
            s.tx,
            d.month,
            { scope, all },
            stats,
          );
          return { tab, contractors, fresh: w.contractorsNew, gone };
        }
      }
    });
    c.header('Cache-Control', 'no-store');
    return c.json(out, 200);
  };
}

export const closingHistoryRoute = createRoute({
  method: 'get',
  path: '/mgmt/closings/{id}/history',
  tags: ['mgmt'],
  summary: '«История документа» закрытия',
  middleware: [requirePermission('maView')] as const,
  request: { params: ClosingIdParam },
  responses: {
    200: {
      description: 'Создан, закрыт, открыт с причиной, доступ по разделам, новые итоги',
      content: json(ClosingHistory),
    },
    401: unauthorized,
    403: VIEW,
    404: notFound,
  },
});
export function closingHistoryHandler(
  deps: ApiDeps,
): RouteHandler<typeof closingHistoryRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const subject = subjectOf(c);
    const out = await inClosing(deps, c, async ({ tx, features }) => {
      const d = await getClosing(tx, id);
      const clients = clientMoneySeen(subject, features);
      const created = {
        id: d.id,
        at: d.createdAt.toISOString(),
        kind: 'created' as const,
        by: d.createdBy,
        section: null,
        reason: '',
        diff: [],
      };
      return {
        month: d.month,
        items: [
          created,
          ...(await closingEvents(tx, d)).map((e) => ({
            ...e,
            at: e.at.toISOString(),
            diff: e.diff.filter((x) => clients || (x.key !== 'clIn' && x.key !== 'clPay')),
          })),
        ],
      };
    });
    c.header('Cache-Control', 'no-store');
    return c.json(out, 200);
  };
}

export const closingFileRoute = createRoute({
  method: 'get',
  path: '/mgmt/closings/{id}/export',
  tags: ['mgmt'],
  summary: '«Документ в Excel»',
  middleware: [requirePermission('maView'), requirePermission('export')] as const,
  request: { params: ClosingIdParam },
  responses: {
    200: { description: 'Файл Excel: итоги месяца и расходы по статьям', content: xlsxContent },
    ...exportRateResponses,
    401: unauthorized,
    403: off('«Видеть деньги и отчёты фирмы» или «Выгружать в Excel»'),
    404: notFound,
  },
});
export function closingFileHandler(deps: ApiDeps): RouteHandler<typeof closingFileRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const subject = subjectOf(c);
    const t = await serverTexts(deps);
    return withExportSlot(deps, c.get('session')!.userId, async () => {
      const { month, rows } = await inClosing(
        deps,
        c,
        async (s) => {
          const { all, c: d, stats } = await load(s, id);
          const row = await rowOf(s, d, all, stats, subject);
          const f = row.figures;
          const som = (n: number) => n / 100;
          const rows: XlsxCell[][] = [
            [t('mac.col.state'), t(`mac.state.${row.state}`)],
            [
              t('mac.col.open'),
              row.open.map((x) => t(`mac.sec.${x}`)).join(', ') || t('mac.xls.none'),
            ],
            [t('mac.col.net'), som(f.net)],
            [t('mac.sn.inc'), som(f.inc)],
            [t('mac.sn.exp'), som(f.exp)],
            [t('mac.sum.b0'), som(f.b0)],
            [t('mac.sn.in'), som(f.in)],
            [t('mac.sn.out'), som(f.out)],
            [t('mac.sum.b1'), som(f.b1)],
            [t('mac.sum.contractors'), f.contractors],
            [t('mac.sum.contractors_new_full'), f.contractorsNew],
            [t('mac.sn.rep'), f.reportsDone],
            [t('mac.sum.reports_na'), f.reportsNotRequired],
            [t('mac.sn.rep_left'), f.reportsOpen],
            [t('mac.sn.task'), f.tasksDone],
            [t('mac.sum.tasks_left'), f.tasksLeft],
            [t('mac.sum.moved'), row.moved],
            [t('mac.sn.kpi'), f.kpiFilled],
            ...stats.profit.expenses.map((e): XlsxCell[] => [
              formatText(t('mac.xls.expense'), { name: e.name }),
              som(e.sum),
            ]),
          ];
          return { month: d.month, rows };
        },
        'export',
      );
      const title = formatText(t('mac.xls.title'), { month: monthLabel(month) });
      const file = await buildXlsx(
        title,
        [
          { title: t('mac.xls.name'), kind: 'text' },
          { title: t('mac.xls.value'), kind: 'text' },
        ],
        rows,
      );
      return c.body(new Uint8Array(file), 200, {
        'content-type': XLSX_TYPE,
        'content-disposition': `attachment; filename="export.xlsx"; filename*=UTF-8''${encodeURIComponent(`${title}.xlsx`)}`,
        'cache-control': 'no-store',
        'x-export-rows': String(rows.length),
        'x-export-more': '0',
      });
    });
  };
}
