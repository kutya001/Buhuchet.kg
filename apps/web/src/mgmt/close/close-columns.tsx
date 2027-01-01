'use client';

import { formatCount, formatDateRu, formatSom, type ListSort } from '@buhuchet/domain';
import type { ClosingRow } from '@buhuchet/shared';
import { Icon, Pill, type GridColumn } from '@buhuchet/ui';
import type { Translate } from '../../l10n/translate';
import { monthCap, sectionName, STATE_VIEW } from './close-texts';

/* Столбцы таблицы «Закрытие месяца» (прототип v229 `renderMaClose`): ключи — как на сервере (`closingColumns`). */

export const CLOSE_DEFAULT_SORT: ListSort = { key: 'month', dir: 'desc' };
/** Остальные столбцы скрыты, включаются в «Столбцах» (О6). */
export const CLOSE_DEFAULT_VISIBLE = [
  'doc',
  'month',
  'state',
  'conditions',
  'in',
  'out',
  'net',
  'reports',
  'tasks',
  'contractors',
  'open',
  'closedOn',
  'closedBy',
];

export function StatePill({ t, state }: { t: Translate; state: ClosingRow['state'] }) {
  const view = STATE_VIEW[state];
  return (
    <Pill tone={view.tone} icon={view.icon} size="sm">
      {t(`mac.state.${state}`)}
    </Pill>
  );
}

export function closeColumns(t: Translate, clients: boolean): GridColumn<ClosingRow>[] {
  const money = (
    key: string,
    label: Parameters<Translate>[0],
    val: (r: ClosingRow) => number | null,
    width = 125,
  ): GridColumn<ClosingRow> => ({
    key,
    label: t(label),
    type: 'money',
    width,
    text: (r) => {
      const v = val(r);
      return v === null ? '' : formatSom(v);
    },
  });
  const count = (
    key: string,
    label: Parameters<Translate>[0],
    val: (r: ClosingRow) => number,
    width = 130,
  ): GridColumn<ClosingRow> => ({
    key,
    label: t(label),
    type: 'int',
    width,
    text: (r) => formatCount(val(r)),
  });
  return [
    {
      key: 'doc',
      label: t('mac.col.doc'),
      type: 'text',
      width: 130,
      text: (r) => t('mac.doc', { n: r.number }),
    },
    {
      key: 'month',
      label: t('mac.col.month'),
      type: 'enum',
      width: 135,
      text: (r) => monthCap(r.month),
    },
    {
      key: 'state',
      label: t('mac.col.state'),
      type: 'enum',
      width: 175,
      text: (r) => t(`mac.state.${r.state}`),
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5">
          <StatePill t={t} state={r.state} />
          {r.drift ? (
            <span className="text-danger" title={t('mac.drift_hint')}>
              <Icon name="alert" size="sm" />
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'conditions',
      label: t('mac.col.conditions'),
      type: 'text',
      width: 105,
      text: (r) =>
        r.status === 'closed'
          ? t('mac.met')
          : t('mac.of', { n: r.progress.done, total: r.progress.total }),
    },
    money('in', 'mac.col.in', (r) => r.figures.in, 120),
    money('out', 'mac.col.out', (r) => r.figures.out, 120),
    money('net', 'mac.col.net', (r) => r.figures.net, 120),
    {
      key: 'reports',
      label: t('mac.col.reports'),
      type: 'text',
      width: 125,
      text: (r) =>
        t('mac.of', {
          n: r.figures.reportsDone,
          total: r.figures.reportsDone + r.figures.reportsOpen,
        }),
    },
    count('tasks', 'mac.col.tasks', (r) => r.figures.tasksDone, 120),
    count('contractors', 'mac.col.contractors', (r) => r.figures.contractors, 120),
    {
      key: 'open',
      label: t('mac.col.open'),
      type: 'text',
      width: 190,
      text: (r) => r.open.map((s) => sectionName(t, s)).join(', ') || '—',
    },
    {
      key: 'closedOn',
      label: t('mac.col.closed_on'),
      type: 'date',
      width: 105,
      text: (r) => (r.closedOn ? formatDateRu(r.closedOn) : ''),
    },
    {
      key: 'closedBy',
      label: t('mac.col.closed_by'),
      type: 'enum',
      width: 140,
      text: (r) => r.closedBy ?? '—',
    },
    money('inc', 'mac.col.inc', (r) => r.figures.inc),
    money('exp', 'mac.col.exp', (r) => r.figures.exp),
    money('b0', 'mac.col.b0', (r) => r.figures.b0),
    money('b1', 'mac.col.b1', (r) => r.figures.b1),
    count('reportsLeft', 'mac.col.reports_left', (r) => r.figures.reportsOpen, 140),
    count('tasksLeft', 'mac.col.tasks_left', (r) => r.figures.tasksLeft),
    count('moved', 'mac.col.moved', (r) => r.moved, 140),
    count('contractorsNew', 'mac.col.contractors_new', (r) => r.figures.contractorsNew, 155),
    ...(clients
      ? [
          money('clIn', 'mac.col.client_in', (r) => r.figures.clIn, 185),
          money('clPay', 'mac.col.client_pay', (r) => r.figures.clPay, 195),
        ]
      : []),
    {
      key: 'drift',
      label: t('mac.col.drift'),
      type: 'enum',
      width: 200,
      text: (r) => t(r.drift ? 'mac.yes' : 'mac.no'),
    },
    {
      key: 'reason',
      label: t('mac.col.reason'),
      type: 'text',
      width: 220,
      text: (r) => r.reason,
    },
    count('events', 'mac.col.events', (r) => r.events, 145),
  ];
}
