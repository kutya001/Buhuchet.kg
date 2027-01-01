import { sql } from 'drizzle-orm';
import type { Db } from '../client';
import { readSpecJson, specCommit } from '../spec-data';
import { seedPermissions, seedRoleTemplates } from './access';
import { seedPlatformAdmin, type PlatformAdminReport, type PlatformAdminSeed } from './admin';
import { seedDmTemplates } from './datamart';
import { seedDmDashboards } from './datamart-dashboards';
import { seedDemoOrganization, type DemoSeedReport } from './demo';
export { demoSiteSnapshot } from './demo-site';
import { seedAvgWages, type AvgWagesReport } from './avg-wages';
import { seedSiteTemplates } from './site-templates';
import { seedUiTexts } from './l10n';
import { copyRoyTo, missingRoyCompanions, seedLawLinks, type LawLinksReport } from './law-links';
import { seedNews } from './news';
import { seedRemoveRetired } from './retired';
import { seedGked, seedPlatformReference, type SeedReport } from './platform';
import { seedPlatformDicts, type PlatformDictsReport } from './platform-dicts';
import { seedMessageTemplates, seedStatusTones } from './system-dicts';

export { checksumOf } from './checksum';
export { seedPermissions, seedRoleTemplates } from './access';
export {
  DM_BUILTIN_PERMISSION,
  DM_COLUMN_TYPES,
  DM_PRODUCT_TEMPLATES,
  dmBuiltinRows,
  dmParamDefsOf,
  seedDmTemplates,
  type DmTemplateColumn,
  type DmTemplateParam,
} from './datamart';
export { DM_MGMT_SQL } from './datamart-mgmt';
export { DM_BUILTIN_SQL } from './datamart-templates';
export { dmBuiltinDashboards, seedDmDashboards } from './datamart-dashboards';
export { seedPlatformAdmin, type PlatformAdminReport, type PlatformAdminSeed } from './admin';
export {
  DEMO_ORG_ID,
  demoId,
  seedDemoOrganization,
  type DemoSeedOptions,
  type DemoSeedReport,
} from './demo';
export { seedUiTexts, uiTextSeedRows, type UiTextSeedRow } from './l10n';
export { newsSeedRows, seedNews } from './news';
export { RETIRED, seedRemoveRetired } from './retired';
export {
  referenceSections,
  seedGked,
  seedPlatformReference,
  type SeedOptions,
  type SeedReport,
} from './platform';
export {
  platformDictRows,
  seedPlatformDicts,
  TABLE_DICTIONARIES,
  TABLE_SECTIONS,
  type PlatformDictsReport,
} from './platform-dicts';
export { checkStandVideos, seedStandVideos, standVideoKept } from './stand-videos';
export { seedMessageTemplates, seedStatusTones } from './system-dicts';

export interface SeedAllResult {
  platformReference: SeedReport;
  platformDicts: PlatformDictsReport;
  gked: SeedReport;
  permissions: SeedReport;
  roleTemplates: SeedReport;
  statusTones: SeedReport;
  /** «Акты и редакции» и ссылки на закон (план 01.12.2026, этап 0, П3). */
  lawLinks: LawLinksReport;
  /** Организаций, которым подключено квартальное роялти (П5). */
  royq: number;
  /** «Среднемесячная зарплата по районам и городам» и ставка взноса ИП за себя (прототип v192). */
  avgWages: AvgWagesReport;
  /** Готовые шаблоны сайта организации (доработки 20.12.2026, сайт П5). */
  siteTemplates: SeedReport;
  messageTemplates: SeedReport;
  /** Готовые шаблоны «Витрины данных» (блок 7). */
  dmTemplates: SeedReport;
  /** Готовые дашборды шаблонов «Витрины данных» (доработки 11.12.2026, блок 2, пункт 6). */
  dmDashboards: SeedReport;
  uiTexts: SeedReport;
  news: SeedReport;
  /** Убранное прототипом, что завело прежнее наполнение (только с `update`). */
  retired: { removed: number };
  demo: DemoSeedReport | null;
  platformAdmin: PlatformAdminReport | null;
}

/** Всё начальное наполнение из spec/data. Подключение — владельцем схемы (обходит RLS). */
export async function seedAll(
  db: Db,
  options: {
    update: boolean;
    demo: boolean;
    demoPassword?: string | null;
    platformAdmin?: PlatformAdminSeed | null;
  },
): Promise<SeedAllResult> {
  const commit = await specCommit();
  const result = await db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
    const platformReference = await seedPlatformReference(
      t,
      refDB,
      `refDB.json@${commit}`,
      options,
    );
    // Виды недропользователей (П5 плана 01.12.2026; прототип v218): подключаются вместе с роялти в прогоне,
    // который их завёл.
    const royBefore = await missingRoyCompanions(t);
    const platformDicts = await seedPlatformDicts(t, refDB, options);
    const lawLinks = await seedLawLinks(t, refDB, options);
    const royq = await copyRoyTo(t, royBefore);
    const avgWages = await seedAvgWages(t, refDB, options);
    const siteTemplatesReport = await seedSiteTemplates(t, refDB, options);
    const gked = await seedGked(t, await readSpecJson('data/gkedDB.json'), options);
    const permissions = await seedPermissions(t, refDB.permissions, options);
    const roleTemplates = await seedRoleTemplates(t, refDB.roleTemplates, options);
    const statusTones = await seedStatusTones(t, options);
    const messageTemplates = await seedMessageTemplates(
      t,
      refDB.messageTemplates,
      refDB.templateNotes,
      options,
    );
    const dmTemplates = await seedDmTemplates(t, refDB.dmTemplates, options);
    const dmDashboards = await seedDmDashboards(t, refDB.dmTemplates, options);
    const uiTexts = await seedUiTexts(t, refDB.localization, options);
    const newsReport = await seedNews(t, refDB.news, options);
    const retired = await seedRemoveRetired(t, options);
    const demo = options.demo
      ? await seedDemoOrganization(t, await readSpecJson('data/demoDB.json'), {
          update: options.update,
          password: options.demoPassword ?? null,
        })
      : null;
    const platformAdmin = options.platformAdmin
      ? await seedPlatformAdmin(t, options.platformAdmin)
      : null;
    return {
      platformReference,
      platformDicts,
      lawLinks,
      royq,
      avgWages,
      siteTemplates: siteTemplatesReport,
      gked,
      permissions,
      roleTemplates,
      statusTones,
      messageTemplates,
      dmTemplates,
      dmDashboards,
      uiTexts,
      news: newsReport,
      retired,
      demo,
      platformAdmin,
    };
  });
  // После заливки демо-данных — статистика всех таблиц сразу. Иначе первые минуты автоочистка успевает
  // собрать её только у части таблиц (где изменено от 50 строк), и планировщик выбирает для списка
  // отчётов план в десятки раз медленнее: на машине CI — 7–12 с вместо долей секунды (п. О-52).
  // ANALYZE таблиц не блокирует; на рабочем сайте демо-данных нет — там ничего не меняется.
  if (options.demo) await db.execute(sql`analyze`);
  return result;
}
