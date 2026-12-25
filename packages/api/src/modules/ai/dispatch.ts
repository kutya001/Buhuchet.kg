import type { AiCaller } from '@buhuchet/db';
import { ApiError } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv, AuthSession } from '../../env';
import { AiRefusal, AiToolError, type AiQuery, type AiToolContext, type Tr } from './tool';

/** Запрос к методам API в этом же процессе, без сети (`createApp`). */
export type AppFetch = (request: Request, env: AppEnv['Bindings']) => Response | Promise<Response>;

/** Вошедший для методов API: сеанса у ИИ нет, токена тоже не передаём. */
function sessionOf(caller: AiCaller): AuthSession {
  return {
    sessionId: caller.connectionId,
    userId: caller.userId,
    orgId: caller.orgId,
    login: caller.login,
    isPlatformAdmin: caller.isPlatformAdmin,
    mustChangePassword: false,
    userBlocked: false,
    employeeId: caller.access?.subject.employeeId ?? null,
    employeeActive: caller.access ? true : null,
    orgStatus: caller.orgId ? 'active' : null,
    orgName: caller.orgName,
    touched: false,
    tokenHash: '',
    via: 'ai',
  };
}

/** Чтение для инструмента: методы API с правами того, чей это ИИ. Изменить ими ничего нельзя (`sessionGuard`). */
export function aiDispatch(
  deps: ApiDeps,
  fetchApp: AppFetch,
  caller: AiCaller,
  t: Tr,
): Pick<AiToolContext, 'get'> {
  const base = deps.config.APP_BASE_URL.replace(/\/+$/, '');
  const env = { ai: { session: sessionOf(caller), access: caller.access } };

  async function call(path: string, query?: AiQuery) {
    const url = new URL(`${base}/api${path}`);
    // Номер записи приходит от ИИ: из адреса метода он выйти не может.
    if (url.pathname !== `/api${path}`) throw new AiToolError(t('ai.err.args'));
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
    const res = await fetchApp(new Request(url, { headers: { origin: base } }), env);
    const data: unknown = await res.json();
    if (res.ok) return data;
    const failed = ApiError.safeParse(data);
    const code = failed.success ? failed.data.error.code : '';
    const key = `err.${code}`;
    const known = code ? t(key) : key;
    const text = known !== key ? known : failed.success ? failed.data.error.message : '';
    if (res.status === 403) throw new AiRefusal(text || t('ai.stop.any'));
    if (res.status < 500) throw new AiToolError(text || t('ai.err.args'));
    throw new Error(`метод ${path} для ИИ ответил ${res.status}`);
  }

  return {
    get: async (schema, path, query) => schema.parse(await call(path, query)),
  };
}
