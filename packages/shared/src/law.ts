import { LAW_LINK_DICTS } from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate } from './common';
import { LawLinkBody } from './admin-law';

/*
 * Ссылки на закон глазами организации (доработки 30.11.2026, ТЗ «Ссылки на закон у налогов и отчётов»,
 * блоки 2 (пункт 3) и 4; прототип v181 modules/law-links.js; план разработки 01.12.2026, этап 2, П10–П11):
 * все акты и все ссылки пяти справочников одним ответом — как в прототипе, где они целиком в памяти.
 * Только просмотр: служебных полей (версии, авторы) нет.
 */

/** Акт «Актов и редакций» для строки «Закон» и окна акта. */
export const LawAct = z.object({
  key: z.string(),
  name: z.string(),
  shortName: z.string(),
  edition: IsoDate.nullable(),
  editionLaw: z.string(),
  url: z.string().nullable(),
  note: z.string(),
});
export type LawAct = z.infer<typeof LawAct>;

/** Ссылка записи справочника: справочник, код записи и сама ссылка по порядку. */
export const LawCatalogLink = LawLinkBody.extend({
  dict: z.enum(LAW_LINK_DICTS),
  code: z.string(),
});
export type LawCatalogLink = z.infer<typeof LawCatalogLink>;

/** Акты по порядку справочника и ссылки по записям в их порядке. */
export const LawCatalog = z.object({
  acts: z.array(LawAct),
  links: z.array(LawCatalogLink),
});
export type LawCatalog = z.infer<typeof LawCatalog>;
