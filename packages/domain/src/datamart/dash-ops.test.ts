import { describe, expect, it } from 'vitest';
import { DASH_GRID_COLUMNS, dashProblem, type Dash, type DashCol, type DashItem } from './dash';
import { dashApplyOps, dashDiffTexts, type DashOps, DashOpsError } from './dash-ops';

/* Правка дашборда ИИ администратора (версия 226; прототип `aiaDashIt`, `aiaDashDiff`, `dashnew`). */

const COLS: DashCol[] = [
  { code: 'contractor_id', name: 'Код', type: 'cp' },
  { code: 'cp', name: 'Контрагент', type: 'text' },
  { code: 'debt', name: 'Долг', type: 'money' },
  { code: 'paid', name: 'Оплачено', type: 'money' },
  { code: 'due', name: 'Срок', type: 'date' },
];
const EMPTY: Dash = { pages: [{ id: 'p1', n: 'Главная', items: [] }], flt: [] };
const ops = (o: Partial<DashOps>): DashOps => ({
  remove: [],
  change: [],
  add: [],
  pages: [],
  ...o,
});
let last = 0;
const newId = () => `n${(last += 1)}`;
const run = (dash: Dash, o: Partial<DashOps>) => dashApplyOps(dash, COLS, ops(o), newId);
const t = (key: string, p: Record<string, string | number> = {}) =>
  [key, ...Object.values(p)].join('|');
const free = (items: readonly DashItem[]) =>
  items.every((a) =>
    items.every(
      (b) =>
        a.id === b.id ||
        a.x + a.w <= b.x ||
        b.x + b.w <= a.x ||
        a.y + a.h <= b.y ||
        b.y + b.h <= a.y,
    ),
  );
const BASE = run(EMPTY, { add: [{ kind: 'card' }, { kind: 'col' }, { kind: 'table' }] });

describe('правка дашборда словами ИИ', () => {
  it('новые элементы: поля подставлены, стоят рядом и друг на друга не ложатся', () => {
    const items = BASE.pages[0]!.items;
    expect(items.map((i) => i.k)).toEqual(['card', 'col', 'table']);
    expect(items[0]).toMatchObject({ x: 0, y: 0, v: [{ f: 'debt', a: 'sum' }] });
    expect(items[1]).toMatchObject({ x: 3, y: 0, ax: 'cp' });
    expect(free(items)).toBe(true);
    expect(dashProblem(BASE, COLS, true)).toBeNull();
  });

  it('названное важнее подставленного; незнакомая страница появляется', () => {
    const now = run(BASE, {
      add: [
        {
          kind: 'bar',
          page: 'Долги',
          title: 'По срокам',
          axis: 'due',
          level: 'q',
          values: [{ field: 'paid', how: 'avg' }, { how: 'count' }],
          sort: 'vd',
          width: 12,
        },
      ],
    });
    expect(now.pages.map((p) => p.n)).toEqual(['Главная', 'Долги']);
    expect(now.pages[1]!.items[0]).toMatchObject({
      ttl: 'По срокам',
      ax: 'due',
      lv: 'q',
      sort: 'vd',
      w: 12,
      v: [
        { f: 'paid', a: 'avg' },
        { f: '', a: 'count' },
      ],
    });
  });

  it('правка меняет только названное; вырос — соседи сдвигаются ниже', () => {
    const [card, col, table] = BASE.pages[0]!.items as [DashItem, DashItem, DashItem];
    const now = run(BASE, { change: [{ id: card.id, title: 'Долг всего', width: 8, height: 5 }] });
    const items = now.pages[0]!.items;
    expect(items[0]).toEqual({ ...card, ttl: 'Долг всего', w: 8, h: 5 });
    expect(items[1]).toEqual({ ...col, y: 5 });
    expect(items[2]!.y).toBeGreaterThan(table.y);
    expect(free(items)).toBe(true);
    // Прежний дашборд не тронут: по нему считают «Было».
    expect(BASE.pages[0]!.items[0]).toEqual(card);
  });

  it('смена вида оставляет заголовок и ось; легенда у рядов — одно значение', () => {
    const col = BASE.pages[0]!.items[1]!;
    const line = run(BASE, { change: [{ id: col.id, title: 'Ход', kind: 'line' }] });
    expect(line.pages[0]!.items[1]).toMatchObject({ k: 'line', ax: 'cp', ttl: 'Ход', x: col.x });
    const two = run(line, {
      change: [
        {
          id: col.id,
          values: [
            { field: 'debt', how: 'sum' },
            { field: 'paid', how: 'sum' },
          ],
        },
      ],
    });
    const legend = run(two, { change: [{ id: col.id, legend: 'due' }] });
    expect(legend.pages[0]!.items[1]!.v).toEqual([{ f: 'debt', a: 'sum' }]);
  });

  it('убрали всё со страницы — страницы нет, её фильтров тоже; последняя остаётся', () => {
    const two = run(BASE, { add: [{ kind: 'card', page: 'Вторая' }] });
    const [first, second] = two.pages;
    const flt = [
      { lv: 'p' as const, pg: second!.id, f: 'cp', op: 'in' as const, v: ['А'] },
      { lv: 'd' as const, f: 'cp', op: 'in' as const, v: ['А'] },
    ];
    const now = run({ ...two, flt }, { remove: [second!.items[0]!.id] });
    expect(now.pages.map((p) => p.id)).toEqual([first!.id]);
    expect(now.flt).toEqual([flt[1]]);
    const none = run(BASE, { remove: BASE.pages[0]!.items.map((i) => i.id) });
    expect(none.pages).toEqual([{ id: 'p1', n: 'Главная', items: [] }]);
  });

  it('отказы называют, что не так', () => {
    const id = BASE.pages[0]!.items[0]!.id;
    const why = (o: Partial<DashOps>) => {
      try {
        run(BASE, o);
      } catch (err) {
        if (err instanceof DashOpsError) return [err.code, err.what];
        throw err;
      }
      return null;
    };
    expect(why({ remove: ['нет'] })).toEqual(['no_item', 'нет']);
    expect(why({ change: [{ id: 'нет' }] })).toEqual(['no_item', 'нет']);
    expect(why({ pages: [{ was: 'Нет', to: 'Да' }] })).toEqual(['no_page', 'Нет']);
    expect(why({ change: [{ id, values: [{ field: 'xx', how: 'sum' }] }] })).toEqual([
      'bad_field',
      'xx',
    ]);
    // Служебный столбец контрагента в дашборд не попадает.
    expect(why({ add: [{ kind: 'bar', axis: 'contractor_id' }] })![0]).toBe('bad_field');
    expect(why({ change: [{ id, values: [{ field: 'cp', how: 'sum' }] }] })).toEqual([
      'measure_only',
      'Контрагент',
    ]);
    expect(why({ add: [{ kind: 'bar', axis: 'debt' }] })).toEqual(['not_measure', 'Долг']);
    expect(why({ change: [{ id, values: [{ how: 'count' }, { how: 'count' }] }] })![0]).toBe(
      'too_many',
    );
    expect(why({ change: [{ id, x: DASH_GRID_COLUMNS - 1 }] })![0]).toBe('bad_place');
  });
});

describe('что меняется, словами', () => {
  it('добавлено, изменено, сдвинуто, убрано; без перемен — пусто', () => {
    const [card, col, table] = BASE.pages[0]!.items as [DashItem, DashItem, DashItem];
    const now = run(BASE, {
      remove: [table.id],
      change: [
        { id: card.id, title: 'Итог' },
        { id: col.id, height: 9 },
      ],
      add: [{ kind: 'sl', field: 'cp' }],
    });
    expect(dashDiffTexts(COLS, BASE, now, t).map((x) => x.split('|')[0])).toEqual([
      'ai.dash.added',
      'ai.dash.changed',
      'ai.dash.moved',
      'ai.dash.removed',
    ]);
    expect(dashDiffTexts(COLS, BASE, BASE, t)).toEqual([]);
    expect(dashDiffTexts(COLS, null, BASE, t)).toHaveLength(3);
    const flt = [{ lv: 'd' as const, f: 'cp', op: 'in' as const, v: ['А'] }];
    expect(dashDiffTexts(COLS, BASE, { ...BASE, flt }, t)).toEqual(['ai.dash.filters']);
  });
});
