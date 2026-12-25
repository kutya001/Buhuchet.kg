/**
 * Устройство сеанса входа — «браузер и система по заголовку браузера» (ТЗ «Админка» → «Карточка
 * пользователя», вкладка «Сеансы»; прототип demoDB.sessions[].dev: «Chrome 130 · Windows 10»). Из
 * заголовка User-Agent берётся только эта короткая подпись: сам заголовок и адрес IP не хранятся.
 */

/** Предел длины подписи: заголовок приходит от браузера и может быть любым. */
export const SESSION_DEVICE_MAX = 80;

const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/YaBrowser\/(\d+)/, 'Яндекс Браузер'],
  [/Edg(?:e|A|iOS)?\/(\d+)/, 'Edge'],
  [/OPR\/(\d+)/, 'Opera'],
  [/SamsungBrowser\/(\d+)/, 'Samsung Internet'],
  [/(?:Firefox|FxiOS)\/(\d+)/, 'Firefox'],
  [/(?:Chrome|CriOS)\/(\d+)/, 'Chrome'],
  [/Version\/(\d+)[\d.]* (?:Mobile\/\w+ )?Safari\//, 'Safari'],
];

/** Сколько знаков заголовка смотреть: он приходит от браузера и может быть любой длины. */
const UA_MAX = 512;

/** Браузер с главной версией по заголовку User-Agent («Chrome 130»); не узнали — null. */
export function browserOf(userAgent: string): string | null {
  const ua = userAgent.slice(0, UA_MAX);
  for (const [re, name] of BROWSERS) {
    const m = re.exec(ua);
    if (m) return `${name} ${m[1]}`;
  }
  return null;
}

/** Система по заголовку User-Agent («Windows 10 или 11», «iOS 18 (iPhone)»); не узнали — null. */
export function systemOf(userAgent: string): string | null {
  const ua = userAgent.slice(0, UA_MAX);
  // Устройство Apple и версия — внутри его скобок; без регулярного выражения с повтором до «)»: такое
  // на заголовке из многих «(iPad» работает за квадратичное время (CodeQL).
  const apple = /\((iPhone|iPad|iPod)/.exec(ua);
  if (apple) {
    const end = ua.indexOf(')', apple.index);
    const version = / OS (\d+)/.exec(ua.slice(apple.index, end < 0 ? undefined : end));
    if (version) return `iOS ${version[1]} (${apple[1]})`;
  }
  let m = /Android (\d+)/.exec(ua);
  if (m) return `Android ${m[1]}`;
  // Windows 11 в заголовке тоже «Windows NT 10.0»: отличить нельзя, поэтому «Windows 10 или 11».
  m = /Windows NT (\d+)\.(\d+)/.exec(ua);
  if (m) return m[1] === '10' ? 'Windows 10 или 11' : `Windows NT ${m[1]}.${m[2]}`;
  m = /Mac OS X (\d+)[._](\d+)/.exec(ua);
  if (m) return `macOS ${m[1]}${m[1] === '10' ? `.${m[2]}` : ''}`;
  if (/CrOS/.test(ua)) return 'ChromeOS';
  if (/Linux/.test(ua)) return 'Linux';
  return null;
}

/**
 * Подпись устройства по заголовку User-Agent: «Chrome 130 · Windows 10 или 11», «Safari 18 · iOS 18
 * (iPhone)». Не узнали ни браузер, ни систему (или заголовка нет) — `null`: в карточке прочерк.
 */
export function sessionDevice(userAgent: string | null | undefined): string | null {
  const ua = (userAgent ?? '').slice(0, 512);
  const parts = [browserOf(ua), systemOf(ua)].filter((x): x is string => x !== null);
  return parts.length ? parts.join(' · ').slice(0, SESSION_DEVICE_MAX) : null;
}

/**
 * Чем закрыт сеанс — подпись в журнале сеансов (миграция 0112): выход, срок, «Завершить все сеансы»
 * администратором платформы, блокировка, смена своего пароля, сброс пароля, «Это не я» под сообщением
 * бота о безопасности (поток Т, задача Т4); `closed` — прочее.
 */
export const SESSION_END_REASONS = [
  'logout',
  'expired',
  'admin',
  'blocked',
  'password',
  'reset',
  'not_me',
  // Сменился владелец организации (доработки 25.12.2026, В4, В5; миграция 0216).
  'owner_changed',
  'closed',
] as const;
export type SessionEndReason = (typeof SESSION_END_REASONS)[number];

export function isSessionEndReason(value: string | null | undefined): value is SessionEndReason {
  return (SESSION_END_REASONS as readonly string[]).includes(value ?? '');
}
