import { RequestKeyConflictError } from '@buhuchet/domain';
import { sql, type AnyColumn, type SQL } from 'drizzle-orm';

/*
 * Ключ повтора (аудит 06.12, Н-4 и Н-82; ТЗ «Доработки 06.12.2026: исправления по аудиту»): окно денег
 * шлёт с запросом свой ключ, и повтор после обрыва связи не пишет вторую запись. Запись с ключом ищется
 * под той же блокировкой, что и сама запись (контрагент, проект, услуга), поэтому два одинаковых запроса
 * идут по очереди; уникальный индекс `(org_id, request_key)` — последняя защита. Повтор отвечает первой
 * записью, только если совпали автор, контрагент (проект, услуга) и данные запроса; иначе — 409 без
 * подробностей о найденной записи. Ключ не попадает в ответы и историю, «Витрине» он не выдан.
 */

/** Запись создал текущий пользователь. */
export const createdByMe = (createdBy: AnyColumn): SQL<boolean> =>
  sql<boolean>`${createdBy} is not distinct from app.current_user_id()`;

/** Данные запроса для сравнения повтора: поля в постоянном порядке. */
export const requestBody = (parts: readonly unknown[]): string => JSON.stringify(parts);

/**
 * Итог поиска по ключу: записи нет — null (писать новую); есть и совпала — её id (ответить ею);
 * не совпала — `RequestKeyConflictError` (409).
 */
export function replayed(
  found: { id: string; mine: boolean; body: string } | null | undefined,
  body: string,
): { id: string } | null {
  if (!found) return null;
  if (!found.mine || found.body !== body) throw new RequestKeyConflictError();
  return { id: found.id };
}
