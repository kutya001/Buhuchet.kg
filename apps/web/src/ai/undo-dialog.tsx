'use client';

import type { AiLogUndo } from '@buhuchet/shared';
import {
  buttonClass,
  Field,
  inputClass,
  MiniTable,
  miniWide,
  Modal,
  Note,
  StatusPill,
  useToast,
} from '@buhuchet/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useErrorText, useT } from '../l10n/provider';
import { parseUndone, undoAiChange } from './ai-log-data';

/**
 * «Отменить изменение» (доработки 25.12.2026, П16; прототип v221 `aiUndoDlg`): что в записи сейчас и что
 * вернётся; строку, которую вернуть нельзя, — с причиной. Откат статуса просит причину.
 */
export function AiUndoDialog({
  id,
  undo,
  open,
  onClose,
}: {
  id: number;
  undo: AiLogUndo;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const field = useId();
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const can = undo.lines.filter((l) => !l.why).length;

  async function submit() {
    if (undo.reason && !reason.trim()) return setMissing(true);
    setBusy(true);
    try {
      const res = await undoAiChange(id, reason.trim());
      if (!res.ok) return toast(errorText(res.error), { bad: true });
      const n = parseUndone(res.data);
      onClose();
      if (!n) toast(t('ai.undo.none'), { bad: true, icon: 'alert' });
      else {
        toast(n > 1 ? t('ai.undo.toast_n', { n }) : t('ai.undo.toast'), { icon: 'history' });
      }
      // Вернулась сама запись: всё, что открыто под окном, перечитывается вместе с журналом.
      void client.invalidateQueries();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      kind="form"
      title={t('ai.undo.btn')}
      sub={undo.title}
      dirty={reason.trim() !== ''}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('ai.undo.keep')}
          </button>
          <button
            type="button"
            data-ai-undo-ok=""
            className={buttonClass('danger')}
            disabled={busy || !can}
            onClick={() => void submit()}
          >
            {can > 1 || can < undo.lines.length ? t('ai.undo.btn_n', { n: can }) : t('ai.undo.btn')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <MiniTable
          label={t('ai.undo.btn')}
          empty=""
          columns={[
            ...undo.head.map((label, i) => ({ key: `c${i}`, label })),
            { key: 'now', label: t('ai.undo.now') },
            { key: 'back', label: t('ai.undo.back') },
            { key: 'state', label: '' },
          ]}
          rows={undo.lines.map((l) => {
            const text = l.why ? 'text-faint' : undefined;
            const cells = { c0: l.cells[0] ?? '', c1: l.cells[1] ?? '', now: l.now, back: l.back };
            return {
              key: l.id,
              wide: [...miniWide(cells), 'state'],
              blank: l.why ? [] : ['state'],
              cells: {
                c0: <span className={text}>{cells.c0}</span>,
                c1: <span className={text}>{cells.c1}</span>,
                now: <span className={text ?? 'text-muted'}>{l.now}</span>,
                back: <span className={text ?? 'font-semibold'}>{l.back}</span>,
                state: l.why ? (
                  <StatusPill tone="orange" icon="alert" label={l.why} size="sm" />
                ) : null,
              },
            };
          })}
        />
        {undo.reason ? (
          <Field
            id={field}
            label={t('ai.undo.reason')}
            required
            full
            error={missing ? t('err.ai_undo_reason') : undefined}
          >
            {(control) => (
              <textarea
                {...control}
                className={inputClass({ multiline: true })}
                value={reason}
                maxLength={500}
                placeholder={t('ai.undo.reason_ph')}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (e.target.value.trim()) setMissing(false);
                }}
              />
            )}
          </Field>
        ) : null}
        <Note icon="info">
          {t('ai.undo.hint')}
          {undo.note ? ` ${undo.note}` : ''}
        </Note>
      </div>
    </Modal>
  );
}
