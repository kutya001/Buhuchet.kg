import { describe, expect, it } from 'vitest';
import {
  type Dash,
  DASH_GRID_COLUMNS,
  DASH_ITEMS_MAX,
  DASH_PAGES_MAX,
  DASH_KEY_FALSE,
  DASH_KEY_TRUE,
  type DashCol,
  type DashFilter,
  DashIndex,
  type DashItem,
  type DashRow,
  type DashSlicerValue,
  type DashView,
  dashAgg,
  dashAxis,
  dashEmpty,
  dashFieldCols,
  dashGroup,
  dashHas,
  dashItemRows,
  dashKey,
  dashNice,
  dashProblem,
  dashSlicerSet,
  dashUsedFields,
  dashValueType,
} from './dash';
import fixture from './__fixtures__/dash.json';
import type { DmCellType, DmValue } from './output';

/*
 * Эталон — ответы прототипа v207 (`modules/vitrina-dash.js`: ddRows, ddGroup, ddA, ddAxis) на придуманных
 * строках шаблона: scripts/oracle-dash.mjs. У прототипа ключ галочки — «Да»/«Нет», у продукта —
 * `true`/`false` (подпись даёт словарь), остальное совпадает один в один.
 */

interface ProtoCol {
  k: string;
  label: string;
  type: string;
}
const cols: DashCol[] = (fixture.cols as ProtoCol[]).map((c) => ({
  code: c.k,
  name: c.label,
  type: c.type as DmCellType,
}));
const idx = new DashIndex(cols);
const rows: DashRow[] = (fixture.rows as Record<string, DmValue>[]).map((r) =>
  cols.map((c) => r[c.code] ?? null),
);
const protoKey = (k: string) => (k === 'Да' ? DASH_KEY_TRUE : k === 'Нет' ? DASH_KEY_FALSE : k);

function dashOf(flt: unknown[]): Dash {
  return {
    pages: [
      { id: 'p1', n: 'Страница 1', items: fixture.items as DashItem[] },
      {
        id: 'p2',
        n: 'Страница 2',
        items: [{ id: 'c1', k: 'col', ax: 'resp', v: [{ f: 'sum', a: 'sum' }] } as DashItem],
      },
    ],
    flt: flt as DashFilter[],
  };
}

describe('расчёт дашборда — как прототип v207', () => {
  const states = new Map(fixture.states.map((s) => [s.name, s]));
  it.each(fixture.cases.map((c) => [`${c.state} · ${c.item}`, c] as const))('%s', (_, c) => {
    const st = states.get(c.state)!;
    const sel = st.sel as DashView['sel'];
    const view: DashView = {
      dash: dashOf(st.flt),
      page: st.pg,
      slicers: st.sl as Record<string, DashSlicerValue>,
      sel: sel ? { ...sel, k: protoKey(sel.k) } : null,
      sorts: st.srt as DashView['sorts'],
    };
    const pg = view.dash.pages[Math.min(view.page, view.dash.pages.length - 1)]!;
    const item = pg.items.find((x) => x.id === c.item)!;
    const rs = dashItemRows(idx, rows, view, item);
    expect(rs.map((r) => rows.indexOf(r))).toEqual(c.rows);
    if (!('ks' in c)) return;
    const g = dashGroup(idx, view, item, rs, rows);
    expect(g.ks).toEqual(c.ks!.map(protoKey));
    expect(g.ser.map((s) => ({ ci: s.ci, vals: s.vals }))).toEqual(c.ser);
    expect(g.tot).toEqual(c.tot);
  });

  it.each(fixture.aggs.map((a) => [`${a.a} · ${a.f}`, a] as const))('значение %s', (_, a) => {
    expect(dashAgg(idx, rows, { f: a.f, a: a.a as 'sum' })).toBe(a.v);
  });

  it.each(fixture.axes.map((a) => [`${a.lo}…${a.hi}`, a] as const))('шкала %s', (_, a) => {
    expect(dashAxis(a.lo, a.hi)).toEqual(a.axis);
    expect(dashNice(a.hi - a.lo)).toBe(a.nice);
  });
});

describe('ключи значений', () => {
  const col = (type: DmCellType): DashCol => ({ code: 'x', name: 'X', type });
  it('даты — по уровню, месяц всегда месяцем, пусто — пустая строка', () => {
    expect(dashKey('2026-11-05', col('date'), 'y')).toBe('2026');
    expect(dashKey('2026-11-05', col('date'), 'q')).toBe('2026-К4');
    expect(dashKey('2026-02-05', col('date'), 'q')).toBe('2026-К1');
    expect(dashKey('2026-11-05', col('date'))).toBe('2026-11');
    expect(dashKey('2026-11-05 10:20', col('datetime'), 'd')).toBe('2026-11-05');
    expect(dashKey('2026-11', col('month'), 'd')).toBe('2026-11');
    expect(dashKey(null, col('date'))).toBe('');
    expect(dashKey('', col('text'))).toBe('');
  });
  it('галочка — true и false, число — строкой', () => {
    expect(dashKey(true, col('bool'))).toBe(DASH_KEY_TRUE);
    expect(dashKey(false, col('bool'))).toBe(DASH_KEY_FALSE);
    expect(dashKey(125_050, col('money'))).toBe('125050');
  });
  it('тип значения: доля — проценты, количество — число, сумма денег — деньги', () => {
    expect(dashValueType(idx, { f: 'sum', a: 'share' })).toBe('pct');
    expect(dashValueType(idx, { f: 'sum', a: 'dcount' })).toBe('n');
    expect(dashValueType(idx, { f: 'sum', a: 'avg' })).toBe('money');
    expect(dashValueType(idx, { f: 'n', a: 'sum' })).toBe('n');
  });
  it('срез задан, только когда в нём что-то отмечено', () => {
    expect(dashSlicerSet(undefined)).toBe(false);
    expect(dashSlicerSet({ in: [] })).toBe(false);
    expect(dashSlicerSet({ q: '' })).toBe(false);
    expect(dashSlicerSet({ in: ['a'] })).toBe(true);
    expect(dashSlicerSet({ min: 0 })).toBe(true);
  });
});

describe('модель дашборда', () => {
  const dash = dashOf([{ lv: 'd', f: 'regime', op: 'in', v: ['ОНР'] }]);
  it('пустой — одна страница без элементов; есть что показать — хотя бы страница', () => {
    expect(dashEmpty('Страница 1')).toEqual({
      pages: [{ id: 'p1', n: 'Страница 1', items: [] }],
      flt: [],
    });
    expect(dashHas(dashEmpty('Страница 1'))).toBe(true);
    expect(dashHas(null)).toBe(false);
    expect(dashHas({ pages: [], flt: [] })).toBe(false);
  });
  it('поля дашборда — оси, легенда, строки, срезы, значения и фильтры, без «Количества»', () => {
    const used = dashUsedFields(dash);
    expect([...used].sort()).toEqual(
      ['at', 'cp', 'd', 'm', 'n', 'nope', 'ok', 'regime', 'resp', 'sum'].sort(),
    );
    expect(used.has('')).toBe(false);
  });
  it('служебный «Контрагент» в поля не попадает', () => {
    expect(dashFieldCols(cols).map((c) => c.code)).not.toContain('cpid');
  });
  it('поле не из шаблона, повтор номера, место вне сетки и пределы — проблема; пустой не публикуется', () => {
    expect(dashProblem(dash, cols)).toBe('unknown_field');
    const good: Dash = {
      pages: [
        {
          id: 'p1',
          n: '1',
          items: [
            { id: 'i1', k: 'col', x: 0, y: 0, w: 6, h: 4, ax: 'resp', v: [{ f: 'sum', a: 'sum' }] },
          ],
        },
      ],
      flt: [{ lv: 'd', f: 'cp', op: 'in', v: ['Контрагент 1'] }],
    };
    expect(dashProblem(good, cols)).toBeNull();
    expect(dashProblem(dashEmpty('1'), cols)).toBeNull();
    expect(dashProblem(dashEmpty('1'), cols, true)).toBe('empty');
    expect(dashProblem({ ...good, flt: [{ lv: 'd', f: 'cpid', op: 'in', v: [] }] }, cols)).toBe(
      'unknown_field',
    );
    const item = good.pages[0]!.items[0]!;
    const withItem = (it: Partial<DashItem>, more: DashItem[] = []): Dash => ({
      ...good,
      pages: [{ id: 'p1', n: '1', items: [{ ...item, ...it }, ...more] }],
    });
    expect(dashProblem(withItem({}, [{ ...item }]), cols)).toBe('duplicate_id');
    expect(dashProblem(withItem({ id: 'p1' }), cols)).toBe('duplicate_id');
    expect(dashProblem(withItem({ x: DASH_GRID_COLUMNS - 2, w: 3 }), cols)).toBe('bad_place');
    expect(dashProblem(withItem({ h: 0 }), cols)).toBe('bad_place');
    expect(dashProblem(withItem({ y: -1 }), cols)).toBe('bad_place');
    const many = Array.from({ length: DASH_ITEMS_MAX + 1 }, (_, i) => ({ ...item, id: `i${i}` }));
    expect(dashProblem({ ...good, pages: [{ id: 'p1', n: '1', items: many }] }, cols)).toBe(
      'too_many_items',
    );
    const pages = Array.from({ length: DASH_PAGES_MAX + 1 }, (_, i) => ({
      id: `p${i}`,
      n: `${i}`,
      items: [],
    }));
    expect(dashProblem({ pages, flt: [] }, cols)).toBe('too_many_pages');
    const flt = Array.from(
      { length: 61 },
      () => ({ lv: 'd', f: 'cp', op: 'in', v: [] }) as DashFilter,
    );
    expect(dashProblem({ ...good, flt }, cols)).toBe('too_many_filters');
  });
});
