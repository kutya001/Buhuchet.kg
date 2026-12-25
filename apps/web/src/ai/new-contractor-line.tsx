'use client';

import { AiContractorForm, AiProposal } from '@buhuchet/shared';
import { useToast } from '@buhuchet/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { openContractorCard } from '../contractors/card-store';
import { NewContractorDialog } from '../contractors/contractor-form';
import { useT } from '../l10n/provider';
import type { AiLineFormProps } from './line-forms';
import {
  aiProposalQuery,
  keepContractorLine,
  proposalCalls,
  useProposalAct,
} from './proposal-data';

/**
 * «Новый контрагент» из строки предложения (доработки 25.12.2026, П15; прототип v222 `aiCpForm`). Один
 * контрагент: «Сохранить» создаёт его и закрывает предложение, рядом «Отклонить предложение». Строка таблицы:
 * «Сохранить» дополняет её, создаёт «Принять».
 */
export function NewContractorLine({ p, line, open, onClose }: AiLineFormProps) {
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const act = useProposalAct(p.id);
  // Черновик — на момент открытия: после «Сохранить» предложение перечитано, и в строке его уже нет.
  const [form] = useState(() => AiContractorForm.safeParse(line.need?.form).data);
  if (!form) return null;
  const openCard = (c: { id: string }) => {
    void client.invalidateQueries();
    openContractorCard({ id: c.id });
  };
  return (
    <NewContractorDialog
      open={open}
      onClose={onClose}
      ai={{
        draft: form.draft,
        line: { proposalId: p.id, lineId: line.id },
        ...(form.many
          ? {
              keep: async (body) => {
                const res = await keepContractorLine(p.id, line.id, body);
                if (res.ok) {
                  client.setQueryData(aiProposalQuery(p.id).queryKey, AiProposal.parse(res.data));
                }
                return res;
              },
            }
          : {
              reject: () =>
                void act
                  .change(() => proposalCalls.reject(p.id))
                  .then((done) => {
                    if (!done) return;
                    onClose();
                    toast(t('ai.prop.toast.no'), { icon: 'x' });
                  }),
            }),
      }}
      onCreated={openCard}
      onUnarchived={openCard}
    />
  );
}
