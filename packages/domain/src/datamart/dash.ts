import type { DmCellType, DmValue } from './output';

/*
 * Дашборд шаблона «Витрины данных» (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке,
 * блоки 1–4; прототип v207 `modules/vitrina-dash.js`). Здесь — модель дашборда и расчёт элементов по уже
 * загруженным строкам: срезы, фильтры, связь элементов и группировка считаются в браузере без нового
 * запроса к базе (блок 1, пункт 3), сервер по тем же правилам знает, какие столбцы дашборду нужны.
 *
 * Строки — как в ответе «Вывода»: массив значений по порядку столбцов шаблона, деньги — тыйыны.
 */

/** Виды элементов (прототип `DD_KINDS`): 16 видов диаграмм, карточек и таблиц и срез `sl`. */
export const DASH_KINDS = [
  'card',
  'multi',
  'kpi',
  'col',
  'bar',
  'line',
  'area',
  'combo',
  'pie',
  'donut',
  'tree',
  'funnel',
  'scatter',
  'wf',
  'table',
  'matrix',
  'sl',
] as const;
export type DashKind = (typeof DASH_KINDS)[number];

/** Как считается значение (прототип `DD_AGG`; блок 2, пункт 3). */
export const DASH_AGGS = ['sum', 'count', 'dcount', 'avg', 'min', 'max', 'share'] as const;
export type DashAgg = (typeof DASH_AGGS)[number];

/** Вид среза (прототип `DD_SL`). */
export const DASH_SLICER_STYLES = ['list', 'drop', 'tiles', 'date', 'num', 'search'] as const;
export type DashSlicerStyle = (typeof DASH_SLICER_STYLES)[number];

/** Уровень даты на оси: год, квартал, месяц, день (прототип `DD_LV`). */
export const DASH_LEVELS = ['y', 'q', 'm', 'd'] as const;
export type DashLevel = (typeof DASH_LEVELS)[number];

/** Ряды: обычные, с накоплением, 100 % (прототип `DD_MODE`). */
export const DASH_MODES = ['', 'stack', 'pct'] as const;
export type DashMode = (typeof DASH_MODES)[number];

/** Порядок категорий: по умолчанию, по названию, по значению вверх и вниз. */
export const DASH_SORTS = ['', 'n', 'va', 'vd'] as const;
export type DashSort = (typeof DASH_SORTS)[number];

/** Условие фильтра (прототип `DD_OP`): равно (список), с, по, больше, меньше, «Первые N». */
export const DASH_FILTER_OPS = ['in', 'ge', 'le', 'gt', 'lt', 'top'] as const;
export type DashFilterOp = (typeof DASH_FILTER_OPS)[number];

/** Где действует фильтр: весь дашборд, страница, элемент. */
export const DASH_FILTER_LEVELS = ['d', 'p', 'i'] as const;
export type DashFilterLevel = (typeof DASH_FILTER_LEVELS)[number];

/** Сетка холста: 12 колонок; пределы — защита сервера от раздутого дашборда (по рекомендации). */
export const DASH_GRID_COLUMNS = 12;
export const DASH_PAGES_MAX = 10;
export const DASH_ITEMS_MAX = 60;
export const DASH_FILTERS_MAX = 60;
/** Предел записи дашборда целиком (JSON), знаков. */
export const DASH_JSON_MAX = 200_000;

/** Значение элемента: поле и как считать; `n` — своё название ряда. */
export interface DashValue {
  f: string;
  a: DashAgg;
  n?: string;
}

/** Подсветка ячейки таблицы: значение с номером `v` больше `gt` — красным. */
export interface DashRule {
  v: number;
  gt: number | null;
}

/** Элемент на странице: вид, место на сетке и поля по корзинам (прототип `ddNew`, `ddWells`). */
export interface DashItem {
  id: string;
  k: DashKind;
  x: number;
  y: number;
  w: number;
  h: number;
  ttl?: string;
  /** «Значения». */
  v?: DashValue[];
  /** «Ось» (у матрицы — строки). */
  ax?: string | null;
  /** Второй уровень строк матрицы. */
  ax2?: string | null;
  /** «Легенда» (у матрицы — столбцы). */
  lg?: string | null;
  /** Уровень даты на оси. */
  lv?: DashLevel;
  /** «Строки» таблицы. */
  rows?: string[];
  /** Поле среза. */
  f?: string | null;
  /** Вид среза. */
  st?: DashSlicerStyle;
  sort?: DashSort;
  /** Порядок строк таблицы: `v0`, `v1`… или `d0`, `d1`…. */
  tsort?: string;
  mode?: DashMode;
  rule?: DashRule;
  /** Цель индикатора (KPI); пусто — второе значение. */
  goal?: number | null;
}

export interface DashPage {
  id: string;
  n: string;
  items: DashItem[];
}

/** Фильтр панели «Фильтры»: уровень, поле, условие, значение (у «Первые N» поле не нужно). */
export interface DashFilter {
  id?: string;
  lv: DashFilterLevel;
  pg?: string;
  it?: string;
  f: string | null;
  op: DashFilterOp;
  v: string | number | string[] | null;
  hidden?: boolean;
}

export interface Dash {
  pages: DashPage[];
  flt: DashFilter[];
}

/** Столбец данных дашборда: код, название, тип (как у шаблона). */
export interface DashCol {
  code: string;
  name: string;
  type: DmCellType;
}

export type DashRow = readonly DmValue[];

/** Значение среза: отмеченные значения, диапазон дат или чисел, поиск по тексту. */
export interface DashSlicerValue {
  in?: string[];
  from?: string;
  to?: string;
  min?: number | string | null;
  max?: number | string | null;
  q?: string;
}

/** Нажатие на элемент: какой элемент, по какому полю и значению (связь элементов, блок 1, пункт 8). */
export interface DashSelection {
  it: string;
  f: string;
  lv: DashLevel | null;
  k: string;
}

/** Состояние просмотра: дашборд, страница, срезы, нажатие, порядок, выбранный в меню элемента. */
export interface DashView {
  dash: Dash;
  page: number;
  slicers: Readonly<Record<string, DashSlicerValue | undefined>>;
  sel: DashSelection | null;
  sorts: Readonly<Record<string, DashSort | undefined>>;
}

/** Пустой дашборд: одна страница без элементов (прототип `ddEmpty`). */
export function dashEmpty(pageName: string): Dash {
  return { pages: [{ id: 'p1', n: pageName, items: [] }], flt: [] };
}

/** Есть ли что показать: хотя бы одна страница (прототип `ddHas`). */
export function dashHas(dash: Dash | null | undefined): dash is Dash {
  return !!dash && Array.isArray(dash.pages) && dash.pages.length > 0;
}

/** Поля для элементов: все столбцы, кроме служебного «Контрагент» (прототип `ddF`). */
export function dashFieldCols(cols: readonly DashCol[]): DashCol[] {
  return cols.filter((c) => c.type !== 'cp');
}

/** Число или деньги — то, что можно сложить (прототип `ddIsM`). */
export const dashIsMeasure = (c: DashCol | null | undefined) =>
  !!c && (c.type === 'num' || c.type === 'money');

/** Дата, дата и время, месяц (прототип `ddIsT`). */
export const dashIsTime = (c: DashCol | null | undefined) =>
  !!c && (c.type === 'date' || c.type === 'datetime' || c.type === 'month');

/** Столбцы по коду и их место в строке. */
export class DashIndex {
  private readonly byCode = new Map<string, { col: DashCol; i: number }>();
  constructor(readonly cols: readonly DashCol[]) {
    cols.forEach((col, i) => this.byCode.set(col.code, { col, i }));
  }
  col(code: string | null | undefined): DashCol | null {
    return code ? (this.byCode.get(code)?.col ?? null) : null;
  }
  value(row: DashRow, code: string): DmValue {
    const at = this.byCode.get(code);
    return at ? (row[at.i] ?? null) : null;
  }
}

/** Ключ «да» и «нет» у столбца-галочки; подпись даёт словарь. */
export const DASH_KEY_TRUE = 'true';
export const DASH_KEY_FALSE = 'false';

/**
 * Ключ значения для группировки и срезов (прототип `ddKey`): пусто — `''`; галочка — `true`/`false`;
 * дата — по уровню: год `2026`, квартал `2026-К4`, месяц `2026-12`, день `2026-12-11`; у столбца-месяца
 * всегда месяц; остальное — строкой.
 */
export function dashKey(v: DmValue, col: DashCol, lv?: DashLevel | null): string {
  if (v === null || v === '') return '';
  if (col.type === 'bool') return v ? DASH_KEY_TRUE : DASH_KEY_FALSE;
  if (dashIsTime(col)) {
    const s = String(v);
    const y = s.slice(0, 4);
    const m = Number(s.slice(5, 7));
    const level = lv ?? 'm';
    if (level === 'y') return y;
    if (level === 'q') return `${y}-К${Math.ceil(m / 3)}`;
    if (level === 'm' || col.type === 'month') return s.slice(0, 7);
    return s.slice(0, 10);
  }
  return String(v);
}

const asNumber = (v: unknown) => (v === null || v === undefined || v === '' ? NaN : Number(v));

/** Строка проходит фильтр (прототип `ddPass`); фильтр без известного поля пропускает всё. */
export function dashFilterPass(idx: DashIndex, row: DashRow, f: DashFilter): boolean {
  const c = idx.col(f.f);
  if (!c) return true;
  const v = idx.value(row, c.code);
  switch (f.op) {
    case 'in':
      return Array.isArray(f.v) && f.v.includes(dashKey(v, c, dashIsTime(c) ? 'd' : null));
    case 'ge':
      return v !== null && String(v).slice(0, 10) >= String(f.v);
    case 'le':
      return v !== null && String(v).slice(0, 10) <= String(f.v);
    case 'gt':
      return Number(v) > Number(f.v);
    case 'lt':
      return Number(v) < Number(f.v);
    default:
      return true;
  }
}

/** Строка проходит срез (прототип `ddSlPass`): галочки — по дню, диапазоны и поиск без регистра. */
export function dashSlicerPass(
  idx: DashIndex,
  row: DashRow,
  slicer: DashItem,
  value: DashSlicerValue | undefined,
): boolean {
  const c = idx.col(slicer.f);
  if (!c || !value) return true;
  const x = idx.value(row, c.code);
  if (value.in && value.in.length) return value.in.includes(dashKey(x, c, 'd'));
  if (value.from && !(x !== null && String(x).slice(0, 10) >= value.from)) return false;
  if (value.to && !(x !== null && String(x).slice(0, 10) <= value.to)) return false;
  if (value.min !== null && value.min !== undefined && value.min !== '') {
    if (!(asNumber(x) >= Number(value.min))) return false;
  }
  if (value.max !== null && value.max !== undefined && value.max !== '') {
    if (!(asNumber(x) <= Number(value.max))) return false;
  }
  if (
    value.q &&
    !String(x ?? '')
      .toLowerCase()
      .includes(value.q.toLowerCase())
  )
    return false;
  return true;
}

/** Открытая страница (прототип `ddPg`): номер за пределами — последняя. */
export function dashPage(view: DashView): DashPage {
  const pages = view.dash.pages;
  return pages[Math.min(view.page, pages.length - 1)]!;
}

/** Срез задан: есть отмеченные значения, диапазон или текст поиска. */
export function dashSlicerSet(value: DashSlicerValue | undefined): boolean {
  if (!value) return false;
  return Object.values(value).some((y) =>
    Array.isArray(y) ? y.length > 0 : y !== null && y !== undefined && y !== '',
  );
}

/**
 * Строки элемента (прототип `ddRows`): фильтры дашборда, страницы и элемента («Первые N» — не здесь) →
 * срезы страницы, кроме самого элемента → нажатие на другой элемент (`noSel` — без нажатия).
 */
export function dashItemRows(
  idx: DashIndex,
  rows: readonly DashRow[],
  view: DashView,
  item: DashItem,
  noSel = false,
): readonly DashRow[] {
  const pg = dashPage(view);
  let rs = rows;
  const fl = (view.dash.flt ?? []).filter(
    (f) =>
      f.op !== 'top' &&
      (f.lv === 'd' || (f.lv === 'p' && f.pg === pg.id) || (f.lv === 'i' && f.it === item.id)),
  );
  if (fl.length) rs = rs.filter((r) => fl.every((f) => dashFilterPass(idx, r, f)));
  for (const s of pg.items) {
    const value = view.slicers[s.id];
    if (s.k === 'sl' && s.id !== item.id && value) {
      rs = rs.filter((r) => dashSlicerPass(idx, r, s, value));
    }
  }
  const sel = view.sel;
  if (!noSel && sel && sel.it !== item.id) {
    const c = idx.col(sel.f);
    if (c) rs = rs.filter((r) => dashKey(idx.value(r, c.code), c, sel.lv) === sel.k);
  }
  return rs;
}

/** «Первые N» элемента (фильтр уровня элемента), 0 — без предела (прототип `ddTop`). */
export function dashTop(view: DashView, item: DashItem): number {
  const f = (view.dash.flt ?? []).find((x) => x.op === 'top' && x.lv === 'i' && x.it === item.id);
  return f ? Number(f.v) || 0 : 0;
}

/**
 * Значение по строкам (прототип `ddA`): количество строк, количество разных непустых, а сумма, среднее,
 * минимум и максимум — по числам; нет чисел — 0. «Доля» считается суммой, проценты — в `dashGroup`.
 */
export function dashAgg(idx: DashIndex, rows: readonly DashRow[], x: DashValue): number {
  if (x.a === 'count') return rows.length;
  const vs = rows.map((r) => idx.value(r, x.f)).filter((v) => v !== null && v !== '');
  if (x.a === 'dcount') return new Set(vs).size;
  const n = vs.map(Number).filter((v) => !Number.isNaN(v));
  if (!n.length) return 0;
  if (x.a === 'avg') return n.reduce((a, b) => a + b, 0) / n.length;
  if (x.a === 'min') return Math.min(...n);
  if (x.a === 'max') return Math.max(...n);
  return n.reduce((a, b) => a + b, 0);
}

/** Значения элемента с известным полем; «Количество» поля не требует (прототип `ddVs`). */
export function dashValues(idx: DashIndex, item: DashItem): DashValue[] {
  return (item.v ?? []).filter((x) => x.a === 'count' || !!idx.col(x.f));
}

/** Тип значения для показа: доля — проценты, количество — число, иначе — как у поля (прототип `ddTy`). */
export function dashValueType(idx: DashIndex, x: DashValue): 'pct' | 'n' | 'money' {
  if (x.a === 'share') return 'pct';
  if (x.a === 'count' || x.a === 'dcount') return 'n';
  return idx.col(x.f)?.type === 'money' ? 'money' : 'n';
}

/** Ряд элемента: номер цвета, значение, что показать и значения по категориям. */
export interface DashSeries {
  /** Ключ легенды; у рядов-значений — null. */
  key: string | null;
  ci: number;
  x: DashValue;
  ty: 'pct' | 'n' | 'money';
  vals: number[];
}

export interface DashGroup {
  /** Ключи категорий оси по порядку показа. */
  ks: string[];
  axis: DashCol | null;
  lv: DashLevel | null;
  ser: DashSeries[];
  tot: number[];
}

/** Виды без рядов по легенде (прототип: таблица, матрица, точечная, индикатор, числа). */
const NO_LEGEND: ReadonlySet<DashKind> = new Set([
  'table',
  'matrix',
  'scatter',
  'kpi',
  'multi',
  'card',
]);
/** Рядов легенды не больше восьми — по числу цветов палитры. */
export const DASH_LEGEND_MAX = 8;

/**
 * Данные элемента (прототип `ddGroup`): категории оси, ряды — значения или значения легенды; цвет ряда
 * легенды — по порядку во всех строках `allRows` (срез и нажатие его не меняют); «Доля» — проценты от
 * суммы ряда; порядок — по оси времени, по названию, по значению; «Первые N» оставляет N больших.
 */
export function dashGroup(
  idx: DashIndex,
  view: DashView,
  item: DashItem,
  rows: readonly DashRow[],
  allRows: readonly DashRow[],
): DashGroup {
  const ca = idx.col(item.ax);
  const lv = ca && dashIsTime(ca) ? (item.lv ?? 'm') : null;
  const cl = idx.col(item.lg);
  const vs = dashValues(idx, item);
  const by = new Map<string, DashRow[]>();
  for (const r of rows) {
    const k = ca ? dashKey(idx.value(r, ca.code), ca, lv) : '';
    let g = by.get(k);
    if (!g) by.set(k, (g = []));
    g.push(r);
  }
  const keys = [...by.keys()];
  let ser: DashSeries[];
  if (cl && vs.length && !NO_LEGEND.has(item.k)) {
    const x = vs[0]!;
    const tot = new Map<string, number>();
    for (const r of allRows) {
      const k = dashKey(idx.value(r, cl.code), cl);
      tot.set(k, (tot.get(k) ?? 0) + (x.a === 'count' ? 1 : Number(idx.value(r, x.f)) || 0));
    }
    const lk = [...tot.keys()].sort((a, b) => tot.get(b)! - tot.get(a)!).slice(0, DASH_LEGEND_MAX);
    ser = lk
      .map((l, ci) => ({
        key: l,
        ci,
        x,
        ty: dashValueType(idx, x),
        vals: keys.map((k) =>
          dashAgg(
            idx,
            by.get(k)!.filter((r) => dashKey(idx.value(r, cl.code), cl) === l),
            x,
          ),
        ),
      }))
      .filter((s) => s.vals.some((v) => v));
  } else {
    ser = vs.map((x, ci) => ({
      key: null,
      ci,
      x,
      ty: dashValueType(idx, x),
      vals: keys.map((k) => dashAgg(idx, by.get(k)!, x)),
    }));
  }
  for (const s of ser) {
    if (s.x.a === 'share') {
      const sm = s.vals.reduce((a, b) => a + b, 0) || 1;
      s.vals = s.vals.map((v) => (v / sm) * 100);
    }
  }
  const tot = keys.map((_, i) => ser.reduce((a, s) => a + (s.vals[i] || 0), 0));
  let ix = keys.map((_, i) => i);
  const so = view.sorts[item.id] || item.sort || '';
  if (ca && dashIsTime(ca) && !so) ix.sort((a, b) => cmp(keys[a]!, keys[b]!));
  else if (so === 'n') ix.sort((a, b) => keys[a]!.localeCompare(keys[b]!, 'ru'));
  else if (so === 'va') ix.sort((a, b) => tot[a]! - tot[b]!);
  else ix.sort((a, b) => tot[b]! - tot[a]!);
  const top = dashTop(view, item);
  if (top && ix.length > top) {
    const keep = new Set(
      ix
        .slice()
        .sort((a, b) => tot[b]! - tot[a]!)
        .slice(0, top),
    );
    ix = ix.filter((i) => keep.has(i));
  }
  for (const s of ser) s.vals = ix.map((i) => s.vals[i]!);
  return { ks: ix.map((i) => keys[i]!), axis: ca, lv, ser, tot: ix.map((i) => tot[i]!) };
}

/** Порядок ключей дат как в прототипе (`localeCompare` без языка — по знакам). */
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Шаг шкалы: 1, 2, 5 или 10 на порядок (прототип `ddNice`). */
export function dashNice(x: number): number {
  if (x <= 0) return 1;
  const e = 10 ** Math.floor(Math.log10(x));
  const f = x / e;
  const st = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * e;
  return x >= 1 && st < 1 ? 1 : st;
}

/** Шкала от `lo` до `hi`: около четырёх делений (прототип `ddAxis`). */
export function dashAxis(lo: number, hi: number): { lo: number; top: number; t: number[] } {
  const h = hi === lo ? lo + 1 : hi;
  const st = dashNice((h - lo) / 4);
  const top = Math.ceil(h / st) * st;
  const bot = Math.floor(lo / st) * st;
  const t: number[] = [];
  for (let v = bot; v <= top + st / 2; v += st) t.push(Math.round(v * 1e6) / 1e6);
  return { lo: bot, top, t };
}

/**
 * Поля, которые дашборд показывает: оси, легенда, строки таблицы, срезы, значения, фильтры. По ссылке
 * браузер получает только эти столбцы (блок 8, пункт 6).
 */
export function dashUsedFields(dash: Dash): Set<string> {
  const items = dash.pages.flatMap((pg) => pg.items);
  const filters = (dash.flt ?? []).flatMap((f) => (f.f ? [f.f] : []));
  return new Set([...items.flatMap(dashItemFields), ...filters]);
}

/** Поля одного элемента: ось, легенда, строки таблицы, срез, значения. */
export function dashItemFields(it: DashItem): string[] {
  const values = (it.v ?? []).filter((x) => x.a !== 'count').map((x) => x.f);
  return [it.ax, it.ax2, it.lg, it.f, ...(it.rows ?? []), ...values].filter(
    (f): f is string => !!f,
  );
}

/** Число элементов дашборда на всех страницах. */
export function dashItemCount(dash: Dash): number {
  return dash.pages.reduce((n, pg) => n + pg.items.length, 0);
}

export type DashProblem =
  | 'empty'
  | 'too_many_pages'
  | 'too_many_items'
  | 'too_many_filters'
  | 'unknown_field'
  | 'duplicate_id'
  | 'bad_place';

/**
 * Что не так с дашбордом для сохранения (своё представление) или публикации: поле не из столбцов шаблона,
 * повтор номера элемента, элемент вне сетки, пределы. Пустой дашборд не публикуется (блок 2, пункт 4:
 * «Добавьте хотя бы один элемент») — `forPublish`.
 */
export function dashProblem(
  dash: Dash,
  cols: readonly DashCol[],
  forPublish = false,
): DashProblem | null {
  if (dash.pages.length > DASH_PAGES_MAX) return 'too_many_pages';
  const count = dashItemCount(dash);
  if (count > DASH_ITEMS_MAX) return 'too_many_items';
  if ((dash.flt ?? []).length > DASH_FILTERS_MAX) return 'too_many_filters';
  if (forPublish && count === 0) return 'empty';
  const known = new Set(dashFieldCols(cols).map((c) => c.code));
  for (const f of dashUsedFields(dash)) if (!known.has(f)) return 'unknown_field';
  const ids = new Set<string>();
  for (const pg of dash.pages) {
    if (ids.has(pg.id)) return 'duplicate_id';
    ids.add(pg.id);
    for (const it of pg.items) {
      if (ids.has(it.id)) return 'duplicate_id';
      ids.add(it.id);
      if (it.x < 0 || it.w < 1 || it.x + it.w > DASH_GRID_COLUMNS || it.y < 0 || it.h < 1) {
        return 'bad_place';
      }
    }
  }
  return null;
}
