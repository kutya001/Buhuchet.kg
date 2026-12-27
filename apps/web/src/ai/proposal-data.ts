'use client';

import {
  AiMessageSent,
  AiProposal,
  AiProposalAccepted,
  type AiContractorLine,
  type AiMessageTexts,
} from '@buhuchet/shared';
import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, apiFailure, callApi, type ApiResult } from '../api-client';
import { useErrorText } from '../l10n/provider';
import { useToast } from '@buhuchet/ui';

/* Предложение от ИИ (доработки 25.12.2026, П6, П11): данные окна и нажатия. */

const calls = api.api.ai.proposals[':id'];

export const aiProposalQuery = (id: string) =>
  queryOptions({
    queryKey: ['ai', 'proposal', id],
    queryFn: async () => {
      const res = await calls.$get({ param: { id } });
      if (!res.ok) throw await apiFailure(res);
      return AiProposal.parse(await res.json());
    },
    staleTime: 0,
    retry: false,
  });

export const proposalCalls = {
  accept: (id: string, lines: string[]) =>
    callApi(() => calls.accept.$post({ param: { id }, json: { lines } })),
  reject: (id: string) => callApi(() => calls.reject.$post({ param: { id } })),
  restore: (id: string) => callApi(() => calls.restore.$post({ param: { id } })),
  text: (id: string, json: AiMessageTexts) =>
    callApi(() => calls.text.$post({ param: { id }, json })),
  send: (id: string) => callApi(() => calls.send.$post({ param: { id } })),
  copied: (id: string, line: string) =>
    callApi(() => calls.copied.$post({ param: { id }, json: { line } })),
};

/** «Дополнить» нового контрагента: форма ложится в строку таблицы, в ответе — предложение. */
export const keepContractorLine = (id: string, line: string, json: AiContractorLine) =>
  callApi(() => calls.lines[':line'].contractor.$put({ param: { id, line }, json }));

export const parseAccepted = (v: unknown) => AiProposalAccepted.parse(v);
export const parseSent = (v: unknown) => AiMessageSent.parse(v);
const parseProposal = (v: unknown) => AiProposal.parse(v);

/**
 * Одно нажатие окна: пока сервер отвечает, кнопки заняты; ответ с предложением кладётся в окно, а всё, что
 * открыто под ним (списки, карточки, «Главная», колокольчик), перечитывается. Отказ — сообщением.
 */
export function useProposalAct(id: string) {
  const client = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);

  async function run<T>(
    call: () => Promise<ApiResult<unknown>>,
    parse: (v: unknown) => T,
    proposalOf: (v: T) => AiProposal,
  ): Promise<T | null> {
    setBusy(true);
    try {
      const res = await call();
      if (!res.ok) {
        toast(errorText(res.error), { bad: true });
        void client.invalidateQueries({ queryKey: aiProposalQuery(id).queryKey });
        return null;
      }
      const value = parse(res.data);
      client.setQueryData(aiProposalQuery(id).queryKey, proposalOf(value));
      void client.invalidateQueries({
        predicate: (q) => !(q.queryKey[0] === 'ai' && q.queryKey[1] === 'proposal'),
      });
      return value;
    } finally {
      setBusy(false);
    }
  }
  return {
    busy,
    run,
    /** Нажатие, на которое сервер отвечает самим предложением. */
    change: (call: () => Promise<ApiResult<unknown>>) => run(call, parseProposal, (p) => p),
  };
}
