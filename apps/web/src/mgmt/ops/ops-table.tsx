'use client';

import { formatDateRu, formatSom, type FirmOpKind, type ListFilterValue } from '@buhuchet/domain';
import type { FirmOpListRow, FirmOpTotals } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  DataGrid,
  EmptyState,
  inputClass,
  PHONE_QUERY,
  Pill,
  Plate,
  Plates,
  useMediaQuery,
  type GridColumn,
} from '@buhuchet/ui';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { useT } from '../../l10n/provider';
import { useListExport } from '../../lists/export';
import { useGridLabels } from '../../lists/grid-labels';
import { useModuleStats } from '../../lists/stats';
import { SEARCH_DELAY_MS, useDebounced, useListPage } from '../../lists/use-list-page';
import { useViewSettings } from '../../lists/view-settings';
import { useShell } from '../../shell/context';
import { exportOps, fetchOps, fetchOpValues, type OpsPage } from '../money-data';
import { DATE_DESC, extraColumn, sharedExtraColumns } from './list-columns';
import { OpLine, OpSum, opSumText, WindowState } from './parts';
import type { MoneyWindows } from './windows';

/*
 * «Операции»: все движения денег фирмы одной таблицей (прототип v229 renderMaOps). «Статистика» считается
 * сервером по строкам после фильтра и поиска; на телефоне — короткие строки вместо карточек. Ту же таблицу
 * показывает отчёт «Движение денег»: за даты `from`–`to` и без переводов (`flowOnly`).
 */

const VISIBLE = ['d', 'k', 'g', 't', 'acc', 'sum'];
const TONE = { in: 'ok', out: 'bad', tr: 'plain' } as const;
type Filters = Record<string, ListFilterValue>;

function OpPlates({
  stats,
  kind,
  onKind,
}: {
  stats: FirmOpTotals | undefined;
  kind: string | null;
  /** Нет — плашки только показывают (телефон). */
  onKind?: (kind: FirmOpKind | null) => void;
}) {
  const t = useT();
  const { shown } = useModuleStats('ma');
  const s = stats ?? { in: 0, out: 0, net: 0, inCount: 0, outCount: 0, moves: 0 };
  const som = t('report.plate.som');
  const click = (k: FirmOpKind) =>
    onKind ? () => onKind(kind === k ? null : k) : undefined;
  return (
    <Plates shown={shown} static={!onKind}>
      <Plate
        id="in"
        icon="dn"
        color="green"
        label={t('ma.op.pl.in')}
        value={formatSom(s.in)}
        unit={som}
        sub={t('ma.op.pl.count', { n: s.inCount })}
        on={kind === 'in'}
        onClick={click('in')}
      />
      <Plate
        id="out"
        icon="up"
        color="red"
        label={t('ma.op.pl.out')}
        value={formatSom(s.out)}
        unit={som}
        sub={t('ma.op.pl.count', { n: s.outCount })}
        on={kind === 'out'}
        onClick={click('out')}
      />
      <Plate
        id="net"
        icon="scale"
        color={s.net < 0 ? 'red' : 'blue'}
        label={t('ma.op.pl.net')}
        value={formatSom(s.net)}
        unit={som}
        sub={t('ma.op.pl.net_sub')}
        onClick={onKind ? () => onKind(null) : undefined}
      />
      <Plate
        id="tr"
        icon="repeat"
        color="gray"
        label={t('ma.op.pl.tr')}
        value={String(s.moves)}
        sub={t('ma.op.pl.tr_sub')}
        on={kind === 'tr'}
        onClick={click('tr')}
      />
    </Plates>
  );
}

export interface OpsTableProps {
  windows: Pick<MoneyWindows, 'openOp'>;
  /** Фильтр, с которым таблицу открыли («Главное» → месяц). */
  initialFilters?: Readonly<Filters>;
  from?: string;
  to?: string;
  /** «Движение денег»: без переводов между своими счетами. */
  flowOnly?: boolean;
  /** Плашки «Пришло», «Ушло»: в отчёте они свои. */
  plates?: boolean;
}

const extraOf = ({ from, to, flowOnly }: OpsTableProps): Record<string, string> => ({
  ...(from ? { from } : {}),
  ...(to ? { to } : {}),
  ...(flowOnly ? { flow: '1' } : {}),
});

export function OpsTable(props: OpsTableProps) {
  const phone = useMediaQuery(PHONE_QUERY);
  return phone ? <OpsRows {...props} /> : <OpsGrid {...props} />;
}

/** Телефон: поиск, короткие строки, «Показать ещё». */
function OpsRows(props: OpsTableProps) {
  const t = useT();
  const { windows, initialFilters, plates = true } = props;
  const [text, setText] = useState('');
  const q = useDebounced(text.trim(), SEARCH_DELAY_MS);
  const params: Record<string, string> = {
    size: '50',
    sort: 'd.desc',
    ...(initialFilters && Object.keys(initialFilters).length
      ? { filters: JSON.stringify(initialFilters) }
      : {}),
    ...(q ? { q, qcols: VISIBLE.join(',') } : {}),
    ...extraOf(props),
  };
  const query = useInfiniteQuery({
    queryKey: ['list', 'ma.ops', 'rows', params],
    queryFn: ({ pageParam }) => fetchOps({ ...params, page: String(pageParam) }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * 50 < last.total ? last.page + 1 : undefined),
    placeholderData: keepPreviousData,
  });
  const pages = query.data?.pages;
  const rows = pages?.flatMap((p) => p.items) ?? [];
  const total = pages?.[0]?.total ?? 0;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {plates ? (
        <OpPlates stats={(pages?.[0] as OpsPage | undefined)?.stats} kind={null} />
      ) : null}
      <Box>
        <input
          type="search"
          data-ma-op-find=""
          className={inputClass()}
          placeholder={t('ma.op.find')}
          aria-label={t('ma.op.find_label')}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {!pages ? (
          <WindowState error={query.error} />
        ) : (
          <div data-ma-op-rows="">
            {rows.map((op) => (
              <OpLine key={op.id} op={op} onOpen={() => windows.openOp(op)} />
            ))}
            {rows.length ? null : <span className="text-faint">{t('ma.op.empty')}</span>}
          </div>
        )}
        {query.hasNextPage ? (
          <button
            type="button"
            data-ma-more=""
            className={buttonClass()}
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {t('ma.op.more', { n: total - rows.length })}
          </button>
        ) : null}
      </Box>
    </div>
  );
}

function OpsGrid(props: OpsTableProps) {
  const t = useT();
  const { windows, initialFilters, plates = true } = props;
  const { search, clearSearch, access } = useShell();
  const payView = access.can('payView');
  const labels = useGridLabels('ma.op.count');
  const view = useViewSettings('ma.ops');
  const columns = useMemo<GridColumn<FirmOpListRow>[]>(
    () => [
      {
        key: 'd',
        label: t('ma.op.col.date'),
        type: 'date',
        width: 104,
        text: (x) => formatDateRu(x.date),
      },
      {
        key: 'k',
        label: t('ma.op.col.kind'),
        type: 'enum',
        width: 112,
        text: (x) => t(`ma.op.${x.kind}`),
        cell: (x) => (
          <Pill size="sm" tone={TONE[x.kind]}>
            {t(`ma.op.${x.kind}`)}
          </Pill>
        ),
      },
      {
        key: 'g',
        label: t('ma.op.col.group'),
        type: 'enum',
        width: 140,
        text: (x) => x.group,
      },
      { key: 't', label: t('ma.op.col.title'), type: 'text', width: 250, text: (x) => x.title },
      {
        key: 'acc',
        label: t('ma.op.col.account'),
        type: 'enum',
        width: 165,
        text: (x) => x.account,
      },
      {
        key: 'sum',
        label: t('ma.op.col.sum'),
        type: 'money',
        width: 125,
        text: opSumText,
        cell: (x) => <OpSum op={x} />,
      },
      extraColumn(t, 'who', 'ma.op.col.who', 'text', { width: 220 }),
      extraColumn(t, 'mon', 'ma.op.col.mon', 'text'),
      extraColumn(t, 'e_sum', 'ma.op.col.e_sum', 'money'),
      extraColumn(t, 'e_left', 'ma.op.col.e_left', 'money'),
      extraColumn(t, 'files', 'ma.op.col.files', 'int', { width: 110 }),
      extraColumn(t, 'by', 'ma.op.col.by', 'enum'),
      extraColumn(t, 'at', 'ma.op.col.at', 'date', { width: 150 }),
      ...sharedExtraColumns<FirmOpListRow>(t, payView),
    ],
    [t, payView],
  );
  const { from, to, flowOnly } = props;
  const extra = useMemo(() => extraOf({ windows, from, to, flowOnly }), [windows, from, to, flowOnly]);
  const list = useListPage({
    gridKey: 'ma.ops',
    columns,
    audit: false,
    defaultVisible: VISIBLE,
    settings: view.settings,
    defaultSort: DATE_DESC,
    search,
    enabled: view.ready,
    fetchPage: fetchOps,
    extra,
    initialFilters,
  });
  const { params, visible, filters, setFilters } = list;
  const sendExport = useCallback(
    () => exportOps({ ...params, cols: visible.join(',') }),
    [params, visible],
  );
  const exporter = useListExport(sendExport);
  const loadValues = useCallback(
    (col: string, q?: string) => fetchOpValues(extra, col, q),
    [extra],
  );
  const k = filters.k;
  const kind = k?.type === 'enum' && k.values.length === 1 ? (k.values[0] ?? null) : null;
  return (
    <div data-ma-ops="" className="flex min-w-0 flex-col gap-3.5">
      {plates ? (
        <OpPlates
          stats={(list.data as OpsPage | undefined)?.stats}
          kind={kind}
          onKind={(next) => {
            const rest = Object.fromEntries(Object.entries(filters).filter(([c]) => c !== 'k'));
            setFilters(next ? { ...rest, k: { type: 'enum', values: [next] } } : rest);
          }}
        />
      ) : null}
      <DataGrid
        columns={columns}
        defaultVisible={VISIBLE}
        defaultSort={DATE_DESC}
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
        loadValues={loadValues}
        search={search}
        onClearSearch={clearSearch}
        onExport={access.can('export') ? () => void exporter.run() : undefined}
        exporting={exporter.exporting}
        empty={<EmptyState icon="list" title={t('ma.op.empty')} />}
        rowKey={(x) => x.id}
        titleKey="t"
        label={t('ma.op.title')}
        labels={labels}
        onOpen={windows.openOp}
      />
    </div>
  );
}
