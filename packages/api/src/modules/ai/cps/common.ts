import { aiContractorRows, type AiContractorRow, type AiProposalLineInput } from '@buhuchet/db';
import { ApiError } from '@buhuchet/shared';
import { HTTPException } from 'hono/http-exception';
import { scopeSqlOf } from '../../contractors/common';
import type { AiKindContext, AiLineCheck, AiUndoLine } from '../proposals';
import type { Tr } from '../tool';

/*
 * Общее у действий ИИ с контрагентами (доработки 25.12.2026, П14; прототип v221 `modules/ai-acts.js`): область
 * сотрудника и «в архиве» проверяются здесь у каждого вида, записывают функции экранов.
 */

/** Строк в одном предложении о контрагентах (прототип `AI_ROWS_MAX`). */
export const CP_LINES_MAX = 50;

/** Контрагенты строк в области сотрудника, как в карточке. */
export const rowsOf = (
  { tx, caller }: Pick<AiKindContext, 'tx' | 'caller'>,
  lines: readonly { entityId: string | null }[],
  scope = scopeSqlOf(caller.access!.subject),
) =>
  aiContractorRows(
    tx,
    lines.flatMap((l) => (l.entityId ? [l.entityId] : [])),
    scope,
  );

/** Почему с контрагентом строки сейчас ничего не сделать. */
export function rowStop(row: AiContractorRow | undefined, t: Tr): string | null {
  if (!row) return t('ai.prop.cp_gone');
  return row.serviceStatus === 'archived' ? t('ai.cps.why.archived') : null;
}

export const OK: AiLineCheck = { why: null };

/** Те же значения; порядок полей не важен: `jsonb` хранит их по-своему. */
export const same = (a: unknown, b: unknown) => plain(a) === plain(b);
const plain = (v: unknown): string =>
  JSON.stringify(v ?? null, (_, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  );

/** Отказ метода API словами: нет отказа — null; неожиданная ошибка уходит дальше. */
export async function refusalWords(
  run: () => Promise<unknown>,
): Promise<{ code: string; message: string; details: Record<string, unknown> } | null> {
  try {
    await run();
    return null;
  } catch (err) {
    if (!(err instanceof HTTPException) || err.status >= 500 || !err.res) throw err;
    const body = ApiError.safeParse(await err.res.clone().json());
    if (!body.success) throw err;
    const { code, message, details } = body.data.error;
    return { code, message, details: (details ?? {}) as Record<string, unknown> };
  }
}

/** Не больше `CP_LINES_MAX` строк: об остальных ИИ скажет человеку. */
export function capLines(lines: AiProposalLineInput[], skipped: string[], t: Tr): void {
  const over = lines.splice(CP_LINES_MAX);
  if (over.length) skipped.push(t('ai.cps.skip.max', { n: CP_LINES_MAX, ещё: over.length }));
}

/** «Данные: ОсОО «Ромашка»» у одного контрагента, «…, строк: 5» у нескольких. */
export function titleOf(lines: readonly AiProposalLineInput[], key: string, t: Tr): string {
  const ids = new Set(lines.map((l) => l.entityId));
  return ids.size === 1 ? t(key, { кто: lines[0]!.cells[0]! }) : t(`${key}_n`, { n: lines.length });
}

/** Контрагент отменяемой строки. */
export const undoRow = async (ctx: AiKindContext, line: AiUndoLine) =>
  (await rowsOf(ctx, [line])).get(line.entityId ?? '');

/** Открыть карточку контрагента. */
export const openCp = (l: { entityId: string | null }) =>
  l.entityId ? ({ k: 'cp', id: l.entityId } as const) : null;
