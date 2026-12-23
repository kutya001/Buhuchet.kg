import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import { takeRateLimit, type RateLimit } from '@buhuchet/db';
import { bodyLimit } from 'hono/body-limit';
import { clientIpSubject } from '../../client-ip';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';

/*
 * Отчёты браузера о нарушениях CSP страниц в режиме наблюдения (аудит 06.12.2026, Н-56, часть 1;
 * политика — apps/web/src/csp.ts). Без входа и без Origin (браузер шлёт отчёт сам, Origin у него есть
 * не всегда), поэтому метод ничего не меняет и ничего не хранит, кроме строки журнала сервера: вид
 * нарушения, что заблокировано бы (у файла сборки своего сайта — путь, у остального — только схема и сайт), браузер (название и версия), страница и файл скрипта своего сайта
 * без ключей и ИНН в адресе (у чужого файла — только схема и сайт). Отчёт не со своей страницы
 * (чужой сайт может указать наш адрес в своём `report-uri`) пропускается до базы. Пределы: тело до
 * `CSP_REPORT_MAX_BYTES`, всего за час и с адреса; сверх них отчёт молча пропускается (браузеру
 * ответ не важен).
 */

export const CSP_REPORT_MAX_BYTES = 16 * 1024;
/** Нарушений из одного запроса — в журнал не больше. */
export const CSP_REPORT_MAX_ITEMS = 10;
export const CSP_REPORT_IP_LIMIT: RateLimit = {
  kind: 'csp_report_ip',
  max: 20,
  windowSeconds: 600,
};
export const CSP_REPORT_ALL_LIMIT: RateLimit = {
  kind: 'csp_report_all',
  max: 500,
  windowSeconds: 3600,
};

/** Пределы отчётов: с адреса и всего (в тестах — свои). */
export interface CspReportLimits {
  ip: RateLimit;
  all: RateLimit;
}
const CSP_REPORT_LIMITS: CspReportLimits = { ip: CSP_REPORT_IP_LIMIT, all: CSP_REPORT_ALL_LIMIT };

export interface CspViolation {
  directive: string;
  blocked: string;
  page: string;
  source: string | null;
  line: number | null;
  disposition: string | null;
}

const WORD = /^[a-z][a-z0-9-]{0,39}$/;

/**
 * Путь страницы для журнала: адрес страницы контрагента несёт ИНН, «Задать пароль» и
 * «Документы фирмы» (заявка с сайта) — ключ ссылки, дашборд
 * по ссылке — адрес ссылки (половина пропуска, docs/decisions.md п. О-97); вместо них — шаблон.
 */
export function cspPagePath(path: string): string {
  return path
    .replace(/^\/setpass\/[^/]*/, '/setpass/:token')
    .replace(/^\/docs\/[^/]*/, '/docs/:key')
    .replace(/^\/d\/[^/]*/, '/d/:slug')
    .replace(/^\/[^/]+\/inn\/[^/]*/, '/:org/inn/:inn')
    .slice(0, 200);
}

function urlOf(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > 4096) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

const isWeb = (url: URL) => url.protocol === 'https:' || url.protocol === 'http:';

/**
 * Что заблокировано бы: слово браузера (`inline`, `eval`, `data`); файл сборки своего сайта — путём
 * без запроса (`?…`), чтобы по журналу было видно, какой свой скрипт не прошёл политику (Н-56); другой
 * адрес — только схема и сайт.
 */
export function cspBlocked(value: unknown, own: ReadonlySet<string> = new Set()): string {
  if (typeof value === 'string' && WORD.test(value)) return value;
  const url = urlOf(value);
  if (!url) return 'other';
  if (!url.host) return url.protocol;
  const site = `${url.protocol}//${url.host}`;
  // Путь — только у файлов сборки (`/_next/…`): отчёт может прислать кто угодно, а другие пути своего
  // сайта (ключ ссылки, ИНН в адресе API) в журнал не идут.
  return isWeb(url) && own.has(url.host) && url.pathname.startsWith('/_next/')
    ? `${site}${url.pathname}`.slice(0, 300)
    : site;
}

const BROWSERS: [string, RegExp][] = [
  ['YaBrowser', /YaBrowser\/(\d+)/],
  ['Edge', /Edg(?:e|A|iOS)?\/(\d+)/],
  ['Opera', /OPR\/(\d+)/],
  ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/],
  ['Chrome', /(?:Chrome|CriOS)\/(\d+)/],
  ['Safari', /Version\/(\d+)[^ ]* (?:Mobile\/\S+ )?Safari\//],
];

/**
 * Браузер отчёта для журнала — только название и главный номер версии («Chrome 131»), без остального
 * User-Agent: по ним видно, у какого браузера свой скрипт не прошёл политику. Встроенный браузер
 * Telegram отмечен отдельно; непонятный — `other`.
 */
export function cspBrowser(ua: string | undefined): string {
  if (!ua) return 'other';
  const found = BROWSERS.map(([name, re]) => [name, re.exec(ua)?.[1]] as const).find(([, v]) => v);
  const name = found ? `${found[0]} ${found[1]}` : /AppleWebKit/.test(ua) ? 'WebKit' : 'other';
  return /Telegram/i.test(ua) ? `${name} (Telegram)` : name;
}

/** Файл скрипта: у своего сайта — путь шаблоном, у чужого — только схема и сайт. */
function sourceOf(value: unknown, own: ReadonlySet<string>): string | null {
  const url = urlOf(value);
  if (!url) return null;
  if (!isWeb(url)) return url.protocol;
  const site = `${url.protocol}//${url.host}`;
  return own.has(url.host) ? `${site}${cspPagePath(url.pathname)}`.slice(0, 300) : site;
}

const wordOf = (value: unknown) => (typeof value === 'string' && WORD.test(value) ? value : null);

/** Нарушение со своей страницы (http(s) и свой сайт); с чужой или непонятной — `null`. */
function violationOf(
  r: Record<string, unknown>,
  keys: Record<keyof CspViolation, string>,
  own: ReadonlySet<string>,
): CspViolation | null {
  const page = urlOf(r[keys.page]);
  if (!page || !isWeb(page) || !own.has(page.host)) return null;
  const line = r[keys.line];
  return {
    directive: wordOf(r[keys.directive]) ?? 'other',
    blocked: cspBlocked(r[keys.blocked], own),
    page: cspPagePath(page.pathname),
    source: sourceOf(r[keys.source], own),
    line: typeof line === 'number' && Number.isSafeInteger(line) && line >= 0 ? line : null,
    disposition: wordOf(r[keys.disposition]),
  };
}

const isViolation = (v: CspViolation | null): v is CspViolation => v !== null;

const LEGACY_KEYS = {
  directive: 'effective-directive',
  blocked: 'blocked-uri',
  page: 'document-uri',
  source: 'source-file',
  line: 'line-number',
  disposition: 'disposition',
} as const;

const REPORTING_KEYS = {
  directive: 'effectiveDirective',
  blocked: 'blockedURL',
  page: 'documentURL',
  source: 'sourceFile',
  line: 'lineNumber',
  disposition: 'disposition',
} as const;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Нарушения из тела отчёта: `report-uri` (`{"csp-report": {...}}`) или Reporting API
 * (`[{ "type": "csp-violation", "body": {...} }]`); всё лишнее, непонятное и не со своих страниц
 * (`own` — сайты продукта, `host` с портом) пропускается.
 */
export function parseCspReports(text: string, own: ReadonlySet<string>): CspViolation[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  if (isRecord(data) && isRecord(data['csp-report'])) {
    const r = data['csp-report'];
    // Старые браузеры шлют только violated-directive («script-src 'self'») — берём первое слово.
    const legacy =
      typeof r['effective-directive'] === 'string'
        ? r
        : { ...r, 'effective-directive': String(r['violated-directive'] ?? '').split(' ')[0] };
    return [violationOf(legacy, LEGACY_KEYS, own)].filter(isViolation);
  }
  if (!Array.isArray(data)) return [];
  return data
    .filter((x): x is Record<string, unknown> => isRecord(x) && x.type === 'csp-violation')
    .map((x) => x.body)
    .filter(isRecord)
    .slice(0, CSP_REPORT_MAX_ITEMS)
    .map((b) => violationOf(b, REPORTING_KEYS, own))
    .filter(isViolation);
}

export const cspReportRoute = createRoute({
  method: 'post',
  path: '/csp-report',
  tags: ['system'],
  summary:
    'Отчёт браузера о нарушении CSP страниц (режим наблюдения): только строка журнала сервера, без входа',
  middleware: [
    bodyLimit({ maxSize: CSP_REPORT_MAX_BYTES, onError: (c) => c.body(null, 413) }),
  ] as const,
  responses: {
    204: { description: 'Принято (или пропущено сверх предела)' },
    413: { description: `Тело больше ${CSP_REPORT_MAX_BYTES} байт` },
  },
});

export function cspReportHandler(
  deps: ApiDeps,
  limits: CspReportLimits = CSP_REPORT_LIMITS,
): RouteHandler<typeof cspReportRoute, AppEnv> {
  const base = new URL(deps.config.APP_BASE_URL).host;
  return async (c) => {
    // Свой сайт — адрес продукта и сайт, на который пришёл запрос (стенд, превью).
    const own = new Set([base, new URL(c.req.url).host]);
    const list = parseCspReports(await c.req.text(), own);
    // Не со своих страниц — без обращения к базе; общий предел — раньше предела адреса, чтобы
    // строк пределов не прибавлялось без общего потолка.
    if (!list.length) return c.body(null, 204);
    const all = await takeRateLimit(deps.db, limits.all, 'all');
    if (!all.ok) return c.body(null, 204);
    const ip = await takeRateLimit(deps.db, limits.ip, clientIpSubject(c, deps, 'csp'));
    if (!ip.ok) return c.body(null, 204);
    const browser = cspBrowser(c.req.header('user-agent'));
    for (const csp of list) {
      deps.logger.warn(
        { requestId: c.get('requestId'), csp, browser },
        'CSP: нарушение (наблюдение)',
      );
    }
    return c.body(null, 204);
  };
}
