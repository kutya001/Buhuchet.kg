import {
  DASH_GRID_COLUMNS,
  dashFieldCols,
  dashIsMeasure,
  dashIsTime,
  type DashAgg,
  type DashCol,
  type DashIndex,
  type DashItem,
  type DashKind,
  type DashValue,
} from './dash';

/*
 * Новый элемент дашборда и смена его вида (доработки 11.12.2026, блок 2; прототип v207 `ddNew`, `ddAddKind`,
 * `ddWells`): одни правила у конструктора на сайте и у ИИ администратора (версия 226).
 */

/** Предел высоты элемента и номера строки сетки (схема `DashItemBody`). */
export const DASH_ROWS_MAX = 40;
export const DASH_Y_MAX = 1000;

/** Сумма, среднее, минимум, максимум и доля — только у чисел и денег (прототип `ddva`). */
export const DASH_MEASURE_AGGS: ReadonlySet<DashAgg> = new Set([
  'sum',
  'avg',
  'min',
  'max',
  'share',
]);

/** Числа и срез: без оси и сортировки, маленькие. */
export const DASH_NUMBER_KINDS: ReadonlySet<DashKind> = new Set(['card', 'multi', 'kpi', 'sl']);
const SERIES: ReadonlySet<DashKind> = new Set(['col', 'bar', 'line', 'area', 'combo']);

/** Сколько значений принимает элемент (прототип `ddWells`, `vals(max)`). */
export function dashValuesMax(it: DashItem): number {
  if (it.k === 'card' || it.k === 'matrix') return 1;
  if (it.k === 'kpi' || it.k === 'scatter') return 2;
  if (it.k === 'multi' || it.k === 'table') return 6;
  if (SERIES.has(it.k)) return it.lg ? 1 : 6;
  return 1;
}

/** Первое число шаблона суммой или «Количество строк». */
export function dashFirstValue(fields: readonly DashCol[]): DashValue {
  const m = fields.find(dashIsMeasure);
  return m ? { f: m.code, a: 'sum' } : { f: '', a: 'count' };
}

/** Новый элемент вида `k` в строке `y` с подставленными полями (прототип `ddNew`). */
export function dashNewItem(idx: DashIndex, k: DashKind, y: number, id: string): DashItem {
  const fields = dashFieldCols(idx.cols);
  const dims = fields.filter((c) => !dashIsMeasure(c));
  const measures = fields.filter(dashIsMeasure);
  const time = dims.find(dashIsTime);
  const dim = dims.find((c) => !dashIsTime(c)) ?? dims[0];
  const v0 = dashFirstValue(fields);
  const second: DashValue = measures[1] ? { f: measures[1].code, a: 'sum' } : { f: '', a: 'count' };
  const it: DashItem = { id, k, x: 0, y: Math.min(y, DASH_Y_MAX), w: 6, h: 7, v: [v0] };
  switch (k) {
    case 'card':
      Object.assign(it, { w: 3, h: 3 });
      break;
    case 'multi':
      Object.assign(it, { w: 6, h: 3 });
      it.v = measures.slice(0, 3).map((c) => ({ f: c.code, a: 'sum' as const }));
      if (!it.v.length) it.v = [v0];
      break;
    case 'kpi':
      Object.assign(it, { w: 4, h: 4, goal: null });
      if (measures[1]) it.v = [v0, second];
      break;
    case 'line':
    case 'area':
    case 'combo':
      it.ax = (time ?? dim)?.code ?? null;
      if (k === 'combo') it.v = [v0, second];
      break;
    case 'scatter':
      it.ax = dim?.code ?? null;
      it.v = [v0, second];
      break;
    case 'table':
      Object.assign(it, { w: 12, h: 8 });
      it.rows = dims.slice(0, 2).map((c) => c.code);
      it.v = measures.slice(0, 3).map((c) => ({ f: c.code, a: 'sum' as const }));
      break;
    case 'matrix':
      Object.assign(it, { w: 12, h: 8 });
      it.ax = dim?.code ?? null;
      it.lg = dims.find((c) => c !== dim)?.code ?? null;
      break;
    case 'sl':
      Object.assign(it, { w: 3, h: 4, f: dim?.code ?? null, st: 'list' });
      delete it.v;
      break;
    default:
      it.ax = (dim ?? time)?.code ?? null;
  }
  if (dashIsTime(idx.col(it.ax))) it.lv = 'm';
  return it;
}

/**
 * Сменить вид элемента на том же месте (прототип `ddAddKind`): заголовок, ось и значения остаются, где они
 * подходят.
 */
export function dashChangeKind(idx: DashIndex, old: DashItem, k: DashKind): DashItem {
  const n = dashNewItem(idx, k, old.y, old.id);
  Object.assign(n, { x: old.x, y: old.y, w: old.w, h: old.h });
  if (old.ttl) n.ttl = old.ttl;
  if (old.ax && !dashIsMeasure(idx.col(old.ax)) && k !== 'sl' && k !== 'table') {
    n.ax = old.ax;
    if (dashIsTime(idx.col(n.ax))) n.lv = old.lv ?? 'm';
    else delete n.lv;
  }
  if (old.v?.length && n.v && k !== 'sl') {
    n.v = old.v.slice(
      0,
      k === 'card' ? 1 : k === 'scatter' || k === 'kpi' || k === 'combo' ? 2 : 6,
    );
  }
  const small = DASH_NUMBER_KINDS;
  if (small.has(k) && !small.has(old.k)) {
    n.w = Math.min(n.w, 4);
    n.h = k === 'sl' ? 3 : Math.min(old.h, 4);
  }
  if (small.has(old.k) && !small.has(k)) {
    n.w = Math.max(old.w, 6);
    n.h = Math.max(old.h, 7);
  }
  n.x = Math.min(n.x, DASH_GRID_COLUMNS - n.w);
  return n;
}
