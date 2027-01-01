import type { AppConfig } from '@buhuchet/adapters';
import {
  cleanupContractorPageGrants,
  cleanupAi,
  cleanupDmConsoleLog,
  cleanupDmLinks,
  cleanupDmRequests,
  cleanupContractorTelegramLinks,
  cleanupLoginAttempts,
  cleanupRateLimits,
  cleanupTelegramInbox,
  cleanupTelegramOutbox,
  schema,
} from '@buhuchet/db';
import {
  DM_LINK_LOG_KEEP_DAYS,
  DM_REQUEST_KEEP_DAYS,
  formatMomentRu,
  JOURNAL_DAYS,
  RUN_KEEP_DAYS,
} from '@buhuchet/domain';
import { lt } from 'drizzle-orm';
import type { Job } from '../deps';
import { purgeLeadDocsJob } from '../modules/admin/lead-purge';
import { cleanupPendingFiles } from '../modules/files/cleanup';
import { eraseDeletedFilesJob } from '../modules/files/erase-deleted';
import { purgeSentFilesJob } from '../modules/files/sent-purge';
import { storageRetryJob } from '../modules/files/storage-retry';
import { syncServiceStatusesJob } from '../modules/contractors/job';
import { reregJob } from '../modules/contractors/rereg';
import { plannedChangesJob } from '../modules/contractors/info-changes';
import { contractorNoticesJob } from '../modules/contractors/notices-job';
import { mgmtDueJob } from '../modules/mgmt/reports/notices-job';
import { internshipEndJob } from '../modules/mgmt/payroll/notices';
import { substitutionsJob } from '../modules/staff/substitutions-job';
import { cleanupVideoUploadsJob } from '../modules/kb/video-cleanup';
import { duesRecalcJob } from '../modules/platform-dicts/admin-dues';
import { dmCheckTemplatesJob } from '../modules/datamart/check-job';
import { createDueReportsJob } from '../modules/reports/job';
import { taskSeriesJob, taskSeriesNotifyJob } from '../modules/tasks/series-job';
import { siteAppealRepeatJob, siteCleanupJob } from '../modules/site/jobs';
import { bellCleanupJob, bellDayJob } from '../modules/telegram/bell-day';
import { contractorDebtJob } from '../modules/telegram/client/debt';
import { contractorPayJob } from '../modules/telegram/client/pay';
import { dmLinkExpiryJob } from '../modules/telegram/dm-links';
import { dmTokenExpiryJob } from '../modules/telegram/dm-tokens';

import { botMenuCommands } from '../modules/telegram/command-view';
import { telegramSendJob } from '../modules/telegram/outbox';
import { telegramRemindersJob } from '../modules/telegram/reminders';
import { storageReconcileJob, subsMemoryChecksJob, subsRemindersJob } from './subscriptions';
import { alertTexts, sendPlatformAlert } from './alerts';
import { watchLoginLocksJob } from './login-locks';

const { schedulerRuns } = schema;

const DAY_MS = 86_400_000;

/**
 * Очистка журналов: запуски хранятся 30 дней, полученные ботом сообщения — 90 (Админка → «Запуски» и
 * «Телеграм» → «Журнал»; docs/decisions.md п. Т-15, Т-16), отправленные ботом (кроме ждущих отправки) —
 * 90 (аудит 06.12.2026, Н-49), журнал запросов «Витрины данных» — 90
 * (доработки 20.11.2026: Витрина данных, блок 6, пункт 7; п. Т-20), журнал консоли «Витрины данных» — год
 * (миграция 0177), журнал открытий ссылок на дашборды — год (миграция 0199). Отвечает, сколько строк
 * удалено.
 */
export const cleanupSchedulerRuns: Job = {
  name: 'system.cleanup-scheduler-runs',
  cron: '30 3 * * *',
  lookbackMinutes: 24 * 60,
  async run(ctx) {
    const now = ctx.clock.now().getTime();
    const runs = await ctx.db
      .delete(schedulerRuns)
      .where(lt(schedulerRuns.slot, new Date(now - RUN_KEEP_DAYS * DAY_MS)))
      .returning({ job: schedulerRuns.job });
    const inbox = await cleanupTelegramInbox(ctx.db, new Date(now - JOURNAL_DAYS * DAY_MS));
    const outbox = await cleanupTelegramOutbox(ctx.db, new Date(now - JOURNAL_DAYS * DAY_MS));
    // Журнал запросов «Витрины данных» — 90 дней, по часам базы (своей задачи у него нет).
    // ОТКЛОНЕНИЕ: docs/deviations.md#Т-29
    const requests = await cleanupDmRequests(ctx.db, DM_REQUEST_KEEP_DAYS);
    // Журнал консоли «Витрины данных» — год (доработки 27.11.2026: консоль запросов, блок 2, пункт 9).
    const consoleLog = await cleanupDmConsoleLog(ctx.db);
    // Ссылки на дашборды (доработки 11.12.2026, блок 6, пункт 5): журнал открытий — год, запомненные
    // браузеры с истёкшим или прежним кодом, просроченная общая память дашбордов.
    const links = await cleanupDmLinks(ctx.db, DM_LINK_LOG_KEEP_DAYS);
    // Подключение ИИ (доработки 25.12.2026, П7): обращения старше года, сгоревшие ключи входа, подключения,
    // которые долго молчали.
    const ai = await cleanupAi(ctx.db);
    return runs.length + inbox + outbox + requests + consoleLog + links + ai;
  },
};

/**
 * Счёт неверных паролей по логину забывается через час: такие строки удаляются каждые 10 минут, чтобы
 * таблица не росла от выдуманных логинов.
 */
export const cleanupLoginAttemptsJob: Job = {
  name: 'auth.cleanup-login-attempts',
  cron: '*/10 * * * *',
  lookbackMinutes: 10,
  async run(ctx) {
    return cleanupLoginAttempts(ctx.db);
  },
};

/** Строки частоты действий (выгрузки «В Excel») старше суток удаляются раз в час. */
export const cleanupRateLimitsJob: Job = {
  name: 'system.cleanup-rate-limits',
  cron: '15 * * * *',
  lookbackMinutes: 60,
  async run(ctx) {
    return cleanupRateLimits(ctx.db);
  },
};

/**
 * Запомненные браузеры страницы контрагента: истёкшие через 30 дней, после «Сменить код» и у
 * выключенных страниц — удаляются раз в сутки (проверка при открытии их и так не пускает).
 */
export const cleanupContractorPageGrantsJob: Job = {
  name: 'contractor-page.cleanup-grants',
  cron: '40 3 * * *',
  lookbackMinutes: 24 * 60,
  async run(ctx) {
    const grants = await cleanupContractorPageGrants(ctx.db);
    // Одноразовые ссылки «Подключить Telegram» с истёкшим сроком (задача К3).
    const links = await cleanupContractorTelegramLinks(ctx.db);
    return grants + links;
  },
};

/**
 * Незаконченные загрузки файлов (браузер не положил файл в хранилище или окно закрыли) старше суток
 * убираются раз в час — время загрузки ставит база по настоящим часам, поэтому и срок — по ним.
 */
export const cleanupPendingFilesJob: Job = {
  name: 'files.cleanup-pending',
  cron: '45 * * * *',
  lookbackMinutes: 60,
  async run(ctx) {
    await cleanupPendingFiles(ctx);
  },
};

/**
 * Все задачи по расписанию. Модули добавляют сюда свои: создание отчётов, напоминания 7 и 3 дня
 * и в день срока, недельная сводка в день организации, отправка очереди Telegram. Данные организации задача
 * читает и меняет в `withOrgContext(ctx.db, { orgId, kind: 'job' })`: предел времени запроса у задач
 * больше, чем у методов API (docs/decisions.md, п. 38).
 */
export const jobs: readonly Job[] = [
  cleanupSchedulerRuns,
  cleanupLoginAttemptsJob,
  watchLoginLocksJob,
  cleanupRateLimitsJob,
  syncServiceStatusesJob,
  reregJob,
  plannedChangesJob,
  contractorNoticesJob,
  substitutionsJob,
  cleanupContractorPageGrantsJob,
  contractorPayJob,
  contractorDebtJob,
  bellDayJob,
  bellCleanupJob,
  siteCleanupJob,
  createDueReportsJob,
  // «Задачи: повторы» (доработки 28.11.2026): 00:05 по Бишкеку.
  taskSeriesJob,
  cleanupPendingFilesJob,
  purgeSentFilesJob,
  storageRetryJob,
  eraseDeletedFilesJob,
  duesRecalcJob,
  cleanupVideoUploadsJob,
  purgeLeadDocsJob,
  // «Витрина: проверка шаблонов» после выпуска и ночью (общий план 20.11, этап 2, П4).
  dmCheckTemplatesJob(),
];

/** Ошибки доставки вебхуку — не чаще одного оповещения за столько часов. */
export const WEBHOOK_ALERT_HOURS = 3;

/**
 * Вебхук бота: Telegram присылает обновления на `<APP_BASE_URL>/api/telegram/webhook` с секретом
 * TELEGRAM_WEBHOOK_SECRET. Сайт сообщает адрес сам каждые 10 минут (повтор с теми же данными ничего не
 * меняет), поэтому после того как переменные бота заданы или секрет сменён, ручного шага с токеном нет.
 * У бота один вебхук: у стенда и рабочего сайта боты разные, иначе они перебивали бы друг друга.
 * Тут же сайт сообщает Telegram меню команд бота («/today — Сегодня»; поток Т, задача Т5) и идёт проверка
 * доставки (ревью безопасности Р-8 А, docs/decisions.md п. О-30): Telegram отметил
 * ошибку доставки обновления сайту с прошлой проверки — оповещение администратору платформы (не чаще
 * раза в 3 часа).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#14 — токен бота и секрет берутся из окружения, а не из Админки.
export function telegramWebhookJob(webhook: { url: string; secretToken: string }): Job {
  const period = 10;
  return {
    name: 'telegram.register-webhook',
    cron: `*/${period} * * * *`,
    lookbackMinutes: period,
    async run(ctx) {
      if (!ctx.telegram) return;
      await ctx.telegram.setWebhook(webhook.url, webhook.secretToken);
      // Меню команд бота (поток Т, задача Т5): подписи — из шаблонов, поэтому обновляются тут же. Сбой
      // меню проверке вебхука не мешает.
      try {
        await ctx.telegram.setCommands(await botMenuCommands(ctx.db));
      } catch (err) {
        ctx.logger.warn({ err }, 'Telegram: меню команд бота не обновлено');
      }
      const info = await ctx.telegram.getWebhookInfo();
      const now = ctx.clock.now();
      // С запасом в минуту: проверки идут раз в 10 минут, ошибка между ними не теряется.
      const since = now.getTime() - (period + 1) * 60_000;
      if (!info.lastErrorAt || info.lastErrorAt.getTime() <= since) return;
      ctx.logger.warn(
        { error: info.lastError, at: info.lastErrorAt.toISOString(), pending: info.pendingUpdates },
        'Telegram: ошибка доставки вебхуку',
      );
      const t = await alertTexts(ctx);
      const bucket = Math.floor(info.lastErrorAt.getTime() / (WEBHOOK_ALERT_HOURS * 3_600_000));
      await sendPlatformAlert(ctx, {
        key: `webhook:${bucket}`,
        text: t('alert.webhook', {
          error: info.lastError ?? '—',
          at: formatMomentRu(info.lastErrorAt),
          n: info.pendingUpdates,
        }),
      });
    },
  };
}

/**
 * Задачи для этих настроек: напоминания за день и отправка очереди Telegram (задача 2.25; без бота они
 * ничего не делают), вебхук бота — только если бот задан и сайт открыт по https.
 */
export function jobsFor(
  config: Pick<AppConfig, 'APP_BASE_URL' | 'TELEGRAM_BOT_TOKEN' | 'TELEGRAM_WEBHOOK_SECRET'>,
): readonly Job[] {
  const all = [
    ...jobs,
    telegramRemindersJob(config.APP_BASE_URL),
    telegramSendJob(),
    // Подписки, память и сверка хранилища (пакет 20.11.2026, поток Т, этап 1, П13): ссылка «Открыть».
    subsRemindersJob(config.APP_BASE_URL),
    siteAppealRepeatJob(config.APP_BASE_URL),
    subsMemoryChecksJob(config.APP_BASE_URL),
    storageReconcileJob(config.APP_BASE_URL),
    // Срок API-токенов «Витрины данных» (общий план 20.11, этап 3, П5): ссылка «Открыть» — окно токена.
    dmTokenExpiryJob(config.APP_BASE_URL),
    // Срок ссылок на дашборды (доработки 11.12.2026: дашборды, блок 5, пункт 12): окно ссылки.
    dmLinkExpiryJob(config.APP_BASE_URL),
    // Сообщения о задачах по повтору (доработки 28.11.2026, блок 5): кнопка «Открыть задачу».
    taskSeriesNotifyJob(config.APP_BASE_URL),
    // «Учёт»: напоминания «оплатить до» (доработки 01.01.2027).
    mgmtDueJob,
    // «Управленческий учёт» (доработки 01.01.2027, П7): конец стажировки — тем, кто видит зарплату.
    internshipEndJob,
  ];
  if (
    !config.TELEGRAM_BOT_TOKEN ||
    !config.TELEGRAM_WEBHOOK_SECRET ||
    !config.APP_BASE_URL.startsWith('https://')
  ) {
    return all;
  }
  return [
    ...all,
    telegramWebhookJob({
      url: new URL('/api/telegram/webhook', config.APP_BASE_URL).href,
      secretToken: config.TELEGRAM_WEBHOOK_SECRET,
    }),
  ];
}
