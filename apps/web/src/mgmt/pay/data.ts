'use client';

import type { YearMonth } from '@buhuchet/domain';
import {
  ListValues,
  PayGridPage,
  PayGross,
  PayHistoryItems,
  PayHow,
  PayListView,
  PayOptions,
  PayOutView,
  PayOverview,
  PayPersonReport,
  PayPersonView,
  PaySheetView,
  PaySlips,
  PaySoloView,
  PaySummaryReport,
  PayTaxes,
  PayTimesheetView,
  PayWithholdView,
} from '@buhuchet/shared';
import type { GridPage } from '@buhuchet/ui';
import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api, apiFailure, callApi, type ApiResult } from '../../api-client';

/*
 * Данные вкладки «Зарплата» (доработки 01.01.2027, П5–П11). Методы вкладки описаны на сервере одним видом
 * (`payMethod`), поэтому клиент — один вызов по пути; ответ проверяет схема. После любой записи
 * перечитывается весь «Учёт»: выплаты видны в операциях, календаре, долгах и отчётах.
 */

type Query = Readonly<Record<string, string | undefined>>;
type Method = 'get' | 'post' | 'put';
type Call = (args: { query?: Record<string, string>; json?: unknown }) => Promise<Response>;
type Node = { [segment: string]: Node } & Record<`$${Method}`, Call>;

const root = (api as unknown as { api: { mgmt: { pay: Node } } }).api.mgmt.pay;
const clean = (query: Query): Record<string, string> =>
  Object.fromEntries(Object.entries(query).filter((x): x is [string, string] => !!x[1]));

/** Вызов метода `/api/mgmt/pay<path>`. */
export function payRequest(
  method: Method,
  path: string,
  o: { query?: Query; json?: unknown } = {},
): Promise<Response> {
  const node = path
    .split('/')
    .filter(Boolean)
    .reduce((n, s) => n[encodeURIComponent(s)]!, root);
  return node[`$${method}`]({
    ...(o.query ? { query: clean(o.query) } : {}),
    ...(o.json === undefined ? {} : { json: o.json }),
  });
}

/** Запись: ответ или отказ сервера, без исключений — форма показывает причину под полем. */
export const paySend = (
  method: 'post' | 'put',
  path: string,
  json?: unknown,
): Promise<ApiResult<unknown>> => callApi(() => payRequest(method, path, { json }));

const read = <T>(schema: { parse: (v: unknown) => T }, path: string, query: Query = {}) =>
  queryOptions({
    queryKey: ['mgmt', 'pay', path, clean(query)],
    queryFn: async (): Promise<T> => {
      const res = await payRequest('get', path, { query });
      if (!res.ok) throw await apiFailure(res);
      return schema.parse(await res.json());
    },
    staleTime: 0,
  });

export const payOptionsQuery = read(PayOptions, '/options');
export const payOverviewQuery = (month: YearMonth) => read(PayOverview, '/overview', { month });
export const payHowQuery = (personId: string, month: YearMonth, fix = false) =>
  read(PayHow, '/how', { personId, month, fix: fix ? '1' : undefined });
/** Начислено сейчас: у документа в исправлении — уже исправленная сумма. */
export const payGrossQuery = (personId: string, month: YearMonth) =>
  read(PayGross, '/gross', { personId, month });
export const paySheetQuery = (id: string) => read(PaySheetView, `/sheets/${id}`);
export const payListQuery = (id: string) => read(PayListView, `/lists/${id}`);
export const payOutQuery = (id: string) => read(PayOutView, `/outs/${id}`);
export const payTaxesQuery = read(PayTaxes, '/taxes');
export const payPersonQuery = (id: string, on?: string) =>
  read(PayPersonView, `/people/${id}`, { on });
export const payTimesheetQuery = (month: YearMonth) =>
  read(PayTimesheetView, `/timesheets/${month}`);
export const payWithholdQuery = (personId: string, month: YearMonth) =>
  read(PayWithholdView, '/withholdings', { personId, month });
export const paySummaryQuery = (from: YearMonth, to: YearMonth) =>
  read(PaySummaryReport, '/reports/summary', { from, to });
export const payPersonReportQuery = (personId: string, from: YearMonth, to: YearMonth) =>
  read(PayPersonReport, '/reports/person', { personId, from, to });
export const payHistoryQuery = (entity: 'pay_sheet' | 'pay_list' | 'pay_terms', id: string) =>
  read(PayHistoryItems, `/history/${entity}/${id}`);
export const paySoloQuery = read(PaySoloView, '/solo');
export const mySlipsQuery = read(PaySlips, '/my/slips');
export const mySlipQuery = (month: YearMonth) => read(PayHow, `/my/slips/${month}`);

/* ── Таблицы ── */

export type PayGridName = 'docs' | 'docp' | 'pls' | 'outs' | 'time' | 'timep' | 'ppl';
export type PayGridData = ReturnType<typeof PayGridPage.parse>;
export type PayGridRowData = PayGridData['items'][number];

export const fetchPayGrid =
  (grid: PayGridName) =>
  async (params: Record<string, string>): Promise<GridPage<PayGridRowData> & PayGridData> => {
    const res = await payRequest('get', `/grids/${grid}`, { query: params });
    if (!res.ok) throw await apiFailure(res);
    return PayGridPage.parse(await res.json());
  };

export async function fetchPayValues(grid: PayGridName, query: Query) {
  const res = await payRequest('get', `/grids/${grid}/values`, { query });
  if (!res.ok) throw await apiFailure(res);
  return ListValues.parse(await res.json());
}

/** Перечитать «Учёт»: всё под ключом `mgmt` и таблицы его вкладок (`ma.*`). */
export function usePayRefresh() {
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: ['mgmt'] });
    void client.invalidateQueries({
      predicate: (q) =>
        q.queryKey[0] === 'list' &&
        typeof q.queryKey[1] === 'string' &&
        q.queryKey[1].startsWith('ma.'),
    });
  }, [client]);
}
