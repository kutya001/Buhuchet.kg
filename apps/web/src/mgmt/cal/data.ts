'use client';

import type { YearMonth } from '@buhuchet/domain';
import {
  ListValues,
  MgmtCalendar,
  MgmtLateCount,
  MgmtMainPlan,
  MgmtPlanFact,
  MgmtPlanFactList,
  MgmtRecurringForm,
  MgmtRecurringList,
  type MgmtPlanFactList as PlanFactList,
} from '@buhuchet/shared';
import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { api, apiFailure, SAVED_EVENT } from '../../api-client';
import type { FetchListPage } from '../../lists/use-list-page';

/** «Учёт» → «Платёжный календарь» и план «Главного»: запросы (прототип v229 modules/mgmt-plan.js). */

type JsonResponse = { ok: boolean; status: number; json(): Promise<unknown> };
/** Ответ метода: отказ — `ApiFailure`, данные проверены схемой. */
export const mgmtJson = async <T>(
  send: Promise<JsonResponse>,
  schema: { parse: (v: unknown) => T },
): Promise<T> => {
  const res = await send;
  if (!res.ok) throw await apiFailure(res);
  return schema.parse(await res.json());
};

export const mgmtApi = api.api.mgmt;
const KEY = ['mgmt'] as const;

/** Деньги меняют из многих окон: после любого сохранения экраны «Учёта» перечитываются. */
export function useMgmtFresh(): void {
  const client = useQueryClient();
  useEffect(() => {
    const saved = () => {
      void client.invalidateQueries({ queryKey: KEY });
      for (const key of ['ma.pf', 'ma.debt', 'ma.cp', 'ma.state'])
        void client.invalidateQueries({ queryKey: ['list', key] });
    };
    window.addEventListener(SAVED_EVENT, saved);
    return () => window.removeEventListener(SAVED_EVENT, saved);
  }, [client]);
}

export const calendarQuery = (month: YearMonth | null) =>
  queryOptions({
    queryKey: [...KEY, 'calendar', month],
    queryFn: () => mgmtJson(mgmtApi.calendar.$get({ query: month ? { month } : {} }), MgmtCalendar),
    staleTime: 0,
  });

/** Красное число у вкладки: сколько к оплате уже просрочено. */
export const mgmtLateQuery = queryOptions({
  queryKey: [...KEY, 'calendar', 'late'],
  queryFn: () => mgmtJson(mgmtApi.calendar.late.$get(), MgmtLateCount),
  staleTime: 60_000,
});

export const planFactQuery = (month: YearMonth) =>
  queryOptions({
    queryKey: [...KEY, 'plan-fact', month],
    queryFn: () => mgmtJson(mgmtApi['plan-fact'].$get({ query: { month } }), MgmtPlanFact),
    staleTime: 0,
  });

export type PlanFactRow = PlanFactList['items'][number];
export const fetchPlanFactRows: FetchListPage<PlanFactRow> = (params) =>
  mgmtJson(
    mgmtApi['plan-fact'].rows.$get({
      query: params as Record<string, string> & { month: string },
    }),
    MgmtPlanFactList,
  );
export const planFactValues = (month: YearMonth) => (col: string, q?: string) =>
  mgmtJson(
    mgmtApi['plan-fact'].values.$get({ query: { month, col, ...(q ? { q } : {}) } }),
    ListValues,
  );

export const recurringQuery = queryOptions({
  queryKey: [...KEY, 'recurring'],
  queryFn: () => mgmtJson(mgmtApi.recurring.$get(), MgmtRecurringList),
  staleTime: 0,
});

export const recurringFormQuery = (id: string | null) =>
  queryOptions({
    queryKey: [...KEY, 'recurring-form', id],
    queryFn: () =>
      mgmtJson(mgmtApi.recurring.form.$get({ query: id ? { id } : {} }), MgmtRecurringForm),
    staleTime: 0,
  });

/** «Главное»: план на полгода, ближайшие платежи, «Ждём» и «Надо заплатить» — одним запросом. */
export const mainPlanQuery = queryOptions({
  queryKey: [...KEY, 'main-plan'],
  queryFn: () => mgmtJson(mgmtApi['main-plan'].$get(), MgmtMainPlan),
  staleTime: 0,
});

/* Вид, месяц и день календаря держатся, пока открыта программа (прототип `S.maCal`, `S.maCalM`, `S.maCalD`). */

export type CalendarView = 'y' | 'm' | 'pf' | 'rec';
export interface CalendarState {
  view: CalendarView;
  month: YearMonth | null;
  day: string;
}
let state: CalendarState = { view: 'y', month: null, day: '' };
const listeners = new Set<() => void>();
/** Открыть календарь на виде и месяце: им пользуются и переходы с «Главного». */
export function setCalendar(next: Partial<CalendarState>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useCalendarState = (): CalendarState =>
  useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
