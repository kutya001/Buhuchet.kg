'use client';

import { buttonClass, Modal, Note, useToast } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent } from 'react';
import { ApiFailure } from '../api-client';
import { useT } from '../l10n/provider';
import { AI_LINE_FORMS, directFormLine } from './line-forms';
import { MessageDialog } from './message-dialog';
import { aiProposalQuery } from './proposal-data';
import { ProposalDialog } from './proposal-dialog';
import { closeAiProposal } from './proposal-store';

/** Окно предложения от ИИ: отдельная часть скрипта, её загружает `shell/lazy-windows.tsx`. */
export function ProposalWindow({ id, open }: { id: string; open: boolean }) {
  const t = useT();
  const toast = useToast();
  const q = useQuery({ ...aiProposalQuery(id), enabled: open });
  // Чужое и удалённое предложение: окна нет, только сообщение (прототип `aiPropOpen`).
  const gone = q.error instanceof ApiFailure && q.error.status === 404;
  const onGone = useEffectEvent(() => {
    toast(t('ai.prop.toast.gone'), { bad: true, icon: 'lock' });
    closeAiProposal();
  });
  useEffect(() => {
    if (gone && open) onGone();
  }, [gone, open]);
  if (q.data) {
    const Form = AI_LINE_FORMS[q.data.kind];
    const line = directFormLine(q.data);
    if (Form && line) return <Form p={q.data} line={line} open={open} onClose={closeAiProposal} />;
    const Dialog = q.data.steps ? MessageDialog : ProposalDialog;
    return <Dialog p={q.data} open={open} onClose={closeAiProposal} />;
  }
  if (!q.isError || gone) return null;
  return (
    <Modal
      open={open}
      onClose={closeAiProposal}
      title={t('ai.prop.window')}
      footer={
        <button type="button" className={buttonClass('cta')} onClick={() => void q.refetch()}>
          {t('grid.retry')}
        </button>
      }
    >
      <Note tone="bad" icon="alert">
        {t('ai.prop.load_error')}
      </Note>
    </Modal>
  );
}
