import { inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { isMenuModuleId } from '@buhuchet/domain';
import type { Db } from '../client';
import { GKED_LEVELS, gkedItems, platformReference } from '../schema';
import { checksumOf } from './checksum';
import { holdSection } from './kb-hold';
import { TABLE_DICTIONARIES, TABLE_SECTIONS } from './platform-dicts';

export interface SeedOptions {
  /** true — обновить изменившиеся записи; false — только добавить недостающие. */
  update: boolean;
}

export interface SeedReport {
  inserted: number;
  updated: number;
  unchanged: number;
  /** Удалённые строки (копии разделов, переехавших в свои таблицы). */
  removed?: number;
}

/**
 * Мелкие разделы refDB.json, которые остаются в platform_reference: без разделов со своими таблицами
 * (`TABLE_SECTIONS`), у `dictionaries` — без справочников со своими таблицами (`TABLE_DICTIONARIES`).
 */
export function referenceSections(refDB: Record<string, unknown>): Record<string, unknown> {
  const tableSections = new Set<string>(TABLE_SECTIONS);
  const tableDictionaries = new Set<string>(TABLE_DICTIONARIES);
  const sections: Record<string, unknown> = Object.fromEntries(
    Object.entries(refDB)
      .filter(([key]) => !tableSections.has(key))
      .map(([key, payload]) =>
        key === 'dictionaries' && payload && typeof payload === 'object'
          ? [
              key,
              Object.fromEntries(
                Object.entries(payload).filter(([k]) => !tableDictionaries.has(k)),
              ),
            ]
          : [key, payload],
      ),
  );
  // Ссылки на закон у налогов (`taxes[].law`, прототип v181) лежат в таблице `law_links`
  // (`seed/law-links.ts`): в разделе `taxes` второй копии нет.
  if (Array.isArray(sections.taxes)) {
    sections.taxes = (sections.taxes as unknown[]).map((t) => {
      if (!t || typeof t !== 'object' || !('law' in t)) return t;
      const { law: _law, ...rest } = t as Record<string, unknown>;
      return rest;
    });
  }
  // Подсказки страницы контрагента (`kbUi.cpHelp`, прототип v120) — своей строкой `cpHelp`: их правит
  // Админка, а правка раздела останавливает его наполнение — остальной `kbUi` пусть обновляется.
  const ui = sections.kbUi;
  if (ui && typeof ui === 'object' && 'cpHelp' in ui) {
    const { cpHelp, ...rest } = ui as Record<string, unknown>;
    sections.kbUi = rest;
    sections.cpHelp = cpHelp;
  }
  // Видео, выбранное у шага вручную (`kbSteps[].video`), в прототипе — его демо-видео; здесь видео
  // шагу дают разделы роликов («Шаги уроков»), а ручной выбор — только из Админки.
  // ОТКЛОНЕНИЕ: docs/deviations.md#О-235
  if (Array.isArray(sections.kbSteps)) {
    sections.kbSteps = (sections.kbSteps as unknown[]).map((s) => {
      if (!s || typeof s !== 'object' || !('video' in s)) return s;
      const { video: _video, ...rest } = s as Record<string, unknown>;
      return rest;
    });
  }
  // Статья о модуле, которого в продукте ещё нет («ИИ» Админки, прототип v221), приходит вместе с модулем.
  if (Array.isArray(sections.kbArticles)) {
    sections.kbArticles = (sections.kbArticles as unknown[]).filter((a) => {
      const mod = a && typeof a === 'object' ? (a as { mod?: unknown }).mod : null;
      return typeof mod !== 'string' || !mod || isMenuModuleId(mod);
    });
  }
  // Описания того, что выйдет второй сборкой версии 223, ждут её.
  // ОТКЛОНЕНИЕ: docs/deviations.md#О-244
  for (const key of ['kbSteps', 'kbShows', 'kbArticles', 'kbUi'])
    if (key in sections) sections[key] = holdSection(key, sections[key]);
  return sections;
}

/**
 * Мелкие разделы refDB.json → platform_reference (раздел = строка). С `update` удаляются и копии
 * разделов, которые теперь лежат в своих таблицах.
 */
export async function seedPlatformReference(
  db: Db,
  refDB: Record<string, unknown>,
  source: string,
  options: SeedOptions,
): Promise<SeedReport> {
  const existing = new Map(
    (
      await db
        .select({ key: platformReference.key, checksum: platformReference.checksum })
        .from(platformReference)
    ).map((r) => [r.key, r.checksum]),
  );
  const report: SeedReport = { inserted: 0, updated: 0, unchanged: 0, removed: 0 };
  if (options.update) {
    const stale = await db
      .delete(platformReference)
      .where(inArray(platformReference.key, [...TABLE_SECTIONS]))
      .returning({ key: platformReference.key });
    report.removed = stale.length;
  }
  for (const [key, payload] of Object.entries(referenceSections(refDB))) {
    const checksum = checksumOf(payload);
    const current = existing.get(key);
    if (current === undefined) {
      await db.insert(platformReference).values({ key, payload, checksum, source });
      report.inserted++;
    } else if (current !== checksum && options.update) {
      // Раздел, поправленный в Админке (`updated_by`), наполнение не затирает.
      const updated = await db
        .update(platformReference)
        .set({
          payload,
          checksum,
          source,
          version: sql`${platformReference.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(sql`${platformReference.key} = ${key} and ${platformReference.updatedBy} is null`)
        .returning({ key: platformReference.key });
      if (updated.length) report.updated++;
      else report.unchanged++;
    } else {
      report.unchanged++;
    }
  }
  return report;
}

const GkedFile = z.object({
  items: z.array(
    z.object({
      code: z.string().min(1),
      name: z.string().min(1),
      level: z.enum(GKED_LEVELS),
      parent: z.string().nullable(),
      active: z.boolean(),
      note: z.string(),
    }),
  ),
});

/** ГКЭД из gkedDB.json → gked_items. */
export async function seedGked(db: Db, file: unknown, options: SeedOptions): Promise<SeedReport> {
  const { items } = GkedFile.parse(file);
  const rows = items.map((item, i) => ({
    code: item.code,
    name: item.name,
    level: item.level,
    parentCode: item.parent,
    active: item.active,
    note: item.note,
    sortOrder: i + 1,
  }));
  const before = await db.$count(gkedItems);
  let touched = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const insert = db.insert(gkedItems).values(chunk);
    const result = options.update
      ? await insert
          .onConflictDoUpdate({
            target: gkedItems.code,
            set: {
              name: sql`excluded.name`,
              level: sql`excluded.level`,
              parentCode: sql`excluded.parent_code`,
              active: sql`excluded.active`,
              note: sql`excluded.note`,
              sortOrder: sql`excluded.sort_order`,
              updatedAt: sql`now()`,
            },
            // Код, поправленный в Админке (`updated_by`), наполнение не затирает.
            setWhere: sql`${gkedItems.updatedBy} is null and (${gkedItems.name}, ${gkedItems.level}, ${gkedItems.parentCode}, ${gkedItems.active}, ${gkedItems.note}, ${gkedItems.sortOrder})
              is distinct from (excluded.name, excluded.level, excluded.parent_code, excluded.active, excluded.note, excluded.sort_order)`,
          })
          .returning({ code: gkedItems.code })
      : await insert.onConflictDoNothing().returning({ code: gkedItems.code });
    touched += result.length;
  }
  const inserted = (await db.$count(gkedItems)) - before;
  return { inserted, updated: touched - inserted, unchanged: rows.length - touched };
}
