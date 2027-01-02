'use client';

import type { YearMonth } from '@buhuchet/domain';
import {
  ListValues,
  MgmtBalanceRecords,
  MgmtBalanceReport,
  MgmtCashDays,
  MgmtCashReport,
  MgmtContractorList,
  MgmtContractorSummary,
  MgmtEntries,
  MgmtPlanReport,
  MgmtProfitReport,
  MgmtReportInfo,
  MgmtStateList,
  MgmtStateReport,
  type MgmtBalanceRecordsQuery,
  type MgmtContractorRow,
  type MgmtEntriesQuery,
  type MgmtPeriodQuery,
  type MgmtStateRecord,
} from '@buhuchet/shared';
import { queryOptions } from '@tanstack/react-query';
import type { FetchListPage } from '../../lists/use-list-page';
import { mgmtApi, mgmtJson } from '../cal/data';

const rep = mgmtApi.reports;
const KEY = ['mgmt', 'reports'] as const;

/** Год и месяц — отдельно; месяца нет — весь год. `months` — выбранные месяцы по возрастанию. */
export interface Period {
  year: string;
  month: string | null;
  months: readonly YearMonth[];
}
export const periodQuery = (p: Pick<Period, 'year' | 'month'>): MgmtPeriodQuery => ({
  year: p.year,
  ...(p.month ? { month: p.month } : {}),
});

export const reportInfoQuery = queryOptions({
  queryKey: [...KEY, 'info'],
  queryFn: () => mgmtJson(rep.info.$get(), MgmtReportInfo),
  staleTime: 0,
});
export const profitQuery = (year: string) =>
  queryOptions({
    queryKey: [...KEY, 'profit', year],
    queryFn: () => mgmtJson(rep.profit.$get({ query: { year } }), MgmtProfitReport),
    staleTime: 0,
  });
export const cashQuery = (year: string) =>
  queryOptions({
    queryKey: [...KEY, 'cash', year],
    queryFn: () => mgmtJson(rep.cash.$get({ query: { year } }), MgmtCashReport),
    staleTime: 0,
  });
export const stateQuery = queryOptions({
  queryKey: [...KEY, 'state'],
  queryFn: () => mgmtJson(rep.state.$get(), MgmtStateReport),
  staleTime: 0,
});
export const fetchStateRecords: FetchListPage<MgmtStateRecord> = (params) =>
  mgmtJson(rep.state.records.$get({ query: params }), MgmtStateList);
export const stateRecordValues = (col: string, q?: string) =>
  mgmtJson(rep.state.records.values.$get({ query: { col, ...(q ? { q } : {}) } }), ListValues);
export const cashDaysQuery = (month: YearMonth) =>
  queryOptions({
    queryKey: [...KEY, 'cash-days', month],
    queryFn: () => mgmtJson(rep.cash.days.$get({ query: { month } }), MgmtCashDays),
    staleTime: 0,
  });
export const balanceQuery = (year: string) =>
  queryOptions({
    queryKey: [...KEY, 'balance', year],
    queryFn: () => mgmtJson(rep.balance.$get({ query: { year } }), MgmtBalanceReport),
    staleTime: 0,
  });
export const balanceRecordsQuery = (q: MgmtBalanceRecordsQuery) =>
  queryOptions({
    queryKey: [...KEY, 'balance-records', q],
    queryFn: () => mgmtJson(rep.balance.records.$get({ query: q }), MgmtBalanceRecords),
    staleTime: 0,
  });
export const planReportQuery = (q: MgmtPeriodQuery) =>
  queryOptions({
    queryKey: [...KEY, 'plan', q],
    queryFn: () => mgmtJson(rep.plan.$get({ query: q }), MgmtPlanReport),
    staleTime: 0,
  });
export const entriesQuery = (q: MgmtEntriesQuery) =>
  queryOptions({
    queryKey: [...KEY, 'entries', q],
    queryFn: () => mgmtJson(rep.entries.$get({ query: q }), MgmtEntries),
    staleTime: 0,
  });
export const contractorSummaryQuery = (q: MgmtPeriodQuery) =>
  queryOptions({
    queryKey: [...KEY, 'contractors', q],
    queryFn: () => mgmtJson(rep.contractors.summary.$get({ query: q }), MgmtContractorSummary),
    staleTime: 0,
  });
export const fetchContractorRows: FetchListPage<MgmtContractorRow> = (params) =>
  mgmtJson(
    rep.contractors.$get({ query: params as Record<string, string> & { year: string } }),
    MgmtContractorList,
  );
export const contractorValues = (p: MgmtPeriodQuery) => (col: string, q?: string) =>
  mgmtJson(rep.contractors.values.$get({ query: { ...p, col, ...(q ? { q } : {}) } }), ListValues);
