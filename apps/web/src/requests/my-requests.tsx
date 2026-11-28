'use client';

import { MY_REQUEST_PLATE_CODES, type MyRequestPlateCode } from '@buhuchet/domain';
import type { MyRequestRow } from '@buhuchet/shared';
import { buttonClass, DataGrid, EmptyState, Icon, inputClass, Modal } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useId, useMemo, useState } from 'react';
import { api } from '../api-client';
import { useT } from '../l10n/provider';
import { useListExport } from '../lists/export';
import { useGridLabels } from '../lists/grid-labels';
import { useListPage } from '../lists/use-list-page';
import { useViewSettings } from '../lists/view-settings';
import { useShell } from '../shell/context';
import { MY_REQUEST_VISIBLE, myRequestColumns, REQUEST_SORT } from './request-columns';
import { fetchMyRequests, fetchMyRequestValues, myRequestCountsQuery } from './requests-data';
import { RequestMenu } from './request-menu';
import { openRequestCard } from './requests-store';

/** Плашка-переключатель (прототип `.chipsel` «Моих запросов»): нажатая — ещё раз снимает выбор. */
const chipClass = (on: boolean) =>
  `inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-[11px] py-1 text-[12.5px] font-[550] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${on ? 'border-transparent bg-accent text-on-accent shadow-cta' : 'border-line bg-raised text-muted'}`;

/**
 * «Мои запросы» (доработки 28.11.2026: запросы пользователей, блок 5; прототип v169 `reqMyDlg`):
 * плашки «Открытые», «Ждут моего ответа», «Закрытые» с числами, общий список с поиском, сначала — с
 * непрочитанным ответом; строка открывает карточку поверх окна. Пусто — «Запросов пока нет» с
 * «Написать администратору».
 */
export function MyRequestsDialog({
  open,
  onClose,
  plate: plate0,
}: {
  open: boolean;
  onClose: () => void;
  plate: MyRequestPlateCode | null;
}) {
  const t = useT();
  const searchId = useId();
  const { access } = useShell();
  const [plate, setPlate] = useState<MyRequestPlateCode | null>(plate0);
  const [search, setSearch] = useState('');
  const counts = useQuery(myRequestCountsQuery);
  const labels = useGridLabels('rq.count');
  const columns = useMemo(() => myRequestColumns(t), [t]);
  const view = useViewSettings('req.my');
  const extra = useMemo(() => (plate ? { plate } : undefined), [plate]);
  const list = useListPage({
    gridKey: 'req.my',
    columns,
    audit: false,
    defaultVisible: MY_REQUEST_VISIBLE,
    settings: view.settings,
    defaultSort: REQUEST_SORT,
    search,
    enabled: view.ready,
    fetchPage: fetchMyRequests,
    extra,
  });
  const { params, visible } = list;
  const sendExport = useCallback(
    () => api.api.requests.export.$get({ query: { ...params, cols: visible.join(',') } }),
    [params, visible],
  );
  const exporter = useListExport(sendExport);
  const loadValues = useMemo(() => fetchMyRequestValues(plate), [plate]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="wide"
      title={t('rq.my.title')}
      sub={t('rq.my.sub')}
      footer={
        <>
          <RequestMenu
            mine={false}
            placement="top-start"
            trigger={({ open: on, toggle, id }) => (
              <button
                type="button"
                data-rq-my-write=""
                className={buttonClass('default')}
                aria-haspopup="menu"
                aria-expanded={on}
                aria-controls={id}
                onClick={toggle}
              >
                <Icon name="msg" size="sm" />
                {t('rq.btn')}
              </button>
            )}
          />
          <div className="flex-1" />
          <button type="button" className={buttonClass('cta')} onClick={onClose}>
            {t('rq.my.done')}
          </button>
        </>
      }
    >
      <div data-rq-my="" className="flex flex-col gap-3">
        <div role="group" aria-label={t('rq.plates')} className="flex flex-wrap gap-1.5">
          {MY_REQUEST_PLATE_CODES.map((p) => (
            <button
              key={p}
              type="button"
              data-rq-plate={p}
              aria-pressed={plate === p}
              className={chipClass(plate === p)}
              onClick={() => setPlate(plate === p ? null : p)}
            >
              {t(`rq.plate.${p}`)}
              <span className={plate === p ? 'opacity-80' : 'text-faint'}>
                {counts.data?.[p] ?? ''}
              </span>
            </button>
          ))}
        </div>
        <label htmlFor={searchId} className="relative flex items-center">
          <Icon
            name="search"
            size="sm"
            className="pointer-events-none absolute left-2.5 text-faint"
          />
          <input
            id={searchId}
            type="search"
            className={`${inputClass()} pl-8`}
            value={search}
            placeholder={t('shell.search')}
            aria-label={t('shell.search')}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <DataGrid<MyRequestRow>
          columns={columns}
          defaultVisible={MY_REQUEST_VISIBLE}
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
          onClearSearch={() => setSearch('')}
          onExport={access.can('export') ? () => void exporter.run() : undefined}
          exporting={exporter.exporting}
          empty={
            <EmptyState
              icon="msg"
              title={t('rq.my.empty')}
              actions={[
                {
                  id: 'write',
                  label: t('rq.btn'),
                  icon: 'msg',
                  // Как в прототипе: меню видов запроса у кнопки подвала.
                  onClick: () =>
                    document
                      .querySelector<HTMLElement>('[data-window] [data-rq-my-write]')
                      ?.click(),
                },
              ]}
            />
          }
          rowKey={(r) => r.id}
          titleKey="topic"
          label={t('rq.my.title')}
          labels={labels}
          onOpen={(r) => openRequestCard(r.id)}
        />
      </div>
    </Modal>
  );
}
