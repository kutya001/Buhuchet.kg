'use client';

import { bishkekDate, calSliceQuery, type CalSliceQuery, type ListSort } from '@buhuchet/domain';
import { ListValues, TaskList, type TaskListRow } from '@buhuchet/shared';
import { DataGrid, EmptyState } from '@buhuchet/ui';
import { useCallback, useMemo } from 'react';
import { api, apiFailure } from '../api-client';
import { Calendar } from '../calendar/calendar';
import { rangeLabel } from '../calendar/calendar-model';
import { useCalendarSeries } from '../calendar/calendar-series';
import type { CalendarOpeners, SliceSel } from '../calendar/calendar-slice';
import { useCalendar } from '../calendar/use-calendar';
import { useT } from '../l10n/provider';
import { useListExport } from '../lists/export';
import { useGridLabels } from '../lists/grid-labels';
import { useListPage, type FetchListPage } from '../lists/use-list-page';
import { useViewSettings } from '../lists/view-settings';
import { useShell } from '../shell/context';
import { useTaskActions } from './task-actions';
import {
  TASK_AUDIT,
  TASK_DEFAULT_VISIBLE,
  taskColumns,
  taskStripe,
  taskTone,
} from './task-columns';
import { useTaskAddRequest } from './tasks-list';

type TaskActions = ReturnType<typeof useTaskActions>;

/** Таблица среза — по сроку, ближайшие сверху (прототип `calMount`: `sort: { key: 'date', dir: 1 }`). */
const SLICE_SORT: ListSort = { key: 'date', dir: 'asc' };

/**
 * «Задачи» → «Календарь» (доработки 29.11.2026, блок 11; прототип modules/tasks.js, `renderTasks` →
 * `calRender(body, 'task')`): общий календарь места `task` — задачи и будущие повторы, «Фильтры»
 * («Мои», «Поставленные мной», исполнитель, контрагент или «Общие задачи», категория); «+ Задача» на
 * выбранный день; в срезе — таблица задач среза, под ней — «Повторы».
 */
export function TasksCalendarTab() {
  const cal = useCalendar('task', bishkekDate(new Date()));
  const tasks = useTaskActions();
  const series = useCalendarSeries(cal.today, tasks.openById);
  useTaskAddRequest(() => tasks.newTask());
  const open: CalendarOpeners = {
    report: () => undefined,
    task: tasks.openById,
    series: (id) => {
      const row = cal.data?.series.find((x) => x.id === id);
      if (row) series.open(row);
    },
    newTask: (date) => tasks.newTask({ date }),
  };
  const f = cal.st?.f;
  return (
    <div data-tasks-calendar="" className="min-w-0">
      <Calendar
        cal={cal}
        open={open}
        grid={(sel) =>
          f ? (
            <TaskSliceList
              key={`${sel.from}:${sel.to}`}
              sel={sel}
              q={calSliceQuery('task', f, sel.from, sel.to)}
              tasks={tasks}
            />
          ) : null
        }
      />
      {series.node}
      {tasks.dialogs}
    </div>
  );
}

/**
 * Задачи среза (прототип `grid(g, { id: 'tasks-cal', … })`): те же задачи, что в клетках, — срок в
 * периоде по «Фильтрам» календаря и просроченные у среза с сегодняшним днём; отбирает сервер теми же
 * правилами и с той же видимостью. Общий список со своим видом, поиском, фильтрами и «В Excel».
 */
function TaskSliceList({ sel, q, tasks }: { sel: SliceSel; q: CalSliceQuery; tasks: TaskActions }) {
  const t = useT();
  const labels = useGridLabels('task.count');
  const { search, clearSearch, access, acting } = useShell();
  const columns = useMemo(() => taskColumns(t, acting), [t, acting]);
  const view = useViewSettings('tasks.cal');
  const qKey = JSON.stringify(q);
  const extra = useMemo(
    () => ({ tab: 'cal' as const, ...(JSON.parse(qKey) as CalSliceQuery) }),
    [qKey],
  );
  const fetchPage = useCallback<FetchListPage<TaskListRow>>(async (params) => {
    const res = await api.api.tasks.$get({ query: params });
    if (!res.ok) throw await apiFailure(res);
    return TaskList.parse(await res.json());
  }, []);
  const loadValues = useCallback(
    async (col: string, search?: string) => {
      const query = { col, ...extra };
      const res = await api.api.tasks.values.$get({
        query: search ? { ...query, q: search } : query,
      });
      if (!res.ok) throw await apiFailure(res);
      return ListValues.parse(await res.json());
    },
    [extra],
  );
  const list = useListPage({
    gridKey: 'tasks.cal',
    columns,
    defaultVisible: TASK_DEFAULT_VISIBLE,
    settings: view.settings,
    defaultSort: SLICE_SORT,
    search,
    enabled: view.ready,
    fetchPage,
    extra,
  });
  const { params, visible } = list;
  const sendExport = useCallback(
    () => api.api.tasks.export.$get({ query: { ...params, cols: visible.join(',') } }),
    [params, visible],
  );
  const exporter = useListExport(sendExport);

  return (
    <div data-calendar-list={`${sel.from}:${sel.to}`}>
      <DataGrid
        columns={columns}
        audit={TASK_AUDIT}
        defaultVisible={TASK_DEFAULT_VISIBLE}
        defaultSort={SLICE_SORT}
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
        empty={<EmptyState icon="ok" title={t('cal.grid.task_empty')} />}
        rowKey={(r) => r.id}
        titleKey="title"
        rowTone={taskTone}
        rowStripe={taskStripe}
        label={rangeLabel(t, sel.from, sel.to)}
        labels={labels}
        actions={tasks.actions}
        onOpen={tasks.openCard}
      />
    </div>
  );
}
