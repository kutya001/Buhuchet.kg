import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import { ApiError, SHELL_READS, ShellReads, ShellReadsQuery } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import type { AppFetch } from '../ai/dispatch';

/** Чтения оболочки одним запросом (docs/decisions.md п. О-129). */
export const readsRoute = createRoute({
  method: 'get',
  path: '/reads',
  tags: ['system'],
  summary: 'Числа меню, колокольчик и новости одним запросом: ответ каждого метода с его правами',
  request: { query: ShellReadsQuery },
  responses: {
    200: {
      description: 'Ответ каждого метода: статус и тело',
      content: { 'application/json': { schema: ShellReads } },
    },
    400: { description: 'Неизвестный ключ', content: { 'application/json': { schema: ApiError } } },
    401: { description: 'Нет входа', content: { 'application/json': { schema: ApiError } } },
    403: { description: 'Доступ закрыт', content: { 'application/json': { schema: ApiError } } },
  },
});

/**
 * Каждый метод вызывается в этом же процессе целиком, со своей проверкой права и области: здесь прав
 * нет и быть не должно. Сеанс и права, которые только что проверил `sessionGuard`, передаются дальше,
 * чтобы не читать их из базы на каждый счётчик. Пути — только из `SHELL_READS`, не из запроса.
 */
export function readsHandler(
  deps: ApiDeps,
  fetchApp: AppFetch,
): RouteHandler<typeof readsRoute, AppEnv> {
  const base = new URL(deps.config.APP_BASE_URL).origin;
  return async (c) => {
    const session = c.get('session')!;
    const env = { inner: { session, access: c.get('access') } };
    const headers = { 'x-request-id': c.get('requestId') };
    const entries = await Promise.all(
      c.req.valid('query').of.map(async (key) => {
        const res = await fetchApp(new Request(`${base}${SHELL_READS[key]}`, { headers }), env);
        const body: unknown = await res.json().catch(() => null);
        return [key, { status: res.status, body }] as const;
      }),
    );
    return c.json({ items: Object.fromEntries(entries) }, 200);
  };
}
