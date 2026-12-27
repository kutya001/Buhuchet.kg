import { createHash, randomBytes } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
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
  /** Прежний протокол: так говорит программа, у которой вместо окна карточка с кнопками. */
  const old = async <T>(method: string, params: object): Promise<T> => {
    const res = await send(method, params);
    const raw = await res.text();
    expect(res.status(), raw).toBe(200);
    return (JSON.parse(/^data: (.+)$/m.exec(raw)?.[1] ?? raw) as { result: T }).result;
  };
  return {
    send,
    /**
     * Карточка одобрения: страница сервера в закрытой рамке, как в чате. Вместо Claude — небольшой посредник:
     * отдаёт карточке ответ инструмента и передаёт её вызовы серверу (спецификация MCP Apps). `reopen` — чат
     * открыли заново: та же карточка с тем же ответом.
     */
    async card(page: Page, name: string, args: object) {
      const { contents } = await old<{ contents: { text: string }[] }>('resources/read', {
        uri: 'ui://buhuchet/approve-1',
      });
      const result = await old<object>('tools/call', { name, arguments: args });
      const chat = 'https://chat.invalid/';
      await page.route(`${chat}**`, async (route) => {
        const asked = route.request();
        if (asked.method() === 'POST') {
          await route.fulfill({ json: await old('tools/call', asked.postDataJSON() as object) });
          return;
        }
        await route.fulfill({
          contentType: 'text/html',
          body: '<!DOCTYPE html><meta name="viewport" content="width=device-width"><iframe sandbox="allow-scripts" style="width:100%;height:600px"></iframe>',
        });
      });
      const reopen = async () => {
        await page.goto(chat);
        await page.evaluate(
          ({ html, result }) => {
            const frame = document.querySelector('iframe')!;
            const post = (m: object) =>
              frame.contentWindow!.postMessage({ jsonrpc: '2.0', ...m }, '*');
            const cardCall = async (body: unknown) =>
              (await (
                await fetch('/call', { method: 'POST', body: JSON.stringify(body) })
              ).json()) as object;
            window.addEventListener('message', (e: MessageEvent) => {
              if (e.source !== frame.contentWindow) return;
              const { id, method, params } = e.data as {
                id?: number;
                method: string;
                params: unknown;
              };
              if (method === 'ui/initialize') {
                post({ id, result: { hostCapabilities: { openLinks: {} } } });
              }
              if (method === 'ui/notifications/initialized') {
                post({ method: 'ui/notifications/tool-result', params: result });
              }
              if (method === 'tools/call') {
                cardCall(params).then(
                  (r) => post({ id, result: r }),
                  (err) => post({ id, error: { code: -32000, message: String(err) } }),
                );
              }
            });
            frame.srcdoc = html;
          },
          { html: contents[0]!.text, result },
        );
      };
      await reopen();
      return { frame: page.frameLocator('iframe'), reopen };
    },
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
