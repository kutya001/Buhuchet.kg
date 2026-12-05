'use client';

import {
  ReportPickApplied,
  ReportPickPreview,
  type ReportDrop,
  type ReportDropCounts,
} from '@buhuchet/shared';
import { useToast } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { api, callApi } from '../api-client';
import { catalogQuery } from '../dicts/dicts-data';
import { useErrorText, useT } from '../l10n/provider';
import { DropConfirmDialog, droppedText } from '../reports/report-drop';
import { useContractorsRefresh } from './contractor-data';

/**
 * «Снять» у заметки «По статусу «…» не нужны» в блоке «Сдаёт отчёты» карточки (ТЗ «Подбор отчётов»;
 * прототип v193 pkNotNeededNote с `data-nnrm` → pkConfirm): сервер считает уже созданные отчёты, окно
 * спрашивает, как «Применить» во вкладке «Подбор отчётов» (pkConfirm: «Сохранить», красная, блок «Что
 * сделать с уже созданными отчётами»), и снимает виды тем же методом с отмеченными галочками; итог —
 * «Снято отчётов: N; удалено отчётов «К сдаче»: M…».
 */
export function useNotNeededRemove(
  contractorId: string,
  assigned: readonly string[],
): { onRemove: (codes: string[]) => void; dialog: ReactNode } {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useContractorsRefresh();
  const catalog = useQuery(catalogQuery).data;
  const [ask, setAsk] = useState<{
    codes: string[];
    counts: ReportDropCounts;
    open: boolean;
    n: number;
  } | null>(null);
  const name = (code: string) => catalog?.type(code)?.shortName ?? code;
  const names = (codes: readonly string[]) => codes.map(name).join(', ');
  const keep = (codes: readonly string[]) => assigned.filter((c) => !codes.includes(c));

  const onRemove = (codes: string[]) => {
    void (async () => {
      const res = await callApi(() =>
        api.api.contractors[':id']['report-pick'].preview.$post({
          param: { id: contractorId },
          json: { codes: keep(codes) },
        }),
      );
      if (!res.ok) return toast(errorText(res.error), { bad: true, icon: 'alert' });
      const counts = ReportPickPreview.parse(res.data);
      setAsk((x) => ({ codes, counts, open: true, n: (x?.n ?? 0) + 1 }));
    })();
  };

  const remove = async (codes: readonly string[], drop: ReportDrop) => {
    const res = await callApi(() =>
      api.api.contractors[':id']['report-pick'].$put({
        param: { id: contractorId },
        json: { assigned: [...assigned], codes: keep(codes), drop },
      }),
    );
    refresh();
    if (!res.ok) return toast(errorText(res.error), { bad: true, icon: 'alert' });
    const done = ReportPickApplied.parse(res.data);
    const deleted = droppedText(t, done.deleted, done.past);
    toast(t('cp.card.asg.removed', { n: done.remove.length }) + (deleted ? `; ${deleted}` : ''), {
      icon: 'check',
    });
  };

  const dialog = ask ? (
    <DropConfirmDialog
      key={`nnrm-${ask.n}`}
      open={ask.open}
      onClose={() => setAsk({ ...ask, open: false })}
      title={t('cp.pick.ui.confirm_title')}
      text={
        <>
          <b>{t('cp.pick.ui.confirm_remove')}</b>{' '}
          {t('cp.pick.ui.confirm_remove_text', { names: names(ask.codes) })}
        </>
      }
      counts={ask.counts}
      name={name}
      ok={t('btn.save')}
      danger
      onConfirm={(drop) => void remove(ask.codes, drop)}
      data-pick-confirm=""
    />
  ) : null;
  return { onRemove, dialog };
}
