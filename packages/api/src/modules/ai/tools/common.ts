import { AI_PAGE_SIZE } from '@buhuchet/domain';
import { z } from 'zod';
import type { Tr } from '../tool';

/** Страница ответа: по 50 строк («показать дальше»). */
export const pageArg = z
  .number()
  .int()
  .min(1)
  .max(1000)
  .default(1)
  .describe('Страница ответа, по 50 строк: 2 — следующие 50');

/** «Это строки 1–50 из 120: попросите «покажи дальше»» — если за страницей есть ещё. */
export function pageNote(
  { total, page, items }: { total: number; page: number; items: readonly unknown[] },
  t: Tr,
): { x?: string } {
  if (total <= AI_PAGE_SIZE) return {};
  const from = (page - 1) * AI_PAGE_SIZE + 1;
  const to = from + items.length - 1;
  return { x: t(to < total ? 'ai.page.more' : 'ai.page.last', { с: from, по: to, всего: total }) };
}
