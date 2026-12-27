import {
  DASH_GRID_COLUMNS,
  DashIndex,
  dashFieldCols,
  dashIsMeasure,
  dashIsTime,
  type Dash,
  type DashAgg,
  type DashCol,
  type DashItem,
  type DashKind,
  type DashLevel,
  type DashMode,
  type DashPage,
  type DashSlicerStyle,
  type DashSort,
} from './dash';
import {
  DASH_MEASURE_AGGS,
  DASH_ROWS_MAX,
  DASH_Y_MAX,
  dashChangeKind,
  dashNewItem,
  dashValuesMax,
} from './dash-new';

/*
 * Правка дашборда словами ИИ администратора (версия 226, дополнение; прототип `admin/ai-admin-dm.js`:
 * `aiaDashIt`, `aiaDashDiff`): добавить, изменить и убрать элементы, назвать страницу. Чего ИИ не назвал, берётся
 * по правилам конструктора; элементы не ложатся друг на друга. Отказ — кодом и словом, о каком элементе речь.
 */

type Tr = (key: string, params?: Record<string, string | number>) => string;

/** Что можно назвать у элемента; пусто (`null`) — убрать. */
export interface DashItemSpec {
  kind?: DashKind | undefined;
  title?: string | null | undefined;
  values?: { field?: string | undefined; how: DashAgg; name?: string | undefined }[] | undefined;
  axis?: string | null | undefined;
  axis2?: string | null | undefined;
  legend?: string | null | undefined;
  rows?: string[] | undefined;
  /** Поле среза и его вид. */
  field?: string | undefined;
  slicer?: DashSlicerStyle | undefined;
  level?: DashLevel | undefined;
  sort?: DashSort | undefined;
  mode?: DashMode | undefined;
  goal?: number | null | undefined;
  x?: number | undefined;
  y?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
}

export interface DashOps {
  remove: readonly string[];
  change: readonly (DashItemSpec & { id: string })[];
  add: readonly (DashItemSpec & { kind: DashKind; page?: string | undefined })[];
  pages: readonly { was: string; to: string }[];
}

export type DashOpsProblem =
  'no_item' | 'no_page' | 'bad_field' | 'measure_only' | 'not_measure' | 'too_many' | 'bad_place';

export class DashOpsError extends Error {
  constructor(
    readonly code: DashOpsProblem,
    readonly what: string,
  ) {
    super(`${code}: ${what}`);
  }
}

type Place = Pick<DashItem, 'x' | 'y' | 'w' | 'h'>;
const overlap = (a: Place, b: Place) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const bottomOf = (items: readonly Place[]) => Math.max(0, ...items.map((i) => i.y + i.h));

/** Первое свободное место шириной `w` не выше строки `from`: рядом с соседом, иначе ниже. */
function freePlace(items: readonly Place[], from: number, w: number, h: number) {
  for (let y = from; ; y += 1) {
    for (let x = 0; x + w <= DASH_GRID_COLUMNS; x += 1) {
      if (!items.some((i) => overlap(i, { x, y, w, h }))) return { x, y };
    }
  }
}

/** Элемент встал на новое место — задетых соседей сдвинуть ниже. */
function pushDown(items: DashItem[], moved: string): DashItem[] {
  const fixed = items.filter((i) => i.id === moved);
  const rest = items.filter((i) => i.id !== moved).sort((a, b) => a.y - b.y || a.x - b.x);
  const at = new Map<string, number>();
  for (const it of rest) {
    let y = it.y;
    for (;;) {
      const hit = fixed.filter((i) => overlap(i, { ...it, y }));
      if (!hit.length) break;
      y = bottomOf(hit);
    }
    if (y === it.y) continue;
    // Сдвинутый сам может задеть следующего.
    at.set(it.id, y);
    fixed.push({ ...it, y });
  }
  return items.map((i) => (at.has(i.id) ? { ...i, y: at.get(i.id)! } : i));
}

/** Поля и настройки, которые назвал ИИ, — поверх элемента по правилам конструктора. */
function withSpec(idx: DashIndex, base: DashItem, s: DashItemSpec): DashItem {
  const it: DashItem = { ...base };
  const name = s.title ?? base.ttl ?? base.id;
  const field = (code: string, dimension: boolean) => {
    const c = dashFieldCols(idx.cols).find((x) => x.code === code);
    if (!c) throw new DashOpsError('bad_field', code);
    if (dimension && dashIsMeasure(c)) throw new DashOpsError('not_measure', c.name);
    return code;
  };
  if (s.title !== undefined) {
    if (s.title) it.ttl = s.title;
    else delete it.ttl;
  }
  if (s.axis !== undefined) {
    it.ax = s.axis && field(s.axis, true);
    if (dashIsTime(idx.col(it.ax))) it.lv = 'm';
    else delete it.lv;
  }
  if (s.axis2 !== undefined) it.ax2 = s.axis2 && field(s.axis2, true);
  if (s.legend !== undefined) it.lg = s.legend && field(s.legend, true);
  if (s.rows) it.rows = s.rows.map((r) => field(r, false));
  if (s.field) it.f = field(s.field, false);
  if (s.values) {
    it.v = s.values.map((v) => {
      const own = v.name ? { n: v.name } : {};
      if (v.how === 'count' && !v.field) return { f: '', a: v.how, ...own };
      const f = field(v.field ?? '', false);
      if (DASH_MEASURE_AGGS.has(v.how) && !dashIsMeasure(idx.col(f))) {
        throw new DashOpsError('measure_only', idx.col(f)!.name);
      }
      return { f, a: v.how, ...own };
    });
    if (it.rule && it.rule.v >= it.v.length) delete it.rule;
  }
  if (it.k === 'sl') delete it.v;
  else if ((it.v ?? []).length > dashValuesMax(it)) {
    if (s.values) throw new DashOpsError('too_many', name);
    // С легендой у рядов одно значение, как в конструкторе.
    it.v = it.v!.slice(0, dashValuesMax(it));
  }
  if (s.slicer) it.st = s.slicer;
  if (s.level && dashIsTime(idx.col(it.ax))) it.lv = s.level;
  if (s.sort !== undefined) it.sort = s.sort;
  if (s.mode !== undefined) it.mode = s.mode;
  if (s.goal !== undefined) it.goal = s.goal;
  if (s.width) it.w = s.width;
  if (s.height) it.h = s.height;
  if (s.x !== undefined) it.x = s.x;
  if (s.y !== undefined) it.y = s.y;
  // Стал шире и вышел за сетку, а место не названо — сдвинуть влево.
  if (s.x === undefined) it.x = Math.min(it.x, DASH_GRID_COLUMNS - it.w);
  const off = it.x < 0 || it.x + it.w > DASH_GRID_COLUMNS || it.y > DASH_Y_MAX;
  if (off || it.h > DASH_ROWS_MAX) throw new DashOpsError('bad_place', name);
  return it;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Дашборд после правок ИИ; `newId` — номер нового элемента или страницы. */
export function dashApplyOps(
  dash: Dash,
  cols: readonly DashCol[],
  ops: DashOps,
  newId: () => string,
): Dash {
  const idx = new DashIndex(cols);
  let pages: DashPage[] = dash.pages.map((p) => ({ ...p, items: [...p.items] }));
  for (const r of ops.pages) {
    const pg = pages.find((p) => same(p.n, r.was));
    if (!pg) throw new DashOpsError('no_page', r.was);
    pg.n = r.to;
  }
  const has = (id: string) => pages.find((p) => p.items.some((i) => i.id === id));
  for (const id of ops.remove) {
    const pg = has(id);
    if (!pg) throw new DashOpsError('no_item', id);
    pg.items = pg.items.filter((i) => i.id !== id);
  }
  for (const s of ops.change) {
    const pg = has(s.id);
    const old = pg?.items.find((i) => i.id === s.id);
    if (!pg || !old) throw new DashOpsError('no_item', s.id);
    const base = s.kind && s.kind !== old.k ? dashChangeKind(idx, old, s.kind) : old;
    const it = withSpec(idx, base, s);
    pg.items = pg.items.map((i) => (i.id === s.id ? it : i));
    const moved = (['x', 'y', 'w', 'h'] as const).some((k) => it[k] !== old[k]);
    if (moved) pg.items = pushDown(pg.items, it.id);
  }
  const start = new Map<string, number>();
  for (const s of ops.add) {
    let pg = s.page ? pages.find((p) => same(p.n, s.page!)) : pages[0];
    if (!pg) pages.push((pg = { id: newId(), n: s.page!, items: [] }));
    if (!start.has(pg.id)) start.set(pg.id, bottomOf(pg.items));
    const it = withSpec(idx, dashNewItem(idx, s.kind, 0, newId()), s);
    if (s.x === undefined && s.y === undefined) {
      Object.assign(it, freePlace(pg.items, start.get(pg.id)!, it.w, it.h));
      if (it.y > DASH_Y_MAX) throw new DashOpsError('bad_place', s.title ?? s.kind);
      pg.items.push(it);
    } else {
      pg.items = pushDown([...pg.items, it], it.id);
    }
  }
  // Страница, с которой ИИ убрал всё, исчезает; одна остаётся всегда.
  const was = new Set(dash.pages.filter((p) => p.items.length).map((p) => p.id));
  const kept = pages.filter((p) => p.items.length || !was.has(p.id));
  pages = kept.length ? kept : pages.slice(0, 1);
  const ids = new Set(pages.flatMap((p) => [p.id, ...p.items.map((i) => i.id)]));
  const flt = (dash.flt ?? []).filter((f) => (!f.pg || ids.has(f.pg)) && (!f.it || ids.has(f.it)));
  return { pages, flt };
}

/** Элемент словами: вид, название, из чего (прототип `aiaDashIt`). */
export function dashItemText(idx: DashIndex, it: DashItem, t: Tr): string {
  const label = (f: string | null | undefined) => idx.col(f)?.name ?? f ?? '';
  const parts = [
    it.k === 'sl' ? t('ai.dash.by_field', { поле: label(it.f) }) : '',
    it.ax ? t('ai.dash.by', { поле: label(it.ax) }) : '',
    it.ax2 ? t('ai.dash.by', { поле: label(it.ax2) }) : '',
    it.lg ? t('ai.dash.legend', { поле: label(it.lg) }) : '',
    it.rows?.length ? t('ai.dash.rows', { поля: it.rows.map(label).join(', ') }) : '',
    ...(it.v ?? []).map((v) =>
      v.a === 'count'
        ? t('ai.dash.count')
        : t('ai.dash.value', { как: t(`dm.dd.agg.${v.a}`).toLowerCase(), поле: label(v.f) }),
    ),
  ].filter(Boolean);
  const kind = t(`dm.dd.kind.${it.k}`);
  return `${it.ttl ? `${kind} «${it.ttl}»` : kind}: ${parts.join('; ') || t('ai.dash.no_fields')}`;
}

interface Line {
  id: string;
  text: string;
  item: string;
}
const linesOf = (idx: DashIndex, dash: Dash | null, t: Tr): Line[] =>
  (dash?.pages ?? []).flatMap((p) =>
    p.items.map((i) => ({
      id: i.id,
      text: `${p.n}: ${dashItemText(idx, i, t)}`,
      item: JSON.stringify(Object.entries(i).sort(([a], [b]) => (a < b ? -1 : 1))),
    })),
  );

/** Что меняется, словами: «Добавлено.», «Изменено.», «Убрано.» (прототип `aiaDashDiff`). */
export function dashDiffTexts(
  cols: readonly DashCol[],
  was: Dash | null,
  now: Dash,
  t: Tr,
): string[] {
  const idx = new DashIndex(cols);
  const [a, b] = [linesOf(idx, was, t), linesOf(idx, now, t)];
  const old = new Map(a.map((x) => [x.id, x]));
  const next = new Set(b.map((x) => x.id));
  const say = (key: string, x: Line) => t(`ai.dash.${key}`, { что: x.text });
  return [
    ...b.filter((y) => !old.has(y.id)).map((y) => say('added', y)),
    ...b
      .filter((y) => old.has(y.id) && old.get(y.id)!.text !== y.text)
      .map((y) => say('changed', y)),
    // Слова те же, а место, размер или вид показа другие.
    ...b
      .filter((y) => old.get(y.id)?.text === y.text && old.get(y.id)!.item !== y.item)
      .map((y) => say('moved', y)),
    ...a.filter((x) => !next.has(x.id)).map((x) => say('removed', x)),
    ...(JSON.stringify(was?.flt ?? []) === JSON.stringify(now.flt ?? [])
      ? []
      : [t('ai.dash.filters')]),
  ];
}
