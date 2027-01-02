'use client';

import {
  formatCount,
  formatDateRu,
  formatSom,
  type GridKey,
  type ListSort,
  type UiTextKey,
} from '@buhuchet/domain';
import { ListValues, ReportList, type ReportQuick, type ReportRow } from '@buhuchet/shared';
import {
  buttonClass,
  DataGrid,
  EmptyState,
  Icon,
  Note,
  PHONE_QUERY,
  Plate,
  Plates,
  useMediaQuery,
  type PlateProps,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useEffectEvent, useMemo, useSyncExternalStore } from 'react';
import { api, apiFailure } from '../api-client';
import { typeSettingsQuery } from '../dicts/dicts-data';
import { useTaxPick } from '../dicts/tax-pick';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { useListExport } from '../lists/export';
import { useGridLabels } from '../lists/grid-labels';
import { usePresetFilters } from '../lists/preset';
import { useModuleStats } from '../lists/stats';
import { useListPage, type FetchListPage } from '../lists/use-list-page';
import { useViewSettings } from '../lists/view-settings';
import { dropAddressParam, linkedRecordId } from '../record-link';
import { useShell } from '../shell/context';
import { moduleHref, tabHref } from '../shell/modules';
import { withActing } from '../staff/acting';
import { PastReportsButton } from './past-button';
import { useMassAssign } from './mass-assign';
import { useReportActions, useReportAddRequest } from './report-actions';
import { isPlateFilter, plateFilters, type PlateFilter } from './report-plates';
import {
  REPORT_AUDIT,
  REPORT_DEFAULT_SORT,
  reportColumns,
  reportShortCard,
  reportDefaultVisible,
  reportTone,
} from './report-columns';
import { noTypesHint, reportSummaryQuery, type ReportListTab } from './reports-data';
import { useReportKanban } from './use-report-board';

/**
 * Быстрый фильтр «Все / Сдать / Уплатить» (прототип `S.repAct`): один на все вкладки модуля, до
 * перезагрузки страницы — соседняя вкладка при свайпе показывает тот же выбор.
 */
let quickNow: ReportQuick = 'all';
const quickListeners = new Set<() => void>();
const quickStore = {
  subscribe: (listener: () => void) => {
    quickListeners.add(listener);
    return () => void quickListeners.delete(listener);
  },
  get: () => quickNow,
  set: (q: ReportQuick) => {
    quickNow = q;
    for (const listener of quickListeners) listener();
  },
};

const QUICK: readonly ReportQuick[] = ['all', 'sub', 'pay'];

/** Выбор быстрого фильтра — общий для вкладок модуля, в том числе «По месяцам». */
export function useReportQuick(): ReportQuick {
  return useSyncExternalStore(quickStore.subscribe, quickStore.get, () => 'all' as const);
}

/**
 * Плашки «Все / Сдать / Уплатить» с числами (прототип `.chipsel.actq`). Стоят в панели над списком, в
 * начале ряда с «Таблица / Карточки / Доска» (`toolLead` списка; доработки 29.11.2026, «Отчеты для
 * сдачи», п. 2; прототип v176 `.glead .actq`): одной строкой, на телефоне — первой строкой панели с
 * прокруткой вбок.
 */
export function ReportQuickChips({
  quick,
  counts,
}: {
  quick: ReportQuick;
  counts: Readonly<Record<ReportQuick, number>> | undefined;
}) {
  const t = useT();
  return (
    <div
      role="group"
      aria-label={t('report.quick.label')}
      data-report-quick=""
      className="flex min-w-0 flex-nowrap gap-1.5 max-md:overflow-x-auto max-md:[scrollbar-width:none]"
    >
      {QUICK.map((q) => {
        const on = q === quick;
        return (
          <button
            key={q}
            type="button"
            data-quick={q}
            aria-pressed={on}
            onClick={() => quickStore.set(q)}
            className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-[11px] py-1 text-[12.5px] whitespace-nowrap max-md:min-h-[34px] font-[550] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${on ? 'border-transparent bg-accent text-on-accent shadow-cta' : 'border-line bg-raised text-muted'}`}
          >
            {t(`report.quick.${q}`)}
            {counts ? (
              <span className="ml-1 tabular-nums opacity-70">{formatCount(counts[q])}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** «октябрь 2026», «за октябрь» — название месяца строчными (прототип ymLabel, MONTHS). */
export function monthName(t: Translate, month: string): string {
  return t(`report.month.${Number(month.slice(5, 7))}` as UiTextKey).toLowerCase();
}

/**
 * Пустое состояние «Подключите виды отчётов» (ТЗ «Первый запуск организации», экран 6: опросник
 * пропущен; прототип modules/tax-pick.js, `txNote`): пока в организации нет ни одного подключённого
 * вида, над плашками — подсказка и «Выбрать налоги» (окно «Выбор налогов», как «Подключить из
 * каталога»), без права «Вести справочники организации» — «Подключает владелец».
 */
export function NoTypesNote() {
  const t = useT();
  const { access } = useShell();
  const settings = useQuery(typeSettingsQuery);
  const pick = useTaxPick();
  const hint = settings.data ? noTypesHint(settings.data.items, access.can('dicts')) : null;
  if (!hint) return null;
  return (
    <div data-report-no-types="">
      <Note icon="book" center>
        <div className="flex items-center gap-[9px]">
          <span className="min-w-0 grow">
            <b>{t('report.no_types.title')}</b> {t('report.no_types.text')}
          </span>
          {hint === 'pick' ? (
            <button
              type="button"
              className={`${buttonClass('cta', 'sm')} shrink-0`}
              onClick={pick.open}
            >
              <Icon name="plus" size="sm" />
              {t('report.no_types.pick')}
            </button>
          ) : (
            <span className="shrink-0 text-[12px] leading-[1.4] text-muted">
              {t('report.no_types.owner')}
            </span>
          )}
        </div>
      </Note>
      {pick.dialog}
    </div>
  );
}

/** «В этом месяце» — от ближайшего срока (прототип v186: `sort:{key:'due',dir:1}`, без группировки). */
const MONTH_NOW_SORT: ListSort = { key: 'due', dir: 'asc' };

/**
 * «Отчеты для сдачи» → вкладка «В этом месяце», «Просрочено», «Ожидают подтверждения» или «Все отчёты»
 * (ТЗ «Отчеты для сдачи» → «Вкладки модуля», плашки, столбцы, «Метка «Что нужно сделать»»; прототип
 * modules/reports.js, `renderReports`): плашки-итоги (клик ставит вкладку или фильтр), быстрый фильтр
 * «Все / Сдать / Уплатить» с числами, общий список с поиском, фильтрами, группировкой, итогом сумм и «В
 * Excel». Просроченные строки — красным со значком, «Не требуется» — приглушённо. Строка открывает
 * карточку отчёта; галочки — массово «Отметить сданными», во вкладке «Ожидают подтверждения» —
 * «Подтвердить». Пока отчётов в организации нет — подсказка первого входа.
 */
export function ReportsList({ tab }: { tab: ReportListTab }) {
  const t = useT();
  const router = useRouter();
  const query = useSearchParams();
  const plateParam = query.get('plate');
  const reportParam = query.get('report');
  // Плашка «На этой неделе» нажата — фильтр вкладки «В этом месяце» (прототип v186 `S.repWk`): живёт в
  // адресе `?wk=1`, поэтому вкладка в ряду (адрес без него) и уход на другую вкладку его снимают.
  const wk = tab === 'week' && query.get('wk') === '1';
  const defaultSort = tab === 'week' ? MONTH_NOW_SORT : REPORT_DEFAULT_SORT;
  const gridKey: GridKey = `reports.${tab}`;
  const preset = usePresetFilters('reports', tab);
  const labels = useGridLabels('report.count');
  const phone = useMediaQuery(PHONE_QUERY);
  const { search, clearSearch, access, acting } = useShell();
  const summary = useQuery(reportSummaryQuery);
  const s = summary.data;
  const waiting = tab === 'waiting';
  const reports = useReportActions();
  const taxpay = access.feature('taxpay');
  const stepQuick = reports.quick;
  const columns = useMemo(
    () =>
      reportColumns(t, {
        waiting,
        acting,
        confirm: access.reportConfirm,
        waitDays: s?.waitDays ?? 3,
        phone,
        taxpay,
        quick: stepQuick,
      }),
    [t, waiting, acting, access.reportConfirm, s?.waitDays, phone, taxpay, stepQuick],
  );
  // Телефон (прототип v141): короткая карточка отчёта.
  const phoneCard = useMemo(
    () => reportShortCard(t, { confirm: access.reportConfirm, quick: stepQuick }),
    [t, access.reportConfirm, stepQuick],
  );
  const defaultVisible = useMemo(
    () => withActing(reportDefaultVisible(waiting, taxpay), acting),
    [waiting, taxpay, acting],
  );
  const view = useViewSettings(gridKey);
  const stats = useModuleStats('reports');
  const quick = useReportQuick();
  const extra = useMemo((): Readonly<Record<string, string>> => {
    const base = { tab, quick };
    return wk ? { ...base, wk: '1' } : base;
  }, [tab, quick, wk]);
  const fetchPage = useCallback<FetchListPage<ReportRow>>(async (params) => {
    const res = await api.api.reports.$get({ query: params });
    if (!res.ok) throw await apiFailure(res);
    return ReportList.parse(await res.json());
  }, []);
  const loadValues = useCallback(
    async (col: string, q?: string) => {
      const query = { col, tab, quick, ...(wk ? { wk: '1' as const } : {}) };
      const res = await api.api.reports.values.$get({ query: q ? { ...query, q } : query });
      if (!res.ok) throw await apiFailure(res);
      return ListValues.parse(await res.json());
    },
    [tab, quick, wk],
  );
  const kanban = useReportKanban(reports.drop);
  const list = useListPage({
    gridKey,
    columns,
    defaultVisible,
    settings: view.settings,
    defaultSort,
    search,
    enabled: view.ready,
    fetchPage,
    extra,
    initialFilters: preset,
    kanban,
  });
  const { params, visible, setFilters } = list;
  const sendExport = useCallback(
    () => api.api.reports.export.$get({ query: { ...params, cols: visible.join(',') } }),
    [params, visible],
  );
  const exporter = useListExport(sendExport);
  const mass = useMassAssign();
  useReportAddRequest({ adhoc: reports.newReport, mass: mass.open });

  const actingIds = useMemo(() => acting.map((x) => x.id), [acting]);
  // Плашка с другой вкладки: фильтр на «Все отчёты» и адрес без `?plate=`.
  useEffect(() => {
    if (tab !== 'all' || !s || !isPlateFilter(plateParam)) return;
    setFilters(plateFilters(plateParam, s.month, actingIds));
    router.replace(tabHref('reports', 'all'), { scroll: false });
  }, [tab, s, plateParam, actingIds, setFilters, router]);

  // Ссылка «Открыть» из сообщения бота: карточка отчёта и адрес без `?report=`.
  const openLinked = useEffectEvent((value: string) => {
    dropAddressParam('report');
    const id = linkedRecordId(value);
    if (id) reports.openCard({ id });
  });
  useEffect(() => {
    if (reportParam) openLinked(reportParam);
  }, [reportParam]);

  const goPlate = (plate: PlateFilter) => {
    if (!s) return;
    if (tab === 'all') setFilters(plateFilters(plate, s.month, actingIds));
    else router.push(`${tabHref('reports', 'all')}?plate=${plate}`);
  };
  const goTab = (to: ReportListTab) => {
    if (to !== tab) router.push(tabHref('reports', to));
  };
  // «На этой неделе»: на «В этом месяце» — включить или снять фильтр, с другой вкладки — перейти с ним.
  const toggleWeek = () => {
    const href = tabHref('reports', 'week');
    if (tab !== 'week') router.push(`${href}?wk=1`);
    else router.replace(wk ? href : `${href}?wk=1`, { scroll: false });
  };

  const plates: PlateProps[] = s
    ? [
        {
          id: 'overdue',
          icon: 'alert',
          color: s.overdue ? 'red' : 'green',
          label: t('report.plate.overdue'),
          value: formatCount(s.overdue),
          sub: t('report.plate.overdue_sub'),
          on: tab === 'overdue',
          onClick: () => goTab('overdue'),
        },
        {
          id: 'week',
          icon: 'calendar',
          color: 'yellow',
          label: t('report.plate.week'),
          value: formatCount(s.week),
          sub: t('report.plate.week_sub', {
            from: formatDateRu(s.weekFrom).slice(0, 5),
            to: formatDateRu(s.weekTo).slice(0, 5),
          }),
          on: wk,
          onClick: toggleWeek,
        },
        // «Замещаю» (версия 223, П4): несданные отчёты отсутствующих; ещё раз — снять фильтр.
        ...(acting.length
          ? [
              {
                id: 'dep',
                icon: 'users',
                color: 'blue',
                label: t('staff.dep.col'),
                value: formatCount(s.acting),
                sub: t('staff.dep.plate_reports'),
                on: tab === 'all' && !!list.filters.acting,
                onClick: () =>
                  tab === 'all' && list.filters.acting ? setFilters({}) : goPlate('acting'),
              } satisfies PlateProps,
            ]
          : []),
        ...(access.reportConfirm
          ? [
              {
                id: 'waiting',
                icon: 'hourglass',
                color: 'blue',
                label: t('report.plate.waiting'),
                value: formatCount(s.waiting),
                sub: t('report.plate.waiting_sub'),
                on: tab === 'waiting',
                onClick: () => goTab('waiting'),
              } satisfies PlateProps,
            ]
          : []),
        {
          id: 'subm',
          icon: 'ok',
          color: 'green',
          label: t('report.plate.submitted'),
          value: formatCount(s.submittedMonth),
          sub: t('report.plate.month', {
            month: monthName(t, s.month),
            y: s.month.slice(0, 4),
          }),
          onClick: () => goPlate('submitted'),
        },
        {
          // Под суммой — «оплачено N» по тем же отчётам (прототип: целыми сомами).
          id: 'sum',
          icon: 'coins',
          color: 'purple',
          label: t('report.plate.to_pay', { month: monthName(t, s.month) }),
          value: formatSom(Math.round(s.toPayMonth / 100) * 100, 'auto'),
          unit: t('report.plate.som'),
          sub: t('report.tab.paid_month', {
            amount: formatSom(Math.round(s.paidMonth / 100) * 100, 'auto'),
          }),
          onClick: () => goPlate('to_pay'),
        },
      ]
    : [];

  const quickCounts = s?.quick[wk ? 'wk' : tab];
  const empty = s?.empty ? (
    <EmptyState
      icon="file"
      title={t('report.empty.first')}
      text={t('report.empty.first_text')}
      actions={[
        {
          id: 'cps',
          icon: 'building',
          label: t('report.empty.go_cps'),
          primary: true,
          onClick: () => router.push(moduleHref('cps', access)),
        },
      ]}
    />
  ) : (
    <EmptyState
      icon="ok"
      title={t(
        tab === 'week'
          ? wk
            ? 'report.empty.week'
            : 'report.empty.month'
          : tab === 'overdue'
            ? 'report.empty.overdue'
            : tab === 'waiting'
              ? 'report.empty.waiting'
              : 'report.empty',
      )}
      {...(tab === 'overdue' ? { text: t('report.empty.overdue_text') } : {})}
    />
  );

  return (
    <div className="flex flex-col gap-3.5">
      <NoTypesNote />
      {plates.length ? (
        <Plates shown={stats.shown}>
          {plates.map((p) => (
            <Plate key={p.id} {...p} />
          ))}
        </Plates>
      ) : null}
      {tab === 'overdue' ? <PastReportsButton hint /> : null}
      <DataGrid
        toolLead={<ReportQuickChips quick={quick} counts={quickCounts} />}
        columns={columns}
        audit={REPORT_AUDIT}
        defaultVisible={defaultVisible}
        defaultSort={defaultSort}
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
        empty={empty}
        rowKey={(r) => r.id}
        titleKey="cp"
        phoneCard={phoneCard}
        kanban={kanban}
        rowTone={reportTone}
        label={t('nav.reports')}
        labels={labels}
        actions={reports.actions}
        onOpen={reports.openCard}
        bulk={reports.bulk(tab)}
      />
      {mass.dialog}
      {reports.dialogs}
    </div>
  );
}
