'use client';

import { formatDateRu, formatMomentRu, type ListSort } from '@buhuchet/domain';
import type { DmLinkRow } from '@buhuchet/shared';
import { buttonClass, DataGrid, EmptyState, Icon, Note, type GridColumn } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useEffectEvent, useMemo } from 'react';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { useListExport } from '../lists/export';
import { useGridLabels } from '../lists/grid-labels';
import { useListPage } from '../lists/use-list-page';
import { useViewSettings } from '../lists/view-settings';
import { useShell } from '../shell/context';
import { tabHref } from '../shell/modules';
import { LinkStatePill, useLinkActions } from './link-dialogs';
import {
  DM_LINK_GRID,
  exportLinks,
  fetchLinks,
  fetchLinkValues,
  linkFormQuery,
} from './links-data';

/** Сначала новые (прототип `sort: {key: 'at', dir: -1}`). */
const DEFAULT_SORT: ListSort = { key: 'at', dir: 'desc' };
const NUM = 'tabular-nums';
const moment = (iso: string) => formatMomentRu(new Date(iso));

/** Столбцы — как в прототипе (`renderDmLinks`, grid `dm-links`), ключи — как на сервере. */
export function linkColumns(t: Translate): GridColumn<DmLinkRow>[] {
  return [
    {
      key: 'name',
      label: t('dm.lnk.col.name'),
      type: 'text',
      width: 220,
      text: (k) => k.name,
      cell: (k) => (
        <>
          <span className="font-semibold">{k.name}</span>
          {k.notify ? (
            <span
              title={t('dm.lnk.notify_on')}
              className="ml-1 inline-flex text-muted"
              data-dl-bell=""
            >
              <Icon name="bell" size="sm" />
            </span>
          ) : null}
        </>
      ),
    },
    { key: 'tpl', label: t('dm.lnk.col.tpl'), type: 'enum', width: 220, text: (k) => k.tplName },
    {
      key: 'cp',
      label: t('dm.lnk.col.cp'),
      type: 'text',
      width: 200,
      text: (k) => k.cpName ?? t('dm.lnk.cp_all'),
      cell: (k) =>
        k.cpName ? (
          <span className="inline-flex items-center gap-1">
            <Icon name="lock" size="sm" />
            {k.cpName}
          </span>
        ) : (
          <span className="text-faint">{t('dm.lnk.cp_all')}</span>
        ),
    },
    {
      key: 'st',
      label: t('dm.lnk.col.st'),
      type: 'enum',
      width: 140,
      text: (k) => t(`dm.lnk.state.${k.state}`),
      cell: (k) => <LinkStatePill t={t} state={k.state} />,
    },
    {
      key: 'till',
      label: t('dm.lnk.col.till'),
      type: 'date',
      width: 130,
      text: (k) => formatDateRu(k.till),
      className: NUM,
    },
    {
      key: 'last',
      label: t('dm.lnk.col.last'),
      type: 'datetime',
      width: 170,
      text: (k) => (k.lastAt ? moment(k.lastAt) : ''),
      cell: (k) =>
        k.lastAt ? (
          <>
            <span className={NUM}>{moment(k.lastAt)}</span>
            {k.lastName ? <div className="text-faint">{k.lastName}</div> : null}
          </>
        ) : (
          <span className="text-faint">{t('dm.lnk.never')}</span>
        ),
    },
    { key: 'n30', label: t('dm.lnk.col.n30'), type: 'int', width: 110, text: (k) => String(k.n30) },
    { key: 'by', label: t('dm.lnk.col.by'), type: 'text', width: 150, text: (k) => k.byName },
    {
      key: 'at',
      label: t('dm.lnk.col.at'),
      type: 'datetime',
      width: 150,
      text: (k) => moment(k.createdAt),
      className: NUM,
    },
  ];
}

/** «Выдана» скрыт по умолчанию (прототип `hide: true`). */
const HIDDEN = new Set(['at']);

/**
 * «Витрина данных» → «Ссылки» организации (доработки 11.12.2026: дашборды, блок 5, пункты 1–4;
 * прототип v207 `renderDmLinks`): пояснение с числом действующих ссылок, у выключенных «Дашбордов по
 * ссылке» — жёлтая строка (у владельца — «Открыть настройки»), список ссылок с «Отозвать». «+ Добавить»
 * → «Ссылка» — окно «Новая ссылка на дашборд». В демо — строка «В демо-версии ссылки не выдаются» и
 * пустой список (п. О-181).
 */
export function LinksTab() {
  const t = useT();
  const router = useRouter();
  const labels = useGridLabels('dm.lnk.count');
  const columns = useMemo(() => linkColumns(t), [t]);
  const visible = useMemo(() => columns.map((c) => c.key).filter((k) => !HIDDEN.has(k)), [columns]);
  const view = useViewSettings(DM_LINK_GRID);
  const { search, clearSearch, addRequest, clearAddRequest, access } = useShell();
  const form = useQuery(linkFormQuery());
  const links = useLinkActions();
  const list = useListPage({
    gridKey: DM_LINK_GRID,
    columns,
    audit: false,
    defaultVisible: visible,
    settings: view.settings,
    defaultSort: DEFAULT_SORT,
    search,
    enabled: view.ready,
    fetchPage: fetchLinks,
  });
  const { params } = list;
  const sendExport = useCallback(
    () => exportLinks({ ...(params as Record<string, string>), cols: list.visible.join(',') }),
    [params, list.visible],
  );
  const exporter = useListExport(sendExport);

  // «+ Добавить» → «Ссылка» (прототип `dmAdd`).
  const request = addRequest?.moduleId === 'dm' ? addRequest : null;
  const start = useEffectEvent((actionId: string) => {
    if (actionId === 'lnk') void links.issue();
  });
  useEffect(() => {
    if (!request) return;
    start(request.actionId);
    clearAddRequest();
  }, [request, clearAddRequest]);

  const f = form.data;

  return (
    <div data-dm-links="" className="flex flex-col gap-3.5">
      {f?.demo ? (
        // ОТКЛОНЕНИЕ: docs/deviations.md#О-181 — в демо-организации ссылок нет, выключатель не включается.
        <div data-dl-demo="">
          <Note tone="warn" icon="lock">
            {t('dm.lnk.demo_title')}
          </Note>
        </div>
      ) : f && !f.on ? (
        <div data-dl-off="">
          <Note tone="warn" icon="lock">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 grow">{t('dm.lnk.off')}</span>
              {f.owner ? (
                <button
                  type="button"
                  className={buttonClass('default', 'sm')}
                  data-dl-set=""
                  onClick={() => router.push(tabHref('org', 'settings'))}
                >
                  <Icon name="sliders" size="sm" />
                  {t('dm.lnk.off_open')}
                </button>
              ) : null}
            </div>
          </Note>
        </div>
      ) : (
        <div data-dl-note="">
          <Note>{t('dm.lnk.note', { live: f?.live ?? 0, max: f?.max ?? '' })}</Note>
        </div>
      )}
      <DataGrid
        columns={columns}
        defaultVisible={visible}
        defaultSort={DEFAULT_SORT}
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
        loadValues={fetchLinkValues}
        search={search}
        onClearSearch={clearSearch}
        onExport={access.admin || access.can('export') ? () => void exporter.run() : undefined}
        exporting={exporter.exporting}
        empty={
          <EmptyState
            icon="link"
            title={t('dm.lnk.empty_title')}
            // В демо «+ Ссылка» отказывает — подсказки, как выдать, нет (п. О-181).
            text={f?.demo ? undefined : t('dm.lnk.empty_text')}
          />
        }
        rowKey={(k) => k.id}
        titleKey="name"
        label={t('tab.dm.lnk')}
        labels={labels}
        actions={links.actions}
      />
      {links.node}
    </div>
  );
}
