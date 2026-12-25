'use client';

import { AiReportSubmitForm, type ReportCard } from '@buhuchet/shared';
import { useToast } from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useFailText } from '../l10n/provider';
import { useReportActor } from '../reports/report-actions';
import { ReportSubmitDialog } from '../reports/report-submit-dialog';
import { reportQuery, useReportsRefresh } from '../reports/reports-data';
import type { AiLineFormProps } from './line-forms';
import { aiProposalQuery } from './proposal-data';

/**
 * «Открыть отчёт» у строки «Сдан», которой не хватает файла или суммы (доработки 25.12.2026, П15; прототип v221
 * `AI_ROW.rep_done.form`): обычное окно сдачи, дата и сумма уже стоят. Закрыли без сохранения — строка ждёт.
 */
export function ReportLineForm({ p, line, open, onClose }: AiLineFormProps) {
  const client = useQueryClient();
  const failText = useFailText();
  const toast = useToast();
  const refresh = useReportsRefresh();
  const actor = useReportActor();
  const form = AiReportSubmitForm.safeParse(line.need?.form).data;
  const query = useQuery({
    ...reportQuery(form?.reportId ?? ''),
    enabled: !!form && open,
    staleTime: 0,
  });
  // Окно открывается по свежей карточке и дальше живёт своим состоянием.
  const [card, setCard] = useState<ReportCard | null>(null);
  if (!card && query.data && !query.isFetching) setCard(query.data);
  const failed = query.isError && !query.isFetching ? query.error : null;
  useEffect(() => {
    if (!failed || !open) return;
    toast(failText(failed), { bad: true });
    onClose();
  }, [failed, open, toast, failText, onClose]);
  if (!form || !card) return null;
  return (
    <ReportSubmitDialog
      card={card}
      confirmOn={actor?.confirmOn ?? false}
      open={open}
      onClose={onClose}
      onDone={() => {
        refresh();
        void client.invalidateQueries({ queryKey: aiProposalQuery(p.id).queryKey });
        void client.invalidateQueries({ queryKey: ['home'] });
      }}
      ai={{
        line: { proposalId: p.id, lineId: line.id },
        date: form.date,
        amount: form.amount,
      }}
    />
  );
}
