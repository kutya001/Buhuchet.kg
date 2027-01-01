'use client';

import type { MgmtContractorRow } from '@buhuchet/shared';
import { DataGrid, EmptyState, Note, type GridColumn } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { useT } from '../../l10n/provider';
import type { Translate } from '../../l10n/translate';
import { useListExport } from '../../lists/export';
import { useGridLabels } from '../../lists/grid-labels';
import { useListPage } from '../../lists/use-list-page';
import { useViewSettings } from '../../lists/view-settings';
import { useShell } from '../../shell/context';
import { mgmtApi } from '../cal/data';
import type { MgmtOpen } from '../cal/windows';
import { EXTRA_CONTRACTOR, extraColumn, extraColumns, money, QueryGate } from '../look';
import {
  contractorSummaryQuery,
  contractorValues,
  fetchContractorRows,
  periodQuery,
  type Period,
} from './data';
import { Formula, NoPayNote } from './parts';

function contractorColumns(t: Translate, payView: boolean): GridColumn<MgmtContractorRow>[] {
  const cash = (
    key: 'income' | 'work' | 'net',
    label: string,
    width: number,
  ): GridColumn<MgmtContractorRow> => ({
    key,
    label,
    type: 'money',
    width,
    text: (r) => (r[key] === null ? '' : money(r[key])),
    cell: (r) => (
      <span className={(r[key] ?? 0) < 0 ? 'text-danger' : undefined}>{money(r[key] ?? 0)}</span>
    ),
    total: money,
  });
  return [
    { key: 'name', label: t('mar.cp.name'), type: 'text', width: 280, text: (r) => r.name },
    {
      key: 'responsible',
      label: t('mac.c_resp'),
      type: 'enum',
      width: 150,
      text: (r) => r.responsible,
    },
    cash('income', t('mar.cp.income'), 120),
    ...(payView
      ? [
          cash('work', t('mar.cp.work'), 150),
          cash('net', t('mar.cp.net'), 120),
          {
            key: 'percent',
            label: t('mar.cp.percent'),
            type: 'int',
            width: 170,
            text: (r) => (r.percent === null ? '' : String(r.percent)),
          } satisfies GridColumn<MgmtContractorRow>,
        ]
      : []),
    ...extraColumns<MgmtContractorRow>(
      t,
      EXTRA_CONTRACTOR.filter((k) => k !== 'c_resp'),
    ),
    extraColumn('tariff', t('mar.cp.tariff'), 'money'),
    { ...extraColumn<MgmtContractorRow>('debt', t('mar.cp.debt'), 'money', 165), total: money },
    { ...extraColumn<MgmtContractorRow>('advance', t('mar.cp.advance'), 'money'), total: money },
    {
      ...extraColumn<MgmtContractorRow>('reports', t('mar.cp.reports'), 'int', 125),
      total: String,
    },
    { ...extraColumn<MgmtContractorRow>('tasks', t('mar.cp.tasks'), 'int', 125), total: String },
  ];
}

/** «По контрагентам» (прототип `maRepCp`): стоимость работы и остаток — с правом «Видеть зарплату всех». */
export function ContractorsReport({ period, win }: { period: Period; win: MgmtOpen }) {
  const t = useT();
  const { access } = useShell();
  const payView = access.can('payView');
  const query = useQuery(contractorSummaryQuery(periodQuery(period)));
  return (
    <>
      <QueryGate query={query}>
        {(data) => (
          <>
            {payView ? (
              <NoPayNote months={data.noPay} text="mar.rep.no_pay_cp" />
            ) : (
              <Note icon="lock">{t('mar.cp.locked')}</Note>
            )}
            <Formula
              parts={[
                { id: 'income', label: t('mar.cp.income'), value: data.income },
                ...(data.work !== null && data.net !== null
                  ? [
                      {
                        id: 'work',
                        label: t('mar.cp.work'),
                        value: data.work,
                        sign: '−' as const,
                      },
                      {
                        id: 'net',
                        label: t('mar.cp.net'),
                        value: data.net,
                        sign: '=' as const,
                        tone: data.net < 0 ? ('bad' as const) : ('ok' as const),
                        sub: data.loss ? t('mar.cp.loss', { count: data.loss }) : undefined,
                      },
                    ]
                  : []),
              ]}
            />
          </>
        )}
      </QueryGate>
      <ContractorsGrid
        key={`${period.year}-${period.month ?? ''}`}
        period={period}
        payView={payView}
        win={win}
      />
    </>
  );
}

function ContractorsGrid({
  period,
  payView,
  win,
}: {
  period: Period;
  payView: boolean;
  win: MgmtOpen;
}) {
  const t = useT();
  const { search, clearSearch, access } = useShell();
  const { year, month } = period;
  const columns = useMemo(() => contractorColumns(t, payView), [t, payView]);
  const visible0 = useMemo(
    () => ['name', 'responsible', 'income', ...(payView ? ['work', 'net'] : [])],
    [payView],
  );
  const sort = useMemo(
    () => ({ key: payView ? 'net' : 'income', dir: 'desc' as const }),
    [payView],
  );
  const extra = useMemo(
    () => periodQuery({ year, month }) as Record<string, string>,
    [year, month],
  );
  const labels = useGridLabels('mar.cp.count');
  const view = useViewSettings('ma.cp');
  const list = useListPage({
    gridKey: 'ma.cp',
    columns,
    audit: false,
    defaultVisible: visible0,
    settings: view.settings,
    defaultSort: sort,
    search,
    enabled: view.ready,
    fetchPage: fetchContractorRows,
    extra,
  });
  const { params, visible } = list;
  const send = useCallback(
    () =>
      mgmtApi.reports.contractors.export.$get({
        query: { ...params, ...periodQuery({ year, month }), cols: visible.join(',') },
      }),
    [params, visible, year, month],
  );
  const exporter = useListExport(send);
  const loadValues = useMemo(() => contractorValues(periodQuery({ year, month })), [year, month]);
  const open = access.can('cpView');
  return (
    <DataGrid<MgmtContractorRow>
      columns={columns}
      defaultVisible={visible0}
      defaultSort={sort}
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
      empty={<EmptyState icon="building" title={t('mar.cp.empty')} />}
      rowKey={(r) => r.id}
      titleKey="name"
      label={t('mar.rep.cp')}
      labels={labels}
      onOpen={open ? (r) => win.open({ kind: 'contractor', id: r.id, tab: 'fee' }) : undefined}
    />
  );
}
