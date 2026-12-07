import { createHash } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from './env';

/**
 * Справочники платформы, которые формы читают при открытии (аудит 06.12.2026, Н-63): меняются раз в
 * месяцы, ответ у всех организаций один. Браузер хранит ответ у себя и перепроверяет его по ETag, как
 * словарь (`/api/l10n`): пока справочник тот же — 304 без тела.
 */
export const REFERENCE_PATHS: ReadonlySet<string> = new Set(
  [
    '/phone-codes',
    '/report-types',
    '/tax-regimes',
    '/tax-benefits',
    '/report-bases',
    '/tax-offices',
    '/authorities',
    '/ownership-forms',
    '/single-tax-rates',
    '/due-change-reasons',
    '/taxes',
    '/dicts/law',
    '/production-calendar',
    '/banks',
    // «БИК банков» (аудит Н-73, поток С) — тот же общий справочник Нацбанка, что «Банки»; стык сборки этапа 3.
    '/bik',
  ].map((path) => `/api${path}`),
);

/** Совпадает ли версия из If-None-Match (одна, список или `*`) с текущей. */
export function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header
    .split(',')
    .map((v) => v.trim().replace(/^W\//, ''))
    .some((v) => v === '*' || v === etag);
}

/** ETag ответа — отпечаток его тела. */
export function bodyEtag(body: string): string {
  return `"${createHash('sha256').update(body).digest('base64url').slice(0, 27)}"`;
}

/**
 * Ответ 200 справочника из `paths` получает ETag и `private, no-cache`: браузер хранит его у себя
 * (не общие кеши — ответ только для вошедшего) и при следующем запросе спрашивает «не изменился ли»;
 * совпал — 304. Справочник читается в базе и при 304: экономия — в передаче и разборе ответа.
 */
export function referenceCache(
  paths: ReadonlySet<string> = REFERENCE_PATHS,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next();
    if (c.req.method !== 'GET' || c.res.status !== 200 || !paths.has(c.req.path)) return;
    const etag = bodyEtag(await c.res.clone().text());
    if (etagMatches(c.req.header('if-none-match'), etag)) {
      c.res = new Response(null, {
        status: 304,
        headers: { etag, 'cache-control': 'private, no-cache' },
      });
      return;
    }
    c.header('etag', etag);
    c.header('cache-control', 'private, no-cache');
  };
}
