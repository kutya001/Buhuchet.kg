'use client';

import {
  bishkekDate,
  formatCount,
  formatDateRu,
  formatMomentRu,
  type ListSort,
} from '@buhuchet/domain';
import type { AiAdminConnection } from '@buhuchet/shared';
import {
  Box,
  CheckRow,
  ConfirmDialog,
  DataGrid,
  EmptyState,
  Hint,
  Pill,
  Plate,
  Plates,
  useToast,
  type ActionEntry,
  type GridColumn,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState, type ComponentProps } from 'react';
import { api, callApi } from '../../api-client';
import { useErrorText, useT } from '../../l10n/provider';
import type { Translate } from '../../l10n/translate';
import { useListExport } from '../../lists/export';
import { useGridLabels } from '../../lists/grid-labels';
import { presetHref, usePresetFilters } from '../../lists/preset';
import { useListPage } from '../../lists/use-list-page';
import { useViewSettings } from '../../lists/view-settings';
import { useModuleStats } from '../../lists/stats';
import { useShell } from '../../shell/context';
import {
  AI_CONNECTIONS_KEY,
  aiAdminSummaryQuery,
  fetchAiConnections,
  fetchAiConnectionValues,
  liveConnectionsFilter,
  useAiAdminRefresh,
  useAiAdminSave,
} from './ai-admin-data';

/** Сверху тот, чей ИИ спрашивал последним (прототип `sort: {key: 'last', dir: -1}`). */
const DEFAULT_SORT: ListSort = { key: 'last', dir: 'desc' };
const DEFAULT_VISIBLE = ['org', 'who', 'name', 'at', 'last', 'n', 'st'];

const STATE_PILL = {
  on: { tone: 'ok', icon: 'check' },
  stopped: { tone: 'warn', icon: 'pause' },
  idle: { tone: 'caution', icon: 'clock' },
  off: { tone: 'plain', icon: 'ban' },
} as const satisfies Record<
  AiAdminConnection['state'],
  Pick<ComponentProps<typeof Pill>, 'tone' | 'icon'>
>;

const isLive = (c: AiAdminConnection) => c.state === 'on' || c.state === 'stopped';

function connectionColumns(t: Translate): GridColumn<AiAdminConnection>[] {
  return [
    {
      key: 'org',
      label: t('ai.adm.col_org'),
      type: 'enum',
      width: 230,
      text: (c) => c.orgName,
      cell: (c) => <b className="font-semibold">{c.orgName}</b>,
    },
    { key: 'who', label: t('ai.adm.col_who'), type: 'text', width: 190, text: (c) => c.person },
    { key: 'name', label: t('ai.adm.col_name'), type: 'text', width: 150, text: (c) => c.name },
    {
      key: 'at',
      label: t('ai.adm.col_at'),
      type: 'date',
      width: 125,
      text: (c) => formatDateRu(bishkekDate(new Date(c.createdAt))),
      className: 'tabular-nums',
    },
    {
      key: 'last',
      label: t('ai.adm.col_last'),
      type: 'datetime',
      width: 155,
      text: (c) => formatMomentRu(new Date(c.lastAt)),
      className: 'tabular-nums',
    },
    {
      key: 'n',
      label: t('ai.adm.col_n'),
      type: 'int',
      width: 110,
      text: (c) => formatCount(c.calls),
    },
    {
      key: 'st',
      label: t('ai.adm.col_st'),
      type: 'enum',
      width: 190,
      text: (c) => t(`ai.adm.st_${c.state}`),
      cell: (c) => <Pill {...STATE_PILL[c.state]}>{t(`ai.adm.st_${c.state}`)}</Pill>,
    },
  ];
}

/**
 * Админка → «ИИ» → «Подключения» (доработки 25.12.2026, П12; прототип v221 `renderAiAdm`): главный
 * выключатель «Вход для ИИ», плашки и подключения всех организаций и администраторов. Нажатие на строку —
 * обращения этого человека в «Журнале».
 */
export function AiConnections() {
  const t = useT();
  const router = useRouter();
  const toast = useToast();
  const errorText = useErrorText();
  const labels = useGridLabels('ai.adm.count');
  const columns = useMemo(() => connectionColumns(t), [t]);
  const view = useViewSettings(AI_CONNECTIONS_KEY);
  const stats = useModuleStats('ai');
  const summary = useQuery(aiAdminSummaryQuery);
  const refresh = useAiAdminRefresh();
  const { busy, save } = useAiAdminSave();
  const { search, clearSearch } = useShell();
  const preset = usePresetFilters('ai', 'conn');
  const [askOff, setAskOff] = useState<AiAdminConnection | null>(null);
  const [askGate, setAskGate] = useState(false);
  const list = useListPage({
    gridKey: AI_CONNECTIONS_KEY,
    columns,
    audit: false,
    defaultVisible: DEFAULT_VISIBLE,
    settings: view.settings,
    defaultSort: DEFAULT_SORT,
    search,
    enabled: view.ready,
    fetchPage: fetchAiConnections,
    ...(preset ? { initialFilters: preset } : {}),
  });
  const { params, visible } = list;
  const sendExport = useCallback(
    () =>
      api.api.admin.ai.connections.export.$get({ query: { ...params, cols: visible.join(',') } }),
    [params, visible],
  );
  const exporter = useListExport(sendExport);

  const s = summary.data;
  const count = (n: number | undefined) => (n === undefined ? '' : formatCount(n));
  const today = bishkekDate(new Date());
  const day = { at: { type: 'date', from: today, to: today } } as const;
  const toLog = (c: AiAdminConnection) =>
    router.push(
      presetHref('ai', 'log', {
        org: { type: 'enum', vals: [c.orgName] },
        who: { type: 'enum', vals: [c.person] },
      }),
    );

  const gate = (on: boolean) => {
    if (!s) return;
    if (!on) return setAskGate(true);
    void save(s.version, { k: 'enabled', v: true }, 'ai.adm.gate_done_on', { icon: 'spark' });
  };
  const close = async (c: AiAdminConnection) => {
    const res = await callApi(() =>
      api.api.admin.ai.connections[':id'].close.$post({ param: { id: c.id } }),
    );
    refresh();
    if (res.ok) toast(t('ai.conn.off_done'), { icon: 'spark' });
    else toast(errorText(res.error), { bad: true });
  };
  const actions = (c: AiAdminConnection): ActionEntry[] => [
    { id: 'log', label: t('ai.adm.act_log'), icon: 'history', run: () => toLog(c) },
    {
      id: 'off',
      label: t('ai.adm.act_off'),
      icon: 'ban',
      danger: true,
      ...(isLive(c) ? {} : { disabled: true, reason: t('ai.adm.act_off_no') }),
      run: () => setAskOff(c),
    },
  ];

  return (
    <div data-ai-admin="conn" className="flex flex-col gap-3.5">
      <Box title={t('ai.adm.gate')}>
        <CheckRow
          data-ai-gate=""
          checked={s?.enabled ?? false}
          disabled={!s || busy}
          onChange={gate}
          label={t('ai.adm.gate_on')}
        >
          <Hint>{t('ai.adm.gate_hint')}</Hint>
        </CheckRow>
      </Box>
      <Plates shown={stats.shown}>
        <Plate
          id="live"
          icon="link"
          color={s && !s.enabled ? 'gray' : 'green'}
          label={t('ai.adm.plate_live')}
          value={count(s?.live)}
          sub={t('ai.adm.plate_live_sub')}
          onClick={() => list.setFilters(liveConnectionsFilter)}
        />
        <Plate
          id="orgs"
          icon="building"
          color="blue"
          label={t('ai.adm.plate_orgs')}
          value={count(s?.orgs)}
          onClick={() => list.setFilters(liveConnectionsFilter)}
        />
        <Plate
          id="day"
          icon="history"
          color="blue"
          label={t('ai.adm.plate_day')}
          value={count(s?.callsToday)}
          onClick={() => router.push(presetHref('ai', 'log', day))}
        />
        <Plate
          id="no"
          icon="ban"
          color={s?.refusedToday ? 'orange' : 'green'}
          label={t('ai.adm.plate_no')}
          value={count(s?.refusedToday)}
          onClick={() =>
            router.push(
              presetHref('ai', 'log', { ...day, res: { type: 'enum', vals: ['refused'] } }),
            )
          }
        />
      </Plates>
      <div data-ai-adm-connections="">
        <DataGrid
          columns={columns}
          defaultVisible={DEFAULT_VISIBLE}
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
          loadValues={fetchAiConnectionValues}
          search={search}
          onClearSearch={clearSearch}
          onExport={() => void exporter.run()}
          exporting={exporter.exporting}
          empty={<EmptyState icon="link" title={t('ai.adm.empty')} text={t('ai.adm.empty_x')} />}
          rowKey={(c) => c.id}
          titleKey="org"
          rowTone={(c) => (isLive(c) ? undefined : 'muted')}
          label={t('tab.ai.conn')}
          labels={labels}
          actions={actions}
          onOpen={toLog}
        />
      </div>
      <ConfirmDialog
        open={askOff !== null}
        onClose={() => setAskOff(null)}
        title={t('ai.adm.off_title', { имя: askOff?.name ?? '' })}
        text={t('ai.adm.off_text', { кто: askOff?.person ?? '' })}
        ok={t('ai.adm.act_off')}
        danger
        onConfirm={() => askOff && void close(askOff)}
      />
      <ConfirmDialog
        open={askGate}
        onClose={() => setAskGate(false)}
        title={t('ai.adm.gate_off_title')}
        text={t('ai.adm.gate_off_text', { n: s?.live ?? 0 })}
        ok={t('ai.adm.gate_off_ok')}
        danger
        onConfirm={() =>
          s &&
          void save(s.version, { k: 'enabled', v: false }, 'ai.adm.gate_done_off', {
            icon: 'spark',
          })
        }
      />
    </div>
  );
}
