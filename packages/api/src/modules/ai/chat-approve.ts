import { aiConnectionHost, type AiCaller } from '@buhuchet/db';
import { AiProposalAccept } from '@buhuchet/shared';
import { hkdfSync } from 'node:crypto';
import {
  createRequestStateCodec,
  inputRequired,
  inputResponse,
  type InputRequiredResult,
  type ServerContext,
} from '@modelcontextprotocol/server';
import type { ApiDeps } from '../../deps';
import { proposalKindOf as kindOf } from './proposal-kinds';
import {
  acceptProposal,
  inCallerContext,
  lineRefusal,
  proposalView,
  rejectProposal,
} from './proposals';
import { textsOf } from './run-tool';

/*
 * Одобрение предложения окном в чате (версия 224, П1; этап 0 — проба на стенде): сервер отвечает на вызов
 * инструмента «нужен ответ человека», программа Claude показывает строки с галочками и присылает нажатие. Ответ
 * приходит от программы, а не от модели, и пишется тем же `acceptProposal`, что «Принять» на сайте: права,
 * доступы, версии и предел дня проверяются заново. Слово «окей» сюда не попадает.
 */

/** Проба: только задачи и только вне рабочего сайта. ОТКЛОНЕНИЕ: docs/deviations.md#И4-1 */
const PROBE_KINDS: ReadonlySet<string> = new Set(['tasks']);
/** Больше строк или длиннее текст в окне не прочитать — такое принимают на сайте. */
const LINES_MAX = 20;
const LABEL_MAX = 300;
/** Claude ждёт ответа около полутора минут; запас — на медленную сеть. */
const TTL_SECONDS = 600;
/** Программы, где окно показывают человеку; у Claude Code ответить может и сама программа. */
const CHAT_HOSTS: ReadonlySet<string> = new Set(['claude.ai', 'claude.com', 'chatgpt.com']);

const FIELD = 'lines';
const ASK = 'approve';
const CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities';

/** Что показано человеку: принять можно только это. */
interface ChatState {
  id: string;
  lines: string[];
}

interface ToolReply {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

const reply = (text: string, failed = false): ToolReply => ({
  content: [{ type: 'text', text }],
  isError: failed,
});

/** Программа умеет показать форму: сказано в самом запросе (протокол 2026-07-28). */
function canShowForm(ctx: ServerContext): boolean {
  const caps = (ctx.mcpReq.envelope as Record<string, unknown> | undefined)?.[CAPABILITIES] as
    { elicitation?: { form?: unknown; url?: unknown } } | undefined;
  const e = caps?.elicitation;
  return !!e && (!!e.form || !e.url);
}

export function chatApproval(deps: ApiDeps, caller: AiCaller) {
  const on = deps.config.APP_ENV !== 'production' && !caller.isPlatformAdmin;
  const codec = createRequestStateCodec<ChatState>({
    key: new Uint8Array(
      hkdfSync('sha256', deps.config.CRON_SECRET, 'buhuchet:ai-chat', 'approve', 32),
    ),
    ttlSeconds: TTL_SECONDS,
    // Ответ действует только у того же человека и того же подключения.
    bind: () => `${caller.userId}\0${caller.connectionId}`,
  });

  return {
    verify: codec.verify,

    /** Окно с кнопкой к новому предложению; `null` — показать негде или нельзя, остаётся ссылка на сайт. */
    async ask(id: string, ctx: ServerContext): Promise<InputRequiredResult | null> {
      if (!on || !canShowForm(ctx)) return null;
      const host = await inCallerContext(deps, caller, (tx) =>
        aiConnectionHost(tx, caller.connectionId),
      );
      if (!host || !CHAT_HOSTS.has(host)) return null;
      const p = await proposalView(deps, caller, kindOf, id);
      const plain = p.lines.every((l) => l.state === 'wait' && !l.why && !l.need);
      if (!PROBE_KINDS.has(p.kind) || p.steps || p.stop || p.limit || !plain) return null;
      const options = p.lines.map((l) => ({
        const: l.id,
        title: l.cells.join(' · ').replace(/\s+/g, ' ').trim(),
      }));
      if (options.length > LINES_MAX || options.some((o) => o.title.length > LABEL_MAX)) {
        return null;
      }
      const t = await textsOf(deps);
      const lines = options.map((o) => o.const);
      return inputRequired({
        inputRequests: {
          [ASK]: inputRequired.elicit({
            message: t('ai.chat.ask', { что: p.title, n: lines.length }),
            requestedSchema: {
              type: 'object',
              properties: {
                [FIELD]: {
                  type: 'array',
                  title: t('ai.chat.lines'),
                  items: { anyOf: options },
                  default: lines,
                },
              },
              required: [FIELD],
            },
          }),
        },
        requestState: await codec.mint({ id, lines }, ctx),
      });
    },

    /** Ответ на окно; `null` — это обычный вызов инструмента. */
    async answer(ctx: ServerContext): Promise<ToolReply | null> {
      const state = ctx.mcpReq.requestState<ChatState>();
      if (state === undefined) return null;
      const t = await textsOf(deps);
      const link = `${new URL(deps.config.APP_BASE_URL).origin}/app?ai=${state.id}`;
      const waits = () => reply(t('ai.chat.waits', { адрес: link }));
      if (!on) return waits();
      const given = inputResponse(ctx.mcpReq.inputResponses, ASK);
      if (given.kind !== 'elicit' || given.action === 'cancel') return waits();
      try {
        if (given.action === 'decline') {
          await rejectProposal(deps, caller, kindOf, state.id, 'chat');
          return reply(t('ai.chat.rejected'));
        }
        const picked = AiProposalAccept.safeParse({ lines: given.content?.[FIELD] });
        const lines = picked.success
          ? picked.data.lines.filter((x) => state.lines.includes(x))
          : [];
        if (!lines.length) return waits();
        const { written, why } = await acceptProposal(
          deps,
          caller,
          kindOf,
          state.id,
          lines,
          'chat',
        );
        const text = written
          ? t('ai.chat.written', { n: written, из: state.lines.length, адрес: link })
          : t('ai.prop.log.nothing');
        return reply([text, why].filter(Boolean).join('\n'), !written);
      } catch (err) {
        return reply((await lineRefusal(err, t)).why, true);
      }
    },
  };
}
