'use client';

import {
  DM_BUILD_MAX,
  formatCount,
  formatMomentRu,
  TDOC_COLUMNS,
  TDOC_GRID,
  TDOC_GROUP,
  TDOC_SORT,
  type GridViewSettings,
  type ListFilterValue,
  type TdocList,
} from '@buhuchet/domain';
import type { AdminTdocRow, AdminTechDocsMeta } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  DataGrid,
  EmptyState,
  Icon,
  MONO_CLASS,
  Note,
  Plate,
  Plates,
  Pill,
  Segments,
  useToast,
  type ActionEntry,
  type GridBulkAction,
  type GridColumn,
  type IconName,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../api-client';
import { buildStore } from '../dm/build-store';
import { KbArticleBody } from '../kb/kb-article';
import { useCopyText } from '../kb/video/video-copy';
import { usePreviewInfo } from '../kbadm/article-preview';
import { useArticleEditor } from '../kbadm/kbadm-arts';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { useListExport } from '../lists/export';
import { useGridLabels } from '../lists/grid-labels';
import { useListPage } from '../lists/use-list-page';
import { useViewSettings } from '../lists/view-settings';
import { useShell } from '../shell/context';
import { APP_PATH, isModuleId, MODULES, tabHref } from '../shell/modules';
import {
  fetchTdocList,
  fetchTdocValues,
  tdocAboutQuery,
  techDbQuery,
  techDocsStore,
  useTechDocsState,
} from './techdocs-data';
import { tdocDay, VersionLine } from './techdocs-head';
import { schemaHash } from './techdocs-model';
import { tdocWindows } from './techdocs-windows';

/*
 * Вкладки «Документации платформы» со списками (доработки 29.11.2026, блоки 2–4; прототип v170
 * admin/techdocs-db.js): «О платформе», «Модули», «Таблицы» / «Все поля», «Значения полей»,
 * «Устройство базы» с «Функциями базы». Строки собирает сервер по описанию базы и снимку API;
 * поиск, фильтры, группы и «В Excel» — как у всех общих списков. Только просмотр.
 */

type Row = AdminTdocRow;
type Cells = Readonly<Record<string, (r: Row) => ReactNode>>;

const str = (r: Row, key: string): string => {
  const v = r.values[key];
  return v === null || v === undefined ? '' : String(v);
};

/** Ширины столбцов — как в прототипе (`w`). */
const WIDTHS: Readonly<Record<TdocList, Readonly<Record<string, number>>>> = {
  tables: {
    grp: 220,
    ru: 230,
    name: 200,
    n: 80,
    purp: 380,
    st: 140,
    own: 130,
    out: 260,
    inn: 130,
    api: 110,
    mig: 200,
    desc: 420,
    rls: 320,
    issue: 260,
  },
  fields: {
    grp: 200,
    tbl: 220,
    ru: 220,
    name: 190,
    type: 170,
    key: 110,
    req: 120,
    fk: 220,
    def: 160,
    desc: 380,
    st: 140,
  },
  enums: { ru: 240, name: 190, n: 100, v: 360, use: 320, desc: 320 },
  fns: { name: 280, ru: 240, def: 150, desc: 420, mig: 200 },
  mods: {
    mode: 180,
    t: 230,
    d: 380,
    tabs: 90,
    perm: 180,
    feat: 200,
    tb: 80,
    api: 110,
    art: 240,
    artu: 150,
    less: 90,
    vid: 80,
    tz: 280,
    code: 90,
  },
};

/** Моноширинные столбцы (прототип `cls:'mono'`). */
const MONO: Readonly<Record<TdocList, readonly string[]>> = {
  tables: ['name', 'mig'],
  fields: ['name', 'def'],
  enums: ['name'],
  fns: ['name', 'mig'],
  mods: ['code'],
};

const momentOf = (v: string | number | null | undefined) =>
  typeof v === 'string' && v ? formatMomentRu(new Date(v)) : '';

function tdocColumns(list: TdocList, t: Translate, cells: Cells): GridColumn<Row>[] {
  return TDOC_COLUMNS[list].map((c) => {
    const mono = MONO[list].includes(c.key);
    const cell = cells[c.key];
    return {
      key: c.key,
      label: t(c.label),
      type: c.type,
      width: WIDTHS[list][c.key],
      text: (r: Row) =>
        c.coded
          ? str(r, `${c.key}_t`)
          : c.type === 'datetime'
            ? momentOf(r.values[c.key])
            : str(r, c.key),
      ...(c.type === 'int' ? { numeric: true } : {}),
      ...(mono ? { className: MONO_CLASS } : {}),
      ...(cell ? { cell } : {}),
    };
  });
}

/** Вид по умолчанию: группы и столбцы без итогов — как в прототипе (`defGroup`, `agg:''`). */
function defaultView(list: TdocList): GridViewSettings {
  const agg = Object.fromEntries(
    TDOC_COLUMNS[list].filter((c) => c.noAgg).map((c) => [c.key, 'none' as const]),
  );
  return { group: [...TDOC_GROUP[list]], agg };
}

const Bold = ({ children }: { children: ReactNode }) => <b className="font-[650]">{children}</b>;

/** Общий список вкладки: строки с сервера, вид пользователя, «В Excel». */
function TdocGrid({
  list,
  label,
  cells,
  actions,
  onOpen,
  bulk,
  initialFilters,
  icon,
}: {
  list: TdocList;
  label: string;
  cells: Cells;
  actions?: (r: Row) => ActionEntry[];
  onOpen: (r: Row) => void;
  bulk?: readonly GridBulkAction<Row>[];
  initialFilters?: Readonly<Record<string, ListFilterValue>>;
  icon: IconName;
}) {
  const t = useT();
  const labels = useGridLabels(`tdocs.${list}.count`);
  const columns = useMemo(() => tdocColumns(list, t, cells), [list, t, cells]);
  const defaultVisible = useMemo(
    () => TDOC_COLUMNS[list].filter((c) => !c.hidden).map((c) => c.key),
    [list],
  );
  const view = useViewSettings(TDOC_GRID[list]);
  const settings = useMemo(
    () => (Object.keys(view.settings).length ? view.settings : defaultView(list)),
    [view.settings, list],
  );
  const { search, clearSearch } = useShell();
  const fetchPage = useMemo(() => fetchTdocList(list), [list]);
  const loadValues = useMemo(() => fetchTdocValues(list), [list]);
  const page = useListPage({
    gridKey: TDOC_GRID[list],
    columns,
    audit: false,
    defaultVisible,
    settings,
    defaultSort: TDOC_SORT[list],
    search,
    enabled: view.ready,
    fetchPage,
    ...(initialFilters ? { initialFilters } : {}),
  });
  const { params, visible } = page;
  const sendExport = useCallback(
    () =>
      api.api.admin['tech-docs'].lists[':list'].export.$get({
        param: { list },
        query: { ...params, cols: visible.join(',') },
      }),
    [list, params, visible],
  );
  const exporter = useListExport(sendExport);
  return (
    <div data-td-list={list}>
      <DataGrid
        columns={columns}
        defaultVisible={defaultVisible}
        defaultSort={TDOC_SORT[list]}
        settings={settings}
        onSettingsChange={view.save}
        onResetView={() => void view.reset()}
        data={view.ready ? page.data : undefined}
        onPageChange={page.setPage}
        error={page.error}
        errorText={page.errorText}
        errorTextOf={page.errorTextOf}
        onRetry={page.retry}
        filters={page.filters}
        onFiltersChange={page.setFilters}
        loadValues={loadValues}
        search={search}
        onClearSearch={clearSearch}
        onExport={() => void exporter.run()}
        exporting={exporter.exporting}
        empty={<EmptyState icon={icon} title={t('grid.empty')} />}
        rowKey={(r) => r.id}
        titleKey={list === 'mods' ? 't' : list === 'fns' ? 'name' : 'ru'}
        label={label}
        labels={labels}
        {...(actions ? { actions } : {})}
        {...(bulk ? { bulk } : {})}
        onOpen={onOpen}
      />
    </div>
  );
}

/** «Показать на схеме связей» со вкладки: холст откроется на таблице. */
function useGoErd() {
  const router = useRouter();
  return useCallback(
    (hash: string) => {
      techDocsStore.go(hash);
      router.push(tabHref('tdocs', 'erd'));
    },
    [router],
  );
}

/* ───────────── «О платформе» ───────────── */

export function AboutTab({ meta }: { meta: AdminTechDocsMeta }) {
  const t = useT();
  const router = useRouter();
  const client = useQueryClient();
  const info = usePreviewInfo();
  const q = useQuery(tdocAboutQuery);
  const editor = useArticleEditor(
    () => void client.invalidateQueries({ queryKey: tdocAboutQuery.queryKey }),
  );
  const go = (tab: string) => router.push(tabHref('tdocs', tab));
  const mods = (modf: 'biz' | 'adm') => {
    techDocsStore.setModf(modf);
    go('mods');
  };
  const a = q.data;
  return (
    <div className="flex flex-col gap-2.5" data-td-about="">
      <VersionLine meta={meta} />
      {q.isError ? <Note icon="alert">{t('tdocs.load_error')}</Note> : null}
      {a ? (
        <>
          <Plates>
            <Plate
              id="biz"
              icon="building"
              color="blue"
              label={t('tdocs.about.biz')}
              value={formatCount(a.biz)}
              sub={t('tdocs.about.biz.sub')}
              onClick={() => mods('biz')}
            />
            <Plate
              id="adm"
              icon="shield"
              color="purple"
              label={t('tdocs.about.adm')}
              value={formatCount(a.adm)}
              sub={t('tdocs.about.adm.sub')}
              onClick={() => mods('adm')}
            />
            <Plate
              id="tbl"
              icon="db"
              color="green"
              label={t('tdocs.about.tbl')}
              value={formatCount(a.tables)}
              sub={t('tdocs.about.tbl.sub', { n: formatCount(a.actual) })}
              onClick={() => go('tables')}
            />
            <Plate
              id="api"
              icon="code"
              color="orange"
              label={t('tdocs.about.api')}
              value={formatCount(a.methods)}
              sub={t('tdocs.about.api.sub')}
              onClick={() => go('api')}
            />
            <Plate
              id="perm"
              icon="key"
              color="yellow"
              label={t('tdocs.about.perm')}
              value={formatCount(a.perms)}
              sub={t('tdocs.about.perm.sub')}
              onClick={() => router.push(tabHref('kb', 'arts'))}
            />
          </Plates>
          <Box>
            {a.article ? (
              <KbArticleBody article={a.article} info={info} />
            ) : (
              <p className="m-0 text-muted">{t('tdocs.about.none')}</p>
            )}
            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
              <button
                type="button"
                data-td-go="mods"
                className={buttonClass('default', 'md')}
                onClick={() => go('mods')}
              >
                <Icon name="layers" size="sm" />
                {t('tdocs.about.mods')}
              </button>
              <button
                type="button"
                data-td-go="tables"
                className={buttonClass('default', 'md')}
                onClick={() => go('tables')}
              >
                <Icon name="table" size="sm" />
                {t('tdocs.about.tables')}
              </button>
              {a.article ? (
                <button
                  type="button"
                  data-td-about-edit=""
                  className={buttonClass('ghost', 'md')}
                  onClick={() => editor.edit(a.article!.id)}
                >
                  <Icon name="edit" size="sm" />
                  {t('tdocs.about.edit')}
                </button>
              ) : null}
              <span className="text-[12.5px] text-muted">{t('tdocs.about.hint')}</span>
            </div>
          </Box>
        </>
      ) : null}
      {editor.node}
    </div>
  );
}

/* ───────────── «Модули» ───────────── */

const modIcon = (code: string): IconName => (isModuleId(code) ? MODULES[code].icon : 'right');

export function ModsTab({ meta }: { meta: AdminTechDocsMeta }) {
  const t = useT();
  const router = useRouter();
  // Плашка «О платформе» открыла только модули организаций или Админки — один раз (прототип TDOC.modf).
  const [modf] = useState(() => techDocsStore.get().modf);
  useEffect(() => techDocsStore.setModf(''), []);
  const initialFilters = useMemo(
    () => (modf ? { mode: { type: 'enum' as const, vals: [modf] } } : undefined),
    [modf],
  );
  const editor = useArticleEditor();
  const cells = useMemo<Cells>(
    () => ({
      t: (r) => (
        <span className="inline-flex items-center gap-1.5">
          <Icon name={modIcon(str(r, 'code'))} size="sm" />
          <Bold>{str(r, 't')}</Bold>
        </span>
      ),
      art: (r) =>
        str(r, 'art') ? (
          str(r, 'art')
        ) : (
          <Pill size="sm" tone="warn">
            {t('tdocs.mods.art.none')}
          </Pill>
        ),
      artu: (r) =>
        !str(r, 'art') ? null : str(r, 'artu') ? (
          momentOf(r.values.artu)
        ) : (
          <span className="text-faint" title={t('tdocs.mods.artu.never.title')}>
            {t('tdocs.mods.artu.never')}
          </span>
        ),
    }),
    [t],
  );
  const open = (r: Row) => tdocWindows.open({ kind: 'module', key: r.id });
  const actions = (r: Row): ActionEntry[] => {
    const code = str(r, 'code');
    const art = str(r, 'art_id');
    const out: ActionEntry[] = [
      { id: 'open', label: t('tdocs.mods.act.open'), icon: 'book', run: () => open(r) },
    ];
    if (str(r, 'mode') === 'adm' && isModuleId(code))
      out.push({
        id: 'go',
        label: t('tdocs.mods.act.go'),
        icon: 'right',
        run: () => router.push(`${APP_PATH}/${code}`),
      });
    if (art)
      out.push({
        id: 'edit',
        label: t('tdocs.about.edit'),
        icon: 'edit',
        run: () => editor.edit(art),
      });
    return out;
  };
  return (
    <div className="flex flex-col gap-2.5">
      <VersionLine meta={meta} />
      <Note icon="info">{t('tdocs.mods.note')}</Note>
      <TdocGrid
        list="mods"
        label={t('tab.tdocs.mods')}
        cells={cells}
        actions={actions}
        onOpen={open}
        icon="layers"
        {...(initialFilters ? { initialFilters } : {})}
      />
      {editor.node}
    </div>
  );
}

/* ───────────── «Таблицы» и «Все поля» ───────────── */

export function TablesTab({ meta }: { meta: AdminTechDocsMeta }) {
  const t = useT();
  const toast = useToast();
  const goErd = useGoErd();
  const copier = useCopyText();
  const { view } = useTechDocsState();
  const db = useQuery(techDbQuery);
  const nTables = db.data?.schema.tables.length ?? meta.schema.tables;
  const nFields = db.data?.schema.tables.reduce((n, x) => n + x.columns.length, 0) ?? 0;
  const actual = (r: Row) => str(r, 'st') === 'actual';

  const tableCells = useMemo<Cells>(
    () => ({
      ru: (r) => <Bold>{str(r, 'ru')}</Bold>,
      st: (r) => (
        <Pill size="sm" tone={str(r, 'st') === 'actual' ? 'ok' : 'plain'}>
          {str(r, 'st_t')}
        </Pill>
      ),
    }),
    [],
  );
  const fieldCells = useMemo<Cells>(() => ({ ru: (r) => <Bold>{str(r, 'ru')}</Bold> }), []);

  const openTable = (r: Row) => tdocWindows.open({ kind: 'table', name: r.id });
  const tableActions = (r: Row): ActionEntry[] => {
    const out: ActionEntry[] = [
      { id: 'open', label: t('tdocs.action.open'), icon: 'table', run: () => openTable(r) },
      {
        id: 'erd',
        label: t('tdocs.act.erd'),
        icon: 'db',
        run: () => goErd(schemaHash.table(r.id)),
      },
    ];
    if (actual(r))
      out.push({
        id: 'build',
        label: t('tdocs.build'),
        icon: 'layers',
        run: () => buildStore.open([r.id]),
      });
    out.push({
      id: 'copy',
      label: t('tdocs.act.copy_code'),
      icon: 'copy',
      run: () => void copier.copy(r.id, t('tdocs.copied.code')),
    });
    return out;
  };
  // «Собрать запрос» по отмеченным (прототип `bulk`): только таблицы, которые уже есть в базе, не больше
  // DM_BUILD_MAX — то же правило, что у сообщения страницы схемы и у окна сборщика.
  const bulk: GridBulkAction<Row>[] = [
    {
      id: 'build',
      label: t('tdocs.build'),
      icon: 'layers',
      run: (rows, done) => {
        const names = rows.filter(actual).map((r) => r.id);
        if (!names.length) {
          toast(t('tdocs.build.planned'), { icon: 'alert', bad: true });
          return;
        }
        if (names.length > DM_BUILD_MAX) {
          toast(t('tdocs.build.max', { n: DM_BUILD_MAX }), { icon: 'alert', bad: true });
          return;
        }
        done();
        buildStore.open(names);
      },
    },
  ];

  const tableOf = (r: Row) => str(r, 'tb_name');
  const openField = (r: Row) =>
    tdocWindows.open({ kind: 'table', name: tableOf(r), tab: 'cols', col: str(r, 'name') });
  const fieldActions = (r: Row): ActionEntry[] => {
    const out: ActionEntry[] = [
      { id: 'open', label: t('tdocs.act.open_table'), icon: 'table', run: () => openField(r) },
    ];
    const en = str(r, 'enum');
    if (en)
      out.push({
        id: 'enum',
        label: t('tdocs.act.enum'),
        icon: 'list',
        run: () => tdocWindows.open({ kind: 'enum', name: en }),
      });
    const fk = str(r, 'fk_tb');
    if (fk)
      out.push({
        id: 'fk',
        label: t('tdocs.act.fk'),
        icon: 'link',
        run: () => tdocWindows.open({ kind: 'table', name: fk }),
      });
    return out;
  };

  return (
    <div className="flex flex-col gap-2.5">
      <VersionLine meta={meta} />
      <div className="flex flex-wrap items-center gap-2.5" data-td-view={view}>
        <Segments
          label={t('tdocs.view.label')}
          value={view}
          onChange={(v) => techDocsStore.setView(v)}
          options={[
            { value: 'tables', label: t('tdocs.view.tables', { n: formatCount(nTables) }) },
            { value: 'fields', label: t('tdocs.view.fields', { n: formatCount(nFields) }) },
          ]}
        />
        <span className="min-w-0 flex-[1_1_320px] text-[12.5px] text-muted">
          {view === 'tables'
            ? t('tdocs.view.tables.hint', { n: DM_BUILD_MAX })
            : t('tdocs.view.fields.hint')}
        </span>
      </div>
      {view === 'tables' ? (
        <TdocGrid
          key="tables"
          list="tables"
          label={t('tab.tdocs.tables')}
          cells={tableCells}
          actions={tableActions}
          bulk={bulk}
          onOpen={openTable}
          icon="table"
        />
      ) : (
        <TdocGrid
          key="fields"
          list="fields"
          label={t('tab.tdocs.tables')}
          cells={fieldCells}
          actions={fieldActions}
          onOpen={openField}
          icon="table"
        />
      )}
      {copier.node}
    </div>
  );
}

/* ───────────── «Значения полей» ───────────── */

export function EnumsTab({ meta }: { meta: AdminTechDocsMeta }) {
  const t = useT();
  const cells = useMemo<Cells>(() => ({ ru: (r) => <Bold>{str(r, 'ru')}</Bold> }), []);
  const open = (r: Row) => tdocWindows.open({ kind: 'enum', name: r.id });
  return (
    <div className="flex flex-col gap-2.5">
      <VersionLine meta={meta} />
      <Note icon="info">{t('tdocs.enums.note')}</Note>
      <TdocGrid
        list="enums"
        label={t('tab.tdocs.enums')}
        cells={cells}
        actions={(r) => [
          { id: 'open', label: t('tdocs.action.open'), icon: 'list', run: () => open(r) },
        ]}
        onOpen={open}
        icon="list"
      />
    </div>
  );
}

/* ───────────── «Устройство базы» ───────────── */

const LEGEND = 'grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 text-[13px]';
const UL = 'm-0 flex list-disc flex-col gap-1.5 pl-5 text-[13.5px] leading-normal';

export function BaseTab({ meta }: { meta: AdminTechDocsMeta }) {
  const t = useT();
  const q = useQuery(techDbQuery);
  const fnCells = useMemo<Cells>(
    () => ({
      def: (r) =>
        str(r, 'def') === 'yes' ? (
          <Pill size="sm" tone="caution">
            {str(r, 'def_t')}
          </Pill>
        ) : (
          <span className="text-faint">{str(r, 'def_t')}</span>
        ),
    }),
    [],
  );
  const s = q.data?.schema;
  const m = s?.meta;
  const status = (k: 'actual' | 'planned') => m?.statuses[k];
  return (
    <div className="flex flex-col gap-2.5" data-td-base="">
      <VersionLine meta={meta} />
      {q.isError ? <Note icon="alert">{t('tdocs.load_error')}</Note> : null}
      {s && m ? (
        <>
          <Box title={t('tdocs.base.rules')}>
            <p className="m-0 text-[13px] text-muted">{t('tdocs.base.rules.sub')}</p>
            <ul className={UL}>
              {m.rules.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </Box>
          <Box title={t('tdocs.base.read')}>
            <div className={LEGEND} data-td-legend="">
              {(['actual', 'planned'] as const).map((k) =>
                status(k) ? (
                  <LegendRow
                    key={k}
                    pill={status(k)!.ru}
                    tone={k === 'actual' ? 'ok' : 'plain'}
                    text={status(k)!.desc}
                  />
                ) : null,
              )}
              <LegendRow pill="PK" tone="info" text={t('tdocs.base.pk')} />
              <LegendRow pill="FK →" tone="plain" text={t('tdocs.base.fk')} />
              <LegendRow pill="UQ" tone="plain" text={t('tdocs.base.uq')} />
              <LegendRow
                pill={t('tdocs.base.null.label')}
                tone="plain"
                text={t('tdocs.base.null')}
              />
              <LegendRow
                pill={t('tdocs.base.enum.label')}
                tone="plain"
                text={t('tdocs.base.enum')}
              />
            </div>
            <p className="m-0 mt-1 text-[13px] text-muted">{t('tdocs.base.canvas')}</p>
          </Box>
          <Box title={t('tdocs.base.types')}>
            <div className={LEGEND}>
              {Object.entries(s.types).map(([k, v]) => (
                <LegendCode key={k} code={k} text={v} />
              ))}
            </div>
          </Box>
          <Box title={t('tdocs.base.fns', { n: formatCount(s.functions.length) })}>
            <p className="m-0 text-[13px] text-muted">{t('tdocs.base.fns.sub')}</p>
            <TdocGrid
              list="fns"
              label={t('tdocs.base.fns', { n: formatCount(s.functions.length) })}
              cells={fnCells}
              onOpen={(r) => tdocWindows.open({ kind: 'fn', name: r.id })}
              icon="code"
            />
          </Box>
          <Box title={t('tdocs.base.sources')}>
            <ul className={UL}>
              {m.sources.map((x, i) => (
                <li key={`s${i}`}>
                  <b>{x.name}</b> <span className="text-muted">({x.ref})</span> — {x.what}
                </li>
              ))}
              {m.maintain.map((r, i) => (
                <li key={`m${i}`}>{r}</li>
              ))}
            </ul>
            <p className="m-0 text-[13px] text-faint">
              {t('tdocs.base.version', { v: m.schemaVersion ?? '—', date: tdocDay(m.updated) })}
            </p>
          </Box>
        </>
      ) : null}
    </div>
  );
}

function LegendRow({
  pill,
  tone,
  text,
}: {
  pill: string;
  tone: 'ok' | 'plain' | 'info';
  text: string;
}) {
  return (
    <>
      <span>
        <Pill size="sm" tone={tone}>
          {pill}
        </Pill>
      </span>
      <span>{text}</span>
    </>
  );
}

function LegendCode({ code, text }: { code: string; text: string }) {
  return (
    <>
      <code className={`${MONO_CLASS} text-[12.5px]`}>{code}</code>
      <span>{text}</span>
    </>
  );
}
