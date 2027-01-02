import { bodyLimit } from 'hono/body-limit';
import { PasswordBusyError } from '@buhuchet/adapters/password';
import { HTTPException } from 'hono/http-exception';
import { requestId } from 'hono/request-id';
import { routePath } from 'hono/route';
import { secureHeaders } from 'hono/secure-headers';
import type { ApiDeps } from './deps';
import { apiError, recordErrorResponse } from './errors';
import { logPath } from './log-path';
import { requirePlatformAdmin } from './middleware/access';
import { originCheck } from './middleware/origin';
import { sessionGuard } from './middleware/session';
import { createModuleApp } from './module';
import { adminModule } from './modules/admin';
import { aiModule } from './modules/ai';
import { CAST_IMAGE_UPLOAD_PATH } from './modules/admin/telegram-cast';
import { authModule } from './modules/auth';
import { contractorPageModule } from './modules/contractor-page';
import { contractorsModule } from './modules/contractors';
import { homeModule } from './modules/home';
import { VIDEO_COVER_UPLOAD_PATH, kbModule } from './modules/kb';
import { kpiModule } from './modules/kpi';
import { mgmtMoneyModule } from './modules/mgmt/money';
import { mgmtPayrollModule } from './modules/mgmt/payroll';
import { mgmtClosingModule } from './modules/mgmt/closing';
import { mgmtReportsModule } from './modules/mgmt/reports';
import { leadsModule } from './modules/leads';
import { KPI_IMPORT_UPLOAD_PATHS } from './modules/kpi/import';
import { l10nModule } from './modules/l10n';
import { moneyModule } from './modules/money';
import { feesModule } from './modules/fees';
import { financeModule } from './modules/finance';
import { NEWS_IMAGE_UPLOAD_PATH, newsModule } from './modules/news';
import { onboardingModule } from './modules/onboarding';
import { orgModule } from './modules/org';
import { platformDictsModule } from './modules/platform-dicts';
import { projectsModule } from './modules/projects';
import { datamartModule } from './modules/datamart';
import { dictsModule } from './modules/dicts';
import { filesModule } from './modules/files';
import { LOGO_PATH } from './modules/org/logo';
import { reportsModule } from './modules/reports';
import { SITE_PHOTO_UPLOAD_PATH, siteModule } from './modules/site';
import {
  ADMIN_REQUEST_SHOT_UPLOAD_PATH,
  REQUEST_SHOT_UPLOAD_PATH,
  requestsModule,
} from './modules/requests';
import { rolesModule } from './modules/roles';
import { staffModule } from './modules/staff';
import { systemModule } from './modules/system';
import { tasksModule } from './modules/tasks';
import { telegramModule } from './modules/telegram';
import { referenceCache } from './reference-cache';
import { maintenanceGuard } from './maintenance';
import { viewsModule } from './modules/views';

/**
 * Предел тела запроса API: формы и списки — килобайты; файлы идут в хранилище по подписанной ссылке,
 * мимо API. Исключение — пути из `OWN_BODY_LIMIT_PATHS`: их метод задаёт свой предел сам.
 */
const API_BODY_LIMIT = 1024 * 1024;

/**
 * Логотип организации и картинки новостей (до 2 МБ) идут через API: сервер проверяет, что это
 * картинка, до сохранения. Файл «Ввода из Excel» показателей (до 4 МБ) разбирается сервером и нигде
 * не хранится. Обложка видео (JPEG до 2 МБ) — так же; сам видеофайл идёт в хранилище по частям.
 * Картинка рассылки Telegram (до 2 МБ, поток Т, задача Т6) — как картинка новости. Снимок экрана к
 * запросу администратору (до 5 МБ, доработки 28.11.2026) — так же.
 */
const OWN_BODY_LIMIT_PATHS: ReadonlySet<string> = new Set([
  LOGO_PATH,
  VIDEO_COVER_UPLOAD_PATH,
  ...KPI_IMPORT_UPLOAD_PATHS,
  NEWS_IMAGE_UPLOAD_PATH,
  CAST_IMAGE_UPLOAD_PATH,
  REQUEST_SHOT_UPLOAD_PATH,
  ADMIN_REQUEST_SHOT_UPLOAD_PATH,
  // Фото сайта организации (доработки 20.12.2026, сайт П4): готовое фото после обрезки — до 4 МБ.
  SITE_PHOTO_UPLOAD_PATH,
]);

/** Приложение API. Монтируется по пути /api (Next.js catch-all или отдельный сервер). */
export function createApp(deps: ApiDeps) {
  const app = createModuleApp().basePath('/api');

  app.use('*', requestId());
  app.use('*', secureHeaders());
  app.use('*', async (c, next) => {
    const started = performance.now();
    await next();
    c.header('x-robots-tag', 'noindex');
    // Ответы API по умолчанию не кэшируются (данные организаций); метод может задать своё.
    if (!c.res.headers.has('cache-control')) c.header('cache-control', 'no-store');
    deps.logger.info(
      {
        requestId: c.get('requestId'),
        method: c.req.method,
        path: logPath(c.req.path),
        status: c.res.status,
        ms: Math.round(performance.now() - started),
      },
      'request',
    );
  });

  // Технические работы на время выпуска с миграциями (П19, аудит Н-69): сохранение — 503, чтение идёт.
  app.use('*', maintenanceGuard(deps));

  // Общий слой для всех методов: сначала Origin изменяющих запросов, потом сеанс, организация и
  // права сотрудника; право конкретного метода — requirePermission в его createRoute.
  const apiBodyLimit = bodyLimit({
    maxSize: API_BODY_LIMIT,
    onError: (c) => c.json(apiError('payload_too_large', 'Слишком большой запрос'), 413),
  });
  app.use('*', (c, next) =>
    OWN_BODY_LIMIT_PATHS.has(c.req.path) ? next() : apiBodyLimit(c, next),
  );
  app.use('*', originCheck(deps));
  app.use('*', sessionGuard(deps));
  // Справочники платформы — ETag и хранение в браузере (аудит 06.12.2026, Н-63).
  app.use('*', referenceCache());

  // Модули подключаются цепочкой: так их маршруты попадают в тип ApiApp для клиента интерфейса.
  const routes = app
    .route(
      '/',
      systemModule(deps, (request, env) => app.fetch(request, env)),
    )
    .route('/', l10nModule(deps))
    .route('/', authModule(deps))
    .route('/', telegramModule(deps))
    .route('/', staffModule(deps))
    .route('/', rolesModule(deps))
    .route('/', homeModule(deps))
    .route('/', contractorsModule(deps))
    .route('/', contractorPageModule(deps))
    .route('/', reportsModule(deps))
    .route('/', tasksModule(deps))
    .route('/', orgModule(deps))
    .route('/', siteModule(deps))
    .route('/', onboardingModule(deps))
    .route('/', kbModule(deps))
    .route('/', newsModule(deps))
    .route('/', platformDictsModule(deps))
    .route('/', dictsModule(deps))
    .route('/', requestsModule(deps))
    .route('/', moneyModule(deps))
    .route('/', feesModule(deps))
    .route('/', financeModule(deps))
    .route('/', projectsModule(deps))
    .route('/', mgmtMoneyModule(deps))
    .route('/', mgmtPayrollModule(deps))
    .route('/', mgmtClosingModule(deps))
    .route('/', mgmtReportsModule(deps))
    .route('/', kpiModule(deps))
    .route('/', filesModule(deps))
    .route('/', datamartModule(deps))
    .route('/', viewsModule(deps))
    .route('/', leadsModule(deps))
    // Инструменты ИИ зовут методы этого же приложения: свой запрос внутри процесса.
    .route(
      '/',
      aiModule(deps, (request, env) => app.fetch(request, env)),
    )
    .route('/', adminModule(deps));

  // Описание всех методов API только администратору платформы.
  app.use('/openapi.json', requirePlatformAdmin);
  app.doc31('/openapi.json', {
    openapi: '3.1.0',
    info: { title: 'Buhuchet.kg API', version: deps.config.APP_VERSION },
  });

  app.notFound((c) => c.json(apiError('not_found', 'Метод не найден'), 404));
  app.onError(async (err, c) => {
    // Очередь argon2 переполнена (ревью безопасности п. Р-4): «занято, повторите», а не 500.
    if (err instanceof PasswordBusyError) {
      deps.logger.warn(
        { requestId: c.get('requestId'), path: logPath(c.req.path) },
        'очередь паролей полна',
      );
      c.header('retry-after', '5');
      return c.json(
        apiError('server_busy', 'Сервер занят, попробуйте ещё раз через несколько секунд'),
        503,
      );
    }
    if (err instanceof HTTPException) {
      return err.res ? err.getResponse() : c.json(apiError('http_error', err.message), err.status);
    }
    const record = recordErrorResponse(err);
    if (record) {
      // Чтобы по журналу было видно, какие запросы упираются в предел времени.
      if (record.status === 503) {
        deps.logger.warn(
          { requestId: c.get('requestId'), path: logPath(c.req.path) },
          'запрос дольше предела',
        );
      }
      return c.json(record.body, record.status);
    }
    deps.logger.error(
      { err, requestId: c.get('requestId'), path: logPath(c.req.path) },
      'ошибка API',
    );
    // В Sentry (если задан SENTRY_DSN) — шаблон маршрута (`/api/page/:slug/:inn`), а не сам путь:
    // в пути бывают адрес страницы и ИНН контрагента; строка параметров не уходит тоже.
    await deps.errors?.capture(err, {
      method: c.req.method,
      path: routePath(c) || 'unknown',
      requestId: c.get('requestId'),
    });
    return c.json(apiError('internal_error', 'Внутренняя ошибка'), 500);
  });

  return routes;
}

export type ApiApp = ReturnType<typeof createApp>;
