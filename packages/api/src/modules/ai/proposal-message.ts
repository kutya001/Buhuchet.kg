import {
  contractorTelegramRecipients,
  deliveredTextLinks,
  getContractor,
  insertContractorTelegramMessage,
  logContractorTelegramPay,
  messageTemplates,
  recentTextSends,
  refreshTextMessage,
  setAiLine,
  setAiProposal,
  unsentTextMessages,
  type AiCaller,
  type AiProposalLineRow,
  type AiProposalRecord,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  botMessageProblem,
  botTemplate,
  CP_TG_ASK_ACTION,
  type BotMessage,
} from '@buhuchet/domain';
import {
  AI_MESSAGES_PER_HOUR,
  type AiMessageTexts,
  type AiProposalMessage,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import { apiFail } from '../../errors';
import { scopeSqlOf } from '../contractors/common';
import { deliverClientMessages, type PreparedClientMessage } from '../telegram/client/pay';
import {
  aiProposalOver,
  freshCaller,
  inCallerContext,
  logDecision,
  proposalStop,
  requireProposal,
  type AiKindContext,
  type AiProposalKind,
} from './proposals';
import { textsOf } from './run-tool';

/*
 * «Сообщение клиенту» (доработки 25.12.2026, П11; прототип v221 `aiMsgDlg`, `aiMsgSend`): текст пишет ИИ, а
 * сотрудник сначала принимает его, потом отдельным нажатием отправляет. Два шага — в любом режиме. Сообщение
 * уходит всем подключённым Telegram клиента с кнопкой «Вопрос бухгалтеру»; второе «Отправить» не отправляет.
 */

type KindOf = (code: string) => AiProposalKind | undefined;

interface Client {
  id: string;
  name: string;
  inn: string;
  recipients: { linkId: string; chatId: number; name: string }[];
}

/** Клиент строки в области сотрудника и не в архиве; иначе null. */
async function clientOf(
  { tx, caller, today }: AiKindContext,
  line: AiProposalLineRow,
): Promise<Client | null> {
  const cp = await getContractor(tx, line.entityId!, {
    scope: scopeSqlOf(caller.access!.subject),
    today,
  });
  if (!cp || cp.serviceStatus === 'archived') return null;
  return {
    id: cp.id,
    name: cp.name,
    inn: cp.inn,
    recipients: await contractorTelegramRecipients(tx, cp.id),
  };
}

/** Почему клиенту сейчас не отправить (прототип `aiMsgWhy`); null — можно. */
async function whyNot(
  { tx, caller, t }: AiKindContext,
  client: Client | null,
  options: { lineId: string; lock?: boolean },
): Promise<string | null> {
  if (!client) return t('ai.prop.cp_gone');
  if (!caller.features.telegram || !caller.features.cppage) return t('ai.msg.tg_off');
  if (!client.recipients.length) return t('ai.msg.no_tg');
  if ((await recentTextSends(tx, client.id, options)) >= AI_MESSAGES_PER_HOUR) {
    return t('ai.msg.limit', { n: AI_MESSAGES_PER_HOUR });
  }
  return null;
}

/** Строка ещё ждёт: не отправлена, не скопирована и не снята. */
const waits = (l: Pick<AiProposalLineRow, 'state'>) => l.state === 'wait' || l.state === 'text';

export const messageKind: AiProposalKind = {
  code: 'message',
  site: 'ai.chat.site.message',
  who: 'staff',
  act: 'message',
  section: 'msg',
  bell: 'other',
  head: ['ai.col.cp', 'ai.prop.col.text'],
  steps: true,
  async check(ctx, lines) {
    const out: { why: string | null }[] = [];
    for (const l of lines) {
      out.push({
        why: waits(l) ? await whyNot(ctx, await clientOf(ctx, l), { lineId: l.id }) : null,
      });
    }
    return out;
  },
  apply: () => Promise.reject(new Error('сообщение клиенту отправляют отдельным шагом')),
};

const textOf = (l: AiProposalLineRow) => l.after.text as string;

/** Сообщение клиенту с кнопкой «Вопрос бухгалтеру» — как у остальных сообщений клиенту. */
async function clientMessage(
  { tx, caller, t }: AiKindContext,
  name: string,
  text: string,
): Promise<BotMessage & { button: string }> {
  const templates = await messageTemplates(tx);
  const button = botTemplate('tgBtnCpQ', templates.tgBtnCpQ);
  return {
    heading: t('ai.msg.heading'),
    sub: `${name} · ${caller.access!.shortName}`,
    text,
    buttons: [[{ text: button, action: CP_TG_ASK_ACTION, arg: 'ai' }]],
    button,
  };
}

/** Что увидит клиент и кому уйдёт — для обоих шагов окна. */
export async function proposalMessages(
  ctx: AiKindContext,
  p: AiProposalRecord,
): Promise<Map<string, AiProposalMessage>> {
  const out = new Map<string, AiProposalMessage>();
  for (const l of p.lines) {
    const client = await clientOf(ctx, l);
    const name = client?.name ?? l.cells[0]!;
    const m = await clientMessage(ctx, name, textOf(l));
    out.set(l.id, {
      contractorId: l.entityId!,
      name,
      inn: client?.inn ?? (l.after.inn as string),
      text: textOf(l),
      recipients: client?.recipients.map((r) => r.name) ?? [],
      heading: m.heading!,
      sub: m.sub!,
      button: m.button,
    });
  }
  return out;
}

const contextOf = (deps: ApiDeps, tx: Tx, caller: AiCaller, t: AiKindContext['t']) => ({
  deps,
  tx,
  caller,
  t,
  today: bishkekDate(deps.clock.now()),
});

/** Общее начало шага: предложение своё, это сообщение, выключатели и право сейчас открыты. */
async function gate(deps: ApiDeps, caller: AiCaller, kindOf: KindOf, id: string) {
  const t = await textsOf(deps);
  const { kind } = await inCallerContext(deps, caller, (tx) => requireProposal(tx, id, kindOf));
  if (!kind.steps) return apiFail(409, 'ai_proposal_steps', 'Это не сообщение клиенту');
  const stop = await proposalStop(deps, caller, kind, t);
  if (stop) return apiFail(403, 'ai_proposal_stop', stop);
  return { t, kind };
}

/** Писать больше некому — предложение закрыто. */
async function finish(tx: Tx, id: string, kindOf: KindOf, now: Date): Promise<void> {
  const { p } = await requireProposal(tx, id, kindOf);
  if (!aiProposalOver(p, now) && !p.lines.some(waits)) await setAiProposal(tx, id, 'done', now);
}

/** «Принять текст»: выбранные клиенты и правки сотрудника; отправка ждёт отдельного нажатия. */
export async function acceptTexts(
  deps: ApiDeps,
  caller: AiCaller,
  kindOf: KindOf,
  id: string,
  { lines }: AiMessageTexts,
): Promise<void> {
  const { t, kind } = await gate(deps, caller, kindOf, id);
  await inCallerContext(deps, caller, async (tx) => {
    const { p } = await requireProposal(tx, id, kindOf, { lock: true });
    const now = deps.clock.now();
    if (aiProposalOver(p, now)) return apiFail(409, 'ai_proposal_over', t('ai.prop.over'));
    const texts = new Map(lines.map((l) => [l.id, l.text]));
    const picked = p.lines.filter((l) => l.state !== 'sent' && texts.has(l.id));
    if (!picked.length) return apiFail(400, 'ai_proposal_lines', t('ai.msg.nobody'));
    for (const l of p.lines) {
      if (l.state === 'sent') continue;
      const text = texts.get(l.id);
      await setAiLine(
        tx,
        l,
        text === undefined ? { state: 'rejected', now } : { state: 'text', now, after: { text } },
      );
    }
    await setAiProposal(tx, id, 'text', now);
    await logDecision(tx, caller, p, kind, {
      title: t('ai.msg.log.title', { кто: p.title }),
      args: t('ai.msg.log.text'),
      result: 'accepted',
      rows: picked.length,
      answer: { t: picked.map((l) => `${l.cells[0]!}: ${texts.get(l.id)!}`).join('\n') },
      open: { k: 'prop', id },
    });
  });
}

/** «Скопировать текст»: клиента без Telegram сотрудник известит сам — строка закрыта. */
export async function copyText(
  deps: ApiDeps,
  caller: AiCaller,
  kindOf: KindOf,
  id: string,
  lineId: string,
): Promise<void> {
  await gate(deps, caller, kindOf, id);
  await inCallerContext(deps, caller, async (tx) => {
    const { p } = await requireProposal(tx, id, kindOf, { lock: true });
    const now = deps.clock.now();
    const line = p.lines.find((l) => l.id === lineId);
    if (aiProposalOver(p, now) || line?.state !== 'text') return;
    await setAiLine(tx, line, { state: 'copied', now });
    await finish(tx, id, kindOf, now);
  });
}

interface Prepared {
  p: AiProposalRecord;
  line: AiProposalLineRow;
  client: Client;
  messages: PreparedClientMessage[];
}

/**
 * «Отправить»: клиенты — по одному. Строка сначала отмечается отправленной и её сообщения записываются —
 * второе нажатие и другая вкладка её уже не возьмут, — потом сообщения уходят в Telegram. Не ушло никуда —
 * строка снова ждёт, и повтор отправит те же записи, а не новые. Сбой на одном клиенте остальных не задевает.
 */
export async function sendTexts(
  deps: ApiDeps,
  caller: AiCaller,
  kindOf: KindOf,
  id: string,
): Promise<{ sent: { contractorId: string; name: string }[]; why: string | null }> {
  const { t, kind } = await gate(deps, caller, kindOf, id);
  const first = await inCallerContext(deps, caller, (tx) => requireProposal(tx, id, kindOf));
  const ready = aiProposalOver(first.p, deps.clock.now())
    ? []
    : first.p.lines.filter((l) => l.state === 'text');
  if (!ready.length) return { sent: [], why: t('ai.msg.over') };
  const sent: { contractorId: string; name: string }[] = [];
  let failed: string | null = null;
  for (const { id: lineId } of ready) {
    // Право и выключатели — на сейчас: их могли снять, пока сообщение уходило предыдущему клиенту.
    const now = await freshCaller(deps, caller);
    const stop = await proposalStop(deps, now, kind, t);
    if (stop) {
      failed = stop;
      break;
    }
    const x = await takeLine(deps, now, kindOf, id, lineId, t);
    if (typeof x === 'string') {
      failed ??= x;
      continue;
    }
    if (await deliverLine(deps, now, kindOf, id, kind, x, t)) {
      sent.push({ contractorId: x.client.id, name: x.client.name });
    } else failed ??= t('ai.msg.failed');
  }
  return { sent, why: failed };
}

/** Взять строку в отправку: отметить и записать сообщения; строкой — почему сейчас нельзя. */
function takeLine(
  deps: ApiDeps,
  caller: AiCaller,
  kindOf: KindOf,
  id: string,
  lineId: string,
  t: AiKindContext['t'],
): Promise<Prepared | string> {
  return inCallerContext(deps, caller, async (tx) => {
    const { p } = await requireProposal(tx, id, kindOf, { lock: true });
    const now = deps.clock.now();
    const line = p.lines.find((l) => l.id === lineId);
    // Уже отправили из другой вкладки или предложение закрыли.
    if (aiProposalOver(p, now) || line?.state !== 'text') return t('ai.msg.over');
    const ctx = contextOf(deps, tx, caller, t);
    const client = await clientOf(ctx, line);
    const stop = await whyNot(ctx, client, { lineId, lock: true });
    if (stop || !client) return stop ?? t('ai.prop.cp_gone');
    const messages = await prepareText(ctx, line, client);
    await setAiLine(tx, line, { state: 'sent', now, resultId: client.id });
    return { p, line, client, messages };
  });
}

/** Отправить взятую строку и записать итог; false — не ушло никуда, строка снова ждёт. */
async function deliverLine(
  deps: ApiDeps,
  caller: AiCaller,
  kindOf: KindOf,
  id: string,
  kind: AiProposalKind,
  { p, line, client, messages }: Prepared,
  t: AiKindContext['t'],
): Promise<boolean> {
  const org = { orgId: caller.orgId!, userId: caller.userId };
  let delivered = 0;
  try {
    delivered = await deliverClientMessages(deps, org, messages);
  } catch (e) {
    deps.logger.error({ err: e, proposal: id }, 'Сообщение клиенту от ИИ: отправка сорвалась');
  }
  await inCallerContext(
    deps,
    caller,
    async (tx) => {
      const now = deps.clock.now();
      // Кому ушло на самом деле: и когда приняли не все чаты, и когда отправка сорвалась посередине.
      const links = await deliveredTextLinks(tx, line.id);
      const reached = client.recipients.filter((r) => links.includes(r.linkId));
      delivered = Math.max(delivered, reached.length);
      const { p: current } = await requireProposal(tx, id, kindOf, { lock: true });
      if (!delivered) {
        await setAiLine(tx, line, { state: 'text', now, note: t('ai.msg.failed') });
        // Пока шла отправка, остальные строки закрыли, а с ними и предложение: возвращаем его ждать.
        if (current.state === 'done') await setAiProposal(tx, id, 'text', now);
        return;
      }
      const text = textOf(line);
      await logContractorTelegramPay(tx, client.id, 'page_tg_pay', [
        {
          field: 'tgText',
          to: { recipients: delivered, text: text.replace(/\s+/g, ' ').slice(0, 200) },
        },
      ]);
      await logDecision(tx, caller, p, kind, {
        title: t('ai.msg.log.title', { кто: client.name }),
        args: t('ai.msg.log.send'),
        result: 'sent',
        rows: delivered,
        answer: {
          t: text,
          x: t('ai.msg.log.to', {
            кому: (reached.length ? reached : client.recipients).map((r) => r.name).join(', '),
          }),
        },
        open: { k: 'cp_hist', id: client.id },
      });
      await finish(tx, id, kindOf, now);
    },
    { via: true },
  );
  return delivered > 0;
}

/** Записи сообщений строки: не ушедшие с прошлого раза — с принятым сейчас текстом, остальным чатам — новые. */
async function prepareText(
  ctx: AiKindContext,
  line: AiProposalLineRow,
  client: Client,
): Promise<PreparedClientMessage[]> {
  const { button: _, ...message } = await clientMessage(ctx, client.name, textOf(line));
  const problem = botMessageProblem(message);
  if (problem) throw new Error(`Сообщение клиенту: ${problem}`);
  const again = await unsentTextMessages(ctx.tx, line.id);
  const live = new Set(client.recipients.map((r) => r.linkId));
  const out: PreparedClientMessage[] = [];
  for (const m of again) {
    // Telegram с тех пор отключили — в него не пишем.
    if (!live.has(m.linkId)) continue;
    await refreshTextMessage(ctx.tx, m.id, message);
    out.push({ id: m.id, chatId: m.chatId, message, contractor: client.name });
  }
  for (const r of client.recipients) {
    const id = await insertContractorTelegramMessage(ctx.tx, {
      contractorId: client.id,
      linkId: r.linkId,
      chatId: r.chatId,
      kind: 'text',
      aiLineId: line.id,
      payload: message,
    });
    if (id) out.push({ id, chatId: r.chatId, message, contractor: client.name });
  }
  return out;
}
