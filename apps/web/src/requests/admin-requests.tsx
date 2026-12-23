'use client';

import { ADMIN_REQUEST_TAB_CODES, requestAdds, type AdminRequestTabCode } from '@buhuchet/domain';
import { AdminRequestCard, type AdminRequestRow } from '@buhuchet/shared';
import { DataGrid, EmptyState, useToast, type ActionEntry } from '@buhuchet/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { api } from '../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { useErrorText, useT } from '../l10n/provider';
import { useListExport } from '../lists/export';
import { useGridLabels } from '../lists/grid-labels';
import { usePresetFilters } from '../lists/preset';
import { useListPage } from '../lists/use-list-page';
import { useViewSettings } from '../lists/view-settings';
import { useShell } from '../shell/context';
import { ADMIN_REQUEST_VISIBLE, adminRequestColumns, REQUEST_SORT } from './request-columns';
import { CloseDialog, type CloseTo } from './request-card';
import {
  adminRequestCardQuery,
  fetchAdminRequests,
  fetchAdminRequestValues,
  putRequestCard,
  requestCalls,
} from './requests-data';
import { openRequestCard } from './requests-store';

const isOpen = (r: AdminRequestRow) => r.status === 'new' || r.status === 'in_work';

/**
 * Админка → «Запросы» (доработки 28.11.2026: запросы пользователей, блок 6; прототип v169
 * `renderReqAdm`): вкладки «Новые», «В работе», «Ждут пользователя», «Закрытые», «Все»; поиск — и по
 * тексту формы и сообщений (`text`); сначала — новые и с непрочитанным, потом по последнему сообщению.
 * Строка открывает карточку, «⋯» — «Взять в работу», «Решён» («Добавлено»), «Отклонить».
 */
export function AdminRequestsScreen({ tab: tab0 }: { tab: string }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const tab: AdminRequestTabCode = (ADMIN_REQUEST_TAB_CODES as readonly string[]).includes(tab0)
    ? (tab0 as AdminRequestTabCode)
    : 'all';
  const { search, clearSearch } = useShell();
  const labels = useGridLabels('rq.count');
  const columns = useMemo(() => adminRequestColumns(t), [t]);
  const view = useViewSettings('req.adm');
  const preset = usePresetFilters('reqs', tab);
  const extra = useMemo(() => ({ tab }), [tab]);
  const list = useListPage({
    gridKey: 'req.adm',
    columns,
    audit: false,
    defaultVisible: ADMIN_REQUEST_VISIBLE,
    settings: view.settings,
    defaultSort: REQUEST_SORT,
    search,
    enabled: view.ready,
    fetchPage: fetchAdminRequests,
    extra,
    searchAlso: ['text'],
    initialFilters: preset,
  });
  const { params, visible } = list;
  const sendExport = useCallback(
    () =>
      api.api.admin.requests.export.$get({ query: { ...params, tab, cols: visible.join(',') } }),
    [params, visible, tab],
  );
  const exporter = useListExport(sendExport);
  const loadValues = useMemo(() => fetchAdminRequestValues(tab), [tab]);
  const [closing, setClosing] = useState<DialogSlot<{
    card: AdminRequestCard;
    to: CloseTo;
  }> | null>(null);

  const fail = (text: string) => toast(text, { icon: 'alert', bad: true });
  const take = async (r: AdminRequestRow) => {
    const res = await requestCalls.take(r.id);
    if (!res.ok) return fail(errorText(res.error));
    putRequestCard(client, AdminRequestCard.parse(res.data));
    toast(t('rq.taken', { no: r.no }), { icon: 'clock' });
  };
  // Окно закрытия — по свежей карточке (тема, организация, номер), как у кнопок карточки.
  const closeAs = async (r: AdminRequestRow, to: CloseTo) => {
    try {
      const card = await client.fetchQuery({ ...adminRequestCardQuery(r.id), staleTime: 0 });
      setClosing(openSlot({ card, to }));
    } catch {
      fail(t('rq.card.load_error'));
    }
  };
  const actions = (r: AdminRequestRow): readonly ActionEntry[] => {
    const open = isOpen(r);
    return [
      { id: 'open', label: t('rq.open'), icon: 'msg', run: () => openRequestCard(r.id) },
      // «Взять в работу» — открытый запрос, который ещё не ведёт вошедший (прототип `r.lead!=='admin'`).
      ...(open && (r.status === 'new' || !r.mineLead)
        ? [
            {
              id: 'take',
              label: t('rq.card.take'),
              icon: 'clock' as const,
              run: () => void take(r),
            },
          ]
        : []),
      ...(open
        ? [
            {
              id: 'done',
              label: t(requestAdds(r.kind, r.formId) ? 'rq.card.added' : 'rq.card.solve'),
              icon: 'check' as const,
              run: () => void closeAs(r, requestAdds(r.kind, r.formId) ? 'added' : 'solved'),
            },
            {
              id: 'reject',
              label: t('rq.card.reject'),
              icon: 'ban' as const,
              danger: true,
              run: () => void closeAs(r, 'rejected'),
            },
          ]
        : []),
    ];
  };

  return (
    <div data-rq-adm={tab} className="flex flex-col gap-3.5">
      <DataGrid<AdminRequestRow>
        columns={columns}
        defaultVisible={ADMIN_REQUEST_VISIBLE}
        defaultSort={REQUEST_SORT}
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
        empty={<EmptyState icon="msg" title={t('rq.adm.empty')} />}
        rowKey={(r) => r.id}
        titleKey="topic"
        label={t('nav.reqs')}
        labels={labels}
        actions={actions}
        onOpen={(r) => openRequestCard(r.id)}
      />
      {closing ? (
        <CloseDialog
          key={`rq-close-${closing.n}`}
          card={closing.data.card}
          to={closing.data.to}
          open={closing.open}
          onClose={() => setClosing(closeSlot)}
        />
      ) : null}
    </div>
  );
}
