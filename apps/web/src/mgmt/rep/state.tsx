'use client';

import { formatDateRu, monthLabel, monthOf, sumOf } from '@buhuchet/domain';
import type { MgmtStateRecord, MgmtStateReport } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  DataGrid,
  EmptyState,
  linkButtonClass,
  Pill,
  PHONE_QUERY,
  useMediaQuery,
  type GridColumn,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useT } from '../../l10n/provider';
import { useListExport } from '../../lists/export';
import { useGridLabels } from '../../lists/grid-labels';
import { useListPage } from '../../lists/use-list-page';
import { useViewSettings } from '../../lists/view-settings';
import { useShell } from '../../shell/context';
import { mgmtApi } from '../cal/data';
import type { MgmtOpen } from '../cal/windows';
import { Fold, setFolds, useFolds } from '../fold';
import { KindDot, KindLabel } from '../icons';
import { ListDialog, SumLines } from '../list-dialog';
import { money, QueryGate, som, whole } from '../look';
import { fetchStateRecords, stateQuery, stateRecordValues } from './data';
import type { ShowEntries } from './index';
import { Formula, TwoColumns } from './parts';
import { oldestFirst, RecordLines, recordHint } from './records';

type Line = MgmtStateReport['has'][number];
type Side = 'has' | 'owe';
/** Групп внутри строки сразу; больше — «Показать все» отдельным окном. */
const GROUPS = 8;
const foldId = (key: string, sub = '') => `state:${key}${sub ? `|${sub}` : ''}`;

interface Shown {
  title: string;
  sub: string;
  body: ReactNode;
}

/**
 * «Что есть и что должны» на сегодня (Ц2; прототип v229 modules/mgmt-bal.js `maRepState`): строка раскрывается до
 * людей, статей и месяцев, а те — до самих записей; счёт — до того, за что пришло и ушло.
 */
export function StateReport({ win, onEntries }: { win: MgmtOpen; onEntries: ShowEntries }) {
  const t = useT();
  const phone = useMediaQuery(PHONE_QUERY);
  const query = useQuery(stateQuery);
  const folds = useFolds();
  const [list, setList] = useState<Shown | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const show = (next: Shown) => {
    setList(next);
    setListOpen(true);
  };
  return (
    <>
      <QueryGate query={query}>
        {(data) => {
          const ids = [...data.has, ...data.owe].filter((x) => x.sum).map((x) => foldId(x.key));
          const full = ids.every((id) => folds.has(id));
          const box = (
            side: Side,
            title: string,
            total: number,
            nothing: string,
            foot?: ReactNode,
          ) => {
            const lines = data[side].filter((x) => x.sum).sort((a, b) => b.sum - a.sum);
            const zero = data[side].filter((x) => !x.sum && x.key !== 'noacc');
            return (
              <Box
                title={title}
                actions={
                  <span data-state-total={side} className="whitespace-nowrap tabular-nums">
                    {t('mar.som', { amount: whole(total) })}
                  </span>
                }
              >
                {lines.length ? (
                  <div className="flex flex-col">
                    {lines.map((x) => (
                      <StateLine
                        key={x.key}
                        line={x}
                        side={side}
                        data={data}
                        win={win}
                        onEntries={onEntries}
                        onAll={(name, rows) =>
                          show({
                            title: name,
                            sub: t('mar.bal.today'),
                            body: <RecordLines rows={rows} win={win} />,
                          })
                        }
                      />
                    ))}
                  </div>
                ) : (
                  <span className="text-[13px] text-faint">{nothing}</span>
                )}
                {zero.length ? (
                  <span className="text-[12px] text-muted">
                    {t('mar.rep.zero', {
                      names: zero.map((x) => t(`mar.state.${x.key}`).toLowerCase()).join(', '),
                    })}
                  </span>
                ) : null}
                {foot}
              </Box>
            );
          };
          return (
            <>
              <Formula
                parts={[
                  { id: 'has', label: t('mar.rep.has'), value: data.hasTotal },
                  { id: 'owe', label: t('mar.rep.owe'), value: data.oweTotal, sign: '−' },
                  {
                    id: 'rest',
                    label: t('mar.rep.rest'),
                    value: data.net,
                    sign: '=',
                    tone: data.net < 0 ? 'bad' : 'ok',
                  },
                ]}
              />
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 text-[12px] text-muted">{t('mar.bal.press')}</span>
                {ids.length ? (
                  <button
                    type="button"
                    data-state-all=""
                    className={buttonClass('default', 'sm')}
                    onClick={() => setFolds(ids, !full)}
                  >
                    {t(full ? 'mar.bal.close_all' : 'mar.bal.open_all')}
                  </button>
                ) : null}
              </div>
              <TwoColumns
                left={box(
                  'has',
                  t('mar.rep.has_list'),
                  data.hasTotal,
                  t('mar.bal.nothing'),
                  data.projects.sum ? (
                    <button
                      type="button"
                      data-state-projects=""
                      className={`${linkButtonClass()} text-left`}
                      onClick={() =>
                        show({
                          title: t('mar.bal.projects_title'),
                          sub: t('mar.bal.projects_sub'),
                          body: <SumLines win={win} rows={data.projects.items} />,
                        })
                      }
                    >
                      {t('mar.bal.projects', {
                        amount: t('mar.som', { amount: som(data.projects.sum) }),
                      })}
                    </button>
                  ) : null,
                )}
                right={box('owe', t('mar.rep.owe_list'), data.oweTotal, t('mar.bal.no_debts'))}
              />
              {phone ? null : (
                <StateGrid
                  win={win}
                  has={new Set(data.has.map((x) => x.key))}
                  icons={new Map([...data.has, ...data.owe].map((x) => [x.key, x.icon]))}
                />
              )}
            </>
          );
        }}
      </QueryGate>
      <ListDialog
        open={listOpen}
        onClose={() => setListOpen(false)}
        title={list?.title ?? ''}
        sub={list?.sub}
      >
        {list?.body}
      </ListDialog>
    </>
  );
}

/** Строка отчёта: раскрывается до групп, большая сумма сверху. */
function StateLine({
  line,
  side,
  data,
  win,
  onEntries,
  onAll,
}: {
  line: Line;
  side: Side;
  data: MgmtStateReport;
  win: MgmtOpen;
  onEntries: ShowEntries;
  onAll: (name: string, rows: readonly MgmtStateRecord[]) => void;
}) {
  const t = useT();
  const name = t(`mar.state.${line.key}`);
  const own = data.records.filter((x) => x.key === line.key);
  const late = sumOf(
    own.filter((x) => x.late),
    (x) => x.sum,
  );
  const bySub = new Map<string, MgmtStateRecord[]>();
  for (const x of own) bySub.set(x.sub, [...(bySub.get(x.sub) ?? []), x]);
  const groups = [...bySub]
    .map(([sub, rows]) => ({
      sub,
      rows: [...rows].sort(oldestFirst),
      sum: sumOf(rows, (x) => x.sum),
      late: Math.max(0, ...rows.map((x) => x.late)),
    }))
    .sort((a, b) => b.sum - a.sum);
  const open = (x: MgmtStateRecord) =>
    win.canOpen(x.target) ? () => win.open(x.target) : undefined;
  return (
    <Fold
      id={foldId(line.key)}
      head={
        <>
          <KindDot icon={line.icon} dir={side === 'has' ? 1 : -1} />
          <span className="min-w-0 flex-1">
            <b className="font-medium">{name}</b>
            {late ? (
              <small className="block text-[12px] text-danger">
                {t('mar.bal.late', { amount: whole(late) })}
              </small>
            ) : null}
          </span>
          <b data-state-line={line.key} className="whitespace-nowrap tabular-nums">
            {whole(line.sum)}
          </b>
        </>
      }
    >
      <Inner>
        {groups.slice(0, GROUPS).map((g) => {
          const [only] = g.rows;
          if (line.key === 'money') {
            const target = only!.target;
            const key = target?.kind === 'account' ? target.id : null;
            const account = data.accounts.find((a) => a.key === key);
            return (
              <Fold
                key={g.sub}
                id={foldId(line.key, g.sub)}
                head={<GroupHead title={g.sub} sub={only!.hint} sum={g.sum} />}
              >
                <Inner>
                  {account ? (
                    <AccountLines
                      account={account}
                      today={data.today}
                      onEntries={onEntries}
                      onOpen={open(only!)}
                    />
                  ) : null}
                </Inner>
              </Fold>
            );
          }
          if (g.rows.length === 1)
            return (
              <Row
                key={g.sub}
                id={only!.id}
                title={g.sub}
                hint={[only!.title === g.sub ? '' : only!.title, recordHint(t, only!)]
                  .filter(Boolean)
                  .join(' · ')}
                sum={g.sum}
                bad={g.late > 0}
                onOpen={open(only!)}
              />
            );
          return (
            <Fold
              key={g.sub}
              id={foldId(line.key, g.sub)}
              head={
                <GroupHead
                  title={g.sub}
                  sub={
                    g.late
                      ? t('mar.bal.records_late', { count: g.rows.length, days: g.late })
                      : t('mar.bal.records', { count: g.rows.length })
                  }
                  bad={g.late > 0}
                  sum={g.sum}
                />
              }
            >
              <Inner>
                {g.rows.map((x) => (
                  <Row
                    key={x.id}
                    id={x.id}
                    title={x.title}
                    hint={recordHint(t, x)}
                    sum={x.sum}
                    bad={x.late > 0}
                    onOpen={open(x)}
                  />
                ))}
              </Inner>
            </Fold>
          );
        })}
        {groups.length > GROUPS ? (
          <button
            type="button"
            data-state-more={line.key}
            className={`${linkButtonClass()} px-1`}
            onClick={() => onAll(name, own)}
          >
            {t('mar.bal.show_all', { count: groups.length })}
          </button>
        ) : null}
      </Inner>
    </Fold>
  );
}

const Inner = ({ children }: { children: ReactNode }) => (
  <div className="mb-2 ml-2.5 flex flex-col border-l-2 border-line pl-3.5 max-md:ml-1 max-md:pl-2">
    {children}
  </div>
);

function GroupHead({
  title,
  sub,
  sum,
  bad = false,
}: {
  title: string;
  sub: string;
  sum: number;
  bad?: boolean;
}) {
  return (
    <>
      <span className="min-w-0 flex-1">
        <b className="font-medium">{title}</b>
        {sub ? (
          <small className={`block text-[12px] ${bad ? 'text-danger' : 'text-muted'}`}>{sub}</small>
        ) : null}
      </span>
      <span className="whitespace-nowrap tabular-nums">{whole(sum)}</span>
    </>
  );
}

function Row({
  id,
  title,
  hint,
  sum,
  bad = false,
  onOpen,
}: {
  id: string;
  title: string;
  hint: string;
  sum: number;
  bad?: boolean;
  onOpen?: () => void;
}) {
  return (
    <button
      type="button"
      data-state-record={id}
      disabled={!onOpen}
      className="flex w-full items-center justify-between gap-2.5 rounded-md border-0 bg-transparent px-1 py-1.5 text-left text-ink enabled:cursor-pointer enabled:hover:bg-row-hover max-md:min-h-10"
      onClick={onOpen}
    >
      <span className="min-w-0">
        <b className="font-medium">{title}</b>
        {hint ? (
          <small className={`block text-[12px] ${bad ? 'text-danger' : 'text-muted'}`}>
            {hint}
          </small>
        ) : null}
      </span>
      <span className="mr-6 whitespace-nowrap tabular-nums">{whole(sum)}</span>
    </button>
  );
}

/** Внутри счёта: сколько было на начало месяца и за что пришло и ушло. */
function AccountLines({
  account,
  today,
  onEntries,
  onOpen,
}: {
  account: MgmtStateReport['accounts'][number];
  today: string;
  onEntries: ShowEntries;
  onOpen?: () => void;
}) {
  const t = useT();
  const { month, rows } = account;
  return (
    <>
      <Row
        id={`${account.key}:start`}
        title={t('mar.bal.acc_start', { date: formatDateRu(`${month}-01`) })}
        hint={rows.length && month !== monthOf(today) ? t('mar.bal.acc_last') : ''}
        sum={account.start}
      />
      {rows.length ? (
        rows.map((r) => {
          const name =
            r.group === 'tr' ? t(r.dir === 'in' ? 'mar.bal.acc_from' : 'mar.bal.acc_to') : r.name;
          return (
            <Row
              key={`${r.group}:${r.dir}`}
              id={`${account.key}:${r.group}:${r.dir}`}
              title={name}
              hint={t(r.sum > 0 ? 'mar.bal.acc_came' : 'mar.bal.acc_went', { count: r.count })}
              sum={r.sum}
              onOpen={() =>
                onEntries(
                  {
                    report: 'cash',
                    side: r.dir,
                    key: r.group,
                    account: account.key,
                    year: month.slice(0, 4),
                    month: month.slice(5),
                  },
                  name,
                  `${account.name}, ${monthLabel(month)}`,
                )
              }
            />
          );
        })
      ) : (
        <span className="px-1 py-1.5 text-[12px] text-muted">{t('mar.bal.acc_none')}</span>
      )}
      {onOpen ? (
        <button
          type="button"
          data-state-account={account.key}
          className={`${linkButtonClass()} px-1`}
          onClick={onOpen}
        >
          {t('mar.bal.acc_open')}
        </button>
      ) : null}
    </>
  );
}

const SORT = { key: 'sum', dir: 'desc' } as const;
const VISIBLE = ['side', 'k', 'sub', 't', 'due', 'late', 'sum'];

/** «Все записи» — на компьютере: та же картина одной таблицей. */
function StateGrid({
  win,
  has,
  icons,
}: {
  win: MgmtOpen;
  has: ReadonlySet<string>;
  icons: ReadonlyMap<string, string>;
}) {
  const t = useT();
  const { search, clearSearch, access } = useShell();
  const columns = useMemo<GridColumn<MgmtStateRecord>[]>(
    () => [
      {
        key: 'side',
        label: t('mar.bal.col.side'),
        type: 'enum',
        width: 130,
        text: (x) => t(has.has(x.key) ? 'mar.state.has' : 'mar.state.owe'),
        cell: (x) => (
          <Pill size="sm" tone={has.has(x.key) ? 'ok' : 'bad'}>
            {t(has.has(x.key) ? 'mar.state.has' : 'mar.state.owe')}
          </Pill>
        ),
      },
      {
        key: 'k',
        label: t('mar.bal.col.line'),
        type: 'enum',
        width: 230,
        text: (x) => t(`mar.state.${x.key}` as 'mar.state.money'),
        cell: (x) => (
          <KindLabel icon={icons.get(x.key) ?? ''} dir={has.has(x.key) ? 1 : -1}>
            {t(`mar.state.${x.key}` as 'mar.state.money')}
          </KindLabel>
        ),
      },
      { key: 'sub', label: t('mar.bal.col.sub'), type: 'text', width: 200, text: (x) => x.sub },
      {
        key: 't',
        label: t('mar.bal.col.record'),
        type: 'text',
        width: 220,
        text: (x) => [x.title === x.sub ? '' : x.title, x.hint].filter(Boolean).join(' · '),
      },
      {
        key: 'due',
        label: t('mar.bal.col.due'),
        type: 'date',
        width: 105,
        text: (x) => (x.due ? formatDateRu(x.due) : ''),
      },
      {
        key: 'late',
        label: t('mar.bal.col.late'),
        type: 'int',
        width: 115,
        text: (x) => (x.late ? t('mar.debt.days', { days: x.late }) : ''),
        cell: (x) =>
          x.late ? (
            <span className="text-danger">{t('mar.debt.days', { days: x.late })}</span>
          ) : (
            <span className="text-faint">—</span>
          ),
      },
      {
        key: 'sum',
        label: t('mar.state.sum'),
        type: 'money',
        width: 120,
        text: (x) => money(x.sum),
        cell: (x) => <b>{money(x.sum)}</b>,
      },
    ],
    [t, has, icons],
  );
  const labels = useGridLabels('mar.state.count');
  const view = useViewSettings('ma.state');
  const list = useListPage({
    gridKey: 'ma.state',
    columns,
    audit: false,
    defaultVisible: VISIBLE,
    settings: view.settings,
    defaultSort: SORT,
    search,
    enabled: view.ready,
    fetchPage: fetchStateRecords,
  });
  const { params, visible } = list;
  const send = useCallback(
    () =>
      mgmtApi.reports.state.records.export.$get({
        query: { ...params, cols: visible.join(',') },
      }),
    [params, visible],
  );
  const exporter = useListExport(send);
  return (
    <section data-state-grid="">
      <h3 className="mb-2 text-base font-semibold">{t('mar.bal.all_records')}</h3>
      <DataGrid<MgmtStateRecord>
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
        loadValues={stateRecordValues}
        search={search}
        onClearSearch={clearSearch}
        onExport={access.can('export') ? () => void exporter.run() : undefined}
        exporting={exporter.exporting}
        empty={<EmptyState icon="list" title={t('mar.state.empty')} />}
        rowKey={(x) => x.id}
        titleKey="sub"
        label={t('mar.bal.all_records')}
        labels={labels}
        onOpen={(x) => {
          if (win.canOpen(x.target)) win.open(x.target);
        }}
      />
    </section>
  );
}
