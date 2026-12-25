import {
  aiLogRecord,
  aiUndoRows,
  markAiUndone,
  withOrgContext,
  writeAiLog,
  type AiCaller,
  type AiLogOpen,
  type AiUndoRow,
  type Tx,
} from '@buhuchet/db';
import {
  AI_ACTION_RULES,
  aiActAllowed,
  formatMomentRu,
  hasPermission,
  type PermissionId,
} from '@buhuchet/domain';
import type { AiLogUndo } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import { apiFail } from '../../errors';
import { flushEvents } from '../telegram/outbox';
import { proposalKindOf } from './proposal-kinds';
import {
  contextOf,
  lineRefusal,
  type AiKindContext,
  type AiKindUndo,
  type AiProposalKind,
  type AiUndoLine,
} from './proposals';
import { callerName, permissionNames, textsOf } from './run-tool';
import { rightsText, type Tr } from './tool';

/*
 * «Отменить изменение» из журнала (доработки 25.12.2026, П16; прототип v221 `aiUndoOf`, `aiUndoDlg`):
 * возвращает «Было», если запись с тех пор никто не менял. Отменяет сам сотрудник и владелец организации; это
 * действие человека на сайте, поэтому доступы ИИ тут ни при чём — проверяются обычные права, а у статусов ещё
 * «Откат статусов» и причина. Как вернуть запись, знает её вид предложения (`AiKindUndo`).
 */

/** Запись журнала, из которой отменяют. */
type UndoSource = Pick<
  NonNullable<Awaited<ReturnType<typeof aiLogRecord>>>,
  'proposalId' | 'lineIds'
>;

interface UndoLine {
  row: AiUndoRow;
  why: string | null;
}

/** Состав права: чего не хватает тому, кто отменяет, — словами. */
async function missingRight(ctx: AiKindContext, kind: AiProposalKind): Promise<string | null> {
  if (!kind.act) return ctx.t('ai.stop.any');
  const { subject } = ctx.caller.access!;
  const has = (p: PermissionId) => hasPermission(subject, p);
  const rule = AI_ACTION_RULES[kind.act];
  if (rule.owner && !subject.isOwner) return ctx.t('ai.stop.act_owner');
  const needs: readonly PermissionId[] = !aiActAllowed(kind.act, has)
    ? rule.permissions
    : rule.undo === 'rollback' && !has('rollback')
      ? ['rollback']
      : [];
  if (!needs.length) return null;
  const names = await permissionNames(ctx.tx, needs);
  return ctx.t('ai.stop.act_right', { права: rightsText(needs, names, ctx.t) });
}

const lineOf = (row: AiUndoRow): AiUndoLine => ({
  id: row.lineId,
  entity: row.entity,
  entityId: row.entityId,
  before: row.before,
  after: row.after,
  cells: row.cells,
  resultId: row.resultId,
  undo: row.undo!,
});

/** Одни и те же поля с теми же значениями; порядок полей не важен: `jsonb` хранит их по-своему. */
const plain = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(plain)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v)
            .filter(([, x]) => x !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, x]) => [k, plain(x)]),
        )
      : v;
const same = (a: unknown, b: unknown) => JSON.stringify(plain(a)) === JSON.stringify(plain(b));

/** Почему каждую из строк не вернуть (порядок причин — как в прототипе); `null` — можно. */
async function linesOf(
  ctx: AiKindContext,
  kind: AiProposalKind,
  rows: readonly AiUndoRow[],
): Promise<UndoLine[]> {
  const { t } = ctx;
  const live = rows.filter((r) => !r.undoneAt && r.undo);
  const now =
    kind.undo && live.length ? await kind.undo.now(ctx, live.map(lineOf)) : live.map(() => null);
  const nowOf = new Map(live.map((r, i) => [r.lineId, now[i] ?? null]));
  const right = kind.undo && live.length ? await missingRight(ctx, kind) : null;
  const why = (r: AiUndoRow): string | null => {
    if (r.undoneAt) {
      return t('ai.undo.done', { когда: formatMomentRu(r.undoneAt), кто: r.undoneBy ?? '—' });
    }
    if (!kind.undo || !r.undo) return t(r.kind === 'cp_new' ? 'ai.undo.new_cp' : 'ai.undo.new');
    const value = nowOf.get(r.lineId);
    if (!value) return t('ai.undo.gone');
    return right ?? (same(value, r.undo.to) ? null : t('ai.undo.changed'));
  };
  return rows.map((row) => ({ row, why: why(row) }));
}

/** Строки этой записи журнала; отменять нечего (запрос, отказ, прежняя запись, чужое) — `null`. */
async function sourceLines(
  ctx: AiKindContext,
  source: UndoSource,
): Promise<{ kind: AiProposalKind; lines: UndoLine[] } | null> {
  if (!source.proposalId || !source.lineIds?.length) return null;
  const ids = new Set(source.lineIds);
  const rows = (await aiUndoRows(ctx.tx, source.proposalId)).filter((r) => ids.has(r.lineId));
  const kind = rows[0] && proposalKindOf(rows[0].kind);
  return kind ? { kind, lines: await linesOf(ctx, kind, rows) } : null;
}

const needsReason = (kind: AiProposalKind) =>
  !!kind.act && AI_ACTION_RULES[kind.act].undo === 'rollback';

/** «Сейчас» и «Вернётся»: по умолчанию «Станет» и «Было» из таблицы предложения. */
const cellsOf = (undo: AiKindUndo | undefined, row: AiUndoRow, t: Tr): [string, string] =>
  undo?.cells?.(lineOf(row), t) ?? [row.cells[3] ?? '—', row.cells[2] ?? '—'];

/** Что показать в записи журнала: можно ли отменить, почему нельзя и что вернётся. */
export async function undoView(
  deps: ApiDeps,
  tx: Tx,
  caller: AiCaller,
  t: Tr,
  source: UndoSource,
): Promise<AiLogUndo | null> {
  if (!caller.orgId || !caller.access) return null;
  const found = await sourceLines(contextOf(deps, tx, caller, t), source);
  if (!found) return null;
  const { kind, lines } = found;
  return {
    title: lines[0]!.row.title,
    why: lines.some((l) => !l.why) ? null : lines[0]!.why,
    reason: needsReason(kind),
    note: kind.undo?.note ? t(kind.undo.note) : null,
    head: kind.head.slice(0, 2).map((h) => t(h)),
    lines: lines.map(({ row, why }) => {
      const [now, back] = why ? ['—', '—'] : cellsOf(kind.undo, row, t);
      return {
        id: row.lineId,
        cells: [row.cells[0] ?? '—', row.cells[1] ?? '—'],
        now,
        back,
        why,
      };
    }),
  };
}

/**
 * Отменить всё, что ещё можно: каждая строка — в своей точке сохранения, отказ одной не мешает другим. Отметка
 * «отменено» ставится раньше записи: второе нажатие ждёт первое и ничего не меняет. Записи берутся по порядку
 * номеров, строки одной записи — с последней.
 */
export async function undoAiChange(
  deps: ApiDeps,
  caller: AiCaller,
  logId: number,
  given: string,
): Promise<number> {
  const t = await textsOf(deps);
  const orgId = caller.orgId!;
  const { count, queued } = await withOrgContext(
    deps.db,
    { orgId, userId: caller.userId, via: 'ai_undo' },
    async (tx) => {
      const isOwner = caller.access!.subject.isOwner;
      const log = await aiLogRecord(tx, logId, {
        t,
        admin: false,
        userId: isOwner ? 'all' : caller.userId,
      });
      const ctx = contextOf(deps, tx, caller, t);
      const found = log && (await sourceLines(ctx, log));
      if (!found) return apiFail(404, 'not_found', 'Запись журнала не найдена');
      const { kind, lines } = found;
      const reason = needsReason(kind) ? given.trim() : '';
      if (needsReason(kind) && !reason) {
        return apiFail(400, 'ai_undo_reason', 'Укажите причину', { field: 'reason' });
      }
      const order = lines
        .map((l, i) => ({ ...l, i }))
        .filter((l) => !l.why)
        .sort((a, b) => (a.row.entityId ?? '').localeCompare(b.row.entityId ?? '') || b.i - a.i);
      const events: string[] = [];
      let n = 0;
      for (const { row } of order) {
        try {
          const done = await tx.transaction(async (inner) => {
            const at = { ...ctx, tx: inner };
            if (!(await markAiUndone(inner, row.lineId))) return null;
            // Соседняя строка могла вернуть ту же запись: «сейчас» — заново.
            const [now] = await kind.undo!.now(at, [lineOf(row)]);
            if (!now || !same(now, row.undo!.to)) throw new Stale();
            return (await kind.undo!.revert(at, lineOf(row), reason)) ?? {};
          });
          if (!done) continue;
          events.push(...(done.queued ?? []));
          n++;
        } catch (err) {
          if (!(err instanceof Stale)) await lineRefusal(err, t);
        }
      }
      if (!n) return { count: 0, queued: [] };
      await writeAiLog(tx, {
        userName: callerName(caller),
        connectionId: null,
        aiName: '',
        section: kind.section,
        title: t('ai.undo.log.title', { что: lines[0]!.row.title }),
        args:
          (log.userId === caller.userId
            ? t('ai.undo.log.own')
            : t('ai.undo.log.other', { кто: log.person })) +
          (reason ? t('ai.undo.log.reason', { причина: reason }) : ''),
        result: 'undone',
        rows: n,
        answer: { t: t('ai.undo.log.answer', { n }) },
        open: log.open as AiLogOpen | null,
      });
      return { count: n, queued: events };
    },
  );
  await flushEvents(deps, orgId, queued);
  return count;
}

/** Запись изменилась между проверкой и возвратом: строка не отменяется, отметка откатывается. */
class Stale extends Error {}
