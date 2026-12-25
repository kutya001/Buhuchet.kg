import type { AiLogResult } from '@buhuchet/domain';
import type { Tx } from '../client';
import { aiLog, type AiLogAnswer, type AiLogOpen } from '../schema';

/** Строка журнала обращений через ИИ (П7). Человек и организация — из контекста транзакции. */
export interface AiLogEntry {
  /** Имя сотрудника или логин администратора — снимком. */
  userName: string;
  connectionId: string | null;
  aiName: string;
  /** Раздел таблицы доступов, `dict`, `help`, раздел Админки или пусто. */
  section?: string;
  tool?: string;
  /** «Что запросил». */
  title: string;
  /** «Условия запроса» словами. */
  args?: string;
  result: AiLogResult;
  rows?: number | null;
  answer?: AiLogAnswer | null;
  open?: AiLogOpen | null;
  ms?: number | null;
  /** Предложение, по которому записано: из журнала его отменяют (П16). */
  proposalId?: string | null;
  lineIds?: readonly string[];
}

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

export async function writeAiLog(tx: Tx, e: AiLogEntry): Promise<void> {
  await tx.insert(aiLog).values({
    userName: cut(e.userName, 200),
    connectionId: e.connectionId,
    aiName: cut(e.aiName, 100),
    section: e.section ?? '',
    tool: e.tool ?? '',
    title: cut(e.title, 200),
    args: cut(e.args ?? '', 2000),
    result: e.result,
    rows: e.rows ?? null,
    answer: e.answer ?? null,
    open: e.open ?? null,
    ms: e.ms ?? null,
    proposalId: e.proposalId ?? null,
    lineIds: e.lineIds ? [...e.lineIds] : null,
  });
}
