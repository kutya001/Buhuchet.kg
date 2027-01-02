'use client';

import { formatCount, pluralForm } from '@buhuchet/domain';
import type { GridLabels } from '@buhuchet/ui';
import { useMemo } from 'react';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';

/** Ключи числа записей в трёх формах: `grid.count` — «записей», `staff.count` — «сотрудников». */
export type CountKey =
  | 'grid.count'
  | 'mar.pf.count'
  | 'mar.state.count'
  | 'ma.op.count_in'
  | 'ma.op.count_out'
  | 'ma.op.count_tr'
  | 'mar.debt.count'
  | 'mar.cp.count'
  | 'cp.count'
  | 'report.count'
  | 'staff.count'
  | 'pay.count.doc'
  | 'pay.count.docp'
  | 'pay.count.timep'
  | 'pay.count.list'
  | 'pay.count.out'
  | 'pay.count.time'
  | 'roles.count'
  | 'task.count'
  | 'task.series.count'
  | 'fin.j.count'
  | 'fin.r.count'
  | 'fin.b.count'
  | 'staff.bonus.rec'
  | 'proj.count'
  | 'kpi.period.count'
  | 'kpi.missing.count'
  | 'mac.count'
  | 'files.count'
  | 'files.sent.count'
  | 'afiles.count'
  | 'accounts.count'
  | 'orgs.count'
  | 'orgs.card.repm.count'
  | 'subs.count'
  | 'subs.kinds.count'
  | 'site.ap.count'
  | 'site.sa.count'
  | 'site.sa.cmp_count'
  | 'site.sa.tpl_count'
  | 'leads.count'
  | 'locale.count'
  | 'dicts.count'
  | 'dicts.platform.count'
  | 'pdicts.count'
  | 'pdicts.taxes_count'
  | 'pdicts.en_rates_count'
  | 'pdicts.property_rates_count'
  | 'pdicts.lawacts_count'
  | 'pdicts.smz_count'
  | 'pdicts.bik_count'
  | 'pdicts.bases_count'
  | 'pdicts.regimes_count'
  | 'pdicts.types_count'
  | 'pdicts.benefits_count'
  | 'pdicts.phones_count'
  | 'pdicts.calendar_count'
  | 'pdicts.ugns_count'
  | 'pdicts.gked.codes'
  | 'pdicts.perms_count'
  | 'pdicts.loads.count'
  | 'pdicts.req.count'
  | 'kbadm.steps_count'
  | 'kbadm.arts_count'
  | 'news.count'
  | 'video.count'
  | 'video.views.count'
  | 'tdocs.count'
  | 'tdocs.tables.count'
  | 'tdocs.fields.count'
  | 'tdocs.enums.count'
  | 'tdocs.fns.count'
  | 'tdocs.mods.count'
  | 'runs.jobs.count'
  | 'runs.count'
  | 'tgadm.count'
  | 'ai.adm.count'
  | 'ai.log.count'
  | 'dm.tok.count'
  | 'dm.lnk.count'
  | 'dm.log.count'
  | 'dm.tpl.count'
  | 'dm.out.count'
  | 'rq.count'
  | 'ma.op.count'
  | 'ma.sup.count'
  | 'ma.cat.count'
  | 'ma.accs.count';

/** Тексты списка из словаря; число записей — в форме для числа (1 сотрудник, 2 сотрудника, 5 сотрудников). */
export function gridLabels(t: Translate, count: CountKey): GridLabels {
  return {
    count: (n) => t(`${count}.${pluralForm(n)}`, { n }),
    view: t('grid.view'),
    table: t('grid.table'),
    cards: t('grid.cards'),
    kanban: t('grid.kanban'),
    kanbanHint: t('grid.kanban_hint'),
    boardBy: (name) => t('grid.board.by', { name }),
    boardByHint: t('grid.board.by_hint'),
    boardFields: t('grid.board.fields'),
    boardFieldsHint: t('grid.board.fields_hint'),
    boardFieldsName: t('grid.board.fields_name'),
    boardColumn: (name, n) => t('grid.board.column', { name, n: formatCount(n) }),
    boardEmpty: t('grid.board.empty'),
    boardMore: (n, left) => t('grid.board.more', { n, left: formatCount(left) }),
    boardCut: (n, total) => t('grid.board.cut', { n, total: formatCount(total) }),
    boardHow: t('grid.board.how'),
    boardTipDrag: t('grid.board.tip_drag'),
    boardTipMenu: t('grid.board.tip_menu'),
    boardMove: t('grid.board.move'),
    sort: t('grid.sort'),
    sortAsc: t('grid.sort_asc'),
    sortDesc: t('grid.sort_desc'),
    sortNone: t('grid.sort_none'),
    filterN: (n) => t('grid.filter_n', { n }),
    more: t('grid.more'),
    moreHint: t('grid.more_hint'),
    boardColumns: t('grid.board.columns'),
    shownOf: (n, total) => t('grid.shown_of', { n, total }),
    density: t('grid.density'),
    selectMany: t('grid.select_many'),
    columns: t('grid.columns'),
    columnsHint: t('grid.columns_hint'),
    system: t('grid.system'),
    moveUp: t('grid.move_up'),
    moveDown: t('grid.move_down'),
    dragHint: t('grid.drag_hint'),
    viewOptions: t('grid.view_options'),
    viewOptionsHint: t('grid.view_options_hint'),
    densityNormal: t('grid.density_normal'),
    densityCompact: t('grid.density_compact'),
    widthFull: t('grid.width_full'),
    widthCenter: t('grid.width_center'),
    resetView: t('grid.reset_view'),
    resetViewSub: t('grid.reset_view_sub'),
    perRow: (n) => t('grid.per_row', { n: n ? String(n) : t('grid.per_row_auto') }),
    perRowHint: t('grid.per_row_hint'),
    perRowMenu: (n) => t('grid.per_row_menu', { n: n ? String(n) : t('grid.per_row_auto') }),
    perRowAny: t('grid.per_row_any'),
    perRowAnySub: t('grid.per_row_any_sub'),
    perRowN: (n) => t(`grid.per_row_n.${pluralForm(n)}`, { n }),
    colsQuick: t('grid.cols_quick'),
    colsAll: t('grid.cols_all'),
    colsNone: t('grid.cols_none'),
    colsNoneHint: t('grid.cols_none_hint'),
    colsDefault: t('grid.cols_default'),
    colsDefaultHint: t('grid.cols_default_hint'),
    sortBy: (label) => t('grid.sort_by', { label }),
    columnWidth: t('grid.column_width'),
    actions: t('grid.actions'),
    // «1–5 000 из 8 200» — с разрядами (прототип v139 ui/grid.js `.gfoot`, ТЗ «Все записи»).
    shown: (from, to, total) =>
      t('grid.range', { from: formatCount(from), to: formatCount(to), total: formatCount(total) }),
    perPage: t('grid.per_page'),
    allRows: t('grid.all_rows'),
    prev: t('grid.prev'),
    next: t('grid.next'),
    loadError: t('grid.load_error'),
    loadErrorText: t('grid.load_error_text'),
    retry: t('grid.retry'),
    totalByFilter: (n) => t('grid.total_by_filter', { n }),
    selected: (n) => t('grid.selected', { n }),
    clearSelection: t('grid.clear_selection'),
    selectAll: t('grid.select_all'),
    selectRow: t('grid.select_row'),
    selectCard: t('grid.select_card'),
    createdBy: t('grid.col.created_by'),
    updatedBy: t('grid.col.updated_by'),
    createdAt: t('grid.col.created_at'),
    updatedAt: t('grid.col.updated_at'),
    createdLine: (text) => t('grid.created_line', { text }),
    updatedLine: (text) => t('grid.updated_line', { text }),
    notFound: t('grid.not_found'),
    resetFilters: t('grid.reset_filters'),
    filter: t('grid.filter'),
    filterOf: (label) => t('grid.filter_of', { label }),
    filterContains: t('grid.filter_contains'),
    filterFrom: t('grid.filter_from'),
    filterTo: t('grid.filter_to'),
    filterBounds: t('grid.filter_bounds'),
    filterSince: t('grid.filter_since'),
    filterUntil: t('grid.filter_until'),
    filterBadNumber: t('grid.filter_bad_number'),
    filterFind: t('grid.filter_find'),
    filterFindDigits: t('cpsel.placeholder'),
    filterAll: t('grid.filter_all'),
    empty: t('grid.filter_empty'),
    filterLoading: t('grid.filter_loading'),
    filterLoadError: t('grid.filter_load_error'),
    filterMore: (n, total) =>
      t('grid.filter_more', { n: formatCount(n), total: formatCount(total) }),
    filterTooMany: t('grid.filter_too_many'),
    clear: t('grid.clear'),
    apply: t('grid.apply'),
    groupByColumn: t('grid.group_by_column'),
    ungroupColumn: t('grid.ungroup_column'),
    groupReplaced: t('grid.group_replaced'),
    group: t('grid.group'),
    groupN: (n) => t('grid.group_n', { n }),
    groupButtonHint: t('grid.group_button_hint'),
    groupLevel1: t('grid.group_level1'),
    groupLevel2: t('grid.group_level2'),
    groupNone: t('grid.group_none'),
    groupAggs: t('grid.group_aggs'),
    groupHint: t('grid.group_hint'),
    groupRemove: t('grid.group_remove'),
    aggNone: t('grid.agg.none'),
    agg: {
      sum: t('grid.agg.sum'),
      avg: t('grid.agg.avg'),
      min: t('grid.agg.min'),
      max: t('grid.agg.max'),
      count: t('grid.agg.count'),
    },
    groupsShown: (groups, total) => t('grid.groups_shown', { groups, total }),
    expandAll: t('grid.expand_all'),
    collapseAll: t('grid.collapse_all'),
    expandAllHint: t('grid.expand_all_hint'),
    collapseAllHint: t('grid.collapse_all_hint'),
    chipGroup: t('grid.chip_group'),
    chipSearch: t('grid.chip_search'),
    chipFrom: (v) => t('grid.chip_from', { v }),
    chipTo: (v) => t('grid.chip_to', { v }),
    chipSince: (v) => t('grid.chip_since', { v }),
    chipUntil: (v) => t('grid.chip_until', { v }),
    chipMore: (n) => t('grid.chip_more', { n }),
    chipAll: t('grid.chip_all'),
    chipMatch: (q) => t('grid.chip_match', { q }),
    chipExcept: (v) => t('grid.chip_except', { v }),
    chipExceptMatch: (q) => t('grid.chip_except_match', { q }),
    ungroup: t('grid.ungroup'),
    clearSearch: t('grid.clear_search'),
    removeFilter: t('grid.remove_filter'),
    resetAll: t('grid.reset_all'),
    excel: t('grid.excel'),
    excelHint: t('grid.excel_hint'),
  };
}

export function useGridLabels(count: CountKey = 'grid.count'): GridLabels {
  const t = useT();
  return useMemo(() => gridLabels(t, count), [t, count]);
}
