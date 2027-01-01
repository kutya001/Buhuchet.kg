'use client';

import { formatCount, formatSom, monthLabel } from '@buhuchet/domain';
import { ClosingList, ListValues, type ClosingRow } from '@buhuchet/shared';
import { DataGrid, EmptyState, Plate, Plates } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useEffectEvent, useMemo } from 'react';
import { api, apiFailure } from '../../api-client';
import { useT } from '../../l10n/provider';
import { useListExport } from '../../lists/export';
import { useGridLabels } from '../../lists/grid-labels';
import { useModuleStats } from '../../lists/stats';
import { useListPage, type FetchListPage } from '../../lists/use-list-page';
import { useViewSettings } from '../../lists/view-settings';
import { useShell } from '../../shell/context';
import { useClosingActions } from './close-actions';
import { CLOSE_DEFAULT_SORT, CLOSE_DEFAULT_VISIBLE, closeColumns } from './close-columns';
import { closingSummaryQuery } from './close-data';

const GRID = 'ma.close';

/**
 * «Учёт» → «Закрытие месяца» (доработки 01.01.2027, Н1–Н10, О1–О8; прототип v229 `renderMaClose`): плашки по кнопке
 * «Статистика» и таблица — документ на месяц. «Добавить» → «Закрытие месяца» сразу открывает документ за самый ранний
 * незакрытый месяц: месяц не спрашивается.
 */
export function MgmtClose() {
  const t = useT();
  const { search, clearSearch, access, addRequest, clearAddRequest } = useShell();
  const labels = useGridLabels('mac.count');
  const stats = useModuleStats('ma');
  const view = useViewSettings(GRID);
  const { data: s } = useQuery(closingSummaryQuery);
  const closing = useClosingActions();
  const canClose = access.can('maClose');
  const clients = access.can('finView') && access.feature('taxpay');
  const columns = useMemo(() => closeColumns(t, clients), [t, clients]);

  const request = addRequest?.moduleId === 'ma' && addRequest.actionId === 'closing';
  const start = useEffectEvent(() => closing.create());
  useEffect(() => {
    if (!request) return;
    start();
    clearAddRequest();
  }, [request, clearAddRequest]);

  const fetchPage = useCallback<FetchListPage<ClosingRow>>(async (params) => {
    const res = await api.api.mgmt.closings.$get({ query: params });
    if (!res.ok) throw await apiFailure(res);
    return ClosingList.parse(await res.json());
  }, []);
  const loadValues = useCallback(async (col: string, q?: string) => {
    const res = await api.api.mgmt.closings.values.$get({ query: q ? { col, q } : { col } });
    if (!res.ok) throw await apiFailure(res);
    return ListValues.parse(await res.json());
  }, []);
  const list = useListPage({
    gridKey: GRID,
    columns,
    defaultVisible: CLOSE_DEFAULT_VISIBLE,
    settings: view.settings,
    defaultSort: CLOSE_DEFAULT_SORT,
    search,
    enabled: view.ready,
    fetchPage,
  });
  const { params, visible } = list;
  const exporter = useListExport(
    useCallback(
      () => api.api.mgmt.closings.export.$get({ query: { ...params, cols: visible.join(',') } }),
      [params, visible],
    ),
  );

  return (
    <div className="flex flex-col gap-3.5">
      <Plates shown={stats.shown}>
        <Plate
          id="now"
          icon="calendar"
          color={s?.progress.ready ? 'green' : 'yellow'}
          label={s ? t('mac.plate.now', { month: monthLabel(s.month) }) : ''}
          value={s ? t('mac.of', { n: s.progress.done, total: s.progress.total }) : ''}
          sub={t(s?.progress.ready ? 'mac.plate.ready' : 'mac.plate.not_ready')}
          onClick={
            s?.closingId
              ? () => closing.openDoc(s.closingId!)
              : s && canClose
                ? closing.create
                : undefined
          }
        />
        <Plate
          id="closed"
          icon="lock"
          color="blue"
          label={t('mac.plate.closed')}
          value={s ? formatCount(s.closed) : ''}
          sub={
            s?.lastClosed
              ? t('mac.plate.last', { month: monthLabel(s.lastClosed) })
              : t('mac.plate.none')
          }
        />
        <Plate
          id="net"
          icon="scale"
          color="green"
          label={t('mac.plate.net')}
          value={s ? formatSom(s.net, 'auto') : ''}
          unit={t('report.plate.som')}
          sub={t('mac.plate.net_sub')}
        />
        <Plate
          id="reports"
          icon="file"
          color="purple"
          label={t('mac.plate.reports')}
          value={s ? formatCount(s.reports) : ''}
          sub={t('mac.plate.reports_sub')}
        />
      </Plates>
      <DataGrid
        columns={columns}
        defaultVisible={CLOSE_DEFAULT_VISIBLE}
        defaultSort={CLOSE_DEFAULT_SORT}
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
        empty={
          <EmptyState
            icon="lock"
            title={t('mac.empty')}
            actions={
              canClose
                ? [
                    {
                      id: 'add',
                      icon: 'plus',
                      label: t('mac.empty_add'),
                      primary: true,
                      onClick: closing.create,
                    },
                  ]
                : []
            }
          />
        }
        rowKey={(r) => r.id}
        titleKey="doc"
        label={t('tab.ma.close')}
        labels={labels}
        actions={closing.actions}
        onOpen={(r) => closing.openDoc(r.id)}
      />
      {closing.dialogs}
    </div>
  );
}
