import {
  DASH_KEY_FALSE,
  DASH_KEY_TRUE,
  dashAgg,
  dashFieldCols,
  dashGroup,
  dashIsMeasure,
  dashIsTime,
  dashItemRows,
  dashKey,
  dashPage,
  dashSlicerSet,
  dashTop,
  dashValues,
  dashValueType,
  formatDateRu,
  formatSom,
  monthLabel,
  type Dash,
  type DashCol,
  type DashFilter,
  type DashFilterOp,
  type DashGroup,
  type DashIndex,
  type DashItem,
  type DashKind,
  type DashLevel,
  type DashRow,
  type DashValue,
  type DashView,
  type Translate,
} from '@buhuchet/domain';
import type { MenuItem } from '@buhuchet/ui';

/*
 * Подписи, числа и таблицы дашборда для экрана (доработки 11.12.2026: дашборды в Витрине данных и просмотр
 * по ссылке, блок 1, пункты 4–10; прототип v207 `modules/vitrina-dash.js`: `ddLbl`, `ddFmt`, `ddVn`,
 * `ddTitle`, `ddGroup`, `ddTable`, `ddMatrix`, `ddData`, `ddFltTxt`, `ddFltForm`). Считает домен
 * (`@buhuchet/domain` `dash.ts`): срезы, фильтры, связь элементов, группировка; здесь — то, что видно.
 * Деньги в строках — тыйыны (как в ответе «Вывода»): на экране — сомы, введённое в срез и фильтр
 * человеком (сомы) переводится в тыйыны.
 */

/** Как показывать значение: доля в процентах, число, деньги (тыйыны). */
export type DdType = 'pct' | 'n' | 'money';

/** Где открыт дашборд: «Вывод» сотрудника, страница по ссылке, блок страницы контрагента. */
export type DdMode = 'org' | 'admin' | 'link' | 'cp';

/** Строк таблицы и матрицы на холсте (прототип `DD_TBL`). */
export const DD_TABLE_ROWS = 200;
/** Строк в окнах «Показать как таблицу» и «Из чего сложилась цифра». */
export const DD_DIALOG_ROWS = 500;
/** Значений среза-списка (прототип `ks.slice(0, 300)`) и плиток (40). */
export const DD_SLICER_LIST = 300;
export const DD_SLICER_TILES = 40;
/** Столбцов матрицы (прототип `slice(0, 24)`). */
export const DD_MATRIX_COLS = 24;
/** Разделитель ключей строки таблицы (прототип `'\u0001'`). */
export const DD_SEP = '\u0001';
/** Виды-числа: без оси, сумма по всем строкам. */
export const DD_NUMBER_KINDS: ReadonlySet<DashKind> = new Set(['card', 'multi', 'kpi']);
/** Виды с легендой рядов (прототип `ddLegend`). */
export const DD_LEGEND_KINDS: ReadonlySet<DashKind> = new Set([
  'col',
  'bar',
  'line',
  'area',
  'combo',
]);

/** Столбцы ответа данных — столбцы дашборда. */
export function dashColsOf(
  columns: readonly { code: string; name: string; type: DashCol['type'] }[],
): DashCol[] {
  return columns.map((c) => ({ code: c.code, name: c.name, type: c.type }));
}

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/**
 * Подпись ключа (прототип `ddLbl`): пусто — «(пусто)», галочка — «Да» / «Нет», деньги — сомы; дата по
 * уровню: год, «4 кв. 2026», месяц «Декабрь 2026» (коротко — «дек 26»), день «11.12.2026» (коротко «11.12»).
 */
export function ddLabel(
  t: Translate,
  k: string,
  col: DashCol | null,
  lv?: DashLevel | null,
  short = false,
): string {
  if (k === '') return t('dm.dd.blank');
  if (!col) return k;
  if (col.type === 'bool') {
    return k === DASH_KEY_TRUE ? t('dm.dd.yes') : k === DASH_KEY_FALSE ? t('dm.dd.no') : k;
  }
  if (col.type === 'money') {
    const n = Number(k);
    return Number.isFinite(n) ? formatSom(Math.round(n), 'auto') : k;
  }
  if (!dashIsTime(col)) return k;
  const level = lv ?? 'm';
  if (level === 'y') return k;
  if (level === 'q') return t('dm.dd.quarter', { q: k.slice(6), y: k.slice(0, 4) });
  if (k.length === 7) {
    const name = monthLabel(k).split(' ')[0]!;
    return short ? `${name.slice(0, 3)} ${k.slice(2, 4)}` : `${cap(name)} ${k.slice(0, 4)}`;
  }
  return short ? `${k.slice(8, 10)}.${k.slice(5, 7)}` : formatDateRu(k.slice(0, 10));
}

/** Число с запятой: «12,5». */
const comma = (v: number) => String(v).replace('.', ',');

/**
 * Значение для показа (прототип `ddFmt`): доля — «12,5 %», коротко (ось, середина кольца) — «1,2 млн»,
 * «35 тыс»; иначе с разрядами, дробная часть — только если есть. Деньги — тыйыны, показываются сомы.
 */
export function ddFormat(
  t: Translate,
  v: number | null | undefined,
  ty: DdType,
  short = false,
): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  if (ty === 'pct') return `${comma(Math.round(v * 10) / 10)} %`;
  const x = ty === 'money' ? v / 100 : v;
  if (short) {
    const a = Math.abs(x);
    if (a >= 1e6) return t('dm.dd.mln', { v: comma(Math.round(x / 1e5) / 10) });
    if (a >= 1e4) return t('dm.dd.thousand', { v: String(Math.round(x / 1e3)) });
  }
  return formatSom(Math.round(x * 100), 'auto');
}

/** Название значения (прототип `ddVn`): своё, «Количество строк», «Сумма к оплате», «Среднее: сумма». */
export function ddValueName(t: Translate, idx: DashIndex, x: DashValue): string {
  if (x.n) return x.n;
  const label = idx.col(x.f)?.name ?? '';
  if (x.a === 'count') return t('dm.dd.v.count');
  if (x.a === 'sum') return label;
  if (x.a === 'share') return t('dm.dd.v.share', { name: label });
  return t('dm.dd.v.agg', { agg: t(`dm.dd.agg.${x.a}`), name: label.toLowerCase() });
}

/** Заголовок элемента (прототип `ddTitle`): свой; срез — поле; таблица — вид; «Сумма по контрагентам». */
export function ddTitle(t: Translate, idx: DashIndex, it: DashItem): string {
  if (it.ttl) return it.ttl;
  if (it.k === 'sl') return idx.col(it.f)?.name ?? t('dm.dd.kind.sl');
  if (it.k === 'table' || it.k === 'matrix') return t(`dm.dd.kind.${it.k}`);
  const vs = dashValues(idx, it);
  const v = vs[0] ? ddValueName(t, idx, vs[0]) : t(`dm.dd.kind.${it.k}`);
  const c = idx.col(it.ax);
  return c ? t('dm.dd.title', { value: v, axis: c.name.toLowerCase() }) : v;
}

/** Ряд для экрана: что считает домен, его название и подписи категорий. */
export interface DdSeries {
  key: string | null;
  ci: number;
  name: string;
  ty: DdType;
  vals: number[];
}

export interface DdGroup {
  ks: string[];
  axis: DashCol | null;
  lv: DashLevel | null;
  ser: DdSeries[];
  tot: number[];
  /** Подписи оси коротко и полностью (подсказка). */
  lab: string[];
  full: string[];
}

/** Данные элемента с подписями (прототип `ddGroup`): у чисел — без оси, по всем строкам. */
export function ddGroup(
  t: Translate,
  idx: DashIndex,
  view: DashView,
  item: DashItem,
  rows: readonly DashRow[],
  allRows: readonly DashRow[],
): DdGroup {
  const it = DD_NUMBER_KINDS.has(item.k) ? { ...item, ax: null } : item;
  const g: DashGroup = dashGroup(idx, view, it, rows, allRows);
  const legend = idx.col(it.lg);
  const ser = g.ser.map((s) => ({
    key: s.key,
    ci: s.ci,
    name: s.key !== null ? ddLabel(t, s.key, legend) : ddValueName(t, idx, s.x),
    ty: s.ty,
    vals: s.vals,
  }));
  const ca = g.axis;
  return {
    ks: g.ks,
    axis: ca,
    lv: g.lv,
    ser,
    tot: g.tot,
    lab: g.ks.map((k) => (ca ? ddLabel(t, k, ca, g.lv, true) : '')),
    full: g.ks.map((k) => (ca ? ddLabel(t, k, ca, g.lv) : '')),
  };
}

/** Сколько фильтров и заданных срезов — число на кнопке «Фильтры» (прототип `nF`). */
export function ddFilterCount(view: DashView, pinned: boolean): number {
  const set = Object.values(view.slicers).filter((v) => dashSlicerSet(v)).length;
  return (view.dash.flt ?? []).length + set + (pinned ? 1 : 0);
}

/** Строка таблицы элемента: ключи по полям «Строки», значения по «Значениям». */
export interface DdTableRow {
  k: string;
  ks: string[];
  v: number[];
}

export interface DdTableModel {
  dims: DashCol[];
  vals: DashValue[];
  types: DdType[];
  rows: DdTableRow[];
  /** Всего строк до предела. */
  total: number;
  tot: number[];
  sort: { c: string; d: 1 | -1 };
}

/** Порядок таблицы, выбранный нажатием на заголовок (прототип `V.tso`). */
export type DdTableSort = { c: string; d: 1 | -1 } | undefined;

/**
 * Таблица элемента (прототип `ddTable`): строки по полям «Строки» (дата — по дню), значения по строкам;
 * «Доля» — проценты от суммы; порядок — по нажатию на заголовок, своему порядку элемента или по первому
 * значению вниз; «Первые N»; итог — сумма строк, у среднего, минимума, максимума и «разных» — по всем строкам.
 */
export function ddTableModel(
  idx: DashIndex,
  view: DashView,
  it: DashItem,
  rs: readonly DashRow[],
  chosen: DdTableSort,
): DdTableModel {
  const dims = (it.rows ?? []).map((k) => idx.col(k)).filter((c): c is DashCol => !!c);
  const vals = dashValues(idx, it);
  const keyOf = (r: DashRow) =>
    dims.map((c) => dashKey(idx.value(r, c.code), c, dashIsTime(c) ? 'd' : null)).join(DD_SEP);
  const by = new Map<string, DashRow[]>();
  for (const r of rs) {
    const k = keyOf(r);
    let a = by.get(k);
    if (!a) by.set(k, (a = []));
    a.push(r);
  }
  let L: DdTableRow[] = [...by.entries()].map(([k, a]) => ({
    k,
    ks: k.split(DD_SEP),
    v: vals.map((x) => dashAgg(idx, a, x)),
  }));
  vals.forEach((x, j) => {
    if (x.a !== 'share') return;
    const s = L.reduce((q, r) => q + r.v[j]!, 0) || 1;
    for (const r of L) r.v[j] = (r.v[j]! / s) * 100;
  });
  const sort: { c: string; d: 1 | -1 } =
    chosen ??
    (it.tsort ? { c: it.tsort, d: -1 } : vals.length ? { c: 'v0', d: -1 } : { c: 'd0', d: 1 });
  const n = Number(sort.c.slice(1));
  const cv = (r: DdTableRow): number | string =>
    sort.c[0] === 'v' ? (r.v[n] ?? 0) : (r.ks[n] ?? '');
  L.sort((a, b) => {
    const x = cv(a);
    const y = cv(b);
    const d =
      typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x).localeCompare(String(y), 'ru');
    return d * sort.d;
  });
  const top = dashTop(view, it);
  if (top) L = L.slice(0, top);
  const tot = vals.map((x, j) =>
    x.a === 'share'
      ? 100
      : x.a === 'avg' || x.a === 'min' || x.a === 'max' || x.a === 'dcount'
        ? dashAgg(idx, rs, x)
        : L.reduce((q, r) => q + r.v[j]!, 0),
  );
  return {
    dims,
    vals,
    types: vals.map((x) => dashValueType(idx, x)),
    rows: L,
    total: L.length,
    tot,
    sort,
  };
}

export interface DdMatrixModel {
  ra: DashCol;
  r2: DashCol | null;
  ca: DashCol | null;
  x: DashValue;
  ty: DdType;
  /** Ключи столбцов (до 24) и строк по порядку. */
  cks: string[];
  rks: string[];
  lv: (c: DashCol | null) => DashLevel | null;
  key: (r: DashRow, c: DashCol) => string;
  /** Значение клетки по строкам; пусто — null. */
  cell: (rows: readonly DashRow[]) => number | null;
}

/**
 * Матрица (прототип `ddMatrix`): строки (дата — по уровню элемента) по убыванию значения, у даты — по
 * порядку; столбцы — по названию, не больше 24; второй уровень строк раскрывается.
 */
export function ddMatrixModel(
  idx: DashIndex,
  it: DashItem,
  rs: readonly DashRow[],
): DdMatrixModel | null {
  const ra = idx.col(it.ax);
  const x = dashValues(idx, it)[0];
  if (!ra || !x) return null;
  const r2 = idx.col(it.ax2);
  const ca = idx.col(it.lg);
  const lv = (c: DashCol | null) => (c && dashIsTime(c) ? (it.lv ?? 'm') : null);
  const key = (r: DashRow, c: DashCol) => dashKey(idx.value(r, c.code), c, lv(c));
  const cks = ca
    ? [...new Set(rs.map((r) => key(r, ca)))]
        .sort((a, b) => a.localeCompare(b, 'ru'))
        .slice(0, DD_MATRIX_COLS)
    : [];
  const sums = new Map<string, number>();
  const groups = new Map<string, DashRow[]>();
  for (const r of rs) {
    const k = key(r, ra);
    let g = groups.get(k);
    if (!g) groups.set(k, (g = []));
    g.push(r);
  }
  for (const [k, g] of groups) sums.set(k, dashAgg(idx, g, x));
  const rks = [...groups.keys()].sort((a, b) =>
    dashIsTime(ra) ? (a < b ? -1 : a > b ? 1 : 0) : sums.get(b)! - sums.get(a)!,
  );
  return {
    ra,
    r2,
    ca,
    x,
    ty: dashValueType(idx, x),
    cks,
    rks,
    lv,
    key,
    cell: (a) => (a.length ? dashAgg(idx, a, x) : null),
  };
}

/** Значения среза по всем строкам (прототип `ddSlHtml`): дата — по дню, по названию. */
export function ddSlicerKeys(idx: DashIndex, rows: readonly DashRow[], col: DashCol): string[] {
  return [...new Set(rows.map((r) => dashKey(idx.value(r, col.code), col, 'd')))].sort((a, b) =>
    a.localeCompare(b, 'ru'),
  );
}

/** Подпись фильтра в панели (прототип `ddFltTxt`). */
export function ddFilterText(t: Translate, idx: DashIndex, f: DashFilter): string {
  const c = idx.col(f.f);
  const field = c ? c.name : (f.f ?? '');
  if (f.op === 'top') return t('dm.dd.f.top', { n: String(f.v) });
  if (f.op === 'in') {
    const values = (Array.isArray(f.v) ? f.v : []).map((k) => ddLabel(t, k, c, 'd')).join(', ');
    return t('dm.dd.f.in', { field, values });
  }
  const op = t(`dm.dd.op.${f.op}`);
  if (f.op === 'ge' || f.op === 'le') {
    const v = String(f.v ?? '');
    return t('dm.dd.f.cmp', {
      field,
      op,
      value: /^\d{4}-\d{2}-\d{2}/.test(v) ? formatDateRu(v.slice(0, 10)) : v,
    });
  }
  const ty: DdType = c?.type === 'money' ? 'money' : 'n';
  return t('dm.dd.f.cmp', { field, op, value: ddFormat(t, Number(f.v), ty) });
}

/** Условия фильтра по полю (прототип `ddFltForm`): число — больше и меньше, дата — с и по, иначе — равно. */
export function ddFilterOps(col: DashCol | null, onItem: boolean): DashFilterOp[] {
  const ops: DashFilterOp[] = [];
  if (col)
    ops.push(
      ...(dashIsMeasure(col)
        ? (['gt', 'lt'] as const)
        : dashIsTime(col)
          ? (['ge', 'le'] as const)
          : (['in'] as const)),
    );
  if (onItem) ops.push('top');
  return ops;
}

/** Значения для условия «равно»: всё, что есть в строках этого поля (прототип `ddFltForm` `vals`). */
export function ddFilterValues(idx: DashIndex, rows: readonly DashRow[], col: DashCol): string[] {
  return [...new Set(rows.map((r) => dashKey(idx.value(r, col.code), col)))].sort((a, b) =>
    a.localeCompare(b, 'ru'),
  );
}

/**
 * Значение фильтра из поля ввода: деньги введены в сомах — в фильтре тыйыны (как в строках), «Первые N» —
 * целое от 1; неверное — null.
 */
export function ddFilterInput(
  op: DashFilterOp,
  col: DashCol | null,
  raw: string,
): string | number | null {
  const s = raw.trim();
  if (!s) return null;
  if (op === 'top') {
    const n = Math.floor(Number(s));
    return Number.isFinite(n) && n >= 1 ? n : null;
  }
  if (op === 'gt' || op === 'lt') {
    const n = Number(s.replace(',', '.').replace(/\s/g, ''));
    if (!Number.isFinite(n)) return null;
    return col?.type === 'money' ? Math.round(n * 100) : n;
  }
  return s;
}

/**
 * Добавить фильтр (прототип `ddFltForm` `[data-ffok]`): «равно» с тем же полем на том же месте добавляет
 * значение в список, другое условие с тем же полем — заменяет значение.
 */
export function ddAddFilter(dash: Dash, f: Omit<DashFilter, 'id'> & { id: string }): Dash {
  const L = dash.flt ?? [];
  const same = L.find(
    (x) =>
      x.lv === f.lv &&
      x.op === f.op &&
      x.f === f.f &&
      (f.lv !== 'p' || x.pg === f.pg) &&
      (f.lv !== 'i' || x.it === f.it),
  );
  let next: DashFilter[];
  if (same) {
    const v =
      f.op === 'in'
        ? [
            ...new Set([
              ...(Array.isArray(same.v) ? same.v : []),
              ...(Array.isArray(f.v) ? f.v : []),
            ]),
          ]
        : f.v;
    next = L.map((x) => (x === same ? { ...x, v } : x));
  } else {
    next = [...L, f];
  }
  return { ...dash, flt: next };
}

/** Убрать фильтр по номеру (у фильтров дашборда номер может быть не задан — тогда по месту). */
export function ddRemoveFilter(dash: Dash, at: number): Dash {
  return { ...dash, flt: (dash.flt ?? []).filter((_, i) => i !== at) };
}

/** Таблица данных элемента (прототип `ddData`): у таблицы и матрицы — строки шаблона, иначе — категории × ряды. */
export interface DdDataTable {
  head: string[];
  types: ('t' | DdType)[];
  rows: (string | number | null)[][];
}

export function ddDataTable(
  t: Translate,
  idx: DashIndex,
  view: DashView,
  it: DashItem,
  rows: readonly DashRow[],
): DdDataTable | null {
  if (it.k === 'sl') return null;
  const rs = dashItemRows(idx, rows, view, it);
  if (it.k === 'table' || it.k === 'matrix') return ddRowsTable(t, idx, rs);
  const g = ddGroup(t, idx, view, it, rs, rows);
  return {
    head: [g.axis ? g.axis.name : '', ...g.ser.map((s) => s.name)],
    types: ['t', ...g.ser.map((s) => s.ty)],
    rows: g.ks.map((_, i) => [g.full[i] || t('dm.dd.total'), ...g.ser.map((s) => s.vals[i] ?? 0)]),
  };
}

/** Строки шаблона как таблица (окна «Из чего сложилась цифра» и «Показать как таблицу» таблицы). */
export function ddRowsTable(t: Translate, idx: DashIndex, rs: readonly DashRow[]): DdDataTable {
  const cols = dashFieldCols(idx.cols);
  return {
    head: cols.map((c) => c.name),
    types: cols.map((c) => (c.type === 'money' ? 'money' : c.type === 'num' ? 'n' : 't')),
    rows: rs.map((r) =>
      cols.map((c) => {
        const v = idx.value(r, c.code);
        if (v === null) return null;
        if (dashIsMeasure(c)) return Number(v);
        if (c.type === 'date') return formatDateRu(String(v).slice(0, 10));
        if (c.type === 'month') return monthLabel(String(v).slice(0, 7));
        if (c.type === 'datetime') return ddLabel(t, String(v).slice(0, 10), c, 'd');
        if (c.type === 'bool') return v ? t('dm.dd.yes') : t('dm.dd.no');
        return String(v);
      }),
    ),
  };
}

/**
 * «Из чего сложилась цифра» (прототип `ondblclick`): строки элемента без нажатия, у таблицы — строки с
 * тем же ключом строки, иначе — с тем же значением оси.
 */
export function ddDrillRows(
  idx: DashIndex,
  view: DashView,
  it: DashItem,
  rows: readonly DashRow[],
  key: string,
): readonly DashRow[] {
  const rs = dashItemRows(idx, rows, view, it, true);
  if (it.k === 'table') {
    const dims = (it.rows ?? []).map((k) => idx.col(k)).filter((c): c is DashCol => !!c);
    return rs.filter(
      (r) =>
        dims
          .map((c) => dashKey(idx.value(r, c.code), c, dashIsTime(c) ? 'd' : null))
          .join(DD_SEP) === key,
    );
  }
  const c = idx.col(it.ax);
  if (!c) return rs;
  return rs.filter(
    (r) => dashKey(idx.value(r, c.code), c, dashIsTime(c) ? (it.lv ?? 'm') : null) === key,
  );
}

/** Поле и уровень нажатия на элемент (прототип: у таблицы — первое поле строк по дню, иначе — ось). */
export function ddSelectionField(
  idx: DashIndex,
  it: DashItem,
): { col: DashCol; lv: DashLevel | null } | null {
  const c = idx.col(it.k === 'table' ? (it.rows ?? [])[0] : it.ax);
  if (!c) return null;
  const lv = dashIsTime(c) ? (it.k === 'table' ? 'd' : (it.lv ?? 'm')) : null;
  return { col: c, lv };
}

/** Элементы страницы по порядку на сетке (прототип `items.sort((a,b)=>a.y-b.y||a.x-b.x)`). */
export function ddPageItems(view: DashView): DashItem[] {
  return dashPage(view)
    .items.slice()
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Строк сетки холста: не меньше шести (прототип `rowsN`). */
export function ddCanvasRows(items: readonly DashItem[]): number {
  return Math.max(6, ...items.map((i) => i.y + i.h));
}

/** Уровни даты для выбора у элемента: у столбца-месяца — без дня. */
export function ddLevels(col: DashCol): DashLevel[] {
  return col.type === 'month' ? ['y', 'q', 'm'] : ['y', 'q', 'm', 'd'];
}

/** Показывать ли выбор уровня даты у элемента (прототип `ddItemHtml` `tl`). */
export function ddHasLevel(idx: DashIndex, it: DashItem): boolean {
  const c = idx.col(it.ax);
  return !!c && dashIsTime(c) && !DD_NUMBER_KINDS.has(it.k) && it.k !== 'sl' && it.k !== 'table';
}

/** Есть ли у элемента сортировка в меню «⋯» (прототип `ddItemMenu` `srt`). */
export function ddHasSortMenu(it: DashItem): boolean {
  return !DD_NUMBER_KINDS.has(it.k) && it.k !== 'table' && it.k !== 'matrix' && it.k !== 'sl';
}

/** «В Excel» у элемента и «Печать / PDF» (прототип `xl`, `ddPrint`): Excel — у сотрудника и Админки,
 * печать — везде, кроме блока страницы контрагента. */
export const ddHasExcel = (mode: DdMode) => mode === 'org' || mode === 'admin';
export const ddHasPrint = (mode: DdMode) => mode !== 'cp';

/**
 * Меню «⋯» элемента (прототип `ddItemMenu`): «На весь экран», «Показать как таблицу», «В Excel» (без права
 * «Выгружать в Excel» — неактивен, с причиной; по ссылке и на странице контрагента пункта нет), у диаграмм —
 * сортировка.
 */
export function ddItemMenu(
  t: Translate,
  it: DashItem,
  /** `itemExcel: false` — у шаблона файла элемента нет вовсе («Учёт», docs/deviations.md п. У4-3). */
  o: { mode: DdMode; canExport: boolean; itemExcel?: boolean },
): MenuItem[] {
  const out: MenuItem[] = [
    { id: 'full', label: t('dm.dd.m.full'), icon: 'maximize' },
    { id: 'table', label: t('dm.dd.m.table'), icon: 'table' },
  ];
  if (ddHasExcel(o.mode) && o.itemExcel !== false) {
    out.push(
      o.canExport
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
}

/** Число на всю ширину символа подписи оси (прототип `ddTw`). */
export const ddTextWidth = (s: string) => s.length * 6.3;
