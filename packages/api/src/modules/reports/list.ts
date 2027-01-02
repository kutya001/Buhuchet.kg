import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  exportReports,
  listReportsPage,
  listReportValues,
  orgMenuSettings,
  reportConfirmPolicy,
  reportMonthOverviewRows,
  reportMonthPlanRows,
  reportSummary,
  withOrgContext,
  type ReportListOptions,
  type ReportRow,
  type ReportWaitingView,
  type Tx,
} from '@buhuchet/db';
import {
  currentPlanMonth,
  hasPermission,
  monthOverview,
  monthOverviewWindow,
  monthPlanGroup,
  monthPlanItem,
  monthPlanQuick,
  reportWeek,
  CAL_PLACE_ON,
  CAL_RANGE_MAX_DAYS,
  calSliceRead,
  diffDays,
  type AccessSubject,
} from '@buhuchet/domain';
import {
  ListExportParams,
  ListQueryParams,
  ListValues,
  ListValuesQuery,
  ReportList,
  ReportMonthOverview,
  ReportMonthOverviewQuery,
  ReportMonthQuery,
  ReportMonthSummary,
  ReportTabCounts,
  ReportTabParam,
  type ReportRow as ReportRowBody,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { z } from 'zod';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, listQueryOf, listQueryResponses } from '../../errors';
import { exportRateResponses, withExportSlot, xlsxContent, xlsxResponse } from '../../lists/export';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { serverTexts } from '../l10n/texts';
import { subjectOf, todayOf } from '../contractors/common';
import { error, reportScopeOf } from './common';

/*
 * Список отчётов (прототип modules/reports.js: repGrid, repTabs, renderReports; экран — задача 2.13):
 * вкладки «В этом месяце» (`tab=week`, с плашкой «На этой неделе» — `wk=1`; доработки 03.12.2026),
 * «Просрочено», «Ожидают подтверждения», «Все отчёты», быстрый фильтр «Все /
 * Сдать / Уплатить»; список дня вкладки «Календарь» (`tab=calendar&day=…`, задача 2.15); отчёты месяца
 * вкладки «По месяцам» (`tab=months&month=…`, прототип v90 modules/report-months.js) и итог месяца;
 * прежние версии уточнённых не показываются; область — п. А-2.
 */

const noView = {
  description: 'Нет права «Просматривать отчёты»; вкладка «Календарь» при выключенном календаре',
  content: error,
};

/**
 * «Ожидают подтверждения» (прототип repWaitList): тому, кто может подтверждать, — все в области,
 * остальным — только отчёты, где он ответственный.
 */
function waitingView(subject: AccessSubject, confirm: boolean): ReportWaitingView {
  if (hasPermission(subject, 'repConfirm')) return { confirm, own: null };
  // Без сотрудника (администратор платформы сюда не попадает) своих отчётов нет.
  return { confirm: confirm && !!subject.employeeId, own: subject.employeeId };
}

type TabQuery = z.infer<typeof ReportTabParam>;

async function listOptions(
  deps: ApiDeps,
  c: Context<AppEnv>,
  tx: Tx,
  q: TabQuery,
): Promise<ReportListOptions> {
  const subject = subjectOf(c);
  const [policy, settings] = await Promise.all([
    reportConfirmPolicy(tx, orgContextOf(c).orgId),
    orgMenuSettings(tx, orgContextOf(c).orgId),
  ]);
  // Срез, его значения фильтров и Excel закрыты вместе с «Календарём отчётов» — раньше проверки
  // периода: у выключенной функции ответ один.
  if (q.tab === 'calendar' && !settings.features.calendar) {
    apiFail(403, 'calendar_off', 'Календарь отчётов выключен в учётной политике');
  }
  // Период — либо прежний `day`, либо `from` и `to`, не вперемешку.
  if (q.day && (q.from || q.to)) {
    apiFail(400, 'validation_failed', 'Укажите период календаря', { field: 'day' });
  }
  const from = q.from ?? q.day;
  const to = q.to ?? q.day;
  if (q.tab === 'calendar' && (!from || !to)) {
    apiFail(400, 'validation_failed', 'Укажите период календаря', { field: 'from' });
  }
  if (
    q.tab === 'calendar' &&
    from &&
    to &&
    (from > to || diffDays(to, from) >= CAL_RANGE_MAX_DAYS)
  ) {
    apiFail(400, 'calendar_range', 'Период календаря — не длиннее 6 недель', { field: 'to' });
  }
  if (q.tab === 'months' && !q.month) {
    apiFail(400, 'validation_failed', 'Укажите месяц отчётов', { field: 'month' });
  }
  return {
    t: await serverTexts(deps),
    today: todayOf(deps),
    scope: reportScopeOf(subject),
    tab: q.tab,
    quick: q.quick,
    waiting: waitingView(subject, policy.confirm),
    contractorId: q.contractorId ?? null,
    taxpay: settings.features.taxpay,
    // Прежний `day` — день без «Фильтров»: виды события по умолчанию.
    ...(q.tab === 'calendar' && from && to
      ? {
          cal: {
            ...calSliceRead('rep', {
              ...q,
              from,
              to,
              ck: q.ck ?? CAL_PLACE_ON.rep.join(','),
            }),
            me: subject.employeeId,
          },
        }
      : {}),
    ...(q.tab === 'months' && q.month ? { month: q.month } : {}),
    // Плашка «На этой неделе» — фильтр только вкладки «В этом месяце» (прототип v186 `S.repWk`).
    ...(q.tab === 'week' && q.wk ? { week: 'plate' as const } : {}),
  };
}

/** Строка для ответа API: моменты — строкой ISO. */
export function reportRowBody<T extends ReportRow>(
  r: T,
): Omit<T, 'audit' | 'submittedAt' | 'confirmedAt' | 'lastStatus'> & ReportRowBody {
  return {
    ...r,
    submittedAt: r.submittedAt?.toISOString() ?? null,
    confirmedAt: r.confirmedAt?.toISOString() ?? null,
    lastStatus: r.lastStatus ? { at: r.lastStatus.at.toISOString(), by: r.lastStatus.by } : null,
    audit: {
      createdAt: r.audit.createdAt.toISOString(),
      createdBy: r.audit.createdBy,
      updatedAt: r.audit.updatedAt.toISOString(),
      updatedBy: r.audit.updatedBy,
    },
  };
}

export const listReportsRoute = createRoute({
  method: 'get',
  path: '/reports',
  tags: ['reports'],
  summary: 'Отчёты: страница списка',
  middleware: [requirePermission('repView')] as const,
  request: { query: ListQueryParams.extend(ReportTabParam.shape) },
  responses: {
    200: {
      description:
        'Страница списка отчётов в области сотрудника: сортировка (по умолчанию — от новых к старым по «Создано»), страница, фильтры, поиск и группы — на сервере',
      content: { 'application/json': { schema: ReportList } },
    },
    ...listQueryResponses,
    401: { description: 'Нет входа', content: error },
    403: noView,
  },
});

export function listReportsHandler(deps: ApiDeps): RouteHandler<typeof listReportsRoute, AppEnv> {
  return async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const page = await withOrgContext(deps.db, orgContextOf(c), async (tx) =>
      listReportsPage(tx, query, await listOptions(deps, c, tx, params)),
    );
    return c.json(
      {
        items: page.rows.map(reportRowBody),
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

export const reportTabCountsRoute = createRoute({
  method: 'get',
  path: '/reports/tab-counts',
  tags: ['reports'],
  summary: 'Счётчики вкладок, плашек и быстрого фильтра модуля «Отчеты для сдачи»',
  middleware: [requirePermission('repView')] as const,
  responses: {
    200: {
      description:
        'Просрочено, на этой неделе, в этом месяце, ожидают подтверждения, сдано в этом месяце, к уплате за месяц и числа «Все / Сдать / Уплатить» каждой вкладки — в области сотрудника',
      content: { 'application/json': { schema: ReportTabCounts } },
    },
    401: { description: 'Нет входа', content: error },
    403: noView,
  },
});

export function reportTabCountsHandler(
  deps: ApiDeps,
): RouteHandler<typeof reportTabCountsRoute, AppEnv> {
  return async (c) => {
    const subject = subjectOf(c);
    const today = todayOf(deps);
    const body = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const [policy, settings] = await Promise.all([
        reportConfirmPolicy(tx, orgContextOf(c).orgId),
        orgMenuSettings(tx, orgContextOf(c).orgId),
      ]);
      const summary = await reportSummary(tx, {
        scope: reportScopeOf(subject),
        today,
        waiting: waitingView(subject, policy.confirm),
        taxpay: settings.features.taxpay,
        past: subject.isOwner,
      });
      const week = reportWeek(today);
      return {
        ...summary,
        month: `${today.slice(0, 7)}-01`,
        weekFrom: week.from,
        weekTo: week.to,
        waitDays: policy.waitDays,
      };
    });
    return c.json(body, 200);
  };
}

export const reportMonthSummaryRoute = createRoute({
  method: 'get',
  path: '/reports/month-summary',
  tags: ['reports'],
  summary: 'Итог месяца вкладки «По месяцам»: что сдать и оплатить за месяц',
  middleware: [requirePermission('repView')] as const,
  request: { query: ReportMonthQuery },
  responses: {
    200: {
      description:
        'Сколько контрагентов, сколько нужно сдать и уплатить за месяц и сколько сделано, суммы, просрочки, сроки и числа «Все / Сдать / Уплатить» — в области сотрудника',
      content: { 'application/json': { schema: ReportMonthSummary } },
    },
    400: { description: 'Месяц не в виде ГГГГ-ММ', content: error },
    401: { description: 'Нет входа', content: error },
    403: noView,
  },
});

/**
 * Итог месяца (прототип v90 `rmRender`: строка под заголовком месяца и числа плашек): отчёты месяца в
 * области сотрудника читает база, считает одно правило домена — то же, что в карточке контрагента.
 */
export function reportMonthSummaryHandler(
  deps: ApiDeps,
): RouteHandler<typeof reportMonthSummaryRoute, AppEnv> {
  return async (c) => {
    const { month } = c.req.valid('query');
    const subject = subjectOf(c);
    const today = todayOf(deps);
    const body = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const { features } = await orgMenuSettings(tx, orgContextOf(c).orgId);
      const rows = await reportMonthPlanRows(tx, {
        scope: reportScopeOf(subject),
        today,
        taxpay: features.taxpay,
        month,
      });
      const { items: _items, ...totals } = monthPlanGroup(
        month,
        rows.map((r) => monthPlanItem(r, { taxpay: features.taxpay })),
      );
      const quick = (q: 'all' | 'sub' | 'pay') => rows.filter((r) => monthPlanQuick(r, q)).length;
      return {
        ...totals,
        contractors: new Set(rows.map((r) => r.contractorId)).size,
        quick: { all: quick('all'), sub: quick('sub'), pay: quick('pay') },
      };
    });
    return c.json(body, 200);
  };
}

export const reportMonthOverviewRoute = createRoute({
  method: 'get',
  path: '/reports/month-overview',
  tags: ['reports'],
  summary: 'Обзор «Какие отчёты в каком месяце» вкладки «По месяцам»',
  middleware: [requirePermission('repView')] as const,
  request: { query: ReportMonthOverviewQuery },
  responses: {
    200: {
      description:
        '12 месяцев вокруг выбранного: по каждому виду отчётов — сколько отчётов в месяце, сколько закрыто и просрочено, в области сотрудника и с плашкой «Все / Сдать / Уплатить»',
      content: { 'application/json': { schema: ReportMonthOverview } },
    },
    400: { description: 'Месяц не в виде ГГГГ-ММ или неизвестная плашка', content: error },
    401: { description: 'Нет входа', content: error },
    403: noView,
  },
});

/**
 * Обзор месяцев (доработки 29.11.2026, «Отчеты для сдачи», п. 3; прототип v176 `rmOvHtml`): окно и
 * клетки считает правило домена `monthOverview` по отчётам окна в области списков отчётов — то же
 * правило месяца и «закрыто», что у итога месяца.
 */
export function reportMonthOverviewHandler(
  deps: ApiDeps,
): RouteHandler<typeof reportMonthOverviewRoute, AppEnv> {
  return async (c) => {
    const { month, quick } = c.req.valid('query');
    const subject = subjectOf(c);
    const today = todayOf(deps);
    const now = currentPlanMonth(today);
    const months = monthOverviewWindow(month, now);
    const body = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const { features } = await orgMenuSettings(tx, orgContextOf(c).orgId);
      const rows = await reportMonthOverviewRows(tx, {
        scope: reportScopeOf(subject),
        today,
        taxpay: features.taxpay,
        from: months[0] ?? month,
        to: months[months.length - 1] ?? month,
      });
      return monthOverview(rows, { months, taxpay: features.taxpay, quick });
    });
    return c.json({ month, now, ...body }, 200);
  };
}

export const reportValuesRoute = createRoute({
  method: 'get',
  path: '/reports/values',
  tags: ['reports'],
  summary: 'Значения столбца списка отчётов для фильтра',
  middleware: [requirePermission('repView')] as const,
  request: { query: ListValuesQuery.extend(ReportTabParam.shape) },
  responses: {
    200: {
      description: 'Значения столбца с подписью и числом отчётов в области и вкладке',
      content: { 'application/json': { schema: ListValues } },
    },
    ...listQueryResponses,
    401: { description: 'Нет входа', content: error },
    403: noView,
  },
});

export function reportValuesHandler(deps: ApiDeps): RouteHandler<typeof reportValuesRoute, AppEnv> {
  return async (c) => {
    const { col, q, ...tab } = c.req.valid('query');
    const values = await withOrgContext(deps.db, orgContextOf(c), async (tx) =>
      listReportValues(tx, col, await listOptions(deps, c, tx, tab), q),
    );
    return c.json(values, 200);
  };
}

export const exportReportsRoute = createRoute({
  method: 'get',
  path: '/reports/export',
  tags: ['reports'],
  summary: 'Отчёты в Excel',
  middleware: [requirePermission('repView'), requirePermission('export')] as const,
  request: { query: ListExportParams.extend(ReportTabParam.shape) },
  responses: {
    200: {
      description: 'Файл Excel со всеми отчётами под поиском и фильтрами в области сотрудника',
      content: xlsxContent,
    },
    ...listQueryResponses,
    ...exportRateResponses,
    401: { description: 'Нет входа', content: error },
    403: {
      description: 'Нет права «Просматривать отчёты» или «Выгружать в Excel»',
      content: error,
    },
  },
});

export function exportReportsHandler(
  deps: ApiDeps,
): RouteHandler<typeof exportReportsRoute, AppEnv> {
  return async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const keys = [...new Set(params.cols.split(','))];
    return withExportSlot(deps, c.get('session')!.userId, async () => {
      const t = await serverTexts(deps);
      const result = await withOrgContext(
        deps.db,
        { ...orgContextOf(c), kind: 'export' },
        async (tx) => exportReports(tx, query, keys, await listOptions(deps, c, tx, params)),
      );
      return xlsxResponse(c, {
        title: t('nav.reports'),
        today: deps.clock.now(),
        columns: result.columns,
        rows: result.rows,
        more: result.more,
        total: result.total,
        t,
      });
    });
  };
}
