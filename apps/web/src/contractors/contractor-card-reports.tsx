'use client';

import { formatSom, type GridKey } from '@buhuchet/domain';
import {
  ListValues,
  ReportList,
  type Assignment,
  type Contractor,
  type ReportRow,
} from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  DataGrid,
  EmptyState,
  Fold,
  Icon,
  iconButtonClass,
  MiniTable,
  PHONE_QUERY,
  Tag,
  useMediaQuery,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { api, apiFailure } from '../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { catalogQuery } from '../dicts/dicts-data';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { useListExport } from '../lists/export';
import { useGridLabels } from '../lists/grid-labels';
import { useListPage, type FetchListPage } from '../lists/use-list-page';
import { useViewSettings } from '../lists/view-settings';
import { useReportActions, type ReportActions } from '../reports/report-actions';
import {
  ContractorReportMonths,
  ReportsModeSwitch,
  useReportsMode,
} from '../reports/report-months';
import { type MonthsCardView } from '../reports/report-months-model';
import { useReportKanban } from '../reports/use-report-board';
import {
  REPORT_AUDIT,
  REPORT_DEFAULT_SORT,
  reportColumns,
  reportShortCard,
  reportDefaultVisible,
  reportTone,
} from '../reports/report-columns';
import { useShell } from '../shell/context';
import { AssignmentDialog } from './assignment-dialog';
import { assignmentsQuery } from './contractor-data';
import { useNotNeededRemove } from './not-needed-remove';
import { RatesDialog } from './rates-dialog';
import { NotNeededNote } from './report-pick';
import { reportPickQuery } from './report-pick-data';
import { Faint } from './contractor-card-main';

/* «Сдаёт отчёты» и вкладка «Отчёты» карточки контрагента (разделено из contractor-card.tsx, аудит 06.12, Н-34). */
const REPORTS_GRID: GridKey = 'cps.reports';
/**
 * «Сдаёт отчёты · N» (прототип v137 openCp, `cp-asl`, `cp-asg`): виды отчётов короткими названиями, а
 * под «Ставки, сроки и ответственные» — действующие назначения: вид и код формы, орган,
 * срок сдачи с метками «по статусу», «разовый», «только оплата», ставка, повторяющаяся сумма, с какого и
 * по какой месяц, ответственный («отдельно» — свой у вида), примечание и «Изменить назначение» (право
 * «Назначать отчёты»). Над таблицей — «По статусу «…» не нужны». На телефоне — плитка на вид. В
 * заголовке — «Подбор отчётов» и, с правом «Назначать отчёты», «Ставки» (окно «Ставки и сроки отчётов»).
 */
export function AssignmentsBox({
  t,
  c,
  onPick,
}: {
  t: Translate;
  c: Contractor;
  onPick: (() => void) | null;
}) {
  const { access } = useShell();
  const query = useQuery(assignmentsQuery(c.id));
  const catalog = useQuery(catalogQuery).data;
  const [edit, setEdit] = useState<{ a: Assignment; open: boolean; n: number } | null>(null);
  const [rates, setRates] = useState<DialogSlot<null> | null>(null);
  const list = (query.data ?? []).filter((a) => !a.endedOn);
  const canEdit = access.can('assign') && c.serviceStatus !== 'archived';
  // «Снять» у «По статусу «…» не нужны» — кто может менять отчёты в «Подборе отчётов» (прототип pkEdit:
  // «Создавать контрагентов» или «Назначать отчёты» в своей области), как решает сервер.
  const pickable =
    c.kind === 'regular' &&
    c.serviceStatus !== 'archived' &&
    (access.can('assign') || access.can('createCp'));
  const pickEdit = useQuery({ ...reportPickQuery({ contractorId: c.id }), enabled: pickable }).data
    ?.edit.types;
  const notNeeded = useNotNeededRemove(
    c.id,
    list.map((a) => a.reportTypeCode),
  );
  const month = (d: string | null) => (d ? `${d.slice(5, 7)}.${d.slice(0, 4)}` : null);
  return (
    <Box
      title={t('cp.card.asg.title', { n: list.length })}
      actions={
        onPick || (canEdit && list.length) ? (
          <>
            {onPick ? (
              <button
                type="button"
                data-cp-pick=""
                title={t('cp.card.asg.pick_title')}
                className={`${buttonClass('default', 'sm')} normal-case tracking-normal`}
                onClick={onPick}
              >
                <Icon name="list" size="sm" />
                {t('cp.card.asg.pick')}
              </button>
            ) : null}
            {canEdit && list.length ? (
              <button
                type="button"
                data-cp-rates=""
                title={t('cp.card.asg.rates_title')}
                className={`${buttonClass('default', 'sm')} normal-case tracking-normal`}
                onClick={() => setRates(openSlot(null))}
              >
                <Icon name="sliders" size="sm" />
                {t('cp.card.asg.rates')}
              </button>
            ) : null}
          </>
        ) : null
      }
    >
      {catalog ? (
        <NotNeededNote
          benefits={c.benefits.map((b) => b.code)}
          assigned={list.map((a) => a.reportTypeCode)}
          catalog={catalog}
          {...(pickable && pickEdit ? { onRemove: notNeeded.onRemove } : {})}
        />
      ) : null}
      {query.data && !list.length ? <Faint>{t('cp.card.asg.none')}</Faint> : null}
      {list.length ? (
        <div data-cp-asg-tags="" className="flex flex-wrap gap-1.5">
          {list.map((a) => (
            <Tag key={a.id} title={a.reportTypeName}>
              {a.reportTypeShort}
            </Tag>
          ))}
        </div>
      ) : null}
      {list.length ? (
        <Fold title={t('cp.card.asg.det')} data-cp-det="asg">
          <MiniTable
            label={t('cp.card.asg.title', { n: list.length })}
            empty={t('cp.card.asg.none')}
            columns={[
              { key: 'type', label: t('cp.card.asg.col.type') },
              { key: 'organ', label: t('cp.card.asg.col.organ') },
              { key: 'due', label: t('cp.card.asg.col.due') },
              { key: 'rate', label: t('cp.card.asg.col.rate') },
              { key: 'fixed', label: t('cp.card.asg.col.fixed'), numeric: true },
              { key: 'from', label: t('cp.card.asg.col.from') },
              { key: 'until', label: t('cp.card.asg.col.until') },
              { key: 'resp', label: t('cp.card.asg.col.resp') },
              { key: 'note', label: t('cp.card.asg.col.note') },
              ...(canEdit ? [{ key: 'edit', label: '', actions: true }] : []),
            ]}
            rows={list.map((a) => ({
              key: a.id,
              wide: ['due', 'note'],
              cells: {
                type: (
                  <span title={a.reportTypeName}>
                    <b>{a.reportTypeShort}</b>{' '}
                    <Faint>{catalog?.type(a.reportTypeCode)?.formCode ?? ''}</Faint>
                  </span>
                ),
                organ: a.authority,
                due: (
                  <span className="inline-flex flex-wrap items-center gap-1">
                    {a.dueText}
                    {a.dueStatus ? (
                      <Tag title={t('cp.card.asg.tag.status_title', { name: a.dueStatus.name })}>
                        {t('cp.card.asg.tag.status')}
                      </Tag>
                    ) : null}
                    {a.oneOff ? <Tag>{t('cp.card.asg.tag.oneoff')}</Tag> : null}
                    {a.act === 'pay' ? <Tag>{t('cp.card.asg.tag.pay')}</Tag> : null}
                    {!a.typeActive ? <Tag>{t('cp.card.asg.tag.off')}</Tag> : null}
                  </span>
                ),
                // Подсказка с другим периодом «Ставок по датам» (Д1 п. 3; прототип v213 `aRateOther`).
                rate: a.rateOther ? (
                  <span className="flex flex-col">
                    {a.rateText || '—'}
                    <span className="text-[12px] leading-[1.4] text-muted" data-rate-other="">
                      {a.rateOther}
                    </span>
                  </span>
                ) : (
                  a.rateText || '—'
                ),
                fixed:
                  a.fixedAmount !== null ? (
                    <span className="inline-flex items-center gap-1">
                      <Icon name="repeat" size="sm" />
                      {formatSom(a.fixedAmount)}
                    </span>
                  ) : (
                    <Faint>—</Faint>
                  ),
                from: month(a.fromMonth),
                until: month(a.untilMonth) ?? <Faint>—</Faint>,
                resp: (
                  <span>
                    {a.responsible?.shortName ?? c.responsible?.shortName ?? '—'}
                    {a.responsible ? (
                      <>
                        {' '}
                        <Tag>{t('cp.card.asg.tag.separate')}</Tag>
                      </>
                    ) : null}
                  </span>
                ),
                note: a.note || <Faint>—</Faint>,
                edit: (
                  <button
                    type="button"
                    data-asg-edit={a.reportTypeCode}
                    className={iconButtonClass('sm')}
                    title={t('cp.card.asg.edit', { name: a.reportTypeShort })}
                    aria-label={t('cp.card.asg.edit', { name: a.reportTypeShort })}
                    onClick={(e) => {
                      e.stopPropagation();
                      setEdit({ a, open: true, n: (edit?.n ?? 0) + 1 });
                    }}
                  >
                    <Icon name="edit" size="sm" />
                  </button>
                ),
              },
            }))}
          />
        </Fold>
      ) : null}
      {edit ? (
        <AssignmentDialog
          key={`asg-${edit.n}`}
          assignment={edit.a}
          contractor={{ id: c.id, responsible: c.responsible?.id ?? null }}
          open={edit.open}
          onClose={() => setEdit({ ...edit, open: false })}
        />
      ) : null}
      {notNeeded.dialog}
      {rates ? (
        <RatesDialog
          key={`rates-${rates.n}`}
          contractor={c}
          assignments={list}
          open={rates.open}
          onClose={() => setRates(closeSlot)}
        />
      ) : null}
    </Box>
  );
}

/**
 * «Отчёты к сдаче» карточки (прототип repGrid('cp-rep', compact)): общий список отчётов только этого
 * контрагента — без поиска оболочки и без столбца «Контрагент» по умолчанию; строка открывает карточку
 * отчёта, меню — те же действия, что в «Отчётах для сдачи».
 */
function ReportsListTab({
  contractorId,
  reports,
  lead,
}: {
  contractorId: string;
  reports: ReportActions;
  lead: ReactNode;
}) {
  const t = useT();
  const { access } = useShell();
  const phone = useMediaQuery(PHONE_QUERY);
  const labels = useGridLabels('report.count');
  const taxpay = access.feature('taxpay');
  const stepQuick = reports.quick;
  const columns = useMemo(
    () =>
      reportColumns(t, {
        waiting: false,
        confirm: access.reportConfirm,
        waitDays: 3,
        phone,
        taxpay,
        quick: stepQuick,
      }),
    [t, access.reportConfirm, phone, taxpay, stepQuick],
  );
  // Телефон (прототип v141): короткая карточка отчёта.
  const phoneCard = useMemo(
    () => reportShortCard(t, { confirm: access.reportConfirm, title: 'type', quick: stepQuick }),
    [t, access.reportConfirm, stepQuick],
  );
  const defaultVisible = useMemo(
    () => reportDefaultVisible(false, taxpay).filter((k) => k !== 'cp'),
    [taxpay],
  );
  const view = useViewSettings(REPORTS_GRID);
  const extra = useMemo(() => ({ tab: 'all' as const, contractorId }), [contractorId]);
  const fetchPage = useCallback<FetchListPage<ReportRow>>(async (params) => {
    const res = await api.api.reports.$get({ query: params });
    if (!res.ok) throw await apiFailure(res);
    return ReportList.parse(await res.json());
  }, []);
  // Значения фильтров и «В Excel» — тоже только по отчётам контрагента (прототип repGrid в карточке).
  const loadValues = useCallback(
    async (col: string, q?: string) => {
      const query = { col, tab: 'all' as const, contractorId };
      const res = await api.api.reports.values.$get({ query: q ? { ...query, q } : query });
      if (!res.ok) throw await apiFailure(res);
      return ListValues.parse(await res.json());
    },
    [contractorId],
  );
  const kanban = useReportKanban(reports.drop);
  const list = useListPage({
    gridKey: REPORTS_GRID,
    columns,
    defaultVisible,
    settings: view.settings,
    defaultSort: REPORT_DEFAULT_SORT,
    search: '',
    enabled: view.ready,
    fetchPage,
    extra,
    kanban,
  });
  const { params, visible } = list;
  const sendExport = useCallback(
    () => api.api.reports.export.$get({ query: { ...params, cols: visible.join(',') } }),
    [params, visible],
  );
  const exporter = useListExport(sendExport);
  return (
    <div className="flex flex-col gap-2.5">
      {lead}
      <DataGrid
        columns={columns}
        audit={REPORT_AUDIT}
        defaultVisible={defaultVisible}
        defaultSort={REPORT_DEFAULT_SORT}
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
        onExport={access.can('export') ? () => void exporter.run() : undefined}
        exporting={exporter.exporting}
        empty={<EmptyState icon="file" title={t('cp.card.reports_empty')} />}
        rowKey={(r) => r.id}
        titleKey="type"
        phoneCard={phoneCard}
        kanban={kanban}
        rowTone={reportTone}
        label={t('cp.card.tab.reports')}
        labels={labels}
        actions={reports.actions}
        onOpen={reports.openCard}
        bulk={reports.bulk('all')}
      />
    </div>
  );
}

/**
 * Вкладка «Отчёты к сдаче» (решение заказчика 13.11.2026, прототип v90 `rmCardHtml`): «По месяцам» (по
 * умолчанию) — что сдать и что оплатить за каждый месяц, или «Списком» — прежний общий список; выбор
 * запоминает браузер. Действия и окна отчёта — одни на оба вида.
 */
export function ReportsTab({
  contractorId,
  archived,
  view,
  onView,
}: {
  contractorId: string;
  archived: boolean;
  view: MonthsCardView;
  onView: (view: MonthsCardView) => void;
}) {
  const reports = useReportActions();
  const [mode, setMode] = useReportsMode();
  const lead = <ReportsModeSwitch mode={mode} onChange={setMode} />;
  return (
    <>
      {mode === 'months' ? (
        <ContractorReportMonths
          contractorId={contractorId}
          archived={archived}
          reports={reports}
          lead={lead}
          view={view}
          onView={onView}
        />
      ) : (
        <ReportsListTab contractorId={contractorId} reports={reports} lead={lead} />
      )}
      {reports.dialogs}
    </>
  );
}
