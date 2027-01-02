'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useEffectEvent } from 'react';
import { dropAddressParam, linkedRecordId } from '../record-link';
import { ProposalWindowHost } from '../shell/lazy-windows';
import { openAiProposal } from './proposal-store';

/**
 * Окно предложения от ИИ поверх любого экрана (организации и Админки). Ссылка из ответа Claude —
 * `?ai=<номер>`: окно открывается, номер уходит из адреса.
 */
export function ProposalHost() {
  const ai = useSearchParams().get('ai');
  const openLinked = useEffectEvent((value: string) => {
    dropAddressParam('ai');
    const id = linkedRecordId(value);
    if (id) openAiProposal(id);
  });
  useEffect(() => {
    if (ai) openLinked(ai);
  }, [ai]);
  return <ProposalWindowHost />;
}
