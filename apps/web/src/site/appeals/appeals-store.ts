'use client';

import { useSyncExternalStore } from 'react';
import type { ContractorSitePrefill } from '../../contractors/contractor-form-model';

/*
 * Окна обращений с сайта открывают список, колокольчик и ссылка из Telegram (прототип `siteApOpen`,
 * `sapCloseDlg`), а рисует их одна `SiteAppealsHost` в оболочке: карточка, поверх неё «Закрыть обращение»;
 * «Новый контрагент» из карточки — уже без неё.
 */

interface Slot<T> {
  data: T;
  open: boolean;
  n: number;
}

export interface AppealsState {
  card: Slot<{ id: string }> | null;
  close: Slot<{ id: string }> | null;
  create: Slot<ContractorSitePrefill> | null;
}

let now: AppealsState = { card: null, close: null, create: null };
let counter = 0;
const listeners = new Set<() => void>();
const set = (patch: Partial<AppealsState>) => {
  now = { ...now, ...patch };
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const slot = <T>(data: T): Slot<T> => ({ data, open: true, n: ++counter });

/** Карточка обращения. */
export const openAppealCard = (id: string): void => set({ card: slot({ id }) });
/** «Закрыть обращение» с итогом. */
export const openAppealClose = (id: string): void => set({ close: slot({ id }) });
/** «Новый контрагент», заполненный из обращения. */
export const openAppealContractor = (pre: ContractorSitePrefill): void =>
  set({ create: slot(pre) });

export function closeAppealWindow(which: keyof AppealsState): void {
  const cur = now[which];
  if (cur?.open) set({ [which]: { ...cur, open: false } });
}

export function useAppealsState(): AppealsState {
  return useSyncExternalStore(
    subscribe,
    () => now,
    () => now,
  );
}
