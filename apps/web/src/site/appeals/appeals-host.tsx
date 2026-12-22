'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useEffect, useEffectEvent } from 'react';
import { openContractorCard } from '../../contractors/card-store';
import { NewContractorDialog } from '../../contractors/contractor-form';
import { dropAddressParam, linkedRecordId } from '../../record-link';
import { AppealCardWindow, AppealCloseDialog } from './appeal-card';
import { appealLinked } from './appeals-data';
import { closeAppealWindow, openAppealCard, useAppealsState } from './appeals-store';

/**
 * Окна обращений поверх любого экрана организации: карточка, «Закрыть обращение» и «Новый контрагент» из неё.
 * Ссылка из Telegram и строка колокольчика — `?appeal=<номер>`: карточка открывается, номер уходит из адреса.
 */
export function SiteAppealsHost() {
  const s = useAppealsState();
  const client = useQueryClient();
  const param = useSearchParams().get('appeal');
  const openLinked = useEffectEvent((value: string) => {
    dropAddressParam('appeal');
    const id = linkedRecordId(value);
    if (id) openAppealCard(id);
  });
  useEffect(() => {
    if (param) openLinked(param);
  }, [param]);
  return (
    <>
      {s.card ? (
        <AppealCardWindow
          key={`ap-card-${s.card.n}`}
          id={s.card.data.id}
          open={s.card.open}
          onClose={() => closeAppealWindow('card')}
        />
      ) : null}
      {s.close ? (
        <AppealCloseDialog
          key={`ap-close-${s.close.n}`}
          id={s.close.data.id}
          open={s.close.open}
          onClose={() => closeAppealWindow('close')}
        />
      ) : null}
      {s.create ? (
        <NewContractorDialog
          key={`ap-create-${s.create.n}`}
          open={s.create.open}
          site={s.create.data}
          onClose={() => closeAppealWindow('create')}
          onCreated={(c) => {
            if (s.create) appealLinked(client, s.create.data.appealId);
            openContractorCard({ id: c.id });
          }}
          onUnarchived={(c) => openContractorCard({ id: c.id })}
        />
      ) : null}
    </>
  );
}
