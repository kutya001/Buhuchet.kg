'use client';

import type { YearMonth } from '@buhuchet/domain';
import { formatDateRu } from '@buhuchet/domain';
import type { MgmtEntry, MgmtPlanFact } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  DataGrid,
  EmptyState,
  MiniTable,
  Modal,
  type GridColumn,
  type MiniRow,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { useT } from '../../l10n/provider';
import type { Translate } from '../../l10n/translate';
import { useListExport } from '../../lists/export';
import { useGridLabels } from '../../lists/grid-labels';
import { useListPage } from '../../lists/use-list-page';
import { useViewSettings } from '../../lists/view-settings';
import { useShell } from '../../shell/context';
import {
  extraColumn,
  extraColumns,
  monthTitle,
  money,
  PlanPill,
  QueryGate,
  som,
  whole,
} from '../look';
import {
  calendarQuery,
  fetchPlanFactRows,
  mgmtApi,
  planFactQuery,
  planFactValues,
  type PlanFactRow,
} from './data';
import { EntryRow, PlanRow } from './plan-rows';
import { KindLabel } from '../icons';
import type { MgmtOpen } from './windows';

const VISIBLE = ['date', 'dir', 'title', 'group', 'status', 'sum', 'fact', 'left'];
const SORT = { key: 'date', dir: 'asc' } as const;

const planColumns = (t: Translate): GridColumn<PlanFactRow>[] => {
  const total = (v: number) => money(v);
  return [
    {
      key: 'date',
      label: t('mar.col.due'),
      type: 'date',
      width: 110,
      text: (x) => formatDateRu(x.date),
    },
    {
      key: 'dir',
      label: t('mar.col.dir'),
      type: 'enum',
      width: 130,
      text: (x) => t(x.dir === 'in' ? 'mar.in' : 'mar.out'),
    },
    { key: 'title', label: t('mar.col.who'), type: 'text', width: 250, text: (x) => x.title },
    {
      key: 'group',
      label: t('mar.col.for'),
      type: 'enum',
      width: 190,
      text: (x) => x.group,
      cell: (x) => (
        <KindLabel icon={x.icon} dir={x.dir === 'in' ? 1 : -1}>
          {x.group}
        </KindLabel>
      ),
    },
    {
      key: 'status',
      label: t('mar.col.status'),
      type: 'enum',
      width: 140,
      text: (x) => t(`mar.st.${x.status}`),
      cell: (x) => <PlanPill status={x.status} />,
    },
    {
      key: 'sum',
      label: t('mar.col.plan'),
      type: 'money',
      width: 120,
      text: (x) => (x.estimated ? t('mar.approx', { amount: money(x.sum) }) : money(x.sum)),
      total,
    },
    {
      key: 'fact',
      label: t('mar.col.fact'),
      type: 'money',
      width: 120,
      text: (x) => money(x.fact),
      total,
    },
    {
      key: 'left',
      label: t('mar.col.left'),
      type: 'money',
      width: 120,
      text: (x) => money(x.left),
      total,
    },
    extraColumn('note', t('mar.col.for_note'), 'text', 220),
    extraColumn('late', t('mar.col.late'), 'int', 140),
    extraColumn('account', t('mar.col.account'), 'enum', 160),
    {
      ...extraColumn<PlanFactRow>('source', t('mar.col.source'), 'enum', 170),
      text: (x) => (x.extra.source ? t(`mar.src.${x.extra.source as 'fee'}`) : ''),
    },
    ...extraColumns<PlanFactRow>(t, [
      'c_inn',
      'c_ph',
      'c_resp',
      'c_form',
      'c_reg',
      'c_ctr',
      'c_last',
      's_inn',
      's_ph',
      's_rq',
      's_last',
    ]),
  ];
};

type Side = MgmtPlanFact['in'];
interface Picked {
  dir: 'in' | 'out';
  key: string;
  name: string;
}

/** «План и факт» месяца (прототип `maPfHtml`): приход и расход по видам и все строки плана таблицей. */
export function PlanFact({
  month,
  today,
  canEdit,
  win,
}: {
  month: YearMonth;
  today: string;
  canEdit: boolean;
  win: MgmtOpen;
}) {
  const t = useT();
  const query = useQuery(planFactQuery(month));
  const [picked, setPicked] = useState<Picked | null>(null);
  return (
    <div data-plan-fact="" className="flex min-w-0 flex-col gap-3.5">
      <QueryGate query={query}>
        {(data) => (
          <div className="grid grid-cols-2 items-stretch gap-3.5 max-md:grid-cols-1">
            <SideBox dir="out" side={data.out} onPick={setPicked} />
            <SideBox dir="in" side={data.in} onPick={setPicked} />
          </div>
        )}
      </QueryGate>
      <PlanFactGrid key={month} month={month} win={win} />
      <Modal
        open={!!picked}
        onClose={() => setPicked(null)}
        title={picked?.name ?? ''}
        sub={monthTitle(month)}
        footer={
          <button type="button" className={buttonClass('cta')} onClick={() => setPicked(null)}>
            {t('mar.close')}
          </button>
        }
      >
        {picked ? (
          <GroupRows month={month} picked={picked} today={today} canEdit={canEdit} win={win} />
        ) : null}
      </Modal>
    </div>
  );
}

/** Строки вида: те же, что в календаре месяца. */
function GroupRows({
  month,
  picked,
  today,
  canEdit,
  win,
}: {
  month: YearMonth;
  picked: Picked;
  today: string;
  canEdit: boolean;
  win: MgmtOpen;
}) {
  const query = useQuery(calendarQuery(month));
  return (
    <QueryGate query={query}>
      {(data) =>
        picked.key === '*' ? (
          <div>
            {data.unplanned
              .filter((x: MgmtEntry) => (picked.dir === 'in' ? x.sum > 0 : x.sum < 0))
              .map((x) => (
                <EntryRow key={x.id} row={x} win={win} />
              ))}
          </div>
        ) : (
          <div>
            {data.rows
              .filter(
                (x) => x.dir === picked.dir && x.groupKey === picked.key && x.status !== 'skipped',
              )
              .map((x) => (
                <PlanRow key={x.id} row={x} today={today} win={win} canEdit={canEdit} />
              ))}
          </div>
        )
      }
    </QueryGate>
  );
}

const STAT = 'flex min-w-0 flex-col';
function SideBox({
  dir,
  side,
  onPick,
}: {
  dir: 'in' | 'out';
  side: Side;
  onPick: (p: Picked) => void;
}) {
  const t = useT();
  const rows: MiniRow[] = side.groups.map((g) => ({
    key: g.key,
    cells: {
      name: (
        <KindLabel icon={g.icon} dir={dir === 'in' ? 1 : -1} wrap>
          {g.name}
        </KindLabel>
      ),
      plan: g.estimated ? t('mar.approx', { amount: whole(g.plan) }) : whole(g.plan),
      fact: whole(g.fact),
      left: whole(g.left),
    },
  }));
  if (side.unplanned)
    rows.push({
      key: '*',
      cells: { name: t('mar.pf.free'), plan: '—', fact: whole(side.unplanned), left: '—' },
    });
  const names = new Map(side.groups.map((g) => [g.key, g.name]));
  return (
    <div data-pf-side={dir}>
      <Box
        title={t(`mar.pf.${dir}`)}
        actions={
          side.plan ? <span className="text-[12px] font-normal">{side.percent} %</span> : null
        }
      >
        <div className="grid grid-cols-3 gap-2.5 text-[12.5px] text-muted">
          <div className={STAT}>
            <span>{t(dir === 'in' ? 'mar.pf.plan_in' : 'mar.pf.plan_out')}</span>
            <b className="text-[18px] text-ink tabular-nums max-md:text-[16px]">
              {whole(side.plan)}
            </b>
          </div>
          <div className={STAT}>
            <span>{t(dir === 'in' ? 'mar.pf.fact_in' : 'mar.pf.fact_out')}</span>
            <b className="text-[18px] text-ink tabular-nums max-md:text-[16px]">
              {whole(side.fact)}
            </b>
          </div>
          <div className={STAT}>
            <span>{t('mar.pf.left')}</span>
            <b
              className={`text-[18px] tabular-nums max-md:text-[16px] ${side.left > 0 ? 'text-caution-label' : 'text-ink'}`}
            >
              {whole(side.left)}
            </b>
          </div>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-pane-alt">
          <div
            className="h-full rounded-full bg-accent"
            style={{ width: `${Math.min(100, side.percent)}%` }}
          />
        </div>
        <MiniTable
          label={t(`mar.pf.${dir}`)}
          empty={t('mar.pf.empty')}
          phoneCards={false}
          columns={[
            { key: 'name', label: t('mar.col.kind') },
            { key: 'plan', label: t('mar.col.plan'), numeric: true },
            { key: 'fact', label: t('mar.col.fact'), numeric: true },
            { key: 'left', label: t('mar.col.left'), numeric: true },
          ]}
          rows={rows}
          onOpen={(key) => onPick({ dir, key, name: names.get(key) ?? t('mar.pf.free') })}
        />
        {Math.abs(side.diff) >= 50 ? (
          <span className="text-[12px] text-muted">
            {t(side.diff > 0 ? 'mar.pf.diff_more' : 'mar.pf.diff_less', {
              amount: t('mar.som', { amount: som(Math.abs(side.diff)) }),
            })}
          </span>
        ) : null}
      </Box>
    </div>
  );
}

function PlanFactGrid({ month, win }: { month: YearMonth; win: MgmtOpen }) {
  const t = useT();
  const { search, clearSearch, access } = useShell();
  const columns = useMemo(() => planColumns(t), [t]);
  const labels = useGridLabels('mar.pf.count');
  const view = useViewSettings('ma.pf');
  const extra = useMemo(() => ({ month }), [month]);
  const list = useListPage({
    gridKey: 'ma.pf',
    columns,
    audit: false,
    defaultVisible: VISIBLE,
    settings: view.settings,
    defaultSort: SORT,
    search,
    enabled: view.ready,
    fetchPage: fetchPlanFactRows,
    extra,
  });
  const { params, visible } = list;
  const send = useCallback(
    () =>
      mgmtApi['plan-fact'].export.$get({
        query: { ...params, month, cols: visible.join(',') },
      }),
    [params, visible, month],
  );
  const exporter = useListExport(send);
  const loadValues = useMemo(() => planFactValues(month), [month]);
  return (
    <DataGrid<PlanFactRow>
      columns={columns}
      defaultVisible={VISIBLE}
      defaultSort={SORT}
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
      empty={<EmptyState icon="calendar" title={t('mar.pf.empty')} />}
      rowKey={(x) => x.id}
      titleKey="title"
      label={t('mar.cal.view.pf')}
      labels={labels}
      onOpen={(x) => win.open(x.target)}
    />
  );
}
