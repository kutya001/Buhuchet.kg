import { addMonths, type YearMonth } from '@buhuchet/domain';

/** Когда месяц открылся для заполнения: 1-е число следующего месяца, 00:00 по Бишкеку (прототип `kMonth`). */
export const monthOpenedAt = (month: YearMonth): Date =>
  new Date(`${addMonths(month, 1)}-01T00:00:00+06:00`);

/**
 * Дата под «Статусом месяца» (Н-107 аудита 06.12; прототип `scaleMini('ind', …)` → `stSince`): когда
 * статус поставлен; строки месяца в базе нет — когда месяц открылся для заполнения («Система»); месяц
 * ещё идёт или месяц неизвестен — без даты.
 */
export function monthStatusSince(
  status: { at: string; actor: string | null } | null,
  month: YearMonth | undefined,
  now: Date,
): { at: Date; actor: string | null } | null {
  if (status) return { at: new Date(status.at), actor: status.actor };
  if (!month) return null;
  const opened = monthOpenedAt(month);
  return opened <= now ? { at: opened, actor: null } : null;
}
