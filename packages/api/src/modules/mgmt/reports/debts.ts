import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  exportFirmDebts,
  firmDebtSummary,
  firmDebtValues,
  firmLoans,
  listFirmDebts,
} from '@buhuchet/db';
import {
  ListExportParams,
  ListQueryParams,
  ListValues,
  ListValuesQuery,
  MgmtDebtList,
  MgmtDebtSideParam,
  MgmtDebtSummary,
  MgmtEntries,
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
import { requirePermission } from '../../../middleware/access';
import { denied, inMgmt, json } from './common';

/*
 * «Долги» (доработки 01.01.2027, И5, О6, О7; прототип v229 modules/mgmt-main.js `renderMaDebt`): карточки и
 * просроченное, таблица «кто — за что — сколько». Сотрудники по именам — только с «Видеть зарплату всех».
 */

const tags = ['mgmt'];
const maView = requirePermission('maView');

export const debtSummaryRoute = createRoute({
  method: 'get',
  path: '/mgmt/debts/summary',
  tags,
  summary: 'Долги: вам должны, вы должны, просроченное',
  middleware: [maView] as const,
  responses: {
    200: { description: 'Карточки и просроченное', content: json(MgmtDebtSummary) },
    ...denied,
  },
});
export const debtSummaryHandler =
  (deps: ApiDeps): RouteHandler<typeof debtSummaryRoute, AppEnv> =>
  async (c) =>
    c.json(await inMgmt(deps, c, (tx, v) => firmDebtSummary(tx, v)), 200);

export const debtLoansRoute = createRoute({
  method: 'get',
  path: '/mgmt/debts/loans',
  tags,
  summary: 'Займы: получено и возвращено',
  middleware: [maView] as const,
  responses: { 200: { description: 'Займы фирмы', content: json(MgmtEntries) }, ...denied },
});
export const debtLoansHandler =
  (deps: ApiDeps): RouteHandler<typeof debtLoansRoute, AppEnv> =>
  async (c) =>
    c.json({ items: await inMgmt(deps, c, (tx, v) => firmLoans(tx, v)) }, 200);

export const debtListRoute = createRoute({
  method: 'get',
  path: '/mgmt/debts',
  tags,
  summary: 'Долги: страница списка',
  middleware: [maView] as const,
  request: { query: ListQueryParams.extend(MgmtDebtSideParam.shape) },
  responses: {
    200: { description: 'Страница списка', content: json(MgmtDebtList) },
    ...listQueryResponses,
    ...denied,
  },
});
export const debtListHandler =
  (deps: ApiDeps): RouteHandler<typeof debtListRoute, AppEnv> =>
  async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const { rows, ...page } = await inMgmt(deps, c, (tx, v) =>
      listFirmDebts(tx, { ...v, side: params.side }, query),
    );
    return c.json({ ...page, items: rows.map(({ cells: _cells, ...row }) => row) }, 200);
  };

export const debtValuesRoute = createRoute({
  method: 'get',
  path: '/mgmt/debts/values',
  tags,
  summary: 'Долги: значения столбца для фильтра',
  middleware: [maView] as const,
  request: { query: ListValuesQuery.extend(MgmtDebtSideParam.shape) },
  responses: {
    200: { description: 'Значения столбца', content: json(ListValues) },
    ...listQueryResponses,
    ...denied,
  },
});
export const debtValuesHandler =
  (deps: ApiDeps): RouteHandler<typeof debtValuesRoute, AppEnv> =>
  async (c) => {
    const { col, q, side } = c.req.valid('query');
    return c.json(
      await inMgmt(deps, c, (tx, v) => firmDebtValues(tx, { ...v, side }, col, q)),
      200,
    );
  };

export const debtExportRoute = createRoute({
  method: 'get',
  path: '/mgmt/debts/export',
  tags,
  summary: 'Долги в Excel',
  middleware: [requirePermission('maView'), requirePermission('export')] as const,
  request: { query: ListExportParams.extend(MgmtDebtSideParam.shape) },
  responses: {
    200: { description: 'Файл Excel', content: xlsxContent },
    ...listQueryResponses,
    ...exportRateResponses,
    ...denied,
  },
});
export const debtExportHandler =
  (deps: ApiDeps): RouteHandler<typeof debtExportRoute, AppEnv> =>
  async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const keys = [...new Set(params.cols.split(','))];
    return withExportSlot(deps, c.get('session')!.userId, async () => {
      const out = await inMgmt(
        deps,
        c,
        async (tx, v) => ({
          ...(await exportFirmDebts(tx, { ...v, side: params.side }, query, keys)),
          t: v.raw,
        }),
        'export',
      );
      return xlsxResponse(c, { ...out, title: out.t('tab.ma.debt'), today: deps.clock.now() });
    });
  };
