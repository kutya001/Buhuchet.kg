import { createHash, randomBytes } from 'node:crypto';
import { expect, type APIRequestContext } from '@playwright/test';
import { setPolicy } from './dash';

// Claude играет сам тест: доступ получает методом страницы «Разрешить» (саму страницу проверяет
// ai-connect.spec.ts), дальше запросы идут по токену в `/api/mcp`.

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';

/** Владелец открыл себе действия «Что ИИ может менять»: у новой организации выключены все. */
export async function openAiActs(api: APIRequestContext, origin: string, acts: readonly string[]) {
  const roles = (await (await api.get('/api/roles?size=all', { maxRetries: 2 })).json()) as {
    items: { id: string; isOwner: boolean }[];
  };
  const owner = roles.items.find((r) => r.isOwner)!.id;
  await setPolicy(api, origin, { aiActs: Object.fromEntries(acts.map((a) => [a, [owner]])) });
}

/** Ответ сервера программе с окном: готовый текст или просьба показать окно. */
interface ChatAnswer {
  resultType?: string;
  isError?: boolean;
  content?: { text: string }[];
  requestState?: string;
  inputRequests?: {
    approve: {
      params: {
        message: string;
        requestedSchema: {
          properties: { lines: { items: { anyOf: { const: string; title: string }[] } } };
        };
      };
    };
  };
}

/** Подключённый Claude вошедшего в `api`: вопрос инструменту — текст ответа. */
export async function connectClaude(
  api: APIRequestContext,
  outside: APIRequestContext,
  origin: string,
) {
  const meta = (await (
    await outside.get('/.well-known/oauth-protected-resource/api/mcp', { maxRetries: 2 })
  ).json()) as { resource: string };
  const registered = await outside.post('/api/oauth/register', {
    data: { client_name: 'Claude', redirect_uris: [CLAUDE], token_endpoint_auth_method: 'none' },
  });
  expect(registered.status(), await registered.text()).toBe(201);
  const { client_id: clientId } = (await registered.json()) as { client_id: string };
  const verifier = randomBytes(32).toString('base64url');
  const asked = await outside.get(
    `/api/oauth/authorize?${new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: CLAUDE,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      resource: meta.resource,
      state: 'e2e',
    }).toString()}`,
    { maxRedirects: 0 },
  );
  const to = asked.headers()['location'] ?? '';
  const req = new URL(to, origin).searchParams.get('req');
  expect(req, `authorize ${asked.status()} ${to}`).toBeTruthy();
  const allowed = await api.post('/api/ai/consent', {
    headers: { origin },
    data: { req, allow: true },
  });
  expect(allowed.status(), await allowed.text()).toBe(200);
  const { redirect } = (await allowed.json()) as { redirect: string };
  const exchanged = await outside.post('/api/oauth/token', {
    form: {
      grant_type: 'authorization_code',
      client_id: clientId,
      redirect_uri: CLAUDE,
      resource: meta.resource,
      code: new URL(redirect).searchParams.get('code')!,
      code_verifier: verifier,
    },
  });
  expect(exchanged.status(), await exchanged.text()).toBe(200);
  const { access_token: token } = (await exchanged.json()) as { access_token: string };
  const send = (method: string, params: object) =>
    outside.post('/api/mcp', {
      headers: {
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`,
      },
      data: { jsonrpc: '2.0', id: 1, method, params },
    });
  /** Вызов инструмента программой, которая умеет показать окно одобрения (протокол 2026-07-28). */
  const modern = async (name: string, args: object, more: object = {}) => {
    const version = '2026-07-28';
    const res = await outside.post('/api/mcp', {
      headers: {
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`,
        'mcp-protocol-version': version,
        'mcp-method': 'tools/call',
        'mcp-name': name,
      },
      data: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name,
          arguments: args,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': version,
            // Так называет себя обычный чат claude.ai (docs/typical-mistakes.md № 182).
            'io.modelcontextprotocol/clientInfo': { name: 'claude-code', version: '1' },
            'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } },
          },
          ...more,
        },
      },
    });
    const raw = await res.text();
    expect(res.status(), raw).toBe(200);
    return { raw, result: (JSON.parse(raw) as { result: ChatAnswer }).result };
  };
  return {
    send,
    /** Окно одобрения в чате: что в нём написано и ответ человека с отмеченными строками. */
    async window(name: string, args: object) {
      const { raw, result } = await modern(name, args);
      expect(result.resultType, raw).toBe('input_required');
      const { message, requestedSchema } = result.inputRequests!.approve.params;
      return {
        message,
        lines: requestedSchema.properties.lines.items.anyOf,
        async approve(lines: string[]) {
          const answer = await modern(name, args, {
            requestState: result.requestState,
            inputResponses: { approve: { action: 'accept', content: { lines } } },
          });
          expect(answer.result.isError, answer.raw).toBeFalsy();
          return answer.result.content![0]!.text;
        },
      };
    },
    /** Текст ответа инструмента; `refused` — ждём отказ с причиной. */
    async ask(name: string, args: object, refused = false) {
      const res = await send('tools/call', { name, arguments: args });
      const raw = await res.text();
      expect(raw).toContain(`"isError":${refused}`);
      const body = JSON.parse(/^data: (.+)$/m.exec(raw)?.[1] ?? raw) as {
        result: { content: { text: string }[] };
      };
      return body.result.content[0]!.text;
    },
  };
}
