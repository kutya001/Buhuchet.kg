'use client';

import { buttonClass, Field, inputClass, Modal, Note, useToast } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import { formOptionsQuery, useContractorsRefresh } from './contractor-data';

/*
 * Закрепление контрагентов (ТЗ «Контрагенты» → «Закрепление»; прототип modules/contractors.js —
 * respDlg, transferCp): «Сменить ответственного» одному и «Назначить ответственного» выбранным в списке.
 * Незавершённые отчёты, открытые задачи (и остаток денег) переходят к новому ответственному на сервере.
 */

/** Контрагент для окна: номер, название и нынешний ответственный. */
export interface ResponsibleTarget {
  id: string;
  name: string;
  responsibleId: string | null;
}

/** «Сменить ответственного» (один контрагент) и «Ответственный для N контрагентов» (выбранные). */
export function ResponsibleDialog({
  targets,
  open,
  onClose,
  onDone,
}: {
  targets: readonly ResponsibleTarget[];
  open: boolean;
  onClose: () => void;
  onDone?: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useContractorsRefresh();
  const id = useId();
  const options = useQuery(formOptionsQuery);
  const one = targets.length === 1 ? targets[0]! : null;
  const [to, setTo] = useState(one?.responsibleId ?? '');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!to) return setError(t('cp.resp.required'));
    if (one && one.responsibleId === to) return onClose();
    setBusy(true);
    const res = await callApi(() =>
      api.api.contractors.assign.$post({
        json: { ids: targets.map((c) => c.id), responsibleEmployeeId: to },
      }),
    );
    setBusy(false);
    if (!res.ok) return setError(errorText(res.error));
    refresh();
    onDone?.();
    onClose();
    toast(one ? t('cp.resp.done_one') : t('cp.resp.done_many', { n: targets.length }), {
      icon: 'user',
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={one ? t('cp.resp.title_one') : t('cp.resp.title_many', { n: targets.length })}
      sub={one?.name}
      dirty={to !== (one?.responsibleId ?? '')}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            data-resp-ok=""
            className={buttonClass('cta')}
            disabled={busy || !options.data}
            onClick={() => void save()}
          >
            {t('cp.resp.ok')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-resp-dialog="">
        <Field id={`${id}-to`} label={t('cp.resp.field')} required error={error}>
          {(control) => (
            <select
              {...control}
              className={`${inputClass()} cursor-pointer`}
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                setError(undefined);
              }}
            >
              <option value="">{t('cp.resp.choose')}</option>
              {(options.data?.employees ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.shortName}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Note icon="info">{t('cp.resp.note')}</Note>
      </div>
    </Modal>
  );
}
