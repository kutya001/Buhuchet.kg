'use client';

import { formatCount, formatMomentRu, type ListSort } from '@buhuchet/domain';
import type { AiLogRow } from '@buhuchet/shared';
import { DataGrid, EmptyState, Note, Pill, type ActionEntry, type GridColumn } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { useListExport } from '../lists/export';
import { useGridLabels } from '../lists/grid-labels';
import { usePresetFilters } from '../lists/preset';
import { useListPage } from '../lists/use-list-page';
import { useViewSettings } from '../lists/view-settings';
import { FeatureHelp } from '../org/feature-help';
import { policyQuery } from '../org/org-data';
import { useShell } from '../shell/context';
import {
  AI_LOG_GRID,
  exportAiLog,
  fetchAiLog,
  fetchAiLogValues,
  type AiLogScope,
} from './ai-log-data';
import { AI_RESULT_PILL, AiLogDialog } from './ai-log-dialog';

const DEFAULT_SORT: ListSort = { key: 'at', dir: 'desc' };

/** Столбцы журнала (прототип `aiLogGrid`): условия и ответ скрыты, пока их не включат. */
function logColumns(t: Translate, scope: AiLogScope): GridColumn<AiLogRow>[] {
  const all: (GridColumn<AiLogRow> | false)[] = [
    {
      key: 'at',
      label: t('ai.log.col.at'),
      type: 'datetime',
      width: 145,
      text: (x) => formatMomentRu(new Date(x.at)),
      className: 'tabular-nums',
    },
    scope === 'all' && {
      key: 'org',
      label: t('ai.log.col.org'),
      type: 'enum',
      width: 200,
      text: (x) => x.orgName,
    },
    scope !== 'mine' && {
      key: 'who',
      label: t('ai.log.col.who'),
      type: 'enum',
      width: 170,
      text: (x) => x.person,
    },
    { key: 'ai', label: t('ai.log.col.ai'), type: 'enum', width: 110, text: (x) => x.aiName },
    {
      key: 'q',
      label: t('ai.log.col.q'),
      type: 'text',
      width: 300,
      text: (x) => x.title,
      cell: (x) => <b className="font-semibold">{x.title}</b>,
    },
    {
      key: 'res',
      label: t('ai.log.col.res'),
      type: 'enum',
      width: 150,
      text: (x) => t(`ai.log.res.${x.result}`),
      cell: (x) => <Pill {...AI_RESULT_PILL[x.result]}>{t(`ai.log.res.${x.result}`)}</Pill>,
    },
    { key: 'sec', label: t('ai.log.col.sec'), type: 'enum', width: 190, text: (x) => x.section },
    {
      key: 'rows',
      label: t('ai.log.col.rows'),
      type: 'int',
      width: 85,
      text: (x) => (x.rows === null ? '' : formatCount(x.rows)),
    },
    { key: 'args', label: t('ai.log.col.args'), type: 'text', width: 260, text: (x) => x.args },
    { key: 'ans', label: t('ai.log.col.ans'), type: 'text', width: 360, text: (x) => x.answer },
  ];
  return all.filter((c) => c !== false);
}

/**
 * Журнал обращений через ИИ (доработки 25.12.2026, П7; прототип v221 `aiLogGrid`): одна таблица у сотрудника
 * («Мой ИИ» → «Журнал», `mine`), владельца (`org`) и администратора платформы (`all`). Нажатие на строку —
 * запрос и ответ целиком; менять и удалять нечем.
 */
export function AiLogGrid({ scope }: { scope: AiLogScope }) {
  const t = useT();
  const labels = useGridLabels('ai.log.count');
  const gridKey = AI_LOG_GRID[scope];
  const columns = useMemo(() => logColumns(t, scope), [t, scope]);
  const visibleByDefault = useMemo(
    () => columns.map((c) => c.key).filter((k) => k !== 'args' && k !== 'ans'),
    [columns],
  );
  const view = useViewSettings(gridKey);
  const { search, clearSearch, access } = useShell();
  // В окне «Мой ИИ» поиск экрана под ним к журналу не относится.
  const mine = scope === 'mine';
  const adminPreset = usePresetFilters('ai', 'log');
  const preset = scope === 'all' ? adminPreset : undefined;
  const [open, setOpen] = useState<AiLogRow | null>(null);
  const fetchPage = useCallback(
    (params: Parameters<typeof fetchAiLog>[1]) => fetchAiLog(scope, params),
    [scope],
  );
  const loadValues = useCallback(
    (col: string, q?: string) => fetchAiLogValues(scope, col, q),
    [scope],
  );
  const list = useListPage({
    gridKey,
    columns,
    audit: false,
    defaultVisible: visibleByDefault,
    settings: view.settings,
    defaultSort: DEFAULT_SORT,
    search: mine ? '' : search,
    enabled: view.ready,
    fetchPage,
    ...(preset ? { initialFilters: preset } : {}),
  });
  const { params, visible } = list;
  const sendExport = useCallback(
    () => exportAiLog(scope, params, visible.join(',')),
    [scope, params, visible],
  );
  const exporter = useListExport(sendExport);
  const actions = (x: AiLogRow): ActionEntry[] => [
    { id: 'open', label: t('ai.col.link'), icon: 'eye', run: () => setOpen(x) },
  ];
  return (
    <>
      <DataGrid
        columns={columns}
        defaultVisible={visibleByDefault}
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
        loadValues={loadValues}
        search={mine ? '' : search}
        onClearSearch={clearSearch}
        onExport={access.admin || access.can('export') ? () => void exporter.run() : undefined}
        exporting={exporter.exporting}
        empty={<EmptyState icon="history" title={t('ai.log.empty')} text={t('ai.log.empty_x')} />}
        rowKey={(x) => String(x.id)}
        titleKey="q"
        label={t(scope === 'all' ? 'tab.ai.log' : 'tab.org.ailog')}
        labels={labels}
        actions={actions}
        onOpen={setOpen}
      />
      <AiLogDialog row={open} admin={scope === 'all'} onClose={() => setOpen(null)} />
    </>
  );
}

/** «Моя организация» → «Журнал ИИ»: только владельцу (прототип `renderOrgAiLog`). */
export function OrgAiLogTab() {
  const t = useT();
  const ai = useQuery(policyQuery).data?.aiEnabled ?? false;
  return (
    <div data-ai-org-log="" className="flex flex-col gap-3.5">
      <Note icon="info">
        {t('ai.log.org_note')} <FeatureHelp feature="ai" on={ai} place={t('tab.org.ailog')} />
      </Note>
      <AiLogGrid scope="org" />
    </div>
  );
}

/** Админка → «ИИ» → «Журнал»: обращения всей платформы с полными ответами (прототип `renderAiAdm`). */
export function AiAdminLogTab() {
  const t = useT();
  return (
    <div data-ai-admin="log" data-ai-adm-log="" className="flex flex-col gap-3.5">
      <Note icon="info">{t('ai.adm.log_note')}</Note>
      <AiLogGrid scope="all" />
    </div>
  );
}
