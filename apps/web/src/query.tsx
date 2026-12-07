'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { ApiFailure } from './api-client';

/**
 * Ошибка запроса повторяется один раз. Запрос дольше предела сервера (`query_timeout`) — нет: второй
 * раз он упрётся в тот же предел, а человек будет ждать вдвое дольше. Отказ сервера 4xx (нет права,
 * записи нет, неверный запрос) — тоже нет: повтор ответит тем же, а причина появится позже (аудит
 * 06.12.2026, Н-32). Повторяются обрыв связи и ошибки сервера 5xx.
 */
export function retryOnce(failures: number, error: unknown): boolean {
  if (failures >= 1) return false;
  if (!(error instanceof ApiFailure)) return true;
  return error.error.code !== 'query_timeout' && !(error.status >= 400 && error.status < 500);
}

/**
 * Справочники платформы (виды отчётов, режимы, органы, календарь, причины переноса срока) меняются раз
 * в месяцы: вкладка читает их один раз и до перезагрузки берёт из памяти, а при перезагрузке браузер
 * перепроверяет ответ по ETag — 304 без тела (аудит 06.12.2026, Н-63).
 */
export const REFERENCE_STALE_TIME = Infinity;

/**
 * Данные экранов за входом — через TanStack Query: один кеш на вкладку браузера, поэтому соседняя
 * вкладка, которая въезжает при свайпе, и сам экран не запрашивают одно и то же дважды. Ошибка
 * запроса повторяется один раз (`retryOnce`), затем экран показывает «Повторить». Пока у браузера
 * нет связи, сверху полоса «Нет связи» (`OfflineBar`); вернулась связь — открытые экраны
 * перечитываются все, а не только устаревшие (аудит 06.12.2026, Н-29).
 */
export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: retryOnce,
            refetchOnWindowFocus: false,
            refetchOnReconnect: 'always',
            staleTime: 30_000,
          },
        },
      }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
