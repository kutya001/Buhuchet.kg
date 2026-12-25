import { auditActorName, redactChanges, type HistoryEntity } from '@buhuchet/domain';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Tx } from './client';
import type { HistoryEntry } from './history';
import { platformAuditLog } from './schema';

/** Запись истории общих данных платформы: как у организации, но без контрагента. */
export type PlatformHistoryEntry = Omit<HistoryEntry, 'contractorId'>;

/** Причина записи, сделанной через ИИ администратора: своего столбца `via` у истории платформы нет. */
const VIA_AI = 'через ИИ';

/** Кто сделал запись истории платформы; через ИИ — с пометкой рядом с именем. */
export function platformActor(row: { actorUserId: string | null; reason: string | null }) {
  const name = auditActorName(row.actorUserId, null);
  return name && row.reason === VIA_AI ? `${name}, ${VIA_AI}` : name;
}

/**
 * Записать в историю общих данных платформы (`platform_audit_log`, миграция 0038) в текущей
 * транзакции: если правка откатится, исчезнет и запись. Автор и время — из контекста
 * (`withUserContext` администратора платформы); другому пользователю база запись не примет. Правка через ИИ
 * (`app.via`, `markVia`) без своей причины получает «через ИИ».
 */
export async function writePlatformHistory(
  tx: Tx,
  ...entries: PlatformHistoryEntry[]
): Promise<void> {
  if (entries.length === 0) return;
  await tx.insert(platformAuditLog).values(
    entries.map((e) => ({
      entity: e.entity,
      entityId: e.entityId,
      action: e.action,
      changes: redactChanges(e.changes ?? [], e.secretFields),
      reason:
        e.reason?.trim() ||
        sql`case when current_setting('app.via', true) = 'ai' then ${VIA_AI} end`,
    })),
  );
}

/** История записи платформы по порядку: сначала старые. Не администратору — пусто. */
export function readPlatformHistory(tx: Tx, entity: HistoryEntity, entityId: string) {
  return tx
    .select()
    .from(platformAuditLog)
    .where(and(eq(platformAuditLog.entity, entity), eq(platformAuditLog.entityId, entityId)))
    .orderBy(asc(platformAuditLog.at), asc(platformAuditLog.id));
}
