import { NextResponse, type NextRequest } from 'next/server';
import { loginHref, RETURN_HEADER, SESSION_COOKIES } from './src/auth/return-to';
import { cspBootHashes, cspNonce, reportOnlyHeaders, reportOnlyPolicy } from './src/csp';

/*
 * Страницы программы /app/… (задача #165, ТЗ «Лендинг» → «Кто что видит по адресу»): гость без cookie
 * сеанса сразу уходит на страницу входа с адресом возврата, а после входа попадает на ту самую страницу.
 * С cookie путь передаётся макету в заголовке `x-bh-return`: если сеанс уже закрыт, `requireMe` ведёт на
 * вход с тем же возвратом. Сам сеанс здесь не проверяется — это делает API (`/api/auth/me`).
 *
 * Всем страницам сайта (кроме API, описаний входа для ИИ, файлов, демо-версии, «Задать пароль» и «Документы фирмы») — CSP в режиме наблюдения со
 * своим nonce на каждый запрос (аудит 06.12.2026, Н-56; `src/csp.ts`): Next.js берёт nonce из заголовка
 * запроса `content-security-policy-report-only` и ставит его своим скриптам.
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const path = `${pathname}${search}`;
  const app = pathname === '/app' || pathname.startsWith('/app/');
  if (app && !SESSION_COOKIES.some((name) => request.cookies.has(name))) {
    return NextResponse.redirect(new URL(loginHref(path), request.url));
  }
  const policy = reportOnlyPolicy(cspNonce(), await cspBootHashes());
  const headers = new Headers(request.headers);
  headers.set('content-security-policy-report-only', policy);
  if (app) headers.set(RETURN_HEADER, path);
  const response = NextResponse.next({ request: { headers } });
  for (const [key, value] of reportOnlyHeaders(policy)) response.headers.set(key, value);
  return response;
}

// Next.js читает matcher только постоянной строкой; какие адреса он берёт, сверяет `src/csp.test.ts`.
export const config = {
  matcher: [
    '/((?!api/|\\.well-known/|_next/|demo(?:\\.html)?$|setpass/|docs/|[^?]*\\.[A-Za-z0-9]+$).*)',
  ],
};
