import {
  aiConnectionHost,
  aiPlatformSettings,
  getOrgPolicy,
  queryTimedOut,
  takeRateLimit,
  type AiCaller,
} from '@buhuchet/db';
import { AI_RATE_PER_MINUTE, formatDateRu } from '@buhuchet/domain';
import { AiProposalAccept, type AiProposal } from '@buhuchet/shared';
import { hkdfSync } from 'node:crypto';
import {
  createRequestStateCodec,
  inputRequired,
  inputResponse,
  type InputRequiredResult,
  type ServerContext,
} from '@modelcontextprotocol/server';
import type { ApiDeps } from '../../deps';
import { isTestStand, serverTitle, siteOrigin } from './oauth';
import { proposalKindOf as kindOf } from './proposal-kinds';
import {
  acceptProposal,
  contextOf,
  inCallerContext,
  lineRefusal,
  proposalView,
  rejectProposal,
  requireProposal,
} from './proposals';
import { AI_CALLS, AI_REFUSAL_LOG, callerName, logAi, textsOf } from './run-tool';
import type { AiTool, Tr } from './tool';

/*
 * Одобрение предложения окном в чате (версия 224, П1; прототип `modules/ai-approve.js`): сервер отвечает на вызов
 * инструмента «нужен ответ человека», программа Claude показывает строки с галочками и присылает нажатие. Ответ
 * приходит от программы, а не от модели, и пишется тем же `acceptProposal`, что «Принять» на сайте: права,
 * доступы, версии и предел дня проверяются заново. Слово «окей» сюда не попадает.
 */

/** Больше строк или длиннее текст в окне не прочитать — такое принимают на сайте (прототип `AIW_ROWS`, `AIW_TEXT`). */
const LINES_MAX = 20;
const TEXT_MAX = 1500;
const LABEL_MAX = 300;
/** Заголовок, число строк, подсказки и что не вошло — без текста самих строк. */
const NOTES_MAX = 1000;
/** Claude ждёт ответа около полутора минут; запас — на медленную сеть. */
const TTL_SECONDS = 600;
/**
 * Узел, куда вернулся вход: подключения на свой компьютер окна не получают — ответить может и сама программа.
 * Кто нажал, сервер доказать не может. ОТКЛОНЕНИЕ: docs/deviations.md#И4-1
 */
const CHAT_HOSTS: ReadonlySet<string> = new Set(['claude.ai', 'claude.com', 'chatgpt.com']);
/**
 * Так называют себя и Claude Code, и обычные чаты claude.ai: отказывать по имени нельзя — кнопка пропадёт у всех.
 * Имя закрывает только виды с `siteFromCode` (рассылка).
 */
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
  /** Число получателей рассылки: сменилось до нажатия — окно показывают заново (П6). */
  seal?: string;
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
  /** Пока окно было открыто, показанное изменилось: спросить ещё раз. */
  window?: InputRequiredResult;
}

/**
 * Что программа сказала о себе в самом запросе. Прежний протокол (2025-11-25, голосовой режим Claude) не говорит
 * ничего — `modern: false`, окна там нет. Имя проверить нельзя: это подсказка и строка журнала, а не право.
 */
function programOf(ctx: ServerContext) {
  const envelope = ctx.mcpReq.envelope as
    | {
        [CAPABILITIES]?: { elicitation?: { form?: unknown; url?: unknown } };
        [CLIENT]?: { name?: unknown; version?: unknown };
      }
    | undefined;
  const said = (v: unknown) => (typeof v === 'string' ? v.slice(0, 80) : null);
  const e = envelope?.[CAPABILITIES]?.elicitation;
  return {
    modern: !!envelope,
    name: said(envelope?.[CLIENT]?.name),
    version: said(envelope?.[CLIENT]?.version),
    form: !!e && (!!e.form || !e.url),
  };
}

/** Текст строки — данные: без невидимых знаков и наших разделителей, иначе строку прочтут неверно. */
const clean = (s: string) =>
  s
    .replace(/[\p{C}\s]+/gu, ' ')
    .replaceAll('·', ',')
    .replaceAll('→', '-')
    .trim();

/** Свой текст окна: абзацы остаются, внутри строки — та же чистка, что у ячеек. */
const cleanText = (s: string) =>
  s
    .split(/\r?\n/)
    .map((x) => x.replace(/[\p{C}\s]+/gu, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** «ОсОО «Ак», Телефон: было → стало · Причина: …»; у нового — ячейки с названиями столбцов. */
export function chatLineText(
  p: Pick<AiProposal, 'head' | 'diff'>,
  given: readonly string[],
): string {
  const cells = given.map(clean);
  const named = (from: number) =>
    cells.slice(from).map((c, i) => `${p.head[from + i] ?? ''}: ${c}`);
  return (
    p.diff
      ? [`${cells.slice(0, 2).join(', ')}: ${cells[2]} → ${cells[3]}`, ...named(4)]
      : [cells[0], ...named(1)]
  ).join(' · ');
}

/** Окно вместо ответа инструмента или почему его нет; `null` — сказать нечего (сбой). */
type Asked = { window: InputRequiredResult } | { why: string } | null;

export function chatApproval(deps: ApiDeps, caller: AiCaller) {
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

  const linkOf = (id: string) => `${siteOrigin(deps)}/app?ai=${id}`;

  /** Узел подключения и переключатель «Одобрять изменения прямо в чате» — на сейчас. */
  const settings = () =>
    inCallerContext(deps, caller, async (tx) => ({
      host: await aiConnectionHost(tx, caller.connectionId),
      on: caller.orgId
        ? ((await getOrgPolicy(tx, caller.orgId))?.aiChat ?? false)
        : (await aiPlatformSettings(tx)).chat,
    }));

  /** Почему этот вид одобряют на сайте: и до показа окна, и когда на него ответили. */
  function siteOnly(code: string, on: boolean, t: Tr, ctx: ServerContext): string | null {
    const kind = kindOf(code);
    if (kind?.site) return t(kind.site);
    if (kind?.siteFromCode && CLAUDE_CODE.test(programOf(ctx).name ?? '')) {
      return t(kind.siteFromCode);
    }
    if (on) return null;
    return t(caller.isPlatformAdmin ? 'ai.chat.site.off_admin' : 'ai.chat.site.off');
  }

  /** Своё окно вида: текст целиком и печать — на сейчас; `null` — окно обычное, строками. */
  const ownText = async (id: string) => {
    const t = await textsOf(deps);
    return inCallerContext(deps, caller, async (tx) => {
      const { p, kind } = await requireProposal(tx, id, kindOf);
      const line = p.lines.find((l) => l.state === 'wait');
      return line && kind.chatText ? kind.chatText(contextOf(deps, tx, caller, t), line) : null;
    });
  };

  /** `again` — окно показывают второй раз: пока человек думал, показанное изменилось. */
  async function windowOf(
    id: string,
    ctx: ServerContext,
    tool: AiTool,
    again = false,
  ): Promise<Asked> {
    const t = await textsOf(deps);
    const { host, on } = await settings();
    const p = await proposalView(deps, caller, kindOf, id, undefined, { chat: true });
    if (p.state !== 'wait' && p.state !== 'text') return { why: t('ai.prop.over') };
    if (p.stop) return { why: p.stop };
    const site = siteOnly(p.kind, on, t, ctx);
    if (site) return { why: site };
    const program = programOf(ctx);
    if (!program.form || !host || !CHAT_HOSTS.has(host)) {
      // Без этой строки не узнать, что прислала программа человека (проба 27.12.2026).
      deps.logger.info({ tool: tool.name, host, program }, 'окно одобрения ИИ: программа не умеет');
      return { why: t('ai.chat.site.program') };
    }
    const waiting = p.lines.filter((l) => l.state === 'wait');
    if (waiting.length > LINES_MAX) return { why: t('ai.chat.site.many', { n: LINES_MAX }) };
    if (p.limit && !p.limit.left) return { why: t('ai.prop.limit_out', { max: p.limit.max }) };
    const shown = waiting.filter((l) => !l.why && !l.need);
    const forms = waiting.filter((l) => l.need);
    const stale = waiting.filter((l) => l.why);
    if (!shown.length) {
      const why = forms[0]?.need?.text ?? stale[0]?.why ?? '';
      return { why: t('ai.chat.site.lines', { что: why }) };
    }
    const own = await ownText(id);
    const texts = own ? [cleanText(own.text)] : shown.map((l) => chatLineText(p, l.cells));
    // Одну длинную строку (ответ на запрос, новость) показывает сам текст окна: у галочки — только название.
    const long = !!own || texts.some((x) => x.length > LABEL_MAX);
    const notes = [
      t(isTestStand(deps) ? 'ai.chat.head_test' : 'ai.chat.head', {
        сервер: serverTitle(deps),
        что: t(`ai.chat.do.${p.kind}`),
      }),
      again ? t('ai.chat.changed') : '',
      own
        ? t('ai.chat.ask_one', { что: clean(p.title) })
        : t('ai.chat.ask', { что: clean(p.title), n: shown.length }),
      // «Не вошло: …» человек видит до одобрения.
      clean(p.note),
      ...p.hints.map(clean),
      p.limit ? t('ai.prop.limit_left', p.limit) : '',
      forms.length ? t('ai.chat.forms', { n: forms.length }) : '',
      stale.length
        ? t('ai.prop.fast_left', {
            что: stale.map((l) => `${clean(l.cells[0] ?? '')} — ${l.why}`).join('; '),
          })
        : '',
    ].filter(Boolean);
    if (
      texts.join('').length > TEXT_MAX ||
      notes.join('').length > NOTES_MAX ||
      (long && shown.length > 1)
    ) {
      return { why: t('ai.chat.site.long') };
    }
    const lines = shown.map((l) => l.id);
    const window = inputRequired({
      inputRequests: {
        [ASK]: inputRequired.elicit({
          message: [...notes, ...(own ? [''] : []), ...(long ? texts : [])].join('\n'),
          requestedSchema: {
            type: 'object',
            properties: {
              [FIELD]: {
                type: 'array',
                title: t('ai.chat.lines'),
                items: {
                  anyOf: shown.map((l, i) => ({
                    const: l.id,
                    title: long ? clean(l.cells[0] ?? '').slice(0, LABEL_MAX) : texts[i]!,
                  })),
                },
                default: lines,
              },
            },
            required: [FIELD],
          },
        }),
      },
      requestState: await codec.mint(
        { id, tool: tool.name, lines, ...(own?.seal === undefined ? {} : { seal: own.seal }) },
        ctx,
      ),
    });
    return { window };
  }

  async function decide(state: ChatState, ctx: ServerContext, tool: AiTool): Promise<Decision> {
    const t = await textsOf(deps);
    if (!(await takeRateLimit(deps.db, AI_CALLS, caller.userId)).ok) {
      const { ok } = await takeRateLimit(deps.db, AI_REFUSAL_LOG, caller.userId);
      return { text: t('ai.stop.rate', { n: AI_RATE_PER_MINUTE }), failed: true, log: ok };
    }
    const link = linkOf(state.id);
    const nothing = (why: string | null): Decision => ({
      text: [t('ai.prop.log.nothing'), why, link].filter(Boolean).join('\n'),
      failed: true,
      log: true,
    });
    const view = () => proposalView(deps, caller, kindOf, state.id);
    const waits = async (): Promise<Decision> => {
      const p = await view();
      return {
        text:
          p.state === 'wait'
            ? t('ai.chat.waits', { no: p.no, дата: formatDateRu(p.till), адрес: link })
            : t('ai.prop.over'),
      };
    };
    const given = inputResponse(ctx.mcpReq.inputResponses, ASK);
    if (state.tool !== tool.name || given.kind !== 'elicit' || given.action === 'cancel') {
      return waits();
    }
    const chat = { shown: state.lines };
    const reject = async (): Promise<Decision> => {
      if (!(await rejectProposal(deps, caller, kindOf, state.id, chat))) {
        return { text: t('ai.prop.over') };
      }
      const p = await view();
      if (p.state !== 'wait') return { text: t('ai.chat.rejected', { no: p.no }) };
      const left = p.lines.filter((l) => l.state === 'wait').length;
      return { text: t('ai.chat.rejected_part', { no: p.no, n: left, адрес: link }) };
    };
    if (given.action === 'decline') return reject();
    const raw: unknown = given.content?.[FIELD];
    // «Одобрить» со всеми снятыми галочками — отказ (прототип `aiWinYes`); непонятный ответ ничего не решает.
    if (Array.isArray(raw) && !raw.length) return reject();
    const picked = AiProposalAccept.safeParse({ lines: raw });
    const lines = picked.success ? picked.data.lines.filter((x) => state.lines.includes(x)) : [];
    if (!lines.length) return waits();
    // Пока окно было открыто, владелец мог выключить одобрение в чате.
    const site = siteOnly((await view()).kind, (await settings()).on, t, ctx);
    if (site) return nothing(site);
    if (state.seal !== undefined && (await ownText(state.id))?.seal !== state.seal) {
      const again = await windowOf(state.id, ctx, tool, true);
      if (again && 'window' in again) return { text: '', window: again.window };
      return nothing(again?.why ?? null);
    }
    const done = await acceptProposal(deps, caller, kindOf, state.id, lines, {
      ...chat,
      ...(state.seal === undefined ? {} : { seal: state.seal }),
    });
    const left = done.left.length ? t('ai.prop.fast_left', { что: done.left.join('; ') }) : null;
    if (!done.written) return nothing(left ?? done.why);
    const after = await view();
    const forms = after.lines.filter((l) => l.state === 'wait' && l.need).length;
    const written = t('ai.chat.written', { n: done.written, из: state.lines.length, адрес: link });
    return {
      text: [written, left, done.why, forms ? t('ai.chat.forms', { n: forms }) : '', after.note]
        .filter(Boolean)
        .join('\n'),
    };
  }

  return {
    verify: codec.verify,

    /** Окно с кнопкой к предложению; иначе — почему решают на сайте, ссылка туда уже в ответе. */
    async ask(id: string, ctx: ServerContext, tool: AiTool): Promise<Asked> {
      try {
        return await windowOf(id, ctx, tool);
      } catch (err) {
        // Предложение уже есть: ошибка вместо ссылки заставила бы модель создать его второй раз.
        await report(err, tool);
        return null;
      }
    },

    /** Ответ на окно; `null` — это обычный вызов инструмента. */
    async answer(
      ctx: ServerContext,
      tool: AiTool,
    ): Promise<ToolReply | InputRequiredResult | null> {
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
        if (out.window) return out.window;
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
