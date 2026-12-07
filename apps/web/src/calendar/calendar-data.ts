'use client';

import type { CalPlace, IsoDate } from '@buhuchet/domain';
import { CalendarData, HomeWaiting, ProductionCalendarYear } from '@buhuchet/shared';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { REFERENCE_STALE_TIME } from '../query';
import { api, apiFailure } from '../api-client';

/*
 * Данные календаря (доработки 29.11.2026; прототип modules/calendar.js): события за период в области
 * сотрудника, «Ждут моих действий» «Главной» и производственный календарь года. Ключи — под `home`: после
 * записи из окон «Главная» перечитывает их вместе со «Сводкой» (`useHomeRefreshOnSave`).
 */

type JsonResponse = { ok: boolean; status: number; json(): Promise<unknown> };

const json = async <T>(res: JsonResponse, parse: (v: unknown) => T) => {
  if (!res.ok) throw await apiFailure(res);
  return parse(await res.json());
};

/** События места за период (не длиннее 6 недель). */
export const calendarQuery = (place: CalPlace, from: IsoDate, to: IsoDate) =>
  queryOptions({
    queryKey: ['home', 'calendar', place, from, to],
    queryFn: async () =>
      json(await api.api.calendar.$get({ query: { place, from, to } }), (v) =>
        CalendarData.parse(v),
      ),
    staleTime: 0,
    placeholderData: keepPreviousData,
  });

/** «Ждут моих действий». */
export const homeWaitingQuery = queryOptions({
  queryKey: ['home', 'waiting'],
  queryFn: async () => json(await api.api.home.waiting.$get(), (v) => HomeWaiting.parse(v)),
  staleTime: 0,
});

/** Праздники, переносы и рабочие субботы года — справочник платформы, меняется редко. */
export const prodCalendarQuery = (year: number) =>
  queryOptions({
    queryKey: ['production-calendar', year],
    queryFn: async () =>
      json(await api.api['production-calendar'].$get({ query: { year: String(year) } }), (v) =>
        ProductionCalendarYear.parse(v),
      ),
    staleTime: REFERENCE_STALE_TIME,
  });
