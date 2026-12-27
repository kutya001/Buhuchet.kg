import {
  adminInOrg,
  adminLeadById,
  adminNoteRequest,
  adminRequestCard,
  adminRequestOrg,
  adminSayRequest,
  setLeadAdminNote,
  setLeadStatus,
  type AiProposalLineRow,
  type RequestCardRow,
  type Tx,
} from '@buhuchet/db';
import {
  LEAD_ADMIN_NOTE_MAX,
  leadStatusChange,
  RecordChangedError,
  RecordNotFoundError,
  REQUEST_LIMITS,
  requestOpen,
  type LeadStatus,
} from '@buhuchet/domain';
import { z } from 'zod';
import { apiFail } from '../../../errors';
import { notifyAuthor } from '../../requests/common';
import { inCallerContext, propose, type AiKindContext, type AiProposalKind } from '../proposals';
import { AiRefusal, defineAiTool } from '../tool';
import { aiText } from './propose-common';
import { idArg, visible } from './admin-common';

/*
 * Предложения администратора по запросам пользователей и заявкам (П12; прототип `AIA_ROW.rq`, `AIA_ROW.lead`).
 * Пишут те же функции, что карточка запроса и окно заявки. Отказ заявителю и откат статуса — только на экране:
 * там нужна причина, и она уходит заявителю.
 */

/* ───────────── Запросы пользователей ───────────── */

/** Сообщений в переписке: новое сообщение автора после предложения — ответ мог устареть. */
const messages = (row: RequestCardRow) => row.feed.filter((m) => m.kind !== 'st').length;

async function inRequestOrg<T>(
  tx: Tx,
  id: string,
  fn: (orgId: string) => Promise<T>,
): Promise<T | null> {
  const org = await adminRequestOrg(tx, id);
  return org && adminInOrg(tx, org.orgId, () => fn(org.orgId));
}

const requestCheck =
  (canWrite: (row: RequestCardRow, line: AiProposalLineRow) => string | null) =>
  async ({ tx, t }: AiKindContext, lines: readonly AiProposalLineRow[]) => {
    const out: { why: string | null; changed?: boolean }[] = [];
    for (const line of lines) {
      const row = await inRequestOrg(tx, line.entityId!, () =>
        adminRequestCard(tx, line.entityId!),
      );
      if (!row) out.push({ why: t('ai.prop.adm.no_request') });
      else {
        const key = canWrite(row, line);
        out.push({ why: key && t(key), changed: key === 'ai.prop.adm.new_messages' });
      }
    }
    return out;
  };

const requestHead = (row: { no: number; topic: string }) => `№ ${row.no}, ${row.topic}`;

export const replyKind: AiProposalKind = {
  code: 'reply',
  who: 'admin',
  section: 'reqs',
  bell: 'req',
  // Ответ уходит в другую организацию и в Telegram: без нажатия человека — никогда, как сообщение клиенту.
  always: true,
  head: ['ai.prop.adm.col.request', 'ai.prop.adm.col.reply'],
  check: requestCheck((row, line) =>
    messages(row) !== line.before?.n
      ? 'ai.prop.adm.new_messages'
      : requestOpen(row.status)
        ? null
        : 'ai.prop.adm.closed',
  ),
  async apply({ deps, tx }, line) {
    const id = line.entityId!;
    const text = line.after.text as string;
    const queued = await inRequestOrg(tx, id, async () => {
      const row = await adminRequestCard(tx, id, { lock: true });
      if (!row) throw new RecordNotFoundError('request', id);
      if (messages(row) !== line.before?.n)
        throw new RecordChangedError('request', id, row.version);
      if (!requestOpen(row.status)) apiFail(409, 'request_state', 'Запрос уже закрыт');
      const n = await adminSayRequest(tx, row, 'msg', text);
      return notifyAuthor(deps, tx, row, 'ans', text, n);
    });
    if (!queued) throw new RecordNotFoundError('request', id);
    return { resultId: id, queued };
  },
  open: (l) => ({ k: 'req', id: l.entityId! }),
};

export const requestNoteKind: AiProposalKind = {
  code: 'request_note',
  who: 'admin',
  section: 'reqs',
  bell: 'req',
  head: ['ai.prop.adm.col.request', 'ai.prop.adm.col.note'],
  check: requestCheck(() => null),
  async apply({ tx }, line) {
    const id = line.entityId!;
    const done = await inRequestOrg(tx, id, async () => {
      const row = await adminRequestCard(tx, id, { lock: true });
      if (row) await adminNoteRequest(tx, row, line.after.text as string);
      return !!row;
    });
    if (!done) throw new RecordNotFoundError('request', id);
    return { resultId: id };
  },
  open: (l) => ({ k: 'req', id: l.entityId! }),
};

const requestTool = (o: {
  kind: AiProposalKind;
  name: string;
  title: string;
  description: string;
  heading: string;
  /** Закрытый запрос: заметку написать можно, ответ — нет. */
  openOnly: boolean;
}) =>
  defineAiTool({
    name: o.name,
    who: 'admin',
    section: 'reqs',
    write: true,
    title: o.title,
    description: o.description,
    input: z.strictObject({
      id: idArg('Код запроса из admin_requests'),
      text: aiText(REQUEST_LIMITS.text).min(1).describe('Готовый текст'),
    }),
    describe: (a, t) => t('ai.args.id', { код: a.id }),
    async run({ id, text }, ctx) {
      const { deps, caller, t } = ctx;
      const row = await inCallerContext(deps, caller, (tx) =>
        inRequestOrg(tx, id, () => adminRequestCard(tx, id)),
      );
      if (!row) throw new AiRefusal(t('ai.prop.adm.no_request'));
      if (o.openOnly && !requestOpen(row.status)) throw new AiRefusal(t('ai.prop.adm.closed'));
      return propose(ctx, o.kind, {
        title: t(o.heading, { номер: row.no }),
        lines: [
          {
            entity: 'request',
            entityId: id,
            cells: [requestHead(row), text],
            before: { n: messages(row) },
            after: { text },
          },
        ],
      });
    },
  });

export const proposeReplyTool = requestTool({
  kind: replyKind,
  name: 'admin_propose_reply',
  title: 'ai.tool.admin_propose_reply',
  description:
    'Предложить ответ автору запроса. Сначала прочитай запрос через admin_request. Ответ увидит автор: пиши вежливо, по-русски, только то, что известно точно. Администратор примет текст сам; новый запрос при этом станет «В работе».',
  heading: 'ai.prop.adm.title.reply',
  openOnly: true,
});

export const proposeRequestNoteTool = requestTool({
  kind: requestNoteKind,
  name: 'admin_propose_request_note',
  title: 'ai.tool.admin_propose_request_note',
  description:
    'Предложить заметку к запросу пользователя. Заметку видят только администраторы платформы, автор её не увидит.',
  heading: 'ai.prop.adm.title.request_note',
  openOnly: false,
});

/* ───────────── Заявки с сайта ───────────── */

const leadHead = (l: { firm: string | null; name: string }) =>
  [l.firm, l.name].filter(Boolean).join(', ');

export const leadNoteKind: AiProposalKind = {
  code: 'lead_note',
  who: 'admin',
  section: 'leads',
  bell: 'other',
  // Текст заявки пишет посторонний без входа: и при «Делать сразу» решает человек.
  always: true,
  head: ['ai.prop.adm.col.lead', 'ai.prop.adm.col.note'],
  async check({ tx, t }, lines) {
    return Promise.all(
      lines.map(async (l) => {
        const lead = await adminLeadById(tx, l.entityId!);
        if (!lead) return { why: t('ai.prop.adm.no_lead') };
        return (lead.adminNote ?? '') === l.before?.note
          ? { why: null }
          : { why: t('ai.prop.adm.note_changed'), changed: true };
      }),
    );
  },
  async apply({ deps, tx }, line) {
    const id = line.entityId!;
    const lead = await adminLeadById(tx, id);
    if (!lead) throw new RecordNotFoundError('lead', id);
    const note = line.after.note as string;
    const saved = await setLeadAdminNote(tx, {
      id,
      version: lead.version,
      note,
      now: deps.clock.now(),
    });
    if (saved === null) throw new RecordChangedError('lead', id, lead.version);
    return { resultId: id };
  },
  open: (l) => ({ k: 'lead', id: l.entityId! }),
};

/** Шаг вперёд, который можно сделать без экрана: без причины, без организации и без документов. */
function leadStep(
  lead: NonNullable<Awaited<ReturnType<typeof adminLeadById>>>,
  to: LeadStatus,
): boolean {
  const change = leadStatusChange(
    { status: lead.status, statusBefore: lead.statusBefore, hasOrg: !!lead.createdOrgId },
    to,
  );
  if (!change || change === 'locked' || change.kind !== 'step') return false;
  // «Подключена» у заявки с документами — только «Одобрить» на экране.
  return !(to === 'connected' && lead.legalForm && !lead.createdOrgId);
}

export const leadStatusKind: AiProposalKind = {
  code: 'lead_status',
  who: 'admin',
  section: 'leads',
  bell: 'other',
  always: true,
  head: ['ai.prop.adm.col.lead', 'ai.prop.adm.col.field', 'ai.prop.col.was', 'ai.prop.col.to'],
  diff: true,
  async check({ tx, t }, lines) {
    return Promise.all(
      lines.map(async (l) => {
        const lead = await adminLeadById(tx, l.entityId!);
        if (!lead) return { why: t('ai.prop.adm.no_lead') };
        if (lead.status !== l.before?.status) {
          const now = t(`status.lead.${lead.status}`);
          return { why: t('ai.prop.changed_now', { сейчас: now }), changed: true };
        }
        return { why: leadStep(lead, l.after.status as LeadStatus) ? null : t('ai.prop.adm.step') };
      }),
    );
  },
  async apply({ deps, tx }, line) {
    const id = line.entityId!;
    const lead = await adminLeadById(tx, id);
    if (!lead) throw new RecordNotFoundError('lead', id);
    const saved = await setLeadStatus(tx, {
      id,
      version: lead.version,
      to: line.after.status as LeadStatus,
      before: null,
      now: deps.clock.now(),
    });
    if (saved === null) throw new RecordChangedError('lead', id, lead.version);
    return { resultId: id };
  },
  open: (l) => ({ k: 'lead', id: l.entityId! }),
};

export const proposeLeadNoteTool = defineAiTool({
  name: 'admin_propose_lead_note',
  who: 'admin',
  section: 'leads',
  write: true,
  title: 'ai.tool.admin_propose_lead_note',
  description:
    'Предложить заметку администратора к заявке с сайта. Заметка одна: новый текст заменит прежний, поэтому нужное из прежней перенеси (её показывает admin_lead).',
  input: z.strictObject({
    id: idArg('Код заявки из admin_leads'),
    note: aiText(LEAD_ADMIN_NOTE_MAX).min(1).describe('Текст заметки целиком'),
  }),
  describe: (a, t) => t('ai.args.id', { код: a.id }),
  async run({ id, note }, ctx) {
    const { deps, caller, t } = ctx;
    const lead = await inCallerContext(deps, caller, (tx) => adminLeadById(tx, id));
    if (!lead) throw new AiRefusal(t('ai.prop.adm.no_lead'));
    const was = lead.adminNote ?? '';
    if (was === note) throw new AiRefusal(t('ai.prop.adm.same'));
    return propose(ctx, leadNoteKind, {
      title: t('ai.prop.adm.title.lead_note', { заявка: lead.firm || lead.name }),
      ...(was && { note: t('ai.prop.adm.note_was', { текст: visible(ctx)(was) }) }),
      lines: [
        {
          entity: 'lead',
          entityId: id,
          cells: [leadHead(lead), note],
          before: { note: was },
          after: { note },
        },
      ],
    });
  },
});

export const proposeLeadStatusTool = defineAiTool({
  name: 'admin_propose_lead_status',
  who: 'admin',
  section: 'leads',
  write: true,
  title: 'ai.tool.admin_propose_lead_status',
  description:
    'Предложить следующий статус заявки с сайта: новую — «В работе», из работы — «Подключена». Отказ, откат и одобрение заявки с документами администратор делает сам на экране.',
  input: z.strictObject({
    id: idArg('Код заявки из admin_leads'),
    status: z
      .enum(['in_progress', 'connected'])
      .describe('in_progress — в работе, connected — подключена'),
  }),
  describe: (a, t) =>
    `${t('ai.args.id', { код: a.id })}. ${t('ai.args.status', { статус: t(`status.lead.${a.status}`) })}`,
  async run({ id, status }, ctx) {
    const { deps, caller, t } = ctx;
    const lead = await inCallerContext(deps, caller, (tx) => adminLeadById(tx, id));
    if (!lead) throw new AiRefusal(t('ai.prop.adm.no_lead'));
    if (lead.status === status) throw new AiRefusal(t('ai.prop.adm.same'));
    if (!leadStep(lead, status)) throw new AiRefusal(t('ai.prop.adm.step'));
    return propose(ctx, leadStatusKind, {
      title: t('ai.prop.adm.title.lead_status', { заявка: lead.firm || lead.name }),
      lines: [
        {
          entity: 'lead',
          entityId: id,
          cells: [
            leadHead(lead),
            t('leads.col.status'),
            t(`status.lead.${lead.status}`),
            t(`status.lead.${status}`),
          ],
          before: { status: lead.status },
          after: { status },
        },
      ],
    });
  },
});
