import {
  clockFromConfig,
  createLogger,
  createS3Storage,
  createSentryReporter,
  createTelegramBotApi,
  loadConfig,
  type AppConfig,
} from '@buhuchet/adapters';
import path from 'node:path';
import { createDb } from '@buhuchet/db';
import type { ApiDeps } from './deps';
import { jobsFor } from './jobs/registry';
import { fileTechDocs } from './modules/admin/techdocs-source';
import { renewableTexts } from './modules/l10n/texts-connection';

export interface Runtime {
  config: AppConfig;
  deps: ApiDeps;
  close(): Promise<void>;
}

/** Сколько секунд простоя живёт соединение словаря текстов. */
const TEXTS_IDLE_SECONDS = 30;

/** Собрать зависимости API из переменных окружения. Единственное место, где они соединяются. */
export function createRuntime(
  service: 'web' | 'worker',
  config: AppConfig = loadConfig(),
): Runtime {
  const logger = createLogger({
    level: config.LOG_LEVEL,
    environment: config.APP_ENV,
    version: config.APP_VERSION,
    service,
  });
  const database = createDb(config.DATABASE_URL, {
    max: config.DATABASE_POOL_MAX,
    caCert: config.DATABASE_CA_CERT,
    applicationName: `buhuchet-${service}`,
  });
  // Словарь текстов — на своём соединении (`ApiDeps.textsConnection`): открывается первым запросом
  // словаря и закрывается через полминуты простоя; база на нём не ответила — заново (п. О-82).
  const texts = renewableTexts(
    () =>
      createDb(config.DATABASE_URL, {
        max: 1,
        idleTimeoutSeconds: TEXTS_IDLE_SECONDS,
        caCert: config.DATABASE_CA_CERT,
        applicationName: `buhuchet-${service}-l10n`,
      }),
    (err) => logger.warn({ err }, 'словарь текстов: прежнее соединение не закрылось'),
  );
  const deps: ApiDeps = {
    config,
    db: database.db,
    textsConnection: texts,
    storage: createS3Storage(config),
    clock: clockFromConfig(config),
    logger,
    telegram: config.TELEGRAM_BOT_TOKEN
      ? createTelegramBotApi({
          token: config.TELEGRAM_BOT_TOKEN,
          ...(config.TELEGRAM_API_BASE ? { apiBase: config.TELEGRAM_API_BASE } : {}),
        })
      : null,
    jobs: jobsFor(config),
    errors: createSentryReporter({
      dsn: config.SENTRY_DSN,
      environment: config.APP_ENV,
      release: config.APP_VERSION,
      service,
      logger,
    }),
    // Папка данных лежит рядом с сайтом (apps/web/techdocs): её собирает scripts/build-techdocs.mjs.
    ...(service === 'web'
      ? {
          techDocs: fileTechDocs(
            [path.join(process.cwd(), 'techdocs'), path.join(process.cwd(), 'apps/web/techdocs')],
            (err) => logger.warn({ err }, 'Техническая документация: данные не прочитаны'),
          ),
        }
      : {}),
  };
  guardRejections(deps);
  return {
    config,
    deps,
    close: async () => {
      await Promise.all([database.close(), texts.close()]);
    },
  };
}

const REJECTION_GUARD = Symbol.for('buhuchet.rejection-guard');

/**
 * Необработанный отказ промиса — в журнал и Sentry, а не завершение процесса (доработки 19.12.2026, П3): так
 * Node.js по умолчанию обрывал функцию сайта или worker, когда во время сбоя базы postgres.js отказывал
 * промису, которого никто не ждал (пул, соединение словаря), — и вместе с ней весь запуск задач этой минуты.
 * Ставится один раз на процесс: Next.js может собрать несколько копий модуля.
 */
export function guardRejections(deps: Pick<ApiDeps, 'logger' | 'errors'>): void {
  const g = globalThis as { [REJECTION_GUARD]?: boolean };
  if (g[REJECTION_GUARD]) return;
  g[REJECTION_GUARD] = true;
  process.on('unhandledRejection', (reason) => {
    deps.logger.error({ err: reason }, 'необработанный отказ промиса: процесс работает дальше');
    void deps.errors?.capture(reason, { unhandled: 'rejection' })?.catch(() => {});
  });
}

/**
 * Проверка настроек при запуске сайта (`apps/web/instrumentation.ts`): без нужных настроек сайт не стартует,
 * как и worker. Падает с ConfigError и списком того, чего не хватает.
 */
export function assertWebConfig(): void {
  loadConfig();
}
