import { z } from 'zod';
import { IsoDate, Uuid } from './common';

/*
 * Таблица среза календаря «Отчетов для сдачи» и «Задач» (доработки 29.11.2026; прототип
 * modules/calendar.js `calMount` → `#cal-grid`): период и «Фильтры» календаря — параметрами общего
 * списка модуля (`calSliceQuery` домена). Читает их `calSliceRead`; период не длиннее сетки месяца —
 * проверяет метод (400 `calendar_range`).
 */
const Code = z.string().trim().max(60);

export const CalSliceParams = z.object({
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  /** Включённые виды событий через запятую. */
  ck: z.string().max(80).optional(),
  cwho: z.enum(['all', 'mine', 'byme']).optional(),
  cemp: Uuid.optional(),
  /** Контрагент или «gen» — «Общие задачи». */
  ccp: z.union([Uuid, z.literal('gen')]).optional(),
  crt: Code.optional(),
  ccat: Code.optional(),
  cover: z.literal('1').optional(),
});
export type CalSliceParams = z.infer<typeof CalSliceParams>;
