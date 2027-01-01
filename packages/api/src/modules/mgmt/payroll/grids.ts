import { payGrid, type Tx } from '@buhuchet/db';
import { monthOf } from '@buhuchet/domain';
import {
  ListValues,
  PayGridExportQuery,
  PayGridPage,
  PayGridParam,
  PayGridQuery,
  PayGridValuesQuery,
} from '@buhuchet/shared';
import type { z } from 'zod';
import { listQueryOf } from '../../../errors';
import { withExportSlot, xlsxResponse } from '../../../lists/export';
import { serverTexts } from '../../l10n/texts';
import { inPayroll, payExport, payMethod, type PayMethod, type PayReq } from './common';

/* Пять таблиц вкладки: документы, ведомости, выплаты, табели, сотрудники — страница, значения фильтра, Excel. */

type Period = { from?: string; to?: string };
const gridOf = async (
  tx: Tx,
  req: PayReq,
  grid: z.output<typeof PayGridParam>['grid'],
  period: Period,
) => {
  const book = await req.book();
  return payGrid(tx, book, grid, req.t, {
    from: period.from ?? monthOf(book.start),
    to: period.to ?? monthOf(book.today),
  });
};

export const gridMethods: readonly PayMethod[] = [
  payMethod({
    method: 'get',
    path: '/grids/{grid}',
    summary: 'Таблица вкладки «Зарплата»: страница и «Статистика»',
    right: 'view',
    params: PayGridParam,
    query: PayGridQuery,
    out: PayGridPage,
    run: async (tx, req, { params, query }) => {
      const { from, to, ...rest } = query;
      const g = await gridOf(tx, req, params.grid, { from, to });
      const page = await g.page(listQueryOf(rest));
      return {
        items: page.rows,
        total: page.total,
        page: page.page,
        size: page.size,
        totals: page.totals,
        ...(page.groups ? { groups: page.groups, rowGroups: page.rowGroups } : {}),
        plates: g.plates,
        missing: g.missing,
      };
    },
  }),
  payMethod({
    method: 'get',
    path: '/grids/{grid}/values',
    summary: 'Значения столбца таблицы для фильтра',
    right: 'view',
    params: PayGridParam,
    query: PayGridValuesQuery,
    out: ListValues,
    run: async (tx, req, { params, query }) =>
      (await gridOf(tx, req, params.grid, query)).list.values(tx, query.col, query.q),
  }),
  payExport({
    path: '/grids/{grid}/export',
    summary: 'Таблица вкладки «Зарплата» в Excel',
    params: PayGridParam,
    query: PayGridExportQuery,
    run: (deps, c, { params, query }) => {
      const { from, to, ...rest } = query;
      const list = listQueryOf(rest);
      const keys = [...new Set(rest.cols.split(','))];
      return withExportSlot(deps, c.get('session')!.userId, async () => {
        const t = await serverTexts(deps);
        const out = await inPayroll(
          deps,
          c,
          async (tx, req) => {
            const g = await gridOf(tx, req, params.grid, { from, to });
            return { title: g.title, ...(await g.list.export(tx, list, keys)) };
          },
          'export',
        );
        return xlsxResponse(c, { ...out, title: t(out.title), today: deps.clock.now(), t });
      });
    },
  }),
];
