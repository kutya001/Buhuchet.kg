import { sql } from 'drizzle-orm';
import type { Tx } from '../client';
import type { AiUndoData } from '../schema';

/*
 * «Отменить изменение» (доработки 25.12.2026, П16; миграция 0214): предложение видит только его автор, а
 * отменяет и владелец организации. Поэтому записанные строки читают и отмечают две функции базы: они сами
 * проверяют, что спрашивает автор или владелец той же организации.
 */

/** Записанная строка предложения. */
export interface AiUndoRow {
  kind: string;
  title: string;
  lineId: string;
  entity: string;
  entityId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown>;
  cells: string[];
  resultId: string | null;
  undo: AiUndoData | null;
  undoneAt: Date | null;
  /** Кто отменил — коротким именем. */
  undoneBy: string | null;
}

/** Записанные строки предложения; чужое — пусто, как несуществующее. */
export async function aiUndoRows(tx: Tx, proposalId: string): Promise<AiUndoRow[]> {
  const rows = await tx.execute<{
    kind: string;
    title: string;
    line_id: string;
    entity: string;
    entity_id: string | null;
    before: Record<string, unknown> | null;
    after: Record<string, unknown>;
    result_id: string | null;
    undo: AiUndoData | null;
    undone_at: Date | string | null;
    undone_by: string | null;
  }>(sql`select * from app.ai_undo_view(${proposalId}::uuid)`);
  return [...rows].map((r) => {
    const { cells, ...after } = r.after as { cells?: string[] };
    return {
      kind: r.kind,
      title: r.title,
      lineId: r.line_id,
      entity: r.entity,
      entityId: r.entity_id,
      before: r.before,
      after,
      cells: cells ?? [],
      resultId: r.result_id,
      undo: r.undo,
      undoneAt: r.undone_at ? new Date(r.undone_at) : null,
      undoneBy: r.undone_by,
    };
  });
}

/** Отметить строку отменённой: второе нажатие ждёт первое и получает `false`. */
export async function markAiUndone(tx: Tx, lineId: string): Promise<boolean> {
  const [row] = await tx.execute<{ ok: boolean }>(
    sql`select app.ai_undo_mark(${lineId}::uuid) as ok`,
  );
  return row?.ok === true;
}
