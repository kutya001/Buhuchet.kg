import { createMiddleware } from 'hono/factory';
import type { ApiDeps } from '../deps';
import type { AppEnv } from '../env';
import { apiError } from '../errors';

/** Методы, которые ничего не меняют; остальные проверяются. */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
// Планировщик и вебхук Telegram приходят не из браузера, без Origin; у них свой секрет в заголовке.
// Отчёт о нарушении CSP браузер шлёт сам и не всегда с Origin; метод ничего не меняет и не хранит, кроме
// строки журнала сервера (аудит 06.12, Н-56).
const ORIGIN_EXEMPT_PREFIXES = ['/api/cron/'];
// Адреса входа ИИ зовёт сервер Claude, cookie они не читают (доработки 25.12.2026); Origin у `/api/mcp`
// проверяет сам метод: чужой — 403.
const ORIGIN_EXEMPT_PATHS = new Set([
  '/api/telegram/webhook',
  '/api/csp-report',
  '/api/mcp',
  '/api/oauth/register',
  '/api/oauth/token',
]);

function hostOf(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/**
 * Защита от подделки запросов с чужого сайта (CSRF): изменяющий запрос принимается, только если
 * заголовок Origin — наш адрес: `APP_BASE_URL` или адрес, на который пришёл запрос (Host; на Vercel —
 * домен сайта или превью). Браузер ставит Origin и Host сам, страница чужого сайта подменить их не
 * может; заголовкам прокси вроде X-Forwarded-Host не верим. Без Origin изменяющий запрос не
 * принимается (кроме вызовов планировщика и вебхука Telegram — они проверяют свой секрет — и отчёта
 * браузера о нарушении CSP, который ничего не меняет).
 */
export function originCheck(deps: ApiDeps) {
  const base = hostOf(deps.config.APP_BASE_URL);
  return createMiddleware<AppEnv>(async (c, next) => {
    if (
      SAFE_METHODS.has(c.req.method) ||
      ORIGIN_EXEMPT_PATHS.has(c.req.path) ||
      ORIGIN_EXEMPT_PREFIXES.some((p) => c.req.path.startsWith(p))
    ) {
      return next();
    }
    const own = new Set(
      [base, c.req.header('host'), hostOf(c.req.url)].filter((h): h is string => Boolean(h)),
    );
    const origin = c.req.header('origin');
    const from = origin ? hostOf(origin) : null;
    if (!from || !own.has(from)) {
      return c.json(apiError('origin_mismatch', 'Запрос с другого сайта отклонён'), 403);
    }
    return next();
  });
}
