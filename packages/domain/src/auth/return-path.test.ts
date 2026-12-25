import { describe, expect, it } from 'vitest';
import { safeReturnPath } from './return-path';

describe('возврат на страницу после входа', () => {
  it('страница программы с параметрами и якорем — возвращаемся на неё', () => {
    expect(safeReturnPath('/app')).toBe('/app');
    expect(safeReturnPath('/app/reports/all')).toBe('/app/reports/all');
    expect(safeReturnPath('/app/reports/all?open=12#x')).toBe('/app/reports/all?open=12#x');
    expect(safeReturnPath('/app?x=1')).toBe('/app?x=1');
    // Окно «Разрешить Claude доступ?»: просьба — в адресе (доработки 25.12.2026, П4).
    const connect = `/ai-connect?req=${'a'.repeat(1900)}`;
    expect(safeReturnPath(connect)).toBe(connect);
  });

  it('чужой сайт, другая страница, обход через // и \\ — нет', () => {
    for (const bad of [
      null,
      undefined,
      '',
      'https://evil.example/app',
      '//evil.example/app',
      '/app//evil.example',
      '/\\evil.example',
      '/app\\..\\login',
      '/application',
      '/apps',
      '/login',
      '/',
      'app/reports',
      '/app/../login',
      '/app/./x',
      // Закодированные точки и косые: браузер раскрывает их в `..` и `/`.
      '/app/%2e%2e/api/auth/me',
      '/app/.%2E/login',
      '/app/%2F%2Fevil.example',
      '/app/%5c..%5clogin',
      '/app/\u0000',
      '/app/\nx',
      '/ai-connected',
      `/app/${'a'.repeat(2100)}`,
    ]) {
      expect([bad, safeReturnPath(bad)]).toEqual([bad, null]);
    }
  });
});
