'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useSyncExternalStore } from 'react';
import type { MenuModuleId } from '@buhuchet/domain';
import { tabSubs } from './modules';

/*
 * Выбранный раздел вкладки (прототип v170 `KBA.sub`): «Уроки» → «Шаги» или «Показы», «Видео» →
 * «Список» или «Просмотры». Живёт, пока открыта страница; прежний адрес вкладки (`/kbadm/shows`)
 * приходит с `?sub=` — раздел ставит `useTabSubParam`.
 */
const chosen = new Map<string, string>();
const listeners = new Set<() => void>();
const keyOf = (moduleId: string, tabId: string) => `${moduleId}/${tabId}`;

export const tabSubStore = {
  get: (moduleId: MenuModuleId, tabId: string | null): string | null => {
    const subs = tabSubs(moduleId, tabId);
    if (!subs.length || tabId === null) return null;
    const v = chosen.get(keyOf(moduleId, tabId));
    return v && subs.includes(v) ? v : subs[0]!;
  },
  set: (moduleId: MenuModuleId, tabId: string, sub: string) => {
    if (!tabSubs(moduleId, tabId).includes(sub)) return;
    chosen.set(keyOf(moduleId, tabId), sub);
    for (const l of listeners) l();
  },
};

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Раздел вкладки; у вкладки без разделов — null. */
export function useTabSub(moduleId: MenuModuleId | null, tabId: string | null): string | null {
  return useSyncExternalStore(
    subscribe,
    () => (moduleId ? tabSubStore.get(moduleId, tabId) : null),
    () => (moduleId ? tabSubStore.get(moduleId, tabId) : null),
  );
}

/** `?sub=` в адресе (прежняя вкладка): раздел ставится, параметр уходит из адресной строки. */
export function useTabSubParam(moduleId: MenuModuleId, tabId: string) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const sub = params.get('sub');
  useEffect(() => {
    if (sub === null) return;
    tabSubStore.set(moduleId, tabId, sub);
    const rest = new URLSearchParams(params.toString());
    rest.delete('sub');
    const q = rest.toString();
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
  }, [sub, moduleId, tabId, params, pathname, router]);
}
