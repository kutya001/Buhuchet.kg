import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import { hashSessionToken, newSessionToken } from '@buhuchet/adapters/tokens';
import {
  aiPlatformSettings,
  getOrgPolicy,
  issueAiCode,
  listAiConnections,
  takeRateLimit,
  withOrgContext,
  type RateLimit,
} from '@buhuchet/db';
import {
  AI_ACTIONS,
  aiActionStop,
  aiStop,
  aiVendorOf,
  isLoopbackRedirect,
  PKCE_CHALLENGE,
  redirectHost,
  type AiAction,
  type Feature,
} from '@buhuchet/domain';
import {
  AiConnectParam,
  AiConnectRequest,
  AiConsent,
  AiConsentAnswer,
  AiConsentRequest,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import { z } from 'zod';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { asSessionUser } from '../../middleware/access';
import { error } from '../org/profile';
import { backUrl, findAiClient, isTestStand, mcpResource } from './oauth';
import { logAi, textsOf } from './run-tool';
import { AI_STOP_KEYS } from './tool';

/*
 * Окно «Разрешить Claude (ChatGPT) доступ?» (доработки 25.12.2026, П4; прототип v221 `aiConsentDlg`). Просьба
 * приходит в адресе страницы и при ответе проверяется заново: приложение, адрес возврата, PKCE. Кому доступ —
 * только вошедшему, от его имени и в его организации.
 */

const tags = ['ai'];

/** Ответов человека: каждый «Отказать» — вечная строка журнала. */
const ANSWERS: RateLimit = { kind: 'ai_consent', max: 10, windowSeconds: 60 };

export const consentRoute = createRoute({
  method: 'get',
  path: '/ai/consent',
  tags,
  summary: 'Окно «Разрешить … доступ?»: кто просит и можно ли',
  request: { query: z.object({ req: AiConnectParam }) },
  responses: {
    200: { description: 'Окно', content: { 'application/json': { schema: AiConsent } } },
    400: { description: 'Просьба испорчена или не от Claude или ChatGPT', content: error },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Подписка организации закончилась', content: error },
  },
});

export const answerRoute = createRoute({
  method: 'post',
  path: '/ai/consent',
  tags,
  summary: '«Разрешить» или «Отказать»',
  request: {
    body: { required: true, content: { 'application/json': { schema: AiConsentRequest } } },
  },
  responses: {
    200: {
      description: 'Куда вернуть страницу',
      content: { 'application/json': { schema: AiConsentAnswer } },
    },
    400: { description: 'Просьба испорчена или не от Claude или ChatGPT', content: error },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Подключать ИИ нельзя: выключено или нет права', content: error },
    429: { description: 'Слишком много ответов за минуту', content: error },
    409: { description: 'Подключений уже предел', content: error },
  },
});

async function requestOf(deps: ApiDeps, param: string, save = false): Promise<AiConnectRequest> {
  let raw: unknown = null;
  try {
    raw = JSON.parse(Buffer.from(param, 'base64url').toString('utf8'));
  } catch {
    // Испорченный адрес — тот же ответ, что и чужое приложение.
  }
  const req = AiConnectRequest.safeParse(raw);
  if (
    !req.success ||
    !PKCE_CHALLENGE.test(req.data.h) ||
    !(await findAiClient(deps, req.data.c, req.data.r, save))
  ) {
    return apiFail(
      400,
      'ai_request',
      'Просьба о доступе не подошла: начните подключение заново в Claude или ChatGPT',
    );
  }
  return req.data;
}

/** Почему этому человеку подключать нельзя — ключ словаря, null — можно; и что владелец открыл его ИИ. */
async function stopKey(
  deps: ApiDeps,
  c: Context<AppEnv>,
  redirectUri: string,
): Promise<{ stop: string | null; acts: AiAction[] }> {
  const session = c.get('session')!;
  const access = c.get('access');
  const platform = await aiPlatformSettings(deps.db);
  if (!session.orgId || !access) {
    if (!session.isPlatformAdmin) return { stop: 'ai.stop.any', acts: [] };
    if (!platform.enabled) return { stop: AI_STOP_KEYS.platform_off, acts: [] };
    // Видит все организации: как в прототипе v222 — только Claude (docs/deviations.md п. О-242).
    return { stop: aiVendorOf(redirectUri) === 'Claude' ? null : 'ai.stop.admin_gpt', acts: [] };
  }
  const orgId = session.orgId;
  const policy = await withOrgContext(deps.db, { orgId, userId: session.userId }, (tx) =>
    getOrgPolicy(tx, orgId),
  );
  const stop = aiStop({
    platformOn: platform.enabled,
    // Закрытую подписку раньше остановил общий сторож: страница объясняет это владельцу сама.
    subClosed: false,
    orgOn: policy?.aiEnabled ?? false,
    subject: access.subject,
  });
  const state = {
    subject: access.subject,
    roleId: access.roleId,
    access: policy?.aiAccess ?? {},
    acts: policy?.aiActs ?? {},
    featureOn: (f: Feature) => policy?.features[f] ?? false,
  };
  return {
    stop: stop && AI_STOP_KEYS[stop],
    acts: AI_ACTIONS.filter((act) => !aiActionStop(state, act)),
  };
}

export const consentHandler =
  (deps: ApiDeps): RouteHandler<typeof consentRoute, AppEnv> =>
  async (c) => {
    const req = await requestOf(deps, c.req.valid('query').req);
    const session = c.get('session')!;
    const { stop, acts } = await stopKey(deps, c, req.r);
    const t = await textsOf(deps);
    return c.json(
      {
        person: c.get('access')?.fullName ?? session.login,
        orgName: session.orgId ? session.orgName : null,
        vendor: aiVendorOf(req.r),
        host: redirectHost(req.r),
        local: isLoopbackRedirect(req.r),
        stop: stop && t(stop),
        acts,
        test: isTestStand(deps),
      },
      200,
    );
  };

/** «Claude», «Claude, второй»: первое свободное имя среди действующих подключений человека. */
function freeName(base: string, taken: ReadonlySet<string>, t: (key: string) => string): string {
  const names = [base, ...[2, 3, 4, 5].map((n) => `${base}, ${t(`ai.conn.n${n}`)}`)];
  return names.find((n) => !taken.has(n)) ?? base;
}

export const answerHandler =
  (deps: ApiDeps): RouteHandler<typeof answerRoute, AppEnv> =>
  async (c) => {
    const body = c.req.valid('json');
    const session = c.get('session')!;
    if (!(await takeRateLimit(deps.db, ANSWERS, session.userId)).ok) {
      return apiFail(429, 'too_many', 'Слишком много попыток. Подождите минуту и повторите.');
    }
    const req = await requestOf(deps, body.req, body.allow);
    const t = await textsOf(deps);
    const base = isLoopbackRedirect(req.r) ? 'Claude Code' : aiVendorOf(req.r);
    if (!body.allow) {
      await logAi(deps, session, {
        userName: c.get('access')?.shortName ?? session.login,
        connectionId: null,
        aiName: base,
        title: t('ai.log.connect'),
        args: t('ai.log.denied'),
        result: 'refused',
        answer: { t: t('ai.log.no_access') },
      });
      return c.json({ redirect: backUrl(deps, req.r, req.s, { error: 'access_denied' }) }, 200);
    }
    const { stop } = await stopKey(deps, c, req.r);
    if (stop) return apiFail(403, 'ai_stop', t(stop));
    const code = newSessionToken();
    const issued = await asSessionUser(deps, session, async (tx) => {
      const live = await listAiConnections(tx, { userId: session.userId, live: true });
      return issueAiCode(tx, {
        hash: hashSessionToken(code),
        clientId: req.c,
        name: freeName(base, new Set(live.map((x) => x.name)), t),
        redirectUri: req.r,
        host: redirectHost(req.r),
        challenge: req.h,
        resource: mcpResource(deps),
        sessionHash: session.tokenHash,
      });
    });
    if (issued === 'too_many') {
      return apiFail(409, 'ai_too_many', 'Подключений уже пять: отключите лишнее в «Мой ИИ»');
    }
    if (issued !== 'ok') return apiFail(403, 'ai_stop', t('ai.stop.any'));
    return c.json({ redirect: backUrl(deps, req.r, req.s, { code }) }, 200);
  };
