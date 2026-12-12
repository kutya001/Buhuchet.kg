import type { ContractorPlace, YearMonth } from '@buhuchet/domain';
import { asc, inArray } from 'drizzle-orm';
import type { Tx } from '../client';
import { contractorPlaces } from '../schema';

/** Место учёта из базы: с версией и номером (доработки 11.12.2026, места учёта). */
export interface ContractorPlaceRow extends ContractorPlace {
  contractorId: string;
  version: number;
}

const monthOf = (d: string): YearMonth => d.slice(0, 7);

/** Места учёта контрагентов по порядку «с месяца» (нет мест — пустой список). */
export async function placesOf(
  tx: Tx,
  contractorIds: readonly string[],
): Promise<Map<string, ContractorPlaceRow[]>> {
  const out = new Map<string, ContractorPlaceRow[]>(contractorIds.map((id) => [id, []]));
  const ids = [...new Set(contractorIds)];
  // Пачками: у postgres.js не больше 65 535 параметров в запросе.
  for (let i = 0; i < ids.length; i += 10_000) {
    const rows = await tx
      .select()
      .from(contractorPlaces)
      .where(inArray(contractorPlaces.contractorId, ids.slice(i, i + 10_000)))
      .orderBy(
        asc(contractorPlaces.contractorId),
        asc(contractorPlaces.fromMonth),
        asc(contractorPlaces.createdAt),
      );
    for (const r of rows)
      out.get(r.contractorId)!.push({
        id: r.id,
        contractorId: r.contractorId,
        taxOffice: r.taxOfficeCode,
        name: r.name,
        from: monthOf(r.fromMonth),
        to: r.toMonth ? monthOf(r.toMonth) : null,
        types: r.reportTypes,
        version: r.version,
      });
  }
  return out;
}
