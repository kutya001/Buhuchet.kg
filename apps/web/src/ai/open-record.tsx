'use client';

import type { AiProposalLine } from '@buhuchet/shared';
import { linkButtonClass, useWindow } from '@buhuchet/ui';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { openContractorCard } from '../contractors/card-store';
import { aiRecordHref } from './ai-open';
import { openAiProposal } from './proposal-store';

/**
 * «Открыть» у записи, которую менял ИИ (прототип `aiOpen`): окно закрывается, запись открывается на своём
 * экране, карточкой контрагента или окном предложения.
 */
export function OpenAiRecord({
  to,
  className = linkButtonClass(),
  children,
}: {
  to: NonNullable<AiProposalLine['open']>;
  className?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const { close, leave } = useWindow();
  const href = aiRecordHref(to);
  return (
    <button
      type="button"
      data-ai-open=""
      className={className}
      onClick={() => {
        if (href) {
          // Переход из окна заменяет запись истории: снятие заглушки окна («Назад») отменило бы его.
          leave();
          router.replace(href);
          return;
        }
        close();
        if (to.k === 'prop') openAiProposal(to.id);
        else openContractorCard({ id: to.id }, to.k === 'cp_kpi' ? 'kpi' : 'hist');
      }}
    >
      {children}
    </button>
  );
}
