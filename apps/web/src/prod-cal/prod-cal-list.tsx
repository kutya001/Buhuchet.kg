'use client';

import {
  CALENDAR_DAY_COLUMNS,
  CALENDAR_DAY_SORT,
  formatDateRu,
  formatMomentRu,
  weekdayMondayFirst,
  type UiTextKey,
} from '@buhuchet/domain';
import { CalendarDaysList, ListValues, type CalendarDayRow } from '@buhuchet/shared';
import {
  DataGrid,
  EmptyState,
  Pill,
  type ActionEntry,
  type GridAudit,
  type GridColumn,
} from '@buhuchet/ui';
import { useCallback, useMemo } from 'react';
import { api, apiFailure } from '../api-client';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { useListExport } from '../lists/export';
import { useGridLabels } from '../lists/grid-labels';
import { useListPage, type FetchListPage } from '../lists/use-list-page';
import { useViewSettings } from '../lists/view-settings';
import { useShell } from '../shell/context';
import { KIND_PILL } from './prod-cal-data';

const GRID_KEY = 'prodcal.days';
const days = api.api['production-calendar'].days;
/** Ширины столбцов, px — как в прототипе (`pcal-days`). */
const WIDTHS: Readonly<Record<string, number>> = {
  date: 120,
  dow: 140,
  name: 320,
  kind: 220,
  moved: 170,
};

const kindText = (t: Translate, x: CalendarDayRow) => t(`prodcal.kind.${x.kind}`);

function dayColumns(t: Translate): GridColumn<CalendarDayRow>[] {
  const text: Readonly<Record<string, (x: CalendarDayRow) => string>> = {
    date: (x) => formatDateRu(x.date),
    dow: (x) => t(`pdicts.cal.dow.${weekdayMondayFirst(x.date)}` as UiTextKey),
    name: (x) => x.name || kindText(t, x),
    kind: (x) => kindText(t, x),
    moved: (x) => (x.moved ? formatDateRu(x.moved) : ''),
  };
  return CALENDAR_DAY_COLUMNS.map((c) => {
    const column: GridColumn<CalendarDayRow> = {
      key: c.key,
      label: t(c.label as UiTextKey),
      type: c.type,
      width: WIDTHS[c.key],
      text: text[c.key]!,
    };
    if (c.key === 'name') {
      column.cell = (x) => <span className="font-semibold">{text.name!(x)}</span>;
    }
    if (c.key === 'kind') {
      column.cell = (x) => <Pill {...KIND_PILL[x.kind]}>{kindText(t, x)}</Pill>;
    }
    return column;
  });
}

/** «Изменил» и «Изменено» — только администратору платформы: организации сервер их не отдаёт. */
const AUDIT: GridAudit<CalendarDayRow> = {
  createdBy: () => '',
  createdAt: () => '',
  updatedBy: (x) => x.updatedBy ?? '',
  updatedAt: (x) => (x.updatedAt ? formatMomentRu(new Date(x.updatedAt)) : ''),
};

/**
 * Вид «Список» (прототип grid `pcal-days`): особые дни года — всё, что отличается от обычной недели;
 * поиск, фильтры, группы и «В Excel» — как у всех списков. Нажатие открывает окно дня.
 */
export function DaysList({
  year,
  onOpen,
  actions,
}: {
  year: number;
  onOpen: (date: string) => void;
  actions?: (x: CalendarDayRow) => readonly ActionEntry[];
}) {
  const t = useT();
  const { search, clearSearch, access } = useShell();
  const labels = useGridLabels('pdicts.calendar_count');
  const columns = useMemo(() => dayColumns(t), [t]);
  const defaultVisible = useMemo(() => CALENDAR_DAY_COLUMNS.map((c) => c.key), []);
  const view = useViewSettings(GRID_KEY);
  const fetchPage: FetchListPage<CalendarDayRow> = useCallback(
    async (params) => {
      const res = await days.$get({ query: { ...params, year: String(year) } });
      if (!res.ok) throw await apiFailure(res);
      return CalendarDaysList.parse(await res.json());
    },
    [year],
  );
  const loadValues = useCallback(
    async (col: string, q?: string) => {
      const query = { col, year: String(year), ...(q ? { q } : {}) };
      const res = await days.values.$get({ query });
      if (!res.ok) throw await apiFailure(res);
      return ListValues.parse(await res.json());
    },
    [year],
  );
  const list = useListPage({
    gridKey: GRID_KEY,
    columns,
    defaultVisible,
    settings: view.settings,
    defaultSort: CALENDAR_DAY_SORT,
    search,
    enabled: view.ready,
    fetchPage,
  });
  const { params, visible } = list;
  const sendExport = useCallback(
    () => days.export.$get({ query: { ...params, year: String(year), cols: visible.join(',') } }),
    [params, visible, year],
  );
  const exporter = useListExport(sendExport);
  return (
    <DataGrid
      columns={columns}
      audit={access.admin ? AUDIT : undefined}
      defaultVisible={defaultVisible}
      defaultSort={CALENDAR_DAY_SORT}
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
      onExport={() => void exporter.run()}
      exporting={exporter.exporting}
      empty={<EmptyState icon="calendar" title={t('grid.empty')} />}
      rowKey={(x) => x.date}
      titleKey="name"
      label={t('prodcal.title')}
      labels={labels}
      onOpen={(x) => onOpen(x.date)}
      actions={actions ? (x) => [...actions(x)] : undefined}
    />
  );
}
