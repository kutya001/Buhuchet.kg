import { useSyncExternalStore } from 'react';

/** Чьи видео показать и какая вкладка открыта. */
export interface ModuleVideosOpen {
  module: string;
  title: string;
  /** Видимые вкладки модуля по порядку. */
  tabs: readonly { id: string; label: string }[];
  tab: string | null;
}
export interface ModuleVideosRequest extends ModuleVideosOpen {
  open: boolean;
}

/*
 * Окно открывает «?» модуля в верхней панели, а рисует оболочка отдельной частью скрипта
 * (`lazy-windows.tsx`).
 */
let now: ModuleVideosRequest | null = null;
const listeners = new Set<() => void>();
const set = (next: ModuleVideosRequest | null) => {
  now = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function openModuleVideos(o: ModuleVideosOpen): void {
  set({ ...o, open: true });
}

export function closeModuleVideos(): void {
  if (now?.open) set({ ...now, open: false });
}

export function useModuleVideosRequest(): ModuleVideosRequest | null {
  return useSyncExternalStore(
    subscribe,
    () => now,
    () => null,
  );
}
