import { LAW_LINK_DICTS } from '@buhuchet/domain';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { recordVersion } from './columns';
import { platformReadOnly } from './rls';
import { users } from './users';

/*
 * Ссылки на закон у налогов, видов отчётов, режимов, льгот и ставок единого налога и справочник «Акты и
 * редакции» (доработки 30.11.2026, ТЗ «Ссылки на закон у налогов и отчётов», блоки 1–2; прототип v181
 * `refDB.lawActs` и поле `law` записей; план разработки 01.12.2026, этап 0, П2). Общие для всех
 * организаций, как остальные справочники платформы: без org_id, приложение только читает (RLS и права —
 * миграция 0183), пишет наполнение, позже — Админка (этап 1). Ссылки всех пяти справочников — одной
 * таблицей: у налогов записи лежат JSON-ом в `platform_reference`, внешнего ключа на код записи нет, его
 * проверяет наполнение (docs/decisions.md п. О-79).
 */

/** Адрес — только https без пробелов, кавычек и угловых скобок (`LAW_URL_RE` домена, ТЗ блок 5). */
const httpsOnly = (column: string) =>
  sql.raw(`(${column} is null or ${column} ~* '^https://[^[:space:]"''<>]+$')`);

/** Кто и когда завёл и кто поправил значение в Админке; null — значение из наполнения. */
const auditColumns = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }),
  createdBy: uuid('created_by').references(() => users.id),
  /** Поправленное в Админке значение `db:seed --update` не затирает. */
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Справочник «Акты и редакции» (блок 2). */
export const lawActs = pgTable(
  'law_acts',
  {
    /** Постоянный ключ («nk», «pkiReg»): по нему ссылки находят акт; после создания не меняется. */
    key: text('key').primaryKey(),
    name: text('name').notNull(),
    shortName: text('short_name').notNull(),
    /** Последняя сверенная редакция; пусто — без редакции (перечень форм Нацстаткома). */
    edition: date('edition', { mode: 'string' }),
    /** «Чем внесена» редакция: «Закон КР от 6 августа 2026 года № 145». */
    editionLaw: text('edition_law').notNull().default(''),
    /** Адрес страницы редакции; пусто — «адрес уточняется». */
    url: text('url'),
    note: text('note').notNull().default(''),
    /** Номера редакций на сайте Минюста по дате («ДД.ММ.ГГГГ» → номер) — для перевода ссылок (этап 1). */
    editions: jsonb('editions').$type<Record<string, number>>().notNull().default({}),
    /** Порядок справочника. */
    sortOrder: integer('sort_order').notNull(),
    ...auditColumns(),
    version: recordVersion(),
  },
  (t) => [
    check('law_acts_key_check', sql`${t.key} ~ '^[A-Za-z][A-Za-z0-9]*$'`),
    check('law_acts_names_check', sql`btrim(${t.name}) <> '' and btrim(${t.shortName}) <> ''`),
    check('law_acts_url_check', httpsOnly('url')),
    check('law_acts_editions_check', sql`jsonb_typeof(${t.editions}) = 'object'`),
    platformReadOnly('law_acts_read'),
  ],
).enableRLS();

/** Ссылки на закон у записей пяти справочников (блок 1); порядок у записи — `ord` с 1. */
export const lawLinks = pgTable(
  'law_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Справочник записи: `LAW_LINK_DICTS`. */
    dict: text('dict', { enum: LAW_LINK_DICTS }).notNull(),
    /** Код записи: «НАЛ-01», «nds», «РЕЖ-01», «ЛЬГ-29», «ЕНС-01». */
    recordCode: text('record_code').notNull(),
    ord: smallint('ord').notNull(),
    actKey: text('act_key')
      .notNull()
      .references(() => lawActs.key, { onUpdate: 'restrict', onDelete: 'restrict' }),
    /** Место в акте: «ст. 423», «гл. 6, п. 47–51», «документ целиком». */
    place: text('place').notNull(),
    /** Сверенная редакция ссылки; пусто — без редакции. */
    edition: date('edition', { mode: 'string' }),
    /** Адрес этой редакции, сразу на статье или главе; пусто — «адрес уточняется». */
    url: text('url'),
    /** Ссылка ведёт на саму статью; нет — откроется `opens_at` («глава 25»). */
    exact: boolean('exact').notNull().default(true),
    opensAt: text('opens_at').notNull().default(''),
    /** Галочка «Сверить». */
    verify: boolean('verify').notNull().default(false),
    ...auditColumns(),
    version: recordVersion(),
  },
  (t) => [
    uniqueIndex('law_links_record_key').on(t.dict, t.recordCode, t.ord),
    index('law_links_act_idx').on(t.actKey, t.edition),
    check(
      'law_links_dict_check',
      sql.raw(`dict in (${LAW_LINK_DICTS.map((d) => `'${d}'`).join(', ')})`),
    ),
    check('law_links_ord_check', sql`${t.ord} between 1 and 99`),
    check('law_links_place_check', sql`btrim(${t.place}) <> ''`),
    check('law_links_record_check', sql`btrim(${t.recordCode}) <> ''`),
    check('law_links_url_check', httpsOnly('url')),
    platformReadOnly('law_links_read'),
  ],
).enableRLS();
