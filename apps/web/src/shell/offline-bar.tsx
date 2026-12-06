'use client';

import { Note } from '@buhuchet/ui';
import { onlineManager } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { useT } from '../l10n/provider';

/*
 * Полоса «Нет связи» (аудит 06.12, Н-29; ТЗ «Доработки 06.12.2026» П20; в прототипе её нет —
 * docs/deviations.md п. О-152). Связь браузера знает `onlineManager` TanStack Query (события
 * `online` / `offline`): пока связи нет, запросы экранов ждут, а не падают; вернулась — все открытые
 * данные перечитываются (`refetchOnReconnect: 'always'` в `QueryProvider`).
 */

const subscribe = (fn: () => void) => onlineManager.subscribe(fn);
const online = () => onlineManager.isOnline();
// Сервер рисует страницу «на связи»: полоса появляется только по событию браузера.
const serverOnline = () => true;

/** Есть ли связь у браузера сейчас. */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, online, serverOnline);
}

/** Полоса над экраном модуля, пока нет связи. */
export function OfflineBar() {
  const t = useT();
  if (useOnline()) return null;
  return (
    <div data-offline="" role="alert">
      <Note tone="bad" icon="globe" center>
        {t('shell.offline')}
      </Note>
    </div>
  );
}
