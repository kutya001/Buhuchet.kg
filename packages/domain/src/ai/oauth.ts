/*
 * Вход для ИИ по OAuth 2.1 (доработки 25.12.2026, П4 и «Защита»): правила адресов возврата и PKCE без сети
 * и базы. Подключаются Claude (возврат на claude.ai), Claude Code (на свой компьютер) и ChatGPT (на
 * chatgpt.com; доработки 25.12.2026, П9).
 */

/** Адрес возврата claude.ai и Claude Desktop (claude.com/docs/connectors/building/authentication). */
export const CLAUDE_CALLBACKS = [
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
] as const;

/**
 * Адреса возврата ChatGPT (developers.openai.com/plugins/build/auth): общий — серверам, которые возвращают
 * `iss` (наш возвращает), и свой у каждого подключения. Другие страницы chatgpt.com код не получат.
 */
export const CHATGPT_CALLBACK = 'https://chatgpt.com/connector_platform_oauth_redirect';
const CHATGPT_OWN_CALLBACK = /^https:\/\/chatgpt\.com\/connector\/oauth\/([A-Za-z0-9_-]{1,128})$/;
/** Адрес описания ChatGPT: общий или с номером подключения. */
const CHATGPT_CLIENT = /^https:\/\/chatgpt\.com\/oauth\/(?:([A-Za-z0-9_-]{1,128})\/)?client\.json$/;

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

function parse(uri: string): URL | null {
  try {
    return new URL(uri);
  } catch {
    return null;
  }
}

/** Возврат на компьютер самого человека (Claude Code): порт каждый раз новый. */
export function isLoopbackRedirect(uri: string): boolean {
  const u = parse(uri);
  return u !== null && u.protocol === 'http:' && LOOPBACK.has(u.hostname);
}

/**
 * Куда можно вернуть код входа: только Claude, ChatGPT и свой компьютер (Claude Code) — чужой сайт доступ
 * попросить не может вовсе.
 */
export function isAllowedRedirect(uri: string): boolean {
  const u = parse(uri);
  if (!u || uri.length > 500 || uri.includes('#') || u.username || u.password) return false;
  return isClaudeRedirect(uri) || isChatGptRedirect(uri) || isLoopbackRedirect(uri);
}

/** Точное совпадение с зарегистрированным; у своего компьютера порт не сравнивается (RFC 8252, 7.3). */
export function redirectMatches(registered: readonly string[], uri: string): boolean {
  if (!isAllowedRedirect(uri)) return false;
  if (registered.includes(uri)) return true;
  if (!isLoopbackRedirect(uri)) return false;
  const u = parse(uri);
  return registered.some((r) => {
    const p = isLoopbackRedirect(r) ? parse(r) : null;
    return (
      p !== null &&
      u !== null &&
      p.hostname === u.hostname &&
      p.pathname === u.pathname &&
      p.search === u.search
    );
  });
}

/** Чей это адрес — для окна «Разрешить … доступ?»: только имя узла. */
export const redirectHost = (uri: string) => parse(uri)?.host ?? '';

/** Официальный Claude: его адрес возврата, а не название, которое приложение придумало себе само. */
export const isClaudeRedirect = (uri: string) =>
  (CLAUDE_CALLBACKS as readonly string[]).includes(uri);

/** Официальный ChatGPT — по адресу возврата; сравнение дословное, без разбора адреса. */
export const isChatGptRedirect = (uri: string) =>
  uri === CHATGPT_CALLBACK || CHATGPT_OWN_CALLBACK.test(uri);

/** Чей ИИ просит доступ: решает адрес возврата, туда и уйдёт код. */
export type AiVendor = 'Claude' | 'ChatGPT';
export const aiVendorOf = (redirectUri: string): AiVendor =>
  isChatGptRedirect(redirectUri) ? 'ChatGPT' : 'Claude';

/** `code_challenge` и `code_verifier` PKCE S256 (RFC 7636). */
export const PKCE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
export const PKCE_VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

/**
 * Приложение Claude по адресу его описания (CIMD, `client_id` — адрес на claude.ai). Само описание не
 * скачиваем: куда можно вернуть код, и так решает `isAllowedRedirect`, а сервер, который ходит по адресам
 * из чужого запроса, — лишняя дыра и лишняя причина сбоя входа.
 */
export function isClaudeClientId(id: string): boolean {
  const u = parse(id);
  return (
    u !== null &&
    id.length <= 300 &&
    (u.origin === 'https://claude.ai' || u.origin === 'https://claude.com') &&
    u.pathname.length > 1 &&
    !u.hash &&
    !u.username &&
    !u.password &&
    u.href === id
  );
}

/** ChatGPT по адресу описания (CIMD). Само описание тоже не скачиваем. */
export const isChatGptClientId = (id: string) => CHATGPT_CLIENT.test(id);

/**
 * Приложение, названное адресом описания, просит вернуть код себе: Claude — на Claude или свой компьютер,
 * ChatGPT — на ChatGPT, а если в обоих адресах есть номер подключения — номер один и тот же.
 */
export function clientIdMatchesRedirect(id: string, uri: string): boolean {
  if (isClaudeClientId(id)) return isClaudeRedirect(uri) || isLoopbackRedirect(uri);
  if (!isChatGptClientId(id) || !isChatGptRedirect(uri)) return false;
  const own = CHATGPT_CLIENT.exec(id)?.[1];
  const back = CHATGPT_OWN_CALLBACK.exec(uri)?.[1];
  return !own || !back || own === back;
}
