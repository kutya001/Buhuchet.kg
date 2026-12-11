'use client';

import {
  bishkekDate,
  bishkekTime,
  DashIndex,
  dashItemRows,
  dashPage,
  formatDateRu,
  formatSom,
  type Dash,
  type DashItem,
  type DashLevel,
  type DashSelection,
  type DashSlicerValue,
  type DashSort,
  type DashView as DashViewState,
  type Translate,
} from '@buhuchet/domain';
import {
  buttonClass,
  Icon,
  iconButtonClass,
  MenuItems,
  Modal,
  Note,
  PHONE_QUERY,
  Popover,
  useMediaQuery,
  useToast,
  type MenuItem,
} from '@buhuchet/ui';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../l10n/provider';
import { CHARTS, Legend, NoData } from './dash-charts';
import type { DashLoaded } from './dash-data';
import {
  DD_DIALOG_ROWS,
  DD_LEGEND_KINDS,
  ddCanvasRows,
  ddDataTable,
  ddDrillRows,
  ddFilterCount,
  ddFormat,
  ddGroup,
  ddHasLevel,
  ddHasSortMenu,
  ddLevels,
  ddPageItems,
  ddRowsTable,
  ddSelectionField,
  ddTitle,
  type DdDataTable,
  type DdMode,
  type DdTableSort,
} from './dash-model';
import { DashSide } from './dash-side';
import { DashMatrix, DashSlicer, DashTable } from './dash-tables';
import './dash.css';

/*
 * Просмотр дашборда (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке, блок 1,
 * пункты 4–10; прототип v207 `ddMount`, `ddDraw`, `ddBind`, `ddItemMenu`, `ddFull`, `ddAsTable`,
 * `ddRowsDlg`): панель «Данные на … · Обновить данные · Фильтры · На весь экран», холст 12 колонок,
 * страницы, панель «Фильтры и срезы». Срезы, фильтры зрителя, нажатия на диаграммы (связь элементов),
 * уровень даты и порядок считаются в браузере по уже загруженным строкам — без нового запроса. На узком
 * месте (меньше 720 px, телефон, блок страницы контрагента) элементы идут в одну колонку, срезы — в
 * панели «Фильтры». Изменить дашборд, «В Excel» и «Печать / PDF» — этап 2.
 */

const NARROW_PX = 720;

/** Окно поверх дашборда: элемент на весь экран, «Показать как таблицу», «Из чего сложилась цифра». */
type Dialog =
  | { kind: 'full'; id: string }
  | { kind: 'table'; id: string }
  | { kind: 'rows'; id: string; table: DdDataTable; n: number };

export interface DashViewProps {
  mode: DdMode;
  dash: Dash;
  data: DashLoaded;
  /** Название шаблона: подпись окон элемента. */
  label: string;
  refreshing: boolean;
  onRefresh: () => void;
  /** Закреплённый ссылкой контрагент (страница по ссылке и блок страницы контрагента). */
  cpName?: string | null;
  /** Где помнить значения срезов (у сотрудника — по шаблону, прототип `dm.ds.<сотрудник>.<шаблон>`). */
  slicerKey?: string | null;
  /**
   * Номер нажатия «На весь экран» снаружи (блок страницы контрагента): новый номер — дашборд на весь
   * экран без новой загрузки и без второй записи «Открыто» в журнале ссылки (прототип `was`); 0 — нет.
   */
  fullReq?: number;
  onFullChange?: (full: boolean) => void;
}

function readSlicers(key: string | null | undefined): Record<string, DashSlicerValue> {
  if (!key) return {};
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(key) ?? '{}');
    return v && typeof v === 'object' ? (v as Record<string, DashSlicerValue>) : {};
  } catch {
    return {};
  }
}

function writeSlicers(
  key: string | null | undefined,
  v: Record<string, DashSlicerValue | undefined>,
) {
  if (!key) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // Хранилище браузера недоступно — значения срезов живут до закрытия страницы.
  }
}

/** Ширина и высота элемента на экране (прототип `ddPaint`: размер — после раскладки сетки). */
function useBoxSize<T extends HTMLElement>(): [
  React.RefObject<T | null>,
  { w: number; h: number },
] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize({ w: Math.floor(el.clientWidth), h: Math.floor(el.clientHeight) });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

interface BodyProps {
  t: Translate;
  idx: DashIndex;
  view: DashViewState;
  item: DashItem;
  data: DashLoaded;
  title: string;
  tableSort: DdTableSort;
  onTableSort: (c: string) => void;
  matrixOpen: ReadonlySet<string>;
  onMatrix: (keys: ReadonlySet<string>) => void;
  onSlicer: (id: string, v: DashSlicerValue) => void;
}

/** Содержимое элемента в его рамке (прототип `ddPaint`). */
function ItemBody(p: BodyProps) {
  const [ref, { w, h }] = useBoxSize<HTMLDivElement>();
  return (
    <div ref={ref} className="dd-b">
      {w > 0 ? <ItemPaint {...p} W={Math.max(80, w)} H={Math.max(60, h)} /> : null}
    </div>
  );
}

function ItemPaint({
  t,
  idx,
  view,
  item,
  data,
  title,
  tableSort,
  onTableSort,
  matrixOpen,
  onMatrix,
  onSlicer,
  W,
  H,
}: BodyProps & { W: number; H: number }) {
  if (item.k === 'sl') {
    return (
      <DashSlicer
        t={t}
        idx={idx}
        item={item}
        allRows={data.rows}
        value={view.slicers[item.id]}
        onChange={(v) => onSlicer(item.id, v)}
      />
    );
  }
  const rs = dashItemRows(idx, data.rows, view, item);
  if (item.k === 'table') {
    return (
      <DashTable
        t={t}
        idx={idx}
        view={view}
        item={item}
        rows={rs}
        sort={tableSort}
        onSort={onTableSort}
      />
    );
  }
  if (item.k === 'matrix') {
    return (
      <DashMatrix
        t={t}
        idx={idx}
        view={view}
        item={item}
        rows={rs}
        open={matrixOpen}
        onToggle={(k) => {
          const s = new Set(matrixOpen);
          if (s.has(k)) s.delete(k);
          else s.add(k);
          onMatrix(s);
        }}
        onAll={(keys) => onMatrix(new Set(keys))}
      />
    );
  }
  const Chart = CHARTS[item.k];
  if (!Chart) return <NoData text={t('dm.dd.no_kind')} />;
  const g = ddGroup(t, idx, view, item, rs, data.rows);
  const legend = DD_LEGEND_KINDS.has(item.k) && g.ser.length > 1;
  const colorOrder =
    item.k === 'pie' || item.k === 'donut'
      ? ddGroup(t, idx, view, { ...item, sort: 'vd' }, data.rows, data.rows).ks
      : undefined;
  return (
    <>
      {legend ? <Legend g={g} /> : null}
      <Chart
        t={t}
        view={view}
        item={item}
        title={title}
        g={g}
        W={W}
        H={H - (legend ? 22 : 0)}
        colorOrder={colorOrder}
      />
    </>
  );
}

/** Таблица окна: строки до 500, числа справа (прототип `ddAsTable`, `ddRowsDlg`). */
function DataTableView({ t, table }: { t: Translate; table: DdDataTable }) {
  return (
    <div className="dd-dlg-tw">
      <table className="dd-tbl">
        <thead>
          <tr>
            {table.head.map((h, i) => (
              <th key={`h${i}`} className={table.types[i] === 't' ? undefined : 'num'}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.slice(0, DD_DIALOG_ROWS).map((r, j) => (
            <tr key={`r${j}`}>
              {r.map((v, i) => {
                const ty = table.types[i]!;
                return (
                  <td key={`c${i}`} className={ty === 't' ? undefined : 'num'}>
                    {ty === 't' ? (v ?? '') : v === null ? '' : ddFormat(t, Number(v), ty)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Подсказка при наведении на часть диаграммы (прототип `.dd-tip`): рядом с указателем, не за краем. */
function Tip({ tip }: { tip: { text: string; x: number; y: number } | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!tip || !el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    setPos({
      left: Math.max(4, Math.min(window.innerWidth - w - 4, tip.x + 14)),
      top: Math.max(4, tip.y - h - 12 < 0 ? tip.y + 16 : tip.y - h - 12),
    });
  }, [tip]);
  if (!tip || typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={ref}
      className="dd-tip"
      role="tooltip"
      style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999 }}
    >
      {tip.text}
    </div>,
    document.body,
  );
}

export function DashView({
  mode,
  dash: published,
  data,
  label,
  refreshing,
  onRefresh,
  cpName = null,
  slicerKey = null,
  fullReq = 0,
  onFullChange,
}: DashViewProps) {
  const t = useT();
  const toast = useToast();
  const idx = useMemo(() => new DashIndex(data.cols), [data.cols]);
  const [dash, setDash] = useState<Dash>(published);
  const [page, setPage] = useState(0);
  const [slicers, setSlicers] = useState<Record<string, DashSlicerValue | undefined>>(() =>
    typeof window === 'undefined' ? {} : readSlicers(slicerKey),
  );
  const [sel, setSel] = useState<DashSelection | null>(null);
  const [sorts, setSorts] = useState<Record<string, DashSort | undefined>>({});
  const [tso, setTso] = useState<Record<string, DdTableSort>>({});
  const [mx, setMx] = useState<Record<string, ReadonlySet<string>>>({});
  const [side, setSide] = useState(false);
  const [cur, setCur] = useState<string | null>(null);
  const [full, setFull] = useState(fullReq > 0);
  // Новое нажатие «На весь экран» снаружи — во весь экран (состояние меняется прямо при отрисовке).
  const [seenFullReq, setSeenFullReq] = useState(fullReq);
  if (fullReq !== seenFullReq) {
    setSeenFullReq(fullReq);
    if (fullReq > 0) setFull(true);
  }
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  // «Обновить данные» нажато: когда обновление кончится — уведомление.
  const toastAfter = useRef(false);
  const wasRefreshing = useRef(refreshing);
  const phone = useMediaQuery(PHONE_QUERY);
  const [hostRef, host] = useBoxSize<HTMLDivElement>();

  const view: DashViewState = { dash, page, slicers, sel, sorts };
  const pg = dashPage(view);
  const items = ddPageItems(view);
  const narrow = !full && (phone || (host.w > 0 && host.w < NARROW_PX));
  const pageSlicers = pg.items.filter((x) => x.k === 'sl');
  const curItem = pg.items.find((x) => x.id === cur) ?? null;
  const nF = ddFilterCount(view, cpName !== null);

  // «Обновить данные»: уведомление — когда пришли новые данные.
  useEffect(() => {
    if (wasRefreshing.current && !refreshing && toastAfter.current) {
      toastAfter.current = false;
      toast(t('dm.dd.refreshed'), { icon: 'refresh' });
    }
    wasRefreshing.current = refreshing;
  }, [refreshing, toast, t]);

  // Дашборд на весь экран: страница под ним не прокручивается; Esc — выйти (если нет окна поверх).
  useEffect(() => {
    if (!full) return;
    document.body.classList.add('dd-fs-on');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !dialog) {
        setFull(false);
        onFullChange?.(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.classList.remove('dd-fs-on');
      window.removeEventListener('keydown', onKey);
    };
  }, [full, dialog, onFullChange]);

  useEffect(() => {
    const hide = () => setTip(null);
    window.addEventListener('scroll', hide, true);
    return () => window.removeEventListener('scroll', hide, true);
  }, []);

  const setSlicer = (id: string, v: DashSlicerValue) => {
    const next = { ...slicers, [id]: v };
    setSlicers(next);
    writeSlicers(slicerKey, next);
    setSel(null);
  };
  const setFilters = (d: Dash) => {
    setDash(d);
    setSel(null);
  };
  const toggleFull = () => {
    const v = !full;
    setFull(v);
    onFullChange?.(v);
  };
  const itemById = (id: string | undefined) => pg.items.find((x) => x.id === id) ?? null;

  // Нажатие: часть диаграммы — связь элементов (повторное — снимает), элемент — выбрать его для
  // «Фильтров», пустое место холста — снять связь (прототип `root.onclick`).
  const onClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const target = e.target as Element;
    const mark = target.closest<HTMLElement | SVGElement>('[data-dk]');
    if (mark && !mark.closest('.dd-isl')) {
      const it = itemById(mark.dataset.di);
      const k = mark.dataset.dk;
      if (!it || k === undefined) return;
      const f = ddSelectionField(idx, it);
      if (!f) return;
      setSel(
        sel && sel.it === it.id && sel.k === k ? null : { it: it.id, f: f.col.code, lv: f.lv, k },
      );
      setCur(it.id);
      return;
    }
    const el = target.closest<HTMLElement>('.dd-it');
    if (el && el.dataset.it !== cur && !target.closest('button,select,input,label,a')) {
      setCur(el.dataset.it ?? null);
    } else if (!el && sel && target.closest('.dd-cv')) setSel(null);
  };

  // Двойное нажатие — строки шаблона, из которых сложилась цифра (прототип `ondblclick`).
  const onDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const target = e.target as Element;
    const m = target.closest<HTMLElement | SVGElement>('[data-dk],[data-drow]');
    if (!m) return;
    const el = m.closest<HTMLElement>('.dd-it');
    const it = itemById(el?.dataset.it);
    if (!it || it.k === 'sl') return;
    const key = it.k === 'table' ? m.dataset.drow : (m.dataset.dk ?? m.dataset.drow);
    if (key === undefined) return;
    const rs = ddDrillRows(idx, view, it, data.rows, key);
    setDialog({ kind: 'rows', id: it.id, table: ddRowsTable(t, idx, rs), n: rs.length });
  };

  const onMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    const a = (e.target as Element).closest<HTMLElement | SVGElement>('[data-tip]');
    const text = a?.dataset.tip;
    if (text) setTip({ text, x: e.clientX, y: e.clientY });
    else if (tip) setTip(null);
  };

  const at = new Date(data.at);
  const atText = t('dm.dd.at', {
    date: formatDateRu(bishkekDate(at)),
    time: bishkekTime(at),
    n: formatSom(data.rows.length * 100, 'auto'),
  });

  const bodyProps = (it: DashItem): BodyProps => ({
    t,
    idx,
    view,
    item: it,
    data,
    title: ddTitle(t, idx, it),
    tableSort: tso[it.id],
    onTableSort: (c) =>
      setTso((old) => {
        const prev = old[it.id];
        return { ...old, [it.id]: { c, d: prev && prev.c === c ? (prev.d === 1 ? -1 : 1) : -1 } };
      }),
    matrixOpen: mx[it.id] ?? new Set(),
    onMatrix: (s) => setMx((old) => ({ ...old, [it.id]: s })),
    onSlicer: setSlicer,
  });

  const menuItems = (it: DashItem): MenuItem[] => {
    const out: MenuItem[] = [
      { id: 'full', label: t('dm.dd.m.full'), icon: 'maximize' },
      { id: 'table', label: t('dm.dd.m.table'), icon: 'table' },
    ];
    if (ddHasSortMenu(it)) {
      out.push(
        { id: 'vd', label: t('dm.dd.m.vd'), icon: 'dn', sep: true },
        { id: 'va', label: t('dm.dd.m.va'), icon: 'up' },
        { id: 'n', label: t('dm.dd.m.n'), icon: 'list' },
      );
    }
    return out;
  };
  const activeSort = (it: DashItem) => {
    const so = sorts[it.id] || it.sort || '';
    return so === '' ? 'vd' : so;
  };
  const onMenu = (it: DashItem, id: string) => {
    if (id === 'full') setDialog({ kind: 'full', id: it.id });
    else if (id === 'table') setDialog({ kind: 'table', id: it.id });
    else setSorts((old) => ({ ...old, [it.id]: id as DashSort }));
  };

  const dialogItem = dialog ? itemById(dialog.id) : null;
  const dialogTable =
    dialog?.kind === 'table' && dialogItem
      ? ddDataTable(t, idx, view, dialogItem, data.rows)
      : null;

  const rootClass = [
    'dd-root',
    narrow ? 'dd-nar' : '',
    side ? 'dd-side-on' : '',
    full ? 'dd-fs' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div ref={hostRef} className="dd-host" data-dd-mode={mode}>
      <div
        className={rootClass}
        data-dd=""
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onMouseMove={onMove}
        onMouseLeave={() => setTip(null)}
      >
        <div className="dd-bar">
          <span className="dd-hint dd-at" data-dd-at="">
            <Icon name="clock" size="sm" />
            {atText}
            {cpName !== null ? ` · ${t('dm.dd.at_cp')}` : ''}
          </span>
          <button
            type="button"
            className={buttonClass('default', 'sm')}
            data-dda="refresh"
            disabled={refreshing}
            aria-busy={refreshing || undefined}
            onClick={() => {
              toastAfter.current = true;
              onRefresh();
            }}
          >
            <Icon name="refresh" size="sm" />
            {t('dm.dd.refresh')}
          </button>
          <span className="dd-grow" />
          <button
            type="button"
            className={`${buttonClass('default', 'sm')}${side ? ' dd-on-btn' : ''}`}
            data-dda="side"
            aria-pressed={side}
            onClick={() => setSide(!side)}
          >
            <Icon name="filter" size="sm" />
            {t('dm.dd.filters')}
            {nF ? (
              <span className="dd-badge" data-dd-nf="">
                {nF}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            className={iconButtonClass()}
            data-dda="fs"
            title={t(full ? 'dm.dd.fs_off' : 'dm.dd.fs_on')}
            aria-label={t(full ? 'dm.dd.fs_off' : 'dm.dd.fs_on')}
            onClick={toggleFull}
          >
            <Icon name={full ? 'minimize' : 'maximize'} />
          </button>
        </div>
        {data.more ? (
          <Note tone="warn" icon="alert">
            {t('dm.dd.more', { max: formatSom(data.max * 100, 'auto') })}
          </Note>
        ) : null}
        <div className="dd-main">
          <div className="dd-cv" style={{ '--rows': ddCanvasRows(items) } as CSSProperties}>
            {items.map((it) => {
              const title = ddTitle(t, idx, it);
              const axis = idx.col(it.ax);
              return (
                <div
                  key={it.id}
                  className={`dd-it${it.k === 'sl' ? ' dd-isl' : ''}${cur === it.id ? ' cur' : ''}`}
                  data-it={it.id}
                  data-dd-kind={it.k}
                  style={{ '--x': it.x, '--y': it.y, '--w': it.w, '--h': it.h } as CSSProperties}
                >
                  <div className="dd-ih">
                    <b className="dd-it-t">{title}</b>
                    <span className="dd-grow" />
                    {axis && ddHasLevel(idx, it) ? (
                      <select
                        className="dd-lv"
                        aria-label={t('dm.dd.level')}
                        data-ddlv={it.id}
                        value={it.lv ?? 'm'}
                        onChange={(e) => {
                          const lv = e.target.value as DashLevel;
                          setDash((d) => ({
                            ...d,
                            pages: d.pages.map((p) => ({
                              ...p,
                              items: p.items.map((x) => (x.id === it.id ? { ...x, lv } : x)),
                            })),
                          }));
                          if (sel && sel.it === it.id) setSel(null);
                        }}
                      >
                        {ddLevels(axis).map((l) => (
                          <option key={l} value={l}>
                            {t(`dm.dd.lv.${l}`)}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    {it.k !== 'sl' ? (
                      <Popover
                        label={t('dm.dd.menu')}
                        role="menu"
                        placement="bottom-end"
                        className="relative inline-flex"
                        trigger={({ open, toggle, id }) => (
                          <button
                            type="button"
                            className={`${iconButtonClass('sm')} dd-mn`}
                            aria-label={t('dm.dd.menu')}
                            title={t('dm.dd.menu_title')}
                            aria-haspopup="menu"
                            aria-expanded={open}
                            aria-controls={id}
                            data-ddm={it.id}
                            onClick={toggle}
                          >
                            <Icon name="more" size="sm" />
                          </button>
                        )}
                      >
                        {(close) => (
                          <div className="flex min-w-[240px] flex-col p-1" data-dd-menu={it.id}>
                            <MenuItems
                              items={menuItems(it)}
                              active={ddHasSortMenu(it) ? activeSort(it) : undefined}
                              onSelect={(id) => {
                                close();
                                onMenu(it, id);
                              }}
                            />
                          </div>
                        )}
                      </Popover>
                    ) : null}
                  </div>
                  <ItemBody {...bodyProps(it)} />
                </div>
              );
            })}
            {!items.length ? (
              <div className="dd-empty">
                <Icon name="chart" size="lg" />
                <b>{t('dm.dd.empty_title')}</b>
                <span>{t('dm.dd.empty_text')}</span>
              </div>
            ) : null}
          </div>
          <aside className="dd-side" aria-label={t('dm.dd.side.title')}>
            {side ? (
              <DashSide
                t={t}
                idx={idx}
                rows={data.rows}
                view={view}
                cur={curItem}
                cpName={cpName}
                slicers={pageSlicers}
                onDash={setFilters}
                onSlicer={setSlicer}
                onClose={() => setSide(false)}
              />
            ) : null}
          </aside>
        </div>
        {dash.pages.length > 1 ? (
          <div className="dd-pgs" role="tablist" aria-label={t('dm.dd.pages')}>
            {dash.pages.map((p, i) => (
              <button
                key={p.id}
                type="button"
                role="tab"
                className={`dd-pg${i === page ? ' on' : ''}`}
                aria-selected={i === page}
                data-ddp={i}
                onClick={() => {
                  if (i === page) return;
                  setPage(i);
                  setSel(null);
                  setCur(null);
                }}
              >
                {p.n}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <Tip tip={tip} />
      <Modal
        open={dialog?.kind === 'full' && !!dialogItem}
        onClose={() => setDialog(null)}
        title={dialogItem ? ddTitle(t, idx, dialogItem) : ''}
        sub={label}
        size="wide"
        noMax
      >
        {dialog?.kind === 'full' && dialogItem ? (
          <div className="dd-root dd-fsb-r" data-dd="" onClick={onClick} onMouseMove={onMove}>
            <div className="dd-fsb" data-dd-full={dialogItem.id}>
              <div className="dd-it dd-fsi" data-it={dialogItem.id}>
                <ItemBody {...bodyProps(dialogItem)} />
              </div>
            </div>
          </div>
        ) : null}
      </Modal>
      <Modal
        open={dialog?.kind === 'table' && !!dialogTable}
        onClose={() => setDialog(null)}
        title={dialogItem ? ddTitle(t, idx, dialogItem) : ''}
        sub={
          dialogTable
            ? dialogTable.rows.length > DD_DIALOG_ROWS
              ? t('dm.dd.tbl_sub_more', { n: dialogTable.rows.length, max: DD_DIALOG_ROWS })
              : t('dm.dd.tbl_sub', { n: dialogTable.rows.length })
            : undefined
        }
        size="wide"
        footer={
          <button type="button" className={buttonClass('ghost')} onClick={() => setDialog(null)}>
            {t('dm.dd.close')}
          </button>
        }
      >
        {dialogTable ? <DataTableView t={t} table={dialogTable} /> : null}
      </Modal>
      <Modal
        open={dialog?.kind === 'rows'}
        onClose={() => setDialog(null)}
        title={t('dm.dd.rows_title')}
        sub={
          dialog?.kind === 'rows' && dialogItem
            ? t('dm.dd.rows_sub', { title: ddTitle(t, idx, dialogItem), n: dialog.n })
            : undefined
        }
        size="wide"
        footer={
          <button type="button" className={buttonClass('ghost')} onClick={() => setDialog(null)}>
            {t('dm.dd.close')}
          </button>
        }
      >
        {dialog?.kind === 'rows' ? <DataTableView t={t} table={dialog.table} /> : null}
      </Modal>
    </div>
  );
}
