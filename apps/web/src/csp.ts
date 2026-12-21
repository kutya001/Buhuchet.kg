import { BOOT_SCRIPTS } from './boot-scripts';

/*
 * CSP страниц сайта в режиме наблюдения (аудит 06.12.2026, Н-56, часть 1): браузер ничего не
 * запрещает, а только присылает отчёты о нарушениях на `CSP_REPORT_PATH`. Скрипты — по nonce запроса
 * (его ставит `proxy.ts`, Next.js сам добавляет его своим скриптам) и по отпечаткам строк первой
 * загрузки (`boot-scripts.ts`); `'strict-dynamic'` разрешает то, что они загрузили. Картинки, видео
 * и запросы к хранилищу — пока любые https: точный адрес хранилища и включение политики — этап 3
 * (Н-12, Н-26 потока Э). Демо-версия и «Задать пароль» живут со своими заголовками (`site-headers.ts`).
 */

export const CSP_REPORT_PATH = '/api/csp-report';
/** Имя адреса отчётов для `report-to` (заголовок `Reporting-Endpoints`). */
export const CSP_REPORT_GROUP = 'csp';

function base64(bytes: Uint8Array): string {
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text);
}

/** Случайный nonce запроса: 16 байт в base64. */
export function cspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return base64(bytes);
}

/** Отпечаток строки `<script>` для `script-src`. */
export async function scriptHash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return `'sha256-${base64(new Uint8Array(digest))}'`;
}

let bootHashes: Promise<string[]> | null = null;

/** Отпечатки строк первой загрузки — считаются один раз на процесс. */
export function cspBootHashes(): Promise<string[]> {
  bootHashes ??= Promise.all(BOOT_SCRIPTS.map(scriptHash));
  return bootHashes;
}

/** Политика для заголовка `Content-Security-Policy-Report-Only`. */
export function reportOnlyPolicy(nonce: string, hashes: readonly string[]): string {
  return [
    "default-src 'self'",
    // 'unsafe-inline' и https: — только для старых браузеров: при nonce и 'strict-dynamic' новые их
    // не учитывают (рекомендация «strict CSP»).
    `script-src 'nonce-${nonce}' 'strict-dynamic' ${hashes.join(' ')} 'unsafe-inline' https:`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' https:",
    "media-src 'self' blob: https:",
    // Окно выбора Google Диска (доработки 08.12.2026, П5): рамка выбора файлов и рамка входа Google;
    // ролик на сайте организации (доработки 20.12.2026, сайт П2) — проигрыватель youtube-nocookie по нажатию.
    "frame-src 'self' blob: https://docs.google.com https://accounts.google.com https://www.youtube-nocookie.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    `report-uri ${CSP_REPORT_PATH}`,
    `report-to ${CSP_REPORT_GROUP}`,
  ].join('; ');
}

/** Заголовки ответа страницы: политика и куда слать отчёты. */
export function reportOnlyHeaders(policy: string): [string, string][] {
  return [
    ['Content-Security-Policy-Report-Only', policy],
    ['Reporting-Endpoints', `${CSP_REPORT_GROUP}="${CSP_REPORT_PATH}"`],
  ];
}
