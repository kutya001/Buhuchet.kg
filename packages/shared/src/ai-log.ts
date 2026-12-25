import { AI_LOG_RESULTS } from '@buhuchet/domain';
import { z } from 'zod';
import { listPageSchema, ListExportParams, ListQueryParams, ListValuesQuery } from './list';

/* Журнал обращений через ИИ (доработки 25.12.2026, П7; прототип v221 `aiLogGrid`, `aiLogDlg`). */

/** Знаков ответа в строке списка: целиком ответ — в окне обращения и в Excel. */
export const AI_LOG_ANSWER_CUT = 300;

/** «Только мои»: у владельца без него — обращения всей организации, у остальных всегда только свои. */
const Mine = { mine: z.literal('1').optional() };
export const AiLogListQuery = ListQueryParams.extend(Mine);
export const AiLogValuesQuery = ListValuesQuery.extend(Mine);
export const AiLogExportQuery = ListExportParams.extend(Mine);
export const AiLogIdParam = z.object({
  id: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});

export const AiLogRow = z.object({
  id: z.number().int(),
  at: z.iso.datetime(),
  /** Организация или «Платформа». */
  orgName: z.string(),
  person: z.string(),
  aiName: z.string(),
  title: z.string(),
  result: z.enum(AI_LOG_RESULTS),
  /** Раздел словами. */
  section: z.string(),
  rows: z.number().int().nullable(),
  args: z.string(),
  /** Начало ответа одной строкой. */
  answer: z.string(),
});
export type AiLogRow = z.infer<typeof AiLogRow>;
export const AiLogList = listPageSchema(AiLogRow);
export type AiLogList = z.infer<typeof AiLogList>;

/** «Отменить изменение» (П16): что вернётся и почему нельзя. */
export const AiLogUndo = z.object({
  title: z.string(),
  /** Почему отменить нельзя ничего; `null` — хотя бы одну строку можно. */
  why: z.string().nullable(),
  /** Откат статуса: нужна причина. */
  reason: z.boolean(),
  note: z.string().nullable(),
  head: z.array(z.string()),
  lines: z.array(
    z.object({
      id: z.uuid(),
      cells: z.array(z.string()),
      now: z.string(),
      back: z.string(),
      why: z.string().nullable(),
    }),
  ),
});
export type AiLogUndo = z.infer<typeof AiLogUndo>;

export const AiUndoRequest = z.strictObject({ reason: z.string().trim().max(500).default('') });
/** Сколько строк вернулось; 0 — запись уже изменили или отменили. */
export const AiUndone = z.object({ undone: z.number().int() });

/** Обращение целиком: запрос, ответ как у ИИ и куда ведёт «Открыть запись». */
export const AiLogRecord = AiLogRow.omit({ answer: true }).extend({
  answer: z
    .object({
      t: z.string().optional(),
      head: z.array(z.string()).optional(),
      rows: z.array(z.array(z.string())).optional(),
      x: z.string().optional(),
    })
    .nullable(),
  /** Пусто — открывать нечего или запись не этого человека. */
  open: z.object({ k: z.string(), id: z.string() }).nullable(),
  /** Пусто — отменять нечего: запрос, отказ, запись Админки. */
  undo: AiLogUndo.nullable(),
});
export type AiLogRecord = z.infer<typeof AiLogRecord>;
