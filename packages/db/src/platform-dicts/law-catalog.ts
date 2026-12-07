import type { LawActValue, LawLinkDict, LawLinkValue } from '@buhuchet/domain';
import { asc } from 'drizzle-orm';
import type { Db, Tx } from '../client';
import { lawActs, lawLinks } from '../schema';

/*
 * Ссылки на закон глазами организации (доработки 30.11.2026, ТЗ «Ссылки на закон у налогов и отчётов»,
 * блоки 2 и 4; план разработки 01.12.2026, этап 2, П10–П11; docs/decisions.md п. О-81): все акты и все
 * ссылки пяти справочников. Общий справочник платформы: роль приложения его только читает (миграция
 * 0183), у всех организаций ответ один и тот же.
 */

export type LawCatalogAct = Omit<LawActValue, 'editions'>;
export type LawCatalogLink = LawLinkValue & { dict: LawLinkDict; code: string };

export async function lawCatalog(
  db: Db | Tx,
): Promise<{ acts: LawCatalogAct[]; links: LawCatalogLink[] }> {
  // По очереди: внутри транзакции одно соединение.
  const acts = await db
    .select({
      key: lawActs.key,
      name: lawActs.name,
      shortName: lawActs.shortName,
      edition: lawActs.edition,
      editionLaw: lawActs.editionLaw,
      url: lawActs.url,
      note: lawActs.note,
    })
    .from(lawActs)
    .orderBy(asc(lawActs.sortOrder), asc(lawActs.key));
  const links = await db
    .select({
      dict: lawLinks.dict,
      code: lawLinks.recordCode,
      act: lawLinks.actKey,
      place: lawLinks.place,
      edition: lawLinks.edition,
      url: lawLinks.url,
      exact: lawLinks.exact,
      opensAt: lawLinks.opensAt,
      verify: lawLinks.verify,
    })
    .from(lawLinks)
    .orderBy(asc(lawLinks.dict), asc(lawLinks.recordCode), asc(lawLinks.ord));
  return { acts, links: links.map((l) => ({ ...l, dict: l.dict as LawLinkDict })) };
}
