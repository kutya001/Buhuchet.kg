import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import { AiContractorLine, AiProposal, AiProposalLineParam } from '@buhuchet/shared';
import type { ApiDeps } from '../../../deps';
import type { AppEnv } from '../../../env';
import { apiFail } from '../../../errors';
import { requirePermission } from '../../../middleware/access';
import { error } from '../../org/profile';
import { proposalKindOf } from '../proposal-kinds';
import { callerOf } from '../proposal-routes';
import {
  aiProposalOver,
  contextOf,
  inCallerContext,
  proposalStop,
  proposalView,
  requireProposal,
} from '../proposals';
import { textsOf } from '../run-tool';
import { cpNewKind, keepNewLine, newLineState } from './new';

export const newLineRoute = createRoute({
  method: 'put',
  path: '/ai/proposals/{id}/lines/{line}/contractor',
  tags: ['ai'],
  summary:
    '«Дополнить»: заполненная форма нового контрагента ложится в строку, создаёт его «Принять»',
  middleware: [requirePermission('cpView'), requirePermission('createCp')] as const,
  request: {
    params: AiProposalLineParam,
    body: { required: true, content: { 'application/json': { schema: AiContractorLine } } },
  },
  responses: {
    200: {
      description: 'Предложение с дополненной строкой; контрагент ещё не создан',
      content: { 'application/json': { schema: AiProposal } },
    },
    400: {
      description: 'Неверные данные: те же проверки, что у «Нового контрагента»',
      content: error,
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Действие ИИ закрыто или нет права', content: error },
    404: { description: 'Нет такой строки или предложение чужое', content: error },
    409: {
      description: 'Предложение закрыто, строка уже дополнена, ИНН уже есть, нет мест в пакете',
      content: error,
    },
  },
});

export const newLineHandler =
  (deps: ApiDeps): RouteHandler<typeof newLineRoute, AppEnv> =>
  async (c) => {
    const { id, line: lineId } = c.req.valid('param');
    const body = c.req.valid('json');
    const caller = await callerOf(deps, c);
    const t = await textsOf(deps);
    await inCallerContext(deps, caller, async (tx) => {
      const { p, kind } = await requireProposal(tx, id, proposalKindOf, { lock: true });
      const line = p.lines.find((l) => l.id === lineId);
      if (!line || kind.code !== cpNewKind.code) {
        return apiFail(404, 'ai_proposal_not_found', 'Предложение не найдено');
      }
      const stop = await proposalStop(deps, caller, kind, t, tx);
      if (stop) return apiFail(403, 'ai_proposal_stop', stop);
      if (line.state !== 'wait' || aiProposalOver(p, deps.clock.now())) {
        return apiFail(409, 'ai_proposal_over', t('ai.prop.over'));
      }
      const { many, ready } = newLineState(line);
      if (!many || ready) return apiFail(409, 'ai_line_ready', t('err.ai_line_ready'));
      await keepNewLine(contextOf(deps, tx, caller, t), line, body);
    });
    return c.json(await proposalView(deps, caller, proposalKindOf, id), 200);
  };
