'use client';

import { formatDateRu, monthLabel, pluralForm, STATE_GROUP } from '@buhuchet/domain';
import type { MgmtDebtItem, MgmtDebtRow } from '@buhuchet/shared';
import {
  DataGrid,
  DockSlot,
  EmptyState,
  linkButtonClass,
  Pill,
  Plate,
  Plates,
  Segments,
  type GridColumn,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useT } from '../../l10n/provider';
import type { Translate } from '../../l10n/translate';
import { useListExport } from '../../lists/export';
import { useGridLabels } from '../../lists/grid-labels';
import { useModuleStats } from '../../lists/stats';
import { useListPage } from '../../lists/use-list-page';
import { useViewSettings } from '../../lists/view-settings';
import { useShell } from '../../shell/context';
import { tabHref } from '../../shell/modules';
import { mgmtApi, useMgmtFresh } from '../cal/data';
import { useMgmtOpen, type MgmtOpen } from '../cal/windows';
import { KindLabel } from '../icons';
import { ListDialog, SumLines } from '../list-dialog';
import {
  EXTRA_CONTRACTOR,
  EXTRA_PERSON,
  EXTRA_SUPPLIER,
  extraColumns,
  money,
  QueryGate,
  whole,
} from '../look';
import { debtSummaryQuery, debtValues, fetchDebts, type DebtSide } from './data';

const SORT = { key: 'late', dir: 'desc' } as const;
const SIDES = ['all', 'in', 'out'] as const;

/** «Чьи долги» держится, пока открыта программа (прототип `S.maDebt`). */
let lastSide: DebtSide = 'all';
const rememberSide = (side: DebtSide) => void (lastSide = side);

interface Shown {
  title: string;
  side: 'in' | 'out';
  items: readonly MgmtDebtItem[];
}

/** «Учёт» → «Долги» (прототип v229 `renderMaDebt`): четыре карточки и одна таблица «кто кому должен». */
export function MgmtDebt() {
  const t = useT();
  const router = useRouter();
  const win = useMgmtOpen();
  const { addRequest, clearAddRequest } = useShell();
  const [side, setSideState] = useState<DebtSide>(lastSide);
  const [shown, setShown] = useState<Shown | null>(null);
  const [listOpen, setListOpen] = useState(false);
  useMgmtFresh();
  const query = useQuery(debtSummaryQuery);
  const stats = useModuleStats('ma');
  const setSide = (next: DebtSide) => {
    rememberSide(next);
    setSideState(next);
  };
  const show = (next: Shown) => {
    setShown(next);
    setListOpen(true);
  };
  const { add } = win;
  const request = addRequest?.moduleId === 'ma' ? addRequest : null;
  useEffect(() => {
    if (request && add(request.actionId)) clearAddRequest();
  }, [request, add, clearAddRequest]);

  return (
    <div data-mgmt-debt="" className="flex min-w-0 flex-col gap-3.5">
      <QueryGate query={query} compact={!stats.shown}>
        {(data) => {
          const people = data.in.people;
          const toggle = (k: 'in' | 'out') => () => setSide(side === k ? 'all' : k);
          const late = (k: 'in' | 'out') => () =>
            show({
              title: t(k === 'in' ? 'mar.debt.list_in_late' : 'mar.debt.list_out_late'),
              side: k,
              items: data[k].late,
            });
          const oldest = (k: 'in' | 'out') =>
            data[k].oldest ? t('mar.debt.oldest', { days: data[k].oldest }) : t('mar.debt.no_late');
          return (
            <>
              <Plates shown={stats.shown}>
                <Plate
                  id="in"
                  icon="dn"
                  color="green"
                  label={t('mar.debt.in')}
                  value={whole(data.in.sum)}
                  unit={t('mar.unit')}
                  sub={
                    people
                      ? t(`mar.debt.people.${pluralForm(people)}`, { count: people })
                      : t('mar.debt.nobody')
                  }
                  on={side === 'in'}
                  onClick={toggle('in')}
                />
                <Plate
                  id="in_late"
                  icon="alert"
                  color={data.in.late.length ? 'red' : 'gray'}
                  label={t('mar.debt.in_late')}
                  value={whole(data.in.overdue)}
                  unit={t('mar.unit')}
                  sub={oldest('in')}
                  onClick={data.in.late.length ? late('in') : undefined}
                />
                <Plate
                  id="out"
                  icon="up"
                  color="yellow"
                  label={t('mar.debt.out')}
                  value={whole(data.out.sum)}
                  unit={t('mar.unit')}
                  sub={
                    data.out.people
                      ? t('mar.debt.whom', { count: data.out.people })
                      : t('mar.debt.none')
                  }
                  on={side === 'out'}
                  onClick={toggle('out')}
                />
                <Plate
                  id="out_late"
                  icon="alert"
                  color={data.out.late.length ? 'red' : 'gray'}
                  label={t('mar.debt.out_late')}
                  value={whole(data.out.overdue)}
                  unit={t('mar.unit')}
                  sub={oldest('out')}
                  onClick={data.out.late.length ? late('out') : undefined}
                />
              </Plates>
              {data.payWaits ? (
                <span className="text-[12px] text-muted">
                  {t('mar.debt.pay_waits', { month: monthLabel(data.payWaits) })}
                </span>
              ) : null}
            </>
          );
        }}
      </QueryGate>
      <div className="flex flex-wrap items-center gap-2">
        <Segments
          label={t('mar.debt.sides')}
          value={side}
          options={SIDES.map((v) => ({
            value: v,
            label: t(v === 'all' ? 'mar.debt.all' : v === 'in' ? 'mar.debt.in' : 'mar.debt.out'),
          }))}
          onChange={setSide}
        />
        <span className="grow" />
        <button
          type="button"
          data-debt-suppliers=""
          className={linkButtonClass()}
          onClick={() => router.push(tabHref('ma', 'dict'))}
        >
          {t('mar.debt.suppliers')}
        </button>
        <DockSlot prio={1} />
      </div>
      <DebtGrid key={side} side={side} win={win} onShow={show} />
      <ListDialog
        open={listOpen}
        onClose={() => setListOpen(false)}
        title={shown?.title ?? ''}
        sub={shown ? t(shown.side === 'in' ? 'mar.debt.in' : 'mar.debt.out') : undefined}
      >
        {shown ? (
          <SumLines
            win={win}
            rows={[...shown.items]
              .sort((a, b) => b.late - a.late || b.sum - a.sum)
              .map((x, i) => ({
                id: String(i),
                title: shown.title === x.who ? x.kindName : x.who,
                hint: [
                  x.note,
                  x.due ? t('mar.debt.due', { date: formatDateRu(x.due) }) : '',
                  x.late ? t('mar.debt.late_days', { days: x.late }) : '',
                ]
                  .filter(Boolean)
                  .join(' · '),
                sum: x.sum,
                bad: x.late > 0,
                target: x.target,
              }))}
          />
        ) : null}
      </ListDialog>
      {win.dialogs}
    </div>
  );
}

/** Значок «За что» — тот же, что у строки «Что есть и что должны» (Х4). */
const debtIcon = (r: MgmtDebtRow) => {
  const kind = r.items[0]?.kind;
  return !kind ? '' : kind === 'proj' ? 'proj' : STATE_GROUP[kind];
};

const AGES = ['a0', 'a1', 'a2', 'a3'] as const;
function debtColumns(t: Translate, side: DebtSide, payView: boolean): GridColumn<MgmtDebtRow>[] {
  const total = side === 'all' ? undefined : money;
  return [
    ...(side === 'all'
      ? [
          {
            key: 'side',
            label: t('mar.debt.col.side'),
            type: 'enum',
            width: 125,
            text: (r) => t(r.side === 'in' ? 'mar.debt.in' : 'mar.debt.out'),
            cell: (r) => (
              <Pill size="sm" tone={r.side === 'in' ? 'ok' : 'bad'}>
                {t(r.side === 'in' ? 'mar.debt.in' : 'mar.debt.out')}
              </Pill>
            ),
          } satisfies GridColumn<MgmtDebtRow>,
        ]
      : []),
    { key: 'who', label: t('mar.col.who'), type: 'text', width: 210, text: (r) => r.who },
    {
      key: 'kind',
      label: t('mar.debt.col.kind'),
      type: 'enum',
      width: 190,
      text: (r) => `${r.kind}, ${r.note}`,
      cell: (r) => (
        <KindLabel icon={debtIcon(r)} dir={r.side === 'in' ? 1 : -1}>
          {r.kind} <span className="text-[12px] text-muted">{r.note}</span>
        </KindLabel>
      ),
    },
    {
      key: 'sum',
      label: t('mar.debt.col.sum'),
      type: 'money',
      width: 120,
      text: (r) => money(r.sum),
      cell: (r) => <b>{money(r.sum)}</b>,
      total,
    },
    {
      key: 'late',
      label: t('mar.debt.col.late'),
      type: 'int',
      width: 125,
      text: (r) => (r.late ? t('mar.debt.days', { days: r.late }) : ''),
      cell: (r) =>
        r.late ? (
          <span className="text-danger">{t('mar.debt.days', { days: r.late })}</span>
        ) : (
          <span className="text-faint">—</span>
        ),
    },
    ...AGES.map((k): GridColumn<MgmtDebtRow> => ({
      key: k,
      label: t(`mar.debt.${k}`),
      type: 'money',
      width: 125,
      text: (r) => (r.ages[k] ? money(r.ages[k]) : ''),
      className: k === 'a2' || k === 'a3' ? 'text-danger' : undefined,
      total,
    })),
    {
      key: 'due',
      label: t('mar.debt.col.due'),
      type: 'date',
      width: 140,
      text: (r) => (r.due ? formatDateRu(r.due) : ''),
    },
    {
      key: 'count',
      label: t('mar.debt.col.count'),
      type: 'int',
      width: 95,
      text: (r) => String(r.count),
    },
    ...extraColumns<MgmtDebtRow>(t, [
      ...EXTRA_CONTRACTOR,
      ...EXTRA_SUPPLIER,
      ...(payView ? EXTRA_PERSON : []),
    ]),
  ];
}

function DebtGrid({
  side,
  win,
  onShow,
}: {
  side: DebtSide;
  win: MgmtOpen;
  onShow: (s: Shown) => void;
}) {
  const t = useT();
  const { search, clearSearch, access } = useShell();
  const payView = access.can('payView');
  const columns = useMemo(() => debtColumns(t, side, payView), [t, side, payView]);
  const visible0 = useMemo(
    () => [...(side === 'all' ? ['side'] : []), 'who', 'kind', 'sum', 'late'],
    [side],
  );
  const labels = useGridLabels('mar.debt.count');
  const view = useViewSettings('ma.debt');
  const extra = useMemo(() => ({ side }), [side]);
  const list = useListPage({
    gridKey: 'ma.debt',
    columns,
    audit: false,
    defaultVisible: visible0,
    settings: view.settings,
    defaultSort: SORT,
    search,
    enabled: view.ready,
    fetchPage: fetchDebts,
    extra,
  });
  const { params, visible } = list;
  const send = useCallback(
    () => mgmtApi.debts.export.$get({ query: { ...params, cols: visible.join(',') } }),
    [params, visible],
  );
  const exporter = useListExport(send);
  const loadValues = useMemo(() => debtValues(side), [side]);
  return (
    <DataGrid<MgmtDebtRow>
      columns={columns}
      defaultVisible={visible0}
      defaultSort={SORT}
      settings={view.settings}
      onSettingsChange={view.save}
      onResetView={() => void view.reset()}
      data={view.ready ? list.data : undefined}
      onPageChange={list.setPage}
      error={list.error}
      errorText={list.errorText}
      errorTextOf={list.errorTextOf}
      onRetry={list.retry}
      filters={list.filters}
      onFiltersChange={list.setFilters}
      loadValues={loadValues}
      search={search}
      onClearSearch={clearSearch}
      onExport={access.can('export') ? () => void exporter.run() : undefined}
      exporting={exporter.exporting}
      empty={<EmptyState icon="ok" title={t('mar.debt.empty')} />}
      rowKey={(r) => r.id}
      titleKey="who"
      label={t('mar.debt.sides')}
      labels={labels}
      onOpen={(r) => {
        const [only] = r.items;
        if (r.items.length === 1 && only && win.canOpen(only.target)) win.open(only.target);
        else onShow({ title: r.who, side: r.side, items: r.items });
      }}
    />
  );
}
