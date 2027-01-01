'use client';

import {
  FirmAccountCard,
  FirmAccountList,
  FirmAssigned,
  FirmCategoryList,
  FirmExpenseCard,
  FirmForm,
  FirmMain,
  FirmMoveCard,
  FirmNoAccountList,
  FirmOpList,
  FirmPayAccounts,
  FirmPickList,
  FirmReconcileInfo,
  FirmSettingsView,
  FirmSupplierCard,
  FirmSupplierList,
  ListValues,
  type FirmAccountRow,
  type FirmAssignRequest,
  type FirmCategoryEditRequest,
  type FirmCategoryList as CategoryList,
  type FirmDeleteRequest,
  type FirmExpenseEditRequest,
  type FirmExpensePayRequest,
  type FirmExpenseRequest,
  type FirmMoveRequest,
  type FirmOpListRow,
  type FirmOpTotals,
  type FirmReconcileRequest,
  type FirmSettingsRequest,
  type FirmSupplierEditRequest,
  type FirmSupplierList as SupplierList,
  type FirmSupplierRequest,
} from '@buhuchet/shared';
import type { GridPage } from '@buhuchet/ui';
import { queryOptions, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api, apiFailure, callApi } from '../api-client';
import type { FetchListPage } from '../lists/use-list-page';

/*
 * Данные денег фирмы («Учёт»: «Главное», «Операции», «Справочники», окна и настройка; доработки
 * 01.01.2027, П1–П4). После любой записи перечитывается весь модуль: остатки, календарь, долги и отчёты
 * считаются из одних и тех же операций.
 */

const money = api.api.mgmt.money;

/** Ответ списка операций: страница и «Статистика» по строкам после фильтра. */
export type OpsPage = GridPage<FirmOpListRow> & { stats: FirmOpTotals };
export type SupplierListRow = SupplierList['items'][number];
export type CategoryListRow = CategoryList['items'][number];

/** Перечитать модуль «Учёт»: всё под ключом `mgmt` и списки его вкладок (`ma.*`). */
export function refreshMgmt(client: QueryClient) {
  void client.invalidateQueries({ queryKey: ['mgmt'] });
  void client.invalidateQueries({
    predicate: (q) =>
      q.queryKey[0] === 'list' &&
      typeof q.queryKey[1] === 'string' &&
      q.queryKey[1].startsWith('ma.'),
  });
}
export function useMgmtRefresh() {
  const client = useQueryClient();
  return useCallback(() => {
    refreshMgmt(client);
    void client.invalidateQueries({ queryKey: ['files'] });
  }, [client]);
}

export const firmMainQuery = (months: number) =>
  queryOptions({
    queryKey: ['mgmt', 'money', 'main', months],
    queryFn: async () => {
      const res = await money.main.$get({ query: { months: String(months) } });
      if (!res.ok) throw await apiFailure(res);
      return FirmMain.parse(await res.json());
    },
  });

export const firmAccountQuery = (key: string) =>
  queryOptions({
    queryKey: ['mgmt', 'money', 'account', key],
    queryFn: async () => {
      const res = await money.accounts[':key'].$get({ param: { key } });
      if (!res.ok) throw await apiFailure(res);
      return FirmAccountCard.parse(await res.json());
    },
  });

export const firmReconcileQuery = (key: string, date: string) =>
  queryOptions({
    queryKey: ['mgmt', 'money', 'reconcile', key, date],
    queryFn: async () => {
      const res = await money.accounts[':key'].reconciliation.$get({
        param: { key },
        query: { date },
      });
      if (!res.ok) throw await apiFailure(res);
      return FirmReconcileInfo.parse(await res.json());
    },
    staleTime: 0,
  });

/** Счета с остатками, статьи и поставщики для окон записи. */
export const firmFormQuery = queryOptions({
  queryKey: ['mgmt', 'money', 'form'],
  queryFn: async () => {
    const res = await money.form.$get();
    if (!res.ok) throw await apiFailure(res);
    return FirmForm.parse(await res.json());
  },
  staleTime: 0,
});

export const firmExpenseQuery = (id: string) =>
  queryOptions({
    queryKey: ['mgmt', 'money', 'expense', id],
    queryFn: async () => {
      const res = await money.expenses[':id'].$get({ param: { id } });
      if (!res.ok) throw await apiFailure(res);
      return FirmExpenseCard.parse(await res.json());
    },
  });

export const firmMoveQuery = (id: string) =>
  queryOptions({
    queryKey: ['mgmt', 'money', 'move', id],
    queryFn: async () => {
      const res = await money.moves[':id'].$get({ param: { id } });
      if (!res.ok) throw await apiFailure(res);
      return FirmMoveCard.parse(await res.json());
    },
  });

export const firmSupplierQuery = (id: string) =>
  queryOptions({
    queryKey: ['mgmt', 'money', 'supplier', id],
    queryFn: async () => {
      const res = await money.suppliers[':id'].$get({ param: { id } });
      if (!res.ok) throw await apiFailure(res);
      return FirmSupplierCard.parse(await res.json());
    },
  });

export const firmNoAccountQuery = queryOptions({
  queryKey: ['mgmt', 'money', 'no-account'],
  queryFn: async () => {
    const res = await money['no-account'].$get();
    if (!res.ok) throw await apiFailure(res);
    return FirmNoAccountList.parse(await res.json());
  },
  staleTime: 0,
});

/** Выбор в «Приход» и «Расход»: кто, за что, какой счёт, кому. */
export type FirmPickWhat = 'fee' | 'svc' | 'bill' | 'bon';
export const firmPickQuery = (what: FirmPickWhat) =>
  queryOptions({
    queryKey: ['mgmt', 'money', 'pick', what],
    queryFn: async () => {
      const res = await money.pick.$get({ query: { what } });
      if (!res.ok) throw await apiFailure(res);
      return FirmPickList.parse(await res.json()).items;
    },
    staleTime: 0,
  });

/** Счета поля «Куда поступили» в окнах оплаты услуги, проекта и бонуса. */
export const firmPayAccountsQuery = queryOptions({
  queryKey: ['mgmt', 'money', 'pay-accounts'],
  queryFn: async () => {
    const res = await money['pay-accounts'].$get();
    if (!res.ok) throw await apiFailure(res);
    return FirmPayAccounts.parse(await res.json());
  },
});

export const firmSettingsQuery = queryOptions({
  queryKey: ['mgmt', 'money', 'settings'],
  queryFn: async () => {
    const res = await money.settings.$get();
    if (!res.ok) throw await apiFailure(res);
    return FirmSettingsView.parse(await res.json());
  },
  staleTime: 0,
});

/* ───────────── Списки ───────────── */

export const fetchOps: FetchListPage<FirmOpListRow> = async (params) => {
  const res = await money.ops.$get({ query: params });
  if (!res.ok) throw await apiFailure(res);
  return FirmOpList.parse(await res.json());
};
export const fetchOpValues = async (extra: Record<string, string>, col: string, q?: string) => {
  const res = await money.ops.values.$get({
    query: q ? { col, q, ...extra } : { col, ...extra },
  });
  if (!res.ok) throw await apiFailure(res);
  return ListValues.parse(await res.json());
};
export const exportOps = (query: Record<string, string> & { cols: string }) =>
  money.ops.export.$get({ query });

export const fetchSuppliers: FetchListPage<SupplierListRow> = async (params) => {
  const res = await money.suppliers.$get({ query: params });
  if (!res.ok) throw await apiFailure(res);
  return FirmSupplierList.parse(await res.json());
};
export const fetchSupplierValues = async (col: string, q?: string) => {
  const res = await money.suppliers.values.$get({ query: q ? { col, q } : { col } });
  if (!res.ok) throw await apiFailure(res);
  return ListValues.parse(await res.json());
};
export const exportSuppliers = (query: Record<string, string> & { cols: string }) =>
  money.suppliers.export.$get({ query });

export const fetchCategories: FetchListPage<CategoryListRow> = async (params) => {
  const res = await money.categories.$get({ query: params });
  if (!res.ok) throw await apiFailure(res);
  return FirmCategoryList.parse(await res.json());
};
export const fetchCategoryValues = async (col: string, q?: string) => {
  const res = await money.categories.values.$get({ query: q ? { col, q } : { col } });
  if (!res.ok) throw await apiFailure(res);
  return ListValues.parse(await res.json());
};
export const exportCategories = (query: Record<string, string> & { cols: string }) =>
  money.categories.export.$get({ query });

export const fetchAccounts: FetchListPage<FirmAccountRow> = async (params) => {
  const res = await money.accounts.$get({ query: params });
  if (!res.ok) throw await apiFailure(res);
  return FirmAccountList.parse(await res.json());
};
export const fetchAccountValues = async (col: string, q?: string) => {
  const res = await money.accounts.values.$get({ query: q ? { col, q } : { col } });
  if (!res.ok) throw await apiFailure(res);
  return ListValues.parse(await res.json());
};
export const exportAccounts = (query: Record<string, string> & { cols: string }) =>
  money.accounts.export.$get({ query });

/* ───────────── Записи ───────────── */

export const createExpense = (json: FirmExpenseRequest) =>
  callApi(() => money.expenses.$post({ json }));
export const editExpense = (id: string, json: FirmExpenseEditRequest) =>
  callApi(() => money.expenses[':id'].$put({ param: { id }, json }));
export const payExpense = (id: string, json: FirmExpensePayRequest) =>
  callApi(() => money.expenses[':id'].payments.$post({ param: { id }, json }));
export const deleteExpense = (id: string, json: FirmDeleteRequest) =>
  callApi(() => money.expenses[':id'].delete.$post({ param: { id }, json }));

export const createMove = (json: FirmMoveRequest) => callApi(() => money.moves.$post({ json }));
export const deleteMove = (id: string, json: FirmDeleteRequest) =>
  callApi(() => money.moves[':id'].delete.$post({ param: { id }, json }));

export const reconcile = (key: string, json: FirmReconcileRequest) =>
  callApi(() => money.accounts[':key'].reconciliation.$post({ param: { key }, json }));

export const assignAccount = async (json: FirmAssignRequest) => {
  const res = await callApi(() => money['no-account'].$post({ json }));
  return res.ok ? { ...res, data: FirmAssigned.parse(res.data) } : res;
};

export const createSupplier = (json: FirmSupplierRequest) =>
  callApi(() => money.suppliers.$post({ json }));
export const editSupplier = (id: string, json: FirmSupplierEditRequest) =>
  callApi(() => money.suppliers[':id'].$put({ param: { id }, json }));
export const deleteSupplier = (id: string, version: number) =>
  callApi(() => money.suppliers[':id'].delete.$post({ param: { id }, json: { version } }));

export const createCategory = (name: string) =>
  callApi(() => money.categories.$post({ json: { name } }));
export const editCategory = (id: string, json: FirmCategoryEditRequest) =>
  callApi(() => money.categories[':id'].$put({ param: { id }, json }));
export const deleteCategory = (id: string, version: number) =>
  callApi(() => money.categories[':id'].delete.$post({ param: { id }, json: { version } }));

export const saveFirmSettings = (json: FirmSettingsRequest) =>
  callApi(() => money.settings.$put({ json }));
