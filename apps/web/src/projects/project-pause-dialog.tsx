'use client';

import type { ProjectStatus } from '@buhuchet/domain';
import { ProjectCard } from '@buhuchet/shared';
import { Field, FormFooter, FormGrid, inputClass, Modal, Note, useToast } from '@buhuchet/ui';
import { useId, useState } from 'react';
import { useErrorText, useT } from '../l10n/provider';
import { statusName } from '../status/status-view';
import { setProjectStatus } from './projects-data';

const REASON_MAX = 300;

/**
 * «Приостановить проект» (версия 223, П9; прототип modules/projects.js — `projHoldDlg`): причина обязательна,
 * пояснение — что останавливается и куда вернёт «Продолжить».
 */
export function ProjectPauseDialog({
  project: p,
  open,
  onClose,
  onDone,
}: {
  project: {
    id: string;
    name: string;
    status: ProjectStatus;
    version: number;
    contractor: { name: string };
  };
  open: boolean;
  onClose: () => void;
  /** После записи — свежая карточка; отказ сервера — null: списки и карточку перечитать. */
  onDone: (card: ProjectCard | null) => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const why = reason.trim();
    if (!why) return setError(t('err.project_pause_reason'));
    setBusy(true);
    const res = await setProjectStatus(p.id, { to: 'paused', version: p.version, reason: why });
    setBusy(false);
    if (!res.ok) {
      setError(errorText(res.error));
      return onDone(null);
    }
    onDone(ProjectCard.safeParse(res.data).data ?? null);
    onClose();
    toast(t('proj.pause.toast'), { icon: 'pause' });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      dirty={reason !== ''}
      title={t('proj.pause.title')}
      sub={t('proj.pause.sub', { project: p.name, contractor: p.contractor.name })}
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          okAttr="data-ph-ok"
          label={t('proj.act.pause')}
          busy={busy}
          onClose={onClose}
          onOk={save}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-project-pause={p.id}>
        <FormGrid>
          <Field id={`${id}-why`} label={t('proj.pause.reason')} required full error={error}>
            {(control) => (
              <textarea
                {...control}
                data-ph-reason=""
                maxLength={REASON_MAX}
                placeholder={t('proj.pause.reason_ph')}
                className={`${inputClass()} min-h-16 resize-y leading-normal`}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setError(undefined);
                }}
              />
            )}
          </Field>
        </FormGrid>
        <Note tone="info">
          {t('proj.pause.note', { status: statusName(t, 'project', p.status) })}
        </Note>
      </div>
    </Modal>
  );
}
