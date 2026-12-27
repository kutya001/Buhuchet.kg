import {
  DASH_GRID_COLUMNS,
  DASH_MEASURE_AGGS,
  DASH_NUMBER_KINDS,
  DASH_ROWS_MAX,
  DASH_Y_MAX,
  dashChangeKind,
  dashFirstValue,
  dashNewItem,
  dashValuesMax,
  dashFieldCols,
  dashIsMeasure,
  dashIsTime,
  type Dash,
  type DashAgg,
  type DashIndex,
  type DashItem,
  type DashKind,
  type DashMode,
  type DashPage,
  type DashSlicerStyle,
  type DashSort,
  type DashValue,
} from '@buhuchet/domain';

/*
 * Правка дашборда (доработки 11.12.2026: дашборды в Витрине данных, блок 2 «конструктор» и блок 3 «своё
 * представление»; этап 2; прототип v207 `ddAddKind`, `ddNew`, `ddBind`: перетаскивание, «Поля», страницы).
 * Чистые функции над дашбордом: экран зовёт их и отдаёт итог на сохранение. Сервер проверяет итог той же
 * схемой и `dashProblem` (поля — только столбцы шаблона, элемент — на сетке).
 */

/** Высота строки сетки и зазор, пикселей (прототип `DD_ROWH`, `DD_GAP`). */
export const DD_ROW_PX = 40;
export const DD_GAP_PX = 10;
/** Предел высоты элемента в строках сетки (схема `DashItemBody.h`). */
export const DD_ITEM_ROWS_MAX = DASH_ROWS_MAX;
/** Предел строки сетки (схема `DashItemBody.y`). */
export const DD_Y_MAX = DASH_Y_MAX;

/** Виды элементов в панели «Элементы»: группа и значок (прототип `DD_KINDS`). */
export type DdKindGroup = 'num' | 'cmp' | 'time' | 'share' | 'other' | 'tables' | 'slicers';

export const DD_KIND_LIST: readonly { k: DashKind; group: DdKindGroup; icon: string }[] = [
  { k: 'card', group: 'num', icon: 'gauge' },
  { k: 'multi', group: 'num', icon: 'cards' },
  { k: 'kpi', group: 'num', icon: 'gauge' },
  { k: 'col', group: 'cmp', icon: 'chart' },
  { k: 'bar', group: 'cmp', icon: 'list' },
  { k: 'line', group: 'time', icon: 'chart' },
  { k: 'area', group: 'time', icon: 'chart' },
  { k: 'combo', group: 'time', icon: 'chart' },
  { k: 'pie', group: 'share', icon: 'circle' },
  { k: 'donut', group: 'share', icon: 'circle' },
  { k: 'tree', group: 'share', icon: 'board' },
  { k: 'funnel', group: 'other', icon: 'filter' },
  { k: 'scatter', group: 'other', icon: 'more' },
  { k: 'wf', group: 'other', icon: 'columns' },
  { k: 'table', group: 'tables', icon: 'table' },
  { k: 'matrix', group: 'tables', icon: 'matrix' },
  { k: 'sl', group: 'slicers', icon: 'sliders' },
];

let SEQ = 0;
/** Номер нового элемента или страницы: уникален в дашборде (прототип `ddId`). */
export function ddNewId(prefix = 'i'): string {
  SEQ = (SEQ + 1) % 1_000_000;
  return `${prefix}${Date.now().toString(36)}${SEQ.toString(36)}`;
}

/** Есть ли у элемента выбор «Сортировка» (прототип: всё, кроме чисел, среза, таблицы и матрицы). */
export const ddHasSortWell = (it: DashItem) => !DASH_NUMBER_KINDS.has(it.k);

/** Новый элемент вида `k` в строке `y` с подставленными полями (прототип `ddNew`). */
export const ddNewItem = (idx: DashIndex, k: DashKind, y: number, id = ddNewId()): DashItem =>
  dashNewItem(idx, k, y, id);

function withPage(dash: Dash, page: number, fn: (pg: DashPage) => DashPage): Dash {
  return { ...dash, pages: dash.pages.map((p, i) => (i === page ? fn(p) : p)) };
}

/** Заменить элемент страницы (по номеру элемента). */
export function ddSetItem(dash: Dash, page: number, item: DashItem): Dash {
  return withPage(dash, page, (pg) => ({
    ...pg,
    items: pg.items.map((x) => (x.id === item.id ? item : x)),
  }));
}

/**
 * Нажатие вида в «Элементы» (прототип `ddAddKind`): выбран элемент — он меняет вид на том же месте с теми
 * же заголовком, осью и значениями, где они подходят; не выбран — новый элемент под остальными.
 */
export function ddAddKind(
  dash: Dash,
  page: number,
  cur: string | null,
  idx: DashIndex,
  k: DashKind,
): { dash: Dash; cur: string } {
  const pg = dash.pages[page];
  if (!pg) return { dash, cur: cur ?? '' };
  const old = pg.items.find((x) => x.id === cur);
  if (old) {
    const n = dashChangeKind(idx, old, k);
    return { dash: ddSetItem(dash, page, n), cur: n.id };
  }
  const y = Math.max(0, ...pg.items.map((i) => i.y + i.h));
  const n = ddNewItem(idx, k, y);
  return { dash: withPage(dash, page, (p) => ({ ...p, items: [...p.items, n] })), cur: n.id };
}

/** «Убрать элемент»: и его фильтры «На элементе» (прототип `data-ddx`). */
export function ddRemoveItem(dash: Dash, page: number, id: string): Dash {
  const next = withPage(dash, page, (pg) => ({
    ...pg,
    items: pg.items.filter((x) => x.id !== id),
  }));
  return { ...next, flt: (dash.flt ?? []).filter((f) => f.it !== id) };
}

/** «+ Страница»: новая пустая страница в конце (прототип `data-dda="page"`). */
export function ddAddPage(dash: Dash, name: string): Dash {
  return { ...dash, pages: [...dash.pages, { id: ddNewId('p'), n: name, items: [] }] };
}

/** «Удалить страницу»: с её элементами и фильтрами страницы и её элементов (прототип `data-ddpx`). */
export function ddRemovePage(dash: Dash, page: number): Dash {
  const pg = dash.pages[page];
  if (!pg || dash.pages.length < 2) return dash;
  const items = new Set(pg.items.map((x) => x.id));
  return {
    pages: dash.pages.filter((_, i) => i !== page),
    flt: (dash.flt ?? []).filter((f) => f.pg !== pg.id && !(f.it && items.has(f.it))),
  };
}

/** Место элемента на сетке. */
export interface DdPlace {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Перетаскивание и размер (прототип `drag`): сдвиг указателя в клетках сетки; элемент не выходит за 12
 * колонок, не меньше 2 × 2 клеток, не выше предела схемы.
 */
export function ddPlace(start: DdPlace, dx: number, dy: number, resize: boolean): DdPlace {
  if (resize) {
    return {
      x: start.x,
      y: start.y,
      w: Math.max(2, Math.min(DASH_GRID_COLUMNS - start.x, start.w + dx)),
      h: Math.max(2, Math.min(DD_ITEM_ROWS_MAX, start.h + dy)),
    };
  }
  return {
    x: Math.max(0, Math.min(DASH_GRID_COLUMNS - start.w, start.x + dx)),
    y: Math.max(0, Math.min(DD_Y_MAX, start.y + dy)),
    w: start.w,
    h: start.h,
  };
}

/** Поле с выбором в «Поля»: ось, второй уровень, легенда, поле и вид среза, вид, сортировка, цель. */
export type DdWellKey = 'ax' | 'ax2' | 'lg' | 'f' | 'st' | 'mode' | 'sort' | 'goal';

/** Выбор в «Поля» (прототип `data-dds`): ось — со своим уровнем даты; легенда — одно значение. */
export function ddSetWell(idx: DashIndex, it: DashItem, key: DdWellKey, raw: string): DashItem {
  const n: DashItem = { ...it };
  const value = raw === '' ? null : raw;
  switch (key) {
    case 'goal': {
      const g = raw === '' ? null : Number(raw.replace(',', '.'));
      n.goal = g === null || Number.isFinite(g) ? g : (it.goal ?? null);
      break;
    }
    case 'st':
      n.st = (raw || 'list') as DashSlicerStyle;
      break;
    case 'mode':
      n.mode = raw as DashMode;
      break;
    case 'sort':
      n.sort = raw as DashSort;
      break;
    default:
      n[key] = value;
  }
  if (key === 'ax') {
    if (dashIsTime(idx.col(n.ax))) n.lv = 'm';
    else delete n.lv;
  }
  if (key === 'lg' && n.lg && n.v && n.v.length > 1) n.v = n.v.slice(0, 1);
  return n;
}

/** Заголовок элемента: пусто — название по полям (прототип `data-ddt`). */
export function ddSetTitle(it: DashItem, raw: string): DashItem {
  const ttl = raw.trim().slice(0, 120);
  const n = { ...it };
  if (ttl) n.ttl = ttl;
  else delete n.ttl;
  return n;
}

/** Поле значения (прототип `data-ddvf`): пусто — «Количество строк»; не число — «Количество разных». */
export function ddSetValueField(idx: DashIndex, it: DashItem, at: number, f: string): DashItem {
  const v = [...(it.v ?? [])];
  const old = v[at];
  if (!old) return it;
  let a = old.a;
  const m = dashIsMeasure(idx.col(f));
  if (!f) a = 'count';
  else if (a === 'count') a = m ? 'sum' : 'dcount';
  else if (!m && DASH_MEASURE_AGGS.has(a)) a = 'dcount';
  v[at] = { ...old, f, a };
  return { ...it, v };
}

/**
 * Как считать значение (прототип `data-ddva`): сумма и среднее у текста и даты — «Количество разных» и
 * предупреждение `measureOnly`.
 */
export function ddSetValueAgg(
  idx: DashIndex,
  it: DashItem,
  at: number,
  a: DashAgg,
): { item: DashItem; measureOnly: boolean } {
  const v = [...(it.v ?? [])];
  const old = v[at];
  if (!old) return { item: it, measureOnly: false };
  const bad = !dashIsMeasure(idx.col(old.f)) && DASH_MEASURE_AGGS.has(a);
  v[at] = { ...old, a: bad ? 'dcount' : a };
  return { item: { ...it, v }, measureOnly: bad };
}

/** «+ Значение» (прототип `data-ddva-add`): первое число шаблона суммой или «Количество строк». */
export function ddAddValue(idx: DashIndex, it: DashItem): DashItem {
  if ((it.v ?? []).length >= dashValuesMax(it)) return it;
  return { ...it, v: [...(it.v ?? []), dashFirstValue(dashFieldCols(idx.cols))] };
}

export function ddRemoveValue(it: DashItem, at: number): DashItem {
  const v = (it.v ?? []).filter((_, i) => i !== at);
  const n: DashItem = { ...it, v };
  // «Цвет по правилу» на убранном значении — снять.
  if (n.rule && n.rule.v >= v.length) delete n.rule;
  return n;
}

/** «+ Поле» в «Строки» таблицы (прототип `data-ddr-add`): первое поле, которого ещё нет. */
export function ddAddRow(idx: DashIndex, it: DashItem): DashItem {
  const rows = it.rows ?? [];
  const next = dashFieldCols(idx.cols).find((c) => !rows.includes(c.code));
  return next ? { ...it, rows: [...rows, next.code] } : it;
}

export function ddSetRow(it: DashItem, at: number, f: string): DashItem {
  const rows = [...(it.rows ?? [])];
  rows[at] = f;
  return { ...it, rows };
}

export function ddRemoveRow(it: DashItem, at: number): DashItem {
  return { ...it, rows: (it.rows ?? []).filter((_, i) => i !== at) };
}

/** «Цвет по правилу» таблицы (прототип `data-ddrule`): значение с номером и «больше числа». */
export function ddSetRule(it: DashItem, key: 'v' | 'gt', raw: string): DashItem {
  const n: DashItem = { ...it };
  if (key === 'v') {
    if (raw === '') delete n.rule;
    else n.rule = { v: Number(raw), gt: it.rule?.gt ?? 0 };
    return n;
  }
  const gt = raw === '' ? null : Number(raw.replace(',', '.'));
  if (gt !== null && !Number.isFinite(gt)) return it;
  n.rule = { v: it.rule?.v ?? 0, gt };
  return n;
}

/** Корзина, в которую тащат поле из «Поля шаблона». */
export type DdWell = 'v' | 'rows' | 'ax' | 'ax2' | 'lg' | 'f';

/**
 * Поле из «Поля шаблона» брошено в корзину (прототип `ondrop`): в «Значения» — суммой или «Количество
 * разных», в «Ось» и «Легенда» — только текст и даты (`measure` — отказ с подсказкой).
 */
export function ddDropField(
  idx: DashIndex,
  it: DashItem,
  well: DdWell,
  f: string,
): DashItem | 'measure' {
  const c = idx.col(f);
  if (!c) return it;
  if (well === 'v') {
    const v: DashValue = { f, a: dashIsMeasure(c) ? 'sum' : 'dcount' };
    if (it.lg) return { ...it, v: [v] };
    if ((it.v ?? []).length >= dashValuesMax(it)) return it;
    return { ...it, v: [...(it.v ?? []), v] };
  }
  if (well === 'rows') return { ...it, rows: [...(it.rows ?? []), f] };
  if (dashIsMeasure(c) && well !== 'f') return 'measure';
  return ddSetWell(idx, it, well, f);
}

/** Сравнить два дашборда: правок нет (прототип: `JSON.stringify` до и после). */
export function ddSame(a: Dash, b: Dash): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
