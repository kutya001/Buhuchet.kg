import {
  aiCastsSince,
  aiOrgName,
  setAiLine,
  setAiProposal,
  type AiCaller,
  type Tx,
} from '@buhuchet/db';
import type { ApiDeps } from '../../deps';
import { apiFail } from '../../errors';
import type { CastInput } from '../admin/telegram-cast';
import { bishkekDate } from '@buhuchet/domain';
import {
  aiDayStart,
  aiProposalOver,
  logDecision,
  proposalStop,
  requireProposal,
} from './proposals';
import { textsOf } from './run-tool';
import { buttonsOf, mailingCells, mailingKind, mailingOf } from './tools/admin-cast';

/**
 * «Добавить картинку в «Рассылке»» (версия 224, П6; прототип `TG_CAST.ai`): рассылку, которую подготовил ИИ, человек
 * отправляет с экрана. Предложение блокируется до отправки и закрывается вместе с ней: второй раз его не отправить.
 */
export async function takeCastProposal(
  deps: ApiDeps,
  tx: Tx,
  caller: AiCaller,
  id: string,
): Promise<{ done(sent: CastInput & { org: string | null }, count: number): Promise<void> }> {
  const t = await textsOf(deps);
  const kindOf = (code: string) => (code === mailingKind.code ? mailingKind : undefined);
  const { p } = await requireProposal(tx, id, kindOf, { lock: true });
  const line = p.lines.find((l) => l.state === 'wait');
  const now = deps.clock.now();
  if (!line || aiProposalOver(p, now)) return apiFail(409, 'ai_proposal_over', t('ai.prop.over'));
  const stop = await proposalStop(deps, caller, mailingKind, t, tx);
  if (stop) return apiFail(403, 'ai_proposal_stop', stop);
  // С экрана рассылку отправляет человек: предел её не останавливает, но в счёт она идёт, поэтому — та же очередь.
  await aiCastsSince(tx, aiDayStart(bishkekDate(now)), { lock: true });
  return {
    async done(sent, count) {
      const was = mailingOf(line);
      const cells = mailingCells(
        {
          ...was,
          title: sent.title,
          text: sent.text,
          to: (sent.org && (await aiOrgName(tx, sent.org))) || t('ai.cast.all'),
          buttons: (await buttonsOf(deps, tx, sent, t)).buttons,
        },
        count,
        t,
      );
      await setAiLine(tx, line, { state: 'accepted', now, resultId: sent.org ?? 'all' });
      await setAiProposal(tx, p.id, 'done', now);
      await logDecision(tx, caller, p, mailingKind, {
        title: t('ai.prop.log.title', { что: p.title }),
        args: t('ai.cast.log_site'),
        result: 'accepted',
        rows: 1,
        answer: {
          t: t('ai.prop.log.written', { n: 1, из: 1 }),
          head: mailingKind.head.map((h) => t(h)),
          rows: [cells],
        },
        open: { k: 'nav', id: 'tg/log' },
        proposalId: p.id,
        lineIds: [line.id],
      });
    },
  };
}
