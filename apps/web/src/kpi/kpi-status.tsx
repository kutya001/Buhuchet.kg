'use client';

import type { FillStatus, YearMonth } from '@buhuchet/domain';
import { StatusMini, StatusMiniNone, StatusPill } from '@buhuchet/ui';
import { useT } from '../l10n/provider';
import { miniView, type StatusEvent } from '../status/status-view';
import { monthStatusSince } from './kpi-month-since';

/**
 * Статус заполнения месяца компактной шкалой (прототип `scaleMini('ind', …)`): «1/3 Не заполнено», под
 * ним — когда поставлен. Месяца ещё нет в базе, а показатели нужны — «Не заполнено» с датой, когда месяц
 * открылся для заполнения (Н-107 аудита 06.12; прототип `kMonth`: 1-е число следующего месяца, 00:00,
 * «Система»); месяц ещё идёт — без даты. Показатели не нужны — «—».
 */
export function MonthMini({
  status,
  needed,
  month,
  now = new Date(),
}: {
  status: { code: FillStatus; at: string; actor: string | null } | null;
  needed: boolean;
  /** Месяц строки: дата «открыт для заполнения», пока строки месяца в базе нет. */
  month?: YearMonth;
  now?: Date;
}) {
  const t = useT();
  if (!status && !needed) return <span className="text-faint">—</span>;
  const code = status?.code ?? 'empty';
  const since = monthStatusSince(status, month, now);
  const history: StatusEvent[] = since
    ? [
        {
          at: since.at,
          from: null,
          to: code,
          rollback: false,
          reason: null,
          actor: since.actor,
        },
      ]
    : [];
  const view = miniView(t, { scale: 'indicator', status: code, history });
  if (view.kind === 'none') return <StatusMiniNone label={view.label} title={view.title} />;
  if (view.kind === 'pill') return <StatusPill {...view.pill} size="sm" />;
  return <StatusMini {...view.props} />;
}
