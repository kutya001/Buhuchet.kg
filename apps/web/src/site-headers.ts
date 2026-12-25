/**
 * Включённая часть CSP страниц (аудит 06.12.2026, Н-56): правила, которые не трогают скрипты, стили и
 * картинки, — по журналу наблюдения нарушений у них нет, и сломать страницу они не могут. Правила
 * скриптов пока в режиме наблюдения (`src/csp.ts`, docs/deviations.md п. Э-7).
 */
export const ENFORCED_CSP = [
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

// Заголовки безопасности страниц (у /api свои — secureHeaders в @buhuchet/api). Одинаковы на Vercel и VPS.
export const SECURITY_HEADERS = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: ENFORCED_CSP },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'Permissions-Policy', value: 'microphone=(), geolocation=()' },
];

/** Страницы сайта, кроме API (у него свои заголовки) и демо-версии (у неё свои). */
export const SITE_PAGES = '/((?!api/|demo(?:\\.html)?$).*)';

/**
 * Страница «Задать пароль» по ссылке из Telegram (`/setpass/<ключ>`, доработки 14.11.2026, блок 1,
 * пункт 3): ключ ссылки — в адресе, поэтому он не уходит на другие сайты в заголовке Referer, а
 * поисковики страницу не индексируют. Идёт после общих заголовков и заменяет их Referrer-Policy.
 */
export const SETPASS_PATH = '/setpass/:token';
export const SETPASS_HEADERS = [
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
];

/**
 * Дашборд по ссылке с кодом (`/d/<адрес>`, доработки 11.12.2026: дашборды, блок 5, пункт 5): адрес
 * ссылки — половина пропуска (docs/decisions.md п. О-97), поэтому, как у «Задать пароль», он не уходит на
 * другие сайты в заголовке Referer, а поисковики страницу не индексируют. Рамки и CSP — общие.
 */
export const DLINK_PATH = '/d/:slug';
export const DLINK_HEADERS = [
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
];

/**
 * «Документы фирмы» по ссылке администратора (`/docs/<ключ>`, доработки 22.12.2026, П6): ключ — в адресе,
 * правила те же, что у «Задать пароль».
 */
export const LEAD_DOCS_PATH = '/docs/:key';
export const LEAD_DOCS_HEADERS = SETPASS_HEADERS;

/**
 * Демо-организация buhuchet.kg/demo (ТЗ «Лендинг» → «Демо-организация»): готовый файл прототипа
 * (`public/demo.html`, собирает scripts/build-demo.mjs), который работает только в браузере гостя.
 * Всё нужное демо-версии встроено в файл (скрипты, стили, шрифты, чтение PDF), поэтому сайт отдаёт его
 * с запретом загружать что-либо извне: ни запросов (`connect-src 'none'`), ни внешних скриптов, картинок,
 * шрифтов и форм — отправить данные некуда даже по ошибке, — и без индексации поисковиками.
 *
 * `sandbox` без `allow-same-origin` (аудит 06.12.2026, Н-26): демо лежит на том же адресе, что и
 * программа, но браузер считает его чужим сайтом без адреса — его скрипт не откроет окно программы с
 * cookie вошедшего и не прочитает её хранилище. Скрипты, формы (обработчик отправки — например, ввод
 * кода страницы клиента; отправить данные никуда не даёт `form-action 'none'`), новые вкладки (ссылки на
 * законы), скачивание и окна `alert` разрешены. Хранилище браузера демо недоступно: правки гостя живут до обновления
 * страницы (docs/deviations.md п. Э-5).
 */
export const DEMO_PATHS = ['/demo', '/demo.html'] as const;
export const DEMO_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  'sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals',
].join('; ');
export const DEMO_HEADERS = [
  ...SECURITY_HEADERS.filter((h) => h.key !== 'Content-Security-Policy'),
  { key: 'Content-Security-Policy', value: DEMO_CSP },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
];

/**
 * Окно «Разрешить Claude доступ?» (`/ai-connect`, доработки 25.12.2026, П4): просьба Claude — в адресе,
 * поэтому, как у «Задать пароль», он не уходит на другие сайты. Рамки запрещены общими заголовками.
 */
export const AI_CONNECT_PATH = '/ai-connect';
export const AI_CONNECT_HEADERS = SETPASS_HEADERS;
