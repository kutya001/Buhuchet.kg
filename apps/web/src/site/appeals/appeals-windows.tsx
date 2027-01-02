'use client';

import { useQueryClient } from '@tanstack/react-query';
import { openContractorCard } from '../../contractors/card-store';
import { NewContractorDialog } from '../../contractors/contractor-form';
import { AppealCardWindow, AppealCloseDialog } from './appeal-card';
import { appealLinked } from './appeals-data';
import { closeAppealWindow, type AppealsState } from './appeals-store';

/** Окна обращений с сайта: отдельная часть скрипта, её загружает `shell/lazy-windows.tsx`. */
export function SiteAppealsWindows({ s }: { s: AppealsState }) {
  const client = useQueryClient();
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
