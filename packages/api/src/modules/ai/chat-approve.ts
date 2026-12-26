import { aiConnectionHost, queryTimedOut, takeRateLimit, type AiCaller } from '@buhuchet/db';
import { AI_RATE_PER_MINUTE } from '@buhuchet/domain';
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
import { AI_CALLS, AI_REFUSAL_LOG, callerName, logAi, textsOf } from './run-tool';
import type { AiTool } from './tool';

/*
 * Одобрение предложения окном в чате (версия 224, П1; этап 0 — проба на стенде): сервер отвечает на вызов
 * инструмента «нужен ответ человека», программа Claude показывает строки с галочками и присылает нажатие. Ответ
 * приходит от программы, а не от модели, и пишется тем же `acceptProposal`, что «Принять» на сайте: права,
 * доступы, версии и предел дня проверяются заново. Слово «окей» сюда не попадает.
 */

/** Среды пробы: на рабочем сайте её нет. */
const PROBE_ENVS: ReadonlySet<string> = new Set(['local', 'test', 'staging']);
/** Проба: только задачи. ОТКЛОНЕНИЕ: docs/deviations.md#И4-1 */
const PROBE_KINDS: ReadonlySet<string> = new Set(['tasks']);
/** Больше строк или длиннее текст в окне не прочитать — такое принимают на сайте. */
const LINES_MAX = 20;
const LABEL_MAX = 300;
const MESSAGE_MAX = 1000;
/** Claude ждёт ответа около полутора минут; запас — на медленную сеть. */
const TTL_SECONDS = 600;
/**
 * Узел, куда вернулся вход: подключения на свой компьютер (Claude Code) окна не получают — ответить может и сама
 * программа. Кто нажал, сервер доказать не может: важное этим окном не открывать без проверки на стенде.
 */
const CHAT_HOSTS: ReadonlySet<string> = new Set(['claude.ai', 'claude.com', 'chatgpt.com']);
const CLAUDE_CODE = /claude[-_ ]?code/i;

const FIELD = 'lines';
const ASK = 'approve';
const CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities';
const CLIENT = 'io.modelcontextprotocol/clientInfo';

/** Что показано человеку: принять можно только это. */
interface ChatState {
  id: string;
  tool: string;
  lines: string[];
}

interface ToolReply {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

/** Ответ на решение человека; `log` — отказ, о котором в журнале ИИ ещё нет строки. */
interface Decision {
  text: string;
  failed?: boolean;
  log?: boolean;
}

/** Программа умеет показать форму: сказано в самом запросе (протокол 2026-07-28). */
function canShowForm(ctx: ServerContext): boolean {
  const envelope = ctx.mcpReq.envelope as
    | {
        [CAPABILITIES]?: { elicitation?: { form?: unknown; url?: unknown } };
        [CLIENT]?: { name?: unknown };
      }
    | undefined;
  const name = envelope?.[CLIENT]?.name;
  if (typeof name === 'string' && CLAUDE_CODE.test(name)) return false;
  const e = envelope?.[CAPABILITIES]?.elicitation;
  return !!e && (!!e.form || !e.url);
}

/** Текст строки — данные: без невидимых знаков и разделителя столбцов, иначе строку прочтут неверно. */
const clean = (s: string) =>
  s
    .replace(/[\p{C}\s]+/gu, ' ')
    .replaceAll('·', ',')
    .trim();

export function chatApproval(deps: ApiDeps, caller: AiCaller) {
  const on = PROBE_ENVS.has(deps.config.APP_ENV) && !caller.isPlatformAdmin;
  const codec = createRequestStateCodec<ChatState>({
    key: new Uint8Array(
      hkdfSync('sha256', deps.config.CRON_SECRET, 'buhuchet:ai-chat', 'approve', 32),
    ),
    ttlSeconds: TTL_SECONDS,
    // Ответ действует только у того же человека и того же подключения.
    bind: () => `${caller.userId}\0${caller.connectionId}`,
  });

  /** Сбой не уходит в чат текстом ошибки: он пишется в журнал сервера. */
  async function report(err: unknown, tool: AiTool) {
    if (queryTimedOut(err)) return;
    deps.logger.error({ err, tool: tool.name }, 'ошибка окна одобрения ИИ');
    await deps.errors?.capture(err, { method: 'AI', path: tool.name, requestId: '' });
  }

  async function windowOf(id: string, ctx: ServerContext, tool: AiTool) {
    if (!on || !canShowForm(ctx)) return null;
    const host = await inCallerContext(deps, caller, (tx) =>
      aiConnectionHost(tx, caller.connectionId),
    );
    if (!host || !CHAT_HOSTS.has(host)) return null;
    const p = await proposalView(deps, caller, kindOf, id);
    const plain = p.lines.every((l) => l.state === 'wait' && !l.why && !l.need);
    if (!PROBE_KINDS.has(p.kind) || p.steps || p.stop || p.limit || p.hints.length || !plain) {
      return null;
    }
    const options = p.lines.map((l) => ({
      const: l.id,
      title: l.cells.map((c, i) => (i ? `${p.head[i] ?? ''}: ${clean(c)}` : clean(c))).join(' · '),
    }));
    const t = await textsOf(deps);
    // «Не вошло: …» человек видит до одобрения.
    const message = [
      t('ai.chat.ask', { что: clean(p.title), n: options.length }),
      clean(p.note ?? ''),
    ]
      .filter(Boolean)
      .join(' ');
    if (
      options.length > LINES_MAX ||
      message.length > MESSAGE_MAX ||
      options.some((o) => o.title.length > LABEL_MAX)
    ) {
      return null;
    }
    const lines = options.map((o) => o.const);
    return inputRequired({
      inputRequests: {
        [ASK]: inputRequired.elicit({
          message,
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
      requestState: await codec.mint({ id, tool: tool.name, lines }, ctx),
    });
  }

  async function decide(state: ChatState, ctx: ServerContext, tool: AiTool): Promise<Decision> {
    const t = await textsOf(deps);
    if (!(await takeRateLimit(deps.db, AI_CALLS, caller.userId)).ok) {
      const { ok } = await takeRateLimit(deps.db, AI_REFUSAL_LOG, caller.userId);
      return { text: t('ai.stop.rate', { n: AI_RATE_PER_MINUTE }), failed: true, log: ok };
    }
    const link = `${new URL(deps.config.APP_BASE_URL).origin}/app?ai=${state.id}`;
    const waits = async (): Promise<Decision> => {
      const p = await proposalView(deps, caller, kindOf, state.id);
      return { text: p.state === 'wait' ? t('ai.chat.waits', { адрес: link }) : t('ai.prop.over') };
    };
    const given = inputResponse(ctx.mcpReq.inputResponses, ASK);
    if (!on || state.tool !== tool.name || given.kind !== 'elicit' || given.action === 'cancel') {
      return waits();
    }
    if (given.action === 'decline') {
      const done = await rejectProposal(deps, caller, kindOf, state.id, 'chat');
      return { text: t(done ? 'ai.chat.rejected' : 'ai.prop.over') };
    }
    const picked = AiProposalAccept.safeParse({ lines: given.content?.[FIELD] });
    const lines = picked.success ? picked.data.lines.filter((x) => state.lines.includes(x)) : [];
    if (!lines.length) return waits();
    const done = await acceptProposal(deps, caller, kindOf, state.id, lines, 'chat');
    const left = done.left.length ? t('ai.prop.fast_left', { что: done.left.join('; ') }) : null;
    if (!done.written) {
      const text = [t('ai.prop.log.nothing'), left ?? done.why, link].filter(Boolean).join('\n');
      return { text, failed: true, log: true };
    }
    const { note } = await proposalView(deps, caller, kindOf, state.id);
    const written = t('ai.chat.written', {
      n: done.written,
      из: state.lines.length,
      адрес: link,
    });
    return { text: [written, left, done.why, note].filter(Boolean).join('\n') };
  }

  return {
    verify: codec.verify,

    /** Окно с кнопкой к новому предложению; `null` — показать негде или нельзя, остаётся ссылка на сайт. */
    async ask(id: string, ctx: ServerContext, tool: AiTool): Promise<InputRequiredResult | null> {
      try {
        return await windowOf(id, ctx, tool);
      } catch (err) {
        // Предложение уже есть: ошибка вместо ссылки заставила бы модель создать его второй раз.
        await report(err, tool);
        return null;
      }
    },

    /** Ответ на окно; `null` — это обычный вызов инструмента. */
    async answer(ctx: ServerContext, tool: AiTool): Promise<ToolReply | null> {
      const state = ctx.mcpReq.requestState<ChatState>();
      if (state === undefined) return null;
      const t = await textsOf(deps);
      let out: Decision;
      try {
        try {
          out = await decide(state, ctx, tool);
        } catch (err) {
          out = { text: (await lineRefusal(err, t)).why, failed: true, log: true };
        }
        if (out.log) {
          await logAi(deps, caller, {
            userName: callerName(caller),
            connectionId: caller.connectionId,
            aiName: caller.aiName,
            section: tool.section,
            tool: tool.name,
            title: t(tool.title),
            args: t('ai.chat.log'),
            result: 'refused',
            answer: { t: out.text },
            open: { k: 'prop', id: state.id },
          });
        }
      } catch (err) {
        await report(err, tool);
        out = { text: t('ai.err.failed'), failed: true };
      }
      return { content: [{ type: 'text', text: out.text }], isError: out.failed ?? false };
    },
  };
}
