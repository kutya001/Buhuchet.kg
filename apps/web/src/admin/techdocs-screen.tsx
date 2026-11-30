'use client';

import { type GridViewSettings, type ListSort } from '@buhuchet/domain';
import type { AdminApiMethod, AdminTechDocsMeta } from '@buhuchet/shared';
import {
  buttonClass,
  DataGrid,
  EmptyState,
  Icon,
  inputClass,
  MONO_CLASS,
  PHONE_QUERY,
  Pill,
  useToast,
  type ActionEntry,
  type GridColumn,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { api, ApiFailure } from '../api-client';
import { useCopyText } from '../kb/video/video-copy';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { saveFile, useListExport } from '../lists/export';
import { useGridLabels } from '../lists/grid-labels';
import { useListPage } from '../lists/use-list-page';
import { useViewSettings } from '../lists/view-settings';
import { currentTheme } from '../shell/browser';
import { useShell } from '../shell/context';
import { tabHref } from '../shell/modules';
import {
  fetchApiMethods,
  fetchApiMethodValues,
  schemaPageSrc,
  techDocsMetaQuery,
  techDocsStore,
  useTechDocsState,
} from './techdocs-data';
import { setTdocFull, tdocEsc, useTdocFullMode, VersionLine } from './techdocs-head';
import { AboutTab, BaseTab, EnumsTab, ModsTab, TablesTab } from './techdocs-lists';
import { MethodBadge } from './techdocs-method';
import { tdocWindows, TdocWindowsHost } from './techdocs-windows';
import { BuildHost } from '../dm/build-dialog';
import { buildStore } from '../dm/build-store';
import { accessTone, frameHeight, schemaHash, schemaPageMessage } from './techdocs-model';
import './techdocs.css';

/**
 * Вкладка «Схема связей» (прототип renderTdocs, tdFit; доработки 29.11.2026, блок 1): страница схемы в
 * рамке на всю высоту области модуля. Страницу с данными отдаёт сервер только администратору; в рамке
 * она работает без доступа к сайту (песочница без своего источника: ни cookie, ни запросов), общается с
 * экраном сообщениями: сообщает свой адрес, просит открыть метод, таблицу, список значений, функцию базы
 * или другую вкладку, «На весь экран», «Собрать запрос», передаёт Esc. Имена из сообщений проверяет
 * `schemaPageMessage`; окна открываются по описанию базы программы, а не по данным рамки.
 */
function ErdTab({ meta }: { meta: AdminTechDocsMeta }) {
  const t = useT();
  const router = useRouter();
  const frame = useRef<HTMLIFrameElement>(null);
  const ready = useRef(false);
  const queue = useRef<Record<string, unknown>[]>([]);

  const post = useCallback((message: Record<string, unknown>) => {
    const win = frame.current?.contentWindow;
    // У страницы в песочнице нет своего источника — адресата указать нельзя; в сообщениях только тема,
    // адрес страницы схемы и режим экрана.
    if (win && ready.current) win.postMessage({ tdx: 1, ...message }, '*');
    else queue.current.push(message);
  }, []);

  const fit = useCallback(() => {
    const f = frame.current;
    if (!f) return;
    const main = f.closest('main');
    f.style.height = `${frameHeight({
      top: f.getBoundingClientRect().top,
      bottom: main ? main.getBoundingClientRect().bottom : window.innerHeight,
      phone: window.matchMedia(PHONE_QUERY).matches,
    })}px`;
  }, []);

  const onMessage = useEffectEvent((e: MessageEvent) => {
    const win = frame.current?.contentWindow;
    if (!win || e.source !== win) return;
    const d = schemaPageMessage(e.data);
    if (!d) return;
    if (d.ready) {
      ready.current = true;
      win.postMessage({ tdx: 1, theme: currentTheme(), full: techDocsStore.get().full }, '*');
      for (const message of queue.current.splice(0)) post(message);
    }
    if (d.hash) techDocsStore.setHash(d.hash);
    if (d.open) tdocWindows.open({ kind: 'method', id: d.open });
    if (d.table) tdocWindows.open({ kind: 'table', name: d.table });
    if (d.enum) tdocWindows.open({ kind: 'enum', name: d.enum });
    if (d.fn) tdocWindows.open({ kind: 'fn', name: d.fn });
    if (d.tab) router.push(tabHref('tdocs', d.tab));
    if (d.full !== undefined) setTdocFull(d.full);
    if (d.build) buildStore.open(d.build);
    // Esc, который схема не обработала: закрывает окно, без него — полноэкранный режим.
    if (d.esc) tdocEsc();
  });

  useEffect(() => {
    const f = frame.current;
    if (!f) return;
    // Адрес рамки ставится один раз: страница открывается там, где её оставили, с темой программы.
    f.src = schemaPageSrc(currentTheme(), techDocsStore.get().hash);
    fit();
    const message = (e: MessageEvent) => onMessage(e);
    window.addEventListener('message', message);
    window.addEventListener('resize', fit);
    const theme = new MutationObserver(() => post({ theme: currentTheme() }));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const unbind = techDocsStore.bindFrame(post);
    return () => {
      window.removeEventListener('message', message);
      window.removeEventListener('resize', fit);
      theme.disconnect();
      unbind();
    };
  }, [fit, post]);

  return (
    <div className="flex flex-col gap-2.5">
      <VersionLine meta={meta} />
      <div className="td-frame-w" data-td-frame="">
        <iframe
          ref={frame}
          className="td-frame"
          title={t('tdocs.frame.title')}
          sandbox="allow-scripts"
          loading="eager"
        />
      </div>
    </div>
  );
}

/** По адресу внутри групп разделов (прототип `defGroup:['sec'], sort:{key:'p',dir:1}`). */
const DEFAULT_SORT: ListSort = { key: 'p', dir: 'asc' };
const DEFAULT_VISIBLE = ['m', 'p', 'sum', 'acc', 'n', 'w'];
// «Таблиц» — без итогов по группам (прототип `agg:''`).
const DEFAULT_VIEW: GridViewSettings = { group: ['sec'], agg: { n: 'none' } };

/** Столбцы списка методов — как в прототипе (tdApiTab); ключи — как на сервере. */
export function apiMethodColumns(t: Translate): GridColumn<AdminApiMethod>[] {
  const access = (code: string) =>
    t(
      `tdocs.acc.${(['public', 'session', 'employee', 'perm', 'admin'] as const).find((k) => k === code) ?? 'session'}`,
    );
  return [
    {
      key: 'm',
      label: t('tdocs.col.m'),
      type: 'enum',
      width: 96,
      text: (x) => x.method,
      cell: (x) => <MethodBadge method={x.method} />,
    },
    {
      key: 'p',
      label: t('tdocs.col.p'),
      type: 'text',
      width: 280,
      text: (x) => x.path,
      className: MONO_CLASS,
      cell: (x) => <span className={`${MONO_CLASS} break-all`}>{x.path}</span>,
    },
    { key: 'sec', label: t('tdocs.col.sec'), type: 'enum', width: 190, text: (x) => x.section },
    { key: 'sum', label: t('tdocs.col.sum'), type: 'text', width: 320, text: (x) => x.summary },
    {
      key: 'acc',
      label: t('tdocs.col.acc'),
      type: 'enum',
      width: 170,
      text: (x) => access(x.access),
      cell: (x) => (
        <Pill size="sm" tone={accessTone(x.access)}>
          {access(x.access)}
        </Pill>
      ),
    },
    {
      key: 'perm',
      label: t('tdocs.col.perm'),
      type: 'text',
      width: 220,
      text: (x) => x.permissions,
    },
    {
      key: 'n',
      label: t('tdocs.col.n'),
      type: 'int',
      width: 80,
      numeric: true,
      text: (x) => String(x.tables),
    },
    {
      key: 'w',
      label: t('tdocs.col.w'),
      type: 'enum',
      width: 120,
      text: (x) => t(x.writes ? 'tdocs.yes' : 'tdocs.no'),
      cell: (x) =>
        x.writes ? (
          <Pill size="sm" tone="caution">
            {t('tdocs.yes')}
          </Pill>
        ) : (
          <span className="text-faint">{t('tdocs.no')}</span>
        ),
    },
    { key: 'tb', label: t('tdocs.col.tb'), type: 'text', width: 280, text: (x) => x.tableNames },
    { key: 'rate', label: t('tdocs.col.rate'), type: 'text', width: 200, text: (x) => x.rate },
    {
      key: 'file',
      label: t('tdocs.col.file'),
      type: 'text',
      width: 280,
      text: (x) => x.file,
      className: MONO_CLASS,
    },
  ];
}

/**
 * Вкладка «API» (прототип tdApiTab): методы продукта общим списком по разделам — поиск, фильтры,
 * группировка, «В Excel»; фильтр «Таблица» оставляет методы, которые читают или меняют таблицу;
 * «Скачать OpenAPI» — описание методов файлом openapi.json. Строка открывает карточку метода.
 */
function ApiTab({ meta }: { meta: AdminTechDocsMeta }) {
  const t = useT();
  const router = useRouter();
  const toast = useToast();
  const { table } = useTechDocsState();
  const labels = useGridLabels('tdocs.count');
  const columns = useMemo(() => apiMethodColumns(t), [t]);
  const view = useViewSettings('tdocs.api');
  // Своего вида ещё нет — по группам разделов; первая правка сохраняет его целиком.
  const settings = useMemo(
    () => (Object.keys(view.settings).length ? view.settings : { ...DEFAULT_VIEW }),
    [view.settings],
  );
  const { search, clearSearch } = useShell();
  const extra = useMemo(() => (table ? { table } : undefined), [table]);
  const list = useListPage({
    gridKey: 'tdocs.api',
    columns,
    audit: false,
    defaultVisible: DEFAULT_VISIBLE,
    settings,
    defaultSort: DEFAULT_SORT,
    search,
    enabled: view.ready,
    fetchPage: fetchApiMethods,
    ...(extra ? { extra } : {}),
  });
  const { params, visible } = list;
  const sendExport = useCallback(
    () =>
      api.api.admin['tech-docs'].methods.export.$get({
        query: { ...params, cols: visible.join(',') },
      }),
    [params, visible],
  );
  const exporter = useListExport(sendExport);
  const loadValues = useMemo(() => fetchApiMethodValues(table), [table]);
  const goSchema = useCallback(
    (hash: string) => {
      techDocsStore.go(hash);
      router.push(tabHref('tdocs', 'erd'));
    },
    [router],
  );
  const openCard = (id: string) => tdocWindows.open({ kind: 'method', id });
  const copier = useCopyText();
  const [loadingFile, setLoadingFile] = useState(false);

  const downloadOpenApi = async () => {
    setLoadingFile(true);
    try {
      const res = await api.api.admin['tech-docs'].openapi.$get();
      if (!res.ok) throw new Error(String(res.status));
      saveFile(await res.blob(), 'openapi.json');
      toast(t('tdocs.openapi.done'), { icon: 'download' });
    } catch {
      toast(t('tdocs.openapi.error'), { icon: 'alert', bad: true });
    } finally {
      setLoadingFile(false);
    }
  };

  const actions = (x: AdminApiMethod): ActionEntry[] => [
    { id: 'open', label: t('tdocs.action.open'), icon: 'code', run: () => openCard(x.id) },
    {
      id: 'show',
      label: t('tdocs.action.show'),
      icon: 'db',
      disabled: x.tables === 0,
      reason: t('tdocs.action.show.none'),
      run: () => goSchema(schemaHash.method(x.id)),
    },
    {
      id: 'copy',
      label: t('tdocs.action.copy'),
      icon: 'copy',
      run: () => void copier.copy(`${x.method} ${x.path}`, t('tdocs.copied.path')),
    },
  ];

  return (
    <div className="flex flex-col gap-2.5">
      <VersionLine meta={meta} />
      <div className="flex flex-wrap items-center gap-2.5">
        <label className="inline-flex min-w-0 flex-[0_1_420px] items-center gap-2 text-[12.5px] text-muted max-md:flex-[1_1_100%]">
          <Icon name="db" size="sm" />
          <span>{t('tdocs.table')}</span>
          <select
            data-td-table-filter=""
            aria-label={t('tdocs.table.filter')}
            className={`${inputClass({ full: false })} min-h-[30px] min-w-0 flex-auto cursor-pointer px-2 py-[3px]`}
            value={table}
            onChange={(e) => techDocsStore.setTable(e.target.value)}
          >
            <option value="">{t('tdocs.table.all')}</option>
            {meta.tables.map((x) => (
              <option key={x.name} value={x.name}>
                {x.ru} · {x.name}
              </option>
            ))}
          </select>
        </label>
        <div className="flex-1" />
        <button
          type="button"
          data-td-openapi=""
          title={t('tdocs.openapi.title')}
          disabled={loadingFile}
          className={buttonClass('default', 'sm')}
          onClick={() => void downloadOpenApi()}
        >
          <Icon name="download" size="sm" />
          {t('tdocs.openapi')}
        </button>
      </div>
      <DataGrid
        columns={columns}
        defaultVisible={DEFAULT_VISIBLE}
        defaultSort={DEFAULT_SORT}
        settings={settings}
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
        empty={<EmptyState icon="code" title={t('grid.empty')} />}
        rowKey={(x) => x.id}
        titleKey="p"
        label={t('tab.tdocs.api')}
        labels={labels}
        actions={actions}
        onOpen={(x) => openCard(x.id)}
      />
      {copier.node}
    </div>
  );
}

/**
 * Админка → «Документация платформы» (доработки 29.11.2026, блоки 1–5; прототип v170–v171
 * admin/techdocs.js, admin/techdocs-db.js; прежде — «Техническая документация», прототип v83): семь
 * вкладок в группах «Платформа», «База данных», «Для разработчиков»; «На весь экран» — один режим на
 * весь модуль. Только просмотр: из модуля ничего не меняется в базе и не вызывается ни один метод
 * продукта. Описание собирается при сборке сайта; не собралось — экран говорит об этом.
 */
export function TechDocsScreen({ tab }: { tab: string }) {
  const t = useT();
  const meta = useQuery(techDocsMetaQuery);
  useTdocFullMode();
  if (meta.isPending) return null;
  if (meta.isError || !meta.data) {
    const missing = meta.error instanceof ApiFailure && meta.error.status === 404;
    return (
      <div data-td-missing="">
        <EmptyState
          icon="alert"
          title={t('tdocs.missing.title')}
          text={missing ? t('tdocs.missing.hint') : undefined}
        />
      </div>
    );
  }
  const m = meta.data;
  const body =
    tab === 'api' ? (
      <ApiTab meta={m} />
    ) : tab === 'erd' ? (
      <ErdTab meta={m} />
    ) : tab === 'mods' ? (
      <ModsTab meta={m} />
    ) : tab === 'tables' || tab === 'db' ? (
      <TablesTab meta={m} />
    ) : tab === 'enums' ? (
      <EnumsTab meta={m} />
    ) : tab === 'base' ? (
      <BaseTab meta={m} />
    ) : (
      <AboutTab meta={m} />
    );
  return (
    <>
      {body}
      <TdocWindowsHost />
      <BuildHost />
    </>
  );
}
