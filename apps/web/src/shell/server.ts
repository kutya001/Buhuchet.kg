import 'server-only';
import { MeResponse } from '@buhuchet/shared';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { loginHref, RETURN_HEADER } from '../auth/return-to';
import { localApi } from '../server-api';
import { canEnter, lockedMe, moduleHref, resolveAppRoute, shellAccess } from './modules';

/**
 * «Кто я» для первого показа страницы за входом — методом `/api/auth/me` через API в том же процессе,
 * с cookie сеанса из запроса браузера. Нет входа, сеанс закрыт или учётная запись заблокирована —
 * null. За один показ читается один раз.
 *
 * Этот запрос сеанс не продлевает: серверный компонент не может обновить cookie в браузере. Сеанс и
 * cookie продлевают запросы самой страницы к API (не чаще раза в час, сеанс живёт 1 день).
 */
export const loadMe = cache(async (): Promise<MeResponse | null> => {
  const cookie = (await headers()).get('cookie');
  if (!cookie) return null;
  const res = await localApi.api.auth.me.$get(undefined, { headers: { cookie } });
  // Доступ закрыт по подписке — у владельца в меню только «Моя организация» (`lockedMe`).
  if (res.status === 200) return lockedMe(MeResponse.parse(await res.json()));
  if (res.status === 401 || res.status === 403) return null;
  // Других ответов у метода нет; на всякий случай (500) — ошибка страницы.
  throw new Error(`GET /api/auth/me: ${(res as Response).status}`);
});

/**
 * Вошедший пользователь для страниц за входом; иначе — на страницу входа, а после входа — обратно на эту
 * страницу (путь ставит `proxy.ts`, задача #165).
 */
export async function requireMe(): Promise<MeResponse> {
  const me = await loadMe();
  if (!canEnter(me)) redirect(loginHref((await headers()).get(RETURN_HEADER)));
  return me;
}

/**
 * Куда перевести адрес программы до показа (первая загрузка страницы): `/app` — первый модуль меню,
 * модуль не из меню или неизвестная вкладка — доступные, как у страницы модуля. Макет программы
 * решает это сам: экраны он рисует только после словаря (`ProgramTexts`, аудит 06.12.2026, Н-60), и
 * переход страницы модуля сработал бы уже в браузере — без ответа 307 и с потерей `#…` адреса. Переходы
 * внутри программы по-прежнему проверяет страница модуля.
 */
function decodePart(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function appPathRedirect(me: MeResponse, path: string | null): string | null {
  const pathname = (path ?? '').split(/[?#]/)[0]!;
  if (pathname === '/app' || pathname === '/app/') {
    const first = me.modules[0];
    return first ? moduleHref(first, shellAccess(me)) : null;
  }
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] !== 'app' || parts.length < 2) return null;
  const route = resolveAppRoute(me, decodePart(parts[1]!), parts.slice(2).map(decodePart));
  return 'redirect' in route ? route.redirect : null;
}

/** Момент показа страницы на сервере (мс), один на запрос: часы первого показа. */
export const requestNow = cache((): number => Date.now());
