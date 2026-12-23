import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { config, proxy } from '../proxy';
import { BOOT_SCRIPTS, INTRO_BOOT, LANDING_BOOT, ZOD_BOOT } from './boot-scripts';
import { ENFORCED_CSP, SECURITY_HEADERS } from './site-headers';
import { cspBootHashes, cspNonce, reportOnlyPolicy, scriptHash } from './csp';

// CSP страниц в режиме наблюдения (аудит 06.12.2026, Н-56, часть 1): nonce на запрос, отпечатки строк
// первой загрузки, адрес отчётов; страницы программы без cookie по-прежнему уходят на вход.

/** Как Next.js понимает matcher: регулярное выражение целиком по пути. */
const matched = (path: string) => new RegExp(`^${config.matcher[0]}$`).test(path);

describe('CSP в режиме наблюдения', () => {
  it('nonce — свой на каждый запрос, 16 байт в base64', () => {
    const a = cspNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(cspNonce()).not.toBe(a);
  });

  it('отпечатки — у всех строк первой загрузки, SHA-256 в base64', async () => {
    expect(BOOT_SCRIPTS).toEqual([INTRO_BOOT, LANDING_BOOT, ZOD_BOOT]);
    const hashes = await cspBootHashes();
    expect(hashes).toHaveLength(3);
    expect(hashes[0]).toBe(await scriptHash(INTRO_BOOT));
    // Известный отпечаток: та же функция, что считает браузер.
    expect(await scriptHash('')).toBe("'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='");
  });

  it('политика: скрипты только по nonce и отпечаткам, без плагинов и чужих форм, отчёты — себе', () => {
    const policy = reportOnlyPolicy('NONCE', ["'sha256-A'"]);
    expect(policy).toContain("script-src 'nonce-NONCE' 'strict-dynamic' 'sha256-A'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("base-uri 'self'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain('report-uri /api/csp-report');
    expect(policy).toContain('report-to csp');
    expect(policy).not.toContain("'unsafe-eval'");
    // Google Диск (доработки 08.12.2026, П5): из чужих рамок — только окно выбора и вход Google.
    expect(policy).toContain(
      "frame-src 'self' blob: https://docs.google.com https://accounts.google.com https://www.youtube-nocookie.com;",
    );
  });

  it('Zod в браузере — без new Function: строка в <head> включает jitless до его скриптов', () => {
    const g = globalThis as { __zod_globalConfig?: Record<string, unknown> };
    const saved = g.__zod_globalConfig;
    try {
      g.__zod_globalConfig = { customError: 1 };
      new Function(ZOD_BOOT)();
      // Прежние настройки Zod сохраняются, добавляется только jitless.
      expect(g.__zod_globalConfig).toEqual({ customError: 1, jitless: true });
    } finally {
      g.__zod_globalConfig = saved;
    }
  });

  it('включено сразу: плагины, <base>, чужие формы и рамки — запрещены (Н-56)', () => {
    expect(ENFORCED_CSP).toBe(
      "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    );
    expect(SECURITY_HEADERS).toContainEqual({
      key: 'Content-Security-Policy',
      value: ENFORCED_CSP,
    });
  });

  it('берёт страницы сайта; не трогает API, файлы, демо-версию и «Задать пароль»', () => {
    for (const path of [
      '/',
      '/login',
      '/privacy',
      '/app',
      '/app/reports/week',
      '/buhgalter-plyus/inn/123',
    ])
      expect(matched(path), path).toBe(true);
    for (const path of [
      '/api/health',
      '/_next/static/chunks/a.js',
      '/demo',
      '/demo.html',
      '/setpass/abc',
      '/docs/abc',
      '/favicon.ico',
      '/landing/video.mp4',
    ])
      expect(matched(path), path).toBe(false);
  });

  it('страница получает политику в ответе и nonce для Next.js в запросе', async () => {
    const res = await proxy(new NextRequest('https://test.buhuchet.kg/login'));
    const policy = res.headers.get('content-security-policy-report-only');
    expect(policy).toMatch(/script-src 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(res.headers.get('reporting-endpoints')).toBe('csp="/api/csp-report"');
    // Изменённые заголовки запроса Next.js передаёт странице через x-middleware-request-*.
    expect(res.headers.get('x-middleware-request-content-security-policy-report-only')).toBe(
      policy,
    );
    expect(res.headers.get('x-middleware-request-x-bh-return')).toBeNull();
  });

  it('страница программы без cookie сеанса — на вход с адресом возврата; с cookie — путь макету', async () => {
    const guest = await proxy(new NextRequest('https://test.buhuchet.kg/app/reports/week?x=1'));
    expect(guest.status).toBe(307);
    expect(guest.headers.get('location')).toContain('/login');
    const signed = await proxy(
      new NextRequest('https://test.buhuchet.kg/app/reports/week?x=1', {
        headers: { cookie: 'bh_session=abc' },
      }),
    );
    expect(signed.headers.get('x-middleware-request-x-bh-return')).toBe('/app/reports/week?x=1');
    expect(signed.headers.get('content-security-policy-report-only')).toContain('nonce-');
  });
});
