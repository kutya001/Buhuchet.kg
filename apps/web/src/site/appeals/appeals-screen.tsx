'use client';

import { formatCount, type SiteAppealStatus } from '@buhuchet/domain';
import type { SiteAppealItem } from '@buhuchet/shared';
import {
  buttonClass,
  DataGrid,
  EmptyState,
  Icon,
  Note,
  Plate,
  Plates,
  useToast,
  type ActionEntry,
  type PlateProps,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { api } from '../../api-client';
import { useErrorText, useT } from '../../l10n/provider';
import { useListExport } from '../../lists/export';
import { useGridLabels } from '../../lists/grid-labels';
import { useListPage } from '../../lists/use-list-page';
import { useViewSettings } from '../../lists/view-settings';
import { useModuleStats } from '../../lists/stats';
import { useShell } from '../../shell/context';
import { tabHref } from '../../shell/modules';
import { APPEAL_SORT, APPEAL_VISIBLE, appealColumns } from './appeal-look';
import {
  APPEALS_GRID,
  appealCalls,
  appealCountsQuery,
  fetchAppeals,
  fetchAppealValues,
  useAppealAct,
} from './appeals-data';
import { openAppealCard, openAppealClose } from './appeals-store';

/**
 * «Контрагенты» → «Обращения с сайта» (доработки 20.12.2026, сайт П8; прототип v212 `renderAppeals`): заявки
 * и вопросы посетителей сайта и сообщения контрагентов со страницы по ссылке. Плашки «Новые» и «В работе»
 * ставят фильтр «Статус»; новые — жирным, закрытые — приглушённо; строка открывает карточку.
 */
export function AppealsScreen() {
  const t = useT();
  const router = useRouter();
  const toast = useToast();
  const errorText = useErrorText();
  const { search, clearSearch, access } = useShell();
  const labels = useGridLabels('site.ap.count');
  const counts = useQuery(appealCountsQuery);
  const stats = useModuleStats('cps');
  const columns = useMemo(() => appealColumns(t), [t]);
  const view = useViewSettings(APPEALS_GRID);
  const act = useAppealAct();
  const list = useListPage({
    gridKey: APPEALS_GRID,
    columns,
    audit: false,
    defaultVisible: APPEAL_VISIBLE,
    settings: view.settings,
    defaultSort: APPEAL_SORT,
    search,
    enabled: view.ready,
    fetchPage: fetchAppeals,
  });
  const { params, visible, filters, setFilters } = list;
  const sendExport = useCallback(
    () => api.api['site-appeals'].export.$get({ query: { ...params, cols: visible.join(',') } }),
    [params, visible],
  );
  const exporter = useListExport(sendExport);

  const statusOn = (s: SiteAppealStatus) => {
    const f = filters.st;
    return f?.type === 'enum' && f.vals.length === 1 && f.vals[0] === s;
  };
  const plate = (status: SiteAppealStatus, p: Omit<PlateProps, 'on' | 'onClick'>): PlateProps => ({
    ...p,
    on: statusOn(status),
    onClick: () => setFilters(statusOn(status) ? {} : { st: { type: 'enum', vals: [status] } }),
  });
  const n = counts.data;
  const plates = n
    ? [
        plate('new', {
          id: 'sapnew',
          icon: 'msg',
          color: n.new ? 'blue' : 'green',
          label: t('site.ap.plate.new'),
          value: formatCount(n.new),
          sub: t(n.new ? 'site.ap.plate.new_sub' : 'site.ap.plate.new_none'),
        }),
        plate('work', {
          id: 'sapwork',
          icon: 'clock',
          color: n.work ? 'yellow' : 'green',
          label: t('site.ap.plate.work'),
          value: formatCount(n.work),
        }),
      ]
    : [];

  const run = async (
    r: SiteAppealItem,
    call: (v: number) => ReturnType<typeof act>,
    done?: string,
  ) => {
    const res = await act(r, call);
    if (!res.ok) toast(errorText(res.error), { icon: 'alert', bad: true });
    else if (done) toast(done, { icon: 'user' });
  };
  const actions = (r: SiteAppealItem): ActionEntry[] => [
    { id: 'open', label: t('site.ap.a.open'), icon: 'eye', run: () => openAppealCard(r.id) },
    ...(r.status === 'new'
      ? [
          {
            id: 'take',
            label: t('site.ap.a.take'),
            icon: 'user' as const,
            run: () => void run(r, appealCalls.take(r.id), t('site.ap.taken')),
          },
        ]
      : []),
    r.status === 'done'
      ? {
          id: 'reopen',
          label: t('site.ap.a.reopen'),
          icon: 'refresh',
          run: () => void run(r, appealCalls.reopen(r.id)),
        }
      : {
          id: 'close',
          label: t('site.ap.a.close'),
          icon: 'check',
          run: () => openAppealClose(r.id),
        },
  ];

  return (
    <div className="flex flex-col gap-3.5" data-appeals="">
      {plates.length ? (
        <Plates shown={stats.shown}>
          {plates.map((p) => (
            <Plate key={p.id} {...p} />
          ))}
        </Plates>
      ) : null}
      {n?.noSite ? (
        <Note>
          <div data-ap-nosite="" className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="min-w-0 flex-1 basis-[260px]">{t('site.ap.note')}</span>
            {access.can('siteEdit') ? (
              <button
                type="button"
                className={buttonClass('default', 'sm')}
                onClick={() => router.push(tabHref('org', 'site'))}
              >
                <Icon name="globe" size="sm" />
                {t('site.ap.note.btn')}
              </button>
            ) : null}
          </div>
        </Note>
      ) : null}
      <DataGrid<SiteAppealItem>
        columns={columns}
        defaultVisible={APPEAL_VISIBLE}
        defaultSort={APPEAL_SORT}
        settings={view.settings}
        onSettingsChange={view.save}
        onResetView={() => void view.reset()}
        data={view.ready ? list.data : undefined}
        onPageChange={list.setPage}
        error={list.error}
        errorText={list.errorText}
        errorTextOf={list.errorTextOf}
        onRetry={list.retry}
        filters={filters}
        onFiltersChange={setFilters}
        loadValues={fetchAppealValues}
        search={search}
        onClearSearch={clearSearch}
        onExport={access.can('export') ? () => void exporter.run() : undefined}
        exporting={exporter.exporting}
        empty={<EmptyState icon="msg" title={t('site.ap.empty')} />}
        rowKey={(r) => r.id}
        titleKey="name"
        rowTone={(r) => (r.status === 'done' ? 'muted' : undefined)}
        label={t('tab.cps.appeals')}
        labels={labels}
        actions={actions}
        onOpen={(r) => openAppealCard(r.id)}
      />
    </div>
  );
}
