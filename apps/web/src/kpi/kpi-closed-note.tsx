'use client';

import { Note } from '@buhuchet/ui';
import { useT } from '../l10n/provider';
import { useMonthShut } from '../mgmt/close/month-shut';

/** Месяц закрыт в «Учёте»: внесённое не меняется, пустое внести можно (Н5; прототип `mcKpi`). */
export function KpiClosedNote({ months }: { months: readonly string[] }) {
  const t = useT();
  const shut = useMonthShut();
  const why = months.map((m) => shut('kpi', m)).filter(Boolean);
  if (!why.length) return null;
  return (
    <Note tone="warn" icon="lock">
      <span data-kpi-closed="">{t('kpi.closed_note', { why: why.at(-1)! })}</span>
    </Note>
  );
}
