/*
 * Описания входа для ИИ (доработки 25.12.2026, П4; RFC 9728 и RFC 8414). Claude ищет их по адресам
 * `/.well-known/…`, а отвечает на них API: `GET /api/oauth/resource` и `GET /api/oauth/server`. Своих
 * роутов у этих адресов нет намеренно: на Vercel отдельный роут — отдельная функция, после простоя она
 * запускалась 3–4 с, и Claude не дожидался описания. Функцию API каждую минуту зовёт расписание, поэтому
 * адреса переписываются на неё (docs/decisions.md п. О-112).
 */
const TARGETS = {
  '/.well-known/oauth-protected-resource': '/api/oauth/resource',
  '/.well-known/oauth-authorization-server': '/api/oauth/server',
} as const;

/** Правила `rewrites` для next.config: адрес с любым хвостом (`…/api/mcp`) и без него. */
export const WELL_KNOWN_REWRITES = Object.entries(TARGETS).map(([from, destination]) => ({
  source: `${from}/:path*`,
  destination,
}));

/**
 * Запрос для приложения API. После `rewrites` роут получает в `request.url` прежний адрес, а приложение
 * выбирает метод по пути, поэтому путь описания заменяется здесь; остальные запросы — без изменений.
 */
export function apiRequest(request: Request): Request {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith('/.well-known/')) return request;
  const target = Object.entries(TARGETS).find(
    ([from]) => pathname === from || pathname.startsWith(`${from}/`),
  )?.[1];
  return target ? new Request(new URL(target, request.url), { headers: request.headers }) : request;
}
