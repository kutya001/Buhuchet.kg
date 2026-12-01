import { LAW_ACT_KEY_RE, LAW_LINK_DICTS } from '@buhuchet/domain';
import { z } from 'zod';
import { IsoDate, RecordVersion } from './common';

/*
 * Админка → «Акты и редакции» и окно «Ссылки на закон» записей справочников (доработки 30.11.2026, ТЗ
 * «Ссылки на закон у налогов и отчётов», блоки 2–3; прототип v181 admin/law-admin.js; план разработки
 * 01.12.2026, этап 1, П6–П7). Поля проверяют правила домена (`lawLinkProblems`, `lawActProblems`) у
 * метода: схема задаёт только вид и пределы длины, отказ поля — 400 `law_invalid` с `details.field` и
 * `details.problem`.
 */

const text = (max: number) => z.string().max(max);

/** Ссылка на закон: редакция — дата `YYYY-MM-DD` или пусто. */
export const LawLinkBody = z.object({
  act: text(40),
  place: text(400),
  edition: IsoDate.nullable(),
  url: text(1000).nullable(),
  exact: z.boolean(),
  opensAt: text(400),
  verify: z.boolean(),
});
export type LawLinkBody = z.infer<typeof LawLinkBody>;

export const AdminLawLink = LawLinkBody.extend({
  id: z.uuid(),
  ord: z.number().int().positive(),
  version: RecordVersion,
});
export type AdminLawLink = z.infer<typeof AdminLawLink>;

/** Акт: поля, ссылки на него по редакциям, сколько ссылок не на текущей редакции. */
export const AdminLawAct = z.object({
  key: z.string(),
  name: z.string(),
  shortName: z.string(),
  edition: IsoDate.nullable(),
  editionLaw: z.string(),
  url: z.string().nullable(),
  note: z.string(),
  sortOrder: z.number().int(),
  version: RecordVersion,
  links: z.number().int().nonnegative(),
  byEdition: z.array(z.object({ edition: IsoDate.nullable(), n: z.number().int().positive() })),
  old: z.number().int().nonnegative(),
});
export type AdminLawAct = z.infer<typeof AdminLawAct>;

export const AdminLawActs = z.object({ items: z.array(AdminLawAct) });
export type AdminLawActs = z.infer<typeof AdminLawActs>;

export const AdminLawActKeyParam = z.object({ key: z.string().regex(LAW_ACT_KEY_RE).max(40) });

/** Окно акта: новый — с ключом, правка — с версией (ключ из адреса). */
export const AdminLawActForm = z.object({
  shortName: text(400),
  name: text(1000),
  edition: IsoDate.nullable(),
  editionLaw: text(600),
  url: text(1000).nullable(),
  note: text(4000),
});
export const AdminLawActCreate = AdminLawActForm.extend({ key: z.string().max(40) });
export type AdminLawActCreate = z.infer<typeof AdminLawActCreate>;
export const AdminLawActUpdate = AdminLawActForm.extend({ version: RecordVersion });
export type AdminLawActUpdate = z.infer<typeof AdminLawActUpdate>;

/** Ответ «Сохранить» акта: `editionChanged` — «Ссылки остались на прежней редакции». */
export const AdminLawActSaved = z.object({ act: AdminLawAct, editionChanged: z.boolean() });
export type AdminLawActSaved = z.infer<typeof AdminLawActSaved>;

export const AdminLawActVersion = z.object({ version: RecordVersion });

/** «Перевести N ссылок с ред. X на ред. Y»: `from` — редакция ссылок, пусто — без редакции. */
export const AdminLawActMove = z.object({ version: RecordVersion, from: IsoDate.nullable() });
export const AdminLawActMoved = z.object({ n: z.number().int().nonnegative(), act: AdminLawAct });
export type AdminLawActMoved = z.infer<typeof AdminLawActMoved>;

export const AdminLawLinksParam = z.object({
  dict: z.enum(LAW_LINK_DICTS),
  code: z.string().min(1).max(100),
});

/** Ссылки записи для окна: название записи и ссылки по порядку. */
export const AdminLawLinks = z.object({ name: z.string(), links: z.array(AdminLawLink) });
export type AdminLawLinks = z.infer<typeof AdminLawLinks>;

/** «Сохранить» окна: набор (номер, версия), который окно загрузило, и ссылки целиком. */
export const AdminLawLinksSave = z.object({
  expect: z.array(z.object({ id: z.uuid(), version: RecordVersion })).max(99),
  links: z.array(LawLinkBody).max(99),
});
export type AdminLawLinksSave = z.infer<typeof AdminLawLinksSave>;

export const AdminLawLinksSaved = AdminLawLinks.extend({ changed: z.boolean() });
export type AdminLawLinksSaved = z.infer<typeof AdminLawLinksSaved>;
