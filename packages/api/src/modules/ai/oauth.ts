import { createHash } from 'node:crypto';
import { hashSessionToken, isSessionTokenShape, newSessionToken } from '@buhuchet/adapters/tokens';
import {
  exchangeAiCode,
  getAiClient,
  refreshAiToken,
  saveAiClient,
  takeRateLimit,
  type RateLimit,
} from '@buhuchet/db';
import {
  aiServerTitle,
  AI_ACCESS_MINUTES,
  aiVendorOf,
  clientIdMatchesRedirect,
  isAllowedRedirect,
  isChatGptClientId,
  isClaudeClientId,
  PKCE_CHALLENGE,
  PKCE_VERIFIER,
  redirectMatches,
} from '@buhuchet/domain';
import { AiConnectRequest } from '@buhuchet/shared';
import type { Context } from 'hono';
import { z } from 'zod';
import { clientIpSubject } from '../../client-ip';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { alertTexts, sendPlatformAlert } from '../../jobs/alerts';
import { MAINTENANCE_HEADER } from '../../maintenance';
import { notifyAdminAi } from './admin-notify';

/*
 * Вход Claude и ChatGPT по OAuth 2.1 (доработки 25.12.2026, П4, П9, «Защита» и «Для разработки»): описание сервера
 * (RFC 9728, RFC 8414), регистрация приложения (RFC 7591; по адресу описания — без скачивания),
 * начало входа, обмен кода и продление. Код и токены — 32 случайных байта, в базе только SHA-256; каждый
 * привязан к адресу `/api/mcp` этого сайта (RFC 8707): токен стенда рабочий сайт не примет. Ошибки — в
 * формате OAuth (`error`), а не общем: их читает программа.
 */

export const siteOrigin = (deps: ApiDeps) => new URL(deps.config.APP_BASE_URL).origin;
/** Тестовый стенд: ИИ и человек видят это по названию и метке (версия 224, П2). */
export const isTestStand = (deps: ApiDeps): boolean => deps.config.APP_ENV === 'staging';
/** Название сервера в Claude и ChatGPT. */
export const serverTitle = (deps: ApiDeps): string => aiServerTitle(isTestStand(deps));
/** Адрес, который человек вставляет в Claude или ChatGPT. */
export const mcpResource = (deps: ApiDeps) => `${siteOrigin(deps)}/api/mcp`;
export const resourceMetadataUrl = (deps: ApiDeps) =>
  `${siteOrigin(deps)}/.well-known/oauth-protected-resource/api/mcp`;

/** Регистраций и обменов: с адреса и всего (адреса у серверов Claude и ChatGPT общие). */
const PER_IP: RateLimit = { kind: 'ai_oauth_ip', max: 60, windowSeconds: 60 };
const REGISTER_IP: RateLimit = { kind: 'ai_oauth_reg_ip', max: 60, windowSeconds: 3600 };
/** Обмен идёт с серверов Claude и ChatGPT, адрес у всех людей общий: с адреса — много, одним ключом — чуть-чуть. */
const TOKEN_IP: RateLimit = { kind: 'ai_oauth_token_ip', max: 1200, windowSeconds: 60 };
const TOKEN_KEY: RateLimit = { kind: 'ai_oauth_token', max: 10, windowSeconds: 60 };
const REGISTER_ALL: RateLimit = { kind: 'ai_oauth_reg', max: 300, windowSeconds: 3600 };

async function limited(c: Context<AppEnv>, deps: ApiDeps, scope: string): Promise<boolean> {
  return !(await takeRateLimit(deps.db, PER_IP, clientIpSubject(c, deps, scope))).ok;
}

type OauthError =
  | 'invalid_request'
  | 'invalid_client_metadata'
  | 'invalid_redirect_uri'
  | 'invalid_grant'
  | 'unsupported_grant_type'
  | 'temporarily_unavailable';

const fail = (c: Context<AppEnv>, error: OauthError, about: string, status: 400 | 429 = 400) =>
  c.json({ error, error_description: about }, status);

/**
 * Описания одинаковы для всех и меняются только с выкладкой: их хранит сеть доставки, и после простоя ответ
 * не ждёт запуска функции (docs/decisions.md п. О-112). Сутки ответ свежий, ещё месяц — отдаётся прежний, пока
 * обновляется новый. Браузерам и прочим — по-прежнему `no-store`.
 */
const EDGE_CACHE = 'max-age=86400, stale-while-revalidate=2592000';

/** Во время технических работ не хранить: в копии осталась бы отметка `x-maintenance` с их концом. */
function edgeCached(c: Context<AppEnv>): void {
  if (!c.res.headers.has(MAINTENANCE_HEADER)) c.header('cdn-cache-control', EDGE_CACHE);
}

export const resourceMetadata = (deps: ApiDeps) => (c: Context<AppEnv>) => {
  edgeCached(c);
  return c.json({
    resource: mcpResource(deps),
    authorization_servers: [siteOrigin(deps)],
    bearer_methods_supported: ['header'],
    resource_name: serverTitle(deps),
  });
};

export const serverMetadata = (deps: ApiDeps) => (c: Context<AppEnv>) => {
  const site = siteOrigin(deps);
  edgeCached(c);
  return c.json({
    issuer: site,
    authorization_endpoint: `${site}/api/oauth/authorize`,
    token_endpoint: `${site}/api/oauth/token`,
    registration_endpoint: `${site}/api/oauth/register`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    // ChatGPT просит продление, только если оно названо; выдаём его всегда.
    scopes_supported: ['offline_access'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  });
};

const Registration = z.object({
  redirect_uris: z.array(z.string().max(500)).min(1).max(10),
  client_name: z.string().max(500).optional(),
});

/** Название приложения — его собственные слова: одной строкой, без управляющих знаков, до 80 знаков. */
const cleanName = (name: string | undefined, vendor: string) =>
  (name ?? '')
    .replace(/[\p{C}\p{Z}]+/gu, ' ')
    .trim()
    .slice(0, 80) || vendor;

/** Общий предел регистраций занят — новые люди подключиться не могут: оповещение администратору. Не бросает. */
async function registerLimitAlert(deps: ApiDeps): Promise<void> {
  try {
    const t = await alertTexts(deps);
    await sendPlatformAlert(deps, {
      key: 'ai-register',
      everySeconds: 6 * 3600,
      text: t('alert.ai_register', { max: REGISTER_ALL.max }),
    });
  } catch (err) {
    deps.logger.error({ err }, 'ИИ: оповещение о пределе регистраций не отправлено');
  }
}

export const registerClient = (deps: ApiDeps) => async (c: Context<AppEnv>) => {
  const own =
    !(await limited(c, deps, 'ai-register')) &&
    (await takeRateLimit(deps.db, REGISTER_IP, clientIpSubject(c, deps, 'ai-register'))).ok;
  const room = own && (await takeRateLimit(deps.db, REGISTER_ALL, 'all')).ok;
  if (own && !room) await registerLimitAlert(deps);
  if (!room) {
    return fail(c, 'temporarily_unavailable', 'Too many registrations, try again later', 429);
  }
  const body = Registration.safeParse(await c.req.json().catch(() => null));
  if (!body.success) {
    return fail(c, 'invalid_client_metadata', 'redirect_uris is required');
  }
  // ОТКЛОНЕНИЕ: docs/deviations.md#О-237 — доступ могут попросить только Claude и ChatGPT.
  if (!body.data.redirect_uris.every(isAllowedRedirect)) {
    return fail(c, 'invalid_redirect_uri', 'Only Claude and ChatGPT can be connected');
  }
  const id = newSessionToken();
  const name = cleanName(body.data.client_name, aiVendorOf(body.data.redirect_uris[0]!));
  await saveAiClient(deps.db, { id, kind: 'dcr', name, redirectUris: body.data.redirect_uris });
  return c.json(
    {
      client_id: id,
      client_name: name,
      redirect_uris: body.data.redirect_uris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
    201,
  );
};

/**
 * Приложение по его номеру; у названного адресом описания куда вернуть код решают правила. В базу такое
 * приложение попадает только с `save` — когда человек нажал «Разрешить», а не от любой просьбы без входа.
 */
export async function findAiClient(
  deps: ApiDeps,
  id: string,
  redirectUri: string,
  save = false,
): Promise<{ name: string } | null> {
  if (id.length < 8 || id.length > 300) return null;
  if (isClaudeClientId(id) || isChatGptClientId(id)) {
    if (!clientIdMatchesRedirect(id, redirectUri)) return null;
    const name = aiVendorOf(redirectUri);
    if (save) {
      await saveAiClient(deps.db, {
        id,
        kind: 'cimd',
        name,
        redirectUris: [new URL(redirectUri).origin],
      });
    }
    return { name };
  }
  const client = await getAiClient(deps.db, id);
  return client && redirectMatches(client.redirectUris, redirectUri) ? client : null;
}

const Authorize = z.object({
  response_type: z.string(),
  client_id: z.string().max(300),
  redirect_uri: z.string().max(500),
  code_challenge: z.string(),
  code_challenge_method: z.string(),
  state: z.string().max(700).optional(),
  resource: z.string().max(300).optional(),
});

/** Адрес возврата в Claude или ChatGPT: с кодом или ошибкой, `state` и `iss` (RFC 9207). */
export function backUrl(
  deps: ApiDeps,
  redirectUri: string,
  state: string | undefined,
  params: Record<string, string>,
): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (state !== undefined) url.searchParams.set('state', state);
  url.searchParams.set('iss', siteOrigin(deps));
  return url.href;
}

/** Адрес сервера в просьбе: не назвали — наш; назвали другой — токен был бы не для нас. */
export const isOurResource = (deps: ApiDeps, resource: string | undefined) =>
  resource === undefined || resource.replace(/\/$/, '') === mcpResource(deps);

export const authorize = (deps: ApiDeps) => async (c: Context<AppEnv>) => {
  const page = (query: string) => c.redirect(`${siteOrigin(deps)}/ai-connect?${query}`, 302);
  const q = Authorize.safeParse(c.req.query());
  if (await limited(c, deps, 'ai-authorize')) return page('error=busy');
  // Приложение или адрес возврата не свои — возвращать некуда: ошибку показывает наша страница.
  if (!q.success || !(await findAiClient(deps, q.data.client_id, q.data.redirect_uri))) {
    return page('error=client');
  }
  const r = q.data;
  const back = (error: string) =>
    c.redirect(backUrl(deps, r.redirect_uri, r.state, { error }), 302);
  if (r.response_type !== 'code') return back('unsupported_response_type');
  if (r.code_challenge_method !== 'S256' || !PKCE_CHALLENGE.test(r.code_challenge)) {
    return back('invalid_request');
  }
  if (!isOurResource(deps, r.resource)) return back('invalid_target');
  const req = AiConnectRequest.parse({
    c: r.client_id,
    r: r.redirect_uri,
    h: r.code_challenge,
    ...(r.state === undefined ? {} : { s: r.state }),
  });
  return page(`req=${Buffer.from(JSON.stringify(req)).toString('base64url')}`);
};

const TokenForm = z.object({
  grant_type: z.string(),
  client_id: z.string().max(300).optional(),
  code: z.string().optional(),
  redirect_uri: z.string().max(500).optional(),
  code_verifier: z.string().optional(),
  refresh_token: z.string().optional(),
  resource: z.string().max(300).optional(),
});

export const token = (deps: ApiDeps) => async (c: Context<AppEnv>) => {
  c.header('cache-control', 'no-store');
  c.header('pragma', 'no-cache');
  const slow = () => fail(c, 'temporarily_unavailable', 'Too many requests', 429);
  if (!(await takeRateLimit(deps.db, TOKEN_IP, clientIpSubject(c, deps, 'ai-token'))).ok) {
    return slow();
  }
  const form = TokenForm.safeParse(
    Object.fromEntries(new URLSearchParams(await c.req.text().catch(() => ''))),
  );
  if (!form.success) return fail(c, 'invalid_request', 'Bad request');
  const f = form.data;
  const key = f.code ?? f.refresh_token;
  if (key && !(await takeRateLimit(deps.db, TOKEN_KEY, hashSessionToken(key))).ok) return slow();
  if (!isOurResource(deps, f.resource)) return fail(c, 'invalid_grant', 'Wrong resource');
  const access = newSessionToken();
  const refresh = newSessionToken();
  const pair = { accessHash: hashSessionToken(access), refreshHash: hashSessionToken(refresh) };
  const resource = f.resource === undefined ? null : mcpResource(deps);

  let ok: boolean;
  if (f.grant_type === 'authorization_code') {
    if (!f.client_id || !f.code || !f.redirect_uri || !f.code_verifier) {
      return fail(c, 'invalid_request', 'Missing parameters');
    }
    const given =
      isSessionTokenShape(f.code) && PKCE_VERIFIER.test(f.code_verifier)
        ? await exchangeAiCode(deps.db, {
            hash: hashSessionToken(f.code),
            clientId: f.client_id,
            redirectUri: f.redirect_uri,
            challenge: createHash('sha256').update(f.code_verifier).digest('base64url'),
            resource,
            ...pair,
          })
        : null;
    ok = given !== null;
    if (given && given.orgId === null) await notifyAdminAi(deps, given);
  } else if (f.grant_type === 'refresh_token') {
    if (!f.client_id || !f.refresh_token) {
      return fail(c, 'invalid_request', 'Missing parameters');
    }
    ok =
      isSessionTokenShape(f.refresh_token) &&
      (await refreshAiToken(deps.db, {
        hash: hashSessionToken(f.refresh_token),
        clientId: f.client_id,
        resource,
        ...pair,
      }));
  } else {
    return fail(c, 'unsupported_grant_type', 'Unsupported grant type');
  }
  if (!ok) return fail(c, 'invalid_grant', 'The code or token is not valid');
  return c.json({
    access_token: access,
    token_type: 'Bearer',
    expires_in: AI_ACCESS_MINUTES * 60,
    refresh_token: refresh,
  });
};
