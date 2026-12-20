import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../client';
import { siteTemplates } from '../schema';
import type { SeedOptions, SeedReport } from './platform';

/*
 * Готовые шаблоны сайта организации (доработки 20.12.2026, сайт П5; refDB `siteTemplates`, 16 шаблонов по
 * замечаниям 20.12): стиль, тема и набор блоков — код блока или `{k, w, h, bg, an}` (ряд из 12 колонок).
 * Без `--update` добавляются недостающие; с `--update` изменившиеся обновляются — кроме поправленных в Админке
 * (`updated_by` задан, правка — этап 1). Состав блоков шаблона проверяет схема снимка сайта при применении
 * шаблона (этап 1); здесь — только форма записи.
 */

const BlockSpec = z.union([
  z.string().min(1),
  z.object({ k: z.string().min(1) }).catchall(z.unknown()),
]);

const TemplateSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/),
    name: z.string().trim().min(1),
    desc: z.string().default(''),
    style: z.string().min(1),
    active: z.boolean().default(true),
    theme: z.record(z.string(), z.unknown()),
    blocks: z.array(BlockSpec).min(1),
    _cb: z.string().optional(),
    _ca: z.string().optional(),
    _ub: z.string().optional(),
    _ua: z.string().optional(),
  })
  .strict();

const Section = z.object({ siteTemplates: z.array(TemplateSchema).default([]) });

type Row = typeof siteTemplates.$inferInsert;

/** Записи справочника из refDB.json по порядку; повтор кода останавливает наполнение. */
export function siteTemplateRows(refDB: unknown): Row[] {
  const rows = Section.parse(refDB).siteTemplates.map((t, i): Row => ({
    code: t.id,
    name: t.name,
    description: t.desc,
    style: t.style,
    theme: t.theme,
    blocks: t.blocks,
    active: t.active,
    sort: i + 1,
  }));
  const codes = new Set(rows.map((r) => r.code));
  if (codes.size !== rows.length)
    throw new Error('refDB.json: siteTemplates — код шаблона повторяется');
  return rows;
}

export async function seedSiteTemplates(
  db: Db,
  refDB: unknown,
  options: SeedOptions,
): Promise<SeedReport> {
  const rows = siteTemplateRows(refDB);
  const report: SeedReport = { inserted: 0, updated: 0, unchanged: 0 };
  if (!rows.length) return report;
  const present = new Map(
    (
      await db
        .select({
          code: siteTemplates.code,
          edited: sql<boolean>`${siteTemplates.updatedBy} is not null`,
        })
        .from(siteTemplates)
    ).map((r) => [r.code, r]),
  );
  for (const row of rows) {
    const cur = present.get(row.code);
    if (!cur) {
      await db.insert(siteTemplates).values(row);
      report.inserted++;
      continue;
    }
    if (!options.update || cur.edited) {
      report.unchanged++;
      continue;
    }
    const [changed] = await db
      .update(siteTemplates)
      .set({
        name: row.name,
        description: row.description,
        style: row.style,
        theme: row.theme,
        blocks: row.blocks,
        active: row.active,
        sort: row.sort,
        updatedAt: sql`now()`,
        version: sql`${siteTemplates.version} + 1`,
      })
      .where(
        sql`${siteTemplates.code} = ${row.code} and ${siteTemplates.updatedBy} is null and (
          ${siteTemplates.name}, ${siteTemplates.description}, ${siteTemplates.style}, ${siteTemplates.theme},
          ${siteTemplates.blocks}, ${siteTemplates.active}, ${siteTemplates.sort}
        ) is distinct from (${row.name}, ${row.description}, ${row.style}, ${JSON.stringify(row.theme)}::jsonb,
          ${JSON.stringify(row.blocks)}::jsonb, ${row.active}, ${row.sort})`,
      )
      .returning({ code: siteTemplates.code });
    if (changed) report.updated++;
    else report.unchanged++;
  }
  return report;
}
