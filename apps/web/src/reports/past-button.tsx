'use client';

import { buttonClass, Icon } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useT } from '../l10n/provider';
import { useShell } from '../shell/context';
import { openPastReports, type PastReportsOpen } from './past-store';
import { pastReportsQuery, reportSummaryQuery } from './reports-data';

/**
 * «Закрыть прошлые отчёты» (версия 229, Р1; прототип `rpBtn`): видна владельцу, когда есть что закрыть или
 * отменить; `hint` — строкой с подсказкой над списком «Просрочено». В «Закрытии месяца» (`dueMonth`) — только
 * если закрыть можно отчёт со сроком в этом месяце.
 */
export function PastReportsButton({ hint = false, ...o }: PastReportsOpen & { hint?: boolean }) {
  const t = useT();
  const { access } = useShell();
  const { data } = useQuery({ ...reportSummaryQuery, enabled: access.owner });
  const { dueMonth } = o;
  const seen = !!data?.past;
  const past = useQuery({ ...pastReportsQuery, enabled: access.owner && seen && !!dueMonth }).data;
  if (!access.owner || !seen) return null;
  if (dueMonth && !past?.close.some((r) => r.due.startsWith(dueMonth))) return null;
  const button = (
    <button
      type="button"
      data-report-past=""
      className={`${buttonClass('default', 'sm')} shrink-0`}
      onClick={() => openPastReports(o)}
    >
      <Icon name="check" size="sm" />
      {t('report.past.title')}
    </button>
  );
  return hint ? (
    <div className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 grow text-[12px] leading-[1.4] text-muted">
        {t('report.past.hint')}
      </span>
      {button}
    </div>
  ) : (
    button
  );
}
