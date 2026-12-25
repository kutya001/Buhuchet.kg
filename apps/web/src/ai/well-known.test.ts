import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config';
import { config as proxyConfig } from '../../proxy';
import { apiRequest, WELL_KNOWN_REWRITES } from './well-known';

const SITE = 'https://test.example';
const pathOf = (path: string) => new URL(apiRequest(new Request(`${SITE}${path}`)).url).pathname;

describe('описания входа для ИИ (/.well-known, доработки 25.12.2026, П4)', () => {
  it('адреса описаний отвечает функция API: rewrites есть, своего роута нет', async () => {
    const rewrites = await nextConfig.rewrites!();
    expect(rewrites).toEqual(expect.arrayContaining(WELL_KNOWN_REWRITES));
    expect(WELL_KNOWN_REWRITES).toEqual([
      {
        source: '/.well-known/oauth-protected-resource/:path*',
        destination: '/api/oauth/resource',
      },
      {
        source: '/.well-known/oauth-authorization-server/:path*',
        destination: '/api/oauth/server',
      },
    ]);
    expect(existsSync(fileURLToPath(new URL('../../app/.well-known', import.meta.url)))).toBe(
      false,
    );
  });

  it('путь описания заменяется на метод API, заголовки сохраняются', () => {
    for (const tail of ['', '/', '/api/mcp']) {
      expect(pathOf(`/.well-known/oauth-protected-resource${tail}`)).toBe('/api/oauth/resource');
      expect(pathOf(`/.well-known/oauth-authorization-server${tail}`)).toBe('/api/oauth/server');
    }
    const sent = new Request(`${SITE}/.well-known/oauth-authorization-server`, {
      headers: { 'x-forwarded-for': '203.0.113.7' },
    });
    expect(apiRequest(sent).headers.get('x-forwarded-for')).toBe('203.0.113.7');
  });

  it('остальные запросы идут как есть', () => {
    for (const path of [
      '/api/mcp',
      '/api/oauth/authorize?state=1',
      '/.well-known/other',
      '/.well-known/oauth-protected-resource-x',
    ]) {
      const request = new Request(`${SITE}${path}`);
      expect(apiRequest(request)).toBe(request);
    }
  });

  it('proxy страниц эти адреса не берёт: лишнего запуска перед ответом нет', () => {
    const matcher = new RegExp(`^${proxyConfig.matcher[0]}$`);
    for (const { source } of WELL_KNOWN_REWRITES) {
      expect(matcher.test(source.replace('/:path*', ''))).toBe(false);
      expect(matcher.test(source.replace(':path*', 'api/mcp'))).toBe(false);
    }
    expect(matcher.test('/ai-connect')).toBe(true);
  });
});
