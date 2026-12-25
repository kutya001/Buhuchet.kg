import type { AiProposalLineInput } from '@buhuchet/db';
import { AI_MESSAGE_CLIENTS_MAX, AI_MESSAGE_MAX } from '@buhuchet/shared';
import { z } from 'zod';
import { scopeSqlOf } from '../../contractors/common';
import { messageKind } from '../proposal-message';
import { inCallerContext, propose } from '../proposals';
import { defineAiTool } from '../tool';
import { contractorsOf, innArg } from './propose-common';

/** «Сообщение клиенту» (П11; прототип `aiTools.msg`): тексты клиентам — в окно в два шага. */
export const proposeMessageTool = defineAiTool({
  name: 'propose_client_message',
  who: 'staff',
  section: 'msg',
  write: true,
  title: 'ai.tool.propose_client_message',
  description:
    'Подготовить сообщение клиенту или нескольким клиентам, каждому — свой текст. Клиенту ничего не уходит: сотрудник сначала принимает текст, потом отдельно отправляет его в Telegram. Пиши вежливо, по делу, без разметки; суммы и сроки бери только из ответов платформы.',
  input: z.strictObject({
    messages: z
      .array(
        z.strictObject({
          inn: innArg,
          text: z
            .string()
            .trim()
            .min(1)
            .max(AI_MESSAGE_MAX)
            .refine((s) => !s.includes('\u0000'))
            .describe('Текст сообщения, до 1000 знаков'),
        }),
      )
      .min(1)
      .max(AI_MESSAGE_CLIENTS_MAX),
  }),
  describe: (a, t) => t('ai.args.clients', { n: a.messages.length }),
  async run({ messages }, ctx) {
    const { deps, caller, t } = ctx;
    const draft = await inCallerContext(deps, caller, async (tx) => {
      const cpOf = await contractorsOf(
        tx,
        messages.map((m) => m.inn),
        scopeSqlOf(caller.access!.subject),
        t,
      );
      const lines: AiProposalLineInput[] = [];
      const skipped: string[] = [];
      const taken = new Set<string>();
      for (const m of messages) {
        const cp = cpOf(m.inn);
        if (typeof cp === 'string') skipped.push(cp);
        else if (taken.has(cp.id)) skipped.push(t('ai.prop.skip.client_twice', { кто: cp.name }));
        else {
          taken.add(cp.id);
          lines.push({
            entity: 'contractor',
            entityId: cp.id,
            cells: [cp.name, m.text],
            after: { text: m.text, inn: cp.inn },
          });
        }
      }
      return { lines, skipped };
    });
    return propose(ctx, messageKind, {
      title:
        draft.lines.length === 1
          ? draft.lines[0]!.cells[0]!
          : t('ai.prop.title.messages', { n: draft.lines.length }),
      ...draft,
    });
  },
});
