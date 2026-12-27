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
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { SAVED_EVENT } from '../api-client';
import { useViewSettings } from '../lists/view-settings';
import { useShell } from '../shell/context';
import { calendarQuery, prodCalendarQuery } from './calendar-data';
import {
  calInputOf,
  calViewOf,
  extraRanges,
  fetchRange,
  mergeCalendarData,
  prodCalendarOf,
} from './calendar-model';

/**
 * Что показано в календаре места до перезагрузки страницы (прототип `S.calv`): период, срез, «На весь
 * экран»; вид, фильтры, мини-кнопки и «Праздники» ещё и запоминаются у пользователя (настройки вида
 * `cal.<место>`, прототип `calSave`).
 */
const remembered = new Map<CalPlace, CalState>();
/** День, на котором календарь места откроется в следующий раз (`openCalendarDay`). */
const jumps = new Map<CalPlace, IsoDate>();

/** Открыть календарь места на дне со срезом этого дня (прототип `pcalDayBind`, `data-pcgo`). */
export function openCalendarDay(place: CalPlace, day: IsoDate): void {
  jumps.set(place, day);
}

/**
 * Календарь места (прототип `calState`, `calRender`): состояние, события периода с сервера,
 * производственный календарь. Один хук на место: «Главная» отдаёт его и календарю, и «Статистике».
 */
export function useCalendar(place: CalPlace, today: IsoDate) {
  const { employeeId, acting } = useShell();
  const client = useQueryClient();
  // Запись из окон (отчёт, задача, повтор) — события места перечитываются: клетки и таблица среза вместе.
  useEffect(() => {
    const saved = () => void client.invalidateQueries({ queryKey: ['home', 'calendar', place] });
    window.addEventListener(SAVED_EVENT, saved);
    return () => window.removeEventListener(SAVED_EVENT, saved);
  }, [client, place]);
  const view = useViewSettings(calViewKey(place));
  const phone = useMediaQuery(PHONE_QUERY);
  const [local, setLocal] = useState<CalState | null>(() => remembered.get(place) ?? null);
  const [jump, setJump] = useState<IsoDate | null>(() => jumps.get(place) ?? null);
  useEffect(() => void jumps.delete(place), [place]);
  const base = local ?? (view.ready ? calStateOf(place, view.settings.cal, today) : null);
  const st = base && jump ? { ...base, anchor: jump, sel: { from: jump, to: jump } } : base;

  const update = (fn: (s: CalState) => CalState) => {
    if (!st) return;
    const next = fn(st);
    remembered.set(place, next);
    setLocal(next);
    setJump(null);
    const saved = calSavedOf(next);
    if (JSON.stringify(saved) !== JSON.stringify(calSavedOf(st)))
      view.save({ ...view.settings, cal: saved });
  };

  const range = st ? fetchRange(st) : { from: today, to: today };
  const query = useQuery({ ...calendarQuery(place, range.from, range.to), enabled: !!st });
  // Срез, период «Статистики» и сегодня за пределами сетки — отдельными запросами (каждый ≤ месяца).
  const extra = useQueries({
    queries: (st ? extraRanges(st, today, range) : []).map((r) => ({
      ...calendarQuery(place, r.from, r.to),
      enabled: !!st,
    })),
  });
  const y1 = Number(range.from.slice(0, 4));
  const y2 = Number(range.to.slice(0, 4));
  const cal1 = useQuery({ ...prodCalendarQuery(y1), enabled: !!st });
  const cal2 = useQuery({ ...prodCalendarQuery(y2), enabled: !!st && y2 !== y1 });
  const prod = useMemo(
    () => prodCalendarOf([cal1.data, y2 !== y1 ? cal2.data : undefined]),
    [cal1.data, cal2.data, y1, y2],
  );

  const extraData = extra.map((q) => q.data);
  const extraKey = extra.map((q) => `${q.dataUpdatedAt}`).join(',');
  const data = useMemo(
    () =>
      query.data
        ? mergeCalendarData(
            query.data,
            extraData.filter((d): d is NonNullable<typeof d> => !!d),
          )
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ответы добавочных периодов — по времени ответа
    [query.data, extraKey],
  );
  const input = useMemo(() => (data ? calInputOf(data) : null), [data]);
  const v = st
    ? calViewOf(
        place,
        st,
        employeeId ?? '',
        today,
        acting.map((x) => x.id),
      )
    : null;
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
    failed: query.isError || extra.some((q) => q.isError),
    retry: () => {
      void query.refetch();
      for (const q of extra) if (q.isError) void q.refetch();
    },
  };
}

export type CalendarApi = ReturnType<typeof useCalendar>;
