'use client';

import {
  ClosingCard,
  ClosingHistory,
  ClosingList,
  ClosingMoveForm,
  ClosingSummary,
  ClosingTab,
  type ClosingAccessRequest,
  type ClosingMoveRequest,
  type ClosingTabId,
} from '@buhuchet/shared';
import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api, apiFailure, callApi } from '../../api-client';

/** Данные «Закрытия месяца» (прототип v229 modules/mgmt-close.js): плашки, документ, его разделы, история, действия. */

type JsonResponse = { ok: boolean; status: number; json(): Promise<unknown> };
const json = async <T>(res: JsonResponse, parse: (v: unknown) => T) => {
  if (!res.ok) throw await apiFailure(res);
  return parse(await res.json());
};

const closings = () => api.api.mgmt.closings;

export const closingSummaryQuery = queryOptions({
  queryKey: ['mgmt', 'closing', 'summary'],
  queryFn: async () => json(await closings().summary.$get(), (v) => ClosingSummary.parse(v)),
  // Цифры месяца меняют записи всех модулей: при каждом заходе — свежие.
  staleTime: 0,
});

export const closingCardQuery = (id: string) =>
  queryOptions({
    queryKey: ['mgmt', 'closing', 'card', id],
    queryFn: async () =>
      json(await closings()[':id'].$get({ param: { id } }), (v) => ClosingCard.parse(v)),
    staleTime: 0,
  });

export const closingTabQuery = (id: string, tab: ClosingTabId, all: boolean) =>
  queryOptions({
    queryKey: ['mgmt', 'closing', 'tab', id, tab, all],
    queryFn: async () =>
      json(
        await closings()[':id'].tabs[':tab'].$get({
          param: { id, tab },
          query: { all: all ? '1' : '0' },
        }),
        (v) => ClosingTab.parse(v),
      ),
    staleTime: 0,
  });

export const closingHistoryQuery = (id: string) =>
  queryOptions({
    queryKey: ['mgmt', 'closing', 'history', id],
    queryFn: async () =>
      json(await closings()[':id'].history.$get({ param: { id } }), (v) => ClosingHistory.parse(v)),
    staleTime: 0,
  });

export const closingMoveQuery = (id: string) =>
  queryOptions({
    queryKey: ['mgmt', 'closing', 'move', id],
    queryFn: async () =>
      json(await closings()[':id'].move.$get({ param: { id } }), (v) => ClosingMoveForm.parse(v)),
    staleTime: 0,
  });

/** Документ месяца: прошлого — из условия «Закрыт прошлый месяц»; нет — null. */
export async function closingOfMonth(month: string): Promise<string | null> {
  const list = await json(await closings().$get({ query: { size: 'all' } }), (v) =>
    ClosingList.parse(v),
  );
  return list.items.find((x) => x.month === month)?.id ?? null;
}

export const createClosing = () => callApi(() => closings().$post());
export const closeMonth = (id: string, version: number) =>
  callApi(() => closings()[':id'].close.$post({ param: { id }, json: { version } }));
export const reopenMonth = (id: string, version: number, reason: string) =>
  callApi(() => closings()[':id'].reopen.$post({ param: { id }, json: { version, reason } }));
export const setClosingAccess = (id: string, body: ClosingAccessRequest) =>
  callApi(() => closings()[':id'].access.$put({ param: { id }, json: body }));
export const acceptClosing = (id: string, version: number) =>
  callApi(() => closings()[':id'].accept.$post({ param: { id }, json: { version } }));
export const deleteClosing = (id: string, version: number) =>
  callApi(() => closings()[':id'].$delete({ param: { id }, json: { version } }));
export const moveTasks = (id: string, body: ClosingMoveRequest) =>
  callApi(() => closings()[':id'].move.$post({ param: { id }, json: body }));

/** Закрытый месяц меняет, что можно делать в записях всех модулей, а перенос — сами задачи: перечитать всё. */
export function useClosingRefresh() {
  const client = useQueryClient();
  return useCallback(() => void client.invalidateQueries(), [client]);
}
