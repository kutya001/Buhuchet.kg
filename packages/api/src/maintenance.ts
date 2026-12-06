import type { MiddlewareHandler } from 'hono';
import { maintenanceUntil } from '@buhuchet/db';
import type { ApiDeps } from './deps';
import { apiError } from './errors';

/**
 * Режим технических работ (ТЗ «Доработки 06.12.2026», П19; аудит Н-69; docs/decisions.md п. С-4): на время
 * выпуска с миграциями сохранение отвечает 503 `maintenance` «Идут технические работы, сохранение
 * недоступно несколько минут», читать можно. Каждый ответ API в это время несёт заголовок
 * `x-maintenance` с концом режима — по нему интерфейс показывает полосу сверху. Режим включает и
 * выключает `pnpm db:maintenance` (release-production.yml); сайт читает его не чаще раза в
 * `MAINTENANCE_CACHE_MS` на процесс. База не ответила — режим считается выключенным: сохранение
 * тогда само скажет, что не так.
 */
export const MAINTENANCE_CACHE_MS = 5_000;
export const MAINTENANCE_HEADER = 'x-maintenance';
/** Повторить через столько секунд (заголовок Retry-After ответа 503). */
const RETRY_AFTER_SECONDS = 60;

/**
 * Что работает и в режиме: вход и выход (читать можно — войти тоже), отчёты браузера о CSP (ничего не
 * пишут в базу). Задачи по расписанию (`/cron/`) ждут и при GET: они пишут в базу.
 */
const OPEN_PATHS: ReadonlySet<string> = new Set([
  '/api/auth/login',
  '/api/auth/login/code',
  '/api/auth/logout',
  '/api/csp-report',
]);
const READS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Закрыт ли запрос режимом технических работ. */
export function maintenanceBlocks(method: string, path: string): boolean {
  if (path.startsWith('/api/cron/')) return true;
  return !READS.has(method.toUpperCase()) && !OPEN_PATHS.has(path);
}

// Срок режима сверяется с настоящими часами, а не `deps.clock`: его ставит и проверяет часами база.
type MaintenanceDeps = Pick<ApiDeps, 'db' | 'logger'>;

/** Конец режима с кешем на процесс: `null` — режим выключен. */
export function maintenanceState(deps: MaintenanceDeps): () => Promise<Date | null> {
  let cached: { at: number; until: Date | null } | null = null;
  let pending: Promise<Date | null> | null = null;
  return async () => {
    const now = Date.now();
    if (cached && now - cached.at < MAINTENANCE_CACHE_MS) {
      return cached.until && cached.until.getTime() > now ? cached.until : null;
    }
    pending ??= maintenanceUntil(deps.db)
      .catch((err: unknown) => {
        deps.logger.warn({ err }, 'Режим технических работ: база не ответила, считаем выключенным');
        return null;
      })
      .then((until) => {
        cached = { at: Date.now(), until };
        pending = null;
        return until;
      });
    return pending;
  };
}

/** Слой API: в режиме технических работ — заголовок у каждого ответа и 503 на сохранение. */
export function maintenanceGuard(deps: MaintenanceDeps): MiddlewareHandler {
  const state = maintenanceState(deps);
  return async (c, next) => {
    const until = await state();
    if (!until) return next();
    c.header(MAINTENANCE_HEADER, until.toISOString());
    if (maintenanceBlocks(c.req.method, c.req.path)) {
      c.header('retry-after', String(RETRY_AFTER_SECONDS));
      return c.json(
        apiError('maintenance', 'Идут технические работы, сохранение недоступно несколько минут', {
          until: until.toISOString(),
        }),
        503,
      );
    }
    return next();
  };
}
