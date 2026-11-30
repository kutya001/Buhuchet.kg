'use client';

import {
  calEvents,
  calOverdue,
  calSavedOf,
  calStateOf,
  calViewKey,
  type CalPlace,
  type CalState,
  type IsoDate,
} from '@buhuchet/domain';
import { PHONE_QUERY, useMediaQuery } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useViewSettings } from '../lists/view-settings';
import { useShell } from '../shell/context';
import { calendarQuery, prodCalendarQuery } from './calendar-data';
import { calInputOf, calViewOf, fetchRange, prodCalendarOf } from './calendar-model';

/**
 * Что показано в календаре места до перезагрузки страницы (прототип `S.calv`): период, срез, «На весь
 * экран»; вид, фильтры, мини-кнопки и «Праздники» ещё и запоминаются у пользователя (настройки вида
 * `cal.<место>`, прототип `calSave`).
 */
const remembered = new Map<CalPlace, CalState>();

/**
 * Календарь места (прототип `calState`, `calRender`): состояние, события периода с сервера,
 * производственный календарь. Один хук на место: «Главная» отдаёт его и календарю, и «Статистике».
 */
export function useCalendar(place: CalPlace, today: IsoDate) {
  const { employeeId } = useShell();
  const view = useViewSettings(calViewKey(place));
  const phone = useMediaQuery(PHONE_QUERY);
  const [local, setLocal] = useState<CalState | null>(() => remembered.get(place) ?? null);
  const st = local ?? (view.ready ? calStateOf(place, view.settings.cal, today) : null);

  const update = (fn: (s: CalState) => CalState) => {
    if (!st) return;
    const next = fn(st);
    remembered.set(place, next);
    setLocal(next);
    const saved = calSavedOf(next);
    if (JSON.stringify(saved) !== JSON.stringify(calSavedOf(st)))
      view.save({ ...view.settings, cal: saved });
  };

  const range = st ? fetchRange(st) : { from: today, to: today };
  const query = useQuery({ ...calendarQuery(place, range.from, range.to), enabled: !!st });
  const y1 = Number(range.from.slice(0, 4));
  const y2 = Number(range.to.slice(0, 4));
  const cal1 = useQuery({ ...prodCalendarQuery(y1), enabled: !!st });
  const cal2 = useQuery({ ...prodCalendarQuery(y2), enabled: !!st && y2 !== y1 });
  const prod = useMemo(
    () => prodCalendarOf([cal1.data, y2 !== y1 ? cal2.data : undefined]),
    [cal1.data, cal2.data, y1, y2],
  );

  const data = query.data;
  const input = useMemo(() => (data ? calInputOf(data) : null), [data]);
  const v = st ? calViewOf(place, st, employeeId ?? '', today) : null;
  const events = (from: IsoDate, to: IsoDate) => (input && v ? calEvents(input, v, from, to) : []);
  const overdue = (from: IsoDate) => (input && v ? calOverdue(input, v, from) : []);

  return {
    place,
    today,
    phone,
    st,
    update,
    data,
    input,
    view: v,
    prod,
    events,
    overdue,
    loading: query.isPending,
    failed: query.isError,
    retry: () => void query.refetch(),
  };
}

export type CalendarApi = ReturnType<typeof useCalendar>;
