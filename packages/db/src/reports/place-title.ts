import { sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { reports } from '../schema';

/**
 * Район места учёта отчёта (доработки 11.12.2026, места учёта, П4–П6; прототип `plArea`): «Первомайский р-н»;
 * у отчёта основного места — null. Подзапрос по ключу места: соединений в запросе не прибавляет.
 */
export function placeAreaOf(placeId: AnyColumn | SQL = reports.placeId) {
  return sql<
    string | null
  >`(select regexp_replace(coalesce(nullif(o.short_name, ''), o.name), ',\\s*[^,]*$', '') from contractor_places p join tax_offices o on o.code = p.tax_office_code where p.id = ${placeId})`;
}

/**
 * Название вида у отчёта дополнительного места — с районом (прототип `repTitle`): «Соцфонд · Первомайский р-н»;
 * у отчёта основного места — как было.
 */
export function titleWithPlace(
  name: AnyColumn | SQL,
  placeId: AnyColumn | SQL = reports.placeId,
) {
  return sql<string>`(${name} || coalesce(' · ' || ${placeAreaOf(placeId)}, ''))`;
}
