'use client';

import {
  bishkekDate,
  bishkekTime,
  DASH_GRID_COLUMNS,
  DASH_PAGES_MAX,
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
  ConfirmDialog,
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
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../l10n/provider';
import { saveFile } from '../../lists/save-file';
import { CHARTS, Legend, NoData } from './dash-charts';
import type { DashLoaded } from './dash-data';
import { DesignSide } from './dash-design-side';
import {
  DD_GAP_PX,
  DD_ROW_PX,
  ddAddKind,
  ddAddPage,
  ddPlace,
  ddRemoveItem,
  ddRemovePage,
  ddSetItem,
  type DdPlace,
} from './dash-edit';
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
import { dashXlsx, dashXlsxName } from './dash-xlsx';
import './dash.css';

/*
 * Просмотр дашборда (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке, блок 1,
 * пункты 4–10; прототип v207 `ddMount`, `ddDraw`, `ddBind`, `ddItemMenu`, `ddFull`, `ddAsTable`,
 * `ddRowsDlg`): панель «Данные на … · Обновить данные · Фильтры · На весь экран», холст 12 колонок,
 * страницы, панель «Фильтры и срезы». Срезы, фильтры зрителя, нажатия на диаграммы (связь элементов),
 * уровень даты и порядок считаются в браузере по уже загруженным строкам — без нового запроса. На узком
 * месте (меньше 720 px, телефон, блок страницы контрагента) элементы идут в одну колонку, срезы — в
 * панели «Фильтры». Этап 2 (блоки 2 и 3; прототип `ddSide`, `ddWells`, `ddBind`, `ddXls`, `ddPrint`):
 * режим «Изменить» (своё представление сотрудника — «Отмена» и «Готово»; конструктор Админки — всегда):
 * «Элементы», «Поля», перетаскивание и размер элемента, страницы; «В Excel» у элемента, «Печать / PDF».
 */

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Элемент на новое место сетки (перетаскивание и размер). */
function ddMoveItem(dash: Dash, page: number, id: string, p: DdPlace): Dash {
  const it = dash.pages[page]?.items.find((x) => x.id === id);
  return it ? ddSetItem(dash, page, { ...it, ...p }) : dash;
}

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
  /** Кнопка «Изменить» (своё представление сотрудника, только на компьютере). */
  canEdit?: boolean;
  /** Конструктор Админки: всегда в режиме «Изменить», без «Отмена» и «Готово». */
  design?: boolean;
  /** Право «Выгружать в Excel» (у Админки — всегда): пункт «В Excel» в меню элемента. */
  canExport?: boolean;
  /** Дашборд изменился: правка зрителя вне режима «Изменить» или правка конструктора. */
  onChange?: (dash: Dash) => void;
  /** «Готово» режима «Изменить». */
  onDone?: (dash: Dash) => void;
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
  /** У элемента есть «В Excel»: подпись таблицы с первыми строками называет и его. */
  xls: boolean;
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
  xls,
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
        xls={xls}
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
  canEdit = false,
  design = false,
  canExport = false,
  onChange,
  onDone,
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
  // Режим «Изменить» (этап 2): у конструктора Админки — всегда; «Отмена» возвращает снимок до правки.
  const [edit, setEdit] = useState(design);
  const before = useRef<Dash | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [pageDrop, setPageDrop] = useState<number | null>(null);
  const [printing, setPrinting] = useState(false);
  const dashRef = useRef(dash);
  useLayoutEffect(() => {
    dashRef.current = dash;
  });
  const cvRef = useRef<HTMLDivElement>(null);
  // «Обновить данные» нажато: когда обновление кончится — уведомление.
  const toastAfter = useRef(false);
  const wasRefreshing = useRef(refreshing);
  const phone = useMediaQuery(PHONE_QUERY);
  const [hostRef, host] = useBoxSize<HTMLDivElement>();

  const view: DashViewState = { dash, page, slicers, sel, sorts };
  const pg = dashPage(view);
  const items = ddPageItems(view);
  const narrow = !full && !edit && (phone || (host.w > 0 && host.w < NARROW_PX));
  const pageSlicers = pg.items.filter((x) => x.k === 'sl');
  const curItem = pg.items.find((x) => x.id === cur) ?? null;
  const nF = ddFilterCount(view, cpName !== null);
  // Строить дашборд — только на компьютере (прототип `ddCanEdit`: `!isMobile()`).
  const editable = canEdit && !phone;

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
      if (e.key === 'Escape' && !dialog && pageDrop === null) {
        setFull(false);
        onFullChange?.(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.classList.remove('dd-fs-on');
      window.removeEventListener('keydown', onKey);
    };
  }, [full, dialog, pageDrop, onFullChange]);

  // Esc в режиме «Изменить» — снять выбор элемента (прототип: `V.edit && V.cur`).
  useEffect(() => {
    if (!edit || full || !cur) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !dialog && pageDrop === null) setCur(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [edit, full, cur, dialog, pageDrop]);

  useEffect(() => {
    const hide = () => setTip(null);
    window.addEventListener('scroll', hide, true);
    return () => window.removeEventListener('scroll', hide, true);
  }, []);

  // «Печать / PDF»: печать браузера, на листе — только этот дашборд (прототип `ddPrint`).
  useEffect(() => {
    if (!printing) return;
    document.body.classList.add('dd-print');
    const off = () => setPrinting(false);
    window.addEventListener('afterprint', off);
    const timer = window.setTimeout(() => {
      window.print();
      window.setTimeout(off, 500);
    }, 50);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', off);
      document.body.classList.remove('dd-print');
    };
  }, [printing]);

  /**
   * Дашборд изменился: на экране — сразу; наружу — правка зрителя (фильтры, уровень даты) вне режима
   * «Изменить» и любая правка конструктора Админки (прототип `ch()`); своё представление в режиме
   * «Изменить» уходит наружу только по «Готово».
   */
  const change = (d: Dash) => {
    setDash(d);
    if (!edit || design) onChange?.(d);
  };
  const setSlicer = (id: string, v: DashSlicerValue) => {
    const next = { ...slicers, [id]: v };
    setSlicers(next);
    writeSlicers(slicerKey, next);
    setSel(null);
  };
  const setFilters = (d: Dash) => {
    change(d);
    setSel(null);
  };
  const toggleFull = () => {
    const v = !full;
    setFull(v);
    onFullChange?.(v);
  };
  const itemById = (id: string | undefined) => pg.items.find((x) => x.id === id) ?? null;
  const setItem = (it: DashItem) => change(ddSetItem(dash, page, it));

  const startEdit = () => {
    before.current = dash;
    setEdit(true);
    setSide(true);
    setSel(null);
  };
  const cancelEdit = () => {
    const back = before.current ?? dash;
    before.current = null;
    setDash(back);
    setEdit(false);
    setCur(null);
    setPage((p) => Math.min(p, back.pages.length - 1));
  };
  const doneEdit = () => {
    before.current = null;
    setEdit(false);
    setCur(null);
    onDone?.(dash);
  };

  /**
   * Перетаскивание элемента за заголовок и размер за угол (прототип `drag`): сдвиг указателя — в клетках
   * сетки; наружу — одно изменение, когда кнопку отпустили.
   */
  const startDrag = (e: ReactPointerEvent<HTMLElement>, it: DashItem, resize: boolean) => {
    if (!edit || e.button !== 0) return;
    if (!resize && (e.target as Element).closest('button,select,input,a')) return;
    const cv = cvRef.current;
    if (!cv) return;
    e.preventDefault();
    e.stopPropagation();
    const cw = (cv.clientWidth + DD_GAP_PX) / DASH_GRID_COLUMNS;
    const ch = DD_ROW_PX + DD_GAP_PX;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const start: DdPlace = { x: it.x, y: it.y, w: it.w, h: it.h };
    let last = start;
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    setCur(it.id);
    setDragging(it.id);
    const move = (m: PointerEvent) => {
      const p = ddPlace(
        start,
        Math.round((m.clientX - x0) / cw),
        Math.round((m.clientY - y0) / ch),
        resize,
      );
      if (p.x === last.x && p.y === last.y && p.w === last.w && p.h === last.h) return;
      last = p;
      setDash((d) => ddMoveItem(d, page, it.id, p));
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      setDragging(null);
      if (last !== start) change(ddMoveItem(dashRef.current, page, it.id, last));
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };

  // Нажатие: часть диаграммы — связь элементов (повторное — снимает), элемент — выбрать его для
  // «Фильтров», пустое место холста — снять связь (прототип `root.onclick`). В режиме «Изменить» —
  // только выбор элемента для «Поля».
  const onClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const target = e.target as Element;
    if (edit) {
      if (target.closest('.dd-side,.dd-bar,.dd-pgs')) return;
      const el = target.closest<HTMLElement>('.dd-it');
      if (el) {
        if (el.dataset.it !== cur) setCur(el.dataset.it ?? null);
      } else if (target.closest('.dd-cv') && cur) setCur(null);
      return;
    }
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
    if (edit) return;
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
    xls: mode === 'org' || mode === 'admin',
  });

  // «В Excel» — у сотрудника и Админки; по ссылке и на странице контрагента пункта нет (прототип `xl`).
  const excel = mode === 'org' || mode === 'admin';
  const menuItems = (it: DashItem): MenuItem[] => {
    const out: MenuItem[] = [
      { id: 'full', label: t('dm.dd.m.full'), icon: 'maximize' },
      { id: 'table', label: t('dm.dd.m.table'), icon: 'table' },
    ];
    if (excel) {
      out.push(
        canExport
          ? { id: 'xls', label: t('dm.de.xls'), icon: 'download' }
          : {
              id: 'xls',
              label: t('dm.de.xls'),
              icon: 'download',
              disabled: true,
              sub: t('dm.de.xls_no'),
            },
      );
    }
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
  const saveXls = (it: DashItem) => {
    if (!canExport) return;
    const table = ddDataTable(t, idx, view, it, data.rows);
    if (!table) return;
    const title = ddTitle(t, idx, it);
    const bytes = dashXlsx(table, title);
    saveFile(
      new Blob([bytes], { type: XLSX_MIME }),
      dashXlsxName(title, formatDateRu(bishkekDate(new Date()))),
    );
    toast(t('dm.de.xls_done'), { icon: 'download' });
  };
  const onMenu = (it: DashItem, id: string) => {
    if (id === 'full') setDialog({ kind: 'full', id: it.id });
    else if (id === 'table') setDialog({ kind: 'table', id: it.id });
    else if (id === 'xls') saveXls(it);
    else setSorts((old) => ({ ...old, [it.id]: id as DashSort }));
  };

  const dialogItem = dialog ? itemById(dialog.id) : null;
  const dialogTable =
    dialog?.kind === 'table' && dialogItem
      ? ddDataTable(t, idx, view, dialogItem, data.rows)
      : null;
  const dropPage = pageDrop === null ? null : (dash.pages[pageDrop] ?? null);

  const rootClass = [
    'dd-root',
    narrow ? 'dd-nar' : '',
    side || edit ? 'dd-side-on' : '',
    edit ? 'dd-edit' : '',
    full ? 'dd-fs' : '',
    printing ? 'dd-printing' : '',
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
          {edit && !design ? (
            <>
              <button
                type="button"
                className={buttonClass('ghost', 'sm')}
                data-dda="cancel"
                onClick={cancelEdit}
              >
                {t('dm.de.cancel')}
              </button>
              <button
                type="button"
                className={buttonClass('cta', 'sm')}
                data-dda="done"
                onClick={doneEdit}
              >
                <Icon name="check" size="sm" />
                {t('dm.de.done')}
              </button>
            </>
          ) : !edit && editable ? (
            <button
              type="button"
              className={buttonClass('default', 'sm')}
              data-dda="edit"
              title={t('dm.de.edit_title')}
              onClick={startEdit}
            >
              <Icon name="edit" size="sm" />
              {t('dm.de.edit')}
            </button>
          ) : null}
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
          {mode !== 'cp' ? (
            <button
              type="button"
              className={iconButtonClass()}
              data-dda="print"
              title={t('dm.de.print')}
              aria-label={t('dm.de.print_aria')}
              onClick={() => setPrinting(true)}
            >
              <Icon name="download" />
            </button>
          ) : null}
        </div>
        {data.more ? (
          <Note tone="warn" icon="alert">
            {t('dm.dd.more', { max: formatSom(data.max * 100, 'auto') })}
          </Note>
        ) : null}
        <div className="dd-main">
          <div
            ref={cvRef}
            className="dd-cv"
            style={{ '--rows': ddCanvasRows(items) } as CSSProperties}
          >
            {items.map((it) => {
              const title = ddTitle(t, idx, it);
              const axis = idx.col(it.ax);
              return (
                <div
                  key={it.id}
                  className={`dd-it${it.k === 'sl' ? ' dd-isl' : ''}${cur === it.id ? ' cur' : ''}${dragging === it.id ? ' drag' : ''}`}
                  data-it={it.id}
                  data-dd-kind={it.k}
                  style={{ '--x': it.x, '--y': it.y, '--w': it.w, '--h': it.h } as CSSProperties}
                >
                  <div
                    className="dd-ih"
                    title={edit ? t('dm.de.move') : undefined}
                    data-ddmove={edit ? '' : undefined}
                    onPointerDown={edit ? (e) => startDrag(e, it, false) : undefined}
                  >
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
                          change(ddSetItem(dash, page, { ...it, lv }));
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
                    {edit ? (
                      <button
                        type="button"
                        className={iconButtonClass('sm')}
                        aria-label={t('dm.de.remove')}
                        title={t('dm.de.remove')}
                        data-ddx={it.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (cur === it.id) setCur(null);
                          change(ddRemoveItem(dash, page, it.id));
                        }}
                      >
                        <Icon name="trash" size="sm" />
                      </button>
                    ) : null}
                  </div>
                  <ItemBody {...bodyProps(it)} />
                  {edit ? (
                    <span
                      className="dd-rs"
                      data-ddrs=""
                      title={t('dm.de.resize')}
                      onPointerDown={(e) => startDrag(e, it, true)}
                    />
                  ) : null}
                </div>
              );
            })}
            {!items.length ? (
              <div className="dd-empty">
                <Icon name="chart" size="lg" />
                <b>{t('dm.dd.empty_title')}</b>
                <span>{t(edit ? 'dm.de.empty' : 'dm.dd.empty_text')}</span>
              </div>
            ) : null}
          </div>
          <aside className="dd-side" aria-label={t(edit ? 'dm.de.side' : 'dm.dd.side.title')}>
            {edit ? (
              <DesignSide
                t={t}
                idx={idx}
                cur={curItem}
                onKind={(k) => {
                  const r = ddAddKind(dash, page, cur, idx, k);
                  setCur(r.cur);
                  change(r.dash);
                }}
                onItem={setItem}
                onWarn={(text) => toast(text, { icon: 'alert' })}
              />
            ) : null}
            {side || edit ? (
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
        {dash.pages.length > 1 || edit ? (
          <div className="dd-pgs" role="tablist" aria-label={t('dm.dd.pages')}>
            {dash.pages.map((p, i) => (
              <button
                key={p.id}
                type="button"
                role="tab"
                className={`dd-pg${i === page ? ' on' : ''}`}
                aria-selected={i === page}
                data-ddp={i}
                onClick={(e) => {
                  if ((e.target as Element).closest('[data-ddpx]')) return;
                  if (i === page) return;
                  setPage(i);
                  setSel(null);
                  setCur(null);
                }}
              >
                {p.n}
                {edit && dash.pages.length > 1 && i === page ? (
                  <span
                    className="dd-px"
                    role="button"
                    tabIndex={0}
                    data-ddpx={i}
                    title={t('dm.de.page_del')}
                    aria-label={t('dm.de.page_del')}
                    onClick={() => setPageDrop(i)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setPageDrop(i);
                      }
                    }}
                  >
                    <Icon name="x" size="sm" />
                  </span>
                ) : null}
              </button>
            ))}
            {edit ? (
              <button
                type="button"
                className="dd-pg dd-pga"
                data-dda="page"
                disabled={dash.pages.length >= DASH_PAGES_MAX}
                onClick={() => {
                  change(ddAddPage(dash, t('dm.de.page_name', { n: dash.pages.length + 1 })));
                  setPage(dash.pages.length);
                  setCur(null);
                  setSel(null);
                }}
              >
                <Icon name="plus" size="sm" />
                {t('dm.de.page_add')}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      <Tip tip={tip} />
      <ConfirmDialog
        open={dropPage !== null}
        onClose={() => setPageDrop(null)}
        title={t('dm.de.page_del_title')}
        text={
          dropPage ? t('dm.de.page_del_text', { name: dropPage.n, n: dropPage.items.length }) : ''
        }
        ok={t('dm.de.page_del_ok')}
        danger
        onConfirm={() => {
          if (pageDrop === null) return;
          change(ddRemovePage(dash, pageDrop));
          setPage(0);
          setCur(null);
          setSel(null);
        }}
      />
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
          <>
            <button type="button" className={buttonClass('ghost')} onClick={() => setDialog(null)}>
              {t('dm.dd.close')}
            </button>
            {excel && canExport && dialogItem ? (
              <button
                type="button"
                className={buttonClass('default')}
                data-dd-tx=""
                onClick={() => saveXls(dialogItem)}
              >
                <Icon name="download" size="sm" />
                {t('dm.de.xls')}
              </button>
            ) : null}
          </>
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
