'use client';

import {
  ListValues,
  MgmtDebtList,
  MgmtDebtSummary,
  MgmtEntries,
  type MgmtDebtRow,
} from '@buhuchet/shared';
import { queryOptions } from '@tanstack/react-query';
import type { FetchListPage } from '../../lists/use-list-page';
import { mgmtApi, mgmtJson } from '../cal/data';

export type DebtSide = 'all' | 'in' | 'out';

export const debtSummaryQuery = queryOptions({
  queryKey: ['mgmt', 'debts', 'summary'],
  queryFn: () => mgmtJson(mgmtApi.debts.summary.$get(), MgmtDebtSummary),
  staleTime: 0,
});
export const loansQuery = queryOptions({
  queryKey: ['mgmt', 'debts', 'loans'],
  queryFn: () => mgmtJson(mgmtApi.debts.loans.$get(), MgmtEntries),
  staleTime: 0,
});
export const fetchDebts: FetchListPage<MgmtDebtRow> = (params) =>
  mgmtJson(mgmtApi.debts.$get({ query: params }), MgmtDebtList);
export const debtValues = (side: DebtSide) => (col: string, q?: string) =>
  mgmtJson(mgmtApi.debts.values.$get({ query: { side, col, ...(q ? { q } : {}) } }), ListValues);
