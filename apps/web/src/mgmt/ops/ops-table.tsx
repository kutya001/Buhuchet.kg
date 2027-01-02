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
  Segments,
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
import { tabSubStore } from '../../shell/tab-sub';
import { KindLabel, kindIcon } from '../icons';
import { exportOps, fetchOps, fetchOpValues, type OpsPage } from '../money-data';
import { DATE_DESC, extraColumn, sharedExtraColumns } from './list-columns';
import { OP_ICON, opDir, OpLine, OpSum, opSumText, WindowState } from './parts';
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
  /** Нет — плашки только показывают («Движение денег»). */
  onKind?: (kind: FirmOpKind | null) => void;
}) {
  const t = useT();
  const { shown } = useModuleStats('ma');
  const s = stats ?? { in: 0, out: 0, net: 0, inCount: 0, outCount: 0, moves: 0 };
  const som = t('report.plate.som');
  const click = (k: FirmOpKind) => (onKind ? () => onKind(kind === k ? null : k) : undefined);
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

/** Подвкладка: сколько всего и до трёх самых больших «За что» с долей (Х3). */
function KindPlates({
  stats,
  sub,
  group,
  onGroup,
}: {
  stats: FirmOpTotals | undefined;
  sub: FirmOpKind;
  group: string | null;
  /** Нет — карточки только показывают (телефон). */
  onGroup?: (name: string | null) => void;
}) {
  const t = useT();
  const { shown } = useModuleStats('ma');
  const som = t('report.plate.som');
  const all = !stats ? 0 : sub === 'tr' ? stats.moved : stats[sub];
  const count = !stats ? 0 : sub === 'tr' ? stats.moves : stats[`${sub}Count`];
  const color = sub === 'tr' ? 'gray' : sub === 'in' ? 'green' : 'red';
  return (
    <Plates shown={shown} static={!onGroup}>
      <Plate
        id="total"
        icon={OP_ICON[sub]}
        color={color}
        label={t(sub === 'tr' ? 'ma.op.pl.moved' : `ma.op.pl.${sub}`)}
        value={formatSom(all)}
        unit={som}
        sub={t('ma.op.pl.count', { n: count })}
        onClick={onGroup && group ? () => onGroup(null) : undefined}
      />
      {(stats?.groups ?? []).map((g) => (
        <Plate
          key={g.name}
          id={`g-${g.icon}`}
          icon={kindIcon(g.icon)}
          color={color}
          label={g.name}
          value={formatSom(g.sum)}
          unit={som}
          sub={all ? t('ma.op.pl.share', { n: Math.round((g.sum / all) * 100) }) : undefined}
          on={group === g.name}
          onClick={onGroup ? () => onGroup(group === g.name ? null : g.name) : undefined}
        />
      ))}
    </Plates>
  );
}

/** «Все / Приходы / Расходы / Переводы» (Х3). */
function SubSegments({ sub, onSub }: { sub: OpsSub; onSub: (sub: OpsSub) => void }) {
  const t = useT();
  return (
    <div data-ma-sub="" className="max-w-full overflow-x-auto [&_button]:whitespace-nowrap">
      <Segments
        label={t('ma.op.tabs')}
        value={sub}
        options={SUBS.map((value) => ({ value, label: t(`ma.op.tab.${value}`) }))}
        onChange={onSub}
      />
    </div>
  );
}

const SUBS = ['all', 'in', 'out', 'tr'] as const;
export type OpsSub = (typeof SUBS)[number];
const COUNT = {
  all: 'ma.op.count',
  in: 'ma.op.count_in',
  out: 'ma.op.count_out',
  tr: 'ma.op.count_tr',
} as const;
const openSub = (sub: OpsSub) => tabSubStore.set('ma', 'ops', sub);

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
  /** Подвкладка «Операций»; в отчёте подвкладок нет. */
  sub?: OpsSub;
}

const extraOf = ({
  from,
  to,
  flowOnly,
  sub = 'all',
}: Omit<OpsTableProps, 'windows'>): Record<string, string> => ({
  ...(from ? { from } : {}),
  ...(to ? { to } : {}),
  ...(flowOnly ? { flow: '1' } : {}),
  ...(sub === 'all' ? {} : { kind: sub }),
});

export function OpsTable(props: OpsTableProps) {
  const phone = useMediaQuery(PHONE_QUERY);
  return phone ? <OpsRows {...props} /> : <OpsGrid {...props} />;
}

/** Телефон: поиск, короткие строки, «Показать ещё». */
function OpsRows(props: OpsTableProps) {
  const t = useT();
  const { windows, initialFilters, plates = true, sub = 'all' } = props;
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
  const stats = (pages?.[0] as OpsPage | undefined)?.stats;
  return (
    <div data-ma-ops="" className="flex min-w-0 flex-col gap-3">
      {props.sub ? <SubSegments sub={sub} onSub={openSub} /> : null}
      {!plates ? null : sub === 'all' ? (
        <OpPlates
          stats={stats}
          kind={null}
          onKind={props.sub ? (k) => k && openSub(k) : undefined}
        />
      ) : (
        <KindPlates stats={stats} sub={sub} group={null} />
      )}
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
  const { windows, initialFilters, plates = true, sub = 'all' } = props;
  const { search, clearSearch, access } = useShell();
  const payView = access.can('payView');
  const { from, to, flowOnly } = props;
  const shownKeys = sub === 'all' ? VISIBLE : VISIBLE.filter((c) => c !== 'k');
  const labels = useGridLabels(COUNT[sub]);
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
      // На подвкладке операции одного вида: столбец лишний.
      ...(sub === 'all'
        ? [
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
            } satisfies GridColumn<FirmOpListRow>,
          ]
        : []),
      {
        key: 'g',
        label: t('ma.op.col.group'),
        type: 'enum',
        width: 185,
        text: (x) => x.group,
        cell: (x) => (
          <KindLabel icon={x.icon} dir={opDir(x)}>
            {x.group}
          </KindLabel>
        ),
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
      ...(flowOnly
        ? [
            extraColumn<FirmOpListRow>(t, 'wd', 'mar.day.weekday', 'enum', { width: 130 }),
            extraColumn<FirmOpListRow>(t, 'wk', 'mar.day.kind', 'enum', { width: 190 }),
          ]
        : []),
      ...sharedExtraColumns<FirmOpListRow>(t, payView),
    ],
    [t, payView, sub, flowOnly],
  );
  const extra = useMemo(() => extraOf({ from, to, flowOnly, sub }), [from, to, flowOnly, sub]);
  const list = useListPage({
    gridKey: 'ma.ops',
    columns,
    audit: false,
    defaultVisible: shownKeys,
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
  const only = (key: string) => {
    const f = filters[key];
    return f?.type === 'enum' && f.vals.length === 1 ? (f.vals[0] ?? null) : null;
  };
  const without = (...keys: string[]) =>
    Object.fromEntries(Object.entries(filters).filter(([c]) => !keys.includes(c)));
  const stats = (list.data as OpsPage | undefined)?.stats;
  // У подвкладок свой набор «За что»: фильтр столбца на другой подвкладке дал бы пустой список.
  const toSub = (next: OpsSub) => {
    if (next === sub) return;
    setFilters(without('k', 'g'));
    openSub(next);
  };
  return (
    <div data-ma-ops="" className="flex min-w-0 flex-col gap-3.5">
      {props.sub ? <SubSegments sub={sub} onSub={toSub} /> : null}
      {!plates ? null : sub === 'all' ? (
        <OpPlates
          stats={stats}
          kind={only('k')}
          onKind={(next) => (next ? toSub(next) : setFilters(without('k')))}
        />
      ) : (
        <KindPlates
          stats={stats}
          sub={sub}
          group={only('g')}
          onGroup={(name) =>
            setFilters(name ? { ...without('g'), g: { type: 'enum', vals: [name] } } : without('g'))
          }
        />
      )}
      <DataGrid
        columns={columns}
        defaultVisible={shownKeys}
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
