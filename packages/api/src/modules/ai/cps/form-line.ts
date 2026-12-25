import type { ApiDeps } from '../../../deps';
import type { AiFormLine } from '../../contractors/save';
import { proposalKindOf } from '../proposal-kinds';
import { callerOf } from '../proposal-routes';
import { takeLineByForm } from '../proposals';
import { closeNewLine } from './new';

/** «Новый контрагент» из разговора (П15): `POST /contractors` закрывает строку предложения в своей транзакции. */
export const newContractorLine =
  (deps: ApiDeps): AiFormLine =>
  async (c, ref) => {
    const caller = await callerOf(deps, c);
    return async (tx) => {
      const { line, done } = await takeLineByForm(deps, tx, caller, proposalKindOf, {
        ...ref,
        act: 'cp_new',
      });
      return async (created) => {
        await closeNewLine(tx, line, created);
        await done({ resultId: created.id });
      };
    };
  };
