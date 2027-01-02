import { createRoute, type RouteHandler, type z } from '@hono/zod-openapi';
import {
  firmAccountList,
  firmCategoryList,
  firmOpList,
  firmSupplierList,
  type Tx,
} from '@buhuchet/db';
import type { ListQuery, UiTextKey } from '@buhuchet/domain';
import {
  FirmAccountList,
  FirmCategoryList,
  FirmOpFilter,
  FirmOpList,
  FirmSupplierList,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../../deps';
import type { AppEnv } from '../../../env';
import { listQueryOf } from '../../../errors';
import { withExportSlot, xlsxResponse } from '../../../lists/export';
import { requirePermission } from '../../../middleware/access';
import { serverTexts } from '../../l10n/texts';
import {
  canView,
  exportResponses,
  inFirm,
  json,
  ListExportParams,
  ListQueryParams,
  listResponses,
  ListValuesQuery,
  pageOut,
  valuesResponses,
  type FirmCtx,
} from './common';

/*
 * Списки «Учёта»: «Операции» и «Справочники» — страница, значения столбца для фильтра и Excel. Итоги и
 * «Статистику» считает сервер по всем строкам после фильтра и поиска.
 */

type Export = Parameters<typeof xlsxResponse>[1];
interface Exporter {
  export(
    tx: Tx,
    query: ListQuery,
    keys: readonly string[],
  ): Promise<Pick<Export, 'columns' | 'rows' | 'more' | 'total'>>;
}

/** «В Excel» списка: общий предел выгрузок, долгий запрос, имя файла. */
function exportList(
  deps: ApiDeps,
  c: Context<AppEnv>,
  title: UiTextKey,
  params: ListExportParams,
  source: (tx: Tx, ctx: FirmCtx) => Promise<Exporter>,
) {
  const query = listQueryOf(params);
  const keys = [...new Set(params.cols.split(','))];
  return withExportSlot(deps, c.get('session')!.userId, async () => {
    const t = await serverTexts(deps);
    const result = await inFirm(
      deps,
      c,
      async (tx, ctx) => (await source(tx, ctx)).export(tx, query, keys),
      'export',
    );
    return xlsxResponse(c, {
      title: t(title),
      today: deps.clock.now(),
      columns: result.columns,
      rows: result.rows,
      more: result.more,
      total: result.total,
      t,
    });
  });
}

/* ───────────── «Операции» ───────────── */

const opFilter = (q: z.infer<typeof FirmOpFilter>) => ({
  from: q.from,
  to: q.to,
  flowOnly: q.flow === '1',
  kind: q.kind,
});

export const opsRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/ops',
  tags: ['mgmt'],
  summary: '«Операции»: все движения денег фирмы',
  middleware: [canView] as const,
  request: { query: ListQueryParams.extend(FirmOpFilter.shape) },
  responses: {
    200: {
      description:
        'Оплаты клиентов, расходы, выплаты, налоги, бонусы, переводы (одной строкой «откуда → куда»); по умолчанию — новые первыми',
      content: json(FirmOpList),
    },
    ...listResponses,
  },
});
export function opsHandler(deps: ApiDeps): RouteHandler<typeof opsRoute, AppEnv> {
  return async (c) => {
    const params = c.req.valid('query');
    const query = listQueryOf(params);
    const body = await inFirm(deps, c, async (tx, ctx) => {
      const ops = await firmOpList(tx, { ...ctx, ...opFilter(params) });
      return {
        ...pageOut(await ops.list.page(tx, query), ops.out),
        stats: await ops.stats(query),
      };
    });
    c.header('Cache-Control', 'no-store');
    return c.json(body, 200);
  };
}

export const opsValuesRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/ops/values',
  tags: ['mgmt'],
  summary: 'Значения столбца «Операций» для фильтра',
  middleware: [canView] as const,
  request: { query: ListValuesQuery.extend(FirmOpFilter.shape) },
  responses: valuesResponses,
});
export function opsValuesHandler(deps: ApiDeps): RouteHandler<typeof opsValuesRoute, AppEnv> {
  return async (c) => {
    const { col, q, ...filter } = c.req.valid('query');
    return c.json(
      await inFirm(deps, c, async (tx, ctx) =>
        (await firmOpList(tx, { ...ctx, ...opFilter(filter) })).list.values(tx, col, q),
      ),
      200,
    );
  };
}

export const opsExportRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/ops/export',
  tags: ['mgmt'],
  summary: '«Операции» в Excel',
  middleware: [canView, requirePermission('export')] as const,
  request: { query: ListExportParams.extend(FirmOpFilter.shape) },
  responses: exportResponses,
});
export function opsExportHandler(deps: ApiDeps): RouteHandler<typeof opsExportRoute, AppEnv> {
  return async (c) => {
    const params = c.req.valid('query');
    return exportList(
      deps,
      c,
      'ma.op.title',
      params,
      async (tx, ctx) => (await firmOpList(tx, { ...ctx, ...opFilter(params) })).list,
    );
  };
}

/* ───────────── «Поставщики» ───────────── */

export const suppliersRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/suppliers',
  tags: ['mgmt'],
  summary: '«Справочники» → «Поставщики»',
  middleware: [canView] as const,
  request: { query: ListQueryParams },
  responses: {
    200: {
      description: 'Поставщики с долгом и авансом, по названию',
      content: json(FirmSupplierList),
    },
    ...listResponses,
  },
});
export function suppliersHandler(deps: ApiDeps): RouteHandler<typeof suppliersRoute, AppEnv> {
  return async (c) => {
    const query = listQueryOf(c.req.valid('query'));
    const body = await inFirm(deps, c, async (tx, ctx) => {
      const { list, extra } = await firmSupplierList(tx, ctx.today, ctx.t, ctx.clients);
      return pageOut(await list.page(tx, query), (s) => ({
        id: s.id,
        version: s.version,
        name: s.name,
        inn: s.inn,
        phone: s.phone,
        requisites: s.requisites,
        note: s.note,
        debt: s.debt,
        advance: s.advance,
        used: s.used,
        audit: s.audit,
        extra: extra(s),
      }));
    });
    return c.json(body, 200);
  };
}
export const supplierValuesRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/suppliers/values',
  tags: ['mgmt'],
  summary: 'Значения столбца «Поставщиков» для фильтра',
  middleware: [canView] as const,
  request: { query: ListValuesQuery },
  responses: valuesResponses,
});
export function supplierValuesHandler(
  deps: ApiDeps,
): RouteHandler<typeof supplierValuesRoute, AppEnv> {
  return async (c) => {
    const { col, q } = c.req.valid('query');
    return c.json(
      await inFirm(deps, c, async (tx, ctx) =>
        (await firmSupplierList(tx, ctx.today, ctx.t, ctx.clients)).list.values(tx, col, q),
      ),
      200,
    );
  };
}
export const supplierExportRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/suppliers/export',
  tags: ['mgmt'],
  summary: '«Поставщики» в Excel',
  middleware: [canView, requirePermission('export')] as const,
  request: { query: ListExportParams },
  responses: exportResponses,
});
export function supplierExportHandler(
  deps: ApiDeps,
): RouteHandler<typeof supplierExportRoute, AppEnv> {
  return async (c) =>
    exportList(
      deps,
      c,
      'ma.dict.sup',
      c.req.valid('query'),
      async (tx, ctx) => (await firmSupplierList(tx, ctx.today, ctx.t, ctx.clients)).list,
    );
}

/* ───────────── «Статьи расходов» ───────────── */

export const categoriesRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/categories',
  tags: ['mgmt'],
  summary: '«Справочники» → «Статьи расходов»',
  middleware: [canView] as const,
  request: { query: ListQueryParams },
  responses: {
    200: {
      description: 'Статьи с суммой, оплаченной с начала учёта',
      content: json(FirmCategoryList),
    },
    ...listResponses,
  },
});
export function categoriesHandler(deps: ApiDeps): RouteHandler<typeof categoriesRoute, AppEnv> {
  return async (c) => {
    const query = listQueryOf(c.req.valid('query'));
    const body = await inFirm(deps, c, async (tx, ctx) => {
      const { list, extra } = await firmCategoryList(tx, ctx);
      return pageOut(await list.page(tx, query), (x) => ({
        id: x.id,
        version: x.version,
        name: x.name,
        icon: x.icon,
        system: x.system,
        hidden: x.hidden,
        used: x.used,
        sum: x.sum,
        extra: extra(x),
      }));
    });
    return c.json(body, 200);
  };
}
export const categoryValuesRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/categories/values',
  tags: ['mgmt'],
  summary: 'Значения столбца «Статей расходов» для фильтра',
  middleware: [canView] as const,
  request: { query: ListValuesQuery },
  responses: valuesResponses,
});
export function categoryValuesHandler(
  deps: ApiDeps,
): RouteHandler<typeof categoryValuesRoute, AppEnv> {
  return async (c) => {
    const { col, q } = c.req.valid('query');
    return c.json(
      await inFirm(deps, c, async (tx, ctx) =>
        (await firmCategoryList(tx, ctx)).list.values(tx, col, q),
      ),
      200,
    );
  };
}
export const categoryExportRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/categories/export',
  tags: ['mgmt'],
  summary: '«Статьи расходов» в Excel',
  middleware: [canView, requirePermission('export')] as const,
  request: { query: ListExportParams },
  responses: exportResponses,
});
export function categoryExportHandler(
  deps: ApiDeps,
): RouteHandler<typeof categoryExportRoute, AppEnv> {
  return async (c) =>
    exportList(
      deps,
      c,
      'ma.dict.cats',
      c.req.valid('query'),
      async (tx, ctx) => (await firmCategoryList(tx, ctx)).list,
    );
}

/* ───────────── «Счета и касса» ───────────── */

export const accountsRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/accounts',
  tags: ['mgmt'],
  summary: '«Справочники» → «Счета и касса»',
  middleware: [canView] as const,
  request: { query: ListQueryParams },
  responses: {
    200: {
      description: 'Счета из реквизитов, «Наличные» и «У владельца» с остатками',
      content: json(FirmAccountList),
    },
    ...listResponses,
  },
});
export function accountsHandler(deps: ApiDeps): RouteHandler<typeof accountsRoute, AppEnv> {
  return async (c) => {
    const query = listQueryOf(c.req.valid('query'));
    const body = await inFirm(deps, c, async (tx, ctx) => {
      const { list, extra } = await firmAccountList(tx, ctx);
      return pageOut(await list.page(tx, query), (a) => ({
        key: a.key,
        kind: a.kind,
        name: a.name,
        sub: a.sub,
        mainTax: a.mainTax,
        opening: a.opening,
        balance: a.balance,
        extra: extra(a),
      }));
    });
    return c.json(body, 200);
  };
}
export const accountValuesRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/accounts/values',
  tags: ['mgmt'],
  summary: 'Значения столбца «Счетов и кассы» для фильтра',
  middleware: [canView] as const,
  request: { query: ListValuesQuery },
  responses: valuesResponses,
});
export function accountValuesHandler(
  deps: ApiDeps,
): RouteHandler<typeof accountValuesRoute, AppEnv> {
  return async (c) => {
    const { col, q } = c.req.valid('query');
    return c.json(
      await inFirm(deps, c, async (tx, ctx) =>
        (await firmAccountList(tx, ctx)).list.values(tx, col, q),
      ),
      200,
    );
  };
}
export const accountExportRoute = createRoute({
  method: 'get',
  path: '/mgmt/money/accounts/export',
  tags: ['mgmt'],
  summary: '«Счета и касса» в Excel',
  middleware: [canView, requirePermission('export')] as const,
  request: { query: ListExportParams },
  responses: exportResponses,
});
export function accountExportHandler(
  deps: ApiDeps,
): RouteHandler<typeof accountExportRoute, AppEnv> {
  return async (c) =>
    exportList(
      deps,
      c,
      'ma.dict.accs',
      c.req.valid('query'),
      async (tx, ctx) => (await firmAccountList(tx, ctx)).list,
    );
}
