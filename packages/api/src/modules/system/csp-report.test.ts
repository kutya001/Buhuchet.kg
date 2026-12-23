import { Writable } from 'node:stream';
import { createLogger } from '@buhuchet/adapters';
import { createTestDatabase, databaseAvailable } from '@buhuchet/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { createModuleApp } from '../../module';
import { createTestDeps } from '../../testing';
import {
  CSP_REPORT_IP_LIMIT,
  CSP_REPORT_MAX_BYTES,
  CSP_REPORT_MAX_ITEMS,
  cspBlocked,
  cspBrowser,
  cspPagePath,
  cspReportHandler,
  cspReportRoute,
  parseCspReports,
} from './csp-report';

const INN = '01234567890123';
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde';

const legacy = (r: Record<string, unknown>) => JSON.stringify({ 'csp-report': r });
/** Сайты продукта в тестах разбора. */
const OWN = new Set(['buhuchet.kg']);
const PAGE = 'https://buhuchet.kg/app/reports';

describe('разбор отчёта о нарушении CSP', () => {
  it('старый формат report-uri: вид, что заблокировано бы — только схема и сайт, страница шаблоном', () => {
    const [v] = parseCspReports(
      legacy({
        'document-uri': `https://buhuchet.kg/firma/inn/${INN}?code=123456`,
        'effective-directive': 'script-src-elem',
        'blocked-uri': 'https://evil.example/x.js?key=secret',
        'source-file': `https://buhuchet.kg/setpass/${TOKEN}`,
        'line-number': 12,
        disposition: 'report',
      }),
      OWN,
    );
    expect(v).toEqual({
      directive: 'script-src-elem',
      blocked: 'https://evil.example',
      page: '/:org/inn/:inn',
      source: 'https://buhuchet.kg/setpass/:token',
      line: 12,
      disposition: 'report',
    });
    expect(JSON.stringify(v)).not.toContain(INN);
    expect(JSON.stringify(v)).not.toContain(TOKEN);
    expect(JSON.stringify(v)).not.toContain('secret');
  });

  it('старый браузер без effective-directive — первое слово violated-directive', () => {
    const [v] = parseCspReports(
      legacy({
        'document-uri': PAGE,
        'violated-directive': "script-src 'self'",
        'blocked-uri': 'inline',
      }),
      OWN,
    );
    expect(v?.directive).toBe('script-src');
    expect(v?.blocked).toBe('inline');
  });

  it('Reporting API: только csp-violation и не больше предела строк', () => {
    const body = {
      effectiveDirective: 'img-src',
      blockedURL: 'data:image/png;base64,AAAA',
      documentURL: PAGE,
      lineNumber: -1,
    };
    const many = [
      { type: 'deprecation', body: { message: 'x' } },
      ...Array.from({ length: CSP_REPORT_MAX_ITEMS + 5 }, () => ({ type: 'csp-violation', body })),
    ];
    const list = parseCspReports(JSON.stringify(many), OWN);
    expect(list).toHaveLength(CSP_REPORT_MAX_ITEMS);
    expect(list[0]).toEqual({
      directive: 'img-src',
      blocked: 'data:',
      page: '/app/reports',
      source: null,
      line: null,
      disposition: null,
    });
  });

  it('мусор и чужое — пусто или «other», без исключений', () => {
    expect(parseCspReports('не json', OWN)).toEqual([]);
    expect(parseCspReports('{"x":1}', OWN)).toEqual([]);
    expect(parseCspReports('[1, null, {"type":"csp-violation","body":"x"}]', OWN)).toEqual([]);
    const [v] = parseCspReports(
      legacy({
        'document-uri': PAGE,
        'effective-directive': 'Script Src<script>',
        'blocked-uri': 42,
      }),
      OWN,
    );
    expect(v).toMatchObject({
      directive: 'other',
      blocked: 'other',
      page: '/app/reports',
      line: null,
    });
    expect(cspBlocked('x'.repeat(5000))).toBe('other');
  });

  it('не со своей страницы (чужой сайт, data:, без адреса) — пропускается целиком', () => {
    for (const page of [
      'https://evil.example/app',
      'data:text/html,<b>x</b>',
      undefined,
      'about:blank',
    ]) {
      expect(
        parseCspReports(legacy({ 'document-uri': page, 'blocked-uri': 'inline' }), OWN),
      ).toEqual([]);
    }
  });

  it('файл скрипта чужого сайта — только схема и сайт, без пути', () => {
    const [v] = parseCspReports(
      legacy({
        'document-uri': PAGE,
        'blocked-uri': 'eval',
        'source-file': 'https://cdn.example/u/12345/track.js?id=7',
      }),
      OWN,
    );
    expect(v?.source).toBe('https://cdn.example');
  });

  it('заблокированный файл сборки своего сайта — путём без запроса; остальное — только сайт (Н-56)', () => {
    const [v] = parseCspReports(
      legacy({
        'document-uri': PAGE,
        'effective-directive': 'script-src-elem',
        'blocked-uri': 'https://buhuchet.kg/_next/static/chunks/a1.js?dpl=x',
      }),
      OWN,
    );
    expect(v?.blocked).toBe('https://buhuchet.kg/_next/static/chunks/a1.js');
    // Другие пути своего сайта (ключ ссылки, ИНН в адресе API) — только сайт.
    for (const path of [
      `/setpass/${TOKEN}`,
      `/api/auth/setup/${TOKEN}`,
      `/api/page/firma/${INN}/x`,
    ])
      expect(cspBlocked(`https://buhuchet.kg${path}`, OWN)).toBe('https://buhuchet.kg');
    expect(cspBlocked('https://evil.example/x.js', OWN)).toBe('https://evil.example');
    expect(cspBlocked('https://buhuchet.kg/x.js')).toBe('https://buhuchet.kg');
  });

  it('браузер — название и главный номер версии, без остального User-Agent', () => {
    const chrome =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36';
    expect(cspBrowser(chrome)).toBe('Chrome 131');
    expect(cspBrowser(`${chrome} YaBrowser/25.2.1.800 Yowser/2.5`)).toBe('YaBrowser 25');
    expect(cspBrowser(`${chrome} Edg/131.0.2903.70`)).toBe('Edge 131');
    expect(cspBrowser('Mozilla/5.0 (Windows NT 10.0; rv:133.0) Gecko/20100101 Firefox/133.0')).toBe(
      'Firefox 133',
    );
    expect(
      cspBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      ),
    ).toBe('Safari 18');
    expect(
      cspBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Telegram-iOS/11.5',
      ),
    ).toBe('WebKit (Telegram)');
    expect(cspBrowser(undefined)).toBe('other');
    expect(cspBrowser('curl/8.0')).toBe('other');
  });

  it('путь страницы: ИНН и ключ ссылки заменены, длина ограничена', () => {
    expect(cspPagePath(`/firma/inn/${INN}`)).toBe('/:org/inn/:inn');
    expect(cspPagePath(`/firma/inn/${INN}/tour`)).toBe('/:org/inn/:inn/tour');
    expect(cspPagePath(`/setpass/${TOKEN}`)).toBe('/setpass/:token');
    expect(cspPagePath(`/docs/${TOKEN}`)).toBe('/docs/:key');
    expect(cspPagePath('/d/Ab3dEf7hIj9kLm1nOp3qRs')).toBe('/d/:slug');
    expect(cspPagePath('/demo')).toBe('/demo');
    expect(cspPagePath('/app/contractors')).toBe('/app/contractors');
    expect(cspPagePath(`/${'a'.repeat(500)}`)).toHaveLength(200);
  });
});

describe.skipIf(!databaseAvailable())('адрес отчётов о нарушениях CSP', () => {
  let t: Awaited<ReturnType<typeof createTestDatabase>>;
  const lines: string[] = [];
  const logger = createLogger({
    level: 'info',
    environment: 'test',
    version: 'test',
    service: 'web',
    destination: new Writable({
      write(chunk, _enc, cb) {
        lines.push(String(chunk));
        cb();
      },
    }),
  });
  const cspLines = () => lines.filter((l) => l.includes('"csp"'));
  const deps = () =>
    createTestDeps({
      db: t.app.db,
      logger,
      config: { ...createTestDeps().config, APP_BASE_URL: 'https://buhuchet.kg' },
    });
  const report = (
    ip: string,
    body = legacy({
      'document-uri': 'https://buhuchet.kg/app',
      'effective-directive': 'script-src',
    }),
  ) => ({
    method: 'POST',
    headers: { 'content-type': 'application/csp-report', 'x-forwarded-for': ip },
    body,
  });

  beforeAll(async () => {
    t = await createTestDatabase();
  });

  afterAll(async () => {
    await t?.drop();
  });

  it('без входа и без Origin — 204, в журнал сервера — только очищенная строка', async () => {
    lines.length = 0;
    const app = createApp(deps());
    const res = await app.request(
      '/api/csp-report',
      report(
        '203.0.113.1',
        legacy({
          'document-uri': `https://buhuchet.kg/firma/inn/${INN}`,
          'effective-directive': 'connect-src',
          'blocked-uri': 'https://evil.example/collect?inn=' + INN,
        }),
      ),
    );
    expect(res.status).toBe(204);
    const out = cspLines().join('');
    expect(out).toContain('connect-src');
    expect(out).toContain('https://evil.example');
    expect(out).not.toContain(INN);
    // Без User-Agent — браузер «other»; сам User-Agent в журнал не попадает.
    expect(out).toContain('"browser":"other"');
  });

  it('отчёт с чужой страницы — 204 без журнала и без строки предела', async () => {
    lines.length = 0;
    const res = await createApp(createTestDeps({ logger })).request(
      '/api/csp-report',
      report(
        '203.0.113.9',
        legacy({ 'document-uri': 'https://evil.example/', 'blocked-uri': 'inline' }),
      ),
    );
    // База-заглушка: обращение к ней уронило бы запрос в 500.
    expect(res.status).toBe(204);
    expect(cspLines()).toHaveLength(0);
  });

  it(`тело больше ${CSP_REPORT_MAX_BYTES} байт — 413 и ничего в журнал`, async () => {
    lines.length = 0;
    const app = createApp(deps());
    const big = legacy({
      'effective-directive': 'script-src',
      pad: 'x'.repeat(CSP_REPORT_MAX_BYTES),
    });
    const res = await app.request('/api/csp-report', report('203.0.113.2', big));
    expect(res.status).toBe(413);
    expect(cspLines()).toHaveLength(0);
  });

  it('сверх предела с адреса — 204 молча, без строки журнала; другой адрес — пишется', async () => {
    lines.length = 0;
    const app = createApp(deps());
    for (let i = 0; i < CSP_REPORT_IP_LIMIT.max; i += 1) {
      expect((await app.request('/api/csp-report', report('203.0.113.3'))).status).toBe(204);
    }
    expect(cspLines()).toHaveLength(CSP_REPORT_IP_LIMIT.max);
    expect((await app.request('/api/csp-report', report('203.0.113.3'))).status).toBe(204);
    expect(cspLines()).toHaveLength(CSP_REPORT_IP_LIMIT.max);
    expect((await app.request('/api/csp-report', report('203.0.113.4'))).status).toBe(204);
    expect(cspLines()).toHaveLength(CSP_REPORT_IP_LIMIT.max + 1);
  });

  it('сверх общего предела — молча и с другого адреса', async () => {
    lines.length = 0;
    const app = createModuleApp().openapi(
      cspReportRoute,
      cspReportHandler(deps(), {
        ip: { kind: 'csp_report_ip_test', max: 10, windowSeconds: 600 },
        all: { kind: 'csp_report_all_test', max: 2, windowSeconds: 3600 },
      }),
    );
    for (const ip of ['198.51.100.1', '198.51.100.2', '198.51.100.3']) {
      expect((await app.request('/csp-report', report(ip))).status).toBe(204);
    }
    expect(cspLines()).toHaveLength(2);
  });
});
