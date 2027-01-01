'use client';

import { queryOptions } from '@tanstack/react-query';

/* Место блоков календаря на «Главном»: сами блоки и метод API — у потока 4. */

/** «Ждём от клиентов», «Заплатить в этом месяце», сколько просрочено. */
export const mainPlanQuery = queryOptions({
  queryKey: ['mgmt', 'main-plan'],
  queryFn: async (): Promise<{ wait: number; must: number; lateCount: number } | null> => null,
});

/** Переход в календарь на нужном виде и месяце. */
export function useOpenCalendar(): (state: {
  view?: 'y' | 'm' | 'pf';
  month?: string | null;
}) => void {
  return () => undefined;
}

/** «План на полгода вперёд». */
export function MainPlanBars() {
  return null;
}

/** «Ближайшие платежи». */
export function NearestPayments() {
  return null;
}
