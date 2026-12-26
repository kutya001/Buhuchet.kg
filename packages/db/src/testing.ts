import { createHash, randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  hasDatabaseEnv,
  integrationTestsRequired,
  loadDatabaseConfig,
} from '@buhuchet/adapters/config';
import { createDb, type Db, type DbHandle } from './client';
import { ensureAppLoginRole, MIGRATIONS_FOLDER, runMigrations } from './migrate';
import { countryPhoneCodes, platformReference } from './schema';
import { seedPermissions, seedRoleTemplates } from './seed/access';
import { seedAvgWages } from './seed/avg-wages';
import { referenceSections, seedGked, seedPlatformReference } from './seed/platform';
import { platformDictRows, seedPlatformDicts } from './seed/platform-dicts';
import { seedUiTexts } from './seed/l10n';
import { seedLawLinks } from './seed/law-links';
import { seedMessageTemplates, seedStatusTones } from './seed/system-dicts';
import { readSpecJson } from './spec-data';

/**
 * Есть ли PostgreSQL для тестов. В CI (REQUIRE_INTEGRATION_TESTS=1) отсутствие базы — ошибка,
 * локально — тесты базы пропускаются с понятной причиной.
 */
export function databaseAvailable(): boolean {
  const ok = hasDatabaseEnv();
  if (!ok && integrationTestsRequired()) {
    throw new Error(
      'REQUIRE_INTEGRATION_TESTS=1, но DATABASE_URL или DATABASE_ADMIN_URL не заданы',
    );
  }
  return ok;
}

export interface TestDatabase {
  name: string;
  adminUrl: string;
  appUrl: string;
  /** Подключение владельцем схемы: обходит RLS, для подготовки данных. */
  admin: DbHandle;
  /** Подключение ролью приложения: RLS действует. */
  app: DbHandle;
  drop(): Promise<void>;
}

/**
 * Своё соединение словаря текстов у пула приложения временной базы — как `textsDb` сайта (п. О-46):
 * тесты API получают его в `createTestDeps` сами, и при пуле из одного соединения (п. О-53) словарь
 * внутри транзакции не ждёт занятый пул.
 */
const textsDbs = new WeakMap<Db, Db>();

/** Соединение словаря для пула приложения временной базы, если это он. */
export function testTextsDbOf(db: Db): Db | undefined {
  return textsDbs.get(db);
}

function withDatabase(url: string, name: string): string {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

/** Номер рекомендательной блокировки на время миграций тестовой базы. */
const MIGRATION_LOCK = 704_118;
/** Имена баз-образцов с применёнными миграциями (`migratedTemplate`). */
const TEMPLATE_PREFIX = 'testtpl_';

/**
 * Временная база с применёнными миграциями. Обязательно вызвать drop() в afterAll. `onMigrationNotice` —
 * сообщения миграций (как их печатает `db:migrate`).
 */
export async function createTestDatabase(
  options: { onMigrationNotice?: (line: string) => void } = {},
): Promise<TestDatabase> {
  // Сообщения миграций видны, только когда их применяют, — такому тесту база собирается заново.
  if (options.onMigrationNotice)
    return (await openTestDatabase(MIGRATIONS_FOLDER, options.onMigrationNotice)).db;
  return (await openTestDatabase(MIGRATIONS_FOLDER, undefined, await migratedTemplate())).db;
}

let template: Promise<string> | undefined;

/**
 * База-образец со всеми миграциями: каждый файл тестов копирует её, а не применяет две сотни миграций сам
 * (они идут по очереди под общей блокировкой, и на машине CI на это уходила половина прогона). Имя — от
 * содержимого миграций: поменялась хоть одна — образец новый, прежние удаляются. Собирает образец первый
 * файл, остальные ждут его под той же блокировкой; отметка «ready» ставится после последней миграции.
 */
function migratedTemplate(): Promise<string> {
  template ??= buildTemplate();
  return template;
}

async function buildTemplate(): Promise<string> {
  const hash = createHash('sha256');
  for (const file of readdirSync(MIGRATIONS_FOLDER).sort()) {
    if (file.endsWith('.sql'))
      hash.update(file).update(readFileSync(path.join(MIGRATIONS_FOLDER, file)));
  }
  hash.update(readFileSync(path.join(MIGRATIONS_FOLDER, 'meta', '_journal.json')));
  const name = `${TEMPLATE_PREFIX}${hash.digest('hex').slice(0, 16)}`;
  const serverAdminUrl = loadDatabaseConfig().DATABASE_ADMIN_URL!;
  const maintenance = createDb(serverAdminUrl, { max: 1, applicationName: 'buhuchet-test' });
  try {
    await maintenance.sql`select pg_advisory_lock(${MIGRATION_LOCK})`;
    const known = await maintenance.sql<{ datname: string; ready: boolean }[]>`
      select datname, coalesce(shobj_description(oid, 'pg_database') = 'ready', false) as ready
      from pg_database where starts_with(datname, ${TEMPLATE_PREFIX})`;
    const own = known.find((x) => x.datname === name);
    if (own?.ready) return name;
    for (const old of known) {
      // Образец другой ветки может быть занят параллельным прогоном — тогда он остаётся.
      if (old.datname !== name)
        await maintenance.sql.unsafe(`drop database if exists "${old.datname}"`).catch(() => {});
    }
    if (!own) await maintenance.sql.unsafe(`create database "${name}"`);
    await runMigrations(withDatabase(serverAdminUrl, name));
    await maintenance.sql.unsafe(`comment on database "${name}" is 'ready'`);
    return name;
  } finally {
    await maintenance.sql`select pg_advisory_unlock(${MIGRATION_LOCK})`.catch(() => {});
    await maintenance.close();
  }
}

/** Применить миграции папки по очереди с другими файлами тестов (общие для сервера роли). */
async function migrateLocked(
  serverAdminUrl: string,
  adminUrl: string,
  folder: string,
  onNotice?: (line: string) => void,
): Promise<void> {
  // Миграции создают роли, общие для всего сервера (buhuchet_app, роль входа): параллельные файлы
  // тестов делают это по очереди, иначе одновременный CREATE ROLE падает на уникальности имени.
  const maintenance = createDb(serverAdminUrl, { max: 1, applicationName: 'buhuchet-test' });
  await maintenance.sql`select pg_advisory_lock(${MIGRATION_LOCK})`;
  try {
    await runMigrations(adminUrl, undefined, onNotice, folder);
  } finally {
    await maintenance.sql`select pg_advisory_unlock(${MIGRATION_LOCK})`;
    await maintenance.close();
  }
}

/** Папка миграций до `tag` включительно: копия папки продукта с укороченным журналом. */
function migrationsUntil(tag: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'buhuchet-migrations-'));
  cpSync(MIGRATIONS_FOLDER, dir, { recursive: true });
  const file = path.join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(file, 'utf8')) as { entries: { tag: string }[] };
  const at = journal.entries.findIndex((e) => e.tag === tag);
  if (at < 0) throw new Error(`Нет миграции ${tag}`);
  journal.entries = journal.entries.slice(0, at + 1);
  writeFileSync(file, JSON.stringify(journal));
  return dir;
}

/**
 * Временная база «до выпуска»: применены миграции до `tag` включительно, как на рабочей базе перед
 * выпуском; `migrateRest` применяет остальные — как выпуск. Данные «до выпуска» тест вставляет
 * подключением владельца (`admin`), в столбцы той версии схемы.
 */
export async function createTestDatabaseAt(
  tag: string,
): Promise<TestDatabase & { migrateRest(onNotice?: (line: string) => void): Promise<void> }> {
  const folder = migrationsUntil(tag);
  try {
    const { db, serverAdminUrl } = await openTestDatabase(folder);
    return {
      ...db,
      migrateRest: (onNotice) =>
        migrateLocked(serverAdminUrl, db.adminUrl, MIGRATIONS_FOLDER, onNotice),
    };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

async function openTestDatabase(
  folder: string,
  onNotice?: (line: string) => void,
  /** База-образец с уже применёнными миграциями; нет — миграции папки `folder`. */
  source?: string,
): Promise<{ db: TestDatabase; serverAdminUrl: string }> {
  const config = loadDatabaseConfig();
  const serverAdminUrl = config.DATABASE_ADMIN_URL!;
  const name = `test_${randomBytes(6).toString('hex')}`;
  const maintenance = createDb(serverAdminUrl, { max: 1, applicationName: 'buhuchet-test' });
  try {
    await maintenance.sql.unsafe(
      `create database "${name}"${source ? ` template "${source}"` : ''}`,
    );
  } finally {
    await maintenance.close();
  }

  const adminUrl = withDatabase(serverAdminUrl, name);
  const appUrl = withDatabase(config.DATABASE_URL, name);
  if (!source) await migrateLocked(serverAdminUrl, adminUrl, folder, onNotice);
  await ensureAppLoginRole(adminUrl, appUrl);

  const admin = createDb(adminUrl, { max: 2, applicationName: 'buhuchet-test-admin' });
  const app = createDb(appUrl, {
    max: config.TEST_DATABASE_POOL_MAX,
    applicationName: 'buhuchet-test-app',
  });
  const texts = createDb(appUrl, { max: 1, applicationName: 'buhuchet-test-texts' });
  textsDbs.set(app.db, texts.db);
  const db: TestDatabase = {
    name,
    adminUrl,
    appUrl,
    admin,
    app,
    async drop() {
      await Promise.all([admin.close(), app.close(), texts.close()]);
      const m = createDb(serverAdminUrl, { max: 1, applicationName: 'buhuchet-test' });
      await m.sql.unsafe(`drop database if exists "${name}" with (force)`);
      await m.close();
    },
  };
  return { db, serverAdminUrl };
}

/** Права и шаблоны ролей из spec/data/refDB.json: без них организацию не создать. */
export async function seedAccessReference(db: Db): Promise<void> {
  const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
  await seedPermissions(db, refDB.permissions, { update: false });
  await seedRoleTemplates(db, refDB.roleTemplates, { update: false });
}

/** Словарь текстов из refDB.json и `UI_TEXTS` — для правки названий статусов в Админке. */
export async function seedUiTextsReference(db: Db): Promise<void> {
  const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
  await seedUiTexts(db, refDB.localization, { update: false });
}

/** Справочник «Коды стран телефонов» из refDB.json — для проверки телефона сотрудника. */
export async function seedPhoneCodes(db: Db): Promise<void> {
  const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
  await db
    .insert(countryPhoneCodes)
    .values(platformDictRows(refDB).phoneCodes)
    .onConflictDoNothing();
}

/** Справочник «Налоги и ставки» из refDB.json — для формы просмотра налога. */
export async function seedTaxes(db: Db): Promise<void> {
  const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
  await db
    .insert(platformReference)
    // Как после настоящего наполнения: ссылки на закон — в `law_links`, не в разделе.
    .values({
      key: 'taxes',
      payload: referenceSections(refDB).taxes,
      checksum: 'test',
      source: 'test',
    })
    .onConflictDoNothing();
}

/** Справочники платформы для контрагентов и отчётов из refDB.json (виды отчётов, режимы, УГНС, календарь…). */
export async function seedPlatformDictionaries(db: Db): Promise<void> {
  const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
  await seedPlatformDicts(db, refDB, { update: false });
}

/**
 * Справочники платформы целиком, как после `pnpm db:seed`: свои таблицы, мелкие разделы refDB.json
 * (`platform_reference`: группы справочников, банки, категории задач, статусы, шаблоны, налоги…) и
 * ГКЭД — для «Справочников платформы» организации.
 */
export async function seedAllPlatformDictionaries(db: Db): Promise<void> {
  const refDB = await readSpecJson<Record<string, unknown>>('data/refDB.json');
  await seedPlatformDicts(db, refDB, { update: false });
  await seedPlatformReference(db, refDB, 'test', { update: false });
  await seedLawLinks(db, refDB, { update: false });
  await seedStatusTones(db, { update: false });
  await seedMessageTemplates(db, refDB.messageTemplates, refDB.templateNotes, { update: false });
  await seedGked(db, await readSpecJson('data/gkedDB.json'), { update: false });
}

/**
 * «Среднемесячная зарплата по районам и городам» и ставка взноса ИП за себя из refDB.json (как после
 * `pnpm db:seed`) — для строки «Взнос ИП за себя» и вкладки Админки. УГНС записей — из справочника УГНС:
 * сначала `seedPlatformDictionaries`.
 */
export async function seedIpSelfDictionary(db: Db): Promise<void> {
  await seedAvgWages(db, await readSpecJson('data/refDB.json'), { update: false });
}

/**
 * Разделы «Базы знаний» из refDB.json (шаги, группы, уровни, статьи, описание экранов) и тексты
 * приветствия с опросником (`onboarding`).
 */
export async function seedKbReference(db: Db): Promise<void> {
  // Как наполнение: подсказки страницы контрагента (`kbUi.cpHelp`) — своей строкой `cpHelp`.
  const refDB = referenceSections(await readSpecJson<Record<string, unknown>>('data/refDB.json'));
  const keys = [
    'kbSteps',
    'kbGroups',
    'kbLevels',
    'kbArticles',
    'kbUi',
    'kbShows',
    'onboarding',
    'cpHelp',
  ] as const;
  await db
    .insert(platformReference)
    .values(keys.map((key) => ({ key, payload: refDB[key], checksum: 'test', source: 'test' })))
    .onConflictDoNothing();
}
