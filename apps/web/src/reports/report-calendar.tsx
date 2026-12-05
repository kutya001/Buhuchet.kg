'use client';

import { bishkekDate, calSliceQuery, type CalSliceQuery } from '@buhuchet/domain';
import { ListValues, ReportList, type ReportRow } from '@buhuchet/shared';
import { DataGrid, EmptyState, PHONE_QUERY, useMediaQuery } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { api, apiFailure } from '../api-client';
import { Calendar } from '../calendar/calendar';
import { rangeLabel } from '../calendar/calendar-model';
import type { CalendarOpeners, SliceSel } from '../calendar/calendar-slice';
import { useCalendar } from '../calendar/use-calendar';
import { useT } from '../l10n/provider';
import { useListExport } from '../lists/export';
import { useGridLabels } from '../lists/grid-labels';
import { useListPage, type FetchListPage } from '../lists/use-list-page';
import { useViewSettings } from '../lists/view-settings';
import { useShell } from '../shell/context';
import { useMassAssign } from './mass-assign';
import { useReportActions, useReportAddRequest, type ReportActions } from './report-actions';
import {
  REPORT_AUDIT,
  REPORT_DEFAULT_SORT,
  reportColumns,
  reportShortCard,
  reportDefaultVisible,
  reportTone,
} from './report-columns';
import { reportSummaryQuery } from './reports-data';
import { useReportKanban } from './use-report-board';

/* Повторов и задач в «Отчетах для сдачи» нет — их строки сюда не попадают. */
const none = () => undefined;

/**
 * Вкладка «Календарь» «Отчетов для сдачи» (доработки 29.11.2026, блок 10; прототип modules/reports.js,
 * `renderCalendar` → `calRender(body, 'rep')`; видна при включённой функции «Календарь отчётов»): общий
 * календарь места `rep` — месяц, неделя, день или список, «Фильтры», «Праздники»; в срезе дня, недели
 * или месяца — таблица отчётов среза со столбцами, массовыми действиями и «В Excel», под ней — «Прогноз
 * отчётов · предварительно».
 */
export function ReportCalendarTab() {
  const cal = useCalendar('rep', bishkekDate(new Date()));
  const reports = useReportActions();
  const mass = useMassAssign();
  useReportAddRequest({ adhoc: reports.newReport, mass: mass.open });
  const open: CalendarOpeners = {
    report: (id) => reports.openCard({ id }),
    task: none,
    series: none,
  };
  const f = cal.st?.f;
  return (
    <div data-report-calendar="" className="min-w-0">
      <Calendar
        cal={cal}
        open={open}
        grid={(sel) =>
          f ? (
            <ReportSliceList
              key={`${sel.from}:${sel.to}`}
              sel={sel}
              q={calSliceQuery('rep', f, sel.from, sel.to)}
              reports={reports}
            />
          ) : null
        }
      />
      {mass.dialog}
      {reports.dialogs}
    </div>
  );
}

/**
 * Отчёты среза (прототип `repGrid(g, 'rep-cal', …)`: строки тех же событий, что в клетках, — сроки сдачи
 * и оплаты периода по «Фильтрам» календаря и просроченное у среза с сегодняшним днём; отбирает сервер
 * теми же правилами): общий список со своим видом, поиском, фильтрами, «В Excel» и массовой «Отметить
 * сданными».
 */
function ReportSliceList({
  sel,
  q,
  reports,
}: {
  sel: SliceSel;
  q: CalSliceQuery;
  reports: ReportActions;
}) {
  const t = useT();
  const labels = useGridLabels('report.count');
  const phone = useMediaQuery(PHONE_QUERY);
  const { search, clearSearch, access } = useShell();
  const summary = useQuery(reportSummaryQuery);
  const taxpay = access.feature('taxpay');
  const stepQuick = reports.quick;
  const columns = useMemo(
    () =>
      reportColumns(t, {
        waiting: false,
        confirm: access.reportConfirm,
        waitDays: summary.data?.waitDays ?? 3,
        phone,
        taxpay,
        quick: stepQuick,
      }),
    [t, access.reportConfirm, summary.data?.waitDays, phone, taxpay, stepQuick],
  );
  // Телефон (прототип v141): короткая карточка отчёта.
  const phoneCard = useMemo(
    () => reportShortCard(t, { confirm: access.reportConfirm, quick: stepQuick }),
    [t, access.reportConfirm, stepQuick],
  );
  const defaultVisible = useMemo(() => reportDefaultVisible(false, taxpay), [taxpay]);
  const view = useViewSettings('reports.calendar');
  const qKey = JSON.stringify(q);
  const extra = useMemo(
    () => ({
      tab: 'calendar' as const,
      quick: 'all' as const,
      ...(JSON.parse(qKey) as CalSliceQuery),
    }),
    [qKey],
  );
  const fetchPage = useCallback<FetchListPage<ReportRow>>(async (params) => {
    const res = await api.api.reports.$get({ query: params });
    if (!res.ok) throw await apiFailure(res);
    return ReportList.parse(await res.json());
  }, []);
  const loadValues = useCallback(
    async (col: string, search?: string) => {
      const query = { col, ...extra };
      const res = await api.api.reports.values.$get({
        query: search ? { ...query, q: search } : query,
      });
      if (!res.ok) throw await apiFailure(res);
      return ListValues.parse(await res.json());
    },
    [extra],
  );
  const kanban = useReportKanban(reports.drop);
  const list = useListPage({
    gridKey: 'reports.calendar',
    columns,
    defaultVisible,
    settings: view.settings,
    defaultSort: REPORT_DEFAULT_SORT,
    search,
    enabled: view.ready,
    fetchPage,
    extra,
    kanban,
  });
  const { params, visible } = list;
  const sendExport = useCallback(
    () => api.api.reports.export.$get({ query: { ...params, cols: visible.join(',') } }),
    [params, visible],
  );
  const exporter = useListExport(sendExport);

  return (
    <div data-calendar-list={`${sel.from}:${sel.to}`}>
      <DataGrid
        columns={columns}
        audit={REPORT_AUDIT}
        defaultVisible={defaultVisible}
        defaultSort={REPORT_DEFAULT_SORT}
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
        empty={<EmptyState icon="calendar" title={t('cal.grid.rep_empty')} />}
        rowKey={(r) => r.id}
        titleKey="cp"
        phoneCard={phoneCard}
        kanban={kanban}
        rowTone={reportTone}
        label={rangeLabel(t, sel.from, sel.to)}
        labels={labels}
        actions={reports.actions}
        onOpen={reports.openCard}
        bulk={reports.bulk('calendar')}
      />
    </div>
  );
}
