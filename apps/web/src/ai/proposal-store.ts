'use client';

import { useSyncExternalStore } from 'react';

/*
 * Окно «Предложение от ИИ» открывают ссылка из Claude (`?ai=<номер>`), колокольчик и «Ждут моих действий», а
 * рисует его одна `ProposalHost` в оболочке — поверх любого экрана организации и Админки.
 */

export interface ProposalSlot {
  id: string;
  open: boolean;
  n: number;
}

let now: ProposalSlot | null = null;
const listeners = new Set<() => void>();
const set = (next: ProposalSlot | null) => {
  now = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const openAiProposal = (id: string): void => set({ id, open: true, n: (now?.n ?? 0) + 1 });

export function closeAiProposal(): void {
  if (now?.open) set({ ...now, open: false });
}

export const useAiProposalSlot = (): ProposalSlot | null =>
  useSyncExternalStore(
    subscribe,
    () => now,
    () => null,
  );
