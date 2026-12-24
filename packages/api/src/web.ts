import { createApp, type ApiApp } from './app';
import { landingDictsLoader, readLandingDicts, type LandingDicts } from './landing-dicts';
import { createRuntime, type Runtime } from './runtime';

export type { LandingDicts };

let web: { runtime: Runtime; app: ApiApp } | undefined;

/**
 * Обработчик для Next.js catch-all роута: `export const GET = handleApiRequest` и т. д.
 * Зависимости создаются при первом запросе, а не при сборке, поэтому `next build` не требует настроек.
 * Отдельный вход `@buhuchet/api/web`: worker собирается в один файл и не должен тянуть приложение API
 * (вход по паролю — нативный модуль argon2).
 */
export function handleApiRequest(request: Request): Promise<Response> | Response {
  return webApp().fetch(request);
}

/**
 * Запрос серверной части страницы к API в том же процессе (без сети): сеанс только читается и не
 * продлевается — cookie из такого ответа до браузера не дойдёт, её продлевают запросы самой страницы.
 */
export function handlePageRequest(request: Request): Promise<Response> | Response {
  return webApp().fetch(request, { pageRender: true });
}

/**
 * Среда и адрес сайта для серверной части страниц (лендинг: полоса «Тестовый стенд…», индексация и
 * картинка превью ссылки; robots.txt). Настройки читает `loadConfig` при создании приложения API —
 * страница сама окружение не читает.
 */
export function siteInfo(): {
  env: 'local' | 'test' | 'staging' | 'production';
  baseUrl: string;
} {
  webApp();
  const { config } = web!.runtime.deps;
  return { env: config.APP_ENV, baseUrl: config.APP_BASE_URL };
}

let landing: ((now?: number) => Promise<LandingDicts>) | undefined;

/**
 * Справочники лендинга гостю (`landingDictsLoader`): числа полосы цифр и коды стран формы из
 * действующих справочников платформы, из базы — не чаще раза в минуту.
 */
export function landingDicts(): Promise<LandingDicts> {
  webApp();
  const { db, logger } = web!.runtime.deps;
  landing ??= landingDictsLoader(() => readLandingDicts(db), {
    onStale: (err) =>
      logger.warn({ err }, 'справочники лендинга: база не ответила, показаны прежние'),
  });
  return landing();
}

function webApp(): ApiApp {
  if (!web) {
    const runtime = createRuntime('web');
    web = { runtime, app: createApp(runtime.deps) };
  }
  return web.app;
}
