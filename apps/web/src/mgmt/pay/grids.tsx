'use client';

import {
  formatDateRu,
  formatSom,
  PAY_LINE_GROUPS,
  type GridKey,
  type ListColumnType,
  type ListFilterValue,
  type ListSort,
  type UiTextKey,
  type YearMonth,
} from '@buhuchet/domain';
import type { PayOptions } from '@buhuchet/shared';
import {
  buttonClass,
  DataGrid,
  EmptyState,
  Plate,
  Plates,
  Segments,
  type ActionEntry,
  type GridColumn,
  type IconName,
} from '@buhuchet/ui';
import { useCallback, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useT } from '../../l10n/provider';
import { useListExport } from '../../lists/export';
import { useGridLabels, type CountKey } from '../../lists/grid-labels';
import { useModuleStats } from '../../lists/stats';
import { useListPage } from '../../lists/use-list-page';
import { useViewSettings } from '../../lists/view-settings';
import { useShell } from '../../shell/context';
import {
  fetchPayGrid,
  fetchPayValues,
  payRequest,
  type PayGridData,
  type PayGridName,
  type PayGridRowData,
} from './data';
import { usePayCreate, useSheetActions } from './doc-windows';
import { useListActions } from './list-windows';
import { MissingTerms } from './overview';
import { fmt, monthText, StatePill, whole } from './parts';
import { usePeriod } from './period';
import { usePersonActions } from './person';
import { usePayWin } from './wins';

/*
 * Таблицы вкладки: начисление и табель — по документам и по сотрудникам (С2, С3), ведомости, выплаты, табели, сотрудники (прототип v229 `maPayDocs`,
 * `maDocPpl`, `maPayOuts`,
 * `maPayTime`, `maTabPpl`, `maPayPpl`). Строка — готовые ячейки с сервера, «Статистика» — общей кнопкой.
 */

type Row = PayGridRowData;
type Filters = Record<string, ListFilterValue>;
type Col = [
  key: string,
  type: ListColumnType,
  width: number,
  o?: { cell?: (r: Row) => ReactNode; label?: UiTextKey; total?: true },
];

const textOf = (type: ListColumnType, v: string | number | null | undefined): string =>
  v === null || v === undefined || v === ''
    ? ''
    : type === 'money'
      ? fmt(Number(v))
      : type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(String(v))
        ? formatDateRu(String(v))
        : String(v);

/** Дополнительные столбцы о сотруднике. */
const PERSON: readonly Col[] = (
  [
    ['e_post', 'text', 150],
    ['e_role', 'enum', 150],
    ['e_kind', 'enum', 170],
    ['e_ph', 'text', 150],
    ['e_rq', 'text', 200],
  ] as const
).map(([k, type, w]) => [k, type, w, { label: `mac.${k}` }]);

interface GridProps {
  grid: PayGridName;
  cols: readonly Col[];
  visible: readonly string[];
  sort: ListSort;
  titleKey: string;
  count: CountKey;
  title: string;
  empty: { icon: IconName; title: string };
  /** «Добавить» в пустой таблице. */
  onAdd?: () => void;
  addLabel?: string;
  from?: YearMonth;
  to?: YearMonth;
  onOpen: (r: Row) => void;
  actions: (r: Row) => ActionEntry[];
  plates: (p: {
    data: PayGridData['plates'];
    filters: Filters;
    setFilters: (f: Filters) => void;
  }) => ReactNode;
  /** Над таблицей, под плашками. */
  above?: (data: PayGridData | undefined) => ReactNode;
  initialFilters?: Filters;
}

const money = (key: string, width = 125, label?: UiTextKey): Col => [
  key,
  'money',
  width,
  { total: true, ...(label ? { label } : {}) },
];

function PayGrid(p: GridProps) {
  const t = useT();
  const { search, clearSearch, access } = useShell();
  const { shown } = useModuleStats('ma');
  const labels = useGridLabels(p.count);
  const gridKey: GridKey = `ma.${p.grid}`;
  const view = useViewSettings(gridKey);
  const { cols, grid, from, to } = p;
  const columns = useMemo<GridColumn<Row>[]>(
    () =>
      cols.map(([key, type, width, o]) => ({
        key,
        type,
        width,
        label: t(o?.label ?? (`pay.c.${key}` as UiTextKey)),
        text: (r) => textOf(type, r.cells[key]),
        ...(o?.cell ? { cell: o.cell } : {}),
        ...(o?.total
          ? { total: (v: number) => (type === 'money' ? formatSom(v) : String(v)) }
          : {}),
      })),
    [cols, t],
  );
  const extra = useMemo<Record<string, string>>(
    () => ({ ...(from ? { from } : {}), ...(to ? { to } : {}) }),
    [from, to],
  );
  const fetchPage = useMemo(() => fetchPayGrid(grid), [grid]);
  const list = useListPage({
    gridKey,
    columns,
    audit: false,
    defaultVisible: p.visible,
    settings: view.settings,
    defaultSort: p.sort,
    search,
    enabled: view.ready,
    fetchPage,
    extra,
    initialFilters: p.initialFilters,
  });
  const { params, visible, filters, setFilters } = list;
  const data = list.data as PayGridData | undefined;
  const exporter = useListExport(
    useCallback(
      () =>
        payRequest('get', `/grids/${grid}/export`, {
          query: { ...params, cols: visible.join(',') },
        }),
      [grid, params, visible],
    ),
  );
  const loadValues = useCallback(
    (col: string, q?: string) => fetchPayValues(grid, { ...extra, col, ...(q ? { q } : {}) }),
    [grid, extra],
  );
  return (
    <div data-pay-grid={grid} className="flex min-w-0 flex-col gap-3.5">
      <Plates shown={shown}>{p.plates({ data: data?.plates ?? {}, filters, setFilters })}</Plates>
      {p.above?.(data)}
      <DataGrid
        columns={columns}
        defaultVisible={p.visible}
        defaultSort={p.sort}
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
        empty={
          <EmptyState icon={p.empty.icon} title={p.empty.title}>
            {p.onAdd ? (
              <button
                type="button"
                data-pay-empty-add=""
                className={buttonClass('cta')}
                onClick={p.onAdd}
              >
                {p.addLabel}
              </button>
            ) : null}
          </EmptyState>
        }
        rowKey={(r) => r.id}
        titleKey={p.titleKey}
        label={p.title}
        labels={labels}
        onOpen={p.onOpen}
        actions={p.actions}
      />
    </div>
  );
}

/** Плашка «Статистики» с суммой. */
function Sum({
  value,
  money: isMoney = true,
  ...props
}: Omit<ComponentProps<typeof Plate>, 'value' | 'unit'> & { value: number; money?: boolean }) {
  const t = useT();
  return (
    <Plate
      {...props}
      value={isMoney ? whole(value) : String(value)}
      unit={isMoney ? t('report.plate.som') : undefined}
    />
  );
}

const state = (r: Row) => (
  <StatePill sm code={String(r.meta.state)} text={String(r.cells.state ?? '')} />
);
const only = (key: string, vals: string[]): Filters => ({ [key]: { type: 'enum', vals } });
const isOnly = (f: Filters, key: string, values: string[]) => {
  const x = f[key];
  return x?.type === 'enum' && x.vals.join() === values.join();
};
/** Выбор помнится до перезагрузки страницы, у каждой таблицы свой (прототип `S.maDocV`, `S.maTabV`). */
const docView = { docs: false, time: false };
/** «По документам» / «По сотрудникам» над таблицами «Начисление» и «Табель» (С2, С3). */
function useDocView(tab: keyof typeof docView) {
  const t = useT();
  const [people, setPeople] = useState(docView[tab]);
  const node = (
    <div>
      <Segments
        label={t('pay.w.doc_view')}
        value={people ? 'people' : 'docs'}
        options={[
          { value: 'docs', label: t('pay.w.by_docs') },
          { value: 'people', label: t('pay.w.by_persons') },
        ]}
        onChange={(v) => setPeople((docView[tab] = v === 'people'))}
      />
    </div>
  );
  return { people, above: () => node };
}
const MONTH_DESC: ListSort = { key: 'month', dir: 'desc' };
const DATE_DESC: ListSort = { key: 'date', dir: 'desc' };
const monthOf = (r: Row) => String(r.meta.month) as YearMonth;

/* ── Начисление ── */

const DOCS: readonly Col[] = [
  ['title', 'text', 140],
  ['month', 'date', 130],
  ['state', 'enum', 145, { cell: state }],
  ['people', 'int', 90],
  money('gross'),
  money('net'),
  money('left', 105),
  money('cost'),
  ['accrued', 'date', 130],
  ['approved', 'date', 115],
  money('soc', 155),
  money('tax', 145),
  money('firm', 150),
  money('top', 155),
  money('adv', 150),
  money('paid', 160),
  ['approver', 'enum', 170],
  ['interns', 'int', 105],
  ['names', 'text', 280],
];
const DOC_PEOPLE: readonly Col[] = [
  ['who', 'text', 210],
  ['month', 'date', 130],
  ['state', 'enum', 145, { cell: state }],
  money('gross', 120),
  money('held', 115),
  money('net', 120),
  money('given', 120),
  money('left', 110),
  money('cost', 120),
  ['title', 'text', 140],
  ...PAY_LINE_GROUPS.map((k) => money(`k_${k}`, 150, `pay.wk.${k}`)),
  money('soc', 150, 'pay.how.soc'),
  money('tax', 145),
  money('adv', 150),
  money('paid', 160),
  money('firm', 150),
  money('top', 155),
  ...PERSON,
];
const LEFT = ['approved', 'partial'];
const DRAFT = ['draft', 'fixing'];

export function DocsTab({ options }: { options: PayOptions }) {
  const t = useT();
  const win = usePayWin();
  const create = usePayCreate();
  const actions = useSheetActions();
  const { people, above } = useDocView('docs');
  const how = (r: Row) =>
    win.open({
      w: 'how',
      personId: String(r.meta.personId),
      month: monthOf(r),
      fix: !!r.meta.fixing,
    });
  const cols = people ? DOC_PEOPLE : DOCS;
  return (
    <PayGrid
      key={people ? 'people' : 'docs'}
      grid={people ? 'docp' : 'docs'}
      cols={cols}
      visible={cols.slice(0, people ? 9 : 10).map(([k]) => k)}
      sort={MONTH_DESC}
      titleKey={people ? 'who' : 'title'}
      count={people ? 'pay.count.docp' : 'pay.count.doc'}
      title={t('pay.tab.docs')}
      above={above}
      empty={{ icon: 'file', title: t(people ? 'pay.w.docp_empty' : 'pay.w.docs_empty') }}
      onAdd={options.can.run ? () => void create.sheet() : undefined}
      addLabel={t('pay.w.step_create')}
      onOpen={(r) => (people ? how(r) : win.open({ w: 'sheet', id: r.id }))}
      actions={(r) =>
        people
          ? [
              { id: 'how', label: t('pay.w.how'), icon: 'coins', run: () => how(r) },
              {
                id: 'doc',
                label: t('pay.w.open_sheet'),
                icon: 'file',
                run: () => win.open({ w: 'sheet', id: String(r.meta.sheetId) }),
              },
            ]
          : actions(
              {
                id: r.id,
                title: String(r.cells.title),
                month: monthOf(r),
                version: Number(r.meta.version),
                open: !!r.meta.open,
                approved: r.meta.state !== 'draft',
                fixing: !!r.meta.fixing,
                shut: !!r.meta.shut,
                hasOuts: !!r.meta.hasOuts,
              },
              true,
            )
      }
      plates={({ data, filters, setFilters }) => (
        <>
          <Sum
            id="gross"
            icon="coins"
            color="blue"
            label={t('pay.c.gross')}
            value={data.gross ?? 0}
            sub={t('pay.w.docs_n', { n: data.count ?? 0 })}
            onClick={() => setFilters({})}
          />
          <Sum
            id="net"
            icon="wallet"
            color="green"
            label={t('pay.c.net')}
            value={data.net ?? 0}
            sub={t('pay.w.after_tax')}
            onClick={() => setFilters({})}
          />
          <Sum
            id="left"
            icon="hourglass"
            color={data.left ? 'yellow' : 'green'}
            label={t('pay.w.left_pay')}
            value={data.left ?? 0}
            sub={data.left ? t('pay.w.by_approved_all') : t('pay.w.all_paid')}
            on={isOnly(filters, 'state', LEFT)}
            onClick={() => setFilters(isOnly(filters, 'state', LEFT) ? {} : only('state', LEFT))}
          />
          <Sum
            id="open"
            icon="edit"
            color={data.open ? 'yellow' : 'gray'}
            label={t('pay.w.not_approved')}
            money={false}
            value={data.open ?? 0}
            sub={t('pay.w.drafts')}
            on={isOnly(filters, 'state', DRAFT)}
            onClick={() => setFilters(isOnly(filters, 'state', DRAFT) ? {} : only('state', DRAFT))}
          />
        </>
      )}
    />
  );
}

/* ── Выплаты ── */

const PLS: readonly Col[] = [
  ['list', 'text', 125],
  ['date', 'date', 110],
  ['kind', 'enum', 110],
  ['month', 'date', 130],
  ['state', 'enum', 170, { cell: state }],
  ['people', 'int', 115, { label: 'pay.w.people' as UiTextKey }],
  ['account', 'enum', 150],
  money('sum'),
  money('given'),
  money('rest', 145),
  ['doc', 'enum', 170],
  ['names', 'text', 280],
];
const OUTS: readonly Col[] = [
  ['date', 'date', 110],
  ['who', 'text', 240],
  ['kind', 'enum', 110],
  ['month', 'date', 130],
  ['account', 'enum', 150],
  money('sum', 130),
  ['inlist', 'text', 110],
  ...PERSON,
  ['dleft', 'money', 150],
];
const UNFINISHED = ['draft', 'partial'];

export function PayoutsTab({ options }: { options: PayOptions }) {
  const t = useT();
  const win = usePayWin();
  const create = usePayCreate();
  const actions = useListActions();
  const [view, setView] = useState<'pls' | 'outs'>('pls');
  const [filters, setStart] = useState<Filters>({});
  const run = options.can.run;
  const show = (f: Filters) => {
    setStart(f);
    setView('pls');
  };
  const pls = view === 'pls';
  return (
    <PayGrid
      key={`${view}${JSON.stringify(filters)}`}
      grid={view}
      cols={pls ? PLS : OUTS}
      visible={(pls ? PLS.slice(0, 9) : OUTS.slice(0, 7)).map(([k]) => k)}
      sort={DATE_DESC}
      titleKey={pls ? 'list' : 'who'}
      count={pls ? 'pay.count.list' : 'pay.count.out'}
      title={t('pay.tab.pays')}
      initialFilters={pls ? filters : undefined}
      empty={{ icon: 'wallet', title: t('pay.w.outs_empty') }}
      onAdd={run ? () => void create.list() : undefined}
      addLabel={t('pay.w.step_list')}
      onOpen={(r) => win.open(pls ? { w: 'list', id: r.id } : { w: 'out', id: r.id })}
      actions={(r) =>
        pls
          ? actions(
              {
                id: r.id,
                no: String(r.cells.list),
                version: Number(r.meta.version),
                hasOuts: !!r.meta.hasOuts,
              },
              true,
            )
          : [
              {
                id: 'open',
                label: t('pay.w.open'),
                icon: 'wallet',
                run: () => win.open({ w: 'out', id: r.id }),
              },
            ]
      }
      plates={({ data, filters: now }) => (
        <>
          <Sum
            id="left"
            icon="hourglass"
            color={data.left ? 'yellow' : 'green'}
            label={t('pay.w.left_pay')}
            value={data.left ?? 0}
            sub={data.left ? t('pay.w.by_approved_all') : t('pay.w.all_paid')}
            onClick={run && data.left ? () => void create.list('pay') : undefined}
          />
          <Sum
            id="pay"
            icon="wallet"
            color="green"
            label={t('pay.c.paid')}
            value={data.pay ?? 0}
            sub={t('pay.w.ever')}
            on={pls && isOnly(now, 'kind', ['pay'])}
            onClick={() => show(only('kind', ['pay']))}
          />
          <Sum
            id="advance"
            icon="coins"
            color="blue"
            label={t('pay.w.adv_given')}
            value={data.adv ?? 0}
            sub={t('pay.w.ever')}
            on={pls && isOnly(now, 'kind', ['adv'])}
            onClick={() => show(only('kind', ['adv']))}
          />
          <Sum
            id="unfinished"
            icon="edit"
            color={data.unfinished ? 'yellow' : 'gray'}
            label={t('pay.w.unfinished')}
            money={false}
            value={data.unfinished ?? 0}
            sub={t('pay.w.unfinished_sub')}
            on={pls && isOnly(now, 'state', UNFINISHED)}
            onClick={() => show(only('state', UNFINISHED))}
          />
        </>
      )}
      above={() => (
        <div>
          <Segments
            label={t('pay.w.outs_view')}
            value={view}
            options={[
              { value: 'pls', label: t('pay.w.by_lists') },
              { value: 'outs', label: t('pay.w.by_people') },
            ]}
            onChange={setView}
          />
        </div>
      )}
    />
  );
}

/* ── Табель ── */

const TIME: readonly Col[] = [
  ['sheet', 'text', 190],
  ['month', 'date', 130],
  ['state', 'enum', 130, { cell: state }],
  ['people', 'int', 95],
  ['days', 'int', 140],
  ['hours', 'int', 95],
  ['vac', 'int', 115],
  ['sick', 'int', 140],
  ['free', 'int', 165],
  ['norm', 'int', 170],
  ['normh', 'int', 120],
  ['fix', 'int', 150],
  ['doc', 'enum', 170],
  ['names', 'text', 280],
];

const int = (key: string, width: number): Col => [key, 'int', width, { total: true }];
const TIME_PEOPLE: readonly Col[] = [
  ['who', 'text', 230],
  ['month', 'date', 130],
  ['state', 'enum', 130, { cell: state }],
  int('days', 125),
  int('hours', 95),
  int('vac', 115),
  int('sick', 140),
  int('free', 165),
  ['norm', 'int', 170],
  ['fix', 'int', 150],
  ...PERSON,
];

export function TimeTab({ options }: { options: PayOptions }) {
  const t = useT();
  const win = usePayWin();
  const exported = useRef('');
  const exporter = useListExport(() => payRequest('get', `/timesheets/${exported.current}/export`));
  const now = options.months[0]?.month;
  const sub = now ? monthText(now) : '';
  const { people, above } = useDocView('time');
  const cols = people ? TIME_PEOPLE : TIME;
  const open = (r: Row) => win.open({ w: 'time', month: monthOf(r) });
  return (
    <>
      <PayGrid
        key={people ? 'people' : 'docs'}
        grid={people ? 'timep' : 'time'}
        cols={cols}
        visible={cols.slice(0, people ? 8 : 9).map(([k]) => k)}
        sort={MONTH_DESC}
        titleKey={people ? 'who' : 'sheet'}
        count={people ? 'pay.count.timep' : 'pay.count.time'}
        title={t('pay.tab.time')}
        above={above}
        empty={{ icon: 'table', title: t('pay.w.times_empty') }}
        onOpen={open}
        actions={(r) => [
          {
            id: 'open',
            label: t(people ? 'pay.w.open_time' : 'pay.w.open'),
            icon: 'table',
            run: () => open(r),
          },
          ...(people
            ? [
                {
                  id: 'absence',
                  label: t('add.ma.absence'),
                  icon: 'calendar' as const,
                  ...(r.meta.state !== 'open'
                    ? { disabled: true, reason: t('pay.w.time_shut') }
                    : options.can.run
                      ? {}
                      : { disabled: true, reason: t('pay.w.time_no_right') }),
                  run: () => win.open({ w: 'absence', personId: String(r.meta.personId) }),
                },
              ]
            : []),
          ...(options.can.export && !people
            ? [
                {
                  id: 'excel',
                  label: t('pay.w.excel'),
                  icon: 'download' as const,
                  run: () => {
                    exported.current = r.id;
                    void exporter.run();
                  },
                },
              ]
            : []),
        ]}
        plates={({ data }) => (
          <>
            <Sum
              id="people"
              icon="users"
              color="blue"
              label={t('pay.w.people')}
              money={false}
              value={data.people ?? 0}
              sub={sub}
            />
            <Sum
              id="days"
              icon="calendar"
              color="green"
              label={t('pay.c.days')}
              money={false}
              value={data.days ?? 0}
              sub={sub}
            />
            <Sum
              id="vac"
              icon="clock"
              color="purple"
              label={t('pay.w.vac_days')}
              money={false}
              value={data.vac ?? 0}
              sub={sub}
            />
            <Sum
              id="sick"
              icon="alert"
              color="yellow"
              label={t('pay.w.sick_days')}
              money={false}
              value={data.sick ?? 0}
              sub={sub}
            />
          </>
        )}
      />
    </>
  );
}

/* ── Сотрудники ── */

const signed =
  (key: string) =>
  (r: Row): ReactNode => {
    const v = Number(r.cells[key] ?? 0);
    return <span className={v < 0 ? 'text-danger' : undefined}>{fmt(v)}</span>;
  };
const balance = (key: string, width: number): Col => [
  key,
  'money',
  width,
  { total: true, cell: signed(key) },
];

export function PeopleTab({ options }: { options: PayOptions }) {
  const t = useT();
  const win = usePayWin();
  const actionsOf = usePersonActions();
  const { period, node } = usePeriod(options, {
    all: true,
    start: 'year',
    def: options.workMonth,
  });
  const cols = useMemo<readonly Col[]>(
    () => [
      [
        'name',
        'text',
        185,
        {
          cell: (r) => (
            <span className={r.meta.work === 'fired' ? 'text-muted' : undefined}>
              {String(r.cells.name)}
              {r.meta.login ? null : (
                <span className="ml-1.5 rounded-md bg-label-bg px-1.5 text-[11.5px] font-normal text-label">
                  {t('pay.w.no_login_tag')}
                </span>
              )}
            </span>
          ),
        },
      ],
      balance('b0', 148),
      balance('gross', 106),
      balance('held', 104),
      balance('advance', 100),
      balance('salary', 104),
      balance('b1', 140),
      ...PERSON,
      ['what', 'text', 200],
      ['vacleft', 'int', 115],
      [
        'work',
        'enum',
        130,
        {
          cell: (r) => (
            <StatePill sm code={String(r.meta.work)} text={String(r.cells.work ?? '')} />
          ),
        },
      ],
      ['cps', 'int', 155],
      ['reps', 'int', 165],
      ['sal', 'money', 120],
      ['rate', 'text', 90],
      ['ded', 'money', 170],
      ['bon', 'money', 150],
      ['lastp', 'date', 150],
      ['till', 'date', 130],
    ],
    [t],
  );
  const to = period.to;
  const last = new Date(Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5)), 0))
    .toISOString()
    .slice(0, 10);
  return (
    <PayGrid
      grid="ppl"
      cols={cols}
      visible={cols.slice(0, 7).map(([k]) => k)}
      sort={{ key: 'name', dir: 'asc' }}
      titleKey="name"
      count="staff.count"
      title={t('pay.tab.ppl')}
      from={period.from}
      to={to}
      empty={{ icon: 'users', title: t('pay.w.people_empty') }}
      onOpen={(r) => win.open({ w: 'person', id: r.id })}
      actions={(r) => [
        {
          id: 'card',
          label: t('pay.w.labour'),
          icon: 'coins',
          run: () => win.open({ w: 'person', id: r.id }),
        },
        ...actionsOf({
          id: r.id,
          login: !!r.meta.login,
          kind: (r.meta.kind as never) ?? null,
          dismissed: r.meta.work === 'fired',
        }),
      ]}
      plates={({ data }) => (
        <>
          <Sum
            id="b0"
            icon="history"
            color="gray"
            label={t('pay.c.b0')}
            value={data.b0 ?? 0}
            sub={formatDateRu(`${period.from}-01`)}
          />
          <Sum
            id="gross"
            icon="coins"
            color="blue"
            label={t('pay.c.gross')}
            value={data.gross ?? 0}
            sub={t('pay.w.held_n', { sum: whole(data.held ?? 0) })}
          />
          <Sum
            id="given"
            icon="wallet"
            color="green"
            label={t('pay.w.given_all')}
            value={(data.advance ?? 0) + (data.salary ?? 0)}
            sub={t('pay.w.given_parts', {
              adv: whole(data.advance ?? 0),
              pay: whole(data.salary ?? 0),
            })}
          />
          <Sum
            id="b1"
            icon="scale"
            color={(data.b1 ?? 0) < 0 ? 'red' : 'yellow'}
            label={t('pay.c.b1')}
            value={data.b1 ?? 0}
            sub={formatDateRu(last > options.today ? options.today : last)}
          />
        </>
      )}
      above={(data) => (
        <>
          <MissingTerms options={options} />
          <div className="flex flex-wrap items-center gap-2">
            {node}
            <div className="flex-1 max-md:hidden" />
            <span className="text-[12.5px] text-muted">
              {t('pay.w.pay_day_is', { day: options.payDay })}
            </span>
            {options.can.run ? (
              <button
                type="button"
                data-pay-day=""
                className={buttonClass('default', 'sm')}
                onClick={() => win.open({ w: 'payDay' })}
              >
                {t('pay.w.change')}
              </button>
            ) : null}
          </div>
          {data?.missing.length ? (
            <div className="text-[12.5px] text-muted">
              {t('pay.w.no_sheet', { months: data.missing.map(monthText).join(', ') })}
            </div>
          ) : null}
        </>
      )}
    />
  );
}
