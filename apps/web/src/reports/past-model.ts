import type { PastReportRow } from '@buhuchet/shared';
import type { PastReportsOpen } from './past-store';

/** Месяцы окна и сколько в каждом отчётов — от ранних к поздним. */
export function pastMonths(rows: readonly PastReportRow[]): { month: string; n: number }[] {
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.month, (by.get(r.month) ?? 0) + 1);
  return [...by].map(([month, n]) => ({ month, n })).sort((a, b) => (a.month < b.month ? -1 : 1));
}

/** Какие месяцы отмечены при открытии: «По месяцам» — свой, «Закрытие месяца» — у отчётов с этим сроком. */
export function startMonths(rows: readonly PastReportRow[], o: PastReportsOpen): Set<string> {
  if (o.dueMonth)
    return new Set(rows.filter((r) => r.due.startsWith(o.dueMonth!)).map((r) => r.month));
  return new Set(o.month && rows.some((r) => r.month === o.month) ? [o.month] : []);
}

/** Отчёты списка: только названные или отмеченных месяцев, поиск — по названию и ИНН контрагента. */
export function pastShown(
  rows: readonly PastReportRow[],
  o: { ids?: readonly string[] | undefined; months: ReadonlySet<string>; query: string },
): PastReportRow[] {
  const q = o.query.trim().toLowerCase();
  const ids = o.ids && new Set(o.ids);
  return rows.filter(
    (r) =>
      (ids ? ids.has(r.id) : o.months.has(r.month)) &&
      (!q || `${r.contractor.name} ${r.contractor.inn}`.toLowerCase().includes(q)),
  );
}
