import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { hashSessionToken, isSessionTokenShape } from '@buhuchet/adapters/tokens';
import { aiCallerByToken, takeRateLimit, type AiCaller, type RateLimit } from '@buhuchet/db';
import type { Context } from 'hono';
import type { z } from 'zod';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiError } from '../../errors';
import { subscriptionToday } from '../../subscription-access';
import type { AppFetch } from './dispatch';
import { chatApproval } from './chat-approve';
import { isTestStand, mcpResource, resourceMetadataUrl, serverTitle, siteOrigin } from './oauth';
import { registerAiPrompts } from './prompts';
import { runAiTool, textsOf } from './run-tool';
import { AI_TOOLS } from './tools';

/*
 * Адрес подключения ИИ `/api/mcp` (доработки 25.12.2026, «Для разработки»): MCP поверх HTTP без состояния —
 * сеансов MCP нет, каждый запрос сам несёт токен, поэтому работает и на Vercel, и на VPS. Протокол ведёт
 * официальная библиотека: и новую версию (2026-07-28), и прежнюю (2025-11-25), которой пока говорят многие.
 * Токен проверяется на каждый запрос заново: снятое право, блокировка и выключатель действуют сразу.
 */

/**
 * Всех обращений человека, вместе со списком инструментов и началом разговора; сами запросы данных — 30 в
 * минуту (`run-tool.ts`).
 */
const HTTP: RateLimit = { kind: 'ai_http', max: 120, windowSeconds: 60 };

/** Описание условий для Claude — то же, а проверяет их `runAiTool`: неверный запрос тоже идёт в журнал. */
const openInput = (input: z.ZodObject) => ({
  '~standard': { ...input['~standard'], validate: (value: unknown) => ({ value }) },
});

const rpcError = (code: number, message: string) => ({
  jsonrpc: '2.0',
  id: null,
  error: { code, message },
});

/** Больше Claude не пришлёт: суммы из файла — до 50 строк. */
const MCP_BODY_MAX = 512 * 1024;
const AI_ORIGINS = new Set(['https://claude.ai', 'https://claude.com', 'https://chatgpt.com']);

/**
 * Подписка на изменения списков: ответ — поток, который не кончается. На Vercel он держал функцию все 300 с и
 * обрывался вместе с ней (docs/decisions.md п. О-112), а сообщать нам нечего: набор инструментов постоянный.
 */
const LISTEN = 'subscriptions/listen';

const BEARER = /^Bearer ([A-Za-z0-9_-]{1,200})$/i;

export function mcpHandler(deps: ApiDeps, fetchApp: AppFetch) {
  const handler = createMcpHandler(
    async (ctx) => {
      const caller = ctx.authInfo?.extra?.caller as AiCaller;
      const t = await textsOf(deps);
      const chat = chatApproval(deps, caller);
      const server = new McpServer(
        { name: 'buhuchet', title: serverTitle(deps), version: deps.config.APP_VERSION },
        {
          instructions: [
            isTestStand(deps) ? t('ai.mcp.test') : '',
            t(caller.isPlatformAdmin ? 'ai.mcp.about_admin' : 'ai.mcp.about'),
            t('ai.mcp.approve'),
          ]
            .filter(Boolean)
            .join(' '),
          // Об изменении списков не сообщаем: иначе Claude держит открытым поток ожидания (LISTEN ниже).
          capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
          // Состояние окна одобрения: подпись, срок, тот же человек и подключение (версия 224, П1).
          requestState: { verify: chat.verify },
        },
      );
      for (const tool of AI_TOOLS) {
        if (caller.isPlatformAdmin !== (tool.who === 'admin')) continue;
        server.registerTool(
          tool.name,
          {
            title: t(tool.title),
            description: tool.description,
            inputSchema: openInput(tool.input),
            annotations: {
              readOnlyHint: !(tool.write || tool.act || tool.shows),
              destructiveHint: false,
              openWorldHint: false,
            },
          },
          async (args: Record<string, unknown>, ctx) => {
            const answered = await chat.answer(ctx, tool);
            if (answered) return answered;
            const { text, failed, waits } = await runAiTool(deps, fetchApp, caller, tool, args);
            const asked = waits ? await chat.ask(waits, ctx, tool) : null;
            if (asked && 'window' in asked) return asked.window;
            const full = asked
              ? `${text}\n\n${t('ai.chat.no_window', { почему: asked.why })}`
              : text;
            return { content: [{ type: 'text' as const, text: full }], isError: failed };
          },
        );
      }
      registerAiPrompts(server, caller, t);
      return server;
    },
    {
      legacy: 'stateless',
      responseMode: 'json',
      maxRequestBodySize: MCP_BODY_MAX,
      onerror: (err) => deps.logger.warn({ err }, 'MCP: запрос не разобран'),
    },
  );

  return async (c: Context<AppEnv>) => {
    const origin = c.req.header('origin');
    if (origin && !AI_ORIGINS.has(origin) && origin !== siteOrigin(deps)) {
      return c.json(apiError('origin_mismatch', 'Запрос с другого сайта отклонён'), 403);
    }
    const token = BEARER.exec(c.req.header('authorization') ?? '')?.[1];
    const caller =
      token && isSessionTokenShape(token)
        ? await aiCallerByToken(deps.db, hashSessionToken(token), {
            resource: mcpResource(deps),
            today: subscriptionToday(deps),
          })
        : null;
    if (!token || !caller) {
      c.header(
        'www-authenticate',
        `Bearer resource_metadata="${resourceMetadataUrl(deps)}"${token ? ', error="invalid_token"' : ''}`,
      );
      return c.json(apiError('unauthorized', 'Подключите ИИ заново'), 401);
    }
    if (!(await takeRateLimit(deps.db, HTTP, caller.userId)).ok) {
      return c.json(apiError('too_many', 'Слишком много запросов: подождите минуту'), 429);
    }
    let parsedBody: unknown;
    if (c.req.method === 'POST') {
      const raw = await c.req.text();
      if (raw.length > MCP_BODY_MAX) return c.json(rpcError(-32600, 'Request is too large'), 413);
      try {
        parsedBody = JSON.parse(raw);
      } catch {
        return c.json(rpcError(-32700, 'Parse error'), 400);
      }
      // Пачкой запросов обошёлся бы предел одновременной работы; в новых версиях протокола пачек нет.
      if (Array.isArray(parsedBody)) {
        return c.json(rpcError(-32600, 'Batch requests are not supported'), 400);
      }
      const ask = parsedBody as { method?: unknown; id?: unknown } | null;
      if (ask?.method === LISTEN) {
        const id = typeof ask.id === 'string' || typeof ask.id === 'number' ? ask.id : null;
        return c.json({ ...rpcError(-32601, 'Method not found'), id });
      }
    }
    return handler.fetch(c.req.raw, {
      ...(parsedBody === undefined ? {} : { parsedBody }),
      authInfo: { token: '', clientId: caller.connectionId, scopes: [], extra: { caller } },
    });
  };
}
