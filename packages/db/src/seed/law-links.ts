import {
  LAW_ACT_KEY_RE,
  LAW_HISTORY_DICT,
  LAW_URL_RE,
  lawEditionDate,
  type LawLinkDict,
} from '@buhuchet/domain';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../client';
import {
  lawActs,
  lawLinks,
  platformAuditLog,
  platformReference,
  reportTypes,
  singleTaxRates,
  taxBenefits,
  taxRegimes,
} from '../schema';
import type { SeedOptions, SeedReport } from './platform';

/*
 * Наполнение справочника «Акты и редакции» и ссылок на закон из refDB.json (прототип v181: раздел
 * `lawActs` и поле `law` у налогов, видов отчётов, режимов, льгот и ставок ЕН; план разработки 01.12.2026,
 * этап 0, П3; docs/decisions.md п. О-79). Без `--update` добавляются недостающие акты и ссылки записей,
 * у которых ссылок ещё нет; с `--update` изменившиеся акты обновляются, а ссылки записи становятся как в
 * refDB.json — кроме актов и записей, поправленных в Админке (`updated_by` задан у акта или хоть у одной
 * ссылки записи). Записи, которых нет в справочнике (удалены в Админке), пропускаются. Поправленное в
 * Админке узнаётся ещё и по истории (этап 1, docs/decisions.md п. О-80): запись, у которой ссылки меняли
 * в Админке (даже удалили все), не получает ссылок заново; акт, удалённый в Админке, не заводится снова, а
 * записи со ссылками на акт, которого нет, пропускаются.
 */

const Url = z.string().regex(LAW_URL_RE).nullable();
const Edition = z
  .string()
  .nullable()
  .transform((v, ctx) => {
    const d = lawEditionDate(v);
    if (d === undefined) {
      ctx.addIssue({ code: 'custom', message: `редакция «${v}» — не ДД.ММ.ГГГГ` });
      return z.NEVER;
    }
    return d;
  });

const ActSchema = z
  .object({
    key: z.string().regex(LAW_ACT_KEY_RE),
    name: z.string().trim().min(1),
    short: z.string().trim().min(1),
    edition: Edition,
    editionLaw: z.string().nullable().default(''),
    url: Url,
    note: z.string().nullable().default(''),
    editions: z.record(z.string(), z.number().int().positive()).default({}),
  })
  .strict();

const LinkSchema = z
  .object({
    act: z.string().min(1),
    ref: z.string().trim().min(1),
    ed: Edition,
    url: Url,
    exact: z.boolean(),
    at: z.string().optional(),
    // «Сверить» (прототип `check`).
    check: z.boolean().optional(),
  })
  .strict();

/** Запись справочника: код и ссылки; остальные поля разбирают свои наполнители. */
const withLaw = (code: 'code' | 'id') =>
  z.object({ [code]: z.string().min(1), law: z.array(LinkSchema).optional() });

const LawSections = z.object({
  lawActs: z.array(ActSchema).default([]),
  taxes: z.array(withLaw('code')),
  enRates: z.array(withLaw('code')),
  reportTypes: z.array(withLaw('id')),
  dictionaries: z.object({
    regimes: z.object({ items: z.array(withLaw('code')) }),
    benefits: z.object({ items: z.array(withLaw('code')) }),
  }),
});

type LinkRow = typeof lawLinks.$inferInsert;

/** Акты и ссылки из refDB.json; ссылки на неизвестный акт останавливают наполнение. */
export function lawLinkRows(refDB: unknown) {
  const ref = LawSections.parse(refDB);
  const acts = ref.lawActs.map((a, i) => ({
    key: a.key,
    name: a.name,
    shortName: a.short,
    edition: a.edition,
    editionLaw: a.editionLaw ?? '',
    url: a.url,
    note: a.note ?? '',
    editions: a.editions,
    sortOrder: i + 1,
  }));
  const keys = new Set(acts.map((a) => a.key));
  if (keys.size !== acts.length) throw new Error('refDB.json: lawActs — ключ акта повторяется');
  const records: { dict: LawLinkDict; code: string; links: LinkRow[] }[] = [];
  const add = (dict: LawLinkDict, items: Record<string, unknown>[], codeKey: 'code' | 'id') => {
    const seen = new Set<string>();
    for (const item of items) {
      const code = item[codeKey] as string;
      if (seen.has(code)) throw new Error(`refDB.json: ${dict} — код «${code}» повторяется`);
      seen.add(code);
      const law = (item.law ?? []) as z.infer<typeof LinkSchema>[];
      if (law.length > 99) throw new Error(`refDB.json: ${dict} «${code}» — больше 99 ссылок`);
      records.push({
        dict,
        code,
        links: law.map((l, i) => {
          if (!keys.has(l.act))
            throw new Error(`refDB.json: ${dict} «${code}» — акта «${l.act}» нет в lawActs`);
          return {
            dict,
            recordCode: code,
            ord: i + 1,
            actKey: l.act,
            place: l.ref,
            edition: l.ed,
            url: l.url,
            exact: l.exact,
            opensAt: l.exact ? '' : (l.at ?? ''),
            verify: l.check ?? false,
          };
        }),
      });
    }
  };
  add('taxes', ref.taxes, 'code');
  add('en_rates', ref.enRates, 'code');
  add('report_types', ref.reportTypes, 'id');
  add('regimes', ref.dictionaries.regimes.items, 'code');
  add('benefits', ref.dictionaries.benefits.items, 'code');
  return { acts, records };
}

/** Коды записей, которые сейчас есть в справочниках (удалённые в Админке — нет). */
async function existingCodes(db: Db): Promise<Record<LawLinkDict, Set<string>>> {
  const codes = async (q: Promise<{ code: string }[]>) => new Set((await q).map((r) => r.code));
  const [taxes] = await db
    .select({ payload: platformReference.payload })
    .from(platformReference)
    .where(eq(platformReference.key, 'taxes'));
  const taxCodes = new Set(
    (Array.isArray(taxes?.payload) ? (taxes.payload as { code?: unknown }[]) : [])
      .map((t) => t.code)
      .filter((c): c is string => typeof c === 'string'),
  );
  return {
    taxes: taxCodes,
    en_rates: await codes(db.select({ code: singleTaxRates.code }).from(singleTaxRates)),
    report_types: await codes(db.select({ code: reportTypes.code }).from(reportTypes)),
    regimes: await codes(db.select({ code: taxRegimes.code }).from(taxRegimes)),
    benefits: await codes(db.select({ code: taxBenefits.code }).from(taxBenefits)),
  };
}

const linkKey = (l: LinkRow) =>
  JSON.stringify([
    l.ord,
    l.actKey,
    l.place,
    l.edition ?? null,
    l.url ?? null,
    l.exact,
    l.opensAt,
    l.verify,
  ]);

export interface LawLinksReport {
  acts: SeedReport;
  /** Записи справочников, у которых ссылки добавлены или заменены. */
  links: SeedReport;
}

/** Акты и ссылки на закон из refDB.json (после налогов и справочников со своими таблицами). */
/** Что поправлено в Админке по истории: записи со сменой ссылок и удалённые акты. */
async function editedInAdmin(db: Db): Promise<{ records: Set<string>; deletedActs: Set<string> }> {
  const rows = await db
    .select({ entityId: platformAuditLog.entityId, action: platformAuditLog.action })
    .from(platformAuditLog)
    .where(
      and(
        eq(platformAuditLog.entity, 'platform_dict'),
        sql`(${platformAuditLog.changes} @> '[{"field":"law"}]'::jsonb
          or ${platformAuditLog.changes} @> '[{"field":"lawEdit"}]'::jsonb
          or (starts_with(${platformAuditLog.entityId}, 'lawacts:') and ${platformAuditLog.action} = 'delete'))`,
      ),
    );
  const records = new Set<string>();
  const deletedActs = new Set<string>();
  for (const r of rows) {
    if (r.entityId.startsWith('lawacts:')) deletedActs.add(r.entityId.slice('lawacts:'.length));
    else records.add(r.entityId);
  }
  return { records, deletedActs };
}

export async function seedLawLinks(
  db: Db,
  refDB: unknown,
  options: SeedOptions,
): Promise<LawLinksReport> {
  const parsed = lawLinkRows(refDB);
  const edited = await editedInAdmin(db);
  const present = new Set((await db.select({ key: lawActs.key }).from(lawActs)).map((a) => a.key));
  // Акт, удалённый в Админке и не заведённый снова, наполнение не возвращает.
  const acts = parsed.acts.filter((a) => present.has(a.key) || !edited.deletedActs.has(a.key));
  const { records } = parsed;
  const acts$ = { inserted: 0, updated: 0, unchanged: parsed.acts.length - acts.length };
  if (acts.length) {
    const insert = db.insert(lawActs).values(acts);
    const result = options.update
      ? await insert
          .onConflictDoUpdate({
            target: lawActs.key,
            set: {
              name: sql`excluded.name`,
              shortName: sql`excluded.short_name`,
              edition: sql`excluded.edition`,
              editionLaw: sql`excluded.edition_law`,
              url: sql`excluded.url`,
              note: sql`excluded.note`,
              editions: sql`excluded.editions`,
              sortOrder: sql`excluded.sort_order`,
              updatedAt: sql`now()`,
              version: sql`${lawActs.version} + 1`,
            },
            setWhere: sql`${lawActs.updatedBy} is null and (${lawActs.name}, ${lawActs.shortName},
              ${lawActs.edition}, ${lawActs.editionLaw}, ${lawActs.url}, ${lawActs.note},
              ${lawActs.editions}, ${lawActs.sortOrder}) is distinct from (excluded.name,
              excluded.short_name, excluded.edition, excluded.edition_law, excluded.url, excluded.note,
              excluded.editions, excluded.sort_order)`,
          })
          .returning({ inserted: sql<boolean>`(xmax = 0)` })
      : await insert.onConflictDoNothing().returning({ inserted: sql<boolean>`true` });
    acts$.inserted = result.filter((r) => r.inserted).length;
    acts$.updated = result.length - acts$.inserted;
    acts$.unchanged += acts.length - result.length;
  }
  const actsNow = new Set((await db.select({ key: lawActs.key }).from(lawActs)).map((a) => a.key));

  const links$ = { inserted: 0, updated: 0, unchanged: 0 };
  const live = await existingCodes(db);
  const current = await db
    .select({
      dict: lawLinks.dict,
      recordCode: lawLinks.recordCode,
      ord: lawLinks.ord,
      actKey: lawLinks.actKey,
      place: lawLinks.place,
      edition: lawLinks.edition,
      url: lawLinks.url,
      exact: lawLinks.exact,
      opensAt: lawLinks.opensAt,
      verify: lawLinks.verify,
      updatedBy: lawLinks.updatedBy,
    })
    .from(lawLinks);
  const byRecord = new Map<string, typeof current>();
  for (const l of current) {
    const k = `${l.dict}|${l.recordCode}`;
    byRecord.set(k, [...(byRecord.get(k) ?? []), l]);
  }
  for (const r of records) {
    if (!live[r.dict].has(r.code)) continue;
    const have = (byRecord.get(`${r.dict}|${r.code}`) ?? []).sort((a, b) => a.ord - b.ord);
    // Ссылки записи меняли в Админке (история) или акта ссылки нет — запись не трогается.
    const touched = edited.records.has(`${LAW_HISTORY_DICT[r.dict]}:${r.code}`);
    if (touched || r.links.some((l) => !actsNow.has(l.actKey))) {
      if (have.length || r.links.length) links$.unchanged++;
      continue;
    }
    if (!have.length) {
      if (!r.links.length) continue;
      await db.insert(lawLinks).values(r.links);
      links$.inserted++;
      continue;
    }
    const same =
      have.length === r.links.length && have.every((l, i) => linkKey(l) === linkKey(r.links[i]!));
    if (same || !options.update || have.some((l) => l.updatedBy !== null)) {
      links$.unchanged++;
      continue;
    }
    await db
      .delete(lawLinks)
      .where(
        and(eq(lawLinks.dict, r.dict), eq(lawLinks.recordCode, r.code), isNull(lawLinks.updatedBy)),
      );
    if (r.links.length) await db.insert(lawLinks).values(r.links);
    links$.updated++;
  }
  return { acts: acts$, links: links$ };
}

/**
 * Виды, которые подключаются организациям вместе с роялти (`roy`): квартальное роялти (прототип v181) и
 * платежи недропользователей — роялти среднего бизнеса, инфраструктура, сборы за лицензию (прототип v218).
 */
export const ROY_COMPANIONS = ['royq', 'roys', 'roym', 'infr', 'lic', 'licd'] as const;

/** Каких видов из `ROY_COMPANIONS` в каталоге ещё нет. */
export async function missingRoyCompanions(db: Db): Promise<string[]> {
  const rows = await db
    .select({ code: reportTypes.code })
    .from(reportTypes)
    .where(inArray(reportTypes.code, [...ROY_COMPANIONS]));
  const have = new Set(rows.map((r) => r.code));
  return ROY_COMPANIONS.filter((c) => !have.has(c));
}

/**
 * Подключить виды `codes` организациям, у которых подключено роялти (прототип v181, миграция `law30`; план
 * разработки 01.12.2026, этап 0, П5; прототип v218): с теми же настройками; уже подключённое (и отключённое)
 * не меняется, назначения контрагентов не трогаются. Тот же шаг для `royq` — в миграции 0183 для базы, где
 * вид уже был; наполнение зовёт его только в прогоне, который завёл эти виды (выпуск: миграции раньше
 * наполнения). Возвращает, сколько видов подключено (по всем организациям).
 */
export async function copyRoyTo(db: Db, codes: readonly string[]): Promise<number> {
  if (!codes.length) return 0;
  const rows = await db.execute<{ org_id: string }>(sql`
    insert into org_report_types (org_id, report_type_code, enabled, remind_days, need_file, need_receipt)
    select o.org_id, t.code, o.enabled, o.remind_days, o.need_file, o.need_receipt
    from org_report_types o
    join report_types t on ${inArray(sql`t.code`, [...codes])}
    where o.report_type_code = 'roy' and o.enabled
    on conflict (org_id, report_type_code) do nothing
    returning org_id`);
  return rows.length;
}
