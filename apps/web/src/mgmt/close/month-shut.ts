'use client';

import { MonthClosedError, type ClosingSection } from '@buhuchet/domain';
import { MgmtClosedMonths } from '@buhuchet/shared';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api, apiFailure } from '../../api-client';
import { useShell } from '../../shell/context';

/*
 * Закрытый месяц на чужих экранах (прототип v229 `mcWhy`): кнопка неактивна с причиной до записи. Сервер проверяет
 * сам ещё раз, поэтому пока список не пришёл, кнопки обычные.
 */

/** Почему запись этой даты менять нельзя; пусто — можно. */
export type MonthShut = (section: ClosingSection, date: string | null | undefined) => string;

const closedMonthsQuery = queryOptions({
  queryKey: ['mgmt', 'closing', 'months'],
  queryFn: async () => {
    const res = await api.api.mgmt.closings.months.$get();
    if (!res.ok) throw await apiFailure(res);
    return MgmtClosedMonths.parse(await res.json()).months;
  },
  staleTime: 60_000,
});

export const monthShutOf =
  (months: MgmtClosedMonths['months'] | undefined): MonthShut =>
  (section, date) => {
    const month = date?.slice(0, 7);
    const closed = months?.find((x) => x.month === month);
    return closed && !closed.open.includes(section)
      ? new MonthClosedError(section, closed.month).message
      : '';
  };

export function useMonthShut(): MonthShut {
  const { access } = useShell();
  const { data } = useQuery({ ...closedMonthsQuery, enabled: access.feature('mgmt') });
  return useCallback((section, date) => monthShutOf(data)(section, date), [data]);
}
