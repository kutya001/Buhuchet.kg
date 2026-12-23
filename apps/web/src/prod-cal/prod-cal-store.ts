'use client';

import type { CalendarEditKind, IsoDate } from '@buhuchet/domain';
import { useSyncExternalStore } from 'react';

/*
 * Что показано в «Производственном календаре» до перезагрузки страницы (прототип `PCAL`): год, день, вид,
 * подсветка плашкой, «Рабочие дни между датами». Дату и время в верхней панели нажимают на любом экране,
 * поэтому состояние — вне экрана: переход ставит сегодняшний день, вкладка его показывает.
 */

export type ProdCalView = 'year' | 'list';
export type ProdCalHighlight = 'work' | 'off' | 'short';

export interface ProdCalState {
  /** Год и день — после первого показа; до него — «сегодня» сервера. */
  year: number | null;
  day: IsoDate | null;
  view: ProdCalView;
  /** Норма: «По приказу» или с Орозо и Курман айт. */
  byOrder: boolean;
  highlight: ProdCalHighlight | null;
  range: { from: IsoDate; to: IsoDate } | null;
  /** Номер перехода к дню: на телефоне месяц дня прокручивается на экран. */
  jump: number;
}

let now: ProdCalState = {
  year: null,
  day: null,
  view: 'year',
  byOrder: true,
  highlight: null,
  range: null,
  jump: 0,
};
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function setProdCal(patch: Partial<ProdCalState>): void {
  now = { ...now, ...patch };
  for (const listener of listeners) listener();
}

const get = () => now;
export const useProdCal = (): ProdCalState => useSyncExternalStore(subscribe, get, get);

/** Показать день в виде «Год» (прототип `pcalOpen`, кнопка «Сегодня»). */
export const showProdCalDay = (day: IsoDate): void =>
  setProdCal({ view: 'year', year: Number(day.slice(0, 4)), day, jump: now.jump + 1 });

/** Что открыть в окне «Изменить день календаря»: вид дня сразу выбран («Сделать обычным днём»). */
export interface DayEdit {
  date: IsoDate;
  kind?: CalendarEditKind;
}
