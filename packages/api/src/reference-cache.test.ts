import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { createApp } from './app';
import type { AppEnv } from './env';
import { bodyEtag, etagMatches, REFERENCE_PATHS, referenceCache } from './reference-cache';
import { createTestDeps } from './testing';

/** Маленькое приложение: справочник, обычный метод и справочник с ошибкой. */
function miniApp() {
  let body = '{"items":[1]}';
  const app = new Hono<AppEnv>();
  app.use('*', referenceCache(new Set(['/api/report-types', '/api/broken'])));
  app.get('/api/report-types', (c) => c.body(body, 200, { 'content-type': 'application/json' }));
  app.get('/api/broken', (c) => c.json({ error: 'x' }, 500));
  app.get('/api/reports', (c) => c.json({ items: [] }));
  return { app, setBody: (v: string) => (body = v) };
}

describe('кеш справочников платформы (аудит 06.12.2026, Н-63)', () => {
  it('ответ справочника — с ETag и private, no-cache; тот же ETag в If-None-Match — 304 без тела', async () => {
    const { app } = miniApp();
    const first = await app.request('/api/report-types');
    expect(first.status).toBe(200);
    const etag = first.headers.get('etag');
    expect(etag).toBe(bodyEtag('{"items":[1]}'));
    expect(first.headers.get('cache-control')).toBe('private, no-cache');
    expect(await first.text()).toBe('{"items":[1]}');

    const again = await app.request('/api/report-types', { headers: { 'if-none-match': etag! } });
    expect(again.status).toBe(304);
    expect(again.headers.get('etag')).toBe(etag);
    expect(again.headers.get('cache-control')).toBe('private, no-cache');
    expect(await again.text()).toBe('');
  });

  it('справочник изменился — старый ETag даёт 200 с новым телом и новым ETag', async () => {
    const { app, setBody } = miniApp();
    const etag = (await app.request('/api/report-types')).headers.get('etag')!;
    setBody('{"items":[1,2]}');
    const res = await app.request('/api/report-types', { headers: { 'if-none-match': etag } });
    expect(res.status).toBe(200);
    expect(res.headers.get('etag')).not.toBe(etag);
    expect(await res.text()).toBe('{"items":[1,2]}');
  });

  it('обычные данные и ошибка справочника — без ETag: их не хранит браузер', async () => {
    const { app } = miniApp();
    const list = await app.request('/api/reports');
    expect(list.headers.get('etag')).toBeNull();
    const broken = await app.request('/api/broken', { headers: { 'if-none-match': '*' } });
    expect(broken.status).toBe(500);
    expect(broken.headers.get('etag')).toBeNull();
  });

  it('If-None-Match — список, слабый ETag и звёздочка', () => {
    expect(etagMatches(undefined, '"a"')).toBe(false);
    expect(etagMatches('"b", W/"a"', '"a"')).toBe(true);
    expect(etagMatches('*', '"a"')).toBe(true);
    expect(etagMatches('"b"', '"a"')).toBe(false);
  });

  it('каждый путь из списка — настоящий GET-метод API (переименование не потеряет кеш молча)', () => {
    const app = createApp(createTestDeps());
    const gets = new Set(app.routes.filter((r) => r.method === 'GET').map((r) => r.path));
    for (const path of REFERENCE_PATHS) expect(gets.has(path), path).toBe(true);
  });

  it('без входа справочник — 401, как раньше: кеш стоит после проверки сеанса', async () => {
    const app = createApp(createTestDeps());
    const res = await app.request('/api/report-types');
    expect(res.status).toBe(401);
    expect(res.headers.get('etag')).toBeNull();
  });
});
