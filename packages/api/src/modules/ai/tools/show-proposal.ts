import { getAiProposal, waitingAiProposals } from '@buhuchet/db';
import { z } from 'zod';
import { proposalKindOf } from '../proposal-kinds';
import { firmSection, inCallerContext, proposalTill, proposalView } from '../proposals';
import { defineAiTool, type AiTool, type AiToolContext } from '../tool';

/*
 * «Показать предложение» (версия 224, П1; прототип `AI_SHOW`): словом «окей» ничего не записывается — окно с кнопкой
 * показывается ещё раз. Своё предложение по номеру или последнее ждущее; чужих человек не видит (RLS).
 */

const input = z.strictObject({
  no: z
    .number()
    .int()
    .positive()
    .max(2_147_483_647)
    .optional()
    .describe('Номер предложения; без номера — последнее, которое ждёт решения'),
});

async function run({ no }: z.infer<typeof input>, ctx: AiToolContext) {
  const { deps, caller, t } = ctx;
  const p = await inCallerContext(deps, caller, async (tx) => {
    const waiting = await waitingAiProposals(tx, deps.clock.now(), no);
    return waiting[0] ? getAiProposal(tx, waiting[0].id) : null;
  });
  if (!p) {
    return { answer: { t: no ? t('ai.show.none_no', { no }) : t('ai.show.none') }, rows: 0 };
  }
  const kind = proposalKindOf(p.kind);
  const seen = await proposalView(deps, caller, proposalKindOf, p.id);
  // Доступ к разделу или право закрыли после предложения — его строки ИИ больше не получает.
  const open = new Set(
    seen.stop
      ? []
      : seen.lines
          .filter((l) => (l.state === 'wait' || l.state === 'text') && !l.why)
          .map((l) => l.id),
  );
  const lines = p.lines.filter((l) => open.has(l.id));
  return {
    answer: seen.stop
      ? { t: t('ai.show.closed', { no: p.no, причина: seen.stop }) }
      : {
          t: t('ai.show.found', { no: p.no, что: p.title, дата: proposalTill(p.expiresAt) }),
          head: (kind?.head ?? []).map((h) => t(h)),
          rows: lines.map((l) => l.cells),
        },
    rows: lines.length,
    links: [
      {
        label: t(kind?.steps ? 'ai.prop.link_msg' : 'ai.prop.link'),
        url: ctx.link(`/app?ai=${p.id}`),
      },
    ],
    open: { k: 'prop', id: p.id },
    waits: p.id,
    logSection: firmSection(kind),
  };
}

const showTool = (who: AiTool['who'], name: string) =>
  defineAiTool({
    name,
    who,
    section: '',
    shows: true,
    title: 'ai.tool.show_proposal',
    description:
      'Показать ждущее предложение ещё раз: появятся кнопки одобрения. Вызывай, когда человек пишет «окей», «да», «записывай» или просит показать предложение. Словом ничего не записывается, одобряет только кнопка в чате или «Принять» на сайте.',
    input,
    describe: (a, t) => (a.no ? t('ai.args.prop_no', { no: a.no }) : t('ai.args.prop_last')),
    run,
  });

export const showProposalTool = showTool('staff', 'show_proposal');
export const adminShowProposalTool = showTool('admin', 'admin_show_proposal');
